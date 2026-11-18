# System Diagrams

Six views of the same system, each drawn from the code cited in
[`architecture.md`](architecture.md). They show the system **as of 2026-11-18, D-80** (refreshed
by D-81, then for the backend plugin, `secret-header`, the new alarms and per-scope checkpoints, D-90 to D-97): the ADR-0017 target engine, `RagIngestionStack` plus `RagRetrievalStack`. The legacy
single `RagStack` still synthesizes until ticket 25 deletes it; it appears only where a diagram
needs it, and it is always labelled legacy.

> **Status boundary:** these are the current CDK and runtime design, not proof of deployed
> resources. Sources are GitLab Markdown and Confluence page text only: the Jira tier (D-47) and
> attachment capture with BDA (D-71) are deleted.

> These diagrams are checked by `pnpm run lint:mermaid` (`scripts/lint-mermaid.mjs`), which fails the
> build on a semicolon inside a fenced mermaid block — Mermaid reads `;` as a statement separator and
> one stray semicolon silently blanks that diagram *and* every diagram after it.
>
> **Generation model.** The model is configuration, not code (D-45). `modelArn` and the optional
> `answerabilityModelArn` are CDK context, normally an application inference profile tagged
> `project=rag-system` (D-56). `assertEuModelArn` refuses a non-`eu.` profile at synth, and the
> deploy tooling resolves every profile and refuses a destination Region outside
> `ALLOWED_MODEL_REGIONS` (`infra/model-residency.ts`). No diagram names a model ID.

---

## 1. Context

*As of 2026-11-18, D-80.* Who and what the system talks to. The only inbound path is the public
`/query` and `/feedback` API: no IP allowlist, no resource policy, no authentication
(ADR-0019, `apiProtection` mode `none`, the default, D-63). The optional mode `secret-header`
(ADR-0020, D-95) admits only callers that send the `x-rag-proxy-secret` header, in practice the
Backstage backend plugin. Backstage is the intended route; it is enforced only in `secret-header` mode.

```mermaid
graph TD
    subgraph people["People"]
        EMP["Employee - Backstage, or chat SPA and console in dev only"]
        OPS["Platform owner and on-call"]
    end

    subgraph rag["RAG System - this repository"]
        API["/query and /feedback REST API - public, apiProtection none or secret-header"]
        ING["Scheduled sync - one engine, 2 adapters"]
    end

    subgraph sources["Content sources - read only, allowlisted"]
        GL["GitLab - Markdown in allowlisted projects"]
        CF["Confluence - page text in allowlisted spaces"]
    end

    subgraph aws["Managed AWS services - eu-west-1"]
        BR["Amazon Bedrock - Knowledge Base, Titan V2 embeddings, Guardrail, eu. model profile"]
        S3V["Amazon S3 Vectors - the vector index"]
        CW["CloudWatch - audit log, metrics, dashboard, alarms"]
        BUD["AWS Budgets - monthly budget trips, daily alerts, tag-scoped"]
    end

    subgraph bs["Backstage host"]
        BSB["plugin-rag-backend - sign-in, hashed x-rag-user, optional proxy secret"]
    end

    EMP -->|"question, gets a cited answer or a Refusal, plus index age"| BSB
    EMP -->|"up or down verdict"| BSB
    BSB -->|"POST /query and /feedback"| API
    EMP -.->|"dev only - SPA and console, mode none"| API
    API -->|"RetrieveAndGenerate, ApplyGuardrail"| BR
    BR -->|"vector search"| S3V
    API -->|"one audit record per request, with retrieval trace"| CW

    GL -->|"changed files only - HEAD SHA and compare"| ING
    CF -->|"changed pages only - page versions"| ING
    ING -->|"writes evidence, starts ingestion job"| BR

    BUD -->|"budget breached - kill switch"| API
    OPS -->|"deploys and tunes"| rag
    CW -->|"alarms via SNS OpsAlerts"| OPS
```

---

## 2. Components and dependency edges

*As of 2026-11-18, D-80.* The hexagonal shape of `src/`. Read the arrows as "depends on".
**`modules/` points only at `ports/`, and only `adapters/` touch AWS**; `compose.ts` is the one
place that names adapters. `AnswerGenerationPort` is the one real seam (D-68): its adapters
return a Draft (text, Evidence, retrieval trace). The Converse adapter is planned (ticket 16).

```mermaid
graph LR
    subgraph edge["Edge - src/adapters/serving"]
        ENTRY["entry.ts - Lambda handler"]
        LH["lambda-handler.ts - proxy secret, origin, validate, auditRejected"]
    end

    subgraph compose["Composition root"]
        CMP["compose.ts - createProductionApp"]
    end

    subgraph modules["Application - src/modules, no AWS"]
        SRV["serving/handler.ts - toResponse, toAuditRecord"]
        RTR["router/router.ts - Query pipeline, QueryOutcome"]
        CLS["router/classifier.ts - identifiers"]
        POL["answering/answer-policy.ts - finalise"]
    end

    subgraph ports["Ports - src/modules/ports, no AWS"]
        PR["AnswerGenerationPort - generate returns Draft"]
        PFG["FreshnessGatePort"]
        PC["CostGuardPort"]
        PE["ExactLookupPort"]
        PG["GroundingPort"]
        PA["AnswerabilityPort"]
        PAU["AuditLogPort"]
        PF["FeedbackPort"]
    end

    subgraph adapters["Adapters - src/adapters, AWS confined here"]
        A1["bedrock/s3-vectors-retrieval.ts - RetrieveAndGenerate"]
        A2["bedrock/bedrock-retrieval.ts - legacy, ticket 25 deletes"]
        A0["Converse adapter - planned, ticket 16"]
        AFG["dynamo/dynamo-freshness-gate.ts"]
        A4["dynamo/dynamo-cost-guard.ts"]
        A3["dynamo/dynamo-exact-lookup.ts"]
        A5["bedrock/guardrails-grounding.ts - ApplyGuardrail"]
        A6["bedrock/bedrock-answerability.ts"]
        A8["cloudwatch/cloudwatch-audit-log.ts"]
        A9["dynamo/dynamo-feedback.ts"]
        ASEC["secrets/extension-secret.ts - secret-header mode only"]
        AF["fake/ - test doubles"]
    end

    CORE["core/ - Result, entities, errors"]

    ENTRY --> CMP
    ENTRY --> LH
    LH --> SRV
    LH --> PF
    CMP --> RTR
    CMP --> POL
    CMP --> A1
    CMP --> A2
    CMP --> AFG
    CMP --> A4
    CMP --> A3
    CMP --> A5
    CMP --> A6
    CMP --> A8
    CMP --> A9
    CMP --> ASEC
    SRV --> RTR
    SRV --> PAU
    RTR --> CLS
    RTR --> PFG
    RTR --> PC
    RTR --> PE
    RTR --> PR
    RTR --> POL
    POL --> PG
    POL --> PA

    A1 -.implements.-> PR
    A2 -.implements.-> PR
    A0 -.planned.-> PR
    AFG -.implements.-> PFG
    A4 -.implements.-> PC
    A3 -.implements.-> PE
    A5 -.implements.-> PG
    A6 -.implements.-> PA
    A8 -.implements.-> PAU
    A9 -.implements.-> PF
    AF -.implement.-> ports

    modules --> CORE
    ports --> CORE
    adapters --> CORE
```

---

## 3. Deployment

*As of 2026-11-18, D-80.* AWS resources and the one-way stack dependency. `RagRetrievalStack`
imports five values from `RagIngestionStack`: Knowledge Base ID, exact table, control table
(freshness, pause, lease), the configured source list and the shared OpsAlerts topic. `cdk synth`
gives 3 stacks; `RagDocsStack` is added only by `--context docsStack=true` (D-51). There is no chat-app
stack, and `UiFn` (the `GET /` console) exists only in dev (ticket 20). Every compute unit is Lambda or Step Functions.

```mermaid
graph TD
    subgraph ing["RagIngestionStack - owns the evidence"]
        BUCK["S3 corpus bucket - gitlab/, confluence/, ingestion-state/"]
        EXT["DynamoDB ExactIndexTable"]
        FRESH["DynamoDB control table - lock and source items, pause"]
        VB["S3 vector bucket and index - float32, 1024 dims, cosine"]
        KB["Bedrock Knowledge Base - VECTOR on S3_VECTORS, one data source per prefix"]
        LGL["Lambda - GitLab exporter, engine plus GitLab adapter, 15 min"]
        LCF["Lambda - Confluence exporter, engine plus Confluence adapter, 15 min"]
        SFN["Step Functions Standard - 03:00 and 15:00 UTC, 4 hour timeout"]
        DLQ["3 SQS dead letter queues - 2 exporters, 1 schedule target"]
        OPS["SNS OpsAlerts"]
    end

    subgraph ret["RagRetrievalStack - owns the judgment"]
        APIGW["API Gateway REST - public, throttle 20 per s, X-Ray, access logs"]
        QFN["Lambda QueryFn - Query pipeline, Node 24, reserved concurrency 20"]
        SEC["Secrets Manager ProxySecret - secret-header mode only"]
        UIFN["Lambda UiFn - query console on GET /, dev only"]
        GR["Bedrock Guardrail - contextual grounding only, used by ApplyGuardrail"]
        MOD["eu. application inference profile - modelArn context, tagged project"]
        COST["DynamoDB CostTable - daily counter, kill switch"]
        FB["DynamoDB FeedbackTable"]
        AUD["CloudWatch Logs /rag/audit-retrieval"]
        OBS["ObservabilityConstruct - metric filters, dashboard, 5 alarms incl. CapReached, PermanentRetrievalErrors"]
        BRK["Lambda circuit breaker - BreakerUnrecognised alarm"]
        BUDG["AWS Budgets monthly - 100 percent trips the breaker, tag-scoped"]
    end

    subgraph legacy["RagStack - legacy, ticket 25 deletes it"]
        LEG["Managed KB custom resource, own exporters, QueryApi on managed-kb"]
    end

    subgraph web["RagDocsStack - only by context flag"]
        CFD["CloudFront plus private S3 - MkDocs site"]
    end

    SFN -->|"Export, commit, release"| LGL
    SFN --> LCF
    LGL -->|"changed bodies and sidecars"| BUCK
    LCF --> BUCK
    LGL -->|"exact rows"| EXT
    LGL -->|"source record - only writer"| FRESH
    LCF --> FRESH
    SFN -->|"StartIngestionJob and poll"| KB
    KB --> VB
    KB --> BUCK
    LGL -.->|"quarantine, stale project, budget stop"| OPS
    LCF -.-> OPS
    SFN -.->|"failed, no heartbeat"| OPS
    DLQ -.-> OPS

    APIGW --> QFN
    APIGW --> UIFN
    QFN -->|"RetrieveAndGenerate"| KB
    QFN -->|"generation"| MOD
    QFN -->|"ApplyGuardrail"| GR
    QFN -->|"authorize"| COST
    QFN -->|"lookup"| EXT
    QFN -->|"read pause and watermarks"| FRESH
    QFN -->|"verdicts"| FB
    QFN -->|"audit record"| AUD
    QFN -.->|"read once per cold start"| SEC
    AUD -->|"metric filters"| OBS
    OBS -.->|"5 alarms"| OPS
    BUDG --> BRK
    BRK -->|"engage kill switch item"| COST
    BRK -.->|"unrecognised message alarm"| OPS

```

---

## 4. Sequence: document ingestion

*As of 2026-11-18, D-80.* One scheduled run of one branch (`n` is `gitlab` or `confluence`).
The exporter Lambda runs the one engine (`ingestion/common/engine.py`) with its source adapter.
The engine is the only writer of the source record (D-70): it takes the lease before its first
write, and the workflow invokes the same Lambda again with `action: commit` or
`action: release`. The workflow writes no DynamoDB item. The engine saves the sync state after
each scope and stops before the 15-minute timeout (D-96), so a large first sync resumes on the next run.

```mermaid
sequenceDiagram
    participant EB as EventBridge rule
    participant SF as Step Functions Standard
    participant EX as Exporter Lambda - engine plus adapter
    participant SRC as GitLab or Confluence API
    participant S3 as S3 corpus and sync state
    participant DDB as DynamoDB exact rows and source record
    participant KB as Bedrock Knowledge Base
    participant SNS as SNS OpsAlerts

    EB->>SF: start execution
    SF->>EX: Export-n
    EX->>DDB: take lease, conditional put of the lock item
    alt lease held by another run
        EX-->>SF: sourceLocked true
        SF->>SNS: NotifyConflict, skip this branch
    else lease taken
        EX->>S3: read sync state - cursors, quarantine, stale
        EX->>SRC: list_changes - GitLab HEAD SHA then compare, Confluence page versions
        alt every scope fails to list
            EX-->>SF: raise - nothing Tombstoned
            SF->>SNS: NotifyFailure
            SF->>EX: ReleaseLockOnFailure - action release
        else listing succeeds
            Note over EX: one scope that fails is stale - kept, logged RAG_INGEST_PROJECT_STALE
            loop each scope - project or space
                alt less than 90 seconds of Lambda time left
                    EX->>EX: log RAG_INGEST_BUDGET_STOP, scopes not reached
                else time left
                    loop each changed document of the scope
                        EX->>SRC: fetch
                        alt not UTF-8, over 1 MiB, or sidecar over the KB metadata cap
                            EX->>EX: quarantine, log RAG_INGEST_QUARANTINE
                        else readable
                            EX->>S3: put body and sidecar only if SHA changed
                        end
                    end
                    EX->>S3: delete body and sidecar of removed documents - Tombstone
                    EX->>DDB: put and delete exact rows
                    EX->>S3: save sync state for this scope - checkpoint
                end
            end
            EX-->>SF: summary - exportComplete, incompleteReason, quarantined, stale
            SF->>KB: StartIngestionJob - ClientToken from the execution name
            loop until terminal
                SF->>SF: wait 60 seconds
                SF->>KB: GetIngestionJob
            end
            alt COMPLETE with zero failed documents
                alt export complete
                    SF->>EX: CommitSource-n - action commit
                    EX->>DDB: one transaction - put source item, delete lock item if owner
                    Note over DDB: source item holds snapshotCapturedAt, indexedAt, jobId, partial
                    SF->>SF: PublishWatermark-n heartbeat metric
                else export incomplete
                    SF->>SNS: NotifyIncomplete - watermark withheld
                    SF->>EX: ReleaseLock-n - action release
                end
            else FAILED, STOPPED or failed documents
                SF->>SNS: NotifyFailure
                SF->>EX: ReleaseLockOnFailure-n - action release
            end
        end
    end
```

---

## 5. Sequence: query to answer

*As of 2026-11-18, D-80.* The Query pipeline (D-69): one lane for every question (D-53),
freshness gate, cost guard, exact lookup, generate, Answer policy, and one `QueryOutcome`. The
serving module projects that outcome twice: the audit record first (fail closed), then the
response. A stale index answers and says so in `index` (D-75); only the operator pause blocks.

```mermaid
sequenceDiagram
    participant U as Browser - Backstage, SPA or console
    participant GW as API Gateway REST - public
    participant L as QueryFn - lambda-handler and handleQuery
    participant R as Router.run
    participant DF as DynamoDB control table
    participant DC as DynamoDB cost table
    participant DX as DynamoDB exact index
    participant B as Bedrock - RetrieveAndGenerate
    participant G as Bedrock Guardrail
    participant A as CloudWatch audit log

    U->>GW: POST /query with text and x-idempotency-key
    GW->>L: proxy event
    L->>L: secret-header mode only - check x-rag-proxy-secret
    L->>L: decode, validate origin, body, text and key
    alt missing or wrong proxy secret
        L->>A: auditRejected - best effort
        L-->>U: 403 request/forbidden
    else invalid request
        L->>A: auditRejected - best effort
        L-->>U: 400
    else valid
        L->>R: run with the request deadline
        R->>R: classify once - tier and identifiers
        R->>DF: freshness gate - strongly consistent read of pause and watermarks
        alt operator pause engaged or pause record invalid
            DF-->>R: blocked
            Note over R: outcome is freshness/paused with index
        else not paused
            DF-->>R: available with index updatedAt, stale, partial
            R->>DC: cost guard - kill switch, idempotency and counter in one transaction
            alt over cap or kill switch
                DC-->>R: blocked
                Note over R: outcome is cost/over-cap or cost/kill-switch with index
            else allowed - one unit used
                opt question has identifiers
                    R->>DX: exact lookup
                    DX-->>R: matches, a failure stops with lookup/backend-unavailable
                end
                R->>B: AnswerGenerationPort.generate - top k 12, deprecated filtered
                B-->>R: Draft - text, Evidence, retrieval trace
                R->>G: Answer policy - ApplyGuardrail with source, query and answer
                G-->>R: grounded or intervened
                opt answerability judge wired
                    R->>B: does the answer answer the question - fails open
                end
                R->>R: uncited exact hits become related links
            end
        end
        R-->>L: one QueryOutcome - tier, result, index, related, retrievalTrace
        L->>A: toAuditRecord - outcome, status, citedUris, retrievalTrace, latencyMs
        alt audit write fails
            L-->>U: 502 - the routed path fails closed
        else audit written
            L-->>U: toResponse - answer or Refusal, citations, related, index, lane, traceId
        end
    end
```

---

## 6. Data flow: a document becomes a retrievable chunk

*As of 2026-11-18, D-80.* One GitLab Markdown file from its project to the moment it can be
cited. Everything left of `StartIngestionJob` is code in this repository; everything right of it
is managed by Bedrock and configured by us.

```mermaid
flowchart LR
    HEAD["Project HEAD SHA differs from the sync state"]
    CMPR["GitLab compare - changed paths only"]
    SRC["Changed file - repo/docs/guide.md"]
    READ["fetch - UTF-8 and at most 1 MiB"]
    QUAR["Quarantine - kept, alarm, not fetched until its blob changes"]
    NORM["normalize text, parse front matter"]
    SHA["body SHA and sidecar SHA"]
    GATE{"SHA differs from the sync state"}
    SKIP["Skip - no rewrite and no re-embed"]
    BODY["S3 object - gitlab/repo/docs/guide.md"]
    SIDE["S3 sidecar - .metadata.json, typed attributes"]
    IDX["DynamoDB exact rows - one owner per identifier"]
    STATE["Sync state - ingestion-state/gitlab/"]
    JOB["StartIngestionJob on the prefix data source"]
    CHUNK["Bedrock chunking - FIXED_SIZE, 512 tokens, 20 percent overlap"]
    EMB["Titan Text Embeddings V2 - 1024 dimensions"]
    VEC["S3 Vectors record - embedding plus metadata"]
    QRY["RetrieveAndGenerate - top k 12, deprecated filtered"]
    CITE["Citation - title, sourceUri, modifiedAt"]
    REL["related link - title and url, not a citation"]

    HEAD --> CMPR --> SRC --> READ
    READ -->|"permanent failure"| QUAR
    READ -->|"readable"| NORM --> SHA --> GATE
    SHA -->|"sidecar over 921 bytes or 30 keys"| QUAR
    GATE -->|"unchanged"| SKIP
    GATE -->|"changed"| BODY
    GATE -->|"changed"| SIDE
    NORM -->|"declared identifiers"| IDX
    BODY --> STATE
    SIDE --> STATE
    STATE --> JOB
    JOB -.managed by Bedrock.-> CHUNK
    CHUNK --> EMB --> VEC
    VEC --> QRY --> CITE
    IDX -.exact hit the answer does not cite.-> REL
```

**Two constraints on this flow that are hard to reverse.** Chunking is fixed at data-source
creation — changing it means recreating the data source and re-ingesting everything. And the set of
non-filterable metadata keys is fixed at index creation — changing it replaces the index. Both are
replacement operations, not configuration changes.
