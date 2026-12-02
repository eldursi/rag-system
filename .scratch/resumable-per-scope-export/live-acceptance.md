# Live acceptance: resumable per-scope export (dev, source mock)

For the owner. Every check here needs the dev deploy. Schedules stay disabled throughout (`syncSchedulesEnabled`
is never set; the mock refuses it). Account `284455008985`, eu-west-1. Prepared 2026-12-02 from 3 read-only previews.

## 0. Deploy

Greenfield: no data is kept. D-259 replaces the exact-lookup table, and RagRetrievalStack imports its ARN and name;
CloudFormation refuses to change an export that another stack imports. So remove RagRetrievalStack first, then
deploy both stacks. The query API gets a new URL: update the Backstage configuration after the deploy.

```bash
export OPS_ALERT_EMAIL='<the ops alert address>'   # without it the diff deletes the alert subscription
CTX=(--context sourceMock=true --context gitlabProjects=meridian/handbook --context confluenceSpaces=ENG
     --context anomalyMonitorArn=arn:aws:ce::284455008985:anomalymonitor/514745a1-8f13-4d71-8701-26ccc41fda87)
```

The anomaly monitor context is what the last dev deploy used; without it the retrieval stack tries to create a 2nd
Cost Anomaly monitor.

1. `npx cdk destroy RagRetrievalStack` (dev only).
2. `./scripts/deploy-dev.sh "${CTX[@]}"` (preview), read the diff, then the same with `--deploy`. Expected
   ingestion diff: replaces `ExactIndexTable`; adds 2 cleanup Lambdas, the Accept and Commit Lambdas and the
   Distributed Map policy; deletes only `IngestSource/StepsFn` (the retired `sync_ingest`) and its role, policy and
   log group. No `[-]` on the SNS subscription.
3. Check: both schedules `DISABLED` (`aws scheduler list-schedules`).

The first export rewrites every mock document once (no per-scope checkpoints yet). Delete the unused
`ingestion-state/<source>/state.json` objects.

```bash
EXPORT_SM=$(aws stepfunctions list-state-machines --query "stateMachines[?contains(name,'ExportSourceMachine')].stateMachineArn" --output text)
INGEST_SM=$(aws stepfunctions list-state-machines --query "stateMachines[?contains(name,'IngestSourceMachine')].stateMachineArn" --output text)
start() { aws stepfunctions start-execution --state-machine-arn "$EXPORT_SM" --name "$1-$(date -u +%H%M%S)" --input "{\"source\":\"$1\"}"; }
```

## 1. Checks, in order

| # | Check | How | Pass when |
|---|---|---|---|
| L1 | Both sources export on their own (F1) | `start gitlab; start confluence` | 2 executions `SUCCEEDED`; 2 SQS requests; 2 IngestSource runs `<source>-<id>`; both last complete syncs move |
| L2 | A failing source does not stop the other (F1, F18) | Start GitLab; while its child runs, overwrite `lock#gitlab` `lockOwner` with `export#manual`; start Confluence | GitLab: workers raise `LockLost`, `MarkDraining`, `DrainBeforeRelease` (960 s), 1 email, no request; Confluence succeeds. Then delete the manual lock item |
| L3 | Lock held → `Skipped` (F10) | Put `lock#gitlab` with another owner, `start gitlab` | `Skipped`, no Lambda call |
| L4 | Distributed Map at concurrency 5 (F17) | Redeploy with `--context gitlabProjects=meridian/handbook,mock/p1,...,mock/p20 --context 'sourceExport={"gitlab":{"concurrency":5}}' --context sourceMockLatencyMs=5000`; `start gitlab` | `aws stepfunctions describe-map-run`: `maxConcurrency` 5, 21 items; at most 5 child executions `RUNNING` at once (`list-executions --map-run-arn`); the 20 unknown projects end stale; outcome `ok`, commit `partial = true` (D-261) |
| L5 | Events per round | `aws stepfunctions get-execution-history` of 1 child execution with several rounds (L6) | Record events per round and per retry; set `HISTORY_EVENTS_PER_ROUND` in `infra/constructs/sync-timing.ts` |
| L6 | Durable `Retry-After` (F5) | Redeploy with `--context sourceMockRetryAfterSeconds=900`; `start gitlab` | The child history shows `WaitForSource` 900 s and a later round; outcome `ok` |
| L7 | Wait over `maxWaitSeconds` (F6) | `sourceMockRetryAfterSeconds=900` with `'sourceExport={"gitlab":{"maxWaitSeconds":600}}'` | Scope `incomplete`; request sent; last complete sync unchanged |
| L8 | Children after a parent stop | During L4, `aws stepfunctions stop-execution` on the parent | Record the child statuses (the AWS docs do not say). Either way: no write after the release (owner check) |
| L9 | Busy Knowledge Base (F13) and its error name | Start an ingestion job on the GitLab data source by hand; `start gitlab` | IngestSource visits `WaitCapacity`, then adopts nothing and starts after the manual job ends; record the error name (`BedrockAgent.ConflictException`?) |
| L10 | Old request refused (F14) | Replay an old request (runbook "Replay an ingestion request") after a newer export | `LockLost`; last complete sync unchanged |
| L11 | Unresolved start recovery (spec 9.3) | Put `lock#confluence` with `lockOwner` `ingest#drill`; run runbook "Recover an unresolved ingestion start" steps 1 and 3 with run name `drill` | Step 3 deletes the item; with another owner it fails `ConditionalCheckFailedException` |
| L12 | Exact lookup on the new table | Ask a question naming an identifier in the mock corpus (Bruno `query`) | `related` links come back; the query role has `dynamodb:Query` only on the exact table |
| L13 | Removed scope (F7) | Redeploy without `mock/p1..p20`; `start gitlab` | Their checkpoints (and any listing) are deleted; `meridian/handbook` untouched |

F12 (lost start answer) cannot be forced live; it stays covered by the simulator (`ingest-source-construct`).
Listing continuation cannot be shown with the mock (1 small tree); it stays covered by `test_resumable_listing`.

## 2. After the checks

Record the results under `## Comments` of each ticket, set `HISTORY_EVENTS_PER_ROUND`, mark each `[VERIFY]` in
D-260 as confirmed or not, and delete `ingestion-state/<source>/state.json` in the dev bucket.
