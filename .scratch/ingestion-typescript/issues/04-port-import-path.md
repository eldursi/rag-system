# 04 — Port the import path: engine run, claim, retries, sources, cleanup

Status: ready-for-agent
Blocked by: 02
Spec: ../spec.md (sections 3 F1-F10 F15 F16, 5 R4 R5 R7 R8 R10 R11)

## What to build
- `ingestion/core/`: the engine run (`importBatch`, checkpoints every 25 documents, saved listings,
  `more`, `wait`), the checkpoint claim and repair, the worker (owner check, time margin 120 s,
  result `more`, `retry`, `complete`, `failed`), the retry policy and rate limit, cleanup of removed
  projects or spaces, and the GitLab and Confluence adapters.
- `ingestion/sources/`: the GitLab and Confluence HTTP clients on `fetch`:
  `AbortSignal.timeout(30_000)`, 1 `isTransient` rule, `redirect: 'error'` (R7). Strict base64 and
  `TextDecoder('utf-8', { fatal: true })` (R5).
- `ingestion/aws/`: the S3 object store and the checkpoint store with `IfMatch` and `IfNoneMatch`
  (R4), the Secrets Manager readers, the allowlist loader.
- `ingestion/handlers/`: `gitlab-import.ts`, `confluence-import.ts`, `cleanup-removed-content.ts`.
- Log lines keep the literal terms `RAG_INGEST_HELD_BACK`, `RAG_INGEST_PROJECT_STALE` and
  `RAG_INGEST_SCOPE_DONE` (R10).
- Export `TIME_MARGIN_MS` and `CHECKPOINT_EVERY` from 1 module (R11).
- Port `scripts/gen_seed_metadata.py` and `scripts/gen_confluence_samples.py` to TypeScript;
  regenerate the committed samples.

Add `@aws-sdk/client-s3` and `client-secrets-manager` (D3).

## Done when
- [x] TypeScript twins of every remaining Python test file, including `test_import_concurrency`,
      `test_error_policy`, `test_retry`, `test_resumable_listing`, `test_interrupted_export`,
      `test_change_only_sync`, `test_withdrawn_content`, `test_project_isolation`,
      `test_import_completeness`, `test_checkpoint*`, `test_cleanup_*`, `test_gitlab_client`,
      `test_allowlist`, the config tests and `test_lambda_entry_points`. The fakes in
      `ingestion/tests/support/` become TypeScript.
- [x] A checklist in Comments maps each Python test to its twin or a written reason to drop it.
- [x] A broken base64 or non-UTF-8 GitLab answer leaves the stored document unchanged (R5).
- [ ] The regenerated samples in `sample-corpus/` and `sample-confluence/` are reviewed once; the
      sample tests pass against the TypeScript generators.
- [x] Fakes throw the real SDK v3 error classes (`NoSuchKey`, `PreconditionFailed` with
      `$metadata.httpStatusCode` 412), and the fake `fetch` raises the real undici error shapes
      (`TypeError: fetch failed` with `cause.code`, `TimeoutError` from `AbortSignal.timeout`).
- [ ] Opt-in live suite `ingestion/tests/live/checkpoint.live.test.ts` (runs only with
      `RAG_LIVE_BUCKET=<dev corpus bucket>`; skipped otherwise): 2 writers claim 1 checkpoint and
      exactly 1 wins; `IfMatch` delete refuses a stale ETag; under a test-only prefix that it
      deletes after. Results recorded in Comments with the date.
- [x] Python decision oracle for the run: `ingestion/oracle/gen_run_oracle.py` runs the Python
      `import_batch` and cleanup over the fake sources and stores of `ingestion/tests/support/` for
      about 30 scenario sequences (first import, unchanged, compare, rename, delete, tree walk,
      unread file, held back then fixed, unreadable project, `more` with saved listing, `wait`,
      crash and repair, Confluence label flip, cleanup in 2 calls). It writes
      `ingestion/fixtures/oracle/run.json`: per call the status, keys written, removed, withdrawn,
      held back, the cursors and the result counters. A Vitest test expects the same decisions.
      Deliberate differences carry a `tsDiffers` reason.
- [x] Hand mutation checks, each recorded as `mutation | test that failed`: listing failure marks
      nothing removed, compare over 500 paths walks the tree, rename removes the old path, label
      flip refetches, `assertOwner` before each write, claim `IfNoneMatch` on first write, repair
      deletes the in-flight pair, retry budget 180 s, `Retry-After` over the call budget returns
      `retry`, strict base64. A surviving mutation gets a new test.
- [x] Coverage of `ingestion/core` and `ingestion/sources` at least 90 % lines and branches.
- [x] Green checkpoint, all 4, with test counts.

## Test seam
Vitest; fake source APIs and an in-memory S3 with ETags.

## Comments
- From ticket 02 (2026-12-03): the worker passes `CHECKPOINT_EVERY = 25` to the engine; the engine's
  own default `CHECKPOINT_EVERY_DOCUMENTS = 200` applies only to direct callers (the sample
  generators). Port both. Ticket 02 ported neither, nor the log event names.
- From ticket 02: `ingestion/tests/checkpoint-golden.test.ts` drives the pure functions with a small
  helper, because `importBatch` did not exist yet. Add a golden test that runs the real
  `importBatch`.
- From ticket 02: until ticket 05, the Python Lambda assets also ship `ingestion/core`, `oracle`
  and `fixtures` (inert files; only the asset hashes change).

### Builder part B, 2026-12-03

Files: `ingestion/core/retry.ts` (checked, 1 change), `ingestion/sources/{http,models,gitlab-client,confluence-client}.ts`,
tests `retry`, `source-http`, `gitlab-client`, `confluence-client` (`ingestion/tests/*.test.ts`), support
`tests/support/{fake-http,gitlab-api}.ts`.

Review of the earlier builder's files: `retry.ts` matches `retry.py` (4 attempts, 1 s base, 20 s and 60 s caps,
180 s budget, rate limit, `sleepBudget` branch). One change: `TRANSIENT_CAUSE_CODES` had 6 codes; R7 names 3, so
it now holds exactly `ECONNRESET`, `UND_ERR_SOCKET`, `UND_ERR_HEADERS_TIMEOUT`. `retry.test.ts` and
`fake-http.ts` kept; added a test for the 180 s run budget (no Python test covered it).

Test map:
- `test_retry.py` (6 + 1 tests) -> `retry.test.ts` `TestRetryPolicy`, `TestRequestRateLimit`, same names.
  Python `http.client` and `URLError` cases become the undici shapes (`fetch failed` + `cause.code`, `terminated`,
  `TimeoutError`). Added: the transient rule case by case, the 180 s budget, `WaitRequired`.
- `test_gitlab_client.py` (5 tests) -> `gitlab-client.test.ts` `TestGitLabHttpSource`, same names, driven through
  `head`, `listTree`, `readFile` (the Python tests went through the adapter, which is part A's).
  Added: `TestGitLabClientReads`, `TestGitLabClientHttp`, `TestGitLabClientEdges` (head, compare, citation URL,
  broken base64 -> `null`, non-UTF-8 -> `PermanentDocumentError`, 30 s timeout, `redirect: 'error'`, retries,
  `WaitRequired` not swallowed).
- No Python test of `http.py` exists: new `source-http.test.ts` (base URL checks, `quote`/`urlencode` parity with
  urllib, `getJson`).
- No Python test of the Confluence client alone: `TestConfluenceClient` in `test_change_only_sync.py` (4 tests, via
  the adapter) -> `confluence-client.test.ts` `TestConfluenceClient`, same names, via the client. Added
  `TestConfluenceClientFailures` (unreachable host link, malformed results, label failure, guard, `WaitRequired`).

Counts: retry 10, source-http 8, gitlab-client 26, confluence-client 16 tests; `pnpm run check` 118 files, 1418 passed, 2
skipped; Python unittest 393 OK; `zensical build --strict` exit 0.

Coverage (`retry.ts` + `sources/**`): lines 99.6 %, branches 94.3 %, statements 98.1 %. `http.ts` 100 %.

Mutations (each applied, tests run, restored, files compared byte for byte):
- retry budget 180 -> 100000 | `the waits of 1 run never add up to more than 180 s`
- Retry-After over call budget no longer raises (`if (false)`) | `a worker sleeps a retry after that fits...`, 3 client `WaitRequired` tests
- strict base64 check removed | `a read answer with broken base64 leaves the file unread`
- fatal UTF-8 decode off (`core/engine-state.ts`, restored) | `a read answer that is not utf-8 is held back...`, `holds back bytes that are not UTF-8`
- `redirect: 'follow'` | `returns the body and headers...`, both clients' `...refuse redirects` tests
- 429 removed from `isTransient` | `only the listed fetch failures are transient` and 5 more
First run left 1 surviving mutation (budget): fixed by the new budget test.

Open points:
- Models `ProjectHead`, `GitLabFile`, `Diff`, `PageSummary` are in `ingestion/sources/models.ts` (camelCase of
  `models.py`); `SourceDoc` and `ConfluencePage` are the `core/` ones. Part A may define the same: join on 1.
- Constructors take 1 options object (`{ baseUrl, token, allowedProjects, retry?, fetch? }`;
  `{ baseUrl, email, apiToken, spaces, retry?, fetch? }`), not positional arguments.
- A GitLab body with a UTF-8 BOM: `TextDecoder` strips it, Python kept it (`readableText`, ticket 02): same
  content-hash effect only for BOM files; not changed here.
- `retryAfterSeconds` accepts the IMF HTTP date only (Python accepted other RFC 2822 forms).
- Clients log with `console`; the handler's structured logging is part A's.

### Builder part A, 2026-12-03
Scope: engine run, claim, worker, cleanup, both adapters, config readers, `ingestion/aws`, the 3 handlers,
the run oracle and the live suite. Part B (retry, `ingestion/sources`, the fake `fetch`) and part C (the
sample generators) are not in this comment.

**Checkpoint (my worktree, one step at a time).**
1. `pnpm run check`: exit 0. tsc, eslint, mermaid lint, vitest 142 files passed, 1 skipped; 1615 tests passed, 7 skipped; cdk synth.
2. `cd ingestion && python3 -m unittest discover -s tests -t .`: 393 tests, OK.
3. `cd eval && python3 -m unittest discover -s tests -t .`: 77 tests, OK.
4. `zensical build --strict`: exit 0.

**Checklist: Python test to TypeScript twin** (all files in `ingestion/tests/`; a twin keeps the Python test names in lower case words; added tests start with "Added:" in a comment).
| Python file | Twin | Note |
| --- | --- | --- |
| test_engine | engine.test.ts | plus isolation scans |
| test_checkpoint_claim | checkpoint-claim.test.ts | plus 3 added (first write, corrupt or malformed claim, null claim) |
| test_checkpoint | checkpoint.test.ts | |
| test_checkpoint_store | checkpoint-store.test.ts | fake S3 throws real `NoSuchKey` and `S3ServiceException` 412/409; plus 5 added |
| test_checkpoint_golden | checkpoint-golden.test.ts | now runs the real `importBatch`; the recorded bytes did not change |
| test_import_export | import-export.test.ts | plus 2 added (saved listing, owner check before every write) |
| test_import_worker | import-worker.test.ts | plus 6 added (log line, failed and partial results) |
| test_cleanup_removed_content | cleanup-removed-content.test.ts | |
| test_cleanup_handler | cleanup-handler.test.ts | |
| test_allowlist | allowlist.test.ts | |
| test_gitlab_config, test_confluence_config | gitlab-config.test.ts, confluence-config.test.ts | |
| test_resumable_listing | resumable-listing.test.ts | paged fakes are typed to part B's `listTreePage` and `listSpacePage` |
| test_interrupted_export | interrupted-export.test.ts | |
| test_withdrawn_content | withdrawn-content.test.ts | |
| test_sync | sync.test.ts | |
| test_import_completeness | import-completeness.test.ts | |
| test_import_concurrency | import-concurrency.test.ts | |
| test_project_isolation | project-isolation.test.ts | drops the HTTP retry count and TestPartialLastCompleteSync (below) |
| test_change_only_sync | change-only-sync.test.ts | drops TestGitLabClient and TestConfluenceClient (below) |
| test_error_policy | error-policy.test.ts | drops TestTransientRetries (below) |
| test_lambda_entry_points | lambda-entry-points-import.test.ts | only TestCleanupEntryPoint and TestImporterEntryPoint; the other 3 classes are ticket 03 |

Dropped from part A with a reason:
- TestGitLabClient, TestConfluenceClient (test_change_only_sync) and TestTransientRetries (test_error_policy): they go through the real HTTP clients, so they are part B's twins.
- project_isolation: the "4 attempts" assertion is the client's retry (part B); TestPartialLastCompleteSync tests `DynamoSourceLock.commit` (ticket 03). The `last_snapshot` read has its twin in `lock-reads.test.ts`.
- test_import_completeness `TestSourceReportsIncompleteness`: ported over the fake project (`readListing`), not over HTTP.
Not in part A, not touched: test_gitlab_client, test_retry, test_seed_metadata, test_confluence_samples, test_scheduled_ownership, test_source_lock, test_source_record, test_accept_index_request, test_finalise_index, test_index_consumer, test_contract (parts B, C and ticket 03).
Tests with no Python twin: `s3-object-store.test.ts`, `secrets.test.ts`, `lock-reads.test.ts`, `engine-guards.test.ts`, `handler-wiring.test.ts`.

**Run oracle.** `python3 ingestion/oracle/gen_run_oracle.py` writes `ingestion/fixtures/oracle/run.json`: 36 scenarios, 81 steps (24 GitLab, 12 Confluence). Each step records status, wait seconds, result counters, source calls, keys written, deleted and marked deprecated, objects, entries, held-back keys with reason, unreadable projects with last good sync, and cursors. `ingestion/tests/run-oracle.test.ts` replays them. All 38 tests pass. `TS_DIFFERS` is empty: TypeScript decides like Python in every step. The test fails when a listed step stops differing, so the map stays true. Not in the oracle: the saved paged listing (the Python fakes have no paged source); its twin is `resumable-listing.test.ts`.

**Coverage** (v8, `vitest run ingestion`): core 99.1 % lines, 95.3 % branches; aws 100 % and 96.2 %; handlers 95.4 % and 90.0 %. Files under 90 % on one measure: `core/checkpoint-claim.ts` 88.5 % branches, `core/confluence-content.ts` 87.5 % branches and `core/formats.ts` 80 % branches (ticket 02 files), `handlers/run-import.ts` 83.3 % lines. `ingestion/sources` is part B.

**Hand mutations** (each applied alone, whole `ingestion` suite run, source restored after):
| mutation | test that failed |
| --- | --- |
| listing failure marks nothing removed (seen keys emptied) | TestConfluenceChangeOnly: every space failing fails closed and deletes nothing (and 12 more) |
| compare over 500 paths walks the tree (cap raised) | TestCompareSizeCap: a compare over the cap walks the tree; oracle |
| rename removes the old path (rename side dropped) | TestGitLabScope: a rename marks the old path removed and fetches the new (and 5 more) |
| label flip refetches (flip test removed) | TestConfluenceLabelOnlyChange: a deprecated label added without an edit refetches the page (and 2 more) |
| assertOwner before the body put removed | ScopeExportTest: loss of source ownership stops later writes and keeps inflight |
| assertOwner before the metadata put removed | same test |
| assertOwner before the first removal delete removed | SURVIVED. New test: ScopeExportTest: every write and delete is directly preceded by an owner check. It now fails the mutation, and the 2 above too. |
| claim IfNoneMatch on first write removed | ScopeCheckpointStoreTest: two creators cannot both claim a new scope |
| repair does not delete the metadata file | SURVIVED the Python twin (only the oracle caught it). Added an assertion to ScopeRepairTest: repair deletes inflight s3 objects of a document the source then deleted. |
| repair does not delete the body | ScopeRepairTest and CleanupTest: crash before checkpoint repeats at most one batch |
The retry-budget, `Retry-After` and strict-base64 mutations of the ticket are part B's.

**Live suite.** `ingestion/tests/live/checkpoint.live.test.ts` is written and skipped without `RAG_LIVE_BUCKET` (5 tests skipped in the run above). It was NOT run against S3: it needs a dev bucket and credentials. It uses a test-only source name `live-test-<uuid>` and deletes that prefix in `afterAll`. Record the first live result here with its date.

**Open points for the lead.**
- `ingestion/handlers/http-sources.ts` is the seam: `createGitLabSource` and `createConfluenceSource` throw `SourceClientsNotConnected` until part B's `GitLabHttpSource` and `ConfluenceHttpSource` are connected (the replacement code is in the file comment). `handler-wiring.test.ts` then changes to build the adapter.
- `core/source-lock-port.ts` (`LockLost`, `LockHolderPort`) and `aws/lock-reads.ts` (`DynamoLockReader`) are minimal and overlap ticket 03's lock; replace them with 03's and keep the `holder` and `lastSnapshot` calls.
- The 409 `ConditionalRequestConflict` mapping to `CheckpointConflict` is a TypeScript addition (S3 answers 409 for concurrent conditional writes).
- `core/gitlab-source.ts` and `core/confluence-source.ts` hold the source interfaces and model types (`ProjectHead`, `Diff`, `GitLabFile`, `PageSummary`); `ingestion/sources/models.ts` should import them.
- `tests/architecture/sync-alarms.architecture.test.ts` (rule 8) still reads `TIME_MARGIN_MS` from `ingestion/common/import_worker.py`; repoint it to `ingestion/core/import-worker.ts` when the Python file goes. `tests/import-step-time.test.ts` is already repointed.
- `infra/constructs/sync-timing.ts` comments still name `import_worker.py`. The metric filters for `RAG_INGEST_HELD_BACK` and `RAG_INGEST_PROJECT_STALE` (`python-import-lambda.ts`) match the literal terms the TypeScript engine logs.
- `ingestion/tests/support/sources.ts`: the fake GitLab project now builds its title from the front matter, like the real client.

### Integration, 2026-12-03

**Joined.**
- `ingestion/handlers/http-sources.ts` builds `GitLabHttpSource` and `ConfluenceHttpSource`. `SourceClientsNotConnected` is deleted.
  `handler-wiring.test.ts` now builds the real `GitLabAdapter` and `ConfluenceAdapter` over the real clients.
- Both clients declare `implements PagedGitLabSource` and `implements PagedConfluenceSource`.
- 1 set of model types: the core ones (`core/gitlab-source.ts`, `core/confluence-source.ts`). The two copies were field for field the same.
  `ingestion/sources/models.ts` is deleted; the clients and 2 tests import from core.
- 1 lock: `core/source-lock-port.ts` keeps only the small ports `LockHolderPort` and `SourceLockPort` (`DynamoSourceLock` satisfies them) and `LockItem`.
  The importer and cleanup handlers use `DynamoSourceLock` (`holder`, `lastSnapshot`). `LockLost` and the attribute names come from `core/source-record.ts`.
  `FakeDynamo` now types its `send` as `SendClient['send']`.

**Deleted.** `ingestion/aws/lock-reads.ts` (`DynamoLockReader`), `ingestion/tests/lock-reads.test.ts`, `ingestion/sources/models.ts`, the duplicate `LockLost` and the 3 duplicate attribute constants.
The 2 behaviours of `lock-reads.test.ts` (read strongly consistent, free source is `{}`) were already in `source-lock.test.ts` `TestHolder`. The non-text snapshot case had no twin: added there.

**Ported (the 4 missing twins; Python name kept).**
- `TestGitLabClient` (5) -> `change-only-sync.test.ts`: engine over `GitLabHttpSource` and the fake REST API (`support/gitlab-api.ts`; its options are now mutable so a test can move HEAD).
- `TestConfluenceClient` (4): twin already in `confluence-client.test.ts` `TestConfluenceClient` (same 4 names). Not ported again.
- `TestTransientRetries` (5) -> `error-policy.test.ts`: 429 with `Retry-After`, 4 attempts then unread, `TypeError: terminated` (undici shape) instead of `IncompleteRead`, broken tree listing, the 180 s run budget.
  Python asserted nothing on `import_complete` in the budget test; the TypeScript test does not either (it is `false` with 1 unread file, as in the other tests).
- `TestPartialLastCompleteSync` (2): `partial is true with a stale project and cleared after repair` -> `project-isolation.test.ts` (commit through `DynamoSourceLock`);
  `the last snapshot is read from the last complete sync` -> `source-lock.test.ts` `TestHolder` (different name, same assertions plus the consistent-read check).
- The tests passed on first run: the behaviour existed (part A and B). No test was seen failing first.

**Coverage tests added.** `checkpoint-claim.test.ts`: `ClosedClaimTest` (3), `ExpiredClaimTest` (2), `ClaimDeleteTest` (3). `lambda-entry-points-import.test.ts`: `TestImporterEntryPointDefaults` (3: real clients built, real worker refuses a lost lock before any read, `Retry-After` over the time left is handed back).

**Coverage** (`pnpm run test:coverage:ingestion`, v8; lines / branches):
| folder | lines | branches |
| --- | --- | --- |
| core | 99.27 % | 97.21 % |
| sources | 99.51 % | 94.77 % |
| aws | 98.62 % | 93.71 % |
| handlers | 95.78 % | 97.27 % |
| `core/checkpoint-claim.ts` | 100 % | 98.71 % (was 88.46 %) |
| `handlers/run-import.ts` | 100 % | 100 % (lines were 83.33 %) |
Files still under 90 % on one measure: `core/confluence-content.ts` 87.5 % branches and `core/formats.ts` 80 % branches (ticket 02 files; the folder totals pass).

**Checkpoint.** `pnpm run check` exit 0 (153 files passed, 2 skipped; 1902 tests passed, 9 skipped); Python ingestion unittest 393 OK; eval unittest 77 OK; `zensical build --strict` exit 0.

**Checklist: every Python test file in `ingestion/tests/` to its TypeScript twin or ticket** (twin files are in `ingestion/tests/`).
- [x] test_engine -> engine.test.ts (04)
- [x] test_checkpoint_claim -> checkpoint-claim.test.ts (04)
- [x] test_checkpoint -> checkpoint.test.ts (04)
- [x] test_checkpoint_store -> checkpoint-store.test.ts (04)
- [x] test_checkpoint_golden -> checkpoint-golden.test.ts (04)
- [x] test_import_export -> import-export.test.ts (04)
- [x] test_import_worker -> import-worker.test.ts (04)
- [x] test_import_completeness -> import-completeness.test.ts (04)
- [x] test_import_concurrency -> import-concurrency.test.ts (04)
- [x] test_cleanup_removed_content -> cleanup-removed-content.test.ts (04)
- [x] test_cleanup_handler -> cleanup-handler.test.ts (04)
- [x] test_allowlist -> allowlist.test.ts (04)
- [x] test_gitlab_config -> gitlab-config.test.ts (04)
- [x] test_confluence_config -> confluence-config.test.ts (04)
- [x] test_resumable_listing -> resumable-listing.test.ts (04)
- [x] test_interrupted_export -> interrupted-export.test.ts (04)
- [x] test_withdrawn_content -> withdrawn-content.test.ts (04)
- [x] test_sync -> sync.test.ts (04)
- [x] test_project_isolation -> project-isolation.test.ts (04; includes TestPartialLastCompleteSync)
- [x] test_change_only_sync -> change-only-sync.test.ts (04; includes TestGitLabClient) and confluence-client.test.ts `TestConfluenceClient` (04 part B)
- [x] test_error_policy -> error-policy.test.ts (04; includes TestTransientRetries)
- [x] test_gitlab_client -> gitlab-client.test.ts (04 part B)
- [x] test_retry -> retry.test.ts (04 part B)
- [x] test_lambda_entry_points -> lambda-entry-points-import.test.ts (04: TestCleanupEntryPoint, TestImporterEntryPoint); the other 3 classes (acceptance, finalise, consumer) are the handler-body tests in accept-index-request.test.ts, finalise-index.test.ts and index-consumer.test.ts (03; no same-named class)
- [x] test_accept_index_request -> accept-index-request.test.ts (03)
- [x] test_finalise_index -> finalise-index.test.ts (03)
- [x] test_index_consumer -> index-consumer.test.ts (03)
- [x] test_scheduled_ownership -> scheduled-ownership.test.ts (03)
- [x] test_source_lock -> source-lock.test.ts (03)
- [x] test_source_record -> source-record.test.ts (03)
- [x] test_contract -> contract.test.ts (03)
- [x] test_document_metadata_contract -> document-metadata-contract.test.ts (02)
- [x] test_common -> common.test.ts (02)
- [x] test_content -> content.test.ts (02)
- [x] test_confluence_content -> confluence-content.test.ts (02)
- [x] test_metadata_identifiers -> metadata-identifiers.test.ts (02)
- [x] test_metadata_module -> metadata-module.test.ts (02)
- [x] test_metadata_size_budget -> metadata-size-budget.test.ts (02)
- [x] test_plan_sync -> plan-sync.test.ts (02)
- [x] test_sync_state -> sync-state.test.ts (02)
- [ ] test_seed_metadata -> 04 part C (a later builder ports it with `scripts/gen_seed_metadata.py`)
- [ ] test_confluence_samples -> 04 part C (a later builder ports it with `scripts/gen_confluence_samples.py`)
Tests with no Python twin: `s3-object-store`, `secrets`, `engine-guards`, `handler-wiring`, `source-http`, `run-oracle`, `control-oracle`, `core-oracle`, `control-adapters`.

**Done-when status.** Ticked: twins, checklist, R5 (`gitlab-client.test.ts`: broken base64 and non-UTF-8 leave the file unread or held back, stored object unchanged), fakes with real SDK classes, coverage, green checkpoint.
Not ticked: samples and live suite (the lead records those); the mutation list (every line is recorded in the part A and part B comments; the lead may tick it).

