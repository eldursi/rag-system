# 69 — Sync redesign: exports in parallel, then one ingestion job per usable source

Status: ready-for-agent (owner design decision 2026-11-18; build after the deployer's first real sync unless the owner says now)
Blocked by: none
Plan row: owner question 2026-11-18 ("why one humongous state machine; why can the Confluence export only start after GitLab?")
Spec: ../spec.md (Sync)

## The design of record (owner, 2026-11-18, evening: "split by stage, fire and forget")
Two machines, split by stage, not by source:
1. **ExportAll** (source-facing: GitLab, Confluence, leases, S3), on the 03:00 / 15:00 schedule.
   A Parallel state runs both exports at the same time; each branch takes its source's lease, does
   the change-only export, and ends in an outcome (`ok`, `incomplete`, `skipped` when another run
   holds the lease, `failed` after NotifyFailure -> ReleaseLockOnFailure), so the Parallel state
   never aborts. Then `AnyExportUsable?`: no -> release any lease still held -> `ExportFailed`
   (alarm); yes -> `startExecution` of IngestAll with the outcomes (fire and forget) -> `ExportComplete`.
2. **IngestAll** (Knowledge-Base-facing: one job at a time, commit, watermark). Input: the outcomes.
   For each usable source in sequence (AWS quota: 1 concurrent ingestion job per knowledge base and
   per data source, 5 per account, none adjustable; `docs/research/kb-ingestion-orchestration-2026-11-18.md`):
   WaitForKbSlot (ListIngestionJobs; a running job -> wait 60 s -> check again, bounded by the lease)
   -> StartIngestionJob (throttle and ConflictException retries kept as the safety net) -> poll ->
   IngestionDone; export `ok` -> CommitSource (the D-70 transaction) -> PublishWatermark; export
   `incomplete` -> NotifyIncomplete -> ReleaseLock (watermark kept, index reports partial); job
   failed -> NotifyFailure -> ReleaseLockOnFailure -> MarkFailed -> next source. End: `AnyFailed?`
   -> `IngestFailed` (alarm) | `IngestComplete`.
Lease rule: ExportAll takes it; the machine that finishes the source releases it (commit, the
incomplete path, or a failure path); ExportAll releases it itself when it does not start IngestAll.
Unchanged: the exporters, the commit transaction, the watermark heartbeat, the S3 layout.
Diagram: `docs/diagrams/sync-redesign-proposal-2026-11-18.png` (console style; 35 states in 2 machines vs 33 today; a new source costs 5 states, all in ExportAll).
Open design points from the drawing: the lease is held from the export until IngestAll finishes that source, so the 4 h lease must cover the queue wait; if IngestAll still runs when the next ExportAll starts, the leases decide (the new run sees `locked` and skips): write that case into the failure modes.
Alternatives considered the same day: one machine with a Parallel export state then serial
ingestion ("Shape B": simplest, but copies the ingestion stage per source and the first-finished
export waits for the slower one); a parent with one child execution per source ("Shape A": per-source
executions, but every child coordinates on the KB by itself and splits by source, not by stage).

Full design: `../design-69-sync-shape-c.md` (2026-11-18, Opus architect; 10 sections: states, lease rules, IAM, alarms, failure modes, migration, tests, effort about 7 days, alternatives). Under review (AWS best practice, clean architecture, resiliency) before any build.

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
