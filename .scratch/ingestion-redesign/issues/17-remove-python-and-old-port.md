# 17 - Remove the Python and the old port leftovers

Status: ready-for-agent
Blocked by: 14, 16
Spec: ../spec.md (sections 2.1, 3 RQ-110, RQ-115)

## What to build
Delete what the redesign replaced. Replaces old ticket `ingestion-typescript/06`, part 1 (code and CI). The docs part is ticket 18.
- Python: `ingestion/**/*.py`, `ingestion/requirements.txt`, `ingestion/oracle/`, `ingestion/fixtures/oracle/`, the Python test fakes. Keep `.python-version`: `eval/` and the docs builder (`zensical`) need it.
- Old port code and old ports. Tickets 03 to 16 were additive, so this is the first removal of: the old `listTree`, `listSpace` and `deprecatedIds` methods and their fakes, the `STATE_PREFIX` and `SourceShape` fields of the content modules, and the 1 MB-cap leftovers, plus the old files that nothing imports now: `core/engine-state.ts`, `core/engine-run.ts`, `core/checkpoint-claim.ts`, `core/import-worker.ts` (old), `core/gitlab-adapter.ts`, `core/confluence-adapter.ts`, `core/cleanup-removed-content.ts` (old), `aws/s3-object-store.ts`, `aws/checkpoint-store.ts`, the old `SourceShape` leftovers. Check each with a search before deleting. Say in Comments what stayed and why.
- Old tests of replaced modules and the oracle tests: `core-oracle`, `control-oracle`, `run-oracle`, `plan-sync`, `sync-state`, `checkpoint-*`, `engine*`, the old `import-worker`, `import-export`, `interrupted-export`, `resumable-listing`, `change-only-sync`, `withdrawn-content`, `error-policy`, `project-isolation`, `import-concurrency`, `import-completeness`, `cleanup-*`, `sync`, and the old fixtures `checkpoint-golden.json`, `checkpoint_golden.json`. Ticket 16's map says which new test covers each. Delete only those it lists.
- Sample generators: run `pnpm run gen:seed-metadata -- --check` and `pnpm run gen:confluence-samples -- --check` once against the new rendering. If a committed sample differs, regenerate once and review the diff. Then delete `scripts/gen-seed-metadata.ts`, `scripts/gen-confluence-samples.ts`, `scripts/sample-import.ts`, the 2 `gen:*` scripts in `package.json`, `ingestion/tests/seed-metadata.test.ts` and `confluence-samples.test.ts`. The `sample-corpus/` and `sample-confluence/` files stay as plain fixtures; `metadata-size-budget.test.ts` keeps checking them.
- CI and tooling: remove the `ingestion` job from `.gitlab-ci.yml` and the `ingestion` line from the green checkpoint in `AGENTS.md` (3 commands for the backend remain: `pnpm run check`, eval, zensical). Remove the `.claude/settings.json` allow entry for the Python suite.
- Add 1 repo test: no tracked file matches `ingestion/**/*.py` (use `tests/support/repo.ts`).

## Done when
- [ ] `git ls-files 'ingestion/*.py'` is empty (the lead runs it).
- [ ] No import of a deleted file remains (`tsc` passes).
- [ ] Coverage still at least 90 % in the 4 areas.
- [ ] The sample files are unchanged, or their regeneration diff is in Comments.
- [ ] Green checkpoint with test counts (3 backend commands, plus the frontend line is not needed).

## Test seam
Full checkpoint, the new no-Python test, `doc-drift`.

## Comments

- From ticket 07 (2026-12-03): remove the log-term re-export from `engine-run.ts`; `sync-alarms.architecture.test.ts` then imports them from `scope-run.ts`.
- From ticket 13 (2026-12-03): no handler uses `core/cleanup-removed-content.ts` any more; delete it with `tests/cleanup-removed-content.test.ts` and its uses in `tests/support/runs.ts` and `tests/run-oracle.test.ts`. `StateStore.listScopes` has no production caller (the cleanup uses `listStateFiles`); delete it or keep it for tests.
- From ticket 08 (2026-12-03): `PreconditionRefused` moved to `core/errors.ts`; `aws/corpus-store.ts` re-exports it. Import it from `core/errors.ts` and drop the re-export. `state.ts` has its own `metadataKey`; the copy in `engine-state.ts` goes with that file.
- From ticket 10 (2026-12-03): `gitlab-scope-adapter.ts` imports `COMPARE_MAX_PATHS` from `gitlab-adapter.ts`; move it (with `GITLAB_DIFF_FILES_LIMIT`) before deleting the old adapter. `engine-state.ts` re-exports `ListingUnavailable` from `errors.ts`; drop it with the old engine. `buildMetadata(doc, modifiedAt?)` keeps the front-matter date when `modifiedAt` is absent: make `modifiedAt` required and drop `frontMatterModifiedEpoch` once the old engine is gone.
- From ticket 11 (2026-12-03): `ConfluenceHttpSource.listSpace` and `deprecatedIds` serve only the old adapter; delete them with it. Keep `tests/support/adapter-run.ts` and `confluence-api.ts` (the new tests use them).

- From ticket 12 (2026-12-03): the handlers use only the new code. Old pieces with no production caller (delete with their tests): `core/import-worker.ts` (its re-exports of `TIME_MARGIN_MS`, `CHECKPOINT_EVERY`, `CLAIM_MARGIN_MS`, `LambdaCall` go too), `core/engine-run.ts` (also re-exports `ImportRequestInvalid`, which now lives in `core/errors.ts`), `core/checkpoint-claim.ts`, `core/cleanup-removed-content.ts`, `core/confluence-adapter.ts`, `core/gitlab-adapter.ts`, `core/engine-state.ts`, `aws/checkpoint-store.ts`, `aws/s3-object-store.ts`. Move before deleting: `COMPARE_MAX_PATHS` (gitlab-adapter, used by `gitlab-scope-adapter.ts`), `PermanentDocumentError` and the `SourceShape` and `Document` types (engine-state, used by the new adapters, `gitlab-content.ts`, `confluence-content.ts` and both HTTP clients). `handlers/config.ts` `s3Bucket` is now unused by production (`runImport` reads `S3_BUCKET`); drop it and its 2 config tests. `scripts/sample-import.ts` is the last user of `engine-run.ts` and `checkpoint-claim.ts`. `engine.test.ts` `TestSharedHandler` tests `runImport` and stays (keep it when the rest of that file goes).

- From ticket 14 (2026-12-03): (1) `ingestion/tests/import-handlers.test.ts` line 26 has the fake token `(a fake GitLab token, fixed by the lead)`; `tests/no-committed-credentials.test.ts` fails on it. Rename the fake value so it does not match the GitLab token pattern. (2) `tests/ingestion-engine-synth.test.ts` imports `STATE_PREFIX` from `ingestion/core/gitlab-content.ts` and `confluence-content.ts`; when you delete those files, use the literal `ingestion-state/<source>/`. (3) `infra/constructs/source-import-construct.ts` comments (`SOURCE_IMPORTS`) still name `STATE_PREFIX` in the old files.
- From ticket 16 (2026-12-03): the old-to-new test map is in `../records/16-quality-gate.md`. Delete the files that map lists as replaced or dropped; `engine.test.ts` keeps only TestSharedHandler (region default and override, missing variable). `engine.test.ts` TestSourceIsolation and TestTestIsolation are covered by the new `source-isolation.test.ts`; delete them with the file. `gitlab-scope-adapter.test.ts` imports `GITLAB_DIFF_FILES_LIMIT` (and `COMPARE_MAX_PATHS`) from `core/gitlab-adapter.ts`: when you move the constants, update that import. `ScopeFile` has a required `counts` field now; cleanup builds its file through `openScope`, so nothing else needs it. The fake GitLab token in `import-handlers.test.ts` must stay without a real token prefix shape (the credentials test scans tracked files).
