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

The package is **not published to any registry** (`"private": true`), so do not write a version
range into `packages/app/package.json` and run `pnpm install` — `@internal/plugin-rag@^0.1.0` does
not exist publicly, and the package manager fails with `E404 … could not be found or you do not have permission`.
Install the packed tarball instead:

```bash
# in this repo
cd frontend && pnpm run backstage:install && pnpm run backstage:check
cd packages/backstage-plugin-rag && pnpm pack      # -> internal-plugin-rag-0.1.0.tgz

# in the Backstage app
pnpm add /path/to/internal-plugin-rag-0.1.0.tgz --filter app
```

That command writes the dependency itself, as a path rather than a range — you do not hand-edit it:

```jsonc
// packages/app/package.json, after the install above
{
  "dependencies": {
    "@internal/plugin-rag": "file:internal-plugin-rag-0.1.0.tgz"
  }
}
```

The tarball is **self-contained**: the shared runtime `@rag/chat-core` is compiled into
`dist/vendor/chat-core/` at build time, so the host does not need this repository or any
registry entry for it. `pnpm run backstage:portability` proves that by packing the real tarball,
unpacking it outside the repository, and failing if anything it ships imports something it does
not carry. Its only external requirements are the peer dependencies a Backstage app already has
(`react`, `react-dom`, `react-router-dom`) and the `@backstage/*` and `@material-ui/*` packages
listed in `dependencies`.

If you later publish to an internal registry, a version range becomes correct — but only then, and
`"private": true` has to come off the package first.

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
# app-config.production.yaml - merge the shipped app-config.rag.example.yaml, then replace every
# non-routable placeholder with the reviewed destination value.
backend:
  auth:
    # Must stay false. Confirm the effective configuration, including any environment overrides.
    dangerouslyDisableDefaultAuthPolicy: false

proxy:
  reviveConsumedRequestBodies: true
  endpoints:
    '/rag':
      target: 'https://<rag-api>/prod' # the deployed RAG /query + /feedback API Gateway stage
      credentials: require
      allowedMethods: [POST]

rag:
# rag.apiBaseUrl is optional — omit it and the plugin asks discoveryApi (see below)
```

**Set `proxy.reviveConsumedRequestBodies: true`.** Both of this plugin's requests are POSTs with
JSON bodies, and that option defaults to `false`. On a host whose middleware has already consumed
the body, the proxied request arrives at API Gateway with an empty body — which presents as a
backend fault, not a configuration one. See
[Backstage's proxying docs](https://backstage.io/docs/plugins/proxying/#passing-post-request-body).

`rag.apiBaseUrl` is optional. When omitted, the plugin resolves Backstage's proxy base URL through
`discoveryApi.getBaseUrl('proxy')` and appends `/rag`; this stays correct when the frontend and
backend use different origins. Set it only for a differently named proxy endpoint or an explicit
absolute URL.

`app-config.rag.example.yaml` ships with the package and gives the same fail-closed configuration
with a non-routable target. It is a merge template, not an executable host configuration. The
destination host must load `@backstage/plugin-proxy-backend`; it must not set
`backend.auth.dangerouslyDisableDefaultAuthPolicy=true`; and the effective `/rag` proxy endpoint
must keep `credentials: require`. Backstage's proxy documentation defines `require` as accepting
only Backstage user or service credentials, and warns that the global dangerous auth override makes
per-endpoint credential settings ineffective.

The target RAG deployment needs two independently reviewed network settings:

- `allowedCidrs` contains only the actual public egress CIDR(s) of the Backstage backend, not each
  employee browser or a guessed range.
- `allowedOrigins` contains the exact public Backstage browser origin, for example
  `https://backstage.example.com`. The proxy may retain the browser `Origin` when it calls API
  Gateway; allowing that exact origin makes the Lambda's P1 origin admission deterministic while
  the API Gateway source-IP policy still prevents a browser from bypassing Backstage.

Do not add an API Gateway credential header to this generic proxy template. The RAG API's current
admission boundary is the reviewed source-IP resource policy, and a shared injected credential
would turn every signed-in Backstage user into an unrestricted upstream caller. A future API-level
identity design needs a separate ADR and a purpose-built backend plugin.

### 5. Validate the real host before trial access

After the reviewed deployment and host configuration are in place, capture command output and the
operator/date for all of the following. These are destination proofs, not claims made by this
repository:

1. Build the exact plugin tarball (`pnpm run backstage:install && pnpm run backstage:check` from
   `frontend/`), install that tarball or an approved internal-registry equivalent into the actual
   `packages/app`, and prove the `/rag` route and sidebar link render in the target Backstage
   version.
2. From a logged-out browser/session, request `/api/proxy/rag/query` and record a denial. From an
   authenticated employee session, submit a query and record the corresponding successful proxy
   request. Confirm the effective proxy config is `credentials: require`, not merely that a login
   page is visible.
3. From the Backstage backend, record its observed egress address and prove it is admitted by API
   Gateway. From a non-allowlisted network, prove direct API access is denied. Do not infer either
   result from a configured CIDR alone.
4. In the real page, exercise a grounded answer, an honest refusal, an unavailable/freshness pause
   response, citations, and both feedback verdicts. Preserve the trace IDs and anonymized evidence
   needed for the P6/P7 records.

### Why route through the Backstage proxy (the security win)

Routing `/query` and `/feedback` through Backstage's `proxy-backend` instead of calling the RAG API
directly from the browser changes two things called out in
[ADR-0009](../../../docs/adr/) (ADR-0009 says "no SSO/per-user auth for MVP" for the direct
`/query` REST + IP-allowlist path):

1. **Only Backstage's egress IP needs the RAG allowlist**, not every engineer's laptop/VPN IP. The
   allowlist (ADR-0009) stays small and centrally managed instead of growing with headcount.
2. **Backstage's own SSO/identity gates access only when its proxy endpoint is configured to require
   it.** A user who cannot sign in must not reach the proxy or RAG endpoint; prove this with logged-out
   and logged-in requests in the destination host before trial access. This is a *narrowing* of ADR-0009's accepted "no per-user
   auth" risk for this specific deployment leg, worth noting as its own ADR addendum if this plugin
   ships (per the architecture plan's "New ADR needed?" section). It does not add per-user
   audit/revocation *inside* the RAG backend itself (ADR-0009's underlying `/query` still has no such
   ACL) — the win is at the network/identity boundary, not inside the API.

## How config + `fetchApi` are wired

`src/hooks/useRagClient.ts` builds the `RagClient` used by every request:

```ts
const configApi = useApi(configApiRef);
const fetchApi = useApi(fetchApiRef);
const apiBaseUrl =
  configApi.getOptionalString('rag.apiBaseUrl') ??
  (async () => `${await discoveryApi.getBaseUrl('proxy')}/rag`);
return new RagClient({ apiBaseUrl, fetchImpl: (input, init) => fetchApi.fetch(input, init) });
```

- **Discovery-driven base URL:** `discoveryApiRef` → `getBaseUrl('proxy')`, overridable by
  `rag.apiBaseUrl`. A hardcoded `/api/proxy/rag` is only correct when the app and backend share an
  origin; where they do not, a root-relative path resolves against the app origin and 404s.
  `discoveryApi` is the documented way for a plugin to locate a backend. Because it is async,
  `RagClient` accepts a resolver as well as a string, so the hook stays synchronous.
- **Config-driven base URL (override):** `configApiRef` → `getOptionalString('rag.apiBaseUrl')`.
  When unset, the discovery-driven proxy URL above is used.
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

`@material-ui/core@4` (Backstage's own MUI version — `@backstage/core-components` declares MUI v4
and no `@mui/*` at all) only
declares a `react@"^16.8.0 || ^17.0.0"` peer, while the rest of this `frontend/` workspace runs
`react@^18.3.1`. A strict peer-dependency check at the workspace root rejects that combination
(`ERESOLVE`). Rather than loosen peer-dependency strictness for the whole workspace (which would
mask real conflicts for `@rag/chat-core`/`@rag/chat-ui`/`standalone`), this package is:

- **excluded from the workspace list** in `frontend/pnpm-workspace.yaml` (only
  `packages/rag-chat-core`, `packages/rag-chat-ui`, and `apps/*` are pnpm workspace members now), and
- **installed on its own**, with its own `node_modules` and `pnpm-lock.yaml`, via
  `pnpm install --frozen-lockfile` run from inside `packages/backstage-plugin-rag/`.
  `@rag/chat-core` is pulled in as `"file:../rag-chat-core"` (a local relative dependency, resolved
  as a symlink into the sibling package's already-built `dist/`), so it stays the single source of
  truth for the API contract without needing workspace hoisting.

**It is a `devDependency`, not a runtime one.** That distinction is the fix for a real defect: while
it sat in `dependencies`, the packed tarball advertised `file:../rag-chat-core` — a path that
exists only in this repository. Local typecheck and `pnpm pack --dry-run` both passed because the
sibling was always there, so nothing caught that a host installing the tarball alone would get
emitted JavaScript importing a package npm could not resolve. The build now compiles chat-core into
`dist/vendor/chat-core/` and rewrites the emitted specifiers to relative paths
(`scripts/vendor-chat-core.mjs`); source imports are untouched, so this changes packaging only.
`pnpm run backstage:portability` in the frontend workspace is the regression, and it runs in CI.

`@material-ui/core`/`@material-ui/icons`/`@material-ui/lab` v4 are widely run against React 18 in
practice despite the stale peer range (no React-18-specific API is used here), so
pnpm's default, which warns about the stale peer range instead of failing, is reasonable for *this package's own* install — it never
touches the frontend lockfile, so it cannot affect what `@rag/chat-core`, `@rag/chat-ui`, or `standalone`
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
  1. Scaffold or reuse a Backstage app (`pnpm dlx @backstage/create-app`).
  2. Add this package as a dependency of `packages/app` (path or registry, per your setup).
  3. Apply steps 2–4 above (route, sidebar item, proxy + config).
  4. `yarn start` (or your app's dev command) and open `/rag` — submit a query and confirm an
     answer/refusal/error renders, citations link out, metadata chips show, and both feedback paths
     reach the live `/feedback` endpoint.
