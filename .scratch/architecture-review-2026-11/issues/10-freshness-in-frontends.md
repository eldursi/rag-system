# 10 — Show the index age in the chat UI and plugin

Status: ready-for-agent
Blocked by: 09, 50
Plan row: R5 (UI)
Spec: ../spec.md

## What to build
`rag-chat-core` parses `index` into its answer type and its view-model (ticket 50) decides the wording; `rag-chat-ui` renders "Index updated X ago" under every answer and a visible warning when `stale` is true or "Some sources could not be updated" when `partial` is true; the Backstage plugin renders the same.

## Done when
- [ ] Client test: `index` is parsed; a missing field fails the contract test.
- [ ] Render tests in `rag-chat-ui` and the plugin for a fresh and a stale index.
- [ ] `pnpm run lint`, `pnpm run typecheck`, `pnpm run test`, `pnpm run build` and `pnpm run backstage:check` green in `frontend/`.
- [ ] Green checkpoint: `pnpm run check` (`npm run check` until ticket 00c is done), both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Frontend (`RagClient`, `RagChat`, plugin tests).

## Comments
