# 22 - Parity fixes from the Python vs TypeScript audit

Status: done
Blocked by: 18
Spec: ../spec.md; audit: ../records/audit-python-vs-ts-2026-12-04.md (read it whole)

Owner rule (2026-12-04): the original architecture and the original functional requirements must not change,
except where an owner decision (RD-*, D-*) changed them. The lead decided each item below on that rule.

## What to build
Each fix: a failing test first (port the Python test where the audit names one; it is in git at commit 70bf32fc,
`git show 70bf32fc:ingestion/tests/<file>` - the lead can extract it for you), then the smallest change.
1. G1: `.MD` / `.Md` keys. `contentTypeFor` (`ingestion/aws/corpus-store.ts`) matches the extension case-insensitively, as Python
   (`common/engine.py:369`, `tests/test_sync.py:32-43`). Test through the real `CorpusStore`.
2. G2: a held-back file that reverts to its stored blob is read again on a tree walk, so `deprecated` clears
   (`gitlab_import/adapter.py:111-125`, `tests/test_withdrawn_content.py:140-145`). Make a ref when a `heldBack` record's `v`
   differs from the listed blob. Respect DR-6 (not-utf8 / metadata holds at an unchanged version are not re-read).
3. FR-ING-12 (audit unapproved item 6): an old version whose newer version could not be read must stop being cited. Find what
   Python did for a changed document that is unread (and held back after 3 runs) and match it in TS; test from the Python test.
   If RQ-28 in the spec says otherwise, the FR wins (owner rule); record it.
4. D3: Confluence counts every label named `deprecated` (union of their pages), as Python (`confluence_client.py:130-141`).
   The saved listing then holds the list of label ids.
5. D4: HTTP parser errors (`HPE_*`) are transient, as Python (`retry.py:58`, RQ-63).
6. D7: the Confluence title falls back to the listing title, as Python.
7. D2: `IMPORT_REQUESTS_PER_DOCUMENT.gitlab` becomes 2 (`infra/constructs/sync-timing.ts`), because D-282 reads the commit;
   keep the D-267 synth rule passing. Say in the code comment that the commit cache is per Lambda call.
8. Docs: GLOSSARY.md:122 and docs/04_domain_model.md:110 (only `unread-3-runs` holds are re-read, DR-6); NFR-FRESH-04 text
   (a run with documents held back after 3 failed reads records a Last complete sync, partial: RD-5); NFR-REL-14 states the 60 s margin.
9. Record in `docs/decision-log.md` 1 entry for this ticket, listing these lead decisions on the audit items that keep TS behaviour:
   D1 a failed commit-date read leaves the document unread (no made-up date, D-282); D5 the 30 s timeout covers the whole
   request; unapproved 4 CONTROL_RETRY does not retry AccessDenied, validation or expired-credential errors (spec R1);
   unapproved 5 the cleanup role lists both prefixes, reads and writes the state prefix, and only deletes corpus objects (D-278).
10. Dates (Codex review): `parseEpoch` accepts what Python `parse_epoch` accepted (`common/metadata.py:46`), with the same
    number, for example a compact `20260601` gives 1780272000.
11. Unicode whitespace (Codex review): strip, split and line splits in the GitLab and Confluence content use the Python
    whitespace set (`gitlab_import/content.py:28`, `:66`).
12. Retry-After (Codex review): parse the date forms Python parsed (`common/retry.py:37`, `email.utils.parsedate_to_datetime`),
    for example the RFC 850 date.
13. Stale failure record (Codex review of ticket 08): a file that fails once and then reverts to its stored blob is named by
    no compare, so its failure record stayed and every later import ended `failed DocumentReadFailed`. The record must clear
    once the source shows the document at its stored version, or the key is gone.

Not in scope: G3 (the source mock commits route) is fixed in ticket 19.

## Done when
- [x] Each item 1-7 (and 10-13) has a failing test first that passes now, with the Python test cited where one exists.
- [x] Docs items done; `zensical build --strict` 0.
- [x] `pnpm run check` 0 with counts; eval unittest OK.

## Comments
2026-12-04, builder. Each item had a failing test first, with the intended failure seen. Decision log: D-284.
- 1 G1: `scope-run-batches.test.ts` ".md, .MD and .Md keys are 3 documents with the Markdown content type ..." (Python
  `test_sync.py:32-43`), through the real `CorpusStore`. `contentTypeFor` lower-cases the key.
- 2 G2: `gitlab-scope-adapter.test.ts` "a tree walk reads a held-back file that reverted to its stored blob, so deprecated
  clears" (Python `test_withdrawn_content.py:140-145`) and a DR-6 guard "a not-UTF-8 hold whose listed blob is unchanged is
  not read again on a tree walk". The inventory makes a ref when `heldBack[key].v` differs from the listed blob.
- 3 FR-ING-12: `gitlab-scope-adapter.test.ts` "FR-ING-12: an unread newer version keeps the old one live in runs 2 and 3; held
  back in run 4, the old one is deprecated; a readable version clears it" (Python `test_withdrawn_content.py:83-92, 117-123`).
  Python withdrew any held-back newer version. `writeBatch` now adds a `withdraw` change (reason `unread-3-runs`) when the hold
  starts and a stored document exists. The FR wins over the RQ-28 text of the spec; spec RQ-28 and rule 7 now say so.
- 4 D3: `confluence-scope-adapter.test.ts` "labels: every label named deprecated counts" (Python `confluence_client.py:130-141`).
  The label phase saves `labelIds`; the label-pages phase walks them in order. `state.test.ts` and the contract file cover
  the new field. This replaces the 1-label rule of ticket 11.
- 5 D4: `retry.test.ts` "a reply that is not valid HTTP (an undici parser error) is transient, as a broken response" (Python
  `test_retry.py:45-51`). Node 24.22 gives `TypeError('fetch failed')` with a cause named `HTTPParserError` and no `code`, so
  `isTransient` matches the cause name or an `HPE_` code.
- 6 D7: `confluence-scope-adapter.test.ts` "a page read that has no title takes the title of the listing, also after a pause
  between listing and read" (Python `confluence_client.py:173`). A pending Confluence ref saves `title`.
- 7 D2: `tests/import-step-time.test.ts` "a GitLab document costs 2 source requests (file and commit), a Confluence page 1".
  `IMPORT_REQUESTS_PER_DOCUMENT.gitlab = 2`, with a comment on the per-call commit cache. The D-267 synth rule still passes;
  the synth test fixture is `{ concurrency: 5, requestsPerMinute: 250 }`. DEPLOYER.md, `deployment/README.md` and
  failure-modes say 50 x concurrency for GitLab.
- 8 Docs: GLOSSARY Held-back document, domain model row, NFR-FRESH-04 (partial Last complete sync), NFR-REL-14
  (`CLEANUP_TIME_MARGIN_MS` 60 s), FR-ING-12 How and Evidence, spec 2.2, 2.4, 2.6 rules 4 and 7, `ingestion/AGENTS.md`.
- 9 Decision log: D-284 lists D1, D5, unapproved 4 and 5, and the items above. The "Ingestion failures" row cites it.
- 10 Dates: `common.test.ts` "parse epoch accepts exactly what Python parse_epoch accepted, with the same number" (a table
  from Python 3.14.7) and the compact `createdAt` case in `confluence-content.test.ts`. New `core/iso-date.ts` ports the C
  `fromisoformat` of CPython 3.14.7 (with its `date.fromisoformat` fallback). A scratch comparison of 104,400 generated
  inputs against Python found 0 differences.
- 11 Whitespace: `content.test.ts` "Python whitespace (item 11)" (4 tests). `formats.ts` adds `pyStrip`, `pySplit`,
  `pySplitLines` and the start/end strips; `gitlab-content.ts` and `confluence-content.ts` use them.
- 12 Retry-After: `retry.test.ts` "Retry-After takes the same forms as Python, with the same seconds" (26 rows from Python).
  New `core/http-date.ts` ports `_parsedate_tz` and the `datetime` checks; a date with no zone (asctime, `-0000`) stays
  null, as Python refused it. A scratch comparison of 40,000 generated inputs against Python found 0 differences.
- 13 Stale failure: `gitlab-scope-adapter.test.ts` "item 13: a file that fails once and then reverts to its stored blob does
  not block later imports" (the Codex sequence) and "a failure record forces a tree walk (no compare); a key the tree does
  not list drops it"; `plan.test.ts` "item 13: an inventory that lists a key at its stored version (not a ref) clears its
  failure record; a ref keeps it". Design: a non-empty `failures` forces the tree walk, as `refetch` does; the planner drops
  a failure record whose key an inventory lists but not as a ref, or does not list. A delta keeps records (DR-14). A walk
  gives the blob id as the version, so a failed compare path counts under its blob from run 2 (expectations updated).
  Python kept the old cursor while a file was unread (oracle case "cursor: unread keeps the prior one"), so after a revert
  its next compare did not name the file and the run completed: no stale block. This design keeps that outcome.
- Checks: `pnpm run check` exit 0, vitest 148 files passed, 4 skipped; 2058 tests passed, 19 skipped. Eval unittest: 77
  tests OK. `zensical build --strict` exit 0.
