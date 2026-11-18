# Frontend

Own pnpm workspace with 4 packages. Rules and entry points are in `frontend/AGENTS.md`.

- `packages/rag-chat-core` - API client (`src/client.ts`), wire types (`src/types.ts`) and the
  answer view-model (`src/answer-view.ts`, D-60). Hooks are in `@rag/chat-core/react`.
- `packages/rag-chat-ui` - React components and scoped CSS for the standalone page.
- `packages/backstage-plugin-rag` - the Backstage page (Material UI v4). Own pnpm root and lock file.
- `apps/standalone` - a Vite page that mounts `<RagChat>`; a local dev harness.

Checks: `pnpm run lint && pnpm run typecheck && pnpm run test && pnpm run build`, then
`pnpm run backstage:install && pnpm run backstage:check` for the plugin.

## Rendered and exercised in a browser (2026-09-24)

> Dated evidence. Since D-53 every answer takes one lane, so the lane label in the rows below (`Exact match`) is
> no longer produced for answers; the scenarios and the repeat steps still hold.

The frontend had unit tests but had never been **built and rendered locally**. The two defects
previous reviews found here were both render-time — a partial `/query` body white-screening both
surfaces (fixed in `toRagAnswer`, `packages/rag-chat-core/src/client.ts`), and a cap, a pause and an outage being indistinguishable to a user (D-37/D-38) —
and neither is the kind of thing a unit test on a package catches.

Built `@rag/chat-core` → `@rag/chat-ui` → `standalone` against a stub `/query` and opened the real
bundle in Chrome. Five scenarios, **no console errors or unhandled rejections in any of them**:

| Scenario | Result |
|---|---|
| Grounded answer | Answer, citation card with title/snippet/link, `Exact match` · `42% context` · `120ms` · `trace: t-ok`, 👍 / 👎 Report a problem |
| **Partial body, no `citations` key** | Renders the answer, omits citations, **no crash** — the white screen is genuinely fixed |
| Honest refusal | "Couldn't find a grounded answer", distinct from an answer |
| 503 freshness pause | **"Answering is paused"** — not a generic failure |
| 429 daily cap | **"Daily limit reached"** — a budget, not a fault |

Two things worth recording because they are easy to mistake for bugs:

- **The `Ask` button is disabled on empty input.** A first attempt to drive the page by clicking
  looked like a broken form; it was correct behaviour.
- **The backend's error body is `{ error, kind }`, not `{ message, kind }`.** `toRagError` in
  `client.ts` reads `kind` *only* when `body.error` is a string, and otherwise degrades to
  `unknown_error` → "Something went wrong". A first stub sent `message` and made a correct client
  look broken. That is deliberate — an unrecognised or malformed error body must degrade rather
  than throw — but it means a stub or a mock with the wrong shape will mislead you.

Also confirmed live: `modifiedAt` renders as **"Updated 24 Sept 2025"** from epoch *seconds*, so
the ×1000 fix holds end to end (it previously showed 21 Jan 1970), and (on 2026-09-24) `lane` rendered as
"Exact match" rather than the raw `exact` — the contract's `laneLabel` mapping reaching the DOM.

Repeat it with:

```bash
cd frontend
pnpm --filter @rag/chat-core run build && pnpm --filter @rag/chat-ui run build
VITE_RAG_API_BASE_URL=http://127.0.0.1:3311 pnpm --filter standalone run build
cd apps/standalone/dist && python3 -m http.server 8848 --bind 127.0.0.1
# with any stub serving POST /query and POST /feedback on 3311
```
