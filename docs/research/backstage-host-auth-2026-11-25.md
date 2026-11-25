# Company Backstage host: how sign-in works, and what it means for our plugins (2026-11-25)

The owner described the company Backstage app's authentication on 2026-11-25. The facts below come from the owner's
reading of that repo (its `origin/main` at `3ab7342d`, Backstage 1.51.0). This repo cannot see that code: treat them
as **owner-reported**. The owner will add more details. The Entra ID work for our API is a to-do (ticket 77, D-154).

## How sign-in works (owner-reported)

```mermaid
flowchart LR
    U["Employee"] -->|"opens Backstage"| FE["Frontend: built-in SignInPage, 1 provider (azure-auth-provider, microsoftAuthApiRef), auto sign-in"]
    FE -->|"redirects, no provider picker"| MS["Microsoft Entra ID"]
    MS -->|"profile with email"| BE["Backend: plugin-auth-backend + custom authModuleAzureProvider"]
    BE -->|"sign-in resolver: email local part"| ID["Backstage identity user:default/LOCALPART"]
    ID --> P["Permission backend: allow-all policy"]
    ID --> RAG["Our rag backend plugin: allow user principals, hash the entity ref into x-rag-user"]
```

**Frontend (`packages/app/src/App.tsx`).**
- Backstage's built-in `SignInPage` with 1 provider: `azure-auth-provider`, backed by `microsoftAuthApiRef`, with auto
  sign-in. It redirects straight to Microsoft; there is no provider picker.
- No other provider is wired into the sign-in page. Guest sign-in is not offered in the frontend.
- `/settings` lets users manage or reconnect the Microsoft provider (`ProviderSettingsItem`).
- 1 route, `/catalog-import`, is gated by `RequirePermission` with `catalogEntityCreatePermission`. No other route checks
  a permission.

**Backend (`packages/backend/src/`).**
- `index.ts` registers `@backstage/plugin-auth-backend` and 2 provider modules:
  - `authModuleAzureProvider`: a custom module in `plugins/auth.ts`, the Microsoft Entra ID OAuth provider;
  - `@backstage/plugin-auth-backend-module-guest-provider`: registered unconditionally. It disables itself outside
    development (Backstage docs: "This provider should only ever be enabled for `development`",
    https://backstage.io/docs/auth/guest/provider, read 2026-11-25).
- The sign-in resolver in `plugins/auth.ts` requires `profile.email`, takes the part before `@`, and sets the user
  entity ref `user:default/<local-part>` in the token's `sub` and `ent`. It does not check that a matching catalog User
  exists. Ownership features depend on catalog User names matching the email local part; the catalog's Users and
  Groups come from an external org-data location (`BACKSTAGE_ORG_DATA`), filled by the GitLab catalog filler module.
- Authorization: `@backstage/plugin-permission-backend` with `@backstage/plugin-permission-backend-module-allow-all-policy`.
  Every signed-in user may do every permissioned action; only the 1 frontend `RequirePermission` check restricts.
- `github-provider` is a dependency but is not registered (unused).

**Config (`app-config*.yaml`).**
- `auth.providers.microsoft.development` reads `clientId`, `clientSecret` and `tenantId` from environment variables.
- `auth.session.secret` is a literal string, the same in `app-config.yaml`, `app-config.production.yaml` and
  `app-config.branch.yaml` (committed to that repo).
- `app-config.production.yaml` sets `auth.environment: development`; there is no `production` provider block.
- `backend.auth.keys` is commented out (the 1.51 built-in auth service handles backend-to-backend calls).
- `backend.cors.origin` is `http://localhost:3000` in the base config (production not checked by the owner).

## What it means for our plugins (this repo)

Our backend plugin accepts only signed-in users (`httpAuth.credentials(req, { allow: ['user'] })`), reads the user's
entity ref (`userInfo.getUserInfo`) and sends its SHA-256 hash as `x-rag-user`
(`frontend/packages/backstage-plugin-rag-backend/src/router.ts`, about line 159). In mode `secret-header` a follow-up
session is bound to that user (D-122).

| Point | Effect on our plugins | Action |
|---|---|---|
| **Guest provider registered, and `auth.environment: development` in production** | The 1.51.0 source decides from `NODE_ENV`, not from `auth.environment` (see "Guest provider source check" below). So `auth.environment: development` alone does not turn guest sign-in on. It is on only if the host runs with `NODE_ENV=development` or sets `auth.providers.guest.dangerouslyAllowOutsideDevelopment: true`. A guest identity is a user principal: it could use our plugin, and all guests would share 1 `x-rag-user` | **To-do, high (owner, company host):** read the container's `NODE_ENV` and every config layer for an `auth.providers.guest` block or the flag; then send `POST /api/auth/guest/refresh` to the deployed host (status mapping below) |
| Allow-all permission policy | Any signed-in employee can use the RAG plugin. This matches our design (the corpus is employee-readable, AGENTS.md rule 7) | None |
| Sign-in does not check the catalog User | `x-rag-user` is the email local part even without a catalog entity; fine for correlation and session binding | None |
| Session secret literal in 3 config files | A company host issue (session cookie integrity), outside this repo | Tell the Backstage owner |
| `backend.cors.origin` localhost in the base config | Host issue; our plugin calls go through the backend | None for us |
| Entra ID already signs users in | An identity provider exists for the later API and MCP work (tickets 76, 77) | To-do (D-154) |

## Guest provider source check (2026-11-25)

Release 1.51.0 ships `@backstage/plugin-auth-backend-module-guest-provider` 0.2.19 (release manifest
https://versions.backstage.io/v1/releases/1.51.0/manifest.json, read 2026-11-25 by a research subagent). The provider
switches itself off unless `NODE_ENV` is `development` or the flag is `true`
(https://raw.githubusercontent.com/backstage/backstage/v1.51.0/plugins/auth-backend-module-guest-provider/src/authenticator.ts,
line 28, read and checked 2026-11-25):

```ts
return process.env.NODE_ENV !== 'development' && allowOutsideDev !== true;   // true means "disabled"
```

- `allowOutsideDev` is `auth.providers.guest.dangerouslyAllowOutsideDevelopment` (same file, line 26).
- The sign-in resolver repeats the same check (`src/resolvers.ts` at the same tag).
- The auth backend mounts a provider's routes only when `auth.providers.<id>` exists in config
  (`plugins/auth-backend/src/providers/router.ts` at the same tag). In the auth-backend files read, `auth.environment`
  is not read; the frontend passes it to its OAuth connectors (`packages/app-defaults/src/defaults/apis.ts`). The
  whole `auth-backend` and `auth-node` source was not searched `[VERIFY]`.

What the owner can test on the deployed host (from the route code; not run):

| Response to `POST /api/auth/guest/refresh` | Meaning |
|---|---|
| 200 with `backstageIdentity` (default `user:development/guest`) | Guest sign-in is ON: fix the host |
| An error with "cannot be used outside of a development environment" (status likely 403 `[VERIFY]`) | Registered, but off |
| 404 "No auth provider registered for 'guest'" | No `auth.providers.guest` block: not mounted |

Related: [backstage-entra-m2m-auth-2026-11-25.md](backstage-entra-m2m-auth-2026-11-25.md) (the shelved Entra token
proposal for our API).
