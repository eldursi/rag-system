# RAG System — Architecture Diagrams & Data Flows (v3.1)

> Visual companion to `01_architecture.md`. All diagrams updated for **Managed Knowledge Base + agentic retrieval** in eu-west-1. The complex path is `AgenticRetrieveStream` (live-verified 2026-06-23). **Live note:** the in-call Guardrail shown on the agentic call applies only on `CUSTOM`; on `MANAGED` (default) grounding runs **post-retrieval** in the Answer Policy (`ApplyGuardrail`) — see `01_architecture` §10. Mermaid — renders in GitHub, most wikis, Cursor preview.

---

## 1. System context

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
    subgraph System["RAG System (eu-west-1)"]
        ING[Custom ingestion - GitLab only]
        KB[Managed Knowledge Base]
        SERVE[Serving API + Router + audit log]
    end
    GL --> ING --> KB
    CF --> KB
    S3D --> KB
    C -->|query| ALLOW --> SERVE
    SERVE --> KB
    JI -.live at query time.-> SERVE
```

**Justification.** Confluence and other S3 docs flow straight into the Managed KB via native connectors; only GitLab needs custom ingestion (no connector exists). Jira is live, not indexed. **No SSO for MVP (ADR-0009):** access is gated by an **API Gateway REST API resource-policy IP allowlist** (office/VPN) to keep the internal corpus off the public internet without user management. This is an accepted MVP risk: no per-user audit, revocation, throttling, or `userContext` ACL enforcement. The substitute control is request logging through `AuditLogPort`, bounded by ADR-0010: only employee-readable content is indexed.

---

## 2. Component & adapter structure (decoupling)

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
        A1[bedrock-kb: Retrieve]
        A2[bedrock-agentic: verified agentic op]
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

**Justification.** `RetrievalPort` is the one real seam: simple `Retrieve` plus the verified agentic runtime adapter, plus a fake for tests. Boundary ports (`ExactLookupPort`, `LiveDataPort`, `CostGuardPort`, `AuditLogPort`, `IngestionSourcePort`) hide one external dependency and keep one fake; they are not claimed as substitution seams. AWS types never cross into core.

---

## 3. Scenario A — GitLab ingestion (custom, slim)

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

**Justification.** Custom work shrinks to fetch → clean → S3 → metadata → trigger; **no embedding/chunking/vector store** (managed). I1 gates on the **content SHA of the cleaned body** (stored in an S3 manifest keyed by `repo+path`, under a separate `ingestion-state/` prefix the connector does not crawl), not the GitLab commit SHA — so a no-op commit, rebase, or whitespace-only change never rewrites an object or re-embeds. Enumeration **fails closed** (a transient GitLab error aborts rather than tombstoning real docs); a file that exists but can't be fetched is preserved. `StartIngestionJob` is **unconditional** — the managed incremental sync no-ops on unchanged S3, so an asynchronously-FAILED ingestion job self-heals on the next nightly run. Source-owner approval gates the selected repos/paths before sync (ADR-0010); only allowlisted employee-readable content is read. Confluence skips this entirely via its native connector. The exact-lookup index is the only custom retrieval asset retained.

---

## 4. Scenario B — Query to answer (the path that matters)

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

**Justification.** Classification happens before invocation — to pick the *appropriate, lowest-latency* path. **Corrected (ADR-0006):** agentic pricing is **mode-dependent** — flat ~$0.006/query on `MANAGED`, token-metered on `CUSTOM`. So on `MANAGED` cost is uniform across paths (router is a latency tool); on `CUSTOM`-capable the cheap lane genuinely saves money. The agentic call carries `maxAgentIteration` (iteration bound, **cost knob on `CUSTOM`**) and returns `traceEvents` (diagnosability) plus cited results (live: citations carry `_source_uri`/`_document_title`). **Grounding placement (live-corrected):** the in-call Guardrail is attached only on `CUSTOM`; on `MANAGED` the Answer Policy applies grounding **post-retrieval** via `ApplyGuardrail` (it needs query+evidence+answer) — so every path is grounded either way. Cost Guard checks/increments an **org-wide query-count cap** (ADR-0005/0007) before the agentic call — no per-call cost reserve/reconcile. Audit logging is mandatory because there is no per-user identity.

---

## 5. Scenario C — Agentic retrieval internals (what the managed loop does)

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

## 6. Org-wide cost control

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

**Justification.** **Org-wide cap only — no per-team breakdown (ADR-0005);** the earlier per-team reserve/quota + per-team Application Inference Profile tagging are out of scope (not feasible here). The **kill-switch is a DynamoDB item** (`engaged`) checked via a `ConditionCheck` in the *same atomic `TransactWrite`* as the counter increment, not a separate SSM read — so "switch-off AND under-cap THEN increment" is race-free (ADR-0007 update 2026-06-22; `/rag/kill-switch` is the conceptual admin handle). The circuit-breaker Lambda flips that item. **Pricing note (ADR-0006):** agentic is **mode-dependent** — flat ~$0.006/query on `MANAGED` (cost a non-issue at our volume), token-metered on `CUSTOM`-capable (where this machinery earns its keep). Either way the org-wide cap + `maxAgentIteration` + kill-switch guard against a runaway loop / `CUSTOM` misconfig / abuse — the real failure mode at 100 users, not one team starving another.

---

## 7. IaC provisioning decision (CDK reality)

```mermaid
flowchart TD
    START[Provision Managed KB in CDK] --> Q{Native Cfn type for<br/>Managed KB available?}
    Q -->|NOT YET - confirmed VERIFY C| CR[Lambda-backed custom resource<br/>create/update/delete + ACTIVE polling]
    Q -.future - behind useNativeCfn flag.-> NATIVE[Native CfnKnowledgeBase managed type]
    CR --> WRAP[Behind ManagedKbConstruct]
    NATIVE -.-> WRAP
    WRAP --> REST[Rest of stack is fully CDK-native:<br/>S3, Lambda, API GW, DynamoDB, IAM, Guardrails]
```

**Justification (updated — VERIFY C resolved as design baseline).** Confirmed: CFN has **no managed-KB type** (`KnowledgeBaseConfiguration.Type` = `VECTOR | KENDRA | SQL` only), so we provision today via a **Lambda-backed custom resource** (not raw `AwsCustomResource` — the KB is created async `CREATING→ACTIVE` and needs status polling + real delete handling). Before implementation, prove the exact managed-KB SDK/API shape in eu-west-1. A `useNativeCfn` flag flips to the native type when AWS ships it, touching nothing else.

---

## 8. Build slice dependency graph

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

## 9. Phase view

```mermaid
flowchart LR
    P0[Phase 0: Foundation - envs, CI, IP allowlist, KB construct] --> P1[Phase 1: KB + one source + eval baseline]
    P1 --> P2[Phase 2: Router + cost + Guardrails + widen sources]
    P2 --> GATE{{LAUNCH GATE: accuracy proven on corpus}}
    GATE --> P3[Phase 3: Hardening + launch + AgentCore fast-follow]
```

**Justification.** Accuracy is front-loaded and is the launch gate — proven on your corpus, not taken on faith from a days-old service.
