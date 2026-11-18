# 11 — Remove the IP allowlist

Status: done
Blocked by: none
Plan row: R10
Spec: ../spec.md

## What to build
Delete the IP allowlist: resource-policy statements and props in the query construct, context parsing, the `allowedCidrs` production config key, IP detection in `scripts/deploy-dev.sh`, related smoke-script handling, and tests that pin it. Keep reserved concurrency, throttling and the cost cap. Write a new ADR superseding ADR-0009 that records the owner-accepted risk: a public, unauthenticated API stated as a confidentiality risk, not only a cost risk: anyone who finds the URL can read the whole approved corpus through answers and Citations, and post feedback. The ADR names the cheapest available control (the Backstage proxy adds a secret header that the API checks) and a private API Gateway endpoint reached through an `execute-api` VPC endpoint (https://docs.aws.amazon.com/apigateway/latest/developerguide/apigateway-private-apis.html), and records that the owner chose to keep the API public for now (2026-11-18).

## Done when
- [ ] No `allowedCidrs` remains in code, configuration or live docs (ADR history excepted).
- [ ] `query-api.fitness` updated together with the new ADR.
- [ ] The new ADR states the audit policy: answered requests fail closed (no audit, no answer); rejected requests are logged best effort.
- [ ] Deploy guides no longer mention IP detection.
- [ ] AGENTS.md and the live architecture docs state that Backstage is the intended route, not an enforced boundary.
- [ ] Green checkpoint: `pnpm run check` (`npm run check` until ticket 00c is done), both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Infrastructure (query-api fitness, deployment-config tests).

## Notes
Authentication is out of scope (owner decision 2026-11-18).

## Comments

2026-11-18 (implementer): done. ADR-0019 supersedes ADR-0009 (ADR-0009 marked superseded); decision log D-48 added, D-15 marked superseded.
- Removed: resource policy and `allowedCidrs` prop in the query construct, `parseCidrs`/`DEFAULT_ALLOWED_CIDRS`/CIDR validation in `infra/config.ts`, the key in `infra/app.ts`, `infra/retrieval-stack.ts`, `infra/deployment-config.ts` and `deployment/production.json`, IP detection in `scripts/deploy-dev.sh`, 403 "allowlist" wording in smoke/live-eval scripts and the UI.
- `query-api.fitness` now pins "no resource policy" in both stacks and scans infra/src/scripts/deployment for `allowedCidrs`/`aws:SourceIp`. A production config that still carries `allowedCidrs` fails (exact-key check).
- The query construct has a marked single place for ticket 52's `apiProtection` switch (comment above `new RestApi`).
- Counts: vitest 544 passed + 1 todo in 65 files (baseline 546: two allowlist tests removed, one added); ingestion 189 OK; mkdocs build --strict exit 0; `npm run check` ok. Eval suite not run (coordinator runs it).
- Deviation: the production template now has 5 placeholder fields, not 6; tests updated to 5 and 2 (derived counts, not weakened). Historical docs (ADR history, review-log, plans, handoffs, PROJECT-PLAN, ticket docs) still mention the allowlist by design.
