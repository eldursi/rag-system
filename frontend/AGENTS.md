# frontend/ - the RAG chat UIs

Own pnpm workspace (`pnpm-workspace.yaml` here). Rules: see the root AGENTS.md.

## What lives here
- `packages/rag-chat-core` (`@rag/chat-core`) - the API client, the wire types and the answer view-model.
  The base entry has no React; the hooks are in `@rag/chat-core/react`.
- `packages/rag-chat-ui` - the `<RagChat>` component and its CSS; both surfaces render it.
- `packages/backstage-plugin-rag` - the Backstage frontend plugin (Material UI v4). Its own pnpm root
  and lock file. Primary export `RagChatWidget`, secondary `RagPage`; both render `<RagChat>`
  through `ThemedRagChat` (MUI v4 theme bridge).
- `packages/backstage-plugin-rag-backend` - the Backstage backend plugin: sign-in check, then forward to the API.
- `apps/standalone` - a Vite page that mounts `<RagChat>`; a local dev harness.

## Entry points
- `packages/rag-chat-core/src/client.ts` `RagClient` - calls `/query` and `/feedback`; it never rejects.
- `packages/rag-chat-core/src/answer-view.ts` `toAnswerView`, `toErrorView` - every display decision (D-60).
  A new display field goes here, not in a surface.
- `packages/rag-chat-core/src/react.ts` `useRagQuery` - timeout, cancel and request state.
- `packages/backstage-plugin-rag/src/hooks/useRagClient.ts` - the base URL is `discoveryApi.getBaseUrl('rag')`;
  `rag.transport: proxy` uses `/api/proxy/rag` instead.

## Seams
- `../contracts/query-response.contract.json` - the wire contract with `../src/`. Change it only
  together with the backend fitness test and a decision-log entry.
- The plugin vendors chat-core and chat-ui into its tarball (D-30, `packages/backstage-plugin-rag/scripts/vendor-shared.mjs`).
  A new entry point of either package goes in the `packages` list of that script.

## Tests that pin the rules
- `packages/rag-chat-core/test/contract.test.ts` - the client half of the contract.
- `../tests/fitness/query-response-contract.fitness.test.ts` - the backend half.
- `../tests/wire-contract-frontend.test.ts` - the field names the client reads.
- `packages/rag-chat-ui/test/useRagQuery.test.tsx` - the hook, once for both surfaces.
- `scripts/verify-plugin-portability.mjs` - both plugin tarballs install alone.

## Gotchas
- Build chat-core and chat-ui before `pnpm run backstage:install` (`backstage:install` does it); then run `pnpm run backstage:check`.
- Surfaces only draw: wording, badges and tones come from `answer-view.ts`.
- `degraded` is always false and only the `agentic` lane is reachable (D-53).
- Copy and comments name no Jira tier (D-47) and no IP allowlist (D-48).
