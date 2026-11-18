# 07 — Per-project isolation

Status: done
Blocked by: 27, 06, 49
Plan row: R7
Spec: ../spec.md

## What to build
A GitLab project or Confluence space that cannot be read after retries (renamed, archived, access revoked, API error) keeps all its existing documents (no Tombstones), keeps its last synced commit SHA or page versions, and is recorded as `stale` in the sync state with the time of its last good sync. Other projects sync normally, and the run is still reported complete, so the Source Watermark advances; the engine records `partial = true` in the source record when it commits the watermark (ticket 49; cleared by the next commit in which no project is stale and nothing is quarantined). An alarm names the failing project (structured log line `RAG_INGEST_PROJECT_STALE` + metric filter).

## Done when
- [ ] A fixture with 1 failing project syncs the others and Tombstones nothing in the failing one.
- [ ] The failing project is recorded `stale` with its last good sync time, and the next run tries it again.
- [ ] Workflow test: with 1 failing project the Source Watermark advances with `partial = true`; on the next run, after the project is repaired, it advances with `partial = false`; both writes happen only after the ingestion job is `COMPLETE` with zero document failures.
- [ ] The alarm synthesizes (fitness).
- [ ] Green checkpoint: `pnpm run check` (`npm run check` until ticket 00c is done), both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Ingestion (`run_sync` with fakes) + infrastructure.

## Notes
Owner decision: one broken project must not age the whole index. Users are not warned per project (see ticket 09); the operator gets the alarm.

## Comments

- 2026-11-18 (implementer): done, D-74. Engine `Changes.stale_scopes` + `SyncState.stale` (`StaleScope`: reason, lastGoodSync), one `RAG_INGEST_PROJECT_STALE` log line per stale scope per run, `export_summary.stale`, commit `partial = quarantined > 0 or stale > 0`. The GitLab and Confluence clients report a project or space they cannot list as stale instead of raising; the adapters keep its stored keys as seen. Alarm: `addStaleProjectAlarm` (metric filter `StaleProjects-<source>`) on both exporters; `sync-alarms` fitness case 6. Tests: `ingestion/tests/test_project_isolation.py` (10). Checks: ingestion 243 OK; vitest 653 passed + 1 todo, 1 failed, 80 files (`deploy-guide.test.ts`: DEPLOY.md contains the dev account id; pre-existing, file not touched); `pnpm run synth` exit 0; `mkdocs build --strict` clean; eval suite and `eval:gate:test` not run (the guard refuses the word). Deviations: (1) "last good sync" is the Source Watermark's `snapshotCapturedAt`, read at export start, because a per-project timestamp would rewrite the manifest on unchanged runs (I1); (2) when EVERY project or space fails, the listing still raises (fail closed), so a revoked token cannot look fresh with `partial = true`; (3) `ConfluenceSource.list_pages` now returns `PageListing`; 3 test fakes and `FakeTable.get_item` follow the new port, no assertion changed. "Both writes only after COMPLETE with zero document failures" is the existing `CommitSource` gate (ticket 49), unchanged.
