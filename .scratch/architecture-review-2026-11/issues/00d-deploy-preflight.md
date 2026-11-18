# 00d — Deploy preflight for a new AWS account

Status: done
Blocked by: 00c
Plan row: R27 (agent ready)
Spec: ../spec.md

## What to build
Add `./scripts/deploy-dev.sh --preflight` that checks, without changing anything, every account-level input a deploy needs, and prints the fix for each failure: AWS identity matches the expected account (new dev CDK context `expectedAccountId`, same meaning as the existing production-config key in `infra/deployment-config.ts`); region is eu-west-1; CDK bootstrap stack exists; each configured model is usable: resolve each configured inference profile with `aws bedrock get-inference-profile`, then call `aws bedrock get-foundation-model-availability` with each returned base model id and require `authorizationStatus` AUTHORIZED, `entitlementAvailability` AVAILABLE and `agreementAvailability.status` AVAILABLE; report `regionAvailability` but do not fail on it, because some models run only through `eu.` profiles (for Anthropic, a missing use case points to `PutUseCaseForModelAccess` or the console); the `project` cost-allocation tag status is reported as a WARNING only, because AWS shows a tag only after tagged resources exist and, in an Organization, only the management account can activate it; `opsAlertEmail` is set. `--deploy` runs the preflight first.

## Done when
- [ ] `--preflight` makes no changes (only read API calls; test with a stubbed AWS CLI).
- [ ] Each failed check prints its fix; a stubbed run with a wrong account id, missing bootstrap and an unavailable base model behind an inference profile fails with 3 fix lines; an inactive cost tag prints a warning and does not fail.
- [ ] `--deploy` refuses to continue when preflight fails.
- [ ] Green checkpoint: `pnpm run check` (`npm run check` until ticket 00c is done), both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Script test with a stubbed `aws` command.

## Notes
Model access is enabled on first use in commercial Regions; Anthropic models before Claude Opus 4.7 need a one-time use case: https://docs.aws.amazon.com/bedrock/latest/userguide/model-access.html . Research: `../reports/agent-ready-repo.md` (2026-11-18).

## Comments
2026-11-18 (D-67): `--preflight` and the preflight-before-`--deploy` gate added to `scripts/deploy-dev.sh` (new functions `preflight_deploy`, `pf_*`; calls `check_model_residency`). New `tests/deploy-preflight-cli.test.ts` (9 tests, fake `aws`). Checkpoint: `pnpm run check` exit 0 (vitest 602 passed + 1 todo in 74 files); ingestion 238 OK; `mkdocs build --strict` OK; eval suite not run (guard). Deviations: expectedAccountId and opsAlertEmail come from `--context` args or env vars EXPECTED_ACCOUNT_ID / OPS_ALERT_EMAIL (dev has no CDK context file); `--deploy` now requires both. Cost tag uses `aws ce list-cost-allocation-tags` (us-east-1). Anthropic use case uses `get-use-case-for-model-access`.
