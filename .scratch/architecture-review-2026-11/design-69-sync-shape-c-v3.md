# Design 69 v3: Shape C at company scale (960 GitLab projects, 127 Confluence spaces)

Status: draft v3 for Codex and the owner (2026-11-19). Not built. This document changes no code.
It extends `design-69-sync-shape-c-v2.md` ("v2"). Every v2 section that v3 does not name here stays
as written. Where v3 and v2 disagree, v3 wins.

Inputs:

- v2 and its reviews: `design-69-review-summary.md`; Codex's review of v2,
  `/Users/hibaeldursi/Library/Mobile Documents/com~apple~CloudDocs/Desktop/Work/AI Projects/rag-system/.claude/reports/codex-design-69-review-2026-11-18.md`
  ("Codex"; its gates M1, M2, M3 and notes L1 to L4).
- The owner's new requirement and the 10-point checklist: handoff
  `.claude/handoffs/20261119-0010-rag-system-next-session.md`, sections 1 and 2.
- Today's code, read on 2026-11-19: `ingestion/common/engine.py` (docstring and `run_sync`),
  `ingestion/common/lease.py`, `ingestion/common/handler.py`, `ingestion/common/retry.py`,
  `ingestion/gitlab_export/{adapter,gitlab_client,manifest,config}.py`,
  `ingestion/confluence_export/{adapter,confluence_client,config}.py`,
  `infra/constructs/python-export-lambda.ts`, `infra/constructs/sync-workflow-construct.ts`.
- Research notes: `docs/research/kb-ingestion-orchestration-2026-11-18.md`,
  `docs/research/gitlab-discovery-api-2026-11-18.md`.
- AWS, GitLab and Atlassian pages, read on 2026-11-19 (section 3 lists each URL).

`[VERIFY]` marks a fact that no primary source or live run confirms. Section 16 lists them all.

How to read this document:

1. Section 1: what changed from v2.
2. Section 2: what happens today with the company corpus. It answers the chief of staff's first
   question.
3. Section 3: the facts and the assumptions behind every number.
4. Sections 4 to 9: the v3 design and its decisions.
5. Section 10: the 10 checklist items, each answered with numbers.
6. Sections 11 to 15: cost, Codex gates, failure modes, tests, build plan, live proof.
7. Sections 16 and 17: the `[VERIFY]` list and the owner questions.

## Terms (new in v3)

v2's terms stay. v3 adds these:

- **Scope**: 1 GitLab project or 1 Confluence space. The engine already saves its state 1 scope at
  a time (D-96).
- **Allowlist file**: a JSON file in the exporter's deployment package that lists the approved
  scopes of 1 source. It replaces the `ALLOWED_PROJECTS` and `CONFLUENCE_SPACES` environment
  variables.
- **Batch**: a fixed slice of the allowlist file, for example projects 41 to 80. 1 exporter
  invocation exports 1 batch.
- **Batch claim**: 2 attributes on the lease item that say "batch k of run R is writing now, until
  time T". Only 1 batch of a source can hold the claim. It stops 2 invocations of the same run from
  writing the same sync state at the same time.
- **Export deadline**: the time after which no batch of this run starts new work. The exporter
  computes it when it takes the lease.
- **Run summary**: a small JSON record per source and run: how many batches and scopes were read,
  skipped, failed or not reached. The commit stores it in the source record.
- **Sync state**: the JSON object in S3 that holds what the last run left, 1 object per source
  (`ingestion-state/gitlab/manifest.json`, `ingestion-state/confluence-manifest.json`).

---

# 1. What changed from v2

| # | Change | Why | Section |
|---|---|---|---|
| C1 | Each export branch of `ExportAll` becomes: take the lease once, an inline Map over batches, then 1 summary step. v2 had 1 exporter call per source. | 1 call cannot export 960 projects in 15 minutes (section 2). | 4, 5 |
| C2 | Batches run 1 at a time inside a source (`MaxConcurrency: 1`). The 2 sources still run at the same time. | The sync state is 1 object per source; parallel batches would overwrite each other's writes. Rate limits make parallel batches gain little (section 6, V3). | 6 |
| C3 | Inline Map, not Distributed Map. | About 800 history events per run against the 25,000 limit; no child executions to grant, watch or price (V2). | 6 |
| C4 | Batches come from the allowlist file. `Acquire` reads the bundled file and returns the batch items `{index, size, count, allowlistSha256}`; the Map iterates over them. | The 4 KB environment cap (960 paths need about 47 KB). 1 list, 1 reader (V4). | 6 |
| C5 | New exporter actions `acquire` and `summarise`. A batch proves ownership with a conditional write (the batch claim), not with a second `acquire`. | `lease.py` refuses a second acquire by the same owner, on purpose (its comment at `_ACQUIRE_CONDITION`). | 7 |
| C6 | `release` and `commit` refuse while a live batch claim exists; lease expiry is the backstop. | Closes v2's "release while an exporter may still write" gap for every path, not only the Parallel catch. | 7 |
| C7 | Engine changes: a time check before each document (not only before each scope), a listing reserve, the batch scope filter, a deadline, a compare-size cap, and 1 log line per scope with its duration. | Today a scope larger than 1 invocation never finishes, and the whole listing runs before the first time check (section 2). | 8 |
| C8 | Outcome rules per source: a failed batch makes the source `partial` (D-74); every batch failed makes it `failed`; an incomplete or unreached batch makes it `incomplete`. | The chief of staff's rule; mirrors D-74 and D-96. | 9 |
| C9 | A request pacer per source (`requestsPerMinute`). | The proposed GitLab Free limit is 100 requests per minute (section 3). | 10, item 2 |
| C10 | IngestAll: the input document no longer carries `exportFunctionArn` and `dataSourceId`. IngestAll reads them from its own definition. | Codex M2. | 9.3 |
| C11 | IngestAll: a fixed time slice per source, with constants that prove each source reaches `StopIngestionJob` and its release before the machine timeout. | Codex M1. | 9.2 |
| C12 | Structural tests for `$$.Execution.Name` in `StartIngestAll.Name`, every Map `owner` and every batch `owner`; only the ExportAll role may start IngestAll. | Codex M3. | 12 |
| C13 | Timing: ExportAll 90 min, IngestAll 4 h, margin 30 min, lease 6 h (was 30 min + 3 h + 30 min = 4 h). Freshness alarm window 20 h (was 18 h). | Re-derived from the totals (section 9.4). | 9.4 |
| C14 | The run summary goes into the source record as `lastRun`. | Checklist item 8. | 10, item 8 |
| C15 | The slot wait drops from 30 to 15 checks; the busy retry from about 31 to about 15.5 min. | Needed to fit 2 slices into 4 h; our own jobs never wait for each other. | 9.2 |
| C16 | State count: ExportAll 9 fixed + 17 per source = 43; IngestAll 33; total 76 (v2: 61). | 7 new states per source (the Map and its 4 inner states, `Acquire`, `Summarise`) and 1 config Pass in IngestAll. | 5 |

What v3 keeps from v2: the 2-machine shape, fire-and-forget `StartIngestAll`, the outcome values,
the D9 to D13 decisions, the input contract (with C10), the alarm list (30 alarms, no new alarm),
the deploy window, the rollback plan and the 4 owner questions of v2 Part 5 (question 3 now
recommends 6 h, section 17).

---

# 2. What happens today with 960 projects and 127 spaces

The chief of staff asked: "the engine already stops on a time budget and resumes next run (D-96),
so the 15-minute limit causes slow catch-up, not a crash. Is that so?"

**Answer: no, not at this size.** D-96 checks the time only between scopes, and only after the
whole listing. Both gaps turn into a repeating failure. The numbers below use the assumptions of
section 3.2.

## 2.1 GitLab, first run

How `run_sync` works today (`engine.py` lines 492-513):

1. `adapter.list_changes(prior)` runs first, over every allowlisted project.
2. Only then does the loop start. It checks `remaining_ms() < reserve_ms` (90 s) before each scope.

What `list_changes` does per project on a first run (`gitlab_export/adapter.py`): `head` (2 calls:
the project, then its default branch) and a full tree walk (`list_tree`, `t` pages of 100
entries). No document is fetched during the listing.

| Quantity | Value |
|---|---|
| Listing calls | 960 x (2 + t) = 960 x 5 = 4,800 |
| Listing time at 0.3 s per call | 1,440 s = 24 min |
| Time a run can use | 900 s - 90 s reserve = 810 s = 13.5 min |
| Break-even latency for t = 3 | 810 s / 4,800 = 0.17 s per call |

So, unless gitlab.com answers in under 0.17 s on average `[VERIFY]`, the Lambda times out inside
`list_changes`. No checkpoint has run, so nothing is saved and nothing is written. The export task
fails, the machine releases the lease, and the next run (12 h later) starts from zero and fails the
same way. **GitLab never gets indexed. That is a failure loop, not slow catch-up.**

Even with the smallest possible trees (t = 1) the listing needs 2,880 calls, and the break-even is
0.28 s per call. The retry policy adds risk: 1 run has 1 retry budget of 180 s
(`retry.py` `RUN_BUDGET_SECONDS`), shared by all 4,800 calls.

## 2.2 GitLab, steady state (if a full index existed)

960 unchanged projects cost 2 calls each; 48 changed projects (5 %) cost about 5 calls each.
That is about 2,064 calls, about 10.6 min. It fits in 13.5 min today, with 3 min of room.

It stops fitting under the proposed GitLab Free plan limit (100 requests per minute, section 3):
2,064 calls need at least 20.6 min. The client then gets 429 responses, waits `Retry-After`, uses
up its 180 s budget, and marks the remaining projects stale (D-74), or the Lambda times out in the
listing again.

## 2.3 Confluence, first run

The listing costs about 4 calls per space: 127 x 4 x 0.35 s = 178 s. That leaves about 632 s for
fetches per run, about 4 spaces of 400 pages (158 s each).

- With 50,800 pages, that is about 32 runs, 16 days, to the first full index: slow catch-up.
- But any space whose unread pages need more than about 632 s (about 1,600 pages or more
  `[VERIFY]`) never finishes. The loop starts it (more than 90 s left), the Lambda times out in the
  middle, and that scope's checkpoint never runs. The export task fails, so the sync starts no
  ingestion job for Confluence. Every later run reaches the same space and fails the same way.
  **The pages of the spaces that did finish are in S3 but are never indexed.**

## 2.4 Why fan-out is still needed

1. **It bounds the listing.** Each invocation lists only its batch (40 projects: about 60 s on a
   first run), so the listing can never use the whole 15 minutes.
2. **It multiplies the budgets.** Each invocation gets its own 15 minutes and its own 180 s retry
   budget.
3. **It contains failures.** A batch that fails (a timeout, a bad project, a 429 storm) marks the
   source `partial`; the other batches and the other source carry on.
4. **It is not enough alone.** A single scope larger than 1 invocation still needs the engine
   change C7 (a time check before each document). Fan-out cannot split a scope.

## 2.5 Runs to the first full index

| Case | Today | v3 (serial batches, 60 min export deadline per run) |
|---|---|---|
| GitLab, 83 min of work, 2,000 req/min limit | Never (failure loop, 2.1) | 2 runs (1 day) |
| GitLab, proposed Free limit (paced at 80 req/min) | Never | 4 runs (2 days): 14,400 calls / (80 x 57 min) |
| Confluence, 334 min of work | About 32 runs if no space has more than about 1,600 pages; never otherwise | 6 runs (3 days on the schedule; about 12 h with back-to-back manual runs, runbook "First full index") |
| Steady state, both sources | GitLab fits with 3 min of room; fails on the Free plan | 1 run; GitLab 11.2 min (25.8 min paced on Free), Confluence 5.3 min |

---

# 3. Facts and assumptions

## 3.1 Facts read from primary sources (2026-11-19)

| Fact | Value | Source |
|---|---|---|
| Step Functions Standard execution history | 25,000 events; the execution fails at the limit | https://docs.aws.amazon.com/step-functions/latest/dg/service-quotas.html |
| Step Functions payload | 256 KiB per task, state or execution input or output | same page |
| State machine definition size | 1 MB, hard quota | same page |
| Distributed Map | up to 10,000 parallel child executions per Map Run; Standard children dispatched at up to 100 per second; 1,000 open Map Runs | same page |
| `StartExecution` throttle, Europe (Ireland) | bucket 1,300, refill 300 per second | same page |
| `StateTransition` throttle, Europe (Ireland), Standard | bucket 5,000, refill 5,000 per second | same page |
| Inline Map | "supports up to 40 concurrent iterations"; its history is added to the parent's; "Use the Map state in Inline mode if your workflow's execution history won't exceed 25,000 entries, or if you don't require more than 40 concurrent iterations"; `MaxConcurrency: 1` runs items in input order, one at a time | https://docs.aws.amazon.com/step-functions/latest/dg/state-map-inline.html |
| When to use Distributed Map | dataset over 256 KiB, history over 25,000 entries, or more than 40 concurrent iterations; the role needs `states:StartExecution` on the machine and `states:DescribeExecution` on its executions; `ToleratedFailurePercentage` defaults to 0 | https://docs.aws.amazon.com/step-functions/latest/dg/state-map-distributed.html |
| Step Functions price | $0.000025 per state transition (US East); 4,000 free per month; "each retry will be charged as an additional state transition"; "Distributed Map costs one state transition per iteration"; "there is no state transition for starting each iteration when you use an Inline Map" | https://aws.amazon.com/step-functions/pricing/ |
| Lambda | timeout 900 s; environment variables 4 KB in total; package 50 MB zipped, 250 MB unzipped; synchronous payload 6 MB; 1,000 concurrent executions by default | https://docs.aws.amazon.com/lambda/latest/dg/gettingstarted-limits.html |
| Lambda price | $0.0000166667 per GB-second (x86) and $0.20 per 1 million requests (US East; Ireland not shown) | https://aws.amazon.com/lambda/pricing/ |
| Bedrock Knowledge Base quotas (none adjustable) | 1 concurrent ingestion job per KB, 1 per data source, 5 per account; `StartIngestionJob` 0.1 per second; 5,000,000 files to add or update per job; 5,000,000 files to delete per job; job size 100 GB; file size 50 MB; 5 data sources per KB | https://docs.aws.amazon.com/general/latest/gr/bedrock.html |
| Ingestion job statistics | `numberOfDocumentsScanned` "Includes new, updated, and unchanged documents" | https://docs.aws.amazon.com/bedrock/latest/APIReference/API_agent_IngestionJobStatistics.html |
| S3 Vectors limits | up to 2 billion vectors per index; dimension 1 to 4,096; filterable metadata up to 2 KB; up to 50 metadata keys; up to 10 non-filterable keys per index; up to 2,500 vectors inserted or deleted per second per index; up to 500 vectors per `PutVectors` | https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors-limitations.html |
| S3 Vectors price (US East, from the page's examples) | storage $0.06 per GB-month; PUT $0.20 per logical GB; $2.50 per million queries | https://aws.amazon.com/s3/pricing/ |
| S3 GET price (US East) | $0.0004 per 1,000 | same page |
| Titan Text Embeddings V2 price | $0.02 per million input tokens = $0.00002 per 1,000 (US East, launch blog) | https://aws.amazon.com/blogs/machine-learning/get-started-with-amazon-titan-text-embeddings-v2-a-new-state-of-the-art-embeddings-model-on-amazon-bedrock/ `[VERIFY]` the eu-west-1 price |
| GitLab.com, in effect today | authenticated API traffic per user: 2,000 requests per minute; `GET /api/v4/projects/:id`: 400 per minute; repository files API: 500 per minute per IP and file path; no listed limit on the tree endpoint; 429 with `Retry-After` | https://docs.gitlab.com/user/gitlab_com/rate_limits/ |
| GitLab.com, proposed (not in effect) | Free: 100 per minute burst, 5,000 per hour; Premium: 1,250 per minute, 15,000 per hour; Ultimate: 2,000 per minute, 25,000 per hour; Premium and Ultimate "planned to take effect in January 2027"; no date for Free | same page |
| Atlassian Confluence Cloud | the points-based hourly quotas (enforced from 2026-03-02) apply to Forge, Connect and OAuth 2.0 (3LO) apps; API token traffic "will continue to be governed by existing burst rate limits"; the page publishes no burst numbers; 429 with `Retry-After` | https://developer.atlassian.com/cloud/confluence/rate-limiting/ |
| Repo constants | exporter 512 MB, 900 s (`python-export-lambda.ts`); `BUDGET_RESERVE_MS` 90 s; retry budget 180 s per run; Titan V2 1,024 dimensions, fixed 512-token chunks with 20 % overlap (`s3-vectors-kb-construct.ts`); sidecar cap 921 B and 30 keys (`engine.py`) | the repo at the worktree HEAD |

## 3.2 Assumptions (all `[VERIFY]`; the live proof measures them)

No per-project or per-page time has been measured on this corpus. The repo's only live sync is the
11-document seed (`docs/live-proof-2026-11-18.md`). Every time below derives from these numbers, so
each formula is written out and the live proof replaces the inputs.

| # | Assumption | Value | Effect if 2 times worse |
|---|---|---|---|
| A1 | gitlab.com API latency from Lambda in eu-west-1 | 0.3 s per call | GitLab work doubles: first index 4 runs |
| A2 | Confluence Cloud API latency | 0.35 s per call | Confluence first index 12 runs |
| A3 | GitLab tree pages per project (`t`) | 3 (300 entries) | listing per batch 2 times longer; still under 25 % of 1 invocation |
| A4 | Markdown files per project (`m`) | 10, so 9,600 documents | more documents per run, larger first jobs |
| A5 | Pages per space (`p`); largest space | 400, so 50,800 pages; largest 5,000 | Confluence first index 12 runs |
| A6 | S3 PUT latency | 0.02 s | small |
| A7 | Change rate per 12 h run | 5 % of projects with 2 changed files; 0.5 % of pages (254) | steady state still under 30 min |
| A8 | Document size | GitLab 1,500 tokens, Confluence 1,200 tokens | embedding cost doubles (still about $4) |

Derived per-scope times (formulas in section 10, item 1):

| Scope, case | Calls | Time |
|---|---|---|
| GitLab project, first run | 2 + t + m = 15 | 15 x 0.3 + 20 PUTs x 0.02 + 1 state PUT 0.3 = **5.2 s** |
| GitLab project, unchanged | 2 | **0.6 s** |
| GitLab project, changed | 2 + 1 compare + 2 reads = 5 | **1.9 s** |
| Confluence space, first run | 4 listing + 400 reads | 1.4 + 140 + 16 + 1 state PUT = **158 s** |
| Confluence space, steady | 3 listing + about 2 reads | **about 1.8 s** |

Totals: GitLab first index 960 x 5.2 s = **83 min**; Confluence first index 127 x 158 s =
**334 min**; GitLab steady 912 x 0.6 + 48 x 1.9 + 24 batch starts x 1.5 s = **11.2 min**;
Confluence steady 133 s listing + 99 s reads + 60 s state writes + 13 batch starts = **5.3 min**.

---

# 4. The v3 shape at a glance

```
ExportAll (schedule 03:00, 15:00 UTC; timeout 90 min)
  Exports (Parallel)                                     catch -> ExportsAborted (Fail, no release)
    branch gitlab (generated per source):
      Acquire-gitlab (exporter action "acquire": lease + deadline + snapshot time)
      Acquired?-gitlab
        locked  -> NotifyConflict-gitlab -> Skipped-gitlab
        error   -> NotifyFailure-gitlab -> ReleaseLeaseOnFailure-gitlab -> Failed-gitlab
        held    -> ExportBatches-gitlab (inline Map, MaxConcurrency 1, 24 items from Acquire)
                     ExportBatch (exporter: claim, export the batch, unclaim; no retry except
                                  BatchClaimBusy)
                     BatchResult? -> BatchDone (Pass) | BatchFailed (Pass, from the catch)
                   Summarise-gitlab (exporter action "summarise": outcome + export summary + run summary)
                   SourceOutcome?-gitlab -> Ok-gitlab | Incomplete-gitlab | NotifyFailure-gitlab...
    branch confluence: the same, 13 items
  AnyExportUsable? -> StartIngestAll ... (unchanged from v2)

IngestAll (started by ExportAll; timeout 4 h)
  LoadConfig (Pass, static: per configured index, source, dataSourceId, exportFunctionArn)
  InputValid? (unchanged rules, minus the 2 authority fields)
  IngestSources (Map, MaxConcurrency 1): as v2, with config by index and the per-source time slice
  AnyFailed? -> IngestAllFailed | IngestAllSucceeded
```

---

# 5. ExportAll, the new branch, state by state

Only the branch changes. v2 section 2.4 stays for every state not listed here. `<s>` is the source.
All tasks use JSONPath (v2 D1).

| State | Type | What it does | Input and output | Retry | Catch | Why |
|---|---|---|---|---|---|---|
| `Acquire-<s>` | Task, `LambdaInvoke` (the exporter) | Takes the lease, computes the deadline, records the snapshot time, and lists the batches of its bundled allowlist file. Writes no S3 object. | Payload `{action: "acquire", owner: $$.Execution.Name, source: "<s>"}`. Returns `{acquired: true, deadline, snapshotCapturedAt, batches: [{index, size, count, allowlistSha256}, ...]}` or `{sourceLocked: true}`. `ResultPath: $.acquire`. | `LAMBDA_SERVICE_RETRY` only for errors raised before the `PutItem` (Lambda service errors); `States.TaskFailed` not retried | `States.ALL` -> `NotifyFailure-<s>`, `ResultPath: $.error` | One lease per source, held by the parent run (checklist 3). The deadline is computed here because JSONPath has no date arithmetic. |
| `Acquired?-<s>` | Choice | Branch on the acquire result. | 1: `IsPresent $.acquire.sourceLocked` and `== true` -> `NotifyConflict-<s>`. 2: `IsPresent $.acquire.acquired` and `== true` -> `ExportBatches-<s>`. Default -> `NotifyFailure-<s>`. | - | - | v2 R1 style: `IsPresent` before every comparison. |
| `ExportBatches-<s>` | Map, inline, `MaxConcurrency: 1` | Runs 1 exporter invocation per batch, in order. | `ItemsPath: $.acquire.batches` (about 80 bytes per item; 37 items = 3 KB, limit 256 KiB). `ItemSelector: {"owner.$": "$$.Execution.Name", "source": "<s>", "batch.$": "$$.Map.Item.Value", "deadline.$": "$.acquire.deadline"}`. `ResultPath: $.batches`. | none | none needed: every inner path ends in a Pass | V1, V2, V3. |
| `ExportBatch` | Task, `LambdaInvoke` | Claims, exports 1 batch, unclaims. | Payload: the iteration input. `TimeoutSeconds: 960` (Lambda 900 s + 60 s). `ResultSelector: {"summary.$": "$.Payload"}`. | 1 retrier only: `BatchClaimBusy`, 30 s, backoff 2, 5 attempts (about 15.5 min). `retryOnServiceExceptions: false` (D-34). | `States.ALL` -> `BatchFailed`, `ResultPath: $.error` | `BatchClaimBusy` is raised before any write, so a retry is safe. Any other error may follow a write, so no retry (D-34). |
| `BatchResult?` | Choice | Shape check on the summary. | `IsPresent $.summary.batchIndex` -> `BatchDone`; default -> `BatchFailed`. | - | - | A malformed summary is a failed batch, not `States.Runtime`. |
| `BatchDone` | Pass, End | Keeps the summary. | `{"index.$": "$.batch.index", "status": "done", "summary.$": "$.summary"}` | - | - | The summary says `complete`, `incomplete` or `notReached` (section 8). |
| `BatchFailed` | Pass, End | Records the failure. | `{"index.$": "$.batch.index", "status": "failed", "error.$": "$.error.Error"}`; the `Cause` stays in the history only. | - | - | Keeps the Map output small: about 40 bytes per failed batch. |
| `Summarise-<s>` | Task, `LambdaInvoke` | Turns the batch results into 1 outcome, 1 export summary and 1 run summary. Read-only. | Payload `{action: "summarise", owner, source, acquire: $.acquire, batches: $.batches}`. Returns `{outcome, export, runSummary}`. `ResultPath: $.summary`. | `LAMBDA_SERVICE_RETRY` | `States.ALL` -> `NotifyFailure-<s>` | Pure Python, unit-testable; ASL has no sum over an array. |
| `SourceOutcome?-<s>` | Choice | Picks the branch end. | `$.summary.outcome` (guarded by `IsPresent`): `ok` -> `Ok-<s>`; `incomplete` -> `Incomplete-<s>`; default -> `NotifyFailure-<s>`. | - | - | C8. |
| `Ok-<s>`, `Incomplete-<s>` | Pass, End | As v2, with `"export.$": "$.summary.export"`. No `dataSourceId` or `exportFunctionArn` (C10). | `{source, outcome, export}` | - | - | The input document shrinks. |
| `NotifyConflict-<s>`, `Skipped-<s>`, `NotifyFailure-<s>`, `ReleaseLeaseOnFailure-<s>`, `Failed-<s>`, `ReleaseLeasesStillHeld-<s>` | as v2 | as v2 | as v2 | as v2 | as v2 | Unchanged. The release now refuses while a live batch claim exists (section 7). |

State count: ExportAll 9 fixed + 17 per source (v2's 10 + `Acquire`, `Acquired?`, the Map,
`ExportBatch`, `BatchResult?`, `BatchDone`, `BatchFailed`, `Summarise`, `SourceOutcome?`, minus
v2's `Export` and `SourceOwned?`) = 43. IngestAll 32 + `LoadConfig` = 33. Total 76. The batch
items travel as data, so the definition does not grow with the allowlist.

---

# 6. The fan-out decisions

Each decision lists the alternatives, the evidence and why the choice wins (owner rule,
2026-11-18).

## V1. Fan out inside each export branch, not around it

- **Chosen:** the Map lives inside the per-source branch of the `Exports` Parallel state.
- **Alternative A:** 1 Map over all batches of all sources. Rejected: the 2 sources have different
  leases, rate limits and outcomes; a mixed Map would need a per-item source switch and would lose
  the "one branch, one outcome" rule (v2 D2).
- **Alternative B:** a child state machine per source (`.sync:2`). Rejected for the same reasons as
  v2 section 10 "Shape A": extra grants (`DescribeExecution`, `StopExecution`, managed rules) and 1
  more machine per source.
- **Why:** the Parallel state already isolates the sources; the Map only replaces 1 task.

## V2. Inline Map, not Distributed Map

| Measure | Inline Map | Distributed Map |
|---|---|---|
| History events per ExportAll run | about 12 per batch x 37 + about 40 per source + about 150 fixed = **about 800** (3.2 % of 25,000) | each child has its own history; the parent keeps about 10 events per Map Run |
| Concurrency needed | 1 per source (V3) | same |
| Concurrency available | 40 | 10,000 |
| Item data | 3 KB of batch items from `Acquire` (limit 256 KiB) | could read the allowlist from S3 with `ItemReader` |
| Extra grants | none | `states:StartExecution` on the machine itself and `states:DescribeExecution` (AWS page) |
| Failure handling | a Catch per iteration ends in a Pass | `ToleratedFailurePercentage` defaults to 0, so 1 failed child fails the Map Run unless set to 100 |
| Extra cost per run | 0 (no transition to start an inline iteration) | about 1 transition per child: 37 x $0.000025 = $0.0009 per run, about $0.06 per month |
| Console view | 1 history | a Map Run page plus 37 child executions |

Inline fits with a 30-times margin, so the simpler mode wins (AWS: "Use the Map state in Inline mode
if your workflow's execution history won't exceed 25,000 entries"). **Switch trigger:** more than
1,600 batches per run (about 20,000 events, 80 % of the limit; at 40 projects per batch that is
64,000 projects), or a need for more than 40 concurrent batches. A fitness test computes the event
budget from the configured batch counts (Codex L2).

## V3. 1 batch at a time per source (`MaxConcurrency: 1`)

- **Chosen:** batches of 1 source run in order, 1 at a time. GitLab and Confluence run at the same
  time, as in v2. At most 2 exporter invocations run at once.
- **Alternative: parallel batches within a source (for example 4).** It needs a sharded sync state
  (1 object per scope), because today's state is 1 object per source and 2 writers would lose each
  other's updates. Sharding then needs: a sweep that Tombstones scopes removed from the allowlist (no
  batch would load their shard), a cross-shard rule for exact-index identifiers (the global "exactly
  one owner" check in `_plan_identifiers` would see only 1 shard), a migration of the existing
  manifests, and a new rule for the exact-row rewrite window. Estimate: 4 more build days.
- **What parallel batches would buy, by the numbers:**
  - GitLab steady state: 11.2 min -> about 3 min. But `GET /projects/:id` is limited to 400 per
    minute, so 4-way parallelism already sits at that limit (960 calls / 400 = 2.4 min minimum). On
    the proposed Free plan, parallelism buys nothing: the limit is per user, not per connection.
  - GitLab first index: 2 runs either way on today's limits.
  - Confluence first index: 6 runs -> 2 runs, only if Atlassian's unpublished burst limit allows
    about 11 requests per second `[VERIFY]`.
  - Steady state already fits in 1 run with 4 times room.
- **Why serial wins:** the only real gain is a faster one-off Confluence catch-up (3 days -> 1 day
  on the schedule; the same can be had with back-to-back manual runs). That does not justify a new
  state model and 4 more build days. **Revisit trigger:** steady state of 1 source above 50 % of the
  export deadline (30 min) for 3 runs in a row, or an owner requirement for a first index within 1
  day without manual runs. Owner question 1.

## V4. Batches come from the allowlist file

- **Chosen:**
  1. Each exporter package carries its source's allowlist file (`gitlab_export/allowed-projects.json`,
     `confluence_export/allowed-spaces.json`), as the `hiba_poc` clone did for GitLab. Confluence
     moves too, so both sources use 1 mechanism (owner question 5).
  2. `Acquire-<s>` (already a Lambda call, 7.1) reads the file, sorts and de-duplicates it, and
     returns the batch items `{index, size, count, allowlistSha256}` with `count = ceil(n / size)`.
     Paths never enter the state machine or its history.
  3. Each batch invocation reads the same bundled file and takes the slice
     `[index x size, (index + 1) x size)`. It refuses a batch whose `allowlistSha256` or `count`
     differs from its own file (error `AllowlistMismatch`, a failed batch). That can only happen
     when a deploy crosses a run.
  4. The batch size per source is 1 env var on the exporter (`BATCH_SIZE`), written by the construct
     from `sync-timing.ts`.
- **Alternative A:** the batch list with paths in the definition. Rejected: 47 KB of paths in the
  definition and in every iteration's history event; 2 copies of the list.
  **Alternative B:** the construct reads the file at synth time and writes static items into the
  definition. Rejected: 2 readers of 1 file (TypeScript and Python) that must slice the same way,
  and a definition that changes with every list edit. `Acquire` is already a Lambda call, so the
  runtime read costs no extra state. **Alternative C:** keep environment variables. Rejected: the
  4 KB cap (AWS Lambda quotas).
- **Why sorted slices are safe:** the sync state is per source, not per batch, so a project that
  moves to another batch (because a project was added before it) keeps its state. Membership can
  change freely between runs.
- Sizes: `GITLAB_BATCH_SIZE = 40` (24 batches), `CONFLUENCE_BATCH_SIZE = 10` (13 batches), in
  `infra/constructs/sync-timing.ts`. Derivation: section 10, item 1.
- How the file gets into the package: either the deployer's clone commits it (owner question 6) or
  the construct copies `ingestion/` to a staging folder and writes the file there (CDK local asset
  bundling, no Docker, no pip) `[VERIFY]` that ADR-0014's "no bundling step" allows a local copy.

---

# 7. The lease, the batch claim and the release

## 7.1 One lease per source, held by the parent

Today every export invocation calls `lease_source`, which calls `acquire`. `acquire` has no
"or I already own it" clause, on purpose: a retried task carries the same execution name and could
run beside the invocation it replaces (`lease.py` comment at `_ACQUIRE_CONDITION`). So a second
batch of the same run cannot take the lease again, and must not.

v3:

1. `Acquire-<s>` calls the exporter with `action: "acquire"`. It runs `DynamoSourceLease.acquire`
   once, owner = the ExportAll execution name, and returns `deadline = now + EXPORT_DEADLINE`
   (60 min) and `snapshotCapturedAt = now`. It writes no S3 object and does not run the engine.
2. Each `ExportBatch` proves ownership in the process that writes, before its first write, with 1
   conditional `UpdateItem` on `lock#<source>` (the batch claim):
   - `SET claimId = :batch, claimUntil = :until`
   - condition: `leaseOwner = :me AND leaseExpiresAt > :until AND (attribute_not_exists(claimUntil) OR claimUntil <= :now)`
   - `:batch` = `<owner>#<index>`; `:until` = now + 900 s + 60 s (the Lambda timeout plus clock
     margin).
   - A failed condition raises `BatchClaimBusy` when the owner matches and a live claim exists,
     and `LeaseLost` otherwise. `BatchClaimBusy` is the only retried error (section 5).
3. At the end of the batch: `REMOVE claimId, claimUntil` on the condition `claimId = :batch`. A batch
   that dies leaves the claim, which expires at `claimUntil`.
4. `lease.py` stays the only writer of the source record (D-70). The exporter gets
   `dynamodb:UpdateItem` on the control table if it does not have it.

**Alternative:** let each batch call `acquire` with a self-matching condition. Rejected: it reopens
the exact lost update that `lease.py` forbids. **Alternative:** no claim, trust `MaxConcurrency: 1`.
Rejected: a batch task that fails with `Lambda.ClientExecutionTimeoutException` can leave its Lambda
running while the Map starts the next batch (the D-34 case); 2 writers then share 1 sync state.
**Why the claim wins:** 2 extra writes per batch (about 4,400 per month), and it keeps F4's rule:
ownership is proven by a conditional write in the writing process, just before the first write.

## 7.2 Release and commit honour the claim

`release` and `commit` gain 1 condition: `attribute_not_exists(claimUntil) OR claimUntil <= :now`.

- A release that meets a live claim does nothing and logs `lease for <source> has a live batch
  claim; leaving it to expire`. The 6 h lease then expires on its own. The next scheduled run is
  12 h later, so this costs nothing in normal operation.
- A commit that meets a live claim raises `LeaseLost`; IngestAll takes its failure path. This cannot
  happen in normal operation: every claim ends at most 16 min after its batch starts, and the commit
  comes after a whole ingestion job.

This closes, for every path, the gap v2 closed only for the Parallel catch: "nobody releases while
an exporter may still be writing".

## 7.3 Lease rules table (delta to v2 3.2)

| Path | Who releases | Change from v2 |
|---|---|---|
| Acquire failed or locked | Nobody (not held) or `ReleaseLeaseOnFailure-<s>` | New |
| Some batches failed, others usable | IngestAll (commit with `partial`, or `ReleaseLease` when incomplete) | New |
| Every batch failed | ExportAll `ReleaseLeaseOnFailure-<s>` | Was "export failed" |
| A zombie batch still holds a live claim | Nobody; lease expiry (6 h) | New, safer |

---

# 8. Engine and adapter changes (C7)

All changes keep `common/` free of source names and keep D-96's per-scope checkpoint.

| # | Change | Why | Test (in `ingestion/tests/test_run_budget.py` unless named) |
|---|---|---|---|
| E1 | **Batch scope filter.** The adapter lists only the batch's scopes. Stored keys of other allowlisted scopes count as seen (not Tombstoned). Stored keys of scopes in no allowlist entry are not seen, so the first batch to run Tombstones them; later batches find nothing to do. | A batch must not Tombstone another batch's documents; a removed project must still be Tombstoned (ADR-0010). | `test_project_isolation.py`: 2 batches, a removed project, no cross-batch Tombstone. |
| E2 | **A time check before each document,** not only before each scope. When `remaining < reserve`, the rest of the scope stays pending; the checkpoint writes what was fetched and keeps the scope's old cursor. | Today a scope larger than 1 invocation never finishes (2.3). The next run skips what was stored: Confluence compares versions; a GitLab tree walk compares blob ids. | A 3,000-page fake space finishes in 4 invocations. |
| E3 | **Listing reserve.** A batch that starts with less than `LIST_RESERVE` (300 s) before its deadline returns `notReached` at once; the engine also checks the budget once after `list_changes`. | The listing has no internal time check. | A batch at deadline - 200 s returns `notReached` and writes nothing. |
| E4 | **Deadline.** `remaining = min(Lambda remaining, deadline - now)`. | The export stage must end on time for the lease proof (9.4). | Fake clock. |
| E5 | **Compare-size cap.** A GitLab compare that lists more than `COMPARE_MAX_PATHS` (500) changed paths walks the tree instead. | A compare has no blob ids, so a resumed scope would re-read every changed file each run and never finish. A walk compares blob ids and converges. | `test_change_only_sync.py`. |
| E6 | **Refuse an open rewrite window in batch mode.** A batch whose state has `rewrite_exact_rows` set raises `RewriteWindowOpen`. | The window is global; a batch checkpoint would close it after 1 batch. Only a legacy v2 manifest opens it (`manifest.py`), and a fresh deploy starts closed. Dev closes it with 1 complete run on today's machine before 69e. | `test_engine.py`. |
| E7 | **1 log line per scope:** `RAG_INGEST_SCOPE_DONE {source, scope, ms, calls, fetched, written}`. | The measured per-scope time that sizes the batches (checklist 1). About 1,087 lines per run. | Log capture. |
| E8 | **A request pacer** in `common/http.py`: a token bucket per invocation, from env `REQUESTS_PER_MINUTE` (set per source from deployment context). | Checklist 2. 1 batch at a time means 1 bucket per source is the whole account's rate. | A fake clock asserts at most N requests per minute. |

The engine's other rules do not change: SHA-gated writes (I1), Tombstones, exact rows, quarantine,
stale scopes, fail closed when every scope of the batch is stale (the batch fails), cursors per
scope.

Memory: the Confluence sync state grows to about 10 MB at 50,800 pages (about 200 bytes per entry).
Each batch reads and decodes it once, and writes it after each changed scope. Python holds it in
about 100 MB, inside 512 MB `[VERIFY]` at company size; raise the memory to 1,024 MB if a decode
takes more than 2 s.

---

# 9. Outcomes, the IngestAll stage and the timing

## 9.1 Outcome rules per source (`summarise`)

| Batch results | Source outcome | Watermark | Mirrors |
|---|---|---|---|
| Every batch `complete` | `ok`; `partial` if any stale scope or quarantine | moves | today |
| Some batches `failed`, the rest `complete` | `ok`, `partial: true`; the failed batches' scope count adds to `stale` | moves, marked partial | D-74: a scope that could not be read keeps its documents and the run completes |
| Any batch `incomplete` (time budget) or `notReached` (deadline) | `incomplete` | withheld; the documents written are still indexed | D-96 |
| Every batch `failed` | `failed` | withheld; the lease is released | D-74 "fail closed when every scope is stale" |

The export summary sums the batch counters, sets `snapshotCapturedAt` to the acquire time (earlier
than any batch listing, so the watermark age is never understated), and adds `failedBatches`,
`batchesNotReached` and `scopesNotReached`. A failed batch never stops the next batch (the Map
catches each iteration) or the other source (the branch never fails the Parallel state). A rerun
resumes: finished scopes keep their cursors; unreached batches start next run.

## 9.2 IngestAll per-source time slice (Codex M1)

v2's worst case per source was 151 min, and 2 of them did not fit 180 min (Codex M1). v3 fixes a
slice per source and proves that every source reaches `StopIngestionJob` and its release before the
machine timeout.

| Part, per source | Bound | Constant |
|---|---|---|
| Slot checks | 15 x (60 s wait + about 5 s of calls) = 16.3 min | `KB_SLOT_MAX_CHECKS = 15` (was 30) |
| Busy or quota retry | 30 + 60 + 120 + 240 + 480 s = 15.5 min | `KB_BUSY_RETRY`: 30 s, backoff 2, 5 attempts (was 60 s: 31 min) |
| Start throttle retry | 10 + 20 + 40 s = 1.2 min | `START_JOB_THROTTLE_RETRY` (unchanged) |
| Job polls | 70 x 62 s = 72.3 min | `JOB_POLL_MAX_CHECKS = 70` (was 90) |
| Tail: stop, email, release, with their retries | 4 min | - |
| **Slice** | **109.3 min** | `INGEST_SLICE` |

`INGEST_ALL_TIMEOUT = N_sources x INGEST_SLICE + 10 min (fixed states) = 2 x 109.3 + 10 = 228.6 min`,
set to **240 min** (11.4 min spare). A fitness test computes this sum from the constants and the
configured source count. A simulator case runs source 1 at every bound and source 2 at every bound
with a virtual clock (each Wait adds its seconds; each retry adds its maximum), and asserts that
source 2 reaches `StopIngestionJob`, `NotifyFailure` and `ReleaseLeaseOnFailure` before 240 min.

Why 15 slot checks are enough: IngestAll runs our own jobs 1 at a time, so the slot is only held by
a foreign job (a console sync, or the IngestAll of an overlapping manual run). Waiting 15 min and
then failing that source for 1 run, with an email, is the same rule as v2 with a shorter wait.

Consequence for a 3rd source: the slice shrinks to (230 / 3) - 37 min = 39.7 min of polls, or the
lease grows. A fitness test requires at least 30 min of polls per source; a 3rd source is an owner
decision (lease, or fewer polls). Bedrock allows at most 5 data sources per KB (section 3.1).

**Does a first full job fit 70 polls?** The export deadline bounds what 1 run writes, so it bounds
the job: at most 60 min x 116 GitLab documents per min = about 7,000 documents (28,000 chunks), and
60 min x 152 Confluence pages per min = about 9,100 pages (27,000 chunks). To finish in 72 min, a
job must index about 400 chunks per minute. AWS publishes no job throughput `[VERIFY]`. If the live
proof measures less, lower `EXPORT_DEADLINE` during the first index (it is 1 constant), or confirm
that a stopped job keeps what it indexed `[VERIFY]` (then a stopped first job still makes progress).

## 9.3 IngestAll reads its own authority fields (Codex M2)

- The input document drops `dataSourceId` and `exportFunctionArn`. An entry is
  `{source, outcome, export}` for a usable source and `{source, outcome}` otherwise.
- New first state `LoadConfig` (Pass): `Result` = the synth-time array
  `[{source, dataSourceId, exportFunctionArn}, ...]` in configured order; `ResultPath: $.config`.
- `IngestSources.ItemSelector` adds `"config.$": "States.ArrayGetItem($.config, $$.Map.Item.Index)"`
  `[VERIFY with TestState]`. Every settle task uses `$.config.exportFunctionArn`; every Bedrock task
  uses `$.config.dataSourceId`.
- `InputValid?` keeps the version, length and source-name-per-index checks, and now refuses any entry
  that carries `exportFunctionArn` or `dataSourceId` (a hint of an old or forged document).
- Result: a hand-made input cannot point a commit or release at another Lambda, so the M2 lease
  stranding cannot happen. v2's reason for rejecting this (Arch J1: 1 more state and 1 more
  `[VERIFY]`) is now outweighed by M2.

## 9.4 Timing and the lease, re-derived

```
EXPORT_DEADLINE    = 60 min   (no batch starts new work after acquire + 60 min)
EXPORT_ALL_TIMEOUT = 90 min   = acquire 2 + deadline 60 + last batch overrun 10 + tail 10, plus 8 spare
INGEST_ALL_TIMEOUT = 240 min  (9.2)
LEASE_MARGIN       = 30 min   (>= 15 min: a Lambda invoked just before a timeout)
SOURCE_LEASE       = 90 + 240 + 30 = 360 min = 6 h   (SOURCE_LEASE_SECONDS = 21600)
FRESHNESS_ALARM_WINDOW_HOURS = schedule gap 12 + lease 6 + margin 2 = 20 h (was 18 h)
```

Proof that no step acts on an expired lease (extends v2 3.3):

1. `t_acquire >= t_ExportAll_start`.
2. `t_IngestAll_start <= t_ExportAll_start + 90 min`.
3. `t_IngestAll_end <= t_IngestAll_start + 240 min`.
4. So `t_IngestAll_end <= t_acquire + 330 min`, 30 min before the lease expires.
5. Every batch claim ends by `claimUntil <= t_batch_start + 16 min`, and every batch starts before
   ExportAll ends, so every claim ends before the lease expires.

The "last batch overrun" (10 min): a batch starts no listing within 300 s of the deadline (E3) and
checks the time before each document (E2), so it normally ends within seconds of the deadline. The
10 min cover the worst case: a document read that hangs for 4 HTTP attempts of 30 s plus retry
waits, then the checkpoint.

Cadence still holds: gap 12 h > lease 6 h (`sync-cadence.fitness.test.ts`); the lease is 24 times
the 15-min exporter timeout (`stack-ownership.fitness.test.ts` asks for 10). `indexWarnAfterHours`
(48 h) does not move. v2 Part 5 question 3 already named this 6 h set as the fallback.

**Alternative:** keep 4 h by giving ExportAll 30 min and IngestAll 3 h. Rejected: 30 min leaves a
GitLab steady state paced for the Free plan (25.8 min) no room, and 3 h cannot hold 2 slices with a
first-index job (Codex M1). **Alternative:** 8 h with a 2 h deadline. Rejected: the freshness alarm
would wait 22 h, and the first index gains only 2 runs.

---

# 10. The 10 checklist items

## Item 1. Fan-out on both sources, batch size from measured time

- Both sources fan out (V1). GitLab: 24 batches of 40 projects. Confluence: 13 batches of 10 spaces.
- **Rule:** a batch's worst listing must use at most 25 % of 1 invocation, and its steady state at
  most 10 %. Usable time per invocation: 900 - 90 = 810 s.
  - `B <= 0.25 x 810 / (listing time per scope, p95)` and `B <= 0.10 x 810 / (steady time per scope, p95)`.
- GitLab: listing p95 with a 20-page tree (A3 times 7) = 22 x 0.3 = 6.6 s -> `B <= 30.7`; with the
  assumed t = 3: 1.5 s -> `B <= 135`. Steady 0.6 s -> `B <= 135`. **Chosen 40**: the p95 listing
  is 40 x 6.6 = 264 s (33 %, just over the target, accepted because only first runs list trees),
  the typical listing 60 s, steady 24 s.
- Confluence: listing p95 for a 5,000-page space = 22 x 0.35 = 7.7 s -> `B <= 26`. Steady 1.8 s ->
  `B <= 45`. **Chosen 10**: listing 77 s worst, steady 18 s.
- A first-run batch may still need more than 1 invocation (10 spaces x 158 s = 26 min). E2 makes
  that safe: the batch stops at its budget and resumes next run, and the run's total throughput does
  not change, because the next batch uses the remaining time.
- **Measured, not assumed:** E7 logs every scope's duration. The live proof (item 10) records p50
  and p95 and resets both sizes with this rule before production. Batch size is 1 constant per
  source in `sync-timing.ts`.

## Item 2. Concurrency limited by the source APIs

| Limit | Value | v3 load | Room |
|---|---|---|---|
| GitLab user, today | 2,000 per min | at most 1 request in flight; 1 / 0.3 s = 200 per min | 10 times |
| GitLab `GET /projects/:id` | 400 per min | at most 1 per 2 calls: 100 per min | 4 times |
| GitLab repository files | 500 per min per IP and file path | 1 read per path per run | large |
| GitLab proposed Premium | 1,250 per min, 15,000 per hour | steady 2,064 calls per run; first index 14,400 calls (about 1 h at 200 per min) | fits, hourly cap close on the first index |
| GitLab proposed Free | 100 per min, 5,000 per hour | pacer at 80 per min: steady 25.8 min; first index 14,400 / 4,800 per run = 3 runs plus 1 | fits the 60 min deadline |
| Confluence, API token | burst limits, unpublished | at most 1 in flight; about 170 per min | `[VERIFY]`; pacer default 300 per min |
| Bedrock `StartIngestionJob` | 0.1 per second | 2 per run | large |
| Step Functions `StartExecution`, transitions | 300 per s refill; 5,000 per s | 1 start and about 300 transitions per run | large |
| Lambda concurrency | 1,000 | 2 | large |

- **Pacer** (E8): `gitlabRequestsPerMinute` and `confluenceRequestsPerMinute` in the deployment
  context, default 600 and 300, written into each exporter's env as `REQUESTS_PER_MINUTE`. A Free-plan
  identity sets 80. Because batches of 1 source never overlap (V3, 7.1), the pacer of 1 invocation is
  the pacer of the whole source.
- **429 handling:** unchanged `common/retry.py`: `Retry-After` honoured (capped at 60 s), full
  jitter otherwise, at most 4 attempts per call, 180 s of waits per invocation. Fan-out gives each
  invocation its own 180 s, so 1 rate-limit storm costs 1 batch (its scopes go stale, the source goes
  `partial`), not the run.

## Item 3. One run, one lease per source, failures per batch

- 1 lease per source, taken once by `Acquire-<s>` for the ExportAll execution name (7.1).
- Each batch proves ownership with the batch claim; only 1 batch per source writes at a time (7.1).
- A failed batch ends in `BatchFailed`; the Map continues; the source becomes `partial` (9.1).
- A source never blocks the other: each branch ends in a Pass (v2 D2).
- Every batch failed: the source is `failed`, released by ExportAll (7.3).

## Item 4. Checkpoints per batch; a rerun resumes

- Inside a batch, D-96's per-scope checkpoint stays: each finished scope saves its entries and its
  cursor in the source's sync state before the next scope starts.
- E2 adds a checkpoint when the time runs out inside a scope; the fetched documents are kept, the
  scope's cursor is not.
- A rerun resumes: a finished GitLab project costs 2 calls (cursor match); a finished Confluence
  space costs its listing and no reads (version match); a half-finished scope re-reads only what
  differs from the stored entries (blob id or version, E5 for large compares); an unreached batch
  starts fresh.
- Nothing is per batch on disk, so batch sizes and membership can change between runs without a
  migration (V4).

## Item 5. The Knowledge Base side at scale

| Question | Number | Source |
|---|---|---|
| Ingestion jobs at once | 1 per KB, 1 per data source, 5 per account, none adjustable: IngestAll stays serial | Bedrock quotas page |
| Files per job | at most 5,000,000 added and 5,000,000 deleted; the full corpus is about 60,400 documents plus 60,400 sidecars | same |
| Job size | 100 GB; the corpus is about 0.4 GB (60,400 x 6 KB) | same |
| File size | 50 MB; the engine quarantines documents over 1 MB | same; `engine.py` |
| Data sources per KB | 5; IngestAll's slice math must hold for the configured count (9.2) | same |
| Vectors | about 38,400 (GitLab: 9,600 x 4 chunks) + 152,400 (Confluence: 50,800 x 3 chunks) = 190,800; the limit is 2 billion per index | S3 Vectors limits; chunking 512 tokens, 20 % overlap, A8 |
| Insert rate | 2,500 vectors per second per index: the full corpus in 77 s; never the bottleneck | S3 Vectors limits |
| Metadata cap | the KB on S3 Vectors caps custom metadata at 1 KB and 35 keys (D-25, D-44); the engine enforces 921 B and 30 keys per sidecar before any write; the cap is per vector, so corpus size does not change it | `engine.py`; S3 Vectors limits (2 KB filterable, 50 keys raw) |
| Job duration | not published by AWS `[VERIFY]`; a steady job still scans every document (`numberOfDocumentsScanned` includes unchanged ones), so its duration grows with the corpus | IngestionJobStatistics |
| First full job | bounded by 1 run's writes: about 28,000 chunks per source per run (9.2) | derived |
| Lease | re-derived: 6 h (9.4) | derived |

## Item 6. Cost at 960 projects and 127 spaces

See section 11. Summary: the first full index costs about **$3.50**; the change-only steady state
costs about **$4.80 per month**. The largest steady item is the Knowledge Base's own scan of the S3
prefix on every job `[VERIFY]`, not Step Functions or Lambda.

## Item 7. Execution history (25,000 events)

| Machine | Events per run | Basis |
|---|---|---|
| ExportAll | about 800 | 12 per batch x 37 + about 40 per source + about 150 fixed; a `BatchClaimBusy` retry adds about 3 |
| IngestAll, 2 sources at every bound | about 2,000 | per source: 15 slot checks x 20 (10 + 5 per data source x 2) + 70 polls x 9 + about 45 for retries and tail = 975 |
| IngestAll, 5 sources and 5 data sources at every bound | about 6,000 | slot check 35 events x 15 + polls 630 + tail |

Inline Map is safe with a 30-times margin; Distributed Map is not needed to stay under the limit
(V2). A fitness test computes both rows from the configured counts (Codex L2).

## Item 8. Observability per batch

- **Alarms fire once per fault.** No new alarm (the total stays 30, v2 5.1). A CloudWatch alarm
  notifies on a state change, so 24 failing batches (for example a revoked token) raise
  `IngestionExportErrorsAlarm` once, not 24 times. The `BudgetStops-<source>`, `StaleProjects-<source>`
  and quarantine alarms behave the same way.
- **No email per batch.** The Map has no SNS task. Each source sends at most 1 email per run:
  conflict, export failed (every batch failed), or, from IngestAll, incomplete or indexing failed.
- **Run summary** (`summarise`), 1 per source per run:
  `{batches: {total, done, incomplete, failed, notReached}, scopes: {total, read, stale, inFailedBatches, notReached}, documents: {written, tombstoned, quarantined, unread}, failedBatchIndexes: [...at most 50], exportMinutes}`.
  It goes to 1 log line `RAG_INGEST_RUN_SUMMARY`, into the input document (`export.runSummary`),
  and into the source record: the commit writes it as `lastRun` on `source#<source>`; the release
  writes `lastRun` with 1 `UpdateItem` on the condition `attribute_exists(pk)`, so it never creates
  a watermark item. `contracts/source-record.contract.json` gains the optional `lastRun` map
  `[VERIFY]` that `dynamo-freshness-gate.ts` ignores it.
- **Per scope:** E7's `RAG_INGEST_SCOPE_DONE` line, for sizing and for finding a slow project.
- **Expected during the first index:** `BudgetStops-<source>` and the freshness alarm stay in ALARM
  for up to 6 runs, and `/query` reports Confluence as stale. The runbook says so (section 15).

## Item 9. The allowlist as a bundled file

| Measure | Value |
|---|---|
| GitLab file | about 47 KB for 960 paths (about 49 bytes each, from the handoff) |
| Confluence file | about 1.3 KB for 127 keys |
| Package limit | 50 MB zipped, 250 MB unzipped: room for about 5 million paths |
| Real limits first | the 256 KiB state payload (about 3,000 batch items of 80 bytes); history (about 1,600 batches per run, V2); time (steady state within the 60 min deadline: about 5,000 GitLab projects at 0.6 s each) |
| To change the list | edit the file (or `deployment/production.json` if the construct writes the file), then deploy `RagIngestionStack` through CI. The update changes only the Lambda code; the state machine definition does not change. Use the deploy window (v2 7.3). A run that crosses the deploy fails its later batches with `AllowlistMismatch`, and the source goes `partial`. |
| Env vars removed | `ALLOWED_PROJECTS`, `CONFLUENCE_SPACES`; `config.py` reads the file; an empty file stays a hard error (ADR-0010) |

## Item 10. A live proof

Section 15.

---

# 11. Cost

Prices: US East figures from the pages in section 3.1 (Ireland prices `[VERIFY]`). Volumes: section
3.2. No Bedrock charge applies to ingestion into a customer-managed vector store beyond the
embedding tokens (the Bedrock pricing page lists none `[VERIFY]`).

## 11.1 First full index (spread over about 6 runs)

| Item | Calculation | Cost |
|---|---|---|
| Embedding (Titan V2) | 190,800 chunks x 512 tokens = 97.7 M tokens x $0.00002 per 1,000 | $1.95 |
| S3 requests (bodies, sidecars, state) | (9,600 + 50,800) x 2 + about 1,100 state PUTs = 122,000 x $0.005 per 1,000 `[VERIFY]` | $0.61 |
| S3 Vectors PUT | 190,800 x about 7 KB (4 KB vector + chunk text + metadata) = 1.34 GB x $0.20 | $0.27 |
| Lambda | (83 + 334) min + batch starts = about 26,000 s x 0.5 GB = 13,000 GB-s x $0.0000166667 | $0.22 |
| KB scan of S3 per job | about 121,000 objects x $0.0004 per 1,000 x 6 runs `[VERIFY]` that a job reads unchanged objects | $0.30 |
| Step Functions | about 720 transitions per catch-up run x 6 = 4,300 x $0.000025 | $0.11 |
| **Total** | | **about $3.50** |

## 11.2 Steady state, per month (60 runs)

| Item | Calculation | Cost per month |
|---|---|---|
| KB scan of S3 per job | 121,000 objects x $0.0004 per 1,000 x 60 `[VERIFY]` | $2.90 |
| Embedding | about 700 changed documents per day x 3.3 chunks x 512 tokens = 1.18 M tokens per day | $0.71 |
| Lambda | about 1,000 s x 0.5 GB per run x 60 = 30,000 GB-s (inside the 400,000 GB-s free tier if the account has it) | $0.50 |
| Step Functions | about 240 transitions per run x 60 = 14,400, minus 4,000 free | $0.26 |
| S3 requests | about 800 PUTs per run x 60 | $0.24 |
| S3 Vectors | storage 1.34 GB x $0.06 + PUT 0.48 GB x $0.20 | $0.18 |
| CloudWatch Logs | about 1 MB per run | $0.03 `[VERIFY]` |
| DynamoDB (claims, leases) | about 4,500 writes | under $0.01 |
| **Total** | | **about $4.80** |

Inline against Distributed Map: Distributed adds about 37 transitions per run, about $0.06 per month.
Standard against Express children: not relevant, inline Map has no children. Cost decides nothing in
this design; simplicity and the lease proof do.

---

# 12. Codex gates and notes

| Codex item | v2 status | v3 answer | Test |
|---|---|---|---|
| **M1** per-source budget can pass the IngestAll timeout | open | Fixed slice per source; `INGEST_ALL_TIMEOUT >= N x SLICE + 10 min`, 240 >= 228.6 (9.2) | Fitness sum from constants; simulator with a virtual clock, 2 sources at every bound, source 2 reaches `StopIngestionJob` and release before 240 min |
| **M2** a swapped ARN strands the real lease | open | The input carries no ARN or data source id; IngestAll reads them from `LoadConfig`; `InputValid?` refuses a document that carries them (9.3) | Simulator: input with a foreign `exportFunctionArn` -> `InputRejected`; a valid input settles through the configured ARN only |
| **M3** owner relation asserted, not authenticated | open | Structural assertions: `StartIngestAll` `Name.$ == "$$.Execution.Name"`; every IngestAll Map `owner.$`, every `ExportBatches` `owner.$` and every `Acquire` payload owner == `$$.Execution.Name`; IAM test: in the synthesized stack, only the ExportAll role has `states:StartExecution` on IngestAll; the runbook says any wider grant is unsupported | `sync-machines.fitness.test.ts`, `sync-iam.fitness.test.ts` |
| L1 task timeouts | open | Every Lambda task has `TimeoutSeconds` (960 for `ExportBatch`; 120 for `acquire`, `summarise`, settle); the 90 min ExportAll bound is the sum in 9.4 | Synth assertions |
| L2 history budget | open | Computed per machine from configured counts (item 7) | Fitness test |
| L3 states per source | open | 17 per source in ExportAll, generated; structural test counts them | Fitness test |
| L4 helpers | open | Unchanged plan; `sync-steps.ts` gains `exportBatchMap()`; it holds no orchestration policy | Helper unit tests |
| 69d full checkpoint | open | Every ticket, including 69d, runs all 4 green-checkpoint commands | Ticket text |

---

# 13. New failure modes (rows S26 to S37; v2's S1 to S25 stay)

| # | Failure | Blast radius | Detection | Gap |
|---|---|---|---|---|
| S26 | A revoked or expired GitLab token: every batch raises `SourceUnavailable`. | GitLab this run. | `IngestionExportErrorsAlarm` once; 1 `export failed` email; `ExportAllFailedExecutionsAlarm`. | none |
| S27 | 1 batch times out or crashes. | Its scopes this run; source `partial`. | `IngestionExportErrorsAlarm`; run summary `failedBatchIndexes`. | none |
| S28 | A batch task fails with `Lambda.ClientExecutionTimeoutException` while its Lambda still runs. | The next batch waits on `BatchClaimBusy` up to 15.5 min, then runs. | Retry events in the history. | none |
| S29 | The deadline passes with batches left. | Those scopes wait for the next run; source `incomplete`. | Run summary `notReached`; `NotifyIncomplete`. | none (expected during the first index) |
| S30 | A deploy changes the allowlist during a run. | Batches after the deploy fail with `AllowlistMismatch`; source `partial`. | Errors alarm. | process: the deploy window |
| S31 | `summarise` fails after its retries. | The source this run; the lease is released if no claim is live. | `export failed` email. | none |
| S32 | 1 scope is larger than 1 invocation. | That scope needs several runs. | `BudgetStops-<source>`; scope log lines. | none (E2) |
| S33 | A GitLab compare lists more than 500 paths. | The project walks its tree once (more calls). | none needed. | none (E5) |
| S34 | A 429 storm uses up 1 invocation's 180 s retry budget. | That batch's remaining scopes go stale; source `partial`. | `StaleProjects-<source>`. | Low: set the pacer from the plan's limit |
| S35 | A release meets a live batch claim. | The lease expires after 6 h instead of now. | Log line; nothing pages. | none |
| S36 | The Confluence sync state reaches tens of MB. | Slower batch starts; memory. | Lambda `Duration` and `MaxMemoryUsed`. | Low: memory to 1,024 MB if needed |
| S37 | A first full job runs past 70 polls. | `StopIngestionJob`; that source fails this run. | `indexing failed` email with `pollChecks: 70`. | `[VERIFY]` job throughput and whether a stopped job keeps progress; lower `EXPORT_DEADLINE` if needed |

---

# 14. Tests (additions to v2 section 8)

Simulator additions (`tests/support/asl-simulator.ts`): a virtual clock (Wait adds its seconds; a
Retry adds its maximum backoff when the scenario says "fail every attempt"); Map items read from a path (`$.acquire.batches`).

New cases in `tests/fitness/sync-machines.fitness.test.ts`:

| # | Case | Expected |
|---|---|---|
| 21 | 24 GitLab batches all done, 13 Confluence done | both `Ok-*`; 1 IngestAll document; no SNS in any Map |
| 22 | GitLab batch 7 fails, the rest done | `BatchFailed` for 7; batch 8 runs; `summarise` -> `ok` with `partial`; IngestAll commits |
| 23 | Every GitLab batch fails | `NotifyFailure-gitlab` -> `ReleaseLeaseOnFailure-gitlab` -> `Failed-gitlab`; Confluence unaffected |
| 24 | Batch 3 returns `incomplete`, batches 20-23 `notReached` | `Incomplete-gitlab`; IngestAll indexes and releases; no `PublishWatermark@gitlab` |
| 25 | Batch 4 raises `BatchClaimBusy` twice, then succeeds | 2 retries; no `BatchFailed` |
| 26 | `Acquire` returns `sourceLocked` | `NotifyConflict`, `Skipped`; no Map |
| 27 | Malformed batch summary | `BatchFailed`, no `States.Runtime` |
| 28 | M1: both IngestAll sources at every bound | source 2 reaches stop and release before 240 min on the virtual clock |
| 29 | M2: input with `exportFunctionArn` | `InputRejected` |
| 30 | M3 structural | owner and name fields equal `$$.Execution.Name`; 1 role may start IngestAll |
| 31 | History budget | computed events per machine below 20,000 for the configured counts |

Python (`ingestion/tests/`): E1 to E8 as listed in section 8; `test_source_record.py`: `acquire`
returns a deadline; the batch claim (busy, lost, expired, same owner); release and commit refuse with
a live claim; `lastRun` written on commit and release, never creating an item; `summarise` outcome
table (9.1), one test per row; `config.py` reads the allowlist file, slices, refuses a SHA mismatch.

TypeScript: the history-budget test (case 31) reads the allowlist fixture and `BATCH_SIZE` from
`sync-timing.ts` to compute the batch count.

---

# 15. Build plan and live proof

## 15.1 Tickets (changes to v2 Part 3)

| Ticket | Change from v2 | Days |
|---|---|---|
| 69a | Unchanged, plus the virtual clock in the simulator | 1.75 |
| **69g (new, before 69b)** | Engine and adapters: E1 to E8, the allowlist file reader, `acquire` and `summarise` actions, the batch claim, the claim conditions on release and commit, `lastRun`; deployable on today's machine with 1 batch = the whole list (today's behaviour) | 3 |
| 69b | ExportAll with the per-source Map and `Acquire` / `Summarise` | 2 |
| 69c | IngestAll with `LoadConfig`, the slice constants and M1 tests | 2.25 |
| 69d | Unchanged scope, minus the ARN field; full green checkpoint | 0.75 |
| 69e | Wiring, plus the allowlist file in the package, the batch items, env removal, `production.json` docs, `DEPLOYER.md` (list change = redeploy), runbook rows ("First full index", S26 to S37) | 2 |
| 69f | Live proof in dev (15.2) | 1.5 |
| Codex's correction allowance | | 2 |
| **Total** | v2 was about 8 + 2 | **about 15** |

## 15.2 Live proof (checklist item 10)

Dev has a placeholder GitLab token, so dev cannot prove scale on employee content.

1. **Dev, synthetic large list** (needs owner question 4): about 100 public gitlab.com projects
   with a dev token, `GITLAB_BATCH_SIZE = 5` (20 batches), and `EXPORT_DEADLINE = 10 min` so the
   deadline and E2 stops happen on purpose. Prove: overlapping exports; batches in order; 1 forced
   failed batch (1 project path made unreadable) -> `partial`; `notReached` batches resume next run;
   a `BatchClaimBusy` retry (start a batch Lambda by hand with a claim); the commit writes `lastRun`.
2. **Company account, by the deployer, with the real list:** the first runs measure what this
   design assumes: API latency p50 and p95 (A1, A2), per-scope first-run and steady durations (E7),
   429 counts, runs to the first full index, each ingestion job's duration and chunks per minute,
   and whether a stopped job keeps what it indexed. The builder then resets the batch sizes (item 1
   rule) and `EXPORT_DEADLINE` (9.2).
3. Record both in `docs/verification-<date>.md`, in the style of `docs/verification-2026-11-18.md`,
   with execution ARNs and quoted history events, and close the `[VERIFY]` marks.

Runbook row "First full index": expect up to 6 scheduled runs for Confluence; to finish sooner,
start ExportAll by hand after each IngestAll ends (v2 "Re-index now"), about 8 runs in 12 h; expect
`BudgetStops-*` and the freshness alarm in ALARM until the first complete run.

---

# 16. Facts to verify

v2 section 9.5 items 1 to 8 stay open. v3 adds:

1. Latency per API call from Lambda in eu-west-1: gitlab.com 0.3 s, Confluence 0.35 s (A1, A2).
2. Corpus shape: tree pages, Markdown files per project, pages per space, the largest space,
   document sizes and change rates (A3 to A8). The owner or deployer can supply counts (owner
   question 3).
3. Ingestion job throughput (chunks per minute) on a first full job, and a steady job's duration
   over about 121,000 S3 objects.
4. Whether a stopped ingestion job keeps the documents it already indexed.
5. Whether a job reads (GETs) unchanged S3 objects on every run (the largest steady cost item).
6. Atlassian burst limits for API-token traffic (no published number); pacer default 300 per min.
7. The GitLab plan of the company and the date of the proposed Free limits.
8. Ireland prices: Titan V2, Lambda, S3 requests, S3 Vectors, CloudWatch Logs (the pages show US
   East).
9. No Bedrock ingestion charge for a customer-managed vector store beyond embedding tokens.
10. `States.ArrayGetItem($.config, $$.Map.Item.Index)` inside `ItemSelector` (`TestState`).
11. The Step Functions error name for the Python exception `BatchClaimBusy` raised by the Lambda
    (`errorType`), as matched by a Retry.
12. A Lambda task with `TimeoutSeconds: 960` reports the function's own timeout error, not
    `States.Timeout`, when the function hits 900 s.
13. CDK local asset bundling (a copy plus 1 written file) agrees with ADR-0014, or the file is
    committed.
14. `dynamo-freshness-gate.ts` ignores the new `lastRun` attribute.
15. A 10 MB sync state decodes within 2 s at 512 MB.

---

# 17. Open questions for the owner

1. **Serial batches per source?** Recommendation: yes. The first Confluence index takes about 6
   scheduled runs (3 days), or about 12 h with manual runs back to back. Parallel batches would cut
   that to 1 to 2 runs but need a new sync-state model and about 4 more build days (V3).
2. **Lease 6 h** (ExportAll 90 min, IngestAll 4 h, margin 30 min; freshness alarm after 20 h, was
   18 h)? Recommendation: yes. It replaces v2 question 3's "4 h now". 4 h cannot hold 2 sources'
   first-index jobs and a paced GitLab steady state (9.4).
3. **Corpus numbers and GitLab plan:** can the deployer supply Markdown files per project, pages per
   space, the largest space, and the GitLab plan (Free, Premium, Ultimate)? They set the batch sizes,
   the pacer and the first-index estimate before the live proof.
4. **Dev load test:** may dev index about 100 public gitlab.com projects (not employee content,
   deleted after the proof) to prove batching, or does the proof run only in the company account by
   the deployer? Recommendation: both; dev proves the mechanics, the company account the timings.
5. **Confluence spaces in the bundled file too?** Recommendation: yes: 1 mechanism for both sources,
   and the batches must read the same list as the Lambda.
6. **Where the real lists live** (from the handoff): in this GitHub repo, or only in the company
   GitLab clone? This decides whether the allowlist file is committed or written at synth from
   `deployment/production.json`.
7. **`lastRun` in the source record?** It changes `contracts/source-record.contract.json` and lets
   an operator read the last run's summary in 1 `GetItem`. Recommendation: yes.
8. v2's 4 questions are still open: all-skipped succeeds (yes), a partial export failure fails
   ExportAll (yes), the lease (now question 2), and build order. For build order, v3 recommends 69a
   and 69g now (69g is deployable with 1 batch, today's behaviour), and 69b onward after the
   deployer's first real sync or the owner's answer to question 3.
