# Languages and dependencies

This page lists packages and the 2 primary implementation languages. It also says why we use them and the rule
for a new dependency. For the path a question takes through the code, read the [code tour](code-tour.md).

Check the lock files before changing a package. Follow the owner approval rule for a new dependency.

## 2 languages

| Language | Where | Runtime |
|---|---|---|
| TypeScript | The query Lambda (`src/`), the CDK stacks (`infra/`), the scripts (`scripts/`), the chat UIs and the 2 Backstage plugins (`frontend/`) | Node.js 24 (`engines` in `package.json`; `Runtime.NODEJS_24_X` in `infra/constructs/query-api-construct.ts`) |
| Python | The 2 exporter Lambdas that copy GitLab and Confluence pages into S3 (`ingestion/`), and the offline evaluation suite (`eval/`) | Python 3.14 (`.python-version`; `Runtime.PYTHON_3_14` in `infra/constructs/python-export-lambda.ts`) |

### Why these 2 languages

| Language | Reason | Proof |
|---|---|---|
| TypeScript | **Typed contracts.** The API reply, the errors and the interfaces are TypeScript types. An error is a value of a closed union (AGENTS.md rule 4), so the compiler finds every place that must handle a new error kind. | `src/core/errors/errors.ts`; `statusForError` ends with `assertNever` (`src/modules/serving/handler.ts`) |
| TypeScript | **1 env contract.** The infrastructure and the Lambda share 1 language, so both read 1 file. CDK writes the variables and the Lambda reads them. | `contracts/query-lambda-env.contract.json`; `queryLambdaEnvironment`; `readConfig` |
| TypeScript | **Layering is enforced.** A lint rule blocks AWS SDK imports in `src/core` and `src/modules`. An architecture test blocks the modules from importing implementations (AGENTS.md rule 3). Both checks need the code and the rule in 1 language. | `no-restricted-imports` in `eslint.config.mjs`; `tests/architecture/no-aws-in-core.architecture.test.ts` |
| TypeScript | **CDK is TypeScript first.** Other languages reach CDK through a translation layer (jsii). The CDK tests synthesize the stacks in the same run as the Lambda tests. | `tests/architecture/` |
| TypeScript | **Backstage plugins are TypeScript.** Backstage is a TypeScript and React platform. | `frontend/packages/backstage-plugin-rag*` |
| Python | **No packaging step.** The exporters only read web APIs and write to S3 and DynamoDB. They use only the standard library (`urllib` for HTTP) and `boto3`, which the Lambda runtime includes. The source is zipped as it is, with no pip and no Docker. | `Code.fromAsset` in `infra/constructs/python-export-lambda.ts`; `ingestion/requirements.txt` |
| Python | **Only standard imports.** `ingestion/` imports only standard-library modules, the repo's own packages and `boto3`. `boto3` is imported lazily, so the unit tests run without it. | `ingestion/common/handler.py` |

### The cost of 2 languages

| Cost | What handles it |
|---|---|
| 2 toolchains: Node.js with pnpm, and Python | `./scripts/toolchain-check.sh` checks both and prints the fix for each failure. It reads `.nvmrc`, `packageManager` in `package.json`, `.python-version` and `requirements-docs.txt`. |
| 2 test runners: vitest for TypeScript, `unittest` for Python | The green checkpoint in `AGENTS.md` runs both, 1 at a time. |
| 1 contract crosses the language line: the source record | The Python engine writes it and the TypeScript freshness check reads it. `contracts/source-record.contract.json` pins it for both sides. |

### The rule for a new dependency

AGENTS.md rule 11 (ADR-0014): a library or framework earns its place when it removes more code than it
adds. No framework is banned by name. A new dependency needs the owner's approval.

## Install roots

Every package this repo declares, why it is here, and what the lock files resolve.
Grounded in: `package.json`, `pnpm-lock.yaml`, `frontend/package.json`,
`frontend/pnpm-lock.yaml`, `frontend/packages/*/package.json`,
`frontend/packages/backstage-plugin-rag/pnpm-lock.yaml`,
`frontend/packages/backstage-plugin-rag-backend/pnpm-lock.yaml`, `frontend/apps/standalone/package.json`,
`requirements-docs.txt`, `ingestion/requirements.txt`, `tsconfig.json`, `vitest.config.ts`,
`eslint.config.mjs`, `cdk.json`, `mkdocs.yml`, `.gitlab-ci.yml`.

The repo has **4 independent pnpm install roots**. Each has its own manifest, lock file and
`pnpm install --frozen-lockfile` run:

```mermaid
flowchart TD
  P["pnpm: 4 install roots"] --> R["package.json<br/>backend src/ and CDK infra/"]
  P --> F["frontend/package.json<br/>chat-core, chat-ui, apps/standalone"]
  P --> K["2 Backstage plugins<br/>each with its own lock file"]
  K --> BF["backstage-plugin-rag<br/>frontend plugin"]
  K --> BB["backstage-plugin-rag-backend<br/>backend plugin"]
```

| Manifest | Lockfile | What it builds |
|---|---|---|
| `package.json` | `pnpm-lock.yaml` | Backend (`src/`) + CDK infra (`infra/`) |
| `frontend/package.json` + `frontend/pnpm-workspace.yaml` | `frontend/pnpm-lock.yaml` | `@rag/chat-core`, `@rag/chat-ui`, `apps/standalone` |
| `frontend/packages/backstage-plugin-rag/package.json` | its own `pnpm-lock.yaml` | Backstage frontend plugin (**not** in the frontend workspace list) |
| `frontend/packages/backstage-plugin-rag-backend/package.json` | its own `pnpm-lock.yaml` | Backstage backend plugin (**not** in the frontend workspace list) |

`pnpm run backstage:install` installs the 2 plugins.

The repo also has **2 Python requirements files**. They are **pip inputs, not pnpm roots**:

- No `pnpm install` reads them.
- Neither has a lock file. Both pin by `==` in the requirements file itself.

| Requirements file | Lockfile | Installed by | What it serves |
|---|---|---|---|
| `requirements-docs.txt` | none (pip) | `pip install -r` | The MkDocs docs site (`mkdocs`, `mkdocs-material`, `pymdown-extensions`) |
| `ingestion/requirements.txt` | none (pip) | `pip install -r` | Local parity only for the Python ingestion Lambdas (`boto3==1.44.5`); the deployed Lambdas ship no third-party packages and use the runtime's own `boto3` |

---

## Toolchain

| Concern | Choice | Declared in |
|---|---|---|
| Package manager | pnpm, pinned by `packageManager` (`pnpm install --frozen-lockfile` in CI) | `package.json`, `.gitlab-ci.yml`, `pnpm-lock.yaml` |
| Node (CI) | `node:24` image | `.gitlab-ci.yml` |
| Node (frontend floor) | `engines.node >= 24` | `frontend/package.json` |
| Node (Lambda runtime) | `Runtime.NODEJS_24_X` | `infra/constructs/query-api-construct.ts`, `cost-control-construct.ts`, `evaluation-schedule-construct.ts`, `feedback-notify-construct.ts` |
| Python (Lambda runtime) | `Runtime.PYTHON_3_14` | `infra/constructs/python-export-lambda.ts` |
| TypeScript | `^6.0.3` → **6.0.3**; `target ES2022`, `module/moduleResolution NodeNext`, `strict`, `noUnusedLocals/Parameters` | `package.json`, `tsconfig.json` |
| Test runner | Vitest `^5.1.1` → **5.1.1**; globs `src/**/*.test.ts`, `tests/**/*.test.ts` | `package.json`, `vitest.config.ts` |
| Linter | ESLint 10 flat config + `typescript-eslint`; one real rule: `no-restricted-imports` banning AWS SDK/CDK inside `src/core/**` and `src/modules/**` (invariant #2) | `eslint.config.mjs` |
| IaC | AWS CDK v2 - library `aws-cdk-lib` **2.277.0**, CLI `aws-cdk` **2.1148.1**; app entry `pnpm exec tsx infra/app.ts` | `package.json`, `cdk.json` |
| CDK app runner | `tsx` (no pre-compile step for synth) | `cdk.json` |
| Docs generator | MkDocs + Material theme, `docs_dir: docs`, mermaid via `pymdownx.superfences` | `mkdocs.yml`, `requirements-docs.txt` |
| CI | GitLab CI: 7 `validate` jobs (`backend` runs `pnpm run check` = `tsc → eslint → lint:mermaid → vitest → cdk synth`), then the manual `deployment:review` and `deployment:production` | `.gitlab-ci.yml`, `package.json`, `docs/ci-pipeline.md` |

---

## Backend / infra — runtime dependencies (`package.json` → `dependencies`)

7 packages. 5 resolve to 3.1170.0; `@aws-sdk/client-sns` and `@aws-sdk/client-s3vectors` resolve to 3.1177.0. The Node Lambdas **bundle** them
(`bundling: { externalModules: [] }`) instead of the runtime's built-in SDK. This is deliberate: the
pinned SDK version ships, not the runtime's.

| Package | Range | Resolved | Why it's here |
|---|---|---|---|
| `@aws-sdk/client-bedrock-agent-runtime` | `^3.1170.0` | 3.1170.0 | `Rerank` (`src/implementations/bedrock/converse-generation.ts`; the Rerank client in `client.ts`) |
| `@aws-sdk/client-bedrock-runtime` | `^3.1170.0` | 3.1170.0 | `ApplyGuardrail` (grounding), `Converse` (Non-answer check, Converse path) and `InvokeModel` (the hybrid query embedding) (`src/implementations/bedrock/{guardrails-grounding,bedrock-non-answer-check,converse-generation}.ts`, `src/implementations/s3vectors/hybrid-retrieval.ts`) |
| `@aws-sdk/client-cloudwatch-logs` | `^3.1170.0` | 3.1170.0 | Immutable `/query` audit sink (`src/implementations/cloudwatch/cloudwatch-audit-log.ts`) |
| `@aws-sdk/client-dynamodb` | `^3.1170.0` | 3.1170.0 | Base client for cost guard / exact lookup / freshness check / feedback / the feedback email's daily counter / conversation turns |
| `@aws-sdk/lib-dynamodb` | `^3.1170.0` | 3.1170.0 | Document client (auto-marshalling) so implementations never touch raw `AttributeValue` (`src/implementations/dynamo/client.ts`) |
| `@aws-sdk/client-sns` | `^3.1177.0` | 3.1177.0 | `Publish` of the thumbs-down email to `OpsAlerts` (`src/implementations/sns/sns-ops-notifier.ts`, `FeedbackNotifyFn`) |
| `@aws-sdk/client-s3vectors` | `^3.1177.0` | 3.1177.0 | `QueryVectors` for hybrid search (`src/implementations/s3vectors/{client,hybrid-retrieval}.ts`); `GetIndex` for the index-mode gate of `deploy:review` (`scripts/deploy-production.ts` `indexModeVerdict`). |

## Backend / infra — dev dependencies

| Package | Range | Resolved | Why it's here |
|---|---|---|---|
| `aws-cdk-lib` | `^2.277.0` | 2.277.0 | All infra constructs (see `services.md`) |
| `aws-cdk` | `^2.1148.1` | 2.1148.1 | The `cdk` CLI (`pnpm run synth`, the deploy scripts) |
| `constructs` | `^10.8.1` | 10.8.1 | CDK construct base classes |
| `esbuild` | `^0.28.2` | 0.28.2 | Bundles each Node Lambda (`NodejsFunction`) at synth |
| `typescript` | `^6.0.3` | 6.0.3 | `pnpm run typecheck` (`tsc --noEmit`). Version 6, not 7: `typescript-eslint` does not support 7 yet |
| `tsx` | `^4.23.15` | 4.23.15 | Runs `infra/app.ts` directly as the CDK app |
| `vitest` | `^5.1.1` | 5.1.1 | Unit + architecture tests (`tests/architecture/*.architecture.test.ts`) |
| `eslint` | `^10.15.0` | 10.15.0 | Flat-config lint |
| `typescript-eslint` | `^8.73.0` | 8.73.0 | TS parser + plugin for the flat config |
| `@types/node` | `^24.19.2` | 24.19.2 | `types: ["node"]` in `tsconfig.json` (node:net, node:fs, node:url, node:path are used in infra) |

---

## Frontend workspace (`frontend/`)

Root manifest declares workspaces `packages/rag-chat-core`, `packages/rag-chat-ui`, `apps/*` and
dev-deps `typescript ^5.5.4` (→ 5.9.3), `vitest ^2.1.9` (→ 2.1.9), `eslint ^9.39.5`,
`typescript-eslint ^8.70.1`, `eslint-plugin-jsx-a11y ^6.10.2` and `eslint-plugin-react-hooks ^5.2.0`
(`pnpm run lint`, `frontend/eslint.config.mjs`).

### `@rag/chat-core` (`frontend/packages/rag-chat-core`)
Headless API client + types for `/query` and `/feedback`; the single source of truth for the API contract.

| Package | Range | Resolved | Why |
|---|---|---|---|
| `react` (peer, optional) | `^18.2.0 \|\| ^19.0.0` | 18.3.1 (dev) | Optional React hooks entry (`./react`) |
| `typescript` | `^5.5.4` | 5.9.3 | Build (`tsc -p`) |
| `vitest` | `^2.1.9` | 2.1.9 | Unit tests |
| `@types/node`, `@types/react` | `^20.14.0`, `^18.3.3` | 20.19.43, 18.3.31 | Types only |

No runtime dependencies - it is deliberately dependency-free.

### `@rag/chat-ui` (`frontend/packages/rag-chat-ui`)
The `<RagChat>` component library (question box, markdown answer, citation cards, refusal view, feedback control).

| Package | Range | Resolved | Why |
|---|---|---|---|
| `@rag/chat-core` | `workspace:*` | workspace link | API client + types |
| `react-markdown` | `^10.1.0` | 10.1.0 | Renders the model's Markdown answer |
| `react` / `react-dom` (peers) | `^18.2.0 \|\| ^19.0.0` | 18.3.1 | Host-provided |
| `@testing-library/react` / `-jest-dom` / `-user-event` | `^16.3.2` / `^7.0.0` / `^14.6.1` | 16.3.2 / 7.0.0 / 14.6.1 | Component tests |
| `jsdom` | `^30.0.0` | 30.0.0 | Vitest DOM environment |
| `@vitejs/plugin-react` | `^4.3.4` | 4.7.0 | JSX transform for the test build |
| `typescript`, `vitest`, `@types/react`, `@types/react-dom` | - | 5.9.3, 2.1.9, 18.3.31, 18.3.7 | Build + test |

### `standalone` app (`frontend/apps/standalone`)
Vite + React SPA mounting `<RagChat apiBaseUrl={VITE_RAG_API_BASE_URL} />`; a local dev harness only (`vite`), not hosted.

| Package | Range | Resolved | Why |
|---|---|---|---|
| `@rag/chat-ui` | `workspace:*` | workspace link | The UI |
| `react` / `react-dom` | `^18.3.1` | 18.3.1 | Runtime |
| `vite` | `^8.1.5` | **8.1.5** (nested under `apps/standalone/node_modules`) | Dev server + production build |
| `@vitejs/plugin-react` | `^6.0.4` | **6.0.4** (nested) | React plugin for Vite 8 |
| `typescript`, `@types/react`, `@types/react-dom` | - | 5.9.3, 18.3.31, 18.3.7 | Typecheck |

### Backstage frontend plugin (`frontend/packages/backstage-plugin-rag`)
`@internal/plugin-rag`: the chat widget and an optional page, both rendering `@rag/chat-ui`. It calls the backend plugin, not the RAG API. **Installed from its own lockfile - it is
not a member of the `frontend` workspaces array.**

| Package | Range | Resolved | Why |
|---|---|---|---|
| `@backstage/core-components` | `^0.18.10` | 0.18.10 | Backstage page/header/table primitives |
| `@backstage/core-plugin-api` | `^1.12.6` | 1.12.6 | Plugin/route/API registration |
| `@backstage/theme` | *(not declared)* | 0.7.3 | Backstage theming. **Transitive, via `@backstage/core-components`** - the plugin does not declare it, so its version is whatever core-components resolves. |
| `@material-ui/core` | `^4.12.4` | 4.12.4 | Backstage v4-era MUI component set |
| `@material-ui/icons` | `^4.11.3` | 4.11.3 | Icons |
| `@material-ui/lab` | `4.0.0-alpha.61` (exact) | 4.0.0-alpha.61 | Lab components (Alert etc.) |
| `react-markdown` | `10.1.0` (exact) | 10.1.0 | Renders the answer inside the vendored chat UI |
| `@rag/chat-core`, `@rag/chat-ui` (dev) | `file:../rag-chat-core`, `file:../rag-chat-ui` | local path | Vendored into the packed tarball |
| `react` / `react-dom` / `react-router-dom` (peers) | `^18.0.0` / `^6.30.2` | 18.3.1 / 6.30.4 | Host-provided |

### Backstage backend plugin (`frontend/packages/backstage-plugin-rag-backend`)
`@internal/plugin-rag-backend`: `POST /query` and `POST /feedback` behind Backstage sign-in. It
forwards to the RAG API with a hashed `x-rag-user` and, when configured, the shared secret. The header logic is in `frontend/packages/backstage-plugin-rag-backend/src/router.ts`. **Installed from its own lockfile.**

| Package | Range | Why |
|---|---|---|
| `@backstage/backend-plugin-api` | `^1.9.1` | Backend plugin registration and the sign-in check |
| `express` | `4.22.3` (exact) | The Backstage backend router |
| `typescript`, `vitest`, `@types/node`, `@types/express` (dev) | `5.9.3`, `2.1.9`, `22.20.5`, `4.17.25` | Build + test |

---

## Python — docs toolchain (`requirements-docs.txt`)

| Package | Pin | Why |
|---|---|---|
| `mkdocs` | `==1.6.1` | Static site generator for `docs/` → `site/` |
| `mkdocs-material` | `==9.7.7` | Theme; supplies the mermaid fence integration and the palette/nav features in `mkdocs.yml` |
| `pymdown-extensions` | `==10.21.3` | `pymdownx.superfences` custom mermaid fence |

Install with `python3 -m pip install -r requirements-docs.txt`, which is what CI's `documentation`
job does. Note `mkdocs.yml` sets `theme.font: false` and vendors fonts + mermaid locally so the
site renders offline.

## Python — ingestion Lambdas (`ingestion/requirements.txt`)

| Package | Pin | Why |
|---|---|---|
| `boto3` | `==1.44.5` | **Local development parity only.** The deployed Lambdas ship with *no* third-party packages: stdlib `urllib` for GitLab/Confluence + the Lambda runtime's bundled boto3. `Code.fromAsset` zips the source with no bundling step (`infra/constructs/python-export-lambda.ts`). |

Tests use stdlib `unittest` + in-memory fakes - no extra test dependencies.

---

## Vendored (not package-managed) third-party code

| Asset | Version | Why vendored |
|---|---|---|
| `docs/javascripts/mermaid.min.js` (3.4 MB) | mermaid **11.16.0**, per the pinned comment in `mkdocs.yml` | Docs must render offline / behind a firewall; loading it before Material's own loader stops Material fetching mermaid from unpkg at view time |
| `docs/stylesheets/fonts/*.woff2` + `fonts.css` | Inter / Newsreader / IBM Plex Mono latin subsets | Same reason; generated by `scripts/vendor-fonts.mjs` from the Google Fonts css2 endpoint at build time |

---

## Risk notes

Severity is the reviewer's judgement (INFERRED): High = a change can lose data or break production;
Medium = a version mismatch can break a build; Low = upkeep only.

| # | Risk | Package | Severity | Mitigation today |
|---|---|---|---|---|
| 1 | **S3 Vectors is L1-only and is the production vector store.**<br>It uses raw CloudFormation (`CfnVectorBucket`, `CfnIndex`): no L2 construct, no CDK-level checks.<br>The file still carries `[VERIFY]` marks.<br>Chunking cannot change after the data source exists.<br>A change to `nonFilterableMetadataKeys` **replaces the index**.<br>This is the highest-impact dependency in the repo. | `aws-cdk-lib` (`infra/constructs/s3-vectors-kb-construct.ts`) | High | The settings that cannot change in place, in root `AGENTS.md` |
| 2 | **Material-UI v4 in the Backstage plugin.**<br>It is the legacy v4 line; `@mui/*` v5+ replaces it.<br>The `lab` package is a **pinned pre-1.0 alpha**.<br>The targeted Backstage version forces this choice.<br>So that part of the frontend is on an unmaintained UI toolkit. | `@material-ui/core 4.12.4`, `@material-ui/icons 4.11.3`, `@material-ui/lab 4.0.0-alpha.61` | Medium | Review row FE-10 (replace after FE-4) |
| 3 | **The Backstage plugins are outside the frontend workspaces.**<br>`frontend/pnpm-workspace.yaml` lists `packages/rag-chat-core`, `packages/rag-chat-ui`, `apps/*`.<br>So `pnpm run build/test/typecheck` at `frontend/` skips the 2 plugins.<br>Each keeps a **separate lock file**.<br>The frontend plugin links `@rag/chat-core` and `@rag/chat-ui` by `file:` path: a second copy, not a workspace symlink. | Both Backstage plugins | Medium | `pnpm run backstage:check` covers them |
| 4 | **2 Vite majors in 1 tree.**<br>`apps/standalone` declares `vite ^8.1.5` and `@vitejs/plugin-react ^6.0.4`, both nested.<br>`@rag/chat-ui`'s `@vitejs/plugin-react ^4.3.4` hoists **vite 5.4.21** to `frontend/node_modules`.<br>2 Vite installs, 3 majors apart, share 1 workspace.<br>This can cause "works in the package, breaks in the app" transform mismatches. | `vite` 5.4.21 and 8.1.5 | Medium | Review rows FE-8, FE-11 |
| 5 | **Pre-1.0 packages on the delivery path.**<br>Backstage pre-1.0 packages can break in minor bumps.<br>`@backstage/theme` is the sharper risk: the plugin does **not** declare it.<br>It arrives through `core-components`, so a minor bump there can move it.<br>Nothing in this repo pins it.<br>The internal packages `@rag/chat-core` and `@rag/chat-ui` are `0.1.0`.<br>The `/query` and `/feedback` contract types live in this 0.x package, used by 2 UIs. | `@backstage/core-components 0.18.10`, `@backstage/theme 0.7.3` | Medium | The lock file of each plugin |
| 6 | **Node 24 for build and run.**<br>CI builds and tests on `node:24`.<br>The frontend floor is `>=24`.<br>Every Node Lambda is pinned to `NODEJS_24_X`.<br>Bundling runs on the CI or laptop Node.<br>So a Node API missing from the Lambda runtime fails only at cold start, not in `pnpm run check`. | Node.js | Low | Same major on all 3 |
| 7 | **The frontend has older tooling than the root.**<br>The root has `vitest 5.1.1` and TypeScript 6.0.3.<br>The frontend roots have `vitest 2.1.9` and TypeScript 5.9.3.<br>The standalone app builds with Vite 8 and runs on Node 24.<br>The frontend upgrade is not done. | `vitest`, `typescript` | Low | Review row FE-8 |
| 8 | **Every Node Lambda bundles its own AWS SDK.**<br>`bundling: { externalModules: [] }` is set on the query Lambda, the Budget watcher, the eval runner and `FeedbackNotifyFn`.<br>The pinned `@aws-sdk/*` clients go *into* each artifact.<br>Effects: larger cold-start artifacts.<br>An AWS SDK CVE needs a **redeploy of every function**, not only a runtime rollover. | `@aws-sdk/*` | Low | Deliberate: the pinned SDK version ships |
| 9 | **`boto3==1.44.5` is a pin that nothing deploys.**<br>It is for local parity only.<br>The deployed Python Lambdas use the boto3 of the `PYTHON_3_14` runtime.<br>So local tests and production use different SDK versions, by design.<br>This is safe while the calls are long-stable S3, DynamoDB and Secrets Manager operations.<br>A newer API can break it. | `boto3` | Low | Use only long-stable APIs |
| 10 | **Vendored Mermaid has no dependency tracking.**<br>A 3.4 MB minified bundle sits in `docs/javascripts/`.<br>`pnpm audit` and Dependabot-style tools cannot see it.<br>A refresh is a manual re-vendor.<br>The vendored woff2 fonts are the same.<br>It is real third-party code with no update path except memory. | `mermaid.min.js` 11.16.0, fonts | Low | Acceptable for an internal docs site |
| 11 | **The root lint is thin.**<br>`typescript-eslint` is installed, but the root `eslint.config.mjs` sets `rules: {}` for `**/*.ts`.<br>The only enforced rule is the no-AWS-imports-in-core ban.<br>Root lint excludes `frontend/**`.<br>`frontend/` has its own ESLint 9 config, with the `jsx-a11y` and `react-hooks` plugins. | `eslint`, `typescript-eslint` | Low | `tests/architecture/no-aws-in-core.architecture.test.ts` |
| 12 | **XSS safety of the answer is a dependency default.**<br>`AnswerView` renders the model's answer with `react-markdown`.<br>The answer comes from employee-written documents.<br>`react-markdown` escapes raw HTML unless a plugin turns it back on.<br>Checked 2026-11-27: no `rehype-raw`, no `dangerouslySetInnerHTML`, no `skipHtml` override in `frontend/**/src`.<br>Adding `rehype-raw` would turn a malicious corpus document into script in a colleague's browser.<br>That is stored XSS from a 1-line dependency change. | `react-markdown ^10.1.0` | High | Review notes; no test, because nothing has happened yet |
