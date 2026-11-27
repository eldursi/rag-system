# Ask the docs for Backstage

> **Start page for the company account: `DEPLOYER.md` (repo root).** This page is for the Backstage install of both plugins. `DEPLOYER.md` section 4 says when to use it.

This guide is for the person who installs "Ask the docs" in the company Backstage app.
"Ask the docs" lets people ask a question and get an answer with sources from the company documents.
The guide covers 2 private packages. Neither package is on a package registry. There are 2 ways to install them:

- **From 2 tarballs** (sections 1 and 2). A tarball is a single `.tgz` file that holds the package.
- **By copying the source into the Backstage repository** (section 2b). Backstage keeps plugins in the host repository by convention.

| Package | Role | What it does |
|---|---|---|
| `@internal/plugin-rag` | frontend plugin | A floating "Ask the docs" widget on every page, and an optional full page. |
| `@internal/plugin-rag-backend` | backend plugin | Receives the question at `/api/rag`, checks the Backstage sign-in, and calls the RAG API. RAG means retrieval-augmented generation: the system finds the right passages first, then writes the answer from them. |

The browser never calls the RAG API itself.
The backend plugin forwards the question. It also sends a hashed user id (a scrambled id that hides the real name) in the `x-rag-user` header.
On `/query` it also forwards the `x-rag-session-id` header. That header keeps a follow-up question in the same conversation. The plugin never logs it.
It never forwards `Origin`, `Cookie` or `Authorization`.
ADR-0019 says Backstage is the intended route to the API. It is not a barrier that the API enforces.

> **Compatibility.** Read these values from `package.json` of this package.
>
> - Backstage packages: `@backstage/core-components` `^0.18.10` and `@backstage/core-plugin-api` `^1.12.6`.
> - Legacy frontend system only. The plugin has no `createFrontendPlugin` entry, so a host on the new frontend system cannot use the install steps below.
> - React: 18 (the peer range is `^18.0.0`; the code uses `useId`, which React 17 lacks). The tests run on React 18.3.

## 1. Build the 2 tarballs

Run these steps in the RAG repository, in the `frontend/` folder.

1. `pnpm install --frozen-lockfile`
2. `pnpm run backstage:install` (it builds chat-core and chat-ui first)
3. `pnpm run backstage:check`
4. `cd packages/backstage-plugin-rag && pnpm pack`
5. `cd ../backstage-plugin-rag-backend && pnpm pack`

Step 3 runs the type check, the tests and a pack check for both packages. Then it runs the portability check, which proves the packages work outside this repository.
Steps 4 and 5 write `internal-plugin-rag-0.1.0.tgz` and `internal-plugin-rag-backend-0.1.0.tgz`.
Each tarball holds everything it needs. The Backstage repository (the host) needs no other repository.

## 2. Add the packages to the Backstage repository

1. Copy both `.tgz` files into the Backstage repository, for example into a `vendor/` folder.
2. `yarn --cwd packages/app add ../../vendor/internal-plugin-rag-0.1.0.tgz`
3. `yarn --cwd packages/backend add ../../vendor/internal-plugin-rag-backend-0.1.0.tgz`

Yarn writes the `file:` dependency into each `package.json` for you.
Do not type a version range for these packages. They are private, so an install from a registry fails with a 404 error.

## 2b. Or copy the source into the Backstage repository

Use this way when the company wants the plugin source in its Backstage repository. Skip sections 1 and 2.
Sections 3 to 6 then apply unchanged.

1. Create 4 folders under `plugins/` in the Backstage repository. Copy into each one the `src/` folder and
   the `package.json` of 1 package from `frontend/packages/` in this repository:

   | From `frontend/packages/` | To the Backstage repository | Package name |
   |---|---|---|
   | `backstage-plugin-rag` | `plugins/rag` | `@internal/plugin-rag` (unchanged) |
   | `backstage-plugin-rag-backend` | `plugins/rag-backend` | `@internal/plugin-rag-backend` (unchanged) |
   | `rag-chat-core` | `plugins/rag-chat-core` | `@internal/rag-chat-core` (was `@rag/chat-core`) |
   | `rag-chat-ui` | `plugins/rag-chat-ui` | `@internal/rag-chat-ui` (was `@rag/chat-ui`) |

   Also copy `config.d.ts` of both plugins and `app-config.rag.example.yaml` of the frontend plugin.
   Do not copy `scripts/`, `dist/`, `node_modules/`, `pnpm-lock.yaml` or `pnpm-workspace.yaml`. The script
   `scripts/vendor-shared.mjs` exists only to make the tarballs self-contained.
   The `test/` folders use Vitest. Copy them only if the host runs Vitest.
2. Rename the `@rag/*` scope to the company scope. Use `@internal/*` unless the company uses another scope.
   Change the `name` in the 2 shared `package.json` files, and change every import in the 4 folders:
   - `@rag/chat-core` becomes `@internal/rag-chat-core` (and `@rag/chat-core/react` becomes `@internal/rag-chat-core/react`).
   - `@rag/chat-ui` becomes `@internal/rag-chat-ui`.

   Worked when: `grep -rn "@rag/" plugins/rag plugins/rag-backend plugins/rag-chat-core plugins/rag-chat-ui` prints nothing.
3. Match the Backstage versions. The plugins declare the Backstage 1.51.0 release versions as the lowest allowed
   version: `@backstage/core-components` `^0.18.10`, `@backstage/core-plugin-api` `^1.12.6` and
   `@backstage/backend-plugin-api` `^1.9.1`. A host on 1.51.0 or later reuses its own copy. Do not raise them past the host.
4. Fix the dependencies. In `plugins/rag/package.json`, move the 2 shared packages from `devDependencies` to
   `dependencies`, under their new names. Use the version form that the host uses for its own packages (in
   Yarn 3 or later, `workspace:^`). Do the same for the chat-core dependency in `plugins/rag-chat-ui/package.json`.
   Replace each package's `scripts` with the scripts of the host's other plugins (usually `backstage-cli package
   build`, `lint` and `test`). Point `main`, `types` and each `exports` entry at the `src/` files, as the host's
   other plugins do [VERIFY in the host]. Keep the 2 extra entry points: `./react` in chat-core (`src/react.ts`)
   and `./styles.css` in chat-ui (`src/styles.css`).
5. Fix the relative imports if the host's bundler needs it. The 3 frontend packages import their own files
   with a `.js` suffix, for example `from './plugin.js'`, because this repository compiles them as Node ES
   modules. The backend plugin has no suffix. If the host's build fails with `Can't resolve './plugin.js'`,
   remove the `.js` suffix from each relative import in those 3 packages, for example `from './plugin'`.
   Do not change package imports.
6. Add the plugins to the host apps: `"@internal/plugin-rag": "workspace:^"` in `packages/app/package.json`,
   and `"@internal/plugin-rag-backend": "workspace:^"` in `packages/backend/package.json`. Run `yarn install`.
7. Run the host's checks, for example `yarn tsc` and `yarn test`. Worked when: both pass. Then continue with section 3.

The copy is a snapshot. A later change in this repository must be copied again by hand, with steps 2 and 4.

## 3. Edit the host files

### `packages/app/src/App.tsx`

Add the import:

```tsx
import { RagChatWidget, RagPage } from '@internal/plugin-rag';
```

Mount the widget in `app.createRoot(...)`, right after `<SignalsDisplay />`:

```tsx
<SignalsDisplay />
<RagChatWidget />
```

You can also add a full page. To do this, add a route inside `<FlatRoutes>`:

```tsx
<Route path="/ask-docs" element={<RagPage />} />
```

### `packages/app/src/components/Root/index.tsx` (optional)

Add a sidebar item. The value `to="ask-docs"` must match the route path above.

```tsx
import ChatIcon from '@material-ui/icons/Chat';

<SidebarItem icon={ChatIcon} to="ask-docs" text="Ask the docs" />
```

### `packages/backend/src/index.ts`

```ts
backend.add(import('@internal/plugin-rag-backend'));
```

### `app-config.yaml`

```yaml
rag:
  # The QueryApiEndpoint output of RagRetrievalStack, with the /prod stage.
  apiBaseUrl: https://<api-id>.execute-api.eu-west-1.amazonaws.com/prod
  # Optional. Milliseconds to wait for the RAG API. Default 35000 (`DEFAULT_TIMEOUT_MS` in src/router.ts).
  # timeoutMs: 35000
  # Optional. rag.apiProtection is the plugin's own setting and has only `none`. Any other
  # value stops the backend at start. For the API's secret-header mode, set rag.proxySecret only.
  # apiProtection:
  #   mode: none
  # Only when the API runs in secret-header mode (see below). A Backstage secret.
  # proxySecret: ${RAG_PROXY_SECRET}
```

The backend reads `rag.apiBaseUrl`. The browser never sees it.

### The API's secret-header mode (optional)

You can deploy the RAG API with `apiProtection: secret-header` (ADR-0020). In this mode the API refuses
a request that lacks the header `x-rag-proxy-secret`. It answers 403 `request/forbidden`. Do these 2 steps:

1. In AWS, set the secret. `RagRetrievalStack` creates it, and its logical ID contains `ProxySecret`.
   You can keep the random value that CDK generated. Or you can set your own value through a file.
   Never pass the value as a command argument: `aws secretsmanager put-secret-value --secret-id <secret ARN> --secret-string file://<file>`.
   `docs/RUNBOOK.md` ("API protection secret") has the command that reads the secret ARN.
   Do not print the generated value on screen. Give Backstage the same secret through its
   environment. Let your deployment system read it from Secrets Manager and set `RAG_PROXY_SECRET`.
   For example, use a CI job that pipes `aws secretsmanager get-secret-value --secret-id <secret ARN> --query SecretString --output text`
   straight into the Backstage secret store, never into a terminal or a log.
   The file must hold only the value, with no newline at the end. Delete the file afterwards.
2. In Backstage, give the backend the same value as `rag.proxySecret`. Read it from the environment
   (`proxySecret: ${RAG_PROXY_SECRET}`). `config.d.ts` marks it `visibility: secret`. The plugin then
   sends the header on every call. Never commit the value.

The query Lambda (the AWS function that answers questions) reads the secret once each time it starts from cold.
So a running (warm) Lambda keeps the old value after you change the secret.
Expect 403 errors until both sides hold the same value.
AWS states no maximum life for a warm Lambda [VERIFY]. So plan a change of the secret as a short outage of the chat.

With mode `none`, the API has no key or token to store, so there are no production secrets.
Keep `backend.auth.dangerouslyDisableDefaultAuthPolicy` at `false`.
The file `app-config.rag.example.yaml` in the frontend tarball shows the same keys.

## 4. Fallback: the Backstage proxy

Use this only if you cannot add the backend plugin.
Set `rag.transport: proxy` in `app-config.yaml`. The widget then calls `/api/proxy/rag`.
Add the proxy block from `app-config.rag.example.yaml`. It is an endpoint `/rag` with
`credentials: require`, `allowedMethods: [POST]` and `proxy.reviveConsumedRequestBodies: true`.
If the API runs in secret-header mode, also give that endpoint `headers: { x-rag-proxy-secret: ${RAG_PROXY_SECRET} }`.

## 5. Smoke test

Do this test in the real Backstage, after you sign in.

1. Open any page. Select the "Ask the docs" button at the bottom right.
2. Ask: `How do I roll back a deployment?`
3. Expect an answer with at least 1 numbered citation (a link to a source), and an index line "Index updated ...".

4. Ask a follow-up in the same panel: `And who approves it?` Expect a second answer below the first, and a
   "New conversation" button.

The question comes from `sample-corpus/runbooks/deployment-and-rollback.md`.
A source can be connected but not hold that page. Then you get a refusal, "Couldn't find a grounded answer", instead.
That result still proves the route works, because sign-in, the backend plugin and the API all answered.
If no source is connected, the API fails every question with a 502 error.
See "What a no-source deploy gives you" in `docs/deploy-dev-from-a-laptop.md`.
Connect a source before this test.

## 6. Troubleshooting

| What you see | Cause | Fix |
|---|---|---|
| 401 or 403, "Access refused" | No Backstage user sign-in, or a service-only credential. | Sign in as a user. Check the backend auth setup. |
| 502, "Backstage could not reach Ask the docs" | The backend cannot reach the API, or the API sent a body that is not JSON. | Check `rag.apiBaseUrl` (including `/prod`) and the network path from the backend. |
| 504, "Ask the docs did not answer in time" | No answer within `rag.timeoutMs`. | Try again. Raise `rag.timeoutMs` only if it repeats. |
| 429, "Daily limit reached" | The daily cost cap is reached. | Wait for the next UTC day, or ask the RAG owner. |
| 429, "Service paused" | The RAG owner, or the budget breaker at 100 % of the monthly budget, engaged the cost kill switch. It stays on until an operator resets it. | Ask the RAG owner. |
| 429 with `Retry-After: 5`, title "Ask the docs is busy", then "You already have a question in progress", "You asked many questions in a short time" or "Ask the docs is busy. Try again in a few seconds." (kind `request/rate-limited`) | The backend plugin limits `/query`: 1 question in flight per user, 10 per minute per user (burst 5), 18 in flight in total. The counts live in memory in each backend process, so with R replicas a user can have R questions in flight. | Wait 5 seconds and ask again. `/feedback` is not limited. |
| 503 with `Retry-After: 5`, title "Ask the docs is busy" (kind `request/rate-limited`) | The API Gateway answered twice with its own 500 for a throttled query Lambda (all 20 instances busy). The backend plugin retried once after 1 to 2 s. | Wait 5 seconds and ask again. If it repeats, tell the RAG owner: the `QueryApiQueryFnThrottlesAlarm` shows it. |
| 503, "Answering is paused" | The RAG owner paused answering (urgent withdrawal). | Ask the RAG owner. The message names the cause. |
| Backend fails to start, names `rag.apiProtection.mode` | The mode is not `none`. | Remove the key or set `mode: none`. |
| An error on a follow-up after a long pause | On the RetrieveAndGenerate rollback path, Bedrock no longer knows the conversation and its error did not name the session (`docs/RUNBOOK.md` "Known limits"). | Select "New conversation" and ask again. Report it to the RAG owner. |
| 403, "Access refused", API kind `request/forbidden` | The API runs in secret-header mode and the backend sent no secret or a different one. | Set `rag.proxySecret` to the current `ProxySecret` value. |
