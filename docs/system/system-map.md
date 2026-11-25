# System map

As of commit 424c97e, 2026-11-25.

One page to find where things live. The system has 3 parts and a support layer. Paths in backticks are
repo-relative (the convention of [architecture.md](architecture.md): code is cited by path, not by link).
Pages under `docs/` are links. Duplicate files named like `engine 2.py` are iCloud copies; ignore them.

## Flow

```mermaid
flowchart LR
  S["Sources<br/>GitLab, Confluence"] --> E["Exporters<br/>2 Python Lambdas"]
  E --> B["S3 corpus<br/>+ exact table"]
  B --> K["Bedrock KB<br/>S3 Vectors"]
  K --> Q["Query Lambda<br/>retrieve + answer gate"]
  Q --> A["API Gateway<br/>POST /query"]
  A --> U["UI<br/>Backstage plugins"]
  Q -.-> C["Cost, feedback, audit<br/>DynamoDB + CloudWatch Logs"]
```

A question travels right to left: UI, API, query Lambda, KB. IngestAll starts a KB sync from S3.

## Part 1: UI

**Purpose.** Show the chat to employees inside Backstage and send each question to the API with the right headers.

**AWS resources.** None for the chat itself (it runs inside Backstage). Dev only: static query console
(`queryConsole` is false in prod). Optional docs site `RagDocsStack` (CloudFront + S3), only with `--context docsStack=true`.

**Key files.**

- `frontend/` - own pnpm workspace
- `frontend/packages/rag-chat-core/` - RagClient, response types, answer view-model
- `frontend/packages/rag-chat-ui/` - React chat components
- `frontend/packages/backstage-plugin-rag/` - widget in Backstage
- `frontend/packages/backstage-plugin-rag-backend/` - backend proxy, adds `x-rag-user` and the proxy secret
- `frontend/apps/standalone/` - local dev harness, not deployed
- `infra/ui/` - dev query console

**Docs.** `frontend/AGENTS.md`; `frontend/packages/backstage-plugin-rag/README.md`;
`.scratch/architecture-review-2026-11/backstage-host-brief.md`; [code-tour.md](code-tour.md) steps 1 and 2.

**Decision IDs.** [D-60](../decision-log.md#d-60) view-model, [D-93](../decision-log.md#d-93) hashed user header,
[D-119](../decision-log.md#d-119) citation cards, [D-120](../decision-log.md#d-120) follow-up sessions,
[D-122](../decision-log.md#d-122) session bound to user.

## Part 2: Knowledge base and answer generation

**Purpose.** Take a question, retrieve passages from the Bedrock knowledge base, generate an answer, and pass it through the single answer gate.

**AWS resources.** Bedrock Knowledge Base on S3 Vectors (2 data sources, semantic chunking). API Gateway REST API and the
query Lambda (Node 24). Bedrock RetrieveAndGenerate with an `eu.` model profile, a guardrail, a reranker (eu-central-1).
DynamoDB cost table and feedback table (the exact table and freshness row are read here). CloudWatch Logs audit group.
Budgets circuit breaker Lambda.

**Key files.**

- `src/compose.ts` - the only place that names adapters
- `src/adapters/serving/entry.ts` - Lambda entry, `/query` or `/feedback`
- `src/modules/router/router.ts` - the one answer lane
- `src/modules/answering/answer-policy.ts` - `AnswerPolicy.finalise`, the grounding gate
- `src/modules/serving/handler.ts` - `handleQuery`, `statusForError`
- `src/modules/ports/` - 8 AWS-free interfaces
- `src/adapters/bedrock/s3-vectors-retrieval.ts` - the RetrieveAndGenerate call
- `src/adapters/dynamo/` - cost guard, freshness gate, exact lookup
- `infra/retrieval-stack.ts`, `infra/constructs/query-api-construct.ts`, `infra/constructs/s3-vectors-kb-construct.ts`, `infra/constructs/cost-control-construct.ts`
- `infra/prompts/generation-prompt.txt`
- `contracts/query-lambda-env.contract.json`, `contracts/query-response.contract.json`

**Docs.** `src/AGENTS.md`; [code-tour.md](code-tour.md); [architecture.md](architecture.md) sections 4 and 5;
[failure-modes.md](failure-modes.md); `docs/adr/0021-semantic-chunking-on-both-kb-data-sources.md`;
`docs/adr/0008-grounding-graceful-refusal-provisional-threshold.md`; `docs/adr/0020-api-protection-modes-none-and-secret-header.md`.

**Decision IDs.** [D-53](../decision-log.md#d-53) one lane, [D-75](../decision-log.md#d-75) stale index warns,
[D-95](../decision-log.md#d-95) secret header, [D-98](../decision-log.md#d-98) soft exact lookup,
[D-100](../decision-log.md#d-100) Converse adapter, [D-104](../decision-log.md#d-104) env contract,
[D-107](../decision-log.md#d-107) tagged model profile, [D-118](../decision-log.md#d-118) and
[D-125](../decision-log.md#d-125) PII lists, [D-122](../decision-log.md#d-122) session binding,
[D-127](../decision-log.md#d-127) dead code removed, [D-128](../decision-log.md#d-128) semantic chunking.

## Part 3: Ingestion

**Purpose.** Copy approved GitLab Markdown and Confluence pages into S3 (only changed content), then sync them into the knowledge base.

**AWS resources.** Corpus S3 bucket and exact-lookup DynamoDB table. 2 Python exporter Lambdas. 2 Step Functions machines:
ExportAll (with the schedule) and IngestAll. Source lease record, `SyncNoRedrive` managed policy, `OpsAlerts` SNS topic.

**Key files.**

- `ingestion/common/engine.py` - start with its docstring, the seam
- `ingestion/common/protocol.py` - the 5 actions the machines send
- `ingestion/common/lease.py` - only writer of the source record
- `ingestion/gitlab_export/adapter.py`, `ingestion/confluence_export/adapter.py`
- `infra/ingestion-stack.ts`
- `infra/constructs/export-all-construct.ts`, `infra/constructs/ingest-all-construct.ts`, `infra/constructs/sync-timing.ts`
- `infra/constructs/ingestion-construct.ts` (GitLab), `infra/constructs/confluence-ingestion-construct.ts`, `infra/constructs/python-export-lambda.ts`
- `contracts/sync-protocol.contract.json`, `contracts/source-record.contract.json`

**Docs.** `ingestion/AGENTS.md`; [architecture.md](architecture.md) section 5;
[13_connecting_data_sources.md](../13_connecting_data_sources.md);
`.scratch/architecture-review-2026-11/design-69-sync-shape-c-v5.md`; `docs/diagrams/`.

**Decision IDs.** [D-133](../decision-log.md#d-133) machines without a time budget, [D-135](../decision-log.md#d-135) dead code removed,
[D-131](../decision-log.md#d-131) protocol contract, [D-121](../decision-log.md#d-121) allowlist files,
[D-126](../decision-log.md#d-126) Confluence HTML, [D-70](../decision-log.md#d-70) lease,
[D-61](../decision-log.md#d-61) retries and pacer, [D-50](../decision-log.md#d-50) one engine,
[D-71](../decision-log.md#d-71) no attachments, [D-47](../decision-log.md#d-47) no Jira.

## Support

| Area | Purpose | Start here | IDs |
|---|---|---|---|
| Infra and deploy | CDK stacks, deploy scripts, production config | `infra/AGENTS.md`, `infra/app.ts`, `scripts/deploy-dev.sh`, `deployment/production.json`, `DEPLOYER.md`, [ci-pipeline.md](../ci-pipeline.md) | D-51, D-103, D-109 |
| Tests and fitness | Unit tests and architecture rules that change only with an ADR | `tests/AGENTS.md`, `tests/fitness/` | D-114, D-115 |
| Eval | Golden set and quality gate | `eval/AGENTS.md`, `eval/golden_set.json`, `eval/bars.json` | D-107 |
| Decisions | Why each choice was made; ADRs override prose | [decision-log.md](../decision-log.md), `docs/adr/`, `CONTEXT.md` | all |
| Operating | Alarms, first actions, failure catalogue | [RUNBOOK.md](../RUNBOOK.md), [failure-modes.md](failure-modes.md), [live-proof-2026-11-18.md](../live-proof-2026-11-18.md) | D-94, D-114 |
| Data and privacy | Personal data and retention | [data-flow-inventory.md](data-flow-inventory.md) | D-118 |
| Presentation | Talk slides and Q and A prep | `presentation/README.md`, `presentation/qa-prep.md`, `presentation/slidev/` | - |
| Tickets | Work queue: lowest ready ticket first | `.scratch/architecture-review-2026-11/spec.md`, `.scratch/architecture-review-2026-11/issues/`, [the plan](../plans/architecture-review-2026-11-plan.md) | - |
| API by hand | Bruno collection | `bruno/README.md` | - |

## Where to start

| Goal | Open |
|---|---|
| Learn the system fast | [code-tour.md](code-tour.md), then [architecture.md](architecture.md) |
| Find a word's meaning | `CONTEXT.md` |
| Pick the next piece of work | `.scratch/architecture-review-2026-11/issues/` |
| Deploy or configure | `DEPLOYER.md` |
| Respond to an alarm | [RUNBOOK.md](../RUNBOOK.md) |
| Check why something was decided | [decision-log.md](../decision-log.md) |
| Read the rules | `AGENTS.md` |
