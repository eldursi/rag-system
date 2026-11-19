# Design 69 workthrough (2026-11-19): v4.1 against the code, the owner answers, a leaner build

Status: design notes for the owner and the chief of staff. This file changes no code and does not
edit `design-69-sync-shape-c-v4.md`. It does not replace v4.1. It lists what v4.1 must change before a build.

- Code read at HEAD **`1e234f2`** (branch `feat/scale-and-context`). The working tree has
  uncommitted edits. I read the design file as it is in the tree, with §23 question 15
  (Map versus Parallel) already present.
- `[VERIFY]` marks a claim that no primary source or live run confirms.
- "Lock" means the source lock (`lock#<source>`). Built code names such as `DynamoSourceLease` stay as they are.

---

## 0. Owner answers 2026-11-19 (inputs to this file)

| § 23 | Owner answer | Effect on this file |
|---|---|---|
| Q1 | No full real sync now. The 300-project limit is moot for now. | The cure is no longer urgent. 69c stays, for risk reduction (section 3.1). |
| Q2 | Build all of 69: the batch fix and a resilient setup. | Section 3 gives the full order. |
| Q3 | GitLab is gitlab.com. The plan and the corpus numbers are unknown. Size for the strictest gitlab.com limits. | Sizing in section 2, Q3. Pacer 80 requests a minute. GitLab batch size 20. |
| Q4 | No load test. Remove G1 and every step that depends on it. | Section 3 has no G1 and no load test. Rate-limit arithmetic sets the sizes, not measured latency. |
| Q5 | Lock 6 h: yes. | Kept. |
| Q6 | `lastRun`: yes, but no redundancy. Audit it. | Section 2, Q6: **drop `lastRun`**. Section 2.1 lists 9 more overlaps. |
| Q8 | Remove `NightlySchedule`: yes. The rule "never mix `Permission` and `ResourcePolicy` in 1 deploy" is now an `infra/AGENTS.md` gotcha (commit `fa7a5f2`), not a gate, with no deployer record. | Section 2, Q8: **identity policies only**. If hardening comes later, it is 2 ordinary reviewed releases. |
| Q9 | No code in the production deploy path. Remove `validateSyncGates`, `sync-measurements.json`, `REQUIRED_SYNC_GATES`, the `policyStageA` record and the G1/G2 gates. None exists in code at HEAD. | Section 2, Q9: gone from every ticket. Tests and the reviewed CI diff carry the evidence. |
| - | The twice-daily schedule (`SYNC_SCHEDULE_HOURS_UTC = [3, 15]`) stays in every shape. | 69c keeps it on today's machine; 69g moves the same 2 rules to ExportAll. |

Q7 and Q10 to Q15 have no owner answer yet. Section 2 recommends a default for each.

**The 45 min export deadline and the 15 min Lambda timeout.** 1 state machine run calls the exporter Lambda many times, 1 call per batch, and each call must finish inside the 15 min Lambda timeout. The 45 min deadline is a limit on the whole export stage of that run: after it, the Map starts no new batch, and the unfinished batches wait for the next scheduled run.

---

## 1. Gaps between design v4.1 and the code at `1e234f2`

Each row cites a file and symbol at HEAD. "Fix" says what v4.1 or the ticket must add.

| # | Gap | Evidence at HEAD | Fix |
|---|---|---|---|
| **Gap 1** | Removing `NightlySchedule` breaks a fitness test. v4.1 never says so. | `tests/fitness/sync-cadence.fitness.test.ts`, test "leaves the exporters own schedules disabled, so there is one sync owner": `expect(disabled.length ...).toBeGreaterThan(0)`. The rule comes from `addPythonExportLambda` (`new Rule(scope, 'NightlySchedule', ...)`, `infra/constructs/python-export-lambda.ts`). | The ticket that removes the rule replaces this assertion with "no `AWS::Events::Rule` targets an exporter", plus a decision-log entry (AGENTS.md rule 9: fitness tests change only with a recorded decision). Also remove the `schedule` and `scheduleEnabled` props from `IngestionConstruct` and `ConfluenceIngestionConstruct`, and their callers in `infra/ingestion-stack.ts`. |
| **Gap 2** | The interim machine change (v4.1 69c-B) breaks a second fitness test. The v4.1 file table (§21.1) does not list it. | `tests/fitness/stack-ownership.fitness.test.ts`, test "each source is leased before export and released only after the watermark decision". It pins `"Export-<b>"`, `"SourceOwned-<b>"`, `"Variable":"$.<b>Export.sourceLocked"`, and the exact payload `{"action":"release","owner.$":"$$.Execution.Name"}`. v4.1 replaces `Export-<s>` with `Acquire-<s>` ... and adds `source` to the release payload (§5.1). | List the test in the 69c ticket. Rewrite it to the new state names, with a decision-log entry. Keep its 3 invariants: owner is `$$.Execution.Name`; a locked source neither indexes nor releases; the workflow writes no DynamoDB item. |
| **Gap 3** | The 6 h lock breaks 2 more tests and 3 derived constants. v4.1 names the new numbers but not the code they replace. | `SOURCE_LEASE_SECONDS = SYNC_MACHINE_TIMEOUT.toSeconds()` and `MAX_HEALTHY_WATERMARK_SILENCE_HOURS = gap + SYNC_MACHINE_TIMEOUT.toHours()` (`infra/constructs/sync-workflow-construct.ts`). `tests/fitness/env-contract.fitness.test.ts` asserts `SOURCE_LEASE_SECONDS == SYNC_MACHINE_TIMEOUT`. `sync-cadence.fitness.test.ts` uses `SYNC_MACHINE_TIMEOUT` 3 times. Today: lock 4 h, freshness window 18 h. | In the cutover ticket, define 1 exported constant, `SOURCE_LOCK = EXPORT_ALL_TIMEOUT + INGEST_ALL_TIMEOUT + LOCK_MARGIN` (6 h). Derive the lock, the healthy silence (12 + 5.5 = 17.5 h) and the freshness window (ceil(19.5 / 2) x 2 = **20 h**) from it. Change the 3 tests with 1 decision-log entry. |
| **Gap 4** | The shared batch subgraph cannot drop into today's machine as v4.1 §4.2 describes. | (a) Name clash: today's `buildBranch` creates `NotifyFailure-<n>`, `NotifyConflict-<n>` and `ReleaseLockOnFailure-<n>`. The v4.1 subgraph (§5.2) creates states with the same names, and CDK refuses duplicate state ids. (b) The subgraph ends in `Ok-<s>` etc. as `Pass, End`. Today's machine is 1 sequential chain, so these must link on to the next state. (c) Today's index path reads `$.<n>Export` (`SourceOwned-<n>`, `ExportComplete-<n>`, the `CommitSource-<n>` payload). §4.2 says `$.export`. | `exportBatches()` takes its continuations as arguments: `{onOk, onIncomplete, onSkipped, onFailed, exportPath}`. In Shape C they are the branch-end Passes. In the interim they are today's states. The subgraph owns no `NotifyFailure`; the caller passes it in. A structural test synthesizes both machines with the same builder. |
| **Gap 5** | Today's `ExportComplete-<n>` Choice has no `IsPresent` guard. In the interim, `$.<n>Export` comes from `summarise`, a new Lambda action. A missing `exportComplete` would raise `States.Runtime`. No Catch can take that error. | `Condition.booleanEquals('$.<n>Export.exportComplete', true)` with no `isPresent` (`buildBranch`, `sync-workflow-construct.ts`). v4.1 `SourceOutcome?` checks `IsPresent $.summary.export`, not `.exportComplete`. | Guard `ExportComplete-<n>` in 69c. Or make `SourceOutcome?` also require `IsPresent $.summary.export.exportComplete`. v4.1 structural item 18.3.5 would catch it, but only if it also runs on the interim machine. |
| **Gap 6** | The claim needs `dynamodb:UpdateItem`. The exporter role does not have it. v4.1 calls 69b "Python only" (§19.1) but also says "69b checks and adds it" (§9.1). | `grantSourceLease` grants only `dynamodb:GetItem`, `PutItem`, `DeleteItem` on `lock#<s>` and `source#<s>` (`infra/constructs/python-export-lambda.ts`). | 69b adds `UpdateItem` to `grantSourceLease`, keeping the `LeadingKeys` condition. It is an infra change, so 69b runs `pnpm run check` (synth) and says "Python and 1 IAM line". |
| **Gap 7** | Dev cannot show both sources at once. Dev has 1 GitLab project, a placeholder token and **no Confluence source**. | The deploy 11 flags (handoff) set `gitlabProjects=meridian/handbook` and no `confluenceSpaces`. Ticket 69 says the dev GitLab token is a placeholder (a 401 is expected). Ticket 69 "Done when" ("a forced GitLab 401 still indexes Confluence") needs 2 live sources. | Optional: ask the owner for 1 dev Confluence space and token, a wiring check, not a load test (Q4). Without it, prove source isolation offline (simulator case 23) and change that "Done when" line to say so. |
| **Gap 8** | The design is inconsistent about Q15. IngestAll already uses the runtime-data pattern that Option A proposes for ExportAll. | v4.1 §6.2 to 6.3: `IngestSources` is a Map over sources. `LoadConfig` supplies ARNs, and `CommitSource` uses `FunctionName.$`. State names there carry no source. | Q15 must say why the 2 machines differ (section 2, Q15). Also: CDK `LambdaInvoke` needs an `IFunction`, so `FunctionName.$` needs `CallAwsService` (`lambda:invoke`) or a `CustomState`, and an explicit IAM grant `[VERIFY in synth]`. |
| **Gap 9** | v4.1 builds its IAM design on aliases. Without aliases (Q8, section 2), several parts fall away. | `context.function_version` is `$LATEST` for an unqualified invoke, so the run summary's `functionVersion` (E10, §15.3) says nothing. `WrongInvokePath` (§8.2 layer 3) needs a qualifier. | If the owner accepts Q8 below, delete E10's `functionVersion`, `WrongInvokePath`, S40 to S42 and S45, and `[VERIFY]` items 12, 13, 15, 25 and 26. |

Checked, and v4.1 agrees with the code:

- Today's machine has 33 states (15 per branch x 2, plus 3). `buildBranch` matches v4.1 §5.5.
- The alarm pin lists 27 alarms, 6 of them `SyncWorkflow*` (`tests/fitness/alarm-names.fitness.test.ts`). This matches v4.1 §15.1.
- `run_sync` lists every scope before the first time check: `changes = adapter.list_changes(prior)` at `engine.py:494`, then the check at line 504. v4.1 §2.1 cites lines 492 to 494 and 503 to 509, which is close enough.
- `run_export` treats any event with `action` as a settlement (`handler.py:41`). This matches §8.1.
- v4.1 `[VERIFY]` 14 is now closed: "By Function Name (`FunctionName`) – View aggregate metrics for all versions and aliases" (https://docs.aws.amazon.com/lambda/latest/dg/monitoring-metrics-view.html). `metricErrors()` uses that dimension. With no aliases (Q8), the point is moot.

---

## 2. The §23 questions

### AWS facts used here (read 2026-11-19 through the AWS docs MCP)

| # | Fact | Source |
|---|---|---|
| W1 | Inline Map "supports up to 40 concurrent iterations"; its history is added to the parent's. Use it if the history "won't exceed 25,000 entries". | https://docs.aws.amazon.com/step-functions/latest/dg/state-map-inline.html |
| W2 | Distributed Map: "up to 10,000 parallel child workflow executions", each with its own history. Use it when the data exceeds 256 KiB, the history exceeds 25,000, or you need more than 40 concurrent iterations. | https://docs.aws.amazon.com/step-functions/latest/dg/state-map.html |
| W3 | `MaxConcurrency`: "a value of 10 limits your Map state to 10 parallel iterations"; 0 is the default (maximum). | https://docs.aws.amazon.com/help-panel/step-functions/latest/console/map-max-concurrency-inline.html |
| W4 | Execution history: 25,000 events, a hard quota. At the limit the execution fails unless event 25,000 is `ExecutionSucceeded`. | https://docs.aws.amazon.com/step-functions/latest/dg/service-quotas.html, https://docs.aws.amazon.com/step-functions/latest/dg/sfn-best-practices.html |
| W5 | Payload: 262,144 bytes (256 KiB) per task, state or execution input or output. | Same quotas page (v4.1 F1). The MCP chunk showed this number on an AWS Solutions page. |
| W6 | Pricing: "a state transition each time a step of your workflow is executed ... including retries"; 4,000 free a month. | https://aws.amazon.com/step-functions/pricing/ |
| W7 | Parallel: "If any branch fails ... the entire Parallel state is considered to have failed and all its branches are stopped." Invoked Lambda functions keep running. | https://docs.aws.amazon.com/step-functions/latest/dg/state-parallel.html |
| W8 | Inline Map: "the failure of any Map state iteration causes the execution to fail. All the iterations stop." | https://docs.aws.amazon.com/help-panel/step-functions/latest/console/map-error-handling.html |
| W9 | `QueryLanguage` can be set per state. A JSONPath machine may hold JSONata states. A top-level JSONata machine may not hold JSONPath states. | https://docs.aws.amazon.com/step-functions/latest/dg/transforming-data.html, CDK `QueryLanguage` reference |
| W10 | A customer-managed Knowledge Base: 5 data sources per KB, 1 concurrent ingestion job per KB (Managed KB: 200 and 50). | https://aws.amazon.com/blogs/machine-learning/migrate-to-amazon-bedrock-managed-knowledge-base-with-your-coding-agent/ (table), https://docs.aws.amazon.com/bedrock/latest/userguide/kb-managed-quotas.html |
| W11 | Lambda `FunctionName` metrics aggregate all versions and aliases. | https://docs.aws.amazon.com/lambda/latest/dg/monitoring-metrics-view.html |
| W12 | gitlab.com: 2,000 authenticated API requests a minute per user; `/api/v4/projects/:id` 400 a minute. Free plan burst 100 a minute ("Whichever limit is lower applies"). Proposed Free limits, no date: 5,000 an hour sustained per user, 100 a minute burst per user, 400 a minute per top-level group. | https://docs.gitlab.com/user/gitlab_com/rate_limits/ (fetched 2026-11-19). Whether the 100 a minute burst is already in force on Free is unclear on the page `[VERIFY]`. |

### Q1. Interim limit of 300 projects

- **Owner:** moot. No full real sync now.
- **Recommendation:** close the question. Keep the AGENTS.md gotcha ("960 projects never finish") until 69c ships.
- **Evidence for later:** 300 projects list in about 450 s only if the mean listing is at most 2.7 s per project (810 s / 300). At the v4.1 p95 assumption (6.6 s) they loop. So 300 was never a safe number at p95; at most 120 is.
- **Alternative:** a first real sync of at most 120 projects before 69c. Nobody needs it now.
- **Owner must decide:** nothing.

### Q2. Build order

- **Owner:** build all of 69.
- **Recommendation:** the 6 slices in section 3 (69a, 69b, 69c, 69e, 69f, 69g; 69d and 69h were the removed gates). 69c (the batch Map on today's machine) stays the first deployable change. The lean design (Q4, Q8, Q9, Q13, Q14, section 2.1) cuts about 6.5 build days, from about 20 to about 13.5.
- **Alternative A:** skip the interim and build Shape C directly. It saves about 1 day (the interim wiring and 1 rewrite of `stack-ownership.fitness.test.ts`). It loses a working cure if Shape C slips, and it moves the first live proof of the batch subgraph to the big cutover.
- **Alternative B:** the v4.1 order (69a, 69b, 69c-A, 69c-B, 69d to 69h). It carries the staged policy deploys and the code gate the owner rejected.
- **Why 69c first still wins:** Q1 removed the deadline pressure, but 69c still proves the riskiest new part (the batch protocol and claim) on a small change, and Shape C reuses it unchanged.
- **Owner must decide:** keep the interim (recommended) or skip it.

### Q3. Corpus numbers and GitLab type

- **Owner:** gitlab.com. The plan and the corpus numbers are unknown and cannot be given.
- **Recommendation:** size for the strictest published limit, and let the pacer, not latency, set the time.

| Assumption (unknown, so chosen) | Value | Why |
|---|---|---|
| Effective GitLab rate | **80 requests a minute** per token | Under the Free burst of 100 a minute (W12). 80 x 60 = 4,800 an hour, under the proposed 5,000 an hour. 20 % headroom if the same token is used elsewhere `[VERIFY]` with the deployer. |
| Projects | 960 | Owner's company scale (v4.1 title). |
| Tree pages per project | 3 average, 20 worst (v4.1 A3, A1) | No data. |
| Markdown files per project | 10 average (v4.1 A4) | No data. 30 is shown as the bad case. |
| Confluence | 127 spaces, 400 pages average, 5,000 largest (v4.1 A5); pacer 300 a minute | Atlassian publishes no number (v4.1 F9). |

Results under these assumptions (calls = 2 + tree pages for listing, 1 per changed file; 1 batch in flight per source):

| Case | Calls | Time at 80 a minute | Fits? |
|---|---|---|---|
| 1 GitLab batch of **20**, first run, listing only, worst tree (20 pages) | 20 x 22 = 440 | 330 s | Yes: 41 % of 810 s, and E2 makes the fetch part resumable. |
| 1 GitLab batch of 20, first run, average (3 pages, 10 files) | 20 x 15 = 300 | 225 s | Yes. |
| 1 GitLab batch of 30 (v4.1 size), listing worst tree | 660 | 495 s | Too close: 61 % of 810 s. So drop to 20. |
| GitLab steady state, 960 projects, 5 % changed | about 2,064 | **25.8 min** | Yes, inside the 45 min export deadline. |
| GitLab first full index, 10 files each | about 14,400 | 180 min | 4 runs (2 days on the schedule). |
| GitLab first full index, 30 files each | about 33,600 | 420 min | 10 runs (5 days). Safe, only slower. |

- Batch size 20 gives 48 GitLab batches. History stays at about 15 events per batch: 48 x 15 = 720 events, far below 25,000 (W4).
- Key point: at 80 requests a minute the pacer dominates. A 0.3 s call takes 0.75 s of pacing anyway. So a latency measurement would not change the sizes. This is why the plan needs no load test.
- **Alternative:** assume 2,000 a minute (today's paid limit) and batch size 30 (v4.1). Faster, but it fails if the company is on Free or the proposed limits start.
- **Owner must decide:** nothing. Ask the deployer only whether the token is shared with other jobs.

### Q4. Dev load test

- **Owner:** no load test. G1 and every step that depends on it are removed.
- **Recommendation:** the evidence comes from tests, plus the normal dev deploy check that every ticket already does:
  1. Offline: the simulator runs 48 GitLab and 13 Confluence batches, with every failure shape (v4.1 cases 21 to 29).
  2. Offline: a Python test runs `exportBatch` over a fake gitlab.com of 960 projects with a fake clock and the 80 a minute pacer. It asserts the time per batch and the 429 handling.
  3. The usual dev deploy of the ticket, on the dev project list as it is. It is a smoke check, not a measurement.
  4. In production, the first runs log `RAG_INGEST_SCOPE_DONE` and `RAG_INGEST_RUN_SUMMARY`. If the numbers show a problem, a normal reviewed change adjusts the sizes.
- **Helpful but optional:** a dev GitLab token with `read_api` and 1 dev Confluence space (Gap 7). Without them, the dev smoke check proves only the 401 failure path, and source isolation is proven offline (simulator case 23).
- **Alternative:** v4.1 G1, 100 public projects in dev. Removed by the owner; it would also measure latency that the pacer makes irrelevant.
- **Owner must decide:** only whether to give the optional dev token and Confluence space.

### Q5. Lock 6 h

- **Owner:** yes. **Recommendation:** implement it through 1 constant (Gap 3).
- **Evidence:** 90 + 240 + 30 = 360 min (v4.1 §12.6). Gap 12 h > 6 h. The freshness window becomes 20 h, under the 48 h stale threshold (`INDEX_WARN_AFTER_HOURS`) with 28 h of warning.

### Q6. `lastRun` in the source record

- **Owner:** yes, but no redundancy.
- **Recommendation: drop `lastRun`.** Nothing reads it, and each field already has a home.

| `lastRun` content (v4.1 §15.3) | Already recorded by | Retention | Read by |
|---|---|---|---|
| Outcome, batches, scopes, documents, 429s | `RAG_INGEST_RUN_SUMMARY` log line (new in 69b) | 1 month (`opsLogGroup`, `RetentionDays.ONE_MONTH`) | Operator, Logs Insights |
| The same, plus every state's input and output | Execution history | 90 days (W4 page) | Operator, console |
| Last good snapshot, job id, `partial` | Watermark `source#<s>` (`watermark_item`, `lease.py`) | Until the next commit | `/query` freshness gate |
| "No good run for 20 h" | `SourceFreshnessAlarm-<s>` on the heartbeat metric | Alarm | Ops |
| Scopes done, cursors, stale and quarantined scopes | The Sync State (`manifest.json` and the Confluence state object) | Versioned, 30 days of old versions | The engine |

- **Evidence:** the TypeScript reader ignores unknown fields (v4.1 `[VERIFY]` 19 asks for it); no code reads `lastRun`. A failed run already shows in the alarm, the email and the execution history.
- **Also drop** `export.runSummary` from the IngestAll input. IngestAll needs only `exportComplete`, `snapshotCapturedAt`, `quarantined` and `stale` (what `watermark_item` reads). The log line keeps the summary.
- **Alternative:** keep `lastRun` for a future status page. Add it when that page exists.
- **Owner must decide:** nothing if the drop is accepted. It also removes the change to `contracts/source-record.contract.json`.

### 2.1 Other overlaps (owner asked: list every place where 2 things do 1 job)

| # | Overlap | Where | Proposal | Saved | Risk of the removal |
|---|---|---|---|---|---|
| R1 | Export deadline checked in ASL (`StampBatchStart`, `DeadlinePassed?`, `BatchNotReached`) **and** in the Lambda (E3, E4) | v4.1 §5.3, V5 | Keep the Lambda check (it is the authority). Remove the 3 ASL states per source. | 6 states; `[VERIFY]` 10; 1 `TestState` check | Each post-deadline batch costs 1 short invocation (at most 48 x about 1 s). ExportAll bound grows by about 1 min, inside 12.3 min of spare. |
| R2 | 3 locks against direct callers: identity policies, alias deny policies, `WrongInvokePath` | §8 | Identity policies only (Q8). | 8 resource policies, 6 aliases, 1 production deploy | See Q8. |
| R3 | 3 time bounds in IngestAll: counters, absolute ingest deadline (JSONata), machine timeout | §12.4 | Keep counters (fairness) and the timeout (safety). Remove the deadline (Q13, Q14). | 6 states, the JSONata state, cases 37 to 40 | See Q13. |
| R4 | 2 ways to wait for the KB: the slot loop (`ListIngestionJobs`) **and** the conflict retry (`KB_BUSY_RETRY`) | §6.3, §12.2 | Keep the conflict retry only, widened (section 3, 69f). Today's machine already works this way (`startJob.addRetry` on `BedrockAgent.ConflictException`). | 7 states plus 1 per data source; 1,060 s from each slice | It relies on a busy KB returning `ConflictException` `[VERIFY]` (v4.1 22.21). The same risk exists today. |
| R5 | 2 catch Passes plus a guard Choice (`CaughtErrorNamed?`, `BatchFailed`, `BatchFailedUnnamed`) | §5.3 | 1 `BatchFailed` Pass with a literal error `BatchTaskFailed`. The error name stays in the history and the Lambda log. | 2 states per source | The run summary no longer names the error per batch. |
| R6 | Run summary in 3 places: log line, IngestAll input, `lastRun` | §15.3 | Log line only (Q6). | 1 contract change; input size | none |
| R7 | Code identity in 3 fields: `packageSha256` (E10), `functionVersion`, `allowlistSha256` | §10.2 E10, §15.3 | Keep `allowlistSha256` (it guards the batch slices). Drop E10 and `functionVersion` (`$LATEST` without aliases). | 50 ms per cold start; 1 test | A code-only deploy in the middle of a run goes unflagged. The deploy window rule already forbids it. |
| R8 | Production gate code (`validateSyncGates`) **and** the reviewed CI diff | §20.1 | Reviewed diff only (Q9). | 20 tests, 1 module, 1 JSON file | See Q9. |
| R9 | `ExportAllFailed` Fail state **and** per-source `Failed-<s>` emails **and** `ExecutionsFailed` alarm | §5.1, §15 | **Keep.** Not redundant: the email carries the cause; the alarm covers timeout and abort, which no email sees. | - | - |
| R10 | Watermark item **and** heartbeat metric | D-40 | **Keep.** A CloudWatch alarm cannot read DynamoDB (D-40). | - | - |

### Q7. Export deadline 45 min

- **Recommendation: yes.** Steady GitLab at 80 a minute takes 25.8 min (Q3), inside 45 min. Confluence first index takes 8 runs instead of 6.
- **Alternative:** 60 min. ExportAll then needs a 93 min timeout and the lock grows past 6 h (v4.1 X1).
- **Owner must decide:** no. It follows from Q5.

### Q8. Aliases and resource policies, and the staged change

The staged change, in plain words. AWS says not to use `AWS::Lambda::Permission` and
`AWS::Lambda::ResourcePolicy` on the same function (v4.1 F15). Today each exporter has 1
`Permission`, made by the disabled `NightlySchedule` rule. So v4.1 needs 2 production deploys:
deploy A removes the `Permission`, deploy B adds the resource policies.

- **Recommendation: identity policies only.** Remove `NightlySchedule` (dead code, owner). No aliases, no resource policies, no stage A/B.
- **Evidence:**
  1. Threat: a same-account principal with a wide `lambda:InvokeFunction` (an admin or CI role) could call `exportBatch` or `release` (Codex v3 H1). Same-account evaluation allows the call if either policy allows it (v4.1 F16).
  2. The same principal can already invoke today's exporter and run a full export (`handler.py:41` onward). So identity-only is not worse than today.
  3. v4.1 admits (§8.4) that such principals can rewrite the resource policy (`lambda:PutResourcePolicy`) and write DynamoDB directly. The hardening stops only an accidental call, not a hostile admin.
  4. The lock owner is the execution name. An accidental caller does not know it. The batch claim and the owner check in `release` and `commit` (`_RELEASE_CONDITION`, `lease.py`) refuse a wrong owner.
  5. Cost of the hardening: 1 extra ordinary release after 69c (the `infra/AGENTS.md` 2-release rule, `fa7a5f2`), 8 resource policies, 6 aliases, the `WrongInvokePath` code, 5 `[VERIFY]` items and about 1.5 build days. It protects only against callers who could already bypass it.
- **Alternative A (v4.1):** aliases plus deny policies plus `WrongInvokePath`. Strongest, but costs the above.
- **Alternative B (middle):** keep the code check by passing a per-machine marker in the payload. Weak: anyone who can invoke can copy it. Rejected.
- **Revisit when:** the company account gains roles with wide `lambda:InvokeFunction`, or a security review asks for it. Then it is 2 ordinary releases through the normal reviewed CI pipeline, per the `infra/AGENTS.md` gotcha (`fa7a5f2`): release 1 removes every exporter `Permission` (69c already does this by removing `NightlySchedule`), release 2 adds the aliases and the `ResourcePolicy` resources. After 69c, release 1 is already done, so the hardening is 1 more release.
- **Owner must decide:** yes. Accept the residual risk of Codex v3 H1 in writing (decision log). Codex should re-review this change.

### Q9. The production gate

- **Owner:** no code in the production deploy path. Removed from every recommendation and ticket here: `validateSyncGates`, `sync-measurements.json`, `REQUIRED_SYNC_GATES`, `policyStageA`, and the G1/G2 gates. None exists in code at HEAD, so nothing is undone in code.
- **What carries the evidence instead:**

| v4.1 gate | Now |
|---|---|
| `policyStageA` | Gone. With Q8 there are no resource policies. The 2-release rule lives in `infra/AGENTS.md` (`fa7a5f2`). |
| G1, G2 | Gone. Offline tests at full scale (Q4) run in `pnpm run check`. Production deploys only from GitLab CI after review (AGENTS.md "Deploying"). |
| Batch size tied to measured p95 (H3 fitness test reading `sync-measurements.json`) | A fitness test on the arithmetic only: `size x (2 + worstTreePages) x 60 / pacerPerMinute <= 0.5 x 810 s`. The assumptions are named constants with a comment that cites Q3. A size change is a reviewed diff. |
| Live AWS behaviours v4.1 wanted proven before production (busy KB returns `ConflictException`; `STOPPING`) | Designed to fail safe if wrong: the source fails, releases its lock, and the next run retries. The first dev deploy of 69g shows the happy path. |

- **Risk:** a live AWS behaviour differs from the docs and first shows in production. Each such case ends in a failed source with an email and an alarm, never in a wrong watermark.
- **Owner must decide:** no. Answered.

### Q10. Serial batches per source

- **Recommendation: yes.** The GitLab limit is per user (W12). 2 batches in flight share the same 80 a minute, so parallel batches buy nothing and need a sharded Sync State (v4.1 V3: about 4 more days).
- **Owner must decide:** no.

### Q11. Fixed machine names and `aws:SourceArn`

- **Recommendation: not now.** It is moot with identity-only (Q8).
- **Owner must decide:** no.

### Q12. An all-skipped run succeeds; a partial export failure fails ExportAll after it starts IngestAll

- **Recommendation: yes to both** (v2 reasoning unchanged). A skip means another run owns the work. A failure must page, but must not stop the usable source.
- **Owner must decide:** no.

### Q13. The ingest deadline

- **Recommendation: no.** Remove the absolute deadline. Keep the counters and the machine timeout.
- **Evidence:**
  1. v4.1 §12.6 says safety rests on the machine timeouts alone. The deadline adds liveness only.
  2. v4.1 §12.4.2: the deadline fires only if Choice and Pass transitions take more than 60 s per slice. AWS publishes no maximum, but nothing suggests seconds per transition `[VERIFY]`: read the gaps in the IngestAll history of the first dev deploy of 69g.
  3. If a timeout does fire, the lock expires within 6 h and the next run's conflict retry waits for the orphan job. That is safe, only slower.
  4. Cost removed: 6 states, 1 JSONata state, 4 simulator cases, 3 `[VERIFY]` items, about 0.75 day.
- **Alternative (v4.1):** keep it. It stops and releases a source before the timeout in a case nobody has seen.
- **Owner must decide:** no, but **Codex must agree**: this undoes Codex v4 H2. The answer to H2: 13,724 s is a target, not a bound, and the design no longer claims it as one.

### Q14. 1 JSONata state in a JSONPath machine

- **Recommendation:** moot if Q13 is "no". If the deadline stays, the JSONata state is allowed (W9) and needs no new package.
- **Owner must decide:** no.

### Q15. Map over `[gitlab, confluence]` or generated Parallel branches

**Recommendation: generated Parallel branches (Option B).** The code still holds 1 copy of the steps: `exportBatches()`, called once per configured source.

| Criterion | A: Map over sources | B: Parallel, generated branches | Evidence |
|---|---|---|---|
| Copies of the steps in the **source code** | 1 | 1 (`branches.map(exportBatches)`) | `SyncBranch[]` in `infra/ingestion-stack.ts` is already the list. |
| Copies in the template and console | 1 | 1 per source (at most 5) | W10: a customer-managed KB holds at most 5 data sources, so B never grows past 5 branches. |
| Interim 69c reuses the subgraph | **No.** Generic state names clash when today's sequential machine holds 2 sources (CDK needs unique state ids). It would need a second builder mode. | Yes, with a name suffix (Gap 4). | `buildBranch` state ids, `sync-workflow-construct.ts`. |
| Failure isolation | Needs a Catch per iteration: 1 failed iteration fails the Map (W8). | Needs a Catch per branch: 1 failed branch fails the Parallel (W7). | Equal. |
| Lambda per source | `FunctionName.$` from data, with an explicit IAM grant `[VERIFY in synth]` | Fixed at synth; CDK grants it. | Gap 8. |
| A wrong source reaches a Lambda | Possible through a data bug. The Lambda's source check (v4.1 §10.1) catches it. | Not possible by construction. | - |
| Readable history and emails | Iteration index; subject from `States.Format` `[VERIFY]` (v4.1 22.21) | `ExportBatches-gitlab`, `NotifyFailure-confluence` | - |
| Per-source steps later (for example a different retry) | Needs a Choice on the source name inside the Map | 1 builder option | Retry is not data-driven in ASL. |
| Cost | About 2 transitions more per run | Baseline | W6: about $0.00005 a run. |
| History events | 1 nested inline Map; same order | Baseline | 48 + 13 batches x about 15 events, far below 25,000 (W4). |

- **Why IngestAll differs:** IngestAll runs 1 source at a time (`MaxConcurrency: 1`) and every source runs the same AWS calls with a different data source id. There, data-driven config saves 40 states per extra source. ExportAll runs per-source Lambdas at the same time, and the interim reuses its subgraph.
- **Switch trigger to A:** the template's ExportAll definition passes 25 % of the 1 MB definition limit (v4.1 F1), or the interim machine is gone and a 4th source appears.
- **Owner must decide:** yes. The owner raised it. B gives "same steps, different input" in code, not in the console.

### Which questions truly need the owner

| Needs the owner | Why only the owner |
|---|---|
| Q2 (keep the interim 69c or skip it) | Schedule and risk taste. |
| Q4 (optional: a dev GitLab token and a dev Confluence space) | Credentials only the owner holds. Not required. |
| Q8 (accept identity-only and the Codex v3 H1 residual risk) | A security risk acceptance. |
| Q15 (Map or Parallel) | The owner raised it. |
| The diagram | Approval was always the owner's. Redraw it after these answers. |

All other questions are technical defaults. The chief of staff records them in the decision log. Q13 needs Codex, not the owner.

---

## 3. Build order and draft tickets

### 3.1 Is 69c still the right first deployable step?

Yes. Before it, 2 small slices are needed (69a, 69b). Reasons:

1. It is the only change that cures "960 projects never finish" (v4.1 §2.4). The engine cannot interrupt `list_changes` (`engine.py:494`).
2. Shape C reuses its subgraph unchanged, so little of it is thrown away (about 0.75 day of wiring).
3. It proves the batch protocol and the claim live, on a smaller change than the cutover.

Without the staged policy, the gate and G1, the cure is in dev after about 6.5 days (69a + 69b + 69c), not about 10 (v4.1 69a to 69d).

### 3.2 Slices

Each slice is vertical: code, tests, docs and the decision-log entry. Each runs the 4 green-checkpoint commands (AGENTS.md) and records the counts.

#### 69a: shared step builders and the simulator (1.5 days)

- **What:** `infra/constructs/sync-steps.ts` (`notify()`, `settle()`, `failurePath()`, `exportBatches()` with injected continuations and a name suffix, Gap 4). `infra/constructs/sync-timing.ts` (`SYNC_TIMING`, `maxRetryWaitSeconds`, `maxTaskSeconds`, the bound functions; no ingest deadline). Move the D-98 simulator to `tests/support/asl-simulator.ts`, and add Map, Parallel, `IsNumeric`, `IsString`, `NumericEqualsPath`, `$$.Map.Item.*` and a path recorder for `transitionsOf` and `historyEventsOf`.
- **Done when:** `cdk synth` gives a byte-identical `RagIngestionStack` template (JSON diff empty). All suites green with the same counts plus the new simulator unit tests.
- **Tests added:** simulator unit tests per operator; `maxTaskSeconds` arithmetic tests; the existing D-98 cases run from the new location.

#### 69b: exporter batch protocol (3 days)

- **What:** Python actions `acquire`, `exportBatch`, `summarise`, plus today's `release` and `commit`. `acquire_run` (idempotent for its owner). The batch claim (v4.1 §9.1). Release and commit honour a live claim (§9.2). E1 to E9 and E11 (no E10, R7). An event `source` must equal `SOURCE_NAME`. Pacer default 80 a minute for GitLab, 300 for Confluence (Q3). **Infra:** `grantSourceLease` adds `dynamodb:UpdateItem` (Gap 6). Today's legacy export path stays for today's machine.
- **Done when:** the Python tests below pass; a synth test shows `UpdateItem` with the `LeadingKeys` condition; today's machine definition is unchanged.
- **Tests added:** `test_source_record.py` (`acquire_run`: fresh, mine, other owner, expired; claim: busy then free, busy past 300 s, lost; release and commit under a live claim). `test_handler.py` (each action; missing action on the legacy path; source mismatch). A `summarise` outcome-table test per row (v4.1 §11). The 1,024-byte batch summary test. The full-scale fake test: 960 fake projects, a fake clock, the 80 a minute pacer; each batch of 20 ends under 50 % of 810 s (Q4 item 2). E2: a 3,000-page fake space finishes in several invocations.

#### 69c: the cure on today's machine (2 days)

- **What:** today's `buildBranch` calls `exportBatches()` instead of `Export-<n>` (Gap 4). `ExportComplete-<n>` gets an `IsPresent` guard (Gap 5). Remove `NightlySchedule` and the `schedule` and `scheduleEnabled` props (Gap 1). Remove the legacy no-action export path (`UnsupportedAction`). Batch sizes 20 (GitLab) and 10 (Confluence); export deadline 45 min. Update the AGENTS.md gotcha on 960 projects.
- **Done when:** the simulator passes v4.1 cases 21 to 29 on this machine (with R1 and R5 applied); synth has no `AWS::Lambda::Permission` on an exporter and no `AWS::Events::Rule` targeting one; the normal dev deploy runs; its execution history shows the batch Map (with a dev token: ≥ 2 batches; without one: every batch fails on 401, the source ends `Failed` and its lock is released). The 2 schedule rules (03:00, 15:00 UTC) still start the machine.
- **Tests added or changed (decision-log entry for each fitness test):** `sync-cadence.fitness.test.ts` (no exporter schedule rule, Gap 1). `stack-ownership.fitness.test.ts` (new state names, same 3 invariants, Gap 2). The schedule test keeps asserting the 2 enabled rules at 03:00 and 15:00 UTC. A batch-size arithmetic fitness test (Q9). A structural test: every Map iteration path ends in a Pass.

#### 69d: removed

v4.1 69d was gate G1 (the dev scale proof). The owner removed G1 and every step that depends on it (Q4, Q9). Its offline parts moved into 69b and 69c.

#### 69e: ExportAll construct, not wired (1.25 days)

- **What:** `infra/constructs/export-all-construct.ts`. A Parallel state with 1 generated branch per source (Q15 B), reusing `exportBatches()`. Outcomes `ok | incomplete | skipped | failed`. `AnyExportUsable?`. `StartIngestAll` (`states:startExecution`, no wait, name = `$$.Execution.Name`). The Parallel catch runs the release chain. Input document version 2 without `runSummary` (R6).
- **Done when:** the simulator passes the ExportAll cases (both ok; GitLab failed and Confluence ok; both failed; GitLab incomplete; all skipped; the Parallel catch); the construct is in no stack.
- **Tests added:** `tests/fitness/sync-machines.fitness.test.ts` ExportAll cases; structural tests (every Task in a branch has a Catch; owner paths are `$$.Execution.Name`); an IAM synth test (only the ExportAll role may start IngestAll).

#### 69f: IngestAll construct, not wired (1.75 days)

- **What:** `infra/constructs/ingest-all-construct.ts`. `LoadConfig`, `InputValid?`, an inline Map over sources (`MaxConcurrency: 1`). No slot loop (R4): `StartIngestionJob` with `KB_BUSY_RETRY` widened to cover a foreign job (for example 30 s, backoff 2, cap 300 s, 6 retries: about 1,050 s). The poll loop with its counter (64) and `StopIngestionJob` on give-up. `IsPresent` on every field AWS does not promise. Commit, publish, incomplete and failure paths each end in a Pass. No ingest deadline (Q13).
- **Done when:** the simulator passes v4.1 cases 30, 31 and 34 (with the new slice) and the structural tests; the slice arithmetic holds: per source (1 + 3 + 6) x 30 + 70 + 1,050 = 1,420 s for the start, + 4,480 s polls + 472 s tail + 60 s allowance = **6,432 s**; 2 sources + 60 s = 12,924 s, under 14,400 s.
- **Tests added:** IngestAll simulator cases; a timing fitness test (`ingestAllTargetSeconds <= INGEST_ALL_TIMEOUT - 600`); an IAM synth test (Bedrock actions on the KB ARN only; `lambda:InvokeFunction` on the 2 exporters only).

#### 69g: Shape C cutover (2.5 days)

- **What:** the same 2 schedule rules (`SYNC_SCHEDULE_HOURS_UTC = [3, 15]`, target DLQ, 2 retries, 1 h event age) now target ExportAll; delete `sync-workflow-construct.ts`; 1 constant `SOURCE_LOCK` (6 h) drives the lock, the healthy silence and the 20 h freshness window (Gap 3); alarms 27 to 30; runbook rows; `docs/system/failure-modes.md`, diagrams, the state-machine slide; `DEPLOYER.md` (start ExportAll, then watch the IngestAll run with the same name; read the run summary after the first 2 company runs); `CONTEXT.md` terms (outcome, usable, slot); `contracts/ingest-all-input.contract.json`.
- **Done when:** the green checkpoint passes; the alarm pin and the runbook match (30); the normal dev deploy runs 1 ExportAll and its IngestAll with the same execution name; the schedule test still finds exactly 2 enabled rules, both targeting ExportAll.
- **Tests changed (decision-log entry):** `env-contract.fitness.test.ts` and `sync-cadence.fitness.test.ts` read `SOURCE_LOCK` (Gap 3); `stack-ownership.fitness.test.ts` reads the 2 machines; `alarm-names.fitness.test.ts`.

#### 69h: removed

v4.1 69h was gate G2. The owner removed the gates (Q9). The live AWS behaviours it wanted (a busy KB returns `ConflictException`; `STOPPING` holds the slot) are designed to fail safe: the source fails, emails, releases its lock, and the next run retries. When Confluence is configured in dev (Gap 7), the ordinary dev deploy of 69g also shows the exports overlapping.

Codex review allowance: 1.5 days. **Total: about 13.5 build days** (v4.1: about 20). This is an estimate.

### 3.3 Order and dependencies

```
69a -> 69b -> 69c                 (the cure is live in dev after about 6.5 days)
          \-> 69e -> 69f -> 69g
```

69e and 69f can start after 69b, in parallel with 69c.

---

## 4. Cost and risk per slice

AWS cost is small for every slice. v4.1 §14.3 puts steady state at about $5.25 a month, of which Step Functions is $0.68 (450 transitions x 60 runs x $0.000025, W6). The lean design removes about 12 states per run (R1, R4, R5, R3), so Step Functions falls a little.

| Slice | Build days | AWS cost change | Main risk | Mitigation | Rollback |
|---|---|---|---|---|---|
| 69a | 1.5 | none (template identical) | The simulator move changes D-98 test behaviour by mistake. | The template diff must be empty; the old cases run unchanged. | Revert the commit. |
| 69b | 3 | none until wired; 1 IAM line | The claim conditions are wrong and a later batch writes under an expired lock. | 1 test per claim case; the lock outlives the machine (6 h). | Revert; the legacy path is untouched. |
| 69c | 2 | Lambda: 48 + 13 invocations a run instead of 2 (about 500 GB-s a run, about $0.50 a month, v4.1 §14.3) | The interim wiring breaks today's index path (Gap 4, Gap 5); 2 fitness tests change. | Simulator cases 21 to 29 on the interim machine; structural Pass test. | Redeploy the 69b commit inside the deploy window. No staging is needed: no resource policy exists. |
| 69e | 1.25 | none (unwired) | The Parallel catch releases a lock that a batch still writes. | Release refuses under a live claim (v4.1 §9.2); test case 33. | Revert. |
| 69f | 1.75 | none (unwired) | Without the slot loop, a busy KB does not return `ConflictException` and the start fails. | The source fails, emails and releases; the next run retries. The KB is busy only if a job from another run is still running. | Restore the slot loop from v4.1 §6.3 (about 0.5 day). |
| 69g | 2.5 | +3 alarms (about $0.30 a month) `[VERIFY]` Ireland price | `DeleteStateMachine` stops a running execution during deploy. | The deploy window (v4.1 §21.2). | Redeploy the 69f commit (the interim machine returns); locks expire within 6 h. |

Residual risks the owner accepts with this lean design:

1. Codex v3 H1: a same-account principal with wide `lambda:InvokeFunction` can call the exporter actions (Q8). The same exposure exists today.
2. No absolute ingest deadline: if transitions are pathologically slow, the machine timeout fires and the lock waits up to 6 h (Q13).
3. No code gate and no live proof gate: production relies on tests and the reviewed CI diff (Q4, Q9). A live AWS behaviour that differs from the docs first shows in production, as a failed source with an alarm.
4. Sizing rests on assumed corpus numbers (Q3). A bigger corpus makes the first index slower, not broken, because E2 resumes every scope.
