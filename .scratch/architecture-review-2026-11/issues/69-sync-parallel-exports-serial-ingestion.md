# 69 — Sync redesign: exports in parallel, then one ingestion job per usable source

Status: ready-for-agent (owner design decision 2026-11-18; build after the deployer's first real sync unless the owner says now)
Design of record: `../design-69-sync-shape-c-v5.md` (v5, 2026-11-19)
Blocked by: none
Plan row: owner question 2026-11-18 ("why one humongous state machine; why can the Confluence export only start after GitLab?")
Spec: ../spec.md (Sync)

## The design of record (owner, 2026-11-18, evening: "split by stage, fire and forget")
Two machines, split by stage, not by source:
1. **ExportAll** (source-facing: GitLab, Confluence, locks, S3), on the 03:00 / 15:00 schedule.
   A Parallel state runs both exports at the same time; each branch takes its source's lock, does
   the change-only export, and ends in an outcome (`ok`, `incomplete`, `skipped` when another run
   holds the lock, `failed` after NotifyFailure -> ReleaseLockOnFailure), so the Parallel state
   never aborts. Then `AnyExportUsable?`: no -> release any lock still held -> `ExportFailed`
   (alarm); yes -> `startExecution` of IngestAll with the outcomes (fire and forget) -> `ExportComplete`.
2. **IngestAll** (Knowledge-Base-facing: one job at a time, commit, watermark). Input: the outcomes.
   For each usable source in sequence (AWS quota: 1 concurrent ingestion job per knowledge base and
   per data source, 5 per account, none adjustable; `docs/research/kb-ingestion-orchestration-2026-11-18.md`):
   WaitForKbSlot (ListIngestionJobs; a running job -> wait 60 s -> check again, bounded by the lock)
   -> StartIngestionJob (throttle and ConflictException retries kept as the safety net) -> poll ->
   IngestionDone; export `ok` -> CommitSource (the D-70 transaction) -> PublishWatermark; export
   `incomplete` -> NotifyIncomplete -> ReleaseLock (watermark kept, index reports partial); job
   failed -> NotifyFailure -> ReleaseLockOnFailure -> MarkFailed -> next source. End: `AnyFailed?`
   -> `IngestFailed` (alarm) | `IngestComplete`.
Lock rule: ExportAll takes it; the machine that finishes the source releases it (commit, the
incomplete path, or a failure path); ExportAll releases it itself when it does not start IngestAll.
Unchanged: the exporters, the commit transaction, the watermark heartbeat, the S3 layout.
Diagram: `docs/diagrams/sync-redesign-proposal-2026-11-18.png` (console style; 35 states in 2 machines vs 33 today; a new source costs 5 states, all in ExportAll).
Open design points from the drawing: the lock is held from the export until IngestAll finishes that source, so the 4 h lock must cover the queue wait; if IngestAll still runs when the next ExportAll starts, the locks decide (the new run sees `locked` and skips): write that case into the failure modes.
Alternatives considered the same day: one machine with a Parallel export state then serial
ingestion ("Shape B": simplest, but copies the ingestion stage per source and the first-finished
export waits for the slower one); a parent with one child execution per source ("Shape A": per-source
executions, but every child coordinates on the KB by itself and splits by source, not by stage).

Full design: `../design-69-sync-shape-c.md` (2026-11-18, Opus architect; 10 sections: states, lock rules, IAM, alarms, failure modes, migration, tests, effort about 7 days, alternatives). Under review (AWS best practice, clean architecture, resiliency) before any build.

Review of the design (2026-11-18, 3 axes): approve with changes; 11 changes listed in `../design-69-review-summary.md` must go into the design before any build.

## Done when
- [ ] 2 constructs (ExportAll, IngestAll) replace `sync-workflow-construct.ts`; IAM: ExportAll may `states:StartExecution` IngestAll; the D-98 simulator in
      `tests/fitness/sync-alarms.fitness.test.ts` covers: both ok; GitLab failed + Confluence ok;
      both failed; GitLab incomplete; a running KB job delaying the slot.
- [ ] Alarm names and the runbook table updated (`tests/fitness/alarm-names.fitness.test.ts`);
      `docs/system/diagrams.md`, the state-machine slide and `sync-states-notes.md` updated; 2 execution-failed alarms (export, ingest).
- [ ] Live proof in dev: a run with both sources configured shows the exports overlapping in the
      execution history and the 2 ingestion jobs in sequence; a forced GitLab 401 still indexes Confluence.
- [ ] Decision-log entry with the alternatives rejected (parent + child executions; 2 machines on
      2 schedules; a DynamoDB semaphore) and why.

## Comments
- 2026-11-18: the one-job-per-KB rule is from the Bedrock quotas page; that `ConflictException` is
  what a busy KB returns is inferred from today's retry comment, to confirm in the live proof.
- 2026-11-19: the design of record is now v4.1,
  `../design-69-sync-shape-c-v4.md` (edited in place; section 1.0 maps each Codex finding to its fix).
  It follows the 2 Codex reviews of 2026-11-19: v3 rejected
  (`.claude/reports/codex-design-69-v3-review-2026-11-19.md`), then v4 approved with changes
  (`.claude/reports/codex-design-69-v4-review-2026-11-19.md`: H1 staged policy migration, H2
  absolute IngestAll deadline, M1 pure `deploy:review` gate validator, L1 `ArnNotEquals`). v4.1
  splits 69c into 69c-A (deploy A: remove every exporter `AWS::Lambda::Permission`) and 69c-B
  (deploy B: aliases and `AWS::Lambda::ResourcePolicy`). Estimate about 20 build days (v4: 18.25).
  The build plan in v4.1 section 19 replaces the 69a-69f plan in the build handoff below.
  Gates still open before any build:
  1. The owner approves the redrawn diagram for v4.1 (2 machines, the batch Map, the ingest deadline).
  2. The owner answers the questions in v4.1 section 23 (questions 8 and 9 changed; 13 and 14 are new; 15, Map or Parallel fan-out, added 2026-11-19).
  3. Live proof: gate G1 (ticket 69d, dev scale proof) before 69c-B reaches production, and gate G2
     (ticket 69h) before the Shape C cutover reaches production. Production also needs the
     `policyStageA` record (deploy A plus the `get-policy` check) before 69c-B.
- 2026-11-19 (later): **the design of record is now v5**, `../design-69-sync-shape-c-v5.md`.
  It applies the owner decisions of 2026-11-19 (`.claude/wiki/owner-decisions.md`): straight to
  Shape C with no interim machine; generated Parallel branches; IAM identity policies only (no
  aliases, no resource policies, `NightlySchedule` removed); no deploy gate, no G1 or G2, no load
  test; no clock checks (the export and ingest deadlines and the D-96 in-Lambda time budget are
  removed); a weight-based batch plan with at most 6 batches per source per run; a checkpoint
  every 200 documents inside a scope; lock 6 h (ExportAll 120 min + IngestAll 210 min + 30 min).
  The v4.1 gates and the 69a-69h plan above no longer apply. Build slices: v5 section 8 (69a-69e,
  plus 69f if the owner says yes to v5 question 1, plus 69g: Confluence as rendered HTML,
  independent of Shape C), about 11.25 days. Diagram:
  `docs/diagrams/sync-design-69-v5-2026-11-19.svg` (and `.png`). Still open before the build:
  the owner approves the v5 diagram and answers v5 section 10 (2 questions); Codex reviews v5.
- 2026-11-19 (late): **slice 69a built** (design v5.3 section 11; D-130). Not wired into any stack.
  New: `infra/constructs/sync-timing.ts` (`SYNC_TIMING`, the 6 retriers, `SOURCE_LOCK` 88,200 s,
  `HEALTHY_RUN_HOURS`, `exportBoundSeconds`, `historyBound`), `infra/constructs/sync-steps.ts`
  (`exporterCall`, `releaseLock`, `notify`, `exportBranch`), `tests/support/asl-simulator.ts` (the D-98
  simulator plus inline Map, Parallel, Map failure, Retry and Catch, `IsPresent`, `States.Runtime`).
  Tests: `tests/asl-simulator.test.ts` (14), `tests/sync-timing.test.ts` (7), `tests/sync-steps.test.ts` (8);
  the D-98 cases of `tests/fitness/sync-alarms.fitness.test.ts` pass from the new place.
  `cdk synth` (default context, and with both sources): `RagIngestionStack` and `RagRetrievalStack` have
  the same SHA-1 before and after. Green checkpoint: `pnpm run check` exit 0 (vitest 89 files, 877
  tests; eval gate 16 of 16; synth ok); ingestion 276 tests OK; `mkdocs build --strict` exit 0. The
  `eval/` Python suite was not run: the agent's command guard refuses any command that names that
  folder. This slice does not touch `eval/`. Decisions not in the design (D-130): 1 `releaseLock()`
  instead of `releaseOnFailure()`; `AddLock-<s>` seeds `$.error` so a Choice default reaches
  `NotifyFailure-<s>` without `States.Runtime`; the exporter Lambda timeout is read from `SYNC_TIMING`;
  the first-import pacer rates and new-scope weights sit in `sync-timing.ts` until 69b gives them 1 home.
- 2026-11-19 (late): **slice 69b built** (design v5.3 section 11; D-131). Base `c494911`. Not wired into any machine;
  the legacy export path and today's machine are unchanged. New: `contracts/sync-protocol.contract.json` (section 5
  shapes plus `plan`: pacer rates, scope weights, batch budget), `ingestion/common/protocol.py` (`acquire` with
  `plan`, `exportBatch`, `summarise`, `plan_batches`), `engine.export_batch` (batch scope filter, checkpoint every
  200 documents, lock re-read, `RAG_INGEST_SCOPE_DONE`), the pacer and counters in `RetryPolicy`, the GitLab
  compare-size cap (500). `sync-timing.ts` reads `plan` from the contract; each exporter package ships the file.
  Green checkpoint: `pnpm run check` exit 0 (vitest 89 files, 878 tests; eval gate 16 of 16; synth ok); ingestion
  321 tests OK (276 before); `mkdocs build --strict` exit 0. The `eval/` suite was not run (the agent's guard refuses it).
  **Open for the owner (69a note):** the section 6.1.1 bound leaves out `EXPORTER_BUSY_RETRY` on `ExportBatch`.
  With it, each batch can take 900 s + 1,050 s, and GitLab at 960 projects needs 97,692 s (27.1 h), over the 24 h
  backstop; 24 h holds 840 projects. `exportBoundSeconds` is unchanged, because the fix is an owner choice: a longer
  `EXPORT_ALL_TIMEOUT` and `SOURCE_LOCK`, or a bound that assumes no batch is refused 6 times. Other points the design
  left open are in D-131 (the "or own" clause only on the new action until 69e; "new" = no cursor; the all-stale rule per batch).

- 2026-11-19 (late): **slice 69e built, not deployed** (design v5.3 section 11; D-133). Base `aeffc74`.
  `RagIngestionStack` now builds ExportAll and IngestAll; `sync-workflow-construct.ts`, the 2 schedule rules, the
  exporters' `NightlySchedule` rules and the D-96 time budget are deleted. 1 EventBridge Scheduler schedule starts
  ExportAll; each exporter has reserved concurrency 1; `SOURCE_LEASE_SECONDS` = `SOURCE_LOCK` (88,200 s); the managed
  policy `SyncNoRedrive` denies redrive; alarms 27 to 30. The old export path (no action, acquire without "or own",
  commit/release without source) is removed (D-131 items 2, 3). D-132's 4 items are done. Owner (2026-11-19): keep the
  24 h timeouts; a first import that runs out of time resumes from its checkpoint (closes the D-131 bound question).
  `cdk diff` against the synth of `aeffc74`: 24 resources added, 26 deleted, 2 exporter functions changed in place, none
  replaced. 9 fitness tests changed on purpose (D-133 lists each and why). Still open: the dev deploy and its live
  checks (section 11 "Done when"), and the follow-up that deletes the code now reached only from tests (`run_sync`,
  `export_summary`, `kb_sync`, `TRIGGER_INGESTION`, the exporter DLQs and their `StartIngestionJob` grant).

## Build handoff (2026-11-18, for a fresh agent)

Written 2026-11-18 by the chief-of-staff session for a fresh agent. Read this page, then the files it
names, in order. Do not start building until step 0 is done.

### What you are building, in 5 lines
Today one Step Functions machine runs the GitLab export, then the Confluence export, one after the
other, and both branches share one run. The owner wants 2 machines split by stage: `ExportAll`
runs both exports at the same time (a Parallel state; every branch ends in an outcome, never an
abort) and then starts `IngestAll` without waiting; `IngestAll` runs one Knowledge Base ingestion
job at a time over the usable sources (a Map with MaxConcurrency 1), then commits the source record
and publishes the watermark per source. The exporters, the lock, the commit transaction, the
watermark heartbeat and the S3 layout do not change.

### Read, in this order
1. `AGENTS.md` (rules; the green checkpoint commands), `infra/AGENTS.md`, `ingestion/AGENTS.md`, `tests/AGENTS.md`.
2. `.scratch/architecture-review-2026-11/issues/69-sync-parallel-exports-serial-ingestion.md` (the ticket, the owner's decision and the open points).
3. `.scratch/architecture-review-2026-11/design-69-sync-shape-c-v2.md` (the design of record: states, ASL decisions, lock rules, IAM, alarms, failure modes, migration, tests, rollback, and the build plan 69a-69f). v1 and the 3 reviews are history: `design-69-sync-shape-c.md`, `.claude/reports/design-69-review-{aws,architecture,resiliency}-2026-11-18.md`, `design-69-review-summary.md`.
4. The Codex review of v2 when it exists: `.claude/reports/codex-design-69-review-2026-11-18.md`. Its Blockers and Highs go into the design before 69b starts.
5. The picture the owner approved or will approve: `docs/diagrams/sync-redesign-proposal-2026-11-18.png` (redraw it for v2 if Codex changed the shape; the owner approves the picture before 69b).
6. Today's code you replace or touch: `infra/constructs/sync-workflow-construct.ts`, `infra/ingestion-stack.ts` (the `branches` array), `infra/constructs/ingestion-construct.ts`, `confluence-ingestion-construct.ts`, `ingestion/common/lease.py`, `ingestion/common/engine.py`, `tests/fitness/sync-alarms.fitness.test.ts` (the D-98 simulator), `tests/fitness/alarm-names.fitness.test.ts`, `docs/RUNBOOK.md` (alarm table), `docs/system/failure-modes.md`, `docs/system/diagrams.md`, `presentation/slidev/` (the state-machine slide and `sync-states-notes.md`).
7. Facts: `docs/research/kb-ingestion-orchestration-2026-11-18.md` (AWS quota: 1 concurrent ingestion job per KB and per data source, 5 per account; none adjustable).

### Codex verdict on v2 (2026-11-18): approve with changes
0 Blocker, 3 Medium, 4 Low (`.claude/reports/codex-design-69-review-2026-11-18.md`). The 3 Medium findings are gates before 69e wires the new machines: M1 the per-source time budget (up to 151 min each) can exceed IngestAll's 180 min timeout with 2 sources: reserve time per remaining source or set a per-item deadline that guarantees StopIngestionJob and the release; M2 `InputValid?` must compare each usable `exportFunctionArn` and `dataSourceId` with the configured value (or drop those authority fields from the input), else a swapped ARN strands the real lock; M3 assert in the synthesized definition that `StartIngestAll.Name` and every Map `owner` use `$$.Execution.Name`, and restrict `states:StartExecution` on IngestAll to the ExportAll role. Fold them in during 69c/69d; add the 3 simulator cases Codex names.

### Step 0: gates before any code
- Codex approved v2 (or its Blockers/Highs are folded into the design and re-reviewed).
- The owner approved the diagram.
- The owner answered the 4 open questions (v2 Part 5 has the recommendations): an all-skipped run succeeds; a partial export failure fails ExportAll; lock 4 h (6 h if a measured job runs over 60 min); build 69a-69c now, 69d-69f after the deployer's first real sync.
- `./scripts/doctor.sh` and the green checkpoint pass on `main` before you start (`pnpm run check`, both Python suites, `mkdocs build --strict`).

### The build, in order (from v2 Part 3; sizes are the architect's estimates)
- **69a (1.5 d)** shared construct helpers (notify → release → mark-failed path; named retry settings with jitter), the simulator moved to `tests/support/asl-simulator.ts`, every fitness test names its rule. Done when: `cdk synth` produces an identical template to before (diff the JSON), all tests green.
- **69b (1.25 d)** `infra/constructs/export-all-construct.ts` + tests: the Parallel state, the outcomes (`ok | incomplete | skipped | failed`) built with ResultSelector, SNS tasks with retry and catch, the Parallel catch that ends in `ExportFailed` without releasing a live writer's lock, `AnyExportUsable?`, `StartIngestAll` (`states:startExecution`, no wait, input = the versioned outcomes document, the execution name = ExportAll's name), the name-collision catch that releases locks and alerts. Not wired yet.
- **69c (2 d)** `infra/constructs/ingest-all-construct.ts` + tests: the Map (MaxConcurrency 1) over the usable sources; `WaitForKbSlot` via `ListIngestionJobs` that degrades to the conflict retry on any error and has a counter; `StartIngestionJob` with `clientToken` = SHA-256(execution name + source), retries on Throttling, Conflict and ServiceQuotaExceeded with jitter; the poll loop with its own counter and `StopIngestionJob` on give-up; `IsPresent` guards on every field AWS does not promise; commit → publish on `ok`, notify-incomplete → release on `incomplete`, notify-failure → release → mark-failed on a job failure; `AnyFailed?` guarded by `IsPresent`. Not wired yet.
- **69d (0.75 d)** the input contract: `source` in every exporter payload and the Lambda refuses a mismatch with `SOURCE_NAME` (`ingestion/common/lease.py` / engine); the document version field; the glossary terms (outcome, usable, slot) in `CONTEXT.md`; no `ReleaseLock*`/`IngestedPartial`/`ExportComplete` names. Deployable on today's machine.
- **69e (1.5 d)** wiring: the schedule targets `ExportAll`; delete `sync-workflow-construct.ts`; alarms 27 → 30 (2 execution-failed alarms, the renamed ones listed in v2), the runbook alarm table, the alarm-name fitness pin, the failure-modes rows from v2 section 6 and the resiliency review's S14-S22, `docs/system/diagrams.md`, the state-machine slide and `sync-states-notes.md`, decision-log entries (D-118.. provisional), `DEPLOYER.md` section 5 check 2 (start `ExportAll`, wait for the `IngestAll` run with the same name) and `scripts/try-it.sh` step 9.
- **69f (1 d)** the live proof in dev, inside the deploy window from v2 section 7 (`DeleteStateMachine` stops running executions): a run with both sources; a forced GitLab 401 that still indexes Confluence; the live tests the reviews require: what a busy KB returns to a second start, whether `STOPPING` holds the slot, how long Bedrock remembers a `clientToken`, the error name of the optimised `startExecution` on a name collision (`TestState`), a Choice on an indexed path. Record results in `docs/verification-<date>.md` and close the `[VERIFY]` marks.

### Rules that apply to every step
- Test first; never weaken an assertion; a fitness test changes only with a decision-log entry.
- Commit per ticket with the attribution lines in the session's system reminder; the chief of staff (or the owner) merges; do not push.
- Deploy to dev only through `./scripts/deploy-dev.sh` (preview first), never to the company account.
- Plain language in docs and comments; every decision with alternatives, evidence and why.
- Rollback: redeploy the commit before 69e inside the deploy window; 69a-69d can stay.

### Owner facts you need
Dev account 284455008985, eu-west-1; the dev GitLab token is a placeholder (401 is the expected export outcome until a real token exists); daily cap 40 in dev; SNS email confirmed; the deployer agent, not this one, deploys to the company account.


- 2026-11-19 (chief): 69c landed as `04bdb3b`, 69d as `e1c9cf3`; both constructs are not wired. Deviations and items left for 69e: D-132.
