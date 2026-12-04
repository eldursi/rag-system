# Audit: old Python ingestion vs new TypeScript ingestion

Read-only. Python reference: commit `70bf32fc` (`git archive` into the scratchpad). Its Python source matches main `a7172df4`; main has only comment edits, uncommitted. TypeScript: worktree `rag-system-ingestion-ts`, HEAD `b1fe8c45`.
Python paths are relative to `ingestion/` at `70bf32fc`. TS paths are relative to the worktree.
Method: I walked every Python module first, then looked for the TS twin. I proved 2 findings with scratch vitest runs against the real TS code (files in `scratchpad/ct.test.ts` and `scratchpad/t2/revert.test.ts`).

## Findings: GAP and doubtful items

| # | Class | Behaviour | Python | What TS does instead | Impact | Suggested fix |
|---|---|---|---|---|---|---|
| G1 | **GAP (proven)** | Content type of an upper-case Markdown key (`README.MD`, `x.Md`) | `common/engine.py:369` `key.lower().endswith(".md")`; pinned by `tests/test_sync.py:32-43` (`guide.MD`, `mixed.Md`) | `ingestion/aws/corpus-store.ts:23` is case-sensitive. A `.MD` key falls through to `throw new Error('no content type ...')` (line 26). `inScope` still admits it (`core/gitlab-content.ts:101`). The plain Error escapes `runScope`. The child Catch maps it to `unsafe` (`core/scope-worker.ts:9-11`). The lease and `inFlight` stay. The next run refetches and throws again. The TS replacement test (`tests/scope-run-batches.test.ts:207`) uses `A.md`/`a.md`, so the extension case lost its test. | **High.** 1 file named `*.MD` in any configured project makes every GitLab import fail. No GitLab content gets indexed until someone renames the file. | `contentTypeFor`: test `key.toLowerCase().endsWith('.md')`. Add the Python case (`guide.MD`, `mixed.Md`) through the real `CorpusStore`. |
| G2 | **GAP (proven)** | A held-back file that reverts to its stored blob must be read again on a tree walk, so its `deprecated` flag clears | `gitlab_import/adapter.py:111-125` (`or key in state.excluded`; docstring: "a file reverted to its stored blob must lose its deprecated flag"); pinned by `tests/test_withdrawn_content.py:140-145` | `core/gitlab-scope-adapter.ts:109` makes a ref only when `docs[path].v !== blobId` or the path is in `refetch`. A withdraw keeps `docs[key].v` at the old blob (`core/plan.ts` `recordChange`, withdraw branch). So a walk that lists the old blob makes no ref, and `plan` keeps the `heldBack` record. Scratch test: `refs = []`, `heldBack` keeps `x.md`. The compare path works, because a compare names the path. The test map (`records/16-quality-gate.md:90`) maps "deprecation and held-back rows" broadly; this test has no TS twin. | **High when it occurs.** A valid document stays `deprecated: true`, so retrieval filters it out of answers. `partial` stays true. Nothing alarms again. A walk happens on: first sync, branch change, compare failure or `compare_timeout`, more than 500 paths, or any `refetch` key. | In the inventory, also add a ref when a `heldBack` record exists whose `v` differs from the listed blob (or treat a withdrawn key as `refetch`). Port the Python test. |
| G3 | GAP (verified by reading; not run) | The dev source mock must serve every GitLab request the importer makes | n/a (Python made no commit request) | `sources/gitlab-client.ts:156-167` calls `GET .../repository/commits/:sha` for `modified_at` (D-282). `infra/lambdas/source-mock/index.ts:89-107` has no such route, so the request gets `notFound()`. `commitDate` then returns null, and the document is unread (`core/gitlab-scope-adapter.ts:136`). | **High for dev.** With `sourceMock=true`, every GitLab document is unread. Runs 1 and 2 fail with `DocumentReadFailed`. Run 3 holds back everything. This blocks the dev switch (ticket 19). (Found by the infra sub-audit; I confirmed it in the code.) | Add a `/repository/commits/<sha>` route that returns `committed_date`. Add a mock-backed import test. |
| D1 | Doubtful (partly recorded) | A failed commit-date read makes the document unread | n/a: Python left `modified_at` absent when there was no date (`gitlab_import/content.py:124-135`) | `core/gitlab-scope-adapter.ts:135-136` returns `unread('commit date unavailable')`. This counts toward the 3-run hold. | Medium. A transient failure on 1 extra endpoint can now hold back a document. D-282 says "never made up", but no decision says the document becomes unread. | Owner decision: unread, or write without `modified_at`. |
| D2 | Doubtful (not recorded) | Request budget per GitLab document | `gitlab_import/gitlab_client.py:158-191`: 1 request per file | Up to 2 requests per file (file read plus commit read; cached per Lambda call, `core/gitlab-scope-adapter.ts:141-148`, not "once per run" as D-282 says). `infra/constructs/sync-timing.ts:130` still has `IMPORT_REQUESTS_PER_DOCUMENT.gitlab = 1`, pinned by `tests/import-step-time.test.ts:25-27`. | Low to medium. The D-267 synth rule under-counts. DR-5 checks the time before each read, so an overrun is bounded. A first import still takes up to 2x the requests. | Set the GitLab value to 2, or record why 1 stays. Fix the "once per run" wording in D-282, or cache across calls. |
| D3 | Doubtful (no record) | Which Confluence `deprecated` labels count | `confluence_import/confluence_client.py:130-141`: every label named `deprecated` (any prefix), with the union of their pages | `sources/confluence-client.ts:142-146`: 1 label only, the `global` one when 2 exist. The code comment (`core/confluence-scope-adapter.ts:11-12`) cites ticket 11. That ticket (deleted; its text is in git history) asked the builder to "decide here ... or record that only 1 label counts". No record exists in the decision log, an ADR or the spec. | Low. A page with only a personal `my:deprecated` label (when a global one exists) no longer changes the token. The metadata flag still comes from the page read (`confluence-client.ts:205`, any prefix), so the flag and the token can disagree until the next edit. | Record the choice (decision-log line), or iterate all matching label ids. |
| D4 | Doubtful (minor, no record) | Transient-error set for a broken HTTP response | `common/retry.py:51-58` (`http.client.HTTPException`: `BadStatusLine`, `IncompleteRead`) | `core/retry.ts:26-28,58-62`: resets and timeouts only. An undici parser error (`HPE_*`) is not transient. A truncated body (`UND_ERR_SOCKET`) is transient. | Low. 1 malformed response becomes a listing or read failure with no retry. RQ-63 lists "broken response". | Add the `HPE_*` codes, or record the choice. |
| D5 | Doubtful (minor, no record) | 30 s timeout semantics | `common/http.py:18,40`: a socket timeout per connect and per read | `sources/http.ts:62`: `AbortSignal.timeout(30 s)` across the whole request and body read | Low. A slow, large tree page or file is now a timeout (retried) instead of a success. | Accept and record, or raise the limit for the body. |
| D6 | Doc drift | Which held-back documents are read again | n/a | `GLOSSARY.md:122` and `docs/04_domain_model.md:110` say every held-back document is read again on every import. DR-6 and `core/plan.ts` rule 3 retry only `unread-3-runs`. A `not-utf8` or metadata hold waits for a new version. | Low. Misleads operators. | Fix the 2 docs. |
| D7 | Minor | Confluence title fallback when the page read omits `title` | `confluence_client.py:173` falls back to the listing title | `core/confluence-scope-adapter.ts:116` passes `title: ''`, so the fallback is empty (`confluence-client.ts:200`) | Negligible (Confluence always sends `title`) | Pass the listed title in the ref, or ignore. |

## Count per class (90 rows in the full table)

| Class | Count |
|---|---|
| SAME | 69 (row 17 counted SAME, with its exception D4) |
| CHANGED-BY-DECISION | 13 |
| DROPPED-BY-DECISION | 3 |
| GAP | 2 rows (41 = G2, 64 = G1), plus G3 (a new TS request with no Python row) |
| Doubtful | 3 rows (15 = D5, 49 = D3, 54 = D7), plus D1 and D2 (new TS behaviour), D4 (inside row 17) and D6 (docs) |

## Architecture and requirement changes (main vs ingestion-typescript)

Source: a parallel sub-audit of `git diff main HEAD -- infra contracts` and of `docs/system/functional-requirements.md` / `non-functional-requirements.md`. I re-checked its top item (G3) in the code. I did not re-check the other rows.

**Architecture**

| Item | main | ingestion-typescript | Change | Decision |
|---|---|---|---|---|
| Runtime of 6 Lambdas | `python-import-lambda.ts:87` (Python 3.14) | `import-lambda.ts:49` (Node.js 24, esbuild, `keepNames`) | Language and packaging | D-274, ADR-0025 |
| Memory, timeout, reserved concurrency, env names, alarms on Duration and Errors, SQS queue and DLQ, lock table, schedules, KB data sources, IndexSource (10 states) | various | only the Lambda-creation lines changed | None | n/a |
| Bundled allowlists | `python-import-lambda.ts:61` | `import-lambda.ts:57-58` | Same files; the loader now refuses overlapping paths | D-278 Guard, DR-9 |
| ImportSource states | `import-source-construct.ts:191` (14 states) | `:197-202` (15; new Choice `ImportSafe?`) | An `unsafe` child drains before cleanup; cleanup no longer runs after an unsafe Map | D-278 Order, DR-12 |
| ImportResult? check | `:69-70,169-170` (`unrepaired`, `UnrepairedClaims`) | `:72-73,172-175` (`deferred`, `CleanupDeferred`) | A deferred removed scope fails the run, with no index request | D-278 |
| `CONTROL_RETRY` | `sync-timing.ts:92` (every `ClientError`) | `sync-timing.ts:95` (`TransientAwsError`, `ingestion/aws/transient.ts:16-55`) | Narrower: AccessDenied, validation errors and expired credentials now fail at once | **Agent-written only** (risk R1 in `.scratch/ingestion-typescript/spec.md:119`); no D-/ADR entry |
| Cleanup IAM | `cleanup-source-construct.ts:57-68` | `:39-51` | Wider: List on the corpus prefix (new), RW on the whole `ingestion-state/<s>/*` | Follows from D-275, D-278; **no IAM-specific record** |
| Importer IAM | `source-import-construct.ts:36,43,93` | `:39,46,94` | None | D-175 |
| State layout | `ingestion-state/<s>/scopes/*`, `listings/*` | `ingestion-state/<s>/<encoded scope>.json`; new `contracts/ingestion-state.contract.json` | 1 state file per scope | D-275, ADR-0026 |
| Log terms | `RAG_INGEST_HELD_BACK`, `_PROJECT_STALE`, `_SCOPE_DONE` (ops-alarm literal filter, `ops-alarm.ts:78`) | Same terms (`core/scope-run.ts:28-30`) plus `RAG_INGEST_RECOVERED` (no alarm) | HELD_BACK now also fires for `unread-3-runs`; SCOPE_DONE fields renamed, `stateBytes` added | D-276, RD-14, LD-1, DR-11 (agent) |
| Dev source mock | `infra/lambdas/source-mock/index.ts` | adds scenarios; **no commits route** | See G3 | Scenarios RD-16; missing route **UNAPPROVED (defect)** |
| GitLab requests per document | `sync-timing.ts:130` = 1 | unchanged = 1 | Real worst case is 2 (D-282) | **UNAPPROVED** (see D2) |

**Requirements** (FR and NFR line numbers are the same on both branches)

| Statement | Change in behaviour | Decision |
|---|---|---|
| FR-ING-01 (FR:31) | Allowlist also refuses overlapping paths | D-278 |
| FR-ING-02, NFR-COST-06 | Same SHA gate; everything embedded once at the switch | D-274 |
| FR-ING-03 | Removed scope deleted by prefix | D-278 |
| FR-ING-04, FR-ING-06 | Delta cannot drop a record; Confluence token drops parent id | DR-14; D-280 |
| FR-ING-08 (FR:49) | GitLab `modified_at` from commit date; failed commit read makes the doc unread | Date: D-282; unread rule **UNAPPROVED** (D1) |
| FR-ING-12 (FR:61) | An `unread-3-runs` hold keeps the old version live (not deprecated), so an old version can still be cited | **Agent-written only** (spec RQ-28); D-276 silent |
| FR-ING-13 | 1 MB cap removed; `unread-3-runs` added | D-277, D-276 |
| FR-ING-14, FR-IDX-03, NFR-REL-10 | Checkpoint became per-batch state save; torn pair can be indexed | D-275, D-281, ADR-0026 |
| NFR-FRESH-02 | `unrepaired claims` became `CleanupDeferred` | D-278 |
| NFR-FRESH-04 (NFR:106) | **Text unchanged, behaviour changed.** A run with documents held back after 3 failed reads now produces a Last complete sync | D-276 (owner); doc is stale |
| NFR-REL-14 | 500 documents per call became 1,000 keys per request; doc drops "60 s" (code keeps 60 s) | D-278; doc omission |
| NFR-MAINT-04/06/08 | 3 checks; vitest; 5 CI jobs | D-283, D-274 |
| Others (FR-ING-05, -09, -10, -11, NFR-SCALE-05/06, NFR-REL-11/13, NFR-SEC-05, NFR-OBS-03, NFR-MAINT-10) | None, or paths and names only | n/a |

Not in any FR or NFR statement, recorded in ADR-0025:40: source calls refuse redirects; ops emails show TypeScript error names.

## Full table

Python file:line, then TS file:line. "SAME" means the observable behaviour (bytes, keys, requests, outcomes) matches. Smaller formatting differences are noted.

### GitLab source

| # | Behaviour | Python | TS | Class |
|---|---|---|---|---|
| 1 | Only `.md`, case-insensitive (`.MD` included) | `gitlab_import/gitlab_client.py:37,43-45` | `core/gitlab-content.ts:101` | SAME (but see G1 for the write) |
| 2 | Title: front matter `title`, else first `# ` line, else file name | `gitlab_client.py:48-54` | `core/gitlab-content.ts:104-111` | SAME |
| 3 | Head: `GET /projects/:id` then `branches/:default`; fallback branch `main`; failure gives ListingUnavailable | `gitlab_client.py:88-100` | `sources/gitlab-client.ts:67-83` | SAME (a non-string `default_branch` is now malformed) |
| 4 | Compare `from,to,straight=true`; `compare_timeout` or any error gives a walk | `gitlab_client.py:102-128` | `sources/gitlab-client.ts:90-114` | SAME |
| 5 | Tree: `recursive=true, ref=<HEAD sha>, per_page=100, page`; blobs only; `X-Next-Page`; never partial | `gitlab_client.py:38,130-156` | `sources/gitlab-client.ts:19,116-150` | SAME |
| 6 | File read at HEAD sha; strict base64; missing or bad `content` gives unread (kept) | `gitlab_client.py:158-175` | `sources/gitlab-client.ts:169-189` | SAME |
| 7 | Not UTF-8 gives held back with blob id | `gitlab_client.py:177`, `common/engine.py:96-103` | `sources/gitlab-client.ts:192-197`, `core/gitlab-scope-adapter.ts:131` | SAME (reason text `not UTF-8` became `not-utf8`, DR-6) |
| 8 | Body over 1 MB gives held back | `common/engine.py:74-75,98-99,109` | none (`core/plan.ts` header) | DROPPED-BY-DECISION RD-8, D-277 |
| 9 | Citation URL `<web_url>/-/blob/<quote(branch)>/<quote(path,'/')>` | `gitlab_client.py:180-187` | `sources/gitlab-client.ts:200-207` | SAME |
| 10 | `commit` = `last_commit_id` or ref | `gitlab_client.py:185` | `sources/gitlab-client.ts:205` | SAME |
| 11 | Token secret: raw, or JSON `{token}` | `gitlab_import/handler.py:18-28` | `ingestion/aws/secrets.ts:7-17` | SAME |
| 12 | `GITLAB_BASE_URL` default `https://gitlab.com`; https-only base, no credentials, query or fragment | `gitlab_import/config.py:32`, `common/http.py:24-30` | `handlers/config.ts:24`, `sources/http.ts:29-42` | SAME (TS also hides credentials in the error) |
| 13 | `PRIVATE-TOKEN` header, `Accept: application/json` | `gitlab_client.py:78`, `common/http.py:39` | `sources/gitlab-client.ts:56`, `sources/http.ts:60` | SAME |
| 14 | Redirects followed (urllib keeps the token header) | `common/http.py:38-41` | `sources/http.ts:61` (`redirect: 'error'`) | CHANGED-BY-DECISION ADR-0025:40 (a moved project now goes unreadable) |
| 15 | 30 s timeout | `common/http.py:18,40` | `sources/http.ts:7,62` | Doubtful D5 |
| 16 | `RateLimit-Remaining` / `X-RateLimit-Remaining` recorded for the log | `common/http.py:45` | `sources/http.ts:72` | SAME |

### Retry and rate

| # | Behaviour | Python | TS | Class |
|---|---|---|---|---|
| 17 | Transient: 429, 5xx, timeout, reset, broken response | `common/retry.py:51-58` | `core/retry.ts:26-28,58-62` | SAME except broken response, D4 |
| 18 | 4 attempts; full jitter 1 s to 20 s; 180 s budget per call | `common/retry.py:30-34,108-145` | `core/retry.ts:18-22,115-144` | SAME |
| 19 | `Retry-After` seconds or HTTP date, capped at 60 s | `common/retry.py:37-48,61-65,110-112` | `core/retry.ts:47-53,64-67,116-117` | SAME (TS takes only the IMF-fixdate form) |
| 20 | Retry-After over the sleep budget gives WaitRequired, then `retry` | `common/retry.py:128-137` | `core/retry.ts:131-136` | SAME |
| 21 | Pacing `REQUESTS_PER_MINUTE / CONCURRENCY` per call; budget = remaining minus 120 s | `common/handler.py:28-35` | `handlers/run-import.ts:62-69` | SAME |
| 22 | `calls`, `http429` counters | `common/retry.py:95-96,120-125` | `core/retry.ts:85-86,125-129` | SAME |

### GitLab content and metadata

| # | Behaviour | Python | TS | Class |
|---|---|---|---|---|
| 23 | Normalise: CRLF/CR to LF, strip trailing whitespace, 1 final LF | `gitlab_import/content.py:21-30` | `core/gitlab-content.ts:41-44` | SAME |
| 24 | Tiny front matter; BOM and CRLF tolerant; unclosed fence is body | `content.py:33-68` | `core/gitlab-content.ts:51-64` | SAME |
| 25 | Identifiers: `kind:value` list, 4 kinds, dedupe, order kept | `content.py:71-90`, `models.py:15` | `core/gitlab-content.ts:12,71-84` | SAME |
| 26 | Body = front matter removed plus normalised | `content.py:93-97` | `core/gitlab-content.ts:90` | SAME |
| 27 | Key `gitlab/<repo>/<path>` | `content.py:100-105` | `core/gitlab-content.ts:96-98`, `core/state.ts:83-93` | SAME (state keys relative, DR-1) |
| 28 | `deprecated` from `deprecated: true/yes/1/deprecated` or `status: deprecated`; always written | `content.py:108-121` | `core/gitlab-content.ts:113-129` | SAME |
| 29 | `modified_at` from a front-matter date | `content.py:111,124-135` | `core/gitlab-scope-adapter.ts:135-147`, `core/gitlab-content.ts:164` | CHANGED-BY-DECISION D-282 (commit date replaces it) |
| 30 | Keys `source, commit, url, title, deprecated, modified_at, identifiers` (no `repo` or `path`) | `content.py:138-162` | `core/gitlab-content.ts:156-167` | SAME |
| 31 | Identifiers: at most 10, trimmed from the end until the file fits | `content.py:18,161-162`, `common/metadata.py:93-102` | `core/gitlab-content.ts:9,165`, `core/metadata.ts:114-122` | SAME |
| 32 | Metadata JSON with `\uXXXX` escapes (counts toward 921 bytes) | `common/metadata.py:68` (`ensure_ascii`) | `core/formats.ts:9-22` (raw UTF-8) | CHANGED-BY-DECISION D-274 (no byte parity; recorded `tsDiffers`). Non-ASCII titles now hold back fewer docs. |
| 33 | Typed attributes; `None` dropped; bool before int | `common/metadata.py:22-43` | `core/metadata.ts:39-49` | SAME |
| 34 | `parse_epoch`: ISO date or date-time, bare date as midnight UTC | `common/metadata.py:46-60` | `core/metadata.ts:52-74` | SAME for the forms in use (TS rejects hour-only or basic-format strings that Python 3 accepts; only the front-matter fallback is affected) |
| 35 | Budget 921 bytes and 30 keys; malformed check | `common/metadata.py:13-19,71-90` | `core/metadata.ts:9-15,91-107` | SAME (reason `metadata-over-cap` stored as `metadata-over-budget`, DR-6) |
| 36 | `mark_deprecated` | `common/metadata.py:105-109` | `core/metadata.ts:125-129` | SAME |

### GitLab listing

| # | Behaviour | Python | TS | Class |
|---|---|---|---|---|
| 37 | Unchanged head: 2 calls, nothing fetched | `gitlab_import/adapter.py:77-79` | `core/gitlab-scope-adapter.ts:56-57` | SAME (TS also writes no state, DR-2) |
| 38 | Same branch: compare; more than 500 paths gives a walk (500 < 1,000 diff limit) | `adapter.py:28-33,80-81` | `core/gitlab-scope-adapter.ts:27-29,58-59` | SAME |
| 39 | Rename and delete judged per path; only in-scope paths | `adapter.py:127-139` | `core/gitlab-scope-adapter.ts:70-78` | SAME |
| 40 | Walk when no cursor, branch changed, or compare failed | `adapter.py:90-109` | `core/gitlab-scope-adapter.ts:56-61` | SAME (TS also walks when `refetch` is non-empty, spec 2.7) |
| 41 | Walk refs: no entry, other blob, **or held back** | `adapter.py:111-125` | `core/gitlab-scope-adapter.ts:103-112` | **GAP G2** for the held-back branch |
| 42 | Missing from a finished walk gives a removal | `engine.py:419` | `core/gitlab-scope-adapter.ts:111` | SAME |
| 43 | A paused compare resumes as a tree walk | `adapter.py:83-89` | resumes as compare (`core/scope-run.ts:206-209`) | CHANGED-BY-DECISION RQ-61/62 (spec section 3) |
| 44 | Pause after a page | `adapter.py:97-105` | before each request (`core/gitlab-scope-adapter.ts:85-86`) | CHANGED-BY-DECISION DR-5 |
| 45 | Compare refs always read (no blob id before the read) | `engine.py:649-652` (no version) | `core/plan.ts` rule 3, DR-13 | SAME |

### Confluence

| # | Behaviour | Python | TS | Class |
|---|---|---|---|---|
| 46 | Space id: `spaces?keys=`, exactly 1, kept in the cursor | `confluence_import/confluence_client.py:81-90`, `adapter.py:49` | `sources/confluence-client.ts:87-96`, `core/confluence-scope-adapter.ts:51-53` | SAME |
| 47 | Pages: `status=current&limit=250`, `Link` cursor, guard, never partial | `confluence_client.py:43-47,92-120` | `sources/confluence-client.ts:24-27,99-135` | SAME |
| 48 | `results` must be a list (malformed is not empty) | `confluence_client.py:50-56` | `sources/confluence-client.ts:32-36` | SAME |
| 49 | Deprecated label: all labels named `deprecated`, union of their pages | `confluence_client.py:130-141` | `sources/confluence-client.ts:138-163` (1 label) | Doubtful D3 |
| 50 | Label phase failure gives ListingUnavailable for the space | `confluence_client.py:122-128` | `sources/confluence-client.ts:148-150,160-162` | SAME |
| 51 | Read: `body-format=export_view&include-labels=true`; body from `body.export_view.value` | `confluence_client.py:156-164` | `sources/confluence-client.ts:185-191` | SAME |
| 52 | Metadata `deprecated` from the page's own labels (any prefix) | `confluence_client.py:178` | `sources/confluence-client.ts:205` | SAME |
| 53 | URL = `_links.base` + `webui`, fallbacks | `confluence_client.py:168-175` | `sources/confluence-client.ts:195-202` | SAME |
| 54 | Title fallback to the listing title | `confluence_client.py:173` | `core/confluence-scope-adapter.ts:116` | Minor D7 |
| 55 | Base URL: trailing `/wiki` tolerated, gateway form, next link stays on host | `confluence_client.py:68-78,187-200` | `sources/confluence-client.ts:64-73,220-230` | SAME |
| 56 | Basic auth from secret `{email, token}`; both required | `confluence_import/handler.py:17-26` | `ingestion/aws/secrets.ts:20-27` | SAME |
| 57 | Fixed HTML document; escaped `<title>` and `<h1>` unless the body starts with it | `confluence_import/content.py:23-32` | `core/confluence-content.ts:23-35` | SAME |
| 58 | Key `confluence/<space>/<id>.html` | `content.py:35-36` | `core/confluence-content.ts:37` | SAME |
| 59 | Keys `source, space, page_id, version, url, title, deprecated, modified_at` (from `version.createdAt`) | `content.py:39-56` | `core/confluence-content.ts:44-55` | SAME |
| 60 | Refetch trigger: version, parent, title, label flip | `confluence_import/adapter.py:75-88` | `core/confluence-scope-adapter.ts:34-35,105` | CHANGED-BY-DECISION RD-15, D-280, DR-4 (parent dropped) |
| 61 | Stored key not listed by the space gives a removal (also moves between spaces) | `adapter.py:89`, `engine.py:419` | `core/confluence-scope-adapter.ts:107-108` | SAME |
| 62 | Label flip stored as cursor `deprecated` ids | `adapter.py:72-79` | the token holds the flag | CHANGED-BY-DECISION DR-4 |

### Engine, state, logs

| # | Behaviour | Python | TS | Class |
|---|---|---|---|---|
| 63 | SHA-256 gate for body and metadata, separately | `common/engine.py:406-420` | `core/plan.ts` `classify` | SAME (writes now conditional, RD-4, DR-3) |
| 64 | Content type by extension; `.md` case-insensitive | `common/engine.py:367-375` | `ingestion/aws/corpus-store.ts:22-27` | **GAP G1** |
| 65 | Removal deletes body, then metadata | `engine.py:693-697` | `core/plan.ts` `operationsFor` | SAME |
| 66 | Withdraw: a newer held-back version sets `deprecated: true` on the stored metadata | `engine.py:700-724` | `core/plan.ts` rule 7, `core/scope-run.ts` `deprecate` | SAME |
| 67 | Write order body then metadata | `engine.py:682-690` | `core/plan.ts` `operationsFor` | CHANGED-BY-DECISION RD-4 (a deprecated version writes metadata first) |
| 68 | Unread document makes the run incomplete at once | `engine.py:661-662`, `import_worker.py:64-65` | `core/plan.ts` `countFailure`, `finish` | CHANGED-BY-DECISION RD-5, D-276 (3 runs) |
| 69 | Held-back doc skipped while its version is unchanged | `engine.py:649-652` | `core/plan.ts` rule 3 | SAME for deterministic holds; `unread-3-runs` retried every import (RD-14, D-276) |
| 70 | Held-back record dropped when nobody lists the key | `engine.py:446-456` | `core/plan.ts` rule 4 | CHANGED-BY-DECISION DR-14 (only an inventory drops it) |
| 71 | `partial` = held-back records exist | `import_worker.py:67` | `core/plan.ts` `finish` | SAME |
| 72 | Unreadable scope keeps everything; `RAG_INGEST_PROJECT_STALE {source, projectOrSpace, reason, lastGoodSync}`; result `failed/ListingUnavailable` | `engine.py:554-556,594-599,727-732`, `import_worker.py:62-63` | `core/scope-run.ts:223-230` | SAME (`lastGoodSync` null for "" ; `since` added) |
| 73 | `RAG_INGEST_HELD_BACK {source, projectOrSpace, path, reason}` | `engine.py:735-740` | `core/scope-run.ts:290-294` | SAME term; `path` is the relative key (Confluence `<id>.html`), reasons renamed (DR-1, DR-6) |
| 74 | `RAG_INGEST_SCOPE_DONE` fields | `import_worker.py:68-72` | `core/scope-run.ts:430-434` | CHANGED-BY-DECISION spec 2.11, LD-1 (`removed`, `heldBack`, `stateBytes`). No reader of the old names in the repo. |
| 75 | Batch 25 documents; stop at 120 s left | `import_worker.py:15-17` | `core/scope-worker.ts:25-29`, `core/scope-run.ts:353` | SAME |
| 76 | Event checks: source matches, `import#` owner, scope in allowlist | `import_worker.py:23-30` | `core/scope-worker.ts:67-73` | SAME |
| 77 | Owner check: holder, expiry, draining, before every write | `import_worker.py:34-41` | `core/scope-worker.ts:76-82`, `core/scope-run.ts:156` | SAME |
| 78 | Results `more`, `retry`, `failed`, `complete{partial}` | `import_worker.py:58-67` | `core/scope-run.ts:107-111` | SAME |
| 79 | Checkpoint claim, repair by delete-and-refetch, version number, listings object | `common/checkpoint_claim.py`, `import_worker.py:76-89`, `engine.py:272-322,584-609` | `core/scope-run.ts:131-187`, `core/state.ts` | CHANGED-BY-DECISION RD-4, D-275, ADR-0026, DR-1, DR-7 |
| 80 | Corrupt state refuses the scope before any request | `engine.py:296-322`, `checkpoint_claim.py:51-53` | `core/state.ts` `parseState`, `core/scope-run.ts:141` | SAME |
| 81 | Cleanup: per-entry deletes, 500 per call, `unrepaired` count | `common/cleanup_removed_content.py:13-87`, `cleanup_removed_content/handler.py:16-17` | `core/cleanup-by-prefix.ts` | CHANGED-BY-DECISION RD-7, D-278, DR-12 |
| 82 | Cleanup lock check incl. whole-second expiry; 60 s margin | `cleanup_removed_content/handler.py:16,57-66` | `handlers/cleanup-removed-content.ts:23,54-63` | SAME |
| 83 | Allowlist: missing, empty, malformed, blank refused; entries trimmed | `common/allowlist.py:18-34` | `core/config.ts:29-50` | SAME (+ overlap refusal, DR-9, D-278) |
| 84 | Sample generators (`local_import`) | `common/local_import.py` | none | DROPPED-BY-DECISION D-279 |
| 85 | Python oracle | `oracle/*.py` | none | DROPPED-BY-DECISION RD-9, D-283 |

### Control path (index side)

| # | Behaviour | Python | TS | Class |
|---|---|---|---|---|
| 86 | Lock: acquire with safe recovery, take over, commit transaction, release | `common/lock.py:132-299` | `ingestion/aws/source-lock.ts` | SAME (conditions and log lines match) |
| 87 | Inspections: DescribeExecution missing, GetIngestionJob, ListIngestionJobs STATUS filter | `common/inspection.py:12-58` | `ingestion/aws/inspection.ts:10-63` | SAME |
| 88 | Index request: exactly 5 keys, whole-second UTC, importId at most 80 | `common/index_request.py:11-31` | `core/index-request.ts:7-49` | SAME |
| 89 | Consumer: name `<source>-<importId>`, hashed when long; duplicate compares input | `index_consumer/handler.py:23-51` | `handlers/index-consumer.ts` | SAME |
| 90 | Finalise: outcomes, definitive start errors, commit or release, freshness metric (2 attempts, 2 s/3 s) and `RAG_SYNC_METRIC_FAILED` | `finalise_index/handler.py:24-103` | `handlers/finalise-index.ts`, `ingestion/aws/clients.ts`, `ingestion/aws/freshness-metric.ts` | SAME |

What the query and eval sides read from metadata (`url`, `title`, `deprecated`, `modified_at`, `identifiers`; `src/implementations/s3vectors/hybrid-retrieval.ts:116-131`, `eval/draft_evaluation_set.py:166-175`) is written the same way, apart from G2 (a stuck `deprecated`) and D-282 (the date source).
