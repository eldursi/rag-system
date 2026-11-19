# Design 69 v4: Shape C at company scale (960 GitLab projects, 127 Confluence spaces)

Status: draft v4 for Codex and the owner (2026-11-19). Not built. This document changes no code.
It is a complete design. It replaces v3 (`design-69-sync-shape-c-v3.md`) and v2
(`design-69-sync-shape-c-v2.md`). You do not need to read v2 or v3 to build from it. Where this
document repeats a v2 rule, it says so, so a reviewer can trace it.

Inputs:

- Codex's review of v3 (reject):
  `/Users/hibaeldursi/Library/Mobile Documents/com~apple~CloudDocs/Desktop/Work/AI Projects/rag-system/.claude/reports/codex-design-69-v3-review-2026-11-19.md`
  ("Codex v3": B1, H1-H3, M1-M4, L1-L3).
- Codex's review of v2 (approve with changes):
  `/Users/hibaeldursi/Library/Mobile Documents/com~apple~CloudDocs/Desktop/Work/AI Projects/rag-system/.claude/reports/codex-design-69-review-2026-11-18.md`
  ("Codex v2": M1-M3, L1-L4).
- The ticket: `issues/69-sync-parallel-exports-serial-ingestion.md`.
- Today's code, read on 2026-11-19: `ingestion/common/engine.py` (`run_sync`, lines 476-513),
  `ingestion/common/handler.py` (`run_export`), `ingestion/common/lease.py`,
  `ingestion/common/allowlist.py` (D-121), `ingestion/gitlab_export/adapter.py` (`list_changes`),
  `infra/constructs/python-export-lambda.ts`, `infra/constructs/sync-workflow-construct.ts`,
  `deployment/production.json`, and `node_modules/aws-cdk-lib` 2.277.0 in the main checkout.
- AWS pages read on 2026-11-19. Section 3 lists each URL with the fact it supports.

`[VERIFY]` marks a fact that no primary source or live run confirms. Section 22 lists them all.

How to read this document:

1. Section 1: every Codex finding and where v4 closes it.
2. Section 2: what happens today, and what cures the GitLab failure loop (H2).
3. Section 3: facts and assumptions.
4. Sections 4 to 6: the shape and every state of both machines (B1, M3).
5. Sections 7 to 11: the decisions, invoke authority (H1), the lease, the exporter, the outcomes.
6. Section 12: timing from 1 constants object (M1, L1).
7. Sections 13 to 15: checklist, counts and cost (M2), observability (L3).
8. Sections 16 to 18: IAM, failure modes, tests.
9. Sections 19 to 21: build order (H2), live proof and gates (M4), migration and rollback.
10. Sections 22 to 24: `[VERIFY]` list, owner questions, alternatives rejected.

## Terms

- **State machine** (or **machine**): a workflow in AWS Step Functions. It is a list of named
  steps, called **states**. 1 run is an **execution**, with a unique **execution name** and an
  **execution history** (the list of events in the console).
- **ASL**: Amazon States Language, the JSON that defines a machine. CDK writes it for us.
- **Parallel state**: runs 2 or more branches at the same time and waits for all of them.
- **Map state**: runs the same steps once per item of an array. Each run is an **iteration**.
  "Inline" means the iterations live in the parent's history. `MaxConcurrency: 1` runs them 1 at a
  time, in array order.
- **Choice state**: picks the next state from the data, like an `if`. **Pass state**: writes data
  and calls nothing.
- **`IsPresent`**: a Choice test that asks "does this field exist?". A comparison on a missing
  field raises `States.Runtime`. No `Catch` can take `States.Runtime`; the execution dies.
- **Retrier**: 1 entry of a state's `Retry` list. `MaxAttempts` is the number of **retries**, not
  of attempts (section 3.1, fact F10). A retrier with `MaxAttempts: 3` allows 4 attempts and 3 waits.
- **Source Lease** ("lease"): the item `lock#<source>` in the freshness table. Its holder alone may
  write that source's documents (D-28). Only the exporter Lambda writes it (D-70).
- **Source Watermark** ("watermark"): the item `source#<source>`. `/query` reads it to judge
  staleness (D-75).
- **Scope**: 1 GitLab project or 1 Confluence space. The engine saves its state per scope (D-96).
- **Allowlist file**: the JSON file of approved scopes in the exporter's package (D-121, built).
- **Batch**: a fixed slice of the sorted allowlist, for example projects 31 to 60. 1 exporter
  invocation exports 1 batch.
- **Batch claim**: 2 attributes on the lease item that say "batch k of run R writes now, until time
  T". Only 1 batch of a source can hold it.
- **Export deadline**: the time after which no batch of this run starts. `Acquire` computes it.
- **Alias**: a named pointer to a published version of a Lambda function. 1 function can have
  several aliases. Each alias has its own ARN and its own resource policy.
- **Resource policy**: a permissions document attached to a Lambda function or alias. It says who
  may call it. It can deny, not only allow (fact F14).
- **Run summary**: a small JSON record per source and run (section 15.3).
- **Tail**: the states after the last wait of a source: stop the job, email, commit or release.
- **Gate**: a condition that blocks a deploy until evidence exists (section 20).

---

# 1. Changes from v3

## 1.1 Every Codex v3 finding

| Codex v3 | Finding, short | v4 fix | Section |
|---|---|---|---|
| **B1** | A malformed but successful batch result reached `BatchFailed`, which read `$.error.Error`, a path that exists only after a Catch: `States.Runtime` kills the Map. | 2 separate paths. The Choice default goes to `BatchMalformed-<s>`, a Pass that writes the literal error `MalformedBatchSummary` and reads only `$.index`. `BatchFailed-<s>` is reached only from the Catch, through `CaughtErrorNamed?-<s>`, which guards `$.error.Error`. The index comes from `$$.Map.Item.Index`, which always exists. | 5.3, 5.4 |
| **H1** | Any caller that can invoke the exporter and knows an execution name can claim a batch or release a lease. | Each exporter gets 3 aliases: `export` (acquire, exportBatch, summarise), `release`, `commit`. 4 native `AWS::Lambda::ResourcePolicy` resources deny every principal except the named machine role(s) on each alias, and deny everyone on the unqualified function. The code refuses an action that arrived through the wrong alias. The legacy direct-export path and the disabled `NightlySchedule` rule are removed. IAM synth assertions pin the whole matrix. | 8, 16, 18.5 |
| **H2** | An engine-only change cannot stop the GitLab listing loop. | The build order says so in plain words. The cure is batch-scoped invocation through the Map. It ships first, in 69c, on today's machine, before the 2-machine split. 69b is labelled "not a cure for GitLab". | 2.4, 19 |
| **H3** | Batch size 40 breaks the design's own 25 % rule (max 30.7). | GitLab starts at **30** (32 batches). 40 needs a measured p95 listing time of at most 5.06 s per project. A fitness test ties the size to the recorded measurement. | 13 item 1, 18.4 |
| **M1** | The 4-minute tail had no timeout or retry derivation; the Bedrock stop task had no timeout. | Every task has `TimeoutSeconds` and a named retrier in 1 object, `SYNC_TIMING`. A function computes each task's worst time. The tail is now derived: 472 s, from the commit path, not 4 min. `INGEST_SLICE` = 6,832 s. The poll and slot loops no longer retry inside a check; a throttle counts as a check. | 12 |
| **M2** | The history table (800) and the cost table (240) disagreed. | 1 path-walk function gives both `transitionsOf(path)` (what AWS bills) and `historyEventsOf(path)` (what the 25,000 limit counts). They were different units; v3 did not say so and left IngestAll out of the cost. Corrected Step Functions cost: $0.62 a month; total about $5.20. | 14 |
| **M3** | No proved outer failure path; the Parallel catch released nothing. | Every Map path ends in a Pass (structural test). The Map has its own Catch to the branch failure path. The Parallel catch now runs the release chain, then `NotifyExportsAborted`, then `ExportsAborted`. Release is safe there because it refuses while any batch claim is live. | 5.2, 9.2, 18.3 |
| **M4** | Checklist results are estimates. | Production wiring of the batched sync is blocked by gate G1 until the dev proof records p50 and p95 scope times, 429 counts, batch and job durations and a forced failed batch. The gate is a blocking rule in `pnpm run deploy:review`. Shape C cutover is blocked by gate G2. | 20 |
| **L1** | Retry wording ambiguous. | `MaxAttempts` is "retries" per the AWS page (F10). Every retrier states retries, attempts and the exact maximum wait. The timing is generated from the object. Note: v3's 5 waits for `MaxAttempts: 5` was correct under AWS semantics; the wording was the problem. | 3.1, 12.2 |
| **L2** | Inline Map is right. Add the history test. | Kept. The history test uses `historyEventsOf` on the worst simulated run. | 7 V2, 14.2 |
| **L3** | A list change is a deploy event; report package SHA, batch count and size. | The run summary carries `packageSha256`, `functionVersion`, `allowlistSha256`, `batchSize`, `batchCount` and `deployCrossedRun`. | 15.3 |

## 1.2 Codex v2 gates, re-checked

| Codex v2 | v4 status | Section |
|---|---|---|
| M1 per-source stop and release before the IngestAll timeout | Closed with derived bounds: 2 x 6,832 + 60 = 13,724 s against 14,400 s. | 12.4 |
| M2 swapped ARN strands a lease | Closed: authority fields leave the input; `LoadConfig` supplies them; the settle tasks call alias ARNs from config. | 6.2 |
| M3 owner asserted, not authenticated | Closed: H1 (aliases plus deny policies) plus the v3 structural owner assertions and the StartExecution restriction. | 8, 18.3 |
| L1 task timeouts | Closed: every task, both machines. | 12.3 |
| L2 history budget | Closed: section 14.2. | 14.2 |
| L3 states per source | 23 per source in ExportAll, generated; a structural test counts them. | 5.5 |
| L4 helpers | `sync-steps.ts` holds builders only; timing lives in `sync-timing.ts`. | 12.1 |
| 69d full checkpoint | Every ticket runs all 4 green-checkpoint commands. | 19 |

## 1.3 Other changes from v3, each with its reason

| # | Change | Why |
|---|---|---|
| X1 | `EXPORT_DEADLINE` 60 -> **45 min**. | With every tail bounded, a 60 min deadline needs a 93 min ExportAll; 45 min keeps ExportAll at 90 min and the lease at 6 h (12.5). It also lets the interim machine hold 2 serial exports (12.6). Cost: Confluence first index 8 runs, not 6. |
| X2 | `DeadlinePassed?-<s>` Choice in the Map: batches after the deadline skip without a Lambda call. | Makes the ExportAll bound exact: after the deadline, the Map costs 3 transitions per item, not 1 invocation (12.5). |
| X3 | `BatchClaimBusy` is handled inside the Lambda (wait up to 300 s), not by a Step Functions retrier. | One `TimeoutSeconds` (960 s) then bounds the whole batch. A Step Functions retrier would multiply it by the attempt count (12.3). |
| X4 | `Acquire` is idempotent for its own owner and returns the stored deadline. | Lets `Acquire` retry Lambda service errors safely. Writers are still serialised by the batch claim (9.1). |
| X5 | IngestAll: `ListIngestionJobs` and `GetIngestionJob` have no retrier; a throttled poll counts as a poll. New Choice `PollBudgetLeft?`. | A retrier inside a counted loop makes the loop's worst time grow with the retry count. Counting the throttle as a poll keeps 1 bound per check (12.4). |
| X6 | `LAMBDA_SERVICE_RETRY` 6 -> 3 retries. | 6 retries with a 30 s timeout cost up to 546 s per settle task; 3 retries cost 134 s (12.3). Release and commit are idempotent, so fewer retries only means an earlier failure path. |
| X7 | The allowlist file questions (v3 owner questions 5 and 6) are closed. | D-121 shipped both files, written at synth from `deployment/production.json` (`python-export-lambda.ts` `stageAsset`). |
| X8 | The interim shape: today's machine gets the batch Map first (69c). | H2: the cure must ship first. |

---

# 2. What happens today, and what cures it

The numbers use the assumptions of section 3.2.

## 2.1 GitLab, first run: a failure loop (Codex verified the mechanism)

1. `run_sync` reads the state, then calls `adapter.list_changes(prior)` over **every** allowlisted
   project (`engine.py` lines 492-494).
2. Only then does the scope loop start. It checks the time before each scope (lines 503-509).
3. `list_changes` (`gitlab_export/adapter.py` lines 43-80) returns 1 complete `Changes` value. It
   has no time check and saves nothing.

| Quantity | Value |
|---|---|
| Listing calls on a first run | 960 x (2 + t) = 960 x 5 = 4,800 (t = 3 tree pages) |
| Listing time at 0.3 s per call | 1,440 s |
| Time 1 invocation can use | 900 s - 90 s reserve = 810 s |
| Break-even latency | 810 / 4,800 = 0.17 s per call |

Unless gitlab.com answers in under 0.17 s on average `[VERIFY]`, the Lambda times out inside
`list_changes`. Nothing is saved. The next run repeats the same listing and fails the same way.
**GitLab is never indexed.**

## 2.2 Confluence: slow catch-up, plus a loop for large spaces

The listing costs about 178 s for 127 spaces, which leaves about 632 s for reads per run. A space
whose unread pages need more than about 632 s (about 1,600 pages `[VERIFY]`) starts, times out
mid-scope, and never checkpoints. Every later run fails on it.

## 2.3 Steady state

960 unchanged projects need about 2,064 calls, about 10.6 min. That fits 13.5 min today. It does
not fit under the proposed GitLab Free limit (100 per minute): it would need at least 20.6 min.

## 2.4 What cures what (Codex v3 H2)

| Change | Cures the GitLab listing loop? | Cures the Confluence large-space loop? |
|---|---|---|
| Engine per-document time check (E2, ticket 69b) | **No.** The check runs after the listing; the listing itself is uninterruptible. | Yes. |
| Listing reserve (E3, 69b) | **No.** It checks before or after the listing, never inside. | No. |
| **Batch-scoped invocation through a Map (69c)** | **Yes.** Each invocation lists 30 projects (about 45 s on a first run at p50; 198 s at the p95 assumption). | Yes, with E2. |
| A resumable listing protocol (not chosen, section 24) | Yes, in principle. | No. |

**Statement for every ticket:** the GitLab permanent failure is cured only by batch-scoped
invocation, which first ships in ticket 69c. No earlier ticket claims a GitLab fix. 69b ships the
exporter protocol and E2; on today's machine it fixes the Confluence large-space loop and nothing
else.

Interim risk: until 69c reaches production, a first real sync with all 960 projects will loop.
Owner question 1 proposes a reduced list (at most 300 projects) for the deployer's first sync.

## 2.5 Runs to the first full index (45 min deadline)

| Case | Today | v4 |
|---|---|---|
| GitLab, 83 min of work, 2,000 req/min limit | Never (2.1) | 2 runs |
| GitLab, paced at 80 req/min (proposed Free plan) | Never | 4 runs: 14,400 calls / (80 x 45) |
| Confluence, 334 min of work | About 32 runs, or never if a space has over about 1,600 pages | 8 runs (4 days on the schedule; about 12 h with back-to-back manual runs) |
| Steady state | GitLab fits with 3 min of room; fails on the Free plan | 1 run: GitLab 11.4 min (25.8 min paced), Confluence 5.3 min |

---

# 3. Facts and assumptions

## 3.1 Facts read from primary sources (2026-11-19)

| # | Fact | Source |
|---|---|---|
| F1 | Standard execution history: 25,000 events; payload 256 KiB per state input or output; definition 1 MB. | https://docs.aws.amazon.com/step-functions/latest/dg/service-quotas.html |
| F2 | Inline Map: up to 40 concurrent iterations; history added to the parent's; `MaxConcurrency: 1` runs items in order. | https://docs.aws.amazon.com/step-functions/latest/dg/state-map-inline.html |
| F3 | Distributed Map: for over 256 KiB of items, over 25,000 events, or over 40 concurrent iterations; extra grants; `ToleratedFailurePercentage` defaults to 0. | https://docs.aws.amazon.com/step-functions/latest/dg/state-map-distributed.html |
| F4 | Price: $0.000025 per state transition (US East); 4,000 free per month; "each retry will be charged as an additional state transition"; no transition to start an inline iteration. | https://aws.amazon.com/step-functions/pricing/ |
| F5 | Lambda: timeout 900 s; env vars 4 KB; package 50 MB zipped; sync payload 6 MB. Price $0.0000166667 per GB-s (x86, US East). | https://docs.aws.amazon.com/lambda/latest/dg/gettingstarted-limits.html, https://aws.amazon.com/lambda/pricing/ |
| F6 | Bedrock Knowledge Base quotas, none adjustable: 1 ingestion job per KB, 1 per data source, 5 per account; `StartIngestionJob` 0.1 per second; 5 data sources per KB. | https://docs.aws.amazon.com/general/latest/gr/bedrock.html |
| F7 | S3 Vectors: 2 billion vectors per index; 2,500 vectors per second per index. | https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors-limitations.html |
| F8 | GitLab.com today: 2,000 requests per minute per user; `GET /projects/:id` 400 per minute; proposed Free plan 100 per minute (no date). | https://docs.gitlab.com/user/gitlab_com/rate_limits/ |
| F9 | Confluence Cloud API-token traffic: "existing burst rate limits", numbers not published; 429 with `Retry-After`. | https://developer.atlassian.com/cloud/confluence/rate-limiting/ |
| F10 | Retrier fields: "`MaxAttempts` ... the maximum number of retry attempts (3 by default)"; `IntervalSeconds` is the wait before the first retry; `BackoffRate` multiplies it; `MaxDelaySeconds` caps a wait; `JitterStrategy: FULL` randomises each wait between 0 and its interval. "A retrier's parameters apply across all visits to the retrier" (each retrier keeps its own count). "Retries are treated as state transitions." `States.TaskFailed` matches every error except `States.Timeout`. `States.ALL` does not catch `States.Runtime` or `States.DataLimitExceeded`, but naming `States.DataLimitExceeded` in a Catch does. | https://docs.aws.amazon.com/step-functions/latest/dg/concepts-error-handling.html |
| F11 | Choice (JSONPath): "the StringEquals rule is only evaluated when `$.keyThatMightNotExist` exists because of the preceding `IsPresent` Choice Rule" inside an `And`. Operators include `IsNumeric`, `IsString`, `IsTimestamp`, `NumericEqualsPath`, `TimestampGreaterThanEqualsPath`. Timestamps must be RFC 3339 with uppercase `T` and `Z`. | https://docs.aws.amazon.com/step-functions/latest/dg/state-choice.html |
| F12 | Python context: `invoked_function_arn` "Indicates if the invoker specified a version number or alias." | https://docs.aws.amazon.com/lambda/latest/dg/python-context.html |
| F13 | IAM on Lambda: "If your policy references a specific qualified ARN, Lambda accepts requests that reference that ARN but denies requests that reference the unqualified ARN or a different qualified ARN." An unqualified ARN in a policy matches only unqualified requests; `:*` matches every qualified ARN. | https://docs.aws.amazon.com/lambda/latest/dg/lambda-api-permissions-ref.html |
| F14 | Lambda resource policies: a full JSON policy can "create explicit `Deny` statements"; a policy applies to a function, version or alias. | https://docs.aws.amazon.com/lambda/latest/dg/access-control-resource-based.html |
| F15 | CloudFormation `AWS::Lambda::ResourcePolicy`: `ResourceArn` "A qualified or unqualified event function ARN"; "You can also deny access"; "Don't use both `AWS::Lambda::Permission` and `AWS::Lambda::ResourcePolicy` to set permissions on a function." CDK 2.277.0 has `CfnResourcePolicy` (checked in `node_modules/aws-cdk-lib/aws-lambda/lib/lambda.generated.d.ts`). | https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/aws-resource-lambda-resourcepolicy.html |
| F16 | Same-account evaluation: "If either the identity-based policy or the resource-based policy within the same account allows the request ... the request is still allowed." "An explicit deny in any of the policies overrides the allow." | https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_evaluation-logic_policy-eval-basics.html |
| F17 | `aws:PrincipalArn`: "For IAM roles, the request context returns the ARN of the role, not the ARN of the user that assumed the role." Present "for all signed requests". | https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_condition-keys.html |
| F18 | Missing condition key: "If the policy condition requires that the key is *not* matched, such as `StringNotLike` ... and the right key is not present, the condition is *true*." | https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_elements_condition_operators.html |
| F19 | Repo constants: exporter 512 MB, 900 s (`python-export-lambda.ts`); `BUDGET_RESERVE_MS` 90 s; retry budget 180 s per invocation (`retry.py`); sidecar cap 921 B and 30 keys (`engine.py`); D-121 bundles both allowlist files. | worktree HEAD |

## 3.2 Assumptions (all `[VERIFY]`; gates G1 and G2 measure them)

| # | Assumption | Value |
|---|---|---|
| A1 | gitlab.com API latency from Lambda in eu-west-1 | 0.3 s per call (p50); p95 listing 6.6 s per project (20-page tree) |
| A2 | Confluence Cloud API latency | 0.35 s per call |
| A3 | Tree pages per project | 3 |
| A4 | Markdown files per project | 10 (9,600 documents) |
| A5 | Pages per space; largest space | 400 (50,800 pages); 5,000 |
| A6 | S3 PUT latency | 0.02 s |
| A7 | Change rate per 12 h | 5 % of projects with 2 files; 0.5 % of pages |
| A8 | Document size | GitLab 1,500 tokens; Confluence 1,200 tokens |
| A9 | Steady ingestion job duration | 15 polls (about 15 min) per source |
| A10 | Company GitLab is gitlab.com | `deployment/production.json` still holds a placeholder base URL; a self-managed GitLab has admin-set limits |

Derived per-scope times: GitLab project first run 5.2 s, unchanged 0.6 s, changed 1.9 s;
Confluence space first run 158 s, steady about 1.8 s. GitLab first index 83 min; Confluence first
index 334 min; GitLab steady 912 x 0.6 + 48 x 1.9 + 32 batch starts x 1.5 = 11.4 min; Confluence
steady 5.3 min.

---

# 4. The shape at a glance

## 4.1 Target (Shape C)

```
ExportAll (schedule 03:00, 15:00 UTC; timeout 90 min)
  Exports (Parallel)            catch -> ReleaseLeasesStillHeld-* -> NotifyExportsAborted -> ExportsAborted
    branch <s> (generated per source; 22 states, plus 1 release state outside):
      Acquire-<s> (alias export) -> Acquired?-<s>
        locked -> NotifyConflict-<s> -> Skipped-<s>
        held   -> ExportBatches-<s> (inline Map, MaxConcurrency 1)      catch -> NotifyFailure-<s>
                    StampBatchStart -> DeadlinePassed?
                       passed -> BatchNotReached (Pass)
                       open   -> ExportBatch (alias export)              catch -> CaughtErrorNamed?
                                   -> BatchResult? -> BatchDone (Pass)            -> BatchFailed (Pass)
                                                   -> BatchMalformed (Pass)       -> BatchFailedUnnamed (Pass)
                  Summarise-<s> (alias export) -> SourceOutcome?-<s>
                    ok -> Ok-<s> | incomplete -> Incomplete-<s> | failed/other -> NotifyFailure-<s>
        other  -> NotifyFailure-<s>
      NotifyFailure-<s> -> ReleaseLeaseOnFailure-<s> (alias release) -> Failed-<s>
  AnyExportUsable? -> StartIngestAll (no wait) | ReleaseLeasesStillHeld-*
  AnyExportFailed? -> NotifyExportsAborted | NotifyIngestNotStarted | ExportAllFailed | ExportAllSucceeded

IngestAll (started by ExportAll only; timeout 240 min)
  LoadConfig -> InputValid? -> IngestSources (inline Map, MaxConcurrency 1, 1 item per source)
    Usable? -> slot loop (WaitForKbSlot, KbSlotFree?, KbSlotWait, CountSlotCheck)
            -> StartIngestionJob -> JobStarted?
            -> poll loop (WaitIngestion, GetIngestionJob, IngestionDone?, CountPollCheck, PollBudgetLeft?)
            -> commit path | incomplete path | stop path | failure path, each ending in a Pass
  AnyFailed? -> IngestAllFailed | IngestAllSucceeded
```

## 4.2 Interim (ticket 69c): the cure on today's machine

Today's machine (`sync-workflow-construct.ts`) keeps its shape: GitLab, then Confluence, each
exporting, indexing and committing in 1 execution (D-98). 69c replaces only each branch's
`Export-<s>` task with the same generated subgraph `Acquire-<s>` ... `SourceOutcome?-<s>` (built
once by `exportBatches()` in `sync-steps.ts`). `SourceOutcome?-<s>` routes `ok` and `incomplete`
into today's existing index path with `$.export` set to the export summary, and everything else to
today's `NotifyFailure-<s>`. Today's commit and release tasks switch to the `commit` and `release`
aliases. Shape C later reuses the same subgraph unchanged (69e).

Why this order: it ships the GitLab cure without waiting for the IngestAll split, and it proves the
batch subgraph live before the larger cutover. The cost is about 0.75 day of wiring into a machine
that 69g deletes. Alternatives are in section 19.1.

---

# 5. ExportAll, state by state

Machine `ExportAllMachine`, Standard, `timeout` 90 min, logs at ERROR. Started by 2 EventBridge
rules (03:00, 15:00 UTC) with the target DLQ, 2 retries and a 1 h maximum event age (as today).
All states use JSONPath (v2 D1: JSONata would add the `jsonata` package to the simulator).
`<s>` is the source. Task timing names refer to `SYNC_TIMING.tasks` (section 12).

## 5.1 Fixed states

| State | Type | What it does | Fields | Retry | Catch | Why |
|---|---|---|---|---|---|---|
| `Exports` | Parallel | 1 branch per source, at the same time. | `ResultPath: $.exports` | none | `States.ALL` and `States.DataLimitExceeded` -> `ReleaseLeasesStillHeld-<first>`, `ResultPath: $.exportsError` | M3. Unreachable by design (every branch path ends in a Pass), but it now releases: release refuses while any batch claim is live (9.2). |
| `AnyExportUsable?` | Choice | Anything to index? | Or over `i`: And(`IsPresent $.exports[i].outcome`, `ok` or `incomplete`) -> `StartIngestAll`; default -> `ReleaseLeasesStillHeld-<first>` | - | - | `IsPresent` first (F11). |
| `StartIngestAll` | Task, `states:startExecution` (no `.sync`) | Starts IngestAll, does not wait. | `Name: $$.Execution.Name`; input `{version: 2, "sources.$": "$.exports"}`; `associateWithParent: true`; `ResultSelector: {"executionArn.$": "$.ExecutionArn"}`; `ResultPath: $.ingest` | `startIngestAll` (12.2) | collision error -> `ReleaseLeasesStillHeld-<first>`; `States.ALL` -> the same; `ResultPath: $.startError` | v2 R7. The input version rises to 2 because the authority fields left it (6.2). |
| `ReleaseLeasesStillHeld-<s>` | Task, alias `release`, chained | Releases this run's lease on every source. | `{action: "release", owner: $$.Execution.Name, source: "<s>"}`; `ResultPath: null` | `release` | `States.ALL` -> next in chain | Release checks the owner and refuses under a live claim (9.2). |
| `AnyExportFailed?` | Choice | How this stage ends. | 1: `IsPresent $.exportsError` -> `NotifyExportsAborted`. 2: `IsPresent $.startError` -> `NotifyIngestNotStarted`. 3: Or over `i`: And(`IsPresent $.exports[i].outcome`, `== failed`) -> `ExportAllFailed`. Default -> `ExportAllSucceeded`. | - | - | Rule 1 first: after a Parallel catch, `$.exports` does not exist. |
| `NotifyExportsAborted` | Task, `notify()` | Emails ops. | Subject `RAG ingestion exports aborted - see ExportAll` | `notify` | `States.ALL` -> `ExportsAborted` | New (M3). |
| `ExportsAborted` | Fail | Ends FAILED. | Error `ExportsAborted` | - | - | Alarm `ExportAllFailedExecutionsAlarm`. |
| `NotifyIngestNotStarted` | Task, `notify()` | Emails ops. | Subject `RAG ingestion indexing not started - see ExportAll` | `notify` | `States.ALL` -> `IngestAllNotStarted` | v2. |
| `IngestAllNotStarted` | Fail | - | Error `IngestAllNotStarted` | - | - | v2. |
| `ExportAllFailed` | Fail | - | Error `ExportAllFailed` | - | - | v2 D6. |
| `ExportAllSucceeded` | Succeed | - | - | - | - | All-skipped also ends here (v2 question 1). |

## 5.2 The per-source branch (outside the Map)

| State | Type | What it does | Fields | Retry | Catch | Why |
|---|---|---|---|---|---|---|
| `Acquire-<s>` | Task, alias `export` | Takes or re-reads this run's lease; returns the deadline and the batch items. Writes no S3 object. | Payload `{action: "acquire", owner: $$.Execution.Name, source: "<s>"}`. Returns `{acquired: true, deadline, snapshotCapturedAt, batchSize, batchCount, allowlistSha256, batches: [{index, size, count, allowlistSha256}]}` or `{sourceLocked: true}`. `ResultPath: $.acquire`. | `acquire` | `States.ALL` -> `NotifyFailure-<s>`, `ResultPath: $.error` | Idempotent for its own owner (9.1), so a retry is safe. |
| `Acquired?-<s>` | Choice | Branch on the result. | 1: And(`IsPresent $.acquire.sourceLocked`, `IsBoolean`, `== true`) -> `NotifyConflict-<s>`. 2: And(`IsPresent $.acquire.acquired`, `== true`, `IsPresent $.acquire.deadline`, `IsTimestamp $.acquire.deadline`, `IsPresent $.acquire.batches[0]`) -> `ExportBatches-<s>`. Default -> `NotifyFailure-<s>`. | - | - | Rule 2 proves every path the Map's `ItemSelector` and `ItemsPath` read. A malformed acquire is a failed source, not `States.Runtime`. |
| `ExportBatches-<s>` | Map, inline, `MaxConcurrency: 1` | 1 iteration per batch, in order. | `ItemsPath: $.acquire.batches`. `ItemSelector: {"owner.$": "$$.Execution.Name", "source": "<s>", "index.$": "$$.Map.Item.Index", "item.$": "$$.Map.Item.Value", "deadline.$": "$.acquire.deadline"}`. `ResultPath: $.batches`. | none | `States.ALL` and `States.DataLimitExceeded` -> `NotifyFailure-<s>`, `ResultPath: $.mapError` | The Map catch is a backstop for a Map-level failure (for example an output over 256 KiB). It keeps the failure inside the branch (M3). |
| `Summarise-<s>` | Task, alias `export` | Turns batch results into 1 outcome, 1 export summary and 1 run summary. Reads nothing, writes nothing. | Payload `{action: "summarise", owner, source, acquire: $.acquire, batches: $.batches}`. Returns `{outcome, export, runSummary}`. `ResultPath: $.summary`. | `summarise` | `States.ALL` -> `NotifyFailure-<s>` | ASL cannot sum an array. Pure Python, unit-testable. |
| `SourceOutcome?-<s>` | Choice | Picks the branch end. | And(`IsPresent $.summary.outcome`, `== ok`, `IsPresent $.summary.export`) -> `Ok-<s>`; the same with `incomplete` -> `Incomplete-<s>`; default -> `NotifyFailure-<s>`. | - | - | Outcome rules in section 11. |
| `Ok-<s>`, `Incomplete-<s>` | Pass, End | Writes the outcome. | `{source: "<s>", outcome: "ok" or "incomplete", "export.$": "$.summary.export"}` | - | - | No ARN or data source id (6.2). |
| `NotifyConflict-<s>` | Task, `notify()` | Another run holds the lease. | Subject unchanged from today. | `notify` | `States.ALL` -> `Skipped-<s>` | v2 D11. |
| `Skipped-<s>` | Pass, End | `{source, outcome: "skipped"}` | - | - | - | - |
| `NotifyFailure-<s>` | Task, `notify()` | The export failed. | Subject `RAG ingestion export failed (<s>)`; message `$` | `notify` | `States.ALL` -> `ReleaseLeaseOnFailure-<s>` | - |
| `ReleaseLeaseOnFailure-<s>` | Task, alias `release` | Releases the lease if no claim is live. | `{action: "release", owner: $$.Execution.Name, source: "<s>"}`; `ResultPath: null` | `release` | `States.ALL` -> `Failed-<s>`, `ResultPath: null` | 9.2. |
| `Failed-<s>` | Pass, End | `{source, outcome: "failed"}` | - | - | - | - |

## 5.3 Inside the Map: 1 iteration per batch (closes B1)

The iteration input has exactly 5 fields: `owner`, `source`, `index`, `item`, `deadline`. All 5
always exist: `index` comes from `$$.Map.Item.Index`, and `Acquired?` proved `deadline` and the
array.

| State | Type | What it does | Fields | Retry | Catch | Paths it reads, and why each exists |
|---|---|---|---|---|---|---|
| `StampBatchStart-<s>` | Pass | Records the start time. | `Parameters: {"now.$": "$$.State.EnteredTime"}`, `ResultPath: $.clock` | - | - | The context object always has it. |
| `DeadlinePassed?-<s>` | Choice | Skip work after the deadline. | `TimestampGreaterThanEqualsPath`: `$.clock.now` vs `$.deadline` -> `BatchNotReached-<s>`; default -> `ExportBatch-<s>` | - | - | Both written above. Timestamp format `[VERIFY with TestState]` (F11, section 22). |
| `ExportBatch-<s>` | Task, alias `export`, `payloadResponseOnly` | Claims, exports 1 batch, unclaims. | Payload `{action: "exportBatch", owner, source, index, item, deadline}`. `TimeoutSeconds: 960`. `ResultPath: $.summary`. | **none** (X3; D-34) | 1: `States.DataLimitExceeded` -> `CaughtErrorNamed?-<s>`. 2: `States.ALL` -> `CaughtErrorNamed?-<s>`. Both `ResultPath: $.error`. | A Lambda that returns `null` gives `$.summary = null`; the next Choice treats it as malformed. |
| `BatchResult?-<s>` | Choice | Shape check on success. | 1 rule, an `And` in this order: `IsPresent $.summary.batchIndex`; `IsNumeric $.summary.batchIndex`; `NumericEqualsPath $.summary.batchIndex` vs `$.index`; `IsPresent $.summary.status`; `IsString $.summary.status`; Or(`complete`, `incomplete`, `notReached`) -> `BatchDone-<s>`. **Default -> `BatchMalformed-<s>`.** | - | - | `And` evaluates in order and stops at the first false guard (F11). `$.index` always exists. |
| `BatchDone-<s>` | Pass, End | Keeps the summary. | `{"index.$": "$.index", "status": "done", "summary.$": "$.summary"}` | - | - | Summary at most 1,024 bytes (Python test, 10.3). |
| `BatchMalformed-<s>` | Pass, End | A success with a bad shape. | `{"index.$": "$.index", "status": "failed", "error": "MalformedBatchSummary"}` | - | - | **Reads only `$.index`.** The error is a literal. This is the B1 fix. |
| `CaughtErrorNamed?-<s>` | Choice | Does the catch output carry a name? | And(`IsPresent $.error.Error`, `IsString $.error.Error`) -> `BatchFailed-<s>`; default -> `BatchFailedUnnamed-<s>` | - | - | AWS says the error output "usually contains" `Cause`; it does not promise every field (F10). The guard costs 1 state. |
| `BatchFailed-<s>` | Pass, End | A caught failure. | `{"index.$": "$.index", "status": "failed", "error.$": "$.error.Error"}` | - | - | Guarded above. `Cause` stays in the history only, so 45 failed batches add about 2 KB, not 45 stack traces. |
| `BatchFailedUnnamed-<s>` | Pass, End | A caught failure with no name. | `{"index.$": "$.index", "status": "failed", "error": "UnnamedTaskError"}` | - | - | Literal. |
| `BatchNotReached-<s>` | Pass, End | After the deadline. | `{"index.$": "$.index", "status": "notReached"}` | - | - | Literal. |

**Every iteration path ends in 1 of 5 Pass states.** No Task in the iteration has `End`. No Fail or
Succeed state exists in the iteration. Section 18.3 pins this with a graph walk.

Payload budget: the Map output is at most 45 x (1,024 + 64) bytes = 49 KB. With `$.acquire`
(about 4 KB) and `$.summary` (about 3 KB), the branch state stays under 64 KB, a quarter of the
256 KiB limit (F1). A fitness test computes `maxBatchesPerSource x MAX_BATCH_SUMMARY_BYTES <= 128 KiB`.

## 5.4 Why 2 failure Passes, not 1 (the B1 decision)

- **Chosen:** `BatchMalformed` for a success with a bad shape; `BatchFailed` and
  `BatchFailedUnnamed` for a Catch. Each reads only paths its predecessor guarantees.
- **Alternative A:** 1 `BatchFailed` that reads `$.error` whole (`"error.$": "$.error"`). Rejected:
  on the success path `$.error` does not exist either; and on the catch path a Lambda `Cause` can
  hold a stack trace of several KB, so 45 of them could approach 256 KiB.
- **Alternative B:** make `BatchResult?` write a fake `$.error` with a Pass before `BatchFailed`.
  Rejected: 1 extra state and a fake error object in the history, for the same result as a literal.
- **Evidence:** Codex v3 B1; F10 (`States.Runtime` cannot be caught).

## 5.5 State count

| Machine | Fixed | Per source | Per data source | Total (2 sources, 2 data sources) |
|---|---|---|---|---|
| ExportAll | 10 (5.1) | 23 (22 in the branch + `ReleaseLeasesStillHeld-<s>`) | 0 | 56 |
| IngestAll | 32 (8 in 6.2, 24 in 6.3) | 0 | 1 (`ListIngestionJobs-<prefix>`) | 34 |
| **Both** | | | | **90** |

Today's machine has 33. A 3rd source adds 23 generated states to ExportAll and 1 to IngestAll if it
has its own data source. The batch items travel as data, so the definition does not grow with the
allowlist.

---

# 6. IngestAll, state by state

Machine `IngestAllMachine`, Standard, `timeout` 240 min, logs at ERROR. No schedule. Only the
ExportAll role may start it (16).

## 6.1 The input document (version 2)

```json
{
  "version": 2,
  "sources": [
    { "source": "gitlab", "outcome": "ok", "export": { "exportComplete": true, "snapshotCapturedAt": "2026-11-19T03:00:04Z", "runSummary": { "...": "15.3" } } },
    { "source": "confluence", "outcome": "failed" }
  ],
  "AWS_STEP_FUNCTIONS_STARTED_BY_EXECUTION_ID": "arn:aws:states:eu-west-1:111122223333:execution:ExportAllMachine...:..."
}
```

Rules (pinned by `contracts/ingest-all-input.contract.json`, 69g):

- Exactly 1 entry per configured source, in configured order.
- A usable entry (`ok`, `incomplete`) carries `export` with `exportComplete`; others carry only
  `source` and `outcome`.
- **No entry carries `exportFunctionArn`, `dataSourceId` or any ARN** (Codex v2 M2). `InputValid?`
  refuses an entry that has one.
- About 1 KB per source, far below 256 KiB.

## 6.2 States before and after the Map

| State | Type | What it does | Fields | Why |
|---|---|---|---|---|
| `LoadConfig` | Pass | The synth-time authority table. | `Result: [{source, dataSourceId, releaseFunctionArn, commitFunctionArn}, ...]` in configured order (the 2 ARNs are alias ARNs); `ResultPath: $.config` | Codex v2 M2: a hand-made input cannot aim a commit at another Lambda. |
| `InputValid?` | Choice | Refuse an untrusted document. | 1 `And`: `IsPresent $.version`, `== 2`; `IsPresent $.sources[N-1]`; `Not IsPresent $.sources[N]`; per index `i`: `IsPresent $.sources[i].source`, `== "<configured i>"`, `IsPresent $.sources[i].outcome`, `Not IsPresent $.sources[i].exportFunctionArn`, `Not IsPresent $.sources[i].dataSourceId`, and (not usable, or `IsPresent $.sources[i].export.exportComplete`) -> `IngestSources`; default -> `NotifyInputRejected` | v2 R3 plus M2. |
| `NotifyInputRejected` | Task, `notify()` | Emails ops. | `notify`; catch -> `InputRejected` | - |
| `InputRejected` | Fail | No release: the document cannot be trusted to name a source. | Error `InputRejected` | Leases expire (6 h). |
| `IngestSources` | Map, inline, `MaxConcurrency: 1` | 1 iteration per source. | `ItemsPath: $.sources`; `ItemSelector: {"owner.$": "$$.Execution.Name", "item.$": "$$.Map.Item.Value", "config.$": "States.ArrayGetItem($.config, $$.Map.Item.Index)", "counters": {"slotChecks": 0, "pollChecks": 0}}`; `ResultPath: $.results` | `States.ArrayGetItem` in `ItemSelector` is `[VERIFY with TestState]`. |
| `AnyFailed?` | Choice | Did this stage fail? | Or over `i`: And(`IsPresent $.results[i].outcome`, `== failed`) -> `IngestAllFailed`; default -> `IngestAllSucceeded` | v2 R3. |
| `IngestAllFailed` | Fail | - | Error `IngestAllFailed` | Alarm. |
| `IngestAllSucceeded` | Succeed | - | - | - |

## 6.3 Inside the Map: 1 iteration per source

Every task's timeout and retrier name refers to `SYNC_TIMING.tasks` (12.2).

| State | Type | What it does | Fields | Retry | Catch | Why |
|---|---|---|---|---|---|---|
| `Usable?` | Choice | Skip unusable sources. | usable -> `WaitForKbSlot`; default -> `NotIngested` | - | - | - |
| `NotIngested` | Pass, End | `{source, outcome: "notIngested", exportOutcome}` | - | - | - | v2. |
| `WaitForKbSlot` | Parallel, 1 branch per data source | Any job running on the Knowledge Base? | `ResultPath: $.kbSlot` | none | `States.ALL` -> `StartIngestionJob`, `ResultPath: $.kbSlotError` | v2 D10: the check degrades to the start. |
| `ListIngestionJobs-<prefix>` | Task, `bedrockagent:listIngestionJobs` | Running jobs of 1 data source. | Filter `STATUS EQ [STARTING, IN_PROGRESS, STOPPING]`, `MaxResults: 1`; `TimeoutSeconds: 10` | **none** (X5) | the Parallel catch | Any error starts the job, so a retry buys nothing and lengthens the bound. |
| `KbSlotFree?` | Choice | Free, busy, busy too long. | `busy` = Or over `i`: `IsPresent $.kbSlot[i].IngestionJobSummaries[0]`. 1: And(busy, `slotChecks >= 15`) -> `NotifyFailure`. 2: busy -> `KbSlotWait`. Default -> `StartIngestionJob`. | - | - | v2. |
| `KbSlotWait` | Wait 60 s | - | - | - | - | - |
| `CountSlotCheck` | Pass | `slotChecks + 1` | `ResultPath: $.counters` | - | - | v2. |
| `StartIngestionJob` | Task, `bedrockagent:startIngestionJob` | Starts the job. | `DataSourceId.$: $.config.dataSourceId`; `ClientToken.$: States.Hash(States.Format('{}-{}', $.owner, $.item.source), 'SHA-256')`; `TimeoutSeconds: 30`; `ResultPath: $.start` | `START_JOB_THROTTLE_RETRY`, then `KB_BUSY_RETRY` | `States.ALL` -> `NotifyFailure`, `ResultPath: $.error` | v2 D7, D8. |
| `JobStarted?` | Choice | Job id present? | `IsPresent $.start.IngestionJob.IngestionJobId` -> `WaitIngestion`; default -> `NotifyFailure` | - | - | v2 R1. |
| `WaitIngestion` | Wait 60 s | - | - | - | - | - |
| `GetIngestionJob` | Task, `bedrockagent:getIngestionJob` | Reads the job. | `TimeoutSeconds: 10`; `ResultPath: $.poll` | **none** (X5) | 1: `BedrockAgent.ThrottlingException` -> `CountPollCheck`, `ResultPath: $.pollError`. 2: `States.ALL` -> `NotifyFailure`, `ResultPath: $.error`. | A throttled poll counts as a poll. |
| `IngestionDone?` | Choice | The D-27 verdict. | 1: `Not IsPresent $.poll.IngestionJob.Status` -> `NotifyFailure`. 2: `COMPLETE` and And(`IsPresent NumberOfDocumentsFailed`, `== 0`) -> `ExportWasComplete?`. 3: `FAILED`, `STOPPED`, or another `COMPLETE` -> `NotifyFailure`. Default (running) -> `CountPollCheck`. | - | - | The bound moved to `PollBudgetLeft?`. |
| `CountPollCheck` | Pass | `pollChecks + 1` | `ResultPath: $.counters` | - | - | - |
| `PollBudgetLeft?` | Choice | Poll bound. | `$.counters.pollChecks >= 64` -> `StopIngestionJob`; default -> `WaitIngestion` | - | - | New (X5). Reached from both a running status and a throttled poll, so a throttle storm still hits the bound. |
| `StopIngestionJob` | Task, `bedrockagent:stopIngestionJob` | Stops an overlong job. | `TimeoutSeconds: 10`; `ResultPath: $.stop` | `BEDROCK_STOP_RETRY` | `States.ALL` -> `NotifyFailure`, `ResultPath: $.stopError` | M1: now has a timeout. Next: `NotifyFailure`. |
| `ExportWasComplete?` | Choice | May this job move the watermark? | `$.item.export.exportComplete == true` -> `CommitSource`; default -> `NotifyIncomplete` | - | - | `InputValid?` guaranteed the field. |
| `CommitSource` | Task, `lambda:invoke` with `FunctionName.$: $.config.commitFunctionArn` (alias `commit`) | The D-70 transaction. | `{action: "commit", owner, source, export, jobId}`; `TimeoutSeconds: 30`; `ResultPath: $.commit` | `LAMBDA_SERVICE_RETRY`, then `COMMIT_FUNCTION_RETRY` | `States.ALL` -> `NotifyFailure` | Idempotent (D-70). |
| `PublishWatermark` | Task, `cloudwatch:putMetricData` | The heartbeat. | `TimeoutSeconds: 10`; `ResultPath: null` | `METRIC_RETRY` | `States.ALL` -> `NotifyFailure` | After the commit only (D-40). |
| `Ingested` | Pass, End | `{source, outcome: "ok"}` | - | - | - | - |
| `NotifyIncomplete` | Task, `notify()` | Indexed, watermark withheld. | `notify` | | `States.ALL` -> `ReleaseLease` | - |
| `ReleaseLease` | Task, alias `release` from `$.config.releaseFunctionArn` | Releases an incomplete source. | `TimeoutSeconds: 30`; `ResultPath: null` | `LAMBDA_SERVICE_RETRY` | `States.ALL` -> `IngestedIncomplete` | - |
| `IngestedIncomplete` | Pass, End | `{source, outcome: "incomplete"}` | - | - | - | - |
| `NotifyFailure` | Task, `notify()` | Indexing failed. | `notify` | | `States.ALL` -> `ReleaseLeaseOnFailure` | - |
| `ReleaseLeaseOnFailure` | Task, alias `release` | Releases the lease. | `TimeoutSeconds: 30` | `LAMBDA_SERVICE_RETRY` | `States.ALL` -> `Failed` | - |
| `Failed` | Pass, End | `{source, outcome: "failed"}` | - | - | - | D-98: the next source runs. |

Every iteration path ends in 1 of 4 Pass states: `NotIngested`, `Ingested`, `IngestedIncomplete`,
`Failed`. The same graph walk as 5.3 pins it.

---

# 7. The fan-out decisions

Each decision states the alternatives, the evidence and why the choice wins.

## V1. Fan out inside each export branch

- **Chosen:** the Map lives in the per-source branch.
- **Alternative:** 1 Map over all batches of all sources. Rejected: the sources have different
  leases, rate limits and outcomes; a mixed Map loses "1 branch, 1 outcome" (v2 D2).
- **Alternative:** a child machine per source (`.sync:2`). Rejected: extra grants and 1 more
  machine per source (v2 "Shape A").

## V2. Inline Map, not Distributed Map (Codex v3 L2 agrees)

- Worst ExportAll history: about 760 events (14.2), 3 % of 25,000 (F1). Distributed Map is for
  over 25,000 events, over 256 KiB of items or over 40 parallel iterations (F3). None applies.
- Distributed Map would add `states:StartExecution` and `states:DescribeExecution` grants, a Map Run
  page and 45 child executions per run, and `ToleratedFailurePercentage` defaults to 0 (F3).
- **Switch trigger:** a generated history over 20,000 events (80 %), or a need for more than 40
  concurrent batches. The history test (18.4) fails first.

## V3. 1 batch at a time per source

- **Chosen:** `MaxConcurrency: 1` per source; the 2 sources run at the same time.
- **Alternative:** parallel batches within a source. Rejected: the sync state is 1 object per
  source, so parallel writers lose updates. Sharding it needs a cross-shard Tombstone sweep, a
  cross-shard exact-index owner check and a migration (about 4 more build days). Gains are small:
  `GET /projects/:id` is capped at 400 per minute (F8), and the proposed Free limit is per user.
- **Revisit trigger:** steady state of 1 source above 50 % of the deadline (22.5 min) for 3 runs.

## V4. Batches come from the allowlist file

- **Chosen:** `Acquire` reads the bundled file (D-121), sorts and de-duplicates it, and returns
  items `{index, size, count, allowlistSha256}`. Each `exportBatch` reads the same file and takes
  `[index x size, (index + 1) x size)`. A batch refuses a different `allowlistSha256` or `count`
  (`AllowlistMismatch`, a failed batch).
- **Alternative:** paths in the definition. Rejected: 47 KB in the definition and every iteration
  event. **Alternative:** synth-time static items. Rejected: 2 readers (TypeScript and Python) that
  must slice the same way.
- Sorted slices are safe: the sync state is per source, so a project that moves to another batch
  keeps its state.

## V5. The deadline is checked in ASL and in the Lambda (new, X2)

- **Chosen:** `DeadlinePassed?` skips a batch after the deadline with no invocation. The Lambda
  checks again (E3, E4) and is the authority.
- **Alternative:** the Lambda alone (v3). Rejected: each post-deadline item would still cost 1
  invocation, and the ExportAll bound would need a per-invocation allowance that no timeout pins.
- **Cost:** 2 states per source; about 6 transitions per post-deadline batch, not 5 plus an
  invocation.

## V6. The claim wait lives in the Lambda (new, X3)

- **Chosen:** if a live claim blocks a batch, the Lambda re-tries the claim every 15 s for up to
  300 s, then raises `BatchClaimBusy` (a failed batch). No Step Functions retrier.
- **Alternative:** a Step Functions retrier on `BatchClaimBusy` (v3). Rejected: one task's
  `TimeoutSeconds` applies to every attempt, so the bound becomes (attempts x 960 s) plus waits.
- **Alternative:** a separate `ClaimBatch` task with a short timeout. Rejected: it moves the claim
  out of the writing process, against F4's rule "prove ownership in the process that writes".
- **Cost:** the wait uses Lambda time (at most 300 s of 900 s). It happens only after a zombie
  batch (17, S28).

---

# 8. Invoke authority (closes Codex v3 H1)

## 8.1 The problem

`run_export` (`handler.py` lines 33-44) treats any event with `action` as a settlement, and any
event without it as a full export. It cannot see who called it. A Lambda receives no caller
identity for a synchronous invoke; its context has `invoked_function_arn` (F12) but no caller ARN.
So 1 function on 1 ARN cannot tell ExportAll from IngestAll from an operator.

## 8.2 The design: 3 aliases per exporter, a deny policy on each, a code check

| Alias (ARN suffix) | Actions the code accepts on it | Who may invoke it (Shape C) | Who may invoke it (interim, 69c to 69g) |
|---|---|---|---|
| `:export` | `acquire`, `exportBatch`, `summarise` | ExportAll role only | `SyncMachine` role only |
| `:release` | `release` | ExportAll role and IngestAll role | `SyncMachine` role only |
| `:commit` | `commit` | IngestAll role only | `SyncMachine` role only |
| unqualified ARN, `$LATEST`, a version number | none | nobody | nobody |

Three layers, each needed:

1. **Identity policies** (the roles). Each machine role gets `lambda:InvokeFunction` only on the
   alias ARNs in its column. Per F13, a grant on `function:name:export` does not allow `:commit`
   or the unqualified ARN.
2. **Resource policies** (the aliases). 1 `AWS::Lambda::ResourcePolicy` per alias and 1 on the
   unqualified function (F14, F15). Each holds 1 statement:
   ```json
   {
     "Effect": "Deny",
     "Principal": "*",
     "Action": "lambda:InvokeFunction",
     "Resource": "<alias ARN>",
     "Condition": { "StringNotEquals": { "aws:PrincipalArn": ["<allowed role ARN>", "..."] } }
   }
   ```
   The unqualified policy has no condition: it denies everyone. Why a Deny is required: in 1
   account, an Allow in **either** the identity policy or the resource policy is enough (F16). Any
   admin or CI role with `lambda:InvokeFunction` on `*` could otherwise invoke. An explicit Deny
   overrides every Allow (F16). `aws:PrincipalArn` is the role ARN for an assumed-role session such
   as a Step Functions execution (F17). A request without the key matches `StringNotEquals`, so the
   Deny applies (F18).
3. **The code check.** IAM cannot see the payload, so the ExportAll role could still send
   `action: "commit"` to `:export`. `run_export` reads the qualifier from
   `context.invoked_function_arn` (F12) and refuses an action that is not in that alias's row
   (error `WrongInvokePath`, raised before any read or write). An unqualified or version-number
   invoke is refused for every action.

Result: only ExportAll can acquire, claim or summarise; only IngestAll can commit; only the 2
machines can release; nobody can invoke the function directly. This also closes the owner-string
replay: a caller that knows an execution name but is not the ExportAll role is denied by IAM
before the code runs.

## 8.3 What else changes with it

- **The legacy direct export is removed (69c).** An event without `action` raises
  `UnsupportedAction`. `workflow_will_release` and the "console test" path go. Today's machine stops
  using that path in the same ticket.
- **The `NightlySchedule` EventBridge rule is removed (69c).** It is disabled since D-109, but it
  carries an `AWS::Lambda::Permission` for `events.amazonaws.com`, and AWS says not to mix that
  resource with `AWS::Lambda::ResourcePolicy` on one function (F15). The exporter DLQ stays: it is
  stateful and its removal is outside this ticket (mentioned, not changed).
- **The `bedrock:StartIngestionJob` grant on the exporter** is unrelated and stays (noted in v2).
- **Errors alarm.** `IngestionExportErrorsAlarm` watches the function's `Errors` metric. That an
  alias invocation counts in the function-level metric is `[VERIFY]`; gate G1's forced failed batch
  proves it.
- **Versions.** Each alias points at `fn.currentVersion`. CDK publishes a new version when code or
  configuration changes. The alias ARN is stable, so the machine definitions do not change on a
  code deploy.

## 8.4 Alternatives considered

| Alternative | Why rejected |
|---|---|
| Separate functions per action class (6 functions for 2 sources) | Same caller isolation as aliases, but 4 more functions, log groups and `Errors` alarms (the alarm-name pin moves from 30 to 34), 3 cold starts instead of 1, and the same package deployed 3 times. Aliases give per-ARN resource policies at no runtime cost. Fallback if `[VERIFY]` 12 or 13 fails in G1. |
| Identity policies only, no Deny | F16: any same-account principal with a wide `lambda:InvokeFunction` still gets in. Not least privilege. |
| `AWS::Lambda::Permission` statements | Allow-only (F14: "single `Allow` statements"). Cannot restrict same-account principals. |
| An HMAC token in the payload | Step Functions cannot sign without a Lambda; the secret would sit in the definition or the history. |
| The Lambda calls `states:DescribeExecution` to check the owner is a running ExportAll | Binds the owner to a real execution, but a replayer can name a real running one. Adds a grant and latency. Weaker than binding the caller. |
| A role trust condition (`aws:SourceArn` = the machine ARN) | Needs a fixed machine name (the ARN depends on the role otherwise). Only principals with `iam:PassRole` on the role could misuse it, and they can also edit the resource policy. Not adopted; listed for the owner in 22. |

Residual risk, stated: a principal with `lambda:PutResourcePolicy` can rewrite the policy. That is
a deliberate, CloudTrail-logged change, and such a principal can already write DynamoDB directly.
Hand-starting either machine stays unsupported (runbook).

---

# 9. The lease, the batch claim and the release

## 9.1 One lease per source, held by the parent run

1. `Acquire-<s>` runs a new `DynamoSourceLease.acquire_run(source, owner)`:
   - condition `attribute_not_exists(pk) OR leaseExpiresAt <= :now OR leaseOwner = :me`;
   - on a fresh take it stores `deadline = now + 45 min`, `snapshotCapturedAt = now` and
     `allowlistSha256` on the item;
   - on "already mine" it returns the stored values unchanged, so a retry never moves the deadline.
2. Why "already mine" is safe now, although `lease.py` forbids it today (comment at
   `_ACQUIRE_CONDITION`): that rule exists because 2 exporter processes with 1 owner could write at
   once. In v4, `acquire_run` writes nothing but the lease item, and every writer must hold the
   batch claim (point 3). The old strict `acquire` stays for the legacy path until 69c removes it.
3. Each `exportBatch` claims before its first write, in the writing process, with 1 conditional
   `UpdateItem` on `lock#<source>`:
   - `SET claimId = :batch, claimUntil = :until`;
   - condition `leaseOwner = :me AND leaseExpiresAt > :until AND (attribute_not_exists(claimUntil) OR claimUntil <= :now)`;
   - `:batch` = `<owner>#<index>`; `:until` = now + 900 s + 60 s (Lambda timeout plus clock margin);
   - `ReturnValuesOnConditionCheckFailure: ALL_OLD`: a different owner or an expired lease raises
     `LeaseLost` at once; a live claim waits (V6), then `BatchClaimBusy`.
4. At the end: `REMOVE claimId, claimUntil` on `claimId = :batch`. A batch that dies leaves its
   claim; it expires at `claimUntil`.
5. `lease.py` stays the only writer of the source record (D-70). The exporter needs
   `dynamodb:UpdateItem` on the control table (69b checks and adds it).

## 9.2 Release and commit honour the claim

Both gain the condition `attribute_not_exists(claimUntil) OR claimUntil <= :now`.

- A release that meets a live claim does nothing, logs
  `lease for <source> has a live batch claim; leaving it to expire`, and returns. The lease expires
  on its own (6 h).
- A commit that meets a live claim raises `LeaseLost`.
- **Why this makes every release safe, including from the Parallel catch (M3):** a batch Lambda can
  write only while it runs, and it runs at most 900 s after it claimed. Its claim lasts 960 s. So
  "no live claim" proves "no batch is writing". The 60 s margin covers clock skew between 2 Lambda
  hosts (both NTP-synchronised). v2 refused to release from the Parallel catch because it could not
  prove this; v4 can.

## 9.3 Who releases on every path

| Path | Who releases | State |
|---|---|---|
| Acquire locked | Nobody (not held) | - |
| Acquire failed, Map failed, summarise failed, every batch failed | ExportAll | `ReleaseLeaseOnFailure-<s>` |
| Usable source, IngestAll started | IngestAll | `CommitSource`, `ReleaseLease` or `ReleaseLeaseOnFailure` |
| `StartIngestAll` failed or the name was taken; no usable source | ExportAll | `ReleaseLeasesStillHeld-<s>` |
| `Exports` Parallel failed (should be unreachable) | ExportAll | `ReleaseLeasesStillHeld-<s>` (new, M3) |
| A live claim at release time | Nobody; lease expiry (6 h) | log line |
| IngestAll refused its input; either machine timed out, was stopped or hit `States.Runtime`; a release task failed | Nobody; lease expiry | - |

---

# 10. The exporter protocol and the engine changes

## 10.1 Actions

| Action | Alias | Reads | Writes | Returns |
|---|---|---|---|---|
| `acquire` | `export` | allowlist file, lease item | lease item | 5.2 |
| `exportBatch` | `export` | allowlist file, sync state, source API | S3 documents and sidecars, sync state, claim attributes | batch summary (10.3) |
| `summarise` | `export` | the payload only | nothing | `{outcome, export, runSummary}` |
| `release` | `release` | lease item | lease item, `lastRun` on `source#<s>` | as today |
| `commit` | `commit` | lease item | watermark plus `lastRun` (1 transaction) | as today |

Each action first checks the alias (8.2), then the source: an event `source` that differs from
`SOURCE_NAME` raises `ValueError` (v2 R3, moved into 69b).

## 10.2 Engine and adapter changes

All keep `ingestion/common/` free of source names and keep D-96's per-scope checkpoint.

| # | Change | Why | Test |
|---|---|---|---|
| E1 | **Batch scope filter.** The adapter lists only the batch's scopes. Stored keys of other allowlisted scopes count as seen. Keys of scopes in no allowlist entry are not seen, so the first batch Tombstones them. | No cross-batch Tombstone; a removed project is still Tombstoned (ADR-0010). | `test_project_isolation.py` |
| E2 | **Time check before each document.** At `remaining < reserve`, the scope stays pending; the checkpoint saves what was fetched and keeps the scope's old cursor. | Cures the Confluence large-space loop (2.2). **Not** the GitLab loop (2.4). | A 3,000-page fake space finishes in 4 invocations. |
| E3 | **Listing reserve.** A batch with less than 300 s before its deadline returns `notReached` before it claims; the engine checks the budget again after `list_changes`. | No partial listing near the deadline. | Deadline - 200 s: `notReached`, no write, no claim. |
| E4 | **Deadline.** `remaining = min(Lambda remaining, deadline - now)`. | Bounds the export stage. | Fake clock. |
| E5 | **Compare-size cap.** Over 500 changed paths: walk the tree instead. | A compare has no blob ids, so a resumed scope would never converge. | `test_change_only_sync.py` |
| E6 | **Refuse an open exact-row rewrite window in batch mode** (`RewriteWindowOpen`). | The window is global; 1 batch would close it. | `test_engine.py` |
| E7 | **1 log line per scope:** `RAG_INGEST_SCOPE_DONE {source, scope, ms, calls, http429, fetched, written}`. | Gate G1 measures p50 and p95 from it. `http429` is new (M4). | Log capture |
| E8 | **Request pacer** per invocation, `REQUESTS_PER_MINUTE` (defaults 600 GitLab, 300 Confluence). | Checklist item 2. 1 batch at a time per source means 1 bucket is the source's whole rate. | Fake clock |
| E9 | **Alias check** (8.2) and **source check** (10.1). | H1. | `test_handler.py`: each action on each alias; unqualified refused. |
| E10 | **Package identity:** at cold start, SHA-256 over the sorted (relative path, bytes) of the package root; plus `context.function_version`. | L3: the run summary names the code that ran. About 50 ms per cold start. | Fixture folder |
| E11 | **Idempotent `acquire_run`** (9.1). | Safe `Acquire` retry. | Same owner twice: same deadline. |

## 10.3 The batch summary (the `ExportBatch` result)

```json
{ "batchIndex": 7, "status": "complete", "scopes": 30, "read": 30, "stale": 0, "notReached": 0,
  "written": 4, "tombstoned": 0, "quarantined": 0, "unread": 0, "http429": 0, "ms": 41200,
  "packageSha256": "9f2c...", "functionVersion": "17", "allowlistSha256": "1ab4...", "batchSize": 30 }
```

Fixed keys, no lists. A Python test asserts every summary serialises to at most 1,024 bytes.

---

# 11. Outcomes per source (`summarise`)

| Batch results | Outcome | Watermark | Mirrors |
|---|---|---|---|
| Every batch `complete` | `ok` (`partial` if a stale scope or a quarantine) | moves | today |
| Some batches `failed` or malformed, the rest `complete` | `ok` with `partial: true`; their scopes add to `stale` | moves, marked partial | D-74 |
| Any batch `incomplete` or `notReached` | `incomplete` | withheld; written documents still indexed | D-96 |
| Every batch `failed` or malformed | `failed` | withheld; lease released | D-74 "fail closed" |

`snapshotCapturedAt` is the acquire time, earlier than any listing, so the watermark age is never
understated. A failed batch never stops the next batch (5.3) or the other source (5.2).

---

# 12. Timing from 1 constants object (closes M1 and L1)

## 12.1 The object and its functions

`infra/constructs/sync-timing.ts` exports `SYNC_TIMING` (values below) and pure functions:

- `maxRetryWaitSeconds(r) = sum over k = 0 .. r.maxAttempts - 1 of min(r.intervalSeconds x r.backoffRate^k, r.maxDelaySeconds or infinity)`.
  `JitterStrategy: FULL` only lowers each wait (F10), so the bound holds with jitter.
- `maxTaskSeconds(t) = (1 + sum of maxAttempts over t's retriers) x t.timeoutSeconds + sum of maxRetryWaitSeconds`.
  Each retrier keeps its own count (F10), so the total attempts are at most 1 plus the sum.
- `ingestSliceSeconds(T)`, `ingestAllBoundSeconds(T, nSources)`, `exportAllBoundSeconds(T)`
  (12.4, 12.5).
- `transitionsOf(path)` and `historyEventsOf(path)` (section 14).

Users of the object, all reading the same values:

1. The constructs: every task gets `TimeoutSeconds` and `Retry` from `SYNC_TIMING.tasks` through
   the `sync-steps.ts` builders. No number is written in a construct.
2. The fitness tests: the synthesized ASL must equal the object, field by field, and the bounds
   must hold (18.4).
3. The simulator's virtual clock: each Wait adds its seconds; each attempt in a "worst" scenario
   adds its task timeout; each retry adds its maximum wait (18.1). A test asserts the simulated
   worst run equals `ingestSliceSeconds` to the second.
4. The live proof records actual durations next to these bounds (20).

## 12.2 Retriers (`MaxAttempts` = retries, F10)

| Name | Errors | Retries (`MaxAttempts`) | Attempts | Interval, backoff, cap | Jitter | Max total wait |
|---|---|---|---|---|---|---|
| `LAMBDA_SERVICE_RETRY` | `Lambda.ServiceException`, `Lambda.AWSLambdaException`, `Lambda.SdkClientException`, `Lambda.TooManyRequestsException` | 3 | 4 | 2 s, 2, none | FULL | 2 + 4 + 8 = 14 s |
| `COMMIT_FUNCTION_RETRY` | `States.TaskFailed` (after the first) | 2 | +2 | 5 s, 2 | FULL | 5 + 10 = 15 s |
| `SNS_RETRY` | `States.TaskFailed` | 3 | 4 | 2 s, 2 | FULL | 14 s |
| `START_INGEST_ALL_RETRY` | 1st: collision error, 0 retries. 2nd: `States.TaskFailed` | 3 | 4 | 2 s, 2 | FULL | 14 s |
| `START_JOB_THROTTLE_RETRY` | `BedrockAgent.ThrottlingException` | 3 | +3 | 10 s, 2 | NONE (0.1 per second quota, F6) | 10 + 20 + 40 = 70 s |
| `KB_BUSY_RETRY` | `BedrockAgent.ConflictException`, `BedrockAgent.ServiceQuotaExceededException` | 4 | +4 | 30 s, 2 | FULL | 30 + 60 + 120 + 240 = 450 s |
| `BEDROCK_STOP_RETRY` | `BedrockAgent.ThrottlingException` | 2 | 3 | 2 s, 2 | FULL | 6 s |
| `METRIC_RETRY` | `States.ALL` | 3 | 4 | 5 s, 2 | FULL | 5 + 10 + 20 = 35 s |

Changes from v2/v3, with reasons: `LAMBDA_SERVICE_RETRY` 6 -> 3 (X6); `KB_BUSY_RETRY` 5 retries
from 30 s (930 s) -> 4 (450 s), because the slot check already waited for a free slot and a
conflict after it is a short race; `BEDROCK_THROTTLE_RETRY` is gone from the polled reads (X5) and
replaced by `BEDROCK_STOP_RETRY` on the stop task only.

## 12.3 Every task's bound

| Task | `TimeoutSeconds` | Retriers | `maxTaskSeconds` |
|---|---|---|---|
| `Acquire-<s>` | 30 | `LAMBDA_SERVICE_RETRY` | 4 x 30 + 14 = **134** |
| `ExportBatch-<s>` | 960 | none | **960** |
| `Summarise-<s>` | 30 | `LAMBDA_SERVICE_RETRY` | **134** |
| every release task | 30 | `LAMBDA_SERVICE_RETRY` | **134** |
| `CommitSource` | 30 | `LAMBDA_SERVICE_RETRY`, `COMMIT_FUNCTION_RETRY` | (1 + 3 + 2) x 30 + 14 + 15 = **209** |
| every `notify()` | 10 | `SNS_RETRY` | 4 x 10 + 14 = **54** |
| `StartIngestAll` | 30 | `START_INGEST_ALL_RETRY` | **134** |
| `ListIngestionJobs-<prefix>` | 10 | none | **10** |
| `StartIngestionJob` | 30 | `START_JOB_THROTTLE_RETRY`, `KB_BUSY_RETRY` | (1 + 3 + 4) x 30 + 70 + 450 = **760** |
| `GetIngestionJob` | 10 | none | **10** |
| `StopIngestionJob` | 10 | `BEDROCK_STOP_RETRY` | 3 x 10 + 6 = **36** |
| `PublishWatermark` | 10 | `METRIC_RETRY` | 4 x 10 + 35 = **75** |

Why these timeouts: a settle or acquire call is 1 cold start (1-2 s) plus 1-2 DynamoDB calls, so
30 s is a wide bound. A Bedrock control call and an SNS publish normally answer in under 1 s, so
10 s is wide. `ExportBatch` is the Lambda timeout (900 s) plus 60 s, so the Lambda's own timeout
fires first and reports its error (`Sandbox.Timedout`, F10), which the Catch takes.

## 12.4 `INGEST_SLICE` and the IngestAll timeout (M1)

Per source, the worst path to a Pass:

| Part | Formula | Seconds |
|---|---|---|
| Slot loop | (15 + 1) checks x 10 s + 15 waits x 60 s | 1,060 |
| Start | `maxTaskSeconds(StartIngestionJob)` | 760 |
| Poll loop | 64 x (60 s wait + 10 s get) | 4,480 |
| Tail | max over end paths, below | 472 |
| State allowance | Choice and Pass transitions, about 90 per slice `[VERIFY]` | 60 |
| **`INGEST_SLICE`** | | **6,832 (113.9 min)** |

The tail, every end path after the loops:

| End path | Formula | Seconds |
|---|---|---|
| Commit (job ends clean at the last poll) | commit 209 + publish 75 + notify 54 + release 134 (publish fails) | **472** |
| Commit fails | 209 + 54 + 134 | 397 |
| Stop (poll bound reached) | stop 36 + notify 54 + release 134 | 224 |
| Incomplete | notify 54 + release 134 | 188 |

v3 put 4 min (240 s) on the tail and looked only at the stop path. The commit path is the longest.

`ingestAllBoundSeconds = 60 (fixed states) + N x INGEST_SLICE = 60 + 2 x 6,832 = 13,724 s = 228.7 min`.
`INGEST_ALL_TIMEOUT = 240 min = 14,400 s`. Spare: 676 s (11.3 min).

So every source reaches a terminal Pass, after `StopIngestionJob` and its release when the job
overran, before the machine timeout. The simulator case (18.2 case 30) runs both sources at every
bound on the virtual clock and asserts source 2 reaches `Failed` or `Ingested` by 13,724 s.

The job gets at least 64 x 60 s = 64 min of waits before it is stopped.

A 3rd source: the slice must drop to (14,400 - 60) / 3 = 4,780 s, so 34 polls (34 min). A fitness
test requires at least 30 min of polls per source; a 3rd source is an owner decision (polls or
lease).

## 12.5 The ExportAll bound

Per branch (the 2 branches run at the same time, so the bound is 1 branch):

| Part | Formula | Seconds |
|---|---|---|
| Acquire | `maxTaskSeconds` | 134 |
| Batches until the deadline | the deadline is set inside the last acquire attempt | 2,700 |
| The last batch that started before the deadline | `ExportBatch` timeout | 960 |
| Post-deadline items | 3 transitions each, allowance | 30 |
| Summarise, then the failure path | 134 + 54 + 134 | 322 |
| **Branch** | | **4,146** |

After the Parallel, the worst path is `StartIngestAll` fails (134) + 2 releases (268) + notify
(54) = 456 s. Fixed allowance 60 s.

`exportAllBoundSeconds = 4,146 + 456 + 60 = 4,662 s = 77.7 min`. `EXPORT_ALL_TIMEOUT = 90 min`.
Spare 12.3 min. With a 60 min deadline the bound would be 92.7 min (X1).

## 12.6 The lease proof (Shape C)

```
EXPORT_DEADLINE    = 45 min
EXPORT_ALL_TIMEOUT = 90 min   (bound 77.7 min, 12.5)
INGEST_ALL_TIMEOUT = 240 min  (bound 228.7 min, 12.4)
LEASE_MARGIN       = 30 min   (>= 16 min: the longest Lambda that can outlive a machine timeout)
SOURCE_LEASE       = 90 + 240 + 30 = 360 min (SOURCE_LEASE_SECONDS = 21600)
FRESHNESS_ALARM_WINDOW_HOURS = 12 (schedule gap) + 6 (lease) + 2 = 20 h
```

1. `t_acquire >= t_ExportAll_start`.
2. `t_IngestAll_start <= t_ExportAll_start + 90 min` (machine timeout, a hard bound).
3. `t_IngestAll_end <= t_IngestAll_start + 240 min`.
4. So every IngestAll step ends by `t_acquire + 330 min`, 30 min before the lease expires.
5. Every claim starts before the deadline (E3, V5) and ends 16 min later, so by `t_acquire + 61 min`.

Safety rests on the machine timeouts (points 2, 3). The bounds of 12.4 and 12.5 give liveness: a
normal worst run finishes inside the timeouts, so no run times out by design.

Cadence: gap 12 h > lease 6 h (`sync-cadence.fitness.test.ts`); the lease is 24 times the 15 min
exporter timeout (`stack-ownership.fitness.test.ts` asks for 10).

## 12.7 Interim timing (today's machine, 69c to 69g)

Today's machine keeps `SYNC_MACHINE_TIMEOUT` = 4 h = `SOURCE_LEASE` (D-28). Each branch now
exports for at most 134 + 2,700 + 960 + 30 + 134 = 3,958 s (66 min), then indexes. 2 serial branches
use at most 132 min for exports and leave at least 108 min for 2 jobs. Every claim ends within 61 min of
its own acquire, inside its lease. A long first-index GitLab job can push Confluence to the machine
timeout; the lease then expires and the next run continues. That is today's behaviour, not a
regression. The interim keeps today's unbounded poll loop; Shape C bounds it.

---

# 13. The 10 checklist items

## Item 1. Fan-out on both sources, batch size from measured time (H3)

- **Rule:** a batch's p95 listing uses at most 25 % of 1 invocation, and its steady state at most
  10 %. Usable time: 810 s.
  `B <= 0.25 x 810 / p95 listing per scope` and `B <= 0.10 x 810 / p95 steady per scope`.
- GitLab: p95 listing 6.6 s (A1) -> `B <= 30.7`; steady 0.6 s -> `B <= 135`. **Initial size 30**
  (32 batches). p95 listing then uses 198 s (24 %).
- **40 is not approved.** It needs a measured p95 listing of at most 0.25 x 810 / 40 = 5.06 s per
  project. A fitness test reads `infra/constructs/sync-measurements.json` (`p95ListingSeconds`,
  `recordedIn`) and fails if the configured size breaks the rule for the recorded value.
- Confluence: p95 listing 7.7 s -> `B <= 26`; steady 1.8 s -> `B <= 45`. **Size 10** (13
  batches). A first-run batch can still need several invocations; E2 makes that safe.

## Item 2. Concurrency limited by the source APIs

| Limit | Value | v4 load | Room |
|---|---|---|---|
| GitLab user, today | 2,000 per min | 1 request in flight: about 200 per min | 10 times |
| GitLab `GET /projects/:id` | 400 per min | about 100 per min | 4 times |
| GitLab proposed Free | 100 per min, 5,000 per hour | pacer at 80: steady 25.8 min | fits the 45 min deadline |
| Confluence, API token | unpublished (F9) | about 170 per min; pacer 300 | `[VERIFY]` |
| Bedrock `StartIngestionJob` | 0.1 per s | 2 per run | large |
| Lambda concurrency | 1,000 | 2 | large |

429 handling stays in `common/retry.py`: `Retry-After` honoured (capped at 60 s), at most 4
attempts per call, 180 s of waits per invocation. 1 rate-limit storm costs 1 batch.

If the company GitLab is self-managed (A10), the gitlab.com numbers do not apply; the pacer and G2
measure.

## Item 3. One run, one lease per source, failures per batch

Section 9. A failed or malformed batch ends in a Pass; the source becomes `partial`; the other
source carries on.

## Item 4. Checkpoints per batch; a rerun resumes

D-96's per-scope checkpoint stays inside a batch. E2 adds a checkpoint inside a scope. A finished
GitLab project costs 2 calls next run; a finished Confluence space costs its listing. Nothing is
stored per batch, so sizes can change between runs without a migration.

## Item 5. The Knowledge Base side

| Question | Number |
|---|---|
| Jobs at once | 1 per KB, 1 per data source, 5 per account (F6): IngestAll stays serial |
| Files per job | 5,000,000; the corpus is about 60,400 documents plus sidecars |
| Vectors | about 190,800 against 2 billion (F7) |
| Metadata | 921 B and 30 keys per sidecar, enforced before any write (D-25, D-44) |
| First full job | bounded by 1 run's writes: about 5,200 GitLab documents (21,000 chunks) or 6,840 pages (20,500 chunks) per 45 min |
| Job duration | not published `[VERIFY]`; 64 polls = at least 64 min; it needs about 330 chunks per min for a first-index job |
| Lease | 6 h (12.6) |

## Item 6. Cost

Section 14.3: first index about **$3.60**; steady state about **$5.20 per month**.

## Item 7. Execution history

Section 14.2: worst ExportAll about 760 events; worst IngestAll about 2,500 events. Inline is safe.

## Item 8. Observability per batch

Section 15.

## Item 9. The allowlist as a bundled file

Built (D-121). About 47 KB for 960 paths; the package holds 50 MB. The real limits first: 256 KiB
of state (the fitness test allows about 120 batches per source, 128 KiB at 1,088 bytes each, 5.3) and history (V2). A list change is
a deploy of `RagIngestionStack` inside the deploy window; a run that crosses the deploy fails its
later batches with `AllowlistMismatch`, and the run summary sets `deployCrossedRun` (15.3).

## Item 10. A live proof

Section 20.

---

# 14. Counts and cost from 1 function (closes M2)

## 14.1 The function

The simulator records every state it enters and every retry it replays. Two functions read that
path:

- `transitionsOf(path)` = states entered + retries. This is what AWS bills: each state entered is
  1 transition, "each retry ... an additional state transition", and an inline iteration start is
  free (F4).
- `historyEventsOf(path)` = sum of events per state type + 3 per retry + 2 per Map iteration + 2
  for the execution. Events per state type: Task 5, Pass 2, Choice 2, Wait 2, Parallel 4, Map 4,
  Fail or Succeed 1 `[VERIFY]` (G1 compares the function with a real history length; within 10 %
  passes).

The cost row uses `transitionsOf`. The history row uses `historyEventsOf`. Both read the same
simulated path for the same scenario, so they cannot disagree again. v3's 800 was history events
and its 240 was ExportAll transitions only; Codex read both as transitions. The real errors in v3
were that it named no unit and left IngestAll out of the cost.

## 14.2 The numbers (scenarios run by the fitness test)

Per batch, ExportAll: `StampBatchStart`, `DeadlinePassed?`, `ExportBatch`, `BatchResult?`,
`BatchDone` = 5 transitions; 15 events (2 + 2 + 5 + 2 + 2 + 2 for the iteration). A post-deadline
batch: 3 transitions.

| Scenario | ExportAll transitions | IngestAll transitions | Total transitions | Worst history events |
|---|---|---|---|---|
| Steady run (45 batches done; 2 jobs of 15 polls, A9) | 45 x 5 + 2 x 6 + 5 = 242 | 2 x (14 + 5 x 14) + 5 = 173 | **415** | - |
| First-index run (2 jobs of 64 polls) | 242 | 2 x (14 + 5 x 63) + 5 = 663 | **905** | - |
| Worst run (every bound, every retry) | about 250 | about 760 | about 1,010 | ExportAll about 760; IngestAll about 2,500 (per source: slot about 320 + start 26 + polls 64 x 13 + tail about 70) |

IngestAll per source in the steady scenario: `Usable?`, `WaitForKbSlot` plus 2 branch tasks,
`KbSlotFree?`, `StartIngestionJob`, `JobStarted?` (7); then 14 polls of 5 states (`WaitIngestion`,
`GetIngestionJob`, `IngestionDone?`, `CountPollCheck`, `PollBudgetLeft?`), 70; then the last poll's 3
states and `ExportWasComplete?`, `CommitSource`, `PublishWatermark`, `Ingested` (7). Total 84 =
14 + 5 x (J - 1) with J = 15 polls.

History limit 25,000 (F1): the worst run uses 3 % (ExportAll) and 10 % (IngestAll). 5 sources with
5 data sources reach about 7,300 IngestAll events, still safe, although such a configuration fails
the timing rule first (12.4).

## 14.3 Cost

Prices: US East figures (Ireland `[VERIFY]`).

**First full index (8 runs):**

| Item | Calculation | Cost |
|---|---|---|
| Embedding (Titan V2) | 190,800 chunks x 512 tokens x $0.00002 per 1,000 | $1.95 |
| S3 requests | about 122,000 PUTs x $0.005 per 1,000 `[VERIFY]` | $0.61 |
| S3 Vectors PUT | 1.34 GB x $0.20 | $0.27 |
| Lambda | about 13,000 GB-s | $0.22 |
| KB scan of S3 per job | 121,000 objects x $0.0004 per 1,000 x 8 `[VERIFY]` | $0.39 |
| Step Functions | 905 transitions x 8 runs = 7,240 x $0.000025 | $0.18 |
| **Total** | | **about $3.60** |

**Steady state, per month (60 runs):**

| Item | Calculation | Cost |
|---|---|---|
| KB scan of S3 per job | 121,000 x $0.0004 per 1,000 x 60 `[VERIFY]` | $2.90 |
| Embedding | about 1.18 M tokens per day | $0.71 |
| Lambda | about 500 GB-s per run x 60 | $0.50 |
| **Step Functions** | **415 x 60 = 24,900 transitions x $0.000025 (free tier not counted: the account is shared, D-21)** | **$0.62** |
| S3 requests | about 800 PUTs per run x 60 | $0.24 |
| S3 Vectors | storage and PUT | $0.18 |
| CloudWatch Logs | about 1 MB per run `[VERIFY]` | $0.03 |
| DynamoDB | about 5,400 claim writes plus leases | $0.01 |
| **Total** | | **about $5.20** |

Retries are priced separately: the worst run adds about 600 transitions ($0.015); a month of worst
runs would add $0.90. Codex's $1.10 for Step Functions assumed 800 transitions per run; the counted
figure is 415 (with the free tier, $0.52).

---

# 15. Observability

## 15.1 Alarms

No new alarm. Shape C keeps v2's 30 (27 today: 6 `SyncWorkflow*` removed, 9 per-machine added in
69g). The interim (69c) changes no alarm. A CloudWatch alarm notifies on a state change, so 32
failing batches raise `IngestionExportErrorsAlarm` once.

## 15.2 Emails

The Map has no SNS task. Each source sends at most 1 email per run. ExportAll adds
`RAG ingestion exports aborted - see ExportAll` (M3).

## 15.3 The run summary (L3)

`summarise` builds 1 per source and run:

```json
{ "schemaVersion": 1,
  "packageSha256": "9f2c...", "functionVersion": "17", "allowlistSha256": "1ab4...",
  "batchSize": 30, "batchCount": 32, "deployCrossedRun": false,
  "batches": { "total": 32, "done": 30, "incomplete": 0, "failed": 1, "malformed": 1, "notReached": 0 },
  "scopes": { "total": 960, "read": 900, "stale": 0, "inFailedBatches": 60, "notReached": 0 },
  "documents": { "written": 12, "tombstoned": 0, "quarantined": 0, "unread": 0 },
  "http429": 3, "failedBatchIndexes": [7, 12], "exportMinutes": 11.4 }
```

- `packageSha256`, `functionVersion` and `allowlistSha256` come from the batch summaries. More than
  1 distinct value sets `deployCrossedRun: true` and lists the values.
- `batchSize` and `batchCount` come from `Acquire`.
- Where it goes: 1 log line `RAG_INGEST_RUN_SUMMARY`; `export.runSummary` in the input document;
  `lastRun` on `source#<source>` (written by commit, or by release with `attribute_exists(pk)`, so
  it never creates a watermark item). `contracts/source-record.contract.json` gains the optional
  `lastRun` map (owner question 6).

## 15.4 Per scope

E7's `RAG_INGEST_SCOPE_DONE` line, for sizing and for finding a slow project.

---

# 16. IAM

| Permission | ExportAll role | IngestAll role | Exporter role | Interim `SyncMachine` role |
|---|---|---|---|---|
| `lambda:InvokeFunction` | `:export`, `:release` of each exporter | `:release`, `:commit` of each exporter | none | `:export`, `:release`, `:commit` |
| Unqualified exporter ARN, `:*`, `*` | never | never | never | never |
| `states:StartExecution` | IngestAll ARN only | none | none | none |
| `bedrock:ListIngestionJobs`, `StartIngestionJob`, `GetIngestionJob`, `StopIngestionJob` | none | KB ARN only | as today | as today |
| `sns:Publish` | `OpsAlerts` | `OpsAlerts` | none | as today |
| `cloudwatch:PutMetricData` | none | `*` with `cloudwatch:namespace = RagIngestion/Sync` | none | as today |
| `dynamodb:*` | none | none | control table: today's actions, plus `UpdateItem` if missing (9.1) | none |

Resource policies (8.2): per exporter, 1 on the unqualified function (deny all) and 1 per alias
(deny all but the column's roles). The EventBridge schedule role may start `ExportAllMachine` only.

---

# 17. Failure modes

v2's S1 to S25 stay, with these corrections: S3, S16 release now also covers the Parallel catch
(9.3); S4 "about 61 min" becomes 1,060 + 760 s worst (12.4); S23 "90 polls" becomes 64; S24 is
replaced by M2 (the input carries no ARN). New rows:

| # | Failure | Blast radius | Detection | Gap |
|---|---|---|---|---|
| S26 | Revoked GitLab token: every batch fails. | GitLab this run. | Errors alarm once; 1 email; `ExportAllFailedExecutionsAlarm`. | none |
| S27 | 1 batch times out or crashes. | Its scopes; source `partial`. | Errors alarm; `failedBatchIndexes`. | none |
| S28 | A batch task fails while its Lambda still runs (a zombie). | The next batch waits up to 300 s for the claim, then fails `BatchClaimBusy`; at most 3 batches fail this way. | Run summary. | none |
| S29 | Deadline passes with batches left. | Those scopes wait; source `incomplete`. | `notReached`; `NotifyIncomplete`. | Expected during the first index. |
| S30 | A deploy crosses a run. | Later batches `AllowlistMismatch`; `deployCrossedRun`. | Errors alarm; run summary. | Process: deploy window. |
| S31 | `summarise` fails. | The source this run; release if no claim. | Email. | none |
| S32 | 1 scope larger than 1 invocation. | Several runs. | `BudgetStops-<source>`. | none (E2) |
| S33 | A compare over 500 paths. | 1 tree walk. | none needed | none (E5) |
| S34 | A 429 storm uses 1 invocation's retry budget. | That batch's scopes go stale. | `StaleProjects-<source>`; `http429`. | Low |
| S35 | A release meets a live claim. | Lease expires in 6 h, not now. | Log line. | none |
| S36 | Confluence sync state reaches tens of MB. | Slower batch starts. | `Duration`, `MaxMemoryUsed`. | Low |
| S37 | A first-index job passes 64 polls. | Stopped; that source fails this run. | Email with `pollChecks: 64`. | `[VERIFY]` throughput and stopped-job progress |
| S38 | **A batch returns a malformed summary (B1).** | That batch: `BatchMalformed`, `MalformedBatchSummary`; source `partial`. | Run summary `malformed`. | none |
| S39 | **A catch output has no `Error`.** | `BatchFailedUnnamed`, `UnnamedTaskError`. | Run summary. | none |
| S40 | **A caller invokes an alias it is not allowed to (H1).** | None: IAM denies before the code runs. | CloudTrail `AccessDenied`. | none |
| S41 | **A resource policy denies the machine itself (misconfiguration).** | Every sync this run. | `States.Permissions` -> failure path; G1 catches it before production. | Rollback: remove the policy (update, no interruption, F15). |
| S42 | **An action arrives through the wrong alias (code bug).** | That task fails `WrongInvokePath`; nothing written. | Errors alarm. | none |
| S43 | **The Map itself fails (for example output over 256 KiB).** | That source: `NotifyFailure` -> release -> `Failed`. | Email. | none (M3) |

---

# 18. Tests

## 18.1 Simulator additions (`tests/support/asl-simulator.ts`, 69a)

1. Virtual clock: a Wait adds its seconds; in a "worst" scenario each task attempt adds its
   `TimeoutSeconds` and each retry adds its maximum wait from `SYNC_TIMING`.
2. Retries replayed and counted (each retrier has its own counter, F10).
3. `And` evaluates in order and stops at the first false rule (F11); `Or` the same at the first
   true.
4. Operators: `IsNumeric`, `IsString`, `IsBoolean`, `IsTimestamp`, `NumericEqualsPath`,
   `TimestampGreaterThanEqualsPath`.
5. Catch: `States.ALL` matches all but `States.Runtime` and `States.DataLimitExceeded`; a named
   `States.DataLimitExceeded` matches (F10).
6. Context paths: `$$.State.EnteredTime` (from the virtual clock), `$$.Map.Item.Index`,
   `$$.Map.Item.Value`; `ItemsPath` from a path; `States.ArrayGetItem`.
7. Path recorder for `transitionsOf` and `historyEventsOf`.

## 18.2 Cases (`tests/fitness/sync-machines.fitness.test.ts`)

v2 cases 1 to 20 stay (case 18 adds "entry carries `exportFunctionArn`"; case 19 now walks
`SourceOutcome?`). New:

| # | Case | Expected |
|---|---|---|
| 21 | 32 GitLab and 13 Confluence batches done | both `Ok-*`; 1 IngestAll document; no SNS in any Map |
| 22 | GitLab batch 7 fails (catch with `Error`) | `BatchFailed`; batch 8 runs; `ok` with `partial`; IngestAll commits |
| 23 | Every GitLab batch fails | `NotifyFailure-gitlab` -> release -> `Failed-gitlab`; Confluence unaffected |
| 24 | Batch 3 `incomplete`; deadline passes before batch 20 | `BatchNotReached` for 20-31 with no `ExportBatch` call; `Incomplete-gitlab` |
| 25 | `Acquire` returns `sourceLocked` | `NotifyConflict`, `Skipped`; no Map |
| **26** | **B1: batch 7 succeeds with each malformed output:** `null`, `{}`, `[]`, `"text"`, `{"batchIndex": "7"}`, `{"batchIndex": 99}`, `{"batchIndex": 7}`, `{"batchIndex": 7, "status": "weird"}`, `{"batchIndex": 7, "status": 3}` | each: `BatchMalformed-gitlab` with `error == "MalformedBatchSummary"`; **batch 8 runs**; **Confluence reaches `Ok-confluence`**; no `States.Runtime`; IngestAll document produced |
| **27** | **M3: batch 7 is caught with each shape:** `{Error, Cause}`, `{Error}`, `{Cause}`, `{}` | the first 2: `BatchFailed`; the last 2: `BatchFailedUnnamed`; batch 8 runs; Confluence unaffected |
| 28 | Batch 7 raises `States.DataLimitExceeded` | `CaughtErrorNamed?` -> `BatchFailed`; batch 8 runs |
| 29 | The Map raises `States.DataLimitExceeded` | Map catch -> `NotifyFailure-gitlab` -> release -> `Failed-gitlab`; Confluence unaffected |
| 30 | **M1: both IngestAll sources at every bound** (16 slot checks at 10 s, 7 start failures at 30 s, 64 polls, commit path with every retry) | source 2 reaches its Pass at exactly `ingestAllBoundSeconds` = 13,724 s; below 14,400 |
| 31 | Every `GetIngestionJob` throttles | `PollBudgetLeft?` reaches `StopIngestionJob` after 64 checks |
| 32 | `Acquire` returns `acquired: true` without `deadline`, or with an empty `batches` | `Acquired?` default -> `NotifyFailure`; no `States.Runtime` |
| 33 | `Exports` Parallel fails (forced) | `ReleaseLeasesStillHeld-*` -> `NotifyExportsAborted` -> `ExportsAborted` |
| 34 | M2: input with `exportFunctionArn` or `dataSourceId` | `InputRejected` |
| 35 | History and cost | `historyEventsOf(worst) < 20,000` per machine; `transitionsOf(steady)` equals the cost table input |
| 36 | ExportAll at every bound | ends by `exportAllBoundSeconds` = 4,662 s; below 5,400 |

The same cases 21-29 run against the **interim** machine in 69c (the subgraph is shared).

## 18.3 Structural assertions

1. **Every Map iteration in both machines ends in a Pass**: a graph walk from `StartAt` finds no
   terminal state that is not `Type: Pass`, no Fail, no Succeed, no Task with `End`.
2. Every Task inside a Map iteration or a Parallel branch has a Catch; its catchers include
   `States.DataLimitExceeded` and end with `States.ALL`.
3. `BatchMalformed-<s>` has a literal `error: "MalformedBatchSummary"` and reads no path but
   `$.index`.
4. `BatchFailed-<s>`'s only predecessor is `CaughtErrorNamed?-<s>`; `$.error.Error` appears in no
   other state's parameters.
5. Every `Choice` comparison on a path that a Task or a Catch writes sits behind an `IsPresent` on
   the same path, earlier in the same `And` (a static scan).
6. `Exports` catch leads to `ReleaseLeasesStillHeld-<first>`; `ExportsAborted` is reachable only
   through `NotifyExportsAborted`.
7. Every Task has `TimeoutSeconds` and `Retry` equal to `SYNC_TIMING.tasks` (both machines and the
   interim machine).
8. `StartIngestAll.Name.$`, every Map `owner.$` and every Lambda payload `owner.$` equal
   `$$.Execution.Name` (Codex v2 M3).
9. `ExportBatch-<s>` has no `Retry`. `ListIngestionJobs-*` and `GetIngestionJob` have no `Retry`.
10. 23 states per source in ExportAll (Codex v2 L3).

## 18.4 Timing and gate tests (`tests/fitness/sync-cadence.fitness.test.ts`)

- `ingestAllBoundSeconds(SYNC_TIMING, N) <= INGEST_ALL_TIMEOUT` for the configured `N`.
- `exportAllBoundSeconds(SYNC_TIMING) <= EXPORT_ALL_TIMEOUT`.
- `EXPORT_ALL_TIMEOUT + INGEST_ALL_TIMEOUT + LEASE_MARGIN == SOURCE_LEASE`; `LEASE_MARGIN >= 16 min`.
- Polls per source give at least 30 min of waits.
- `maxBatchesPerSource x MAX_BATCH_SUMMARY_BYTES <= 128 KiB`.
- **H3:** each source's batch size satisfies the 25 % and 10 % rules for the values in
  `sync-measurements.json`. Today the file holds the assumptions (6.6 s, 7.7 s) and
  `recordedIn: null`, so 30 and 10 pass and 40 fails.

## 18.5 IAM synth assertions (`tests/fitness/sync-iam.fitness.test.ts`)

Walk every `AWS::IAM::Policy` and every `AWS::Lambda::ResourcePolicy` in the synthesized stack:

1. Every statement with `lambda:InvokeFunction` on an exporter names only alias ARNs, and only the
   aliases in the role's column (16). No statement names the unqualified ARN, `:*` or `*`.
2. Per exporter: exactly 4 `AWS::Lambda::ResourcePolicy` resources (unqualified, `export`,
   `release`, `commit`); each is 1 Deny for `Principal: *` on `lambda:InvokeFunction`; the
   condition role list equals the column; the unqualified one has no condition.
3. No `AWS::Lambda::Permission` on any exporter (F15). No `NightlySchedule` rule.
4. Only the ExportAll role has `states:StartExecution` on IngestAll; only the schedule role has it
   on ExportAll.
5. The exporter role has no `lambda:InvokeFunction`.

## 18.6 Python (`ingestion/tests/`)

E1 to E11 as listed in 10.2; `test_source_record.py`: `acquire_run` (fresh, mine, other owner,
expired); the claim (busy then free within 300 s, busy past 300 s, lost, expired, same owner);
release and commit refuse under a live claim; `lastRun` never creates an item; `summarise` outcome
table (11), 1 test per row, plus malformed batch entries; every batch summary at most 1,024 bytes;
`test_handler.py`: each action on each alias, the unqualified ARN, a version number, a missing
`action`.

---

# 19. Build order (closes H2)

## 19.1 The order and why

**Plain statement:** the GitLab permanent failure is cured only by batch-scoped invocation. The
first ticket that ships it is **69c**. Tickets 69a and 69b do not cure GitLab and say so.

| Order | Ticket | What it ships | Cures GitLab loop? | Deploys | Days |
|---|---|---|---|---|---|
| 1 | **69a** | `SYNC_TIMING` and its functions, `sync-steps.ts` builders, simulator additions (18.1), `sync-measurements.json`. Template identical. | No | no change | 1.75 |
| 2 | **69b** | Exporter protocol in Python: actions (10.1), `acquire_run`, the claim, claim conditions, E1-E11, run summary. Legacy no-action export and unqualified settle kept for today's machine. New actions refuse every invoke until 69c adds the aliases. | **No.** E2 fixes the Confluence large-space loop on today's machine; nothing else changes. | Python only | 3 |
| 3 | **69c** | **The cure.** 3 aliases and 4 resource policies per exporter; the `NightlySchedule` rule removed; today's machine uses `exportBatches()` and the `commit`/`release` aliases; legacy export path removed; deadline 45 min; sizes 30 and 10; the `deploy:review` gate rule (20.1); IAM synth assertions; cases 21-29 on the interim machine. | **Yes** | dev only, until G1 | 2 |
| 4 | **69d** | Gate G1: the scale proof in dev (20.2). Fills `sync-measurements.json`; resets sizes by the rule. G1 lifts: 69c may deploy to production. | (proves it) | dev; then production of 69c | 1.5 |
| 5 | **69e** | `export-all-construct.ts` (unwired), reusing `exportBatches()`; the Parallel catch release chain. | - | no change | 1.5 |
| 6 | **69f** | `ingest-all-construct.ts` (unwired): `LoadConfig`, `PollBudgetLeft?`, timeouts and retriers from `SYNC_TIMING`, case 30. | - | no change | 2.25 |
| 7 | **69g** | Input contract v2, `CONTEXT.md` terms, wiring and cutover (`sync-workflow-construct.ts` deleted), resource policies switch to the ExportAll and IngestAll roles, alarms 27 -> 30, runbook, failure modes, diagrams, slide, `DEPLOYER.md`. | - | dev; production after G2 | 2.75 |
| 8 | **69h** | Gate G2: Shape C proof in dev (v2 proofs A, B, C and the `TestState` items) plus the company-account measurements recorded by the deployer. | - | evidence | 1.5 |
| | | Codex correction allowance | | | 2 |
| | | **Total** | | | **about 18.25** |

Every ticket runs all 4 green-checkpoint commands and records the counts.

Mapping from v3 letters: v3 69a -> 69a; v3 69g -> 69b (protocol) plus 69c (cure); v3 69f -> 69d
(G1) plus 69h (G2); v3 69b -> 69e; v3 69c -> 69f; v3 69d and 69e -> 69g. Letters now follow the
build order (AGENTS.md: tickets numbered in build order).

Alternatives considered for the order:

| Alternative | Why rejected |
|---|---|
| v3 order: engine first, Map only with Shape C (69e/69g) | The cure would ship last, about 12 days in, after the deployer's first real sync hits the loop. |
| A resumable listing in the GitLab adapter as the first cure | It needs a listing cursor in the sync state (a second protocol). Steady state of 960 projects in 1 invocation keeps only about 3 min of room and fails under Free-plan pacing (2.3). The Map makes it unnecessary. |
| Build ExportAll first and wire it to today's ingestion | It would need a temporary hand-off from ExportAll into today's machine: a third shape to build, test and delete. |

## 19.2 Deployability after every merge

69a changes no resource. 69b changes Python only; today's machine still sends legacy payloads,
which 69b keeps. 69c is a dev cutover of the export path, blocked from production by G1. 69e and
69f add unwired constructs. 69g is the only Shape C cutover, blocked from production by G2.

## 19.3 Decision-log entries

D-121 is taken (allowlist files). The chief of staff assigns numbers at dispatch: 69b (exporter
batch protocol and the claim), 69c (aliases, deny policies and the interim batch Map), 69d (G1
evidence), 69e (ExportAll), 69f (IngestAll and the slice), 69g (Shape C cutover, with the
alternatives the ticket requires), 69h (G2 evidence).

---

# 20. Gates and the live proof (closes M4)

## 20.1 The gates

| Gate | Blocks | Lifts when | Mechanism |
|---|---|---|---|
| **G1** | Any production deploy that contains the batched export (69c onward) | `docs/verification-<date>.md` records every G1 item (20.2) and `sync-measurements.json` names that file in `recordedIn` | A blocking rule in `pnpm run deploy:review` (the production pipeline's review step): it refuses when `recordedIn` is `null`. Dev deploys are not affected. |
| **G2** | Production cutover to Shape C (69g); any batch size above 30 or 10 | G2 items recorded (20.3) | The same rule reads a second field, `shapeCRecordedIn`; the H3 fitness test reads the measured p95. |

Why a code gate, not a note: the deployer follows `DEPLOYER.md` and changes only
`deployment/production.json`. A rule in the existing review step stops a production deploy without
relying on anyone reading this document. Alternative: a runbook line only. Rejected: Codex M4 asks
that wiring "stays blocked", and a line blocks nothing.

## 20.2 G1: the scale proof in dev (ticket 69d)

Dev has a placeholder GitLab token, so dev uses about 100 public gitlab.com projects with a dev
token (owner question 4), `batchSize` 5 (20 batches), and a 10 min deadline so that deadline and
E2 stops happen on purpose.

G1 records, with execution ARNs and quoted history events:

1. Per-scope listing and fetch duration, p50 and p95, from `RAG_INGEST_SCOPE_DONE` (A1, A2, A3).
2. 429 count per batch and per run (`http429`).
3. `ExportBatch` duration p50 and p95 (Lambda `Duration`).
4. Ingestion job duration and chunks per minute for each job.
5. **A forced failed batch:** 5 unreadable project paths placed last in the sorted list, so the last
   batch fails closed (every scope stale). Expect: `BatchFailed`, the source `partial`, the batch
   before it done, the other source at its outcome, `IngestionExportErrorsAlarm` in ALARM (closes
   `[VERIFY]` 14).
6. A malformed summary is not forceable live; cases 26 and 27 cover it offline.
7. A `notReached` batch resumes next run.
8. The alias matrix: invoke each alias as the machine role (allowed), as the operator role (denied),
   and the unqualified ARN (denied); log `invoked_function_arn` (closes `[VERIFY]` 12, 13).
9. The run summary carries `packageSha256`, `functionVersion`, `batchSize`, `batchCount`.
10. `historyEventsOf` against the real history length (within 10 %).
11. `TestState` on `DeadlinePassed?` with a real `$$.State.EnteredTime` and an exporter deadline.

Then the builder recomputes the batch sizes with the item 1 rule from the p95 values, and checks
`EXPORT_DEADLINE` against the measured job throughput. If p95 listing exceeds 6.6 s, the GitLab
size drops below 30.

## 20.3 G2: Shape C and the company account (ticket 69h)

1. In dev: v2 proofs A (exports overlap, jobs in sequence), B (forced GitLab 401 still indexes
   Confluence), C (a busy Knowledge Base; `STOPPING`; repeat `clientToken`), and the `TestState`
   items of section 22.
2. In the company account, by the deployer, on the real lists, with the G1-approved sizes: the same
   measurements as G1 items 1-4 and 9, runs to the first full index, and whether a stopped job
   keeps what it indexed.
3. Only then: Shape C to production, and any size increase (40 needs p95 listing at most 5.06 s).

---

# 21. Migration and rollback

## 21.1 Files

| File | Change | Ticket |
|---|---|---|
| `infra/constructs/sync-timing.ts` | New: `SYNC_TIMING`, bound and count functions | 69a |
| `infra/constructs/sync-steps.ts` | New: `notify()`, `settle()`, `failurePath()`, `exportBatches()` | 69a, 69c |
| `infra/constructs/sync-measurements.json` | New: assumptions now, measurements after G1/G2 | 69a, 69d, 69h |
| `tests/support/asl-simulator.ts` | Moved and extended | 69a |
| `ingestion/common/{handler,lease,engine,http}.py`, adapters, `config.py` | Protocol, claim, E1-E11 | 69b |
| `infra/constructs/python-export-lambda.ts` | Aliases, resource policies, `NightlySchedule` removed | 69c |
| `infra/constructs/sync-workflow-construct.ts` | Interim: `exportBatches()`, alias settle | 69c; deleted 69g |
| `infra/constructs/export-all-construct.ts`, `ingest-all-construct.ts` | New | 69e, 69f |
| `contracts/ingest-all-input.contract.json`, `contracts/source-record.contract.json` | New; `lastRun` | 69g |
| Deploy review rule | G1/G2 | 69c |
| Docs (`docs/RUNBOOK.md`, `docs/system/*`, `DEPLOYER.md`, slide, `CONTEXT.md`) | As v2 7.1, plus "First full index" and S26-S43 | 69g |

## 21.2 Deploy window

Outside 02:45-09:15 and 14:45-21:15 UTC (each 03:00 or 15:00 start, minus 15 min, plus the 6 h
lease), with no RUNNING execution on any sync machine. Required: `DeleteStateMachine` stops running
executions (v2 7.3).

## 21.3 Rollback

- **69c (interim):** redeploy the commit before 69c inside the window. The aliases, policies and
  the interim subgraph go; today's legacy path returns with 69b's Python, which kept it. Leases held
  by a batched run expire within 4 h.
- **69g (Shape C):** redeploy the commit before 69g. The interim machine returns. Leases expire
  within 6 h; do not delete them by hand.
- **A broken resource policy (S41):** remove or fix the `AWS::Lambda::ResourcePolicy` (an update
  without interruption, F15).
- No data migration in any direction: `FreshnessTable`, `CorpusBucket` and the Knowledge Base keep
  their shape. The claim attributes are ignored by the old code.

---

# 22. Facts to verify

Closed by v4 from primary sources: `MaxAttempts` semantics (F10); `And` short-circuit (F11);
qualified ARNs in IAM (F13); Deny in Lambda resource policies and the CloudFormation resource
(F14, F15); CDK 2.277 `CfnResourcePolicy` (F15); `aws:PrincipalArn` for roles (F17); negated
operators on a missing key (F18); catching `States.DataLimitExceeded` (F10); local asset staging
(D-121, `stageAsset`).

Still open (each with the gate that closes it):

1. API latency, p50 and p95: gitlab.com and Confluence (G1, G2).
2. Corpus shape A3-A8 (G2; owner question 3).
3. Job throughput and steady job duration (A9) (G1, G2).
4. Whether a stopped job keeps what it indexed (G2).
5. Whether a job reads unchanged S3 objects (the largest steady cost) (G2).
6. Atlassian burst limits for API tokens (G2).
7. The company GitLab: gitlab.com or self-managed; its plan (owner question 3).
8. Ireland prices; no Bedrock ingestion charge beyond embeddings.
9. `States.ArrayGetItem($.config, $$.Map.Item.Index)` in `ItemSelector` (`TestState`, G2).
10. `TimestampGreaterThanEqualsPath` between `$$.State.EnteredTime` (milliseconds) and the
    exporter's deadline string (`TestState`, G1 item 11).
11. Catch output always carries `Error` (the design does not depend on it).
12. `invoked_function_arn` carries the alias when Step Functions invokes the alias ARN (G1 item 8).
13. The deny matrix behaves as designed, including the unqualified-ARN policy (G1 item 8).
14. An alias invocation error counts in the function-level `Errors` metric (G1 item 5).
15. CDK `LambdaInvoke` with an alias grants only the alias ARN (synth test).
16. Events per state type in `historyEventsOf` (G1 item 10).
17. The 60 s state-transition allowance per slice (G2 timestamps).
18. A 10 MB sync state decodes within 2 s at 512 MB.
19. `dynamo-freshness-gate.ts` ignores `lastRun`.
20. CloudWatch Logs cost.
21. From v2: a busy KB returns `ConflictException`; `STOPPING` holds the slot; `clientToken`
    lifetime; the `ExecutionAlreadyExists` error name; `SnsPublish` dynamic subject; a new alarm
    starts in OK; old histories stay readable; indexed `IsPresent` paths (G2).

---

# 23. Open questions for the owner

1. **Interim mitigation (new).** Until 69c reaches production, a first real sync with all 960
   projects loops (2.1). Should the deployer's first real sync use at most 300 projects (listing
   about 450 s, so it finishes and catches up), or wait for 69c? **Recommendation: 300 projects.**
   It measures real latency early and cannot loop.
2. **Build order (replaces v2 question 4 and v3 question 8).** v2's answer was "69a-69c now, the
   rest after the deployer's first real sync". **Recommendation: build 69a-69d now** (the cure and
   its gate), then 69e-69h. Waiting would leave GitLab unindexable at company scale.
3. **Corpus numbers and GitLab type.** Can the deployer give Markdown files per project, pages per
   space, the largest space, the GitLab plan, and whether GitLab is gitlab.com or self-managed
   (`production.json` holds a placeholder URL)? They set sizes and pacing.
4. **Dev load test.** May dev index about 100 public gitlab.com projects (deleted after the proof)?
   G1 needs it. **Recommendation: yes.**
5. **Lease 6 h** (ExportAll 90 min, IngestAll 4 h, margin 30 min; freshness alarm 20 h).
   **Recommendation: yes** (12.6).
6. **`lastRun` in the source record** (changes `contracts/source-record.contract.json`).
   **Recommendation: yes.**
7. **Export deadline 45 min** (was 60): Confluence first index takes 8 runs, not 6.
   **Recommendation: yes** (X1).
8. **Remove the disabled `NightlySchedule` rule** from both exporters. Required to use deny
   policies (F15). **Recommendation: yes.**
9. **The production gate in `deploy:review`** (20.1). **Recommendation: yes.**
10. **Serial batches per source** (V3). **Recommendation: yes.**
11. **Optional hardening:** fixed machine names so each role's trust policy can require
    `aws:SourceArn` (8.4). **Recommendation: not now**; revisit if the account gains more admins.
12. Still open from v2, recommendations unchanged: an all-skipped run succeeds; a partial export
    failure fails ExportAll after it starts IngestAll.

Closed since v3: Confluence in a bundled file, and where the real lists live (both settled by
D-121).

---

# 24. Alternatives rejected (summary)

| Alternative | Why rejected | Section |
|---|---|---|
| Distributed Map | Not needed at 3 % of the history limit; extra grants; 45 children per run | V2 |
| Parallel batches within a source | Sharded state, about 4 more days, little gain under per-user limits | V3 |
| Engine-only fix for GitLab | Cannot interrupt the listing | 2.4 |
| Resumable GitLab listing as the cure | A second protocol; 3 min steady-state room | 19.1 |
| 1 `BatchFailed` for both malformed and caught | Reads a path that may not exist (B1) | 5.4 |
| `BatchClaimBusy` retried by Step Functions | Multiplies the 960 s timeout | V6 |
| Separate functions per action | 4 more functions and alarms for the same isolation | 8.4 |
| Identity policies only | Same-account Allow in either policy suffices (F16) | 8.4 |
| Retries inside counted loops | The loop bound grows with the retry count | 12.4 |
| 60 min deadline | ExportAll bound 92.7 min > 90 | 12.5 |
| 1 machine with a Parallel export state (Shape B); a child per source (Shape A); 2 schedules; a DynamoDB semaphore; an EventBridge hand-off; a `.sync` start | As v2 section 10 | v2 |
