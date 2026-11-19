# RAG System - Architecture Diagrams & Data Flows

> Visual companion to `01_architecture.md`. Every diagram on this page shows the system **as of
> 2026-11-18, D-80** (refreshed by D-81, then for D-90 to D-97: the Backstage backend plugin, the
> `secret-header` mode, per-scope checkpoints and the new alarms, then for D-98 to D-105): the ADR-0017 **S3 Vectors engine**, split into
> `RagIngestionStack` and `RagRetrievalStack`. The legacy `RagStack` (Managed KB) was deleted on
> 2026-11-18 (D-109). Planned work is labelled planned. These diagrams describe repository architecture. The 2 target stacks also run in the dev
> account (last redeployed 2026-11-18). The
> code-grounded sequence diagrams are in [`system/diagrams.md`](system/diagrams.md).

---

## Status legend

| Label | Meaning |
|---|---|
| **Current** | Built in this repository on 2026-11-18. Locally verified only until destination acceptance is recorded. |
| **Planned** | A ticket in `.scratch/architecture-review-2026-11/issues/` that is not built yet. |

---

## 1. Current - four-plane architecture at a glance

*As of 2026-11-18, D-80.* A plane is a major part of the system with one job.

- **Plane 1 - Source sync:** read only what changed in approved GitLab Markdown and Confluence page text (D-77).
- **Plane 2 - Processing and indexing:** one shared engine writes S3 evidence, sidecars, exact identifiers and Tombstones, then the Knowledge Base on S3 Vectors indexes it (D-50).
- **Plane 3 - Query pipeline:** freshness gate, cost guard, exact lookup, generate, Answer policy, one outcome (D-69).
- **Plane 4 - Serving:** the public `/query` API, reached through the Backstage backend plugin `@internal/plugin-rag-backend` (the local chat SPA and the console are dev only, ticket 20); every response carries `index` (D-75). The optional `apiProtection` mode `secret-header` admits only callers with the proxy secret (ADR-0020, D-95).

Key terms:
- **Metadata** means facts about a document, such as source URL, modified date and deprecation status.
- **Embedding** means a numeric representation of text used for semantic search.
- **Tombstone** means the delete of a removed document's object, sidecar and exact rows, so it is never cited again.
- **Source record** means the lease and the Source Watermark of one source on the control table (D-70).

```mermaid
flowchart LR
    subgraph P1["1 · Source sync"]
        SRC[GitLab Markdown · Confluence page text<br/>changed documents only]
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

*As of 2026-11-18, D-80.* What each adapter asks its source in one run (D-77). An unchanged
project costs 2 GitLab calls and fetches nothing.

```mermaid
sequenceDiagram
    participant ENG as Engine - list_changes
    participant GA as GitLab adapter
    participant GL as GitLab REST v4
    participant CA as Confluence adapter
    participant CF as Confluence REST v2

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
    ENG->>CA: list_changes with stored page versions
    loop each configured space
        CA->>CF: GET pages - no bodies, follow the cursor
        CA->>CF: GET space content labels - 1 call
        opt the deprecated label is in use in the space
            CA->>CF: GET pages with the deprecated label - 1 more call
        end
        CA-->>ENG: pages whose version, parent, title or deprecated label changed
    end
    Note over GA,CA: a project or space that cannot be listed is stale - its keys stay, nothing is Tombstoned
```

**Justification.** The sources report what changed, so a run no longer downloads every document
to hash it. The per-document SHA is still the write gate (invariant I1). A `deprecated` label
added to a Confluence page does not change its version. So the adapter also lists the labelled
pages of each space, and fetches every page whose label was added or removed (D-101).

---

## 3. Current - Plane 2, processing and indexing

*As of 2026-11-18, D-80.* One run of the shared engine, `ingestion/common/engine.py` (D-50,
D-61, D-74). Attachment capture and BDA are deleted (D-71). Since design 69 (D-133) 1 call exports 1
batch of scopes (projects or spaces) and saves the sync state every 200 documents; no clock decides
anything (the D-96 time budget is gone).

```mermaid
flowchart TB
    REF[Changed document from the adapter]
    FETCH{fetch}
    UNREAD[Unread - object kept,<br/>run incomplete, watermark withheld]
    QUAR[Quarantine - object kept,<br/>RAG_INGEST_QUARANTINE alarm]
    DEP[Stored older version: sidecar set deprecated true,<br/>exact rows deleted - D-101]
    TEXT[Markdown text + front matter]
    GATE{Body or sidecar SHA changed?}
    SKIP[Skip - no write, no re-embed]
    PUT[(S3 body + .metadata.json sidecar)]
    EXACT[(DynamoDB exact rows)]
    TOMB[Tombstone removed documents]
    CAPCHK{Sidecar within 921 bytes and 30 keys?}
    STATE[(Sync state - saved after each scope, only if bytes changed)]
    SUM[Run summary - exportComplete, incompleteReason, quarantined, stale]
    SF[Step Functions - StartIngestionJob, poll]
    KBB[(Knowledge Base on S3 Vectors)]
    COMMIT[CommitSource - source item with partial flag]

    REF --> FETCH
    FETCH -->|transient failure after retries| UNREAD
    FETCH -->|not UTF-8 or over 1 MiB| QUAR
    FETCH -->|readable| TEXT --> GATE
    GATE -->|no| SKIP
    GATE -->|yes| CAPCHK
    CAPCHK -->|yes| PUT
    CAPCHK -->|no - KB metadata cap| QUAR
    QUAR -->|a version is already stored| DEP
    TEXT -->|declared identifiers| EXACT
    TOMB --> PUT
    PUT --> STATE --> SUM --> SF --> KBB
    SF -->|COMPLETE, zero failures, export complete| COMMIT
```

**Justification.** Freshness, deprecation and citation quality depend on the metadata created
here. A quarantined document does not make the run incomplete; an unread one does. `partial` on
the Source Watermark is true while documents are quarantined or a scope is stale. When a document
that is already indexed enters quarantine, its old version stays in S3 but is marked `deprecated`.
The retrieval filter then drops it, so `/query` cannot cite a version its owner has replaced (D-101).

---

## 4. Current - Plane 3, the Query pipeline

*As of 2026-11-18, D-80.* `Router.run` in `src/modules/router/router.ts` (D-53, D-69). One lane
for every question. Each step stops the request with a typed error or hands on to the next.

```mermaid
flowchart TB
    Q[Question]
    CLASS[classify once - tier and identifiers]
    FRESH{Freshness gate}
    PAUSE[503 freshness/paused]
    COST{Cost guard - one unit per question}
    CAP[429 cost/over-cap or cost/kill-switch]
    EXACT[Exact lookup - only with identifiers]
    FAULT[Lookup fault - no related links,<br/>lookupFault in the audit record - D-98]
    GP{generationPath}
    RAG[RetrieveAndGenerate - default<br/>input-output guardrail in-call - D-99]
    CNV[Converse path - D-100<br/>Retrieve, optional Rerank eu-central-1, Converse]
    GEN[Draft - text, Evidence, retrieval trace]
    AP[Answer policy - the single grounding check, ApplyGuardrail<br/>+ optional answerability judge]
    REL[Uncited exact hits become related links]
    OUT[One QueryOutcome<br/>tier · result · index · related · retrievalTrace · lookupFault]

    Q --> CLASS --> FRESH
    FRESH -->|operator pause| PAUSE
    FRESH -->|available, index updatedAt · stale · partial| COST
    COST -->|blocked| CAP
    COST -->|allowed| EXACT
    EXACT -->|matches or none| GP
    EXACT -->|fault - fails soft| FAULT --> GP
    GP -->|retrieve-and-generate| RAG --> GEN
    GP -->|converse| CNV --> GEN
    GEN --> AP --> REL --> OUT
    PAUSE --> OUT
    CAP --> OUT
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
  usernames (D-125, not deployed as of 2026-11-19). The grounding check runs once, after
  generation, in the Answer policy (D-49).
- **Converse (D-100).** An experiment, off by default. It has no input-output guardrail.

---

## 5. Current - Plane 4, serving

*As of 2026-11-18, D-80.* One outcome, two projections (`src/modules/serving/handler.ts`), and
one view-model for both frontends (D-60, D-78).

```mermaid
flowchart LR
    U[Employee]
    UI[Backstage plugin - or chat SPA in dev]
    BE[plugin-rag-backend<br/>sign-in · hashed x-rag-user · optional proxy secret · x-rag-session-id]
    API[API Gateway REST /query<br/>public · apiProtection none or secret-header]
    L[QueryFn - handleQuery]
    PIPE[Query pipeline]
    AUD[toAuditRecord<br/>retrievalTrace · latencyMs · citedUris · sessionHash]
    LOG[(CloudWatch audit log)]
    RESP[toResponse<br/>answer · citations · related · index · sessionId]
    VM[rag-chat-core toAnswerView<br/>index age + stale or partial warning]

    U --> UI --> BE --> API --> L --> PIPE
    PIPE -->|QueryOutcome| AUD --> LOG
    AUD -->|written - else 502, fail closed| RESP
    RESP --> API --> BE --> UI
    UI --> VM --> U
```

**Justification.** The audit record is written before the response leaves, so an answered request
fails closed on audit (ADR-0019). The retrieval trace goes to the audit record only, never to the
response (D-76). Both frontends draw the same view-model.

---

## 6. Current - system context

*As of 2026-11-18, D-80.* No SSO, no IP allowlist, no resource policy (ADR-0019, D-48).

```mermaid
flowchart TB
    C[Colleague - org-wide]
    PUB{{REST API public - apiProtection none or secret-header, ADR-0019, ADR-0020}}
    BS[Backstage backend plugin]
    subgraph Sources
        GL[GitLab Markdown - configured projects]
        CF[Confluence page text - configured spaces]
    end
    subgraph Ingest["RagIngestionStack"]
        ING[2 exporter Lambdas - one engine]
        WF[Sync workflow - Step Functions]
        KB2[Knowledge Base on S3 Vectors]
    end
    subgraph Retrieve["RagRetrievalStack"]
        SERVE[Query pipeline + audit log + observability]
    end
    GL --> ING
    CF --> ING
    WF --> ING
    WF --> KB2
    C -->|question| BS --> PUB --> SERVE
    SERVE --> KB2
```

**Justification.** GitLab and Confluence flow through the S3 evidence spine, so the corpus can be
replayed. **The API is public:** anyone with the URL can read the approved corpus through answers
and Citations. Backstage is the intended route; only the optional `secret-header` mode enforces it
(ADR-0020, D-95). The substitute controls
are the audit record, the throttle, reserved concurrency and the daily cap, bounded by ADR-0010:
only employee-readable content is indexed.

---

## 7. Current - component and adapter structure

*As of 2026-11-18, D-80.* TypeScript ports and adapters on the query side, one Python engine with
adapters on the ingestion side.

```mermaid
flowchart LR
    API[API Gateway REST API]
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
        AP[AuditLogPort]
    end
    subgraph Adapters["Adapters - AWS only here"]
        A2[S3VectorsRetrieval - RetrieveAndGenerate]
        A0[ConverseGeneration - generationPath converse, D-100]
        A3[dynamo freshness, exact, cost]
        A5[guardrails-grounding - ApplyGuardrail]
        A7[cloudwatch audit log]
        FAKE[fakes for tests]
    end
    subgraph Py["ingestion/ - Python"]
        ENG[common/engine.py]
        GLA[gitlab_export/adapter.py]
        CFA[confluence_export/adapter.py]
        LEASE[common/lease.py - source record]
    end

    API --> SRV --> ROUTER
    ROUTER --> FP & CP & EP & GP
    ROUTER --> ANS --> GRP
    SRV --> AP
    GP --> A2 & A0
    FP --> A3
    EP --> A3
    CP --> A3
    GRP --> A5
    AP --> A7
    GP -.test.-> FAKE
    ENG --> GLA & CFA
    ENG --> LEASE
```

**Justification.** `AnswerGenerationPort` is the real seam (ADR-0012, D-68): three production
adapters (`ConverseGeneration` since D-100, in `src/adapters/bedrock/converse-generation.ts`), and all of them pass
`src/adapters/bedrock/answer-generation-seam.test.ts`. `RetrievalPort` and `LiveDataPort` are
gone (D-68, D-47). On the ingestion side, a new source is one adapter with `list_changes` and
`fetch` (D-50).

---

## 8. Current - the sync machines, one source

*As of 2026-11-19, design 69 v5.3 ([D-133](decision-log.md#d-133)).* The Step Functions states for
one source `n` in the 2 sync machines: ExportAll (`infra/constructs/export-all-construct.ts`, states
built by `exportBranch` in `infra/constructs/sync-steps.ts`) and IngestAll
(`infra/constructs/ingest-all-construct.ts`). ExportAll runs the sources in parallel, IngestAll 1
after the other. Every Lambda state invokes the same exporter Lambda; only the engine writes the
source record (D-70).

```mermaid
flowchart TD
    subgraph EA["ExportAll - 1 Parallel branch per source"]
        ADD[AddLock-n<br/>acquire export hold, batch plan]
        ACQ{Acquired?-n}
        SKIP1[Skipped-n - no email]
        MAP[ExportBatches-n<br/>inline Map, 1 batch at a time]
        SUM[Summarise-n]
        OUT{SourceOutcome?-n}
        RM[RemoveLock-n - release]
        DONE1[Done-n - ok or incomplete]
        RLF1[ReleaseLockOnFailure-n]
        NF1[NotifyFailure-n]
        FAIL1[Failed-n]
    end
    START([StartIngestAll<br/>same execution name])
    subgraph IA["IngestAll - 1 source at a time"]
        USE{Usable?-n}
        ADD2[AddLock-n<br/>acquire ingest hold]
        SJ[StartIngestionJob-n<br/>ClientToken SHA-256]
        WAIT[WaitIngestion-n - 60 s]
        GET[GetIngestionJob-n]
        DONE{IngestionDone?-n}
        EC{ExportWasComplete?-n}
        COMMIT[CommitSource-n<br/>watermark + lock delete]
        PUB[PublishWatermark-n - heartbeat]
        REL[ReleaseLock-n]
        NF2[NotifyFailure-n]
        RLF2[ReleaseLockOnFailure-n]
        SKIP2[Skipped-n - no email]
    end

    ADD --> ACQ
    ACQ -->|held| SKIP1
    ACQ -->|mine| MAP --> SUM --> OUT
    OUT -->|ok or incomplete| RM --> DONE1
    OUT -->|failed| RLF1
    MAP -.batch fails.-> RLF1 --> NF1 --> FAIL1
    DONE1 --> START
    SKIP1 --> START
    FAIL1 --> START
    START --> USE
    USE -->|ok or incomplete| ADD2
    ADD2 -->|held| SKIP2
    ADD2 -->|mine| SJ --> WAIT --> GET --> DONE
    SJ -.KB busy.-> SKIP2
    DONE -->|in progress| WAIT
    DONE -->|COMPLETE, zero failed documents| EC
    DONE -->|FAILED, STOPPED or failed documents| NF2 --> RLF2
    EC -->|yes| COMMIT --> PUB
    EC -->|no| REL
```

**Justification.** The watermark heartbeat feeds `SourceFreshnessAlarm-n`, which fires on its
silence. That one alarm covers a failed, timed-out, aborted, incomplete or repeatedly skipped run and
a schedule that never fired. Separate alarms watch each machine's failed, timed-out and aborted
executions and the schedule DLQ. A failed source never stops the other one (D-98). StartIngestAll
runs only when at least 1 export is usable; a held lock or a busy Knowledge Base is a skip, not a
failure (design 69 D27).

---

## 9. Deleted - the `RagStack` query path

*Deleted on 2026-11-18, D-109.* This section had a sequence diagram of the legacy `RagStack` query
path. The stack was deleted, so the diagram was removed. The section number stays, so links to
sections 10 to 14 keep working. The old design ran the same Router with the Managed KB adapter
(`BedrockRetrieval`). That adapter was removed from the code on 2026-11-19 (D-127). Its history
is in [D-80](decision-log.md), [D-109](decision-log.md) and [D-127](decision-log.md).

---

## 10. Current - the answer generation seam

*As of 2026-11-18, D-80.* What each adapter behind `AnswerGenerationPort` does. Each returns the
same Draft, so the Router and the Answer policy do not change when the adapter changes.

```mermaid
flowchart LR
    Q[Query]
    subgraph Now["S3VectorsRetrieval - default"]
        RAG[RetrieveAndGenerate<br/>top k 12 · deprecated filtered<br/>temperature + max tokens from context<br/>input-output guardrail in-call - D-99]
    end
    subgraph Next["ConverseGeneration - generationPath converse, D-100"]
        RET[Retrieve via knowledge-base-retrieval.ts]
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

## 11. Current - cost control

*As of 2026-11-18, D-80.* Every question that passes the freshness gate takes one unit of the
org-wide daily cap (D-53). There is no cheap lane.

```mermaid
flowchart TB
    Q[Question] --> GATE[Cost guard: one TransactWrite<br/>kill-switch check + idempotency + counter]
    KS[(Kill-switch item: engaged)] -.checked in the same transaction.-> GATE
    GATE -->|over cap or kill switch| BLOCK[429 - no lookup, no model call]
    GATE -->|under cap| GEN[Exact lookup, generate, Answer policy]
    PROF[application inference profile<br/>CDK copy of modelArn, tagged project=rag-system] -.model spend.-> BUD
    BUD[Budgets monthly - 100 percent - user:project rag-system filter] --> SNS[SNS] --> CB[Circuit-breaker Lambda]
    DAY[Budgets daily and anomaly monitor - alert only] -.-> OPS
    CB -.BreakerUnrecognised alarm.-> OPS
    CB -.sets engaged=true.-> KS
    KS -.KillSwitchEngaged alarm.-> OPS[OpsAlerts]
    BLOCK -.CapReached alarm when over cap.-> OPS
```

**Justification.** **Org-wide cap only - no per-team breakdown (ADR-0005).** The kill switch is a
DynamoDB item checked in the same atomic transaction as the counter increment, so "switch off
AND under cap THEN increment" is race-free (ADR-0007). Model spend reaches the tag-scoped budget
because each model is called through an application inference profile that CDK creates,
tagged `project=rag-system` (D-56, D-107, ADR-0018). The monthly budget trips the kill switch; the daily budget
and the anomaly monitor only alert (D-84). `CapReachedAlarm` pages on the first over-cap
question (D-94); `BreakerUnrecognisedAlarm` pages when the breaker gets a message it cannot read (D-97).

---

## 12. Current - provisioning and deploy-time checks

*As of 2026-11-18, D-80.* What CDK builds natively (no custom resource is left, D-109), and where the
EU residency rule is checked (D-45, D-56, D-67).

```mermaid
flowchart TD
    CTX[CDK context: modelArn, answerabilityModelArn,<br/>apiProtection none or secret-header, indexWarnAfterHours,<br/>generationPath, rerankerModelArn, guardrailTier, embeddingModelArn] --> SYN{cdk synth}
    ENVC[contracts/query-lambda-env.contract.json<br/>every QueryFn env var - D-104] --> SYN
    SYN -->|assertEuModelArn - eu. only| STACKS[2 stacks: RagIngestionStack,<br/>RagRetrievalStack]
    SYN -->|unknown apiProtection, generationPath or guardrailTier,<br/>env var not in the contract| STOP[synth fails]
    STACKS --> NATIVE[S3 Vectors KB, Lambda, API GW, DynamoDB,<br/>Step Functions, Guardrail - native CDK]
    PRE[deploy-dev.sh --preflight / pnpm run deploy:review] --> RES{check_model_residency<br/>GetInferenceProfile destinations}
    RES -->|all in ALLOWED_MODEL_REGIONS| DEP[deploy]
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

## 13. Planned - tickets that will change these diagrams

*As of 2026-11-18, D-80.* Not built. Each box names the diagram it will change.

```mermaid
flowchart TB
    T15[15 - guardrailTier + in-call guardrail - done, D-99]
    T16[16 - Converse adapter - done, D-100]
    T21[21 - query rewriting and reranking decision<br/>live A/B of the 2 paths - diagram 10]
    T24[24 - no legacy defaults - done]
    T25[25 - delete RagStack - done, D-109<br/>removed the diagram 9 body and the legacy box in 6]
    T00F[00f - first dev deploy in the new account]
    T34[34 - production go-live]
    T15 --> T16 --> T21
    T24 --> T25
    T15 --> T34
    T16 --> T00F
```

**Justification.** Blockers come from each ticket's `Blocked by` line. Ticket 25 is done
(D-109); the engine-switch removal (ticket 61) followed on 2026-11-19 (D-127).

---

## 14. Current and next - the stack set across cutover

*As of 2026-11-18, D-105.* What `cdk synth` produces now. Since D-109 the
legacy `RagStack` and its flag are deleted: a plain `cdk synth` or `--all` builds the 2 target stacks only.

```mermaid
flowchart LR
    NOW[Now: 2 stacks<br/>RagIngestionStack · RagRetrievalStack]
    FLAGS[+ RagDocsStack with docsStack=true]
    NOW -.context flag.-> FLAGS
```

**Justification.** Accuracy is still the launch gate. The harness through `/query` is built (ticket
12, D-83); the owner-reviewed golden set and bars (ticket 13) gate the org-wide rollout, not the
cutover alone.
