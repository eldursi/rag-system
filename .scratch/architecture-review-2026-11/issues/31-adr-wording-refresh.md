# 31 — ADRs: amend 0006, 0010, 0016 and reword 0004, 0012, 0014

Status: ready-for-agent
Blocked by: 11, 17
Plan row: R24b
Spec: ../spec.md

## What to build
Amend ADR-0006 (obsolete prices and caveats), ADR-0010 (premise was "who can reach /query"; the API is now public), ADR-0016 (stale status; allowlist and dual-KB sync no longer target); reword the stale agentic framing in 0004 and 0014 and the Confluence line in 0012.

## Done when
- [ ] Each ADR updated; `mkdocs build --strict` green.
- [ ] Green checkpoint: `pnpm run check` (`npm run check` until ticket 00c is done), both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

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
