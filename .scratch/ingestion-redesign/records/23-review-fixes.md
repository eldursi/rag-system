# 23 - Fixes from the ponytail review of the merged redesign

Status: done
Blocked by: none (19 is done; 20 waits on the deployer, and this ticket should land before 20's deploy)
Source: ponytail review of `11ee6852..61d171a8` on 2026-12-04 (3 reviewers; each finding re-checked by the lead).
Builder: 1 builder, Opus high (item 3 touches a hold-back rule). No git. No deploy. No change to the architecture or to an FR.

## Rules for every item
1. Write the failing test first. Show that it fails for the stated reason.
2. Make the smallest change that turns it green. Touch nothing else.
3. Run the affected tests, then `pnpm run check`. Record the test counts in Comments.

## Items, in order

### 1. Linear-time trailing-whitespace strip (should fix, risk: a project never syncs)
- Where: `ingestion/core/formats.ts:50` (`PY_TRAILING`, used by `pyStrip` and `pyStripEnd`) and `ingestion/core/gitlab-content.ts:43` (`/\n+$/` in `normalize`).
- Fact: the lead measured `normalize` on 1 line, `'a' + ' '.repeat(n) + 'b'`: 80,000 spaces take 4.5 s and 80,000 newlines take 3.4 s (quadratic).
- Test: `normalize`, `pyStrip` and `pyStripEnd` each finish under 200 ms on `'a' + ' '.repeat(1_000_000) + 'b'` and on `'a' + '\n'.repeat(1_000_000) + 'b'`. The leading `a` matters: without it the leading strip removes the run in about 1 ms, and the test passes before the fix (Codex, plan review). Show each test failing first. Keep every existing Python-parity case green.
- Fix: replace the 2 end-anchored patterns with a loop that walks back from the end and tests each character against the same Python whitespace set. Keep `PY_SPACE` as the single list of characters.
- Also: grep `ingestion/` for other unanchored `+$` patterns on source text, and report each in Comments. Fix only the ones that show the same quadratic time with the same test.

### 2. A non-JSON Confluence secret must not reach the logs (should fix, risk: credential in CloudWatch)
- Where: `ingestion/aws/secrets.ts:22`.
- Fact: Node 24 `JSON.parse("ATATT3xFfGexample")` throws `Unexpected token 'A', "ATATT3xFfGexample" is not valid JSON`.
- Test (`ingestion/tests/secrets.test.ts`): a secret that is not JSON throws exactly "Confluence secret must contain both 'email' and 'token'". The error message and its `cause` hold no part of the secret. Use a short value that is not token-shaped, such as `not-json`.
- Fix: wrap `JSON.parse` in a `try` and throw the existing message with no `cause`.

### 3. A held-back Confluence page is read again when its token changes (should fix, risk: a correct page stays hidden)
- Where: `ingestion/core/confluence-scope-adapter.ts:108`. GitLab has the rule at `ingestion/core/gitlab-scope-adapter.ts:116` (G2, D-284).
- Case (direction corrected by the Codex plan review: `true` is 1 byte shorter than `false`): a page is stored with the `deprecated` label (`7:1:abc`). The label is removed (`7:0:abc`; a label does not bump the version); `deprecated: false` puts the metadata 1 byte over budget, so the page is held back at `7:0:abc`. The label is restored, and the token is `7:1:abc` again. That equals `docs[key].v`, so the page is never read again, and the space stays partial.
- Test (adapter plus planner): use a deterministic hold reason (`metadata-over-budget`) and an empty `refetch`; an `unread-3-runs` fixture is already a ref. (a) Held at X, `docs.v` Y, listed at Y: the adapter returns a ref and the planner plans a read. It fails before the fix. (b) Held at X, `docs.v` Y, listed at X: the adapter returns a ref (`docs.v` differs), but the planner plans **no read** (`sameVersion`). Assert on the planned reads, not on the adapter refs. Keep the existing `unread-3-runs` clause.
- Fix: add `|| (state.heldBack[key] !== undefined && state.heldBack[key].v !== v)` to the ref condition. Confirm that `plan.ts` rule 9 and `!sameVersion` then let the ref through.

### 4. Long Retry-After: not in this ticket (owner decision)
- The review found that a `Retry-After: 86400` makes the scope wait (`ingestion/core/retry.ts:148`). The ImportSource 12-hour timeout (`infra/constructs/sync-timing.ts:17`) already ends such a run with a failure email, so the risk is 1 failed sync, not a stall. A cap would break RQ-64 ("`Retry-After` is honoured ... never shortened", `must`, `requirements.md:162`). The owner said no functional requirement may change, so the builder does not touch this. It is listed for the owner in D-286.

### 5. Lean: delete what no production code uses (nice to have)
- `ingestion/aws/state-store.ts`: `StateKeyInvalid`, `listScopes`, `StateRead` (use `StoredState` from `scope-run.ts`).
- `ingestion/core/state.ts:103`: `relativeKeyOf`.
- `ingestion/core/scope-worker.ts:29`: `CLAIM_MARGIN_MS` (tests use `LEASE_MARGIN_MS`).
- `ingestion/core/scope-run.ts:462`: use `started.planned.refetch` with no filter; `plan()` already drops removals from `refetch`.
- `infra/constructs/import-source-construct.ts:73`: delete the conjunct `$count(RESULTS[status = 'unsafe']) = 0`; `ImportSafe?` routes every `unsafe` away first, and line 74 excludes it too.
- Before each delete, grep `ingestion/`, `infra/` and `tests/` to confirm that only tests use it. Delete the tests that cover only the deleted code.

### 6. Lean: 1 owner check for the importer and cleanup (nice to have)
- Where: `ingestion/core/scope-worker.ts:76-82` and `ingestion/handlers/cleanup-removed-content.ts:54-63`. The importer accepts the owner `import#` with nothing after it; cleanup refuses it and also checks the expiry format.
- Test: the importer refuses the owner `import#` and a malformed expiry, as cleanup does.
- Fix: 1 `assertOwner` in `ingestion/core/`, used by both.

### 7. Lean: required lock timings (nice to have)
- Where: `ingestion/aws/source-lock.ts:74-78`. The timings are optional and default to 0.
- Fix: make `times` required. `tsc` shows every caller; `handleFinalise` passes the same 3 values as `handleAcceptance` (`requiredInt`), or a typed value that `acquireImport` never reads. Choose the smaller change and say which in Comments.

## Done when
- [ ] Items 1 to 3 each have a test that failed first, and that test is green. Item 4 is untouched.
- [ ] Items 5 to 7 are done, or Comments say why one is not.
- [ ] `pnpm run check` exits 0, with test counts. `zensical build --strict` exits 0 if docs changed.
- [ ] `docs/decision-log.md` D-286 records items 1 to 3 (the Confluence rule now matches GitLab G2) and lists item 4 as an open owner question (RQ-64). Add a link in the "Ingestion failures" row of the current-decisions table.
- [ ] Lead: diff read, tsc and affected tests, then a Codex review. Merge to `ingestion-typescript`, fast-forward `origin/main`, push (owner allowed this on 2026-12-04 after full verification).
- [ ] The next deploy (dev, then the ticket 20 company deploy) carries the fix. No separate dev deploy for this ticket.

## Comments
- 2026-12-04, builder (no git, no deploy). Status stays `ready-for-agent` until the lead's review.
  - **Item 1, done.** Tests in `ingestion/tests/content.test.ts`, describe `Linear-time trailing strip (ticket 23, item 1)`: `normalize`, `pyStrip` and `pyStripEnd finishes under 200 ms on 1 million spaces between 2 letters`, and the same 3 for `newlines` (6 tests). Before the fix, each of the 6 ran past a 40 s kill (exit 142, SIGALRM). A scratch measurement showed the square law: 20,000 / 40,000 / 80,000 characters took 280 / 1,140 / 4,500 to 5,000 ms. Fix: `pyStripEnd` in `ingestion/core/formats.ts` is a loop from the end that tests each character against `PY_SPACE` (still the 1 list). `pyStrip` is `pyStripEnd` after the leading regex. `normalize` uses `pyStripEnd` in place of `/\n+$/`: after the per-line strip only newlines can trail, so the result is the same. After the fix: 0 ms at 80,000; all Python-parity cases stay green.
    Other `+$` patterns in `ingestion/` (not source text, so not changed): `gitlab-content.ts:98` `/\/+$/` on the configured project path; `gitlab-client.ts:47` and `confluence-client.ts:64` `/\/+$/` on the configured base URL. The rest are anchored at both ends (`^...$`, linear): `http-date.ts:26`, `state.ts:69`, `retry.ts:55`, `index-request.ts:11`, `gitlab-client.ts:23`, `cleanup-removed-content.ts` (moved, see item 6), `required-env.ts:13`.
  - **Item 2, done.** Test `ingestion/tests/secrets.test.ts` > `a secret that is not JSON fails with the same message, and the error holds no part of the secret` (value `not-json`). Before: it failed with `Unexpected token 'o', "not-json" is not valid JSON`. Fix: `ingestion/aws/secrets.ts` wraps `JSON.parse` in a `try` and throws the existing message with no `cause`.
  - **Item 3, done.** Tests in `ingestion/tests/confluence-scope-adapter.test.ts`, describe `a held-back page whose token differs from the held-back one is read again`: (a) `listed at the stored token, not the held-back one: the planner plans a read` failed before the fix (planned reads `[]`); (b) `listed at the held-back token: the planner plans no read (sameVersion)` passed before and after. Both use `metadata-over-budget`, an empty `refetch`, and assert on `plan(...).refs`. Fix: the ref condition in `confluence-scope-adapter.ts` adds `|| (held !== undefined && held.v !== v)`; the `unread-3-runs` clause stays. Confirmed: `plan.ts` rule 9 (`!sameVersion(held.v, r.v)`) lets the ref through in (a) and drops it in (b).
  - **Item 4.** Not touched. Listed as an open owner question in D-286.
  - **Item 5, done.** Grep of `ingestion/`, `infra/` and `tests/` showed only tests used each one. Deleted `StateKeyInvalid`, `listScopes` and `StateRead` (`read` returns `StoredState`); the 3 `listScopes` tests that also covered `listStateFiles` (decoding, paging, no `Contents`) now call `listStateFiles`; the test of the refusal only was deleted, and its `.json` key moved to the `listStateFiles` test. Deleted `relativeKeyOf` and its assertions; the `documentKey` cases stay. Deleted `CLAIM_MARGIN_MS`; the test checks `LEASE_MARGIN_MS` is 60,000. `scope-run.ts` uses `started.planned` with no `refetch` filter (the resumed path has no removals; the planned path already filtered). The `unsafe` conjunct in `VALID` (`import-source-construct.ts`) is gone; the next conjunct still excludes `unsafe`, and `sync-machines.architecture.test.ts` stays green.
  - **Item 6, done.** Tests in `ingestion/tests/scope-worker.test.ts`: `an import owner with nothing after import# is refused, as the cleanup refuses it` and `a malformed expiry stops the call before any S3 request, as the cleanup does` (`not-a-timestamp`, `2999-01-01`, `2999-01-01T00:00:00.000Z`, `2999-02-30T00:00:00Z`, `123`). Both failed first: the call answered `complete`. Fix: `isImportOwner` and `assertOwner(lock, source, owner, now)` in `ingestion/core/source-lock-port.ts`, used by `scope-worker.ts` and `handlers/cleanup-removed-content.ts`. The check has the cleanup's expiry rule (whole-second UTC that round-trips) and the importer's order and messages.
  - **Item 7, done.** `LockTimes` fields and the constructor's `times` are required. Smaller change chosen: a typed constant `NO_ACQUIRE_TIMES` (all 0) for the 3 callers that never call `acquireImport` or `takeOver`: `finalise-index.ts`, `run-import.ts` and `cleanup-removed-content.ts` (tsc found the last 2 too). Passing `requiredInt` values would add 3 env vars to each of 3 Lambdas in `infra/` that the code never reads.
  - **Checks.** `pnpm run check` exit 0: 149 test files passed, 4 skipped; 2071 tests passed, 19 skipped (tsc, eslint, mermaid lint, cdk synth all ok). Ingestion alone: 809 passed, 17 skipped; `pnpm run test:coverage:ingestion` exit 0 (core 97.68 % lines, 95.14 % branches). `zensical build --strict` exit 0. D-286 added to `docs/decision-log.md` and linked in the "Ingestion failures" row.

- Lead, 2026-12-04 (Codex review of c29879bb): the shared `assertOwner` took the time before the lock read; the 2 old copies took it after (RQ-75). It now takes a clock and reads it after `holder()`. Test: `source-lock-port.test.ts` "checks the expiry against the time after the lock read..." (failed first). A whole importer call was still safe: it checks the lock again before each write.
