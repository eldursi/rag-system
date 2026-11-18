# Design 69: the sync in 2 machines, ExportAll and IngestAll ("Shape C")

Status: draft for owner review (2026-11-18). Not built. No code is changed by this document.

Inputs:

- The owner's decision: `issues/69-sync-parallel-exports-serial-ingestion.md` ("the ticket").
- The drawing: `docs/diagrams/sync-redesign-proposal-2026-11-18.png` ("the drawing").
- The research: `docs/research/kb-ingestion-orchestration-2026-11-18.md` ("the research").
- Today's code: `infra/constructs/sync-workflow-construct.ts` ("today's machine"), `infra/ingestion-stack.ts`,
  `infra/constructs/ingestion-construct.ts`, `infra/constructs/confluence-ingestion-construct.ts`,
  `ingestion/common/lease.py`, `ingestion/common/handler.py`, `ingestion/common/engine.py`.

`[VERIFY]` marks a fact that no primary source or live run confirms. Section 9 lists them.

## Terms

- **State machine** (or **machine**): a workflow in AWS Step Functions. It is a list of named
  steps, called **states**. One run of a machine is an **execution**. Each execution has a unique
  **execution name** and keeps an **execution history**, the list of events you read in the console.
- **Standard workflow**: the Step Functions type that can run for up to 1 year. Both machines are
  Standard, like today's machine (D-13).
- **ASL**: Amazon States Language, the JSON that defines a machine. CDK writes it for us.
- **Parallel state**: runs 2 or more **branches** at the same time and waits for all of them.
  Its output is an array, with 1 element per branch.
- **Map state**: runs the same steps once for each item of an array. Each run is an **iteration**.
  `MaxConcurrency: 1` makes the iterations run one at a time.
- **Choice state**: picks the next state from the data, like an `if`.
- **Pass state**: writes fixed or copied data and moves on. It calls nothing.
- **ResultPath / ResultSelector / Parameters**: ASL fields that shape data. `ResultSelector` picks
  fields from a task's result. `ResultPath` says where the result goes in the state's data
  (`null` means "throw the result away"). `Parameters` (on a Pass) builds a new object.
- **Lease**: the item `lock#<source>` in the freshness table. Its holder alone may write that
  source's documents (D-28). The exporter Lambda takes it, and only the exporter Lambda writes or
  deletes it (D-70). The holder is named by `leaseOwner`, which is an execution name.
- **Watermark**: the item `source#<source>`. It records when a source was last captured and fully
  indexed. `/query` reads it to decide whether the index is stale (D-75).
- **Watermark heartbeat**: the CloudWatch metric `RagIngestion/Sync` `SourceWatermarkUpdated`. The
  machine publishes it after each commit. The freshness alarm watches for its silence (D-40).
- **Knowledge Base (KB)**: the Bedrock index. It has 1 **data source** per S3 prefix (`gitlab/`,
  `confluence/`). An **ingestion job** reads 1 data source into the KB.
- **KB slot**: the right to run an ingestion job. AWS allows 1 running job per KB, 1 per data source
  and 5 per account. None of these quotas can be raised (the research, Q1).
- **Outcome**: the 1-word result of one source in one stage: `ok`, `incomplete`, `skipped`,
  `failed`, and in IngestAll also `notIngested`.

---

## 1. Goals and non-goals

### Goals (what changes)

1. The 2 exports run at the same time. Today Confluence starts only after GitLab has exported,
   indexed and committed. After the change, the slower export sets the wait, not the sum.
2. Ingestion runs one job at a time. Before each job, the machine checks that the KB is free
   (`WaitForKbSlot`). Today the machine starts the job and relies on the `ConflictException`
   retry. That retry stays, but only as the safety net.
3. The sync splits **by stage**, not by source. ExportAll talks to the sources (GitLab,
   Confluence, the leases, S3). IngestAll talks to the KB (jobs, commit, heartbeat).
4. A new source costs states in ExportAll only, plus 1 KB-slot check. IngestAll has no state named
   after a source: it iterates over a list.
5. Each stage has its own execution-failed alarm. An export failure pages as an export failure.
   An ingestion failure pages as an ingestion failure.

### Non-goals (what stays exactly as it is)

| Kept | Where it lives | Why it can stay |
|---|---|---|
| The exporters (code, payload, env, grants, alarms) | `ingestion/**`, `ingestion-construct.ts`, `confluence-ingestion-construct.ts`, `python-export-lambda.ts` | The payload contract is unchanged: `{owner, source}` to export, `{action: commit|release, owner, ...}` to settle (D-70). `SOURCE_LEASE_SECONDS` keeps its value, 14400, so no Lambda configuration changes. |
| The lease and its rules | `ingestion/common/lease.py` | The owner is still an execution name. The acquire condition, the commit transaction and the conditional release are unchanged (D-28, D-34, D-70). |
| The commit transaction | `lease.py` `DynamoSourceLease.commit` | 1 `TransactWriteItems`: put the watermark, delete the lease if still owned. IngestAll calls it with the ExportAll owner name (section 3). |
| The watermark heartbeat | metric `SourceWatermarkUpdated`, dimension `Source` | Published after the commit only, as today (D-40). The freshness alarm window stays about 18 h (section 3.3 shows why). |
| The S3 layout | `gitlab/`, `confluence/`, `ingestion-state/` | Nothing in the export changes. |
| The schedule | 03:00 and 15:00 UTC (`SYNC_SCHEDULE_HOURS_UTC`, D-39) | ExportAll takes over the 2 rules, the target DLQ and the retry policy. |
| The export task is not retried | `Export-<source>` | D-34: a retry cannot prove the first invocation did not run. |
| The D-27 gate | `IngestionDone?`, `ExportWasComplete?` | Only a `COMPLETE` job with 0 failed documents and a complete export commits. |
| The time budget | `engine.py`, D-96 | The exporter still stops before its 15-minute timeout. |
| The other alarms | quarantine, stale project, budget stop, export errors, KB ingestion failure | They watch the exporters and the KB log. Nothing they watch changes. |

---

## 2. The 2 state machines

### 2.1 Shape at a glance

```
ExportAll (schedule 03:00, 15:00 UTC; timeout 1 h)
  Exports (Parallel)
    branch gitlab:     Export -> SourceOwned? -> Ok | Incomplete | NotifyConflict -> Skipped
                       (catch) NotifyFailure -> ReleaseLockOnFailure -> Failed
    branch confluence: the same
  AnyExportUsable?
    yes -> StartIngestAll (states:startExecution, no wait) -> AnyExportFailed?
    no  -> ReleaseLeasesStillHeld-<source>... -> AnyExportFailed?
  AnyExportFailed? -> ExportFailed (Fail) | ExportComplete (Succeed)

IngestAll (started by ExportAll; timeout 3 h)
  IngestSources (Map, MaxConcurrency 1, 1 iteration per source):
    Usable? -> NotIngested
            -> WaitForKbSlot (Parallel: ListIngestionJobs per KB data source) -> KbSlotFree?
                 busy -> KbSlotWait 60 s -> CountSlotCheck -> WaitForKbSlot
                 busy too long -> NotifyFailure
                 free -> StartIngestionJob -> WaitIngestion 60 s -> GetIngestionJob -> IngestionDone?
                   running -> WaitIngestion
                   bad     -> NotifyFailure -> ReleaseLockOnFailure -> MarkFailed
                   clean   -> ExportWasComplete?
                     yes -> CommitSource -> PublishWatermark -> Ingested
                     no  -> NotifyIncomplete -> ReleaseLock -> IngestedPartial
  AnyFailed? -> IngestFailed (Fail) | IngestComplete (Succeed)
```

State count with 2 sources: ExportAll 26, IngestAll 26, total 52. Today's machine has 33. The
drawing counts 35, because it draws the outcomes as arrows. In ASL each outcome needs a state
(2.2, decision D2). A third source adds 11 states: 9 in its ExportAll branch, 1
`ReleaseLeasesStillHeld-<source>`, and 1 `ListIngestionJobs-<prefix>` for its data source.
State transitions cost about $0.000025 each, and a run uses well under 200, so the count is a
readability cost only (the research, Q3).

### 2.2 Decisions that shape both machines

**D1. JSONPath, not JSONata.** Step Functions offers 2 query languages. JSONata could compute an
outcome in one expression (`exportComplete ? 'ok' : 'incomplete'`) and would remove the 4 outcome
Pass states per branch. It loses for 2 reasons. The D-98 simulator in
`tests/fitness/sync-alarms.fitness.test.ts` interprets JSONPath, and teaching it JSONata needs the
`jsonata` npm package, a new dependency (AGENTS.md rule 11, global rule: ask first). And today's
machine and every ASL fact in this repo are JSONPath. Evidence: the simulator's `matches` and
`readPath` functions handle JSONPath only.

**D2. Each Parallel branch ends in 1 of 4 Pass states, named after its outcome.** A Parallel state
fails as a whole when any branch fails ("If any branch fails ... the entire Parallel state is
considered to have failed and all its branches are stopped", the research, Q3). So every error in
a branch is caught inside the branch, and every path ends in a Pass that writes the outcome object.
Alternatives considered:

- Static `ResultSelector` on the last task (for example `NotifyConflict` with
  `ResultSelector: {"outcome": "skipped"}` and `ResultPath: "$"`). It saves 2 states per source.
  Rejected: a `ResultSelector` sees only the task's own result, so it cannot copy the export
  summary next to the outcome; and the catch path after a failed release still needs a Pass. Two
  mechanisms for one job is harder to read than one.
- A `Succeed` state at the end of each path, with the raw data as output, and the outcome derived
  later from `sourceLocked`, `exportComplete` and `error`. Rejected: every reader (the Choice states,
  IngestAll, the operator in the console) would re-derive the outcome from 3 fields.

The Pass states make the console history read like the drawing: the last state of each branch is
`Ok-gitlab`, `Incomplete-gitlab`, `Skipped-gitlab` or `Failed-gitlab`.

**D3. IngestAll iterates with a Map state, `MaxConcurrency: 1`, not a Choice loop.** The owner asked
for a decision.

| | Map, `MaxConcurrency: 1` (chosen) | Choice loop with an index |
|---|---|---|
| Serial order | Given by the service. | Built by hand: a counter, `States.ArrayGetItem`, `States.ArrayLength`, `States.MathAdd`, about 3 extra states. |
| Data of one source leaking into the next | Impossible: each iteration gets a fresh object from `ItemSelector`. | Possible: `$.job`, `$.status` and `$.error` of GitLab are still in the data when Confluence starts, and a missed overwrite reads the wrong job. |
| Console | Each iteration is listed by index. | One long flat history. |
| Result | An array of outcomes, 1 per source, in input order. | Built by hand. |
| Limits | Inline Map: 40 concurrent iterations; the history quota (25,000 events) counts all iterations. A 3-hour run polls at most 180 times at about 5 events each, so about 1,000 events. | The same history quota. |

Distributed Map is not used: it is built for thousands of items and adds child executions for
nothing at 2 to 5 sources (the research, Q3). Iteration order with `MaxConcurrency: 1` follows the
array order [VERIFY in the live proof; the simulator assumes it]. ExportAll writes GitLab first,
as the drawing says.

**D4. Per-source facts travel in the input document, not in IngestAll's states.** An iteration
needs the source name, its data source id and its exporter Lambda ARN. ExportAll knows all 3 at
synth time and writes them into the outcome object (2.3). IngestAll then calls the exporter through
the optimized `arn:aws:states:::lambda:invoke` integration with `FunctionName.$`. CDK's
`LambdaInvoke` takes only a fixed function, so these 2 tasks are written as `CustomState`
[VERIFY at build that CDK 2.277 has no JSONPath function name on `LambdaInvoke`]. The IAM policy
still limits the invoke to the 2 exporters (section 4), so a forged ARN in a hand-started
execution fails with `States.Permissions`. The alternative, a `WhichSource?` Choice that routes to
per-source commit and release tasks, puts source names back into IngestAll (goal 4).

**D5. The lease is split, not lengthened: ExportAll 1 h + IngestAll 3 h = the 4-hour lease.**
Section 3.3 gives the proof and the alternatives.

### 2.3 The input document (the seam between the 2 machines)

IngestAll's whole interface is 1 JSON document. ExportAll builds it in `StartIngestAll`. A person can
also start IngestAll by hand with it, to re-index without exporting again.

```json
{
  "owner": "3f6c1a2e-8f0b-4f7e-9c3d-0a1b2c3d4e5f",
  "sources": [
    {
      "source": "gitlab",
      "outcome": "ok",
      "dataSourceId": "ABCDEFGHIJ",
      "exportFunctionArn": "arn:aws:lambda:eu-west-1:111122223333:function:RagIngestionStack-IngestionExportFn...",
      "export": {
        "written": 3, "sidecars_written": 3, "tombstoned": 0, "unchanged": 120,
        "identifiers_written": 2, "identifiers_removed": 0, "conflicts": 0,
        "ingest_triggered": false, "sourceLocked": false, "exportComplete": true,
        "incomplete": 0, "quarantined": 0, "stale": 0, "incompleteReason": "",
        "scopesNotReached": [], "snapshotCapturedAt": "2026-11-19T03:00:04Z"
      }
    },
    { "source": "confluence", "outcome": "failed" }
  ],
  "AWS_STEP_FUNCTIONS_STARTED_BY_EXECUTION_ID": "arn:aws:states:eu-west-1:111122223333:execution:ExportAllMachine...:3f6c1a2e-..."
}
```

- `owner` is the ExportAll execution name. It is the `leaseOwner` the exporters wrote. IngestAll
  passes it to every commit and release. IngestAll does **not** use its own `$$.Execution.Name` for
  this, even though the 2 names are equal by design (decision below). Reading `owner` from the
  input keeps the lease rule true for a hand-started IngestAll with a different name.
- `sources` has 1 entry per **configured** source, in ExportAll branch order, whatever the outcome.
  `skipped` and `failed` entries carry no `export`, `dataSourceId` or `exportFunctionArn`.
- `export` is the exporter's summary (`engine.export_summary`), unchanged. The commit needs it
  (`lease.watermark_item` reads `exportComplete`, `quarantined`, `stale`, `snapshotCapturedAt`).
  Size: about 0.5 KB per source, far below the 256 KiB limit.
- `AWS_STEP_FUNCTIONS_STARTED_BY_EXECUTION_ID` links the 2 executions in the console (the research,
  Q3). CDK adds it with `associateWithParent: true`.

### 2.4 ExportAll, state by state

Machine: `ExportAllMachine`, Standard, `timeout: EXPORT_ALL_TIMEOUT` (1 h), logs at ERROR level to
its own `opsLogGroup`, as today. Started by 2 EventBridge rules (03:00, 15:00 UTC) with the target
DLQ, 2 retries and a 1-hour maximum event age, all moved unchanged from today's machine.

`<s>` is the source name (`gitlab`, `confluence`). States marked "per source" exist once per
configured source.

| State | Type | What it does | Input / output fields | Retry | Catch target | Why |
|---|---|---|---|---|---|---|
| `Exports` | Parallel | Runs 1 branch per configured source at the same time. | In: the schedule event (unused). Out: `ResultPath: $.exports`, an array of outcome objects in branch order. | none | `States.ALL` -> `ReleaseLeasesStillHeld-<first source>`, `ResultPath: $.exportsError` | Goal 1. The catch is for a fault the branches could not catch themselves (for example an SNS publish failing in `NotifyConflict`); it must still release every lease this run holds. |
| `Export-<s>` (per source) | Task, `LambdaInvoke` | The exporter takes the lease, then runs the change-only export. | Payload `{owner: $$.Execution.Name, source: "<s>"}`, `payloadResponseOnly`. Out: `ResultPath: $.export`. | none (`retryOnServiceExceptions: false`, D-34) | `States.ALL` -> `NotifyFailure-<s>`, `ResultPath: $.error` | Unchanged from today. |
| `SourceOwned-<s>` | Choice | Reads the export summary. | `$.export.sourceLocked == true` -> `NotifyConflict-<s>`; `$.export.exportComplete == true` -> `Ok-<s>`; default -> `Incomplete-<s>`. | - | - | The exporter reports a held lease as data, not as an error (`lease.locked_summary`), because Lambda error names are unreliable in `ErrorEquals` (today's comment). |
| `NotifyConflict-<s>` | Task, `SnsPublish` | Emails ops: another run owns the source. | Subject unchanged: `RAG ingestion skipped (<s>) - source already owned by a running sync`. `ResultPath: null`. | none | none (the Parallel catch) | Unchanged from today. |
| `NotifyFailure-<s>` | Task, `SnsPublish` | Emails ops: the export failed. | Subject `RAG ingestion export failed (<s>)`; message `$` (includes `$.error`). `ResultPath: null`. | none | none (the Parallel catch) | The subject names the stage, so an operator tells an export failure from an ingestion failure by the subject alone. |
| `ReleaseLockOnFailure-<s>` | Task, `LambdaInvoke` | Releases the lease this run took. | Payload `{action: "release", owner: $$.Execution.Name}`. `ResultPath: null`. | CDK default for Lambda service errors (6 attempts, 2 s, backoff 2) | `States.ALL` -> `Failed-<s>`, `ResultPath: null` | Release is idempotent and conditional on the owner, so retries are safe (D-70). A failed release falls through: `ReleaseLeasesStillHeld` tries again, and expiry is the backstop. |
| `Ok-<s>` | Pass, End | Writes the outcome. | `Parameters: {source: "<s>", outcome: "ok", dataSourceId: "<id>", exportFunctionArn: "<arn>", "export.$": "$.export"}` | - | - | D2, D4. |
| `Incomplete-<s>` | Pass, End | Writes the outcome. | The same, with `outcome: "incomplete"`. | - | - | An incomplete export still gets indexed (what could be read is better than nothing), but its watermark is withheld (D-27). |
| `Skipped-<s>` | Pass, End | Writes the outcome. | `{source: "<s>", outcome: "skipped"}` | - | - | This run never held the lease, so there is nothing to release. |
| `Failed-<s>` | Pass, End | Writes the outcome. | `{source: "<s>", outcome: "failed"}` | - | - | The error is in the email and in the history; IngestAll does not need it. |
| `AnyExportUsable?` | Choice | Is there anything to index? | Or over every branch index `i`: `$.exports[i].outcome` equals `ok` or `incomplete` -> `StartIngestAll`; default -> `ReleaseLeasesStillHeld-<first source>`. | - | - | The ticket's condition. CDK writes 1 rule per configured branch, so no array search is needed. |
| `StartIngestAll` | Task, `StepFunctionsStartExecution`, `REQUEST_RESPONSE` (`states:startExecution`, no `.sync`) | Starts IngestAll and does not wait. | `Name: $$.Execution.Name`; input as in 2.3 (`owner.$: $$.Execution.Name`, `sources.$: $.exports`, `associateWithParent: true`). `ResultSelector: {"executionArn.$": "$.ExecutionArn"}`, `ResultPath: $.ingest`. | 1st: `StepFunctions.ExecutionAlreadyExistsException`, `MaxAttempts: 0`. 2nd: `States.TaskFailed`, 3 attempts, 2 s, backoff 2, `JitterStrategy: FULL`. | 1st: `StepFunctions.ExecutionAlreadyExistsException` -> `AnyExportFailed?`, `ResultPath: $.ingestAlreadyStarted`. 2nd: `States.ALL` -> `ReleaseLeasesStillHeld-<first source>`, `ResultPath: $.startError`. | Fire and forget (the ticket). The fixed name makes the start idempotent: a Standard `StartExecution` with the same name and input as a running execution succeeds and returns the same execution; for a closed one it returns `ExecutionAlreadyExists` [VERIFY wording on the API page], which here means "it already ran". A real failure to start leaves the usable leases with this run, so this run releases them. |
| `ReleaseLeasesStillHeld-<s>` (per source, chained) | Task, `LambdaInvoke` | Releases this run's lease on every configured source. | Payload `{action: "release", owner: $$.Execution.Name}`. `ResultPath: null`. Next: the next source's release, then `AnyExportFailed?`. | CDK default Lambda retries | `States.ALL` -> the next state in the chain, `ResultPath: null` | Reached only when IngestAll is not started. The release deletes the lease only if `leaseOwner` is this execution (`lease._RELEASE_CONDITION`), so releasing a source this run never held, or already released, is a no-op. That makes "release all" safe and simple; no state has to know which leases are still held. |
| `AnyExportFailed?` | Choice | Did this stage fail? | `$.exportsError` is present, or `$.startError` is present, or any `$.exports[i].outcome == failed` -> `ExportFailed`; default -> `ExportComplete`. | - | - | Decision below (D6). The `IsPresent` rules come first, so the Choice never reads `$.exports` on the path where the Parallel failed (a comparison on a missing path raises `States.Runtime`). |
| `ExportFailed` | Fail | Ends the execution FAILED. | Error `ExportFailed`, cause `At least one export failed or IngestAll could not start - see NotifyFailure-<source>`. | - | - | Moves `ExecutionsFailed`, so `ExportAllFailedExecutionsAlarm` pages. |
| `ExportComplete` | Succeed | - | - | - | - | - |

**D6. ExportAll fails when any export failed, even after it started IngestAll.** The drawing goes
`StartIngestAll -> ExportComplete`. Then a GitLab 401 with a healthy Confluence would end SUCCEEDED,
and only `IngestionExportErrorsAlarm` and, about 18 h later, the freshness alarm would page.
D-98 keeps the rule "the execution fails when any branch failed, so the execution alarm pages".
`AnyExportFailed?` keeps it per stage. It costs 1 Choice state. An all-`skipped` run (a manual run
that overlapped another) ends in `ExportComplete`, as today's skipped branch ends in
`SyncComplete`: another run owns the work, and `NotifyConflict` has already emailed. The drawing
sends "no usable source" to `ExportFailed`; this design does that only when something failed.
Open question 1 asks the owner to confirm.

### 2.5 IngestAll, state by state

Machine: `IngestAllMachine`, Standard, `timeout: INGEST_ALL_TIMEOUT` (3 h), logs at ERROR level.
No schedule: only ExportAll (or a person) starts it.

States inside the Map have no source suffix; the iteration's `$.item.source` names the source in
messages and metrics.

| State | Type | What it does | Input / output fields | Retry | Catch target | Why |
|---|---|---|---|---|---|---|
| `IngestSources` | Map, inline, `MaxConcurrency: 1` | Runs the steps below once per source, one at a time. | `ItemsPath: $.sources`. `ItemSelector: {"owner.$": "$.owner", "item.$": "$$.Map.Item.Value", "slot": {"checks": 0}}`. Out: `ResultPath: $.results`, an array of `{source, outcome}`. | none | none | D3. No Map-level catch: every task inside catches its own errors, and the errors that escape (`States.Runtime`, `States.DataLimitExceeded`) are not caught by `States.ALL` anyway (aws-serverless orchestration reference, "Built-in error names"). Such a crash fails the execution, `IngestAllFailedExecutionsAlarm` pages, and the leases expire. |
| `Usable?` | Choice | Skip sources ExportAll could not use. | `$.item.outcome` equals `ok` or `incomplete` -> `WaitForKbSlot`; default -> `NotIngested`. | - | - | IngestAll receives every configured source, so the record of the run is complete. |
| `NotIngested` | Pass, End | Records "not this stage's failure". | `Parameters: {"source.$": "$.item.source", outcome: "notIngested", "exportOutcome.$": "$.item.outcome"}` | - | - | An export failure already failed ExportAll (D6). Counting it again here would page twice for 1 fault. |
| `WaitForKbSlot` | Parallel, 1 branch per **KB data source** | Asks Bedrock whether any job runs on this KB. | Out: `ResultPath: $.kbSlot`, an array of `{running}`. | inside each branch (below) | `States.ALL` -> `NotifyFailure`, `ResultPath: $.error` | `ListIngestionJobs` needs a data source id (`knowledgeBaseId` and `dataSourceId` are both required in its path) [VERIFY on the API page], and the quota is per KB. So the check reads every data source of the KB, including one with no configured source (`kb.dataSourceIds`, all prefixes). |
| `ListIngestionJobs-<prefix>` (per KB data source) | Task, `CallAwsService` `bedrockagent:listIngestionJobs` | Lists running jobs of 1 data source. | `KnowledgeBaseId`, `DataSourceId`, `Filters: [{Attribute: "STATUS", Operator: "EQ", Values: ["STARTING", "IN_PROGRESS", "STOPPING"]}]`, `MaxResults: 1`. `ResultSelector: {"running.$": "States.ArrayLength($.IngestionJobSummaries)"}`. | `BedrockAgent.ThrottlingException`: 3 attempts, 5 s, backoff 2, jitter FULL | (the Parallel catch) | Reads the truth from Bedrock itself, so it also sees a job someone started by hand in the console, which no lock of ours could see. [VERIFY]: the filter shape, that `STOPPING` holds the slot, and the error name. |
| `KbSlotFree?` | Choice | Free, busy, or busy too long. | 1st rule: And over every index `i`: `$.kbSlot[i].running == 0` -> `StartIngestionJob`. 2nd rule: `$.slot.checks >= KB_SLOT_MAX_CHECKS` (30) -> `NotifyFailure`. Default -> `KbSlotWait`. | - | - | The bound: 30 checks, 60 s apart, about 30 minutes. Section 3.3 shows it fits inside the lease. |
| `KbSlotWait` | Wait, 60 s | - | - | - | - | The same interval as the job poll. |
| `CountSlotCheck` | Pass | Adds 1 to the counter. | `Parameters: {"checks.$": "States.MathAdd($.slot.checks, 1)"}`, `ResultPath: $.slot`. Next: `WaitForKbSlot`. | - | - | A Wait loop has no built-in limit; the counter makes the bound explicit and testable instead of relying on the machine timeout. |
| `StartIngestionJob` | Task, `CallAwsService` `bedrockagent:startIngestionJob` | Starts the job for this source's data source. | `KnowledgeBaseId` (fixed), `DataSourceId.$: $.item.dataSourceId`, `ClientToken.$: States.Hash(States.Format('{}-{}', $.owner, $.item.source), 'SHA-256')`. `ResultSelector: {"JobId.$": "$.IngestionJob.IngestionJobId"}`, `ResultPath: $.job`. | `BedrockAgent.ThrottlingException`: 3 attempts, 10 s, backoff 2, jitter FULL. `BedrockAgent.ConflictException` and `BedrockAgent.ServiceQuotaExceededException`: 5 attempts, 60 s, backoff 2 (about 31 min), as today. | `States.ALL` -> `NotifyFailure`, `ResultPath: $.error` | Decisions D7 and D8 below. |
| `WaitIngestion` | Wait, 60 s | - | - | - | - | Unchanged. |
| `GetIngestionJob` | Task, `CallAwsService` `bedrockagent:getIngestionJob` | Reads the job. | `DataSourceId.$: $.item.dataSourceId`, `IngestionJobId.$: $.job.JobId`. `ResultSelector: {"Job.$": "$.IngestionJob"}` (the whole job, as today, because `Statistics` can be missing early), `ResultPath: $.status`. | `BedrockAgent.ThrottlingException`: 3 attempts, 5 s, backoff 2, jitter FULL | `States.ALL` -> `NotifyFailure`, `ResultPath: $.error` | The throttle retry is new. A throttled poll is not a failed job, and today it would fail the whole source. |
| `IngestionDone?` | Choice | The D-27 verdict on the job. | Unchanged from today: `COMPLETE` and `NumberOfDocumentsFailed` present and `== 0` -> `ExportWasComplete?`; `FAILED`, `STOPPED` or another `COMPLETE` -> `NotifyFailure`; default -> `WaitIngestion`. | - | - | Unchanged. |
| `ExportWasComplete?` | Choice | May this job set the watermark? | `$.item.export.exportComplete == true` -> `CommitSource`; default -> `NotifyIncomplete`. | - | - | Reads the exporter's own field, as today, not the `outcome` label. The 2 agree by construction; the field is the one `lease.watermark_item` checks again. |
| `CommitSource` | Task, `CustomState` on `arn:aws:states:::lambda:invoke` | The D-70 transaction: put the watermark, delete the lease if still owned. | `FunctionName.$: $.item.exportFunctionArn`; `Payload: {action: "commit", "owner.$": "$.owner", "export.$": "$.item.export", "jobId.$": "$.job.JobId"}`. `ResultSelector: {"committed.$": "$.Payload.committed", "partial.$": "$.Payload.partial"}`, `ResultPath: $.commit`. | Lambda service errors (`Lambda.ServiceException`, `Lambda.AWSLambdaException`, `Lambda.SdkClientException`, `Lambda.ClientExecutionTimeoutException`): 6 attempts, 2 s, backoff 2, the CDK default written out | `States.ALL` -> `NotifyFailure`, `ResultPath: $.error` | The commit is idempotent (a retry finds its own `jobId`), so retries are safe (D-70). D4 for the dynamic function. |
| `PublishWatermark` | Task, `CallAwsService` `cloudwatch:putMetricData` | The heartbeat. | `Namespace: RagIngestion/Sync`, `MetricName: SourceWatermarkUpdated`, `Dimensions: [{Name: "Source", "Value.$": "$.item.source"}]`, `Value: 1`. `ResultPath: null`. | 3 attempts, 5 s, backoff 2 (unchanged) | `States.ALL` -> `NotifyFailure`, `ResultPath: $.error` | After the commit, never before (D-40, today's comment). |
| `Ingested` | Pass, End | Records the result. | `{"source.$": "$.item.source", outcome: "ok"}` | - | - | - |
| `NotifyIncomplete` | Task, `SnsPublish` | Emails ops: indexed, but the watermark is withheld. | Subject `States.Format('RAG ingestion export incomplete ({}) - freshness withheld', $.item.source)` (unchanged wording). `ResultPath: null`. | none | none | Unchanged. In IngestAll, because the withheld watermark is decided after the job. |
| `ReleaseLock` | Task, `CustomState` lambda invoke | Releases the lease of an incomplete source. | `{action: "release", "owner.$": "$.owner"}`. `ResultPath: null`. Next: `IngestedPartial`. | Lambda service errors, as `CommitSource` | `States.ALL` -> `IngestedPartial`, `ResultPath: null` | A failed release is a delay, not a correctness problem (today's comment). |
| `IngestedPartial` | Pass, End | Records the result. | `{source, outcome: "incomplete"}` | - | - | Not a failure: the alarm for this case is the freshness alarm (D-40). |
| `NotifyFailure` | Task, `SnsPublish` | Emails ops: this source failed in ingestion. | Subject `States.Format('RAG ingestion sync failed ({})', $.item.source)` (today's wording); message `$`, which holds `$.error`, `$.slot.checks` and `$.kbSlot`, so "KB busy too long" is readable from the message. `ResultPath: null`. | none | none | 1 failure email per source, as today. |
| `ReleaseLockOnFailure` | Task, `CustomState` lambda invoke | Releases the lease. | `{action: "release", "owner.$": "$.owner"}`. `ResultPath: null`. | Lambda service errors | `States.ALL` -> `MarkFailed`, `ResultPath: null` | After a commit that succeeded and a heartbeat that failed, this finds nothing it owns, by design (today's comment). |
| `MarkFailed` | Pass, End | Records the result. | `{source, outcome: "failed"}` | - | - | D-98: the next source still runs. |
| `AnyFailed?` | Choice | Did this stage fail? | Or over every index `i`: `$.results[i].outcome == failed` -> `IngestFailed`; default -> `IngestComplete`. | - | - | CDK knows the number of configured sources, and ExportAll always sends all of them in fixed order, so 1 rule per index is enough. This avoids `States.ArrayContains` over `$[*]`, whose behaviour is unproven. |
| `IngestFailed` | Fail | - | Error `IngestFailed`, cause `At least one source failed to index - see NotifyFailure`. | - | - | `IngestAllFailedExecutionsAlarm` pages. |
| `IngestComplete` | Succeed | - | - | - | - | - |

**D7. The `ClientToken` is a SHA-256 hash of `owner` and source.** Today it is
`<execution name>-<source>`. AWS requires 33 to 256 characters (the research, Q5). A scheduled
execution name is a 36-character id, so today's token fits; a hand-started execution named
`test` gives an 11-character token and the call fails validation. The hash is always 64 characters,
and it is the same for the same export run, so a retried state or a duplicate IngestAll cannot
start a second paid job (Bedrock "ignores the request, but does not return an error" for a known
token). Alternative: `States.UUID()`. Rejected: it is random, so a retry would get a new token.
[VERIFY] how long Bedrock remembers a token, and what the repeat call returns.

**D8. `ServiceQuotaExceededException` joins the conflict retry.** The account is shared with the
project-agent stacks (D-21). The 5-jobs-per-account quota counts their jobs too, and
`ListIngestionJobs` on our KB cannot see them. `StartIngestionJob` documents
`ServiceQuotaExceededException` (HTTP 402) for this (the research, Q1). Without the retry, a busy
neighbour fails our source at once. The step names follow today's pattern
(`BedrockAgent.<ErrorCode>`) [VERIFY the prefix in the live proof].

**Why IngestAll's execution name equals ExportAll's.** `StartIngestAll` passes
`Name: $$.Execution.Name`. Names must be unique only within one machine, so this is allowed. 3 gains:
the start is idempotent (above); an operator finds the IngestAll of an ExportAll by name; and the
exporter log line `acquired gitlab lease for <owner>` joins both histories with 1 string.
Alternative: a prefix such as `ingest-<name>`. Rejected: an 80-character limit applies to names,
so a long hand-given ExportAll name would overflow.

---

## 3. The lease across 2 machines

### 3.1 Who takes it

The exporter Lambda, inside `Export-<s>` in ExportAll, as its first action (unchanged). The owner
is the ExportAll execution name. Nothing in IngestAll takes a lease.

### 3.2 Who releases it, on every path

Rule: ExportAll takes the lease; the machine that finishes the source releases it. ExportAll
releases it itself when it does not start IngestAll.

| Path | Who releases | State |
|---|---|---|
| Export failed | ExportAll | `ReleaseLockOnFailure-<s>`; again in `ReleaseLeasesStillHeld-<s>` if nothing is usable |
| Export found the lease held (`skipped`) | Nobody: this run never held it | - |
| Usable export, IngestAll started, job clean, export complete | IngestAll | `CommitSource` (the commit deletes the lease in the watermark transaction) |
| Usable export, IngestAll started, export incomplete | IngestAll | `ReleaseLock` |
| Usable export, IngestAll started, any failure (KB busy too long, start failed, job failed, commit failed, heartbeat failed) | IngestAll | `ReleaseLockOnFailure` |
| Usable export, `StartIngestAll` failed after its retries | ExportAll | `ReleaseLeasesStillHeld-<s>` |
| No usable export | ExportAll | `ReleaseLeasesStillHeld-<s>` (normally a no-op) |
| The `Exports` Parallel crashed | ExportAll | `ReleaseLeasesStillHeld-<s>` |
| ExportAll or IngestAll timed out, was stopped by hand, or crashed with `States.Runtime` | Nobody | Lease expiry (3.5) |
| A release task itself failed after its retries | Nobody | Lease expiry |

Every release is conditional on `leaseOwner == owner`. So a late release can never take a lease
that a newer run holds (`lease.release`).

### 3.3 Lease length against the queue wait

The lease is held from the export until IngestAll finishes that source. Confluence, second in the
queue, waits for GitLab's job while its lease runs. The design keeps the lease at 4 h and splits it:

```
EXPORT_ALL_TIMEOUT = 1 h
INGEST_ALL_TIMEOUT = 3 h
SOURCE_LEASE       = EXPORT_ALL_TIMEOUT + INGEST_ALL_TIMEOUT = 4 h   (SOURCE_LEASE_SECONDS = 14400, unchanged)
```

Why no IngestAll step can act on an expired lease:

1. The lease is acquired after ExportAll starts: `t_acquire >= t_ExportAll_start`.
2. IngestAll starts before ExportAll ends: `t_IngestAll_start <= t_ExportAll_start + 1 h`.
3. IngestAll ends within its timeout: `t_IngestAll_end <= t_IngestAll_start + 3 h`.
4. So `t_IngestAll_end <= t_ExportAll_start + 4 h <= t_acquire + 4 h`, the lease expiry.

This is today's rule ("no execution can outlive its own lease", `SYNC_MACHINE_TIMEOUT` comment),
restated for 2 executions. A fitness test pins `EXPORT_ALL_TIMEOUT + INGEST_ALL_TIMEOUT ==
SOURCE_LEASE` and both synthesized `TimeoutSeconds` (section 8).

The time budget inside IngestAll, worst case per source: KB slot wait up to 30 min (the bound),
then the job. ExportAll needs at most about 16 min (the 15-minute exporter timeout, D-96, plus
seconds of releases and the start). Our own jobs never make the slot wait: the Map runs them in
sequence, and the next iteration starts after the previous job is terminal. The slot wait is only
for a job started outside this run: a hand-started console sync, or a second IngestAll (3.4).

Alternatives considered:

- **Raise the lease to 6 h, with ExportAll 1 h and IngestAll 5 h.** It gives more room to slow jobs.
  It changes `SOURCE_LEASE_SECONDS` on both exporters (a Lambda configuration change) and moves the
  freshness alarm from about 18 h to about 20 h (`MAX_HEALTHY_WATERMARK_SILENCE_HOURS` = gap 12 h +
  lease). Not chosen now: there is no evidence that today's 4 h is short, and the goal is to leave
  the exporters untouched. Chosen if the live proof shows a job longer than about 60 minutes.
- **Separate leases per stage** (an "ingest lease"). Rejected: the lease must span export through
  indexing, or a second export could rewrite S3 while the first job indexes it (`lease.py` module
  docstring).

The freshness window does not move. The longest healthy silence is still one schedule gap plus one
full lease: a commit can come at most 4 h after its scheduled start. So `FRESHNESS_ALARM_WINDOW_HOURS`
stays 18 h, derived as today (D-40), with `SOURCE_LEASE` in place of `SYNC_MACHINE_TIMEOUT`.

### 3.4 The next ExportAll starts while IngestAll still runs (the `locked` outcome)

- **Scheduled runs cannot overlap.** The gap is 12 h and the longest sync is 4 h.
  `sync-cadence.fitness.test.ts` keeps pinning `gap > SOURCE_LEASE`.
- **A hand-started ExportAll can overlap.** Per source, the exporter decides:
  - The source is still leased by the running IngestAll (in the queue or in its job): the
    exporter returns `sourceLocked: true`. The branch emails `NotifyConflict` and ends `Skipped`.
    Nothing is exported, so S3 does not change under the running job.
  - The running IngestAll already committed or released that source: the lease is free. The new
    run exports it (`ok`) and starts a second IngestAll. That one's `WaitForKbSlot` sees the first
    run's job and waits; the `ConflictException` retry covers the gap between the check and the
    start. The 2 IngestAll executions work on different sources, one job at a time.
  - Both sources skipped: no IngestAll starts, and ExportAll ends `ExportComplete` (D6).

### 3.5 IngestAll dies mid-way

Causes: the 3-hour timeout (a job that never ends), a stop by hand, a `States.Runtime` crash.

1. The alarm fires: `IngestAllTimedOutExecutionsAlarm`, `IngestAllAbortedExecutionsAlarm` or
   `IngestAllFailedExecutionsAlarm`.
2. Sources already committed keep their new watermark. The others keep the old watermark and their
   lease.
3. A job already started keeps running in Bedrock. Stopping the execution does not stop the job.
4. Each held lease expires at `t_acquire + 4 h`, at most about 1 h after an IngestAll timeout.
5. The next scheduled ExportAll (at least 8 h later) takes the expired lease
   (`attribute_not_exists(pk) OR leaseExpiresAt <= :now`) and exports again. Its IngestAll waits for
   any job still running.

### 3.6 The single leaked-lease recovery path

There is one recovery path, and it is the existing one: **wait for the lease to expire, and let the
next run take it.** No new tool, no cleanup machine. The runbook section "Concurrent-sync safety"
keeps its procedure: compare `leaseExpiresAt` with the current time; a past time needs nothing.
2 changes to that section: check for RUNNING executions on **both** machines before a manual run,
and never delete a `lock#<source>` item while an IngestAll execution with the same name as its
`leaseOwner` is RUNNING (it may be waiting for the KB slot and will commit later).

Rejected: an EventBridge rule on FAILED, TIMED_OUT and ABORTED that releases leases (the shape of
the AWS semaphore blog, the research Q4). It adds a rule and a cleanup task for a case that expiry
already closes within at most 4 h, while the next run is at least 8 h away.

---

## 4. IAM

Each machine gets its own role, built by CDK from the tasks, as today. Least privilege per machine:

| Permission | ExportAll | IngestAll | Why |
|---|---|---|---|
| `lambda:InvokeFunction` on the GitLab and Confluence exporter ARNs | yes | yes | ExportAll exports and releases; IngestAll commits and releases. IngestAll's grant is written by hand (`addToRolePolicy`) because its invoke tasks are `CustomState` (D4); the resources are the 2 exporter ARNs (and their `:*` versions, as `LambdaInvoke` grants), never `*`. |
| `states:StartExecution` on `IngestAllMachine` ARN | yes | no | `StepFunctionsStartExecution` with `REQUEST_RESPONSE` grants exactly this. |
| `states:DescribeExecution`, `states:StopExecution` | no | no | Needed only by `.sync` (wait for the child). Fire and forget does not wait. |
| `events:PutTargets`, `events:PutRule`, `events:DescribeRule` on `StepFunctionsGetEventsForStepFunctionsExecutionRule` | no | no | This EventBridge managed rule exists only so a `.sync` parent learns when its child ends (the research, Q3, `connect-stepfunctions`). Fire and forget never waits, so the rule and its grants are not needed. |
| `bedrock:ListIngestionJobs`, `bedrock:StartIngestionJob`, `bedrock:GetIngestionJob` on the KB ARN | no | yes | ExportAll never talks to the KB. `ListIngestionJobs` is new [VERIFY the IAM resource type is `knowledge-base`]. |
| `sns:Publish` on `OpsAlerts` | yes | yes | Both machines email. |
| `cloudwatch:PutMetricData` on `*` | no | yes | Only IngestAll publishes the heartbeat. The action has no resource-level permission, so `*` is the only scope (today's comment). |
| Any `dynamodb:*` | no | no | D-70: neither machine writes the source record. The exporters keep their own `grantSourceLease` grants on `lock#<source>` and `source#<source>`, unchanged (D-34). |
| `logs:*` delivery actions | yes | yes | CDK adds them for each machine's log group, as today. |

The EventBridge schedule role (`events.amazonaws.com`) gets `states:StartExecution` on
`ExportAllMachine` only, as today's rule does on `SyncMachine`.

Unrelated note, not changed here: every exporter still holds `bedrock:StartIngestionJob` from
`addPythonExportLambda`, for the self-triggering mode no stack uses since D-109.

---

## 5. Observability

### 5.1 Alarms

Every alarm keeps its metric, threshold, period, `treatMissingData` and SNS action. Only the
construct that owns it, and so its logical id and console name, changes. CloudFormation builds the
console name from the logical id, so a new owner means a new alarm (D-114).

| Today | After | Change |
|---|---|---|
| `SyncWorkflowSyncFailedExecutionsAlarm` | `ExportAllFailedExecutionsAlarm`, `IngestAllFailedExecutionsAlarm` | Split: 1 per machine (the ticket). |
| `SyncWorkflowSyncTimedOutExecutionsAlarm` | `ExportAllTimedOutExecutionsAlarm`, `IngestAllTimedOutExecutionsAlarm` | Split. A top-level timeout is not catchable in the machine, so each machine needs its own (today's comment). |
| `SyncWorkflowSyncAbortedExecutionsAlarm` | `ExportAllAbortedExecutionsAlarm`, `IngestAllAbortedExecutionsAlarm` | Split. A stop by hand on either machine leaves leases behind. |
| `SyncWorkflowSyncTargetDlqAlarm` | `ExportAllTargetDlqAlarm` | Renamed: the schedule moves to ExportAll. |
| `SyncWorkflowSourceFreshnessAlarmgitlab`, `SyncWorkflowSourceFreshnessAlarmconfluence` | `IngestAllSourceFreshnessAlarmgitlab`, `IngestAllSourceFreshnessAlarmconfluence` | Renamed: IngestAll publishes the heartbeat it watches. Window unchanged (about 18 h, 3.3). |
| Exporter alarms (`*ExportErrorsAlarm`, `*QuarantineAlarm`, `*StaleProjectAlarm`, `*BudgetStopAlarm`), `S3VectorsKbKbIngestionFailureAlarm` | unchanged | - |

Count: `RagIngestionStack` goes from 15 to 18 alarms; the pinned total from 27 to 30.

Alternative for the split alarms: 1 alarm per machine on the metric-math sum of failed, timed-out
and aborted executions (2 alarms, not 6). Rejected: the 3 causes have different first actions in
the runbook (read the failed step; check the KB job; confirm the stop), and the alarm name is what
the operator reads first. Cost: about $0.10 per alarm per month.

A new alarm "ExportAll succeeded but IngestAll never started" is not needed. A failed start ends
ExportAll in `ExportFailed` (its alarm pages). A start that succeeded created an execution, and from
then on IngestAll's own alarms apply. The freshness alarm covers everything else.

### 5.2 SNS subjects (all to `OpsAlerts`)

| Subject | Machine, state | Change |
|---|---|---|
| `RAG ingestion export failed (<source>)` | ExportAll `NotifyFailure-<s>` | New wording: names the stage. |
| `RAG ingestion skipped (<source>) - source already owned by a running sync` | ExportAll `NotifyConflict-<s>` | Unchanged. |
| `RAG ingestion sync failed (<source>)` | IngestAll `NotifyFailure` | Unchanged wording; now means an ingestion-stage failure (KB busy too long, job failed, commit or heartbeat failed). |
| `RAG ingestion export incomplete (<source>) - freshness withheld` | IngestAll `NotifyIncomplete` | Unchanged. |

The 2 dynamic subjects use `States.Format` [VERIFY at build that CDK `SnsPublish` renders a
JSONPath token in `subject` as `Subject.$`].

### 5.3 Metrics

- `RagIngestion/Sync` `SourceWatermarkUpdated` (dimension `Source`): unchanged name, namespace and
  meaning; published by IngestAll.
- `AWS/States` `ExecutionsFailed`, `ExecutionsTimedOut`, `ExecutionsAborted`: now per machine.
- No new custom metric. The execution history already shows the queue wait (`KbSlotWait` entries)
  and the overlap; a metric for them would have no alarm on it.

### 5.4 Runbook changes (`docs/RUNBOOK.md`)

1. The alarm table: remove the 5 `SyncWorkflow*` rows; add rows for `ExportAllFailedExecutionsAlarm`,
   `IngestAllFailedExecutionsAlarm`, `ExportAllTimedOutExecutionsAlarm`,
   `IngestAllTimedOutExecutionsAlarm`, `ExportAllAbortedExecutionsAlarm`,
   `IngestAllAbortedExecutionsAlarm`, `ExportAllTargetDlqAlarm`, and 1 row for
   `IngestAllSourceFreshnessAlarmgitlab`, `IngestAllSourceFreshnessAlarmconfluence`.
   Proposed first actions:
   - `ExportAllFailedExecutionsAlarm`: an export failed, or IngestAll could not start. Read the
     `NotifyFailure` email; open the ExportAll run. A 401 means a bad token (export errors row).
   - `IngestAllFailedExecutionsAlarm`: an ingestion job failed, the KB stayed busy for 30 minutes,
     or a commit failed. Open the IngestAll run with the same name; read the failed iteration.
   - `IngestAllTimedOutExecutionsAlarm`: IngestAll hit 3 h. Check the job with
     `aws bedrock-agent list-ingestion-jobs`. The lease expires 4 h after the export; the next
     scheduled run takes it.
   - `ExportAllTimedOutExecutionsAlarm`: ExportAll hit 1 h, which a 15-minute exporter cannot cause;
     report it to the builder.
2. The "Emergency stop" commands: `SyncSchedule` becomes `ExportAllSchedule`; the `SyncMachine`
   lookup becomes 2 lookups (`ExportAllMachine`, `IngestAllMachine`), and both machines' RUNNING
   executions are stopped.
3. "Concurrent-sync safety": check both machines; "can run for up to 4 hours" stays true (3.3);
   the lease rule of 3.6.
4. "Expect `SourceFreshnessAlarm-<source>` to fire on a fresh stack": unchanged; the backticked
   pattern still matches the new ids, so the D-114 test keeps working.

### 5.5 Log fields

- Both machines log at `ERROR` level, without execution data, as today. The execution history in
  the console holds the full data for 90 days.
- The join key across the 2 histories and the exporter logs is the ExportAll execution name: it is
  the IngestAll execution name, the `owner` field of the input, and the `leaseOwner` in the
  exporter lines `acquired <source> lease for <owner> until <expiry>` and
  `lease for <source> was no longer owned by <owner>`.
- Unchanged exporter lines: `RAG_INGEST_QUARANTINE`, `RAG_INGEST_PROJECT_STALE`,
  `RAG_INGEST_BUDGET_STOP`, `<source> export summary: {...}`, `<source> commit: {...}`.

---

## 6. Failure modes of the new paths

In the style of `docs/system/failure-modes.md`. These rows replace D1.2, D1.3, D1.4 and D6.1 there,
and add the new ones. `S` is for "sync, 2 machines".

| # | Failure | Blast radius | Detection | Probe | Gap |
|---|---|---|---|---|---|
| S1 | Both exports fail (for example both tokens rejected). Each branch: `NotifyFailure-<s>` -> `ReleaseLockOnFailure-<s>` -> `Failed-<s>`. `AnyExportUsable?` no -> `ReleaseLeasesStillHeld-*` -> `AnyExportFailed?` -> `ExportFailed`. IngestAll does not start. | No source refreshes this run. Stale warning after 48 h. | 2 `RAG ingestion export failed` emails, `ExportAllFailedExecutionsAlarm`, both `*ExportErrorsAlarm`, later both freshness alarms. | R4 on both secrets. Restore both. | none |
| S2 | One export fails (GitLab 401), the other is `ok`. ExportAll starts IngestAll with `[gitlab: failed, confluence: ok]`, then ends `ExportFailed` (D6). IngestAll: GitLab `NotIngested`, Confluence commits; `IngestComplete`. | GitLab only keeps its old watermark. Confluence refreshes. | `ExportAllFailedExecutionsAlarm`, `IngestionExportErrorsAlarm`, later `IngestAllSourceFreshnessAlarmgitlab`. | R4 on the GitLab secret (the live proof, 7.4). | none |
| S3 | The exports are usable but IngestAll never starts (`StartIngestAll` fails after 3 attempts: IAM, throttling, quota on open executions). | No source refreshes this run. | `ReleaseLeasesStillHeld-*` frees the leases; `AnyExportFailed?` sees `$.startError` -> `ExportFailed` -> `ExportAllFailedExecutionsAlarm`. | Synth test on the IAM grant (8.4). Live: none safe. | none |
| S3a | `StartIngestAll` succeeded but the response was lost; the retry gets `ExecutionAlreadyExists`, or the same execution back. | None: IngestAll runs once. | Catch to `AnyExportFailed?` with `$.ingestAlreadyStarted`. | Simulator case (8.2). | none |
| S4 | The KB stays busy longer than the slot bound (a long console sync, a stuck job of another run). After 30 checks: `NotifyFailure` -> `ReleaseLockOnFailure` -> `MarkFailed`, then the next source (which may also wait). | That source keeps its old watermark this run. | `RAG ingestion sync failed (<source>)` with `slot.checks: 30`, `IngestAllFailedExecutionsAlarm`. | Start a console sync on the Confluence data source, then start ExportAll; with a long job the bound is reached (7.4, proof C). | none |
| S5 | A job runs longer than IngestAll's remaining time. IngestAll times out; the job keeps running; leases expire at most about 1 h later. | The sources not yet committed keep their old watermark. | `IngestAllTimedOutExecutionsAlarm`; later the freshness alarm. | No practical trigger on dev. | design, Low: if live jobs exceed about 60 min, raise the lease (3.3). |
| S6 | IngestAll is stopped by hand or crashes with `States.Runtime` mid-way. | As S5. | `IngestAllAbortedExecutionsAlarm` or `IngestAllFailedExecutionsAlarm`. | Start ExportAll, stop the IngestAll execution while it polls; a new ExportAll within 4 h must report `skipped` for the uncommitted sources. | none |
| S7 | 2 IngestAll executions for the same export run (a hand start with the same input under another name). The second waits for the KB slot, then calls `StartIngestionJob` with the same `ClientToken`; Bedrock ignores the repeat [VERIFY what it returns]. Its commit finds the watermark already holds its `jobId` and returns without writing (`lease.commit`). | None, if the token behaves as documented. | Both histories; `ListIngestionJobs` shows 1 job per source. | Live, optional: start IngestAll by hand with the input of a finished run. | test missing, Low: the token's lifetime is unproven (D6.5). |
| S8 | A hand-started ExportAll while IngestAll runs (3.4). Leased sources end `skipped`; a source already committed is exported again and gets its own IngestAll, which queues on the KB. | None. | `NotifyConflict` email per skipped source. | R5 with both sources. | none |
| S9 | The account quota of 5 running jobs is full (the shared account, D-21). `StartIngestionJob` returns `ServiceQuotaExceededException`; the conflict retry waits up to about 31 min, then `NotifyFailure`. | That source fails this run. | `IngestAllFailedExecutionsAlarm`. | None safe on the shared account. | none. [VERIFY] the error name in the Step Functions SDK integration. |
| S10 | `WaitForKbSlot` sees no job, but another starts before our `StartIngestionJob` (the check-then-start race, the research Q4). `ConflictException`, then the existing retry. | Delay only. | none (retry), `NotifyFailure` after 5 attempts. | 7.4 proof C. | none. [VERIFY] that a busy KB returns `ConflictException` (the ticket's comment). |
| S11 | Clock skew between the 2 runs. The lease times are written and compared by the exporter Lambdas, which use the same synced clock; Step Functions timeouts run on the service clock. The proof in 3.3 has no margin at its edge, but its edge needs ExportAll to run its full hour, and a commit after expiry still succeeds while no other run has taken the lease (the release condition checks the owner, not the time). The next run is 8 h after the latest possible end. | None in practice. | none needed. | None. | none |
| S12 | `snapshotCapturedAt` is taken in ExportAll and the commit happens in IngestAll, up to 4 h later. | The watermark age counts from the capture, as today (D-27). Nothing new. | - | - | none |
| S13 | The old machine is deleted while it runs (deploy during a sync window). Its execution stops at the next state transition [VERIFY on the `DeleteStateMachine` page]; its leases expire within 4 h. | One run lost. | None: the deleted machine's alarms are deleted with it. Later the freshness alarm. | - | process: deploy outside the windows (7.3). |

---

## 7. Migration

### 7.1 Files

| File | Change |
|---|---|
| `infra/constructs/sync-timing.ts` | **New.** The numbers both machines and 3 tests share: `SYNC_SCHEDULE_HOURS_UTC`, `EXPORT_ALL_TIMEOUT`, `INGEST_ALL_TIMEOUT`, `SOURCE_LEASE`, `SOURCE_LEASE_SECONDS`, `KB_SLOT_MAX_CHECKS`, `SYNC_METRIC_NAMESPACE`, `WATERMARK_METRIC_NAME`, `MAX_HEALTHY_WATERMARK_SILENCE_HOURS`, `FRESHNESS_ALARM_WINDOW_HOURS`, the `SyncSource` type. Why a third file: the freshness window needs the schedule (ExportAll) and the lease (both), and the alarm lives in IngestAll. Putting the numbers in either construct makes the other import from it for no reason. |
| `infra/constructs/export-all-construct.ts` | **New.** `ExportAllConstruct`: the machine, the 2 schedule rules, the target DLQ and its alarm, 3 execution alarms. Props: `sources: SyncSource[]` (name, exporter function, data source id), `ingestAll: IStateMachine`, `opsTopic`. |
| `infra/constructs/ingest-all-construct.ts` | **New.** `IngestAllConstruct`: the machine, 3 execution alarms, 1 freshness alarm per source. Props: `knowledgeBaseId`, `kbDataSourceIds` (every data source of the KB), `sources` (for IAM, the freshness alarms and the `AnyFailed?` rules), `opsTopic`. |
| `infra/constructs/sync-workflow-construct.ts` | **Deleted.** |
| `infra/ingestion-stack.ts` | Build `IngestAll` first, then `ExportAll` with `ingestAll.stateMachine` (no cycle: IngestAll knows nothing of ExportAll). The `branches` array becomes `sources`. Import `SOURCE_LEASE_SECONDS` from `sync-timing.ts`. |
| `infra/constructs/ops-alarm.ts` | Comment only: the reference to `sync-workflow-construct.ts`. |
| `scripts/try-it.sh` | Step 9 looks up `ExportAllMachine`, then follows the IngestAll execution with the same name. |
| Docs | `docs/RUNBOOK.md` (5.4), `docs/system/failure-modes.md` (section 6), `docs/system/architecture.md` (alarm table, the `SyncWorkflowConstruct` seam paragraph), `docs/system/diagrams.md` (the sync sequence), `presentation/slidev/sync-states-notes.md` and the state-machine slide, `DEPLOYER.md` (9.3), `infra/AGENTS.md` and `AGENTS.md` (the alarm-file list, the lease constant), `ingestion/README.md`, `docs/decision-log.md` (the new entry). |

### 7.2 What CloudFormation does

No construct keeps its id, so every sync resource gets a new logical id. CloudFormation creates the
new resources first, then deletes the old ones in the cleanup phase of the same update.

| Created | Deleted |
|---|---|
| `IngestAllMachine...`, its role, policy and log group | `SyncWorkflowSyncMachine...`, its role, policy and log group `SyncMachineLogs` |
| `ExportAllMachine...`, its role, policy and log group | |
| `ExportAllSchedule03...`, `ExportAllSchedule15...` and their role | `SyncWorkflowSyncSchedule03...`, `SyncWorkflowSyncSchedule15...` and their role |
| `ExportAllTargetDlq...` and its queue policy | `SyncWorkflowSyncTargetDlq...` and its queue policy |
| The 9 alarms of 5.1 | The 6 `SyncWorkflow*` alarms |

Nothing stateful is lost: the DLQ is empty in normal operation, and the log groups hold operational
logs with 1-month retention (`opsLogGroup`, `RemovalPolicy.DESTROY`). The lease and watermark items
live in `FreshnessTable`, which does not change. A new freshness alarm does not false-page: it
evaluates the metric's existing datapoints, which do not move with the alarm [VERIFY on first deploy
that the new alarm starts in OK when a heartbeat exists in the window].

### 7.3 Dev deploy order

1. `./scripts/deploy-dev.sh` (preview). The diff must show exactly the table in 7.2, and no change to
   the exporter Lambdas, `FreshnessTable`, `CorpusBucket` or the KB.
2. Pick a time outside 02:45-07:15 and 14:45-19:15 UTC. Check that no execution runs:
   `aws stepfunctions list-executions --state-machine-arn "$SM" --status-filter RUNNING`
   on `SyncMachine`.
3. `./scripts/deploy-dev.sh --deploy`. 1 stack, 1 update: `RagIngestionStack`. `RagRetrievalStack`
   does not change (its imports are the KB id, the tables and the topic).
4. Confirm the alarms: `aws cloudwatch describe-alarms --alarm-name-prefix RagIngestionStack-ExportAll`
   and `...-IngestAll` list 4 and 5 alarms.

### 7.4 How to prove it live

- **Proof A, both sources, normal run.** Start ExportAll by hand with the name `proof-a-<UTC time>`.
  Quote from the ExportAll history: `ParallelStateEntered` of `Exports`; `TaskScheduled` of
  `Export-confluence` before `TaskSucceeded` of `Export-gitlab` (the overlap); `TaskSucceeded` of
  `StartIngestAll` with its `executionArn`. Quote from the IngestAll history (same name):
  `MapIterationStarted` index 0 and index 1; `StartIngestionJob` of iteration 1 entered after
  `CommitSource` of iteration 0 succeeded. Also quote
  `aws bedrock-agent list-ingestion-jobs` for each data source: the 2 jobs' `startedAt` and
  `updatedAt` do not overlap. Read both watermarks: new `indexedAt`.
- **Proof B, forced GitLab 401 (R4).** Put an invalid value in the GitLab secret, start ExportAll.
  Expect: ExportAll FAILED in `ExportFailed`; IngestAll SUCCEEDED with GitLab `NotIngested` and
  Confluence committed; `ExportAllFailedExecutionsAlarm` in ALARM; `source#confluence` has a new
  `indexedAt`; `lock#gitlab` is gone. Restore the secret.
- **Proof C, KB busy.** Start a sync of the Confluence data source with
  `aws bedrock-agent start-ingestion-job`, then start ExportAll at once. Expect `KbSlotWait` entries
  in iteration 0 until the console job ends. While a job runs, call `start-ingestion-job` once more
  by hand and record the exact error code: this settles `[VERIFY]` S10.
- Record the results in `docs/live-proof-2026-11-18.md` style, with the execution ARNs.

### 7.5 Rollback

Redeploy the previous commit (`./scripts/deploy-dev.sh --deploy` from that commit on dev; the
reviewed CI pipeline in production). CloudFormation recreates the `SyncWorkflow*` resources and
deletes the 2 new machines. Compatible by construction: the lease and watermark items have the same
shape, and the owner is still an execution name. A lease held by an ExportAll run at rollback time
expires within 4 h. The runbook and the alarm-name test roll back in the same commit. Use the same
deploy window as 7.3.

---

## 8. Tests

The fitness tests change under the decision-log entry this ticket adds (AGENTS.md rule 9).

### 8.1 The D-98 simulator, extended to 2 machines

Today's `walk` in `tests/fitness/sync-alarms.fitness.test.ts` follows `Next`, `Choice` and `Catch`
on 1 machine. The extension:

1. **Find the 2 definitions** by logical id prefix (`ExportAllMachine`, `IngestAllMachine`), with the
   same token-flattening as `stateMachineDefinition`.
2. **`readPath`** accepts array indexes (`$.exports[0].outcome`). **`matches`** adds
   `NumericGreaterThanEquals`.
3. **Pass with `Parameters`**: build the object; a key ending in `.$` reads a path from the data or
   from a context object (`$$.Execution.Name`, `$$.Map.Item.Value`); support the 1 intrinsic a Pass
   uses, `States.MathAdd`.
4. **Parallel**: walk each branch with the state's input until a state with `End: true`; collect
   the branch outputs in order; apply `ResultPath`. A branch that throws takes the Parallel's
   `Catch`.
5. **Map**: read `ItemsPath`, build each item's input from `ItemSelector`, walk the `ItemProcessor`
   once per item **in order** (`MaxConcurrency` must be 1, asserted), collect the outputs, apply
   `ResultPath`.
6. **Wait**: skip.
7. **`states:startExecution`**: do not follow it. Resolve its `Input` against the data, record it in
   a list `started`, and continue to `Next`. Assert the resource does not end in `.sync`. The test
   then walks IngestAll with `started[0]` as input. This is how 1 test covers the seam between the
   machines: the document ExportAll writes is the document IngestAll reads.
8. **Mocks** become a scenario function `result(state, item?)`, so a test can say "`Export-gitlab`
   raises", "`ListIngestionJobs-*` returns `running: 1` for the first 2 calls", or "`GetIngestionJob`
   returns `FAILED` for the item `gitlab`". A failure is keyed `State@source` inside the Map.

### 8.2 Cases

| Case | ExportAll path and end | `started` | IngestAll path and end |
|---|---|---|---|
| Both ok | `Ok-gitlab`, `Ok-confluence`, `StartIngestAll`, `ExportComplete` (Succeed) | 1 document, 2 `ok` sources, `owner` = execution name | 2 iterations, each `CommitSource` -> `PublishWatermark` -> `Ingested`; `IngestComplete` |
| GitLab failed, Confluence ok | `NotifyFailure-gitlab`, `ReleaseLockOnFailure-gitlab`, `Failed-gitlab`, `Ok-confluence`, `StartIngestAll`, `ExportFailed` (Fail) | 1 document, `[failed, ok]` | `NotIngested` for GitLab; Confluence commits; no `CommitSource` for GitLab; `IngestComplete` |
| Both failed | both `Failed-*`, `ReleaseLeasesStillHeld-gitlab`, `ReleaseLeasesStillHeld-confluence`, `ExportFailed` | empty | not walked |
| GitLab incomplete | `Incomplete-gitlab`, `Ok-confluence`, `ExportComplete` | `[incomplete, ok]` | GitLab: `NotifyIncomplete` -> `ReleaseLock` -> `IngestedPartial`, and **no** `PublishWatermark` for GitLab; Confluence commits; `IngestComplete` (Succeed) |
| A running KB job delays the slot | (both ok) | as "both ok" | iteration 0 visits `KbSlotWait` exactly 2 times, then `StartIngestionJob` |
| KB busy past the bound | (both ok) | as "both ok" | iteration 0: `NotifyFailure` after `KB_SLOT_MAX_CHECKS` checks, `MarkFailed`; iteration 1 still runs; `IngestFailed` |
| A second ExportAll while IngestAll runs | both `Skipped-*` (exporter returns `sourceLocked`), `ReleaseLeasesStillHeld-*`, `ExportComplete`; no `NotifyFailure` | empty | not walked |
| Job FAILED for GitLab | (both ok) | as "both ok" | GitLab `NotifyFailure` -> `ReleaseLockOnFailure` -> `MarkFailed`; Confluence commits; `IngestFailed` (D-98 parity) |
| `StartIngestAll` fails | `Ok-*`, `StartIngestAll` throws, `ReleaseLeasesStillHeld-*`, `ExportFailed` | empty | not walked |

Structural assertions kept from today, moved to IngestAll: `PublishWatermark` exists once, its only
predecessor is `CommitSource`, and `ExportWasComplete?` has `CommitSource` as its only `Choices`
target and `NotifyIncomplete` as `Default`. New ones: `IngestSources.MaxConcurrency == 1`; every
`Exports` branch has exactly 4 End states, all Pass, each with an `outcome`; `StartIngestAll`'s
resource is `arn:<partition>:states:::states:startExecution`.

### 8.3 Alarm names and timing

- `tests/fitness/alarm-names.fitness.test.ts`: `EXPECTED` loses the 6 `SyncWorkflow*` ids and gains the
  9 of 5.1; the count goes from 27 to 30, and the comment "RagIngestionStack (15)" to 18. The 2
  runbook checks then fail until the runbook rows exist, which is the point (D-115).
- `tests/fitness/sync-cadence.fitness.test.ts`: imports from `sync-timing.ts`; "consecutive runs
  cannot contend" compares the gap with `SOURCE_LEASE`; new case: `EXPORT_ALL_TIMEOUT +
  INGEST_ALL_TIMEOUT == SOURCE_LEASE`, and each machine's synthesized `TimeoutSeconds` equals its
  constant.
- `tests/fitness/env-contract.fitness.test.ts`: "every exporter leases for exactly" `SOURCE_LEASE`.
- `tests/doc-drift.test.ts`: imports from `sync-timing.ts`.

### 8.4 Synth tests for IAM (in `sync-alarms` or a new `sync-iam.fitness.test.ts`)

Read the synthesized `AWS::IAM::Policy` of each machine role:

- ExportAll: `states:StartExecution` on the IngestAll ARN and nothing else in `states:*`; no
  `events:*`; no `bedrock:*`; no `dynamodb:*`; `lambda:InvokeFunction` only on the 2 exporters.
- IngestAll: `bedrock:ListIngestionJobs`, `StartIngestionJob`, `GetIngestionJob` on the KB ARN only;
  `lambda:InvokeFunction` only on the 2 exporters (not `*`); `cloudwatch:PutMetricData`; no
  `states:*`; no `dynamodb:*`.
- The schedule rule targets `ExportAllMachine` with a DLQ and a retry policy (today's assertion 4).

---

## 9. Effort and risk

### 9.1 Effort

| Part | Days |
|---|---|
| `sync-timing.ts` and `ExportAllConstruct` | 1 |
| `IngestAllConstruct` (Map, slot check, dynamic invokes, alarms) | 1.5 |
| `ingestion-stack.ts` wiring and IAM | 0.25 |
| Simulator extension and the 9 cases | 1.5 |
| Other test updates (alarm names, cadence, env contract, doc drift, IAM synth) | 0.5 |
| Docs (runbook, failure modes, architecture, diagrams, slide and notes, DEPLOYER, AGENTS, try-it.sh, decision log) | 1 |
| Dev deploy and the 3 live proofs | 1 |
| **Total** | **about 7** |

### 9.2 One-way doors

None in the strict sense: a redeploy of the previous commit restores today's machine (7.5). 2 things
are lost on the way and do not come back:

1. The execution histories of `SyncMachine` once it is deleted [VERIFY whether a deleted machine's
   histories stay readable]. Quote the ones you need first (the D-98 live proof is already quoted in
   `docs/live-proof-2026-11-18.md`).
2. The alarm history of the 6 deleted alarms.

### 9.3 What the deployer must know

The assumption "nothing in `DEPLOYER.md` changes except the alarm names" does **not** hold. Checked
in `DEPLOYER.md`:

- Section 4, step 9: "every sync fails with HTTP 401 and the alarm `SyncFailedExecutions` fires"
  becomes `ExportAllFailedExecutions`.
- Section 5, check 2 ("A sync completes"): the command looks up `SyncMachine` and waits for
  `SUCCEEDED`. After the change, ExportAll succeeds after the exports (minutes), and the indexing
  happens in IngestAll. The check must start `ExportAllMachine` and then wait for the IngestAll
  execution **with the same name** to print `SUCCEEDED`. "A run can take up to 4 hours" stays true.
- Section 6: "Sync 401 in `Export-gitlab`" stays true (the state keeps its name).
- Unchanged: every setting the deployer may change (`deployment/production.json`, the CI variables),
  the secrets, the schedule, the alert email.

`scripts/try-it.sh` step 9 has the same 1-machine assumption.

### 9.4 Risks

| Risk | Effect | Mitigation |
|---|---|---|
| A `[VERIFY]` fact is wrong (`ListIngestionJobs` filter shape, error names, `States.Hash` in `ClientToken`) | The first live run fails at that state. | The failure is loud (`NotifyFailure`, execution alarm). Proofs A and C run on dev before production. Step Functions `TestState` can check each task alone on dev. |
| More states to read (52 against 33) | Slower review. | The names follow the drawing; a third source adds states in ExportAll only, plus 1 slot check. |
| The ticket says "build after the deployer's first real sync" | Building now changes what the deployer checks (9.3). | Open question 5. |

### 9.5 Facts to verify (all listed above)

`ListIngestionJobs` filter shape and required path parameters; `STOPPING` holds the KB slot;
`BedrockAgent.ConflictException` is what a busy KB returns; `BedrockAgent.ServiceQuotaExceededException`
naming; `ClientToken` lifetime and repeat response; `StartExecution` same-name behaviour wording;
Map iteration order with `MaxConcurrency: 1`; CDK `SnsPublish` dynamic subject; CDK `LambdaInvoke`
has no dynamic function; `bedrock:ListIngestionJobs` resource type; `DeleteStateMachine` and running
executions; history of a deleted machine; a new alarm's first state.

---

## 10. Alternatives rejected

| Alternative | What it is | Why rejected |
|---|---|---|
| **1 machine with a Parallel export state** ("Shape B") | `Exports` (Parallel) then serial ingestion, all in 1 execution. | It is the simplest: no `startExecution`, no lease that spans 2 executions, 1 alarm set. The owner chose stage separation instead: 1 failure alarm per stage, an IngestAll that can be re-run alone with a saved input document, and a KB-facing machine with no source names in it. Note: the join still waits for the slower export in Shape C too; that wait is at most 15 minutes and does not decide anything at 2 runs a day. |
| **A parent with 1 child execution per source** ("Shape A", the research's recommendation) | The parent starts 1 child per source with `.sync:2`; each child exports, then ingests. | Every child must coordinate on the KB by itself: N children race for 1 slot, so the slot check and the conflict retry fire on every run, by design (the research says so: "the retry will fire and is not an exception path"). It splits by source, not by stage. `.sync:2` also needs `states:DescribeExecution`, `StopExecution` and the EventBridge managed-rule grants. |
| **2 independent schedules** | A GitLab machine at 03:00 and a Confluence machine at, say, 03:30. | The offset guesses job durations; when a GitLab job runs long, Confluence collides on the KB and lives on the retry. A third source needs a new time slot. The freshness and lease arithmetic (D-39, D-40) doubles. Exports overlap only by luck. |
| **A DynamoDB semaphore** (the AWS concurrency blog) | A lock item per KB with a count, acquired before each job and released after. | The per-source lease already serializes writers, and the KB limit is 1, so a count adds nothing. A semaphore cannot see a job started from the console; `ListIngestionJobs` reads Bedrock itself. It still polls, needs a release on every path including a hung job, and needs a cleanup rule and machine for leaks (the research, Q4). It would also be a second writer on the control table, against D-70's "1 writer" rule. |
| **An EventBridge event instead of `startExecution`** | ExportAll `PutEvents` "exports done"; a rule starts IngestAll. | More parts: a rule, a target role, a target DLQ and its alarm. Worse: `PutEvents` succeeding does not mean IngestAll started. If the rule cannot start IngestAll, ExportAll has already ended believing the handover worked, so it cannot release the leases; the sources stay locked until expiry, and only the DLQ alarm tells anyone. `startExecution` answers in the same call with an execution ARN or an error, so ExportAll knows whether to release. |
| **`.sync` start of IngestAll** (wait for it) | ExportAll waits until IngestAll ends. | The owner chose fire and forget. Waiting would put the ExportAll timeout around the whole sync again, bring back the `DescribeExecution` and managed-rule grants, and give 2 failed executions for 1 ingestion fault. |

## Open questions for the owner

1. An ExportAll run in which every source was `skipped` ends in `ExportComplete` (D6), not in
   `ExportFailed` as the drawing shows. Confirm.
2. ExportAll ends `ExportFailed` when any export failed, even after it started IngestAll for the
   others (D6, D-98 parity). The drawing ends in `ExportComplete`. Confirm.
3. The lease stays 4 h, split 1 h + 3 h (3.3). Raise it to 6 h now, or after the live proof shows
   job durations?
4. The KB-slot bound is 30 minutes per source. Is a longer hand-started console sync during a
   scheduled window expected?
5. The ticket says to build after the deployer's first real sync. The change rewrites the deployer's
   section 5, check 2 (9.3). Build before or after the deployer's first run?
