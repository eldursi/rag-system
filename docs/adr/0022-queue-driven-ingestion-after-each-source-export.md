# ADR-0022 - Queue-driven indexing after each source import

- **Status:** accepted 2026-12-02; amended 2026-12-02 ([D-265](../decision-log.md#d-265), [D-266](../decision-log.md#d-266)). Built and tested locally with mocks;
  not deployed in its amended form.
- **Amended 2026-12-03 ([D-265](../decision-log.md#d-265), [D-268](../decision-log.md#d-268)):** the amended form is
  deployed to dev at `ca8b0d8` and live-checked there; not deployed to production.
- **Supersedes:** IngestAll and the `StartIngestAll` step of ExportAll ([D-133](../decision-log.md#d-133)), and the
  uncommitted SyncTarget prototype.
- **Foundation:** the AWS reference
  [automatic sync for Amazon Bedrock Knowledge Bases](https://aws.amazon.com/blogs/machine-learning/build-and-deploy-an-automatic-sync-solution-for-amazon-bedrock-knowledge-bases/)
  ([sample](https://github.com/aws-samples/sample-automatic-sync-for-bedrock-knowledge-bases)).

## Rule today

![Sync architecture: independent ImportSource and IndexSource executions](../assets/diagrams/sync-architecture.svg)

Terms: an Import reads a source and writes documents to S3. Indexing starts 1 Bedrock ingestion job. The
CDK construct ids are `ImportSource` and `IndexSource` (D-266), so the AWS console and the alarm names use the same words as the docs.

1. **Workflows.** 1 ImportSource execution runs per source, started by its schedule. A source never waits for another.
   - ImportSource has 14 states: SelectSource, AcquireImport, Acquired?, Skipped, ImportProjectsOrSpaces,
     CleanupRemovedContent, ImportResult?, SendIndexRequest, RequestSent, MarkDraining, DrainBeforeRelease, Release,
     NotifyFailure, ImportFailed.
   - ImportProjectsOrSpaces is a Distributed Map with 1 child per GitLab project or Confluence space. A child has 5 states:
     ImportBatch, ImportComplete?, WaitForRetryAfter, ReturnImportResult, ReturnUnsafeWrites.
   - IndexSource has 10 states: AcceptIndexRequest, StartIngestionJob, RecordIndexJob, WaitJob, GetJob, Finished?,
     FinaliseResult, Done, Notify, Failed.
2. **Ownership.** 1 record per source (`lock#<source>`) names the owner: `import#<ImportSource name>` or
   `index#<IndexSource name>`.
   - `AcquireImport` is the scheduled ownership check (handler `acquireImport` on the acceptance Lambda). It acquires
     ownership or the execution skips (state `Skipped`, no email).
   - Expiries are fixed: import 45,000 s from its start (12 h plus the 30-minute queue handoff), index 86,400 s from the
     IndexSource start. Nothing renews them. No job search, deadline, round cap or busy answer exists.
   - Index acceptance moves the same record from `import#<id>` to `index#<name>`. An expired import that nobody reclaimed
     may still hand over. Acceptance fails only when another owner holds the record. SQS delivery within 30 minutes is not
     guaranteed; a late request can fail, and the next schedule imports again.
3. **Recovery.** A running previous execution (`RUNNING` or `PENDING_REDRIVE`) causes a skip.
   - An index holder that ended: 1 `GetIngestionJob` read of its recorded job (`indexJobId`); with no recorded job, or
     when that read answers `ResourceNotFoundException`, 1 complete `ListIngestionJobs` inspection of the active jobs on
     that source's data source. A running job or another failed read skips. Otherwise a conditional takeover follows at once. The 24-hour expiry is not a prerequisite.
   - `ExecutionDoesNotExist` (DescribeExecution is eventually consistent) counts as ended only after the record's expiry.
   - An import holder that ended: takeover only after its expiry plus the 960 s drain allowance, or after its draining ends.
   - No step stops a job or an execution. There is no recovery timer, no 1-hour uncertain-start interval, and no
     reconciliation polling.
   - **Accepted risk (owner):** Bedrock can show an earlier job after a takeover. That job can overlap later import writes.
4. **Consistency.** Conditional writes, in-flight records in the per-scope state files and the 960 s drain remain
   ([ADR-0026](0026-ingestion-state-one-file-per-scope.md)). Each state file holds an owner mark. Every state write is conditional.
   Workers check owner, expiry and draining before each write. An ownership read cannot fence a later S3 write, so these
   checks do not depend on Bedrock visibility. There is no checkpoint claim and no repair step.
5. **Indexing.** IndexSource accepts the request, starts the Bedrock job natively, records the job id on the ownership
   record (`RecordIndexJob`, owner condition; any error but throttling emails and keeps ownership), polls every 60 s and
   finalises.
   Native retries handle definite temporary refusals. A transient `GetIngestionJob` error uses the next poll as its retry.
   An uncertain start is not repeated; the next schedule inspects Bedrock.
6. **Finalisation.** `FinaliseResult` handles every final outcome.
   - Released conditionally, no freshness change: definitive start rejection with no active job, job `FAILED` or `STOPPED`,
     job `COMPLETE` with failed documents, clean job after a safe incomplete import.
   - Clean job after a complete import: freshness commit and ownership deletion in 1 transaction.
   - Kept for the next schedule: uncertain start, unreadable job status, and rejection while a source job is active.
   - A rejected request never releases another owner's record.
7. **Freshness metric.** It is published inside `FinaliseResult` after the atomic commit, best effort. A failure logs
   `RAG_SYNC_METRIC_FAILED` and returns `metricPublished: false` with success. It cannot start a job, reverse freshness or
   restore ownership.
8. **Failures.** An unsafe import marks draining, drains 960 s, releases, sends 1 email and ends in `ImportFailed`.
   Unsafe means 4 cases: `ImportSafe?` finds a child that answered `unsafe`; `ImportResult?` finds that cleanup
   ended with deferred scopes (`CleanupDeferred`); a Map Run failed; or a cleanup error occurred. Any other failure releases at once.
   If the mark fails, it does not drain or release: it emails and keeps ownership until the expiry plus the drain.
   There is no "Interrupted" success. Index failures end in `Failed` with error `IndexFailed` and the email subject
   "RAG sync: index failed". D-74 remains: an unreadable project or space gives a partial result only when all other work
   finishes.
   A listed document that cannot be read (`DocumentReadFailed`) still sends the index request with `importComplete: false`. The job runs, and the last complete sync does not move.
9. **Limits.** Redrive stays denied for both machines and the Map children. The ImportSource Distributed Map role has no
   `states:RedriveExecution` ([D-287](../decision-log.md#d-287)). AWS limits a Standard execution history to
   25,000 events ([quotas](https://docs.aws.amazon.com/step-functions/latest/dg/service-quotas.html)); there is no
   application counter.
   - IndexSource: at most 13,038 events, 52 % of the quota (the 86,400 s timeout ends it first). An estimate: the 1,440 polls x 9 events
     make 12,960 of it, and the 9 per poll is proven live (below).
   - ImportSource: 77 fixed events; cleanup rounds have no proven bound. The quota would be reached after about 996 to
     3,560 rounds.
   - Child: 4 fixed events; no proven bound. The quota would be reached after about 925 to 3,570 rounds; the 12 h parent
     timeout normally ends it first.
   - Per-state event counts, checked on real dev execution histories (2026-12-03): Task 5 per attempt (Entered, Scheduled,
     Started, Succeeded or Failed, Exited), Pass, Wait, Choice and Succeed 2 each, Map 6, Fail 1. IndexSource success
     with 1 poll: 35 events, as estimated (`gitlab-gitlab-l6-003014`); IndexSource Accept failure: 13 (`replay-l9-20261202T230332Z`).
     ImportSource success with 1 cleanup round: 31 (`gitlab-l6-003014`). Child: 11 for 1 round, 20 with a Retry-After round.
     Each retried attempt adds 3 events (live dev, 2026-12-03: `confluence-confluence-3table-1796250901` ran `StartIngestionJob` twice and has 38 events, against 35 without a retry). Source: D-265.
   - **Limitation:** a very large cleanup workload can reach the 25,000-event limit. The parent fails, sends no index
     request and does not release. Saved progress survives, and the next schedule resumes it after the ownership expiry.
10. **Accepted risk: a failed sync with no email (owner, 2026-12-04, [D-287](../decision-log.md#d-287)).** In 2 rare cases
    a failed sync sends no email: the `NotifyFailure` SNS publish fails after its retries, or a very large cleanup reaches the
    25,000-event limit. The source freshness alarm still fires after about 22 hours. No failed-execution alarm exists.
    The SNS and SQS steps keep no `TimeoutSeconds` of their own.

## Amendment 2026-12-02 ([D-265](../decision-log.md#d-265))

The result has 14 states in ImportSource, 5 in its child and 10 in IndexSource (`RecordIndexJob` is the tenth). It removes `RenewLock`, the native `AddLock`, `SOURCE_LOCK` (25 h), the job search by
`Description`, `WaitCapacity`, the unresolved-start counting, `maxRoundsPerScope`, `maxWaitSeconds`, `maxCleanupRounds`, the
export deadline and the `busy` answer. The owner also renamed export to import, ingest to index, `held_back` to `excluded`,
`stale` to `unreadable` and `scope` to `projectOrSpace`. The owner accepted 1 deviation from "no new infrastructure": the IAM policy
`IndexSourceOwnershipInspection` (`states:DescribeExecution` only on the 2 machines' executions, for the acceptance Lambda).
It is separate because the Lambda's default policy would create a CloudFormation dependency cycle.
This amendment supersedes [D-258](../decision-log.md#d-258) and the parts of D-260 to D-263 that D-265 lists.
The amendment also holds the recorded-job check, the `ExecutionDoesNotExist` expiry rule and the failed-`MarkDraining` ending (all in D-265).

## Amendment 2026-12-02 ([D-266](../decision-log.md#d-266)): names follow the code

Names follow the code: the CDK construct ids are now `ImportSource` and `IndexSource`, the importer Lambda id is `ImportFn`,
and the FinaliseResult Lambda id is `FinaliseFn`. The importer construct ids `Ingestion` and `ConfluenceIngestion` become
`GitLabImport` and `ConfluenceImport`, with the Lambda `Fn` under each (`GitLabImportFn`). The importer alarms are
`GitLabImportErrorsAlarm`, `GitLabImportDurationAlarm`, `GitLabImportHeldBackAlarm`, `GitLabImportStaleProjectAlarm`
and the 4 `ConfluenceImport...` twins.
The execution, queue and freshness alarms take the new construct prefix, for example `ImportSourceTimedOutExecutionsAlarm`
and `IndexSourceSourceFreshnessAlarmgitlab`. The owner chose a greenfield rename: every renamed resource is replaced, with
no migration step. The same amendment moves the importer `Duration` alarm from 720 s to 840 s. A busy call stops when
120 s are left (`TIME_MARGIN_MS`), at about 780 s, so 720 s fired on every busy call. The architecture tests
`alarm-names`, `sync-alarms`, `sync-machines`, `source-record`, `stack-ownership` and `sync-cadence` change with this amendment.
Kept: Bedrock ingestion-job names, Confluence `export_view`, the stack names and the `RAG_INGEST_*` log terms.

## Amendment 2026-12-03 ([D-275](../decision-log.md#d-275), [D-278](../decision-log.md#d-278))

[ADR-0026](0026-ingestion-state-one-file-per-scope.md): no `unrepaired` check, and cleanup runs only after a clean Map.
Before this amendment, rule 4 named "checkpoint repair" and rule 8 named "an unrepaired claim" as an unsafe import.
Both are gone: state is 1 file per project or space, with an owner mark and conditional writes.

## Amendment 2026-12-04 ([D-287](../decision-log.md#d-287))

Owner decisions: a failed sync can send no email in 2 rare cases (rule 10); redrive stays denied and the Map role loses
`states:RedriveExecution` (rule 9); the SNS and SQS steps keep no `TimeoutSeconds` of their own.

## What we adopted from AWS, and what we changed

| AWS reference | Here | Why |
|---|---|---|
| S3 event → EventBridge → SQS → Lambda → Step Functions | Step Functions `SendMessage` → SQS → Lambda → Step Functions | The producer is our import machine, so it sends the request after its whole import. No bucket notification, no rule. |
| 1 event per changed document | 1 request per finished source import | The importers write in bulk. A per-document trigger would index half an import. |
| Capacity check before the start, 300 s wait | No capacity check; the next schedule inspects Bedrock (D-265) | Waiting states were removed. |
| DynamoDB job tracking table | The source lock record and the last complete sync item | The record holds the owner and the job id (`indexJobId`). |
| Standard queue, 14 days, 5 receives, DLQ | The same; visibility 180 s (6 × the 30 s consumer timeout) | AWS guidance for Lambda with SQS. |

SQS stays on purpose (owner, 2026-12-02): it decouples import from indexing, buffers requests durably, and
lets any future source join through 1 versioned message. A request waiting over 1 hour raises
`IndexSourceQueueAgeAlarm` (the consumer stopped); a request that fails 5 times goes to the DLQ (`IndexSourceDlqAlarm`).

## Earlier design (superseded by D-265)

Everything below describes the design before D-265, with its old names (ExportAll, IngestSource, `SOURCE_LOCK`).
The rule above replaces it. Sections "Correctness", "Locking decision" and "Live evidence" below describe it too.

1. **Export (ExportAll, 19 states).** The schedule (03:00 and 12:00 UTC) starts ExportAll. A `Sources` Pass holds the
   configured sources and their exporters; 1 Map item per source runs them all at once, so no source waits for
   another. Per source: `AddLock` → `ExportBatches` (1 `ExportBatch` per batch) → `Summarise` → `Usable?` →
   `SendIngestionRequest` → `Done`. `Summarise` settles the export: `interrupted` and `failed` release the lock
   there. A usable export (`ok`, `incomplete`) keeps the lock and sends 1 **ingestion request** with the native
   Step Functions `SendMessage`. Never per file or per batch.
2. **Contract.** The request is `ingestionRequest` in `contracts/sync-protocol.contract.json` (version 1). A new
   source only sends this message.
3. **Buffer.** 1 standard SQS queue (14 days, 5 receives, then the DLQ with an alarm). The consumer (batch size 1)
   reads `source` and `exportId` and starts 1 IngestSource run named `<source>-<export id>`.
4. **Ingestion (IngestSource, 11 states).** The machine keeps the waits, the poll and the native job read; the
   `sync_ingest` Lambda does 3 idempotent steps:

| State | Why it exists |
|---|---|
| `PrepareIngestion` | The 1 trust boundary: checks the whole request, gets the data source from configuration, takes the lock over as `ingest#<run>`. |
| `StartOrResumeIngestion` | Resumes this run's job (found by `Description`) or starts it. A busy Knowledge Base answers `ConflictException`: busy. |
| `Started?` | Busy → wait; job → poll. |
| `WaitCapacity` | 300 s, as the AWS sample. A Lambda never sleeps. |
| `WaitJob` | The 60 s poll interval. |
| `GetJob` | The native `GetIngestionJob`, with retries; a transient error reads again. |
| `JobEnded?` | Running → wait; ended → finalise. |
| `FinaliseIngestion` | Commits a clean job of a complete export and publishes the heartbeat, or releases. |
| `Done` | The 1 success end. |
| `Notify` | The 1 email for any failure: source, error name, run. |
| `Failed` | The 1 failure end. |

### Correctness

- **Duplicates.** The run name is fixed per request, and the run input is the request itself, so a retried `SendMessage`
  (the same body) gives the same name and input. `ExecutionAlreadyExists` alone does not prove a duplicate: the consumer
  compares the stored input; the same request is acknowledged, a different one fails the message (DLQ, alarm).
- **Lost answers.** The takeover accepts its own owner, reconciliation finds a job by `Description`, and the commit
  recognises its own job id. An unresolved start keeps the lock and requires Owner investigation (D-258).
- **Unknown outcome.** A failed job-status read can leave the job running. The workflow keeps the lock and notifies.
- **Freshness.** Only a complete export whose job ended `COMPLETE` with 0 failed documents commits; a replay of an
  older export cannot move it back (`CommitSuperseded`).
- **Interrupted export.** A killed scope may leave a torn body and metadata pair. No request is sent; the next
  claimant repairs the interrupted work before export continues.
- **Notifications.** 1 email per failure. No failed-execution alarm repeats it; timeouts and aborts, which send no
  email, keep an alarm. The DLQ has an alarm. The RUNBOOK sections "Sync failure emails" and "Replay an ingestion
  request" give the action.

### Locking decision

1 lock per source, no global lock: Bedrock enforces its own 1-job limit. The exporter writes a document, then its
metadata file (`ingestion/common/engine.py`, `checkpoint`), so no job may read a source while it exports. 1 hold
lasts from export acquisition to ingestion commit or release. The takeover succeeds only if the requesting export still
holds the lock, or this run already holds it (a retry); it rewrites the owner to `ingest#<run>`, so a 2nd run for the
same export is refused. It never takes a free or expired lock: the request could then be older than the S3 content
and record the wrong export (review 2026-12-02). After a safe release, a new export sends a fresh request.
ExportSource writes the export lock; `CommitIngestion` writes the last complete sync.

`SOURCE_LOCK` = max(machine timeouts) + 30 min queue handoff + 30 min = 25 h. The takeover renews it.

An expired lock does not prove that a Bedrock job stopped. A new export cannot take it (D-258).
The Owner follows the RUNBOOK checks before releasing it.

### Live evidence (dev, source mock, 2026-12-02)

Simplified version (19 and 11 states):

| Check | Result |
|---|---|
| End to end | ExportAll `live-e2e-2`: `Sources → Exports → AnyFailed → AnyFailed? → ExportAllSucceeded`; both items `AddLock → ExportBatches → Summarise → Usable? → SendIngestionRequest → Done`. Both IngestSource runs: `PrepareIngestion → StartOrResumeIngestion → Started? → WaitJob → GetJob → JobEnded? → FinaliseIngestion → Done`. Both last complete syncs written; no lock left. |
| Stale request | The `live-e2e-1` GitLab request, replayed after its lock was released: `PrepareIngestion` failed `LockLost`; freshness unchanged. |
| Duplicate request | The `live-e2e-2` request re-sent: the consumer compared the stored input and logged "already exists; duplicate request"; no new run. |

First version (35 and 40 states):

| Check | Result |
|---|---|
| Busy Knowledge Base | A 2nd `StartIngestionJob` while a job runs: `ConflictException` (HTTP 409), "Knowledge Base with ID ... already in use. Please retry once the other operation is complete." |
| Reused `clientToken` | After the first job completed, the same token started a **new** job. So the token is no reconciliation: the job is found by `Description`. |
| Parallel exports | ExportAll `live-e2e-1`: both sources `ok`; each request started its own run 10 s after the export started. |
| SQS handoff | A re-sent request logged "already exists; duplicate request"; no 3rd run. |
| Contention | Both runs passed a capacity check together; GitLab's start got `ConflictException`, waited 300 s without email, then started. This is why the check was removed. |
| Commit and lock | Both last complete syncs written; no lock item left; heartbeat published. |
| Replay guard | A 2nd run for the GitLab export while the 1st held `ingest#gitlab-live-e2e-1` was refused (`LockLost`); lock unchanged. |

The current amended workflow passed all 12 dev mock acceptance checks on 2026-12-02 and 2026-12-03 (D-265). A lost start answer cannot be forced live; the simulator covers it.
Retrieval after updates and deletions against a real source still needs a live check.

## Rejected

- **S3 event and EventBridge rule as the trigger.** Our producer is a state machine; the event adds a bucket setting,
  a rule and an S3 read, and no guarantee.
- **Direct `StartExecution` from ImportSource.** It couples import to indexing and gives no durable buffer.
- **Pipes instead of the consumer.** `PipeTargetStateMachineParameters` cannot set the run name.
- **FIFO queue.** Ordering does not serialise asynchronous jobs.
- **Every decision as a state** was initially rejected; the current amendment makes reconciliation visible in native states.
- **1 combined machine (SyncTarget).** 1 source would wait for the other.
