# RAG System — Current Architecture (Four-Plane RAG on AWS Bedrock)

## Current status and scope

**This page describes the implementation currently in this repository, not a claim about resources
running in an AWS account.** The current branch is locally verified only; it does not authorise a
deployment. See [`docs/decision-log.md`](decision-log.md) for the exact current status and the
tickets under `.scratch/` for work remaining. The 2 target stacks run in the dev account; they were
last redeployed on 2026-11-25 (first dated proof: [live proof](live-proof-2026-11-18.md)). No production account is deployed.

The system is a serverless, `eu-west-1` internal RAG service over approved GitLab Markdown and
Confluence pages. It accepts a question at `/query` and returns grounded citations or a refusal.
The four planes are source sync, document/index processing, retrieval strategy, and serving.

| Plane | Current implementation | Why this boundary exists |
|---|---|---|
| Evidence | `RagIngestionStack`: exporters, S3 corpus, metadata, exact index, source-freshness controls, Bedrock KB and the 2 sync machines | Source writes, deletion ownership and indexing must move together; query traffic must not be able to mutate them. |
| Judgment | `RagRetrievalStack`: `/query`, retrieval/grounding, cost controls, audit and feedback | Keeps user-facing failure and spend controls independently deployable from ingestion. |
| Interaction | Backstage plugin, standalone SPA, or same-origin diagnostic console | All clients use the controlled API; none get direct Bedrock or datastore access. |
| Quality/operations | tests, CloudWatch audit/alarms, SNS operations topic, runbooks and the evaluation through `/query` (D-83; its bars are not set yet, ticket 13) | A cited answer is not sufficient evidence of safe operation or useful quality. |

A bare synth creates the 2 stacks `RagIngestionStack` and `RagRetrievalStack` (S3 Vectors engine,
ADR-0016, ADR-0017). `RagDocsStack` appears only with `--context docsStack=true` (D-51). There is
no chat-app stack.

## AWS services and their justification

| Service | Role in this implementation | Why it is used / deliberate limit |
|---|---|---|
| Amazon Bedrock Knowledge Bases + S3 Vectors | Managed chunking (`SEMANTIC`, ADR-0021), embedding (model from context `embeddingModelArn`, default Titan Text Embeddings V2, D-104), vector retrieval and answer generation over the S3 corpus | Avoids operating a vector cluster and keeps the chosen S3 evidence spine. S3 Vectors is semantic-only and has no in-region reranker; exact lookup and grounding are compensating controls. The Converse experiment (context `generationPath`, off by default) can rerank in eu-central-1 (D-100). |
| Amazon S3 | Private corpus of GitLab Markdown, Confluence rendered HTML (D-126) and typed metadata sidecars | Cheap, durable source-of-truth evidence that can be re-indexed. Public access is blocked and SSL is enforced. |
| AWS Lambda | Node query/API functions and Python source exporters | Fits bounded request/export tasks without an always-on service. Query Lambda is intentionally capped at 25 seconds and reserves time for auditing. |
| AWS Step Functions Standard | The 2 sync machines (D-133). ExportAll exports every source (1 branch per source); IngestAll then runs the ingestion job, polls to a terminal status and commits each source. The exporter Lambda's `commit`/`release` actions hold the lock and the watermark (D-70) | Durable orchestration and polling for up to 24 hours exceed Express limits. It prevents overlapping source writers; it does not make an incomplete export fresh. |
| Amazon DynamoDB | Exact identifiers, source watermark/pause/lease control, daily cost guard, and feedback | Pay-per-request state with conditional and transactional operations (the cost guard uses no transaction, D-138; the sync lock commit does) protects precise lookups, withdrawal pause, overlap exclusion and spend admission. Exact reads are strongly consistent; every question consumes the daily cap (D-53). |
| API Gateway REST | `POST /query`, `POST /feedback`, and same-origin `GET /` diagnostic UI (dev only) | One controlled browser boundary. Context `apiProtection` is `none` (default, ADR-0019) or `secret-header` (ADR-0020). Cross-origin browser access is off unless exact trusted origins are configured; this is not SSO. |
| CloudWatch Logs/metrics + SNS | One-month audit/operational retention and operations notifications | Makes request outcomes and failures observable. The freshness heartbeat is published only after the durable source watermark write. |
| AWS Budgets + dedicated SNS + breaker Lambda | Project-tagged monthly cost backstop that latches the DynamoDB kill switch; a daily budget and an anomaly monitor only alert (D-84) | A second, independent spend limit. The topic policy and breaker validate the source; the kill switch requires an explicit reset. |
| Secrets Manager | GitLab PAT and Confluence credentials | Keeps source credentials out of CDK context and source control. |
| Bedrock Guardrails | 2 guardrails. The grounding guardrail checks each answer after generation (`ApplyGuardrail`). The input-output guardrail runs inside the RetrieveAndGenerate call: it blocks prompt attacks and harmful questions, and masks 6 types of personal data in answers, not names, emails, phones or usernames (D-99, D-118, D-125; deployed to dev 2026-11-25) | One grounding check gives a consistent refusal gate across answer paths; threshold calibration still needs real evaluation data. Context `guardrailTier` picks `classic` (default) or `standard`. |

## Current runtime contract

- Query Lambda: Node.js 24, 512 MB, reserved concurrency 20, **25-second** timeout. The application
  deadline uses remaining invocation time and leaves 4 seconds for serialisation and the required
  audit write; a deadline returns an audited typed HTTP 504.
- Export Lambdas: Python 3.14, 15 minutes, the Lambda maximum, reserved concurrency 1. The sync machines ExportAll and IngestAll (D-133) call them 1 batch at a time, with no time budget; a batch saves its progress every 200 documents, so a first GitLab import of about 960 projects ends in 1 run of about 6 hours. The project and space lists ship as files in the exporter package (D-121).
- API: no IP allowlist. Mode `none` is public and unauthenticated (ADR-0019); mode `secret-header`
  accepts only requests with the shared `x-rag-proxy-secret` (ADR-0020). CORS is emitted only for
  configured exact trusted origins; no wildcard origin is configured by default.
- Freshness: a stale, missing or partial watermark does not refuse; the answer carries
  `index: { updatedAt, stale, partial }` (D-75). Only the operator pause blocks every answer.
- Cost: the default shared question cap is **10 per UTC day**. Every question is generated and capped
  (D-53); the kill switch still protects the controlled query path.

## What remains unproven or unfinished

The destination account still needs model access, approved source configuration, protected GitLab
CI execution, Backstage-host proof and the documented operational drills. The sync runs twice a day
(03:00 and 12:00 UTC, `SYNC_SCHEDULE_HOURS_UTC`): one failed run leaves the index about 24 hours old,
inside the 48-hour stale-index warning (`indexWarnAfterHours`, D-75). See `docs/decision-log.md`
for the current list.

---

## 1. One-paragraph rationale
OpenSearch is excluded on cost, so affordable **hybrid search** is not available. S3 Vectors
provides managed vector storage, similarity search, metadata filtering, and Bedrock Knowledge Bases
integration. Its semantic-only retrieval (no reranker in eu-west-1) is an accepted handicap
(ADR-0017 risk). The durable architecture is the S3 evidence spine, the metadata contract, the
retrieval strategy, the evaluation harness, and CDK stack ownership.

---

## 2. Verified Facts This Architecture Relies On

This section keeps only the facts that affect architecture decisions. Low-level API shapes belong in code comments, tests, or ADRs.

### Source connector facts

- Bedrock Knowledge Bases documents S3, Confluence, SharePoint, Salesforce, Web Crawler, and Custom data sources; it does not list GitLab or Jira. GitLab needs a custom exporter into S3. There is no Jira source (D-47).
- The native Confluence connector is not used. This system uses a custom Confluence-to-S3 export of rendered page HTML (D-50, D-126). Images, attachments, PDFs, audio and video are not exported (D-71).
- Multimodal content is supported only with S3 and custom data sources (an AWS fact). This system does not ingest multimodal content, and it does not use Bedrock Data Automation (D-71).

### S3 Vectors and model facts (re-verified against AWS documentation on 2026-07-13)

- **S3 Vectors is GA in eu-west-1.**
- **Native provisioning shapes exist end to end:** CloudFormation `AWS::Bedrock::KnowledgeBase` accepts `Type: S3_VECTORS` + `S3VectorsConfiguration`, and the `AWS::S3Vectors` L1s ship in aws-cdk-lib ≥ 2.260.0 (installed in this repo).
- **Bedrock KB on S3 Vectors is semantic-only** (hybrid search is documented as OpenSearch-Serverless-only) and caps custom metadata at **1 KB total custom metadata / 35 keys per vector** when used via Bedrock Knowledge Bases (the looser raw-service limits - 2 KB filterable / 40 KB total / 50 keys - do not apply here; D-25), with no `startsWith`/`stringContains` filters and float32 embeddings only.
- **No Bedrock reranking in eu-west-1:** Amazon Rerank 1.0 and Cohere Rerank 3.5 do not list Ireland - an accepted handicap of the chosen S3 Vectors engine (ADR-0015/0017).
- **Titan Text Embeddings V2 is supported for KB embeddings in eu-west-1**, and Claude Haiku 4.5 is reachable via the `eu.` cross-region inference profile, which routes across EU regions.
- `ApplyGuardrail` contextual grounding needs the grounding source, the query, and the content being checked.
- AWS APIs expose retrieval-time user context for access-aware retrieval, but the MVP does not rely on document-level ACL filtering because indexed content must be employee-readable and `/query` has no per-user identity.

### Pricing facts

- Knowledge Base cost has retrieval and indexed-storage dimensions; model calls are token-metered.
- The final budget decision still needs real bill or Cost Explorer reconciliation.

---

## 3. CDK And Infrastructure Reality

Use AWS CDK as the source of truth.

Most infrastructure is straightforward CDK:

- S3.
- DynamoDB.
- Lambda.
- Step Functions.
- EventBridge.
- API Gateway.
- IAM.
- Secrets Manager.
- CloudWatch.
- Bedrock Guardrails.

Every Bedrock Knowledge Base is a native CloudFormation resource. A future Managed KB uses native
CloudFormation: `AWS::Bedrock::KnowledgeBase` with `Type: MANAGED` (ADR-0011 amendment, AGENTS.md
rule 12). Never write a custom resource for it.

---

## 4. Design choices per concern

| Concern | Current design |
|---|---|
| CDK shape | 2 stacks: `RagIngestionStack` and `RagRetrievalStack` (ADR-0016). |
| Chunking / embedding / vector store | Bedrock KB on S3 Vectors (ADR-0017), `SEMANTIC` chunking (ADR-0021). |
| Hybrid search / reranking | S3 Vectors is semantic-only; use Exact Match, metadata filters and evaluation as compensating controls. |
| Answer generation | Behind `AnswerGenerationPort` (D-68). `S3VectorsRetrieval` is the default; `ConverseGeneration` is an experiment (D-100). |
| Confluence ingestion | Custom Confluence-to-S3 export of rendered page HTML for every space (D-50, D-126). |
| GitLab ingestion | Custom export to S3 through the shared Python engine; Step Functions owns downstream sync (D-133). |
| Exact-identifier lookup | DynamoDB exact index, because vector retrieval is weak on exact IDs, flags, routes, and error codes. Hits become `related` links (D-53). |
| Jira | No Jira source ([D-47](decision-log.md#d-47)). |
| Cost cap | Org-wide cap, kill switch, and measured bill reconciliation. Every question counts against the cap (D-53). |
| Evaluation harness | Every case runs through `/query` (D-83). It gates **org-wide rollout** once the owner sets the golden set and bars (ticket 13). |
| Grounding check | One `AnswerPolicy` across all paths. No in-call grounding guardrail ([D-49](decision-log.md#d-49)); the in-call input-output guardrail does no grounding (D-99). |
| Doc-level access control | None; all indexed docs are employee-readable (ADR-0010). Keep restricted content out of the index until per-user identity and document-level filtering are designed and proven. |

---

## 5. Architecture Overview

The architecture is easiest to understand as **four core planes**. A plane is a major part of the system with a clear job. These planes should stay visible in code, CDK stacks, diagrams, and reviews:

1. **Source sync / acquisition plane** - gets the latest approved content from GitLab and custom Confluence-to-S3 page exports. The native Confluence connector is not used. This plane records owner, modified date, deletes, renames, and access status. There is no Jira source (D-47).
2. **Document processing / indexing plane** - turns raw source content into documents Bedrock can index. It handles metadata sidecars, embeddings, exact-index records, delete markers, and Knowledge Base sync.
3. **Retrieval strategy plane** - decides which evidence to use for a query. It owns freshness admission (operator pause only, D-75), query classification, exact-identifier `related` links (D-53), semantic retrieval, metadata filtering, deprecation rules, citation checks, answer grounding, and refusal. The default path has no reranking stage; the Converse experiment adds an optional one (D-100).
4. **Serving / interaction plane** - exposes the controlled `/query` API. The frontends are the Backstage widget and page with their backend plugin, and a local standalone app (D-90). Each calls that API and never talks directly to Bedrock or a vector store. A follow-up question continues a Bedrock session through the header `x-rag-session-id`; in mode `secret-header` the session belongs to 1 signed-in user (D-120, D-122).

Cross-cutting controls apply to all four planes: CDK ownership, evaluation, observability, audit, source eligibility, cost controls, and future access-control readiness.

Key terms:
- **Metadata** means facts about a document, such as owner, source URL, modified date, access class, and deprecation status.
- **Embedding** means a numeric representation of text used for semantic search.
- **Rerank** means a second ranking step that reorders retrieved results before the answer is written.
- **Tombstone** means a delete marker that prevents removed or renamed source content from being cited later.

This diagram is a high-level overview of the four planes and the end-to-end flow. Each
plane is expanded in [02_architecture_diagrams.md](02_architecture_diagrams.md) (per-plane
data flows), and the detail for each plane is in the prose above.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
    subgraph P1["1 · Source sync"]
        SRC[GitLab · Confluence<br/>changed documents only]
    end

    subgraph P2["2 · Processing & indexing"]
        SPINE[(One engine · S3 evidence + sidecars<br/>+ DynamoDB exact rows, source record)]
        KB[(Knowledge Base · S3 Vectors)]
    end

    subgraph P3["3 · Query pipeline"]
        ROUTER[freshness gate · cost guard · exact lookup<br/>generate · Answer policy]
    end

    subgraph P4["4 · Serving"]
        API[REST /query<br/>audit record · error to HTTP status]
    end

    SRC --> SPINE --> KB --> ROUTER
    API -->|query| ROUTER
    ROUTER -->|one QueryOutcome -<br/>answer or Refusal +<br/>index| API
    CTRL[Cross-cutting · CDK · eval · alarms · budgets · access] -.governs.-> P1
    CTRL -.governs.-> P2
    CTRL -.governs.-> P3
    CTRL -.governs.-> P4
```

## 6. The decoupling design (so you can change things around)

Answer generation goes through `AnswerGenerationPort` (D-68). **Ports** define contracts; **adapters** hold AWS specifics. Two adapters are deployable: `S3VectorsRetrieval` (the default, RetrieveAndGenerate) and `ConverseGeneration` (off by default, `src/adapters/bedrock/converse-generation.ts`, D-100). `GENERATION_PATH` (context `generationPath`) picks between the 2 adapters. So `AnswerGenerationPort` stays a real seam.

**Terminology (used throughout these docs and the architecture reviews):**
- **Module** - a unit of code with an interface (what callers see) and an implementation (what it hides). A **deep** module hides a lot behind a small interface; a **shallow** module's interface is nearly as complex as its implementation (it earns little).
- **Interface** - the surface a caller depends on: the method signatures and types, not the implementation.
- **Port** - an interface defined in `src/core`/`src/modules` with **no AWS types**, expressing *what* the app needs (e.g. "retrieve evidence") independent of *how*. The stable contract.
- **Adapter** - a concrete implementation of a port living in `src/adapters`, holding the AWS specifics (e.g. `S3VectorsRetrieval` calls `RetrieveAndGenerate`). A **fake** adapter is a test double, not a production implementation.
- **Seam** - a point where you can substitute one implementation for another without touching callers; a port is a seam. A seam is **real** when it has two genuine production adapters. `AnswerGenerationPort` **is a real seam** between the S3 Vectors engine (`S3VectorsRetrieval`) and the Converse experiment (`ConverseGeneration`, D-100); a fake never counts as a production adapter.
- **Leverage** - how many call sites one interface change reaches. **Locality** - keeping related logic (and therefore the bugs) in one module rather than scattered across many.

**Ports (stable, no AWS types in core):**
- `AnswerGenerationPort.generate(query) -> Result<Draft, RetrievalError>` (D-68). A `Draft` holds the generated text, the Evidence and the retrieval trace; one adapter per generation path (`S3VectorsRetrieval`, `ConverseGeneration`). `Query` carries filters, freshness/deprecation requirements, and optional `userId`; `userId` is unused in MVP because ADR-0010 excludes restricted content and ADR-0019 has no per-user auth.
- `ExactLookupPort.lookup(identifiers) -> Result<ExactMatch[], LookupError>` - DynamoDB adapter.
- `CostGuardPort.authorizeAgenticCall() -> Result<Authorization, CostGuardError>` - **one domain-specific method (ADR-0007/0012)**: an atomic check-and-increment against the org-wide daily question-count cap (default 10 per UTC day; every question counts, D-53). **Not** `reserve`/`reconcile`; every fresh execution—including a client retry—consumes an allowance. Request keys remain audit correlation, outside this domain port. DynamoDB adapter + fake (external-boundary port); the kill-switch + Budgets alarm sit alongside.
- `AuditLogPort.recordQuery(event) -> Result<void, AuditLogError>` - **external-boundary port (ADR-0012):** writes source IP, timestamp, query text, routed Tier, outcome/status, and error kind to CloudWatch. This is required because MVP has no SSO/per-user audit.
- Grounding + graceful Refusal live in the **`AnswerPolicy` module** (`src/modules/answering`, applies the Guardrail across all paths - §10). It is *not* a generation-backend port; generation is managed (ADR-0012).
- Ingestion is not a TypeScript port. Python owns ingestion end to end: the seam is the `SourceAdapter` and `ObjectStore` Protocols in `ingestion/common/engine.py` (D-50).

**Rules (enforced by tooling):** AWS SDK types only in `src/adapters/**`; errors are discriminated unions in `Result`; **external-boundary ports have one real adapter + one fake, and a port is a "real seam" only with ≥2 production adapters - a fake is not a second adapter (ADR-0012)**; the Router orchestrates ports, never calls AWS directly.

**Current repo shape:**
```
src/
  core/        result/ entities/ errors/ (+ assertNever)
  modules/     router/ answering/ serving/ ports/
  adapters/    bedrock/ (S3VectorsRetrieval, ConverseGeneration, guardrails, answerability)
               dynamo/ (exact, cost, freshness, feedback) cloudwatch/ serving/ secrets/
               fake/ + aws-send-client.ts (the shared `send(command)` shape)
  compose.ts   # composition root (fake + production wiring)
infra/         app.ts, ingestion-stack.ts, retrieval-stack.ts, web-stack.ts + constructs/ (one per
               concern; python-export-lambda.ts is the shared exporter helper) + lambdas/
               (circuit breaker, scheduled answer-quality runner)
ingestion/     # Python: common/ (engine.py, protocol.py, handler.py, lease.py, allowlist.py, retry.py,
               http.py, config.py, metadata.py, aws_adapters.py) + gitlab_export/ + confluence_export/
               (each: adapter.py, <source>_client.py, config.py, content.py, models.py, ports.py,
               handler.py) + tests/
```
> `infra/AGENTS.md`, `src/AGENTS.md` and `ingestion/AGENTS.md` describe each folder. GitLab ingestion
> is the Python `ingestion/` tree, not `adapters/gitlab`.

**Stack ownership:** ingestion and retrieval deploy separately. Source credentials, source sync state, S3 evidence, document processing, exact index, and index sync belong to `RagIngestionStack`. API Gateway, Query Lambda, retrieval strategy, guardrails, audit, cost guard, and user-facing serving belong to `RagRetrievalStack`.

---

## 7. Query routing

Every question takes **one lane** (D-53): it is generated, grounded by `AnswerPolicy`, and counted by the cost guard. Identifier hits become `related` links on the answer. The `Tier` union in `src/core/entities/entities.ts` names `simple`, `exact`, `answer` and `live`, but the classifier always returns `answer`. No answer path runs a multi-step loop (D-127).

| Lane | Trigger | Path |
|---|---|---|
| **Answer** (`answer`) | Every question | Generation through `AnswerGenerationPort` |

**Classification** happens before invocation: deterministic identifier rules in `src/modules/router/classifier.ts`. Don't over-engineer the classifier. The identifiers only drive the exact lookup for `related` links; they do not choose a lane.

---

## 8. Open verification items

- Accuracy on the real corpus: the owner golden set and bars (ticket 13), and the retrieval accuracy decision (ticket 21).
- Cost: reconcile the estimate with the first real bill or Cost Explorer (ticket 02).
- Target account: the live `S3_VECTORS` KB lifecycle and model access, re-proved in the destination account (ticket 00f).

---

## 9. Ingestion

**Current ingestion:** GitLab and Confluence export to S3 through one Python engine (`ingestion/common/engine.py`, D-50) with 1 adapter per source. GitLab writes Markdown and Confluence writes rendered page HTML (D-126), each with a `.metadata.json` sidecar. The engine uses content-SHA change detection, updates exact-lookup rows in DynamoDB, and handles delete/rename tombstones.

**Index sync:** the ExportAll machine runs the exporters; the IngestAll machine owns `StartIngestionJob` (D-133). The exporters start no job, so source export is separate from index sync.

**Confluence ingestion:** one path, the custom Confluence-to-S3 export of page HTML. The native Confluence connector is not used. Attachments are not exported (D-71).

**Jira rule:** there is no Jira tier and no Jira ingestion (D-47).

**Source eligibility (ADR-0010):** only employee-readable spaces/repos/prefixes are indexed. Restricted content is made employee-readable upstream or excluded; the MVP does not mirror source permissions.

---

## 10. Accuracy stack
1. **Semantic (vector) retrieval** - the chosen S3 Vectors engine has **no hybrid/keyword search and no reranker on its default path** (Amazon/Cohere Rerank are absent in eu-west-1). Both are **accepted handicaps** recorded in ADR-0015 and ADR-0017 (accepted risks 1-2). The Converse experiment (off by default, D-100) can rerank in eu-central-1; ticket 21 decides whether it stays. The in-region levers are a larger top-k plus prompt-side ordering. Exact lookup (item 2) adds `related` links; it does not add evidence to the answer (D-53).
2. **Exact lookup** - deterministic coverage of identifiers, returned as `related` links (D-53).
3. **Guardrails contextual grounding** - on every path, grounding is applied **post-retrieval** by the Answer Policy (`ApplyGuardrail`), once per answer (D-49). The in-call input-output guardrail on `RetrieveAndGenerate` does no grounding (D-99). Contextual grounding requires **all three** inputs: `grounding_source` (evidence) + **`query`** + `guard_content` (answer).
4. **Single Answer Policy across all paths (the actual grounding mechanism)** - every answer runs through one `AnswerPolicy` module (the one lane, D-53) that calls `ApplyGuardrail` with the query+evidence+answer and returns a **graceful refusal** when ungrounded: `refused:true` ("I couldn't find a grounded answer in the docs").

Citations are thin pointers (index spans → result references → source URL/title).

---

## 11. Adversarial review
- **Accuracy unproven on your corpus** - "high accuracy" is measured, not taken on faith. Mitigation (ADR-0001): the early smoke test and the eval gate before launch. The `AnswerGenerationPort` lets us swap to a different managed backend; a self-managed pipeline is **not** a buildable Plan B (ADR-0001).
- **Access control accepted MVP risk (ADR-0019, ADR-0010)** - in mode `none`, `/query` is a public, unauthenticated REST API; anyone with the URL can read the corpus, a confidentiality risk, not only a cost risk. Backstage is the intended route, not an enforced boundary. Mode `secret-header` (ADR-0020) accepts only requests that carry the proxy secret. No SSO/per-user auth in MVP. This is valid only because ADR-0010 limits the indexed corpus to employee-readable content.
- **Cost** - protection is an **org-wide cap + kill switch** (ADR-0005 - no per-team breakdown) and a Budgets backstop (D-84). Model token rates are estimates until reconciled against the first real bill.
- **Lock-in** - managed owns chunking, embedding and retrieval. Mitigated by the S3 evidence spine (both sources land in S3 and can be re-indexed) and the generation port boundary.
- **Black-box retrieval tuning** - managed chunking and retrieval cannot be tuned directly; exact lookup and Guardrails give control around the box; the retrieval trace gives diagnosability.

## 12. References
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
