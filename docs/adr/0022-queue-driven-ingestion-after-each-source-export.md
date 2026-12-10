# ADR-0022 - Each source import ends with a queued index request

- **Status:** accepted
- **Date:** 2026-12-04
- **Decision:** Each source runs its own `ImportSource` Step Functions execution on a schedule; a finished import sends 1 index request through SQS, and a separate `IndexSource` execution starts 1 Bedrock ingestion job for that source.
- **Decided by:** owner

## Context

The system copies GitLab and Confluence pages into S3 and asks the Bedrock Knowledge Base to index them. An import reads a source and writes documents to S3. Indexing starts 1 Bedrock ingestion job, which reads the S3 documents into the vector index. The CDK construct ids are `ImportSource` and `IndexSource`, so the AWS console and the alarm names use the same words as the docs.

The default is to run both steps in 1 workflow. AWS publishes a reference for this, [automatic sync for Amazon Bedrock Knowledge Bases](https://aws.amazon.com/blogs/machine-learning/build-and-deploy-an-automatic-sync-solution-for-amazon-bedrock-knowledge-bases/) ([sample](https://github.com/aws-samples/sample-automatic-sync-for-bedrock-knowledge-bases)). The reference triggers indexing from an S3 event through EventBridge, SQS, a Lambda and Step Functions, with 1 event per changed document.

That design does not fit here. The importers write in bulk and write a document before its metadata file, so a job that starts in the middle of an import indexes half of it. The producer is a state machine, not a bucket user, so an S3 event adds a bucket setting, a rule and an S3 read and gives no guarantee. Bedrock allows 1 running job per Knowledge Base data source, so 2 sources that share 1 workflow wait for each other.

The cost of getting this wrong is a partly indexed source, a job that overlaps import writes, or 1 slow source that delays the others. The system also needs a defined owner of each source at every moment, so a crash or a lost message leaves a state that the next schedule can recover.

![Sync architecture: independent ImportSource and IndexSource executions](../assets/diagrams/sync-architecture.svg)

## Decision

The rules below are in force. Each of the 10 rules is a separate, testable behaviour.

1. **Workflows.** 1 `ImportSource` execution runs per source, started by its schedule. A source never waits for another.
   - `ImportSource` has 14 states: `SelectSource`, `AcquireImport`, `Acquired?`, `Skipped`, `ImportProjectsOrSpaces`, `CleanupRemovedContent`, `ImportResult?`, `SendIndexRequest`, `RequestSent`, `MarkDraining`, `DrainBeforeRelease`, `Release`, `NotifyFailure`, `ImportFailed`.
   - `ImportProjectsOrSpaces` is a Distributed Map (a Step Functions state that runs 1 child execution per item) with 1 child per GitLab project or Confluence space. A child has 5 states: `ImportBatch`, `ImportComplete?`, `WaitForRetryAfter`, `ReturnImportResult`, `ReturnUnsafeWrites`.
   - `IndexSource` has 10 states: `AcceptIndexRequest`, `StartIngestionJob`, `RecordIndexJob`, `WaitJob`, `GetJob`, `Finished?`, `FinaliseResult`, `Done`, `Notify`, `Failed`.
2. **Ownership.** 1 record per source (`lock#<source>`) names the owner: `import#<ImportSource name>` or `index#<IndexSource name>`.
   - `AcquireImport` is the scheduled ownership check (handler `acquireImport` on the acceptance Lambda). It acquires ownership, or the execution skips (state `Skipped`, no email).
   - Expiries are fixed: import 45,000 s from its start (12 h plus the 30-minute queue handoff), index 86,400 s from the `IndexSource` start. Nothing renews them. No job search, deadline, round cap or busy answer exists.
   - Index acceptance moves the same record from `import#<id>` to `index#<name>`. An expired import that nobody reclaimed can still hand over. Acceptance fails only when another owner holds the record. SQS delivery within 30 minutes is not guaranteed: a late request can fail, and the next schedule imports again.
3. **Recovery.** A running previous execution (`RUNNING` or `PENDING_REDRIVE`) causes a skip.
   - An index holder that ended: 1 `GetIngestionJob` read of its recorded job (`indexJobId`). With no recorded job, or when that read answers `ResourceNotFoundException`, 1 complete `ListIngestionJobs` inspection of the active jobs on that source's data source. A running job or another failed read skips. Otherwise a conditional takeover follows at once. The 24-hour expiry is not a prerequisite.
   - `ExecutionDoesNotExist` (`DescribeExecution` is eventually consistent) counts as ended only after the record's expiry.
   - An import holder that ended: takeover only after its expiry plus the 960 s drain allowance, or after its draining ends.
   - No step stops a job or an execution. There is no recovery timer, no 1-hour uncertain-start interval, and no reconciliation polling.
   - **Accepted risk (owner):** Bedrock can show an earlier job after a takeover. That job can overlap later import writes.
4. **Consistency.** Conditional writes, in-flight records in the per-scope state files and the 960 s drain protect the data ([ADR-0026](0026-ingestion-state-one-file-per-scope.md)). State is 1 file per project or space, with an owner mark, and every state write is conditional. Workers check owner, expiry and draining before each write. An ownership read cannot fence a later S3 write, so these checks do not depend on Bedrock visibility. There is no checkpoint claim and no repair step, and cleanup runs only after a clean Map.
5. **Indexing.** `IndexSource` accepts the request, starts the Bedrock job natively, records the job id on the ownership record (`RecordIndexJob`, owner condition; any error but throttling emails and keeps ownership), polls every 60 s and finalises. Native retries handle definite temporary refusals. A transient `GetIngestionJob` error uses the next poll as its retry. An uncertain start is not repeated; the next schedule inspects Bedrock.
6. **Finalisation.** `FinaliseResult` handles every final outcome.
   - Released conditionally, no freshness change: definitive start rejection with no active job, job `FAILED` or `STOPPED`, job `COMPLETE` with failed documents, clean job after a safe incomplete import.
   - Clean job after a complete import: freshness commit and ownership deletion in 1 transaction.
   - Kept for the next schedule: uncertain start, unreadable job status, and rejection while a source job is active.
   - A rejected request never releases another owner's record.
7. **Freshness metric.** `FinaliseResult` publishes it after the atomic commit, best effort. A failure logs `RAG_SYNC_METRIC_FAILED` and returns `metricPublished: false` with success. It cannot start a job, reverse freshness or restore ownership.
8. **Failures.** An unsafe import marks draining, drains 960 s, releases, sends 1 email and ends in `ImportFailed`. Unsafe means 4 cases:
   - `ImportSafe?` finds a child that answered `unsafe`.
   - `ImportResult?` finds that cleanup ended with deferred scopes (`CleanupDeferred`).
   - A Map Run failed.
   - A cleanup error occurred.

   Any other failure releases at once. If the mark fails, the execution does not drain or release: it emails and keeps ownership until the expiry plus the drain. There is no "Interrupted" success. Index failures end in `Failed` with error `IndexFailed` and the email subject "RAG sync: index failed". An unreadable project or space gives a partial result only when all other work finishes (D-74). A listed document that cannot be read (`DocumentReadFailed`) still sends the index request with `importComplete: false`. The job runs, and the last complete sync does not move.
9. **Limits.** Redrive stays denied for both machines and the Map children. The `ImportSource` Distributed Map role has no `states:RedriveExecution` ([D-287](../decision-log.md#d-287)). AWS limits a Standard execution history to 25,000 events ([quotas](https://docs.aws.amazon.com/step-functions/latest/dg/service-quotas.html)); there is no application counter.
   - `IndexSource`: at most 13,038 events, 52 % of the quota (the 86,400 s timeout ends it first). This is an estimate: the 1,440 polls x 9 events make 12,960 of it, and the 9 per poll is proven on dev.
   - `ImportSource`: 77 fixed events; cleanup rounds have no proven bound. The quota is reached after about 996 to 3,560 rounds.
   - Child: 4 fixed events; no proven bound. The quota is reached after about 925 to 3,570 rounds; the 12 h parent timeout normally ends it first.
   - Per-state event counts, checked on real dev execution histories: Task 5 per attempt (Entered, Scheduled, Started, Succeeded or Failed, Exited), Pass, Wait, Choice and Succeed 2 each, Map 6, Fail 1. `IndexSource` success with 1 poll: 35 events, as estimated (`gitlab-gitlab-l6-003014`). `IndexSource` Accept failure: 13 (`replay-l9-20261202T230332Z`). `ImportSource` success with 1 cleanup round: 31 (`gitlab-l6-003014`). Child: 11 for 1 round, 20 with a Retry-After round. Each retried attempt adds 3 events: `confluence-confluence-3table-1796250901` ran `StartIngestionJob` twice and has 38 events, against 35 without a retry (D-265).
   - **Limitation:** a very large cleanup workload can reach the 25,000-event limit. The parent fails, sends no index request and does not release. Saved progress survives, and the next schedule resumes it after the ownership expiry.
10. **Accepted risk: a failed sync with no email (owner).** In 2 rare cases a failed sync sends no email: the `NotifyFailure` SNS publish fails after its retries, or a very large cleanup reaches the 25,000-event limit. The source freshness alarm still fires after about 22 hours. No failed-execution alarm exists. The SNS and SQS steps keep no `TimeoutSeconds` of their own.

### Names and alarms

The importer Lambda id is `ImportFn`, and the `FinaliseResult` Lambda id is `FinaliseFn`. The importer construct ids are `GitLabImport` and `ConfluenceImport`, with the Lambda `Fn` under each (`GitLabImportFn`). The importer alarms are `GitLabImportErrorsAlarm`, `GitLabImportDurationAlarm`, `GitLabImportHeldBackAlarm`, `GitLabImportStaleProjectAlarm` and the 4 `ConfluenceImport...` twins. The execution, queue and freshness alarms take the construct prefix, for example `ImportSourceTimedOutExecutionsAlarm` and `IndexSourceSourceFreshnessAlarmgitlab`.

The importer `Duration` alarm fires at 840 s. A busy call stops when 120 s are left (`TIME_MARGIN_MS`), at about 780 s, so a 720 s threshold fires on every busy call. The architecture tests `alarm-names`, `sync-alarms`, `sync-machines`, `source-record`, `stack-ownership` and `sync-cadence` check these names. The code keeps the Bedrock ingestion-job names, the Confluence `export_view`, the stack names and the `RAG_INGEST_*` log terms.

The code uses `import` for reading a source, `index` for starting the Bedrock job, `excluded` for a document held back, `unreadable` for a document that cannot be read and `projectOrSpace` for a scope. The owner accepts 1 deviation from "no new infrastructure": the IAM policy `IndexSourceOwnershipInspection` grants `states:DescribeExecution` only on the executions of the 2 machines, for the acceptance Lambda. It is a separate policy because the Lambda's default policy would create a CloudFormation dependency cycle.

### What the design takes from the AWS reference

| AWS reference | Here | Why |
|---|---|---|
| S3 event → EventBridge → SQS → Lambda → Step Functions | Step Functions `SendMessage` → SQS → Lambda → Step Functions | The producer is the import machine, so it sends the request after its whole import. No bucket notification, no rule. |
| 1 event per changed document | 1 request per finished source import | The importers write in bulk. A per-document trigger would index half an import. |
| Capacity check before the start, 300 s wait | No capacity check; the next schedule inspects Bedrock (D-265) | The workflow has no waiting states for capacity. |
| DynamoDB job tracking table | The source lock record and the last complete sync item | The record holds the owner and the job id (`indexJobId`). |
| Standard queue, 14 days, 5 receives, DLQ | The same; visibility 180 s (6 × the 30 s consumer timeout) | AWS guidance for Lambda with SQS. |

The index request is `ingestionRequest` in `contracts/sync-protocol.contract.json` (version 1), and a new source only sends this message. The consumer reads `source` and `exportId`.

SQS is a deliberate choice (owner): it decouples import from indexing, buffers requests durably, and lets any future source join through 1 versioned message. A request waiting over 1 hour raises `IndexSourceQueueAgeAlarm` (the consumer stopped). A request that fails 5 times goes to the DLQ (dead-letter queue, where failed messages wait), which raises `IndexSourceDlqAlarm`.

This decision does not apply to the content of the import (see [ADR-0026](0026-ingestion-state-one-file-per-scope.md)) or to how a document is split into chunks.

We considered the following options and did not choose them:

- **S3 event and EventBridge rule as the trigger.** The producer is a state machine; the event adds a bucket setting, a rule and an S3 read, and no guarantee.
- **Direct `StartExecution` from `ImportSource`.** It couples import to indexing and gives no durable buffer.
- **EventBridge Pipes instead of the consumer.** `PipeTargetStateMachineParameters` cannot set the execution name.
- **FIFO queue.** Ordering does not serialise asynchronous jobs.
- **Every decision as a state.** Reconciliation is visible in native states instead.
- **1 combined machine (SyncTarget).** 1 source would wait for the other.

## Consequences

- **1 lock per source, no global lock.** Bedrock enforces its own 1-job limit. The importer writes a document, then its metadata file, so no job may read a source while it imports. 1 hold lasts from import acquisition to the index commit or release. A rejected request never takes a free or expired record from another owner.
- **An expired lock does not prove that a Bedrock job stopped.** Recovery inspects Bedrock (rule 3) before it takes over.
- **A late or lost request costs 1 schedule.** SQS delivery within 30 minutes is not guaranteed, and the next schedule imports again.
- **A busy Knowledge Base refuses a 2nd job.** A 2nd `StartIngestionJob` while a job runs answers `ConflictException` (HTTP 409). The same `clientToken` started a new job after the first completed, so the token is no reconciliation.
- **An uncertain start is not repeated.** The next schedule inspects Bedrock.
- **A failed sync can send no email** in the 2 cases of rule 10. The freshness alarm is the backstop, after about 22 hours.
- **A very large cleanup can reach the 25,000-event limit** (rule 9). Saved progress survives and the next schedule resumes it.
- **The accepted takeover risk** of rule 3 remains: an earlier Bedrock job can overlap later import writes.
- **The queue adds 2 alarms:** `IndexSourceQueueAgeAlarm` and `IndexSourceDlqAlarm`. The queue and the DLQ add 2 resources to operate.
- **Evidence.** The workflow passed all 12 dev mock acceptance checks. A lost start answer cannot be forced live; the simulator covers it. Retrieval after updates and deletions against a real source needs a live check. The workflow is deployed to dev and live-checked there; it is not deployed to production.
- We revisit this decision if a source needs per-document indexing, if Bedrock allows parallel jobs per data source, or if the 25,000-event limit is reached in normal operation.
