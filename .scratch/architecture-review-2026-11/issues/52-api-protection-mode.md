# 52 — API protection as configuration, matching the target account's pattern

Status: done
Blocked by: 11
Plan row: R10 (access)
Spec: ../spec.md

## What to build
The deployer may change only configuration, so the protection pattern the target account already uses for APIs behind Backstage must be built here first. Add a context setting `apiProtection` to the query construct with `none` (the behaviour after ticket 11 removes the IP allowlist; used in the test account) and the ONE mode the target account uses, as reported by the deployer-side agent (see `deployment/deployer-questions.md`, moved there in D-110). Likely candidates, to be confirmed, not all built: (a) IAM authorization, with the Backstage backend signing requests (SigV4); (b) a private API reached through an `execute-api` VPC endpoint and a resource policy on `aws:SourceVpce`; (c) a shared secret header added by the Backstage proxy and checked by a Lambda authorizer; (d) an API key with a usage plan, only together with another mode (AWS: "Don't use API keys for authentication or authorization to control access to your APIs"). The deployer then sets `apiProtection` and its inputs (for example the VPC endpoint id or role ARN) in the deploy config only. Update the ADR from ticket 11 to record the chosen mode.

## Done when
- [ ] The construct synthesizes with `apiProtection = none` and with the chosen mode (fitness tests for each).
- [ ] The chosen mode's inputs are listed in the deploy guide as deployer-editable settings (ticket 00e).
- [ ] A test proves an unauthenticated request is refused in the chosen mode.
- [ ] The ADR from ticket 11 records the chosen mode and why.
- [ ] Green checkpoint: `pnpm run check` (`npm run check` until ticket 00c is done), both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Infrastructure (query-api fitness) + one live check in the test account.

## Notes
Needs info: the protection pattern used by the other APIs in the target account, from the deployer-side agent. Ask early: it is code, so it must be built before handoff. Private APIs: https://docs.aws.amazon.com/apigateway/latest/developerguide/apigateway-private-apis.html ; IAM authorization: https://docs.aws.amazon.com/apigateway/latest/developerguide/permissions.html

## Comments

- 2026-11-18 (implementer): Built the switch with mode `none` only, per owner decision. Registry `infra/api-protection.ts`; construct, retrieval stack context and deployment config derive from it. D-63. Second mode is a follow-up ticket, so the "chosen mode" Done-when items (refusal test, mode inputs in the deploy guide, ADR records the mode) are deferred; `deployment/README.md` documents the setting. Tests: `tests/api-protection.test.ts`, additions to `tests/deployment-config.test.ts` and `tests/query-api-construct-required.test.ts`.
- 2026-11-18 (implementer, D-95, ADR-0020): The second mode exists: `secret-header` (option (c), checked in the query Lambda rather than a Lambda authorizer). `RagRetrievalStack` creates the `ProxySecret` secret; the Lambda reads it once per cold start through the Parameters and Secrets extension and refuses a missing or wrong `x-rag-proxy-secret` with 403 `request/forbidden` before the cost guard; the Backstage backend plugin sends `rag.proxySecret`. `none` stays the default. This closes the "refusal test" and "ADR records the mode" items for this mode. It does not confirm the target account's pattern: the deployer still confirms it, and IAM or a private API would be a third mode with its own ADR. Not covered: `scripts/smoke.mjs`, the live eval, the scheduled evaluation and the query console send no header. Checks: `pnpm run check` exit 0 (vitest 758 passed + 1 todo in 84 files); frontend build, test (89 + 27) and `backstage:check` (33 + 19) exit 0; `mkdocs build --strict` exit 0.
