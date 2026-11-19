# Sync state machine: state table and speaker script

> **History only (2026-11-19).** This page describes the old single sync machine (4 h timeout, 4 h lease, `SyncWorkflow`). Design 69 Shape C replaced it with 2 machines: ExportAll and IngestAll (D-133). Their timeouts are 24 h and the lock lasts 24 h 30 min. The current states are in `infra/constructs/export-all-construct.ts` and `infra/constructs/ingest-all-construct.ts`, and the current slides are 15 and 16 (`components/SyncV5.vue`).

Picture: `public/sync-state-machine.svg`, the AWS-style redraw of 2026-11-18. It is saved from
`components/StateMachine.vue` (slides 12 to 14), so the file and the slides show the same drawing.
The first version, a console-style graph, is kept as `public/sync-state-machine.v1.svg` and `.v1.png`.
On the slides, the speaker script below uses 6 numbered parts: 1 lease and export, 2 Knowledge Base
job, 3 commit and publish, 4 incomplete export, 5 failure path, 6 next source and the end of the run.

Source of the state list: the synthesized `RagIngestionStack` template in `cdk.out/` (built 2026-11-18 21:03).
The live definition was not read: `aws stepfunctions list-state-machines` failed with "Your session has expired".
The synthesized definition has 18 states, GitLab branch only. With `confluenceSpaces` set, the construct adds
the same 15 states with the suffix `-confluence` (33 states in all). The table names the GitLab states; each
`-confluence` state does the same thing for Confluence.

## States

| State | Type | What it does | On failure | Decision |
|---|---|---|---|---|
| `Export-gitlab` | Task (Lambda) | Takes the source lease for this execution, then writes only the changed files to S3 and returns `exportComplete` and `sourceLocked`. | No retry. Catch goes to `NotifyFailure-gitlab`. | D-28, D-34, D-96 |
| `SourceOwned-gitlab` | Choice | Skips the source when another run holds its lease (`sourceLocked = true`); otherwise starts the job. | Not applicable. | D-28 |
| `NotifyConflict-gitlab` | Task (SNS) | Tells ops the source was skipped because another run owns it, then hands on to the next source. | No catch: an SNS error fails the execution. | D-28 |
| `StartIngestionJob-gitlab` | Task (Bedrock) | Starts the Knowledge Base ingestion job with a ClientToken of execution name plus source, so a retry cannot start a second paid job. | Retry: throttling 2 times; KB busy (ConflictException) 5 times from 60 s. Catch goes to `NotifyFailure-gitlab`. | D-13 |
| `WaitIngestion-gitlab` | Wait | Waits 60 s between polls. | The 4 h execution timeout bounds the loop. | D-13 |
| `GetIngestionJob-gitlab` | Task (Bedrock) | Reads the job status and keeps the whole job object, so a missing `Statistics` field cannot crash the run. | Catch goes to `NotifyFailure-gitlab`. | D-13 |
| `IngestionDone-gitlab` | Choice | `COMPLETE` with 0 failed documents goes on; `FAILED`, `STOPPED` or `COMPLETE` with failed documents goes to the failure path; anything else polls again. | Fails closed: a `COMPLETE` job with no statistic goes to the failure path. | D-27 |
| `ExportComplete-gitlab` | Choice | Commits only when the exporter read every file (`exportComplete = true`). | An incomplete export goes to `NotifyIncomplete-gitlab`. | D-27 |
| `NotifyIncomplete-gitlab` | Task (SNS) | Tells ops the export was incomplete and the watermark is withheld; the run still succeeds. | No catch. | D-27, D-75 |
| `ReleaseLock-gitlab` | Task (Lambda) | Asks the exporter (`action: release`) to delete the lease, only if this execution still owns it. | Retry: Lambda errors 6 times. Catch hands on to the next source; the lease then expires. | D-28, D-70 |
| `CommitSource-gitlab` | Task (Lambda) | Asks the exporter (`action: commit`) to write the watermark and delete the lease in 1 DynamoDB transaction. | Retry: Lambda errors 6 times. A refused commit (lease lost) goes to `NotifyFailure-gitlab`. | D-70, D-27 |
| `PublishWatermark-gitlab` | Task (CloudWatch) | Publishes the `SourceWatermarkUpdated` metric that the freshness alarm watches. | Retry: any error 3 times from 5 s. Catch goes to `NotifyFailure-gitlab`. | D-40 |
| `NotifyFailure-gitlab` | Task (SNS) | Sends the failed state's input and error to the ops topic. | No catch. | D-98, D-76 |
| `ReleaseLockOnFailure-gitlab` | Task (Lambda) | Releases the lease after a failure, so the next run is not locked out for 4 h. | Retry: Lambda errors 6 times. Catch goes on to `MarkFailed-gitlab`. | D-28, D-70 |
| `MarkFailed-gitlab` | Pass | Records `gitlabOutcome.failed = true` and hands on to the next source. | Not applicable. | D-98 |
| `AnyBranchFailed` | Choice | After the last source, ends in `SyncFailed` if any `<source>Outcome.failed` is true, else in `SyncComplete`. | Not applicable. | D-98 |
| `SyncFailed` | Fail | Fails the execution, so `SyncFailedExecutionsAlarm` fires. | Not applicable. | D-98 |
| `SyncComplete` | Succeed | Ends a run in which no source failed. | Not applicable. | D-98 |

## Speaker script (3 minutes, about 25 s per callout)

Callout numbers follow the execution order. The commit (4) runs after the ingestion job (3), not before it.

**1. Take the lease (0:00-0:25).** EventBridge starts this Standard workflow at 03:00 and 15:00 UTC. Each source has its own branch, and the first thing the exporter does is lease that source for 4 hours, the same length as the execution timeout. If another run already holds the lease, `SourceOwned` skips the source and ops gets a conflict notice.

**2. Change-only export (0:25-0:50).** The exporter compares each file's SHA with the saved sync state and writes only changed content to S3. It saves its progress per scope and stops before its 15-minute limit, so a large first sync carries on next run. We never retry this step, because a retry could write twice; a loud failure is better than a silent skip.

**3. Start the Knowledge Base job and poll (0:50-1:15).** The workflow starts a Bedrock ingestion job with a token tied to this execution, so a retry cannot start a second paid job. Then it waits 60 seconds, reads the job status, and loops. Only a `COMPLETE` job with 0 failed documents goes on.

**4. Commit the source record (1:15-1:40).** If the exporter read every file, the exporter Lambda commits: it writes the watermark and deletes the lease in 1 DynamoDB transaction. The workflow itself writes no DynamoDB item. If this run lost its lease, the commit is refused and the branch fails.

**5. Publish the watermark (1:40-2:00).** After the commit, the workflow publishes a CloudWatch metric. An alarm cannot read DynamoDB, so the alarm watches for this metric's silence. A failed, timed-out or incomplete run publishes nothing, and ops is paged before users see a stale index.

**6. Release the lease (2:00-2:20).** On the success path, the commit already deleted the lease. When the export was incomplete, the branch alerts, keeps the old watermark, and releases the lease here. The release deletes the lease only if this execution still owns it.

**7. Failure paths (2:20-3:00).** Every error lands in the same 3 steps: notify ops, release the lease, mark the source failed. Then the run hands on to the next source, so a GitLab outage does not stop the Confluence refresh. At the end, `AnyBranchFailed` fails the whole execution if any source failed, so the alarm still fires.
