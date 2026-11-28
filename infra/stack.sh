#!/usr/bin/env bash
# Create, preview and delete Spendly's CloudFormation stacks.
#
#   ./infra/stack.sh base plan     # preview the change set, change nothing
#   ./infra/stack.sh base up       # create or update the stack, then print its outputs
#   ./infra/stack.sh base status   # print the outputs of a running stack
#   ./infra/stack.sh base down     # delete the stack and wait until it is gone
#
# Environment:
#   AWS_PROFILE   which credentials to use (optional; default chain otherwise)
#   AWS_REGION    defaults to ap-northeast-1
#   ALERT_EMAIL   required for "base plan|up": where budget alerts go (never committed)
set -euo pipefail

STACK_KIND="${1:-}"
ACTION="${2:-}"
PROJECT="spendly"
export AWS_REGION="${AWS_REGION:-ap-northeast-1}"
export AWS_DEFAULT_REGION="$AWS_REGION"
INFRA_DIR="$(cd "$(dirname "$0")" && pwd)"

usage() { sed -n '2,12p' "$0"; exit 1; }

case "$STACK_KIND" in
  base) TEMPLATE="$INFRA_DIR/base.yaml" ;;
  *) usage ;;
esac
STACK_NAME="$PROJECT-$STACK_KIND"

params() {
  if [[ "$STACK_KIND" == base ]]; then
    : "${ALERT_EMAIL:?set ALERT_EMAIL to the address that should receive budget alerts}"
    echo "AlertEmail=$ALERT_EMAIL"
  fi
}

outputs() {
  aws cloudformation describe-stacks --stack-name "$STACK_NAME" \
    --query 'Stacks[0].Outputs[].[OutputKey,OutputValue]' --output table
}

echo "stack: $STACK_NAME  region: $AWS_REGION  account: $(aws sts get-caller-identity --query Account --output text)"

case "$ACTION" in
  plan)
    # A change set shows every create / modify / replace / delete before anything runs.
    aws cloudformation deploy --template-file "$TEMPLATE" --stack-name "$STACK_NAME" \
      --parameter-overrides $(params) --tags Project="$PROJECT" \
      --no-execute-changeset --no-fail-on-empty-changeset >/dev/null
    CS_ID="$(aws cloudformation list-change-sets --stack-name "$STACK_NAME" \
      --query 'reverse(sort_by(Summaries,&CreationTime))[0].ChangeSetId' --output text)"
    aws cloudformation describe-change-set --change-set-name "$CS_ID" \
      --query 'Changes[].ResourceChange.[Action,LogicalResourceId,ResourceType,Replacement]' --output table
    echo "Nothing was changed. Run '$0 $STACK_KIND up' to apply."
    ;;
  up)
    aws cloudformation deploy --template-file "$TEMPLATE" --stack-name "$STACK_NAME" \
      --parameter-overrides $(params) --tags Project="$PROJECT" \
      --no-fail-on-empty-changeset
    outputs
    ;;
  status)
    outputs
    ;;
  down)
    aws cloudformation delete-stack --stack-name "$STACK_NAME"
    echo "deleting $STACK_NAME (RDS takes ~5-10 minutes)..."
    aws cloudformation wait stack-delete-complete --stack-name "$STACK_NAME"
    echo "$STACK_NAME deleted; nothing from it is billed any more."
    ;;
  *) usage ;;
esac
