#!/usr/bin/env bash
# Create, preview and delete Spendly's CloudFormation stacks.
#
#   ./infra/stack.sh <base|app|cicd> plan     # preview the change set, change nothing
#   ./infra/stack.sh <base|app|cicd> up       # create or update the stack, then print its outputs
#   ./infra/stack.sh <base|app|cicd> status   # print the outputs of a running stack
#   ./infra/stack.sh <base|app|cicd> down     # delete the stack and wait until it is gone
#
# Per session:  base up -> release.sh image -> app up.  Delete: app down -> base down.
# cicd:         created once and kept (IAM only, free). It does not depend on the others.
#
# Environment:
#   AWS_PROFILE    which credentials to use (optional; default chain otherwise)
#   AWS_REGION     defaults to ap-northeast-1
#   ALERT_EMAIL    required for "base plan|up": where budget alerts go (never committed)
#   IMAGE_TAG      for "app plan|up": image to run; defaults to the current git commit
#   DESIRED_COUNT  for "app plan|up": API tasks (0, 1 or 2). Unset = keep the current
#                  value (1 for a new stack), so a CI deploy never resets a demo to 1.
set -euo pipefail

STACK_KIND="${1:-}"
ACTION="${2:-}"
PROJECT="spendly"
export AWS_REGION="${AWS_REGION:-ap-northeast-1}"
export AWS_DEFAULT_REGION="$AWS_REGION"
INFRA_DIR="$(cd "$(dirname "$0")" && pwd)"

usage() { sed -n '2,18p' "$0"; exit 1; }

case "$STACK_KIND" in
  base|app|cicd) TEMPLATE="$INFRA_DIR/$STACK_KIND.yaml" ;;
  *) usage ;;
esac
STACK_NAME="$PROJECT-$STACK_KIND"

# Parameters passed to "cloudformation deploy". A parameter that is left out
# keeps its current value on an existing stack, or the template default.
PARAMS=()
case "$STACK_KIND" in
  base)
    if [[ "$ACTION" == plan || "$ACTION" == up ]]; then
      : "${ALERT_EMAIL:?set ALERT_EMAIL to the address that should receive budget alerts}"
      PARAMS+=("AlertEmail=$ALERT_EMAIL")
    fi
    ;;
  app)
    PARAMS+=("ImageTag=${IMAGE_TAG:-$(git -C "$INFRA_DIR" rev-parse --short HEAD)}")
    if [[ -n "${DESIRED_COUNT:-}" ]]; then PARAMS+=("DesiredCount=$DESIRED_COUNT"); fi
    ;;
esac
# --parameter-overrides needs at least one value, so only add it when there are some.
OVERRIDES=()
if (( ${#PARAMS[@]} )); then OVERRIDES=(--parameter-overrides "${PARAMS[@]}"); fi

outputs() {
  aws cloudformation describe-stacks --stack-name "$STACK_NAME" \
    --query 'Stacks[0].Outputs[].[OutputKey,OutputValue]' --output text
}

echo "stack: $STACK_NAME  region: $AWS_REGION  account: $(aws sts get-caller-identity --query Account --output text)"

case "$ACTION" in
  plan)
    # A change set shows every create / modify / replace / delete before anything runs.
    aws cloudformation deploy --template-file "$TEMPLATE" --stack-name "$STACK_NAME" \
      "${OVERRIDES[@]}" --tags Project="$PROJECT" \
      --capabilities CAPABILITY_NAMED_IAM \
      --no-execute-changeset --no-fail-on-empty-changeset >/dev/null
    CS_ID="$(aws cloudformation list-change-sets --stack-name "$STACK_NAME" \
      --query 'reverse(sort_by(Summaries,&CreationTime))[0].ChangeSetId' --output text)"
    # Plain text, not a table: tables break when run from PowerShell.
    # Replacement=True means the resource is deleted and re-created.
    aws cloudformation describe-change-set --change-set-name "$CS_ID" \
      --query 'Changes[].ResourceChange.[Action,LogicalResourceId,ResourceType,Replacement]' --output text
    echo "Nothing was changed. Run '$0 $STACK_KIND up' to apply."
    ;;
  up)
    aws cloudformation deploy --template-file "$TEMPLATE" --stack-name "$STACK_NAME" \
      "${OVERRIDES[@]}" --tags Project="$PROJECT" \
      --capabilities CAPABILITY_NAMED_IAM \
      --no-fail-on-empty-changeset
    outputs
    ;;
  status)
    outputs
    ;;
  down)
    if [[ "$STACK_KIND" == app ]]; then
      # S3 refuses to delete a bucket that still holds objects.
      BUCKET="$PROJECT-web-$(aws sts get-caller-identity --query Account --output text)"
      aws s3 rm "s3://$BUCKET" --recursive --quiet 2>/dev/null || true
    fi
    aws cloudformation delete-stack --stack-name "$STACK_NAME"
    echo "deleting $STACK_NAME (base: RDS ~5-10 min; app: ~3-5 min)..."
    aws cloudformation wait stack-delete-complete --stack-name "$STACK_NAME"
    echo "$STACK_NAME deleted; nothing from it is billed any more."
    ;;
  *) usage ;;
esac
