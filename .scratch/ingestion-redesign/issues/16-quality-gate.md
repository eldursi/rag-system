# 16 - Quality gate: coverage, mutation checks, rule review

Status: ready-for-agent
Blocked by: 09, 12, 13
Spec: ../spec.md (sections 4 K12, 6 items 4 and 5; RQ-114)

## What to build
No new feature. A review ticket that closes the test gap before the old code goes.
- Run `pnpm run test:coverage:ingestion`. Each of `core`, `sources`, `aws`, `handlers` must reach 90 % lines and branches. Add tests, not exclusions, for gaps. Record the table.
- Rule review: list the old test names (the Python `test_*.py` and the old port `*.test.ts` in `ingestion/tests/`) and map each to a new test or a written reason to drop it (the spec section 3 table gives the dropped rules: RQ-23, RQ-41, RQ-42, RQ-55, RQ-62, RQ-110, RQ-115). Include the old tests that tickets 12 and 13 deleted (their Comments list them). Save the map in Comments. Any rule with no test and no reason gets a test.
- Retained-requirement map (RQ-114, RQ-105, RQ-108): list **every** `must` RQ that the design keeps, which is all `must` rows of `requirements.md` except the dropped ones (RQ-23, RQ-41, RQ-42, RQ-55, RQ-62, RQ-110, RQ-115, and RQ-54 and RQ-57 as reshaped). For each, 1 named test (file and title) or "covered by an untouched test" with its name, so rows already covered stay on the list. No `must` row may be blank. RQ-18, RQ-25 to RQ-28, RQ-56, RQ-70 to RQ-72, RQ-90, RQ-91 must have named tests. RQ-105 points to the sentinel test of ticket 12 and the engine test of ticket 08. RQ-108 points to the third-source test and the import-graph test of ticket 08.
- Run the hand mutation checks of spec section 6 item 4 again on the integrated code, 1 at a time, and record each as "broke, test X failed, restored". The list includes the recovery gate, the cursor decision, the inventory-or-delta rule, the compare-ref rule, the cleanup lease and the held-back retry.
- Contract tests: the state file example, the 5-key index request, the metadata keys, the source record items. All pass.
- Real SDK error classes: grep the fakes. No fake throws a plain `Error` with an AWS error name.

## Done when
- [ ] Coverage table in Comments, all 4 areas at least 90 % lines and branches.
- [ ] The old-to-new test map is in Comments with no unmapped rule.
- [ ] Every mutation check in the list has a result line.
- [ ] Green checkpoint with test counts.

## Test seam
The whole suite.

## Comments

- From ticket 08 (2026-12-03): RQ-108 tests: "an invented source runs a whole call through the unchanged engine" and "the import graph: scope-run.ts, plan.ts and state.ts reach no source file, no source package and no SDK" (`ingestion/tests/scope-run-batches.test.ts`). Limit to record: `state.ts` parses 2 cursor shapes (`gitlab`: `{branch, sha}` and `path` refs; any other source: `{spaceId}` and `pageId` refs). A third source with another cursor shape needs a `state.ts` change. RQ-105 engine test: "a run with an unread, a not-UTF-8, an over-budget and a refused document logs no document text".

- From ticket 12 (2026-12-03): coverage of `test:coverage:ingestion` after ticket 12 (1,126 passed): all files 98.94 % statements, 96.91 % branches, 99.23 % lines; `handlers/` 95.75 % lines and 97.14 % branches; `scope-worker.ts` 100 % lines and 95.83 % branches. Mutations done in 12 (21, all killed, listed in ticket 12 Comments) cover the owner check, the event check, the margin boundary, the pacing, the stats, the buckets, plan rule 9 and the log-text rule: do not repeat them, extend them. The RQ-105 owner test is `import-handlers.test.ts` "RQ-105" (GitLab and Confluence, sentinel text and secrets); the engine-level one is in `scope-run-batches.test.ts`. Old tests rewritten or removed in 12 (map them): `handler-wiring.test.ts` (rewritten), the importer half of `lambda-entry-points-import.test.ts` (moved to `import-handlers.test.ts`), `engine.test.ts` `TestSharedHandler` (full env).

- From the lead (2026-12-03, after ticket 12): spec 2.11 lists `written`, `removed`, `unread` and `heldBack` counts on the `RAG_INGEST_SCOPE_DONE` line; ticket 12 built only `calls`, `http429`, `rateRemaining`, `stateBytes`. Add the 4 counts in `scope-run.ts` `done()` with a failing test first (this is a small code change inside the gate).
