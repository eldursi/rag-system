# 69 — Sync redesign: exports in parallel, then one ingestion job per usable source

Status: ready-for-agent (owner design decision 2026-11-18; build after the deployer's first real sync unless the owner says now)
Blocked by: none
Plan row: owner question 2026-11-18 ("why one humongous state machine; why can the Confluence export only start after GitLab?")
Spec: ../spec.md (Sync)

## The design of record (owner, 2026-11-18)
One machine, one run per schedule:
1. A Parallel state runs the 2 exports at the same time. Each branch ends in an outcome
   (`ok`, `incomplete`, `skipped` when another run holds the lease, `failed` after
   NotifyFailure → ReleaseLockOnFailure), so the Parallel state never aborts.
2. After the join: if no export is usable (both `failed` or `skipped`) → `SyncFailed`.
3. Ingestion, one source at a time (AWS quota: 1 concurrent ingestion job per knowledge base and
   per data source, 5 per account, none adjustable; `docs/research/kb-ingestion-orchestration-2026-11-18.md`):
   for each source whose export was `ok` or `incomplete`: WaitForKbSlot (ListIngestionJobs on the
   KB; a running job → wait 60 s → check again, bounded by the lease) → StartIngestionJob (keep
   the throttle and ConflictException retries as the safety net) → poll → IngestionDone.
4. Then per source: export `ok` → CommitSource (the D-70 transaction) → PublishWatermark;
   export `incomplete` → NotifyIncomplete → ReleaseLock (watermark kept, index reports partial).
5. AnyBranchFailed → `SyncFailed` (alarm) | `SyncComplete`.
Unchanged: the lease, the commit transaction, the watermark heartbeat, the exporters, the S3 layout.
Diagram: `docs/diagrams/sync-redesign-proposal-2026-11-18.png` (Mermaid draft shown to the owner on 2026-11-18).

## Done when
- [ ] `infra/constructs/sync-workflow-construct.ts` builds the shape above; the D-98 simulator in
      `tests/fitness/sync-alarms.fitness.test.ts` covers: both ok; GitLab failed + Confluence ok;
      both failed; GitLab incomplete; a running KB job delaying the slot.
- [ ] Alarm names and the runbook table updated (`tests/fitness/alarm-names.fitness.test.ts`);
      `docs/system/diagrams.md`, the state-machine slide and `sync-states-notes.md` updated.
- [ ] Live proof in dev: a run with both sources configured shows the exports overlapping in the
      execution history and the 2 ingestion jobs in sequence; a forced GitLab 401 still indexes Confluence.
- [ ] Decision-log entry with the alternatives rejected (parent + child executions; 2 machines on
      2 schedules; a DynamoDB semaphore) and why.

## Comments
- 2026-11-18: the one-job-per-KB rule is from the Bedrock quotas page; that `ConflictException` is
  what a busy KB returns is inferred from today's retry comment, to confirm in the live proof.
