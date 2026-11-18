#!/usr/bin/env bash
# Dev deploy helper for the S3 Vectors engine (RagIngestionStack + RagRetrievalStack).
#
# WHY THIS EXISTS: RagRetrievalStack needs a context value on EVERY deploy or it self-breaks -
#   --context modelArn=<eu. inference-profile ARN>   (omitted -> query Lambda 502s at cold start:
#                                                     "missing required env var: MODEL_ARN")
# The default is intentionally fail-fast, which makes it very easy to drop the flag on a redeploy
# and take the live API down. This script removes that footgun: it reads the model ARN LIVE from
# Bedrock (never typed), then diffs+deploys.
#
# Usage:
#   AWS_PROFILE=<your-sso-profile> ./scripts/deploy-dev.sh [--deploy] [extra cdk context flags...]
# Without --deploy it only runs `cdk diff` (safe default: look before you leap).
# Override auto-detection with env vars if you need to:
#   MODEL_ARN=<arn>         skip the live Bedrock lookup (e.g. the tagged application inference
#                           profile, docs/17_secrets_and_tokens.md)
#   MODEL_PROFILE_ID=<id>   which eu. inference profile to look up (default: the current generation model)
#   ANSWERABILITY_MODEL_ARN=<arn>  optional cheaper model for the answerability judge (default: MODEL_ARN)
#   REGION=eu-west-1        target region (default eu-west-1; the stack enforces eu-west-1 anyway)
set -euo pipefail

REGION="${REGION:-eu-west-1}"
STACKS="RagIngestionStack RagRetrievalStack"
cd "$(dirname "$0")/.."

# Model residency (D-56): resolve every model ARN through GetInferenceProfile and refuse any
# destination region outside the allowed European set (infra/model-residency.ts). Prints each
# model's destination regions. Arguments: <name>=<arn> pairs. A function so the deploy preflight
# can call it on its own.
check_model_residency() {
  pnpm exec tsx infra/model-residency.ts "$@"
}

# Fail early with a clear message if credentials are not resolvable (the classic cdk
# "Unable to resolve AWS account" trap). AWS_PROFILE or exported creds must be present.
if ! aws sts get-caller-identity --region "$REGION" >/dev/null 2>&1; then
  echo "ERROR: AWS credentials not resolvable. Export them first, e.g.:" >&2
  echo '  eval "$(aws configure export-credentials --profile <your-profile> --format env)"' >&2
  echo "or run with AWS_PROFILE=<your-profile> $0" >&2
  exit 1
fi

# 1) Model ARN - read LIVE from Bedrock (invariant: never type an inference-profile ARN). Looks up
#    MODEL_PROFILE_ID (default: the eu. Sonnet 4.5 profile, the current generation model); set
#    MODEL_ARN to skip the lookup. The stack refuses non-EU (global./us./...) profiles.
MODEL_PROFILE_ID="${MODEL_PROFILE_ID:-eu.anthropic.claude-sonnet-4-5-20250929-v1:0}"
if [[ -z "${MODEL_ARN:-}" ]]; then
  MODEL_ARN="$(aws bedrock list-inference-profiles --region "$REGION" \
    --query "inferenceProfileSummaries[?inferenceProfileId=='$MODEL_PROFILE_ID'].inferenceProfileArn | [0]" \
    --output text 2>/dev/null || true)"
fi
if [[ -z "$MODEL_ARN" || "$MODEL_ARN" == "None" ]]; then
  echo "ERROR: could not read the $MODEL_PROFILE_ID inference-profile ARN from Bedrock in $REGION." >&2
  echo "       Enable Bedrock model access, or pass MODEL_ARN=<arn> explicitly." >&2
  exit 1
fi

echo "Region:       $REGION"
echo "Model ARN:    $MODEL_ARN"
echo "Stacks:       $STACKS"
echo

echo ">> Model residency check"
check_model_residency "modelArn=$MODEL_ARN" ${ANSWERABILITY_MODEL_ARN:+"answerabilityModelArn=$ANSWERABILITY_MODEL_ARN"}
echo

CTX=(--context env=dev --context "modelArn=$MODEL_ARN")
if [[ -n "${ANSWERABILITY_MODEL_ARN:-}" ]]; then
  echo "Judge model:  $ANSWERABILITY_MODEL_ARN"
  CTX+=(--context "answerabilityModelArn=$ANSWERABILITY_MODEL_ARN")
fi

MODE="diff"
EXTRA=()
for arg in "$@"; do
  if [[ "$arg" == "--deploy" ]]; then MODE="deploy"; else EXTRA+=("$arg"); fi
done

if [[ "$MODE" == "deploy" ]]; then
  echo ">> cdk deploy $STACKS (with the required context)"
  pnpm exec cdk deploy $STACKS --require-approval any-change "${CTX[@]}" ${EXTRA[@]+"${EXTRA[@]}"}
  echo
  echo ">> Smoke test the deployed endpoint:"
  # Match the output by PREFIX, not the full auto-generated key: CDK appends a path-derived hash
  # (QueryApiEndpoint0403CC38) that changes if the construct is ever renamed or moved. A pasted
  # command that silently returns "None" is worse than one that fails loudly.
  echo '   RAG_BASE_URL="$(aws cloudformation describe-stacks --region '"$REGION"' \'
  echo '     --stack-name RagRetrievalStack \'
  echo '     --query "Stacks[0].Outputs[?starts_with(OutputKey,'"'"'QueryApiEndpoint'"'"')].OutputValue | [0]" --output text)" pnpm run smoke'
else
  echo ">> cdk diff $STACKS (pass --deploy to actually deploy)"
  pnpm exec cdk diff $STACKS "${CTX[@]}" ${EXTRA[@]+"${EXTRA[@]}"}
fi
