# Backstage host brief (owner, 2026-11-18)

Facts about the company Backstage app that the RAG chat UI must fit. Source: the owner, 2026-11-18.
It resolves the needs-info on ticket 19 and shapes the UI work (tickets 19 and 53, D-90..D-93).

## The host app
- Self-hosted Backstage, monorepo with Yarn workspaces: `packages/app` (React 18, Material UI v4
  `@material-ui/core`, React Router 6; some newer pages use `@backstage/ui`), `packages/backend`
  (the NEW backend system: `createBackend()` / `backend.add(...)`), `plugins/*` (internal plugins
  named `@internal/plugin-*`; today `cost-explorer` and `security-dashboard`).
- Frontend uses the OLD/classic frontend system: `@backstage/app-defaults`, `@backstage/core-app-api`
  (`createApp`, `AppRouter`, `FlatRoutes`). Not `createFrontendPlugin`/`createFrontendModule`.
- Auth: Microsoft (Azure AD) SSO as primary sign-in, plus a guest provider. GitLab integration.
  Catalog, scaffolder, techdocs, search (Postgres), kubernetes, notifications (incl. Slack),
  signals, ADR and tech-radar plugins installed.

## How the frontend is wired
`packages/app/src/App.tsx`: `createApp({ apis, components: { SignInPage: ... azure-auth-provider ... },
bindRoutes })`; routes in `<FlatRoutes>`; `app.createRoot(<> <AlertDisplay/> <OAuthRequestDialog/>
<SignalsDisplay/> <AppRouter><Root>{routes}</Root></AppRouter> </>)`. `SignalsDisplay` is the
pattern for a global, always-mounted component outside the route tree.
`packages/app/src/components/Root/index.tsx`: `SidebarPage > Sidebar > SidebarGroup/SidebarItem`,
`SidebarSpace`, `NotificationsSidebarItem`, `SidebarSettings`.

## Internal plugin convention (`plugins/cost-explorer`)
Package `@internal/plugin-cost-explorer`, `"backstage": { "role": "frontend-plugin" }`. Classic API:
`createRouteRef({ id })`, `createPlugin({ id, routes })`, `plugin.provide(createRoutableExtension({
name, component: () => import(...), mountPoint }))`, `index.ts` re-exports. Imported into `App.tsx`
as a `<Route>` and into `Root` as a `SidebarItem`. Backend plugins and modules are added in
`packages/backend/src/index.ts` with `backend.add(import('...'))` (new backend system).

## Owner recommendation (adopted)
Build an internal frontend plugin under `/plugins/chat-assistant` (option 2 of the brief) whose
primary export is a non-routable `ChatAssistantWidget` (floating button + panel) mounted globally
in `App.tsx` outside the route tree (sibling of `SignalsDisplay`, inside `AppRouter` so it can read
the route); optionally a routable page later. The backend side is a new backend plugin or module in
`packages/backend/src/index.ts`; the widget calls it through `discoveryApi`/`fetchApi`
(`{backendBaseUrl}/api/<plugin-id>/...`) so it goes through the same Backstage auth (Microsoft SSO
identity token) as every other backend plugin. It must not be an anonymous route.

## Reference links
- https://backstage.io/docs/plugins/plugin-development/ · https://backstage.io/docs/plugins/create-a-plugin/
- https://backstage.io/docs/golden-path/plugins/ · https://backstage.io/docs/frontend-system/architecture/routes
- https://github.com/backstage/community-plugins/blob/master/workspaces/mcp-chat/plugins/mcp-chat/README.md
- https://github.com/backstage/backstage/blob/master/plugins/mcp-actions-backend/README.md
- https://github.com/awslabs/backstage-plugins-for-aws/blob/main/plugins/genai/README.md
- https://github.com/0GiS0/backstage-github-copilot-sdk-demo/blob/main/README.md
- https://roadie.io/backstage/plugins/ai-assistant-rag-ai/
- https://docs.redhat.com/en/documentation/red_hat_developer_hub/1.10/html/interacting_with_red_hat_developer_lightspeed_for_red_hat_developer_hub/chat-assistance-with_interacting-with-developer-lightspeed-for-rhdh
