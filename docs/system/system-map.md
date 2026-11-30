# System map

The system answers employees' questions from approved GitLab Markdown and Confluence pages. Each answer
has cited sources, or it is an honest refusal. It runs serverless on AWS in `eu-west-1`.

This page is the overview and the 1 home of the current status. It has 3 paths: question, sync and ops. Each
box names its code entry point as a file and a symbol. Paths in backticks are repo-relative (the
convention of [architecture.md](architecture.md): code is cited by path, not by link). Pages under `docs/`
are links. Files named like `engine 2.py` are iCloud copies; ignore them.

- Code reference, file by file: [architecture.md](architecture.md).
- All diagrams, including the AWS picture: [diagrams.md](diagrams.md).
- To find a document: the [home page](../index.md).
- Reach the docs assistant from Claude Code, Cursor or Kiro (dev-only test gateway): [how to connect](../connect-ai-coding-tool.md).

## Read this first: access and status

**The API has no authentication by default.** Context `apiProtection` has 2 modes (`infra/api-protection.ts`).
The default is `none`, an owner-accepted risk ([ADR-0019](../adr/0019-public-unauthenticated-query-api-no-ip-allowlist.md)).
`deployment/production.json` does not set it, so production also runs in mode `none` unless the deployer
changes it. In mode `none`:

- Anyone who has the API URL can ask questions. Through the answers and citations, that person can read
  the approved corpus. This is a confidentiality risk, not only a cost risk.
- Backstage is the intended route, but nothing enforces it. There is no IP allowlist and no resource policy.
- The stage throttle, the reserved concurrency of the query Lambda and the daily question cap limit cost
  and abuse. They do not limit who can read.
- A follow-up session is not bound to a user: whoever holds a session id can continue that conversation.
- The dev-only test MCP gateway is a second public route to `POST /query`, with no sign-in ([D-207](../decision-log.md#d-207); [how to connect](../connect-ai-coding-tool.md)).
- The risk is acceptable only because the corpus holds employee-readable content only
  ([ADR-0010](../adr/0010-index-only-employee-readable-corpus.md)).

Mode `secret-header` ([ADR-0020](../adr/0020-api-protection-modes-none-and-secret-header.md)) accepts only
requests with the shared `x-rag-shared-secret` header, which the Backstage backend plugin sends. In that mode
a follow-up session is bound to the user in `x-rag-user`. There is no SSO and no per-user authorization in
either mode.

**Status.** The 2 stacks run in the dev account (see below). Production is not deployed, and the GitLab CI
pipeline has not run. `deployment/production.json` still holds placeholder values.

## Where it runs

Live, read 2026-11-27. This is the only dev status block. Other pages link here and do not repeat it.

- **Dev runs older code than `main`.** On 2026-11-30 `main` renamed stored keys, error codes, the shared-secret
  header, sync-state and lock fields, env variables and context keys
  ([D-219](../decision-log.md#d-219) to [D-231](../decision-log.md#d-231)), with no compatibility code. The
  next dev deploy is a breaking change; its steps are in ticket 00f.

- Dev account: `RagIngestionStack` last deployed 2026-11-27 16:05 UTC and `RagRetrievalStack` 16:08 UTC, from commit `8c3f609`, with the
  cleanup of 2026-11-27 (no query console, 1 sync-state layout). The state prefix `ingestion-state/` was
  already empty, so no state reset was needed ([D-205](../decision-log.md#d-205)).
- Dev runs with context `gitlabProjects=meridian/handbook`, because the query Lambda does not start with no
  source (D-35). That project is not real: the GitLab export fails twice a day with `401` and emails the ops topic.
- Dev answer path: Converse, the only path (D-203). Retrieval is hybrid (D-235),
  with no reranker.
- Proven in dev (2026-11-26): a question, a guardrail block and an unknown session answer as designed.
  Proven in dev (2026-11-27): a Converse follow-up answers in context with a citation ([D-205](../decision-log.md#d-205)).
- Also in dev: the REGIONAL API with TLS 1.2 or 1.3 and access mode `BASIC`, and the feedback email
  function `FeedbackNotifyFn`. 1 email per thumbs-down is not yet proven `[VERIFY]`.
- Dev corpus: sample pages only, no real source. The Knowledge Base holds the 11 GitLab sample pages and
  10 Confluence sample pages under `confluence/`, loaded by hand. It has 0 exact-lookup rows. The last
  complete sync is 2026-11-18, so answers show "stale".
- Dev sync: the GitLab token gets HTTP 401. Only the ExportAll failure path ran (2026-11-26). IngestAll
  has not run.
- Not yet proven in dev: a delivered test alarm (the email subscription is confirmed), and tagged spend in
  Cost Explorer (the `project` cost tag is active).
- Dev daily cap: 40 questions, the code default (`DEFAULT_DAILY_CAP`, `infra/config.ts`). A plain
  redeploy keeps 40. Production cap: 125 (`deployment/production.json`).

## The 2 parts

[![Indexing prepares passages and answering searches them](../assets/slides/phases.png)](../assets/slides/phases.png)

[View the steps](../assets/slides/phases.gif)

The system has 2 parts. **Ingestion** copies approved documents into the Corpus bucket and keeps the index
up to date. **Answering** takes a question and returns an answer or a Refusal.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 50, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
    subgraph P1["Ingestion"]
        SRC[GitLab · Confluence<br/>changed documents only]
        BUCKET[(One engine · Corpus bucket + metadata files<br/>+ DynamoDB exact rows, source record)]
        KB[(Knowledge Base · S3 Vectors)]
    end

    subgraph P2["Answering"]
        API[REST /query<br/>audit record · error to HTTP status]
        ROUTER[freshness check · cost guard · exact lookup<br/>generate · Answer policy]
    end

    SRC --> BUCKET --> KB --> ROUTER
    BUCKET -.exact rows, freshness.-> ROUTER
    API -->|question| ROUTER
    ROUTER -->|one QueryOutcome -<br/>answer or Refusal +<br/>index| API
```

| Part | Step | Its job | Main code | Stack | Path on this page |
|---|---|---|---|---|---|
| Ingestion | Export | Reads only the changed documents of approved GitLab projects and Confluence spaces. | `ingestion/<source>_export/adapter.py` | `RagIngestionStack` | Path 2 (scheduler, ExportAll, exporters) |
| Ingestion | Indexing | 1 engine writes the documents to the Corpus bucket, with metadata files, exact rows and removal markers. The Knowledge Base indexes them. | `ingestion/common/engine.py`, the 2 sync machines | `RagIngestionStack` | Path 2 (IngestAll, Knowledge Base) |
| Answering | Answer path | Freshness check, cost guard, exact lookup, generation and the Answer policy give 1 outcome per question. | `src/modules/router/router.ts`, `src/modules/answering/answer-policy.ts` | `RagRetrievalStack` | Path 1 |
| Answering | API and chat UIs | The `/query` API writes the audit record and the response. The chat UIs draw the answer. | `src/modules/serving/handler.ts`, `frontend/` | `RagRetrievalStack`, Backstage plugins | Path 1 |
| Both | Controls | Alarms, budgets, Spend stop, Evaluation, audit, source eligibility | `infra/constructs/` | both | Path 3 |

**Why 2 parts.** Ingestion is not answering: the 2 parts fail and deploy apart. The answer path is
application code behind interfaces, not 1 Bedrock SDK call. The chat UIs call 1 API. They never call the
vector store or Bedrock. The RAG stages (retrieval, reranking, generation, answer policy) are in
[architecture.md](architecture.md) section 4.

## Stacks

The CDK entry point is `infra/app.ts` `buildApp`. Every stack deploys to eu-west-1.

| Stack | Owns | Entry point |
|---|---|---|
| `RagIngestionStack` | Corpus bucket, exact table, freshness table (also holds the source lock items), Knowledge Base on S3 Vectors with full-text search on the chunk text (custom resource `TextSearchConfig`), 2 exporter Lambdas (`SourceExportConstruct`), ExportAll with its schedule, IngestAll, `OpsAlerts` SNS topic, `SyncNoRedrive` policy | `infra/ingestion-stack.ts` `buildIngestionStack`, `IngestionStack` |
| `RagRetrievalStack` | API Gateway, query Lambda, guardrails, tagged model profiles, cost, feedback and conversation tables, audit log group, dashboard and alarms, Budgets and the Budget watcher, Cost Anomaly Detection, the feedback email (`FeedbackNotifyFn`), optional eval schedule, optional Bedrock invocation logging (context `invocationLogging`) | `infra/retrieval-stack.ts` `buildRetrievalStack`, `RetrievalStack` |
| `RagDocsStack` | This MkDocs site on CloudFront and S3. Only with `--context docsStack=true` | `infra/web-stack.ts` `buildDocsStack` |

`RagRetrievalStack` depends on `RagIngestionStack` in 1 direction only: the Knowledge Base id, the exact
table, the freshness table and its sources, the ops topic, and for hybrid search the vector index ARN and
the embedding model ARN. Source writes, deletes and indexing deploy together. Question traffic and spend
controls deploy apart from them. There is no chat UI stack: the standalone app in `frontend/apps/standalone/`
is a local dev harness.

## Flow

<div role="region" aria-label="The question and sync paths across AWS services. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/slides/architecture-full.png"><img src="../assets/slides/architecture-full.png" alt="The question and sync paths across AWS services" style="width: 1200px; max-width: none;"></a>
</div>

Scroll horizontally or open the image to read the diagram.

[View the steps](../assets/slides/architecture-full.gif)

The question path and the ops path. The query Lambda reads 2 DynamoDB tables, reads and writes the
conversation table, and writes 3 stores. A new thumbs-down in the feedback table starts
`FeedbackNotifyFn`, which emails `OpsAlerts`.

```mermaid
flowchart TD
  subgraph Question path
    FP["Backstage frontend plugin"] --> BP["Backstage backend plugin<br/>per-user limits"]
    BP --> AG["API Gateway<br/>POST /query"]
    AG --> QL["Query Lambda<br/>freshness, cost guard, exact lookup,<br/>generate, answer policy, audit"]
  end
  QL -->|"QueryVectors, hybrid<br/>(default)"| VI["S3 Vectors index"]
  QL -->|"reads and writes<br/>the last 3 turns"| CT["Conversation table"]
  QL -->|"reads"| RD["Exact table,<br/>freshness and control table"]
  QL -->|"writes"| WR["Cost table, feedback table,<br/>audit log group"]
  subgraph Ops path
    AL["CloudWatch alarms"] --> SNS["SNS OpsAlerts"]
    BU["AWS Budgets"] --> CB["Budget watcher"]
    CB --> KS["Spend stop item"]
  end
  subgraph Feedback email
    FN["FeedbackNotifyFn<br/>at most 25 emails a day"]
  end
  KS -.-> QL
  WR -.->|"feedback table stream,<br/>thumbs-down only"| FN
  FN --> SNS
```

The sync path. IngestAll calls the exporters too: `commit` writes the last complete sync.

```mermaid
flowchart TD
  GL["GitLab Markdown"] --> EX
  CF["Confluence pages"] --> EX
  SC["EventBridge Scheduler<br/>twice a day"] --> EA["ExportAll"]
  EA --> EX["Exporters<br/>GitLab, Confluence"]
  EX --> S3["S3 corpus<br/>+ exact table"]
  EA --> IA["IngestAll"]
  IA -->|"acquire, commit, release"| EX
  IA --> KB["Knowledge Base ingestion job<br/>S3 Vectors"]
  S3 -.-> KB
```

## Path 1: Question

**Purpose.** Show the chat inside Backstage, answer each question from the Knowledge Base, and pass
every answer through the single answer gate.

| Box | What it does | Entry point |
|---|---|---|
| Backstage frontend plugin | Chat widget and page. Keeps the conversation in memory. Citation cards show only the link. A "Related pages" list shows the exact-lookup links. | `frontend/packages/backstage-plugin-rag/src/plugin.ts` `RagChatWidget`, `RagPage`; UI `frontend/packages/rag-chat-ui/src/RagChat.tsx` `RagChat`; client `frontend/packages/rag-chat-core/src/client.ts` `RagClient` |
| Backstage backend plugin | Adds the hashed `x-rag-user` and, when `rag.sharedSecret` is set, `x-rag-shared-secret`. Forwards `x-rag-session-id`. On `/query`: 1 question in flight per user, 10 per minute with burst 5 per user, 18 in flight in total ([D-139](../decision-log.md#d-139) sizes them). Retries once when API Gateway answers 500 with its throttle body. | `frontend/packages/backstage-plugin-rag-backend/src/router.ts` `createRouter`, `createQueryLimiter`, `callApi` |
| API Gateway (REST) | `POST /query` and `POST /feedback`. REGIONAL endpoint, TLS 1.2 or 1.3. Stage throttle 3 rps, burst 10, best effort. A `THROTTLED` gateway response returns 429 with a contract body, kind `request/rate-limited`. No authorizer: mode `none` or `secret-header` (see the top of this page). | `infra/constructs/query-api-construct.ts` `QueryApiConstruct`; `infra/api-protection.ts` |
| Query Lambda | Node 24, 512 MB, timeout 25 s, reserved concurrency 20. Reads its env only through `contracts/query-lambda-env.contract.json` ([D-104](../decision-log.md#d-104) is the contract). | `src/implementations/serving/entry.ts` `handler`; `src/compose.ts` `createProductionApp`; `src/implementations/serving/lambda-handler.ts` `makeApiGatewayHandler`; `src/modules/serving/handler.ts` `handleQuery`, `statusForError` |
| Router, the 1 answer path | Every question takes the same path. Runs the steps in this order: freshness check, cost guard, exact lookup, generation, answer policy. | `src/modules/router/router.ts` `Router.run` |
| Freshness check | Reads the last complete sync of each source. One older than 48 h adds a stale warning to the answer; it does not refuse. Only the Content pause blocks every answer. | `src/implementations/dynamo/dynamo-freshness-check.ts` `DynamoFreshnessCheck` |
| Cost guard | 1 strongly consistent read of the Spend stop, then 1 conditional update of the day counter, no transaction ([D-138](../decision-log.md#d-138)). Over the cap or Spend stop set: 429. Cap: context `dailyCap` (values: `DEPLOYER.md`, "The file, filled"). | `src/implementations/dynamo/dynamo-cost-guard.ts` `DynamoCostGuard` (`authorizeAnswer`) |
| Exact lookup | Finds exact identifiers. A hit becomes a `related` link. When the lookup fails, the answer continues without links ([D-98](../decision-log.md#d-98)). | `src/implementations/dynamo/dynamo-exact-lookup.ts` `DynamoExactLookup` |
| Generation | Hybrid search on the S3 Vectors index (1 embedding, 1 `QueryVectors` with a vector and a keyword part), optional rerank in eu-central-1, then `Converse` with the tagged `eu.` model profile and the input-output guardrail. Follow-ups: the last 3 turns in `ConversationTable` ([retention](data-flow-inventory.md)). No second answer path (D-203), and no semantic retrieval mode (D-235). | `src/implementations/bedrock/converse-generation.ts` `ConverseGeneration`; `src/implementations/s3vectors/hybrid-retrieval.ts` `hybridRetriever`; `src/implementations/dynamo/dynamo-conversation-store.ts` `DynamoConversationStore` |
| Answer policy, the 1 grounding gate | Contextual grounding through the grounding guardrail. An ungrounded draft becomes a Refusal (ADR-0008). Non-answer check, on unless context `nonAnswerCheck=off`; when it fails, the answer continues unchecked. | `src/modules/answering/answer-policy.ts` `AnswerPolicy.finalise`; `src/implementations/bedrock/guardrails-grounding.ts` `GuardrailsGrounding`; `src/implementations/bedrock/bedrock-non-answer-check.ts` `BedrockNonAnswerCheck` |
| Audit log | 1 record per request in log group `/rag/audit-retrieval` ([retention](data-flow-inventory.md)). It holds the question text and the source IP. When the audit write fails, the answer is refused. | `src/modules/serving/handler.ts` `writeAudit`; `src/implementations/cloudwatch/cloudwatch-audit-log.ts` `CloudWatchAuditLog` |
| Feedback | `POST /feedback` stores 1 verdict per answer in the feedback table. | `src/modules/serving/feedback-handler.ts` `handleFeedback`; `src/implementations/dynamo/dynamo-feedback.ts` `DynamoFeedback` |
| Feedback email | A second Lambda, `FeedbackNotifyFn`, with its own wiring file. The feedback table stream starts it only for `verdict = down`. It sends 1 email per batch to `OpsAlerts`, at most 25 a UTC day: counter item `notify-cap#<date>` in the cost table. A failed batch goes to `FeedbackNotifyFailureQueue` (14 days). | `src/implementations/notify/feedback-notify-entry.ts` `handler`; `src/modules/serving/feedback-notify.ts` `notifyThumbsDown`; `src/implementations/dynamo/dynamo-notify-cap.ts` `DynamoNotifyCap`; `src/implementations/sns/sns-ops-notifier.ts` `SnsOpsNotifier`; CDK `infra/constructs/feedback-notify-construct.ts` `FeedbackNotifyConstruct` |

**Other files.** `src/modules/interfaces/` (10 AWS-free interface files); `contracts/query-response.contract.json`
(the wire contract); `frontend/apps/standalone/` (local dev harness, not deployed).

**Docs.** `src/AGENTS.md`; `frontend/AGENTS.md`; `frontend/packages/backstage-plugin-rag/README.md`;
[code-tour.md](code-tour.md); [architecture.md](architecture.md) sections 4 and 5;
[failure-modes.md](failure-modes.md); [ADR-0008](../adr/0008-grounding-graceful-refusal-provisional-threshold.md);
[ADR-0020](../adr/0020-api-protection-modes-none-and-secret-header.md).

## Path 2: Sync

**Purpose.** Copy approved GitLab Markdown and Confluence pages into S3 (only changed content), then
ingest them into the Knowledge Base. The 2 sync machines exist only when at least 1 source is configured
(context `gitlabProjects` or `confluenceSpaces`).

| Box | What it does | Entry point |
|---|---|---|
| EventBridge Scheduler | Starts ExportAll twice a day ([times](architecture.md#the-ingestion-path-end-to-end)). 1 missed run still leaves the index younger than the 48 h stale warning. | `infra/constructs/export-all-construct.ts` `ExportAll` (`CfnSchedule`); times `infra/constructs/sync-timing.ts` `SYNC_SCHEDULE_HOURS_UTC` |
| ExportAll | 1 parallel branch per source: acquire the source lock, export the batches, summarise. A timed-out batch makes the export incomplete, and the later batches still run. Then it starts IngestAll. No time budget ([D-133](../decision-log.md#d-133)). | `infra/constructs/export-all-construct.ts` `ExportAll`; steps `infra/constructs/sync-steps.ts` `exportBranch` |
| Exporters (2 Python Lambdas) | 1 per source, Python 3.14, 15 min, reserved concurrency 1. 5 protocol actions: `acquire`, `exportBatch`, `summarise`, `release`, `commit`. The project and space allowlists ship as files in the package. Each exporter reads and writes only its own corpus prefix and its own state key `ingestion-state/<source>/state.json`. | `ingestion/gitlab_export/handler.py` and `ingestion/confluence_export/handler.py` `lambda_handler`; `ingestion/common/handler.py` `run_export`; `ingestion/common/protocol.py` `run_action`; CDK `infra/constructs/source-export-construct.ts` `SOURCE_EXPORTS`, `SourceExportConstruct`; `infra/constructs/python-export-lambda.ts` |
| Engine and source adapters | 1 engine for every source. SHA-gated writes, removal markers, a checkpoint every 200 documents. | `ingestion/common/engine.py` `export_batch` (read its docstring first); `ingestion/gitlab_export/adapter.py`, `ingestion/confluence_export/adapter.py` |
| S3 corpus and exact table | Corpus bucket with prefixes `gitlab/` and `confluence/` and the sync state under `ingestion-state/`; the exact-lookup table. The source lock and the last complete sync live in the freshness table. | `infra/ingestion-stack.ts` `IngestionStack`; lock `ingestion/common/lock.py` `DynamoSourceLock` (the only writer) |
| IngestAll | Runs 1 Knowledge Base ingestion job at a time, commits the last complete sync and releases the lock. `GetIngestionJob` retries transient errors 4 times. An unknown job outcome keeps the lock until it expires ([D-134](../decision-log.md#d-134)). | `infra/constructs/ingest-all-construct.ts` `IngestAllConstruct` |
| Knowledge Base on S3 Vectors | 2 data sources with `SEMANTIC` chunking and the name suffix `-sem`. Embedding model from context `embeddingModelArn`, default Titan Text Embeddings V2, 1024 dimensions. | `infra/constructs/s3-vectors-kb-construct.ts` `S3VectorsKbConstruct` |

**Contracts.** `contracts/sync-protocol.contract.json` (actions, batch plan, rate limits);
`contracts/source-record.contract.json`.

**Docs.** `ingestion/AGENTS.md`; [architecture.md](architecture.md) section 5;
[13_connecting_data_sources.md](../13_connecting_data_sources.md); [diagrams.md](diagrams.md) sections 3 and 6;
`.scratch/architecture-review-2026-11/design-69-sync-shape-c-v5.md`.

## Path 3: Ops

**Purpose.** Tell the Owner when something breaks, and stop spend when the money limit is reached.

| Box | What it does | Entry point |
|---|---|---|
| CloudWatch alarms | Defined in 9 files: `observability-construct.ts`, `query-api-construct.ts`, `cost-control-construct.ts`, `feedback-notify-construct.ts`, `python-export-lambda.ts`, `export-all-construct.ts`, `ingest-all-construct.ts`, `ops-alarm.ts`, `s3-vectors-kb-construct.ts` (all in `infra/constructs/`). Alarms fire on the first event. The freshness alarm fires after 22 h without a heartbeat. | `infra/constructs/ops-alarm.ts` `opsAlarm`, `executionAlarms` |
| SNS `OpsAlerts` | The 1 ops topic for both stacks. Email subscription from context `opsAlertEmail`. It also carries the thumbs-down emails, with the attribute `source = feedback`. | `infra/ingestion-stack.ts` `IngestionStack` (`OpsAlerts`) |
| Dashboard | 1 dashboard: metrics from the audit record, `AWS/Bedrock` throttles, and cost widgets when every model in use has a price. 1 saved Logs Insights query lists the refused questions the corpus cannot answer; the RAG service owner runs it every Monday (`docs/RUNBOOK.md`). | `infra/constructs/observability-construct.ts` `ObservabilityConstruct` |
| AWS Budgets | Daily budget (default 20 USD) alerts only. Monthly budget at 100 % actual sets the Spend stop (values: `DEPLOYER.md`, "The file, filled"). Filter: cost tag `project=rag-system` (ADR-0018). Cost Anomaly Detection alerts `OpsAlerts` on an anomaly of 10 USD or more. | `infra/constructs/cost-control-construct.ts` `CostControlConstruct` |
| Budget watcher and Spend stop | Writes the Spend stop item in the cost table. The cost guard then returns 429 `cost/spend-stop`. The chat shows the title "Paused: spending limit". A person must clear the Spend stop. | `infra/lambdas/budget-watcher/index.ts` `handler`, `setSpendStop` |
| Eval schedule (optional) | Runs the Evaluation set (28 cases) through `/query` on a schedule; only with context `evalSchedule`. Each run spends daily-cap questions. Scoring can use the AgentCore Evaluations built-in judges, opt-in and offline: `eval/score.py --judge agentcore`. | `infra/constructs/evaluation-schedule-construct.ts`; `infra/lambdas/eval-runner/index.ts` |

**Docs.** [RUNBOOK.md](../RUNBOOK.md) (1 row per alarm); [failure-modes.md](failure-modes.md);
[architecture.md](architecture.md), "CloudWatch alarms"; [diagrams.md](diagrams.md) section 7.

## Design choices

| Concern | Current design | Why |
|---|---|---|
| CDK shape | 2 stacks (ADR-0016). | Ingestion and Answering fail and deploy apart. |
| Chunking, embedding, vector store | Bedrock KB on S3 Vectors (ADR-0017), `SEMANTIC` chunking (ADR-0021). | No vector cluster to operate; OpenSearch is excluded on cost. |
| Hybrid search and reranking | Hybrid search on S3 Vectors through `QueryVectors`, the default. Rerank is optional, in eu-central-1. | A KB on S3 Vectors has no hybrid search type, so the Lambda calls the index itself. eu-west-1 has no Bedrock reranker. |
| Answer generation | Behind `AnswerGeneration`. `ConverseGeneration` is the 1 production implementation; `FakeAnswerGeneration` is its test double. | 1 production implementation: a boundary interface, not a real choice of 2 (ADR-0012, D-203). |
| Sources | Custom export to S3 through 1 Python engine, 1 source adapter (`adapter.py`) per source. Confluence as rendered page HTML. No Jira, no attachments. | Bedrock KB has no GitLab connector; the Corpus bucket can be re-indexed. |
| Exact identifiers | DynamoDB exact index. Hits become `related` links, not Evidence. | Vector search is weak on exact IDs, flags, routes and error codes. |
| Cost | Org-wide daily cap, Spend stop, Budget watcher on the monthly budget (ADR-0005, ADR-0007). | No per-team cost logic (AGENTS.md rule 6). |
| Grounding | 1 `AnswerPolicy` on every path. The in-call guardrail does no grounding. | 1 refusal gate on every answer path (AGENTS.md rule 5). |
| Access control | API mode `none` by default; no document-level ACL (ADR-0010, ADR-0019). | Corpus is employee-readable only. See the top of this page. |
| KB resources | Every Bedrock KB is a native CloudFormation resource. | No custom resource for a KB (AGENTS.md rule 12). |

**AWS facts the design relies on.** A Bedrock KB on S3 Vectors caps custom metadata at 1 KB and 35 keys per
vector, not the raw S3 Vectors 2 KB and 50 keys. It has no `startsWith` or `stringContains` filter. Amazon
Rerank and Cohere Rerank do not list eu-west-1. Titan Text Embeddings V2 is supported for KB embeddings in
eu-west-1. The `eu.` inference profiles route only across EU Regions. `ApplyGuardrail` contextual grounding
needs the source, the query (the question) and the content to check. Model calls are metered by token; the budget still
needs a real bill to confirm the estimate.

## Risks and open items

- **Access.** Mode `none`, as stated at the top of this page.
- **Data governance.** The audit log keeps the raw question and the source IP. Deletion is by automatic
  expiry, and only the Owner's AWS role reads the audit logs, feedback table and corpus bucket (D-236).
  Source approval remains valid until withdrawal or a change of Content owner (D-233).
  See the [data-flow inventory](data-flow-inventory.md) for the remaining constraints.
- **Accuracy on the real corpus is unproven.** The Evaluation set has 28 starter cases over the sample corpus.
  The Deployer builds the real-corpus Evaluation set after the first sync (`DEPLOYER.md` section 5, check 8;
  D-226). The owner then sets the pass marks. The reranker decision is open (ticket 21).
- **Cost.** Model token rates are estimates until the first real bill (ticket 02).
- **Production.** The destination account needs model access, approved sources, a protected GitLab CI run,
  Backstage-host proof and the operational drills. The live KB lifecycle must be proven again there
  (ticket 00f).
- **Lock-in and black-box tuning.** The managed service owns chunking, embedding and indexing. The Corpus
  bucket and the generation interface reduce the lock-in. Exact lookup, the guardrails and the
  steps in the Audit record give control around the box.

## Support

| Area | Purpose | Start here |
|---|---|---|
| Infra and deploy | CDK stacks, deploy scripts, production config | `infra/AGENTS.md`, `infra/app.ts`, `scripts/deploy-dev.sh`, `deployment/production.json`, `DEPLOYER.md`, [ci-pipeline.md](../ci-pipeline.md) |
| Tests and architecture tests | Unit tests and architecture rules that change only with an ADR | `tests/AGENTS.md`, `tests/architecture/` |
| Evaluation | Evaluation set (28 cases) and pass marks; opt-in scoring with the AgentCore built-in judges; a script drafts Evaluation set candidates for the owner to approve (`eval/draft_evaluation_set.py`) | `eval/AGENTS.md`, `eval/evaluation_set.json`, `eval/pass_marks.json` |
| Decisions | Why each choice was made; ADRs override prose | [decision-log.md](../decision-log.md), `docs/adr/`, `GLOSSARY.md` |
| Data and privacy | Personal data and retention | [data-flow-inventory.md](data-flow-inventory.md) |
| Presentation | Talk slides and Q and A prep | `presentation/README.md`, `presentation/qa-prep.md`, `presentation/slidev/` |
| Tickets | Work queue: lowest ready ticket first | `.scratch/architecture-review-2026-11/spec.md`, `.scratch/architecture-review-2026-11/issues/`, [the plan](../plans/architecture-review-2026-11-plan.md) |
| API by hand | Bruno collection | `bruno/README.md` |

## References

- [Amazon Bedrock data source connectors](https://docs.aws.amazon.com/bedrock/latest/userguide/data-source-connectors.html)
- [Amazon S3 Vectors](https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors.html); [S3 Vectors with Bedrock KB](https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors-bedrock-kb.html); [S3 Vectors limitations](https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors-limitations.html)
- [CloudFormation Bedrock KnowledgeBase StorageConfiguration](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-properties-bedrock-knowledgebase-storageconfiguration.html)
- [Reranking Regions](https://docs.aws.amazon.com/bedrock/latest/userguide/rerank-supported.html); [KB supported models and Regions](https://docs.aws.amazon.com/bedrock/latest/userguide/knowledge-base-supported.html); [inference profiles](https://docs.aws.amazon.com/bedrock/latest/userguide/inference-profiles-support.html)
- [Amazon Bedrock pricing](https://aws.amazon.com/bedrock/pricing/)
