# RAG System — Architecture (Managed Knowledge Base + Agentic Retrieval)

> **v3.2 — LIVE-VERIFIED (2026-06-23, eu-west-1, acct 284455008985).** Internal, org-wide, high-accuracy RAG on AWS **eu-west-1 (Dublin)**, built on **Amazon Bedrock Managed Knowledge Base** with agentic retrieval (runtime operation **`AgenticRetrieveStream`**). IaC: AWS CDK (TypeScript). Ingestion: Python. Design principle: **decoupled modules behind ports** so any piece — including the managed backend — is swappable without rewriting the rest.
>
> **The whole stack is deployed and end-to-end verified live** (`cdk deploy` → `CREATE_COMPLETE`): KB ACTIVE, S3 data source AVAILABLE, ingestion indexed the seed corpus, and both retrieval tiers return cited, grounded answers (exact + agentic), with honest refusal, cost cap/kill-switch/breaker, and the IP allowlist all proven against the live API. The launch-week `[VERIFY]` unknowns are now resolved with live evidence — see the "Live findings" box below; the remaining `[VERIFY]` tags are genuinely-still-open items (Confluence config, bake-off accuracy/cost, calibration).
>
> **Live findings that corrected the design (all in code now):**
> - **Managed-KB data source** = `MANAGED_KNOWLEDGE_BASE_CONNECTOR` with `connectorParameters: { type:'S3', version:'1', connectionConfiguration:{ bucketName, bucketOwnerAccountId }, filterConfiguration:{ inclusionPrefixes } }` — a bucket **name**, not ARN.
> - **Ingestion op** is **`StartIngestionJob`** (the blog's informal "StartIngest" is not a distinct op).
> - **Agentic IAM action** is **`bedrock:AgenticRetrieveStream`**, which has **no resource-level support** (must be granted on `*`).
> - **In-call guardrail works only on `CUSTOM`** — `AgenticRetrieveStream` rejects it on `MANAGED` ("Guardrail is only supported when foundationModelType is CUSTOM"); on `MANAGED`, grounding runs **post-retrieval** via `AnswerPolicy`/`ApplyGuardrail`.
> - **Contextual grounding requires the query** (`ApplyGuardrail` needs grounding_source + **query** + guard_content).
> - **`Retrieve` on a managed KB** rejects `vectorSearchConfiguration` (use the managed default / `managedSearchConfiguration`).
> - **MANAGED agentic needs NO customer model access** (AWS manages the planning LLM).
> - **Metadata sidecars** use the **typed** `metadataAttributes` form; agentic citations come from result metadata keys `_source_uri` / `_document_title`.
>
> This document is fact-checked against: the AWS launch blog/pricing page where available, AWS CloudFormation/CDK references, and the local AWS CLI service model. Items that are genuinely unverified are tagged **[VERIFY]**.
>
> **⚠️ CORRECTION (see ADR-0006, which supersedes ADR-0003).** Agentic pricing is **mode-dependent**, verified against the Bedrock pricing page:
> - **`foundationModelType: MANAGED`** — *"$4.00 per 1,000 Agentic Retrieve API calls + $1.00 per 1,000 underlying Retrieve API calls"* → **~$0.006/query, flat** (no token charge). The original "flat per-query" claim was right *for this mode*.
> - **`foundationModelType: CUSTOM`** (your `modelArn`) — *"$1.00 per 1,000 underlying Retrieve API calls plus model provider pricing for the LLM used for query planning"* → **token-metered FM loop on your bill** (Sonnet-class ~$0.068/query).
>
> Reference: https://aws.amazon.com/bedrock/pricing/ (verified 2026-06-21). The cost conclusions below are corrected for this split; trust ADR-0006 and the corrected §2/§7/§11 as the design baseline, but do not implement from these claims without the implementation verification gate in §2.

---

## 1. One-paragraph rationale
The earlier self-managed design existed mainly because affordable **hybrid search** wasn't available (OpenSearch excluded on cost; S3 Vectors semantic-only). Amazon Bedrock **Managed Knowledge Base** now provides hybrid search, managed reranking, multimodal Smart Parsing, **and agentic retrieval** out of the box in eu-west-1 — removing the original reason for the custom build and expected to exceed hybrid-search-alone accuracy. So the retrieval **core becomes managed**; the **application layer** (GitLab ingestion, serving API, tiered routing, cost control, evaluation, Jira live lookup) is **kept and decoupled behind ports**, so the managed backend sits behind a port and stays replaceable.

---

## 2. Verified facts this architecture relies on
- **Implementation verification gate (ADR-0011) — SATISFIED 2026-06-23.** This section's create/data-source/runtime claims were verified live in eu-west-1: the Lambda custom resource created the managed KB (ACTIVE) + S3 data source (AVAILABLE), `Retrieve` + `AgenticRetrieveStream` returned cited answers, and `StartIngestionJob` indexed the corpus. The exact shapes the live API required are in the "Live findings" box at the top (ADR-0008/0011 updates). Pricing/accuracy still reconcile after the bake-off.
- **Availability:** Managed Knowledge Base is GA in **Europe (Dublin) = eu-west-1**, plus Frankfurt, London, US East/West, Sydney, Tokyo, GovCloud-West. ✓
- **Connectors at launch:** Amazon S3, SharePoint, Confluence, Web Crawler, Google Drive, OneDrive — **plus Custom** (shown in the console dropdown). **No GitLab connector.** ✓
- **Managed models:** the service auto-selects default embedding, re-ranker, and foundation models; you may override any with your own Bedrock model. ✓
- **Same APIs as before:** `Retrieve`, `StartIngestionJob` (the live op name — the blog's "StartIngest" is informal), `StopIngestionJob`, `IngestKnowledgeBaseDocuments` — migration is just a new KB ID. ✓ (live-confirmed)
- **Agentic retrieval API:** current JS SDK, botocore, and public API references expose the agentic retrieval runtime operation as `AgenticRetrieveStream` (on `bedrock-agent-runtime`). Local AWS CLI `2.35.9` still does not expose `agentic-retrieve-stream`, so use current SDKs rather than the local CLI for the streaming proof. The bake-off still needs to prove target-account IAM and event-stream behavior. Verified SDK/API request shape:
  - `messages[]` (the query, role/content).
  - `retrievers[]` — one or more KBs (cross-KB multi-hop in a single call).
  - `agenticRetrieveConfiguration`: `foundationModelType` (`MANAGED` or supply `modelArn`), `rerankingModelType`/`rerankingConfiguration`, **`maxAgentIteration`** (the cost knob).
  - `generateResponse` (boolean — return synthesized answer or raw results).
  - `policyConfiguration.bedrockGuardrailConfiguration` (`guardrailId` + `guardrailVersion`) — **but only on `CUSTOM`**: live, `AgenticRetrieveStream` rejects an in-call guardrail on `MANAGED`, so on `MANAGED` grounding is applied post-retrieval by `AnswerPolicy`/`ApplyGuardrail` (§10). IAM action: `bedrock:AgenticRetrieveStream` (granted on `*` — no resource-level support).
  - `userContext.userId` (drives **document-level ACL filtering** at retrieval).
  - Returns a **stream**: `result` (retrieved items + generated answer + citations as `startIndex`/`endIndex` → `resultIndex`), **`traceEvent`** (per-step visibility: each sub-query, retrieval, full-doc expansion, status, warnings), and `responseEvent` (answer chunks). Live behavior still needs bake-off proof.
- **AgentCore Gateway:** Managed KB is a **native pre-built target type**; exposes the KB over **MCP** to Strands/LangChain/CrewAI/LlamaIndex/LangGraph with auto-generated permissions + observability. ✓
- **Pricing dimensions:** indexed-data-stored + number-of-retrievals (on-demand), no upfront commitment. ✓
- **Pricing — verified against the public Bedrock pricing page (ADR-0006), but not a Step 0 blocker. Reconcile before budget approval or a `CUSTOM` model decision.** Verbatim:
  - Index storage: *"$5.00 per GB of raw data / month."*
  - Standard retrieval: *"$1.00 per 1,000 API calls."*
  - Agentic, **MANAGED planning LLM**: *"$4.00 per 1,000 Agentic Retrieve API calls + $1.00 per 1,000 underlying Retrieve API calls"* → **~$0.006/query, flat** (~2 underlying retrieves; no token charge).
  - Agentic, **your own LLM (`CUSTOM`)**: *"$1.00 per 1,000 underlying Retrieve API calls plus model provider pricing for the LLM used for query planning"* → token-metered (Sonnet-class ~$0.068/query, Haiku-class ~$0.011/query).
  - Included free: *"Multimodal document parsing with the managed parser, Embeddings generation with the managed model, Re-ranking with the managed reranker."*
  - Reference: https://aws.amazon.com/bedrock/pricing/ (verified 2026-06-21; rates region-uniform — no separate eu-west-1 table). `maxAgentIteration` minimum = 2 is a launch-week runtime claim, not pricing-page evidence; prove it with the target SDK/API before implementation (ADR-0006/0011).
- **So the cost story is mode-dependent (ADR-0006):** on **`MANAGED`** agentic is genuinely flat and cheap, so the router is *not* a cost lever (§7); on **`CUSTOM`**-capable it is token-metered and the cost levers re-engage. The original "flat per-query" claim was right for `MANAGED`, wrong only because it ignored the `CUSTOM` path.
- **Foundation model — `MANAGED` (AWS selects the optimal model, billed flat in the $4/1k) or `CUSTOM` (`modelArn`, your token bill).** The bake-off (ADR-0004) decides between them on measured accuracy-and-cost. Launch-week material says up to **5 retrievers** (KBs) per call and a **speculative retrieval** before first planning; verify against the target runtime API before implementation.
- **Document-level ACL filtering** at retrieval time via `userContext.userId` works on **every connector except Web Crawler.** Not used in MVP: ADR-0010 requires all indexed content to be employee-readable by policy, and ADR-0009 provides no per-user identity. ✓

---

## 3. The CDK / IaC reality (you asked to double-check — read this)
**You can use CDK, but with a caveat for the newest pieces.**
- **Fully CDK-native today:** S3, DynamoDB, Lambda, Step Functions, EventBridge Scheduler, API Gateway, IAM, Secrets Manager, KMS, Guardrails, and the **older** `AWS::Bedrock::KnowledgeBase` / `AWS::Bedrock::DataSource` (`CfnKnowledgeBase`/`CfnDataSource`, in `aws-cdk-lib/aws-bedrock` since Apr 2024).
- **The gotcha (CONFIRMED):** there is still **no native CloudFormation type** for a *managed* vector-store KB — `AWS::Bedrock::KnowledgeBase.KnowledgeBaseConfiguration.Type` allows only `VECTOR | KENDRA | SQL`. So the managed KB must be provisioned via the SDK behind a custom resource. (Verified again at deploy time 2026-06-23.)
- **The escape hatch — BUILT & LIVE-PROVEN (`ManagedKbConstruct`):** a Lambda-backed custom resource calls `CreateKnowledgeBase` (`knowledgeBaseConfiguration.type=MANAGED`, `embeddingModelType: MANAGED`, no storage config) and `CreateDataSource`. **The live API accepted these shapes** (KB → ACTIVE) — and corrected one: the data source needs `type: MANAGED_KNOWLEDGE_BASE_CONNECTOR` with `connectorParameters: { type:'S3', version:'1', connectionConfiguration:{ bucketName, bucketOwnerAccountId }, filterConfiguration:{ inclusionPrefixes } }` (bucket **name**, not ARN — the first deploy failed with "Connector type is required in connector parameters", then this shape worked). The construct bundles the pinned `@aws-sdk/client-bedrock-agent` so the new shapes ship.
- **Refinement (VERIFY C):** prefer a **Lambda-backed custom `Provider`** over raw `AwsCustomResource`, because the KB is created **asynchronously** (returns HTTP 202, `CREATING → ACTIVE`) and needs `isComplete` status-polling plus real create/update/delete handling — raw `AwsCustomResource` risks orphaned KBs and replace-on-update. Watch: `onDelete` → `DeleteKnowledgeBase`/`DeleteDataSource`; `iam:PassRole` for the KB service role; connector secrets passed as opaque JSON in `connectorParameters` (no CFN type-checking); confirm the in-region bundled SDK carries the new `managedKnowledgeBaseConfiguration` shape (bundle `@aws-sdk/client-bedrock-agent` if not).
- **Recommendation:** wrap provisioning behind a single construct (`ManagedKbConstruct`) with a narrow stable interface (kbName, embeddingModelType, connectors[]) that internally uses the Lambda-backed custom resource now, behind a `useNativeCfn` feature flag. When AWS ships the managed `Cfn` type, flip the flag to emit native `CfnKnowledgeBase` without touching the rest of the stack — same decoupling principle as the application ports.

---

## 4. What is kept, replaced, new

| Concern | Old (self-managed) | New (this doc) |
|---|---|---|
| Chunking / embedding / vector store | Custom + S3 Vectors | **Replaced** — managed (Smart Parsing) |
| Hybrid search / reranking | Not available cheaply | **New** — built into Managed KB + agentic config |
| Retrieval orchestration | Custom merge | **Replaced** — verified agentic runtime operation for complex queries |
| Confluence ingestion | Custom Python crawler | **Replaced** — native Confluence connector ([VERIFY] caveats §8) |
| GitLab ingestion | Custom Python crawler | **Kept (slim)** — export → S3 → S3 connector (no GitLab connector) |
| Exact-identifier lookup | DynamoDB entity index | **Kept** — router tier (semantic still weak on exact IDs) |
| Jira live data | Live tool | **Kept** — live tool, not indexed |
| Cost cap | DynamoDB reserve/reconcile | **Kept, simplified** — org-wide query-count cap (ADR-0007) + `maxAgentIteration` |
| Eval harness | Slice 13 | **Kept, pulled forward** — accuracy is the launch gate |
| Grounding check | Custom groundedness gate | **New** — Guardrails via `policyConfiguration` in the agentic call |
| Citations | Custom | **Managed** — index spans → result references (thin pointer) |
| Doc-level access control | N/A (all indexed docs employee-readable) | **Out of MVP by policy** — ADR-0010 excludes restricted content; ACL filtering via `userContext` is available later but requires identity (ADR-0009) |

---

## 5. Architecture overview (diagram)

```mermaid
flowchart TD
    subgraph Sources
        CF[Confluence Cloud]
        GL[GitLab employee-readable repos]
        JR[Jira]
        S3D[Other S3 docs]
    end
    subgraph Custom["Custom ingestion (Python) — KEPT, slim"]
        GE[GitLab export Lambda]
        GS3[(GitLab Markdown in S3)]
        IDX[(DynamoDB exact-lookup index)]
    end
    subgraph KB["Amazon Bedrock Managed Knowledge Base (eu-west-1)"]
        CFC[Confluence connector]
        S3C[S3 connector]
        SP[Smart Parsing - multimodal on S3/Custom only; Confluence text-only]
        AR[Verified agentic runtime op - multi-hop + rerank + guardrail]
        RT[Retrieve - single-pass]
    end
    subgraph App["Application layer (yours, decoupled behind ports)"]
        API[API Gateway REST API + resource-policy IP allowlist]
        ROUTER[Retrieval Router - tiered]
        COST[Cost Guard - org-wide query-count cap + maxAgentIteration]
        ANS[Answer policy + citations]
        EVAL[Eval harness]
        JT[Jira live tool]
    end

    CF --> CFC
    S3D --> S3C
    GL --> GE --> GS3 --> S3C
    GE --> IDX
    CFC --> SP
    S3C --> SP
    SP --> RT
    SP --> AR

    API --> ROUTER
    ROUTER -->|simple| RT
    ROUTER -->|complex| AR
    ROUTER -->|identifier| IDX
    ROUTER -->|live ticket| JT --> JR
    ROUTER --> COST --> ANS --> API
    EVAL -.measures.-> API
```

---

## 6. The decoupling design (so you can change things around)

No part of the system knows the concrete backend. **Ports** define contracts; **adapters** hold AWS specifics. If Managed KB disappoints, swap the adapter, not the system.

**Terminology (used throughout these docs and the architecture reviews):**
- **Module** — a unit of code with an interface (what callers see) and an implementation (what it hides). A **deep** module hides a lot behind a small interface; a **shallow** module's interface is nearly as complex as its implementation (it earns little).
- **Interface** — the surface a caller depends on: the method signatures and types, not the implementation.
- **Port** — an interface defined in `src/core`/`src/modules` with **no AWS types**, expressing *what* the app needs (e.g. "retrieve evidence") independent of *how*. The stable contract.
- **Adapter** — a concrete implementation of a port living in `src/adapters`, holding the AWS specifics (e.g. the `bedrock-agentic` adapter calls the verified agentic runtime operation). A **fake** adapter is a test double, not a production implementation.
- **Seam** — a point where you can substitute one implementation for another without touching callers; a port is a seam. A seam is **real** when it has two genuine production adapters (e.g. `RetrievalPort` → `Retrieve` *and* the verified agentic runtime adapter); it is **hypothetical** when it has only one real adapter plus a fake — substitutability you could use but currently don't.
- **Leverage** — how many call sites one interface change reaches. **Locality** — keeping related logic (and therefore the bugs) in one module rather than scattered across many.

**Ports (stable, no AWS types in core):**
- `RetrievalPort.retrieve(query, mode) -> Result<Evidence, RetrievalError>` — `mode ∈ {simple, agentic}`. Simple → `Retrieve`; agentic → verified agentic runtime operation (expected: `maxAgentIteration`, optional Guardrail, optional `userContext`). `Query` carries any filters and the optional `userId`; `userId` is unused in MVP because ADR-0010 excludes restricted content and ADR-0009 has no per-user auth.
- `ExactLookupPort.lookup(identifiers) -> Result<ExactMatch[], LookupError>` — DynamoDB adapter.
- `LiveDataPort.fetch(issueKeys) -> Result<LiveContext[], LiveError>` — Jira adapter, time-boxed, fail-soft.
- ~~`GenerationPort`~~ — **deleted (ADR-0012).** MVP uses managed generation (`generateResponse=true`), so the agentic call returns the Answer and the port had zero real adapters. Grounding + graceful Refusal live in the **`AnswerPolicy` module** (`src/modules/answering`, applies the Guardrail across all paths — §10), which is *not* a generation-backend port. Reintroduce a `GenerationPort` only when a slice sets `generateResponse=false` and synthesises locally.
- `CostGuardPort.authorizeAgenticCall(idempotencyKey) -> Result<Allowed | Blocked{reason}, CostGuardError>` — **one domain-specific method (ADR-0007/0012)**: an atomic check-and-increment against the org-wide daily query-count cap (~2,000/day). **Not** `reserve`/`reconcile` — that two-method shape was vestigial once per-call cost stopped varying. The idempotency key prevents double-counting on retries. DynamoDB adapter + fake (external-boundary port); `maxAgentIteration`, kill-switch + Budgets alarm sit alongside.
- `AuditLogPort.recordQuery(event) -> Result<void, AuditLogError>` — **external-boundary port (ADR-0009/0012):** writes source IP, timestamp, query text, routed Tier, outcome/status, and error kind to CloudWatch or another immutable audit sink. This is required because MVP has no SSO/per-user audit.
- `IngestionSourcePort.sync()` — **real custom runtime ingestion only (ADR-0012):** the GitLab export (Python) and any custom diagram-space Confluence→S3 export. **Native text Confluence is NOT an adapter** — it's a data source configured on `ManagedKbConstruct` and self-syncs; wrapping it behind `sync()` would be a shallow pass-through that scatters connector ownership away from the KB construct.
- `KnowledgeBaseProvisioner` (infra) — wraps native `Cfn` *or* `AwsCustomResource` (see §3).

**Rules (enforced by tooling):** AWS SDK types only in `src/adapters/**`; errors are discriminated unions in `Result`; **external-boundary ports have one real adapter + one fake, and a port is a "real seam" only with ≥2 production adapters — a fake is not a second adapter (ADR-0012)**; the Router orchestrates ports, never calls AWS directly.

**Folder shape (as built):**
```
src/
  core/        result/ entities/ errors/ (+ assertNever)
  modules/     router/ answering/ agentic/ serving/ ports/
  adapters/    bedrock/ (retrieval + guardrails) dynamo/ (exact + cost) cloudwatch/ jira/ serving/ fake/
  compose.ts   # composition root (fake + production wiring)
infra/         app.ts + constructs/ (ManagedKbConstruct, QueryApiConstruct) + lambdas/ (KB custom resource)
ingestion/     # Python (GitLab export — gitlab_export/ + tests/)
```
> The earlier sketch grouped retrieval as `bedrock-kb`/`bedrock-agentic` and exact/cost as separate
> dirs; both `Retrieve` and agentic live in one `bedrock/bedrock-retrieval.ts` behind `RetrievalPort`,
> and exact + cost share `dynamo/`. GitLab ingestion is the Python `ingestion/` tree, not `adapters/gitlab`.

---

## 7. Tiered retrieval router (latency/appropriateness AND cost)

> **Corrected (ADR-0006, superseding ADR-0003): the router's cost role is mode-dependent.** On **`foundationModelType: MANAGED`** agentic is **flat and cheap (~$0.006/query)**, so the router is justified by **latency/appropriateness, not cost** (the original framing was right for this mode). On **`CUSTOM`-capable** agentic is **token-metered**, and then the router is *also* a cost lever — sending a simple factual question through an expensive agentic loop burns FM tokens it didn't need, so the **simple lane**, `maxAgentIteration`, and Cost Guard become real cost controls. **Which world you're in is decided by the FM bake-off (ADR-0004).**

Route each query to the path best suited to it. AWS's Well-Architected agentic guidance still recommends explicit iteration limits; `maxAgentIteration` is the API parameter enforcing that, and remains a sensible bound.

| Tier | Trigger | Path | Why this tier |
|---|---|---|---|
| **1 — Simple** | Single-source, factual, no identifiers | `Retrieve` (hybrid) + cheap model | Lower latency; agentic decomposition adds nothing |
| **2 — Exact** | Query contains identifiers (Jira key, route, flag, error code, service/repo) | DynamoDB exact lookup **+** `Retrieve` | Deterministic precision on exact strings |
| **3 — Agentic** | Multi-hop, cross-source, why/how, multi-team | Verified agentic runtime operation, `maxAgentIteration`=2–3 | Multi-hop reasoning + sufficiency; worth the latency here |
| **Live** | References a live Jira ticket | Jira live tool (+ any tier) | Live data, not indexable |

**Classification** happens before invocation (deterministic identifier rules + a small complexity classifier). Don't over-engineer the classifier. **Provisional v1 scope:** start *agentic-by-default + exact-lookup tier for identifiers* (2 lanes), reversible behind the port. Whether the cheap **simple lane** is needed depends on the FM bake-off (ADR-0004/0006): on **`MANAGED`** (flat ~$0.006/query) the simple lane is only a *latency* tweak and likely unnecessary for MVP; on **`CUSTOM`-capable** (token-metered) it becomes a real **cost** lever worth adding before launch. Decide from the smoke-test accuracy-and-cost numbers, not up front.

---

## 8. The caveats — status after the live deploy (2026-06-23)
- **[VERIFY] A — Confluence connector + managed vector store in eu-west-1 — managed vector store now PROVEN LIVE; Confluence config still open.** A managed KB + S3 data source were created live in eu-west-1 (no self-managed OpenSearch/Aurora/Pinecone). Amazon S3/Confluence/Custom connectors are present in-console. **Still open:** the native **Confluence** connector with selected spaces/auth/attachments isn't exercised yet (ticket #12). Document-level ACL at retrieval appears *unsupported* for Confluence; low impact while ADR-0010 keeps the corpus employee-readable.
- **[VERIFY] B — multimodal is connector-dependent — RESOLVED (confirmed).** AWS docs: *"Multimodal … is only supported with Amazon S3 and custom data sources. Other data source types will skip multimodal files during ingestion."* The native **Confluence connector skips images/diagrams/tables.** **Decision:** diagram-heavy Confluence spaces use the **custom export → S3 → S3 connector** path (same as GitLab); text-only spaces can use the native connector.
- **[VERIFY] C — CDK/CloudFormation coverage — RESOLVED LIVE.** No native managed-KB `Cfn` type (re-confirmed at deploy). `ManagedKbConstruct` (Lambda-backed custom resource) **created the KB + S3 data source live** with async `CREATING→ACTIVE` polling; `cdk destroy` cleaned up. The exact create/data-source/delete shapes are captured (top "Live findings" box) and in code.
- **[VERIFY] D — pricing, models, and runtime behavior — runtime RESOLVED LIVE; pricing/accuracy still open.** Runtime is proven: `Retrieve` + `AgenticRetrieveStream` (MANAGED) work, **need no customer model access**, the IAM action is `bedrock:AgenticRetrieveStream`, the event-stream returns results/citations/trace, and `StartIngestionJob` indexes. **Still open (needs the bake-off):** measured **accuracy + cost** on a real corpus, exact `CUSTOM` model IDs/inference profiles, and reconciling the pricing baseline against a real bill.

**Lock-in note (conscious trade):** native Confluence content goes straight into the managed index and **does not land in your S3 spine**; GitLab still flows through S3 (re-indexable). Acceptable for the accuracy gain, stated not silent.

---

## 9. Ingestion (kept, slimmed)
- **GitLab (custom Python, KEPT — implemented pre-gate, `ingestion/`):** scheduled (nightly EventBridge) export Lambda → clean `.md` + `.metadata.json` in S3, **content-SHA change detection** (I1: hash the cleaned body, recorded in an S3 manifest — *not* the GitLab commit SHA, so no-op commits/rebases/whitespace edits never re-embed), delete/rename → tombstone (S3 objects + exact rows removed), exact-lookup entries to DynamoDB (`kind#value` keys matching `DynamoExactLookup`; ambiguous identifiers dropped), trigger KB sync (`StartIngestionJob`) **unconditionally** so an asynchronously-failed ingestion job self-heals. Enumeration fails closed (a transient GitLab error never tombstones real docs); the manifest is keyed by `repo+path` and lives outside the connector's crawl prefix. No embedding/chunking/vector store — managed. Alternative: Bedrock **Custom data source** (`IngestKnowledgeBaseDocuments`, direct metadata, multimodal) if S3 sync is awkward.
- **Confluence (native connector, REPLACES custom — pending [VERIFY] A/B):** Confluence Cloud via console/`CreateDataSource`, field auto-detect, include/exclude filters, incremental sync (add/update/delete), OAuth2/API-token.
- **Jira (live tool, KEPT):** not indexed; live at query time, time-boxed, cached, fail-soft, read-only.

**Source eligibility (ADR-0010):** only employee-readable spaces/repos/prefixes are indexed. Restricted content is made employee-readable upstream or excluded; the MVP does not mirror source permissions.

---

## 10. Accuracy stack
1. **Hybrid search + managed reranking** (built in) — resolves the original gap.
2. **Agentic retrieval** for complex queries — multi-hop + per-step sufficiency, visible via `traceEvent`.
3. **Exact-lookup tier** — deterministic coverage of identifiers.
4. **Guardrails contextual grounding** — `BLOCK`-only (**`MASK` unsupported** with agentic), so grounding is block-or-allow. **Live-corrected placement:** the in-call `policyConfiguration.bedrockGuardrailConfiguration` works **only on `CUSTOM`** — `AgenticRetrieveStream` rejects it on `MANAGED`. So on the default `MANAGED` path, grounding is applied **post-retrieval** by the Answer Policy (`ApplyGuardrail`), exactly like the simple/exact paths. Contextual grounding requires **all three** inputs: `grounding_source` (evidence) + **`query`** + `guard_content` (answer) — omitting the query is rejected (live finding).
5. **Single Answer Policy across all paths (the actual grounding mechanism, live-verified)** — every answer-producing path (simple/exact/agentic/live) runs through one `AnswerPolicy` module that calls `ApplyGuardrail` with the query+evidence+answer and returns a **graceful refusal** when ungrounded. Live: a grounded query returns a cited answer; an out-of-corpus query returns `refused:true` ("I couldn't find a grounded answer in the docs"). This single post-retrieval gate (not the in-call guardrail) is what guarantees no path ships ungrounded on `MANAGED`.

Citations are thin pointers (index spans → result references → source URL/title).

---

## 11. Adversarial review
- **Days-old service, no field track record / community examples of the new Agentic Retriever** (existing agentic-RAG samples use older KB + LlamaIndex). Mitigation (ADR-0001): the **early eval (week-one smoke test) is the risk control** — prove accuracy on the corpus before building on top, abort/rethink cheaply if it fails. The `RetrievalPort` lets us swap to a *different managed* backend; the self-managed pipeline is **not** a buildable Plan B (ADR-0001), so it is not the mitigation.
- **Accuracy unproven on your corpus** — "high accuracy" is measured, not taken on faith. Eval gate before launch.
- **Access control accepted MVP risk (ADR-0009/0010)** — `/query` is a REST API gated by resource-policy IP allowlist only; no SSO/per-user auth in MVP. This deliberately accepts no per-user audit, revocation, user throttling, or `userContext` ACL enforcement, and is valid only because ADR-0010 limits the indexed corpus to employee-readable content.
- **CDK coverage gap** for the managed KB — mitigated by a **Lambda-backed custom resource** behind one construct (`ManagedKbConstruct`, §3), now **live-proven** (created + destroyed the KB + data source against the real API).
- **Cost** — **mode-dependent (ADR-0006, superseding ADR-0003).** On **`MANAGED`** agentic is flat and cheap (~$0.006/query ⇒ ~$66/mo at our 11k-query volume) — largely de-risked, as the original docs implied. On **`CUSTOM`-capable** it is token-metered (~$0.068/query ⇒ ~$748/mo) and *would* breach the £600 budget — that is the real cost risk. The FM bake-off (ADR-0004) decides which world we're in. Protection is an **org-wide cap + kill-switch** (ADR-0005 — no per-team breakdown); `maxAgentIteration` and the simple lane are cost levers only on the `CUSTOM` path. Confirm eu-west-1 Haiku/Nova token rates + the `eu.` inference-profile requirement in console.
- **Lock-in** — managed owns chunking/embedding/retrieval; Confluence bypasses the spine. Mitigated by GitLab-in-S3 + port boundary.
- **Confluence multimodal gap — CONFIRMED real (VERIFY B):** current AWS docs state multimodal ingestion is *"only supported with Amazon S3 and custom data sources. Other data source types will skip multimodal files during ingestion"* — so the native Confluence connector **silently drops images/diagrams/tables.** Diagram-heavy spaces must use the custom export → S3 → S3-connector path. (See §8.)
- **Black-box retrieval tuning** — can't tune managed chunking/merge directly; the exact-lookup tier and Guardrails give control around the box; `traceEvent` gives diagnosability.
- **[VERIFY] status (after the live deploy 2026-06-23):** **A** — managed KB + managed vector store + S3 data source **created live in eu-west-1**; native **Confluence** config remains the only open part of A (ticket #12). **B** multimodal — resolved (Confluence skips multimodal; S3/Custom only). **C** CDK — **resolved live**: `ManagedKbConstruct` created/destroyed the KB + data source against the real API (no native Cfn type; Lambda-backed custom resource). **D** — runtime **resolved live** (`Retrieve`/`AgenticRetrieveStream`/`StartIngestionJob` work, no model access needed for MANAGED, IAM action `bedrock:AgenticRetrieveStream`); **pricing + accuracy still need the bake-off** (the only remaining hard gate, plus Confluence and calibration).

## 12. References (verified this session)
- AWS News Blog, "Introducing Amazon Bedrock Managed Knowledge Base" (17 Jun 2026) — connectors, Smart Parsing, Agentic Retriever, AgentCore Gateway, Dublin availability, same-APIs, model flexibility, pricing dimensions.
- Agentic Retrieval API references — request/response shape includes `maxAgentIteration` (min 2), `foundationModelType` `MANAGED`/`CUSTOM`, Guardrail policy config (`BLOCK` only with agentic, not `MASK`), `userContext` ACLs, trace events, streaming citations, and up to 5 retrievers. **Local fact-check 2026-06-22:** AWS CLI `2.35.9` does not list `agentic-retrieve-stream`, but current JS SDK, botocore, and public API references expose `AgenticRetrieveStream`. Verify live target-account behavior in the bake-off.
- **AWS Bedrock pricing page — https://aws.amazon.com/bedrock/pricing/ (verified 2026-06-21).** *"Agentic Retrieval — Managed LLM planning: $4.00 per 1,000 Agentic Retrieve API calls + $1.00 per 1,000 underlying Retrieve API calls"*; *"with an LLM of your choice, you pay $1.00 per 1,000 underlying Retrieve API calls plus model provider pricing for the LLM"*; storage *"$5.00 per GB of raw data / month"*; standard retrieval *"$1.00 per 1,000 API calls"*. Rates region-uniform (no eu-west-1 table). See ADR-0006.
- **AWS Bedrock docs — multimodal/connectors (VERIFY B):** *"Multimodal content … is only supported with Amazon S3 and custom data sources. Other data source types will skip multimodal files during ingestion."* (`data-source-connectors.html`, `kb-multimodal-choose-approach.html`).
- **AWS CloudFormation/CDK refs (VERIFY C):** CFN `KnowledgeBaseConfiguration.Type` allows only `VECTOR | KENDRA | SQL` (no managed type); local AWS CLI `2.35.9` has `managedKnowledgeBaseConfiguration` / `managedKnowledgeBaseConnectorConfiguration` but no CFN counterpart → provision via a Lambda-backed custom resource (see §3), after a live create/get/delete proof.
- AWS CDK / CloudFormation refs — `CfnKnowledgeBase`/`CfnDataSource` (since Apr 2024); aws-cdk issue #34062 (region/resource-recognition gap); Dirk Michel (Medium) on `AwsSdkCall`/`AwsCustomResource` for unsupported KB operations.
- **Pricing correction trail (ADR-0003 → ADR-0006):** the original docs' "flat per-query on a proprietary model" was *mode-conflation* — correct for `MANAGED` ($4/1k agentic + $1/1k underlying, flat), wrong only for `CUSTOM` (token-metered). ADR-0003 over-retracted; ADR-0006 (backed by the pricing-page quote above) is the accurate record. The launch blog itself states pricing only as "indexed-data-stored + number-of-retrievals, on-demand"; the per-mode breakdown comes from the pricing page.
- AWS Bedrock KB User Guide / launch-week Agentic Retrieval material — claims: customer-owned/invoked FM; loop = plan → retrieve → full-doc expansion (`GetDocumentContent`) → evaluate → iterate (`maxAgentIteration`) → synthesize; up to 5 retrievers; speculative retrieval; Guardrails support **`BLOCK` only, not `MASK`**; IAM needs `bedrock:InvokeModelWithResponseStream` + `bedrock:GetDocumentContent`. **Treat IAM/action details as [VERIFY] until the target account proves the first live run.**
- AWS Bedrock KB User Guide — document-level ACL filtering at retrieval time on all connectors **except Web Crawler**; unused in MVP because ADR-0010 excludes restricted content and ADR-0009 provides no per-user identity.
- AWS ML Blog, "New in Amazon Bedrock AgentCore" — Managed KB as the organizational-knowledge layer on AgentCore (named adopter: Sony); reinforces AgentCore Gateway as the primary multi-agent integration path.
- *Launch blog updated 19 Jun 2026* (screenshots corrected) — docs are iterating fast; re-verify [VERIFY] items periodically.
