# RAG System

Internal, org-wide, high-accuracy RAG over internal docs (GitLab and Confluence) on AWS **eu-west-1**. Colleagues ask natural-language questions and get grounded answers with citations. Decoupled application layer (ports/adapters); IaC in AWS CDK (TypeScript); ingestion in Python.

> **Status:** the S3 Vectors engine (`RagIngestionStack` + `RagRetrievalStack`, ADR-0017) deploys to dev; the legacy `RagStack` still exists in `infra/app.ts` until ticket 25 deletes it. Current state: [`docs/decision-log.md`](docs/decision-log.md) (as of 2026-11-18) and [`docs/00_README.md`](docs/00_README.md).

## Dev endpoints

`/query` is **public and unauthenticated** (ADR-0019); Backstage is the intended route, not an enforced boundary. URLs and ids change on each recreate: read them from the stack outputs (`QueryApiEndpoint` on `RagRetrievalStack`, the CloudFront URL on `RagDocsStack` when deployed). To deploy to a new AWS account, follow [`docs/deploy-to-a-new-aws-account.md`](docs/deploy-to-a-new-aws-account.md).

The generation model is configuration (`modelArn`, D-45). The dev default is Claude Haiku 4.5 (Active). Sonnet 4.5 is Legacy and Bedrock refuses it (D-45, D-52).

## Architecture at a glance

- **Two-stack split (ADR-0016):** `RagIngestionStack` (corpus bucket, GitLab `.md`-only export + Confluence page-text export, exact-lookup table, S3 Vectors KB, Standard Step Functions sync, shared `OpsAlerts` SNS) and `RagRetrievalStack` (`/query` REST (public, ADR-0019), cost guard, `AnswerPolicy` (the one grounding check, D-49), audit, query console UI). One-way dependency via exported IDs.
- **Retrieval:** classic `VECTOR` KB on **S3 Vectors** (Titan V2 embeddings, `RetrieveAndGenerate` + `eu.` Claude) behind `AnswerGenerationPort` (D-68), alongside the legacy Managed KB adapter; `RETRIEVAL_BACKEND` selects.
- **Access:** `/query` is a public API Gateway REST API with no authentication (ADR-0019; the IP allowlist was removed). Backstage is the intended route, not an enforced boundary. No per-user SSO.
- **Corpus rule:** index only content approved for org-wide employee retrieval.

## Repository layout

| Path | What |
|---|---|
| `infra/` | AWS CDK app - the three stacks + constructs |
| `src/` | Application layer (core / modules / adapters), TypeScript |
| `ingestion/` | Python exporters (GitLab, Confluence) |
| `eval/` | Eval harness scaffold (golden set, scoring) |
| `frontend/` | Headless chat core + Backstage plugin + standalone app (local dev harness only) |
| `presentation/` | The 20-minute architecture talk - one self-contained HTML file, opens offline |
| `sample-corpus/` | Seed docs used for dev deploys |
| `docs/` | Full documentation set (start at [`docs/00_README.md`](docs/00_README.md)) |
| `scripts/` | `deploy-dev.sh`, `smoke.mjs`, seed sidecar gen |

## Quick start

```bash
pnpm install --frozen-lockfile
pnpm run check    # typecheck -> eslint -> mermaid lint -> vitest (unit + fitness) -> eval gate -> cdk synth
(cd ingestion && python3 -m unittest discover -s tests -t .)   # 238 tests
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
**81 files / 699 tests** (+1 todo) at the root.

## Deploy

- **Day-to-day / dev:** [`DEPLOY.md`](DEPLOY.md) - or the helper `./scripts/deploy-dev.sh` (reads the model ARN live).
- **Fresh production account:** [`docs/12_production_deployment.md`](docs/12_production_deployment.md).
- **Secrets & tokens for a new account:** [`docs/17_secrets_and_tokens.md`](docs/17_secrets_and_tokens.md).
- **Operations (kill-switch, alarms, re-ingest, rollback):** [`docs/RUNBOOK.md`](docs/RUNBOOK.md).

> Deploys are **eu-west-1 only** (hard invariant). `RagRetrievalStack` needs `--context modelArn=<eu. inference-profile ARN>` on every deploy; the default is safe-but-closed. Laptop deploys dev only; prod goes through CI behind a manual-approval gate.

## Documentation

Start at [`docs/00_README.md`](docs/00_README.md) (index + 30-second summary). Key entry points:

- [`AGENTS.md`](AGENTS.md) - agent rules and navigation; `CLAUDE.md` imports it.
- [`docs/decision-log.md`](docs/decision-log.md) - the numbered decisions; current status lives here and in the tickets under `.scratch/`.
- [`docs/01_architecture.md`](docs/01_architecture.md) - architecture, ports, CDK reality.
- [`docs/adr/`](docs/adr/) - the 18 architecture decision records (authoritative when they conflict with prose).
- [`docs/archive/15_production_readiness.md`](docs/archive/15_production_readiness.md) - the phased launch plan
  (scorecard, definition-of-done, owner-gated vs autonomous). **It predates D-26 and says so at the
  top (archived 2026-11-18): for *current* status read the decision log.**
- [`presentation/rag-system-overview.html`](presentation/rag-system-overview.html) - the 20-minute
  talk on what RAG is, how this system works, and the wider RAG landscape. Open it in any browser;
  no network, no build step. Press `N` for speaker notes, which carry the actual explanation - the
  slides deliberately do not. [`presentation/README.md`](presentation/README.md) is the presenter's
  guide and the record of what has been verified against the code.

## CI

The current CI config is [`.gitlab-ci.yml`](.gitlab-ci.yml) (validate-only: `pnpm run check`). Note: this repo is hosted on GitHub, which does **not** run `.gitlab-ci.yml` - there is no active CI here yet. Adding a `.github/workflows/` mirror is a pending task.
