> **Archived 2026-11-18.** Historical record; it describes the system as it was on 2026-07-29. Current facts: AGENTS.md, docs/decision-log.md, docs/system/.

# Implementation plan: dual-deployment chat frontend (Backstage plugin + standalone app)

**Status:** ✅ BUILT + hosted (2026-07-29). `frontend/` ships `@rag/chat-core` + `@rag/chat-ui` +
`apps/standalone` (hosted on CloudFront, browser-verified) + `@internal/plugin-rag` (Backstage; not
yet verified in a real host).

**Updated 2026-09-23 - the Backstage leg changed after this plan was written.** Its package could
not have been installed by any host: it depended on a sibling through `file:`, which exists only in
this repository, so the published tarball was unusable (D-30). The shared runtime is now compiled
into `dist/vendor/chat-core/` and a portability check packs the real tarball, unpacks it outside the
repo and fails if anything it ships imports something it does not carry. The plugin also no longer
hardcodes `/api/proxy/rag`; it resolves the proxy through `discoveryApi`, which stays correct when
the app and backend are served from different origins. `rag.apiBaseUrl` is now optional, and the
host must set `proxy.reviveConsumedRequestBodies: true` or both POST bodies can arrive empty. Supersedes the standalone-only `shadcn-query-console-plan.md` (that plan
became the "standalone UI" leg here). Features-today #2. The design below is retained as the record.
**Scope:** IN - a reusable chat/query frontend that connects to the RAG backend (`/query` + `/feedback`)
and ships as BOTH a **Backstage plugin** and a **standalone web app**, with a built-in **"report a
problem"** control. OUT - token streaming (API Gateway REST can't stream), multi-turn ([[S1]]), any
backend/API change (the frontend is a pure consumer of the existing REST contract + response v2).
**Depends on / touches:** the deployed `/query` (response v2: `lane`/`latencyMs`/`traceId`/`degraded`/
`contextUsagePercent`/`citations[]`/`refused`/`answer`) and `/feedback` (`{traceId,verdict,comment}`).
No backend change.
**New ADR needed?** **Yes, small** - (a) a React/Vite frontend + a new **frontend workspace** (this is
NOT the backend monorepo D-05 rejected - it's a separate frontend package tree); (b) in Backstage,
calls route through a Backstage **backend proxy**, which means Backstage's SSO gates users - a *narrowing*
of ADR-0009's "no per-user auth" for that deployment (worth an ADR note, it's a security improvement).

## The core idea: headless core + host-specific UI
Backstage is **Material-UI**-themed; the standalone app wants **shadcn/AI Elements** (per the UI
research). Forcing one styled component into both causes theme clashes. So split **logic from
presentation**:

```
frontend/                         (new npm/pnpm workspace - separate from the CDK backend)
├─ packages/
│  ├─ rag-chat-core/              @rag/chat-core - framework-agnostic TS
│  │     • RagClient: query(), submitFeedback()  (fetch only)
│  │     • response-v2 + feedback TYPES (the ONE place the API contract lives)
│  │     • React hooks: useRagQuery(), useRagFeedback()   (optional, React-only entry)
│  │     • zero host deps, zero styling
│  ├─ rag-chat-ui/                @rag/chat-ui - React, shadcn + Vercel AI Elements
│  │     • <RagChat apiBaseUrl fetchImpl?/> : query box, answer, InlineCitation/Sources,
│  │       refusal Marker, freshness/context badges, and the FEEDBACK/REPORT control
│  └─ backstage-plugin-rag/       @internal/plugin-rag - Backstage FRONTEND plugin
│        • a routable page (sidebar) + optional catalog entity card
│        • Backstage-native (MUI) rendering on chat-core (NOT shadcn - avoids MUI/Tailwind clash)
│        • reads rag.apiBaseUrl from Backstage config; calls via the proxy (below)
└─ apps/
   └─ standalone/                 Vite React app mounting <RagChat>, static export
```
Both UIs consume the **same `@rag/chat-core`** - one API client, one set of types, one feedback path.
A change to the response shape updates one package.

## Deployment legs

### A. Standalone app
Vite React SPA mounting `<RagChat>` → **static export to S3 + CloudFront + OAC** (+ a CloudFront
Function for SPA routing), eu-west-1, in the existing CDK (a lean `RagWebStack`). No server.
- **Network/auth:** browser → RAG `/query` directly; the office/VPN IP must be in the RAG allowlist
  (ADR-0009), exactly like today's console. Keep it behind the allowlist.

### B. Backstage plugin
A Backstage **frontend plugin** (the correct integration unit - it gets routing, config, and the
plugin API; a bare component would not). Two parts:
1. **Frontend plugin** (`@internal/plugin-rag`): a routable extension = a "RAG / Ask the docs" page in
   the Backstage sidebar (and optionally an **entity card** so a catalog component page can show
   relevant docs). Renders the chat with Backstage MUI components on `@rag/chat-core`.
2. **Backend proxy** (the recommended path): route `/query` + `/feedback` through Backstage's built-in
   **`proxy-backend`** (config in `app-config.yaml`) or a tiny custom backend plugin. Why:
   - Only **Backstage's egress IP** needs the RAG allowlist - not every user's browser IP.
   - **Backstage's own SSO/identity gates users** → per-user access control the standalone leg lacks
     (this is where Backstage *adds* the auth ADR-0009 defers - note it in the ADR).
   - The RAG endpoint stays private to Backstage.
   ```yaml
   # app-config.yaml (Backstage)
   proxy: { endpoints: { '/rag': { target: 'https://<rag-api>/prod', headers: {} } } }
   rag: { apiBaseUrl: '/api/proxy/rag' } // superseded: now optional, resolved via discoveryApi (D-30)
   ```

## The "report a problem" feature (features-today #1) - lives in the shared component
`@rag/chat-core` exposes `submitFeedback(traceId, verdict, comment)`. Both UIs render, under each
answer, a small control: **👍 / 👎 Report a problem**. A down-vote / "report" reveals a short reason
textarea; submit → `POST /feedback {traceId, verdict:'down', comment}` → a "Thanks, reported"
confirmation. Because it's in `chat-core`/`chat-ui`, it works identically in Backstage and standalone.
(The backend is already live + smoke-covered; only the UI control is new.)

## Answer-view contract (shared, maps to response v2)
query box → answer (buffered Markdown) → inline citations `[1][2]` → source cards {title, sourceUri,
snippet, freshness `modifiedAt`} → footer badges (lane · contextUsagePercent · latencyMs · traceId) →
**feedback/report control**. Refusal/`degraded` render as a visually distinct non-answer surface (never
a normal answer bubble) so ADR-0008 honesty shows in the UI.

## Build slices
1. `@rag/chat-core`: RagClient (query/feedback) + response-v2/feedback types + `useRagQuery`/`useRagFeedback` hooks; unit-tested against a fake fetch. No UI.
2. `@rag/chat-ui`: `<RagChat>` on chat-core (shadcn + AI Elements), incl. the feedback/report control; a11y (aria-live answer, keyboard citations, dark mode).
3. Standalone app + `RagWebStack` (S3+CloudFront+OAC); extend `npm run smoke` to load the SPA.
4. Backstage frontend plugin (MUI, on chat-core) + proxy config; scaffolded with `@backstage/cli`.
5. Wire the report control end-to-end in both; verify against the live `/feedback`.

## Open questions
- Frontend workspace **in this repo (`frontend/`)** vs a separate repo. Recommend in-repo first (cohesion), extractable later.
- Backstage plugin distribution: internal npm registry vs vendored into the Backstage monorepo.
- Whether the standalone leg also gets SSO later ([[S2]]) or stays IP-allowlist-only.
