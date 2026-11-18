# Frontend

This folder is its own pnpm workspace (a set of packages that share one install) with 4 packages.
The rules and entry points are in `frontend/AGENTS.md`.

- `packages/rag-chat-core` - the API client (`src/client.ts`), the types for data sent over the network (`src/types.ts`),
  and the answer view-model (`src/answer-view.ts`, D-60). The view-model turns an API answer into the text and badges the page shows. React hooks are in `@rag/chat-core/react`.
- `packages/rag-chat-ui` - React components and scoped CSS for the standalone page.
- `packages/backstage-plugin-rag` - the Backstage page (Material UI v4). It has its own pnpm root and lock file.
- `apps/standalone` - a Vite page that shows `<RagChat>`. You use it to test the chat on your own computer.

To check your work, run `pnpm run lint && pnpm run typecheck && pnpm run test && pnpm run build`, then
then run `pnpm run backstage:install && pnpm run backstage:check` for the plugin.

## Rendered and exercised in a browser (2026-09-24)

> This section records evidence from a past date. Since D-53 every answer takes one lane (one way of finding the answer).
> So the lane label in the rows below (`Exact match`) no longer appears on answers. The scenarios and the repeat steps still hold.

The frontend had unit tests, but nobody had **built it and shown it on a screen locally**.
Earlier reviews found 2 defects here. Both appear only when the page is drawn:

- A partial `/query` body turned both pages white. This is fixed in `toRagAnswer`, `packages/rag-chat-core/src/client.ts`.
- A cap, a pause and an outage looked the same to a user (D-37/D-38).

A unit test on a package does not catch this kind of defect.

We built `@rag/chat-core`, then `@rag/chat-ui`, then `standalone`. We pointed them at a stub `/query` (a fake API that returns fixed replies) and opened the real
bundle in Chrome. We ran 5 scenarios. **None of them gave a console error or an unhandled rejection** (a promise that failed with no code to handle it):

| Scenario | Result |
|---|---|
| Grounded answer | Answer, citation card with title/snippet/link, `Exact match` · `42% context` · `120ms` · `trace: t-ok`, 👍 / 👎 Report a problem |
| **Partial body, no `citations` key** | Renders the answer, omits citations, **no crash** — the white screen is genuinely fixed |
| Honest refusal | "Couldn't find a grounded answer", distinct from an answer |
| 503 freshness pause | **"Answering is paused"** — not a generic failure |
| 429 daily cap | **"Daily limit reached"** — a budget, not a fault |

2 things are easy to mistake for bugs, so we record them here:

- **The `Ask` button is disabled when the input is empty.** Our first click on it did nothing.
  That looked like a broken form, but the behaviour is correct.
- **The backend's error body is `{ error, kind }`, not `{ message, kind }`.** `toRagError` in
  `client.ts` reads `kind` *only* when `body.error` is a string. Otherwise it falls back to
  `unknown_error` → "Something went wrong". Our first stub sent `message`, and a correct client
  looked broken. This is on purpose: an unknown or malformed error body must fall back, not throw.
  But a stub or mock with the wrong shape will mislead you.

We also confirmed these in the running page:

- `modifiedAt` shows as **"Updated 24 Sept 2025"** from epoch *seconds* (a count of seconds since 1970). So the ×1000 fix works end to end. It used to show 21 Jan 1970.
- On 2026-09-24, `lane` showed as "Exact match" and not the raw value `exact`. This shows the contract's `laneLabel` mapping reaches the page (the DOM).

To repeat the test, run:

```bash
cd frontend
pnpm --filter @rag/chat-core run build && pnpm --filter @rag/chat-ui run build
VITE_RAG_API_BASE_URL=http://127.0.0.1:3311 pnpm --filter standalone run build
cd apps/standalone/dist && python3 -m http.server 8848 --bind 127.0.0.1
# Use any stub that serves POST /query and POST /feedback on port 3311
```
