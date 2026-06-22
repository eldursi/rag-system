# RAG System — Architecture (Managed Knowledge Base + Agentic Retrieval)

> **v3.1 — current, fact-checked against AWS sources (June 2026).** Internal, org-wide, high-accuracy RAG on AWS **eu-west-1 (Dublin)**, built on **Amazon Bedrock Managed Knowledge Base** (announced 17 Jun 2026) with agentic retrieval (runtime operation **`AgenticRetrieveStream`**, verified in current SDK/API references; live account behavior pending). IaC: AWS CDK (TypeScript). Ingestion: Python. Design principle: **decoupled modules behind ports** so any piece — including the managed backend — is swappable without rewriting the rest.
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
- **Implementation verification gate (ADR-0011):** keep the claims in this section as the current design baseline, but verify them in the target AWS account before deploying dependent slices. Required evidence: eu-west-1 console/API availability for Managed KB + connectors; a live SDK/API proof that the Lambda custom resource can create/update/delete the managed KB and data sources using the claimed shapes; and proof of runtime retrieval behavior used by the adapter. Current pricing evidence is not a Step 0 blocker; reconcile pricing after the bake-off / before budget approval.
- **Availability:** Managed Knowledge Base is GA in **Europe (Dublin) = eu-west-1**, plus Frankfurt, London, US East/West, Sydney, Tokyo, GovCloud-West. ✓
- **Connectors at launch:** Amazon S3, SharePoint, Confluence, Web Crawler, Google Drive, OneDrive — **plus Custom** (shown in the console dropdown). **No GitLab connector.** ✓
- **Managed models:** the service auto-selects default embedding, re-ranker, and foundation models; you may override any with your own Bedrock model. ✓
- **Same APIs as before:** `Retrieve`, `StartIngest`, `StopIngest`, `IngestKnowledgeBaseDocuments` — migration is just a new KB ID. ✓
- **Agentic retrieval API:** current JS SDK, botocore, and public API references expose the agentic retrieval runtime operation as `AgenticRetrieveStream` (on `bedrock-agent-runtime`). Local AWS CLI `2.35.9` still does not expose `agentic-retrieve-stream`, so use current SDKs rather than the local CLI for the streaming proof. The bake-off still needs to prove target-account IAM and event-stream behavior. Verified SDK/API request shape:
  - `messages[]` (the query, role/content).
  - `retrievers[]` — one or more KBs (cross-KB multi-hop in a single call).
  - `agenticRetrieveConfiguration`: `foundationModelType` (`MANAGED` or supply `modelArn`), `rerankingModelType`/`rerankingConfiguration`, **`maxAgentIteration`** (the cost knob).
  - `generateResponse` (boolean — return synthesized answer or raw results).
  - `policyConfiguration.bedrockGuardrailConfiguration` (**Guardrails built into the call** — `guardrailId` + `guardrailVersion`).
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
- **The gotcha:** the **Managed Knowledge Base ("Unstructured Vector Store KB") launched 17 Jun 2026** — three days before this doc. CloudFormation/CDK coverage for brand-new Bedrock features **historically lags the API/console by weeks–months**. Whether the *managed* KB type, its native connectors (Confluence/SharePoint/etc.), and agentic-retrieval config are exposed as `Cfn*` resources yet is **[VERIFY] — do not assume.**
- **The escape hatch — CONFIRMED needed as design baseline (VERIFY C, updated 2026-06-22):** native CFN has **no managed-KB type** today (`KnowledgeBaseConfiguration.Type` allows only `VECTOR | KENDRA | SQL`; storage examples enumerate customer-owned stores). Local AWS CLI `2.35.9` exposes the newer `bedrock-agent` SDK model (`CreateKnowledgeBase` with `knowledgeBaseConfiguration.type=MANAGED`, `managedKnowledgeBaseConfiguration`, `embeddingModelType: MANAGED`, and *"No vector store configuration is required for managed knowledge bases"*; `CreateDataSource` with `MANAGED_KNOWLEDGE_BASE_CONNECTOR` / `managedKnowledgeBaseConnectorConfiguration`). Public API/user-guide pages still lag or show the older API route. So provision via a CloudFormation custom resource calling the SDK, but **implementation gate:** prove these exact shapes with a live eu-west-1 create/get/delete probe before writing `ManagedKbConstruct`.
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

## 8. The caveats that need verification (investigated 2026-06-21)
- **[VERIFY] A — Confluence connector + managed vector store in eu-west-1 — PARTIAL.** Console/user-verified 2026-06-22: Managed KB can be created with a managed vector store in eu-west-1 without bringing a self-managed OpenSearch/Aurora/Pinecone vector store; Amazon S3, Confluence, and Custom connectors are present; Confluence appears with no preview badge; model access is enabled for cheap/capable classes. Still to prove before Confluence ingestion: selected spaces/auth/attachments work as expected. Document-level ACL at retrieval appears *unsupported* for Confluence per current docs; low impact only if ADR-0010 is enforced and selected spaces are approved for org-wide retrieval.
- **[VERIFY] B — multimodal is connector-dependent — RESOLVED (confirmed).** AWS docs: *"Multimodal … is only supported with Amazon S3 and custom data sources. Other data source types will skip multimodal files during ingestion."* The native **Confluence connector skips images/diagrams/tables.** **Decision:** diagram-heavy Confluence spaces use the **custom export → S3 → S3 connector** path (same as GitLab); text-only spaces can use the native connector. (Note: the S3 multimodal parser itself may be preview/US-region — verify its eu-west-1 availability too.)
- **[VERIFY] C — CDK/CloudFormation coverage — RESOLVED as design baseline.** No native managed-KB `Cfn` type yet; provision via a Lambda-backed custom resource behind `ManagedKbConstruct` (see §3). Native path behind a feature flag for later. **Must verify before implementation:** run a real eu-west-1 SDK/API proof for `CreateKnowledgeBase`/`CreateDataSource` managed-KB shapes, async polling, update, and delete; CLI skeleton/help alone is not enough.
- **[VERIFY] D — pricing, models, and runtime behavior — PARTIAL.** Pricing is a design baseline from the public pricing page: `MANAGED` agentic is flat ~$0.006/query; `CUSTOM` is token-metered. Storage $5/GB·mo; standard retrieve $1/1k. **Pricing evidence is not a Step 0 blocker;** reconcile after the bake-off / before budget approval or a `CUSTOM` decision. Exact model IDs/inference profiles still need to be recorded for the bake-off. The agentic runtime operation shape is verified in current SDK/API references, but live target-account behavior, IAM actions, and event-stream details still need proof.

**Lock-in note (conscious trade):** native Confluence content goes straight into the managed index and **does not land in your S3 spine**; GitLab still flows through S3 (re-indexable). Acceptable for the accuracy gain, stated not silent.

---

## 9. Ingestion (kept, slimmed)
- **GitLab (custom Python, KEPT — implemented pre-gate, `ingestion/`):** scheduled (nightly EventBridge) export Lambda → clean `.md` + `.metadata.json` in S3, **content-SHA change detection** (I1: hash the cleaned body, recorded in an S3 manifest — *not* the GitLab commit SHA, so no-op commits/rebases/whitespace edits never re-embed), delete/rename → tombstone (S3 objects + exact rows removed), exact-lookup entries to DynamoDB (`kind#value` keys matching `DynamoExactLookup`; ambiguous identifiers dropped), trigger KB sync (`StartIngest`) **unconditionally** so an asynchronously-failed ingestion job self-heals. Enumeration fails closed (a transient GitLab error never tombstones real docs); the manifest is keyed by `repo+path` and lives outside the connector's crawl prefix. No embedding/chunking/vector store — managed. Alternative: Bedrock **Custom data source** (`IngestKnowledgeBaseDocuments`, direct metadata, multimodal) if S3 sync is awkward.
- **Confluence (native connector, REPLACES custom — pending [VERIFY] A/B):** Confluence Cloud via console/`CreateDataSource`, field auto-detect, include/exclude filters, incremental sync (add/update/delete), OAuth2/API-token.
- **Jira (live tool, KEPT):** not indexed; live at query time, time-boxed, cached, fail-soft, read-only.

**Source eligibility (ADR-0010):** only employee-readable spaces/repos/prefixes are indexed. Restricted content is made employee-readable upstream or excluded; the MVP does not mirror source permissions.

---

## 10. Accuracy stack
1. **Hybrid search + managed reranking** (built in) — resolves the original gap.
2. **Agentic retrieval** for complex queries — multi-hop + per-step sufficiency, visible via `traceEvent`.
3. **Exact-lookup tier** — deterministic coverage of identifiers.
4. **Guardrails contextual grounding** — via `policyConfiguration.bedrockGuardrailConfiguration` *inside* the agentic call; honest-refusal enforced. **Note:** with agentic retrieval only the Guardrail **`BLOCK`** action is supported — **`MASK` is not** — so design grounding as block-or-allow, not redaction.
5. **Single Answer Policy across all paths** — grounding + graceful Refusal must apply to **every** answer-producing path (simple `Retrieve`, exact-lookup, agentic, live-enriched), not only the agentic call. Route all synthesis through one `Answer policy` module that applies the Guardrail (via `ApplyGuardrail` on non-agentic paths) and the refusal stance — otherwise simple/exact/live answers ship ungrounded. (Codex review finding.)

Citations are thin pointers (index spans → result references → source URL/title).

---

## 11. Adversarial review
- **Days-old service, no field track record / community examples of the new Agentic Retriever** (existing agentic-RAG samples use older KB + LlamaIndex). Mitigation (ADR-0001): the **early eval (week-one smoke test) is the risk control** — prove accuracy on the corpus before building on top, abort/rethink cheaply if it fails. The `RetrievalPort` lets us swap to a *different managed* backend; the self-managed pipeline is **not** a buildable Plan B (ADR-0001), so it is not the mitigation.
- **Accuracy unproven on your corpus** — "high accuracy" is measured, not taken on faith. Eval gate before launch.
- **Access control accepted MVP risk (ADR-0009/0010)** — `/query` is a REST API gated by resource-policy IP allowlist only; no SSO/per-user auth in MVP. This deliberately accepts no per-user audit, revocation, user throttling, or `userContext` ACL enforcement, and is valid only because ADR-0010 limits the indexed corpus to employee-readable content.
- **CDK coverage gap** for the managed KB — mitigated by `AwsCustomResource` behind one construct (§3).
- **Cost** — **mode-dependent (ADR-0006, superseding ADR-0003).** On **`MANAGED`** agentic is flat and cheap (~$0.006/query ⇒ ~$66/mo at our 11k-query volume) — largely de-risked, as the original docs implied. On **`CUSTOM`-capable** it is token-metered (~$0.068/query ⇒ ~$748/mo) and *would* breach the £600 budget — that is the real cost risk. The FM bake-off (ADR-0004) decides which world we're in. Protection is an **org-wide cap + kill-switch** (ADR-0005 — no per-team breakdown); `maxAgentIteration` and the simple lane are cost levers only on the `CUSTOM` path. Confirm eu-west-1 Haiku/Nova token rates + the `eu.` inference-profile requirement in console.
- **Lock-in** — managed owns chunking/embedding/retrieval; Confluence bypasses the spine. Mitigated by GitLab-in-S3 + port boundary.
- **Confluence multimodal gap — CONFIRMED real (VERIFY B):** current AWS docs state multimodal ingestion is *"only supported with Amazon S3 and custom data sources. Other data source types will skip multimodal files during ingestion"* — so the native Confluence connector **silently drops images/diagrams/tables.** Diagram-heavy spaces must use the custom export → S3 → S3-connector path. (See §8.)
- **Black-box retrieval tuning** — can't tune managed chunking/merge directly; the exact-lookup tier and Guardrails give control around the box; `traceEvent` gives diagnosability.
- **[VERIFY] status (investigated 2026-06-21/22):** **A** Managed KB/vector-store and connector presence — *verified: Managed KB can be created with a managed vector store in eu-west-1; S3, Confluence, and Custom present; Confluence has no preview badge.* **A remaining** — *selected Confluence spaces/auth/attachments still require configuration proof.* **B** multimodal — *resolved: Confluence skips multimodal, S3/Custom only.* **C** CDK — *resolved as design baseline: no native Cfn for managed KB yet; use a Lambda-backed custom resource (§3), but prove target-account create/update/delete before live use.* **D** pricing/runtime — *pricing baseline verified from public page but no longer a Step 0 blocker; agentic runtime shape verified in current SDK/API references; live target-account behavior and measured cost still need the bake-off.*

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
