# 23 — Conversation memory (stateless)

Status: needs-info
Blocked by: none
Plan row: R23
Spec: ../spec.md

## What to build
The client keeps the conversation and sends the last 3–5 turns; the API rewrites a follow-up into a standalone Query (cheap model, temperature 0), retrieves and grounds on it per turn, and passes short history to Converse. Nothing stored server-side; the audit records the rewritten Query.

## Done when
- [ ] A follow-up fixture retrieves on the rewritten Query; Grounding runs per turn.
- [ ] The contract has an optional `history` field; frontends send it.
- [ ] Green checkpoint: `pnpm run check`, both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Query behaviour + contract + frontend.

## Notes
Needs: owner confirms the need (history adds cost and data exposure).

## Comments
- 2026-11-18 (consistency lint row 1.16): `Blocked by: 16` changed to `Blocked by: none`. Ticket 16 is done. Alternatives: keep the line as a record (rejected: AGENTS.md says a ticket is picked when its `Blocked by` tickets are done, so a stale line hides or misstates work), or change Status (rejected: the build state did not change).
