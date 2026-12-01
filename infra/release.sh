#!/usr/bin/env bash
# Build and ship Spendly's code onto the stacks that stack.sh created.
#
#   ./infra/release.sh image     # build the API image for linux/arm64 and push it to ECR (tag = git SHA)
#   ./infra/release.sh migrate   # run /app/migrate as a one-off ECS task and wait for its exit code
#   ./infra/release.sh seed      # run /app/seed the same way (idempotent demo data)
#   ./infra/release.sh web       # build the SPA, upload it to S3 and refresh index.html in CloudFront
#
# First release:  image -> stack.sh app up -> migrate -> seed -> web
# Later releases: image -> stack.sh app up (rolling deploy) -> migrate -> web
# Phase 4 moves these same steps into GitHub Actions.
#
# Environment: AWS_PROFILE (optional), AWS_REGION (default ap-northeast-1).
set -euo pipefail

ACTION="${1:-}"
PROJECT="spendly"
export AWS_REGION="${AWS_REGION:-ap-northeast-1}"
export AWS_DEFAULT_REGION="$AWS_REGION"
ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
# Git Bash on Windows rewrites arguments that start with "/" into Windows paths
# ("/ecs/spendly" -> "C:/Program Files/Git/ecs/spendly"). MSYS_NO_PATHCONV=1
# turns that off for the commands below whose arguments are AWS names, not
# local paths. On Linux and macOS (CI) the variable does nothing.

usage() { sed -n '2,13p' "$0"; exit 1; }

# One value from a stack's Outputs.
output() {
  aws cloudformation describe-stacks --stack-name "$PROJECT-$1" \
    --query "Stacks[0].Outputs[?OutputKey=='$2'].OutputValue" --output text
}

# Runs one command from the API image as a one-off Fargate task, with the same
# network, secrets and logs as the service, and fails if the command fails.
run_task() {
  local command="$1"
  local cluster task_def subnets sg task_arn task_id exit_code
  cluster="$(output app ClusterName)"
  task_def="$(output app TaskDefinitionArn)" # the revision the service runs = same image
  subnets="$(output base PublicSubnetIds)"
  sg="$(output base EcsSecurityGroupId)"

  task_arn="$(MSYS_NO_PATHCONV=1 aws ecs run-task --cluster "$cluster" --task-definition "$task_def" \
    --launch-type FARGATE --count 1 \
    --network-configuration "awsvpcConfiguration={subnets=[$subnets],securityGroups=[$sg],assignPublicIp=ENABLED}" \
    --overrides "{\"containerOverrides\":[{\"name\":\"api\",\"command\":[\"$command\"]}]}" \
    --query 'tasks[0].taskArn' --output text)"
  task_id="${task_arn##*/}"
  echo "started $command as task $task_id, waiting until it stops (about 1 minute)..."
  aws ecs wait tasks-stopped --cluster "$cluster" --tasks "$task_arn"

  echo "---- logs ----"
  MSYS_NO_PATHCONV=1 aws logs get-log-events --log-group-name "$(output app LogGroupName)" \
    --log-stream-name "api/api/$task_id" --query 'events[].message' --output text | tr '\t' '\n' || true
  echo "--------------"
  exit_code="$(aws ecs describe-tasks --cluster "$cluster" --tasks "$task_arn" \
    --query 'tasks[0].containers[0].exitCode' --output text)"
  if [[ "$exit_code" != 0 ]]; then
    aws ecs describe-tasks --cluster "$cluster" --tasks "$task_arn" \
      --query 'tasks[0].[stoppedReason,containers[0].reason]' --output text
    echo "$command failed (exit code $exit_code)" >&2
    exit 1
  fi
  echo "$command finished successfully"
}

case "$ACTION" in
  image)
    # The tag must describe committed code, otherwise "image abc123" could
    # contain changes that are not in commit abc123.
    if [[ -n "$(git -C "$ROOT_DIR" status --porcelain -- backend)" ]]; then
      echo "backend/ has uncommitted changes; commit them first so the tag matches the code" >&2
      exit 1
    fi
    TAG="$(git -C "$ROOT_DIR" rev-parse --short HEAD)"
    REPO="$(output base RepositoryUri)"
    if aws ecr describe-images --repository-name "$PROJECT" --image-ids "imageTag=$TAG" >/dev/null 2>&1; then
      echo "$REPO:$TAG already exists (tags are immutable), nothing to build"
      exit 0
    fi
    aws ecr get-login-password | docker login --username AWS --password-stdin "${REPO%%/*}"
    # linux/arm64 because the task definition runs on Graviton.
    # --provenance=false: push one plain image, not an index with an
    # attestation, so ECR shows one artifact per tag.
    docker buildx build --platform linux/arm64 --provenance=false \
      -t "$REPO:$TAG" --push "$ROOT_DIR/backend"
    echo "pushed $REPO:$TAG"
    echo "next: ./infra/stack.sh app up   (IMAGE_TAG defaults to $TAG)"
    ;;

  migrate) run_task /app/migrate ;;
  seed)    run_task /app/seed ;;

  web)
    BUCKET="$(output app WebBucketName)"
    DIST_ID="$(output app DistributionId)"
    (cd "$ROOT_DIR/web" && npm ci && npm run build)
    DIST="$ROOT_DIR/web/dist"
    # Hashed file names never change content: cache for a year (ADR-017).
    aws s3 sync "$DIST/assets" "s3://$BUCKET/assets" \
      --cache-control "public, max-age=31536000, immutable"
    # Other static files (hero.jpg, ...) keep their names: cache for a day.
    aws s3 sync "$DIST" "s3://$BUCKET" --exclude "assets/*" --exclude "index.html" \
      --cache-control "public, max-age=86400"
    # index.html last, so it never points at assets that are not uploaded yet.
    aws s3 cp "$DIST/index.html" "s3://$BUCKET/index.html" --cache-control "no-cache"
    MSYS_NO_PATHCONV=1 aws cloudfront create-invalidation --distribution-id "$DIST_ID" --paths "/index.html" \
      --query 'Invalidation.Status' --output text
    echo "web deployed: $(output app AppUrl)"
    ;;

  *) usage ;;
esac
