# ADR-0022 - Queue-driven ingestion after each source export

- **Status:** accepted 2026-12-02 (owner decisions of 2026-12-01 and 2026-12-02); built and tested with mocks
  ([D-256](../decision-log.md#d-256)). Deployed to dev 2026-12-02 with the source mock; live results below.
- **Supersedes:** IngestAll and the `StartIngestAll` step of ExportAll ([D-133](../decision-log.md#d-133)), and the
  uncommitted SyncTarget prototype.
- **Foundation:** the AWS reference
  [automatic sync for Amazon Bedrock Knowledge Bases](https://aws.amazon.com/blogs/machine-learning/build-and-deploy-an-automatic-sync-solution-for-amazon-bedrock-knowledge-bases/)
  ([sample](https://github.com/aws-samples/sample-automatic-sync-for-bedrock-knowledge-bases)).

## Rule today

**Amended 2026-12-02 (D-257, D-258, D-260).** This amendment overrides the steps below where they differ.

- ExportSource replaces ExportAll: 1 execution per source, started by its own schedule with `{"source": "<name>"}`.
  It takes the lock natively, runs a Distributed Map over the source's scopes (1 Standard child execution per project
  or space, `MaxConcurrencyPath`; an export deadline ends late children `incomplete`),
  loops each scope's bounded worker call (`done`, `more`, `wait`, `busy`) up to `maxRoundsPerScope`, runs
  `CleanupRemovedScopes`, then completion, then the SQS request. There are no batches and no `plan` action.
- Each scope has its own checkpoint, `ingestion-state/<source>/scopes/<scope>.json`, written with an ETag condition
  under a scope claim. An expired claim is repaired by the next claimant.
- IngestSource reconciles in native states (`ListIngestionJobs` by `description`, `StartIngestionJob`, `GetIngestionJob`),
  renews the lock at every poll, and has 2 Lambdas: `AcceptIngestionRequest` and `CommitIngestion`. `sync_ingest` is gone.
- A new export never takes an expired source lock (D-258).


![AWS architecture of the queue-driven document sync](../assets/diagrams/sync-architecture.svg)

The picture is built by `docs/assets/diagrams/build_sync_architecture.py` from the official AWS Architecture Icons.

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

## What we adopted from AWS, and what we changed

| AWS reference | Here | Why |
|---|---|---|
| S3 event → EventBridge → SQS → Lambda → Step Functions | Step Functions `SendMessage` → SQS → Lambda → Step Functions | The producer is our export machine, so it sends the request after its whole export. No bucket notification, no rule. |
| 1 event per changed document | 1 request per finished source export | The exporters write in bulk. A per-document trigger would index half an export. |
| Capacity check before the start, 300 s wait | Start at once; `ConflictException` means busy; 300 s wait | Bedrock reports a busy Knowledge Base on start (live: HTTP 409), and the start must handle it anyway: a check first is racy and adds calls. |
| DynamoDB job tracking table | The existing source lock and last complete sync items | The lock already proves ownership; the job is found by its `Description`. |
| Standard queue, 14 days, 5 receives, DLQ | The same; visibility 180 s (6 × the 30 s consumer timeout) | AWS guidance for Lambda with SQS. |

SQS stays on purpose (owner, 2026-12-02): it decouples export from indexing, buffers requests durably, and
lets any future source join through 1 versioned message. A request waiting over 1 hour raises
`IngestSourceQueueAgeAlarm` (the consumer stopped); a request that fails 5 times goes to the DLQ (`IngestSourceDlqAlarm`).

## Correctness

- **Duplicates.** The run name is fixed per request, and the run input is the request itself, so a retried `SendMessage`
  (the same body) gives the same name and input. `ExecutionAlreadyExists` alone does not prove a duplicate: the consumer
  compares the stored input; the same request is acknowledged, a different one fails the message (DLQ, alarm).
- **Lost answers.** Every `sync_ingest` step is idempotent and retried on a timeout: the takeover accepts its own
  owner, `StartOrResumeIngestion` resumes the job with its `Description`, and the commit recognises its own job id.
- **Unknown outcome.** The workflow never releases the lock. `sync_ingest` releases it only when the outcome is known
  (job ended, start refused). Any other error emails and keeps the lock until it expires ([D-134](../decision-log.md#d-134)).
- **Freshness.** Only a complete export whose job ended `COMPLETE` with 0 failed documents commits; a replay of an
  older export cannot move it back (`CommitSuperseded`).
- **Interrupted export.** A killed batch may leave a new body with old metadata: no request, lock released; the next
  export rewrites the pair, because the checkpoint state is written after its objects.
- **Notifications.** 1 email per failure. No failed-execution alarm repeats it; timeouts and aborts, which send no
  email, keep an alarm. The DLQ has an alarm. The RUNBOOK sections "Sync failure emails" and "Replay an ingestion
  request" give the action.

## Locking decision

1 lock per source, no global lock: Bedrock enforces its own 1-job limit. The exporter writes a document, then its
metadata file (`ingestion/common/engine.py`, `checkpoint`), so no job may read a source while it exports. 1 hold
lasts from the export's `acquire` to `FinaliseIngestion`. The takeover succeeds only if the requesting export still
holds the lock, or this run already holds it (a retry); it rewrites the owner to `ingest#<run>`, so a 2nd run for the
same export is refused. It never takes a free or expired lock: the request could then be older than the S3 content
and record the wrong export (review 2026-12-02). Recovery after a release or an expiry is a new export, which rewrites
only changed content and sends a fresh request. Each exporter may write only its own lock; only
`sync_ingest` writes a last complete sync.

`SOURCE_LOCK` = max(machine timeouts) + 30 min queue handoff + 30 min = 25 h. The takeover renews it.

**Accepted risk (review 2026-12-02).** An expired lock proves that its workflow stopped, not that its Bedrock job
stopped. A job can outlive an IngestSource run that timed out (24 h) or was stopped by hand; once the lock expires, an
export could write while that job reads. A guard would need the exporters to call Bedrock, which the design forbids.
Both cases raise an alarm (`IngestSourceTimedOutExecutionsAlarm`, `IngestSourceAbortedExecutionsAlarm`), and the
RUNBOOK action is to stop the Knowledge Base job. The worst result is 1 document indexed with old metadata until the
next sync.

## Live evidence (dev, source mock, 2026-12-02)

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

Not tested live: the simplified version, a lost start answer, a killed batch, a DLQ replay, and retrieval after updates
and deletions.

## Rejected

- **S3 event and EventBridge rule as the trigger.** Our producer is a state machine; the event adds a bucket setting,
  a rule and an S3 read, and no guarantee.
- **Direct `StartExecution` from ExportAll.** It couples export to ingestion and gives no durable buffer.
- **Pipes instead of the consumer.** `PipeTargetStateMachineParameters` cannot set the run name.
- **FIFO queue.** Ordering does not serialise asynchronous jobs.
- **Every decision as a state** (the first version: 35 and 40 states). Each decision is now 1 idempotent Lambda step.
- **1 combined machine (SyncTarget).** 1 source would wait for the other.
