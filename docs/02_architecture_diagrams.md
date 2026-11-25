# RAG System - Architecture Diagrams & Data Flows

> Visual companion to `01_architecture.md`. Every diagram on this page shows the ADR-0017 **S3
> Vectors engine**, split into `RagIngestionStack` and `RagRetrievalStack`. Planned work is labelled
> planned. These diagrams describe repository architecture. The 2 stacks also run in the dev
> account (last redeployed 2026-11-25, D-136 to D-141). The code-grounded sequence diagrams are in
> [`system/diagrams.md`](system/diagrams.md).

---

## Status legend

| Label | Meaning |
|---|---|
| **Current** | Built in this repository. Locally verified only until destination acceptance is recorded. |
| **Planned** | A ticket in `.scratch/architecture-review-2026-11/issues/` that is not built yet. |

---

## 1. Current - four-plane architecture at a glance

A plane is a major part of the system with one job.

- **Plane 1 - Source sync:** read only what changed in approved GitLab Markdown and Confluence pages (D-77).
- **Plane 2 - Processing and indexing:** one shared engine writes S3 evidence, sidecars, exact identifiers and Tombstones, then the Knowledge Base on S3 Vectors indexes it (D-50).
- **Plane 3 - Query pipeline:** freshness gate, cost guard, exact lookup, generate, Answer policy, one outcome (D-69).
- **Plane 4 - Serving:** the public `/query` API, reached through the Backstage backend plugin `@internal/plugin-rag-backend` (the local chat SPA and the console are dev only); every response carries `index` (D-75). The optional `apiProtection` mode `secret-header` admits only callers with the proxy secret (ADR-0020, D-95).

Key terms:
- **Metadata** means facts about a document, such as source URL, modified date and deprecation status.
- **Embedding** means a numeric representation of text used for semantic search.
- **Tombstone** means the delete of a removed document's object, sidecar and exact rows, so it is never cited again.
- **Source record** means the lease and the Source Watermark of one source on the control table (D-70).

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
    subgraph P1["1 · Source sync"]
        SRC[GitLab Markdown · Confluence pages<br/>changed documents only]
    end

    subgraph P2["2 · Processing and indexing"]
        ENG[One engine, 2 adapters<br/>SHA gate · quarantine · Tombstones]
        SPINE[(S3 evidence + sidecars<br/>DynamoDB exact rows + source record)]
        KB[(Knowledge Base on S3 Vectors)]
    end

    subgraph P3["3 · Query pipeline"]
        ROUTER[freshness gate · cost guard · exact lookup<br/>generate · Answer policy]
    end

    subgraph P4["4 · Serving"]
        API[REST /query - public<br/>response + audit record]
    end

    SRC --> ENG --> SPINE --> KB --> ROUTER
    API -->|question| ROUTER
    ROUTER -->|one QueryOutcome| API
    CTRL[Cross-cutting · CDK · eval · alarms · budget · EU residency check] -.governs.-> P1
    CTRL -.governs.-> P2
    CTRL -.governs.-> P3
    CTRL -.governs.-> P4
```

**Justification.** Source sync is not retrieval. Processing is not serving. The Query pipeline is
application code behind ports, not a Bedrock SDK call. The frontends call one API; they never call
the vector store or Bedrock.

---

## 2. Current - Plane 1, change-only source sync

What each adapter asks its source in one run (D-77). An unchanged
project costs 2 GitLab calls and fetches nothing.

**Part 1 of 2 - GitLab.**

```mermaid
%%{init: {"sequence": {"wrap": true, "width": 210, "actorMargin": 20, "messageMargin": 22}}}%%
sequenceDiagram
    participant ENG as Engine - list_changes
    participant GA as GitLab adapter
    participant GL as GitLab REST v4

    ENG->>GA: list_changes with stored cursors
    loop each configured project
        GA->>GL: GET project - default branch
        GA->>GL: GET branch - HEAD SHA
        alt same branch and SHA
            GA-->>ENG: nothing to fetch, all keys seen
        else new SHA
            GA->>GL: GET compare from stored SHA to HEAD
            GA-->>ENG: changed and removed paths
        else no stored SHA, compare failed or timed out
            GA->>GL: walk the tree with blob ids
            GA-->>ENG: files whose blob id changed
        end
    end
    Note over GA,GL: a project that cannot be listed is stale - its keys stay, nothing is Tombstoned
```

**Part 2 of 2 - Confluence.**

```mermaid
%%{init: {"sequence": {"wrap": true, "width": 210, "actorMargin": 20, "messageMargin": 22}}}%%
sequenceDiagram
    participant ENG as Engine - list_changes
    participant CA as Confluence adapter
    participant CF as Confluence REST v2

    ENG->>CA: list_changes with stored page versions
    loop each configured space
        CA->>CF: GET pages - no bodies, follow the cursor
        CA->>CF: GET space content labels - 1 call
        opt the deprecated label is in use in the space
            CA->>CF: GET pages with the deprecated label - 1 more call
        end
        CA-->>ENG: pages whose version, parent, title or deprecated label changed
    end
    Note over CA,CF: a space that cannot be listed is stale - its keys stay, nothing is Tombstoned
```

**Justification.** The sources report what changed, so a run no longer downloads every document
to hash it. The per-document SHA is still the write gate (invariant I1). A `deprecated` label
added to a Confluence page does not change its version. So the adapter also lists the labelled
pages of each space, and fetches every page whose label was added or removed (D-101).

---

## 3. Current - Plane 2, processing and indexing

One run of the shared engine, `ingestion/common/engine.py` (D-50,
D-61, D-74). 1 call exports 1 batch of scopes (projects or spaces) and saves the sync state every
200 documents; there is no time budget (D-133). Attachments are not exported (D-71).

**Part 1 of 3 - what the fetch returns.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TB
    REF[Changed document<br/>from the adapter]
    FETCH{fetch}
    UNREAD[Unread - object kept,<br/>run incomplete, watermark withheld]
    QUAR[Quarantine - object kept,<br/>RAG_INGEST_QUARANTINE alarm]
    DEP[Stored older version: sidecar set deprecated true,<br/>exact rows deleted - D-101]
    TEXT[Body - GitLab Markdown or Confluence rendered HTML, D-126]
    EXACT[(DynamoDB exact rows)]

    REF --> FETCH
    FETCH -->|transient failure<br/>after retries| UNREAD
    FETCH -->|not UTF-8<br/>or over 1 MiB| QUAR
    FETCH -->|readable| TEXT
    QUAR -->|a version is<br/>already stored| DEP
    TEXT -->|declared identifiers| EXACT
```

**Part 2 of 3 - the SHA gate and the sidecar size check.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TB
    TEXT[Body - GitLab Markdown or Confluence rendered HTML, D-126]
    GATE{Body or sidecar SHA changed?}
    SKIP[Skip - no write, no re-embed]
    PUT[(S3 body + .metadata.json sidecar)]
    TOMB[Tombstone removed documents]
    CAPCHK{Sidecar within 921 bytes and 30 keys?}
    QUAR[Quarantine - object kept,<br/>RAG_INGEST_QUARANTINE alarm]

    TEXT --> GATE
    GATE -->|no| SKIP
    GATE -->|yes| CAPCHK
    CAPCHK -->|yes| PUT
    CAPCHK -->|no - KB metadata cap| QUAR
    TOMB --> PUT
```

**Part 3 of 3 - from S3 to the Knowledge Base.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TB
    PUT[(S3 body + .metadata.json sidecar)]
    STATE[(Sync state - saved after each scope, only if bytes changed)]
    SUM[Run summary - exportComplete, incompleteReason, quarantined, stale]
    SF[IngestAll - StartIngestionJob, poll]
    KBB[(Knowledge Base on S3 Vectors)]
    COMMIT[CommitSource via the exporter - source item with partial flag]

    PUT --> STATE --> SUM --> SF --> KBB
    SF -->|COMPLETE, zero failures,<br/>export complete| COMMIT
```

**Justification.** Freshness, deprecation and citation quality depend on the metadata created
here. A quarantined document does not make the run incomplete; an unread one does. `partial` on
the Source Watermark is true while documents are quarantined or a scope is stale. When a document
that is already indexed enters quarantine, its old version stays in S3 but is marked `deprecated`.
The retrieval filter then drops it, so `/query` cannot cite a version its owner has replaced (D-101).

---

## 4. Current - Plane 3, the Query pipeline

`Router.run` in `src/modules/router/router.ts` (D-53, D-69). One lane
for every question. Each step stops the request with a typed error or hands on to the next.

**Part 1 of 3 - checks before generation.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TB
    Q[Question]
    CLASS[classify once -<br/>tier and identifiers]
    FRESH{Freshness gate}
    PAUSE[503 freshness/paused]
    COST{Cost guard -<br/>one unit per question}
    CAP[429 cost/over-cap<br/>or cost/kill-switch]
    EXACT[Exact lookup -<br/>only with identifiers]
    FAULT[Lookup fault - no related links,<br/>lookupFault in the audit record - D-98]
    GP{generationPath}
    OUT[One QueryOutcome<br/>tier · result · index · related<br/>retrievalTrace · lookupFault]

    Q --> CLASS --> FRESH
    FRESH -->|operator pause| PAUSE
    FRESH -->|available, index<br/>updatedAt · stale · partial| COST
    COST -->|blocked| CAP
    COST -->|allowed| EXACT
    EXACT -->|matches or none| GP
    EXACT -->|fault - fails soft| FAULT --> GP
    PAUSE --> OUT
    CAP --> OUT
```

**Part 2 of 3 - generation.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TB
    GP{generationPath}
    RAG[RetrieveAndGenerate - default<br/>input-output guardrail in-call - D-99<br/>optional QUERY_DECOMPOSITION, default off]
    CNV[Converse path - D-100<br/>Retrieve, optional Rerank eu-central-1, Converse]
    GEN{Generation result}
    GERR[Generation error - typed error, no Answer policy]
    EMPTY{Empty draft or no citation resolves?}
    OUT[One QueryOutcome<br/>tier · result · index · related<br/>retrievalTrace · lookupFault]

    GP -->|retrieve-and-generate| RAG --> GEN
    GP -->|converse| CNV --> GEN
    GEN -->|Draft| EMPTY
    GEN -->|error| GERR --> OUT
```

**Part 3 of 3 - the Answer policy.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TB
    EMPTY{Empty draft or no citation resolves?}
    REF[Refusal - before ApplyGuardrail, ADR-0008]
    AP[ApplyGuardrail - the single grounding check]
    JDG[Answerability judge - calls the model through Converse<br/>on unless ANSWERABILITY_CHECK is off]
    REL[Uncited exact hits become related links]
    OUT[One QueryOutcome<br/>tier · result · index · related<br/>retrievalTrace · lookupFault]

    EMPTY -->|yes| REF --> REL
    EMPTY -->|no| AP --> JDG --> REL
    REL --> OUT
```

**Justification.** A stale index answers and warns (D-75); only the operator pause blocks. The
exact lane is gone (D-53): an exact hit is a `related` link, never a citation, and every
question passes the grounding check and uses the daily cap.

- **Exact lookup (D-98).** `related` links are extras, so a broken exact-index row or a table
  outage no longer fails an already-charged question with a 502. The answer ships without
  `related`, and the audit record keeps the fault.
- **Two guardrails (D-99).** A guardrail is a Bedrock filter that checks text. The input-output
  guardrail runs inside the RetrieveAndGenerate call. It blocks prompt attacks and harmful
  questions, and masks 6 types of personal data in the answer, not names (D-118), emails, phones or
  usernames (D-125, deployed to dev 2026-11-25). The grounding check runs once, after
  generation, in the Answer policy (D-49).
- **Converse (D-100).** An experiment, off by default. It has no input-output guardrail.
- **Generation error.** `Router.run` (`src/modules/router/router.ts`, after `generation.generate`)
  returns the typed error as the outcome result. The Answer policy does not run.
- **Refusal before the guardrail.** `AnswerPolicy.finalise` refuses an empty draft, no passages or
  no resolved citation before `ApplyGuardrail` (`src/modules/answering/answer-policy.ts:70-75`).
- **Query decomposition.** Context `queryDecomposition` adds `QUERY_DECOMPOSITION` to the
  RetrieveAndGenerate call (`src/adapters/bedrock/s3-vectors-retrieval.ts`). It is off by default.
- **Answerability judge.** It runs a Converse call on the model. It is on unless
  `ANSWERABILITY_CHECK=off` (`src/compose.ts`), and it fails open.

---

## 5. Current - Plane 4, serving

One outcome, two projections (`src/modules/serving/handler.ts`), and
one view-model for both frontends (D-60, D-78).

**Part 1 of 3 - the request goes in.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TB
    U[Employee]
    UI[Backstage plugin -<br/>or chat SPA in dev]
    BE[plugin-rag-backend<br/>sign-in · hashed x-rag-user<br/>optional proxy secret · x-rag-session-id<br/>limits: 1 in flight per user · 10 per minute, burst 5 ·<br/>18 in flight in total · 1 retry of a gateway 500 - D-139, D-141]
    API[API Gateway REST /query<br/>public · apiProtection<br/>none or secret-header]
    L[QueryFn - handleQuery]
    PIPE[Query pipeline]

    U --> UI --> BE --> API --> L --> PIPE
```

**Part 2 of 3 - the audit record and the response.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TB
    PIPE[Query pipeline]
    AUD[toAuditRecord<br/>retrievalTrace · latencyMs<br/>citedUris · sessionHash]
    LOG[(CloudWatch audit log)]
    RESP[toResponse<br/>answer · citations · related<br/>index · sessionId]
    API[API Gateway REST /query<br/>public · apiProtection none or secret-header]

    PIPE -->|QueryOutcome| AUD --> LOG
    AUD -->|written - else 502,<br/>fail closed| RESP
    RESP --> API
```

**Part 3 of 3 - the answer reaches the employee.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TB
    RESP[toResponse<br/>answer · citations · related<br/>index · sessionId]
    API[API Gateway REST /query<br/>public · apiProtection none or secret-header]
    BE[plugin-rag-backend]
    UI[Backstage plugin -<br/>or chat SPA in dev]
    VM[rag-chat-core toAnswerView<br/>index age + stale or partial warning]
    U[Employee]

    RESP --> API --> BE --> UI
    UI --> VM --> U
```

**Justification.** The audit record is written before the response leaves, so an answered request
fails closed on audit (ADR-0019). The retrieval trace goes to the audit record only, never to the
response (D-76). Both frontends draw the same view-model.

---

## 6. Current - system context

No SSO, no IP allowlist, no resource policy (ADR-0019, D-48).

**Part 1 of 2 - a question comes in.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TB
    C[Colleague - org-wide]
    BS[Backstage backend plugin]
    PUB{{REST API public - apiProtection none or secret-header, ADR-0019, ADR-0020}}
    subgraph Ingest["RagIngestionStack"]
        KB2[Knowledge Base on S3 Vectors]
    end
    subgraph Retrieve["RagRetrievalStack"]
        SERVE[Query pipeline + audit log + observability]
    end
    C -->|question| BS --> PUB --> SERVE
    SERVE --> KB2
```

**Part 2 of 2 - the sources are synced.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart LR
    subgraph Sources
        GL[GitLab Markdown -<br/>configured projects]
        CF[Confluence pages, rendered HTML -<br/>configured spaces]
    end
    subgraph Ingest["RagIngestionStack"]
        ING[2 exporter Lambdas -<br/>one engine]
        WF[ExportAll + IngestAll -<br/>Step Functions]
        KB2[Knowledge Base on S3 Vectors]
    end
    GL --> ING
    CF --> ING
    WF --> ING
    WF --> KB2
```

**Justification.** GitLab and Confluence flow through the S3 evidence spine, so the corpus can be
replayed. **The API is public:** anyone with the URL can read the approved corpus through answers
and Citations. Backstage is the intended route; only the optional `secret-header` mode enforces it
(ADR-0020, D-95). The substitute controls
are the audit record, the throttle, reserved concurrency and the daily cap, bounded by ADR-0010:
only employee-readable content is indexed.

---

## 7. Current - component and adapter structure

TypeScript ports and adapters on the query side, one Python engine with
adapters on the ingestion side.

**Part 1 of 5 - the request path and the composition root.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TB
    API[API Gateway REST API]
    subgraph Edge["Edge - src/adapters/serving"]
        ENTRY[entry.ts - Lambda handler]
        LH[lambda-handler.ts - proxy secret,<br/>origin, validate, auditRejected]
    end
    CMP[compose.ts - composition root,<br/>the only place that names adapters]
    subgraph Core["Application core - no AWS SDK types"]
        ROUTER[Router - Query pipeline]
        ANS[Answer policy]
        SRV[serving handler -<br/>2 projections]
    end

    API --> ENTRY --> LH --> SRV --> ROUTER
    ENTRY --> CMP
    ROUTER --> ANS
```

**Part 2 of 5 - the composition root wires the adapters.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart LR
    CMP[compose.ts - composition root,<br/>the only place that names adapters]
    subgraph Adapters["Adapters - AWS only here"]
        A2[S3VectorsRetrieval -<br/>RetrieveAndGenerate]
        A0[ConverseGeneration -<br/>generationPath converse, D-100]
        A3[dynamo freshness, exact,<br/>cost, feedback]
        A5[guardrails-grounding -<br/>ApplyGuardrail]
        A6[bedrock-answerability -<br/>optional judge]
        A7[cloudwatch audit log]
        ASEC[secrets/extension-secret.ts -<br/>secret-header mode only]
    end
    CMP -.wires.-> A2 & A0 & A3 & A5 & A6 & A7 & ASEC
```

**Part 3 of 5 - the core calls ports.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart LR
    subgraph Core["Application core - no AWS SDK types"]
        ROUTER[Router - Query pipeline]
        ANS[Answer policy]
        SRV[serving handler - 2 projections]
    end
    subgraph Ports
        GP[AnswerGenerationPort]
        FP[FreshnessGatePort]
        EP[ExactLookupPort]
        CP[CostGuardPort]
        GRP[GroundingPort]
        ABP[AnswerabilityPort]
        AP[AuditLogPort]
        FBP[FeedbackPort]
    end

    ROUTER --> FP & CP & EP & GP
    ROUTER --> ANS --> GRP
    ANS --> ABP
    SRV --> AP & FBP
```

**Part 4 of 5 - ports are met by adapters.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart LR
    subgraph Ports
        GP[AnswerGenerationPort]
        FP[FreshnessGatePort]
        EP[ExactLookupPort]
        CP[CostGuardPort]
        GRP[GroundingPort]
        ABP[AnswerabilityPort]
        AP[AuditLogPort]
        FBP[FeedbackPort]
    end
    subgraph Adapters["Adapters - AWS only here"]
        A2[S3VectorsRetrieval - RetrieveAndGenerate]
        A0[ConverseGeneration - generationPath converse, D-100]
        A3[dynamo freshness, exact, cost, feedback]
        A5[guardrails-grounding - ApplyGuardrail]
        A6[bedrock-answerability - optional judge]
        A7[cloudwatch audit log]
        FAKE[fakes for tests]
    end

    GP --> A2 & A0
    FP --> A3
    EP --> A3
    CP --> A3
    GRP --> A5
    ABP --> A6
    FBP --> A3
    AP --> A7
    GP -.test.-> FAKE
```

**Part 5 of 5 - the ingestion side.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TB
    subgraph Py["ingestion/ - Python"]
        ENG[common/engine.py]
        GLA[gitlab_export/adapter.py]
        CFA[confluence_export/adapter.py]
        LEASE[common/lease.py -<br/>source record]
    end
    ENG --> GLA & CFA
    ENG --> LEASE
```

**Justification.** `AnswerGenerationPort` is the real seam (ADR-0012, D-68): 2 production
adapters (`S3VectorsRetrieval` and `ConverseGeneration`, D-100), and both pass
`src/adapters/bedrock/answer-generation-seam.test.ts`. On the ingestion side, a new source is one adapter with `list_changes` and
`fetch` (D-50).

---

## 8. Current - the sync machines, one source

Design 69 v5.3 ([D-133](decision-log.md#d-133)). The Step Functions states for
one source `n` in the 2 sync machines: ExportAll (`infra/constructs/export-all-construct.ts`, states
built by `exportBranch` in `infra/constructs/sync-steps.ts`) and IngestAll
(`infra/constructs/ingest-all-construct.ts`). ExportAll runs the sources in parallel, IngestAll 1
after the other. Every Lambda state invokes the same exporter Lambda; only the engine writes the
source record (D-70).

ExportAll, with the states of 1 source `n` and the abort and not-started paths:

**Part 1 of 3 - the hold on the source lock.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
    ADD[AddLock-n<br/>acquire export hold, batch plan]
    ACQ{Acquired?-n}
    SKIP1[Skipped-n - no email]
    MAP[ExportBatches-n<br/>inline Map, 1 batch at a time]
    RLF1[ReleaseLockOnFailure-n]
    NF1[NotifyFailure-n]
    FAIL1[Failed-n]

    ADD --> ACQ
    ADD -.refused call,<br/>TooManyRequests.-> SKIP1
    ADD -.other error.-> RLF1
    ACQ -->|held| SKIP1
    ACQ -->|mine| MAP
    ACQ -->|otherwise| RLF1
    RLF1 --> NF1 --> FAIL1
```

**Part 2 of 3 - the batches of 1 source `n`.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
    MAP[ExportBatches-n<br/>inline Map, 1 batch at a time]
    BTO[BatchTimedOut-n<br/>batch result complete false - D-136]
    SUM[Summarise-n]
    OUT{SourceOutcome?-n}
    RM[RemoveLock-n - release]
    DONE1[Done-n - ok or incomplete]
    RLF1[ReleaseLockOnFailure-n]
    NF1[NotifyFailure-n]
    FAIL1[Failed-n]

    MAP --> SUM --> OUT
    OUT -->|ok or incomplete| RM --> DONE1
    OUT -->|failed or otherwise| RLF1
    MAP -.batch timeout.-> BTO -.next batch runs.-> MAP
    MAP -.other batch error.-> RLF1
    SUM -.error.-> RLF1
    RLF1 --> NF1 --> FAIL1
```

**Part 3 of 3 - the abort path and what happens after the branches.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
    DONE1[Done-n - ok or incomplete]
    SKIP1[Skipped-n - no email]
    FAIL1[Failed-n]
    ROA[ReleaseOnAbort-n<br/>1 per source, in turn]
    NEA[NotifyExportsAborted]
    EAFAIL[ExportAllFailed]
    USABLE{AnyExportUsable?<br/>any source ok<br/>or incomplete}
    START([StartIngestAll<br/>same execution name])
    NNS[NotifyIngestNotStarted]
    INS[IngestAllNotStarted]
    EAF{AnyExportFailed?<br/>ExportAll fails<br/>or succeeds}

    DONE1 --> USABLE
    SKIP1 --> USABLE
    FAIL1 --> USABLE
    EA["Exports - 1 Parallel branch per source<br/>(Parts 1 and 2)"] -.error no branch<br/>catch can take.-> ROA --> NEA --> EAFAIL
    USABLE -->|yes| START
    USABLE -->|no| EAF
    START --> EAF
    START -.ExecutionAlreadyExists.-> EAF
    START -.other error<br/>after retries.-> NNS --> INS
```

IngestAll, with the states of 1 source `n`, run 1 source after the other:

**Part 1 of 4 - input check, lock and start.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
    VALID{InputValid?<br/>version 2, 1 entry<br/>per source}
    NIR[NotifyInputRejected]
    IREJ[InputRejected]
    USE{Usable?-n}
    NOTING[NotIngested-n<br/>otherwise: failed<br/>or skipped export]
    ADD2[AddLock-n<br/>acquire ingest hold]
    ACQ2{Acquired?-n}
    SJ[StartIngestionJob-n<br/>ClientToken SHA-256]
    UNEXP[UnexpectedResult-n]
    NF2[NotifyFailure-n]
    SKIP2[Skipped-n - no email]

    VALID -->|no| NIR --> IREJ
    VALID -->|yes| USE
    USE -->|ok or incomplete| ADD2
    USE -->|otherwise| NOTING
    ADD2 --> ACQ2
    ADD2 -.refused call.-> SKIP2
    ADD2 -.other error.-> NF2
    ACQ2 -->|held| SKIP2
    ACQ2 -->|mine| SJ
    ACQ2 -->|default| UNEXP
    UNEXP --> NF2
```

**Part 2 of 4 - the ingestion job and its polling.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
    SJ[StartIngestionJob-n<br/>ClientToken SHA-256]
    JS{JobStarted?-n<br/>JobId present}
    WAIT[WaitIngestion-n - 60 s]
    GET[GetIngestionJob-n]
    DONE{IngestionDone?-n}
    UNEXP[UnexpectedResult-n]

    SJ --> JS
    JS -->|yes| WAIT --> GET --> DONE
    JS -->|no| UNEXP
    DONE -->|in progress| WAIT
```

**Part 3 of 4 - faults while the job starts or runs.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
    SJ[StartIngestionJob-n<br/>ClientToken SHA-256]
    GET[GetIngestionJob-n]
    RLKB[ReleaseLockKbBusy-n]
    SKIP2[Skipped-n - no email]
    HOLD[NotifyHold-n - 1 email,<br/>lock held until it expires - D-134]

    SJ -.KB busy.-> RLKB --> SKIP2
    SJ -.timeout or server error.-> HOLD
    GET -.timeout or server error<br/>after 4 retries.-> HOLD
```

**Part 4 of 4 - the outcome of the job and the end of the run.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
    DONE{IngestionDone?-n}
    EC{ExportWasComplete?-n}
    COMMIT[CommitSource-n<br/>watermark + lock delete]
    PUB[PublishWatermark-n - heartbeat]
    REL[ReleaseLock-n]
    JF[JobFailed-n]
    NF2[NotifyFailure-n]
    RLF2[ReleaseLockOnFailure-n]
    ANYF{AnyFailed?<br/>after the last source}

    DONE -->|COMPLETE,<br/>zero failed documents| EC
    DONE -->|FAILED, STOPPED, failed<br/>documents or no status| JF --> NF2 --> RLF2
    EC -->|yes| COMMIT --> PUB
    EC -->|no| REL
    PUB --> ANYF
    REL --> ANYF
    ANYF -->|a source failed| IFAIL[IngestAllFailed]
    ANYF -->|none| ISUCC[IngestAllSucceeded]
```

**Justification.** The watermark heartbeat feeds `SourceFreshnessAlarm-n`, which fires on its
silence. That one alarm covers a failed, timed-out, aborted, incomplete or repeatedly skipped run and
a schedule that never fired. Separate alarms watch each machine's failed, timed-out and aborted
executions and the schedule DLQ. A failed source never stops the other one (D-98). StartIngestAll
runs only when at least 1 export is usable; a held lock or a busy Knowledge Base is a skip, not a
failure (design 69 D27). ExportAll does not wait for IngestAll. A timeout or a server error on
StartIngestionJob or GetIngestionJob does not prove that the job stopped. So IngestAll sends 1 email
and keeps the lock until it expires (D-134). GetIngestionJob has a 30 s timeout and retries 4 times first.
A batch that times out goes to `BatchTimedOut-n`: the later batches run and the source ends incomplete, with no watermark (D-136).
In ExportAll, an error that no branch catch can take goes to `ReleaseOnAbort-n`, then `NotifyExportsAborted`, then `ExportAllFailed`. A failed start of IngestAll sends `NotifyIngestNotStarted` and ends in `IngestAllNotStarted`. An `ExecutionAlreadyExists` error on that start goes straight to `AnyExportFailed?`.
In IngestAll, `InputValid?` rejects a bad input with `NotifyInputRejected` and `InputRejected`.

---

## 9. Current - the answer generation seam

What each adapter behind `AnswerGenerationPort` does. Each returns the
same Draft, so the Router and the Answer policy do not change when the adapter changes.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TB
    Q[Query]
    subgraph Now["S3VectorsRetrieval - default"]
        RAG[RetrieveAndGenerate<br/>top k 12 · deprecated filtered<br/>temperature + max tokens from context<br/>input-output guardrail in-call - D-99]
    end
    subgraph Next["ConverseGeneration - generationPath converse, D-100"]
        RET[Retrieve via<br/>knowledge-base-retrieval.ts]
        RR[optional Rerank eu-central-1<br/>only with rerankerModelArn]
        CNV[Converse<br/>citation markers 1 to k]
        RET --> RR --> CNV
    end
    D[Draft<br/>text · Evidence · retrieval trace]
    POL[Answer policy]

    Q -->|default| RAG --> D
    Q -->|converse| RET
    CNV --> D
    D --> POL
```

**Justification.** RetrieveAndGenerate returns cited references only, without scores. The
Converse path traces every retrieved result with its score and a `cited` flag (D-68, D-76, D-100).
Its prompt numbers the passages, and the answer cites them as markers. An unknown marker, or no
marker at all, gives an empty Draft, so the Answer policy refuses. Rerank runs in eu-central-1,
the only EU Region that has it. Grounding is checked once, in the Answer policy, never in-call
(D-49). The in-call guardrail on RetrieveAndGenerate does no grounding (D-99).

---

## 10. Current - cost control

Every question that passes the freshness gate takes one unit of the
org-wide daily cap (D-53). There is no cheap lane.

**Part 1 of 2 - the daily cap.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TB
    Q[Question] --> GATE[Cost guard: strong read of the kill switch<br/>then 1 conditional counter update]
    KS[(Kill-switch item: engaged)] -.strongly consistent GetItem.-> GATE
    GATE -->|over cap or kill switch| BLOCK[429 - no lookup, no model call]
    GATE -->|under cap| GEN[Exact lookup, generate, Answer policy]
    BLOCK -.CapReached alarm<br/>when over cap.-> OPS[OpsAlerts]
```

**Part 2 of 2 - the monthly budget and the kill switch.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TB
    KS[(Kill-switch item: engaged)]
    PROF[application inference profile<br/>CDK copy of modelArn,<br/>tagged project=rag-system] -.model spend.-> BUD
    BUD[Budgets monthly - user:project rag-system filter<br/>100 percent trips the breaker] --> SNS[SNS] --> CB[Circuit-breaker Lambda]
    BUD -.50 percent, 80 percent,<br/>forecast 100 percent.-> OPS
    DAY[Budgets daily and<br/>anomaly monitor - alert only] -.-> OPS
    CB -.BreakerUnrecognised and<br/>CircuitBreakerErrorsAlarm.-> OPS
    CB -.sets engaged=true.-> KS
    KS -.KillSwitchEngaged alarm.-> OPS[OpsAlerts]
```

**Justification.** **Org-wide cap only - no per-team breakdown (ADR-0005).** The kill switch is a
DynamoDB item read with a strongly consistent `GetItem` before the conditional counter update. The
cap stays exact; the gap between the read and the update is 1 round trip (ADR-0007 amendment 2026-11-25, D-138). Model spend reaches the tag-scoped budget
because each model is called through an application inference profile that CDK creates,
tagged `project=rag-system` (D-56, D-107, ADR-0018). The monthly budget trips the kill switch; the daily budget
and the anomaly monitor only alert (D-84). `CapReachedAlarm` pages on the first over-cap
question (D-94); `BreakerUnrecognisedAlarm` pages when the breaker gets a message it cannot read (D-97);
`CircuitBreakerErrorsAlarm` pages when the breaker Lambda itself errors. The monthly budget also notifies
OpsAlerts at 50 % and 80 % of actual spend and at 100 % of forecast spend
(`infra/constructs/cost-control-construct.ts`). Only the 100 % actual notice trips the kill switch.

---

## 11. Current - provisioning and deploy-time checks

What CDK builds natively, and where the EU residency rule is checked (D-45, D-56, D-67).
The KB and the other resources are native. The 1 exception is opt-in: context `invocationLogging=on`
adds 1 `AwsCustomResource` that sets Bedrock model invocation logging, because CloudFormation has no
resource type for it (`infra/constructs/invocation-logging-construct.ts`, D-153). The legacy custom
resources are gone (D-109).

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
    CTX[CDK context: modelArn, answerabilityModelArn,<br/>apiProtection none or secret-header,<br/>indexWarnAfterHours, generationPath,<br/>rerankerModelArn, guardrailTier,<br/>embeddingModelArn] --> SYN{cdk synth}
    ENVC[contracts/query-lambda-env.contract.json<br/>every QueryFn env var - D-104] --> SYN
    SYN -->|assertEuModelArn -<br/>eu. only| STACKS[2 stacks: RagIngestionStack,<br/>RagRetrievalStack]
    SYN -->|unknown apiProtection,<br/>generationPath or guardrailTier,<br/>env var not in the contract| STOP[synth fails]
    STACKS --> NATIVE[S3 Vectors KB, Lambda, API GW, DynamoDB,<br/>Step Functions, Guardrail - native CDK]
    PRE[deploy-dev.sh --preflight /<br/>pnpm run deploy:review] --> RES{check_model_residency<br/>GetInferenceProfile destinations}
    RES -->|all in<br/>ALLOWED_MODEL_REGIONS| DEP[deploy]
    RES -->|any other Region| REF[refuse]
```

**Justification.** CloudFormation now supports a Managed Knowledge Base natively (`Type: MANAGED`,
ADR-0011 amendment), so new managed-KB work uses the native type, not a new custom resource. An
application inference profile has a random ID, so the `eu.` prefix rule cannot see where it
routes: the deploy tooling resolves it and refuses a destination outside the EU set. The query
Lambda's environment comes only from the env contract file: synth fails on a variable it does not
list, and the Lambda fails at cold start when a required one is missing (D-104). The embedding
model is context `embeddingModelArn` (default Titan Text Embeddings V2). Changing it replaces the
Knowledge Base and needs a full re-ingest (D-22, D-104).

---

## 12. Planned - tickets that will change these diagrams

Not built. Each box names the diagram it will change.

**Part 1 of 3 - the path to the verified dev deploy (00f).**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart LR
    T21[21 - retrieval accuracy: query rewriting and reranking on evidence<br/>live A/B of the 2 paths - diagram 9]
    T13[13 - golden set and bars]
    T00F[00f - verified dev deploy in a new account]
    T14[14 - model choice by measurement]
    T39[39 - exact-ID metadata filter]
    T42[42 - answerability judge on evidence - diagram 4]
    T56[56 - review medium and low backlog]
    T73[73 - AgentCore Evaluations, step 3 calibration]
    T13 --> T14
    T13 --> T21 --> T00F
    T13 --> T42
    T13 --> T73
    T14 --> T00F
    T39 --> T00F
    T42 --> T00F
    T56 --> T00F
```

**Part 2 of 3 - the path to production go-live (34).**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart LR
    T13[13 - golden set and bars]
    T14[14 - model choice by measurement]
    T02[02 - verify tagged model spend]
    T34[34 - production go-live]
    T02 --> T34
    T13 --> T34
    T14 --> T34
```

**Part 3 of 3 - tickets with no blocker, and the one that waits for the owner.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart LR
    T68[68 - tighten the query role and the output filters - diagram 4]
    T75[75 - cost of each request in the audit record - diagram 5]
    T76[76 - own MCP server, later - diagram 6]
    T77[77 - Backstage to API auth with Entra ID, research - diagram 5]
    OWN[owner details of the Backstage auth setup]
    OWN --> T77
```

**Justification.** Blockers come from each ticket's `Blocked by` line in
`.scratch/architecture-review-2026-11/issues/` (read 2026-11-25). Tickets 68, 75 and 76 have no blocker.
Ticket 77 waits for the owner's details, not for a ticket. Ticket 73 waits for ticket 13 in its step 3 only.

---

## 13. Current - the stack set

What `cdk synth` produces now: a plain `cdk synth` or `--all` builds the 2 stacks only.

```mermaid
flowchart LR
    NOW[Now: 2 stacks<br/>RagIngestionStack · RagRetrievalStack]
    FLAGS[+ RagDocsStack with docsStack=true]
    NOW -.context flag.-> FLAGS
```

**Justification.** Accuracy is still the launch gate. The harness through `/query` is built
(D-83); the owner-reviewed golden set and bars (ticket 13) gate the org-wide rollout.
