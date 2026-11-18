# 19 — Backstage plugin as a thin wrapper

Status: needs-info
Blocked by: 10
Plan row: R11
Spec: ../spec.md

## What to build
The plugin renders the shared chat component with a Backstage-aware client and a theme bridge; the duplicated MUI answer, Citation and feedback components are deleted; the response contract pins every field; error copy fits Backstage (no VPN advice; proxy 401/403 explained); cap and pause have distinct states.

## Done when
- [ ] No duplicated answer/Citation components in the plugin.
- [ ] `backstage:check` green; a contract test fails on a renamed field.
- [ ] Cap and pause states tested.
- [ ] Green checkpoint: `pnpm run check` (`npm run check` until ticket 00c is done), both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Frontend (plugin tests, `backstage:check`).

## Notes
Needs info: which Backstage frontend system the company uses (ask the deployer-side agent; see `../deployer-questions.md`). Once known, decide here whether the plugin can absorb `@rag/chat-core` and `@rag/chat-ui` and use the Backstage plugin dev harness instead of the standalone app: one consumer needs one package.

## Comments
