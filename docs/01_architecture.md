# Architecture overview: the 4 planes

The system answers employees' questions from approved GitLab Markdown and Confluence pages, with cited sources
or an honest refusal. It runs serverless on AWS in `eu-west-1`, in 4 planes that each have 1 job.

## 1. The 4 planes in 1 picture

A plane is a major part of the system with 1 job. The names follow the [glossary](CONTEXT.md), "Four planes".
Read the picture from the top: content comes in at plane 1, and a question comes in at plane 4.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 50, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
    subgraph P1["1 · Source sync"]
        SRC[GitLab · Confluence<br/>changed documents only]
    end

    subgraph P2["2 · Document processing and indexing"]
        SPINE[(One engine · S3 evidence + metadata files<br/>+ DynamoDB exact rows, source record)]
        KB[(Knowledge Base · S3 Vectors)]
    end

    subgraph P3["3 · Query pipeline"]
        ROUTER[freshness gate · cost guard · exact lookup<br/>generate · Answer policy]
    end

    subgraph P4["4 · Serving and interaction"]
        API[REST /query<br/>audit record · error to HTTP status]
    end

    SRC --> SPINE --> KB --> ROUTER
    SPINE -.exact rows, freshness.-> ROUTER
    API -->|query| ROUTER
    ROUTER -->|one QueryOutcome -<br/>answer or Refusal +<br/>index| API
```

| Plane | Its job | Main code | Stack |
|---|---|---|---|
| 1. Source sync | Reads only the changed documents of approved GitLab projects and Confluence spaces (D-77). | `ingestion/<source>_export/adapter.py` | `RagIngestionStack` |
| 2. Document processing and indexing | 1 engine writes S3 evidence, metadata files, exact rows and Tombstones. The Knowledge Base indexes them (D-50). | `ingestion/common/engine.py`, the 2 sync machines | `RagIngestionStack` |
| 3. Query pipeline | Freshness gate, cost guard, exact lookup, generation and the Answer policy give 1 outcome per question (D-69). | `src/modules/router/router.ts`, `src/modules/answering/answer-policy.ts` | `RagRetrievalStack` |
| 4. Serving and interaction | The `/query` API writes the audit record and the response. The chat screens draw the answer (D-60). | `src/modules/serving/handler.ts`, `frontend/` | `RagRetrievalStack`, Backstage plugins |

Cross-cutting controls apply to all 4 planes: CDK ownership, evaluation, observability, audit, source
eligibility, cost controls and future access control.

**Why 4 planes.** Source sync is not retrieval. Processing is not serving. The Query pipeline is application
code behind ports, not 1 Bedrock SDK call. The frontends call 1 API. They never call the vector store or
Bedrock.

Terms such as Tombstone, Knowledge Base, embedding, reranker and metadata file are defined in the
[glossary](CONTEXT.md). Each plane is drawn in detail on other pages:

| To see | Go to |
|---|---|
| What a person sees, step by step | [User journeys](system/journeys.md) |
| Planes 1 and 2: a sync run, as a sequence | [System diagrams](system/diagrams.md), section 4 |
| Planes 3 and 4: a question, as a sequence | [System diagrams](system/diagrams.md), section 5 |
| The sync machines, state by state | [Diagrams of sync, cost and deploy](02_architecture_diagrams.md), section 8 |

## 2. What each plane does

1. **Source sync.** It gets the latest approved content from GitLab and from custom Confluence-to-S3 page
    exports. The native Confluence connector is not used. It records the owner, the modified date, deletes,
    renames and the access status. There is no Jira source (D-47).
2. **Document processing and indexing.** It turns raw source content into documents that Bedrock can index.
    It handles the metadata files, the embeddings, the exact-index rows, the Tombstones and the Knowledge Base
    sync.
3. **Query pipeline.** It decides which evidence a question uses. It owns these steps:
    - freshness admission (only the operator pause blocks, D-75);
    - query classification and the exact-identifier `related` links (D-53);
    - hybrid retrieval (vector plus keyword search on S3 Vectors, D-180), metadata filters and the deprecation rule;
    - the citation check, the grounding check and the Refusal.

    A reranking stage is optional on the Converse path (context `rerankerModelArn`, D-100).

4. **Serving and interaction.** It exposes the controlled `/query` API. The frontends are the Backstage widget
    and page with their backend plugin, and a local standalone app (D-90). Each one calls that API. None talks
    to Bedrock or a vector store. A follow-up question sends the header `x-rag-session-id`. On the default
    path the query Lambda keeps the last 3 turns in `ConversationTable` (24 hours, D-180). On the rollback
    path a Bedrock session holds them. In mode `secret-header` the session belongs to 1 signed-in user (D-120, D-122).

## 3. The 2 stacks, the clients and the quality controls

The planes are 1 view. The deployed units are a second view: 2 stacks, the clients and the quality controls.
A stack is 1 group of AWS resources that deploys together.

| Part | What it holds | Planes | Why this boundary exists |
|---|---|---|---|
| `RagIngestionStack` (owns the evidence) | Exporters, S3 corpus, metadata, exact index, source-freshness controls, Bedrock Knowledge Base and the 2 sync machines | 1 and 2 | Source writes, deletes and indexing must move together. Query traffic must not change them. |
| `RagRetrievalStack` (owns the judgment) | `/query`, retrieval and grounding, cost controls, audit, feedback and the follow-up turns (`ConversationTable`, D-180) | 3 and 4 | Failures and spend controls that users see deploy apart from ingestion. |
| Clients | Backstage plugin, standalone SPA, or the same-origin diagnostic console | 4 | All clients use the controlled API. None gets direct Bedrock or datastore access. |
| Quality and operations | Tests, CloudWatch audit and alarms, SNS operations topic, runbooks, and the evaluation through `/query` (D-83; its bars are not set yet, ticket 13). Scoring can use the AgentCore built-in judges, opt-in (`eval/score.py --judge agentcore`, D-155) | All | A cited answer alone does not prove safe operation or useful quality. |

A bare `cdk synth` creates the 2 stacks `RagIngestionStack` and `RagRetrievalStack` (S3 Vectors engine,
ADR-0016, ADR-0017). `RagDocsStack` appears only with `--context docsStack=true` (D-51). There is no chat-app
stack.

**Stack ownership.** Ingestion and retrieval deploy separately.

- `RagIngestionStack` owns the source credentials, the source sync state, the S3 evidence, document processing,
  the exact index and the index sync.
- `RagRetrievalStack` owns API Gateway, the query Lambda, the query pipeline, the guardrails, the audit, the
  cost guard and user-facing serving.

---

## 4. Current status and scope

**This page describes the code in this repository. It does not claim which resources run in an AWS
account.** The current branch is verified locally only, and that does not authorise a deployment. For the
exact status, see [`docs/decision-log.md`](decision-log.md). For the remaining work, see the tickets under
`.scratch/`. The 2 target stacks run in the dev account (first dated proof: [live proof](live-proof-2026-11-18.md)).
What dev runs now, and its open faults, is in 1 place: the [system map, "Where it runs"](system/system-map.md#where-it-runs).
No production account is deployed.

The service accepts a question at `/query`. It returns grounded citations or a refusal.

## 5. AWS services and their justification

| Service | Role in this implementation | Why it is used / deliberate limit |
|---|---|---|
| Amazon Bedrock Knowledge Bases + S3 Vectors | Managed chunking (`SEMANTIC`, ADR-0021), embedding (model from context `embeddingModelArn`, default Titan Text Embeddings V2, D-104) and vector storage over the S3 corpus. The query Lambda calls the S3 Vectors index for hybrid search (vector plus BM25 keyword, D-180). | No vector cluster to operate, and the S3 evidence spine stays. The KB has no hybrid search type on S3 Vectors, so our code calls `QueryVectors` itself. There is no in-region reranker. The Converse path can rerank in eu-central-1 with context `rerankerModelArn` (D-100). |
| Amazon S3 | Private corpus of GitLab Markdown, Confluence rendered HTML (D-126) and typed metadata files | Cheap, durable source-of-truth evidence that can be re-indexed. Public access is blocked and SSL is enforced. |
| AWS Lambda | Node query and API functions, Python source exporters | Fits bounded request and export tasks without an always-on service. The query Lambda is capped at 25 seconds and keeps time for the audit write. |
| AWS Step Functions Standard | The 2 sync machines (D-133). ExportAll exports every source (1 branch per source). IngestAll then runs the ingestion job, polls to a final status and commits each source. The exporter Lambda's `commit` and `release` actions hold the lock and the watermark (D-70). | Durable orchestration and polling for up to 24 hours exceed Express limits. It prevents overlapping source writers. It does not make an incomplete export fresh. |
| Amazon DynamoDB | Exact identifiers, source watermark, pause and lock control, daily cost guard, feedback, and the follow-up turns of the Converse path (`ConversationTable`, TTL 24 h, D-180) | Pay-per-request state with conditional and transactional writes. These protect exact lookups, the withdrawal pause, overlap exclusion and spend admission. The cost guard uses no transaction (D-138); the sync lock commit does. Exact reads are strongly consistent. Every question uses the daily cap (D-53). |
| API Gateway REST | `POST /query`, `POST /feedback`, and the same-origin `GET /` diagnostic UI (dev only) | 1 controlled browser boundary. Context `apiProtection` is `none` (default, ADR-0019) or `secret-header` (ADR-0020). Cross-origin browser access is off unless exact trusted origins are set. This is not SSO. |
| CloudWatch Logs and metrics + SNS | 1-month audit and operational retention, and operations notices | Makes request outcomes and failures visible. The freshness heartbeat is sent only after the durable watermark write. |
| AWS Budgets + dedicated SNS + breaker Lambda | Project-tagged monthly cost backstop that latches the DynamoDB kill switch. A daily budget and an anomaly monitor only alert (D-84). | A second, independent spend limit. The topic policy and the breaker check the source. The kill switch needs an explicit reset. |
| Secrets Manager | GitLab PAT and Confluence credentials | Keeps source credentials out of CDK context and source control. |
| EventBridge Scheduler | 1 schedule starts ExportAll at 03:00 and 12:00 UTC (D-137) | No always-on scheduler. Retries go to a dead-letter queue. |
| Amazon Bedrock AgentCore Evaluations | Offline, opt-in judge: `eval/score.py --judge agentcore` runs 4 built-in judges on a run's output (D-154, D-155) | A managed judge, with no code to keep. It deploys no infrastructure. |
| AWS KMS + Bedrock invocation logging | Opt-in (context `invocationLogging=on`, D-153): Bedrock logs each model call to `/rag/bedrock-invocations`, encrypted with its own KMS key | The records hold prompts and answers, so they get a KMS key, 30-day retention and masking. Off by default. |
| CloudFront | Serves this docs site from a private S3 bucket, only in `RagDocsStack` (`--context docsStack=true`, D-51) | No public bucket. Not part of the query path. |
| Bedrock Guardrails | 2 guardrails. The grounding guardrail checks each answer after generation (`ApplyGuardrail`). The input-output guardrail runs inside the generation call: `Converse` by default, `RetrieveAndGenerate` on the rollback (D-180). It blocks prompt attacks and harmful questions. It masks 6 types of personal data in answers, not names, emails, phones or usernames (D-99, D-118, D-125; deployed to dev 2026-11-25). | 1 grounding check gives the same refusal gate on every answer path. Its threshold still needs real evaluation data. Context `guardrailTier` picks `classic` (default) or `standard`. |

## 6. Current runtime contract

- **Query Lambda:** Node.js 24, 512 MB, reserved concurrency 20, **25-second** timeout. The deadline uses the
  remaining invocation time. It keeps 4 seconds for serialisation and the required audit write. A deadline
  returns an audited, typed HTTP 504.
- **Export Lambdas:** Python 3.14, 15 minutes (the Lambda maximum), reserved concurrency 1. The sync machines
  ExportAll and IngestAll (D-133) call them 1 batch at a time, with no time budget. A batch saves its progress
  every 200 documents. So a first GitLab import of about 960 projects ends in 1 run of about 6 hours. The
  project and space lists ship as files in the exporter package (D-121).
- **API:** no IP allowlist. Mode `none` is public and has no authentication (ADR-0019). Mode `secret-header`
  accepts only requests with the shared `x-rag-proxy-secret` (ADR-0020). CORS is sent only for configured,
  exact trusted origins. No wildcard origin is set by default.
- **Freshness:** a stale, missing or partial watermark does not refuse. The answer carries
  `index: { updatedAt, stale, partial }` (D-75). Only the operator pause blocks every answer.
- **Cost:** the default shared question cap is **10 per UTC day**. Every question is generated and counted
  (D-53). The kill switch still protects the controlled query path.

## 7. What remains unproven or unfinished

The destination account still needs model access, approved source configuration, protected GitLab CI
execution, Backstage-host proof and the documented operational drills. The sync runs twice a day (03:00 and
12:00 UTC, `SYNC_SCHEDULE_HOURS_UTC`). 1 failed run leaves the index about 24 hours old. That is inside the
48-hour stale-index warning (`indexWarnAfterHours`, D-75). For the current list, see `docs/decision-log.md`.

Open verification items:

- Accuracy on the real corpus: the owner golden set and bars (ticket 13), and the retrieval accuracy decision
  (ticket 21).
- Cost: compare the estimate with the first real bill or Cost Explorer (ticket 02).
- Target account: prove the live `S3_VECTORS` KB lifecycle and model access again in the destination account
  (ticket 00f).

---

## 8. One-paragraph rationale

OpenSearch is excluded on cost. S3 Vectors gives managed
vector storage, similarity search, metadata filters and Bedrock Knowledge Bases integration. Since
16 Nov 2026 it also has full-text and hybrid search, which the query Lambda calls itself (D-180, ADR-0017
amendment). No reranker in eu-west-1 stays an accepted handicap (ADR-0017 risk). The durable
architecture is these 5 parts: the S3 evidence spine, the metadata contract, the query pipeline, the
evaluation harness and CDK stack ownership.

## 9. Verified facts this architecture relies on

This section keeps only the facts that affect architecture decisions. Low-level API shapes belong in code
comments, tests or ADRs.

### Source connector facts

- Bedrock Knowledge Bases documents S3, Confluence, SharePoint, Salesforce, Web Crawler and Custom data
  sources. It does not list GitLab or Jira. GitLab needs a custom exporter into S3. There is no Jira source
  (D-47).
- The native Confluence connector is not used. This system uses a custom Confluence-to-S3 export of rendered
  page HTML (D-50, D-126). Images, attachments, PDFs, audio and video are not exported (D-71).
- Multimodal content is supported only with S3 and custom data sources (an AWS fact). This system does not
  ingest multimodal content, and it does not use Bedrock Data Automation (D-71).

### S3 Vectors and model facts (checked again against AWS documentation on 2026-07-13)

- **S3 Vectors is GA in eu-west-1.**
- **Native provisioning shapes exist end to end.** CloudFormation `AWS::Bedrock::KnowledgeBase` accepts
  `Type: S3_VECTORS` + `S3VectorsConfiguration`. The `AWS::S3Vectors` L1s ship in aws-cdk-lib ≥ 2.260.0
  (installed in this repo).
- **A Bedrock KB on S3 Vectors has no `HYBRID` search type.** The S3 Vectors index itself has full-text and
  hybrid search (`QueryVectors` with `queryTexts`) since 16 Nov 2026. The query Lambda calls it directly
  (checked 2026-11-26, D-180).
- **Through Bedrock Knowledge Bases, custom metadata is capped at 1 KB and 35 keys per vector.** The looser
  raw-service limits (2 KB filterable, 40 KB total, 50 keys) do not apply here (D-25). There are no
  `startsWith` or `stringContains` filters, and embeddings are float32 only.
- **No Bedrock reranking in eu-west-1.** Amazon Rerank 1.0 and Cohere Rerank 3.5 do not list Ireland. This is
  an accepted handicap of the chosen S3 Vectors engine (ADR-0015, ADR-0017).
- **Titan Text Embeddings V2 is supported for KB embeddings in eu-west-1.** Claude Haiku 4.5 is reachable
  through the `eu.` cross-region inference profile, which routes across EU regions.
- `ApplyGuardrail` contextual grounding needs the grounding source, the query and the content to check.
- AWS APIs expose retrieval-time user context for access-aware retrieval. The MVP does not use
  document-level ACL filters: indexed content must be employee-readable, and `/query` has no per-user
  identity.

### Pricing facts

- Knowledge Base cost has a retrieval part and an indexed-storage part. Model calls are metered by token.
- The final budget decision still needs a real bill or a Cost Explorer comparison.

## 10. CDK and infrastructure reality

AWS CDK is the source of truth. Most infrastructure is plain CDK: S3, DynamoDB, Lambda, Step Functions,
EventBridge, API Gateway, IAM, Secrets Manager, CloudWatch and Bedrock Guardrails.

Every Bedrock Knowledge Base is a native CloudFormation resource. A future Managed KB uses native
CloudFormation: `AWS::Bedrock::KnowledgeBase` with `Type: MANAGED` (ADR-0011 amendment, `AGENTS.md` rule 12).
Never write a custom resource for it.

## 11. Design choices per concern

| Concern | Current design |
|---|---|
| CDK shape | 2 stacks: `RagIngestionStack` and `RagRetrievalStack` (ADR-0016). |
| Chunking, embedding, vector store | Bedrock KB on S3 Vectors (ADR-0017), `SEMANTIC` chunking (ADR-0021). |
| Hybrid search and reranking | Hybrid search on S3 Vectors through `QueryVectors`, the default (`retrievalMode`, D-180). Rerank is optional, in eu-central-1 (D-100). |
| Answer generation | Behind `AnswerGenerationPort` (D-68). `ConverseGeneration` is the default (D-180). `S3VectorsRetrieval` is the rollback (D-100). |
| Confluence ingestion | Custom Confluence-to-S3 export of rendered page HTML for every space (D-50, D-126). |
| GitLab ingestion | Custom export to S3 through the shared Python engine. Step Functions owns the downstream sync (D-133). |
| Exact-identifier lookup | DynamoDB exact index, because vector retrieval is weak on exact IDs, flags, routes and error codes. Hits become `related` links (D-53). |
| Jira | No Jira source ([D-47](decision-log.md#d-47)). |
| Cost cap | Org-wide cap, kill switch, and a check against the measured bill. Every question counts against the cap (D-53). |
| Evaluation harness | Every case runs through `/query` (D-83). Scoring can use the AgentCore built-in judges, opt-in (`eval/score.py --judge agentcore`, D-155). It gates the **org-wide rollout** once the owner sets the golden set and bars (ticket 13). |
| Grounding check | 1 `AnswerPolicy` on every path. No in-call grounding guardrail ([D-49](decision-log.md#d-49)). The in-call input-output guardrail does no grounding (D-99, D-180). |
| Document-level access control | None. All indexed docs are employee-readable (ADR-0010). Keep restricted content out of the index until per-user identity and document-level filters are designed and proven. |

## 12. The decoupling design (so you can change things around)

Answer generation goes through `AnswerGenerationPort` (D-68). **Ports** define contracts. **Adapters** hold the
AWS specifics. 2 adapters can deploy:

- `ConverseGeneration`, the default, is in `src/adapters/bedrock/converse-generation.ts` (D-100, D-180).
  It retrieves with hybrid search (`src/adapters/s3vectors/hybrid-retrieval.ts`) or the KB `Retrieve`.
- `S3VectorsRetrieval`, the rollback, calls `RetrieveAndGenerate`.

`GENERATION_PATH` (context `generationPath`) picks 1 of the 2. Unset means `converse`. So `AnswerGenerationPort` stays a real seam.

**Terms used in these docs and the architecture reviews:**

- **Module:** a unit of code with an interface (what callers see) and an implementation (what it hides). A
  **deep** module hides a lot behind a small interface. A **shallow** module's interface is nearly as complex
  as its implementation, so it earns little.
- **Interface:** the surface a caller depends on: the method signatures and types, not the implementation.
- **Port:** an interface in `src/core` or `src/modules` with **no AWS types**. It says *what* the app needs
  (for example "retrieve evidence"), not *how*. It is the stable contract.
- **Adapter:** a concrete implementation of a port in `src/adapters`. It holds the AWS specifics (for example
  `S3VectorsRetrieval` calls `RetrieveAndGenerate`). A **fake** adapter is a test double, not a production
  implementation.
- **Seam:** a point where you can swap 1 implementation for another without changing callers. A port is a
  seam. A seam is **real** when it has 2 genuine production adapters. `AnswerGenerationPort` **is a real seam**
  between `ConverseGeneration` and `S3VectorsRetrieval` (D-100, D-180). A fake never counts as a production adapter.
- **Leverage:** how many call sites 1 interface change reaches. **Locality:** related logic, and so its bugs,
  stays in 1 module instead of many.

**Ports (stable, no AWS types in core):**

- `AnswerGenerationPort.generate(query) -> Result<Draft, RetrievalError>` (D-68). A `Draft` holds the generated
  text, the Evidence and the retrieval trace. There is 1 adapter per generation path (`ConverseGeneration`,
  `S3VectorsRetrieval`). `Query` carries filters, freshness and deprecation requirements, and an optional
  `userId`. The MVP does not use `userId`: ADR-0010 excludes restricted content, and ADR-0019 has no per-user
  authentication.
- `ExactLookupPort.lookup(identifiers) -> Result<ExactMatch[], LookupError>`: DynamoDB adapter.
- `CostGuardPort.authorizeAgenticCall() -> Result<Authorization, CostGuardError>`: **1 domain-specific method
  (ADR-0007, ADR-0012).** It checks and counts against the org-wide daily question cap (default 40 per UTC
  day, D-177; every question counts, D-53). It is **not** `reserve` and `reconcile`. Every fresh execution, a client
  retry too, uses 1 allowance. Request keys stay audit correlation, outside this port. It has a DynamoDB
  adapter and a fake (external-boundary port). The kill switch and the Budgets alarm sit beside it.
- `AuditLogPort.recordQuery(event) -> Result<void, AuditLogError>`: **external-boundary port (ADR-0012).** It
  writes the source IP, timestamp, query text, routed Tier, outcome and status, and error kind to CloudWatch.
  The MVP needs it because it has no SSO or per-user audit.
- Grounding and the graceful Refusal live in the **`AnswerPolicy` module** (`src/modules/answering`). It
  applies the guardrail on every path (section 15). It is *not* a generation-backend port (ADR-0012).
- `ConversationStorePort.recent(sessionId)` and `save(sessionId, turns)`: the follow-up turns of the
  Converse path. It has a DynamoDB adapter and a fake. A fault fails soft (D-180).
- Ingestion is not a TypeScript port. Python owns ingestion end to end. Its seam is the `SourceAdapter` and
  `ObjectStore` Protocols in `ingestion/common/engine.py` (D-50).

**Rules (enforced by tooling):**

- AWS SDK types appear only in `src/adapters/**`.
- Errors are discriminated unions in `Result`.
- **An external-boundary port has 1 real adapter and 1 fake. A port is a "real seam" only with 2 or more
  production adapters. A fake is not a second adapter (ADR-0012).**
- The Router orchestrates ports. It never calls AWS directly.

**Current repo shape:**

```
src/
  core/        result/ entities/ errors/ (+ assertNever)
  modules/     router/ answering/ serving/ ports/
  adapters/    bedrock/ (ConverseGeneration, S3VectorsRetrieval, guardrails, answerability)
               s3vectors/ (hybridRetriever, D-180)
               dynamo/ (exact, cost, freshness, feedback, conversation) cloudwatch/ serving/ secrets/
               fake/ + aws-send-client.ts (the shared `send(command)` shape)
               + aws-client-config.ts (Region, retry budget) + request-deadline.ts
  compose.ts   # composition root (fake + production wiring)
infra/         app.ts, ingestion-stack.ts, retrieval-stack.ts, web-stack.ts + constructs/ (one per
               concern; python-export-lambda.ts is the shared exporter helper) + lambdas/
               (circuit breaker, scheduled answer-quality runner)
ingestion/     # Python: common/ (engine.py, protocol.py, handler.py, lease.py, allowlist.py, retry.py,
               http.py, config.py, metadata.py, aws_adapters.py) + gitlab_export/ + confluence_export/
               (each: adapter.py, <source>_client.py, config.py, content.py, models.py, ports.py,
               handler.py) + tests/
```

> `infra/AGENTS.md`, `src/AGENTS.md` and `ingestion/AGENTS.md` describe each folder. GitLab ingestion is the
> Python `ingestion/` tree, not `adapters/gitlab`.

## 13. Query routing

Every question takes **1 lane** (D-53). It is generated, grounded by `AnswerPolicy` and counted by the cost
guard. Identifier hits become `related` links on the answer. The `Tier` union in
`src/core/entities/entities.ts` names `simple`, `exact`, `answer` and `live`. The classifier always returns
`answer`. No answer path runs a multi-step loop (D-142).

| Lane | Trigger | Path |
|---|---|---|
| **Answer** (`answer`) | Every question | Generation through `AnswerGenerationPort` |

**Classification** happens before the model call. It uses fixed identifier rules in
`src/modules/router/classifier.ts`. Keep the classifier simple. The identifiers only drive the exact lookup
for `related` links. They do not choose a lane.

## 14. Ingestion

- **Current ingestion.** GitLab and Confluence export to S3 through 1 Python engine
  (`ingestion/common/engine.py`, D-50), with 1 adapter per source. GitLab writes Markdown and Confluence writes
  rendered page HTML (D-126). Each document gets a `.metadata.json` metadata file. The engine detects changes by
  content SHA, updates the exact-lookup rows in DynamoDB, and writes Tombstones for deletes and renames.
- **Index sync.** The ExportAll machine runs the exporters. The IngestAll machine owns `StartIngestionJob`
  (D-133). The exporters start no job, so source export stays apart from index sync.
- **Confluence ingestion.** 1 path: the custom Confluence-to-S3 export of page HTML. The native Confluence
  connector is not used. Attachments are not exported (D-71).
- **Jira rule.** There is no Jira tier and no Jira ingestion (D-47).
- **Source eligibility (ADR-0010).** Only employee-readable spaces, repos and prefixes are indexed. Restricted
  content is made employee-readable at its origin, or it is left out. The MVP does not copy source permissions.

## 15. Accuracy stack

1. **Hybrid retrieval.** The default path fuses a vector query and a BM25 keyword query on the S3 Vectors
   index with RRF (D-180). This closed ADR-0017 accepted risk 1 (amendment of 2026-11-26). In the dev A/B
   over 25 golden cases, exact-identifier recall@1 went from 4 to 5. Amazon and Cohere Rerank are absent in
   eu-west-1, an **accepted handicap** (ADR-0017 accepted risk 2). The Converse path can rerank in
   eu-central-1 with `rerankerModelArn` (D-100). Ticket 21 decides whether it stays. The in-region levers are a larger top-k and
   prompt-side ordering. Exact lookup (item 2) adds `related` links. It adds no evidence to the answer (D-53).
2. **Exact lookup.** Fixed coverage of identifiers, returned as `related` links (D-53).
3. **Guardrails contextual grounding.** On every path, the Answer policy applies grounding **after retrieval**
   (`ApplyGuardrail`), once per answer (D-49). The in-call input-output guardrail on `Converse` and on
   `RetrieveAndGenerate` does no grounding (D-99, D-180). Contextual grounding needs **all 3** inputs: `grounding_source` (evidence), **`query`**
   and `guard_content` (answer).
4. **1 Answer policy on every path (the real grounding mechanism).** Every answer runs through 1
   `AnswerPolicy` module (the 1 lane, D-53). It calls `ApplyGuardrail` with the query, the evidence and the
   answer. An ungrounded answer becomes a **graceful refusal**: `refused:true` ("I couldn't find a grounded
   answer in the docs").

Citations are thin pointers: index spans, then result references, then the source URL and title.

## 16. Adversarial review

- **Accuracy is unproven on your corpus.** "High accuracy" is measured, not taken on faith. Mitigation
  (ADR-0001): the early smoke test and the eval gate before launch. `AnswerGenerationPort` lets us swap to a
  different managed backend. A self-managed pipeline is **not** a buildable Plan B (ADR-0001).
- **Access control is an accepted MVP risk (ADR-0019, ADR-0010).** In mode `none`, `/query` is a public REST
  API with no authentication. Anyone with the URL can read the corpus. That is a confidentiality risk, not only
  a cost risk. Backstage is the intended route, not an enforced boundary. Mode `secret-header` (ADR-0020)
  accepts only requests that carry the proxy secret. The MVP has no SSO or per-user authentication. This holds
  only because ADR-0010 limits the indexed corpus to employee-readable content.
- **Cost.** The protection is an **org-wide cap and a kill switch** (ADR-0005, no per-team breakdown) and a
  Budgets backstop (D-84). Model token rates stay estimates until the first real bill confirms them.
- **Lock-in.** The managed service owns chunking, embedding and retrieval. The S3 evidence spine (both sources
  land in S3 and can be re-indexed) and the generation port reduce this risk.
- **Black-box retrieval tuning.** Managed chunking and retrieval cannot be tuned directly. Exact lookup and
  Guardrails give control around the box. The retrieval trace helps to find faults.

## 17. References

- [Amazon Bedrock data source connectors](https://docs.aws.amazon.com/bedrock/latest/userguide/data-source-connectors.html)
- [Amazon Bedrock Confluence connector](https://docs.aws.amazon.com/bedrock/latest/userguide/confluence-data-source-connector.html)
- [Amazon Bedrock multimodal Knowledge Bases](https://docs.aws.amazon.com/bedrock/latest/userguide/kb-multimodal.html)
- [Amazon S3 Vectors](https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors.html)
- [S3 Vectors with Bedrock KB](https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors-bedrock-kb.html); [S3 Vectors limitations](https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors-limitations.html)
- [CloudFormation Bedrock DataSourceConfiguration](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-properties-bedrock-datasource-datasourceconfiguration.html)
- [CloudFormation Bedrock KnowledgeBase StorageConfiguration](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-properties-bedrock-knowledgebase-storageconfiguration.html)
- [CloudFormation Bedrock KnowledgeBaseConfiguration](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-properties-bedrock-knowledgebase-knowledgebaseconfiguration.html)
- [Reranking regions](https://docs.aws.amazon.com/bedrock/latest/userguide/rerank-supported.html); [KB supported models/regions](https://docs.aws.amazon.com/bedrock/latest/userguide/knowledge-base-supported.html); [inference profiles](https://docs.aws.amazon.com/bedrock/latest/userguide/inference-profiles-support.html)
- [Amazon Bedrock pricing](https://aws.amazon.com/bedrock/pricing/)
