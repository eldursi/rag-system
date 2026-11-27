# Why the frontend is shaped this way

The reasons behind the frontend layout. The package list is in `frontend/README.md`.

## Why 4 packages

- `@rag/chat-core` holds the rules of the chat (what a refusal looks like, what an error says), so they are tested without a browser.
- `@rag/chat-ui` is the one React component that both the local test page and the Backstage plugin render.
- `@internal/plugin-rag` and `@internal/plugin-rag-backend` are the wrappers Backstage loads. The names follow Backstage's convention (`plugin-<id>` and `plugin-<id>-backend`).

`chat-core` and `chat-ui` could merge with no loss of function. They are separate so the view-model tests run without React.

## Why the backend plugin exists

The browser must never do 3 things, so the backend plugin does them. It also limits questions per user and in total.

1. **Hold the shared secret.** In API mode `secret-header` (ADR-0020) the API accepts only requests with `x-rag-proxy-secret`. A secret inside a browser bundle is public; the backend plugin keeps it on the server.
2. **Know who is asking.** Backstage's sign-in gives the backend plugin the user. It forwards a hashed user id (`x-rag-user`) for the audit record. The browser cannot be trusted to say who it is.
3. **Call the API server to server.** In production `allowedOrigins` is empty, so the API accepts no cross-origin browser call. The frontend plugin talks only to its own Backstage backend.

API protection is `none` by default (ADR-0019). In that mode the API has no authentication: Backstage is the intended route, not an enforced boundary, and anyone with the API URL can call it.

## UI kits such as shadcn

Not inside Backstage. Backstage renders plugins in its Material UI theme, and shadcn (Tailwind and Radix) would fight the host's styling and build.

## Same repository or the Backstage repository

The source stays here while the API still changes. `pnpm run backstage:check` proves that the 2 plugins pack as tarballs and install into a Backstage host. Copying them into the Backstage repository is a documented install step (section 2b of `packages/backstage-plugin-rag/README.md`). When the API is stable, move them there once, or publish them to the company npm registry.

## Context management: continuing a conversation

A reader can ask a follow-up ("and for production?") in the same thread.

- **Where the memory lives.** On the server. The first answer returns a `sessionId`. The client sends it back in the `x-rag-session-id` header with the next question.
  - On the default Converse path, the API stores the last 3 turns of each session (the question and the answer text) in its DynamoDB `ConversationTable`. An item expires 24 hours after its last turn. DynamoDB deletes expired items lazily, usually within a few days. A follow-up is rewritten into a standalone question for retrieval. Turn text is personal data: see `docs/system/data-flow-inventory.md`.
  - On the RetrieveAndGenerate rollback path, a Bedrock session holds the memory instead.
- **What the browser keeps.** `@rag/chat-core` has the conversation model (`conversation.ts`) and the hook `useRagConversation` (`react.ts`). They keep the turns on screen and the session id, in memory only. A page reload starts a new conversation; nothing goes into browser storage, because questions can hold personal data.
- **What the reader sees.** `<RagChat>` shows every question above its answer, and a "New conversation" button once there is a turn. The button stops any request in flight and forgets the turns and the session id in the browser. The server copy expires on its own.
- **The backend plugin.** It forwards `x-rag-session-id` on `/query` only and never logs it (`src/router.ts`).
- **Who owns a conversation.** In API mode `secret-header` the API binds a session to the signed-in user (`x-rag-user`); another user's session id starts a new conversation. In mode `none` the API cannot tell users apart, so whoever holds a session id can continue that conversation. The client needs no change: it sends back what it got.
- **What does not change.** Every turn is 1 question against the daily cap, and every answer still passes the grounding check.
