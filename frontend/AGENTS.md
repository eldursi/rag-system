# frontend/ - the RAG chat UIs

Own pnpm workspace (`pnpm-workspace.yaml` here). Rules: see the root AGENTS.md.
The 4 packages and the standalone app, and the commands: `README.md`. The reasons for the layout:
`docs/why-the-frontend-is-shaped-this-way.md`. Install guide for both Backstage plugins:
`packages/backstage-plugin-rag/README.md`.

## Entry points
- `packages/rag-chat-core/src/client.ts` `RagClient` - calls `/query` and `/feedback`; it never rejects.
- `packages/rag-chat-core/src/answer-view.ts` `toAnswerView`, `toErrorView` - every display decision.
  A new display field goes here, not in a chat UI.
- `packages/rag-chat-core/src/react.ts` `useRagQuery` - timeout, cancel and request state.
  `useRagConversation` builds the thread on it: turns, the session id sent as `x-rag-session-id`, and
  "New conversation" (the model is `conversation.ts`).
- `packages/backstage-plugin-rag/src/hooks/useRagClient.ts` - the base URL is `discoveryApi.getBaseUrl('rag')`;
  `rag.transport: proxy` uses `/api/proxy/rag` instead.
- `packages/backstage-plugin-rag-backend/src/router.ts` - sign-in check, per-user limits, and every
  header the plugin sends the API.

## Shared contracts
- `../contracts/query-response.contract.json` - the wire contract with `../src/`. Change it only
  together with the backend architecture test and a decision-log entry.
- The plugin vendors chat-core and chat-ui into its tarball (`packages/backstage-plugin-rag/scripts/vendor-shared.mjs`).
  A new entry point of either package goes in the `packages` list of that script.

## Tests that pin the rules
- `packages/rag-chat-core/test/contract.test.ts` - the client half of the contract.
- `../tests/architecture/query-response-contract.architecture.test.ts` - the backend half.
- `../tests/wire-contract-frontend.test.ts` - the field names the client reads.
- `packages/rag-chat-ui/test/RagChat.test.tsx` - chat behaviour, once for both chat UIs.
- `packages/rag-chat-ui/test/useRagQuery.test.tsx` and `useRagConversation.test.tsx` - the hooks.
- `packages/backstage-plugin-rag-backend/test/router.test.ts` - pass-through, error copy, `x-rag-user` hash, shared secret, per-user limits and abort on client close.
- `scripts/verify-plugin-portability.mjs` - both plugin tarballs install alone.

## Rules
- Chat UIs only draw: wording and tones come from `answer-view.ts`.
- The client keeps only the wire fields a chat UI draws or sends back (`toRagAnswer` in `client.ts`).
- `typecheck` in each package also checks its tests (`tsconfig.test.json`).
- Copy and comments name no Jira source and no IP allowlist.

## Gotchas
- Run `pnpm run backstage:install` once before `pnpm run backstage:check`. The 2 Backstage plugins are their own
  pnpm roots with their own lock files (`pnpm-workspace.yaml` says why). Without the install, the check fails with
  "Cannot find module '@backstage/backend-plugin-api'". `backstage:install` also builds chat-core and chat-ui first.
- The backend plugin limits are constants at the top of `router.ts`; the plugin README lists them for deployers.
