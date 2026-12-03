# Ingestion in TypeScript: analysis and plan

Status: ready-for-agent (owner approved D1 and D3, 2026-12-03). Written 2026-12-03.
Tickets: `issues/02` to `issues/08`, in build order (01, the ADR, is done: ADR-0025, D-274).

## Handoff (2026-12-03)

- Work happens on branch `ingestion-typescript`, in the worktree
  `/Users/hibaeldursi/Code/rag-system-ingestion-ts`. Do not build in the main checkout: another
  session has uncommitted comment edits there.
- Committed on the branch: the spec, the tickets, ticket 01 (ADR-0025, D-274), ticket 02
  (`ingestion/core`, commit `78324d57`), the 5 SDK clients (D3), ticket 04 part B (source HTTP
  clients, `ingestion/sources`, `ingestion/core/retry.ts`) and ticket 03 (control path). Each commit
  message holds its ticket's test map. D5 is recorded in D-274.
- Builders run on cheaper models (owner, 2026-12-03): Sonnet high for rule-heavy parts, Sonnet medium
  for mechanical ports, Haiku for scripts. The lead reviews, re-runs the checks and commits; builders run
  no git.
- Ticket 04 is split: part A (engine run, claim, worker, cleanup, S3 and Secrets Manager adapters,
  3 handlers, run oracle, checkpoint live suite) is in progress; part C (the 2 sample generators)
  follows part A. Then 05 to 08 in order.
- For ticket 05: put `TransientAwsError` in `CONTROL_RETRY` in place of `ClientError` (ticket 03).
- Live suites: dev table `RagIngestionStack-FreshnessTableC5DCCC22-1U9J1OHUYN96I`, dev bucket
  `ragingestionstack-corpusbucket36de2aaa-b7oa3bgr3jpb` (`RAG_LIVE_TABLE`, `RAG_LIVE_BUCKET`).

Scope: the production Python in `ingestion/` (6 Lambdas). Out of scope: `eval/` scoring and judges,
the diagram builders, the slide scripts. The 2 sample generators in `scripts/` move with ingestion,
because they run the importer code.

Ground rule (owner, 2026-12-03): the project is greenfield. Major changes are fine as long as the
sync works. So the port does not copy Python's byte formats, needs no mixed-version period, and
recreates the corpus and the sync state at the switch.

## 1. What exists today

| Lambda | Called by | What it does |
|---|---|---|
| `gitlab_import` | ImportSource Map item (ImportBatch) | 1 bounded batch of 1 GitLab project |
| `confluence_import` | ImportSource Map item (ImportBatch) | 1 bounded batch of 1 Confluence space |
| `cleanup_removed_content` | ImportSource, after the Map | Deletes documents of projects or spaces that left the allowlist |
| `accept_index_request` | ImportSource `AcquireImport`, IndexSource `AcceptIndexRequest` | Takes the source lock; moves it from import to index |
| `finalise_index` | IndexSource `FinaliseResult` | Commits the Last complete sync, releases the lock, publishes the freshness metric |
| `index_consumer` | SQS index queue (batch size 1) | Starts 1 IndexSource run per index request |

About 3,500 lines of runtime code: the shared `ingestion/common/` (engine 747 lines, source lock 299,
checkpoint claim and store, worker, retries and rate limit, HTTP client, metadata, allowlist,
inspections, index request check) plus 2 source packages and 4 small handlers. 393 tests in 6,341
lines.

Facts that make a port simple:
- The runtime uses only the standard library and `boto3`. No Python-only library exists.
- Every boundary with the rest of the system is data: Lambda event and result JSON, DynamoDB items,
  S3 objects, an SQS message, log lines and 1 CloudWatch metric.
- The other TypeScript Lambdas already use `NodejsFunction` (esbuild, Node.js 24).

## 2. Services affected

| Service | Resource | Effect |
|---|---|---|
| Lambda | The 6 functions | Runtime `python3.14` → `nodejs24.x`, new handler, new bundle. IAM, env and timeouts stay. |
| Step Functions | ImportSource, ImportBatch, IndexSource | Definitions stay, except the `ClientError` name in `CONTROL_RETRY` (R1). |
| DynamoDB | Control table, `lock#<source>` and `source#<source>` | Same attributes and conditions. Recreated empty at the switch. |
| S3 | Corpus bucket: `gitlab/`, `confluence/`, `ingestion-state/` | Same layout. Emptied at the switch; the first run imports everything. |
| SQS | Index queue and DLQ | No change. The consumer must still fail a bad message. |
| Bedrock KB | 2 data sources | The first run after the switch re-embeds the whole corpus once (1 full ingestion job per source). |
| CloudWatch | Filters on `RAG_INGEST_HELD_BACK` and `RAG_INGEST_PROJECT_STALE`; metric `RagIngestion/Sync LastCompleteSyncUpdated`; Errors and Duration alarms | Log lines keep the literal terms. The metric call stays. |
| Secrets Manager | GitLab token; Confluence email and token | Same 2 secret shapes. |
| SNS ops email | Failure emails | The `error` field shows the thrown error name (R6). |
| Query Lambda | `deprecated` filter; citations from `url` and `title` | No change. Needs the same metadata attribute names and types. |

## 3. Functionality affected

All of the sync. Each line must work after the port; section 7 tests each one.

| Behaviour | Where today |
|---|---|
| F1 Change-only import: unchanged HEAD costs 2 calls; compare, else tree walk; Confluence version, parent, title and label flip | `gitlab_import/adapter.py`, `confluence_import/adapter.py` |
| F2 Write gate: write only changed bytes (SHA-256) | `engine._plan_sync` |
| F3 Completeness: an unread document withholds the cursor and the Last complete sync | `engine.finish_state`, `import_worker` |
| F4 Removal markers: a key the source no longer reports is deleted, even in an incomplete run | `engine.plan_checkpoint` |
| F5 Held-back documents: over 1 MB, not UTF-8, metadata over 921 bytes or 30 keys, malformed metadata | `engine.check_document`, `metadata.check_budget` |
| F6 Withdrawal: a stored document whose new version is held back gets `deprecated: true` | `engine._mark_deprecated` |
| F7 Unreadable project or space: keep its documents, log `RAG_INGEST_PROJECT_STALE`, commit `partial` | `engine._list_resumable` |
| F8 Resumable batches: checkpoint every 25 documents, stop 120 s before the timeout, save the listing | `import_worker`, `engine.import_batch` |
| F9 Crash repair: a claim with in-flight keys is repaired under the next claim | `checkpoint_claim`, `import_worker.repairer` |
| F10 Rate limit and retries: 4 attempts, jitter, 180 s budget, `Retry-After` up to 60 s, longer waits go to Step Functions | `common/retry.py` |
| F11 Source lock: acquire, recover only when safe, take over, commit in 1 transaction, release | `common/lock.py`, `common/inspection.py` |
| F12 Index request: exactly 5 keys, checked at acceptance and finalisation | `common/index_request.py` |
| F13 Consumer: 1 run per request, duplicate detection by stored input, hashed long names | `index_consumer/handler.py` |
| F14 Finalisation outcomes: indexed, superseded, released (4 reasons), retained (4 reasons); freshness metric | `finalise_index/handler.py` |
| F15 Cleanup of removed projects or spaces, 500 per call, `unrepaired` count | `common/cleanup_removed_content.py` |
| F16 Allowlist trust boundary: missing, empty or malformed file fails at cold start | `common/allowlist.py` |
| F17 Metadata files: typed attributes, `fit` drops identifiers until the file fits | `common/metadata.py`, both `content.py` |

## 4. Design of the TypeScript version

Keep the behaviour and the ports-and-adapters shape. Simplify where TypeScript makes it simpler.

- **Location (decision D1).** Recommended: `ingestion/` becomes TypeScript in place:
  `ingestion/core/` (pure: engine, plan, metadata, source content), `ingestion/sources/` (GitLab,
  Confluence HTTP clients and adapters), `ingestion/aws/` (S3, DynamoDB, SFN, Bedrock, CloudWatch,
  Secrets Manager) and `ingestion/handlers/` (6 entry files, the only `process.env` readers). Extend
  the layering test so `ingestion/core` imports no `@aws-sdk`. Not under `src/`: `src/` is the query
  Lambda, with its own env and wiring rules.
- **Formats.** Native JavaScript: `JSON.stringify` with sorted keys (1 small `stableJson` helper, so
  the write gate is deterministic), `encodeURIComponent`, `Date`. No Python-compatible helpers.
- **Bundling.** `NodejsFunction`, Node.js 24, SDK bundled (`externalModules: []`), `keepNames: true`.
  The allowlist JSON goes into the bundle with `commandHooks.afterBundling`, as
  `evaluation-schedule-construct.ts` does.
- **Constructs.** Replace `python-import-lambda.ts` and the Python parts of
  `cleanup-source-construct.ts` and `index-source-construct.ts`. Logical ids may change; the switch
  recreates state anyway. Update the tests that pin them.
- **Dependencies (decision D3).** New: `@aws-sdk/client-s3`, `client-sfn`, `client-bedrock-agent`,
  `client-cloudwatch`, `client-secrets-manager`. Present: `client-dynamodb`, `lib-dynamodb`. HTTP
  uses the built-in `fetch`.
- **Errors.** Error classes that reach Step Functions or the ops email set an explicit `name`
  (`LockLost`, `CheckpointOwned`, `RequestRejected`, `StateCorruptError`, `CleanupUnsafe`, and the
  others the tests name). Inside the core, `Result` values can replace exceptions where simpler.

## 5. What can go wrong

The greenfield rule removes the format-compatibility risks. These remain, because they break the
sync itself.

| # | Risk | Sev | Mitigation |
|---|---|---|---|
| R1 | **`ClientError` retry is lost.** `CONTROL_RETRY` retries the error name `ClientError`, the botocore class of a failed AWS call in Python. SDK v3 errors have other names (`ThrottlingException`, `ProvisionedThroughputExceededException`). A transient AWS error in the acceptance or finalisation Lambda then fails the run at once. | H | Replace `ClientError` in `CONTROL_RETRY` with the SDK v3 transient names, or wrap unexpected SDK errors as `TransientAwsError` and retry that name. Test both handlers with a throttled call. |
| R2 | **Time strings.** Lock expiries are compared as strings, in code and in DynamoDB conditions. Step Functions native states write `drainUntil` and `snapshotCapturedAt` in whole seconds with `Z` (`ISO_SECONDS`). `toISOString()` adds milliseconds, so string order breaks. | H | 1 `utcIso` function: whole seconds, truncated, `Z`. Test it against `ISO_SECONDS` output and the contract example items. |
| R3 | **DynamoDB error shapes.** `commit` tells "superseded", "already committed" and "lock lost" apart from `CancellationReasons[0]` of a cancelled transaction. A wrong read records an old import as fresh, or the reverse. | H | Port with a test per branch: landed, retry of a landed commit, superseded, lock lost, lock taken by a new run. Run them once against the dev table. |
| R4 | **S3 conditional writes.** The checkpoint claim needs `IfMatch` and `IfNoneMatch` on PutObject, `IfMatch` on DeleteObject, and error `PreconditionFailed` (412). | H | Pin an SDK version that sends them. Dev test: 2 writers on 1 checkpoint, exactly 1 wins. |
| R5 | **Lax decoding overwrites good data.** `Buffer.from(s, 'base64')` skips bad characters, so a broken GitLab answer becomes garbage text that replaces the stored document. `TextDecoder` without `fatal` turns bad bytes into U+FFFD instead of holding the document back. | H | Strict base64 check before decoding. `new TextDecoder('utf-8', { fatal: true })`. Tests with a broken answer: the stored document stays. |
| R6 | **Error names in alarms and emails.** Minified or default error names (`Error`, `TypeError`) hide the cause. Tests pin `LockLost`, `CheckpointOwned`, `RequestRejected`. | M | Explicit `name` on each class; `keepNames: true`. Update `docs/RUNBOOK.md` for the Python built-in names that go away (`KeyError`, `ValueError`). |
| R7 | **HTTP behaviour.** `fetch` has no default timeout. Network errors arrive as `TypeError: fetch failed` with a `cause.code`. On a redirect to another host, `fetch` drops `Authorization` but keeps `PRIVATE-TOKEN`. | M | `AbortSignal.timeout(30_000)` per request. 1 `isTransient` rule: 429, 5xx, timeout, `ECONNRESET`, `UND_ERR_SOCKET`, `UND_ERR_HEADERS_TIMEOUT`. `redirect: 'error'` on API calls, so no token follows a redirect. |
| R8 | **Rules lost in the rewrite.** The 393 Python tests encode rules that nobody remembers (removal in an incomplete run, the held-back token, the cursor rule, safe recovery). | H | Port every test file, keeping the test names. A checklist in the ticket maps each Python test to its TypeScript test or a written reason to drop it. |
| R9 | **Metadata budget.** The 921-byte and 30-key budget must measure the bytes actually written. Bedrock skips a metadata file over 1 KB without an alarm. | M | `check_budget` measures `Buffer.byteLength` of the exact string written. Test at 920, 921 and 922 bytes, with multi-byte titles. |
| R10 | **Log lines.** Metric filters match literal terms. Node.js keeps the term in the line. | L | `console.error('RAG_INGEST_HELD_BACK ' + json)`. Synth test plus 1 dev check that the metric moves. |
| R11 | **Lambda context.** `getRemainingTimeInMillis`, `awsRequestId`. 2 TypeScript tests read `TIME_MARGIN_MS` and `CHECKPOINT_EVERY` from the Python with a regex. | L | Export the constants from 1 TypeScript module; the tests import them. |
| R12 | **Full re-embed at the switch.** The emptied corpus makes the first run fetch and embed everything. | L (accepted) | 1-time cost of 1 full sync per source. The GitLab rate limit sets the duration; the existing batching handles it. |
| R13 | **Python does not fully leave the repo.** `eval/` and the docs builder (`zensical`) stay Python. | L | State it. No production code is Python after the port. |

## 6. Plan

Each step ends green on the 4-command checkpoint.

1. **ADR.** "Ingestion runs on Node.js": amends ADR-0012 (ingestion is Python) and ADR-0014
   (`boto3`), and allows the architecture test changes (rule 9). Record D1 to D4.
2. **Port the core.** `ingestion/core`: metadata, both sources' content, engine plan and state,
   `stableJson`, `utcIso`. Port `test_plan_sync`, `test_sync_state`, `test_checkpoint_golden`
   (regenerated), `test_common`, `test_metadata_*`, `test_content`, `test_confluence_content`.
3. **Port the control path.** Index request, lock, inspections, the acceptance, finalisation and
   consumer handlers (R1, R2, R3). Port `test_source_lock`, `test_source_record`,
   `test_scheduled_ownership`, `test_accept_index_request`, `test_finalise_index`,
   `test_index_consumer`.
4. **Port the import path.** Retry, HTTP, checkpoint store and claim, worker, engine run, cleanup,
   both clients and adapters, allowlist, config, 3 handlers (R4, R5, R7). Port the rest of the
   suite, including `test_import_concurrency`, `test_error_policy`, `test_resumable_listing`,
   `test_interrupted_export` and `test_lambda_entry_points`. Port the 2 sample generators and
   regenerate the committed samples; review that diff once.
5. **Infra.** `NodejsFunction` for all 6 Lambdas, `CONTROL_RETRY` (R1). Update the synth and
   architecture tests that read `.py` files, handler strings or `python3.14`.
6. **Delete Python ingestion and its docs.** Remove `ingestion/**/*.py`, `requirements.txt`, the
   `ingestion` CI job and RUNBOOK row, the `.claude/settings.json` allow entry. Update `AGENTS.md`,
   `ingestion/AGENTS.md`, `infra/AGENTS.md`, `docs/system/architecture.md`, RUNBOOK and
   failure-modes. Run `zensical build --strict`.
7. **Switch** (section 8), dev first, then the company account.

Steps 2 to 4 can run as parallel builder tickets after step 1. 1 deploy switches all 6 Lambdas.

## 7. How to test and validate

Owner, 2026-12-03: the unit tests alone are not enough, because hand-written fakes can share the
code's mistakes. 5 additions close that gap; each ticket lists its part.

- **Python decision oracle.** While Python exists, scripts in `ingestion/oracle/` run the Python over
  fixed inputs and scenario sequences and commit the decisions (keys written, removed, held back,
  cursors, outcomes, error names) to `ingestion/fixtures/oracle/`. The TypeScript must reach the
  same decisions. Bytes are not compared. The fixtures stay after Python is deleted, and CI needs
  no Python.
- **Real SDK error classes in fakes,** and opt-in live suites against the dev table and bucket
  (`RAG_LIVE_TABLE`, `RAG_LIVE_BUCKET`) in tickets 03 and 04, before ticket 07.
- **Hand mutation checks** on the critical rules of each ticket: break the rule, a test must fail.
- **Coverage** with `@vitest/coverage-v8` (owner-approved dev dependency): at least 90 % lines and
  branches on the ported code, reported, not yet enforced.
- **1 real source in dev:** a public gitlab.com project (ticket 07). Real Confluence stays a known
  gap until the company account.

1. **Ported behaviour tests (every commit).** Every Python test has a TypeScript twin with the same
   name. The fakes in `ingestion/tests/support/` become TypeScript.
2. **Contract tests (every commit).** The TypeScript writers produce the example items in
   `contracts/source-record.contract.json`, the 5-key request in `sync-protocol.contract.json` and
   the keys in `document-metadata.contract.json`.
3. **Synth (every commit).** Read the `cdk diff`. Expected: runtime, handler, code, bundling and
   the `CONTROL_RETRY` list. Any IAM, env, alarm or state machine change needs a reason.
4. **Dev end to end with the source mock** (`sourceMock=true`):
   - first import of both sources; the second run with no change writes 0 objects;
   - a changed, a deleted, a renamed, a deprecated and an oversized document;
   - high `sourceMockLatencyMs`: `more` and a saved listing;
   - `sourceMockRetryAfterSeconds` above the call budget: `retry` and a Step Functions wait;
   - an importer killed mid-batch (short timeout once): claim repair on the next call;
   - 2 overlapping ImportSource runs: exactly 1 acquires;
   - a duplicate and a conflicting SQS message: the second reaches the DLQ and its alarm;
   - a throttled DynamoDB call in acceptance (R1): the run retries and succeeds;
   - the freshness metric moves; `HeldBack` and `StaleProject` alarms fire on purpose;
   - a question through the query API cites a GitLab and a Confluence document after the import.
5. **Company account.** The deployer switches with section 8. Acceptance: the first run completes and
   the Last complete sync moves; the second scheduled run writes 0 bodies and 0 metadata files; no
   alarm.

## 8. Switch procedure

1. Pause the sync (`scripts/content-pause.ts`). Wait until no run is open and no `lock#` item exists.
2. Deploy.
3. Empty `gitlab/`, `confluence/` and `ingestion-state/` in the corpus bucket, and delete the
   `lock#` and `source#` items. Without the old sync state, the new code cannot know which stored
   objects to remove, so the corpus is recreated, not kept.
4. Start 1 sync by hand. Watch both sources to the end, then the KB ingestion jobs.
5. Resume the schedule.

## 9. Decisions

Owner, 2026-12-03:
- **D1 Location:** `ingestion/` in place, as TypeScript (`core/`, `sources/`, `aws/`, `handlers/`).
- **D2 Byte parity:** none. Greenfield: recreate the corpus and the sync state at the switch.
- **D3 Dependencies:** approved: `@aws-sdk/client-s3`, `client-sfn`, `client-bedrock-agent`,
  `client-cloudwatch`, `client-secrets-manager`.
- **D4 Rollout:** 1 deploy for all 6 Lambdas.
- **D5 Test additions:** the 5 additions of section 7, including the dev dependency
  `@vitest/coverage-v8`.

Deliberate behaviour changes: `redirect: 'error'` on source API calls (R7); unhandled Python
built-in error names become named TypeScript errors in ops emails (R6).
