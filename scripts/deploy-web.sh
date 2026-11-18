#!/usr/bin/env bash
# Build + deploy the standalone chat app (RagWebStack) with the RIGHT API URL baked in.
#
# WHY THIS EXISTS: the Vite app reads its backend URL from VITE_RAG_API_BASE_URL at BUILD time and
# falls back to http://localhost:3000 if it is unset (apps/standalone/src/App.tsx). RagWebStack just
# uploads the pre-built dist, so a `pnpm run build` that forgot the env var silently ships an app that
# POSTs to localhost -> the browser shows "Failed to fetch" while the API itself is perfectly healthy.
# This script removes that footgun: it reads the live /query endpoint from the deployed
# RagRetrievalStack, builds the app against it, verifies the URL is baked into the bundle, then deploys.
#
# Usage:
#   AWS_PROFILE=<your-sso-profile> ./scripts/deploy-web.sh [--no-deploy]
# --no-deploy builds + verifies only (no cdk deploy). Override the API base with API_BASE=<url>.
set -euo pipefail

REGION="${REGION:-eu-west-1}"
cd "$(dirname "$0")/.."

if ! aws sts get-caller-identity --region "$REGION" >/dev/null 2>&1; then
  echo "ERROR: AWS credentials not resolvable. Export them (AWS_PROFILE=<p> or export-credentials) first." >&2
  exit 1
fi

# Read the live /query API base from the deployed RagRetrievalStack (OutputKey starts with
# 'QueryApiEndpoint'). Never typed - always the deployed truth.
if [[ -z "${API_BASE:-}" ]]; then
  API_BASE="$(aws cloudformation describe-stacks --region "$REGION" --stack-name RagRetrievalStack \
    --query "Stacks[0].Outputs[?starts_with(OutputKey,'QueryApiEndpoint')].OutputValue | [0]" --output text 2>/dev/null || true)"
fi
if [[ -z "$API_BASE" || "$API_BASE" == "None" ]]; then
  echo "ERROR: could not read QueryApiEndpoint from RagRetrievalStack. Is it deployed? Or pass API_BASE=<url>." >&2
  exit 1
fi
API_BASE="${API_BASE%/}"   # RagClient appends /query; keep the base with no trailing slash

echo "API base (from RagRetrievalStack): $API_BASE"
echo "Building standalone app..."
( cd frontend && VITE_RAG_API_BASE_URL="$API_BASE" pnpm --filter standalone run build )

# Verify the real URL made it into the bundle and localhost did NOT (the exact bug this guards against).
# Portable host extraction via bash parameter expansion (BSD/macOS sed handles \? differently).
HOST="${API_BASE#*://}"   # strip scheme://
HOST="${HOST%%/*}"        # strip path -> bare host
if ! grep -rq "$HOST" frontend/apps/standalone/dist/assets/*.js; then
  echo "ERROR: built bundle does not contain $HOST - the API URL did not bake in. Aborting." >&2
  exit 1
fi
if grep -rq "localhost:3000" frontend/apps/standalone/dist/assets/*.js; then
  echo "ERROR: built bundle still contains localhost:3000 - would ship a broken app. Aborting." >&2
  exit 1
fi
echo "Verified: $HOST is baked in; no localhost:3000 fallback."

if [[ "${1:-}" == "--no-deploy" ]]; then
  echo "--no-deploy: built + verified only, skipping cdk deploy."
  exit 0
fi

echo "Deploying RagWebStack..."
pnpm exec cdk deploy RagWebStack --context env=dev --context webStack=true --require-approval never
echo
echo "Done. Verify in a browser (from an allowlisted IP): the app should return grounded answers."
