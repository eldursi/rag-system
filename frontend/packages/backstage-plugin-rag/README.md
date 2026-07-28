# @internal/plugin-rag

A Backstage **frontend plugin** that adds an "Ask the docs" page backed by the RAG backend's
`/query` + `/feedback` API. It is the Backstage leg of
[`docs/plans/frontend-chat-architecture-plan.md`](../../../docs/plans/frontend-chat-architecture-plan.md):
headless logic lives in `@rag/chat-core` (shared with the standalone app and `@rag/chat-ui`); this
package renders that logic with **Backstage-native Material-UI** components so it matches the host
app's theme instead of clashing with it (`@rag/chat-ui`'s Tailwind/shadcn styling is deliberately
*not* reused here).

## What's exported

```ts
import { ragPlugin, RagPage, rootRouteRef } from '@internal/plugin-rag';
```

- `ragPlugin` — the `createPlugin({ id: 'rag', routes: { root: rootRouteRef } })` plugin descriptor.
- `RagPage` — a `createRoutableExtension` bound to `rootRouteRef`; this is the component you mount
  on a route. It lazily loads `src/components/RagPage/RagPage.tsx`.
- `rootRouteRef` — the plugin's root `RouteRef` (from `src/routes.ts`), for apps that want to link to
  the page via `useRouteRef` instead of a hardcoded path.

## Install into a Backstage app

These steps assume a standard Backstage app created with `@backstage/create-app` (the
`packages/app` + `packages/backend` layout). This plugin package itself only needs to be added as a
dependency of `packages/app` — it has no backend component (Backstage's built-in `proxy-backend`
does the server-side proxying, no custom backend plugin needed).

### 1. Add the dependency

```jsonc
// packages/app/package.json
{
  "dependencies": {
    "@internal/plugin-rag": "^0.1.0"
  }
}
```

(If this plugin is published to an internal npm registry, install normally. If it's vendored
in-repo/via a monorepo path reference instead, point the dependency at that path per your Backstage
app's convention.)

### 2. Add the route

```tsx
// packages/app/src/App.tsx
import { RagPage } from '@internal/plugin-rag';

const routes = (
  <FlatRoutes>
    {/* ...existing routes... */}
    <Route path="/rag" element={<RagPage />} />
  </FlatRoutes>
);
```

### 3. Add a sidebar item

```tsx
// packages/app/src/components/Root/Root.tsx
import { Chat as ChatIcon } from '@material-ui/icons'; // or any icon you prefer
import { SidebarItem } from '@backstage/core-components';

<SidebarItem icon={ChatIcon} to="rag" text="Ask the docs" />;
```

(`to="rag"` matches the `path="/rag"` route above; Backstage's `SidebarItem` resolves relative
paths against the app's route tree.)

### 4. Configure the proxy + API base URL

```yaml
# app-config.yaml
proxy:
  endpoints:
    '/rag':
      target: 'https://<rag-api>/prod' # the deployed RAG /query + /feedback API Gateway stage
      # add any headers the RAG allowlist / backend expects, e.g. a shared secret header:
      # headers:
      #   x-api-key: '${RAG_API_KEY}'

rag:
  apiBaseUrl: '/api/proxy/rag' # this is also the plugin's built-in default — see below
```

`rag.apiBaseUrl` is optional — the plugin defaults to `/api/proxy/rag` (Backstage's standard
`proxy-backend` path prefix) if the key is absent, so step 4's `rag:` block is only needed if you
want to override the default or point at a differently-named proxy endpoint.

### Why route through the Backstage proxy (the security win)

Routing `/query` and `/feedback` through Backstage's `proxy-backend` instead of calling the RAG API
directly from the browser changes two things called out in
[ADR-0009](../../../docs/adr/) (ADR-0009 says "no SSO/per-user auth for MVP" for the direct
`/query` REST + IP-allowlist path):

1. **Only Backstage's egress IP needs the RAG allowlist**, not every engineer's laptop/VPN IP. The
   allowlist (ADR-0009) stays small and centrally managed instead of growing with headcount.
2. **Backstage's own SSO/identity gates access to the page.** A user who can't sign into Backstage
   never reaches the RAG endpoint at all — this is a *narrowing* of ADR-0009's accepted "no per-user
   auth" risk for this specific deployment leg, worth noting as its own ADR addendum if this plugin
   ships (per the architecture plan's "New ADR needed?" section). It does not add per-user
   audit/revocation *inside* the RAG backend itself (ADR-0009's underlying `/query` still has no such
   ACL) — the win is at the network/identity boundary, not inside the API.

## How config + `fetchApi` are wired

`src/hooks/useRagClient.ts` builds the `RagClient` used by every request:

```ts
const configApi = useApi(configApiRef);
const fetchApi = useApi(fetchApiRef);
const apiBaseUrl = configApi.getOptionalString('rag.apiBaseUrl') ?? '/api/proxy/rag';
return new RagClient({ apiBaseUrl, fetchImpl: fetchApi.fetch });
```

- **Config-driven base URL:** `configApiRef` → `getOptionalString('rag.apiBaseUrl')`, defaulting to
  the proxy path so the plugin works out of the box for any app that follows the config snippet
  above.
- **Backstage's `fetchApi` as `fetchImpl`:** `FetchApi.fetch` (from `@backstage/frontend-plugin-api`,
  re-exported by `@backstage/core-plugin-api`) is typed as exactly `typeof fetch` — the same shape
  `RagClient`'s `fetchImpl` option accepts — so it's passed straight through with no adapter. Using
  Backstage's fetch wrapper (instead of the bare global `fetch`) means requests pick up whatever
  auth/identity behavior a given Backstage deployment configures into it, rather than bypassing it.

## The "report a problem" control

`src/components/AskDocs/FeedbackControl.tsx`, rendered under every answer (including refusals):

- 👍 (`ThumbUp` `IconButton`) submits `{traceId, verdict: 'up'}` immediately via
  `useRagFeedback(client).submit(...)`.
- 👎 (`ThumbDown` `IconButton`) opens a small MUI `Dialog` with an optional comment `TextField`;
  submitting posts `{traceId, verdict: 'down', comment}`.
- Either path ends in a "Thanks — reported" confirmation: a persistent status line (so it survives
  for screen readers / after the toast disappears) plus a transient MUI `Snackbar`.
- A failed submission shows an inline `Couldn't submit feedback. Please try again.` message
  (`state === 'error'` from `useRagFeedback`).

This is the same `@rag/chat-core` `submitFeedback`/`useRagFeedback` path the standalone app uses —
only the rendering differs (MUI here vs. the shadcn/AI-Elements styling in `@rag/chat-ui`).

## Dependency isolation (why this package has its own `node_modules`)

`@material-ui/core@4` (Backstage's own MUI version — see `@backstage/theme`'s peer dependency) only
declares a `react@"^16.8.0 || ^17.0.0"` peer, while the rest of this `frontend/` workspace runs
`react@^18.3.1`. A strict `npm install` at the workspace root rejects that combination
(`ERESOLVE`). Rather than loosen peer-dependency strictness for the whole workspace (which would
mask real conflicts for `@rag/chat-core`/`@rag/chat-ui`/`standalone`), this package is:

- **excluded from the root `workspaces` array** in `frontend/package.json` (only
  `packages/rag-chat-core`, `packages/rag-chat-ui`, and `apps/*` are npm workspace members now), and
- **installed on its own**, with its own `node_modules` and `package-lock.json`, via
  `npm install --legacy-peer-deps --no-workspaces` run from inside `packages/backstage-plugin-rag/`.
  `@rag/chat-core` is pulled in as `"file:../rag-chat-core"` (a local relative dependency, resolved
  as a symlink into the sibling package's already-built `dist/`), so it stays the single source of
  truth for the API contract without needing workspace hoisting.

`@material-ui/core`/`@material-ui/icons`/`@material-ui/lab` v4 are widely run against React 18 in
practice despite the stale peer range (no React-18-specific API is used here), so
`--legacy-peer-deps` is a reasonable escape hatch scoped to *this package's own* install — it never
touches the root lockfile, so it cannot affect what `@rag/chat-core`, `@rag/chat-ui`, or `standalone`
resolve to.

**One consequence to know about:** because this package has `"type": "module"` and is type-checked
with `moduleResolution: NodeNext` (matching the rest of `frontend/`), deep default-imports of legacy
CJS subpaths — e.g. `import Alert from '@material-ui/lab/Alert'` or
`import ThumbUp from '@material-ui/icons/ThumbUp'` — type-check to the *whole CJS module namespace*
instead of the default export (a real Node.js ESM/CJS interop rule TypeScript now models faithfully
under `NodeNext`, not a bug). The fix used throughout this package is to import named exports from
the package barrel instead: `import { Alert, AlertTitle } from '@material-ui/lab'` and
`import { ThumbUp, ThumbDown } from '@material-ui/icons'`. If you add more MUI v4 icons/lab
components, follow the same pattern.

## What's proven vs. what needs a real Backstage host

This package cannot fully build or run outside a Backstage app — there is no Backstage host here to
supply `ConfigApi`/`FetchApi` implementations, a route tree, or an MUI theme provider. What was
verified standalone, and what still needs verification inside a real Backstage app, is documented in
this repo's task report (see the PR/session notes). In short:

- **Verified:** `tsc --noEmit` type-checks clean against the installed `@backstage/*` and
  `@material-ui/*` type definitions — every prop passed to `Page`/`Header`/`Content`/`ContentHeader`/
  `SupportButton`/`MarkdownContent`/`Alert`/etc. matches their published types, and `useApi(configApiRef)`
  / `useApi(fetchApiRef)` resolve to the real `ConfigApi`/`FetchApi` interfaces.
- **Not verified here (needs a real Backstage app):** that `RagPage` actually renders inside a live
  `<ApiProvider>`/`<AppRouter>`/theme tree, that the proxy config forwards requests correctly, that
  the sidebar route resolves, and that the MUI theme matches the rest of the app visually. To verify:
  1. Scaffold or reuse a Backstage app (`npx @backstage/create-app`).
  2. Add this package as a dependency of `packages/app` (path or registry, per your setup).
  3. Apply steps 2–4 above (route, sidebar item, proxy + config).
  4. `yarn start` (or your app's dev command) and open `/rag` — submit a query and confirm an
     answer/refusal/error renders, citations link out, metadata chips show, and both feedback paths
     reach the live `/feedback` endpoint.
