# RAG System

Internal, org-wide, high-accuracy RAG over internal docs (GitLab and Confluence) on AWS **eu-west-1**. Colleagues ask natural-language questions in Backstage (a chat widget plus a backend plugin) and get grounded answers with citations, or a refusal. They can ask a follow-up question in the same conversation (D-120). A Bedrock Knowledge Base on S3 Vectors answers; a twice-daily sync exports changed Markdown and page text, and resumes a large first sync across runs. An org-wide daily question cap, monthly budget kill-switch and OpsAlerts alarms limit cost and failure. Decoupled application layer (ports/adapters); IaC in AWS CDK (TypeScript); ingestion in Python.

> **Status:** read [`docs/decision-log.md`](docs/decision-log.md) and the ticket `Status:` lines under `.scratch/`. This file does not hold status.

## Dev endpoints

In the default API protection mode `none`, `/query` is **public and unauthenticated** (ADR-0019); Backstage is the intended route, not an enforced boundary. The optional mode `secret-header` accepts only requests that carry the shared secret the Backstage backend plugin sends (ADR-0020). URLs and ids change on each recreate: read them from the stack outputs (`QueryApiEndpoint` on `RagRetrievalStack`, the CloudFront URL on `RagDocsStack` when deployed). To deploy to the company account, follow [`DEPLOYER.md`](DEPLOYER.md). For a dev account, follow [`docs/deploy-dev-from-a-laptop.md`](docs/deploy-dev-from-a-laptop.md).

The generation model is configuration (`modelArn`, D-45). The dev default is Claude Haiku 4.5 (Active). Sonnet 4.5 is Legacy and Bedrock refuses it (D-45, D-52).

## Architecture at a glance

- **Two-stack split (ADR-0016):** `RagIngestionStack` (corpus bucket, GitLab `.md`-only export + Confluence page-text export, exact-lookup table, S3 Vectors KB, Standard Step Functions sync, shared `OpsAlerts` SNS) and `RagRetrievalStack` (`/query` REST (public, ADR-0019), cost guard, `AnswerPolicy` (the one grounding check, D-49), audit, query console UI). One-way dependency via exported IDs.
- **Retrieval:** classic `VECTOR` KB on **S3 Vectors** (embedding model from context `embeddingModelArn`, default Titan V2, D-104; `RetrieveAndGenerate` + `eu.` Claude) behind `AnswerGenerationPort` (D-68), `RETRIEVAL_BACKEND` selects the engine. The `managed-kb` value is code only, deployed by no stack (ticket 61 decides its removal). An in-call input-output guardrail blocks prompt attacks and masks 9 types of personal data in answers (names are not masked, D-118); grounding stays one check in `AnswerPolicy` (D-99). An experimental Converse path (Retrieve, optional Rerank in eu-central-1, Converse) sits behind context `generationPath`, off by default (D-100).
- **Legacy stack:** the old single `RagStack`, its managed-KB custom resource and the `legacyStack` flag are deleted (D-109).
- **Access:** `/query` is an API Gateway REST API. Context `apiProtection` selects `none` (default: no authentication, ADR-0019) or `secret-header` (the shared `x-rag-proxy-secret`, ADR-0020). There is no IP allowlist and no per-user SSO; Backstage sign-in happens in the backend plugin. In mode `secret-header` a follow-up conversation belongs to the signed-in user; in mode `none` anyone who holds a session id can continue that conversation (D-122).
- **Backstage:** `@internal/plugin-rag` (a chat widget and an optional page) and `@internal/plugin-rag-backend` (sign-in check, then forward to the API) (D-90 to D-93).
- **Ingestion:** one Python engine for both sources (D-50) with change-only sync (D-77), state saved per project or space and a 15-minute exporter with a time budget (D-96). The project and space lists ship as files inside the exporter package, so a list change needs a redeploy (D-121). Known limit: a first GitLab sync of about 960 projects does not finish today, because the exporter lists every project before it saves anything ([ticket 69](.scratch/architecture-review-2026-11/issues/69-sync-parallel-exports-serial-ingestion.md), design v4, not built).
- **Cost and alerts:** org-wide daily question cap, monthly tag-scoped budget that trips the kill-switch, alert-only daily budget (D-84), and OpsAlerts alarms including `CapReached`, `PermanentRetrievalErrors`, `BreakerUnrecognised` and per-exporter budget stops (D-94, D-96, D-97).
- **Corpus rule:** index only content approved for org-wide employee retrieval.

## Repository layout

| Path | What |
|---|---|
| `infra/` | AWS CDK app - the stacks (`infra/app.ts`) + constructs |
| `src/` | Application layer (core / modules / adapters), TypeScript |
| `ingestion/` | Python exporters (GitLab, Confluence) |
| `eval/` | Answer and refusal regression harness through `/query` (D-83) |
| `frontend/` | Headless chat core + chat UI + Backstage frontend and backend plugins + standalone app (local dev harness only) |
| `bruno/` | Bruno collection to call the deployed API by hand (`bruno/README.md`) |
| `contracts/` | The wire contract, the source-record contract and the query Lambda env contract (`query-lambda-env.contract.json`, D-104), shared by code and tests |
| `deployment/` | The reviewed production context (`production.json`, no secrets) |
| `presentation/` | The 27-minute conference talk (a Slidev deck in `presentation/slidev/`, PDF copies beside it) and the Q&A preparation |
| `sample-corpus/` | Seed docs used for dev deploys |
| `docs/` | Full documentation set (start at [`docs/index.md`](docs/index.md)) |
| `scripts/` | `doctor.sh`, `deploy-dev.sh` (with `--preflight`), `deploy-production.ts`, `smoke.mjs` |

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

**`pnpm run check` alone is not "the repo is green".** It does not touch the frontend (separate
workspace, its own lockfile) or the documentation build - a broken doc link kept CI red for nine
commits before anyone ran `mkdocs`. The commands above are what CI runs. The subshells are
deliberate: each returns you to the repository root. Run `backstage:install` before
`backstage:check`: without it the check fails with "Cannot find module '@backstage/backend-plugin-api'".

**Read the test count, not just the exit code.** A truncated `node_modules` can make `pnpm run check`
exit non-zero having run *nothing* (`Test Files no tests`); `pnpm install --frozen-lockfile` fixes that. Compare
the count with the last green checkpoint, not with a number written here.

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

Start at [`docs/index.md`](docs/index.md) (the docs home: what the system is, what is live, and the reading map). Key entry points:

- [`docs/requirements.md`](docs/requirements.md) - the functional and non-functional requirements, each with its evidence.
- [`AGENTS.md`](AGENTS.md) - agent rules and navigation; `CLAUDE.md` imports it.
- [`docs/decision-log.md`](docs/decision-log.md) - the numbered decisions; current status lives here and in the tickets under `.scratch/`.
- [`docs/01_architecture.md`](docs/01_architecture.md) - architecture, ports, CDK reality.
- [`docs/system/architecture.md`](docs/system/architecture.md) - the code-grounded reference; [`docs/system/data-flow-inventory.md`](docs/system/data-flow-inventory.md) - where personal data lives and for how long.
- [`docs/ci-pipeline.md`](docs/ci-pipeline.md) - the GitLab CI jobs, gates and variables (D-103).
- Handbook (every page, searchable): https://claude.ai/artifact/SaU8tapBJD6dJD9GUmT3w7. It is generated from this repository's Markdown. The hand-written System Map is retired and archived at `docs/archive/rag-system-map-2026-11-18.html` (D-117).
- [`docs/system/code-tour.md`](docs/system/code-tour.md) - one question through the code, the seams and where to change what; [`docs/system/alternatives-and-cost.md`](docs/system/alternatives-and-cost.md) - the AWS options we compared and the cost model; [`docs/build-record-2026-11.md`](docs/build-record-2026-11.md) - the dated record of the November build.
- [`docs/adr/`](docs/adr/) - the architecture decision records (authoritative when they conflict with prose).
- [`docs/archive/15_production_readiness.md`](docs/archive/15_production_readiness.md) - the phased launch plan
  (scorecard, definition-of-done, owner-gated vs autonomous). **It predates D-26 and says so at the
  top (archived 2026-11-18): for *current* status read the decision log.**
- [`presentation/README.md`](presentation/README.md) - the 27-minute conference talk for engineers:
  22 slides in Slidev (`presentation/slidev/`), speaker notes on every slide, and a PDF fallback
  (`presentation/rag-system-talk.pdf`). [`presentation/qa-prep.md`](presentation/qa-prep.md) holds the
  12 hardest questions and the rehearsal plan. The earlier 20-minute HTML deck is archived at
  `docs/archive/presentation/rag-system-overview.html`.

## CI

The CI config is [`.gitlab-ci.yml`](.gitlab-ci.yml). [`docs/ci-pipeline.md`](docs/ci-pipeline.md) explains each job and gate. The production jobs run only when `DEPLOYMENT_ENABLED` is set, and never on a merge request (D-103). The pipeline has not run in GitLab yet. GitHub does not run `.gitlab-ci.yml`. CI status is in [`docs/decision-log.md`](docs/decision-log.md).
