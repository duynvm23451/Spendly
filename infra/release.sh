#!/usr/bin/env bash
# Build and ship Spendly's code onto the stacks that stack.sh created.
#
#   ./infra/release.sh image     # build the API image for linux/arm64 and push it to ECR (tag = git SHA)
#   ./infra/release.sh migrate   # run /app/migrate from that image as a one-off ECS task, wait for the exit code
#   ./infra/release.sh seed      # run /app/seed the same way (idempotent demo data)
#   ./infra/release.sh web       # build the SPA against the ALB URL and upload it to the S3 website
#
# First release:  image -> stack.sh app up -> migrate -> seed -> web
#                 (migrate copies the app stack's task definition, so the stack must exist)
# Every release:  image -> migrate -> stack.sh app up (rolling deploy) -> web
#                 GitHub Actions runs exactly this on every push to main (deploy.yml).
#
# Environment: AWS_PROFILE (optional), AWS_REGION (default ap-northeast-1),
#              IMAGE_TAG (default: the current git commit).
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

usage() { sed -n '2,16p' "$0"; exit 1; }

# Image tag = git commit, the same default as stack.sh, so every step of one
# release talks about the same build.
TAG="${IMAGE_TAG:-$(git -C "$ROOT_DIR" rev-parse --short HEAD)}"

# One value from a stack's Outputs.
output() {
  aws cloudformation describe-stacks --stack-name "$PROJECT-$1" \
    --query "Stacks[0].Outputs[?OutputKey=='$2'].OutputValue" --output text
}

# Builds one image for linux/arm64 and pushes it, unless that tag already exists.
#   $1 = ECR repository name, $2 = build context (folder with the Dockerfile)
push_image() {
  local repo_name="$1" context="$2" uri
  uri="$(aws ecr describe-repositories --repository-names "$repo_name" \
    --query 'repositories[0].repositoryUri' --output text)"
  if aws ecr describe-images --repository-name "$repo_name" --image-ids "imageTag=$TAG" >/dev/null 2>&1; then
    echo "$uri:$TAG already exists (tags are immutable), skipping"
    return
  fi
  # linux/arm64 because the task definition runs on Graviton.
  # --provenance=false: push one plain image, not an index with an
  # attestation, so ECR shows one artifact per tag.
  docker buildx build --platform linux/arm64 --provenance=false \
    -t "$uri:$TAG" --push "$context"
  echo "pushed $uri:$TAG"
}

# Runs one command from the API image $TAG as a one-off Fargate task, with
# the same secrets, network and logs as the api service, and fails if the
# command fails.
# Migrations run BEFORE the service moves to the new image (ADR-009), so the
# service's task definition still names the previous image at this point.
# This copies it into a separate family, "<project>-migrate", with only the
# image tag swapped, runs it, then deregisters that copy.
run_task() {
  local command="$1"
  local cluster td_json migrate_td subnets sg task_arn task_id exit_code
  if ! aws ecr describe-images --repository-name "$PROJECT" --image-ids "imageTag=$TAG" >/dev/null 2>&1; then
    echo "image $PROJECT:$TAG is not in ECR; run './infra/release.sh image' first" >&2
    exit 1
  fi
  cluster="$(output app ClusterName)"
  subnets="$(output base PublicSubnetIds)"
  sg="$(output base EcsSecurityGroupId)"

  # Only the fields register-task-definition accepts (no ARN, revision, status...).
  td_json="$(aws ecs describe-task-definition \
    --task-definition "$(output app ApiTaskDefinitionArn)" \
    --query 'taskDefinition.{containerDefinitions:containerDefinitions,executionRoleArn:executionRoleArn,networkMode:networkMode,requiresCompatibilities:requiresCompatibilities,cpu:cpu,memory:memory,runtimePlatform:runtimePlatform}' \
    --output json)"
  # ".../spendly:<old sha>"  ->  ".../spendly:$TAG"
  td_json="$(sed -E "s#(/$PROJECT:)[a-f0-9]+\"#\\1$TAG\"#" <<<"$td_json")"
  if ! grep -q "/$PROJECT:$TAG\"" <<<"$td_json"; then
    echo "could not set the image tag in the task definition copy" >&2
    exit 1
  fi
  migrate_td="$(MSYS_NO_PATHCONV=1 aws ecs register-task-definition \
    --family "$PROJECT-migrate" --cli-input-json "$td_json" \
    --query 'taskDefinition.taskDefinitionArn' --output text)"

  task_arn="$(MSYS_NO_PATHCONV=1 aws ecs run-task \
    --cluster "$cluster" --task-definition "$migrate_td" \
    --launch-type FARGATE --count 1 \
    --network-configuration "awsvpcConfiguration={subnets=[$subnets],securityGroups=[$sg],assignPublicIp=ENABLED}" \
    --overrides "{\"containerOverrides\":[{\"name\":\"api\",\"command\":[\"$command\"]}]}" \
    --query 'tasks[0].taskArn' --output text)"
  task_id="${task_arn##*/}"
  echo "started $command from $PROJECT:$TAG as task $task_id, waiting until it stops (about 1 minute)..."
  aws ecs wait tasks-stopped --cluster "$cluster" --tasks "$task_arn"
  aws ecs deregister-task-definition --task-definition "$migrate_td" >/dev/null # keep the family tidy

  echo "---- logs ----"
  MSYS_NO_PATHCONV=1 aws logs get-log-events --log-group-name "$(output app LogGroupName)" \
    --log-stream-name "api/api/$task_id" --query 'events[].message' --output text \
    | tr '\t' '\n' || true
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
    # contain changes that are not in commit abc123. So the build always uses
    # the current commit, whatever IMAGE_TAG says.
    if [[ -n "$(git -C "$ROOT_DIR" status --porcelain -- backend)" ]]; then
      echo "backend/ has uncommitted changes; commit them first so the tag matches the code" >&2
      exit 1
    fi
    TAG="$(git -C "$ROOT_DIR" rev-parse --short HEAD)"
    REGISTRY="$(aws sts get-caller-identity --query Account --output text).dkr.ecr.$AWS_REGION.amazonaws.com"
    aws ecr get-login-password | docker login --username AWS --password-stdin "$REGISTRY"
    push_image "$PROJECT" "$ROOT_DIR/backend"
    echo "next: ./infra/release.sh migrate, then ./infra/stack.sh app up"
    ;;

  migrate) run_task /app/migrate ;;
  seed)    run_task /app/seed ;;

  web)
    BUCKET="$(output app WebBucketName)"
    # Vite inlines VITE_API_URL into the JS at build time: the SPA calls
    # http://<alb>/api/... directly (another origin, allowed by CORS).
    (cd "$ROOT_DIR/web" && npm ci && VITE_API_URL="$(output app ApiUrl)" npm run build)
    DIST="$ROOT_DIR/web/dist"
    # Hashed file names never change content: cache for a year.
    aws s3 sync "$DIST/assets" "s3://$BUCKET/assets" \
      --cache-control "public, max-age=31536000, immutable"
    # Other static files (hero.jpg, ...) keep their names: cache for a day.
    aws s3 sync "$DIST" "s3://$BUCKET" --exclude "assets/*" --exclude "index.html" \
      --cache-control "public, max-age=86400"
    # index.html last, so it never points at assets that are not uploaded yet.
    # no-cache: the browser re-checks it on every load and sees a new release.
    aws s3 cp "$DIST/index.html" "s3://$BUCKET/index.html" --cache-control "no-cache"
    echo "web deployed: $(output app AppUrl)"
    ;;

  *) usage ;;
esac
