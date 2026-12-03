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
- [ ] TypeScript twins of every remaining Python test file, including `test_import_concurrency`,
      `test_error_policy`, `test_retry`, `test_resumable_listing`, `test_interrupted_export`,
      `test_change_only_sync`, `test_withdrawn_content`, `test_project_isolation`,
      `test_import_completeness`, `test_checkpoint*`, `test_cleanup_*`, `test_gitlab_client`,
      `test_allowlist`, the config tests and `test_lambda_entry_points`. The fakes in
      `ingestion/tests/support/` become TypeScript.
- [ ] A checklist in Comments maps each Python test to its twin or a written reason to drop it.
- [ ] A broken base64 or non-UTF-8 GitLab answer leaves the stored document unchanged (R5).
- [ ] The regenerated samples in `sample-corpus/` and `sample-confluence/` are reviewed once; the
      sample tests pass against the TypeScript generators.
- [ ] Fakes throw the real SDK v3 error classes (`NoSuchKey`, `PreconditionFailed` with
      `$metadata.httpStatusCode` 412), and the fake `fetch` raises the real undici error shapes
      (`TypeError: fetch failed` with `cause.code`, `TimeoutError` from `AbortSignal.timeout`).
- [ ] Opt-in live suite `ingestion/tests/live/checkpoint.live.test.ts` (runs only with
      `RAG_LIVE_BUCKET=<dev corpus bucket>`; skipped otherwise): 2 writers claim 1 checkpoint and
      exactly 1 wins; `IfMatch` delete refuses a stale ETag; under a test-only prefix that it
      deletes after. Results recorded in Comments with the date.
- [ ] Python decision oracle for the run: `ingestion/oracle/gen_run_oracle.py` runs the Python
      `import_batch` and cleanup over the fake sources and stores of `ingestion/tests/support/` for
      about 30 scenario sequences (first import, unchanged, compare, rename, delete, tree walk,
      unread file, held back then fixed, unreadable project, `more` with saved listing, `wait`,
      crash and repair, Confluence label flip, cleanup in 2 calls). It writes
      `ingestion/fixtures/oracle/run.json`: per call the status, keys written, removed, withdrawn,
      held back, the cursors and the result counters. A Vitest test expects the same decisions.
      Deliberate differences carry a `tsDiffers` reason.
- [ ] Hand mutation checks, each recorded as `mutation | test that failed`: listing failure marks
      nothing removed, compare over 500 paths walks the tree, rename removes the old path, label
      flip refetches, `assertOwner` before each write, claim `IfNoneMatch` on first write, repair
      deletes the in-flight pair, retry budget 180 s, `Retry-After` over the call budget returns
      `retry`, strict base64. A surviving mutation gets a new test.
- [ ] Coverage of `ingestion/core` and `ingestion/sources` at least 90 % lines and branches.
- [ ] Green checkpoint, all 4, with test counts.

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
