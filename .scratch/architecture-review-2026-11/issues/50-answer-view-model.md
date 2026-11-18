# 50 — One answer view-model in rag-chat-core

Status: ready-for-agent
Blocked by: none
Plan row: R11 (shape)
Spec: ../spec.md

## What to build
The answer, Citation and feedback views exist twice (`rag-chat-ui`: 206 lines; Backstage plugin `AskDocs`: 281 lines). Move every display decision into a view-model in `rag-chat-core`: Refusal and degraded banners, the index-age line and warnings (ticket 10), the `related` list (ticket 43), cap and pause states, and error wording for Backstage. Each surface renders the view-model; ticket 19 then only deletes the plugin's duplicate views.

## Done when
- [ ] View-model tests cover every display state (answer, Refusal, degraded, cap, pause, stale index, partial index, related links).
- [ ] Both surfaces render from the view-model; render tests reduced to wiring checks.
- [ ] `pnpm run lint`, `pnpm run typecheck`, `pnpm run test`, `pnpm run build` and `pnpm run backstage:check` green in `frontend/`.
- [ ] Green checkpoint: `pnpm run check` (`npm run check` until ticket 00c is done), both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Frontend (`rag-chat-core` view-model tests + surface render tests).

## Notes
From the 2026-11-18 architecture review, candidate 4 (worth exploring), adopted so tickets 10 and 43 are built once.

## Comments
