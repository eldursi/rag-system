# Current handoff — next agent

**As of 2026-09-23, branch `fix/final-review-findings`: local implementation is green and
pushed; no deployment is authorised by this handoff.** This document is the concise operational
status for the next agent. It does not erase the historical dev-deployment records elsewhere in
the repository; those records must be independently checked in the intended AWS account before
they are used as current evidence.

## Start here

1. Confirm `git status --short --branch` and that `HEAD` is on the intended branch.
2. Read this file, then `IMPLEMENTATION_HANDOFF.md`, `docs/PROJECT-PLAN.md`, and decisions
   D-26 through D-35 in `docs/decision-log.md`.
3. Do **not** deploy, alter an AWS account, populate a secret, or replace a non-routable
   placeholder without an explicit owner instruction. The GitLab URL may remain the checked-in
   placeholder until the real destination project is available.

## Latest completed local tracer slices

| Slice | Commit | What is now true locally |
|---|---|---|
| Durable freshness signal | `c34b972` | The CloudWatch freshness heartbeat is emitted only after `MarkFresh` persists the source watermark. A DynamoDB failure therefore cannot make stale evidence look fresh. |
| Query deadline | `812f64b` | The query handler derives a deadline before Lambda's 25-second hard stop, aborts the composed AWS clients, returns an audited typed `retrieval/timeout` response (HTTP 504), and retains time for audit. |
| Docs/config reconciliation | `526d3b5` | The documented/default agentic cap is 10 UTC-day requests; the Backstage instructions use `discoveryApi` and include the needed proxy setting. |
| Workflow regression | `58fff1c` | The synthesized state machine test pins `MarkFresh → PublishWatermark → ReleaseLock`. |

The **watermark** is the durable per-source proof that a complete export was indexed successfully:
source capture time, workflow/job identity, and indexed time. Query admission fails closed if a
configured source has no watermark, is paused, or is older than 28 hours.

## Validation actually run on this branch

- Root TypeScript typecheck and lint: passed.
- Root test suite: **316 passed, 1 existing TODO**.
- CDK synthesis: passed (no deployment); CDK reported its normal feature-flag/cross-stack warning.
- Ingestion suite: **166 passed**.
- Frontend typecheck, tests, and production build: passed (**56 frontend tests**).
- Focused freshness, deadline, fake-cost-guard, router, and serving tests: passed.

`mkdocs build --clean --strict` was not rerun in this final slice because the checked-in
`.venv-docs` interpreter target is missing. Recreate an isolated temporary environment using
`requirements-docs.txt`, as documented in `IMPLEMENTATION_HANDOFF.md`, then run the strict build
before treating documentation validation as complete.

## Work still left — do not call this production-ready

### Destination-account acceptance (requires owner access and evidence)

1. Replace only the documented non-secret placeholders in the reviewed deployment configuration:
   destination account, approved source scope, real protected GitLab project/runner and CI
   variables, model profile, allowed CIDRs, and confirmed operations-alert recipient. Follow
   `manual-cdk-deployment.md` and `deployment/README.md`; production remains GitLab-CI-only.
2. Complete account prerequisites: bootstrap, Bedrock model access, Lambda concurrency quota,
   cost-allocation-tag activation, and SNS subscription confirmation.
3. Run the actual GitLab CI pipeline and prove its required Backstage package job fails when it
   should. A valid YAML file is not CI evidence.
4. Deploy only when explicitly authorised, then capture the required real evidence: source sync,
   watermark/stale-close and urgent-pause drills, concurrent manual/nightly sync behaviour,
   Exact Match legacy-row migration, audit/retention/TTL/restore and budget-breaker drills, and
   authenticated/logged-out Backstage host behaviour.
5. Use a real approved corpus to perform the architecture cutover work: frozen snapshot,
   side-by-side questions, written owner go/no-go, reversible flip, soak, then only later retire
   the legacy stack.

### Remaining local engineering / documentation follow-up

- The highest-value unresolved reliability change is a second scheduled sync with deliberate
  timing slack. The present 24-hour schedule plus four-hour workflow limit exactly consumes the
  28-hour freshness allowance; one missed or incomplete run closes answering.
- Implement source-age monitoring and fix the unreachable export-DLQ / incomplete-workflow alarm
  coverage. The current execution-failure alarm cannot prove a successful-but-incomplete export.
- Decide and pin the optional docs/web stack-set behaviour (asset-dependent synthesis vs explicit
  context), with a test. This is the remaining Phase-0 item in
  `docs/plans/post-review-remediation-plan.md`.
- Run strict MkDocs in a newly created temporary virtual environment and record the result. Do not
  repair or rely on the stale copied `.venv-docs`.
- Before general availability, complete the parked evaluation gate: owner-curated real query set,
  calibrated metrics, answer-quality judge, CI gate, and promotion record. The experimental trial
  and general-use gates are intentionally different.

## Guardrails that remain settled

- 28-hour freshness and urgent withdrawal pause **every** answer path; resume needs verified
  S3, Exact Match, and semantic-retrieval removal evidence.
- Agentic daily cap defaults to **10** per UTC day. Exact Match does not consume it. Do not raise
  it without measured token-cost and shared-cap fairness review.
- Attachment capture stays explicit-off; text-only GitLab/Confluence is the current scope.
- Keep ports/adapters, typed `Result` values, AWS-free core/modules, a bounded agent loop, and
  fail-closed audit semantics. Do not reopen those decisions without an ADR/owner decision.

## Useful references

- `DEPLOY.md` and `manual-cdk-deployment.md` — manual/local versus protected production paths.
- `docs/RUNBOOK.md` — drill procedures and expected operational behaviour.
- `docs/PROJECT-PLAN.md` — detailed board and acceptance state.
- `docs/plans/post-review-remediation-plan.md` — sequenced remaining local hardening.
- `deployment/README.md` — production configuration and GitLab CI contract.
