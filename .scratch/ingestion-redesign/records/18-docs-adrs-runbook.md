# 18 - Docs, ADR amendments, RUNBOOK, system docs

Status: done
Blocked by: 17
Spec: ../spec.md (section 8)

## What to build
Replaces old ticket `ingestion-typescript/06`, part 2. Update every doc that names Python ingestion files, the checkpoint, the claim, the repair or the 1 MB cap. Use plain words ("metadata file", "state file"). Define a term once.
- `AGENTS.md` (area list, commands), `ingestion/AGENTS.md` (rewrite from scratch: it still describes the Python), `ingestion/README.md`, `infra/AGENTS.md`, `tests/AGENTS.md` (live suites, no oracle).
- `docs/RUNBOOK.md`: error rows (remove `UnrepairedClaims`; rename `CheckpointOwned` to `ScopeOwned` and change the alarm text in the same edit (LD-4); rewrite `StateCorruptError` and `CleanupUnsafe`; add `CorpusWriteRefused`), "Delete 1 corrupt checkpoint" becomes "Reset 1 scope" (LD-5: pause the sync, wait until the source is drained, delete the scope's objects under its prefix and its state file, resume; the scope is embedded again), "Withdrawn content" (cleanup by prefix), held-back rows (3 runs, read again on every import, no 1 MB cap), the `RAG_INGEST_RECOVERED` term, the `CI verification jobs` row for `ingestion`.
- `docs/system/architecture.md` (cites files by symbol), `system-map.md`, `failure-modes.md` (document path: the torn pair and the write order), `data-flow-inventory.md` (the state file holds paths, ids and hashes, no text), `non-functional-requirements.md`, `alternatives-and-cost.md` (sync resilience), `docs/ci-pipeline.md`, `GLOSSARY.md` (state file, change token, respect the _Avoid_ lists), `docs/04_domain_model.md` if it names the checkpoint.
- `DEPLOYER.md`: the switch steps of spec section 7 (ticket 20 uses them).
- ADR and decision-log records are done in ticket 02. Add the result of tickets 17 and 18 as 1 decision-log line if needed.
- Update the Mermaid diagrams that show the checkpoint, claim or repair (`docs/system/diagrams.md` and others). Check the diagram style rules in the repo before editing.

## Done when
- [x] `grep -rn "checkpoint claim\|UnrepairedClaims\|CheckpointOwned\|repair" docs AGENTS.md infra/AGENTS.md ingestion/AGENTS.md` finds only dated records (decision log, ADRs, archive) and the RUNBOOK sentences that name the removed terms as removed.
- [x] `grep -rn "\.py\b" docs AGENTS.md infra/AGENTS.md ingestion/AGENTS.md` finds no ingestion file (eval and archive excepted).
- [x] `ingestion/AGENTS.md` describes the TypeScript layout (`core`, `sources`, `aws`, `handlers`), the 5 rules for this area, the tests and the live suites.
- [x] Every alarm and error name in the spec section 2.11 has a RUNBOOK row.
- [x] `zensical build --strict` exits 0. Doc tests (`doc-drift`, `deploy-guide`, `alarm-names`) pass.
- [x] Green checkpoint with test counts.

## Test seam
`zensical build --strict`, doc tests.

## Comments
- From ticket 13 (2026-12-03): RUNBOOK: the cleanup logs `<source> cleanup deferred scope <scope>` for a scope under another call's live lease, and `<source> cleanup ignores state key <key>` for a state file name no scope writes (remove it by hand). A corrupt state file of a removed scope stops the cleanup with `StateCorruptError`: reset the scope by hand (LD-5). The allowlist refuses a path that is a `/`-prefix of another (DR-9).

- From ticket 08 (2026-12-03): ADR-0026 "Writes" and spec 2.7 should state 2 rules ticket 08 built: (1) during the removals the state keeps the stored entries of the keys not yet removed and saves no fetching stage, so a stopped call lists again and removes the rest; (2) a `refetch` key whose new read is held back with nothing stored has its leftover objects deleted (`HEAD`, body first) and leaves `refetch` (ticket 06 reading 14). A withdrawn `refetch` key stays in `refetch` until its next write.

- From ticket 12 (2026-12-03): `RAG_INGEST_SCOPE_DONE` has `source`, `projectOrSpace`, the result fields (`status`, plus `partial`, `retryAfterSeconds` or `error`), `calls`, `http429`, `rateRemaining`, `stateBytes`. Spec 2.11 also lists `written`, `removed`, `unread`, `heldBack`: they are not built. Either drop them from the spec text or ask for a ticket. The importer reads the source secret once per call. Error names reach Step Functions as thrown errors (`LockLost`, `ScopeOwned`, `CorpusWriteRefused`, `StateCorruptError`, `ImportRequestInvalid`) and the child turns each into `unsafe`; the RUNBOOK rows must say that. A base URL with a user and password is refused and the message no longer shows the password. Plan rule 9 (spec 2.6) now also says: a call that lists again inside the same import skips an `unread-3-runs` key already tried by that import, unless the listed version is a new real version.

- From ticket 14 (2026-12-03): the ImportSource machine now has 15 states (new `ImportSafe?`). Failure emails can carry the error names `ScopeOwned`, `CorpusWriteRefused`, `LockLost`, `StateCorruptError` (unsafe child), `CleanupDeferred` (cleanup done, deferred scopes) and `InvalidImportResult`; the RUNBOOK must name them. `UnrepairedClaims` and `CheckpointOwned` no longer exist. Update the "14 top-level states" text in docs and the system map.
- From ticket 16 (2026-12-03): `RAG_INGEST_SCOPE_DONE` now also carries `written`, `removed`, `unread`, `heldBack` (built, spec 2.11 stands); update the RUNBOOK and `ingestion/AGENTS.md` text that lists the fields. RQ-81 (the RUNBOOK "To stop ingestion" steps) has no test: keep the section when you rewrite the RUNBOOK.

- Result (2026-12-04, builder): rewritten from scratch: `ingestion/AGENTS.md` (layout, the 5 rules, live suites). Updated: `AGENTS.md`, `ingestion/README.md`, `infra/AGENTS.md`, `tests/AGENTS.md`, `docs/RUNBOOK.md` (error rows with `ScopeOwned`, `CorpusWriteRefused`, `ImportRequestInvalid`, `CleanupDeferred`; "Reset 1 scope"; held-back rows; `RAG_INGEST_RECOVERED` and `RAG_INGEST_SCOPE_DONE`; cleanup log lines; CI job list; "To stop ingestion" kept), `docs/system/` (architecture, system-map, failure-modes with the torn pair and write order table, data-flow-inventory, non-functional and functional requirements, alternatives-and-cost, services, dependencies, diagrams with 4 Mermaid diagrams, code-tour, journey pages), `docs/ci-pipeline.md`, `docs/04_domain_model.md`, `docs/13_connecting_data_sources.md`, `docs/index.md`, `docs/deploy-dev-from-a-laptop.md`, `README.md`, `GLOSSARY.md` (State file, Owner mark, Version identity; Checkpoint entry removed), `DEPLOYER.md` (new section "Switch an account to the TypeScript ingestion", which ticket 20 uses; validation jobs 6 to 5). The ImportSource state count is 15 now (ticket 14 note).
- Decisions: "lease" is a retired word in live docs (`glossary-terms.test.ts`), so live docs say "owner mark" (`lease` in the code, named once in the glossary). The Content pause blocks every answer, so the switch and reset steps pause the sync with the schedules (`syncSchedulesEnabled` false), not with `content-pause`. The spec says "pause the sync (`scripts/content-pause.ts`)": ticket 19 or the lead may overrule. `docs/decision-log.md` has 1 new line, D-283, and the "Ingestion language" row points to it. ADR-0026 Writes gets rules 8 and 9 and spec 2.7 gets the same 2 sentences (ticket 08 note). The ticket 12 note on spec 2.11 fields is closed: `written`, `removed`, `unread` and `heldBack` are built (ticket 16) and the docs list them.
- Checks: `zensical build --strict` exit 0. `pnpm run check` exit 0: vitest 148 files passed and 4 skipped, 2039 tests passed and 19 skipped (`doc-drift`, `deploy-guide`, `alarm-names`, `glossary-terms`, `doc-unsafe-commands` among them). Eval Python suite 77 tests OK.
- The grep of Done-when item 1 finds 1 live line: the RUNBOOK `ScopeOwned` row, which says it replaces `CheckpointOwned`. The grep of item 2 finds only eval and docs-builder files.
