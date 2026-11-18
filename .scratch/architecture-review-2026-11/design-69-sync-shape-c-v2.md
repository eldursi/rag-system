# Design 69 v2: the sync in 2 machines, ExportAll and IngestAll ("Shape C")

Status: draft v2 for owner review (2026-11-18). Not built. No code is changed by this document.
It replaces `design-69-sync-shape-c.md` ("v1") as the design of record once the owner accepts it.

Inputs:

- v1: `design-69-sync-shape-c.md`.
- The 3 reviews of v1 (2026-11-18), by absolute path under
  `/Users/hibaeldursi/Library/Mobile Documents/com~apple~CloudDocs/Desktop/Work/AI Projects/rag-system/.claude/reports/`:
  `design-69-review-aws-2026-11-18.md` ("AWS"), `design-69-review-architecture-2026-11-18.md`
  ("Arch"), `design-69-review-resiliency-2026-11-18.md` ("Res").
- The combined summary: `design-69-review-summary.md` ("the summary"; its 11 required changes are
  R1 to R11 below).
- The owner's ticket: `issues/69-sync-parallel-exports-serial-ingestion.md` ("the ticket").
- Today's code: `infra/constructs/sync-workflow-construct.ts` ("today's machine"),
  `infra/ingestion-stack.ts`, `ingestion/common/lease.py`, `tests/fitness/sync-alarms.fitness.test.ts`,
  `CONTEXT.md` (the glossary).

`[VERIFY]` marks a fact that no primary source or live run confirms. Section 9.5 lists them, and
ticket 69f closes them.

How to read this document:

- Part 1 is the change table: every required change and every Medium or High finding, and how v2
  answers it.
- Part 2 is the full v2 design, in the same 10 sections as v1.
- Part 3 is the build plan: tickets 69a to 69f in build order.
- Part 4 is the rollback plan.
- Part 5 is the open questions for the owner, each with a recommendation.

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
  `MaxConcurrency: 1` makes the iterations run one at a time, in array order.
- **Choice state**: picks the next state from the data, like an `if`.
- **Pass state**: writes fixed or copied data and moves on. It calls nothing.
- **ResultPath / ResultSelector / Parameters**: ASL fields that shape data. `ResultSelector` picks
  fields from a task's result. `ResultPath` says where the result goes in the state's data
  (`null` means "throw the result away"). `Parameters` (on a Pass) builds a new object.
- **`IsPresent`**: a Choice test that asks "does this field exist?". A comparison on a field that
  does not exist does not return false. It raises `States.Runtime`, an error that no `Catch` can
  take, so the execution dies at once.
- **Source Lease** (the glossary term; "lease" for short): the item `lock#<source>` in the
  freshness table. Its holder alone may write that source's documents (D-28). The exporter Lambda
  takes it, and only the exporter Lambda writes or deletes it (D-70). The holder is named by
  `leaseOwner`, which is an execution name.
- **Source Watermark** ("watermark"): the item `source#<source>`. It records when a source was last
  captured and fully indexed. `/query` reads it to decide whether the index is stale (D-75).
- **Watermark heartbeat**: the CloudWatch metric `RagIngestion/Sync` `SourceWatermarkUpdated`. The
  machine publishes it after each commit. The freshness alarm watches for its silence (D-40).
- **Knowledge Base**: the Bedrock retrieval core. It has 1 **data source** per S3 prefix
  (`gitlab/`, `confluence/`). An **ingestion job** reads 1 data source into the Knowledge Base.
  State names keep the short form `Kb` (`KbSlotFree?`); prose does not (glossary Avoid list).
- **Knowledge Base slot** ("slot"): the right to run an ingestion job. AWS allows 1 running job per
  Knowledge Base, 1 per data source and 5 per account. None of these quotas can be raised.
- **Outcome**: the 1-word result of one source in one stage. ExportAll writes `ok`, `incomplete`,
  `skipped` or `failed`. IngestAll writes `ok`, `incomplete`, `failed` or `notIngested`.
- **Usable**: an export outcome that IngestAll indexes: `ok` or `incomplete`.
- **Input document**: the JSON document that ExportAll passes to IngestAll. It is the only
  interface between the 2 machines (section 2.3).

---

# Part 1. Change table

## 1.1 The 11 required changes (the summary)

| # | Required change | Source findings | How v2 answers it | Where |
|---|---|---|---|---|
| R1 | Guard every result field AWS does not promise with `IsPresent`. | AWS H1, Res C11/S15 | No Bedrock task has a `ResultSelector` any more. Each task keeps the raw response with `ResultPath` (`$.kbSlot`, `$.start`, `$.poll`). The next Choice tests `IsPresent` before it compares: `KbSlotFree?` on `IngestionJobSummaries[0]`, the new `JobStarted?` on `IngestionJob.IngestionJobId`, `IngestionDone?` on `IngestionJob.Status`. A missing field takes a catchable path (start the job, or `NotifyFailure`), never `States.Runtime`. `SourceOwned-<s>` gets the same guards on the export summary (Res C19). | 2.2 D9, 2.4, 2.5 |
| R2 | The slot check must not be a hard dependency. | Res C11/S15 (High) | `WaitForKbSlot` catches `States.ALL` to `StartIngestionJob`, not to `NotifyFailure`. A response without `IngestionJobSummaries` falls to the default of `KbSlotFree?`, which is also `StartIngestionJob`. The conflict retry on `StartIngestionJob` is the safety net in both cases. | 2.2 D10, 2.5 |
| R3 | The input carries the source name; the exporter refuses a mismatch; the input document has a version and a length check; `AnyFailed?` is guarded. | Arch H1, J1; Res C17, C18, S18 | 1. Every commit and release payload carries `source`. `settle_source` refuses an event whose `source` differs from its own `SOURCE_NAME`, and refuses a missing `source`. The export action refuses a `source` that differs. 2. The input document has `version: 1`. 3. IngestAll's first state, `InputValid?`, checks the version, the exact length, the source name at every index, and the per-source fields a usable source needs. A bad document goes to `NotifyInputRejected` -> `InputRejected` (Fail). 4. Every `AnyFailed?` rule tests `IsPresent` first. 5. The document is pinned by `contracts/ingest-all-input.contract.json`. | 2.3, 2.5, 3.2, 8.2 |
| R4 | Drop "re-run IngestAll by hand with a saved input"; the runbook gets a re-index action instead. | Arch J3, AWS H1, Res C8/S17 | The feature is gone. IngestAll no longer reads `owner` from its input: it uses its own execution name, `$$.Execution.Name`, which equals the ExportAll name by construction. An IngestAll name is unique for 90 days after it closes, so no second execution can ever reuse the same owner or the same `ClientToken`. That closes the "heartbeat without new data" path (S17) by construction. The runbook action "Re-index now" starts a fresh ExportAll with a new name. | 2.3, 2.5 D7, 5.4 |
| R5 | Rename to the glossary; add the new terms to `CONTEXT.md`. | Arch H2, H4 | `ReleaseLockOnFailure*` -> `ReleaseLeaseOnFailure*`; `ReleaseLock` -> `ReleaseLease`; `IngestedPartial` -> `IngestedIncomplete`; `MarkFailed` -> `Failed`; `ExportComplete`/`ExportFailed` -> `ExportAllSucceeded`/`ExportAllFailed`; `IngestComplete`/`IngestFailed` -> `IngestAllSucceeded`/`IngestAllFailed`; "the `locked` outcome" -> "the source is leased by another run (`skipped`)"; "KB" -> "Knowledge Base" in prose. `CONTEXT.md` gains ExportAll, IngestAll, Input document, Outcome, Usable, Knowledge Base slot, each with an Avoid list. | Terms, 2.4, 2.5, 69d |
| R6 | SNS retry and catch in each export branch; the Parallel catch ends without releasing leases. | AWS M1, Res C21/S19 | Every `SnsPublish` is built by 1 helper, `notify()`, with `SNS_RETRY` and a `Catch` to the state that would have come next. A failed email can no longer fail a branch. The `Exports` catch goes straight to the Fail state `ExportsAborted`. It releases nothing, because an exporter in the other branch may still be writing ("invoked Lambda functions continue to run", AWS M1). Lease expiry is the backstop, as for a timeout. | 2.2 D11, 2.4 |
| R7 | On an execution-name collision, release the leases and alert. | AWS M2, Res C5/S16 | The `ExecutionAlreadyExists` catch now goes to `ReleaseLeasesStillHeld-*`, then `AnyExportFailed?` sees `$.startError` and goes to `NotifyIngestNotStarted` -> `IngestAllNotStarted` (Fail). A lost-response retry of our own running IngestAll returns success, not this error (AWS M2 doc quote), so the catch never fires for our own healthy start. | 2.4, 3.2 |
| R8 | The job poll loop gets its own counter and `StopIngestionJob` on give-up; the slot wait bound is stated as about 61 min per source. | AWS M3, L2; Res C10 | New `CountPollCheck` and `$.counters.pollChecks`, bounded by `JOB_POLL_MAX_CHECKS` (90). At the bound, `StopIngestionJob` runs, then the failure path. The per-source time budget table states 30 min slot checks + up to 31 min conflict retry + up to 90 min job. | 2.5, 3.3 |
| R9 | SNS tasks inside the Map get retry and catch. | AWS M4, Res C22/S20 | The same `notify()` helper: `NotifyFailure` catches to `ReleaseLeaseOnFailure`; `NotifyIncomplete` catches to `ReleaseLease`. One failed email no longer stops the remaining sources. | 2.5 |
| R10 | Jitter on the conflict and quota retries; keep the start throttle retry outside the 0.1 requests-per-second window. | AWS L3, L6 | `KB_BUSY_RETRY` has `JitterStrategy: FULL`. `START_JOB_THROTTLE_RETRY` keeps `JitterStrategy: NONE` with a 10 s first interval, because full jitter can retry after 0 s, inside the same 10 s window. All other retries get `FULL`. | 2.2 D12 |
| R11 | Shared construct helpers; the simulator moves to `tests/support/asl-simulator.ts`; every new fitness test names its rule. | Arch H3, J4, J7 | `infra/constructs/sync-steps.ts` holds `notify()`, `settle()`, `failurePath()`, the outcome constants and the retry constants. Both machines use them. The simulator becomes `tests/support/asl-simulator.ts` with its own unit tests. Every new `it(...)` title and the first line of every new fitness file name the D-entry it pins; a meta-test checks this for the sync fitness files. | 2.2 D13, 8, 69a |

## 1.2 Every High and Medium finding of the 3 reviews

Findings already covered by R1 to R11 point to that row. The rest are answered here.

| Finding | Severity | Answer in v2 | Where |
|---|---|---|---|
| AWS H1: `ResultSelector` on fields AWS does not promise; the re-index token | High | R1 and R4. AWS H1 option 1 (an `attempt` field hashed into the token) is rejected: it only serves the dropped re-run feature. | 2.5 |
| AWS M1: the Parallel catch releases a live writer's lease | Medium | R6. | 2.4 |
| AWS M2: `ExecutionAlreadyExists` read as "already started" | Medium | R7. The error name of the optimised integration stays `[VERIFY]` and is proved with `TestState` in 69f. A wrong name only costs 3 useless retries and the same release-and-fail end (2.4, `StartIngestAll`). | 2.4, 69f |
| AWS M3: the job poll loop has no bound | Medium | R8. | 2.5 |
| AWS M4: SNS in the Map, no retry or catch | Medium | R9. | 2.5 |
| AWS M5: facts only a live test settles | Medium | Kept open as `[VERIFY]` and assigned to 69f, each with a named live test. | 9.5, 69f |
| Arch H1: one exporter can settle another source | Hard | R3, part 1. | 3.2, 69d |
| Arch H2: glossary Avoid lists | Hard | R5. | Terms |
| Arch H3: new fitness tests do not name their rule | Hard | R11. D-entries are allocated per ticket in Part 3 (provisional numbers D-118 to D-123). IAM assertions go in 1 new file, `tests/fitness/sync-iam.fitness.test.ts`; machine walks go in 1 new file, `tests/fitness/sync-machines.fitness.test.ts`. | 8, Part 3 |
| Arch H4: new terms missing from `CONTEXT.md` | Hard | R5. | 69d |
| Res C5/S16: name collision with a foreign execution | Medium | R7. Res's first fix (call `DescribeExecution` and compare the owner) is rejected: it needs a new grant and a state, and the cheaper fix is safe because every release checks the owner. | 2.4 |
| Res C8/S17: hand re-run fakes a heartbeat | Medium | R4. Res's alternative (an `alreadyCommitted` flag that skips `PublishWatermark`) is rejected: once the owner is the execution's own name, the path cannot happen, so the flag would guard nothing. | 2.3 |
| Res C11/S15: slot check is a hard dependency | High | R1 and R2. | 2.5 |
| Res C17, C18/S18: input length does not match the configuration | Medium | R3, parts 3 and 4. | 2.5 |
| Res C21/S19: SNS failure in an export branch | Medium | R6. | 2.4 |

## 1.3 Low and judgement findings

| Finding | Decision | Reason |
|---|---|---|
| AWS L1: zero margin in the lease proof | Adopted | `EXPORT_ALL_TIMEOUT` drops from 1 h to 30 min; `INGEST_ALL_TIMEOUT` stays 3 h; `LEASE_MARGIN` = 30 min. The proof now has 30 min of margin, more than the 15-minute Lambda that may still run after a timeout (3.3). |
| AWS L2: the time budget | Adopted | The per-source budget is a table in 3.3. |
| AWS L4: no email when IngestAll cannot start | Adopted | `NotifyIngestNotStarted` (2.4). |
| AWS L5: IAM tightening; the input is a trust boundary | Adopted | `cloudwatch:PutMetricData` gets the condition `cloudwatch:namespace = RagIngestion/Sync`. The runbook says that hand-starting IngestAll is not supported (5.4). |
| AWS L7: `DeleteStateMachine` stops running executions | Adopted | The deploy window is required (7.3); the `[VERIFY]` closes. |
| AWS L8: a Managed Knowledge Base allows 50 jobs | Adopted | Recorded in D-122 so that ticket 61 checks the serial rule again. |
| Res C2/S14: failed plus incomplete | Adopted | Simulator case and failure-mode row S14. |
| Res C6: start succeeded but every retry failed | Accepted risk | Releasing only when the start is "known not to have happened" needs `DescribeExecution`. The case needs a lost response and 3 failed retries in a row; the result is loud (IngestAll's commit raises `LeaseLost` and pages). |
| Res C9, C10/S22: no command to stop an orphan job | Adopted | Runbook rows (5.4). |
| Res C19: malformed export summary | Adopted | `IsPresent` rules in `SourceOwned-<s>`; no new state. |
| Res C23/S21: commit throttled past boto3 | Adopted | `CommitSource` also retries `States.TaskFailed` 2 times (it is idempotent). Failure-mode row D7.1 is corrected. |
| Res C24: history estimate | Adopted | Corrected in D3: about 9 events per poll. |
| Res C26, C27 | No change | Pre-existing behaviour, outside this ticket (Res rates both "same"). |
| Arch J1: the contract is not named, versioned or validated | Adopted | R3. |
| Arch J1: `dataSourceId` in ExportAll's output | Rejected | Moving it into IngestAll needs a per-index lookup table and an intrinsic in `ItemSelector` (`States.ArrayGetItem` by `$$.Map.Item.Index`), 1 more state and 1 more `[VERIFY]`. `InputValid?` already pins source names to configured positions, and the exporter refusal stops a swapped ARN. ExportAll knows the id; it never calls the Knowledge Base. |
| Arch J2: wrong state counts | Adopted | Real counts in 2.1. |
| Arch J4: duplicated failure path, payloads and retries | Adopted | R11. |
| Arch J5: naming smells | Adopted | `$.counters.slotChecks` (the counter no longer shares the name `slot` with the concept); IngestAll's failure subject names its stage (`RAG ingestion indexing failed (<source>)`); 2 Fail states tell an export failure from a failed start (`ExportAllFailed`, `IngestAllNotStarted`). |
| Arch J6: stale comments in `lease.py` | Adopted | 69d and 69e update `lease.py:52` and `lease.py:229-231`. |
| Arch J7: mocks never run `States.Hash`, `States.ArrayLength` | Adopted | No `ResultSelector` on Bedrock tasks, so mocks return raw AWS shapes. The simulator runs `States.Hash` with Node's `crypto` (no new dependency). |
| Arch J8: `StartIngestAll` retries every `States.TaskFailed` | Rejected | The error names of the optimised integration are unverified. Retrying the wildcard costs at most about 14 s on a permanent error, and the collision retrier comes first with `MaxAttempts: 0`. |
| Arch question 9.2: a `WhichSource?` Choice instead of dynamic invokes | Rejected | It puts source names back into IngestAll (goal 4). The exporter refusal closes the hole that made dynamic invokes risky. |

---

# Part 2. The v2 design

## 1. Goals and non-goals

### Goals (what changes)

1. The 2 exports run at the same time. Today Confluence starts only after GitLab has exported,
   indexed and committed. After the change, the slower export sets the wait, not the sum.
2. Ingestion runs one job at a time. Before each job, IngestAll asks Bedrock whether the Knowledge
   Base is free (`WaitForKbSlot`). This check is an optimisation, not a dependency: if it fails,
   IngestAll starts the job anyway and relies on the `ConflictException` retry, as today.
3. The sync splits **by stage**, not by source. ExportAll talks to the sources (GitLab,
   Confluence, the leases, S3). IngestAll talks to the Knowledge Base (jobs, commit, heartbeat).
4. A new source adds no hand-written state to IngestAll. It adds 10 states to ExportAll and 1 slot
   check (`ListIngestionJobs-<prefix>`) to IngestAll, which the construct generates from the list
   of data sources (2.1).
5. Each stage has its own execution-failed alarm. An export failure pages as an export failure.
   An ingestion failure pages as an ingestion failure.

### Non-goals (what stays exactly as it is)

| Kept | Where it lives | Why it can stay |
|---|---|---|
| The exporters' export code, grants and alarms | `ingestion/**`, `ingestion-construct.ts`, `confluence-ingestion-construct.ts`, `python-export-lambda.ts` | The payloads keep their shape: `{owner, source}` to export, `{action, owner, source, ...}` to settle. The only exporter change is the source check of R3 (69d). `SOURCE_LEASE_SECONDS` keeps its value, 14400. |
| The lease rules | `ingestion/common/lease.py` | The owner is still an execution name. The acquire condition, the commit transaction and the conditional release are unchanged (D-28, D-34, D-70). |
| The commit transaction | `lease.py` `DynamoSourceLease.commit` | 1 `TransactWriteItems`: put the watermark, delete the lease if still owned. |
| The watermark heartbeat | metric `SourceWatermarkUpdated`, dimension `Source` | Published after the commit only (D-40). The freshness alarm window stays 18 h (3.3). |
| The S3 layout | `gitlab/`, `confluence/`, `ingestion-state/` | Nothing in the export changes. |
| The schedule | 03:00 and 15:00 UTC (`SYNC_SCHEDULE_HOURS_UTC`, D-39) | ExportAll takes over the 2 rules, the target DLQ and the retry policy. |
| The export task is not retried | `Export-<source>` | D-34: a retry cannot prove the first invocation did not run. |
| The D-27 gate | `IngestionDone?`, `ExportWasComplete?` | Only a `COMPLETE` job with 0 failed documents and a complete export commits. |
| The exporter time budget | `engine.py`, D-96 | The exporter still stops before its 15-minute timeout. |
| The other alarms | quarantine, stale project, budget stop, export errors, Knowledge Base ingestion failure | They watch the exporters and the Knowledge Base log. Nothing they watch changes. |

## 2. The 2 state machines

### 2.1 Shape at a glance

```
ExportAll (schedule 03:00, 15:00 UTC; timeout 30 min)
  Exports (Parallel)                                       catch -> ExportsAborted (Fail, no release)
    branch gitlab:     Export -> SourceOwned? -> Ok | Incomplete | NotifyConflict -> Skipped
                       (catch or malformed summary) NotifyFailure -> ReleaseLeaseOnFailure -> Failed
    branch confluence: the same
  AnyExportUsable?
    yes -> StartIngestAll (states:startExecution, no wait) -> AnyExportFailed?
           (start failed, or the name is taken) -> ReleaseLeasesStillHeld-<source>... -> AnyExportFailed?
    no  -> ReleaseLeasesStillHeld-<source>... -> AnyExportFailed?
  AnyExportFailed?
    start error  -> NotifyIngestNotStarted -> IngestAllNotStarted (Fail)
    export failed -> ExportAllFailed (Fail)
    otherwise     -> ExportAllSucceeded (Succeed)

IngestAll (started by ExportAll; timeout 3 h)
  InputValid? -> no -> NotifyInputRejected -> InputRejected (Fail)
  IngestSources (Map, MaxConcurrency 1, 1 iteration per source):
    Usable? -> no -> NotIngested
    WaitForKbSlot (Parallel: ListIngestionJobs per data source)   catch -> StartIngestionJob
    KbSlotFree?
      busy, bound reached -> NotifyFailure
      busy                -> KbSlotWait 60 s -> CountSlotCheck -> WaitForKbSlot
      free or unknown     -> StartIngestionJob
    StartIngestionJob -> JobStarted? -> no id -> NotifyFailure
    WaitIngestion 60 s -> GetIngestionJob -> IngestionDone?
      running            -> CountPollCheck -> WaitIngestion
      running, bound     -> StopIngestionJob -> NotifyFailure
      bad or no status   -> NotifyFailure
      clean              -> ExportWasComplete?
        yes -> CommitSource -> PublishWatermark -> Ingested
        no  -> NotifyIncomplete -> ReleaseLease -> IngestedIncomplete
    NotifyFailure -> ReleaseLeaseOnFailure -> Failed
  AnyFailed? -> IngestAllFailed (Fail) | IngestAllSucceeded (Succeed)
```

State count with 2 sources and 2 data sources:

| Machine | Fixed states | Per source | Per data source | Total |
|---|---|---|---|---|
| ExportAll | 9 (`Exports`, `ExportsAborted`, `AnyExportUsable?`, `StartIngestAll`, `AnyExportFailed?`, `NotifyIngestNotStarted`, `IngestAllNotStarted`, `ExportAllFailed`, `ExportAllSucceeded`) | 10 (9 in its branch + 1 `ReleaseLeasesStillHeld-<s>`) | 0 | 29 |
| IngestAll | 30 (`InputValid?`, `NotifyInputRejected`, `InputRejected`, `IngestSources`, 23 states inside the Map, `AnyFailed?`, `IngestAllFailed`, `IngestAllSucceeded`) | 0 | 1 (`ListIngestionJobs-<prefix>`) | 32 |
| **Both** | | | | **61** |

Today's machine has 33. v1 claimed 52; v2 adds 9: the input check (3), the start check (1), the
poll bound (2), the 2-way end of ExportAll (2: `ExportsAborted`, `NotifyIngestNotStarted`), and 1
Fail state split in two. A third source with a third data source adds 11 states: 10 in ExportAll and
1 in IngestAll, both generated. The ticket's "5 states, all in ExportAll" is wrong; this table
replaces it (Arch J2).

State transitions cost about $0.000025 each. A normal run uses well under 300, so the count is a
readability cost, not a money cost.

### 2.2 Decisions that shape both machines

**D1. JSONPath, not JSONata.** Unchanged from v1. JSONata would need the `jsonata` npm package for
the simulator, a new dependency (AGENTS.md rule 11; the global rule says ask first). Today's machine
and every ASL fact in this repo are JSONPath.

**D2. Each Parallel branch ends in 1 of 4 Pass states, named after its outcome.** Unchanged from
v1. A Parallel state fails as a whole when any branch fails. So every error in a branch is caught
inside the branch, and every path ends in a Pass that writes the outcome object. v2 makes this true
for the SNS tasks too (D11).

**D3. IngestAll iterates with a Map state, `MaxConcurrency: 1`.** Unchanged. The AWS doc settles the
order: "Items in the array are processed in the order of their appearance in the input. Step
Functions doesn't start a new iteration until it completes the previous iteration" (AWS, question 3).
The `[VERIFY]` closes. Corrected history estimate (Res C24): 1 poll is about 9 events (Wait 2,
Task 5, Choice 2), and 1 slot check is about 10 events plus 5 per data source. 3 hours of polling
is about 1,600 to 2,500 events, far below the 25,000-event quota.

**D4. Per-source facts travel in the input document.** Kept from v1, with 2 guards added. IngestAll
calls the exporter through `arn:aws:states:::lambda:invoke` with `FunctionName.$` taken from the
item. The guards:

1. `InputValid?` (2.5) checks that the source at index `i` is the source CDK configured at index
   `i`, and that a usable source carries `dataSourceId`, `exportFunctionArn` and
   `export.exportComplete`.
2. Every commit and release payload carries `source`, and the exporter refuses a `source` that is
   not its own `SOURCE_NAME` (3.2). A swapped ARN therefore fails loudly and settles nothing.

IAM still limits the invoke to the configured exporters, so a foreign ARN fails with
`States.Permissions`. CDK's `LambdaInvoke` takes only a fixed function, so these tasks are built by
the `settle()` helper as `CustomState` [VERIFY at build that CDK 2.277 has no JSONPath function name
on `LambdaInvoke`].

**D5. The lease is split, with a margin: ExportAll 30 min + IngestAll 3 h + 30 min margin = the 4 h
lease.** Section 3.3 gives the proof.

**D6. ExportAll fails when any export failed, even after it started IngestAll.** Unchanged from v1
(D-98 parity: the execution alarm pages per stage). An all-`skipped` run ends in
`ExportAllSucceeded`. Open questions 1 and 2 ask the owner to confirm both.

**D7. The `ClientToken` is a SHA-256 hash of the owner and the source.** The owner is now
`$$.Execution.Name` of IngestAll, which equals the ExportAll name. AWS requires 33 to 256
characters; the hash always has 64. The same IngestAll execution always produces the same token, so
a retried state cannot start a second paid job. No other execution can produce that token: an
IngestAll name cannot be reused for 90 days after the execution closes (AWS, question 1). How long
Bedrock remembers a token stays `[VERIFY]` (69f), but with the re-run feature gone, the only repeat
is a state retry within minutes.

**D8. `ServiceQuotaExceededException` joins the conflict retry.** Unchanged. The account is shared
with the project-agent stacks (D-21), so the 5-jobs-per-account quota counts their jobs too. The
`BedrockAgent.` prefix is confirmed by the AWS doc (AWS L3).

**D9. No `ResultSelector` on a Bedrock task (new, R1).** Each Bedrock task stores its raw response
with `ResultPath`. The following Choice tests `IsPresent` before any comparison. Alternative: keep
the `ResultSelector` and trust the API reference's response shape. Rejected: the StartIngestionJob
page does not say what an ignored repeat returns, and a miss raises `States.Runtime`, which no catch
takes (AWS H1 quotes both). Cost: a little more data in the state (about 1 KB per response), far
below the 256 KiB limit.

**D10. The slot check degrades to the conflict retry (new, R2).** On any error, and on any response
it cannot read, IngestAll starts the job. Alternative: treat a slot-check error as a source failure
(v1). Rejected: it makes an optimisation a single point of failure for every source on every run
(Res C11, rated High). What the check still buys over the retry alone: a bounded wait that the
operator can see (`$.counters.slotChecks` in the history and the email), and no dependence on the unverified
`ConflictException` name in the common case (Arch "design it twice").

**D11. Every SNS task retries and then carries on (new, R6, R9).** The `notify()` helper gives each
`SnsPublish` the `SNS_RETRY` and a `Catch` on `States.ALL` to the state that would have come next,
with `ResultPath: $.notifyError`. Alternative: retry only, no catch. Rejected: an SNS outage longer
than the retries would still fail the branch or the Map. Losing an email is acceptable because every
failure path also moves an execution metric that an alarm watches. The one email with no alarm
behind it is `NotifyConflict` (a skipped source), which is not a fault.

**D12. Retry settings are named constants with a reason (new, R10, Arch J4).** In
`infra/constructs/sync-steps.ts`:

| Constant | Errors | Attempts, interval, backoff | Jitter | Used by | Why |
|---|---|---|---|---|---|
| `SNS_RETRY` | `States.TaskFailed` | 3, 2 s, 2 | `FULL` | every `notify()` | The SNS error names in the optimised integration are unverified; the wildcard costs at most about 14 s on a permanent error. |
| `LAMBDA_SERVICE_RETRY` | `Lambda.ServiceException`, `Lambda.AWSLambdaException`, `Lambda.SdkClientException`, `Lambda.ClientExecutionTimeoutException` | 6, 2 s, 2 | `FULL` | every `settle()` (release, commit) | The CDK default for `LambdaInvoke`, written out once, so the fixed and the dynamic invoke cannot drift. Safe: release and commit are idempotent (D-70). |
| `COMMIT_FUNCTION_RETRY` | `States.TaskFailed` | 2, 5 s, 2 | `FULL` | `CommitSource` only, after `LAMBDA_SERVICE_RETRY` | A DynamoDB throttle past boto3's retries is a function error, not a service error (Res C23). The commit is idempotent; a `LeaseLost` just raises again. |
| `BEDROCK_THROTTLE_RETRY` | `BedrockAgent.ThrottlingException` | 3, 5 s, 2 | `FULL` | `ListIngestionJobs-*`, `GetIngestionJob`, `StopIngestionJob` | A throttled read is not a failed job. |
| `START_JOB_THROTTLE_RETRY` | `BedrockAgent.ThrottlingException` | 3, 10 s, 2 | `NONE` | `StartIngestionJob` | The quota is 0.1 requests per second, not adjustable. Full jitter could retry after 0 s, inside the same 10 s window (AWS L6). |
| `KB_BUSY_RETRY` | `BedrockAgent.ConflictException`, `BedrockAgent.ServiceQuotaExceededException` | 5, 60 s, 2 | `FULL` | `StartIngestionJob` | Today's conflict retry plus the quota error (D8). Upper bound about 31 min; with full jitter the expected wait is about half. Jitter spreads retries from neighbour stacks (AWS L3, REL05-BP03). |
| `METRIC_RETRY` | `States.ALL` | 3, 5 s, 2 | `FULL` | `PublishWatermark` | Today's retry, with jitter added. |
| `START_INGEST_ALL_RETRY` | 1st: the collision error, `MaxAttempts: 0`. 2nd: `States.TaskFailed`, 3, 2 s, 2 | | `FULL` | `StartIngestAll` | The collision can never succeed on retry. |

**D13. Shared construct helpers (new, R11).** `infra/constructs/sync-steps.ts` exports:

- `notify(scope, id, {subject, next})`: an `SnsPublish` to `OpsAlerts` with D11's retry and catch.
- `settle(scope, id, {action, source, fn})`: a release or commit invoke. `fn` is either an
  `IFunction` (ExportAll, `LambdaInvoke` with `retryOnServiceExceptions: false` plus
  `LAMBDA_SERVICE_RETRY`) or a JSONPath (IngestAll, `CustomState`). The payload always carries
  `action`, `owner` and `source`.
- `failurePath(scope, suffix, {subject, release, source})`: `notify` -> `settle('release')` ->
  the Pass `Failed<suffix>`, with the release's catch also going to the Pass. Both machines use it.
- `OUTCOME` (`ok`, `incomplete`, `skipped`, `failed`, `notIngested`), `USABLE_OUTCOMES`, and
  `isUsable(path)`, the `Condition` both `AnyExportUsable?` and `Usable?` use.
- `INGEST_INPUT_VERSION = 1`.

`infra/constructs/sync-timing.ts` holds the numbers (7.1). Alternative: 1 file. Rejected: timing is
read by 4 tests and the stack; the step builders are read by the 2 constructs only.

### 2.3 The input document (the seam between the 2 machines)

IngestAll's whole interface is 1 JSON document. ExportAll builds it in `StartIngestAll`. Nobody
else is meant to start IngestAll (5.4).

```json
{
  "version": 1,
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

Changes from v1:

- **`version`** is new. `InputValid?` refuses any other value. A later change of the shape raises
  the number in the same commit as both machines. An ExportAll of the old definition that starts the
  new IngestAll across a deploy is then refused with a clear email, not misread.
- **`owner`** is gone. IngestAll uses its own `$$.Execution.Name`, which `StartIngestAll` sets to
  the ExportAll name. Why this wins over reading `owner` from the input: the input is a trust
  boundary (AWS L5); the 2 names are equal by construction; and a name cannot repeat for 90 days, so
  the token and the lease owner belong to exactly 1 IngestAll execution (D7, R4).
- **The rules** are pinned by `contracts/ingest-all-input.contract.json` (69d), in the repo's
  pattern for a seam (`contracts/source-record.contract.json`, D-104):
  - `sources` has exactly 1 entry per configured source, in configured order, whatever the outcome.
  - A usable entry (`ok`, `incomplete`) carries `dataSourceId`, `exportFunctionArn` and `export`.
    A `skipped` or `failed` entry carries only `source` and `outcome`.
  - IngestAll reads only `source`, `outcome`, `dataSourceId`, `exportFunctionArn` and
    `export.exportComplete`. It passes `export` whole to the commit, which reads
    `exportComplete`, `quarantined`, `stale` and `snapshotCapturedAt` (`lease.watermark_item`).
- Size: about 0.5 KB per source, far below the 256 KiB limit.
- `AWS_STEP_FUNCTIONS_STARTED_BY_EXECUTION_ID` links the 2 executions in the console. CDK adds it
  with `associateWithParent: true`.

### 2.4 ExportAll, state by state

Machine: `ExportAllMachine`, Standard, `timeout: EXPORT_ALL_TIMEOUT` (30 min), logs at ERROR level
to its own `opsLogGroup`. Started by 2 EventBridge rules (03:00, 15:00 UTC) with the target DLQ,
2 retries and a 1-hour maximum event age, all moved unchanged from today's machine.

`<s>` is the source name (`gitlab`, `confluence`). States marked "per source" exist once per
configured source. 1 function builds a branch, as today's `buildBranch`.

| State | Type | What it does | Input / output fields | Retry | Catch target | Why |
|---|---|---|---|---|---|---|
| `Exports` | Parallel | Runs 1 branch per configured source at the same time. | Out: `ResultPath: $.exports`, an array of outcome objects in branch order. | none | `States.ALL` -> `ExportsAborted`, `ResultPath: $.exportsError` | Goal 1. With D11, no branch task can fail the Parallel, so this catch is a last resort. It releases nothing (R6). |
| `ExportsAborted` | Fail | Ends the execution FAILED. | Error `ExportsAborted`, cause `The Exports Parallel state failed; leases expire on their own (up to 4 h)`. | - | - | An exporter of the other branch may still be writing. Only expiry proves it has stopped (D-28, AWS M1). |
| `Export-<s>` (per source) | Task, `LambdaInvoke` | The exporter takes the lease, then runs the change-only export. | Payload `{owner: $$.Execution.Name, source: "<s>"}`, `payloadResponseOnly`. Out: `ResultPath: $.export`. | none (`retryOnServiceExceptions: false`, D-34) | `States.ALL` -> `NotifyFailure-<s>`, `ResultPath: $.error` | Unchanged from today. |
| `SourceOwned-<s>` | Choice | Reads the export summary. | 1: `IsPresent $.export.sourceLocked` and `== true` -> `NotifyConflict-<s>`. 2: `IsPresent $.export.exportComplete` and `== true` -> `Ok-<s>`. 3: `IsPresent $.export.exportComplete` -> `Incomplete-<s>`. Default -> `NotifyFailure-<s>`. | - | - | The `IsPresent` tests turn a malformed summary into a failure with an email, not a `States.Runtime` crash (Res C19). |
| `NotifyConflict-<s>` | Task, `notify()` | Emails ops: another run owns the source. | Subject unchanged: `RAG ingestion skipped (<s>) - source already owned by a running sync`. `ResultPath: null`. | `SNS_RETRY` | `States.ALL` -> `Skipped-<s>` | D11. |
| `NotifyFailure-<s>` | Task, `failurePath()` | Emails ops: the export failed. | Subject `RAG ingestion export failed (<s>)`; message `$`. | `SNS_RETRY` | `States.ALL` -> `ReleaseLeaseOnFailure-<s>` | The subject names the stage. |
| `ReleaseLeaseOnFailure-<s>` | Task, `settle()` | Releases the lease this run took. | Payload `{action: "release", owner: $$.Execution.Name, source: "<s>"}`. `ResultPath: null`. | `LAMBDA_SERVICE_RETRY` | `States.ALL` -> `Failed-<s>`, `ResultPath: null` | Release is idempotent and checks the owner (D-70). A failed release falls through; expiry is the backstop. |
| `Ok-<s>` | Pass, End | Writes the outcome. | `{source: "<s>", outcome: "ok", dataSourceId: "<id>", exportFunctionArn: "<arn>", "export.$": "$.export"}` | - | - | D2, D4. |
| `Incomplete-<s>` | Pass, End | Writes the outcome. | The same, with `outcome: "incomplete"`. | - | - | An incomplete export still gets indexed, but its watermark is withheld (D-27). |
| `Skipped-<s>` | Pass, End | Writes the outcome. | `{source: "<s>", outcome: "skipped"}` | - | - | This run never held the lease. |
| `Failed-<s>` | Pass, End | Writes the outcome. | `{source: "<s>", outcome: "failed"}` | - | - | The error is in the email and in the history. |
| `AnyExportUsable?` | Choice | Is there anything to index? | Or over every branch index `i`: `isUsable($.exports[i].outcome)` -> `StartIngestAll`; default -> `ReleaseLeasesStillHeld-<first source>`. | - | - | The Parallel output always has 1 entry per branch, so no `IsPresent` is needed here. |
| `StartIngestAll` | Task, `StepFunctionsStartExecution`, `REQUEST_RESPONSE` | Starts IngestAll and does not wait. | `Name: $$.Execution.Name`; input `{version: 1, "sources.$": "$.exports"}`, `associateWithParent: true`. `ResultSelector: {"executionArn.$": "$.ExecutionArn"}` (a documented, required response field), `ResultPath: $.ingest`. | `START_INGEST_ALL_RETRY` | 1st: the collision error (`StepFunctions.ExecutionAlreadyExistsException` [VERIFY with `TestState`, 69f]) -> `ReleaseLeasesStillHeld-<first source>`, `ResultPath: $.startError`. 2nd: `States.ALL` -> the same, `ResultPath: $.startError`. | R7. Both catches release, because in both cases no IngestAll of this run will settle the leases. If the error name is wrong, the collision falls to the 2nd retrier and the 2nd catch: 3 useless retries, the same end. |
| `ReleaseLeasesStillHeld-<s>` (per source, chained) | Task, `settle()` | Releases this run's lease on every configured source. | Payload `{action: "release", owner: $$.Execution.Name, source: "<s>"}`. `ResultPath: null`. Next: the next source's release, then `AnyExportFailed?`. | `LAMBDA_SERVICE_RETRY` | `States.ALL` -> the next state in the chain, `ResultPath: null` | Reached only when no IngestAll of this run will run. Each release checks the owner, so releasing a source this run never held is a no-op. |
| `AnyExportFailed?` | Choice | How does this stage end? | 1: `IsPresent $.startError` -> `NotifyIngestNotStarted`. 2: Or over `i`: `$.exports[i].outcome == failed` -> `ExportAllFailed`. Default -> `ExportAllSucceeded`. | - | - | D6. The start error comes first, because it blocks every source. |
| `NotifyIngestNotStarted` | Task, `notify()` | Emails ops: the exports are done, but indexing did not start. | Subject `RAG ingestion indexing not started - see ExportAll`; message `$` (holds `$.startError`). | `SNS_RETRY` | `States.ALL` -> `IngestAllNotStarted` | AWS L4: this path had no email, and CloudWatch metrics are best effort. |
| `IngestAllNotStarted` | Fail | Ends FAILED. | Error `IngestAllNotStarted`, cause `StartIngestAll failed or the execution name was taken; leases released`. | - | - | Its own Fail state, so the console names the cause (Arch J5). |
| `ExportAllFailed` | Fail | Ends FAILED. | Error `ExportAllFailed`, cause `At least one export failed - see NotifyFailure-<source>`. | - | - | `ExportAllFailedExecutionsAlarm` pages. |
| `ExportAllSucceeded` | Succeed | - | - | - | - | - |

### 2.5 IngestAll, state by state

Machine: `IngestAllMachine`, Standard, `timeout: INGEST_ALL_TIMEOUT` (3 h), logs at ERROR level.
No schedule: only ExportAll starts it.

States inside the Map have no source suffix; the iteration's `$.item.source` names the source in
messages and metrics. `InputValid?` guarantees that `$.item.source` exists, so every
`States.Format` on it is safe.

| State | Type | What it does | Input / output fields | Retry | Catch target | Why |
|---|---|---|---|---|---|---|
| `InputValid?` | Choice | Refuses a document it cannot trust. | 1 rule, an And of: `IsPresent $.version` and `$.version == 1`; `IsPresent $.sources[N-1]`; `Not IsPresent $.sources[N]`; for every index `i`: `$.sources[i].source == "<configured source i>"`, `IsPresent $.sources[i].outcome`, and (Not usable, or `IsPresent` of `dataSourceId`, `exportFunctionArn`, `export.exportComplete`). Each comparison sits behind its own `IsPresent`. -> `IngestSources`. Default -> `NotifyInputRejected`. | - | - | R3 (Res C17, C18). `N` is the configured source count, known at synth time. |
| `NotifyInputRejected` | Task, `notify()` | Emails ops. | Subject `RAG ingestion input rejected - see IngestAll`; message `$`. | `SNS_RETRY` | `States.ALL` -> `InputRejected` | - |
| `InputRejected` | Fail | Ends FAILED. | Error `InputRejected`, cause `The input document does not match version 1 or the configured sources; leases expire on their own`. | - | - | No release: a document IngestAll cannot trust cannot name the exporter to call. ExportAll only fails this way across a deploy, which the deploy window prevents (7.3). |
| `IngestSources` | Map, inline, `MaxConcurrency: 1` | Runs the steps below once per source, in order. | `ItemsPath: $.sources`. `ItemSelector: {"owner.$": "$$.Execution.Name", "item.$": "$$.Map.Item.Value", "counters": {"slotChecks": 0, "pollChecks": 0}}`. Out: `ResultPath: $.results`. | none | none | D3. Every task inside catches its own errors. |
| `Usable?` | Choice | Skip sources ExportAll could not use. | `isUsable($.item.outcome)` -> `WaitForKbSlot`; default -> `NotIngested`. | - | - | - |
| `NotIngested` | Pass, End | Records "not this stage's failure". | `{"source.$": "$.item.source", outcome: "notIngested", "exportOutcome.$": "$.item.outcome"}` | - | - | An export failure already failed ExportAll (D6). The alarm pages once per stage (AWS L4). |
| `WaitForKbSlot` | Parallel, 1 branch per **data source of the Knowledge Base** | Asks Bedrock whether any job runs. | Out: `ResultPath: $.kbSlot`, an array of raw `ListIngestionJobs` responses. | inside each branch | `States.ALL` -> `StartIngestionJob`, `ResultPath: $.kbSlotError` | R2 and D10. The quota is per Knowledge Base, so the check reads every data source (`kbDataSourceIds`). |
| `ListIngestionJobs-<prefix>` (per data source) | Task, `CallAwsService` `bedrockagent:listIngestionJobs` | Lists running jobs of 1 data source. | `KnowledgeBaseId`, `DataSourceId`, `Filters: [{Attribute: "STATUS", Operator: "EQ", Values: ["STARTING", "IN_PROGRESS", "STOPPING"]}]`, `MaxResults: 1`. No `ResultSelector` (D9). | `BEDROCK_THROTTLE_RETRY` | (the Parallel catch) | The filter shape and required path parameters are confirmed (AWS, "Confirmed by the docs"). `STOPPING` holding the slot stays `[VERIFY]` (69f). |
| `KbSlotFree?` | Choice | Free, busy, busy too long, or unknown. | Let `busy` = Or over every index `i`: `IsPresent $.kbSlot[i].IngestionJobSummaries[0]`. 1: And(`busy`, `$.counters.slotChecks >= KB_SLOT_MAX_CHECKS`) -> `NotifyFailure`. 2: `busy` -> `KbSlotWait`. Default (free, or a response without the field) -> `StartIngestionJob`. | - | - | D9, D10. A missing field means "unknown", and unknown starts the job. |
| `KbSlotWait` | Wait, 60 s | - | - | - | - | - |
| `CountSlotCheck` | Pass | Adds 1 to the slot counter. | `Parameters: {"slotChecks.$": "States.MathAdd($.counters.slotChecks, 1)", "pollChecks.$": "$.counters.pollChecks"}`, `ResultPath: $.counters`. Next: `WaitForKbSlot`. | - | - | A testable bound, not the machine timeout. A Pass `Parameters` always builds an object, so both counters live in 1 object, `$.counters`. |
| `StartIngestionJob` | Task, `CallAwsService` `bedrockagent:startIngestionJob` | Starts the job. | `KnowledgeBaseId` (fixed), `DataSourceId.$: $.item.dataSourceId`, `ClientToken.$: States.Hash(States.Format('{}-{}', $.owner, $.item.source), 'SHA-256')`. No `ResultSelector`; `ResultPath: $.start`. | `START_JOB_THROTTLE_RETRY`, then `KB_BUSY_RETRY` | `States.ALL` -> `NotifyFailure`, `ResultPath: $.error` | D7, D8, D12. |
| `JobStarted?` | Choice | Did Bedrock return a job id? | `IsPresent $.start.IngestionJob.IngestionJobId` -> `WaitIngestion`; default -> `NotifyFailure`. | - | - | R1. A repeat token may return a body without the job (AWS H1). |
| `WaitIngestion` | Wait, 60 s | - | - | - | - | Unchanged. |
| `GetIngestionJob` | Task, `CallAwsService` `bedrockagent:getIngestionJob` | Reads the job. | `DataSourceId.$: $.item.dataSourceId`, `IngestionJobId.$: $.start.IngestionJob.IngestionJobId`. `ResultPath: $.poll`. | `BEDROCK_THROTTLE_RETRY` | `States.ALL` -> `NotifyFailure`, `ResultPath: $.error` | - |
| `IngestionDone?` | Choice | The D-27 verdict, plus the poll bound. | 1: `Not IsPresent $.poll.IngestionJob.Status` -> `NotifyFailure`. 2: `COMPLETE` and `IsPresent` `NumberOfDocumentsFailed` and `== 0` -> `ExportWasComplete?`. 3: `FAILED`, `STOPPED` or another `COMPLETE` -> `NotifyFailure`. 4: `$.counters.pollChecks >= JOB_POLL_MAX_CHECKS` -> `StopIngestionJob`. Default -> `CountPollCheck`. | - | - | R1, R8. Rules 2 and 3 are today's. |
| `CountPollCheck` | Pass | Adds 1 to the poll counter. | `Parameters: {"slotChecks.$": "$.counters.slotChecks", "pollChecks.$": "States.MathAdd($.counters.pollChecks, 1)"}`, `ResultPath: $.counters`. Next: `WaitIngestion`. | - | - | R8. |
| `StopIngestionJob` | Task, `CallAwsService` `bedrockagent:stopIngestionJob` | Stops the job that ran too long. | `KnowledgeBaseId`, `DataSourceId.$`, `IngestionJobId.$: $.start.IngestionJob.IngestionJobId`. `ResultPath: $.stop`. | `BEDROCK_THROTTLE_RETRY` | `States.ALL` -> `NotifyFailure`, `ResultPath: $.stopError` | A hung job otherwise takes the rest of the 3 hours and runs on past lease expiry (AWS M3). Next: `NotifyFailure`. |
| `ExportWasComplete?` | Choice | May this job set the watermark? | `$.item.export.exportComplete == true` -> `CommitSource`; default -> `NotifyIncomplete`. | - | - | `InputValid?` guaranteed the field. |
| `CommitSource` | Task, `settle()` (dynamic) | The D-70 transaction. | `FunctionName.$: $.item.exportFunctionArn`; `Payload: {action: "commit", "owner.$": "$.owner", "source.$": "$.item.source", "export.$": "$.item.export", "jobId.$": "$.start.IngestionJob.IngestionJobId"}`. `ResultSelector: {"committed.$": "$.Payload.committed"}` (our own Lambda's response), `ResultPath: $.commit`. | `LAMBDA_SERVICE_RETRY`, then `COMMIT_FUNCTION_RETRY` | `States.ALL` -> `NotifyFailure`, `ResultPath: $.error` | Idempotent (D-70). The exporter refuses a foreign `source` (3.2). |
| `PublishWatermark` | Task, `CallAwsService` `cloudwatch:putMetricData` | The heartbeat. | `Namespace: RagIngestion/Sync`, `MetricName: SourceWatermarkUpdated`, `Dimensions: [{Name: "Source", "Value.$": "$.item.source"}]`, `Value: 1`. `ResultPath: null`. | `METRIC_RETRY` | `States.ALL` -> `NotifyFailure`, `ResultPath: $.error` | After the commit, never before (D-40). |
| `Ingested` | Pass, End | Records the result. | `{"source.$": "$.item.source", outcome: "ok"}` | - | - | - |
| `NotifyIncomplete` | Task, `notify()` | Emails ops: indexed, but the watermark is withheld. | Subject `States.Format('RAG ingestion export incomplete ({}) - freshness withheld', $.item.source)`. | `SNS_RETRY` | `States.ALL` -> `ReleaseLease` | R9. |
| `ReleaseLease` | Task, `settle()` (dynamic) | Releases the lease of an incomplete source. | `{action: "release", "owner.$": "$.owner", "source.$": "$.item.source"}`. `ResultPath: null`. Next: `IngestedIncomplete`. | `LAMBDA_SERVICE_RETRY` | `States.ALL` -> `IngestedIncomplete`, `ResultPath: null` | A failed release is a delay, not a correctness problem. |
| `IngestedIncomplete` | Pass, End | Records the result. | `{source, outcome: "incomplete"}` | - | - | Not a failure: the freshness alarm covers it (D-40). |
| `NotifyFailure` | Task, `failurePath()` | Emails ops: this source failed in indexing. | Subject `States.Format('RAG ingestion indexing failed ({})', $.item.source)`; message `$`, which holds `$.error`, `$.counters.slotChecks`, `$.counters.pollChecks`, `$.kbSlot` and `$.start`. | `SNS_RETRY` | `States.ALL` -> `ReleaseLeaseOnFailure` | R9. The subject names the stage (Arch J5). |
| `ReleaseLeaseOnFailure` | Task, `settle()` (dynamic) | Releases the lease. | `{action: "release", "owner.$": "$.owner", "source.$": "$.item.source"}`. `ResultPath: null`. | `LAMBDA_SERVICE_RETRY` | `States.ALL` -> `Failed`, `ResultPath: null` | After a commit that succeeded and a heartbeat that failed, this finds nothing it owns, by design. |
| `Failed` | Pass, End | Records the result. | `{source, outcome: "failed"}` | - | - | D-98: the next source still runs. |
| `AnyFailed?` | Choice | Did this stage fail? | Or over every index `i`: And(`IsPresent $.results[i].outcome`, `== failed`) -> `IngestAllFailed`; default -> `IngestAllSucceeded`. | - | - | R3, part 4. |
| `IngestAllFailed` | Fail | - | Error `IngestAllFailed`, cause `At least one source failed to index - see NotifyFailure`. | - | - | `IngestAllFailedExecutionsAlarm` pages. |
| `IngestAllSucceeded` | Succeed | - | - | - | - | - |

**Why IngestAll's execution name equals ExportAll's.** Unchanged from v1, with the reason restated
(Arch "design it twice"): the start is idempotent (a lost response retried returns the same
execution), the owner and the token belong to exactly 1 IngestAll (D7), and an operator finds the
IngestAll of an ExportAll by name. The exporter log line `acquired gitlab lease for <owner>` joins
both histories with 1 string.

## 3. The lease across 2 machines

### 3.1 Who takes it

The exporter Lambda, inside `Export-<s>` in ExportAll, as its first action (unchanged). The owner
is the ExportAll execution name. Nothing in IngestAll takes a lease.

### 3.2 Who releases it, on every path

Rule: ExportAll takes the lease; the machine that finishes the source releases it. ExportAll
releases it itself when no IngestAll of this run will run. Nobody releases while an exporter may
still be writing.

| Path | Who releases | State |
|---|---|---|
| Export failed | ExportAll | `ReleaseLeaseOnFailure-<s>` |
| Export found the lease held (`skipped`) | Nobody: this run never held it | - |
| Usable export, IngestAll started, job clean, export complete | IngestAll | `CommitSource` |
| Usable export, IngestAll started, export incomplete | IngestAll | `ReleaseLease` |
| Usable export, IngestAll started, any failure (start, job, poll bound, commit, heartbeat; slot busy too long) | IngestAll | `ReleaseLeaseOnFailure` |
| `StartIngestAll` failed after its retries, or the name was taken | ExportAll | `ReleaseLeasesStillHeld-<s>` |
| No usable export | ExportAll | `ReleaseLeasesStillHeld-<s>` (normally a no-op) |
| The `Exports` Parallel failed | Nobody | Lease expiry (R6) |
| IngestAll refused its input | Nobody | Lease expiry |
| ExportAll or IngestAll timed out, was stopped by hand, or crashed with `States.Runtime` | Nobody | Lease expiry (3.5) |
| A release task itself failed after its retries | Nobody | Lease expiry |

Every release and commit checks 2 things in the exporter:

1. `leaseOwner == owner` (`lease._RELEASE_CONDITION`, unchanged). A late release never takes a
   lease that a newer run holds.
2. `event["source"] == SOURCE_NAME` (new, R3, 69d). `settle_source` raises `ValueError` when
   `source` is missing or different. The export action raises when a `source` is present and
   different; a direct invoke without `source` (a console test) still works, as today
   (`workflow_will_release`). The check compares the event with the Lambda's own environment, so
   `ingestion/common/` still names no source (`ingestion/AGENTS.md`).

Alternative for point 2: check the pair `source` / `exportFunctionArn` in ASL. Rejected: the
exporter owns its identity, and the docstring of `settle_source` already states the rule ("a branch
can only settle its own source"); ASL can only compare strings it was given (Arch H1).

### 3.3 Lease length against the queue wait

```
EXPORT_ALL_TIMEOUT = 30 min
INGEST_ALL_TIMEOUT = 3 h
LEASE_MARGIN       = 30 min
SOURCE_LEASE       = EXPORT_ALL_TIMEOUT + INGEST_ALL_TIMEOUT + LEASE_MARGIN = 4 h
                     (SOURCE_LEASE_SECONDS = 14400, unchanged)
```

Why no IngestAll step can act on an expired lease:

1. The lease is acquired after ExportAll starts: `t_acquire >= t_ExportAll_start`.
2. IngestAll starts before ExportAll ends: `t_IngestAll_start <= t_ExportAll_start + 30 min`.
3. IngestAll ends within its timeout: `t_IngestAll_end <= t_IngestAll_start + 3 h`.
4. So `t_IngestAll_end <= t_acquire + 3 h 30 min`, 30 min before the lease expires.

The margin covers the one thing a timeout cannot stop: a Lambda invoked just before it ("Running
Lambda functions cannot be stopped", AWS L1). The longest such Lambda runs 15 minutes (D-96).
Alternative: v1's `1 h + 3 h == 4 h` with zero margin. Rejected: it was safe only through the
commit's owner check, and a margin is cheaper to reason about (AWS L1). Why 30 min is enough for
ExportAll: the exports run in parallel (at most 15 min, D-96); the worst tail is 2 release chains
of about 1 min each, 2 email retries of about 14 s and the start retries of about 14 s, so about
20 min in all.

The time budget inside IngestAll, worst case per source:

| Part | Bound | Constant |
|---|---|---|
| Slot checks | 30 min | `KB_SLOT_MAX_CHECKS` = 30, 60 s apart |
| Conflict or quota retry after a free check | about 31 min (60+120+240+480+960 s) | `KB_BUSY_RETRY` |
| The job | 90 min | `JOB_POLL_MAX_CHECKS` = 90, 60 s apart |
| **One source** | **about 151 min** | |

So 1 source can never use the whole 180 minutes, and the next source always gets at least
29 minutes. Both sources at their worst at once (302 min) end in the IngestAll timeout, its alarm
and lease expiry 30 min later (S5). That needs a foreign job that holds the Knowledge Base for
30 minutes and then a second conflict and then a hung job; the slot check makes our own jobs never
wait for each other. Why 90 min for the job bound: no job duration on this corpus is measured yet
(AWS M5). A first full sync can be long (AWS L2), and a bound that stops a healthy first sync is
worse than none. 69f measures real durations; open question 3 ties the bound to the lease length.

The freshness window does not move: the longest healthy silence is 1 schedule gap (12 h) plus 1
lease (4 h), plus the 2 h margin, so `FRESHNESS_ALARM_WINDOW_HOURS` stays 18 h, derived as today
(D-40), with `SOURCE_LEASE` in place of `SYNC_MACHINE_TIMEOUT`.

### 3.4 The next ExportAll starts while IngestAll still runs

- **Scheduled runs cannot overlap.** The gap is 12 h and the longest sync is 3 h 30 min.
  `sync-cadence.fitness.test.ts` keeps pinning `gap > SOURCE_LEASE`.
- **A hand-started ExportAll can overlap.** Per source, the exporter decides:
  - The source is still leased by the running IngestAll: the exporter returns
    `sourceLocked: true`. The branch emails `NotifyConflict` and ends `Skipped`. S3 does not change
    under the running job.
  - The running IngestAll already committed or released that source: the new run exports it and
    starts a second IngestAll. Its slot check sees the first run's job and waits.
  - Both sources skipped: no IngestAll starts, and ExportAll ends `ExportAllSucceeded` (D6).

### 3.5 IngestAll dies mid-way

Causes: the 3-hour timeout, a stop by hand, a `States.Runtime` crash.

1. The alarm fires: `IngestAllTimedOutExecutionsAlarm`, `IngestAllAbortedExecutionsAlarm` or
   `IngestAllFailedExecutionsAlarm`.
2. Committed sources keep their new watermark. The others keep the old watermark and their lease.
3. A job already started keeps running in Bedrock. The runbook row gives the stop command (5.4).
4. Each held lease expires at `t_acquire + 4 h`, at most 1 h after an IngestAll timeout.
5. The next scheduled ExportAll (at least 8 h later) takes the expired lease and exports again.

### 3.6 The single leaked-lease recovery path

Unchanged: wait for the lease to expire, and let the next run take it. The runbook's
"Concurrent-sync safety" changes in 2 ways: check for RUNNING executions on **both** machines
before a manual run, and never delete a `lock#<source>` item while an IngestAll execution with the
same name as its `leaseOwner` is RUNNING.

## 4. IAM

Each machine gets its own role, built by CDK from the tasks.

| Permission | ExportAll | IngestAll | Why |
|---|---|---|---|
| `lambda:InvokeFunction` on the configured exporter ARNs (and their `:*` versions) | yes | yes | ExportAll exports and releases; IngestAll commits and releases. IngestAll's grant is written by hand (`addToRolePolicy`), because its invokes are `CustomState` (D4). Never `*`. |
| `states:StartExecution` on the `IngestAllMachine` ARN | yes | no | The documented policy for an asynchronous nested start (AWS L5). |
| `states:DescribeExecution`, `states:StopExecution`, `events:*` managed-rule grants | no | no | Only `.sync` needs them. |
| `bedrock:ListIngestionJobs`, `StartIngestionJob`, `GetIngestionJob`, `StopIngestionJob` on the Knowledge Base ARN | no | yes | `StopIngestionJob` is new (R8). The resource type `knowledge-base` is confirmed for `ListIngestionJobs` (AWS L5). |
| `sns:Publish` on `OpsAlerts` | yes | yes | Both machines email. |
| `cloudwatch:PutMetricData` on `*` with `StringEquals cloudwatch:namespace = RagIngestion/Sync` | no | yes | The action has no resource-level permission; the condition key narrows it (AWS L5). |
| Any `dynamodb:*` | no | no | D-70. |
| `logs:*` delivery actions | yes | yes | CDK adds them for each log group. |

The EventBridge schedule role gets `states:StartExecution` on `ExportAllMachine` only.

Unrelated note, not changed here: every exporter still holds `bedrock:StartIngestionJob` from
`addPythonExportLambda`, for a self-triggering mode no stack uses since D-109.

## 5. Observability

### 5.1 Alarms

Every alarm keeps its metric, threshold, period, `treatMissingData` and SNS action. Only the
owning construct, and so the logical id and console name, changes (D-114).

| Today | After | Change |
|---|---|---|
| `SyncWorkflowSyncFailedExecutionsAlarm` | `ExportAllFailedExecutionsAlarm`, `IngestAllFailedExecutionsAlarm` | Split: 1 per machine (the ticket). |
| `SyncWorkflowSyncTimedOutExecutionsAlarm` | `ExportAllTimedOutExecutionsAlarm`, `IngestAllTimedOutExecutionsAlarm` | Split. A top-level timeout cannot be caught in the machine. |
| `SyncWorkflowSyncAbortedExecutionsAlarm` | `ExportAllAbortedExecutionsAlarm`, `IngestAllAbortedExecutionsAlarm` | Split. |
| `SyncWorkflowSyncTargetDlqAlarm` | `ExportAllTargetDlqAlarm` | Renamed: the schedule moves to ExportAll. |
| `SyncWorkflowSourceFreshnessAlarmgitlab`, `...confluence` | `IngestAllSourceFreshnessAlarmgitlab`, `...confluence` | Renamed: IngestAll publishes the heartbeat. Window unchanged (18 h). |
| Exporter alarms, `S3VectorsKbKbIngestionFailureAlarm` | unchanged | - |

Count: `RagIngestionStack` goes from 15 to 18 alarms; the pinned total from 27 to 30 (6 removed,
9 added). No other alarm is needed: every new Fail state (`ExportsAborted`, `IngestAllNotStarted`,
`InputRejected`) moves `ExecutionsFailed` of its machine.

Alternative: 1 alarm per machine on the metric-math sum of failed, timed-out and aborted (2, not 6).
Rejected: the 3 causes have different first actions, and the alarm name is what the operator reads
first. Cost: about $0.10 per alarm per month.

"1 fault pages once" holds per stage, not per fault (AWS L4). A GitLab 401 still raises
`ExportAllFailedExecutionsAlarm` and `IngestionExportErrorsAlarm`, then the freshness alarm, as
today.

### 5.2 SNS subjects (all to `OpsAlerts`)

| Subject | Machine, state | Change |
|---|---|---|
| `RAG ingestion export failed (<source>)` | ExportAll `NotifyFailure-<s>` | New: names the stage. |
| `RAG ingestion skipped (<source>) - source already owned by a running sync` | ExportAll `NotifyConflict-<s>` | Unchanged. |
| `RAG ingestion indexing not started - see ExportAll` | ExportAll `NotifyIngestNotStarted` | New (AWS L4). |
| `RAG ingestion input rejected - see IngestAll` | IngestAll `NotifyInputRejected` | New (R3). |
| `RAG ingestion indexing failed (<source>)` | IngestAll `NotifyFailure` | Was `RAG ingestion sync failed (<source>)`; now names the stage (Arch J5). |
| `RAG ingestion export incomplete (<source>) - freshness withheld` | IngestAll `NotifyIncomplete` | Unchanged. |

The dynamic subjects use `States.Format` [VERIFY at build that CDK `SnsPublish` renders a JSONPath
token in `subject` as `Subject.$`].

### 5.3 Metrics

- `RagIngestion/Sync` `SourceWatermarkUpdated` (dimension `Source`): unchanged; published by IngestAll.
- `AWS/States` `ExecutionsFailed`, `ExecutionsTimedOut`, `ExecutionsAborted`: now per machine.
- No new custom metric. `$.counters.slotChecks` and `$.counters.pollChecks` are in every failure email and in the
  history.

### 5.4 Runbook changes (`docs/RUNBOOK.md`)

1. **The alarm table.** Remove the 5 `SyncWorkflow*` rows. Add:
   - `ExportAllFailedExecutionsAlarm`: an export failed, the exports were aborted, or indexing
     could not start. Read the email: `export failed` names the source (a 401 means a bad token);
     `indexing not started` means read `startError` in the ExportAll run.
   - `IngestAllFailedExecutionsAlarm`: a job failed, the Knowledge Base stayed busy for 30 minutes,
     a job ran past 90 minutes and was stopped, a commit failed, or the input was rejected. Open the
     IngestAll run with the same name as the ExportAll run; read the failed iteration. To see jobs:
     `aws bedrock-agent list-ingestion-jobs --knowledge-base-id <id> --data-source-id <id>`.
   - `IngestAllTimedOutExecutionsAlarm` and `IngestAllAbortedExecutionsAlarm`: IngestAll hit 3 h or
     was stopped. The Bedrock job keeps running. Stop it if it should not finish:
     `aws bedrock-agent stop-ingestion-job --knowledge-base-id <id> --data-source-id <id> --ingestion-job-id <id>`.
     The lease expires 4 h after the export; the next scheduled run takes it.
   - `ExportAllTimedOutExecutionsAlarm`: ExportAll hit 30 min, which a 15-minute exporter should
     not cause; report it to the builder.
   - `ExportAllAbortedExecutionsAlarm`, `ExportAllTargetDlqAlarm`: as today's rows, renamed.
   - `IngestAllSourceFreshnessAlarmgitlab`, `IngestAllSourceFreshnessAlarmconfluence`: as today's row.
2. **"Re-index now"** (new action, replaces v1's "re-run IngestAll with a saved input", R4). Check
   that no execution of either machine is RUNNING. Then start a new ExportAll with a new name:
   `aws stepfunctions start-execution --state-machine-arn <ExportAllMachine ARN> --name manual-<UTC time>`.
   The export writes only what changed, so this costs little. It starts its own IngestAll, which
   indexes and moves the watermark only if the job is clean. Do not start IngestAll by hand: it is
   not supported, its input is a trust boundary, and a hand start without a lease fails at the
   commit.
3. **"Emergency stop"**: `SyncSchedule` becomes `ExportAllSchedule`; the `SyncMachine` lookup
   becomes 2 lookups (`ExportAllMachine`, `IngestAllMachine`); stop both machines' RUNNING
   executions, then stop any running ingestion job with the command above.
4. **"Concurrent-sync safety"**: check both machines; "a sync can run for up to 4 hours" stays
   true; the lease rule of 3.6. A `skipped` email after an `IngestAll*` alarm means "wait for
   `leaseExpiresAt`" (Res C15).
5. "Expect `SourceFreshnessAlarm-<source>` to fire on a fresh stack": unchanged; the backticked
   pattern still matches the new ids.

### 5.5 Log fields

- Both machines log at `ERROR` level, without execution data. The console history holds the data
  for 90 days.
- The join key is the ExportAll execution name: it is the IngestAll execution name, the owner in
  every payload, and the `leaseOwner` in the exporter lines `acquired <source> lease for <owner>
  until <expiry>` and `lease for <source> was no longer owned by <owner>`.
- New exporter line on a refused settle: `refused <action> for source <event source>: this Lambda
  settles <SOURCE_NAME>` (69d).

## 6. Failure modes of the new paths

In the style of `docs/system/failure-modes.md`. These rows replace D1.2, D1.3, D1.4 and D6.1 there,
correct D7.1, and add the new ones. `S` is for "sync, 2 machines".

| # | Failure | Blast radius | Detection | Probe | Gap |
|---|---|---|---|---|---|
| S1 | Both exports fail. Each branch: `NotifyFailure-<s>` -> `ReleaseLeaseOnFailure-<s>` -> `Failed-<s>`. `AnyExportUsable?` no -> `ReleaseLeasesStillHeld-*` -> `ExportAllFailed`. | No source refreshes this run. | 2 `export failed` emails, `ExportAllFailedExecutionsAlarm`, both `*ExportErrorsAlarm`, later both freshness alarms. | R4 on both secrets. | none |
| S2 | GitLab export fails (401), Confluence `ok`. IngestAll: GitLab `NotIngested`, Confluence commits. ExportAll ends `ExportAllFailed`. | GitLab only. | `ExportAllFailedExecutionsAlarm`, `IngestionExportErrorsAlarm`, later `IngestAllSourceFreshnessAlarmgitlab`. | 69f proof B. | none |
| S3 | `StartIngestAll` fails after 3 attempts (IAM, throttling, open-execution quota). `ReleaseLeasesStillHeld-*` -> `NotifyIngestNotStarted` -> `IngestAllNotStarted`. | No source refreshes. | `indexing not started` email, `ExportAllFailedExecutionsAlarm`. | Synth IAM test (8.4). | none |
| S3a | `StartIngestAll` succeeded but the response was lost; the retry returns the same running execution (AWS M2 doc). | None. | - | Simulator case. | none |
| S4 | The Knowledge Base stays busy for 30 checks. `NotifyFailure` -> `ReleaseLeaseOnFailure` -> `Failed`; the next source runs. Real bound: 30 min checks + up to 31 min conflict retry, about 61 min. | That source this run. | `indexing failed` email with `slotChecks: 30`, `IngestAllFailedExecutionsAlarm`. | 69f proof C. | none |
| S5 | A job runs past IngestAll's remaining time. IngestAll times out; the job runs on; leases expire at most 1 h later. Made rarer by the poll bound (S23). | Uncommitted sources. | `IngestAllTimedOutExecutionsAlarm`; later the freshness alarm. | None on dev. | design, Low: open question 3. |
| S6 | IngestAll stopped by hand or crashed with `States.Runtime`. | As S5. | `IngestAllAbortedExecutionsAlarm` or `IngestAllFailedExecutionsAlarm`. | Stop the IngestAll run while it polls; a new ExportAll within 4 h reports `skipped`. | none |
| S7 | A second IngestAll for the same export run. Impossible under the same name (90-day rule). Under another name its owner is its own name, which holds no lease: its commit raises `LeaseLost`. Its job indexes the current S3, like a console sync. | A false failure page; 1 extra job. | `IngestAllFailedExecutionsAlarm`. | None needed. | none (the runbook says hand starts are unsupported) |
| S8 | A hand-started ExportAll while IngestAll runs (3.4). | None. | `NotifyConflict` per skipped source. | R5 with both sources. | none |
| S9 | The account quota of 5 jobs is full (shared account). `KB_BUSY_RETRY` waits up to about 31 min, then `NotifyFailure`. | That source this run. | `IngestAllFailedExecutionsAlarm`. | None safe. | none |
| S10 | The slot check sees no job, but another starts before ours. `ConflictException`, then `KB_BUSY_RETRY`. | Delay only. | none (retry). | 69f proof C. | none. [VERIFY] that a busy Knowledge Base returns `ConflictException`. |
| S11 | Clock skew. Lease times come from the exporter Lambdas; commit and release check the owner, not the time. 30 min margin (3.3). | None. | - | - | none |
| S12 | `snapshotCapturedAt` is taken in ExportAll and committed in IngestAll, up to 3 h 30 min later. The watermark age counts from the capture (D-27). | None new. | - | - | none |
| S13 | The old machine is deleted while it runs. Its executions end at the next state transition (AWS L7); its leases expire within 4 h. | One run lost. | Later the freshness alarm. | - | process: the deploy window (7.3) is required. |
| S14 | One export `failed`, the other `incomplete`. IngestAll indexes the incomplete source, withholds its watermark, SUCCEEDS; ExportAll ends `ExportAllFailed`. | Neither watermark moves. | `export failed` and `export incomplete` emails, `ExportAllFailedExecutionsAlarm`, both freshness alarms. | Simulator case. | none |
| S15 | The slot check fails (IAM, filter, throttling past 3 attempts) or returns no `IngestionJobSummaries`. The Parallel catch or the Choice default goes to `StartIngestionJob`; `KB_BUSY_RETRY` is the net. | Delay at most. | none; `$.kbSlotError` in the history. | Simulator cases; 69f `TestState` on `ListIngestionJobs-<prefix>`. | none |
| S16 | `StartIngestAll` finds the name taken by another execution. Release chain -> `NotifyIngestNotStarted` -> `IngestAllNotStarted`. | Usable sources this run. | Email, `ExportAllFailedExecutionsAlarm`. | Simulator case; 69f `TestState` for the error name. | none |
| S17 | (v1: a hand re-run fakes a heartbeat.) Closed by construction: the owner is the execution's own name, which cannot repeat (D7). | - | - | Simulator: the commit payload's owner is `$$.Execution.Name`. | none |
| S18 | The input does not match version 1 or the configured sources (a deploy crossed a run, or a hand start). `InputValid?` -> `NotifyInputRejected` -> `InputRejected`. | Usable sources this run; leases to expiry. | `input rejected` email, `IngestAllFailedExecutionsAlarm`. | Simulator: version 2, 1 source, 3 sources, swapped order. | none |
| S19 | SNS fails in an export branch. The retry, then the catch, carry on to the next state. The Parallel does not fail. | One lost email. | The execution alarms still move. | Simulator: `NotifyConflict-gitlab` and `NotifyFailure-gitlab` raise. | none |
| S20 | SNS fails in IngestAll. The same: the iteration carries on; the next source runs. | One lost email. | `IngestAllFailedExecutionsAlarm` on a failure path. | Simulator: `NotifyFailure@gitlab` raises. | none |
| S21 | The commit is throttled past boto3's retries (a function error). `COMMIT_FUNCTION_RETRY` retries 2 times; then the failure path. Corrects D7.1 ("the Lambda's default retries run" was wrong for this error). | That source, only after 3 tries. | Email, `IngestAllFailedExecutionsAlarm`. | None safe. | none |
| S22 | A Bedrock job outlives its IngestAll (timeout, stop, crash). It keeps indexing and is paid. | Cost; the next run's slot check waits for it. | The `IngestAll*` execution alarms. | 69f proof C, then stop the IngestAll. | none (runbook command, 5.4) |
| S23 | A job is still running after 90 polls. `StopIngestionJob` -> `NotifyFailure` -> `ReleaseLeaseOnFailure` -> `Failed`; the next source runs. | That source this run. | Email with `pollChecks: 90`, `IngestAllFailedExecutionsAlarm`. | Simulator case. | Low: the bound is sized after 69f measures job durations. |
| S24 | A swapped or wrong exporter ARN in the input (a hand start). `InputValid?` passes only the configured source names; the exporter refuses a foreign `source` on commit and release (`ValueError`) -> failure path. | That source; no wrong watermark. | Email, `IngestAllFailedExecutionsAlarm`. | `ingestion/tests/test_source_record.py`; simulator case. | none |
| S25 | `StartIngestionJob` returns no `IngestionJobId` (for example an ignored repeat token). `JobStarted?` -> `NotifyFailure`. | That source this run. | Email, `IngestAllFailedExecutionsAlarm`. | Simulator case; 69f repeat-token test. | none |

## 7. Migration

### 7.1 Files

| File | Change | Ticket |
|---|---|---|
| `infra/constructs/sync-timing.ts` | **New.** `SYNC_SCHEDULE_HOURS_UTC`, `EXPORT_ALL_TIMEOUT`, `INGEST_ALL_TIMEOUT`, `LEASE_MARGIN`, `SOURCE_LEASE`, `SOURCE_LEASE_SECONDS`, `KB_SLOT_MAX_CHECKS`, `JOB_POLL_MAX_CHECKS`, `SYNC_METRIC_NAMESPACE`, `WATERMARK_METRIC_NAME`, `MAX_HEALTHY_WATERMARK_SILENCE_HOURS`, `FRESHNESS_ALARM_WINDOW_HOURS`, the `SyncSource` type. | 69a |
| `infra/constructs/sync-steps.ts` | **New.** D12 and D13. | 69a |
| `infra/constructs/export-all-construct.ts` | **New.** `ExportAllConstruct`: the machine, the 2 schedule rules, the target DLQ and its alarm, 3 execution alarms. Props: `sources: SyncSource[]`, `ingestAll: IStateMachine`, `opsTopic`. | 69b |
| `infra/constructs/ingest-all-construct.ts` | **New.** `IngestAllConstruct`: the machine, 3 execution alarms, 1 freshness alarm per source. Props: `knowledgeBaseId`, `kbDataSourceIds`, `sources`, `opsTopic`. | 69c |
| `ingestion/common/lease.py` | The source check in `settle_source` and `lease_source`; comments at lines 52 and 229-231. | 69d |
| `contracts/ingest-all-input.contract.json` | **New.** The input document contract. | 69d |
| `CONTEXT.md` | 6 new terms (R5). | 69d |
| `infra/constructs/sync-workflow-construct.ts` | 69a: imports the numbers from `sync-timing.ts`. 69d: adds `source` to its commit and release payloads, so the integration branch stays deployable. 69e: **deleted**. | 69a, 69d, 69e |
| `infra/ingestion-stack.ts` | Build IngestAll first, then ExportAll with `ingestAll.stateMachine` (no cycle). `branches` becomes `sources`. | 69e |
| `infra/constructs/ops-alarm.ts` | Comment only. | 69e |
| `scripts/try-it.sh` | Step 9 starts `ExportAllMachine`, then follows the IngestAll execution with the same name. | 69e |
| Docs | `docs/RUNBOOK.md` (5.4), `docs/system/failure-modes.md` (section 6), `docs/system/architecture.md`, `docs/system/services.md`, `docs/system/diagrams.md`, `docs/02_architecture_diagrams.md`, `docs/13_connecting_data_sources.md`, `docs/system/functional-requirements.md` and `non-functional-requirements.md` (where they name the machine), `presentation/slidev/slides.md` (the state-machine slide), `presentation/slidev/sync-states-notes.md`, `presentation/slidev/public/sync-state-machine.svg`, `presentation/README.md`, `DEPLOYER.md` (9.3), `infra/AGENTS.md`, `AGENTS.md`, `ingestion/README.md`. Dated records (`docs/aws-best-practices-2026-11-18.md`, `review-evidence/**`, ADR-0016) are not edited (D-113). | 69e |

### 7.2 What CloudFormation does

No construct keeps its id, so every sync resource gets a new logical id. CloudFormation creates the
new resources first, then deletes the old ones in the cleanup phase of the same update.

| Created | Deleted |
|---|---|
| `IngestAllMachine...`, its role, policy and log group | `SyncWorkflowSyncMachine...`, its role, policy and log group |
| `ExportAllMachine...`, its role, policy and log group | |
| `ExportAllSchedule03...`, `ExportAllSchedule15...` and their role | `SyncWorkflowSyncSchedule03...`, `...15...` and their role |
| `ExportAllTargetDlq...` and its queue policy | `SyncWorkflowSyncTargetDlq...` and its queue policy |
| The 9 alarms of 5.1 | The 6 `SyncWorkflow*` alarms |

Nothing stateful is lost: the DLQ is empty in normal operation, and the log groups hold operational
logs with 1-month retention. The lease and watermark items live in `FreshnessTable`, which does not
change. The exporter Lambdas change code (the source check, 69d) but not configuration.

### 7.3 Dev deploy order and the deploy window

1. `./scripts/deploy-dev.sh` (preview). The diff must show exactly the table in 7.2, an exporter
   code change, and no change to `FreshnessTable`, `CorpusBucket` or the Knowledge Base.
2. **Deploy window (required, AWS L7):** outside 02:45-07:15 and 14:45-19:15 UTC. Each window is
   the 03:00 or 15:00 start, minus 15 minutes, plus the 4 h lease. Check that no execution runs:
   `aws stepfunctions list-executions --state-machine-arn "$SM" --status-filter RUNNING` on
   `SyncMachine` (before) or on both new machines (later deploys).
3. `./scripts/deploy-dev.sh --deploy`. 1 stack, 1 update: `RagIngestionStack`. `RagRetrievalStack`
   does not change.
4. Confirm the alarms: `aws cloudwatch describe-alarms --alarm-name-prefix RagIngestionStack-ExportAll`
   lists 4, and `...-IngestAll` lists 5.

### 7.4 How to prove it live

Ticket 69f holds the full list. In short: proof A (both sources, normal run, exports overlap, jobs
in sequence), proof B (forced GitLab 401 still indexes Confluence), proof C (a busy Knowledge Base),
and the `TestState` and repeat-token tests of 9.5.

### 7.5 Rollback

See Part 4.

## 8. Tests

The fitness tests change under the decision-log entries of Part 3 (AGENTS.md rule 9). Every new
`it(...)` title names its D-entry; every new fitness file names its rule on line 1
(`tests/AGENTS.md`).

### 8.1 The simulator, as a module

`tests/support/asl-simulator.ts` (69a) replaces the `walk`, `readPath`, `writePath` and `matches`
functions of `tests/fitness/sync-alarms.fitness.test.ts`. 1 interface:

```ts
run(definition, input, scenario, context?) => { path: string[]; output: unknown; started: unknown[]; error?: { name: string } }
```

It supports:

1. Task: the scenario returns a result or raises an error by name; `Parameters`, `ResultSelector`,
   `ResultPath`, `Catch` (first match; `States.ALL` matches everything except `States.Runtime`).
   Retries are not replayed; the structural tests assert them.
2. Choice: `And`, `Or`, `Not`, `StringEquals`, `BooleanEquals`, `NumericEquals`,
   `NumericGreaterThanEquals`, `IsPresent`. A comparison on a missing path raises `States.Runtime`,
   as AWS does.
3. Paths with array indexes (`$.exports[0].outcome`, `$.kbSlot[1].IngestionJobSummaries[0]`).
4. Pass with `Parameters` or a `ResultPath` value; keys ending in `.$` read from the data or from the
   context object (`$$.Execution.Name`, `$$.Map.Item.Value`); intrinsics `States.MathAdd`,
   `States.Format`, `States.Hash` (Node `crypto`, no new dependency).
5. Parallel (branches in order; a branch error takes the Parallel `Catch`), Map (`MaxConcurrency`
   must be 1, asserted; items in order; `ItemSelector`), Wait (skipped), Fail, Succeed.
6. `states:startExecution` without `.sync`: resolve the `Input`, record it in `started`, continue.
   The test then runs IngestAll with `started[0]`. 1 test covers the seam.
7. Scenario keys: `State` or `State@source` inside the Map, with a call counter (for "busy for the
   first 2 checks").

Its own unit tests: `tests/asl-simulator.test.ts`, 1 case per feature above, on small hand-written
definitions.

Mocks return raw AWS response shapes (for example `{IngestionJobSummaries: []}`), not
post-selector shapes, because no Bedrock task has a `ResultSelector` any more (Arch J7).

### 8.2 Cases (`tests/fitness/sync-machines.fitness.test.ts`)

| # | Case | ExportAll path and end | `started` | IngestAll path and end | Ticket |
|---|---|---|---|---|---|
| 1 | Both ok | `Ok-*`, `StartIngestAll`, `ExportAllSucceeded` | 1 document, version 1, 2 `ok` | 2 iterations, each `CommitSource` -> `PublishWatermark` -> `Ingested`; `IngestAllSucceeded` | 69b, 69c |
| 2 | GitLab failed, Confluence ok | `NotifyFailure-gitlab`, `ReleaseLeaseOnFailure-gitlab`, `Failed-gitlab`, `Ok-confluence`, `StartIngestAll`, `ExportAllFailed` | `[failed, ok]` | `NotIngested` for GitLab; Confluence commits; `IngestAllSucceeded` | 69b, 69c |
| 3 | Both failed | both `Failed-*`, `ReleaseLeasesStillHeld-*`, `ExportAllFailed` | empty | not run | 69b |
| 4 | GitLab incomplete | `Incomplete-gitlab`, `Ok-confluence`, `ExportAllSucceeded` | `[incomplete, ok]` | GitLab `NotifyIncomplete` -> `ReleaseLease` -> `IngestedIncomplete`, no `PublishWatermark@gitlab`; `IngestAllSucceeded` | 69b, 69c |
| 5 | Failed + incomplete (S14) | `Failed-gitlab`, `Incomplete-confluence`, `ExportAllFailed` | `[failed, incomplete]` | `NotIngested`, `IngestedIncomplete`; `IngestAllSucceeded` | 69c |
| 6 | A running job delays the slot | (both ok) | as 1 | iteration 0 visits `KbSlotWait` exactly 2 times, then `StartIngestionJob` | 69c |
| 7 | Busy past the bound (S4) | (both ok) | as 1 | iteration 0 `NotifyFailure` after `KB_SLOT_MAX_CHECKS`, `Failed`; iteration 1 runs; `IngestAllFailed` | 69c |
| 8 | Slot check raises (S15) | (both ok) | as 1 | `WaitForKbSlot` catch -> `StartIngestionJob`; commits; `IngestAllSucceeded` | 69c |
| 9 | Slot response without summaries (S15) | (both ok) | as 1 | `KbSlotFree?` default -> `StartIngestionJob`; no `States.Runtime` | 69c |
| 10 | Start response without a job id (S25) | (both ok) | as 1 | `JobStarted?` -> `NotifyFailure` -> `ReleaseLeaseOnFailure` -> `Failed`; next source runs | 69c |
| 11 | Job FAILED for GitLab (D-98 parity) | (both ok) | as 1 | GitLab failure path; Confluence commits; `IngestAllFailed` | 69c |
| 12 | Poll bound (S23) | (both ok) | as 1 | `CountPollCheck` x `JOB_POLL_MAX_CHECKS`, `StopIngestionJob`, `NotifyFailure`, `Failed`; next source runs | 69c |
| 13 | A second ExportAll while IngestAll runs | both `Skipped-*`, `ReleaseLeasesStillHeld-*`, `ExportAllSucceeded`; no `NotifyFailure` | empty | not run | 69b |
| 14 | `StartIngestAll` fails (S3) | `ReleaseLeasesStillHeld-*`, `NotifyIngestNotStarted`, `IngestAllNotStarted` | empty | not run | 69b |
| 15 | Name taken (S16) | as 14, via the collision catch | empty | not run | 69b |
| 16 | SNS fails in a branch (S19) | `NotifyFailure-gitlab` raises: the branch still ends `Failed-gitlab`; the Parallel catch is not taken | as 2 | as 2 | 69b |
| 17 | SNS fails in IngestAll (S20) | (GitLab job FAILED, `NotifyFailure@gitlab` raises) | as 1 | GitLab still reaches `ReleaseLeaseOnFailure`, `Failed`; Confluence commits | 69c |
| 18 | Input rejected (S18) | - | hand inputs: version 2; 1 source; 3 sources; swapped order; usable entry without `exportFunctionArn` | each: `InputValid?` -> `NotifyInputRejected` -> `InputRejected`; no `IngestSources` | 69c |
| 19 | Malformed export summary (Res C19) | `SourceOwned-gitlab` default -> `NotifyFailure-gitlab` -> `Failed-gitlab`; no `States.Runtime` | `[failed, ok]` | as 2 | 69b |
| 20 | Owner and source in every settle payload | - | as 1 | every `CommitSource`, `ReleaseLease*` payload has `owner` = the execution name and `source` = the item's source | 69c |

Structural assertions:

- Kept from today, moved to IngestAll: `PublishWatermark` exists once; its only predecessor is
  `CommitSource`; `ExportWasComplete?` has `CommitSource` as its only `Choices` target and
  `NotifyIncomplete` as `Default`.
- New: `IngestSources.MaxConcurrency == 1`; every `Exports` branch has exactly 4 End states, all
  Pass, each with an `outcome`; `StartIngestAll`'s resource is
  `arn:<partition>:states:::states:startExecution` (no `.sync`); no Bedrock task has a
  `ResultSelector`; every `SnsPublish` in both machines has a `Retry` and a `Catch`; the `Exports`
  catch target is a Fail state; `KB_BUSY_RETRY` has `JitterStrategy: FULL` and
  `START_JOB_THROTTLE_RETRY` has `NONE`; every Bedrock retry error starts with `BedrockAgent.`.

### 8.3 Alarm names, timing and the contract

- `tests/fitness/alarm-names.fitness.test.ts`: `EXPECTED` loses the 6 `SyncWorkflow*` ids and gains
  the 9 of 5.1; 27 -> 30; the comment "RagIngestionStack (15)" -> 18. The 2 runbook checks fail
  until the runbook rows exist (D-115). (69e)
- `tests/fitness/sync-cadence.fitness.test.ts`: imports from `sync-timing.ts`; gap > `SOURCE_LEASE`;
  new: `EXPORT_ALL_TIMEOUT + INGEST_ALL_TIMEOUT + LEASE_MARGIN == SOURCE_LEASE`, `LEASE_MARGIN >=`
  the exporter timeout (15 min), each machine's synthesized `TimeoutSeconds` equals its constant,
  and 1 source's worst case (slot + conflict + poll) is below `INGEST_ALL_TIMEOUT`. (69a numbers,
  69e synth)
- `tests/fitness/env-contract.fitness.test.ts`: every exporter leases for exactly `SOURCE_LEASE`. (69e)
- `tests/doc-drift.test.ts`: imports from `sync-timing.ts`. (69a)
- Contract test (69d): `StartIngestAll`'s synthesized `Input` and the simulator's `started[0]` match
  `contracts/ingest-all-input.contract.json`; `INGEST_INPUT_VERSION` equals the contract version.
- `ingestion/tests/test_source_record.py` (69d): commit and release refuse a missing or foreign
  `source`; they accept the Lambda's own; nothing is written on refusal. `test_source_lease.py`:
  export refuses a foreign `source`, accepts none.

### 8.4 IAM (`tests/fitness/sync-iam.fitness.test.ts`, new; line 1 names its D-entry)

- ExportAll: `states:StartExecution` on the IngestAll ARN only; no other `states:*`; no `events:*`,
  `bedrock:*` or `dynamodb:*`; `lambda:InvokeFunction` only on the configured exporters.
- IngestAll: `bedrock:ListIngestionJobs`, `StartIngestionJob`, `GetIngestionJob`,
  `StopIngestionJob` on the Knowledge Base ARN only; `lambda:InvokeFunction` only on the configured
  exporters (not `*`); `cloudwatch:PutMetricData` with the namespace condition; no `states:*`; no
  `dynamodb:*`.
- The schedule rules target `ExportAllMachine` with a DLQ and a retry policy.

## 9. Effort and risk

### 9.1 Effort

| Ticket | Days |
|---|---|
| 69a shared helpers, timing, simulator module, fitness naming | 1.5 |
| 69b ExportAll construct and tests | 1.25 |
| 69c IngestAll construct, Map, slot wait, poll bound and tests | 2 |
| 69d exporter refusal, input contract, `CONTEXT.md` | 0.75 |
| 69e wiring, alarms, runbook, failure modes, diagrams, slide, DEPLOYER | 1.5 |
| 69f dev deploy and live proof | 1 |
| **Total** | **about 8** |

v1 said about 7; the 11 changes add about 1 day, as the summary estimated.

### 9.2 One-way doors

None in the strict sense: a redeploy of the previous commit restores today's machine (Part 4). Lost
on the way: the execution histories of `SyncMachine` once deleted [VERIFY whether they stay
readable; quote what is needed first], and the alarm history of the 6 deleted alarms.

### 9.3 What the deployer must know

- `DEPLOYER.md` section 4, step 9: the alarm `SyncFailedExecutions` becomes
  `ExportAllFailedExecutions`.
- Section 5, check 2 ("A sync completes"): start `ExportAllMachine`, then wait for the IngestAll
  execution **with the same name** to print `SUCCEEDED`. "A run can take up to 4 hours" stays true.
- Section 6: "Sync 401 in `Export-gitlab`" stays true.
- Unchanged: every setting the deployer may change, the secrets, the schedule, the alert email.
- `scripts/try-it.sh` step 9 has the same 1-machine assumption.

### 9.4 Risks

| Risk | Effect | Mitigation |
|---|---|---|
| A `[VERIFY]` fact is wrong | The first live run fails at that state. | Every failure is loud. 69f runs `TestState` on each task first, then proofs A to C on dev before production. The slot check cannot block ingestion (D10). |
| More states (61 against 33) | Slower review. | Names follow the drawing and the glossary; 1 function builds each branch. |
| The 90-minute poll bound stops a healthy first full sync | That source fails once. | Open questions 3 and 4: measure the first real sync before choosing. |
| A deploy crosses a running sync | The run is lost; leases to expiry; or `InputRejected`. | The deploy window (7.3). |

### 9.5 Facts to verify (all closed in 69f)

Closed by the reviews: Map order; `ListIngestionJobs` required parameters and filter shape;
`bedrock:ListIngestionJobs` resource type; `States.Hash` output; execution-name rules;
`DeleteStateMachine` behaviour; the `BedrockAgent.` prefix.

Still open:

1. What a busy Knowledge Base returns to `StartIngestionJob` (409 `ConflictException` assumed).
2. Whether `STOPPING` holds the slot; typical job duration on this corpus (incremental and full).
3. How long Bedrock remembers a `clientToken`, and what a repeat returns (with and without a job).
4. The error name of the optimised `states:startExecution` integration on a name collision.
5. CDK: `SnsPublish` dynamic subject; `LambdaInvoke` has no dynamic function name.
6. A new alarm starts in OK when a heartbeat exists in its window.
7. Whether a deleted machine's histories stay readable.
8. That a Choice `Variable` accepts an array index inside a path (`$.kbSlot[0].IngestionJobSummaries[0]`)
   with `IsPresent`. v1 already relied on `$.exports[0].outcome`; `TestState` on `KbSlotFree?` settles it.

## 10. Alternatives rejected

| Alternative | What it is | Why rejected |
|---|---|---|
| **1 machine with a Parallel export state** ("Shape B") | `Exports` (Parallel) then serial ingestion, all in 1 execution. | Simplest: no `startExecution`, no lease across 2 executions, 1 alarm set. The owner chose stage separation: 1 failure alarm per stage and a Knowledge-Base-facing machine with no source names in it. (v1 also listed "an IngestAll that can be re-run alone"; v2 drops that feature, R4.) |
| **A parent with 1 child execution per source** ("Shape A") | The parent starts 1 child per source with `.sync:2`. | N children race for 1 slot on every run, by design. It splits by source, not by stage. `.sync:2` needs `DescribeExecution`, `StopExecution` and the managed-rule grants. |
| **2 independent schedules** | A GitLab machine at 03:00, a Confluence machine at 03:30. | The offset guesses job durations; a third source needs a new slot; the lease and freshness arithmetic (D-39, D-40) doubles. |
| **A DynamoDB semaphore** | A lock item per Knowledge Base with a count. | The per-source lease already serialises writers; a semaphore cannot see a console job; it needs a release on every path and a cleanup for leaks; it would be a second writer on the control table (D-70). |
| **An EventBridge event instead of `startExecution`** | ExportAll `PutEvents`; a rule starts IngestAll. | `PutEvents` succeeding does not mean IngestAll started, so ExportAll cannot know whether to release. `startExecution` answers in the same call. |
| **`.sync` start of IngestAll** | ExportAll waits for IngestAll. | The owner chose fire and forget. It would put the ExportAll timeout around the whole sync again and give 2 failed executions for 1 fault. |
| **Re-run IngestAll with a saved input** (v1 feature) | A person starts IngestAll with an old document. | Nobody asked for it, and it does not work under the lease: the same token makes Bedrock ignore the start and the commit takes its idempotent path, which resets the freshness alarm with no new data (Res C8); a new owner has no lease. "Re-index now" (5.4) does the job. |
| **`DescribeExecution` on a name collision** (Res C5 option) | Check whether the existing IngestAll is ours. | A new grant and state. Our own running IngestAll returns success, not the error, so releasing on the error is safe (R7). |

---

# Part 3. Build plan

Order: 69a -> 69b -> 69c -> 69d -> 69e -> 69f. Each ticket is 1 branch, merged by the chief of
staff. D-numbers are provisional (the highest in `docs/decision-log.md` today is D-117); the chief
of staff confirms them at dispatch.

Deployability rule: after every merge, the integration branch must still deploy and run today's
machine unchanged in behaviour. 69a changes no synthesized resource. 69b and 69c build constructs
that the stack does not use yet; their tests synthesize a bare test stack. 69d changes the exporter
and adds `source` to today's machine's payloads in the same commit. 69e is the only cutover.

## 69a: shared helpers, the simulator module, fitness-test naming (1.5 days)

Files:

- New: `infra/constructs/sync-timing.ts`, `infra/constructs/sync-steps.ts`,
  `tests/support/asl-simulator.ts`, `tests/asl-simulator.test.ts`, `tests/sync-steps.test.ts`.
- Changed: `infra/constructs/sync-workflow-construct.ts` (imports the numbers from
  `sync-timing.ts`; keeps re-exporting them so no other import changes), `infra/ingestion-stack.ts`
  (import path only), `tests/fitness/sync-alarms.fitness.test.ts` (imports the simulator; titles
  name their D-entry), `tests/fitness/sync-cadence.fitness.test.ts`, `tests/doc-drift.test.ts`
  (import path; titles).

Tests written first:

1. `tests/asl-simulator.test.ts`: 1 failing case per simulator feature in 8.1 (Parallel, Map order,
   Choice operators, `IsPresent`, `States.Runtime` on a missing path that `States.ALL` does not
   catch, `States.MathAdd`, `States.Format`, `States.Hash`, `startExecution` recording).
2. `tests/sync-steps.test.ts`: synthesize a 1-state machine per helper and assert its ASL:
   `notify()` has `SNS_RETRY` and a `Catch` to `next`; `settle()` payload has `action`, `owner`,
   `source` and `LAMBDA_SERVICE_RETRY` for both the fixed and the dynamic form; `failurePath()`
   chains notify -> release -> `Failed<suffix>` with the release catch to the Pass.
3. A meta-test in `tests/fitness/sync-cadence.fitness.test.ts`: every `it(` title in
   `tests/fitness/sync-*.fitness.test.ts` contains `D-` or `ADR-`. It fails until the titles are
   renamed.
4. Timing: `EXPORT_ALL_TIMEOUT + INGEST_ALL_TIMEOUT + LEASE_MARGIN == SOURCE_LEASE` and
   `LEASE_MARGIN >= 15 min`.

Done when:

- [ ] The 2 existing D-98 walk cases in `sync-alarms.fitness.test.ts` pass through
      `tests/support/asl-simulator.ts`, with no copy of `walk`, `readPath` or `matches` left in the file.
- [ ] `npx cdk synth RagIngestionStack` gives a template identical to the one before the ticket
      (compare the 2 JSON files; asset hashes aside, no difference).
- [ ] The meta-test passes: every sync fitness `it(...)` names its D-entry.
- [ ] `pnpm run check` green; counts recorded.

Decision-log entry: **D-118** "Sync step helpers, named retry settings and the ASL simulator as a
test module". Alternatives: keep the simulator in the fitness file (rejected: it grows into an
interpreter, Arch J7); refactor today's machine onto the helpers (rejected: it is deleted in 69e,
and an identical template is the stronger check).

Docs: `tests/AGENTS.md` (1 line: where the simulator lives and how to call it).

## 69b: ExportAll construct and tests (1.25 days)

Files:

- New: `infra/constructs/export-all-construct.ts`, `tests/fitness/sync-machines.fitness.test.ts`
  (line 1: "Fitness: the 2 sync machines walk to the right outcomes (D-119, D-120)").
- New: `tests/fitness/sync-iam.fitness.test.ts` (ExportAll part).

Tests written first: cases 1-4, 13-16 and 19 of 8.2 for the ExportAll half, against a bare test
stack with 2 fake exporters and a stub IngestAll (a 1-state machine); the ExportAll structural
assertions of 8.2; the ExportAll IAM assertions of 8.4.

Done when:

- [ ] The ExportAll cases pass, including "SNS fails in a branch" (the Parallel catch not taken)
      and "name taken" (release, then `IngestAllNotStarted`).
- [ ] `Exports` catch goes to `ExportsAborted` (a Fail) and no release state is reachable from it.
- [ ] `RagIngestionStack`'s template is unchanged (the construct is not wired yet).
- [ ] `pnpm run check` green.

Decision-log entry: **D-119** "ExportAll: parallel exports, outcomes as data, no release from the
Parallel catch". Alternatives in the entry: Static `ResultSelector` outcomes, `Succeed`-based
outcomes (D2); release with a 15-minute `Wait` on the Parallel catch (rejected: the catch is
unreachable from any task with D11, so a `Wait` adds states for nothing; expiry already covers it).

Docs: none yet (69e).

## 69c: IngestAll construct, the Map, the slot wait, the poll bound, tests (2 days)

Files:

- New: `infra/constructs/ingest-all-construct.ts`.
- Changed: `tests/fitness/sync-machines.fitness.test.ts` (IngestAll cases; the bare test stack now
  wires the real IngestAll into ExportAll), `tests/fitness/sync-iam.fitness.test.ts` (IngestAll part).

Tests written first: cases 1, 2, 4-12, 17, 18 and 20 of 8.2 (IngestAll half, run on `started[0]`);
the IngestAll structural assertions (no Bedrock `ResultSelector`, jitter settings, `MaxConcurrency`,
`PublishWatermark` placement); the IngestAll IAM assertions, including `StopIngestionJob` and the
namespace condition.

Done when:

- [ ] Every IngestAll case passes; none of them ends in a simulated `States.Runtime`.
- [ ] The slot check cannot fail a source: cases 8 and 9 reach `StartIngestionJob`.
- [ ] Case 12 reaches `StopIngestionJob` after exactly `JOB_POLL_MAX_CHECKS` polls.
- [ ] `RagIngestionStack`'s template is unchanged.
- [ ] `pnpm run check` green.

Decision-log entry: **D-120** "IngestAll: a Map in order, a slot check that degrades to the conflict
retry, a poll bound with `StopIngestionJob`". Alternatives: Choice loop (D3); the slot check as a
hard dependency (D10); no poll bound (AWS M3); a `WhichSource?` Choice (Part 1.3).

Docs: none yet (69e).

## 69d: the exporter mismatch refusal, the input contract, the glossary terms (0.75 days)

Files:

- Changed: `ingestion/common/lease.py` (`settle_source`, `lease_source`; comments at 52 and
  229-231), `ingestion/tests/test_source_record.py`, `ingestion/tests/test_source_lease.py`,
  `infra/constructs/sync-workflow-construct.ts` (`source` in today's commit and release payloads),
  `infra/constructs/export-all-construct.ts` and `ingest-all-construct.ts` (no change expected;
  the `settle()` helper already sends `source`), `CONTEXT.md`.
- New: `contracts/ingest-all-input.contract.json`, the contract test (in
  `tests/fitness/sync-machines.fitness.test.ts`).

Tests written first:

1. Python: `settle_source` with `source` missing -> `ValueError`; with a foreign `source` ->
   `ValueError`, and the fake table records no write; with its own `source` -> as today. Export
   with a foreign `source` -> `ValueError` before the lease is taken.
2. TypeScript: the contract test of 8.3, and a test that today's machine's commit and release
   payloads carry `source`.

Done when:

- [ ] `cd ingestion && python3 -m unittest discover -s tests -t .` green with the new cases.
- [ ] The contract file exists and the contract test passes for the 69c document.
- [ ] `CONTEXT.md` has ExportAll, IngestAll, Input document (Avoid: payload, event), Outcome
      (Avoid: status, result), Usable (Avoid: successful export), Knowledge Base slot (Avoid: lock,
      semaphore), each in 1 to 3 plain sentences.
- [ ] `mkdocs build --strict` green.

Decision-log entry: **D-121** "An exporter settles only its own source; the IngestAll input is a
versioned contract". Alternatives: check the pair in ASL (rejected, 3.2); read the owner from the
input (rejected, 2.3); move `dataSourceId` out of ExportAll (rejected, Part 1.3).

Docs: `CONTEXT.md`; `ingestion/README.md` (1 line on the refusal); `contracts/` README if one
exists.

## 69e: wiring, alarms, runbook, failure modes, diagrams, the slide (1.5 days)

Files:

- Changed: `infra/ingestion-stack.ts` (IngestAll, then ExportAll), `infra/constructs/ops-alarm.ts`
  (comment), `scripts/try-it.sh`, `tests/fitness/alarm-names.fitness.test.ts`,
  `tests/fitness/sync-alarms.fitness.test.ts` (alarm assertions now read the 2 new constructs; the
  old walk cases are deleted with the old machine, their content lives in cases 1 and 2),
  `tests/fitness/sync-cadence.fitness.test.ts`, `tests/fitness/env-contract.fitness.test.ts`,
  `tests/fitness/sync-machines.fitness.test.ts` and `sync-iam.fitness.test.ts` (read
  `RagIngestionStack`, not the bare test stack).
- Deleted: `infra/constructs/sync-workflow-construct.ts`.
- Docs: every file in the Docs row of 7.1.

Tests written first: the alarm-names change (27 -> 30, the 9 new ids), which fails until the
runbook rows exist; the synthesized `TimeoutSeconds` cases; the env-contract lease case.

Done when:

- [ ] `RagIngestionStack` synthesizes `ExportAllMachine` and `IngestAllMachine` and no
      `SyncWorkflow*` resource.
- [ ] `alarm-names.fitness.test.ts` passes with 30 alarms and a runbook row for each.
- [ ] `docs/RUNBOOK.md` has the 5.4 changes, including "Re-index now" and the
      `stop-ingestion-job` command.
- [ ] `docs/system/failure-modes.md` has rows S1-S25 and the corrected D7.1; D1.2, D1.3, D1.4 and
      D6.1 point to their S rows.
- [ ] `docs/system/diagrams.md` shows the 2-machine sequence; the state-machine slide
      (`presentation/slidev/slides.md`, "Every sync run goes through these states"), its notes
      (`sync-states-notes.md`), `public/sync-state-machine.svg` and the `StateSpotlight` steps show
      2 machines and 61 states.
- [ ] `DEPLOYER.md` sections 4 and 5 updated (9.3); `infra/AGENTS.md` and `AGENTS.md` name the 2
      construct files and `sync-timing.ts`.
- [ ] `pnpm run check`, the ingestion suite and `mkdocs build --strict` green.

Decision-log entry: **D-122** "The sync becomes 2 machines split by stage (Shape C)". It records
the alternatives the ticket requires (parent + child executions; 2 machines on 2 schedules; a
DynamoDB semaphore) with the reasons of section 10, the alarm change 27 -> 30, and AWS L8 (a
Managed Knowledge Base allows 50 concurrent jobs, so ticket 61 must check the serial rule again).

## 69f: the live proof in dev and the deploy window (1 day)

Prerequisite: 69a-69e merged; the owner's answer to open question 4.

Steps, in order:

1. **`TestState` on each new task, before the first run** (no execution needed):
   1. `StartIngestAll` with a name that exists on IngestAll: record the exact error name. If it is
      not `StepFunctions.ExecutionAlreadyExistsException`, fix the first catcher (a 1-line change
      plus its test).
   2. `ListIngestionJobs-<prefix>` on an idle Knowledge Base: record the body (does an empty
      result carry `IngestionJobSummaries: []`?).
   3. `NotifyFailure` with a dynamic subject: confirm `Subject.$` renders.
   4. `KbSlotFree?` with a busy and an empty `$.kbSlot`: confirm the indexed `IsPresent` paths work
      (settles item 8).
2. **Deploy** with the 7.3 order, inside the deploy window: outside 02:45-07:15 and 14:45-19:15
   UTC, with no RUNNING execution on `SyncMachine`.
3. **Proof A, both sources, normal run.** Start ExportAll with the name `proof-a-<UTC time>`. Quote:
   `ParallelStateEntered` of `Exports`; `TaskScheduled` of `Export-confluence` before
   `TaskSucceeded` of `Export-gitlab` (overlap); `StartIngestAll` with its `executionArn`; in
   IngestAll (same name), `MapIterationStarted` 0 and 1, and `StartIngestionJob` of iteration 1
   after `CommitSource` of iteration 0. Quote `list-ingestion-jobs` for both data sources: the 2
   jobs do not overlap; record each job's `startedAt` and `updatedAt` (job duration). Both
   watermarks have a new `indexedAt`.
4. **Proof B, forced GitLab 401.** Invalid GitLab secret; start ExportAll. Expect ExportAll FAILED in
   `ExportAllFailed`; IngestAll SUCCEEDED with GitLab `NotIngested` and Confluence committed;
   `ExportAllFailedExecutionsAlarm` in ALARM; `lock#gitlab` gone. Restore the secret.
5. **Proof C, a busy Knowledge Base, and `STOPPING`.**
   1. Start a Confluence data-source job by hand (`aws bedrock-agent start-ingestion-job`), then
      start ExportAll at once. Expect `KbSlotWait` entries in iteration 0.
   2. While that job runs, call `start-ingestion-job` once more by hand: record the exact error
      code and HTTP status (settles 9.5 item 1).
   3. Stop a running job by hand and call `list-ingestion-jobs` with the `STOPPING` filter while it
      stops; then call `start-ingestion-job` during `STOPPING`: record whether it conflicts
      (settles item 2).
6. **The `clientToken` lifetime.** Call `start-ingestion-job` twice with the same token: once
   while the first job runs, once after it is `COMPLETE`, and once after a 409. Record each response
   body in full (settles item 3; decides whether `JobStarted?`'s default path is ever taken).
7. **Alarms.** Confirm 4 `ExportAll*` and 5 `IngestAll*` alarms; confirm the 2 freshness alarms
   start in OK (settles item 6).
8. **Old histories.** Quote what is still needed from `SyncMachine` before the deploy; after it,
   try to read 1 old execution and record the result (settles item 7).

Done when:

- [ ] Proofs A, B and C recorded in `docs/live-proof-2026-11-18.md` style (a new dated file), with
      execution ARNs and quoted history events.
- [ ] Every open item of 9.5 has a recorded answer, and each `[VERIFY]` in the 2 constructs is
      removed or turned into a fact with its source.
- [ ] Job durations recorded; if any job exceeds 60 minutes, open question 3 goes back to the owner
      before production.
- [ ] Ticket 69's 3rd **Done when** item ticked by evidence.

Decision-log entry: **D-123** "Shape C live proof in dev: facts settled". Docs:
`docs/system/failure-modes.md` (probes now proven), the dated live-proof file.

---

# Part 4. Rollback plan

**When to roll back** (any 1 of these):

1. Proof A or proof B fails at a state, and the fix is not a 1-line change with a test (for example
   a wrong error name is a fix; a wrong integration shape is a rollback).
2. 2 scheduled runs in a row end with no watermark for a source that today's machine would have
   committed.
3. A `[VERIFY]` fails in a way that blocks every source (the slot check cannot, by D10; the start of
   IngestAll or the job start could).

**How, on dev:**

1. Wait for the deploy window (7.3). List RUNNING executions on both new machines; wait for them to
   end or stop them; stop any running ingestion job with the 5.4 command.
2. Check out the last commit before 69e and run `./scripts/deploy-dev.sh` (preview). The diff must
   show the reverse of 7.2 and nothing else.
3. `./scripts/deploy-dev.sh --deploy`. CloudFormation recreates the `SyncWorkflow*` resources and
   deletes the 2 new machines.
4. Confirm 27 alarms with the `SyncWorkflow*` names; the runbook and the alarm-name test are already
   back, because they roll back in the same commit.

**How, in production:** a revert merge request through the reviewed CI pipeline, in the same
window.

**Why this is safe:**

- The lease and watermark items keep their shape; the owner is still an execution name. A lease held
  by an ExportAll run at rollback time expires within 4 h; do not delete it by hand.
- 69d stays deployed: the exporters require `source` on commit and release, and today's machine
  sends it since 69d. Rolling back only 69e therefore needs no Python change. Rolling back 69d too
  (a revert of its commit) is also safe: today's machine then sends a field the old exporter ignores.
- No data migration: `FreshnessTable`, `CorpusBucket` and the Knowledge Base do not change in
  either direction.

**What is lost:** the execution histories of the 2 new machines once they are deleted (quote the
proof first, 69f), and their alarm history.

---

# Part 5. Open questions for the owner

1. **Does an all-`skipped` ExportAll run succeed?** The drawing ends it in `ExportFailed`; v2 ends
   it in `ExportAllSucceeded`.
   **Recommendation: succeed.** Another run owns the work, and `NotifyConflict` has already
   emailed. A failure page here would page on an operator's own overlapping manual run, which is not
   a fault. Today's machine does the same (`SyncComplete` after a skipped branch).
2. **Does a partial export failure fail ExportAll, after it has started IngestAll for the other
   source?** The drawing ends in `ExportComplete`; v2 ends in `ExportAllFailed`.
   **Recommendation: fail.** It keeps the D-98 rule "the execution alarm pages per stage". Without
   it, a GitLab 401 pages only through `IngestionExportErrorsAlarm`, and the freshness alarm 18 h
   later. The cost is 1 Choice state.
3. **Lease 4 h or 6 h?**
   **Recommendation: 4 h now; decide again after the first real sync is measured.** No measured job
   is long yet, and 4 h leaves every exporter's configuration unchanged. The 4 h budget allows a
   90-minute job per source (3.3). Raise to 6 h (ExportAll 30 min, IngestAll 5 h, margin 30 min;
   freshness window 20 h) if a measured job runs longer than about 60 minutes, so that the poll
   bound can grow with it. The change is 1 constant plus the exporters' `SOURCE_LEASE_SECONDS`,
   both derived.
4. **Build before or after the deployer's first real sync?**
   **Recommendation: build 69a-69c now, and hold 69d-69f until after the deployer's first real
   sync.** 69a-69c change nothing that deploys (69a gives an identical template; 69b and 69c are
   not wired), so they cannot disturb the deployer. Waiting for the rest wins 3 things: the first
   real sync on today's machine measures a full-sync job duration on the real corpus, which is the
   input open question 3 and `JOB_POLL_MAX_CHECKS` need; `DEPLOYER.md` section 5 does not change
   under the deployer while they follow it; and today's machine is already proven live (D-98).

A smaller point, settled by default unless the owner objects: the slot wait is 30 minutes per
source (v1 open question 4). A longer console sync during a scheduled window fails that source for
1 run, with an email that shows `slotChecks: 30`.
