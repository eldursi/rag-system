# RAG System — Architecture Diagrams & Data Flows (v3.4)

> Visual companion to `01_architecture.md`. Diagrams are explicitly labeled as **current deployed proof**, **proposed target**, or **legacy/superseded**. The proposed target uses the ADR-0015/0016 rethink: the **S3 Vectors engine** as the chosen retrieval target alongside the legacy **Managed Knowledge Base path**, with `IngestionStack` and `RetrievalStack` split by lifecycle. Mermaid — renders in GitHub, most wikis, Cursor preview.
>
> **⚠️ Read `docs/adr/0017` first (2026-07-16).** These diagrams were drawn when the S3 Vectors arm was a "measured challenger." **ADR-0017 made the S3 Vectors path the chosen production target** (no measured bake-off; a ~30-question cutover spot check decides), and the two-stack engine is now **built in code** (`cdk synth`-clean, not yet deployed). Where a diagram shows the Managed KB and S3 Vectors engine side by side, read it as "both run in parallel only until the cutover spot check passes, then the legacy Managed KB is deleted" — not as a measured accuracy/cost bake-off. Current status: `CLAUDE.md`, `docs/10`.

---

## Status legend

| Label | Meaning |
|---|---|
| **Current deployed proof** | Exists today as one deployed `RagStack`. Useful proof, not the final architecture. |
| **Proposed target** | Recommended 2026-07-12 architecture. Not fully implemented yet. |
| **Legacy/superseded** | Kept for history or comparison. Do not implement from it without reconciling with `09_implementation_action_plan.md`. |

---

## 1. Proposed target — four-plane architecture at a glance

These four planes are the primary reading model for the system. A plane is a major part of the system with a clear job.

- **Plane 1 — Source sync / acquisition:** get the latest approved GitLab content and custom Confluence-to-S3 exports for diagram-heavy or multimodal spaces; keep Jira changing tickets live.
- **Plane 2 — Document processing / indexing:** turn text and images into replayable evidence, metadata, embeddings, and indexes.
- **Plane 3 — Retrieval strategy:** classify, retrieve, rerank, prefer newer sources, suppress deprecated content, cite, and refuse when ungrounded.
- **Plane 4 — Serving / interaction:** expose the controlled `/query` API first. Add a frontend later, after the API response shape is stable.

Key terms:
- **Metadata** means facts about a document, such as owner, source URL, modified date, access class, and deprecation status.
- **Embedding** means a numeric representation of text or images used for semantic search.
- **Rerank** means a second ranking step that reorders retrieved results before the answer is written.
- **Tombstone** means a delete marker that prevents removed or renamed source content from being cited later.

```mermaid
flowchart LR
    subgraph P1["1. Source sync / acquisition"]
        GL[GitLab repos]
        CF[Custom Confluence-to-S3 export]
        JS[Jira snapshots - stable docs only]
        SYNC[Exporters / connectors]
        RAW[(S3 raw + source manifests)]
        GL --> SYNC
        CF --> SYNC
        JS -.curated postmortems/runbooks only.-> SYNC
        SYNC --> RAW
    end

    subgraph P2["2. Document processing / indexing"]
        BDA[Bedrock Data Automation]
        NORM[(S3 normalized evidence spine)]
        META[Metadata: modified_at, owner, access, deprecated, canonical_id]
        EXACT[(DynamoDB exact + freshness)]
        KB[Bedrock KB / S3 Vectors]
        RAW --> BDA --> NORM
        RAW --> NORM
        NORM --> META
        META --> EXACT
        META --> KB
    end

    subgraph P3["3. Retrieval strategy"]
        CLASS[Query classification]
        STRAT[Exact + semantic/hybrid + filters + freshness + rerank]
        AP[AnswerPolicy: citations, grounding, refusal]
        CLASS --> STRAT --> AP
        EXACT --> STRAT
        KB --> STRAT
        JR -.live overlay.-> STRAT
    end

    subgraph P4["4. Serving / interaction"]
        UI[Frontend]
        API[REST API /query]
        OBS[Cost guard + audit + observability]
        UI --> API --> CLASS
        API --> OBS
        AP --> API --> UI
    end

    CTRL[Cross-cutting: CDK, eval, source eligibility, budgets, alarms, access readiness] -.governs.-> P1
    CTRL -.governs.-> P2
    CTRL -.governs.-> P3
    CTRL -.governs.-> P4
```

**Justification.** The four-plane view keeps responsibilities clear. Source sync is not retrieval. Processing/indexing is not serving. Retrieval strategy is a policy module, not just a Bedrock SDK call. The frontend/API layer should stay controlled; it should not call the vector store or Bedrock directly.

---

## 2. Proposed target — Plane 1, source sync / acquisition

```mermaid
sequenceDiagram
    participant SCH as EventBridge / webhook
    participant GL as GitLab exporter
    participant CF as Custom Confluence-to-S3 exporter
    participant NCF as Native text Confluence connector
    participant S3 as S3 raw source spine
    participant DDB as DynamoDB source manifest
    participant JR as Jira live tool

    SCH->>GL: sync approved repos/paths
    GL->>S3: write raw/clean docs + metadata sidecars
    GL->>DDB: update repo/path content SHA, last_seen_at, tombstones
    SCH->>CF: sync approved diagram-heavy spaces/pages
    CF->>S3: write page exports, attachments, images where multimodal matters
    CF->>DDB: update page id, modified_at, owners, access_class
    NCF-->>NCF: separate KB connector path for text-heavy spaces; bypasses S3 unless mirrored
    JR-->>JR: live lookup only for changing tickets
    JR-->>S3: optional curated stable snapshots for postmortems/runbooks
```

**Justification.** This plane answers: "What is the latest approved source material?" It owns freshness, delete/rename detection, access status, and provenance. Jira stays secondary because changing tickets should be fetched live, not treated as stable source material.

Native text-heavy Confluence is a separate proof-only connector path while AWS documents it as OpenSearch Serverless-only. The custom Confluence-to-S3 exporter is the default path for diagram-heavy or multimodal Confluence content that must feed the S3 evidence spine.

---

## 3. Proposed target — Plane 2, document processing / indexing

```mermaid
flowchart TB
    RAW[(S3 raw GitLab + Confluence + curated snapshots)]
    TYPE{Document type}
    TEXT[Markdown/HTML/text normalization]
    IMG[Images, tables, diagrams, PDFs, audio/video]
    BDA[Bedrock Data Automation]
    DOCS[(KB-ready text + extracted multimodal content)]
    META[Metadata sidecars]
    EXACT[(DynamoDB exact identifiers + freshness)]
    KBA[Managed Knowledge Base path]
    KBB[S3 Vectors engine]
    SF[Step Functions sync + poll completion]

    RAW --> TYPE
    TYPE -->|text| TEXT --> DOCS
    TYPE -->|multimodal| IMG --> BDA --> DOCS
    DOCS --> META
    META --> EXACT
    META --> SF
    SF --> KBA
    SF --> KBB
```

**Justification.** This plane answers: "What evidence exists and how is it indexed?" Freshness, deprecation, and citation quality depend on metadata created here. Retrieval can prefer newer sources or suppress deprecated sources only if this plane emits fields like `modified_at`, `deprecated`, `deprecated_by`, `canonical_doc_id`, `source_status`, `owner`, and `last_seen_at`.

---

## 4. Proposed target — Plane 3, retrieval strategy

```mermaid
flowchart TB
    Q[User query]
    CLASS[Classify: identifier? source? freshness-sensitive? live ticket?]
    EXACT[DynamoDB exact lookup]
    FILTER[Metadata filters: source, access, freshness, not deprecated]
    RETA[Managed Knowledge Base path: Retrieve / AgenticRetrieveStream]
    RETB[S3 Vectors engine: RetrieveAndGenerate / Retrieve]
    RERANK[Rerank + source ordering + freshness priority]
    CITE[Citation integrity check]
    AP[AnswerPolicy grounding]
    OUT[Answer or graceful refusal]
    JIRA[Jira live overlay - secondary]

    Q --> CLASS
    CLASS --> EXACT
    CLASS --> FILTER
    FILTER --> RETA
    FILTER --> RETB
    EXACT --> RERANK
    RETA --> RERANK
    RETB --> RERANK
    CLASS -.live ticket.-> JIRA --> RERANK
    RERANK --> CITE --> AP --> OUT
```

**Justification.** This plane answers: "Which evidence should be trusted for this query?" One Retrieval Strategy module should own exact-match priority, retrieval candidate selection, metadata filters, newer-source priority, deprecation rules, reranking, fallback, trace, citations, and refusal.

---

## 5. Proposed target — Plane 4, serving / interaction

```mermaid
flowchart LR
    U[User]
    UI[Frontend / chat UI]
    API[API Gateway REST /query]
    L[Query Lambda composition root]
    CG[Cost guard + kill-switch]
    AUD[Audit log]
    STRAT[Retrieval Strategy]
    AP[AnswerPolicy]

    U --> UI --> API --> L
    L --> CG
    L --> AUD
    L --> STRAT --> AP --> L
    L --> API --> UI --> U
```

**Justification.** This plane answers: "How do users safely interact with the retrieval system?" The frontend should not call Bedrock or vector stores directly. It should call one controlled API that applies cost controls, audit, auth/IP policy, retrieval strategy, grounding, citations, and response shaping.

---

## 6. Proposed target — system context

```mermaid
flowchart TB
    C[Colleague - org-wide]
    ALLOW{{REST API resource-policy IP allowlist - office/VPN}}
    subgraph Sources
        GL[GitLab Markdown - employee-readable]
        CF[Confluence - employee-readable spaces]
        JI[Jira - live]
        S3D[Other S3 docs]
    end
    subgraph Ingest["IngestionStack"]
        ING[GitLab + Confluence export to S3]
        PROC[Processing + metadata + exact index]
        KB1[Managed Knowledge Base path]
        KB2[S3 Vectors engine]
    end
    subgraph Retrieve["RetrievalStack"]
        SERVE[Serving API + Retrieval Strategy + audit log]
    end
    GL --> ING --> PROC
    CF --> ING --> PROC
    S3D --> PROC
    PROC --> KB1
    PROC --> KB2
    C -->|query| ALLOW --> SERVE
    SERVE --> KB1
    SERVE --> KB2
    JI -.live at query time.-> SERVE
```

**Justification.** GitLab and multimodal Confluence flow through the S3 evidence spine so the corpus can be replayed into both retrieval candidates. Jira is live, not indexed. **No SSO for MVP (ADR-0009):** access is gated by an **API Gateway REST API resource-policy IP allowlist** (office/VPN). This is an accepted MVP risk: no per-user audit, revocation, throttling, or `userContext` ACL enforcement. The substitute control is request logging through `AuditLogPort`, bounded by ADR-0010: only employee-readable content is indexed.

---

## 7. Proposed target — component & adapter structure

```mermaid
flowchart LR
    API[API Gateway REST API]
    subgraph Core["Application core (no AWS SDK types)"]
        ROUTER[Retrieval Router]
        COST[Cost Guard]
        ANS[Answer policy]
        AUD[Audit logger]
        ING[Ingestion module]
    end
    subgraph Ports
        RP[RetrievalPort]
        EP[ExactLookupPort]
        LP[LiveDataPort]
        CP[CostGuardPort]
        AP[AuditLogPort]
        IP[IngestionSourcePort]
    end
    subgraph Adapters["Adapters (AWS only here)"]
        A1[Managed KB adapter: Retrieve / AgenticRetrieveStream]
        A2[S3 Vectors engine adapter: RetrieveAndGenerate]
        A3[dynamo-exact]
        A4[jira-live]
        A5[dynamo-cost]
        A6[gitlab-export]
        A7[audit-log]
        FAKE[fakes for tests]
    end

    API --> ROUTER
    ROUTER --> RP & EP & LP & CP
    API --> AUD --> AP
    ING --> IP
    RP --> A1 & A2
    EP --> A3
    LP --> A4
    CP --> A5
    IP --> A6
    AP --> A7
    RP -.test.-> FAKE
```

**Justification.** `RetrievalPort` is the real swappable boundary between the Managed Knowledge Base path and the S3 Vectors engine, plus fakes for tests. Boundary ports (`ExactLookupPort`, `LiveDataPort`, `CostGuardPort`, `AuditLogPort`, `IngestionSourcePort`) hide one external dependency and keep one fake; they are not claimed as fully swappable production choices. AWS types never cross into core.

---

## 8. Current deployed proof — pre-split GitLab ingestion

```mermaid
sequenceDiagram
    participant SCH as EventBridge Scheduler (nightly)
    participant L as GitLab export Lambda (Python)
    participant GL as GitLab API
    participant S3 as S3 (GitLab Markdown + manifest)
    participant DDB as DynamoDB (exact-lookup index)
    participant KB as Managed KB (S3 connector)

    SCH->>L: trigger
    L->>S3: read prior manifest (repo+path → content SHA) [ingestion-state/ prefix]
    L->>GL: list + fetch Markdown (allowlisted repos/paths only; fail closed on enum error)
    Note over L: content-SHA diff (NOT commit SHA): skip byte-identical docs (I1)
    L->>S3: write clean .md + .metadata.json (only changed objects)
    L->>DDB: upsert exact-lookup entries (unique ids); delete removed/ambiguous
    L->>S3: delete .md + sidecar for removed docs (tombstone, F1)
    L->>S3: persist new manifest (only if changed)
    L->>KB: StartIngestionJob (S3 data source) — UNCONDITIONAL (managed sync no-ops on no change)
```

**Justification.** This shows the current pre-split proof, where GitLab export owns source fetch, S3 writes, exact-index updates, tombstones, and `StartIngestionJob`. The proposed target keeps the useful GitLab behavior but moves downstream processing and Knowledge Base sync into Step Functions owned by `IngestionStack`. Confluence should not be read from this diagram: text-heavy native Confluence is still a target-account verification item, and diagram-heavy Confluence should use a custom Confluence-to-S3 export.

---

## 9. Proposed target — query to answer

```mermaid
sequenceDiagram
    participant U as Colleague
    participant API as API Gateway REST API (resource-policy IP allowlist)
    participant R as Retrieval Router
    participant CL as Classifier (rules + small model)
    participant EX as DynamoDB exact lookup
    participant KB as Managed KB
    participant JT as Jira live tool
    participant CG as Cost Guard
    participant AUD as AuditLogPort

    U->>API: query (no per-user auth in MVP)
    API->>R: route
    R->>CL: classify (identifier? complexity? live?)
    alt simple
        R->>KB: Retrieve (hybrid) + cheap model
    else identifier present
        R->>EX: exact lookup
        R->>KB: Retrieve
    else complex / multi-hop
        R->>CG: check + increment org-wide query-count cap
        CG-->>R: under cap (else block)
        R->>KB: AgenticRetrieveStream (maxAgentIteration=2-3, generateResponse=true; in-call Guardrail only on CUSTOM)
        KB-->>R: stream: traceEvents + result + answer + citations
    end
    opt references live ticket
        R->>JT: fetch Jira (time-boxed, fail-soft)
    end
    R->>R: AnswerPolicy grounding (ApplyGuardrail: query+evidence+answer) → answer or graceful refusal
    R-->>API: answer + citations (thin pointers)
    API->>AUD: log IP + timestamp + query + tier + outcome
    API-->>U: grounded answer
```

**Justification.** Classification happens before invocation — to pick the *appropriate, lowest-latency* path. **Corrected (ADR-0006):** agentic pricing is **mode-dependent** — flat API pricing on `MANAGED` (current estimate about `$0.006/query` only when the call averages about two underlying retrieves), token-metered on `CUSTOM`. So on `MANAGED` cost is mostly uniform across paths and should still be reconciled with billing; on `CUSTOM`-capable the cheap lane genuinely saves money. The agentic call carries `maxAgentIteration` (iteration bound, **cost knob on `CUSTOM`**) and returns `traceEvents` (diagnosability) plus cited results (live: citations carry `_source_uri`/`_document_title`). **Grounding placement (live-corrected):** the in-call Guardrail is attached only on `CUSTOM`; on `MANAGED` the Answer Policy applies grounding **post-retrieval** via `ApplyGuardrail` (it needs query+evidence+answer) — so every path is grounded either way. Cost Guard checks/increments an **org-wide query-count cap** (ADR-0005/0007) before the agentic call — no per-call cost reserve/reconcile. Audit logging is mandatory because there is no per-user identity.

---

## 10. Managed runtime behavior to verify — agentic retrieval internals

```mermaid
flowchart TD
    Q[Complex query] --> PLAN[Query plan: decompose into sub-queries]
    PLAN --> SQ1[Sub-query 1]
    PLAN --> SQ2[Sub-query 2]
    PLAN --> SQ3[Sub-query 3]
    SQ1 --> RET1[Retrieve + rerank]
    SQ2 --> RET2[Retrieve + rerank]
    SQ3 --> RET3[Retrieve + rerank]
    RET1 --> EVAL{Sufficient?}
    RET2 --> EVAL
    RET3 --> EVAL
    EVAL -->|no, iterate| PLAN
    EVAL -->|yes, stop| SYN[Synthesize answer + citations]
    SYN --> GR[AnswerPolicy grounding via ApplyGuardrail<br/>post-retrieval on MANAGED; in-call only on CUSTOM]
    GR -->|grounded| OUT[Streamed answer + citations]
    GR -->|ungrounded| REF[Graceful refusal]
    LIMIT[maxAgentIteration caps the loop] -.bounds.-> EVAL
```

**Justification.** This is the expected managed agentic loop from launch-week material; prove the target runtime operation before implementation. You don't build this loop — it's managed — but you control its ceiling via `maxAgentIteration` and observe each step via `traceEvent` if the verified API exposes it. This is the accuracy lever that replaces hybrid-search-alone.

---

## 11. Org-wide cost control

```mermaid
flowchart TB
    Q[Query + source network metadata] --> ROUTER[Router: pick tier]
    ROUTER -->|agentic| GATE[Cost Guard: org-wide daily cap]
    GATE -->|over org cap| BLOCK[block]
    GATE -->|under| AG[Verified agentic runtime op maxAgentIteration=2-3]
    ROUTER -->|simple/exact| CHEAP[Retrieve + cheap model]
    KS[(kill-switch DynamoDB item: engaged)] -.checked atomically in same TransactWrite.-> GATE
    BUD[Budgets daily] --> SNS --> CB[Circuit-breaker Lambda] -.flips engaged=true.-> KS
```

**Justification.** **Org-wide cap only — no per-team breakdown (ADR-0005);** the earlier per-team reserve/quota + per-team Application Inference Profile tagging are out of scope (not feasible here). The **kill-switch is a DynamoDB item** (`engaged`) checked via a `ConditionCheck` in the *same atomic `TransactWrite`* as the counter increment, not a separate SSM read — so "switch-off AND under-cap THEN increment" is race-free (ADR-0007 update 2026-06-22; `/rag/kill-switch` is the conceptual admin handle). The circuit-breaker Lambda flips that item. **Pricing note (ADR-0006):** agentic is **mode-dependent** — flat API pricing on `MANAGED` (current estimate about `$0.006/query` only at roughly two underlying retrieves), token-metered on `CUSTOM`-capable (where this machinery earns its keep). Either way the org-wide cap + `maxAgentIteration` + kill-switch guard against a runaway loop / `CUSTOM` misconfig / abuse — the real failure mode at 100 users, not one team starving another.

---

## 12. IaC provisioning decision (CDK reality)

```mermaid
flowchart TD
    START[Provision Managed KB in CDK] --> Q{Current CDK/CFN covers<br/>needed managed-KB workflow?}
    Q -->|no| CR[Lambda-backed custom resource<br/>create/update/delete + ACTIVE polling]
    Q -->|yes| NATIVE[Native CDK/CloudFormation path]
    CR --> WRAP[Behind ManagedKbConstruct]
    NATIVE -.-> WRAP
    WRAP --> REST[Rest of stack is fully CDK-native:<br/>S3, Lambda, API GW, DynamoDB, IAM, Guardrails]
```

**Justification (updated after AWS doc refresh).** The current proof used a Lambda-backed custom resource because the target managed-KB shape was not covered when it was built. Current CloudFormation docs now include `ManagedKnowledgeBaseConnectorConfiguration` for data sources and `S3_VECTORS` as a Knowledge Base storage type, while `KnowledgeBaseConfiguration.Type` still documents `VECTOR | KENDRA | SQL`. Before implementation, test the current native CDK/CloudFormation path in the target account. Keep the custom resource only if native support does not cover creation, polling, update, and delete behavior.

---

## 13. Legacy/superseded — build slice dependency graph

This graph is retained to show the older build sequence. Use `09_implementation_action_plan.md` as the current implementation plan for the proposed two-stack architecture.

Legacy example only: do not use these node labels as the current implementation order.

```mermaid
flowchart TB
    S0[0: Skeleton + ports + CI gates] --> S1[1: Managed KB via CDK construct + minimal eval]
    S1 --> S2[2: Confluence connector + VERIFY A/B]
    S1 --> S3[3: GitLab export to S3 + S3 connector]
    S2 & S3 --> S4[4: Query API + IP allowlist]
    S4 --> S5[5: Retrieval router + classifier]
    S5 --> S6[6: Cost controls + maxAgentIteration]
    S6 --> S7[7: Guardrails grounding]
    S7 --> S8[8: Jira live tool]
    S8 --> S9[9: Full eval harness + regression gate]
    S9 --> S10[10: AgentCore Gateway optional]
    S10 --> S11[11: Production hardening]
```

**Justification.** KB + minimal eval first (prove accuracy early); sources widen behind it; serving/router/cost/grounding/Jira layer on; full eval is the launch gate; AgentCore and hardening last.

---

## 14. Legacy/superseded — phase view

This phase view predates the clearer 2026-07-12 action plan. Keep the principle that accuracy is a launch gate, but use `09_implementation_action_plan.md` for current sequencing.

```mermaid
flowchart LR
    P0[Phase 0: Foundation - envs, CI, IP allowlist, KB construct] --> P1[Phase 1: KB + one source + eval baseline]
    P1 --> P2[Phase 2: Router + cost + Guardrails + widen sources]
    P2 --> GATE{{LAUNCH GATE: accuracy proven on corpus}}
    GATE --> P3[Phase 3: Hardening + launch + AgentCore fast-follow]
```

**Justification.** Accuracy is front-loaded and is the launch gate — proven on your corpus, not taken on faith from a days-old service.
