# RAG System — Current Architecture (Four-Plane RAG on AWS Bedrock)

## Current status and scope

**This page describes the implementation currently in this repository, not a claim about resources
running in an AWS account.** The current branch is locally verified only; it does not authorise a
deployment. Historical dev-deployment notes elsewhere remain evidence to re-check in the intended
account, not a substitute for destination acceptance. See
[`docs/decision-log.md`](decision-log.md) for the exact current status and the tickets under
`.scratch/` for work remaining. The 2 target stacks run in the dev account; they were last
redeployed on 2026-11-18 ([live proof](live-proof-2026-11-18.md)). No production account is deployed.

The system is a serverless, `eu-west-1` internal RAG service over approved GitLab Markdown and
Confluence page text. It accepts a question at `/query` and returns grounded citations or a refusal.
The four planes are source sync, document/index processing, retrieval strategy, and serving.

| Plane | Current implementation | Why this boundary exists |
|---|---|---|
| Evidence | `RagIngestionStack`: exporters, S3 corpus, metadata, exact index, source-freshness controls, Bedrock KB and sync workflow | Source writes, deletion ownership and indexing must move together; query traffic must not be able to mutate them. |
| Judgment | `RagRetrievalStack`: `/query`, retrieval/grounding, cost controls, audit and feedback | Keeps user-facing failure and spend controls independently deployable from ingestion. |
| Interaction | Backstage plugin, standalone SPA, or same-origin diagnostic console | All clients use the controlled API; none get direct Bedrock or datastore access. |
| Quality/operations | tests, CloudWatch audit/alarms, SNS operations topic, runbooks and the evaluation through `/query` (D-83; its bars are not set yet, ticket 13) | A cited answer is not sufficient evidence of safe operation or useful quality. |

`RagStack` is a legacy, single-stack Managed-KB path retained in code for the ADR-0017 cutover
process. The selected target is the `RagIngestionStack` + `RagRetrievalStack` S3 Vectors path. A
bare synth creates the 2 target stacks. `RagStack` appears only with `--context legacyStack=true`
(D-105), and `RagDocsStack` only with `--context docsStack=true` (D-51). There is no chat-app
stack (ticket 20).

## AWS services and their justification

| Service | Role in this implementation | Why it is used / deliberate limit |
|---|---|---|
| Amazon Bedrock Knowledge Bases + S3 Vectors | Managed chunking, embedding (model from context `embeddingModelArn`, default Titan Text Embeddings V2, D-104), vector retrieval and answer generation over the S3 corpus | Avoids operating a vector cluster and keeps the chosen S3 evidence spine. S3 Vectors is semantic-only and has no in-region reranker; exact lookup and grounding are compensating controls. The Converse experiment (context `generationPath`, off by default) can rerank in eu-central-1 (D-100). |
| Amazon S3 | Private corpus of normalised Markdown and typed metadata sidecars | Cheap, durable source-of-truth evidence that can be re-indexed. Public access is blocked and SSL is enforced. |
| AWS Lambda | Node query/API functions and Python source exporters | Fits bounded request/export tasks without an always-on service. Query Lambda is intentionally capped at 25 seconds and reserves time for auditing. |
| AWS Step Functions Standard | The sole configured-source sync owner: export → ingestion job → terminal poll → commit source (the exporter Lambda's `commit`/`release` actions hold the lease and the watermark, D-70) | Durable orchestration and four-hour polling exceed Express limits. It prevents overlapping source writers; it does not make an incomplete export fresh. |
| Amazon DynamoDB | Exact identifiers, source watermark/pause/lease control, daily cost guard, and feedback | Pay-per-request state with conditional/transactional operations protects precise lookups, withdrawal pause, overlap exclusion and spend admission. Exact reads are strongly consistent; every question consumes the daily cap (D-53). |
| API Gateway REST | `POST /query`, `POST /feedback`, and same-origin `GET /` diagnostic UI (dev only, ticket 20) | One controlled browser boundary with no IP allowlist (D-48, ADR-0019). Cross-origin browser access is off unless exact trusted origins are configured; this is not SSO. |
| CloudWatch Logs/metrics + SNS | One-month audit/operational retention and operations notifications | Makes request outcomes and failures observable. The freshness heartbeat is published only after the durable source watermark write. Some alarm coverage remains a documented follow-up. |
| AWS Budgets + dedicated SNS + breaker Lambda | Project-tagged monthly cost backstop that latches the DynamoDB kill switch; a daily budget and an anomaly monitor only alert (D-84) | A second, independent spend limit. The topic policy and breaker validate the source; the kill switch requires an explicit reset. |
| Secrets Manager | GitLab PAT and Confluence credentials | Keeps source credentials out of CDK context and source control. |
| Bedrock Guardrails | 2 guardrails. The grounding guardrail checks each answer after generation (`ApplyGuardrail`). The input-output guardrail runs inside the RetrieveAndGenerate call: it blocks prompt attacks and harmful questions, and masks personal data in answers (D-99) | One grounding check gives a consistent refusal gate across answer paths; threshold calibration still needs real evaluation data. Context `guardrailTier` picks `classic` (default) or `standard`. |

## Current runtime contract

- Query Lambda: Node.js 24, 512 MB, reserved concurrency 20, **25-second** timeout. The application
  deadline uses remaining invocation time and leaves four seconds for serialisation and the required
  audit write; a deadline returns an audited typed HTTP 504.
- Export Lambdas: Python 3.14, 15 minutes, the Lambda maximum (D-96). A run that nears the limit stops between scopes; the next run resumes.
- API: public and unauthenticated (ADR-0019; the IP allowlist was removed). CORS is emitted only for configured exact
  trusted origins; no wildcard origin is configured by default.
- Freshness: a stale, missing or partial watermark does not refuse; the answer carries
  `index: { updatedAt, stale, partial }` (D-75; the 28-hour refusal was removed). Only the operator pause blocks every answer.
- Cost: the default shared question cap is **10 per UTC day**. Every question is generated and capped
  (D-53); the kill switch still protects the controlled query path.

## What remains unproven or unfinished

The destination account still needs model access, approved source configuration, protected GitLab
CI execution, Backstage-host proof and the documented operational drills. The offset second sync
schedule is built (03:00 and 15:00 UTC, `SYNC_SCHEDULE_HOURS_UTC`): one failed run leaves the index
about 24 hours old, inside the 48-hour stale-index warning (`indexWarnAfterHours`, D-75). See
`docs/decision-log.md` for the current list.

## Historical deployment evidence

Earlier sections and links record the legacy and dev proofs that informed this design. Treat their
dates and live-resource statements as historical evidence only; do not infer that a destination
account now contains the same resources. The source of truth for current implementation details is
the CDK/runtime code cited below.

## Proven AWS Details

These details are low-level, but they matter because they came from live deployment or API testing. Treat them as implementation facts for this repo, and re-check them in the target account before expanding scope:

- Managed Knowledge Base S3 data source uses `MANAGED_KNOWLEDGE_BASE_CONNECTOR`.
- The S3 connector shape needs a bucket name, not a bucket ARN.
- The ingestion operation is `StartIngestionJob`.
- The agentic runtime operation is `AgenticRetrieveStream`.
- The IAM action is `bedrock:AgenticRetrieveStream`, and it must be granted on `*` because it has no resource-level support.
- The public API documents `policyConfiguration.bedrockGuardrailConfiguration`; the repo's live proof found `AgenticRetrieveStream` with `foundationModelType: MANAGED` rejects in-call Guardrails. Re-test this in the target account. The grounding path is post-retrieval `AnswerPolicy` and `ApplyGuardrail`; no adapter attaches a grounding guardrail in-call (D-49). On the S3 Vectors engine, `S3VectorsRetrieval` attaches only the non-grounding input-output guardrail to `RetrieveAndGenerate` (D-99).
- `ApplyGuardrail` contextual grounding needs the grounding source, the query, and the content being checked.
- `Retrieve` on a managed Knowledge Base rejects `vectorSearchConfiguration`; use the managed default search configuration.
- `MANAGED` agentic retrieval does not require customer model access.
- Metadata sidecars use typed `metadataAttributes`.
- Agentic citations come from result metadata keys such as `_source_uri` and `_document_title`.

## Fact-Check Status

AWS documentation confirms these architecture-shaping facts:

- Bedrock Knowledge Bases documents S3, Confluence, SharePoint, Salesforce, Web Crawler, and Custom data sources; it does not list GitLab or Jira. GitLab needs custom export. There is no Jira tier (D-47).
- Multimodal content is supported with S3 and custom data sources (an AWS fact, dated 2026-07). This system does not ingest multimodal content: attachments and BDA were deleted (D-71).
- Bedrock Data Automation can convert multimedia into text (an AWS fact). It is not used here (D-71).
- S3 Vectors is a managed vector storage option with similarity queries, metadata filtering, and Bedrock Knowledge Bases integration.

Facts re-verified against current AWS documentation on **2026-07-13** (sources in §12):

- **S3 Vectors is GA in eu-west-1** (the 2025-12 GA launch included Ireland; 17 more regions added 2026-03). ADR-0015's region caveat is resolved on the docs side.
- **Native provisioning shapes exist end to end:** CloudFormation `AWS::Bedrock::KnowledgeBase` accepts `Type: S3_VECTORS` + `S3VectorsConfiguration`, and the `AWS::S3Vectors` L1s ship in aws-cdk-lib ≥ 2.260.0 (installed in this repo). Live lifecycle behavior still needs target-account proof.
- **Bedrock KB on S3 Vectors is semantic-only** (hybrid search is documented as OpenSearch-Serverless-only) and caps custom metadata at **1 KB total custom metadata / 35 keys per vector** when used via Bedrock Knowledge Bases (the looser raw-service limits - 2 KB filterable / 40 KB total / 50 keys - do not apply here; D-25 amendment 2026-09-24), with no `startsWith`/`stringContains` filters and float32 embeddings only.
- **No Bedrock reranking in eu-west-1:** Amazon Rerank 1.0 and Cohere Rerank 3.5 do not list Ireland, while the legacy Managed Knowledge Base includes a built-in managed reranker - an accepted handicap of the chosen S3 Vectors engine (ADR-0015/0017).
- **The Managed Knowledge Base documents 7 native connectors** (S3, SharePoint, Confluence, Web Crawler, Google Drive, OneDrive, Custom) with a built-in multimodal parser; the OpenSearch-Serverless tie applies to the *classic* Confluence connector, not the managed one. The custom Confluence page-text exporter is the chosen path (D-50, D-71).
- **Bedrock Data Automation (standalone) is GA in eu-west-1** (AWS fact, 2026-07). The system does not use it (D-71).
- **Titan Text Embeddings V2 is supported for KB embeddings in eu-west-1**, and Claude Haiku 4.5 is reachable via the `eu.` cross-region inference profile (which routes across EU regions - see the residency item above).
- **Agentic Retrieval pricing verified verbatim:** $4.00 per 1,000 Agentic Retrieve API calls + $1.00 per 1,000 underlying Retrieve calls (managed LLM); $1.00 per 1,000 underlying Retrieve calls + model tokens (bring-your-own-LLM); storage $5.00/GB of raw data/month.
- Bedrock pricing distinguishes managed Knowledge Bases, standard retrieval, managed agentic retrieval, and custom model usage. Reconcile the final estimate with Cost Explorer or the first real bill.

Useful AWS sources:

- [Amazon Bedrock data source connectors](https://docs.aws.amazon.com/bedrock/latest/userguide/data-source-connectors.html)
- [Amazon Bedrock Confluence connector](https://docs.aws.amazon.com/bedrock/latest/userguide/confluence-data-source-connector.html)
- [Amazon Bedrock multimodal Knowledge Bases](https://docs.aws.amazon.com/bedrock/latest/userguide/kb-multimodal.html)
- [Choosing a multimodal processing approach](https://docs.aws.amazon.com/bedrock/latest/userguide/kb-multimodal-choose-approach.html)
- [Amazon S3 Vectors](https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors.html)
- [CloudFormation Bedrock DataSourceConfiguration](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-properties-bedrock-datasource-datasourceconfiguration.html)
- [CloudFormation Bedrock KnowledgeBase StorageConfiguration](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-properties-bedrock-knowledgebase-storageconfiguration.html)
- [CloudFormation Bedrock KnowledgeBaseConfiguration](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-properties-bedrock-knowledgebase-knowledgebaseconfiguration.html)
- [Amazon Bedrock pricing](https://aws.amazon.com/bedrock/pricing/)

## Pricing Note

ADR-0006 corrects an earlier pricing mistake. Agentic retrieval pricing depends on the model mode:

- `foundationModelType: MANAGED`: flat API pricing. Planning is handled by AWS. The working estimate is about `$0.006` per query only when the call averages about two underlying retrieves. Reconcile this with real usage and billing before budget approval.
- `foundationModelType: CUSTOM`: token-metered. You pay for the model used in the planning loop. Sonnet-class planning is too expensive for the current budget estimate.

Design consequence (FM mode only): use `MANAGED` unless accuracy forces `CUSTOM` - that FM-mode choice is still open (ADR-0004/0006). This is separate from the retrieval-engine choice, which is settled: **S3 Vectors is the target (ADR-0017)**, built in code, validated by the cutover spot check rather than a measured bake-off.

---

## 1. One-paragraph rationale
The earlier self-managed design existed mainly because affordable **hybrid search** was not available and OpenSearch is excluded on cost. S3 Vectors is attractive because it provides managed vector storage, similarity search, metadata filtering, and Bedrock Knowledge Bases integration; its semantic-only retrieval (no reranker in eu-west-1) is an accepted handicap (ADR-0017 risk). Amazon Bedrock **Managed Knowledge Base** is the historical baseline; the durable architecture is the S3 evidence spine, metadata contract, retrieval strategy, evaluation harness, and CDK stack ownership. **Per ADR-0017 the S3 Vectors engine is the chosen target**; the legacy Managed Knowledge Base is retained in code only for the controlled cutover process.

---

## 2. Verified Facts This Architecture Relies On

This section keeps only the facts that affect architecture decisions. Low-level API shapes belong in code comments, tests, or ADRs.

### Already Proven

- Managed Knowledge Base works in `eu-west-1`.
- The current CDK custom resource can create the Managed Knowledge Base and S3 data source.
- The S3 data source can ingest a seed corpus.
- `Retrieve` and `AgenticRetrieveStream` return cited answers against the live API.
- `StartIngestionJob` is the ingestion operation used by the working implementation.
- `MANAGED` agentic retrieval does not require customer model access.

### Source Connector Facts

- S3 is supported.
- Confluence is supported two ways (2026-07-13): the *classic* customer-managed connector is preview, Confluence Cloud only, skips multimodal, and is documented as requiring OpenSearch Serverless; the *Managed Knowledge Base* has its own native Confluence connector with a built-in multimodal parser. Both still need target-account proof for spaces, auth, attachments, and deletes.
- GitLab is not supported as a native Bedrock connector, so GitLab content needs a custom exporter into S3.
- This system uses the custom Confluence-to-S3 path for page text only. Images, attachments, PDFs, audio and video are not exported (D-71).

### Runtime Facts

- `AgenticRetrieveStream` is exposed through current SDK/API references.
- The local AWS CLI version used during verification did not expose `agentic-retrieve-stream`, so runtime tests should use current SDKs.
- In-call Guardrails work only with `CUSTOM` agentic retrieval. For `MANAGED`, grounding runs after retrieval through `AnswerPolicy` and `ApplyGuardrail`. Since [D-49](decision-log.md#d-49) no adapter attaches the grounding guardrail in-call: grounding runs once per answer, in `AnswerPolicy`. The input-output guardrail on `RetrieveAndGenerate` has no grounding filter (D-99).
- AWS APIs expose retrieval-time user context for access-aware retrieval, but the MVP does not rely on document-level ACL filtering because indexed content must be employee-readable and `/query` has no per-user identity.

### Pricing Facts

- Managed Knowledge Base cost has retrieval and indexed-storage dimensions.
- `MANAGED` agentic retrieval is expected to be flat API pricing.
- `CUSTOM` agentic retrieval is token-metered because the planning model is billed to the customer.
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

The awkward part is Managed Knowledge Base provisioning and fast-moving CloudFormation coverage.

At the time the current proof was built, the working implementation used `ManagedKbConstruct`, a Lambda-backed custom resource, to call the Bedrock SDK. Current CloudFormation docs now show more data-source support than the original proof had, including `ManagedKnowledgeBaseConnectorConfiguration` on `AWS::Bedrock::DataSource` and `S3_VECTORS` as a Knowledge Base storage type. The Knowledge Base configuration type still documents `VECTOR | KENDRA | SQL`, so treat the managed-KB creation path as a target-account CDK verification item rather than assuming the old custom-resource gap is unchanged.

Important implementation facts:

- The construct creates the Knowledge Base and its S3 data source.
- The Knowledge Base becomes active asynchronously, so the custom resource must poll for completion.
- Delete handling matters. A weak custom resource can orphan Knowledge Bases or data sources.
- The S3 data source uses bucket name, not bucket ARN.
- Keep the construct interface narrow so it can move to native CloudFormation later without changing application code.

Recommendation: keep Managed Knowledge Base provisioning behind `ManagedKbConstruct`. First try the current native CloudFormation/CDK shapes in the target account. If they do not fully cover managed-KB creation, polling, update, and delete behavior, keep the Lambda-backed custom resource inside the construct. Either way, the application architecture should not depend on the provisioning mechanism.

---

## 4. What is kept, replaced, new

| Concern | Earlier proposal | Legacy proof (2026-06-23; not deployed now) | Target (chosen, ADR-0017; deployed to dev) |
|---|---|---|---|
| CDK shape | One broad stack. | One deployed `RagStack`. | Split into `IngestionStack` and `RetrievalStack`. |
| Chunking / embedding / vector store | Custom chunking, embedding, and vector store. | Managed Knowledge Base baseline is live. | The S3 Vectors engine is the chosen target (ADR-0017). The Managed Knowledge Base code stays only until the cutover decision (ticket 25). |
| Hybrid search / reranking | Not available cheaply. | Historical Managed-KB capability. | S3 Vectors remains semantic-only; use Exact Match, metadata filters and evaluation as compensating controls. |
| Retrieval orchestration | Custom merge. | `Retrieve` and `AgenticRetrieveStream` are proven in the current proof. | Put generation behind `AnswerGenerationPort` (D-68); the S3 Vectors engine adapter is the default and the legacy Managed KB adapter goes in ticket 25. |
| Confluence ingestion | Custom Python crawler. | Not fully proven in the current deployed proof. | Use the custom Confluence-to-S3 export of page text for every space (D-50, D-71). The native Confluence connector is not used. |
| GitLab ingestion | Custom Python crawler. | GitLab export to S3 is proven. | Keep it, but slim it to source sync and evidence writing; Step Functions owns downstream sync. |
| Exact-identifier lookup | DynamoDB entity index. | Proven and worth keeping. | Keep DynamoDB exact lookup because vector retrieval is weak on exact IDs, flags, routes, and error codes. |
| Jira live data | Live tool. | Jira live adapter existed. | Deleted ([D-47](decision-log.md#d-47)). Ingest only curated stable postmortems or runbooks as snapshots. |
| Cost cap | DynamoDB reserve/reconcile. | DynamoDB cost guard works. | Keep org-wide cap, kill switch, and measured bill reconciliation. Every question counts against the cap (D-53). |
| Evaluation harness | Later slice. | Not binding enough. | Built: every case runs through `/query` (D-83). The retrieval engine is chosen (ADR-0017); the harness gates **org-wide rollout** once the owner sets the golden set and bars (ticket 13). |
| Grounding check | Custom groundedness gate. | Current proof uses post-retrieval `AnswerPolicy`/`ApplyGuardrail` for the managed path. | Keep one `AnswerPolicy` across all paths. No in-call grounding guardrail ([D-49](decision-log.md#d-49)); the in-call input-output guardrail does no grounding (D-99). |
| Citations | Custom. | Managed citations are proven for the baseline. | Normalize citation output across Managed KB and S3 Vectors engine. |
| Doc-level access control | N/A; all indexed docs employee-readable. | MVP uses an employee-readable corpus; the API is public (ADR-0019). | Keep restricted content out of the index until per-user identity and document-level filtering are explicitly designed and proven. |

---

## 5. Proposed Target Architecture Overview (Not Current Deployment)

This target is now built and deployed to the dev account; the heading keeps its old name. The architecture is easiest to understand as **four core planes**. A plane is a major part of the system with a clear job. These planes should stay visible in code, CDK stacks, diagrams, and reviews:

1. **Source sync / acquisition plane** - gets the latest approved content from GitLab and custom Confluence-to-S3 page-text exports. The native Confluence connector is not used. This plane records owner, modified date, deletes, renames, and access status. There is no Jira source (D-47).
2. **Document processing / indexing plane** - turns raw source content into documents Bedrock can index. It handles text extraction, Markdown/HTML cleanup, metadata sidecars, embeddings, exact-index records, delete markers, and Knowledge Base sync.
3. **Retrieval strategy plane** - decides which evidence to use for a query. It owns freshness admission (operator pause only, D-75), query classification, exact-identifier `related` links (D-53), semantic retrieval, metadata filtering, deprecation rules, citation checks, answer grounding, refusal, and the temporary legacy/target selection seam. The S3 Vectors target has no reranking stage on its default path; the Converse experiment adds an optional one (D-100).
4. **Serving / interaction plane** - exposes the controlled `/query` API. The frontends are the Backstage widget and page with their backend plugin, and a local standalone app (D-90). Each calls that API and never talks directly to Bedrock or a vector store.

Cross-cutting controls apply to all four planes: CDK ownership, evaluation, observability, audit, source eligibility, cost controls, and future access-control readiness.

Key terms:
- **Metadata** means facts about a document, such as owner, source URL, modified date, access class, and deprecation status.
- **Embedding** means a numeric representation of text or images used for semantic search.
- **Rerank** means a second ranking step that reorders retrieved results before the answer is written.
- **Tombstone** means a delete marker that prevents removed or renamed source content from being cited later.

This diagram is a high-level overview of the four planes and the end-to-end flow, as of
2026-11-18, D-80 (refreshed by D-81). Each
plane is expanded in [02_architecture_diagrams.md](02_architecture_diagrams.md) (per-plane
data flows), and the detail for each plane is in the prose above.

```mermaid
flowchart LR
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
        API[REST /query<br/>public · audit · cost guard]
    end

    SRC --> SPINE --> KB --> ROUTER
    API -->|query| ROUTER
    ROUTER -->|one QueryOutcome - answer or Refusal + index| API
    CTRL[Cross-cutting · CDK · eval · alarms · budgets · access] -.governs.-> P1
    CTRL -.governs.-> P2
    CTRL -.governs.-> P3
    CTRL -.governs.-> P4
```

## 6. The decoupling design (so you can change things around)

Answer generation goes through `AnswerGenerationPort` (D-68; it was `RetrievalPort`). **Ports** define contracts; **adapters** hold AWS specifics. There are now **three production adapters** behind the port: the legacy Managed Knowledge Base (`BedrockRetrieval`), the chosen S3 Vectors engine (`S3VectorsRetrieval`, RetrieveAndGenerate) and the Converse experiment (`ConverseGeneration`, `src/adapters/bedrock/converse-generation.ts`, D-100). `RETRIEVAL_BACKEND`, which is **required** and has no default (D-33), picks the engine; on the S3 Vectors engine, `GENERATION_PATH` (context `generationPath`) picks between the 2 target adapters. So `AnswerGenerationPort` stays a real seam after ADR-0017's cutover deletes the legacy adapter.

**Terminology (used throughout these docs and the architecture reviews):**
- **Module** - a unit of code with an interface (what callers see) and an implementation (what it hides). A **deep** module hides a lot behind a small interface; a **shallow** module's interface is nearly as complex as its implementation (it earns little).
- **Interface** - the surface a caller depends on: the method signatures and types, not the implementation.
- **Port** - an interface defined in `src/core`/`src/modules` with **no AWS types**, expressing *what* the app needs (e.g. "retrieve evidence") independent of *how*. The stable contract.
- **Adapter** - a concrete implementation of a port living in `src/adapters`, holding the AWS specifics (e.g. the `bedrock-agentic` adapter calls the verified agentic runtime operation). A **fake** adapter is a test double, not a production implementation.
- **Seam** - a point where you can substitute one implementation for another without touching callers; a port is a seam. A seam is **real** when it has two genuine production adapters. `AnswerGenerationPort` **is now a real seam** between the Managed Knowledge Base path (`BedrockRetrieval`), the S3 Vectors engine (`S3VectorsRetrieval`) and the Converse experiment (`ConverseGeneration`, D-100); a fake never counts as a production adapter.
- **Leverage** - how many call sites one interface change reaches. **Locality** - keeping related logic (and therefore the bugs) in one module rather than scattered across many.

**Ports (stable, no AWS types in core):**
- `AnswerGenerationPort.generate(query) -> Result<Draft, RetrievalError>` - implemented contract (D-68). A `Draft` holds the generated text, the Evidence and the retrieval trace; one adapter per generation path (`S3VectorsRetrieval`, `ConverseGeneration` (D-100), legacy `BedrockRetrieval`). `Query` carries filters, freshness/deprecation requirements, and optional `userId`; `userId` is unused in MVP because ADR-0010 excludes restricted content and ADR-0009 has no per-user auth.
- `ExactLookupPort.lookup(identifiers) -> Result<ExactMatch[], LookupError>` - DynamoDB adapter.
- ~~`GenerationPort`~~ - **deleted (ADR-0012).** MVP uses managed generation (`generateResponse=true`), so the agentic call returns the Answer and the port had zero real adapters. Grounding + graceful Refusal live in the **`AnswerPolicy` module** (`src/modules/answering`, applies the Guardrail across all paths - §10), which is *not* a generation-backend port. Reintroduce a `GenerationPort` only when a slice sets `generateResponse=false` and synthesises locally.
- `CostGuardPort.authorizeAgenticCall() -> Result<Allowed | Blocked{reason}, CostGuardError>` - **one domain-specific method (ADR-0007/0012)**: an atomic check-and-increment against the org-wide daily question-count cap (day-one default 10 per UTC day; every question counts, D-53). **Not** `reserve`/`reconcile`; every fresh execution—including a client retry—consumes an allowance. Request keys remain audit correlation, outside this domain port. DynamoDB adapter + fake (external-boundary port); `maxAgentIteration`, kill-switch + Budgets alarm sit alongside.
- `AuditLogPort.recordQuery(event) -> Result<void, AuditLogError>` - **external-boundary port (ADR-0009/0012):** writes source IP, timestamp, query text, routed Tier, outcome/status, and error kind to CloudWatch or another immutable audit sink. This is required because MVP has no SSO/per-user audit.
- ~~`IngestionSourcePort.sync()`~~ - **deleted (owner-confirmed, 2026-07-17):** the TS-side stub had zero production adapters and no `compose.ts` wiring - Python owns ingestion end-to-end (GitLab export, Confluence export). The ingestion seam now lives Python-side as the `SourceAdapter`, `ObjectStore` and `KbSync` Protocols in `ingestion/common/engine.py` (D-50). **Native text Confluence is NOT an adapter** - it's a data source configured on `ManagedKbConstruct` and self-syncs. See the ADR-0012 amendment.
- `ManagedKbConstruct` (infra, legacy) - wraps the Lambda-backed custom resource for the legacy Managed KB. It is a construct, not a port. New managed-KB work uses the native `Type: MANAGED` (AGENTS.md rule 12), and ticket 25 deletes this construct (see §3).

**Rules (enforced by tooling):** AWS SDK types only in `src/adapters/**`; errors are discriminated unions in `Result`; **external-boundary ports have one real adapter + one fake, and a port is a "real seam" only with ≥2 production adapters - a fake is not a second adapter (ADR-0012)**; the Router orchestrates ports, never calls AWS directly.

**Current repo shape** (the target split is built):
```
src/
  core/        result/ entities/ errors/ (+ assertNever)
  modules/     router/ answering/ agentic/ serving/ ports/
  adapters/    bedrock/ (S3VectorsRetrieval, ConverseGeneration, legacy BedrockRetrieval, guardrails,
               answerability) dynamo/ (exact, cost, freshness, feedback) cloudwatch/ serving/ secrets/
               noop/ fake/ + aws-send-client.ts (the shared `send(command)` shape)
  compose.ts   # composition root (fake + production wiring)
infra/         app.ts, ingestion-stack.ts, retrieval-stack.ts, web-stack.ts + constructs/ (one per
               concern; python-export-lambda.ts is the shared exporter helper) + lambdas/
               (circuit breaker, scheduled answer-quality runner, legacy managed-KB custom resource)
ingestion/     # Python: common/ (engine.py, handler.py, lease.py, retry.py, http.py, config.py,
               metadata.py, aws_adapters.py) + gitlab_export/ + confluence_export/ (each: adapter.py,
               <source>_client.py, config.py, content.py, models.py, ports.py, handler.py) + tests/
```
> `infra/AGENTS.md`, `src/AGENTS.md` and `ingestion/AGENTS.md` describe each folder. GitLab ingestion
> is the Python `ingestion/` tree, not `adapters/gitlab`.

**Target ownership after the split:** infrastructure should make ingestion and retrieval separately deployable. Source credentials, source manifests, S3 evidence, document processing, exact index, and candidate index sync belong to `IngestionStack`. API Gateway, Query Lambda, retrieval strategy, guardrails, audit, cost guard, and user-facing serving belong to `RetrievalStack`.

---

## 7. Tiered retrieval router (latency/appropriateness AND cost)

> **Corrected (ADR-0006, superseding ADR-0003): the router's cost role is mode-dependent.** On **`foundationModelType: MANAGED`** agentic uses flat API pricing. The current working estimate is **~$0.006/query only if the call averages about two underlying retrieves**, so the router is mostly justified by **latency/appropriateness, not cost**. On **`CUSTOM`-capable** agentic is **token-metered**, and then the router is *also* a cost lever - sending a simple factual question through an expensive agentic loop burns FM tokens it didn't need, so the **simple lane**, `maxAgentIteration`, and Cost Guard become real cost controls. Reconcile both estimates against the first real bill (ADR-0006).

Route each query to the path best suited to it. AWS's Well-Architected agentic guidance still recommends explicit iteration limits; `maxAgentIteration` is the API parameter enforcing that, and remains a sensible bound.

Every question takes **one lane** (D-53): it is generated, grounded by `AnswerPolicy`, and counted by the cost guard. The earlier tier taxonomy (Simple, Exact, Live) is not reachable: the exact lane was removed, and identifier hits become `related` links on the answer. The `Tier` union in `src/core/entities/entities.ts` still names `simple`, `exact`, `agentic` and `live`, but nothing routes to the others. The Jira tier was deleted (D-47).

| Lane | Trigger | Path | In v1? |
|---|---|---|---|
| **Agentic (answer)** | Every question | Generation through `AnswerGenerationPort`. `maxAgentIteration`=2-3 applies only to the legacy agentic call; the S3 Vectors engine makes no agentic call | **Yes**, the only lane |

**Classification** happens before invocation (deterministic identifier rules + a small complexity classifier). Don't over-engineer the classifier. **Provisional v1 scope:** start *agentic-by-default* with exact-identifier hits shown as `related` links (one lane, D-53), reversible behind the port. Whether the cheap **simple lane** is needed depends on the FM side-by-side test (ADR-0004/0006): on **`MANAGED`** (flat API pricing; current estimate about `$0.006/query` only at about two underlying retrieves) the simple lane is mainly a *latency* tweak and likely unnecessary for MVP; on **`CUSTOM`-capable** (token-metered) it becomes a real **cost** lever worth adding before launch. Decide from the smoke-test accuracy-and-cost numbers, not up front.

---

## 8. The caveats - status after the live deploy (2026-06-23)
- **[VERIFY] A - Confluence connector + managed vector store in eu-west-1 - managed vector store now PROVEN LIVE; Confluence config still open.** A managed KB + S3 data source were created live in eu-west-1 (no self-managed OpenSearch/Aurora/Pinecone). Amazon S3/Confluence/Custom connectors are documented by AWS and visible in-console. **Still open:** the native **Confluence** connector with selected spaces/auth/attachments/deletes is not exercised yet. AWS also marks the Confluence connector as preview and says it does not support multimodal data; if the selected native Confluence path requires OpenSearch Serverless, it conflicts with the cost decision and should not be used for the target. Document-level ACL behavior for the selected Confluence configuration remains target-account verification. Low impact while ADR-0010 keeps the corpus employee-readable.
- **[VERIFY] B - multimodal is connector-dependent - RESOLVED (confirmed).** AWS docs: *"Multimodal … is only supported with Amazon S3 and custom data sources. Other data source types will skip multimodal files during ingestion."* The native **Confluence connector skips images/diagrams/tables.** **Decision:** diagram-heavy Confluence spaces use the **custom export → S3 → S3 connector** path (same as GitLab); text-only spaces can use the native connector.
- **[VERIFY] C - CDK/CloudFormation coverage - PARTLY UPDATED (again 2026-07-13).** The current proof used `ManagedKbConstruct` as a Lambda-backed custom resource and successfully created/destroyed the KB + S3 data source with async `CREATING→ACTIVE` polling. Current CloudFormation docs include `ManagedKnowledgeBaseConnectorConfiguration` for data sources and `S3_VECTORS` storage for vector Knowledge Bases, and the `AWS::S3Vectors` L1s ship in aws-cdk-lib ≥ 2.260.0 (installed) - so the S3 Vectors engine's native provisioning path is doc- and type-confirmed and now built in code. **Still open:** the live `S3_VECTORS` KB create/update/delete lifecycle in the target account, and whether native CDK/CloudFormation fully covers the *managed*-KB workflow (or keep the custom resource inside `ManagedKbConstruct`).
- **[VERIFY] D - pricing, models, and runtime behavior - runtime RESOLVED LIVE; pricing/accuracy still open.** Runtime is proven: `Retrieve` + `AgenticRetrieveStream` (MANAGED) work, **need no customer model access**, the IAM action is `bedrock:AgenticRetrieveStream`, the event-stream returns results/citations/trace, and `StartIngestionJob` indexes. **Resolved by the first dev deploy (2026-07-28, `docs/archive/STEP0_CONSOLE_GATE.md`):** the live S3 Vectors KB create/update/delete lifecycle and the `eu.` inference-profile wiring (generation then ran on Sonnet 4.5; the default is now Haiku 4.5, and Sonnet 4.5 is Legacy and refused, D-52). **Still open:** the qualitative cutover go/no-go (ADR-0017) and reconciling the pricing baseline against a real bill.

**Lock-in note (conscious trade):** if text-heavy Confluence spaces use the native connector, that content goes straight into the managed index and does **not** land in the S3 spine. Diagram-heavy spaces should use the custom Confluence-to-S3 export so the evidence can be replayed, processed, and compared across retrieval candidates.

---

## 9. Ingestion (current and target)

**Current ingestion:** GitLab and Confluence export to S3 through one Python engine (`ingestion/common/engine.py`, D-50) with 1 adapter per source. It writes clean Markdown and `.metadata.json`, uses content-SHA change detection, updates exact-lookup rows in DynamoDB, and handles delete/rename tombstones.

**Index sync:** the Step Functions sync workflow owns `StartIngestionJob`. With the workflow on, the exporters run with `TRIGGER_INGESTION=false`, so source export is separate from index sync.

**Confluence ingestion:** one path.

- Native Confluence connector: not used.
- Custom Confluence-to-S3 export of page text. Attachments are not exported (D-71).

**Jira rule:** there is no Jira tier and no Jira ingestion (D-47).

**Source eligibility (ADR-0010):** only employee-readable spaces/repos/prefixes are indexed. Restricted content is made employee-readable upstream or excluded; the MVP does not mirror source permissions.

---

## 10. Accuracy stack
1. **Semantic (vector) retrieval** - the chosen S3 Vectors engine has **no hybrid/keyword search and no reranker on its default path** (Amazon/Cohere Rerank are absent in eu-west-1). Both are **accepted handicaps** recorded in ADR-0015 (2026-07-13 amendment) and ADR-0017 (accepted risks 1-2). The Converse experiment (off by default, D-100) can rerank in eu-central-1; ticket 21 decides whether it stays. The in-region levers are a larger top-k plus prompt-side ordering. Item 3 below (exact lookup) adds `related` links; it does not add evidence to the answer (D-53). *(Hybrid search + managed reranking describe the legacy Managed KB path, which is deleted at cutover - do not read them as properties of the target.)*
2. **Agentic retrieval** for complex queries - multi-hop + per-step sufficiency, visible via `traceEvent`. Legacy path only; the S3 Vectors engine uses `RetrieveAndGenerate`.
3. **Exact lookup** - deterministic coverage of identifiers, returned as `related` links (D-53).
4. **Guardrails contextual grounding** - this is a live-finding area, so re-test it in the target account. The public API documents `policyConfiguration.bedrockGuardrailConfiguration`; the repo's live proof found in-call guardrails work only on `CUSTOM` and that `AgenticRetrieveStream` rejects them on `MANAGED`. On every path, grounding is applied **post-retrieval** by the Answer Policy (`ApplyGuardrail`), once per answer (D-49). The in-call input-output guardrail on `RetrieveAndGenerate` does no grounding (D-99). Contextual grounding requires **all three** inputs: `grounding_source` (evidence) + **`query`** + `guard_content` (answer).
5. **Single Answer Policy across all paths (the actual grounding mechanism, live-verified)** - every answer runs through one `AnswerPolicy` module (the one lane, D-53) that calls `ApplyGuardrail` with the query+evidence+answer and returns a **graceful refusal** when ungrounded. Live: a grounded query returns a cited answer; an out-of-corpus query returns `refused:true` ("I couldn't find a grounded answer in the docs"). This single post-retrieval gate (not the in-call guardrail) is what guarantees no path ships ungrounded on `MANAGED`.

Citations are thin pointers (index spans → result references → source URL/title).

---

## 11. Adversarial review
- **Days-old service, no field track record / community examples of the new Agentic Retriever** (existing agentic-RAG samples use older KB + LlamaIndex). Mitigation (ADR-0001): the **early eval (week-one smoke test) is the risk control** - prove accuracy on the corpus before building on top, abort/rethink cheaply if it fails. The `AnswerGenerationPort` (formerly `RetrievalPort`, D-68) lets us swap to a *different managed* backend; the self-managed pipeline is **not** a buildable Plan B (ADR-0001), so it is not the mitigation.
- **Accuracy unproven on your corpus** - "high accuracy" is measured, not taken on faith. Eval gate before launch.
- **Access control accepted MVP risk (ADR-0009/0010)** - `/query` is a public, unauthenticated REST API (ADR-0019 superseded the IP allowlist of ADR-0009); anyone with the URL can read the corpus, a confidentiality risk, not only a cost risk. Backstage is the intended route, not an enforced boundary. No SSO/per-user auth in MVP. This deliberately accepts no per-user audit, revocation, user throttling, or `userContext` ACL enforcement, and is valid only because ADR-0010 limits the indexed corpus to employee-readable content.
- **CDK provisioning uncertainty** for the managed KB - mitigated by keeping provisioning behind one construct (`ManagedKbConstruct`, §3). The Lambda-backed custom-resource path is live-proven; the current native CloudFormation/CDK path still needs target-account proof before it replaces the custom resource.
- **Cost** - **mode-dependent (ADR-0006, superseding ADR-0003).** On **`MANAGED`** agentic has flat API pricing, but the `~$0.006/query` and `~$66/month` figures assume about two underlying retrieves and 11k monthly queries. Treat them as estimates until measured and reconciled against billing. On **`CUSTOM`-capable** it is token-metered; the `~$0.068/query` and `~$748/month` Sonnet-class figures are also estimates and would likely breach the £600 budget once storage, Guardrails, infra, and FX are included. The first real bill decides which cost world we're in (ADR-0006). Protection is an **org-wide cap + kill-switch** (ADR-0005 - no per-team breakdown); `maxAgentIteration` and the simple lane are cost levers only on the `CUSTOM` path. Confirm eu-west-1 Haiku/Nova token rates + the `eu.` inference-profile requirement in console.
- **Lock-in** - managed owns chunking/embedding/retrieval; any native text-only Confluence path bypasses the spine. Mitigated by GitLab-in-S3, custom Confluence-to-S3 for multimodal spaces, and the retrieval port boundary.
- **Confluence multimodal gap - CONFIRMED real (VERIFY B):** current AWS docs state multimodal ingestion is *"only supported with Amazon S3 and custom data sources. Other data source types will skip multimodal files during ingestion"* - so the native Confluence connector **silently drops images/diagrams/tables.** Diagram-heavy spaces must use the custom export → S3 → S3-connector path. (See §8.)
- **Black-box retrieval tuning** - can't tune managed chunking/merge directly; the exact-lookup tier and Guardrails give control around the box; `traceEvent` gives diagnosability.
- **[VERIFY] status (after the live deploy 2026-06-23):** **A** - managed KB + managed vector store + S3 data source **created live in eu-west-1**; native **Confluence** config remains open. **B** multimodal - resolved by AWS docs for source choice (S3/custom only), but extraction quality still needs corpus tests. **C** CDK - current proof resolved the custom-resource path; native CloudFormation coverage must be re-tested because AWS docs now expose more managed data-source and S3 Vectors shapes. **D** - runtime **resolved live** for the current proof (`Retrieve`/`AgenticRetrieveStream`/`StartIngestionJob` work, no model access needed for MANAGED); pricing + accuracy still need the side-by-side test.

## 12. References (verified this session)
- **2026-07-13 fact-check set** (historical source set; current code contracts take precedence): [S3 Vectors GA announcement](https://aws.amazon.com/blogs/aws/amazon-s3-vectors-now-generally-available-with-increased-scale-and-performance/) + [17-region expansion](https://aws.amazon.com/about-aws/whats-new/2026/03/s3-vectors-expands-17-regions/); [S3 Vectors with Bedrock KB](https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors-bedrock-kb.html); [S3 Vectors limitations](https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors-limitations.html); [CFN KnowledgeBase StorageConfiguration (`S3_VECTORS`)](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-properties-bedrock-knowledgebase-storageconfiguration.html); [Managed Knowledge Base](https://docs.aws.amazon.com/bedrock/latest/userguide/kb-build-managed.html); [classic Confluence connector](https://docs.aws.amazon.com/bedrock/latest/userguide/confluence-data-source-connector.html); [reranking regions](https://docs.aws.amazon.com/bedrock/latest/userguide/rerank-supported.html); [KB supported models/regions](https://docs.aws.amazon.com/bedrock/latest/userguide/knowledge-base-supported.html); [inference profiles](https://docs.aws.amazon.com/bedrock/latest/userguide/inference-profiles-support.html); [BDA regions](https://aws.amazon.com/about-aws/whats-new/2025/07/amazon-bedrock-data-automation-additional-aws-regions/); [Bedrock pricing](https://aws.amazon.com/bedrock/pricing/).
- AWS News Blog, "Introducing Amazon Bedrock Managed Knowledge Base" (17 Jun 2026) - connectors, Smart Parsing, Agentic Retriever, AgentCore Gateway, Dublin availability, same-APIs, model flexibility, pricing dimensions.
- Agentic Retrieval API references - request/response shape includes `maxAgentIteration` (min 2), `foundationModelType` `MANAGED`/`CUSTOM`, Guardrail policy config, `userContext` ACLs, trace events, and streaming citations. Treat the exact retriever-count limit and in-call Guardrail behavior as target-account verification items; the current proof found in-call Guardrails work only on `CUSTOM`, with `MANAGED` using post-retrieval `AnswerPolicy`/`ApplyGuardrail`. **Local fact-check 2026-06-22:** AWS CLI `2.35.9` does not list `agentic-retrieve-stream`, but current JS SDK, botocore, and public API references expose `AgenticRetrieveStream`. Verify live target-account behavior in the side-by-side test.
- **AWS Bedrock pricing page - https://aws.amazon.com/bedrock/pricing/ (verified 2026-06-21).** *"Agentic Retrieval - Managed LLM planning: $4.00 per 1,000 Agentic Retrieve API calls + $1.00 per 1,000 underlying Retrieve API calls"*; *"with an LLM of your choice, you pay $1.00 per 1,000 underlying Retrieve API calls plus model provider pricing for the LLM"*; storage *"$5.00 per GB of raw data / month"*; standard retrieval *"$1.00 per 1,000 API calls"*. Rates region-uniform (no eu-west-1 table). See ADR-0006.
- **AWS Bedrock docs - multimodal/connectors (VERIFY B):** *"Multimodal content … is only supported with Amazon S3 and custom data sources. Other data source types will skip multimodal files during ingestion."* (`data-source-connectors.html`, `kb-multimodal-choose-approach.html`).
- **AWS CloudFormation/CDK refs (VERIFY C):** Current CFN docs show `ManagedKnowledgeBaseConnectorConfiguration` on `AWS::Bedrock::DataSource`, `MANAGED_KNOWLEDGE_BASE_CONNECTOR` as a data-source type, and `S3_VECTORS` as a Knowledge Base storage type. They also show `KnowledgeBaseConfiguration.Type` as `VECTOR | KENDRA | SQL`. Therefore the old claim "no CFN counterpart" is too broad. The narrower implementation gate is: prove whether current CDK/CFN covers the exact managed-KB creation/update/delete workflow, or keep the Lambda-backed custom resource behind `ManagedKbConstruct`.
- **Pricing correction trail (ADR-0003 → ADR-0006):** the original docs' "flat per-query on a proprietary model" was *mode-conflation* - correct for `MANAGED` ($4/1k agentic + $1/1k underlying, flat), wrong only for `CUSTOM` (token-metered). ADR-0003 over-retracted; ADR-0006 (backed by the pricing-page quote above) is the accurate record. The launch blog itself states pricing only as "indexed-data-stored + number-of-retrievals, on-demand"; the per-mode breakdown comes from the pricing page.
- AWS Bedrock KB User Guide / launch-week Agentic Retrieval material - claims: customer-owned/invoked FM; loop = plan → retrieve → full-doc expansion (`GetDocumentContent`) → evaluate → iterate (`maxAgentIteration`) → synthesize; speculative retrieval; and Guardrail integration. **Treat retriever limits, in-call Guardrail details, IAM/action details, and exact target-account behavior as [VERIFY] until the target account proves them.** Contextual grounding itself should be applied through `AnswerPolicy`/`ApplyGuardrail` on the `MANAGED` default.
- AWS Bedrock KB User Guide/API docs - retrieval-time user context exists, but the exact connector-level ACL behavior must be verified for the selected source path. Unused in MVP because ADR-0010 excludes restricted content and ADR-0009 provides no per-user identity.
- AWS ML Blog, "New in Amazon Bedrock AgentCore" - Managed KB as the organizational-knowledge layer on AgentCore (named adopter: Sony); reinforces AgentCore Gateway as the primary multi-agent integration path.
- *Launch blog updated 19 Jun 2026* (screenshots corrected) - docs are iterating fast; re-verify [VERIFY] items periodically.
