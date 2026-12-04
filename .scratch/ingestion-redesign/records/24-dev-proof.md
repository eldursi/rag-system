# 24 - Prove `main` at `9c874a0b` on the dev account

Date: 2026-12-04. Dev account 284455008985, eu-west-1. Commit deployed: `9c874a0b` (GitHub `main`).

## Evidence
The preview and deploy facts come from the command output, kept until the scratch folder is cleared (not in the repo).
Every other fact (state before and after, execution results, KB job counts, metrics, API answers) was read in this
session through the AWS API (aws-mcp `run_script`, Step Functions, Bedrock Agent, DynamoDB, S3, CloudWatch, SNS, SQS) or
through `curl`. The raw responses are not stored; the values below are copied from them.

## Why
The owner asked: "How do you know everything works? Did you deploy it on my AWS dev account?" Before this record,
the work after the ticket 19 deploy (10:14Z) was proven only by local tests, `cdk synth` and Codex reviews. Not yet on AWS:

1. Ticket 23 review fixes (`c29879bb`, `af88be91`, D-286).
2. The removal of `states:RedriveExecution` from the ImportSource Distributed Map policy (`2a782def`, D-287). This was the
   highest risk: if the permission were needed, ImportSource could not start its child runs.
3. The decision-id sweep of comments and test text (`fb4d4af6`, `9c874a0b`). Templates are unchanged; only Lambda bundles rebuild.

## State before (about 15:30Z, read through the AWS API)
- Stacks: `RagIngestionStack` `UPDATE_COMPLETE` (last 10:13Z), `RagRetrievalStack` `UPDATE_COMPLETE` (last 2026-12-03 08:41Z).
- `RagRetrievalStack` already held the thumbs-down email Pipe (`FeedbackNotifyPipe56C1B1D8`, D-270).
- Both ImportSource schedules `DISABLED`. No RUNNING execution on ImportSource or IndexSource. No alarm in ALARM.
- SystemState items: `source#gitlab`, `source#confluence`, `content-pause` (`engaged: false`), `count#...`, `notify-cap#...`. No `lock#` item.
- Live settings read from the stacks: model Haiku 4.5 (the script default), `DAILY_CAP` 300, allowlist `meridian/handbook` and `ENG`,
  importers on the SourceMock, anomaly monitor `arn:aws:ce::284455008985:anomalymonitor/514745a1-...`, ops alert email confirmed.

## Preview
Command (both stacks): `OPS_ALERT_EMAIL=<the live address> ./scripts/deploy-dev.sh --context sourceMock=true
--context gitlabProjects=meridian/handbook --context confluenceSpaces=ENG --context anomalyMonitorArn=<monitor ARN>`.

- `RagIngestionStack`: Lambda code of the 7 ingestion functions; the ImportSource definition (`ImportResult?` drops the
  repeated `unsafe = 0` term, ticket 23); the Distributed Map policy loses the `states:RedriveExecution` statement. No data
  store, Knowledge Base, data source, vector index, log group or GuardrailVersion is deleted or replaced.
- `RagRetrievalStack`: Lambda code of the query function and the budget watcher, **and `DAILY_CAP` 300 to 40**. Dev runs 300
  on purpose, so the deploy adds `--context dailyCap=300`. The second preview (`DEPLOY_STACKS=RagRetrievalStack ... --exclusively`
  with `dailyCap=300`) shows Lambda code only.

## Deploy
`EXPECTED_ACCOUNT_ID=284455008985 OPS_ALERT_EMAIL=<...> ./scripts/deploy-dev.sh --deploy --yes` with the 5 context values above.
The first try stopped at the pre-deploy check "expectedAccountId is not set" (no AWS change). The second try:
15:36:11Z to 15:38:13Z, exit 0. `RagIngestionStack` 52.6 s, `RagRetrievalStack` 21.8 s.

Read-back after the deploy: schedules `DISABLED`; query Lambda `DAILY_CAP` 300; the ImportSource role's policies hold
`states:StartExecution` on the machine and `DescribeExecution`/`StopExecution` on `<machine>:*`, and no `RedriveExecution`.

## Runs by hand (RUNBOOK "start ImportSource by hand")
Execution ARNs: `arn:aws:states:eu-west-1:284455008985:execution:ImportSourceMachine48681221-87uSMEWEFLA8:<name>`.

| Run | Started | Result |
|---|---|---|
| `gitlab-t24-proof` | 15:38:38Z | SUCCEEDED. 1 map run, 1 child execution SUCCEEDED, 0 failed. `meridian/handbook` `complete`, `partial: false`; cleanup `done`, `deferred: 0`; `SendIndexRequest` reached. |
| IndexSource `gitlab-gitlab-t24-proof` | 15:38:45Z | SUCCEEDED at 15:39:49Z. KB job `X3QW7RICPE` COMPLETE: scanned 2, metadata scanned 2, new 0, modified 0, deleted 0, **failed 0**. `finalised: indexed`, `freshnessUpdated: true`, `metricPublished: true`. |
| `confluence-t24-proof` | 15:39:21Z | SUCCEEDED. `ENG` `complete`, `partial: false`; cleanup `done`, `deferred: 0`. |
| IndexSource `confluence-confluence-t24-proof` | 15:39:25Z | SUCCEEDED at 15:40:27Z. KB job `TBZRTFLCW2` COMPLETE: scanned 2, metadata scanned 2, new 0, modified 0, deleted 0, **failed 0**. |

After the runs: `source#gitlab` `snapshotCapturedAt` 15:38:38Z, `indexedAt` 15:39:48Z, job `X3QW7RICPE`;
`source#confluence` `snapshotCapturedAt` 15:39:21Z, `indexedAt` 15:40:27Z, job `TBZRTFLCW2`. No `lock#` item.
Corpus bucket: the same 10 objects as before (4 GitLab, 4 Confluence, 2 state files), with their earlier write times:
the source content did not change, so the run wrote 0 objects, as designed.

## Answer and feedback paths
- `POST /prod/query` "On which day does the Meridian team ship, and how long is each team on call?": HTTP 200,
  `refused: false`, traceId `e0b54d87-5ed7-4185-bbf6-0b4aa06677fb`, 2 citations ("Meridian handbook", "On-call rota"),
  `index.updatedAt` 2026-12-04T15:38:38.000Z, `stale: false`, `partial: false`.
- `POST /prod/feedback` thumbs-down for that traceId at 15:41:37Z: HTTP 200 `{"ok":true}`. In the next 10 minutes the
  Pipe `Invocations` 1, `TargetStageFailed` 0; OpsAlerts SNS `NumberOfMessagesPublished` 1, `NumberOfNotificationsDelivered` 1,
  `NumberOfNotificationsFailed` 0; failure queue `FeedbackNotifyDlq` 0 messages.

## State after (15:43Z)
Both stacks `UPDATE_COMPLETE`. Both schedules `DISABLED`. 0 RUNNING executions. 0 alarms in ALARM. SystemState items as before
(no `lock#`). No temporary setting was changed, so nothing needed a revert.

## What this proves, and what it does not
Proven on dev: the redrive removal does not stop the Distributed Map from starting its children; the ticket 23 ImportSource
definition runs the clean path end to end; all 9 rebuilt Lambda bundles deploy, and 8 of them ran (the 7 ingestion functions and the query
function); the query API and the
thumbs-down email work after the deploy.

Not proven by this run (each item below has a local test from ticket 23; none ran live):
- The budget watcher bundle: deployed, but no budget notification invoked it.
- Ticket 23 item 1, the linear-time trailing-whitespace strip (`ingestion/core/formats.ts`, `gitlab-content.ts`): the mock
  content has no long whitespace runs.
- Item 2, a non-JSON Confluence secret fails with a message that holds no part of the secret: the dev secret is valid JSON.
- Item 3, a held-back Confluence page is read again when its version token changes: no page was held back.
- Items 6 and 7 and `af88be91`, the shared owner check (`import#` with no id, malformed expiry) and the clock read after the
  lock read: only the valid-owner path ran.
- Item 5, the `refetch` list without the removal filter (`ingestion/core/scope-run.ts`): no document was removed or refetched.
- The write, delete and hold-back paths on the new bundles: the source content did not change, so 0 objects were written.
  Ticket 19 proved them on the earlier code; the changes since are ticket 23 fixes and comments. A source mock change
  scenario (record 19) would prove them again.
- The failure paths changed by ticket 23 (`unsafe`, `CleanupDeferred`, invalid results): not triggered.
- A real GitLab or Confluence: the importers point at the SourceMock.
- The company account (ticket 20, human deployer).

## Notes for the next dev deploy
- `deploy-dev.sh --deploy` needs `EXPECTED_ACCOUNT_ID=284455008985` (or `--context expectedAccountId=284455008985`).
- Dev runs `DAILY_CAP` 300; without `--context dailyCap=300` the deploy sets it to the default, 40.
