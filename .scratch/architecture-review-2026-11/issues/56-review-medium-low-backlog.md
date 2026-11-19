# 56 — Adversarial review backlog: remaining Medium and Low findings

Status: ready-for-agent
Blocked by: none
Plan row: adversarial review 2026-11-18
Spec: ../spec.md

## What to build
Close or consciously decline each item below, 1 commit per item, test first. Take them in order of risk (Medium first). Declining an item needs a decision-log entry. M3, L5 and L6 are in ticket 55; M5's RUNBOOK sentence is in ticket 54.

## Done when
Every box is ticked, or struck through with the D- entry that declines it.

### Medium
- [x] **M1** (done 2026-11-18, D-105) A `TransactionConflict` cancellation of the cost transaction gives a 502 instead of a retry. `src/adapters/dynamo/dynamo-cost-guard.ts:101-113` (`classify` maps only `ConditionalCheckFailed`); client makes 1 attempt (`src/adapters/dynamo/client.ts:14`, `aws-client-config.ts:10`). Fix: retry 1 or 2 times on `TransactionConflict`; test in `dynamo-cost-guard.test.ts`.
- [x] **M2** (done 2026-11-18, D-105) The answer text after 5,000 characters ships without grounding, and the `input-truncated` trace is dropped. `guardrails-grounding.ts:44`, `82`, `112-118`, `150`; `answer-policy.ts:93` (search with `grep -a`); `handler.ts:235`; `generationMaxTokens` up to 4,096 (`config.ts:105`). Fix: refuse or cut at the checked length when the guard content was truncated, or cap the tokens; test `AnswerPolicy` with guard content over 5,000 characters.
- [ ] **M4** A truncated GitLab compare loses changes and deletions `[VERIFY]` (does GitLab set `compare_timeout` on truncation?). `ingestion/gitlab_export/gitlab_client.py:117-144`, `adapter.py:76`, `97-109`. Fix: walk the tree when `len(diffs)` reaches the diff limit; test a truncated list without the flag (`test_change_only_sync.py:367-370` covers only the flag).
- [ ] **M5** `index.updatedAt` is fresh while 1 scope is stale. `src/adapters/dynamo/dynamo-freshness-gate.ts:99-121`, `ingestion/common/lease.py:98-108`, D-74. Fix: write `oldestStaleSince` (minimum `lastGoodSync` of stale scopes) into the watermark and use it in `updatedAt` and `stale`; test that joins a stale scope with `updatedAt`.
- [x] **M6** (done 2026-11-18, D-105) The legacy `RagStack` is synthesized on every `cdk synth` with weaker controls. `infra/app.ts:132-143`, `202-207`; `infra/constructs/query-api-construct.ts:269-275` (`bedrock:AgenticRetrieveStream` on `*`); `cost-control-construct.ts:192-201`. Fix: build it only under `--context legacyStack=true`, or remove it. Note: `tests/fitness/cost-controls.fitness.test.ts` ("the legacy RagStack still synthesizes without an ops topic") then changes with its D- entry.
- [ ] **M7** The money backstop cannot see model spend on a system inference profile. `infra/deployment-config.ts:15` accepts `inference-profile/`; `deploy-dev.sh:176-180` only warns. Fix: in `assertDeployableProductionConfig` require `application-inference-profile` for `modelArn` and `answerabilityModelArn`; fail the production review when the `project` tag is not `Active`.
- [ ] **M8** Production CI gaps. (a) `.gitlab-ci.yml:24` pipes the pnpm installer to `sh` in jobs that hold production credentials: use a pinned image or Corepack with a checksum (failure-modes P9). (b) The deploy jobs gate only on `$DEPLOYMENT_ENABLED`: add `$CI_COMMIT_REF_PROTECTED == "true"` (D-87 open owner decision; `scripts/deploy-production.ts:94`). (c) The review artifact does not bind the synthesized template or the `cdk diff` (`deploy-production.ts:112`). (d) The awscli item is done in D-97.
- [ ] **M9** Ingestion does not enforce "employee-readable". `visibility` and `archived` are read but unused (D-77). Fix: skip and Tombstone a project whose `visibility` is `private` unless the config allows it; document that the Confluence service account must have an ordinary employee's rights (ADR-0010; S5).
- [x] **M10** (done 2026-11-18, D-105) The audit-failure alarm does not cover the fail-closed path. `src/adapters/serving/lambda-handler.ts:120`, `168` (`handleQuery` gets the raw `auditLog`); `infra/constructs/observability-construct.ts:62-67`, `141-146`. Fix: pass the wrapped port to `handleQuery`; test in `lambda-handler.test.ts`.

### Low
- [ ] **L1** `contextUsagePercent` is about 100 % by construction (only cited passages are counted). `src/adapters/retrieval/s3-vectors-retrieval.ts:149-157`, `handler.ts:173-177`. Rename the field or drop it, with the dashboard and console meter.
- [x] **L2** (done 2026-11-18, D-105) A lost manifest leaves orphans. `infra/ingestion-stack.ts:69-73` (no versioning), `ingestion/gitlab_export/adapter.py:32-33`, `confluence_export/adapter.py:57-58`. Fix: enable versioning on `ingestion-state/`.
- [ ] **L3** The lease compares ISO strings; `utc_iso` drops a zero fraction. `ingestion/common/engine.py:557`, `lease.py:54`. Fix: `timespec="microseconds"`; test the sort.
- [x] **L4** (done 2026-11-18, D-105) The answerability judge fails open and logs nothing. `answer-policy.ts:87-92`, `bedrock-answerability.ts:54`. Fix: log `answerability/backend-unavailable` to the audit trace.
- [x] ~~**L5**~~ (declined 2026-11-18, D-105: alarm minimum stays 5, see O3; the flood part is ticket 55) Audit metrics are easy to pollute (429 floods add `outcome: error`; 5 out-of-corpus questions trip `RefusalRateAlarm`). In ticket 55 for the flood; the alarm minimum is here: decide a threshold or accept as noise.
- [ ] **L6** `sourceIp` is the proxy's IP. In ticket 55 (attribution).
- [x] **L7** (done 2026-11-18, D-105) Corpus authors can steer public answers (planted text passes grounding). Fix: add a note to ADR-0010 (docs only); related S4, ticket 15.
- [x] **L8** (done 2026-11-18, D-105; `related` stays as D-89 records it) The frontend `toRagAnswer` drops `related` (D-89), and `infra/ui/index.html` never shows `index.stale` or `partial`. Fix: render both in the dev console; parse `related` in the frontend or record the decision.

## Test seam
Per item, as named. Infra items use the fitness tests for their construct.

## Notes
Not in this ticket, because they are not Medium or Low: B1 (secret header, D-95, in build), H1 (accepted risk, ADR-0019; remove the live endpoint and account id from `docs/live-proof-2026-11-18.md` and `bruno/rag-system/environments/dev.bru`), H3 (first sync cannot finish: incremental state), H4 (ticket 55), and the preflight and fixture parts of H5 (the breaker alarm is D-97). Source: `.claude/reports/adversarial-system-review-2026-11-18.md`.

## Comments

2026-11-18 (implementer, ticket 56): done M1, M2, M6, M10, L2, L4, L7, L8; L5 declined (D-105).
M8 (d) was already closed by D-97. No other item was already closed by D-94 to D-103.
Deferred, so Status stays ready-for-agent:
- M4, M5, L3 and the M9 code check (skip and Tombstone private projects): ticket 54 owns `ingestion/`. The M9 doc part is in the ADR-0010 amendment.
- M7: ticket 26 owns `infra/deployment-config.ts`.
- M8 (a) the pnpm installer (conflicts with the recorded "no Corepack" choice), (b) the protected-ref rule (D-87, open owner decision), (c) binding the template or `cdk diff` into the review artifact: owner decisions. The CI is untested in its host.
- L1: `contextUsagePercent` is a public contract field (contract, frontend, dashboard, console). A rename or a drop needs an owner decision.
- L6: ticket 55.

Deviation: M2 refuses an answer longer than 5,000 characters (the guardrail still runs on the first 5,000) instead of capping tokens; the token range in `infra/config.ts` is unchanged.
Checks: `pnpm run check` exit 0, vitest 821 passed + 1 todo in 86 files (15 new tests, 1 new file); `mkdocs build --strict` exit 0. Ingestion and eval suites not run (no `ingestion/` change; the guard refuses the eval command).
- Doc check 2026-11-18 (consistency lint row 1.4): tickets 54 (D-101) and 26 (D-104) are done and closed none of M4, M5, L3, M7. These 4 items are now unowned; build them here or file a ticket.
- 2026-11-19: stays `ready-for-agent`; evidence is partial. Done: M1, M2, M6, M10, L2, L4, L7, L8 (D-105); L5 declined (D-105). Still unticked and unbuilt, checked against the code today: M4, M5 (no `oldestStaleSince` in `src/`, `ingestion/`, `infra/`), M7 (`infra/deployment-config.ts` still accepts `inference-profile/`), M8 (a)-(c), M9, L1 (`contextUsagePercent` still in `src/modules/serving/handler.ts`), L3, L6 (ticket 55).
