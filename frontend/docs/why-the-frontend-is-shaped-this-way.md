# Why the frontend is shaped this way

Written 2026-11-18 from the owner's questions. Facts checked against `frontend/` on that day.

## The 4 packages, and what each one is for

| Package | What it is | Why it exists on its own |
|---|---|---|
| `@rag/chat-core` | The view model: states, errors, refusals, feedback. No framework. 89 tests. | The rules of the chat (what a refusal looks like, what an error says) are tested without a browser. |
| `@rag/chat-ui` | The React component that renders the view model. 27 tests. | One component is shared by the local test page and the Backstage plugin. |
| `@internal/plugin-rag` | The Backstage **frontend** plugin: the floating widget and the full page, in Backstage's Material-UI theme. 33 tests. | Backstage loads frontend plugins as packages; this is the wrapper Backstage needs. |
| `@internal/plugin-rag-backend` | The Backstage **backend** plugin: a small proxy, about 100 lines. 19 tests. | See the next section. |

The names follow Backstage's own convention (`plugin-<id>` and `plugin-<id>-backend`). That is the only reason for the word "plugin".

Could `chat-core` and `chat-ui` be one package? Yes, with no loss of function. They are separate so the view-model tests run without React. Merging them is a small clean-up, not a design change.

## Why the backend plugin exists

The browser must never do three things, so the backend plugin does them:

1. **Hold the shared secret.** In `apiProtection` mode `secret-header` (ADR-0020, D-95) the API accepts only requests with `x-rag-proxy-secret`. A secret inside a browser bundle is public; the backend plugin keeps it on the server.
2. **Know who is asking.** Backstage's sign-in gives the backend plugin the user; it forwards a hashed user id (`x-rag-user`) for the audit record. The browser cannot be trusted to say who it is.
3. **Call the API server to server.** The API never accepts browser traffic: no CORS, no public endpoint reached from laptops. The frontend plugin talks only to its own Backstage backend.

Without the backend plugin, the frontend would call the API directly, which forces one of two things: the API stays public (today's dev mode, an accepted risk only for dev, ADR-0019), or the API validates Backstage's user token itself, which is a larger design (ticket 55 territory). Recommendation: keep the backend plugin.

## shadcn and other UI kits

Not inside Backstage. Backstage renders plugins in its Material-UI theme; shadcn (Tailwind + Radix) would fight the host's styling and build. A chat built with shadcn would be a second surface outside Backstage, not a replacement for the plugin.

## Same repository or the Backstage repository?

Both work. Backstage's convention is that plugins live in the Backstage repository. The source stays here while the API still changes, and the portability check (`pnpm run backstage:check`) proves the 2 plugins pack as tarballs and install into a Backstage host (`packages/backstage-plugin-rag/README.md`). Copying them into the Backstage repository is the documented install step. When the API is stable, move them there once, or publish them to the company npm registry.

## Context management: not yet

Each question is one turn. There is no conversation memory, no follow-up resolution ("and what about the other one?") and no session. `contextUsagePercent` in the response only says how much of the model's window the retrieved passages used. Multi-turn needs a session store, a rewrite step that turns a follow-up into a standalone question, and a cost rule per session. Ticket 70 holds it; it belongs with the agentic work in the "later" list.
