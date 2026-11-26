# Frontend

This folder is its own pnpm workspace (a set of packages that share one install). It holds 4 packages in `packages/` and 1 app in `apps/` (the standalone dev page).
The workspace lists 3 of them: 2 packages and the app (`pnpm-workspace.yaml`). The 2 Backstage plugins each have their own pnpm root and lock file.
The rules and entry points are in `frontend/AGENTS.md`.

- `packages/rag-chat-core` - the API client (`src/client.ts`), the types for data sent over the network (`src/types.ts`),
  and the answer view-model (`src/answer-view.ts`, D-60). The view-model turns an API answer into the text the page shows. React hooks are in `@rag/chat-core/react`.
- `packages/rag-chat-ui` - the `<RagChat>` React component and its scoped CSS. The standalone page and the Backstage plugin both render it. It shows every turn of a conversation and a "New conversation" button (D-120). A citation card shows only its number and its title as a link (D-119).
- `packages/backstage-plugin-rag` - the Backstage frontend plugin: a floating widget and an optional page (Material UI v4). Both render `<RagChat>` from `rag-chat-ui`. It has its own pnpm root and lock file.
- `packages/backstage-plugin-rag-backend` - the Backstage backend plugin. It checks the Backstage sign-in and forwards `/query` and `/feedback` to the API (D-90, D-91). On `/query` it also forwards the `x-rag-session-id` header of a follow-up (D-120). It has its own pnpm root and lock file. The install guide for both plugins is `packages/backstage-plugin-rag/README.md`.
- `apps/standalone` - a Vite page that shows `<RagChat>`. You use it to test the chat on your own computer.
  It runs in a browser and sends no `x-rag-proxy-secret`. So it works only against a stub, or against an API in mode `none`
  whose `allowedOrigins` lists the page's origin (D-86). Otherwise the API returns 403 (ADR-0020; live dev, `docs/live-proof-2026-11-26.md` D6).

## Prerequisites

- Node 24 (the version in `.nvmrc` at the repo root).
- pnpm at the version in the `packageManager` field of `package.json`. CI installs it with Corepack and the pinned hash (D-168). On your computer, `scripts/doctor.sh` prints the install command.
- Run `pnpm install --frozen-lockfile` in `frontend/` before the first build.

To check your work, run `pnpm run build && pnpm run lint && pnpm run typecheck && pnpm run test`, then
run `pnpm run backstage:install && pnpm run backstage:check` for the plugins.
Run `build` first. The packages resolve through `dist/`, which is not committed, so on a clean checkout
`typecheck` fails without a build (see the `frontend` job in `.gitlab-ci.yml`).

## Check the page in a browser

A unit test on a package does not catch a defect that appears only when the page is drawn. To see the
real bundle, build `@rag/chat-core`, then `@rag/chat-ui`, then `standalone`. Point them at a stub
`/query` (a fake API that returns fixed replies) and open the page in Chrome. The repeat steps are at
the end of this section.

2 things are easy to mistake for bugs, so we record them here:

- **The `Ask` button is disabled when the input is empty.** This is correct, not a broken form.
- **The backend's error body is `{ error, kind }`, not `{ message, kind }`.** `toRagError` in
  `client.ts` reads `kind` *only* when `body.error` is a string. Otherwise it falls back to
  `unknown_error` → "Something went wrong" (or, for a 429, 502, 503 or 504, to `request/rate-limited`
  → "Ask the docs is busy", D-143). A stub that sends `message` makes a correct client
  look broken. This is on purpose: an unknown or malformed error body must fall back, not throw.
  But a stub or mock with the wrong shape will mislead you.

To run the check, run:

```bash
cd frontend
pnpm --filter @rag/chat-core run build && pnpm --filter @rag/chat-ui run build
VITE_RAG_API_BASE_URL=http://127.0.0.1:3311 pnpm --filter standalone run build
cd apps/standalone/dist && python3 -m http.server 8848 --bind 127.0.0.1
# Use any stub that serves POST /query and POST /feedback on port 3311
```
