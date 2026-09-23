# RAG System - Architecture (Four-Plane RAG On AWS Bedrock)

## Start Here

This page separates four things:

1. What is deployed today.
2. What the target architecture should become.
3. Which AWS details have already been proven.
4. Which details still need verification before implementation.
5. Which older material is historic or superseded.

Document status:

- Version: `v3.4`.
- Current deployed proof verified: 2026-06-23 (legacy `RagStack`).
- Target architecture rethink date: 2026-07-12; owner decision (ADR-0017): 2026-07-14; target built in code: 2026-07-16.
- Region: `eu-west-1` / Dublin.
- Infrastructure: AWS CDK in TypeScript.
- Ingestion runtime: Python where source APIs or document processing make that simpler.

Status terms used in this document:

| Status | Meaning |
|---|---|
| **Current deployed proof** | Exists today as one deployed `RagStack`. It proves the Bedrock path works, but it is not the recommended final architecture. |
| **Proposed target** | The 2026-07-12 four-plane architecture, split into `RagIngestionStack` and `RagRetrievalStack` (D-21). Chosen (ADR-0017) and **built in code, now DEPLOYED TO DEV (first dev deploy 2026-07-28, live-verified; `STEP0_CONSOLE_GATE.md`)**; the remaining open work is the cutover spot check, then deleting the legacy `RagStack`. |
| **Historic / superseded** | Older pre-gate plans, earlier architecture drafts, and stale implementation notes. Keep for context only; do not implement from them unless reconciled with current docs and ADRs. |
| **Excluded** | Deliberately not part of the proposed architecture. OpenSearch and other high standing-cost search platforms are excluded because the standing cost does not fit this system. |
| **Still verify** | Must be proven in the target AWS account before launch. |

## Live Today vs Target Architecture

*"Live today" = deployed and serving in AWS. "Target" = the chosen architecture (ADR-0017).*

> **Status update (2026-07-28): the target S3 Vectors engine is now DEPLOYED & live-verified in dev**
> (shared account 284455008985, eu-west-1) - `RagIngestionStack` + `RagRetrievalStack`. Live-proven:
> S3 Vectors KB lifecycle, ingestion 10/10, `/query` grounded cited answers + honest refusals,
> freshness + rich citations + deprecation suppression, kill-switch 429, least-privilege KB IAM.
> Generation runs on **Claude Sonnet 4.5** (Haiku 4.5 model access not yet enabled). The legacy
> `RagStack` also still runs (cutover pending). Evidence: `STEP0_CONSOLE_GATE.md`. Path to production:
> `15_production_readiness.md`. AWS best-practice review: `16_aws_architecture_review.md`. Six runtime
> bugs found+fixed at first deploy are recorded in `decision-log.md` (D-21..D-23).

| Area | Live today (deployed proof) | Target architecture |
|---|---|---|
| Stack boundary | One `RagStack`. | Two CDK stacks: `IngestionStack` and `RetrievalStack`. |
| Source sync | GitLab export to S3 is proven. Jira live lookup exists. | GitLab plus custom Confluence-to-S3 export for diagram-heavy or multimodal spaces feed an S3 evidence spine. Native text-heavy Confluence is only a proof-only candidate and is not default while the documented path depends on OpenSearch Serverless. Jira changing tickets stay live; curated Jira snapshots are optional for stable postmortems or runbooks. |
| Processing and indexing | S3 data source ingestion proves the seed-corpus path. | Text-first normalization, metadata sidecars, exact index, tombstones, then Bedrock Data Automation for useful multimodal content. |
| Retrieval | Managed Bedrock Knowledge Base with exact lookup and agentic retrieval (legacy, still live). | **S3 Vectors is the chosen target engine (ADR-0017)**, built in code behind `RetrievalPort`. The legacy Managed KB runs in parallel only until the ~30-question cutover spot check passes, then it is deleted - no measured bake-off. |
| Serving | API Gateway REST, Query Lambda, cost guard, audit, IP allowlist, and Jira live adapter. | Same controlled `/query` boundary, with retrieval strategy, citations, refusal, trace IDs, cost data, and evaluation outputs made explicit. |

## Current Deployed Proof

The current system is one CDK stack called `RagStack`.

It has been deployed and verified against the live AWS API. It proves that:

- Amazon Bedrock Managed Knowledge Base can be created in `eu-west-1`.
- An S3 data source can be connected and ingested.
- The seed corpus can be indexed.
- `Retrieve` and `AgenticRetrieveStream` return cited answers.
- Exact lookup works alongside Bedrock retrieval.
- Honest refusal, cost cap, kill switch, circuit breaker, and IP allowlist work.

The limitation is architectural: ingestion, retrieval, and serving are too tightly packed into one stack.

## Target Architecture

The target design keeps the proven Bedrock path, but separates the system into two CDK stacks:

- `IngestionStack`: source sync, S3 evidence, document processing, metadata, exact index, Knowledge Base sync, and the retrieval candidate indexes.
- `RetrievalStack`: `/query`, retrieval strategy, Jira live lookup, answer policy, citations, Guardrails, audit, cost guard, and serving.

The target system has four planes:

1. Source sync.
2. Document processing and indexing.
3. Retrieval strategy.
4. Serving and interaction.

GitLab (`.md` changes only) plus custom Confluence-to-S3 export for diagram-heavy or multimodal spaces feed the same S3 evidence spine. Native text-heavy Confluence is only a proof-only candidate. Current AWS docs tie the Confluence connector to OpenSearch Serverless, so it is not part of the default target while OpenSearch is excluded for cost. **The S3 Vectors engine is the chosen retrieval target (ADR-0017), built in code;** the legacy Managed Knowledge Base path keeps serving only until the cutover spot check passes, then it is deleted.

## Still Open

**Now PROVEN live (2026-07-28 dev deploy - no longer open):** the S3 Vectors KB create/update/delete
lifecycle, native provisioning (no custom-resource Lambda), ingestion, `/query` grounded+refusal,
freshness/deprecation, kill-switch. See `STEP0_CONSOLE_GATE.md`.

Genuinely open (the launch gate - full plan in `15_production_readiness.md`):

- **[OWNER]** Prod-account bring-up: a separate prod account, `env=prod`, real office/VPN CIDRs.
- **[OWNER]** Enable **Claude Haiku 4.5** model access (running on Sonnet 4.5 until then); swap `MODEL_ARN`.
- **[OWNER]** Real, source-owner-approved GitLab/Confluence content (ADR-0010) + optional `bdaProfileArn`
  for image extraction (BDA built but never run live).
- **Refusal reliability + evaluation:** refusal is non-deterministic (measured); fix = roadmap **R1**
  (pre-gen score gate) calibrated by **R5** eval (prefer managed Bedrock RAG Evaluation). See `docs/14`.
- **Retrieval accuracy vs AWS best practice:** no hybrid/reranker in-region - mitigations R3 + app-side
  rerank (`docs/16`).
- The ~30-question **cutover** spot check, then delete the legacy `RagStack` (ADR-0017).
- First-bill cost reconciliation; AWS-SRA hardening (KB observability logs, KMS CMK, VPC/PrivateLink).
- Confluence spaces/permissions/attachments exercised live; Managed-KB Confluence connector multimodal behaviour.

## Proven AWS Details

These details are low-level, but they matter because they came from live deployment or API testing. Treat them as implementation facts for this repo, and re-check them in the target account before expanding scope:

- Managed Knowledge Base S3 data source uses `MANAGED_KNOWLEDGE_BASE_CONNECTOR`.
- The S3 connector shape needs a bucket name, not a bucket ARN.
- The ingestion operation is `StartIngestionJob`.
- The agentic runtime operation is `AgenticRetrieveStream`.
- The IAM action is `bedrock:AgenticRetrieveStream`, and it must be granted on `*` because it has no resource-level support.
- The public API documents `policyConfiguration.bedrockGuardrailConfiguration`; the repo's live proof found `AgenticRetrieveStream` with `foundationModelType: MANAGED` rejects in-call Guardrails. Re-test this in the target account. The default grounding path is post-retrieval `AnswerPolicy` and `ApplyGuardrail`.
- `ApplyGuardrail` contextual grounding needs the grounding source, the query, and the content being checked.
- `Retrieve` on a managed Knowledge Base rejects `vectorSearchConfiguration`; use the managed default search configuration.
- `MANAGED` agentic retrieval does not require customer model access.
- Metadata sidecars use typed `metadataAttributes`.
- Agentic citations come from result metadata keys such as `_source_uri` and `_document_title`.

## Fact-Check Status

AWS documentation confirms these architecture-shaping facts:

- Bedrock Knowledge Bases documents S3, Confluence, SharePoint, Salesforce, Web Crawler, and Custom data sources; it does not list GitLab or Jira. GitLab needs custom export, and Jira should stay live lookup unless curated snapshots are exported.
- Multimodal content is supported with S3 and custom data sources. Other connector types skip multimodal files during ingestion, so diagram-heavy Confluence content must use a custom Confluence-to-S3 path.
- Bedrock Data Automation can convert multimedia into text representations for Knowledge Base retrieval.
- S3 Vectors is a managed vector storage option with similarity queries, metadata filtering, and Bedrock Knowledge Bases integration.

Facts re-verified against current AWS documentation on **2026-07-13** (sources in §12):

- **S3 Vectors is GA in eu-west-1** (the 2025-12 GA launch included Ireland; 17 more regions added 2026-03). ADR-0015's region caveat is resolved on the docs side.
- **Native provisioning shapes exist end to end:** CloudFormation `AWS::Bedrock::KnowledgeBase` accepts `Type: S3_VECTORS` + `S3VectorsConfiguration`, and the `AWS::S3Vectors` L1s ship in aws-cdk-lib ≥ 2.260.0 (installed in this repo). Live lifecycle behavior still needs target-account proof.
- **Bedrock KB on S3 Vectors is semantic-only** (hybrid search is documented as OpenSearch-Serverless-only) and caps custom metadata at **2 KB filterable / 40 KB total / 50 keys per vector** (D-25 corrected the old "1 KB / 35-key"), with no `startsWith`/`stringContains` filters and float32 embeddings only.
- **No Bedrock reranking in eu-west-1:** Amazon Rerank 1.0 and Cohere Rerank 3.5 do not list Ireland, while the legacy Managed Knowledge Base includes a built-in managed reranker - an accepted handicap of the chosen S3 Vectors engine (ADR-0015/0017).
- **The Managed Knowledge Base documents 7 native connectors** (S3, SharePoint, Confluence, Web Crawler, Google Drive, OneDrive, Custom) with a built-in multimodal parser; the OpenSearch-Serverless tie applies to the *classic* Confluence connector, not the managed one. Verify the managed connector's multimodal behavior before building a custom Confluence exporter.
- **Bedrock Data Automation (standalone) is GA in eu-west-1**, but the Bedrock KB built-in BDA *parser option* is us-west-2 preview only - multimodal processing must run standalone BDA writing text back to S3.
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
The earlier self-managed design existed mainly because affordable **hybrid search** was not available and OpenSearch is excluded on cost. S3 Vectors is attractive because it provides managed vector storage, similarity search, metadata filtering, and Bedrock Knowledge Bases integration; its semantic-only retrieval (no reranker in eu-west-1) is an accepted handicap (ADR-0017 risk). Amazon Bedrock **Managed Knowledge Base** provided the fastest proven baseline (managed retrieval, citations, agentic retrieval in eu-west-1) and still serves live. The durable architecture is the S3 evidence spine, metadata contract, retrieval strategy, evaluation harness, and CDK stack ownership. **Per ADR-0017 the S3 Vectors engine is the chosen target** (built in code); the legacy Managed Knowledge Base runs in parallel only until the ~30-question cutover spot check passes, then it is deleted.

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
- Diagram-heavy Confluence content should use the custom S3 path so images, tables, PDFs, audio, and video can be processed before indexing.

### Runtime Facts

- `AgenticRetrieveStream` is exposed through current SDK/API references.
- The local AWS CLI version used during verification did not expose `agentic-retrieve-stream`, so runtime tests should use current SDKs.
- In-call Guardrails work only with `CUSTOM` agentic retrieval. For `MANAGED`, grounding runs after retrieval through `AnswerPolicy` and `ApplyGuardrail`.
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
- KMS.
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

| Concern | Earlier proposal | Current deployed proof | Proposed target |
|---|---|---|---|
| CDK shape | One broad stack. | One deployed `RagStack`. | Split into `IngestionStack` and `RetrievalStack`. |
| Chunking / embedding / vector store | Custom chunking, embedding, and vector store. | Managed Knowledge Base baseline is live. | Keep Managed Knowledge Base baseline; test S3 Vectors engine on the same evidence. |
| Hybrid search / reranking | Not available cheaply. | Managed Knowledge Base path is the working baseline. | Keep managed retrieval/reranking where it performs; measure before replacing. |
| Retrieval orchestration | Custom merge. | `Retrieve` and `AgenticRetrieveStream` are proven in the current proof. | Centralize retrieval policy behind `RetrievalPort`; use Managed KB baseline and S3 Vectors engine adapters. |
| Confluence ingestion | Custom Python crawler. | Not fully proven in the current deployed proof. | Use custom Confluence-to-S3 export for diagram-heavy or multimodal spaces. Treat native text-heavy Confluence as a proof spike only, not the default implementation path, while its documented path depends on OpenSearch Serverless. |
| GitLab ingestion | Custom Python crawler. | GitLab export to S3 is proven. | Keep it, but slim it to source sync and evidence writing; Step Functions owns downstream sync. |
| Exact-identifier lookup | DynamoDB entity index. | Proven and worth keeping. | Keep DynamoDB exact lookup because vector retrieval is weak on exact IDs, flags, routes, and error codes. |
| Jira live data | Live tool. | Jira live adapter exists. | Keep changing tickets live. Ingest only curated stable postmortems or runbooks as snapshots. |
| Cost cap | DynamoDB reserve/reconcile. | DynamoDB cost guard works. | Keep org-wide cap, kill switch, and measured bill reconciliation. Revisit scope when S3 Vectors `RetrieveAndGenerate` is tested. |
| Evaluation harness | Later slice. | Not binding enough. | Pull forward. The retrieval engine is chosen (ADR-0017); the eval harness now gates **org-wide rollout** on answer quality, citations, refusal behavior, freshness, latency, and cost. |
| Grounding check | Custom groundedness gate. | Current proof uses post-retrieval `AnswerPolicy`/`ApplyGuardrail` for the managed path. | Keep one `AnswerPolicy` across all paths. In-call guardrails are only for a verified `CUSTOM` agentic path. |
| Citations | Custom. | Managed citations are proven for the baseline. | Normalize citation output across Managed KB and S3 Vectors engine. |
| Doc-level access control | N/A; all indexed docs employee-readable. | MVP uses employee-readable corpus and IP allowlist. | Keep restricted content out of the index until per-user identity and document-level filtering are explicitly designed and proven. |

---

## 5. Proposed Target Architecture Overview (Not Current Deployment)

The architecture is easiest to understand as **four core planes**. A plane is a major part of the system with a clear job. These planes should stay visible in code, CDK stacks, diagrams, and reviews:

1. **Source sync / acquisition plane** - gets the latest approved content from GitLab and custom Confluence-to-S3 exports for diagram-heavy or multimodal spaces. Native text-heavy Confluence is a proof-only candidate while its documented connector path requires OpenSearch Serverless. This plane records owner, modified date, deletes, renames, and access status. Jira is secondary: live lookup for changing tickets, optional curated snapshots only for stable postmortems/runbooks.
2. **Document processing / indexing plane** - turns raw source content into documents Bedrock can index. It handles text extraction, Markdown/HTML cleanup, image/table/diagram processing, metadata sidecars, embeddings, exact-index records, delete markers, and Knowledge Base sync.
3. **Retrieval strategy plane** - decides which evidence to use for a query. It owns query classification, exact-match priority, semantic/hybrid retrieval, metadata filtering, freshness/deprecation rules, reranking, citation checks, answer grounding, refusal, and selection between the Managed Knowledge Base path and the S3 Vectors engine.
4. **Serving / interaction plane** - exposes the controlled `/query` API. A frontend is optional and later; when added, it must call that API and must never talk directly to Bedrock or a vector store.

Cross-cutting controls apply to all four planes: CDK ownership, evaluation, observability, audit, source eligibility, cost controls, and future access-control readiness.

Key terms:
- **Metadata** means facts about a document, such as owner, source URL, modified date, access class, and deprecation status.
- **Embedding** means a numeric representation of text or images used for semantic search.
- **Rerank** means a second ranking step that reorders retrieved results before the answer is written.
- **Tombstone** means a delete marker that prevents removed or renamed source content from being cited later.

This diagram is a high-level overview of the four planes and the end-to-end flow. Each
plane is expanded in [02_architecture_diagrams.md](02_architecture_diagrams.md) (per-plane
data flows), and the detail for each plane is in the prose above.

```mermaid
flowchart LR
    subgraph P1["1 · Source sync"]
        SRC[GitLab · Confluence<br/>Jira]
    end

    subgraph P2["2 · Processing & indexing"]
        SPINE[(S3 evidence spine<br/>+ metadata sidecars)]
        KB[(Knowledge Base · S3 Vectors<br/>+ DynamoDB exact)]
    end

    subgraph P3["3 · Retrieval strategy"]
        ROUTER[Classify · retrieve · rerank<br/>ground · cite · refuse]
    end

    subgraph P4["4 · Serving"]
        API[REST /query<br/>allowlist · audit · cost guard]
    end

    SRC --> SPINE --> KB --> ROUTER
    API -->|query| ROUTER
    ROUTER -->|cited answer| API
    CTRL[Cross-cutting · CDK · eval · alarms · budgets · access] -.governs.-> P1
    CTRL -.governs.-> P2
    CTRL -.governs.-> P3
    CTRL -.governs.-> P4
```

## 6. The decoupling design (so you can change things around)

Retrieval candidate and lane selection go through `RetrievalPort`. **Ports** define contracts; **adapters** hold AWS specifics. There are now **two production adapters** behind the port: the legacy Managed Knowledge Base (`BedrockRetrieval`) and the chosen S3 Vectors engine (`S3VectorsRetrieval`), selected by `RETRIEVAL_BACKEND`, which is **required** and has no default (D-33) - so `RetrievalPort` is a real seam in code (ADR-0015/0017). Note the seam reverts to hypothetical when ADR-0017's cutover deletes the legacy adapter.

**Terminology (used throughout these docs and the architecture reviews):**
- **Module** - a unit of code with an interface (what callers see) and an implementation (what it hides). A **deep** module hides a lot behind a small interface; a **shallow** module's interface is nearly as complex as its implementation (it earns little).
- **Interface** - the surface a caller depends on: the method signatures and types, not the implementation.
- **Port** - an interface defined in `src/core`/`src/modules` with **no AWS types**, expressing *what* the app needs (e.g. "retrieve evidence") independent of *how*. The stable contract.
- **Adapter** - a concrete implementation of a port living in `src/adapters`, holding the AWS specifics (e.g. the `bedrock-agentic` adapter calls the verified agentic runtime operation). A **fake** adapter is a test double, not a production implementation.
- **Seam** - a point where you can substitute one implementation for another without touching callers; a port is a seam. A seam is **real** when it has two genuine production adapters. `RetrievalPort` **is now a real seam** between the Managed Knowledge Base path (`BedrockRetrieval`) and the S3 Vectors engine (`S3VectorsRetrieval`); a fake never counts as a production adapter.
- **Leverage** - how many call sites one interface change reaches. **Locality** - keeping related logic (and therefore the bugs) in one module rather than scattered across many.

**Ports (stable, no AWS types in core):**
- `RetrievalPort.retrieve(query, strategy) -> Result<Evidence, RetrievalError>` - implemented contract. `strategy` selects the retrieval candidate and lane: Managed Knowledge Base simple `Retrieve`, Managed Knowledge Base agentic `AgenticRetrieveStream`, or S3 Vectors engine `RetrieveAndGenerate` / retrieve path. `Query` carries filters, freshness/deprecation requirements, and optional `userId`; `userId` is unused in MVP because ADR-0010 excludes restricted content and ADR-0009 has no per-user auth.
- `ExactLookupPort.lookup(identifiers) -> Result<ExactMatch[], LookupError>` - DynamoDB adapter.
- `LiveDataPort.fetch(issueKeys) -> Result<LiveContext[], LiveError>` - Jira adapter, time-boxed, fail-soft.
- ~~`GenerationPort`~~ - **deleted (ADR-0012).** MVP uses managed generation (`generateResponse=true`), so the agentic call returns the Answer and the port had zero real adapters. Grounding + graceful Refusal live in the **`AnswerPolicy` module** (`src/modules/answering`, applies the Guardrail across all paths - §10), which is *not* a generation-backend port. Reintroduce a `GenerationPort` only when a slice sets `generateResponse=false` and synthesises locally.
- `CostGuardPort.authorizeAgenticCall() -> Result<Allowed | Blocked{reason}, CostGuardError>` - **one domain-specific method (ADR-0007/0012)**: an atomic check-and-increment against the org-wide daily agentic query-count cap (day-one default 10 per UTC day). **Not** `reserve`/`reconcile`; every fresh execution—including a client retry—consumes an allowance. Request keys remain audit correlation, outside this domain port. DynamoDB adapter + fake (external-boundary port); `maxAgentIteration`, kill-switch + Budgets alarm sit alongside.
- `AuditLogPort.recordQuery(event) -> Result<void, AuditLogError>` - **external-boundary port (ADR-0009/0012):** writes source IP, timestamp, query text, routed Tier, outcome/status, and error kind to CloudWatch or another immutable audit sink. This is required because MVP has no SSO/per-user audit.
- ~~`IngestionSourcePort.sync()`~~ - **deleted (owner-confirmed, 2026-07-17):** the TS-side stub had zero production adapters and no `compose.ts` wiring - Python owns ingestion end-to-end (GitLab export, Confluence export, attachment extraction). The ingestion seam now lives Python-side as `KbSync`/`ObjectStore` Protocols in `ingestion/common/ports.py`, imported by each package's own `ingestion/{gitlab_export,confluence_export,attachment_extract}/ports.py`. **Native text Confluence is NOT an adapter** - it's a data source configured on `ManagedKbConstruct` and self-syncs. See the ADR-0012 amendment.
- `KnowledgeBaseProvisioner` (infra) - wraps the current Lambda-backed custom resource and can later swap to the native CloudFormation/CDK path if that path fully covers the target managed-KB workflow (see §3).

**Rules (enforced by tooling):** AWS SDK types only in `src/adapters/**`; errors are discriminated unions in `Result`; **external-boundary ports have one real adapter + one fake, and a port is a "real seam" only with ≥2 production adapters - a fake is not a second adapter (ADR-0012)**; the Router orchestrates ports, never calls AWS directly.

**Current repo shape before the target split:**
```
src/
  core/        result/ entities/ errors/ (+ assertNever)
  modules/     router/ answering/ agentic/ serving/ ports/
  adapters/    bedrock/ (retrieval + guardrails) dynamo/ (exact + cost) cloudwatch/ jira/ serving/ fake/
               aws-send-client.ts (shared AwsSendClient `send(command)` shape used by all 6 adapters)
  compose.ts   # composition root (fake + production wiring)
infra/         app.ts + constructs/ (ManagedKbConstruct, QueryApiConstruct, IngestionConstruct,
               CostControlConstruct, python-export-lambda.ts - shared helper-in-scope for the three
               Python-export constructs' DLQ/Lambda/log-group/schedule/alarm bundle) + lambdas/
               (managed-KB custom resource, Budgets circuit breaker)
ingestion/     # Python: gitlab_export/ + confluence_export/ + attachment_extract/ + common/ + tests/
               common/ holds the shared hashing.py (content_sha), ports.py (KbSync/ObjectStore/
               NoopKbSync Protocols), and metadata.py (typed_attributes + serialize_sidecar) that all
               three packages import and re-export for back-compat. Each package now mirrors
               gitlab_export's shape: config.py (fail-fast Config.from_env()), models.py, ports.py,
               content.py, sync.py, handler.py.
```
> The earlier sketch grouped retrieval as `bedrock-kb`/`bedrock-agentic` and exact/cost as separate
> dirs; both `Retrieve` and agentic live in one `bedrock/bedrock-retrieval.ts` behind `RetrievalPort`,
> and exact + cost share `dynamo/`. GitLab ingestion is the Python `ingestion/` tree, not `adapters/gitlab`.

**Target ownership after the split:** infrastructure should make ingestion and retrieval separately deployable. Source credentials, source manifests, S3 evidence, document processing, exact index, and candidate index sync belong to `IngestionStack`. API Gateway, Query Lambda, retrieval strategy, guardrails, audit, cost guard, and user-facing serving belong to `RetrievalStack`.

---

## 7. Tiered retrieval router (latency/appropriateness AND cost)

> **Corrected (ADR-0006, superseding ADR-0003): the router's cost role is mode-dependent.** On **`foundationModelType: MANAGED`** agentic uses flat API pricing. The current working estimate is **~$0.006/query only if the call averages about two underlying retrieves**, so the router is mostly justified by **latency/appropriateness, not cost**. On **`CUSTOM`-capable** agentic is **token-metered**, and then the router is *also* a cost lever - sending a simple factual question through an expensive agentic loop burns FM tokens it didn't need, so the **simple lane**, `maxAgentIteration`, and Cost Guard become real cost controls. Reconcile both estimates against the first real bill (ADR-0006).

Route each query to the path best suited to it. AWS's Well-Architected agentic guidance still recommends explicit iteration limits; `maxAgentIteration` is the API parameter enforcing that, and remains a sensible bound.

| Tier | Trigger | Path | Why this tier |
|---|---|---|---|
| **1 - Simple** | Single-source, factual, no identifiers | `Retrieve` (hybrid) + cheap model | Lower latency; agentic decomposition adds nothing |
| **2 - Exact** | Query contains identifiers (Jira key, route, flag, error code, service/repo) | DynamoDB exact lookup **+** `Retrieve` | Deterministic precision on exact strings |
| **3 - Agentic** | Multi-hop, cross-source, why/how, multi-team | Verified agentic runtime operation, `maxAgentIteration`=2–3 | Multi-hop reasoning + sufficiency; worth the latency here |
| **Live** | References a live Jira ticket | Jira live tool (+ any tier) | Live data, not indexable |

**Classification** happens before invocation (deterministic identifier rules + a small complexity classifier). Don't over-engineer the classifier. **Provisional v1 scope:** start *agentic-by-default + exact-lookup tier for identifiers* (2 lanes), reversible behind the port. Whether the cheap **simple lane** is needed depends on the FM side-by-side test (ADR-0004/0006): on **`MANAGED`** (flat API pricing; current estimate about `$0.006/query` only at about two underlying retrieves) the simple lane is mainly a *latency* tweak and likely unnecessary for MVP; on **`CUSTOM`-capable** (token-metered) it becomes a real **cost** lever worth adding before launch. Decide from the smoke-test accuracy-and-cost numbers, not up front.

---

## 8. The caveats - status after the live deploy (2026-06-23)
- **[VERIFY] A - Confluence connector + managed vector store in eu-west-1 - managed vector store now PROVEN LIVE; Confluence config still open.** A managed KB + S3 data source were created live in eu-west-1 (no self-managed OpenSearch/Aurora/Pinecone). Amazon S3/Confluence/Custom connectors are documented by AWS and visible in-console. **Still open:** the native **Confluence** connector with selected spaces/auth/attachments/deletes is not exercised yet. AWS also marks the Confluence connector as preview and says it does not support multimodal data; if the selected native Confluence path requires OpenSearch Serverless, it conflicts with the cost decision and should not be used for the target. Document-level ACL behavior for the selected Confluence configuration remains target-account verification. Low impact while ADR-0010 keeps the corpus employee-readable.
- **[VERIFY] B - multimodal is connector-dependent - RESOLVED (confirmed).** AWS docs: *"Multimodal … is only supported with Amazon S3 and custom data sources. Other data source types will skip multimodal files during ingestion."* The native **Confluence connector skips images/diagrams/tables.** **Decision:** diagram-heavy Confluence spaces use the **custom export → S3 → S3 connector** path (same as GitLab); text-only spaces can use the native connector.
- **[VERIFY] C - CDK/CloudFormation coverage - PARTLY UPDATED (again 2026-07-13).** The current proof used `ManagedKbConstruct` as a Lambda-backed custom resource and successfully created/destroyed the KB + S3 data source with async `CREATING→ACTIVE` polling. Current CloudFormation docs include `ManagedKnowledgeBaseConnectorConfiguration` for data sources and `S3_VECTORS` storage for vector Knowledge Bases, and the `AWS::S3Vectors` L1s ship in aws-cdk-lib ≥ 2.260.0 (installed) - so the S3 Vectors engine's native provisioning path is doc- and type-confirmed and now built in code. **Still open:** the live `S3_VECTORS` KB create/update/delete lifecycle in the target account, and whether native CDK/CloudFormation fully covers the *managed*-KB workflow (or keep the custom resource inside `ManagedKbConstruct`).
- **[VERIFY] D - pricing, models, and runtime behavior - runtime RESOLVED LIVE; pricing/accuracy still open.** Runtime is proven: `Retrieve` + `AgenticRetrieveStream` (MANAGED) work, **need no customer model access**, the IAM action is `bedrock:AgenticRetrieveStream`, the event-stream returns results/citations/trace, and `StartIngestionJob` indexes. **Resolved by the first dev deploy (2026-07-28, `docs/STEP0_CONSOLE_GATE.md`):** the live S3 Vectors KB create/update/delete lifecycle and the `eu.` inference-profile wiring (generation currently on **Sonnet 4.5**; Haiku 4.5 awaits model access). **Still open:** the qualitative cutover go/no-go (ADR-0017) and reconciling the pricing baseline against a real bill.

**Lock-in note (conscious trade):** if text-heavy Confluence spaces use the native connector, that content goes straight into the managed index and does **not** land in the S3 spine. Diagram-heavy spaces should use the custom Confluence-to-S3 export so the evidence can be replayed, processed, and compared across retrieval candidates.

---

## 9. Ingestion (current and target)

**Current ingestion:** GitLab export to S3 is implemented in Python under `ingestion/`. It writes clean Markdown and `.metadata.json`, uses content-SHA change detection, updates exact-lookup rows in DynamoDB, handles delete/rename tombstones, and currently triggers Knowledge Base sync.

**Target GitLab ingestion:** keep the custom Python exporter, but make it slimmer. It should export raw and normalized evidence, metadata, exact identifiers, and manifest state. Step Functions should own downstream processing and `StartIngestionJob`, so source export is separated from index sync.

**Target Confluence ingestion:** use two paths:

- Native Confluence connector only for text-heavy spaces where skipped multimodal content is acceptable.
- Custom Confluence-to-S3 export for diagram-heavy spaces, attachments, screenshots, tables, PDFs, audio, and video, because AWS documents multimodal support for S3 and custom data sources.

**Jira ingestion rule:** changing tickets are not indexed. Jira is fetched live at query time, time-boxed, cached, fail-soft, and read-only. Curated stable Jira postmortems or runbooks may be exported as snapshots only when they behave like documentation.

**Source eligibility (ADR-0010):** only employee-readable spaces/repos/prefixes are indexed. Restricted content is made employee-readable upstream or excluded; the MVP does not mirror source permissions.

---

## 10. Accuracy stack
1. **Semantic (vector) retrieval** - the chosen S3 Vectors engine has **no hybrid/keyword search and no reranker** (Amazon/Cohere Rerank are absent in eu-west-1). Both are **accepted handicaps** recorded in ADR-0015 (2026-07-13 amendment) and ADR-0017 (accepted risks 1-2), not gaps awaiting a fix. The in-region levers are a larger top-k plus prompt-side ordering, and item 3 below (the deterministic exact-lookup tier) is the mandatory compensating control. *(Hybrid search + managed reranking describe the legacy Managed KB path, which is deleted at cutover - do not read them as properties of the target.)*
2. **Agentic retrieval** for complex queries - multi-hop + per-step sufficiency, visible via `traceEvent`.
3. **Exact-lookup tier** - deterministic coverage of identifiers.
4. **Guardrails contextual grounding** - this is a live-finding area, so re-test it in the target account. The public API documents `policyConfiguration.bedrockGuardrailConfiguration`; the repo's live proof found in-call guardrails work only on `CUSTOM` and that `AgenticRetrieveStream` rejects them on `MANAGED`. On the default `MANAGED` path, grounding is applied **post-retrieval** by the Answer Policy (`ApplyGuardrail`), exactly like the simple/exact paths. Contextual grounding requires **all three** inputs: `grounding_source` (evidence) + **`query`** + `guard_content` (answer).
5. **Single Answer Policy across all paths (the actual grounding mechanism, live-verified)** - every answer-producing path (simple/exact/agentic/live) runs through one `AnswerPolicy` module that calls `ApplyGuardrail` with the query+evidence+answer and returns a **graceful refusal** when ungrounded. Live: a grounded query returns a cited answer; an out-of-corpus query returns `refused:true` ("I couldn't find a grounded answer in the docs"). This single post-retrieval gate (not the in-call guardrail) is what guarantees no path ships ungrounded on `MANAGED`.

Citations are thin pointers (index spans → result references → source URL/title).

---

## 11. Adversarial review
- **Days-old service, no field track record / community examples of the new Agentic Retriever** (existing agentic-RAG samples use older KB + LlamaIndex). Mitigation (ADR-0001): the **early eval (week-one smoke test) is the risk control** - prove accuracy on the corpus before building on top, abort/rethink cheaply if it fails. The `RetrievalPort` lets us swap to a *different managed* backend; the self-managed pipeline is **not** a buildable Plan B (ADR-0001), so it is not the mitigation.
- **Accuracy unproven on your corpus** - "high accuracy" is measured, not taken on faith. Eval gate before launch.
- **Access control accepted MVP risk (ADR-0009/0010)** - `/query` is a REST API gated by resource-policy IP allowlist only; no SSO/per-user auth in MVP. This deliberately accepts no per-user audit, revocation, user throttling, or `userContext` ACL enforcement, and is valid only because ADR-0010 limits the indexed corpus to employee-readable content.
- **CDK provisioning uncertainty** for the managed KB - mitigated by keeping provisioning behind one construct (`ManagedKbConstruct`, §3). The Lambda-backed custom-resource path is live-proven; the current native CloudFormation/CDK path still needs target-account proof before it replaces the custom resource.
- **Cost** - **mode-dependent (ADR-0006, superseding ADR-0003).** On **`MANAGED`** agentic has flat API pricing, but the `~$0.006/query` and `~$66/month` figures assume about two underlying retrieves and 11k monthly queries. Treat them as estimates until measured and reconciled against billing. On **`CUSTOM`-capable** it is token-metered; the `~$0.068/query` and `~$748/month` Sonnet-class figures are also estimates and would likely breach the £600 budget once storage, Guardrails, infra, and FX are included. The first real bill decides which cost world we're in (ADR-0006). Protection is an **org-wide cap + kill-switch** (ADR-0005 - no per-team breakdown); `maxAgentIteration` and the simple lane are cost levers only on the `CUSTOM` path. Confirm eu-west-1 Haiku/Nova token rates + the `eu.` inference-profile requirement in console.
- **Lock-in** - managed owns chunking/embedding/retrieval; any native text-only Confluence path bypasses the spine. Mitigated by GitLab-in-S3, custom Confluence-to-S3 for multimodal spaces, and the retrieval port boundary.
- **Confluence multimodal gap - CONFIRMED real (VERIFY B):** current AWS docs state multimodal ingestion is *"only supported with Amazon S3 and custom data sources. Other data source types will skip multimodal files during ingestion"* - so the native Confluence connector **silently drops images/diagrams/tables.** Diagram-heavy spaces must use the custom export → S3 → S3-connector path. (See §8.)
- **Black-box retrieval tuning** - can't tune managed chunking/merge directly; the exact-lookup tier and Guardrails give control around the box; `traceEvent` gives diagnosability.
- **[VERIFY] status (after the live deploy 2026-06-23):** **A** - managed KB + managed vector store + S3 data source **created live in eu-west-1**; native **Confluence** config remains open. **B** multimodal - resolved by AWS docs for source choice (S3/custom only), but extraction quality still needs corpus tests. **C** CDK - current proof resolved the custom-resource path; native CloudFormation coverage must be re-tested because AWS docs now expose more managed data-source and S3 Vectors shapes. **D** - runtime **resolved live** for the current proof (`Retrieve`/`AgenticRetrieveStream`/`StartIngestionJob` work, no model access needed for MANAGED); pricing + accuracy still need the side-by-side test.

## 12. References (verified this session)
- **2026-07-13 fact-check set** (backs the "Facts re-verified" list in Fact-Check Status and the ADR-0015/0016 amendments): [S3 Vectors GA announcement](https://aws.amazon.com/blogs/aws/amazon-s3-vectors-now-generally-available-with-increased-scale-and-performance/) + [17-region expansion](https://aws.amazon.com/about-aws/whats-new/2026/03/s3-vectors-expands-17-regions/); [S3 Vectors with Bedrock KB (limits: semantic-only, 1 KB/35-key metadata, float32-only)](https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors-bedrock-kb.html); [S3 Vectors limitations](https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors-limitations.html); [CFN KnowledgeBase StorageConfiguration (`S3_VECTORS`)](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-properties-bedrock-knowledgebase-storageconfiguration.html); [Managed Knowledge Base (7 connectors, built-in reranker + multimodal parser)](https://docs.aws.amazon.com/bedrock/latest/userguide/kb-build-managed.html); [classic Confluence connector (preview, OpenSearch Serverless, no multimodal)](https://docs.aws.amazon.com/bedrock/latest/userguide/confluence-data-source-connector.html); [reranking regions (no eu-west-1)](https://docs.aws.amazon.com/bedrock/latest/userguide/rerank-supported.html); [KB supported models/regions (Titan V2 in eu-west-1; KB BDA parser us-west-2 preview)](https://docs.aws.amazon.com/bedrock/latest/userguide/knowledge-base-supported.html); [inference profiles (eu. routing)](https://docs.aws.amazon.com/bedrock/latest/userguide/inference-profiles-support.html); [BDA regions (Ireland GA)](https://aws.amazon.com/about-aws/whats-new/2025/07/amazon-bedrock-data-automation-additional-aws-regions/); [Bedrock pricing](https://aws.amazon.com/bedrock/pricing/).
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
