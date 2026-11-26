# 56 — Adversarial review backlog: remaining Medium and Low findings

Status: done (M4 D-165, M8 D-168, L1 D-170, M5 M7 M9 D-157; L6 lives in ticket 55)
Blocked by: none
Plan row: adversarial review 2026-11-18
Spec: ../spec.md

## What to build
Close or consciously decline each item below, 1 commit per item, test first. Take them in order of risk (Medium first). Declining an item needs a decision-log entry. L6 is in ticket 55.

## Done when
Every box is ticked, or struck through with the D- entry that declines it.

### Medium
- [x] **M4** (covered by the 500-path cap, D-165) A truncated GitLab compare loses changes and deletions `[VERIFY]` (does GitLab set `compare_timeout` on truncation?). `ingestion/gitlab_export/gitlab_client.py:117-144`, `adapter.py:76`, `97-109`. Fix: walk the tree when `len(diffs)` reaches the diff limit; test a truncated list without the flag (`test_change_only_sync.py:367-370` covers only the flag).
- [x] ~~**M5**~~ (closed as designed, D-157) `index.updatedAt` is fresh while 1 scope is stale. `src/adapters/dynamo/dynamo-freshness-gate.ts:99-121`, `ingestion/common/lease.py:98-108`, D-74. Fix: write `oldestStaleSince` (minimum `lastGoodSync` of stale scopes) into the watermark and use it in `updatedAt` and `stale`; test that joins a stale scope with `updatedAt`.
- [x] **M7** (covered by D-107 and D-146, D-157) The money backstop cannot see model spend on a system inference profile. `infra/deployment-config.ts:15` accepts `inference-profile/`; `deploy-dev.sh:176-180` only warns. Fix: in `assertDeployableProductionConfig` require `application-inference-profile` for `modelArn` and `answerabilityModelArn`; fail the production review when the `project` tag is not `Active`.
- [x] **M8** ((a) and (c) built, D-168; (b) is ticket 78) Production CI gaps. (a) `.gitlab-ci.yml:24` pipes the pnpm installer to `sh` in jobs that hold production credentials: use a pinned image or Corepack with a checksum (failure-modes P9). (b) The deploy jobs gate only on `$DEPLOYMENT_ENABLED`: add `$CI_COMMIT_REF_PROTECTED == "true"` (D-87 open owner decision; `scripts/deploy-production.ts:94`). (c) The review artifact does not bind the synthesized template or the `cdk diff` (`deploy-production.ts:112`).
- [x] ~~**M9**~~ (declined: all company projects are private; token access is the gate, D-157) Ingestion does not enforce "employee-readable". `visibility` and `archived` are read but unused (D-77). Fix: skip and Tombstone a project whose `visibility` is `private` unless the config allows it; document that the Confluence service account must have an ordinary employee's rights (ADR-0010; S5).

### Low
- [x] ~~**L1**~~ (closed as out of date, D-170) `contextUsagePercent` is about 100 % by construction (only cited passages are counted). `src/adapters/retrieval/s3-vectors-retrieval.ts:149-157`, `handler.ts:173-177`. Rename the field or drop it, with the dashboard and console meter.
- [ ] **L6** `sourceIp` is the proxy's IP. In ticket 55 (attribution).

## Test seam
Per item, as named. Infra items use the fitness tests for their construct.

## Notes
Not in this ticket, because they are not Medium or Low: B1 (secret header, D-95, in build), H1 (accepted risk, ADR-0019; remove the live endpoint and account id from `docs/live-proof-2026-11-18.md` and `bruno/rag-system/environments/dev.bru`), H3 (first sync cannot finish: incremental state), H4 (ticket 55), and the preflight and fixture parts of H5 (the breaker alarm is D-97). Source: `.claude/reports/adversarial-system-review-2026-11-18.md`.

## Comments
- 2026-11-19: open items, checked against the code: M4, M5 (no `oldestStaleSince` in `src/`, `ingestion/`, `infra/`), M7 (`infra/deployment-config.ts` still accepts `inference-profile/`), M8 (a)-(c), M9, L1 (`contextUsagePercent` still in `src/modules/serving/handler.ts`), L6 (ticket 55).
- Owner decisions needed: M8 (a) the pnpm installer (conflicts with the recorded "no Corepack" choice), (b) the protected-ref rule (D-87), (c) binding the template or `cdk diff` into the review artifact; L1 (`contextUsagePercent` is a public contract field).
- 2026-11-25 (orchestrator, read against `d89fb5d`): **M7 covered, no build.** CDK wraps `modelArn` and
  `answerabilityModelArn` in a tagged `CfnApplicationInferenceProfile` (`infra/retrieval-stack.ts:61-63`, D-107), so a
  system profile ARN in `production.json` still gets spend tagged `project`. `pnpm run deploy:review` refuses while the
  `project` cost tag is not Active (D-146). **M5 still open as behaviour, but designed:** a stale scope sets only
  `partial: true` (`ingestion/common/lease.py:107`); `updatedAt` and `stale` ignore its age, as `docs/RUNBOOK.md:221-223`
  and D-74 state. The fix changes `contracts/source-record.contract.json` and `contracts/query-response.contract.json`
  (`updatedAt`, `stale`), so it needs an owner decision: close as designed, build the contract change, or set
  `stale` from `partial`. **M9** waits for the owner: a default skip of `private` GitLab projects can tombstone real
  company content.
- 2026-11-25 (owner): M5 "Close as designed"; M9 "Warn only" (keep indexing, warning event and alarm). Both in D-157.
- 2026-11-25 (owner): M9 then "Log only, no alarm". Built: the adapter reads `visibility` from the existing `GET /projects/:id` (the finding's "read but unused" was out of date: no code read it).
- 2026-11-25 (owner): "All the gitlab repos are private obviously. Its a company gitlab account so no alerts on private if the token has access." M9 declined; the log line of `e8aa8e4` removed.
- 2026-11-26 (owner): M4 cleared to build now.
- 2026-11-26 (owner): M8 (a) "Corepack + checksum" (this reverses the earlier "no Corepack" choice; record
  that in the decision log). M8 (b): a non-protected branch deploys its own preview stack copy in dev,
  named with the branch or a hash; only the protected branch deploys production. Filed as ticket 78, built
  later after owner review. M8 (c) "Bind template hash": store the synthesized template hash in the review
  artifact; the deploy refuses on a mismatch.
- 2026-11-26 (owner): L1 closed as out of date. Live read of `/rag/audit-retrieval`, last 30 days, 120
  answers: `contextUsagePercent` 0 x60, 100 x36, 50 x17, 67 x5, 75 x2. The field is the share of retrieved
  passages the answer cites (`src/modules/serving/handler.ts`, `contextUsagePercent`), not about 100 % by
  construction. Keep the name; state its meaning in the contract and docs.
