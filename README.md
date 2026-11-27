# RAG System

Internal, org-wide, high-accuracy RAG over internal docs (GitLab and Confluence) on AWS **eu-west-1**.

- **Ask:** colleagues ask questions in Backstage (a chat widget plus a backend plugin). They get grounded answers with citations, or a refusal.
- **Follow-ups:** a follow-up question continues the same conversation (D-120).
- **Engine:** a Bedrock Knowledge Base on S3 Vectors answers.
- **Sync:** a twice-daily sync exports changed Markdown and page text. A large first sync resumes across runs.
- **Limits:** an org-wide daily question cap, a monthly budget kill-switch and OpsAlerts alarms limit cost and failure.
- **Code:** a decoupled application layer (ports/adapters); IaC in AWS CDK (TypeScript); ingestion in Python.

> **Status:** read [`docs/decision-log.md`](docs/decision-log.md) and the ticket `Status:` lines under `.scratch/`. This file does not hold status.

## Dev endpoints

- **Mode `none` (default):** `/query` is **public and unauthenticated** (ADR-0019). Backstage is the intended route, not an enforced boundary.
- **Mode `secret-header`:** the API accepts only requests with the shared secret that the Backstage backend plugin sends (ADR-0020).
- **URLs and ids** change on each recreate. Read them from the stack outputs: `QueryApiEndpoint` on `RagRetrievalStack`, and the CloudFront URL on `RagDocsStack` when deployed.
- **To deploy:** the company account follows [`DEPLOYER.md`](DEPLOYER.md). A dev account follows [`docs/deploy-dev-from-a-laptop.md`](docs/deploy-dev-from-a-laptop.md).

The generation model is configuration (`modelArn`, D-45). The dev default is Claude Haiku 4.5 (Active). Sonnet 4.5 is Legacy and Bedrock refuses it (D-45, D-52).

## Architecture at a glance

- **Two-stack split (ADR-0016),** with a one-way dependency via exported IDs:
  - `RagIngestionStack`: the corpus bucket, the GitLab `.md`-only export, the Confluence page-text export, the exact-lookup table, the S3 Vectors KB, the Standard Step Functions sync and the shared `OpsAlerts` SNS topic.
  - `RagRetrievalStack`: `/query` REST (public, ADR-0019), the cost guard, `AnswerPolicy` (the one grounding check, D-49), the `ConversationTable` for follow-ups (D-180), the audit and the query console UI.
- **Retrieval:** a classic `VECTOR` KB on **S3 Vectors**, behind `AnswerGenerationPort` (D-68).
  - The embedding model comes from context `embeddingModelArn` (default Titan V2, D-104).
  - The default path is Converse with hybrid search (D-180): 1 S3 Vectors `QueryVectors` call with a vector and a keyword (BM25) part, an optional Rerank in eu-central-1, then `Converse` with an `eu.` Claude profile. `RetrieveAndGenerate` is the rollback (context `generationPath=retrieve-and-generate`, D-100).
  - An in-call input-output guardrail blocks prompt attacks. It masks 6 types of personal data in answers. It does not mask names, emails, phones or usernames (D-118, D-125).
  - Grounding stays 1 check in `AnswerPolicy` (D-99).
  - Follow-up questions on the Converse path use the `ConversationTable`: the last 3 turns, deleted 24 hours after the last turn (D-180).
- **Access:** `/query` is an API Gateway REST API. Context `apiProtection` selects `none` (default: no authentication, ADR-0019) or `secret-header` (the shared `x-rag-proxy-secret`, ADR-0020). There is no IP allowlist and no per-user SSO; Backstage sign-in happens in the backend plugin. In mode `secret-header`, a follow-up conversation belongs to the signed-in user. In mode `none`, anyone who holds a session id can continue that conversation (D-122).
- **Backstage** (D-90 to D-93, D-139; plugin versions: D-140):
  - `@internal/plugin-rag`: a chat widget and an optional page.
  - `@internal/plugin-rag-backend`: a sign-in check, per-user and total limits, then a forward to the API.
- **Ingestion:** 1 Python engine for both sources (D-50), with a change-only sync (D-77).
  - 2 sync machines (design 69, D-133). ExportAll exports both sources at the same time, in batches, and saves every 200 documents. Then IngestAll indexes them 1 at a time.
  - A first GitLab import of about 960 projects ends in 1 run.
  - The project and space lists ship as files inside the exporter package. A list change needs a redeploy (D-121).
- **Cost and alerts:**
  - An org-wide daily question cap, a monthly tag-scoped budget that trips the kill-switch, and an alert-only daily budget (D-84).
  - OpsAlerts alarms, for example `CapReached`, `PermanentRetrievalErrors`, `BreakerUnrecognised` and a per-exporter `Duration` alarm (D-94, D-97, D-133).
- **Corpus rule:** index only content approved for org-wide employee retrieval.

## Repository layout

1 top-level folder per deployable unit or shared input ([D-181](docs/decision-log.md#d-181)).

| Path | What |
|---|---|
| `infra/` | AWS CDK app - the stacks (`infra/app.ts`) + constructs |
| `src/` | The query Lambda (`POST /query`, `POST /feedback`) and the feedback-email Lambda: core / modules / adapters, TypeScript. Unit tests sit next to the code |
| `ingestion/` | Python exporters (GitLab, Confluence) |
| `eval/` | Answer and refusal regression harness through `/query` (D-83) |
| `frontend/` | Headless chat core + chat UI + Backstage frontend and backend plugins + standalone app (local dev harness only) |
| `bruno/` | Bruno collection to call the deployed API by hand (`bruno/README.md`) |
| `contracts/` | The wire contract, the source-record contract and the query Lambda env contract (`query-lambda-env.contract.json`, D-104), shared by code and tests |
| `deployment/` | The reviewed production context (`production.json`, no secrets) |
| `presentation/` | The 28-minute conference talk (a Slidev deck in `presentation/slidev/`, PDF copies beside it) and the Q&A preparation |
| `sample-corpus/` | Seed docs used for dev deploys |
| `sample-confluence/` | Confluence sample pages made by the real exporter, for the eval cases (D-179) |
| `docs/` | Full documentation set (start at [`docs/index.md`](docs/index.md)) |
| `scripts/` | `doctor.sh`, `deploy-dev.sh` (with `--preflight`), `deploy-production.ts`, `smoke.mjs` |
| `tests/` | Tests that span folders: CDK synth tests, fitness tests (architecture rules), script and doc tests (`tests/AGENTS.md`) |
| `.scratch/` | The issue tracker: specs and tickets as Markdown (`AGENTS.md`, "Issue tracker") |

## Quick start

```bash
pnpm install --frozen-lockfile
pnpm run check    # typecheck -> eslint -> mermaid lint -> vitest (unit + fitness) -> eval gate -> cdk synth
(cd ingestion && python3 -m unittest discover -s tests -t .)
(cd eval      && python3 -m unittest discover -s tests -t .)
mkdocs build --strict                                          # the ONLY check on documentation links
(cd frontend  && pnpm install --frozen-lockfile && pnpm run build && pnpm run lint && pnpm run typecheck && pnpm run test)
(cd frontend  && pnpm run backstage:install && pnpm run backstage:check)   # install first: the 2 plugins have their own lock files
```

**`pnpm run check` alone is not "the repo is green".**

- It does not touch the frontend (a separate workspace with its own lockfile) or the documentation build.
- A broken doc link is caught only by `mkdocs build --strict`, so run it by hand.
- The commands above are what the CI pipeline defines (`docs/ci-pipeline.md`). The pipeline has not run yet. The subshells are deliberate: each returns you to the repository root.
- Run `backstage:install` before `backstage:check`. Without it the check fails with "Cannot find module '@backstage/backend-plugin-api'".

**Read the test count, not just the exit code.**

- A truncated `node_modules` can make `pnpm run check` exit non-zero after it ran *nothing* (`Test Files no tests`).
- `pnpm install --frozen-lockfile` fixes that.
- Compare the count with the last green checkpoint, not with a number written here.

## Deploy

- **Deploying to the company account (start here):** [`DEPLOYER.md`](DEPLOYER.md), the 1-page deployer handbook.
- **New dev account from a laptop:** [`docs/deploy-dev-from-a-laptop.md`](docs/deploy-dev-from-a-laptop.md): the steps, then the reference (every context flag, the deploy lessons). `./scripts/deploy-dev.sh` is the only laptop deploy path (it reads the model ARN live).
- **What the first dev deploy proved (dated record):** [`docs/live-proof-2026-11-18.md`](docs/live-proof-2026-11-18.md).
- **Production:** [`DEPLOYER.md`](DEPLOYER.md). [`docs/manual-cdk-deployment.md`](docs/manual-cdk-deployment.md) holds the launch gate and the stop conditions.
- **Backstage install (both plugins):** [`frontend/packages/backstage-plugin-rag/README.md`](frontend/packages/backstage-plugin-rag/README.md).
- **Secrets & tokens for a new account:** [`docs/17_secrets_and_tokens.md`](docs/17_secrets_and_tokens.md).
- **Operations (kill-switch, alarms, re-ingest, rollback):** [`docs/RUNBOOK.md`](docs/RUNBOOK.md).
- **What can fail and what catches it:** [`docs/system/failure-modes.md`](docs/system/failure-modes.md).
- **Try the API by hand:** Bruno collection in `bruno/rag-system/` (see `bruno/README.md`).

> Deploys are **eu-west-1 only** (hard invariant). `RagRetrievalStack` needs `--context modelArn=<eu. inference-profile ARN>` on every deploy; the default is safe-but-closed. Laptop deploys dev only; prod goes through CI behind a manual-approval gate.

## Documentation

### Read the docs site on your machine

The docs are an MkDocs site with search, a menu and rendered diagrams. To open it:

1. Install the docs packages once (Python version in `.python-version`):
   ```bash
   python3 -m pip install -r requirements-docs.txt
   ```
2. From the repository root, start the site:
   ```bash
   mkdocs serve
   ```
3. Open http://127.0.0.1:8000 in a browser. Pages reload when you save a file.
4. Use the menus **Understand it** and **How it works**. Start with these pages:
   - [System map](docs/system/system-map.md): where each part lives.
   - [Code tour](docs/system/code-tour.md).
   - [Open suggestions](docs/research/scalability-review-2026-11-25.md): by part and priority.

Port 8000 busy? Run `mkdocs serve -a 127.0.0.1:8001`. The sun/moon icon (top right) switches between the
light and dark themes. `mkdocs build --strict` is the link check.

### Where to read

Start at [`docs/index.md`](docs/index.md) (the docs home: what the system is, what is live, and the reading map). Key entry points:

- [`docs/system/functional-requirements.md`](docs/system/functional-requirements.md) and [`docs/system/non-functional-requirements.md`](docs/system/non-functional-requirements.md) - the requirements, each with its evidence. [`docs/requirements.md`](docs/requirements.md) maps the old short IDs to them.
- [`AGENTS.md`](AGENTS.md) - agent rules and navigation; `CLAUDE.md` imports it.
- [`docs/decision-log.md`](docs/decision-log.md) - the numbered decisions; current status lives here and in the tickets under `.scratch/`.
- [`docs/01_architecture.md`](docs/01_architecture.md) - architecture, ports, CDK reality.
- [`docs/system/architecture.md`](docs/system/architecture.md) - the code-grounded reference; [`docs/system/data-flow-inventory.md`](docs/system/data-flow-inventory.md) - where personal data lives and for how long.
- [`docs/ci-pipeline.md`](docs/ci-pipeline.md) - the GitLab CI jobs, gates and variables (D-103).
- Handbook (every page, searchable): https://claude.ai/artifact/SaU8tapBJD6dJD9GUmT3w7. It is generated from this repository's Markdown.
- [`docs/system/code-tour.md`](docs/system/code-tour.md) - 1 question through the code, the seams, and where to change what.
- [`docs/system/alternatives-and-cost.md`](docs/system/alternatives-and-cost.md) - the AWS options we compared, and the cost model.
- [`docs/adr/`](docs/adr/) - the architecture decision records (authoritative when they conflict with prose).
- [`presentation/README.md`](presentation/README.md) - the 28-minute conference talk for engineers:
  26 slides in Slidev (`presentation/slidev/`), speaker notes on every slide, and a PDF fallback
  (`presentation/rag-system-talk.pdf`). [`presentation/qa-prep.md`](presentation/qa-prep.md) holds the
  20 hardest questions and the rehearsal plan.

## CI

The CI config is [`.gitlab-ci.yml`](.gitlab-ci.yml). [`docs/ci-pipeline.md`](docs/ci-pipeline.md) explains each job and gate. The production jobs run only when `DEPLOYMENT_ENABLED` is set, and never on a merge request (D-103). The pipeline has not run in GitLab yet. GitHub does not run `.gitlab-ci.yml`. CI status is in [`docs/decision-log.md`](docs/decision-log.md).
