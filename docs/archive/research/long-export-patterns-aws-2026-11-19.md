# Long exports in serverless workflows: what AWS recommends

> **Closed: D-133. The sync machines ExportAll and IngestAll replaced the design this page tested.** This page is an archived record.

Date read: 2026-11-19. Sources are AWS first-party pages unless marked "blog" (AWS blogs) or "secondary".
We read pages through the AWS documentation MCP server. Each quote is the verbatim chunk it returned.
Bedrock quota rows come from the Service Quotas API (`ListAWSDefaultServiceQuotas`, `eu-west-1`, all pages read).
The values match `us-east-1`, except the Managed KB row, which was read in `us-east-1` only.
Items we could not confirm carry `[VERIFY]`.

## The question

The owner asks: "Does AWS recommend anything like this?"
The choice under test is design 69 v4.1 (since replaced by v5.3, `.scratch/architecture-review-2026-11/design-69-sync-shape-c-v5.md`):

1. A scheduled Step Functions run exports GitLab.com and Confluence in serial batches.
   An inline Map runs them with `MaxConcurrency: 1`. Each batch is 1 Lambda call of at most 15 min.
2. Before each batch, the machine checks a clock. After 45 min it starts no new batch.
3. The run saves its place in DynamoDB and starts a Bedrock Knowledge Base ingestion job.
4. The next scheduled run (12 h later) continues.

Follow-up from the owner: "Are we clock checking too much? Maybe estimate how we split the batches."
Section 6 answers that. Section 7 lists every clock check in design 69.

## 1. Step Functions patterns for long or large jobs

### 1.1 Continue as a new execution

- Source: https://docs.aws.amazon.com/step-functions/latest/dg/tutorial-continue-new.html
- Quote: "For long-running executions, you can avoid reaching the hard quota by starting a new workflow execution from the `Task` state. You need to break your workflows up into smaller state machines which continue ongoing work in a new execution."
- Quote: "We recommend that you use this approach to avoid exceeding service quotas for long-running executions."
- Best practices page (https://docs.aws.amazon.com/step-functions/latest/dg/sfn-best-practices.html) lists 3 workarounds for the 25,000-event history quota.
  The workarounds are Distributed Map, a nested `StartExecution` from a Task, and a Lambda that starts a new execution.

How it applies:
- AWS documents "split ongoing work across executions" as the standard pattern for long jobs.
  Design 69 does the same thing. The difference: the scheduler starts the next execution, not the run itself.
- AWS frames the pattern around service quotas (history, duration). Our reason is a different limit: the 6 h DynamoDB lock.
  The shape is the same: a bounded slice per execution, with state saved outside the execution.
- Our history is small. 48 GitLab and 13 Confluence batches at about 15 events each is about 900 events.
  So the history quota is not our driver.
- Option the design does not use: when work remains, the run could start its own successor at once.
  That would turn "8 runs, 4 days" (design §2.5) into about 8 back-to-back runs. See section 8.

### 1.2 Iterate a loop with a counter

- Source: https://docs.aws.amazon.com/step-functions/latest/dg/tutorial-create-iterate-pattern-section.html
- Quote: "This implementation can help you break up large tasks or long-running executions into smaller chunks, or to end an execution after a specific number of events. You can use a similar implementation to periodically end and restart a long-running execution to avoid exceeding service quotas for AWS Step Functions, AWS Lambda, or other AWS services."
- The companion tutorial (https://docs.aws.amazon.com/step-functions/latest/dg/tutorial-use-lambda-cont-exec.html) joins the 2 ideas.
  An `Iterator` counts loops to a fixed `count`, then a `Restart` task starts a new execution.

How it applies:
- This is the closest AWS-documented match to a per-run cut-off.
- AWS documents the cut-off as a **count** ("a specific number of events"), not as a clock.
- So the owner's alternative (cap batches per run) is the form AWS shows.

### 1.3 Distributed Map

- Source: https://docs.aws.amazon.com/step-functions/latest/dg/state-map.html
- Quote: "Use the `Map` state in Inline mode if your workflow's execution history won't exceed 25,000 entries, or if you don't require more than 40 concurrent iterations."
- Quote (Distributed when): "The size of your dataset exceeds 256 KiB. The workflow's execution event history would exceed 25,000 entries. You need a concurrency of more than 40 concurrent iterations."
- `MaxConcurrency` (https://docs.aws.amazon.com/help-panel/step-functions/latest/console/map-max-concurrency-dist.html): "The interpreter only allows up to the specified number of parallel iterations."
  The CDK reference shows `maxConcurrency: 1` on a Distributed Map, so 1 is a valid value.
- Tolerated failure (https://docs.aws.amazon.com/help-panel/step-functions/latest/console/map-tolerated-failure-threshold.html): "You can set a tolerated failure threshold as either the maximum number or percentage of failed items for a Map Run."
- `ItemReader` (https://docs.aws.amazon.com/step-functions/latest/dg/input-output-itemreader.html): "A *Distributed Map state* uses this dataset as its input." Inputs include CSV, JSON, JSONL and S3 inventory manifests.
- Rate limits, blog (https://aws.amazon.com/blogs/compute/scheduling-email-campaigns-at-scale-with-amazon-eventbridge-scheduler/): "To avoid throttling, set `MaxConcurrency` below the `CreateSchedule` TPS quota."
- Caveat, blog (https://aws.amazon.com/blogs/big-data/build-efficient-etl-pipelines-with-aws-step-functions-distributed-map-and-redrive-feature/): "this concurrency is applicable only at the workflow execution level—not across workflow executions."

How it applies:
- By AWS's own rule, our 61 items fit Inline mode: history stays far under 25,000, and we need 1 concurrent iteration.
- Design V2 (inline, not Distributed) agrees with AWS's rule.
- Distributed Map does not remove the cut-off problem. A Map Run still lives inside 1 execution.
  It has no "stop after N minutes" setting `[VERIFY]`. So a run still needs a count or a clock.
- `MaxConcurrency` limits only the parallel calls inside 1 execution. Our GitLab limit is per user (workthrough W12).
  So the DynamoDB lock is still needed to stop 2 executions from sharing the rate.

### 1.4 Redrive

- Source: https://docs.aws.amazon.com/step-functions/latest/dg/redrive-executions.html
- Quote: "Step Functions continues the failed execution from the unsuccessful step and uses the same input. Step Functions preserves the results and execution history of the successful steps, which are not rerun when you redrive an execution."
- Quote: "When you redrive an execution, the state machine level timeout, if defined, is reset to 0."
- Limits: Standard workflows only, and only executions that ended in the last 14 days.

How it applies:
- Redrive is an operator tool for a failed run. It is not a way to continue a run that stopped on purpose.
- Risk for us: a redrive resets the machine timeout, and it can run hours after the lock was taken.
  The 6 h lock proof (§12.6) assumes the run started at `t_acquire`. A redriven run breaks that assumption.
  Design 69 must not depend on redrive. The next scheduled run is the recovery path. `[VERIFY]` that runbooks say this.

## 2. Lambda durable functions

- Key concepts (https://docs.aws.amazon.com/durable-execution/getting-started/key-concepts/): "With these replays the execution can run for extended periods (up to one year) while maintaining reliable progress despite interruptions."
- Same page: "The Lambda function timeout controls how long each individual invocation can run (maximum 15 minutes). The execution timeout controls the total elapsed time for the entire durable execution (maximum 1 year)."
- Quotas (https://docs.aws.amazon.com/lambda/latest/dg/gettingstarted-limits.html): 30,000 durable operations per execution, not adjustable.
  Also 100 MB of stored payload per execution and 1 MB per operation, neither adjustable.
- Lambda design guide (https://docs.aws.amazon.com/lambda/latest/dg/concepts-application-design.html): "For longer-running processing, durable functions checkpoint progress across multiple invocations."
- `aws-serverless` skill: durable functions need Python 3.13+ (or Node.js 22+, Java 17+, .NET 8+).
  The skill also says: "each step remains bounded by its Event Functions capacity-provider timeout."

How it applies:
- Fit: good on paper. 61 batches as 61 `context.step` calls is far under 30,000 operations.
  Each step keeps the 15 min limit, so batch sizing does not change.
- A durable execution could run the full 6 h first import in 1 go. That removes the per-run cut-off for exports.
- It does not remove our 2 real reasons for a cut-off:
  1. The 6 h lock would need a heartbeat or a longer lease.
  2. "Pages indexed so far become searchable sooner" still needs an ingestion job in the middle.
- Cost of a move: a re-platform of the export orchestration, a new runtime check (`[VERIFY]` the exporter runtime is Python 3.13+), and new tests.
- Verdict: durable functions fit this class of problem. They do not justify a re-platform now. Note them as the runner-up.

## 3. Preventing overlapping scheduled executions

- Execution names (https://docs.aws.amazon.com/step-functions/latest/dg/choosing-workflow-type.html), Standard: "Automatically returns an idempotent response on starting an execution with the same name as a currently-running workflow."
  Also: "Workflow names can be reused after removal of out-of-date execution data" (90 days).
- DynamoDB semaphore, blog (https://aws.amazon.com/blogs/compute/controlling-concurrency-in-distributed-systems-using-aws-step-functions/): "a distributed semaphore using AWS Step Functions and Amazon DynamoDB". It "uses Conditional Writes to store and manage the state of the semaphore in DynamoDB."
  (Quotes as recorded in `docs/research/kb-ingestion-orchestration-2026-11-18.md`, Q4.)
- Overlap warning, blog (https://aws.amazon.com/blogs/machine-learning/production-mlops-at-gs-caltex-with-amazon-sagemaker-canvas-part-1/): "Controlling parallel steps within a pipeline does not prevent separate pipeline executions from overlapping. Check active executions, prevent duplicate processing of the same input window".
- EventBridge Scheduler (https://docs.aws.amazon.com/step-functions/latest/dg/using-eventbridge-scheduler.html) documents retries, a DLQ and flexible windows.
  We found no Scheduler setting that skips a run while the last one is still running `[VERIFY]`.

How it applies:
- Execution-name idempotency does not fit a recurring schedule. A fixed name blocks reuse for 90 days.
  A unique name per run gives no protection. `[VERIFY]` whether Scheduler can template a per-window name.
- So AWS's own published pattern for this is a DynamoDB conditional-write lock. Design 69 §9.1 already uses one.
- The AWS sample frees leaked locks with an EventBridge rule on FAILED, TIMED_OUT and ABORTED.
  Design 69 uses lease expiry (`leaseExpiresAt`) instead. Both are valid. Expiry needs no extra state machine.

## 4. Bedrock Knowledge Base ingestion limits and first-sync guidance

Quota rows (Service Quotas API, `eu-west-1` defaults, read 2026-11-19; none adjustable):

| Quota | Value |
|---|---|
| (Knowledge Bases) Concurrent ingestion jobs per knowledge base | 1 |
| (Knowledge Bases) Concurrent ingestion jobs per data source | 1 |
| (Knowledge Bases) Concurrent ingestion jobs per account | 5 |
| (Knowledge Bases) StartIngestionJob requests per second | 0.1 |
| (Knowledge Bases) Ingestion job size | 100 (unit not in the API row; the AWS sync blog uses 100 GB `[VERIFY]`) |
| (Knowledge Bases) Files to add or update per ingestion job | 5,000,000 |
| (Knowledge Bases) Files to delete per ingestion job | 5,000,000 |
| (Knowledge Bases) Ingestion job file size with text content | 50 (MB, per the FSx RAG tutorial `[VERIFY]`) |
| (Managed Knowledge Bases) Concurrent ingestion jobs per knowledge base | 50 (read in `us-east-1`; not listed in `eu-west-1` `[VERIFY]` Managed KB availability there) |

- Duration: no AWS page states a maximum ingestion job duration. The 2026-11-18 research found the same.
- Splitting a sync (https://docs.aws.amazon.com/bedrock/latest/userguide/kb-data-source-sync-ingest.html): "You can also stop a data ingestion job that is currently running by sending a StopIngestionJob request... You can send a `StartIngestionJob` request again to ingest the rest of your data when you are ready."
- Incremental (https://docs.aws.amazon.com/bedrock/latest/userguide/confluence-data-source-connector.html): "When you sync your data source with your knowledge base for the first time, all content is crawled by default." Later syncs crawl only changed content.
- Bulk loads, blog (https://aws.amazon.com/blogs/machine-learning/build-multi-tenant-agentic-chat-applications-on-enterprise-data-with-amazon-bedrock-managed-knowledge-base/): "a bulk migration of an existing repository will saturate it. For those scenarios, use the S3 connector with a scheduled sync, which is designed for large-corpus one-time loads".

How it applies:
- Our corpus is far below 5,000,000 files and, at a guess, below 100 GB per job `[VERIFY]` the exported size.
  So 1 big first job is allowed by quota.
- AWS does not say "prefer 1 big job" or "prefer many small jobs" for a first sync. We found no such guidance `[VERIFY]`.
- AWS does say a job is incremental and can be resumed with a new `StartIngestionJob`. So several jobs over a partial export are a supported use.
- 1 job per KB, not adjustable, means ingestion is serial whatever we do. A Managed KB would raise that to 50.
- The cut-off's "searchable sooner" reason is consistent with incremental jobs. It is a product choice, not an AWS rule.

## 5. Time-budget and deadline checks inside a workflow

- Lambda context (https://docs.aws.amazon.com/lambda/latest/dg/python-context.html): "`get_remaining_time_in_millis` – Returns the number of milliseconds left before the execution times out."
- Lambda design guide (https://docs.aws.amazon.com/lambda/latest/dg/concepts-application-design.html): "In any scheduled task that processes a batch, there is the potential for the volume of transactions to grow beyond what can be processed within the Lambda duration limit. If the limitations of external systems force you to use a scheduler, you should generally schedule for the shortest reasonable recurring time period."
- Step Functions timeouts (https://docs.aws.amazon.com/step-functions/latest/dg/sfn-best-practices.html): "specify a reasonable timeout when you create a `Task` in your state machine." The machine also takes a top-level `TimeoutSeconds`.
- Wait state (https://docs.aws.amazon.com/step-functions/latest/dg/state-wait.html): a Wait can wait "until an absolute time" with `Timestamp` or `TimestampPath`.

How it applies:
- AWS documents the remaining-time API. We found no AWS page that prescribes "stop before the timeout and save state" with it `[VERIFY]`.
  AWS's documented answer to work past 15 min is durable functions (section 2). Using the API as a stop guard is common practice, not a named AWS pattern.
- AWS documents timeouts on Tasks and on the machine as the way to bound a workflow. These are hard limits enforced by the service.
- We found no AWS guidance that recommends a clock comparison in a Choice state as a run budget `[VERIFY]`.
  ASL supports it (timestamp comparators, `$$.State.EnteredTime`). AWS does not show it as a pattern.
- The design guide warns that batch volume can outgrow the Lambda limit, and advises the shortest reasonable schedule.
  That argues for a short catch-up cadence during the first import, not a 12 h gap.

## 6. The owner's follow-up: planned split versus clock checks

### 6.1 Option (a): estimate-sized batches, a fixed batch cap per run, no clock in the state machine

What it means:
1. `Acquire` returns at most `K` batches, starting from the saved place. The Map iterates only over those `K` items.
2. `Acquire` sizes each batch from an estimate, so 1 batch is well inside 15 min.
3. No Choice state reads a clock. No export deadline is stored on the lock.

AWS fit: this is the counter pattern of 1.2 ("end an execution after a specific number of events").

The hard bound needs no clock. Each batch is bounded by its Task `TimeoutSeconds` (960 s). So:
- Export work per branch is at most `K x 960 s`, whatever the estimate says.
- With `K = 4`: 134 (acquire) + 3,840 + 322 (summarise and failure path) = 4,296 s per branch.
- Add the §12.5 tail of 456 + 60 s: 4,812 s = 80.2 min, inside the 90 min ExportAll timeout `[VERIFY]` with the `SYNC_TIMING` functions.
- Today's clock design gives 4,662 s (77.7 min). So `K = 4` costs 2.5 min of bound and no states.

The important trap: a fixed count with a fixed batch size breaks steady state.
- Steady state must visit all 960 projects each run (25.8 min paced, workthrough Q3). That is 48 batches of 20.
- A cap of 4 batches of 20 would visit each project only every 12 runs (6 days).
- So the cap works only if batch size varies with the estimate. Steady state: about 4 batches of 240 projects (about 6.5 min each at 25.8 min / 4).
  First import: smaller batches. The workthrough sizes 20 projects at 330 s worst (Q4).

What the estimate needs:
- Per GitLab project: "known" (has a stored cursor, cheap compare) or "new" (full tree, worst 22 calls). The Sync State already holds this.
  `Acquire` would read it. Today `Acquire` reads only the allowlist. This is new code `[VERIFY]` the read cost.
- Per Confluence space: the page count is unknown before the first crawl `[VERIFY]` whether a cheap count call exists.
  Fallback: small fixed batches (10 spaces). E2 already makes a huge space resumable.
- The workthrough already has a static estimate as a fitness test: `size x (2 + worstTreePages) x 60 / pacerPerMinute <= 0.5 x 810 s` (Q9).
  Option (a) moves that arithmetic from a test into `Acquire`.

What happens when the estimate is wrong:
- Too low: the batch reaches the Lambda budget (D-96, E2), saves its place and stops. The run ends a little early. The next run continues.
- Too high: the run finishes early with spare time. Progress is slower, never wrong.
- So the estimate affects speed, not safety. Safety comes from the Task timeout and the Lambda budget.

First-import speed is about the same as the clock design.
- At 80 requests a minute, 1 new project costs about 11 to 16 s (workthrough Q4: 225 to 330 s per 20).
- 4 batches of 10 min each give about 40 min of work per run. The clock design gives 45 min.

### 6.2 Option (b): keep the in-Lambda time budget (D-96) as the only clock

What D-96 does today (`ingestion/common/engine.py`, module docstring, lines 53 to 60, and `BUDGET_RESERVE_MS = 90_000` at line 80):
- The engine saves state 1 scope at a time.
- Given `remaining_ms` (the Lambda's remaining time), no new scope starts with less than `reserve_ms` left.
- It logs `RAG_INGEST_BUDGET_STOP` and reports `scopes_not_reached`.

Is it the AWS-documented pattern?
- Partly. It uses the documented API (`get_remaining_time_in_millis`, section 5).
- AWS does not name "check remaining time, checkpoint, stop" as a pattern. AWS names durable functions for that job `[VERIFY]`.
- It is the minimum guard against a hard platform limit (15 min) that the workflow cannot change. A Task timeout alone would lose the batch's unsaved work.

Should it be the only clock? Yes, with 2 notes.
1. Keep E2 (check before each document, not only each scope). It cures the Confluence large-space loop (design §2.2).
2. Drop the export deadline from it. E4 becomes `remaining = Lambda remaining`, not `min(Lambda remaining, deadline - now)`.

Service timeouts are not clock checks in our code. Keep all of them: Task `TimeoutSeconds`, machine `TimeoutSeconds`, lease expiry. AWS recommends them (section 5).

## 7. Every clock check in design 69, and which can go

Source: design 69 v4.1, as it stood on 2026-11-19.

| # | Clock check | Where | Keep or remove | Reason |
|---|---|---|---|---|
| C1 | `Acquire` stores `deadline = now + 45 min` on the lock item; "already mine" returns it unchanged | v4.1 §9.1 item 1, X4, E11 | **Remove** with option (a) | A batch cap replaces it. X4 idempotency stays, without the deadline field. |
| C2 | `StampBatchStart-<s>` Pass reads `$$.State.EnteredTime` | v4.1 §5.3 | **Remove** | Workthrough R1 already proposes this. |
| C3 | `DeadlinePassed?-<s>` Choice, `TimestampGreaterThanEqualsPath` vs the deadline | v4.1 §5.3, X2, V5 | **Remove** | R1. With a cap, the Map has only `K` items, so nothing to skip. |
| C4 | `BatchNotReached-<s>` Pass (post-deadline items) | v4.1 §5.3 | **Remove** | Nothing reaches it without C3. |
| C5 | E3 listing reserve: under 300 s before the deadline, return `notReached` before the claim | v4.1 §10.2 E3 | **Remove** the deadline part | A fresh batch starts with 15 min. Keep the second half (budget check after `list_changes`) as part of D-96. |
| C6 | E4 `remaining = min(Lambda remaining, deadline - now)` | v4.1 §10.2 E4 | **Reduce** to Lambda remaining | Becomes D-96 unchanged. |
| C7 | E2 time check before each document, vs a reserve | v4.1 §10.2 E2 | **Keep** | The only clock. Needed for the 15 min limit and large Confluence spaces. |
| C8 | D-96 per-scope budget (`BUDGET_RESERVE_MS = 90_000`) | `engine.py` | **Keep** | Same clock as C7. |
| C9 | Batch claim `claimUntil = now + 960 + 60 s`, condition `claimUntil <= :now` | v4.1 §9.1 item 3 | **Keep** | A lease, not a budget. It frees a claim if a Lambda outlives its Task. |
| C10 | Claim wait in the Lambda (V6; "busy past 300 s" then `BatchClaimBusy`) | v4.1 §7 V6, workthrough tests | **Keep** `[VERIFY]` it is still reachable | With `MaxConcurrency: 1` and no Task retry, a live claim means a Lambda outlived a Task timeout. Rare, but safe to keep. |
| C11 | Lock lease `leaseExpiresAt` (6 h) | v4.1 §9.1, §12.6 | **Keep** | Safety against a dead run. Matches the AWS semaphore pattern. |
| C12 | `ComputeIngestDeadline` (JSONata, from `$$.Execution.StartTime`) | v4.1 §6.2, §12.4.1 | **Remove** | Workthrough Q13 and R3 already propose this. |
| C13 | `SlotWindowOpen?`, `StartWindowOpen?`, `PollWindowOpen?` | v4.1 §6.3 | **Remove** | Q13. R4 also removes the slot loop. |
| C14 | `DeadlineBeforeJob`, `DeadlineJobRunning` | v4.1 §6.3 | **Remove** | Q13. |
| C15 | Task `TimeoutSeconds` on every task (for example `ExportBatch` 960 s) | v4.1 §12.3 | **Keep** | AWS best practice. With option (a) it is the hard export bound. |
| C16 | Machine timeouts: ExportAll 90 min, IngestAll 240 min | v4.1 §12.5, §12.6 | **Keep** | AWS best practice. The lock proof rests on them. |
| C17 | Request pacer per invocation (E8, requests per minute) | v4.1 §10.2 E8 | **Keep** | A rate limit, not a budget. It protects the GitLab and Confluence quotas. |
| C18 | Revisit trigger "steady state above 50 % of the deadline (22.5 min)" | v4.1 §7 V3 | **Replace** | Use "steady state needs more than `K - 1` batches" instead. |

Not clocks, keep as they are: the poll counter (64) and the slot counters. They count rounds, not time.

Net change with options (a) and (b): remove C1 to C5, C12 to C14 (12 states per 2 sources plus 6 IngestAll states, 1 JSONata state). Reduce C6.
Keep 1 code clock (C7 and C8), plus service timeouts and leases.

Knock-on edits if the owner picks option (a):
- v4.1 §12.5: replace "Batches until the deadline 2,700" with `K x 960`.
- v4.1 §12.6 point 5: "Every claim starts before the deadline" becomes "every claim starts within `K` batches of `t_acquire`".
- v4.1 §12.7 (interim, 2 serial branches): 2 x 4,108 s = 137 min of exports, not 132 min. That leaves about 103 min for 2 jobs `[VERIFY]` with `SYNC_TIMING`.
- v4.1 §2.5 and workthrough Q7: the "runs to first full index" table must use `K` and the estimate, not 45 min.

## 8. Verdict

**Is a per-run cut-off consistent with AWS guidance?** Yes.
- AWS recommends splitting long work into bounded executions that continue in a new execution (1.1).
- AWS documents the cut-off as a count: "end an execution after a specific number of events" (1.2).
- AWS documents no clock-in-a-Choice pattern. ASL allows it, but AWS bounds workflows with Task and machine timeouts (section 5).
- So a **batch-count cap** matches AWS more closely than the 45 min clock.

**Clock or count?** Count, with estimate-sized batches (option a).
- The hard bound becomes `K x Task timeout`. It needs no clock in the state machine.
- The only clock left is the in-Lambda budget (D-96 plus E2). It guards the 15 min Lambda limit.
- The trap: a count works only if batch size varies with the estimate. Otherwise steady state cannot visit all 960 projects in 1 run.

**Best-fit AWS pattern for a 960-project GitLab.com and 127-space Confluence first import with rate limits:**
the Step Functions "continue ongoing work in a new execution" pattern with a counter, over an inline Map with `MaxConcurrency: 1`.
- Inline Map, because AWS's own rule says Inline is right under 25,000 events and 40 concurrent items (1.3).
- `MaxConcurrency: 1`, because the GitLab rate limit is per user and parallel batches gain nothing.
- A DynamoDB conditional-write lock across executions, because `MaxConcurrency` does not span executions (3).
- URL: https://docs.aws.amazon.com/step-functions/latest/dg/tutorial-continue-new.html
- Counter tutorial: https://docs.aws.amazon.com/step-functions/latest/dg/tutorial-create-iterate-pattern-section.html

One AWS-backed improvement the design does not use:
- During the first import, a run with work left could start its successor at once (`states:startExecution`) after it releases the lock.
- The Lambda design guide advises "the shortest reasonable recurring time period" for scheduled batches (section 5).
- That would cut the Confluence first index from about 4 days to about 12 h, with no manual runs.
- It adds 1 Task, 1 Choice and a cap on chained runs. The owner must decide if it is worth it `[VERIFY]` the lock hand-off has no gap.

Runner-up: Lambda durable functions (section 2). They fit the class of problem, but they do not remove the lock or "searchable sooner" reasons, and they need a re-platform.
