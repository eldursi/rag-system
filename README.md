# RAG System

Internal, org-wide question answering over approved GitLab Markdown and Confluence pages, on AWS
**eu-west-1**.

- **Ask:** Users ask questions in Backstage (a chat widget plus a backend plugin). They get grounded answers with citations, or a refusal.
- **Follow-ups:** a follow-up question continues the same conversation.
- **Engine:** hybrid (vector plus keyword) search on the S3 Vectors index that a Bedrock Knowledge Base fills, then a Bedrock `Converse` call with an `eu.` Claude profile and a guardrail.
- **Sync:** a twice-daily sync exports changed Markdown and page text. A large first sync resumes across runs.
- **Limits:** an org-wide daily question cap, a monthly budget that sets the Spend stop, and OpsAlerts alarms limit cost and failure.
- **Code:** interfaces and their AWS implementations in TypeScript; infrastructure in AWS CDK (TypeScript); ingestion in Python.

> **API access.** The default API mode is `none` (ADR-0019, accepted by the owner): the API has no
> authentication, so anyone with the URL can read the indexed corpus. Backstage is the intended route,
> not an enforced boundary. The option is `secret-header` (ADR-0020): the API then accepts only requests
> with the shared secret that the Backstage backend plugin sends. There is no IP allowlist and no per-user SSO.

> **Dev-only MCP route.** Until the company MCP gateway exists, a dev test gateway lets Claude Code, Cursor or Kiro ask the docs.
> It has no sign-in. See [`docs/connect-ai-coding-tool.md`](docs/connect-ai-coding-tool.md).

Status lives in the ticket `Status:` lines under `.scratch/` and in [`docs/decision-log.md`](docs/decision-log.md).

## Repository layout

| Path | What |
|---|---|
| `infra/` | AWS CDK app: `RagIngestionStack`, `RagRetrievalStack` (`infra/app.ts`) and their constructs |
| `src/` | The query Lambda (`POST /query`, `POST /feedback`) and the feedback-email Lambda: core, modules, implementations. Unit tests sit next to the code |
| `ingestion/` | Python exporters (GitLab, Confluence) on 1 shared engine |
| `eval/` | Answer and refusal regression harness through `/query` |
| `frontend/` | Headless chat core, chat UI, Backstage frontend and backend plugins, standalone app (local dev harness only) |
| `bruno/` | Bruno collection to call the deployed API by hand (`bruno/README.md`) |
| `contracts/` | The wire contract, the source-record contract and the query Lambda env contract, shared by code and tests |
| `deployment/` | The reviewed production configuration (`production.json`, no secrets) |
| `presentation/` | The conference talk (Slidev deck, presented from its HTML) and the Q&A preparation |
| `sample-corpus/`, `sample-confluence/` | Seed documents for dev deploys and the eval cases |
| `docs/` | Documentation (start at [`docs/index.md`](docs/index.md)) |
| `scripts/` | Toolchain check, dev deploy and pre-deploy checks, production deploy, quick check, Content pause, dev wizard, generators (`infra/AGENTS.md` lists each) |
| `tests/` | Tests that span folders: CDK synth tests, architecture tests (architecture rules), script and doc tests (`tests/AGENTS.md`) |
| `.scratch/` | The issue tracker: specs and tickets as Markdown |

## Quick start

```bash
./scripts/toolchain-check.sh                                            # toolchain check, 1 PASS or FAIL per tool
pnpm install --frozen-lockfile
pnpm run check    # typecheck -> eslint -> mermaid lint -> vitest (unit + architecture) -> cdk synth
(cd ingestion && python3 -m unittest discover -s tests -t .)
(cd eval      && python3 -m unittest discover -s tests -t .)
mkdocs build --strict                                          # the only check on documentation links
(cd frontend  && pnpm install --frozen-lockfile && pnpm run build && pnpm run lint && pnpm run typecheck && pnpm run test)
(cd frontend  && pnpm run backstage:install && pnpm run backstage:check)   # the 2 plugins have their own lock files
```

- `pnpm run check` does not cover the frontend, the Python suites or the documentation build.
- Read the vitest test count, not only the exit code: "no tests" means a broken install (`pnpm install --frozen-lockfile` fixes it).
- The same commands are the CI jobs ([`docs/ci-pipeline.md`](docs/ci-pipeline.md)). The GitLab pipeline has not run yet; the repository remote is GitHub, which does not run `.gitlab-ci.yml`.

## Deploy and operate

- **Company account:** [`DEPLOYER.md`](DEPLOYER.md). Production deploys run only in GitLab CI, behind a manual approval.
- **Dev account from a laptop:** [`docs/deploy-dev-from-a-laptop.md`](docs/deploy-dev-from-a-laptop.md). `./scripts/deploy-dev.sh` is the only laptop deploy path.
- **Sources and tokens:** [`docs/13_connecting_data_sources.md`](docs/13_connecting_data_sources.md).
- **Checks before access opens, and rollback:** [`docs/manual-cdk-deployment.md`](docs/manual-cdk-deployment.md).
- **Operations (alarms, Spend stop, re-ingest, rollback):** [`docs/RUNBOOK.md`](docs/RUNBOOK.md).
- **Backstage install:** [`frontend/packages/backstage-plugin-rag/README.md`](frontend/packages/backstage-plugin-rag/README.md).
- **What the first dev deploy proved (dated record):** [`docs/archive/live-proof-2026-11-18.md`](docs/archive/live-proof-2026-11-18.md).

Stacks deploy to eu-west-1 only. The model is configuration: `RagRetrievalStack` needs `modelArn` (an
`eu.` inference profile ARN) on every deploy.

## Documentation

To read the docs site locally:

```bash
python3 -m pip install -r requirements-docs.txt   # once; Python version in .python-version
mkdocs serve                                      # then open http://127.0.0.1:8000
```

Start pages:

- [`docs/index.md`](docs/index.md): the docs home and reading map.
- [`docs/system/system-map.md`](docs/system/system-map.md): where each part lives.
- [`docs/system/architecture.md`](docs/system/architecture.md): the code-grounded reference.
- [`docs/system/functional-requirements.md`](docs/system/functional-requirements.md) and [`docs/system/non-functional-requirements.md`](docs/system/non-functional-requirements.md): the requirements, each with its evidence.
- [`docs/system/data-flow-inventory.md`](docs/system/data-flow-inventory.md): where personal data lives and for how long.
- [`docs/adr/`](docs/adr/) and [`docs/decision-log.md`](docs/decision-log.md): the decisions. ADRs win over prose.
- [`AGENTS.md`](AGENTS.md): rules and navigation for agents; `CLAUDE.md` imports it.
