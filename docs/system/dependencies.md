# Dependencies

Every package this repo declares, why it is here, and what the lockfiles actually resolve.
Grounded in: `package.json`, `pnpm-lock.yaml`, `frontend/package.json`,
`frontend/pnpm-lock.yaml`, `frontend/packages/*/package.json`,
`frontend/packages/backstage-plugin-rag/pnpm-lock.yaml`, `frontend/apps/standalone/package.json`,
`requirements-docs.txt`, `ingestion/requirements.txt`, `tsconfig.json`, `vitest.config.ts`,
`eslint.config.mjs`, `cdk.json`, `mkdocs.yml`, `.gitlab-ci.yml`.

There are **three independent pnpm install surfaces** in this repo — three manifests, three
lockfiles, three separate `pnpm install --frozen-lockfile` runs:

| Manifest | Lockfile | What it builds |
|---|---|---|
| `package.json` | `pnpm-lock.yaml` | Backend (`src/`) + CDK infra (`infra/`) |
| `frontend/package.json` + `frontend/pnpm-workspace.yaml` | `frontend/pnpm-lock.yaml` | `@rag/chat-core`, `@rag/chat-ui`, `apps/standalone` |
| `frontend/packages/backstage-plugin-rag/package.json` | its own `pnpm-lock.yaml` | Backstage plugin (**not** in the frontend workspace list) |

Separately there are **two Python dependency surfaces**. These are **pip inputs, not pnpm surfaces**:
no `pnpm install` reads them, and neither has a lockfile — both pin by range or by `==` in the
requirements file itself.

| Requirements file | Lockfile | Installed by | What it serves |
|---|---|---|---|
| `requirements-docs.txt` | none (pip) | `pip install -r` | The MkDocs docs site (`mkdocs`, `mkdocs-material`, `pymdown-extensions`) |
| `ingestion/requirements.txt` | none (pip) | `pip install -r` | Local parity only for the Python ingestion Lambdas (`boto3==1.43.34`); the deployed Lambdas ship no third-party packages and use the runtime's own `boto3` |

---

## Toolchain

| Concern | Choice | Declared in |
|---|---|---|
| Package manager | pnpm, pinned by `packageManager` (`pnpm install --frozen-lockfile` in CI) | `package.json`, `.gitlab-ci.yml`, `pnpm-lock.yaml` |
| Node (CI) | `node:24` image | `.gitlab-ci.yml` |
| Node (frontend floor) | `engines.node >= 20` | `frontend/package.json` |
| Node (Lambda runtime) | `Runtime.NODEJS_20_X` | `infra/constructs/query-api-construct.ts`, `managed-kb-construct.ts`, `cost-control-construct.ts` |
| Python (Lambda runtime) | `Runtime.PYTHON_3_12` | `infra/constructs/python-export-lambda.ts` |
| TypeScript | `^5.6.0` → **5.9.3**; `target ES2022`, `module/moduleResolution NodeNext`, `strict`, `noUnusedLocals/Parameters` | `package.json`, `tsconfig.json` |
| Test runner | Vitest `^2.1.0` → **2.1.9**; globs `src/**/*.test.ts`, `tests/**/*.test.ts` | `package.json`, `vitest.config.ts` |
| Linter | ESLint 9 flat config + `typescript-eslint`; one real rule: `no-restricted-imports` banning AWS SDK/CDK inside `src/core/**` and `src/modules/**` (invariant #2) | `eslint.config.mjs` |
| IaC | AWS CDK v2 — library `aws-cdk-lib` **2.260.0**, CLI `aws-cdk` **2.1128.0**; app entry `pnpm exec tsx infra/app.ts` | `package.json`, `cdk.json` |
| CDK app runner | `tsx` (no pre-compile step for synth) | `cdk.json` |
| Docs generator | MkDocs + Material theme, `docs_dir: docs`, mermaid via `pymdownx.superfences` | `mkdocs.yml`, `requirements-docs.txt` |
| CI | GitLab CI, single `check` job = `tsc → eslint → lint:mermaid → vitest → cdk synth` | `.gitlab-ci.yml`, `package.json` |

---

## Backend / infra — runtime dependencies (`package.json` → `dependencies`)

All six resolve to the same pinned SDK version, and all are **bundled into the Lambda artifacts**
(`bundling: { externalModules: [] }`) rather than taken from the Lambda runtime's built-in SDK —
deliberate, because the Managed-KB and agentic shapes post-date the runtime SDK
(`infra/constructs/managed-kb-construct.ts` header).

| Package | Range | Resolved | Why it's here |
|---|---|---|---|
| `@aws-sdk/client-bedrock-agent` | `^3.1073.0` | 3.1073.0 | Managed-KB custom resource: Create/Get/Delete/Update KnowledgeBase + DataSource (`infra/lambdas/managed-kb/index.ts`) |
| `@aws-sdk/client-bedrock-agent-runtime` | `^3.1073.0` | 3.1073.0 | `Retrieve`, `RetrieveAndGenerate`, `AgenticRetrieveStream` (`src/adapters/bedrock/{bedrock,s3-vectors}-retrieval.ts`) |
| `@aws-sdk/client-bedrock-runtime` | `^3.1073.0` | 3.1073.0 | `ApplyGuardrail` (grounding) and `Converse` (answerability judge) (`src/adapters/bedrock/{guardrails-grounding,bedrock-answerability}.ts`) |
| `@aws-sdk/client-cloudwatch-logs` | `^3.1073.0` | 3.1073.0 | Immutable `/query` audit sink (`src/adapters/cloudwatch/cloudwatch-audit-log.ts`) |
| `@aws-sdk/client-dynamodb` | `^3.1073.0` | 3.1073.0 | Base client for cost guard / exact lookup / feedback |
| `@aws-sdk/lib-dynamodb` | `^3.1073.0` | 3.1073.0 | Document client (auto-marshalling) so adapters never touch raw `AttributeValue` (`src/adapters/dynamo/client.ts`) |

## Backend / infra — dev dependencies

| Package | Range | Resolved | Why it's here |
|---|---|---|---|
| `aws-cdk-lib` | `^2.260.0` | 2.260.0 | All infra constructs (24 service modules imported — see `services.md`) |
| `aws-cdk` | `^2.160.0` | **2.1128.0** | The `cdk` CLI (`synth`/`diff`/`deploy`/`bootstrap` npm scripts) |
| `constructs` | `^10.3.0` | 10.6.0 | CDK construct base classes |
| `typescript` | `^5.6.0` | 5.9.3 | `pnpm run typecheck` (`tsc --noEmit`) |
| `tsx` | `^4.19.0` | 4.22.4 | Runs `infra/app.ts` directly as the CDK app |
| `vitest` | `^2.1.0` | 2.1.9 | Unit + fitness tests (`tests/fitness/*.fitness.test.ts` enforce region/no-AWS-in-core) |
| `eslint` | `^9.13.0` | 9.39.4 | Flat-config lint |
| `@eslint/js` | *(not declared)* | 9.39.4 | ESLint's own JS config package. **Transitive, via `eslint`** - no manifest in this repo declares it, so the range column would be fiction. |
| `typescript-eslint` | `^8.10.0` | 8.61.1 | TS parser + plugin for the flat config |
| `@types/node` | `^22.7.0` | 22.20.0 | `types: ["node"]` in `tsconfig.json` (node:net, node:fs, node:url, node:path are used in infra) |

---

## Frontend workspace (`frontend/`)

Root manifest declares workspaces `packages/rag-chat-core`, `packages/rag-chat-ui`, `apps/*` and
dev-deps `typescript ^5.5.4` (→ 5.9.3) and `vitest ^2.1.9` (→ 2.1.9).

### `@rag/chat-core` (`frontend/packages/rag-chat-core`)
Headless client + types for `/query` and `/feedback`; the single source of truth for the API contract.

| Package | Range | Resolved | Why |
|---|---|---|---|
| `react` (peer, optional) | `^18.2.0 \|\| ^19.0.0` | 18.3.1 (dev) | Optional React hooks entry (`./react`) |
| `typescript` | `^5.5.4` | 5.9.3 | Build (`tsc -p`) |
| `vitest` | `^2.1.9` | 2.1.9 | Unit tests |
| `@types/node`, `@types/react` | `^20.14.0`, `^18.3.3` | 20.19.43, 18.3.31 | Types only |

No runtime dependencies — it is deliberately dependency-free.

### `@rag/chat-ui` (`frontend/packages/rag-chat-ui`)
The `<RagChat>` component library (query box, markdown answer, citation cards, refusal surface, feedback control).

| Package | Range | Resolved | Why |
|---|---|---|---|
| `@rag/chat-core` | `^0.1.0` | workspace link | API client + types |
| `react-markdown` | `^10.1.0` | 10.1.0 | Renders the model's Markdown answer |
| `react` / `react-dom` (peers) | `^18.2.0 \|\| ^19.0.0` | 18.3.1 | Host-provided |
| `@testing-library/react` / `-jest-dom` / `-user-event` | `^16.3.2` / `^7.0.0` / `^14.6.1` | 16.3.2 / 7.0.0 / 14.6.1 | Component tests |
| `jsdom` | `^30.0.0` | 30.0.0 | Vitest DOM environment |
| `@vitejs/plugin-react` | `^4.3.4` | 4.7.0 | JSX transform for the test build |
| `typescript`, `vitest`, `@types/react`, `@types/react-dom` | — | 5.9.3, 2.1.9, 18.3.31, 18.3.7 | Build + test |

### `standalone` app (`frontend/apps/standalone`)
Vite + React SPA mounting `<RagChat apiBaseUrl={VITE_RAG_API_BASE_URL} />`; ships static to `RagWebStack`.

| Package | Range | Resolved | Why |
|---|---|---|---|
| `@rag/chat-ui` | `^0.1.0` | workspace link | The UI |
| `react` / `react-dom` | `^18.3.1` | 18.3.1 | Runtime |
| `vite` | `^8.1.5` | **8.1.5** (nested under `apps/standalone/node_modules`) | Dev server + production build |
| `@vitejs/plugin-react` | `^6.0.4` | **6.0.4** (nested) | React plugin for Vite 8 |
| `typescript`, `@types/react`, `@types/react-dom` | — | 5.9.3, 18.3.31, 18.3.7 | Typecheck |

### Backstage plugin (`frontend/packages/backstage-plugin-rag`)
An "Ask the docs" page for Backstage, routed through the Backstage proxy so only Backstage's egress IP
needs no network setup for the RAG API (it is public, ADR-0019). **Installed from its own lockfile — it is not a member of the
`frontend` workspaces array.**

| Package | Range | Resolved | Why |
|---|---|---|---|
| `@backstage/core-components` | `^0.18.12` | 0.18.12 | Backstage page/header/table primitives |
| `@backstage/core-plugin-api` | `^1.12.8` | 1.12.8 | Plugin/route/API registration |
| `@backstage/theme` | *(not declared)* | 0.7.3 | Backstage theming. **Transitive, via `@backstage/core-components`** - the plugin does not declare it, so its version is whatever core-components resolves. |
| `@material-ui/core` | `^4.12.4` | 4.12.4 | Backstage v4-era MUI component set |
| `@material-ui/icons` | `^4.11.3` | 4.11.3 | Icons |
| `@material-ui/lab` | `4.0.0-alpha.61` (exact) | 4.0.0-alpha.61 | Lab components (Alert etc.) |
| `@rag/chat-core` | `file:../rag-chat-core` | local path | Shared API client |
| `react` / `react-dom` / `react-router-dom` (peers) | `^17 \|\| ^18` / `^6.30.2` | 18.3.1 / 6.30.4 | Host-provided |

---

## Python — docs toolchain (`requirements-docs.txt`)

| Package | Range | Why |
|---|---|---|
| `mkdocs` | `>=1.6,<2` | Static site generator for `docs/` → `site/` |
| `mkdocs-material` | `>=9.5,<10` | Theme; supplies the mermaid fence integration and the palette/nav features in `mkdocs.yml` |
| `pymdown-extensions` | `>=10,<11` | `pymdownx.superfences` custom mermaid fence |

Install with `python3 -m pip install -r requirements-docs.txt`, which is what CI's `documentation` job does. (A checked-in `.venv-docs/` used to hold these; it carried a dangling interpreter symlink and was **removed rather than repaired** - recreate a venv only if you want isolation.) Note `mkdocs.yml` sets `theme.font: false` and vendors
fonts + mermaid locally so the site renders offline.

## Python — ingestion Lambdas (`ingestion/requirements.txt`)

| Package | Pin | Why |
|---|---|---|
| `boto3` | `==1.43.34` | **Local development parity only.** The deployed Lambdas ship with *no* third-party packages: stdlib `urllib` for GitLab/Confluence + the Lambda runtime's bundled boto3. `Code.fromAsset` zips the source with no bundling step (`infra/constructs/python-export-lambda.ts`). |

Tests use stdlib `unittest` + in-memory fakes — no extra test dependencies.

---

## Vendored (not package-managed) third-party code

| Asset | Version | Why vendored |
|---|---|---|
| `docs/javascripts/mermaid.min.js` (3.4 MB) | mermaid **11.16.0**, per the pinned comment in `mkdocs.yml` | Docs must render offline / behind a firewall; loading it before Material's own loader stops Material fetching mermaid from unpkg at view time |
| `docs/stylesheets/fonts/*.woff2` + `fonts.css` | Inter / Newsreader / IBM Plex Mono latin subsets | Same reason; generated by `scripts/vendor-fonts.mjs` from the Google Fonts css2 endpoint at build time |

---

## Risk notes

1. **`aws-cdk` CLI range is misleading.** `package.json` declares `^2.160.0` but the lock resolves
   **2.1128.0** — the CDK CLI moved to its own `2.1xxx` version line, decoupled from `aws-cdk-lib`
   (2.260.0). The caret range therefore spans a CLI generation change, and `pnpm update` can move the
   CLI a long way with no signal in the manifest. Pin the CLI explicitly, or accept that "the range
   says 2.160" means nothing.
2. **S3 Vectors is L1-only and is the production vector store.** `infra/constructs/s3-vectors-kb-construct.ts`
   uses `CfnVectorBucket` / `CfnIndex` — raw CloudFormation escapes, no L2 construct, no CDK-level
   validation. The file itself carries `[VERIFY at first dev deploy]` markers for the index parameter
   set, the metadata caps, the chunking option set (explicitly a **one-way door** — chunking cannot
   change after data-source creation), and the least-privilege `s3vectors:*` action names. The
   `nonFilterableMetadataKeys` list is also fixed at index creation: changing it **replaces the index**.
   This is the highest-blast-radius dependency in the repo.
3. **Material-UI v4 in the Backstage plugin.** `@material-ui/core 4.12.4`, `@material-ui/icons 4.11.3`
   and `@material-ui/lab 4.0.0-alpha.61` are the legacy v4 line (superseded by the `@mui/*` v5+
   packages) — and the `lab` package is a **pinned pre-1.0 alpha**. This is forced by the Backstage
   version being targeted, not a free choice, but it means that leg of the frontend is on an
   unmaintained UI toolkit.
4. **The Backstage plugin is outside the frontend workspaces.** `frontend/pnpm-workspace.yaml` lists
   `packages/rag-chat-core`, `packages/rag-chat-ui`, `apps/*` — `packages/backstage-plugin-rag` is
   not covered, so `pnpm run build/test/typecheck` (recursive) at `frontend/` silently skips it, and
   it maintains a **separate lockfile**. Its `@rag/chat-core` link is `file:../rag-chat-core`,
   i.e. a second copy rather than a workspace symlink — version drift between the plugin's copy and
   the workspace copy will not be caught by any current check.
5. **Two Vite majors in one tree.** `apps/standalone` declares `vite ^8.1.5` + `@vitejs/plugin-react ^6.0.4`
   (both resolved nested), while `@rag/chat-ui`'s `@vitejs/plugin-react ^4.3.4` hoists **vite 5.4.21**
   at `frontend/node_modules`. Two Vite installs, three major versions apart, coexisting in one
   workspace — a known source of "works in the package, breaks in the app" plugin/transform mismatches.
6. **Pre-1.0 packages on the delivery path.** `@backstage/core-components 0.18.12` and
   `@backstage/theme 0.7.3` are pre-1.0 (Backstage's convention: breaking changes in minor bumps),
   and `@backstage/theme` is the sharper of the two because the plugin does **not** declare it - it
   arrives through `core-components`, so a minor bump there can move it with nothing in this repo
   pinning it,
   and both internal packages `@rag/chat-core` / `@rag/chat-ui` are `0.1.0`. The contract types for
   `/query` and `/feedback` live in a 0.x package consumed by two independent UIs.
7. **Node version spread: build on 24, run on 20.** CI builds and tests on `node:24`, the frontend
   floor is `>=20`, and every Node Lambda is pinned to `NODEJS_20_X`. Bundling happens on the CI/laptop
   Node, so a Node-24-only syntax or API that esbuild passes through will only fail at Lambda cold
   start, not in `pnpm run check`.
8. **Vitest 2.x.** The repo is on `vitest 2.1.9` in *all three* npm surfaces while the toolchain
   around it (TypeScript 5.9, Node 24, Vite 8 in the standalone app) has moved on — Vitest 2 predates
   both Vite 6 and Node 24. This is an upgrade that will eventually be forced by the Vite 8 dependency.
9. **Every Lambda bundles its own AWS SDK.** `bundling: { externalModules: [] }` on the query Lambda,
   the managed-KB custom resources and the circuit breaker forces the six pinned `@aws-sdk/*` clients
   *into* each artifact instead of using the runtime's copy. Deliberate and documented (the Managed-KB /
   agentic shapes are newer than the runtime SDK), but it means: larger cold-start artifacts, and an
   AWS SDK CVE requires a **redeploy of every function**, not just a runtime rollover.
10. **`boto3==1.43.34` is a pin that nothing deploys.** `ingestion/requirements.txt` pins boto3 for
    local parity only; the deployed Python Lambdas use whatever boto3 the `PYTHON_3_12` runtime ships.
    Local tests and production therefore run against different SDK versions by design — fine while the
    only call is the long-stable `StartIngestionJob`, a trap the moment a newer API is used.
11. **Vendored mermaid has no dependency tracking.** A 3.4 MB minified bundle committed to
    `docs/javascripts/` is invisible to `pnpm audit` and to Dependabot-style tooling; refreshing it is a
    manual re-vendor. Same for the vendored woff2 fonts. Acceptable for an internal docs site, but it
    is real third-party code with no update path other than someone remembering.
12. **The lint surface is thinner than the dependency list suggests.** `typescript-eslint` is installed
    but `eslint.config.mjs` sets `rules: {}` for `**/*.ts` — the only enforced rule is the
    no-AWS-imports-in-core ban, and `frontend/**` is excluded from root lint entirely with no
    replacement lint script in `frontend/package.json`. The frontend has no linter wired up at all.

13. **The UI renders indexed corpus content, and its XSS safety is a dependency default.**
   `AnswerView` passes the model's answer - built from employee-authored documents - through
   `react-markdown` (^10.1.0), which escapes raw HTML unless a plugin re-enables it. Checked
   2026-09-28: no `rehype-raw`, no `dangerouslySetInnerHTML`, no `skipHtml` override anywhere in
   `frontend/**/src`. Nothing enforces that, and nothing needs to while it stays true - but adding
   `rehype-raw` to make answers render richer HTML would turn a malicious document in the corpus
   into script in a colleague's browser. It is a one-line dependency change with a stored-XSS
   consequence, so it belongs in review notes rather than in a test for something that has not
   happened.

