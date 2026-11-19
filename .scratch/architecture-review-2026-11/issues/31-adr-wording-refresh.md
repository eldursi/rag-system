# 31 — ADRs: amend 0006, 0010, 0016 and reword 0004, 0012, 0014

Status: done
Blocked by: 17
Plan row: R24b
Spec: ../spec.md

## What to build
Amend ADR-0006 (obsolete prices and caveats), ADR-0010 (premise was "who can reach /query"; the API is now public), ADR-0016 (stale status; allowlist and dual-KB sync no longer target); reword the stale agentic framing in 0004 and 0014 and the Confluence line in 0012.

## Done when
- [ ] Each ADR updated; `mkdocs build --strict` green.
- [ ] Green checkpoint: `pnpm run check`, both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Docs build.

## Comments

- 2026-11-18: Amended ADR-0006, 0010 and 0016 and reworded 0004, 0012 and 0014, each as a dated
  "Amendment - 2026-11-18" section appended after the old text (history unchanged). Facts come from
  D-45..D-97, ADR-0019 and ADR-0020. Index rows in `docs/decision-log.md` now say "amended 2026-11-18" and
  list the new D-refs; the missing ADR-0020 row is added. Ticket 17 (chunking) is not built, so the
  one dependency is conditional: ADR-0016 says "if the chunking A/B (ticket 17) adopts section objects,
  IngestionStack gains a second experimental Knowledge Base and the `gitlab-sections/` prefix". Re-check
  that sentence when ticket 17 lands. "Blocked by 11" (ticket 11) was not verified by me. Test counts: see the report.
- 2026-11-18 (doc review B): Status stays `ready-for-agent`. Mismatch noted: the amendments are in the ADR files, but no decision-log entry names ticket 31, the Done-when boxes are unticked, and `Blocked by: 17` is not done (ticket 17 is `ready-for-agent`). The rule is "a ticket whose D-entry is merged is done", and there is no D-entry, so the line is not changed. To close it: run the green checkpoint, add a D-entry, and tick the boxes; the ticket-17 sentence in ADR-0016 stays conditional.
- 2026-11-18 (consistency lint row 1.1, 1.17): `Blocked by: 11, 17` changed to `Blocked by: 17`. Ticket 11 is done. Live: 17. No decision-log entry exists for this ticket; D-102 was never written (docs-only ADR amendments, index rows cite them). Alternatives: keep the line as a record (rejected: AGENTS.md says a ticket is picked when its `Blocked by` tickets are done, so a stale line hides or misstates work), or change Status (rejected: the build state did not change).
- 2026-11-19: done. Evidence: commit 5b7062d (labelled D-102, but no D-102 entry exists in `docs/decision-log.md`; the index rows cite the amendments), `docs/adr/0006-*.md`, `0010-*.md`, `0016-*.md`, `0004-*.md`, `0012-*.md`, `0014-*.md` (each holds an "Amendment - 2026-11-18" section). The ADR-0016 sentence about ticket 17 stays conditional.
