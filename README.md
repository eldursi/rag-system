# RAG System

Internal, org-wide, high-accuracy RAG over internal docs (GitLab, Confluence, Jira) on AWS **eu-west-1**. Colleagues ask natural-language questions and get grounded answers with citations. Decoupled application layer (ports/adapters); IaC in AWS CDK (TypeScript); ingestion in Python.

> **Status (2026-07-28):** the target **S3 Vectors engine** (`RagIngestionStack` + `RagRetrievalStack`, ADR-0017) is **deployed and live-verified in dev**. The legacy single-stack Managed KB (`RagStack`, live since 2026-06-23) keeps serving until a ~30-question side-by-side cutover spot check passes, then it is deleted. Full status lives in [`docs/PROJECT-PLAN.md`](docs/PROJECT-PLAN.md) and [`docs/00_README.md`](docs/00_README.md).

## Live endpoints (dev)

Shared dev account `284455008985`, eu-west-1. `/query` is **public and unauthenticated** (ADR-0019); Backstage is the intended route, not an enforced boundary. IDs change on each recreate; read them live from stack outputs.

| Surface | URL |
|---|---|
| `/query` API (`RagRetrievalStack`) | `https://zciuki7m21.execute-api.eu-west-1.amazonaws.com/prod/` |
| Docs site (`RagDocsStack`) | https://dmrk48kaxes01.cloudfront.net/ |
| Standalone chat app (`RagWebStack`) | https://d2d74m9yuabw9c.cloudfront.net/ |

Generation currently runs on Claude Sonnet 4.5 (Haiku 4.5 model access not yet enabled). Live deploy evidence: [`docs/STEP0_CONSOLE_GATE.md`](docs/STEP0_CONSOLE_GATE.md).

## Architecture at a glance

- **Two-stack split (ADR-0016):** `RagIngestionStack` (corpus bucket, GitLab `.md`-only export + Confluence multimodal export + BDA attachment extraction, exact-lookup table, S3 Vectors KB, Standard Step Functions sync, shared `OpsAlerts` SNS) and `RagRetrievalStack` (`/query` REST (public, ADR-0019), cost guard, Guardrail/`AnswerPolicy`, audit, query console UI). One-way dependency via exported IDs.
- **Retrieval:** classic `VECTOR` KB on **S3 Vectors** (Titan V2 embeddings, `RetrieveAndGenerate` + `eu.` Claude) behind `RetrievalPort`, alongside the legacy Managed KB adapter; `RETRIEVAL_BACKEND` selects.
- **Access:** `/query` is a public API Gateway REST API with no authentication (ADR-0019; the IP allowlist was removed). Backstage is the intended route, not an enforced boundary. No per-user SSO.
- **Corpus rule:** index only content approved for org-wide employee retrieval.

## Repository layout

| Path | What |
|---|---|
| `infra/` | AWS CDK app - the three stacks + constructs |
| `src/` | Application layer (core / modules / adapters), TypeScript |
| `ingestion/` | Python exporters (GitLab, Confluence, attachment extraction) |
| `eval/` | Eval harness scaffold (golden set, scoring) |
| `frontend/` | Headless chat core + standalone app + Backstage plugin |
| `presentation/` | The 20-minute architecture talk - one self-contained HTML file, opens offline |
| `sample-corpus/` | Seed docs used for dev deploys |
| `docs/` | Full documentation set (start at [`docs/00_README.md`](docs/00_README.md)) |
| `scripts/` | `deploy-dev.sh`, `deploy-web.sh`, `smoke.mjs`, seed sidecar gen |

## Quick start

```bash
pnpm install --frozen-lockfile
pnpm run check    # typecheck -> eslint -> mermaid lint -> vitest (unit + fitness) -> eval gate -> cdk synth
(cd ingestion && python3 -m unittest discover -s tests -t .)   # 189 tests
(cd eval      && python3 -m unittest discover -s tests -t .)   # 25 tests
mkdocs build --strict                                          # the ONLY check on documentation links
(cd frontend  && pnpm install --frozen-lockfile && pnpm run build && pnpm run lint && pnpm run typecheck && pnpm run test)
```

**`pnpm run check` alone is not "the repo is green".** It does not touch the frontend (separate
workspace, its own lockfile) or the documentation build - a broken doc link kept CI red for nine
commits before anyone ran `mkdocs`. The five commands above are what CI runs. The subshells are
deliberate: each returns you to the repository root.

**Read the test count, not just the exit code.** A truncated `node_modules` can make `pnpm run check`
exit non-zero having run *nothing* (`Test Files no tests`); `pnpm install --frozen-lockfile` fixes that. Expect
**60 files / 477 tests** at the root.

## Deploy

- **Day-to-day / dev:** [`DEPLOY.md`](DEPLOY.md) - or the helper `./scripts/deploy-dev.sh` (reads the model ARN live).
- **Fresh production account:** [`docs/12_production_deployment.md`](docs/12_production_deployment.md).
- **Secrets & tokens for a new account:** [`docs/17_secrets_and_tokens.md`](docs/17_secrets_and_tokens.md).
- **Operations (kill-switch, alarms, re-ingest, rollback):** [`docs/RUNBOOK.md`](docs/RUNBOOK.md).

> Deploys are **eu-west-1 only** (hard invariant). `RagRetrievalStack` needs `--context modelArn=<eu. inference-profile ARN>` on every deploy; the default is safe-but-closed. Laptop deploys dev only; prod goes through CI behind a manual-approval gate.

## Documentation

Start at [`docs/00_README.md`](docs/00_README.md) (index + 30-second summary). Key entry points:

- [`AGENTS.md`](AGENTS.md) - agent rules and navigation; `CLAUDE.md` imports it.
- [`docs/PROJECT-PLAN.md`](docs/PROJECT-PLAN.md) - execution board (single source of truth for progress).
- [`docs/01_architecture.md`](docs/01_architecture.md) - architecture, ports, CDK reality.
- [`docs/adr/`](docs/adr/) - the 18 architecture decision records (authoritative when they conflict with prose).
- [`docs/15_production_readiness.md`](docs/15_production_readiness.md) - the phased launch plan
  (scorecard, definition-of-done, owner-gated vs autonomous). **It predates D-26 and says so at the
  top: for *current* status read the board above, not this page.**
- [`presentation/rag-system-overview.html`](presentation/rag-system-overview.html) - the 20-minute
  talk on what RAG is, how this system works, and the wider RAG landscape. Open it in any browser;
  no network, no build step. Press `N` for speaker notes, which carry the actual explanation - the
  slides deliberately do not. [`presentation/README.md`](presentation/README.md) is the presenter's
  guide and the record of what has been verified against the code.

## CI

The current CI config is [`.gitlab-ci.yml`](.gitlab-ci.yml) (validate-only: `pnpm run check`). Note: this repo is hosted on GitHub, which does **not** run `.gitlab-ci.yml` - there is no active CI here yet. Adding a `.github/workflows/` mirror is a pending task.
