# Live acceptance: resumable per-scope import (dev, source mock)

For the owner. Every check here runs in the dev account `284455008985`, eu-west-1, on the source mock.
Schedules stay disabled throughout (`syncSchedulesEnabled` is never set; the mock refuses it).
Updated 2026-12-02 for the deployed design: ImportSource and IndexSource (D-265, D-266), the 3 tables (ADR-0024).

## 0. Deploy (done 2026-12-02)

Dev runs commit `ca8b0d8`. It was deployed in the cutover order (`docs/dynamodb-cutover.md`):
RagRetrievalStack first, then RagIngestionStack. Both schedules are `DISABLED`.

Checks L4, L6 and L13 change only the ingestion stack. Redeploy it alone with extra context:

```bash
export OPS_ALERT_EMAIL='<the ops alert address>'   # without it the diff deletes the alert subscription
export EXPECTED_ACCOUNT_ID=284455008985
CTX=(--context sourceMock=true --context gitlabProjects=meridian/handbook --context confluenceSpaces=ENG
     --context anomalyMonitorArn=arn:aws:ce::284455008985:anomalymonitor/514745a1-8f13-4d71-8701-26ccc41fda87)
DEPLOY_STACKS=RagIngestionStack ./scripts/deploy-dev.sh "${CTX[@]}" <extra context> --exclusively            # preview
DEPLOY_STACKS=RagIngestionStack ./scripts/deploy-dev.sh --deploy "${CTX[@]}" <extra context> --exclusively   # deploy
```

Without the anomaly monitor context, the retrieval stack tries to create a 2nd Cost Anomaly monitor.

```bash
IMPORT_SM=$(aws stepfunctions list-state-machines --query "stateMachines[?contains(name,'ImportSourceMachine')].stateMachineArn" --output text)
INDEX_SM=$(aws stepfunctions list-state-machines --query "stateMachines[?contains(name,'IndexSourceMachine')].stateMachineArn" --output text)
STATE=$(aws cloudformation describe-stack-resources --stack-name RagIngestionStack \
  --query "StackResources[?ResourceType=='AWS::DynamoDB::Table' && contains(LogicalResourceId,'FreshnessTable')].PhysicalResourceId" --output text)
start() { aws stepfunctions start-execution --state-machine-arn "$IMPORT_SM" --name "$1-$(date -u +%H%M%S)" --input "{\"source\":\"$1\"}"; }
```

The deployed states, read from the live definitions:

- ImportSource (14): `SelectSource`, `AcquireImport`, `Acquired?`, `Skipped`, `ImportProjectsOrSpaces` (Distributed
  Map), `CleanupRemovedContent`, `ImportResult?`, `Release`, `DrainBeforeRelease` (960 s), `MarkDraining`,
  `NotifyFailure`, `ImportFailed`, `SendIndexRequest`, `RequestSent`.
- Map item (5): `ImportBatch`, `ImportComplete?`, `WaitForRetryAfter`, `ReturnUnsafeWrites`, `ReturnImportResult`.
- IndexSource (10): `AcceptIndexRequest`, `StartIngestionJob`, `RecordIndexJob`, `WaitJob` (60 s), `GetJob`,
  `Finished?`, `FinaliseResult`, `Notify`, `Failed`, `Done`.

The source lock is the item `lock#<source>` in the system state table. Its owner is `import#<run>` or `index#<run>`.

## 1. Checks, in order

Note: the dev deploys of 2026-12-02/03 bundled the working tree, which held the D-269 session's uncommitted ingestion edits.
Those edits change only error messages and comments, so the results stand.

| # | Check | How | Pass when | Status |
|---|---|---|---|---|
| L1 | Both sources import on their own (F1) | `start gitlab; start confluence` | 2 ImportSource runs `SUCCEEDED`; 2 IndexSource runs `<source>-<run>`; both `source#<source>` records move; no `lock#` item stays; both DLQs empty | **Pass**, 2026-12-02 (runs `*-3table-*`) |
| L2 | A failing source does not stop the other (F1, F18) | `start gitlab`; while its Map item runs, set `lock#gitlab` `lockOwner` to `import#manual`; `start confluence` | GitLab: every item returns `unsafe` / `LockLost`; `MarkDraining` fails its `lockOwner = :me` condition (the lock is not this run's, so there is nothing to drain or release) and goes straight to `NotifyFailure` (1 email: "the source lock stays held until its expiry plus 960 s"); no `SendIndexRequest`. Confluence succeeds. Then delete the manual lock item. The `DrainBeforeRelease` path needs the run to still own the lock (seen in L4) | **Pass**, 2026-12-02 (runs `*-l2-234801`; the swap came while 5 items ran and 16 waited). Side effect: the 5 stopped workers keep their checkpoint claims until `expiresAt` (about 16 min). A takeover by hand skips the 960 s wait that protects real runs, so a GitLab run started sooner gets `CheckpointOwned` (L4 run `gitlab-l4-235050`) |
| L3 | Lock held → `Skipped` (F10) | Put `lock#gitlab` with another owner, an `executionArn` and a future `lockExpiresAt`; `start gitlab`. A record without `executionArn` fails `AcquireImport` with `KeyError` (run `gitlab-l3-230142`); every real writer sets it | The run ends in `Skipped`; no importer Lambda call | **Pass**, 2026-12-02 (run `gitlab-l3b-230227`: `acquired: false`, lock unchanged) |
| L4 | Distributed Map at concurrency 5 (F17) | Redeploy with `--context gitlabProjects=meridian/handbook,mock/p1,...,mock/p20 --context 'sourceImport={"gitlab":{"concurrency":5}}' --context sourceMockLatencyMs=5000`; `start gitlab` | `describe-map-run`: `maxConcurrency` 5, 21 items; at most 5 child executions `RUNNING` at once (`list-executions --map-run-arn`); the 20 unknown projects end unreadable; the source record has `partial = true` (D-261) | **Pass**, 2026-12-03 (run `gitlab-l4b-000745`: `maxConcurrency` 5, 21 items, `RUNNING` samples 2, 5, 5, 5, 5, 5, 4, 1, 0; `mock/p1..p20` `ListingUnavailable`; `source#gitlab` `partial: true`). The first try `gitlab-l4-235050` met the L2 claims (`CheckpointOwned`) and showed the full drain path live: `MarkDraining`, `DrainBeforeRelease` 960 s, `Release`, `NotifyFailure` |
| L5 | History events (D-265 history bounds) | `get-execution-history` of each run | 1-round runs, 2026-12-02: ImportSource 31 events, its Map item 11, IndexSource 35 (gitlab) and 38 (confluence) with 1 poll. 1 `StartIngestionJob` retry adds 3 events (L8: 35 → 38). 1 extra Map item round (a `Retry-After` wait, L6) adds 9 events (11 → 20). Still open: events per extra poll, to replace the [VERIFY] estimates in D-265 | Partly done |
| L6 | Durable `Retry-After` (F5) | Redeploy with `--context sourceMockRetryAfterSeconds=900`. The mock closes the API in alternating 900 s windows aligned to UTC half hours; `Retry-After` is the time left. A call sleeps a `Retry-After` that fits its budget (about 780 s), so `start gitlab` in the first 2 min of a closed window (hh:00 or hh:30) | The Map item history shows `WaitForRetryAfter` for the asked seconds and a later `ImportBatch`; the run succeeds | **Pass**, 2026-12-03 (run `gitlab-l6-003014`, started 00:30:14: `ImportBatch` returned `retry` 876 s at 00:30:24; `WaitForRetryAfter` to 00:45:00; `ImportBatch` `complete`; run `SUCCEEDED`). A start at 00:14 (end of a window) slept 44 s inside the call: no durable wait |
| L7 | Children after a parent stop | During L4, `aws stepfunctions stop-execution` on the parent | Record the child statuses (the AWS docs do not say). Either way: no write after the release (owner check) | **Done**, 2026-12-03 (run `gitlab-l7-001003`, stopped 00:10:07 with 5 children running). Map run `ABORTED`; the 16 pending items never started; 4 children finished their in-flight call and `SUCCEEDED` (00:10:11); 1 child was `ABORTED` at 00:10:15 but its Lambda call ran on to 00:10:16.29 and wrote its checkpoint at 00:10:17. No child started a new call. No release runs after a stop, so the lock stayed `import#gitlab-l7-001003` (expiry 12:40:03 + 960 s) and every write came under it. Released by hand (conditional delete) after the last call ended |
| L8 | Busy Knowledge Base (F13) and its error name | Start an ingestion job on the GitLab data source by hand; `start gitlab` | `StartIngestionJob` retries the refusal (up to 3 times, 300 s apart, `INDEX_CAPACITY_RETRY`) and starts after the manual job ends. Record the error name | **Pass**, 2026-12-02. Error `BedrockAgent.ConflictException`, HTTP 409, "Knowledge Base with ID ... already in use": the lock is per KB, not per data source. Seen in L1: `confluence-confluence-3table-1796250901` failed at 22:35:22 while GitLab indexed, retried at 22:40:22, succeeded. A manual job on unchanged mock content ends in about 1 s, so the hand-started job did not collide |
| L9 | Old request refused (F14) | After a newer import, replay an older request (RUNBOOK "Replay an index request") | `AcceptIndexRequest` ends with `LockLost`; the source record does not move | **Pass**, 2026-12-02 (run `replay-l9-20261202T230332Z`; 1 `Notify` email) |
| L10 | Hand release of a lock | Put `lock#confluence` with `lockOwner` `index#drill`; run a conditional delete on `lockOwner = index#drill` (RUNBOOK "Concurrent-sync safety") | The delete succeeds. With another owner in the condition it fails with `ConditionalCheckFailedException` | **Pass**, 2026-12-02 |
| L11 | Removed scope (F7) | After L4, redeploy without `mock/p1..p20`; `start gitlab` | Their checkpoints (and any saved listing) are deleted; `meridian/handbook` is untouched | **Pass**, 2026-12-03 (run `gitlab-l11-l6-001414`: only `scopes/meridian%2Fhandbook.json` remains) |
| L12 | The 3 tables | Questions, feedback, Spend stop, Content pause, an expired conversation | **Pass**, 2026-12-02: 3 tables with TTL; `count#` and `notify-cap#` get a ttl; no `related`; feedback has no `sourceIp`; an expired session gets a new id | **Pass** |

Removed from the earlier list: the `maxWaitSeconds` check (the setting no longer exists; a `Retry-After` wait ends
only at the 12-hour import timeout) and the exact-lookup check (retired, ADR-0024).

F12 (a lost start answer) cannot be forced live; the simulator covers it (`index-source-construct`).
Listing continuation cannot be shown with the mock (1 small tree); `test_resumable_listing` covers it.

## 2. After the checks

1. Record the results under `## Comments` of each ticket.
2. Replace the [VERIFY] event counts in D-265 with the L5 numbers.
3. Record the L7 and L8 results in D-265 and in `docs/system/failure-modes.md`.
4. Delete `ingestion-state/<source>/state.json` in the dev corpus bucket. No code reads these objects any more. **Done** 2026-12-03 (delete markers; the bucket is versioned, so the old versions stay).
5. Redeploy the ingestion stack with the base context only, so dev is back to the 1-project mock. **Done** 2026-12-03.
