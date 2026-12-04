# 22 - Parity fixes from the Python vs TypeScript audit

Status: ready-for-agent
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

Not in scope: G3 (the source mock commits route) is fixed in ticket 19.

## Done when
- [ ] Each item 1-7 has a failing test first that passes now, with the Python test cited where one exists.
- [ ] Docs items done; `zensical build --strict` 0.
- [ ] `pnpm run check` 0 with counts; eval unittest OK.
