# 23 — Conversation memory (stateless)

Status: needs-info
Blocked by: 16
Plan row: R23
Spec: ../spec.md

## What to build
The client keeps the conversation and sends the last 3–5 turns; the API rewrites a follow-up into a standalone Query (cheap model, temperature 0), retrieves and grounds on it per turn, and passes short history to Converse. Nothing stored server-side; the audit records the rewritten Query.

## Done when
- [ ] A follow-up fixture retrieves on the rewritten Query; Grounding runs per turn.
- [ ] The contract has an optional `history` field; frontends send it.
- [ ] Green checkpoint: `pnpm run check` (`npm run check` until ticket 00c is done), both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Query behaviour + contract + frontend.

## Notes
Needs: owner confirms the need (history adds cost and data exposure).

## Comments
