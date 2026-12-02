# 01 — ExportSource: 1 definition, 1 execution per source

Status: ready-for-human
Blocked by: none
Spec: ../spec.md (sections 2.1, 3.5, 3.6, 9.2, 9.6)

## What to build
Replace ExportAll with `ExportSource`: 1 state machine, started by 1 schedule per source with input
`{"source": "<name>"}`. A `Choice` routes to a `Pass` with that source's configuration (fixed at synth).
Lock acquire and release become native conditional DynamoDB writes. Completion is native. The exporter
keeps its current batch work in this ticket, so the change is only the execution boundary.

## Done when
- [ ] No ExportAll, no outer Map, no `AnyFailed`.
- [ ] 2 schedules, both disabled in dev while the mock or invalid credentials are in use.
- [ ] Unknown source fails before any lock (F11). Lock held → `Skipped` (F10).
- [ ] Mock run: GitLab fails, Confluence still sends its request (F1).
- [ ] Architecture tests updated: `sync-machines`, `sync-alarms`, `sync-cadence`.
- [ ] Every error path after `AddLock` that can leave an exporter call running waits `drainWait`
      (exporter Lambda timeout + 60 s) before the native release (spec 9.2). Simulator test per path.
- [ ] `SendIngestionRequest` with an unknown result: retries send the same body; after the retries the
      path releases (no drain: the Map has returned) and notifies (spec 9.6). Simulator test.
- [ ] Native acquire: free, expired and own-retry succeed; held by another owner → `Skipped` (simulator).
- [ ] History bound for ExportSource counts the retry events of every retrier, not only the happy path.
- [ ] Green checkpoint, test counts recorded.

## Test seam
CDK template assertions; dev deploy with the source mock.

## Comments
- 2026-12-02 (build): built and tested; not deployed. Done: every item except the F1 mock run, which needs a dev
  deploy. Dev preview (`cdk diff`, `.claude/reports/2026-12-02-ticket01-dev-diff.txt`) destroys the 11 ExportAll
  resources (machine, log group, schedule, DLQ, 2 roles, 2 policies, 3 alarms) and adds 13 ExportSource resources
  (2 schedules, both DISABLED). No table, bucket or Knowledge Base changes; RagRetrievalStack has no differences.
  Waiting for the owner's go-ahead to deploy. Checkpoint: vitest 1,194 passed, 1 failed (glossary words in
  `presentation/`, not this change), 2 skipped; ingestion 326 OK; eval 77 OK; synth OK; `zensical build --strict` OK.
- 2026-12-02 (Claude): Code done (ExportSource per source, scope Map, drain, release). Left for the owner: dev deploy with the mock, F1 run. Not committed.
- 2026-12-02 (Claude): audited against Done when: `.claude/reports/2026-12-02-resumable-export-ticket-audit.md`. Live items remain for the owner.
