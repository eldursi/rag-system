# Ask the docs for Backstage

> **Start page for the company account: `DEPLOYER.md` (repo root).** This page is for the Backstage install of both plugins. `DEPLOYER.md` section 4 says when to use it.

This guide is for the person who installs "Ask the docs" in the company Backstage app.
"Ask the docs" lets people ask a question and get an answer with sources from the company documents.
The guide covers 2 private packages. Neither package is on a package registry, so you install each one from a tarball (a single `.tgz` file that holds the package).

| Package | Role | What it does |
|---|---|---|
| `@internal/plugin-rag` | frontend plugin | A floating "Ask the docs" widget on every page, and an optional full page. |
| `@internal/plugin-rag-backend` | backend plugin | Receives the question at `/api/rag`, checks the Backstage sign-in, and calls the RAG API. RAG means retrieval-augmented generation: the system finds the right passages first, then writes the answer from them. |

The browser never calls the RAG API itself.
The backend plugin forwards the question. It also sends a hashed user id (a scrambled id that hides the real name) in the `x-rag-user` header.
It never forwards `Origin`, `Cookie` or `Authorization`.
ADR-0019 says Backstage is the intended route to the API. It is not a barrier that the API enforces.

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
  # Optional. Milliseconds to wait for the RAG API. Default 35000.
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

You can deploy the RAG API with `apiProtection: secret-header` (ADR-0020, D-95). In this mode the API refuses
a request that lacks the header `x-rag-proxy-secret`. It answers 403 `request/forbidden`. Do these 2 steps:

1. In AWS, set the secret. `RagRetrievalStack` creates it, and its logical ID contains `ProxySecret`.
   You can keep the random value that CDK generated. Or you can set your own value through a file.
   Never pass the value as a command argument: `aws secretsmanager put-secret-value --secret-id <secret ARN> --secret-string file://<file>`.
   `docs/RUNBOOK.md` ("API protection secret") has the command that reads the secret ARN.
   Do not print the generated value on screen. Give Backstage the same secret through its
   environment: let your deployment system read it from Secrets Manager and set `RAG_PROXY_SECRET`
   (for example a CI job that pipes `aws secretsmanager get-secret-value --secret-id <secret ARN> --query SecretString --output text`
   straight into the Backstage secret store, never into a terminal or a log).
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

The question comes from `sample-corpus/runbooks/deployment-and-rollback.md`.
A source can be connected but not hold that page. Then you get a refusal, "Couldn't find a grounded answer", instead.
That result still proves the route works, because sign-in, the backend plugin and the API all answered.
If no source is connected, the API fails every question with a 502 error.
See "What a no-source deploy gives you" in `docs/deploy-to-a-new-aws-account.md`.
Connect a source before this test.

## 6. Troubleshooting

| What you see | Cause | Fix |
|---|---|---|
| 401 or 403, "Access refused" | No Backstage user sign-in, or a service-only credential. | Sign in as a user. Check the backend auth setup. |
| 502, "Backstage could not reach Ask the docs" | The backend cannot reach the API, or the API sent a body that is not JSON. | Check `rag.apiBaseUrl` (including `/prod`) and the network path from the backend. |
| 504, "Ask the docs did not answer in time" | No answer within `rag.timeoutMs`. | Try again. Raise `rag.timeoutMs` only if it repeats. |
| 429, "Daily limit reached" | The daily cost cap is reached, or the RAG owner engaged the cost kill switch. | Wait for the next UTC day, or ask the RAG owner. |
| 503, "Answering is paused" | The RAG owner paused answering (urgent withdrawal). | Ask the RAG owner. The message names the cause. |
| Backend fails to start, names `rag.apiProtection.mode` | The mode is not `none`. | Remove the key or set `mode: none`. |
| 403, "Access refused", API kind `request/forbidden` | The API runs in secret-header mode and the backend sent no secret or a different one. | Set `rag.proxySecret` to the current `ProxySecret` value. |
