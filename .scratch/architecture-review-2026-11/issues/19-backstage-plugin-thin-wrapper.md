# 19 — Backstage plugin as a thin wrapper

Status: done
Blocked by: 10
Plan row: R11
Spec: ../spec.md

## What to build
The plugin renders the shared chat component with a Backstage-aware client and a theme bridge; the duplicated MUI answer, Citation and feedback components are deleted; the response contract pins every field; error copy fits Backstage (no VPN advice; proxy 401/403 explained); cap and pause have distinct states.

## Done when
- [x] No duplicated answer/Citation components in the plugin.
- [x] `backstage:check` green; a contract test fails on a renamed field.
- [x] Cap and pause states tested.
- [ ] Green checkpoint: `pnpm run check` (`npm run check` until ticket 00c is done), both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Frontend (plugin tests, `backstage:check`).

## Notes
Needs info: which Backstage frontend system the company uses (ask the deployer-side agent; see `deployment/deployer-questions.md`, moved there in D-110). Once known, decide here whether the plugin can absorb `@rag/chat-core` and `@rag/chat-ui` and use the Backstage plugin dev harness instead of the standalone app: one consumer needs one package.

## Comments
- 2026-11-18 (chief of staff): needs-info resolved by the owner's Backstage host brief (`../backstage-host-brief.md`): classic frontend system, MUI v4, React 18, RR6, new backend system, Azure AD SSO. The UI work (floating widget + panel, backend plugin with Backstage auth) is coordinated by a UI supervisor agent; D-90..D-93 reserved.
- 2026-11-18 (UI supervisor): done under D-90..D-93. The plugin renders `@rag/chat-ui` through a MUI v4 theme bridge (`ThemedRagChat`); primary export `RagChatWidget` (Fab + Drawer, mounted after `<SignalsDisplay />`), secondary `RagPage`; AskDocs/AnswerView/CitationCard/FeedbackControl deleted. New backend plugin `@internal/plugin-rag-backend` (Backstage user sign-in, forwards to `rag.apiBaseUrl`, contract passes through, `apiProtection` seam). Built on the D-89 branch's chat-core and chat-ui files. Counts: chat-core 89, chat-ui 27, frontend plugin 33 (5 files), backend plugin 17 (2 files); `backstage:check` green, both tarballs self-contained; root `pnpm run check` 716 passed + 1 todo in 82 files (baseline 602 + 1 todo in 74; the difference is the merged tickets since that baseline, this ticket adds no root test); `mkdocs build --strict` 0. The 2 Python suites were not run here: no Python changed and the chief of staff runs them at the checkpoint. Deviations: package and widget keep the names `@internal/plugin-rag` / `RagChatWidget`, not the brief's `plugins/chat-assistant` / `ChatAssistantWidget`; no new error kind or `host` option (D-89 owns the 401/403 copy); `related` links stay out (not in the view-model). Design: `frontend/docs/backstage-chat-ui-design.md`; install guide: `frontend/packages/backstage-plugin-rag/README.md`.
