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

| # | Check | How | Pass when | Status |
|---|---|---|---|---|
| L1 | Both sources import on their own (F1) | `start gitlab; start confluence` | 2 ImportSource runs `SUCCEEDED`; 2 IndexSource runs `<source>-<run>`; both `source#<source>` records move; no `lock#` item stays; both DLQs empty | **Pass**, 2026-12-02 (runs `*-3table-*`) |
| L2 | A failing source does not stop the other (F1, F18) | `start gitlab`; while its Map item runs, set `lock#gitlab` `lockOwner` to `import#manual`; `start confluence` | GitLab: the worker raises `LockLost`, then `MarkDraining`, `DrainBeforeRelease` (960 s), `NotifyFailure` (1 email), no `SendIndexRequest`. Confluence succeeds. Then delete the manual lock item | Open |
| L3 | Lock held → `Skipped` (F10) | Put `lock#gitlab` with another owner and a future `lockExpiresAt`; `start gitlab` | The run ends in `Skipped`; no Lambda call | Open |
| L4 | Distributed Map at concurrency 5 (F17) | Redeploy with `--context gitlabProjects=meridian/handbook,mock/p1,...,mock/p20 --context 'sourceImport={"gitlab":{"concurrency":5}}' --context sourceMockLatencyMs=5000`; `start gitlab` | `describe-map-run`: `maxConcurrency` 5, 21 items; at most 5 child executions `RUNNING` at once (`list-executions --map-run-arn`); the 20 unknown projects end unreadable; the source record has `partial = true` (D-261) | Open |
| L5 | History events (D-265 history bounds) | `get-execution-history` of each run | 1-round runs, 2026-12-02: ImportSource 31 events, its Map item 11, IndexSource 35 (gitlab) and 38 (confluence) with 1 poll. Still open: events per extra round (L6) and per extra poll, to replace the [VERIFY] estimates in D-265 | Partly done |
| L6 | Durable `Retry-After` (F5) | Redeploy with `--context sourceMockRetryAfterSeconds=900`; `start gitlab` | The Map item history shows `WaitForRetryAfter` for 900 s and a later `ImportBatch`; the run succeeds | Open |
| L7 | Children after a parent stop | During L4, `aws stepfunctions stop-execution` on the parent | Record the child statuses (the AWS docs do not say). Either way: no write after the release (owner check) | Open, [VERIFY] |
| L8 | Busy Knowledge Base (F13) and its error name | Start an ingestion job on the GitLab data source by hand; `start gitlab` | `StartIngestionJob` retries the refusal (up to 3 times, 300 s apart, `INDEX_CAPACITY_RETRY`) and starts after the manual job ends. Record the error name (`BedrockAgent.ConflictException`?) | Open, [VERIFY] |
| L9 | Old request refused (F14) | After a newer import, replay an older request (RUNBOOK "Replay an index request") | `AcceptIndexRequest` ends with `LockLost`; the source record does not move | Open |
| L10 | Hand release of a lock | Put `lock#confluence` with `lockOwner` `index#drill`; run a conditional delete on `lockOwner = index#drill` (RUNBOOK "Concurrent-sync safety") | The delete succeeds. With another owner in the condition it fails with `ConditionalCheckFailedException` | Open |
| L11 | Removed scope (F7) | After L4, redeploy without `mock/p1..p20`; `start gitlab` | Their checkpoints (and any saved listing) are deleted; `meridian/handbook` is untouched | Open |
| L12 | The 3 tables | Questions, feedback, Spend stop, Content pause, an expired conversation | **Pass**, 2026-12-02: 3 tables with TTL; `count#` and `notify-cap#` get a ttl; no `related`; feedback has no `sourceIp`; an expired session gets a new id | **Pass** |

Removed from the earlier list: the `maxWaitSeconds` check (the setting no longer exists; a `Retry-After` wait ends
only at the 12-hour import timeout) and the exact-lookup check (retired, ADR-0024).

F12 (a lost start answer) cannot be forced live; the simulator covers it (`index-source-construct`).
Listing continuation cannot be shown with the mock (1 small tree); `test_resumable_listing` covers it.

## 2. After the checks

1. Record the results under `## Comments` of each ticket.
2. Replace the [VERIFY] event counts in D-265 with the L5 numbers.
3. Record the L7 and L8 results in D-265 and in `docs/system/failure-modes.md`.
4. Delete `ingestion-state/<source>/state.json` in the dev corpus bucket. No code reads these objects any more.
5. Redeploy the ingestion stack with the base context only, so dev is back to the 1-project mock.
