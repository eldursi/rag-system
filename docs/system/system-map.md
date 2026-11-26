# System map

As of 2026-11-26: `main` with decisions up to D-178.

One page to find where things live. The system has 3 paths: query, sync and ops. Each box names its
code entry point as a file and a symbol. Paths in backticks are repo-relative (the convention of
[architecture.md](architecture.md): code is cited by path, not by link). Pages under `docs/` are links.
Duplicate files named like `engine 2.py` are iCloud copies; ignore them.
To find a document rather than code, use the [documentation map](../documentation-map.md).

## Where it runs

Live, read 2026-11-26. This is the only dev status block. Other pages link here and do not repeat it.

- Dev account: `RagIngestionStack` last deployed 2026-11-26 17:19 UTC, with full-text search on the vector
  index (D-180). `RagRetrievalStack` last deployed 2026-11-26 17:55 UTC.
- Dev answer path: the new default. The query Lambda reads `GENERATION_PATH` = `converse` and
  `RETRIEVAL_MODE` = `hybrid`, with no reranker (D-180). The live A/B ran before this deploy, on `semantic` and `hybrid`.
- Proven in dev (2026-11-26, after the fix below): a question, a follow-up in the same session, a
  guardrail block and an unknown session all answer as designed. The audit records show `retrievalMode`
  = `hybrid` and the same `sessionHash` on both turns; `ConversationTable` holds the 2 turns.
- Fixed in dev: the first deploy on the new default (17:55 UTC) gave every question 502 `retrieval/permanent`
  (`AccessDenied` on `s3vectors:QueryVectors`): the grant sat inside the `rerankerModelArn` check. The grant
  now depends only on hybrid running (`query-api-construct.ts`); redeployed the same evening.
- In dev since 2026-11-26: the REGIONAL API with TLS 1.2 or 1.3 and access mode `BASIC` (D-169, proven,
  D-180), and the feedback email function `FeedbackNotifyFn` (D-167; 1 email per thumbs-down not yet proven `[VERIFY]`).
- Dev corpus: sample pages only, no real source. The Knowledge Base holds the 11 sample pages, indexed with
  semantic chunking, and 10 Confluence sample pages under `confluence/`, loaded by hand (D-179). It has 0 exact-lookup rows. The index watermark is 2026-11-18, so answers show "stale".
- Dev sync: the GitLab token gets HTTP 401. Only the ExportAll failure path ran (2026-11-26, D-163).
  IngestAll has not run.
- Dev daily cap: 40 questions. The query Lambda reads `DAILY_CAP` = 40. It is also the code default
  (`DEFAULT_DAILY_CAP`, `infra/config.ts`, D-177), so a plain redeploy keeps 40.
- Production: not deployed; CI has not run. Production cap: 125 (D-147).

## Planes, paths and stages

The docs use 3 models of the same system. This table maps them. A plane is a part of the design (glossary: "Four planes").
A path is a part of this page. A stage is a step of the RAG pipeline in [architecture.md](architecture.md) section 4.

| Plane (glossary name) | Path on this page | Stages in architecture.md section 4 |
|---|---|---|
| 1. Source sync | Path 2: Sync (scheduler, ExportAll, exporters, engine) | Stage 1 Ingestion |
| 2. Document processing and indexing | Path 2: Sync (IngestAll, Knowledge Base) | Stage 2 Chunking, stage 3 Embedding, stage 4 Vector store |
| 3. Query pipeline | Path 1: Query (router, freshness gate, cost guard, exact lookup, generation, answer policy) | Stage 5 Retrieval, stage 6 Reranking, stage 7 Generation, stage 8 Answer policy |
| 4. Serving and interaction | Path 1: Query (Backstage plugins, API Gateway, query Lambda, audit, feedback) | None. This plane wraps stages 5 to 8. |
| Cross-cutting controls | Path 3: Ops (alarms, budgets, kill switch) | None |

Where the other views fit:

- The 6 views in [system diagrams](diagrams.md) draw all 4 planes: context, components, deployment, ingestion sequence, query sequence and data flow.
- The 3 journeys in [user journeys](journeys.md) follow people, not parts. The employee uses plane 4 and plane 3. The content owner feeds planes 1 and 2. The deployer and the owner set all planes.
- The 3 lanes of the [AWS picture](../aws-architecture.html) are data sources, `RagIngestionStack` (planes 1 and 2) and `RagRetrievalStack` (planes 3 and 4).

## Stacks

The CDK entry point is `infra/app.ts` `buildApp`. Every stack deploys to eu-west-1.

| Stack | Owns | Entry point |
|---|---|---|
| `RagIngestionStack` | Corpus bucket, exact table, freshness table (also holds the Source Lock items), Knowledge Base on S3 Vectors (full-text search on the chunk text through the custom resource `TextSearchConfig`, D-180), 2 exporter Lambdas, ExportAll with its schedule, IngestAll, `OpsAlerts` SNS topic, `SyncNoRedrive` policy | `infra/ingestion-stack.ts` `buildIngestionStack`, `IngestionStack` |
| `RagRetrievalStack` | API Gateway, query Lambda, guardrails, tagged model profiles, cost, feedback and conversation tables (`ConversationTable`, D-180), audit log group, dashboard and alarms, Budgets and circuit breaker, Cost Anomaly Detection, the feedback email (`FeedbackNotifyFn` on the feedback table stream, D-167), optional eval schedule, optional `InvocationLogging` (context `invocationLogging`, D-153) | `infra/retrieval-stack.ts` `buildRetrievalStack`, `RetrievalStack` |
| `RagDocsStack` | This MkDocs site on CloudFront and S3. Only with `--context docsStack=true` (D-51) | `infra/web-stack.ts` `buildDocsStack` |

`RagRetrievalStack` depends on `RagIngestionStack` in 1 direction only: the Knowledge Base id, the exact
table, the freshness table and its sources, the ops topic, and for hybrid search the vector index ARN and
the embedding model ARN (D-180).

## Flow

The query path and the ops path. The query Lambda reads 2 DynamoDB tables, reads and writes the
conversation table, and writes 3 stores. A new
thumbs-down in the feedback table starts `FeedbackNotifyFn`, which emails `OpsAlerts` (D-167).

```mermaid
flowchart TD
  subgraph Query path
    FP["Backstage frontend plugin"] --> BP["Backstage backend plugin<br/>per-user limits"]
    BP --> AG["API Gateway<br/>POST /query"]
    AG --> QL["Query Lambda<br/>freshness, cost guard, exact lookup,<br/>generate, answer policy, audit"]
  end
  QL -->|"QueryVectors, hybrid<br/>(default, D-180)"| VI["S3 Vectors index"]
  QL -.->|"RetrieveAndGenerate<br/>(rollback)"| KB["Knowledge Base<br/>S3 Vectors"]
  QL -->|"reads and writes<br/>the last 3 turns"| CT["Conversation table"]
  QL -->|"reads"| RD["Exact table,<br/>freshness and control table"]
  QL -->|"writes"| WR["Cost table, feedback table,<br/>audit log group"]
  subgraph Ops path
    AL["CloudWatch alarms"] --> SNS["SNS OpsAlerts"]
    BU["AWS Budgets"] --> CB["Circuit breaker"]
    CB --> KS["Kill switch item"]
  end
  subgraph Feedback email
    FN["FeedbackNotifyFn<br/>at most 25 emails a day"]
  end
  KS -.-> QL
  WR -.->|"feedback table stream,<br/>thumbs-down only"| FN
  FN --> SNS
```

The sync path. IngestAll calls the exporters too: `commit` writes the Source Watermark.

```mermaid
flowchart TD
  GL["GitLab Markdown"] --> EX
  CF["Confluence pages"] --> EX
  SC["EventBridge Scheduler<br/>03:00 and 12:00 UTC"] --> EA["ExportAll"]
  EA --> EX["Exporters<br/>GitLab, Confluence"]
  EX --> S3["S3 corpus<br/>+ exact table"]
  EA --> IA["IngestAll"]
  IA -->|"acquire, commit, release"| EX
  IA --> KB["Knowledge Base ingestion job<br/>S3 Vectors"]
  S3 -.-> KB
```

## Path 1: Query

**Purpose.** Show the chat inside Backstage, answer each question from the Knowledge Base, and pass
every answer through the single answer gate.

| Box | What it does | Entry point |
|---|---|---|
| Backstage frontend plugin | Chat widget and page. Keeps the conversation in memory (D-120). Citation cards show only the link (D-119). A "Related pages" list shows the exact-lookup links (D-160). | `frontend/packages/backstage-plugin-rag/src/plugin.ts` `RagChatWidget`, `RagPage`; UI `frontend/packages/rag-chat-ui/src/RagChat.tsx` `RagChat`; client `frontend/packages/rag-chat-core/src/client.ts` `RagClient` |
| Backstage backend plugin | Adds the hashed `x-rag-user` (D-93) and, when set, `x-rag-proxy-secret`. On `/query`: 1 question in flight per user, 10 per minute with burst 5 per user, 18 in flight in total (D-139). Retries a gateway 500 once (D-141). | `frontend/packages/backstage-plugin-rag-backend/src/router.ts` `createRouter`, `createQueryLimiter`, `callApi`; headers `apiProtection.ts` `protectRequest` |
| API Gateway (REST) | `POST /query` and `POST /feedback`. Stage throttle 3 rps, burst 10, best effort (D-139, D-141). A `THROTTLED` gateway response returns 429 with a contract body, kind `request/rate-limited` (D-143). Protection mode `none` or `secret-header` (ADR-0019, ADR-0020). Dev only: the query console on `GET /`. | `infra/constructs/query-api-construct.ts` `QueryApiConstruct`; `infra/api-protection.ts`; console `infra/ui/` |
| Query Lambda | Node 24, timeout 25 s, reserved concurrency 20. Reads its env through `contracts/query-lambda-env.contract.json` (D-104). | `src/adapters/serving/entry.ts` `handler`; `src/compose.ts` `createProductionApp`; `src/adapters/serving/lambda-handler.ts` `makeApiGatewayHandler`; `src/modules/serving/handler.ts` `handleQuery`, `statusForError` |
| Router, the 1 answer lane | Runs the steps in this order: freshness gate, cost guard, exact lookup, generation, answer policy (D-53). | `src/modules/router/router.ts` `Router.run` |
| Freshness gate | Reads the Source Watermarks. A watermark older than 48 h adds a stale warning to the answer (D-75). An urgent withdrawal pause blocks every answer. | `src/adapters/dynamo/dynamo-freshness-gate.ts` `DynamoFreshnessGate` |
| Cost guard | 1 strongly consistent read of the kill switch, then 1 conditional update of the day counter, no transaction (D-138). Over the cap or kill switch on: 429. Cap: context `dailyCap`, default 40 (`DEFAULT_DAILY_CAP`, the dev value, D-177), production 125 (D-147). | `src/adapters/dynamo/dynamo-cost-guard.ts` `DynamoCostGuard` |
| Exact lookup | Finds exact identifiers. A failed lookup fails soft (D-98). | `src/adapters/dynamo/dynamo-exact-lookup.ts` `DynamoExactLookup` |
| Generation | Default (D-180): hybrid search on the S3 Vectors index (1 embedding, 1 `QueryVectors` with a vector and a keyword part), optional rerank in eu-central-1, then `Converse` with the tagged `eu.` model profile (D-107) and the input-output guardrail (D-99, D-125). Follow-ups: the last 3 turns in `ConversationTable`, 24 h. Context `retrievalMode=semantic` uses the Knowledge Base `Retrieve`. Rollback `generationPath=retrieve-and-generate`: 1 `RetrieveAndGenerate` call with a Bedrock session (D-120, D-122) and the bundled prompt file (D-129). | `src/adapters/bedrock/converse-generation.ts` `ConverseGeneration`; `src/adapters/s3vectors/hybrid-retrieval.ts` `hybridRetriever`; `src/adapters/dynamo/dynamo-conversation-store.ts` `DynamoConversationStore`; rollback `src/adapters/bedrock/s3-vectors-retrieval.ts` `S3VectorsRetrieval`, prompt `infra/prompts/generation-prompt.txt` |
| Answer policy, the 1 grounding gate | Contextual grounding through the grounding guardrail. An ungrounded draft becomes a Refusal (ADR-0008). Optional answerability judge (context `answerabilityCheck`). | `src/modules/answering/answer-policy.ts` `AnswerPolicy.finalise`; `src/adapters/bedrock/guardrails-grounding.ts` `GuardrailsGrounding`; `src/adapters/bedrock/bedrock-answerability.ts` `BedrockAnswerability` |
| Audit log | 1 record per request in log group `/rag/audit-retrieval` (1 month). An answer fails closed when the audit write fails. | `src/modules/serving/handler.ts` `writeAudit`; `src/adapters/cloudwatch/cloudwatch-audit-log.ts` `CloudWatchAuditLog` |
| Feedback | `POST /feedback` stores 1 verdict per answer in the feedback table. | `src/modules/serving/feedback-handler.ts` `handleFeedback`; `src/adapters/dynamo/dynamo-feedback.ts` `DynamoFeedback` |
| Feedback email | A second Lambda, `FeedbackNotifyFn`, with its own composition root (D-167). The feedback table stream starts it only for `verdict = down`. It sends 1 email per batch to `OpsAlerts`, at most 25 a UTC day: counter item `notify-cap#<date>` in the cost table. A failed batch goes to `FeedbackNotifyFailureQueue` (14 days). Deployed in dev; the email is not yet proven `[VERIFY]`. | `src/adapters/notify/feedback-notify-entry.ts` `handler`; `src/modules/serving/feedback-notify.ts` `notifyThumbsDown`; `src/adapters/dynamo/dynamo-notify-cap.ts` `DynamoNotifyCap`; `src/adapters/sns/sns-ops-notifier.ts` `SnsOpsNotifier`; CDK `infra/constructs/feedback-notify-construct.ts` `FeedbackNotifyConstruct` |

**Other files.** `src/modules/ports/` (10 AWS-free port files); `contracts/query-response.contract.json`
(the wire contract); `frontend/apps/standalone/` (local dev harness, not deployed).

**Docs.** `src/AGENTS.md`; `frontend/AGENTS.md`; `frontend/packages/backstage-plugin-rag/README.md`;
[code-tour.md](code-tour.md); [architecture.md](architecture.md) sections 4 and 5;
[failure-modes.md](failure-modes.md); [ADR-0008](../adr/0008-grounding-graceful-refusal-provisional-threshold.md);
[ADR-0020](../adr/0020-api-protection-modes-none-and-secret-header.md).

**Decision IDs.** [D-53](../decision-log.md#d-53) one lane, [D-60](../decision-log.md#d-60) view-model,
[D-75](../decision-log.md#d-75) stale index warns, [D-93](../decision-log.md#d-93) hashed user header,
[D-95](../decision-log.md#d-95) secret header, [D-98](../decision-log.md#d-98) soft exact lookup,
[D-100](../decision-log.md#d-100) Converse option, [D-104](../decision-log.md#d-104) env contract,
[D-107](../decision-log.md#d-107) tagged model profile, [D-118](../decision-log.md#d-118) and
[D-125](../decision-log.md#d-125) PII lists, [D-119](../decision-log.md#d-119) citation cards,
[D-120](../decision-log.md#d-120) follow-up sessions, [D-122](../decision-log.md#d-122) session binding,
[D-127](../decision-log.md#d-127) dead code removed, [D-129](../decision-log.md#d-129) prompt file,
[D-138](../decision-log.md#d-138) cost guard without a transaction,
[D-139](../decision-log.md#d-139) backend limits and stage throttle,
[D-140](../decision-log.md#d-140) Backstage pins, [D-141](../decision-log.md#d-141) burst 10 and 1 retry,
[D-167](../decision-log.md#d-167) feedback email.

## Path 2: Sync

**Purpose.** Copy approved GitLab Markdown and Confluence pages into S3 (only changed content), then
ingest them into the Knowledge Base. The 2 sync machines exist only when at least 1 source is configured
(context `gitlabProjects` or `confluenceSpaces`).

| Box | What it does | Entry point |
|---|---|---|
| EventBridge Scheduler | Starts ExportAll at 03:00 and 12:00 UTC (D-137). | `infra/constructs/export-all-construct.ts` `ExportAll` (`CfnSchedule`); times `infra/constructs/sync-timing.ts` `SYNC_SCHEDULE_HOURS_UTC` |
| ExportAll | 1 parallel branch per source: acquire the Source Lock, export the batches, summarise. A timed-out batch makes the export incomplete, and the later batches still run (D-136). Then it starts IngestAll. | `infra/constructs/export-all-construct.ts` `ExportAll`; steps `infra/constructs/sync-steps.ts` `exportBranch` |
| Exporters (2 Python Lambdas) | 1 per source. 5 protocol actions: `acquire`, `exportBatch`, `summarise`, `release`, `commit`. | `ingestion/gitlab_export/handler.py` and `ingestion/confluence_export/handler.py` `lambda_handler`; `ingestion/common/handler.py` `run_export`; `ingestion/common/protocol.py` `run_action`; CDK `infra/constructs/ingestion-construct.ts`, `confluence-ingestion-construct.ts`, `python-export-lambda.ts` |
| Engine and adapters | 1 engine for every source (D-50). SHA-gated writes, Tombstones, a checkpoint every 200 documents. | `ingestion/common/engine.py` `export_batch` (read its docstring first); `ingestion/gitlab_export/adapter.py`, `ingestion/confluence_export/adapter.py` |
| S3 corpus and exact table | Corpus bucket with prefixes `gitlab/` and `confluence/`; the exact-lookup table. The Source Lock and the Source Watermark live in the freshness table. | `infra/ingestion-stack.ts` `IngestionStack`; lock `ingestion/common/lease.py` `DynamoSourceLease` (the only writer, D-70) |
| IngestAll | Runs 1 Knowledge Base ingestion job at a time, commits the Source Watermark and releases the lock. `GetIngestionJob` retries transient errors 4 times (D-136). | `infra/constructs/ingest-all-construct.ts` `IngestAllConstruct` |
| Knowledge Base on S3 Vectors | 2 data sources with semantic chunking and the suffix `-sem` (D-128). Titan Text Embeddings V2, 1024 dimensions. | `infra/constructs/s3-vectors-kb-construct.ts` `S3VectorsKbConstruct` |

**Contracts.** `contracts/sync-protocol.contract.json` (actions, batch plan, pacer rates);
`contracts/source-record.contract.json`.

**Docs.** `ingestion/AGENTS.md`; [architecture.md](architecture.md) section 5;
[13_connecting_data_sources.md](../13_connecting_data_sources.md);
`.scratch/architecture-review-2026-11/design-69-sync-shape-c-v5.md`; [diagrams](../diagrams/README.md).

**Decision IDs.** [D-47](../decision-log.md#d-47) no Jira, [D-50](../decision-log.md#d-50) one engine,
[D-61](../decision-log.md#d-61) retries and pacer, [D-70](../decision-log.md#d-70) Source Lock record,
[D-71](../decision-log.md#d-71) no attachments, [D-121](../decision-log.md#d-121) Allowlist files,
[D-126](../decision-log.md#d-126) Confluence HTML, [D-128](../decision-log.md#d-128) semantic chunking,
[D-131](../decision-log.md#d-131) protocol contract, [D-133](../decision-log.md#d-133) machines without a time budget,
[D-134](../decision-log.md#d-134) alert and hold, [D-135](../decision-log.md#d-135) dead code removed,
[D-136](../decision-log.md#d-136) batch timeout and job retries, [D-137](../decision-log.md#d-137) 12:00 run and 22 h alarm.

## Path 3: Ops

**Purpose.** Tell the operator when something breaks, and stop spend when the money limit is reached.

| Box | What it does | Entry point |
|---|---|---|
| CloudWatch alarms | Defined in 9 files: `observability-construct.ts`, `query-api-construct.ts`, `cost-control-construct.ts`, `feedback-notify-construct.ts`, `python-export-lambda.ts`, `export-all-construct.ts`, `ingest-all-construct.ts`, `ops-alarm.ts`, `s3-vectors-kb-construct.ts` (all in `infra/constructs/`). Alarms fire on the first event (D-94). The freshness alarm fires after 22 h of silence (D-137). | `infra/constructs/ops-alarm.ts` `opsAlarm`, `executionAlarms` |
| SNS `OpsAlerts` | The 1 ops topic for both stacks. Email subscription from context `opsAlertEmail`. It also carries the thumbs-down emails, with the attribute `source = feedback` (D-167). | `infra/ingestion-stack.ts` `IngestionStack` (`OpsAlerts`) |
| Dashboard | 1 dashboard: metrics from the audit record, `AWS/Bedrock` throttles, and cost widgets when every model in use has a price (D-153). 1 saved Logs Insights query lists the refused questions the corpus cannot answer; the RAG service owner runs it every Monday (D-171, `docs/RUNBOOK.md`). | `infra/constructs/observability-construct.ts` `ObservabilityConstruct` |
| AWS Budgets | Daily budget (default 20 USD) alerts only. Monthly budget (default 84 USD, D-178) at 100 % actual trips the kill switch (D-84). Filter: cost tag `project=rag-system` (ADR-0018). Cost Anomaly Detection alerts `OpsAlerts` on an anomaly of 10 USD or more. | `infra/constructs/cost-control-construct.ts` `CostControlConstruct` |
| Circuit breaker and kill switch | Writes the kill-switch item in the cost table. The cost guard then returns 429 `cost/kill-switch`. The chat shows the title "Service paused" (D-159). | `infra/lambdas/circuit-breaker/index.ts` `handler`, `engageKillSwitch` |
| Eval schedule (optional) | Runs the eval harness through `/query` on a schedule; only with context `evalSchedule` (D-83). Scoring can use the AgentCore Evaluations built-in judges, opt-in and offline: `eval/score.py --judge agentcore` (D-154, D-155). | `infra/constructs/evaluation-schedule-construct.ts`; `infra/lambdas/eval-runner/index.ts` |

**Docs.** [RUNBOOK.md](../RUNBOOK.md) (1 row per alarm, D-114, D-115); [failure-modes.md](failure-modes.md);
[architecture.md](architecture.md), "CloudWatch alarms".

**Decision IDs.** [D-76](../decision-log.md#d-76) one ops topic, [D-84](../decision-log.md#d-84) monthly budget trips the kill switch,
[D-94](../decision-log.md#d-94) alarms on the first event, [D-114](../decision-log.md#d-114) alarm names pinned,
[D-115](../decision-log.md#d-115) a runbook row per alarm, [D-167](../decision-log.md#d-167) feedback email.

## Support

| Area | Purpose | Start here | IDs |
|---|---|---|---|
| Infra and deploy | CDK stacks, deploy scripts, production config | `infra/AGENTS.md`, `infra/app.ts`, `scripts/deploy-dev.sh`, `deployment/production.json`, `DEPLOYER.md`, [ci-pipeline.md](../ci-pipeline.md) | D-51, D-103, D-109 |
| Tests and fitness | Unit tests and architecture rules that change only with an ADR | `tests/AGENTS.md`, `tests/fitness/` | D-114, D-115 |
| Eval harness | Golden set and quality bars; opt-in scoring with the AgentCore built-in judges (`eval/score.py --judge agentcore`); a script drafts golden-set candidates for the owner to approve (`eval/draft_golden_set.py`) | `eval/AGENTS.md`, `eval/golden_set.json`, `eval/bars.json` | D-83, D-107, D-155, D-172 |
| Decisions | Why each choice was made; ADRs override prose | [decision-log.md](../decision-log.md), `docs/adr/`, `CONTEXT.md` | all |
| Data and privacy | Personal data and retention | [data-flow-inventory.md](data-flow-inventory.md) | D-118 |
| Presentation | Talk slides and Q and A prep | `presentation/README.md`, `presentation/qa-prep.md`, `presentation/slidev/` | - |
| Tickets | Work queue: lowest ready ticket first | `.scratch/architecture-review-2026-11/spec.md`, `.scratch/architecture-review-2026-11/issues/`, [the plan](../plans/architecture-review-2026-11-plan.md) | - |
| API by hand | Bruno collection | `bruno/README.md` | - |

## Where to start

Use the "Who are you?" table on the [home page](../index.md). To find a document, use the [documentation map](../documentation-map.md).
