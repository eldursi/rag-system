# 69 — Sync redesign: exports in parallel, then one ingestion job per usable source

Status: ready-for-human (slices 69a-69e built, D-130 to D-133, D-135; deployed to dev 2026-11-25 08:16 UTC; open: a live sync, blocked by the dev GitLab token's HTTP 401, review row ING-13)
Design of record: `../design-69-sync-shape-c-v5.md` (v5.3)
Blocked by: none
Plan row: owner question 2026-11-18 ("why one humongous state machine; why can the Confluence export only start after GitLab?")
Spec: ../spec.md (Sync)

## What is built
2 machines, split by stage, not by source (D-133):
1. **ExportAll** (`infra/constructs/export-all-construct.ts`), started by 1 EventBridge Scheduler schedule.
   A Parallel state runs both exports at the same time. Each branch takes its source's lock, exports
   in batches, and ends in an outcome (`ok`, `incomplete`, `skipped`, `failed`). If any export is
   usable, it starts IngestAll and does not wait.
2. **IngestAll** (`infra/constructs/ingest-all-construct.ts`) runs 1 Knowledge Base ingestion job at a
   time over the usable sources, then commits the source record and publishes the watermark per source.

Numbers: `infra/constructs/sync-timing.ts`. Diagram: `docs/diagrams/sync-design-69-v5-2026-11-19.svg`.
AWS quota: 1 concurrent ingestion job per knowledge base and per data source
(`docs/research/kb-ingestion-orchestration-2026-11-18.md`).

## Done when
- [ ] Dev deploy through `./scripts/deploy-dev.sh`.
- [ ] Live proof in dev: a run with both sources configured shows the exports overlapping in the
      execution history and the 2 ingestion jobs in sequence; a forced GitLab 401 still indexes Confluence.
- [ ] The design v5.3 section 11 live checks recorded, and the `[VERIFY]` marks they cover closed.

## Comments
- 2026-11-19: 69a (D-130), 69b (D-131), 69c and 69d (D-132), 69e (D-133) built, not deployed. D-135 deleted the
  code that only tests reached after the cutover. Owner (2026-11-19): keep the 24 h timeouts; a first import
  that runs out of time resumes from its checkpoint.
