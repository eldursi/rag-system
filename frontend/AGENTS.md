# frontend/ - the RAG chat UIs

Own pnpm workspace (`pnpm-workspace.yaml` here). Rules: see the root AGENTS.md.

## What lives here
- `packages/rag-chat-core` (`@rag/chat-core`) - the API client, the wire types and the answer view-model.
  The base entry has no React; the hooks are in `@rag/chat-core/react`.
- `packages/rag-chat-ui` - the `<RagChat>` component and its CSS; both surfaces render it.
- `packages/backstage-plugin-rag` - the Backstage frontend plugin (Material UI v4). Its own pnpm root
  and lock file. Primary export `RagChatWidget`, secondary `RagPage`; both render `<RagChat>`
  through `ThemedRagChat` (MUI v4 theme bridge).
- `packages/backstage-plugin-rag-backend` (`@internal/plugin-rag-backend`) - the Backstage backend plugin:
  sign-in check, then forward `POST /query` and `POST /feedback` to the API unchanged (D-90, D-91).
  With `rag.proxySecret` set it sends `x-rag-proxy-secret` (API mode `secret-header`, ADR-0020, D-95).
  On `/query` only it also forwards `x-rag-session-id` (`withSessionHeader`, D-120) and never logs it.
  Header changes live only in `src/apiProtection.ts` (D-92). Install guide for both plugins:
  `packages/backstage-plugin-rag/README.md`.
- `apps/standalone` - a Vite page that mounts `<RagChat>`; a local dev harness.

## Entry points
- `packages/rag-chat-core/src/client.ts` `RagClient` - calls `/query` and `/feedback`; it never rejects.
- `packages/rag-chat-core/src/answer-view.ts` `toAnswerView`, `toErrorView` - every display decision (D-60). A refusal whose answer equals `GUARDRAIL_BLOCK_TEXT` (contract `guardrailBlockText`) is titled "Outside what I can answer"; every other refusal keeps "Couldn't find a grounded answer" (D-155).
  A new display field goes here, not in a surface.
- `packages/rag-chat-core/src/react.ts` `useRagQuery` - timeout, cancel and request state.
  `useRagConversation` builds the thread on it: turns, the session id sent as `x-rag-session-id`, and
  "New conversation" (D-120; the model is `conversation.ts`).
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
- `packages/rag-chat-ui/test/useRagConversation.test.tsx` - the conversation thread and its session (D-120).
- `packages/backstage-plugin-rag-backend/test/router.test.ts` - pass-through, error copy, `x-rag-user` hash, proxy secret, per-user limits and abort on client close (D-139).
- `scripts/verify-plugin-portability.mjs` - both plugin tarballs install alone.

## Gotchas
- Run `pnpm run backstage:install` once before `pnpm run backstage:check`. The 2 Backstage plugins are their own
  pnpm roots with their own lock files (`pnpm-workspace.yaml` says why). Without the install, the check fails with
  "Cannot find module '@backstage/backend-plugin-api'". `backstage:install` also builds chat-core and chat-ui first.
- The backend plugin limits in `router.ts`: 1 question in flight per user, 10 a minute (burst 5), 18 in total; a refusal is 429 with
  `Retry-After: 5` and kind `request/rate-limited` (D-143). A closed or timed-out question holds its place 30 s. It retries 1 gateway 500, then returns 503 (D-139, D-141).
- Surfaces only draw: wording and tones come from `answer-view.ts`.
- A citation card shows its number and its title as a link, nothing else; the answer has no footer chips
  and the trace id is not on screen (D-119). `laneLabel` and `RAG_LANES` stay for the wire contract only.
  The wire type `RagCitation` still carries `snippet` and `modifiedAt`.
- `degraded` is always false and only the `agentic` lane is reachable (D-53).
- Copy and comments name no Jira tier (D-47) and no IP allowlist (D-48).
- Why 4 packages, why the backend plugin exists, shadcn, which repo, context management: `docs/why-the-frontend-is-shaped-this-way.md`.
