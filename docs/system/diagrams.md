# System Diagrams

Six views of the same system, each drawn from the code cited in
[`architecture.md`](architecture.md). They describe the **ADR-0017 target engine** —
`RagIngestionStack` plus `RagRetrievalStack` — because that is what the current code composes by
default. The legacy single `RagStack` is shown only where it is still load-bearing.

> **Status boundary:** these are the current CDK/runtime design, not proof of deployed resources.
> The current source configuration is text-only; attachment capture is absent unless explicitly
> enabled. See [`NEXT_AGENT_HANDOFF.md`](../NEXT_AGENT_HANDOFF.md) for acceptance still required.

> These diagrams are checked by `pnpm run lint:mermaid` (`scripts/lint-mermaid.mjs`), which fails the
> build on a semicolon inside a fenced mermaid block — Mermaid reads `;` as a statement separator and
> one stray semicolon silently blanks that diagram *and* every diagram after it.
>
> **Generation model.** Wherever a diagram names the generation model, it names both the
> historical dev record and the intended configuration. The historical dev record named
> `eu.anthropic.claude-sonnet-4-5-20250929-v1:0` — the only literal generation model ID in the repo,
> resolved to an ARN by `scripts/deploy-dev.sh:35-40` — while the **intended** model is a Haiku-class
> `eu.` inference profile, named only in code comments and never committed as a literal
> (`infra/retrieval-stack.ts`, `infra/constructs/query-api-construct.ts`,
> `src/adapters/bedrock/s3-vectors-retrieval.ts`). The swap is owner-gated on Haiku 4.5
> model access. In the current target, `MODEL_ARN` is required configuration rather than an
> inferred model choice; deployment cannot safely proceed without an owner-supplied ARN.

---

## 1. Context

Who and what the system talks to. Everything inside the dashed boundary is owned by this
repository. Note that the only inbound path is `/query` behind an IP allowlist, and the only
identity the system has is a source IP — there is no SSO in the MVP, by decision (ADR-0009).

```mermaid
graph TD
    subgraph people["People"]
        EMP["Employee on office or VPN network"]
        OPS["Platform owner and on-call"]
    end

    subgraph rag["RAG System - this repository"]
        API["/query and /feedback REST API"]
        ING["Scheduled ingestion pipeline"]
    end

    subgraph sources["Content sources - read only"]
        GL["GitLab - Markdown docs"]
        CF["Confluence - pages and attachments"]
        JR["Jira - live ticket status"]
    end

    subgraph aws["Managed AWS services"]
        BR["Amazon Bedrock - Knowledge Base, Titan V2 embeddings, Guardrails, Claude generation - deployed on Sonnet 4.5, intended Haiku 4.5"]
        S3V["Amazon S3 Vectors - the vector index"]
        CW["CloudWatch Logs - audit trail and ops logs"]
        BUD["AWS Budgets - daily cost ceiling, tag-scoped to this project"]
    end

    EMP -->|"asks a question, gets a cited answer or a refusal"| API
    EMP -->|"up or down verdict on an answer"| API
    API -->|"retrieve and generate"| BR
    BR -->|"vector search"| S3V
    API -->|"live ticket status, fail soft"| JR
    API -->|"one audit record per request"| CW

    GL -->|"read only export"| ING
    CF -->|"read only export"| ING
    ING -->|"writes evidence, starts ingestion job"| BR

    BUD -->|"budget breached"| API
    OPS -->|"deploys and tunes"| rag
    CW -->|"alarms via SNS"| OPS
```

---

## 2. Components and dependency edges

The hexagonal shape of `src/`. Read the arrows as "depends on". The rule the whole design turns
on is visible here: **`modules/` points only at `ports/`, and only `adapters/` touch AWS** — the
composition root is the single place where the two halves meet.

```mermaid
graph LR
    subgraph edge["Edge - src/adapters/serving"]
        ENTRY["entry.ts - Lambda handler"]
        LH["lambda-handler.ts - API Gateway mapping"]
    end

    subgraph compose["Composition root"]
        CMP["compose.ts - createProductionApp"]
    end

    subgraph modules["Application - src/modules, no AWS"]
        SRV["serving/handler.ts"]
        RTR["router/router.ts"]
        CLS["router/classifier.ts"]
        POL["answering/answer-policy.ts"]
    end

    subgraph ports["Ports - src/modules/ports, no AWS"]
        PR["RetrievalPort"]
        PE["ExactLookupPort"]
        PC["CostGuardPort"]
        PG["GroundingPort"]
        PA["AnswerabilityPort"]
        PL["LiveDataPort"]
        PAU["AuditLogPort"]
        PF["FeedbackPort"]
    end

    subgraph adapters["Adapters - src/adapters, AWS confined here"]
        A1["bedrock/s3-vectors-retrieval.ts"]
        A2["bedrock/bedrock-retrieval.ts - legacy"]
        A3["dynamo/dynamo-exact-lookup.ts"]
        A4["dynamo/dynamo-cost-guard.ts"]
        A5["bedrock/guardrails-grounding.ts"]
        A6["bedrock/bedrock-answerability.ts"]
        A7["jira/jira-live-data.ts"]
        A8["cloudwatch/cloudwatch-audit-log.ts"]
        A9["dynamo/dynamo-feedback.ts"]
        AF["fake/ - nine test doubles"]
    end

    CORE["core/ - Result, entities, errors"]

    ENTRY --> CMP
    ENTRY --> LH
    LH --> SRV
    CMP --> RTR
    CMP --> POL
    CMP --> A1
    CMP --> A2
    CMP --> A3
    CMP --> A4
    CMP --> A5
    CMP --> A6
    CMP --> A7
    CMP --> A8
    CMP --> A9
    SRV --> RTR
    SRV --> PAU
    RTR --> CLS
    RTR --> POL
    RTR --> PR
    RTR --> PE
    RTR --> PC
    RTR --> PL
    POL --> PG
    POL --> PA
    LH --> PF

    A1 -.implements.-> PR
    A2 -.implements.-> PR
    A3 -.implements.-> PE
    A4 -.implements.-> PC
    A5 -.implements.-> PG
    A6 -.implements.-> PA
    A7 -.implements.-> PL
    A8 -.implements.-> PAU
    A9 -.implements.-> PF
    AF -.implement.-> ports

    modules --> CORE
    ports --> CORE
    adapters --> CORE
```

---

## 3. Deployment

AWS resources and the one-way stack dependency. `RagRetrievalStack` imports five narrow values
from `RagIngestionStack` — Knowledge Base ID, exact table, freshness/control table, configured
freshness-source list, and shared operations topic.
Every compute unit is Lambda or Step Functions. There is no ECS, Fargate or container anywhere.

```mermaid
graph TD
    subgraph ing["RagIngestionStack - owns the evidence"]
        BUCK["S3 corpus bucket - gitlab/, confluence/, confluence-attachments/, ingestion-state/"]
        EXT["DynamoDB ExactIndexTable"]
        FRESH["DynamoDB FreshnessTable - watermark, pause, lease"]
        VB["S3 vector bucket and index - float32, 1024 dims, cosine"]
        KB["Bedrock Knowledge Base - type VECTOR, storage S3_VECTORS"]
        DS["Two S3 data sources - one per indexed prefix, FIXED_SIZE 512 tokens, 20 percent overlap"]
        LGL["Lambda - GitLab export, Python 3.14"]
        LCF["Lambda - Confluence page-text export, Python 3.14"]
        LBD["Optional Lambda - attachment extract via Bedrock Data Automation"]
        SFN["Step Functions Standard - sync at 03:00 and 15:00 UTC, 4 hour timeout"]
        DLQ["Three SQS dead letter queues"]
        OPS["SNS OpsAlerts topic"]
    end

    subgraph ret["RagRetrievalStack - owns the judgment"]
        APIGW["API Gateway REST - resource policy IP allowlist, stage prod"]
        QFN["Lambda QueryFn - the composed app, Node 24, 25s, 512 MB, reserved concurrency 20"]
        UIFN["Lambda UiFn - static query console on GET /"]
        GR["Bedrock Guardrail - contextual grounding, BLOCK only, threshold 0.7"]
        COST["DynamoDB CostTable - counter, kill switch"]
        FB["DynamoDB FeedbackTable"]
        AUD["CloudWatch Logs - /rag/audit-retrieval, one month"]
        BRK["Lambda circuit breaker"]
        BUDG["AWS Budgets daily alarm - tag-scoped - plus internal SNS topic"]
    end

    subgraph web["RagDocsStack and RagWebStack - added only when assets are built"]
        CFD["CloudFront plus private S3 - MkDocs site"]
        CFW["CloudFront plus private S3 - standalone chat SPA"]
    end

    LGL --> BUCK
    LCF --> BUCK
    LBD --> BUCK
    LGL --> EXT
    SFN --> LGL
    SFN --> LCF
    SFN -->|"StartIngestionJob and poll"| KB
    LGL -.failures.-> DLQ
    LCF -.failures.-> DLQ
    LBD -.failures.-> DLQ
    DS --> BUCK
    KB --> DS
    KB --> VB
    KB -->|"per document ingestion logs"| OPS
    SFN -->|"failure"| OPS

    CFW -->|"browser calls"| APIGW
    APIGW --> QFN
    APIGW --> UIFN
    QFN --> KB
    QFN --> GR
    QFN --> COST
    QFN --> FB
    QFN --> AUD
    QFN --> EXT
    QFN --> FRESH
    BUDG --> BRK
    BRK -->|"engage kill switch item"| COST
    QFN -.alarms.-> OPS
    BRK -.alarms.-> OPS

    ret -.->|"imports KB ID, exact table, freshness table/sources, ops topic"| ing
```

---

## 4. Sequence: document ingestion

One scheduled run of one branch. The SHA gate means unchanged documents are never rewritten and
therefore never re-embedded; a per-source lease excludes overlapping writers; and only a complete
export plus successful, zero-failure ingestion can create a query-admission watermark.

```mermaid
sequenceDiagram
    participant EB as EventBridge schedule rule
    participant SF as Step Functions Standard
    participant EX as Export Lambda - Python
    participant SRC as GitLab or Confluence API
    participant S3 as S3 corpus bucket
    participant DDB as DynamoDB exact index and freshness control
    participant KB as Bedrock Knowledge Base
    participant SNS as SNS OpsAlerts

    EB->>SF: start execution
    SF->>DDB: acquire source lease
    SF->>EX: invoke export
    EX->>SRC: list documents
    alt listing fails
        SRC-->>EX: error
        EX-->>SF: raise - abort before any tombstoning
        SF->>SNS: publish failure
    else listing succeeds
        SRC-->>EX: documents plus metadata
        EX->>S3: read prior manifest
        EX->>EX: normalize text, compute content SHA, plan the diff
        loop each changed document
            EX->>S3: put body and put metadata sidecar
        end
        loop each removed document
            EX->>S3: delete body and delete sidecar - tombstone
        end
        EX->>DDB: put and delete identifier rows
        EX->>S3: write the new manifest only if something changed
        EX-->>SF: summary
        SF->>KB: StartIngestionJob with deterministic ClientToken
        alt ConflictException
            KB-->>SF: conflict
            SF->>SF: retry this start — never attach another execution's job
        end
        loop until terminal
            SF->>SF: wait 60 seconds
            SF->>KB: GetIngestionJob
        end
        alt COMPLETE
            KB-->>SF: COMPLETE
            alt exporter complete and zero document failures
                SF->>DDB: persist source watermark
                SF->>SF: publish freshness heartbeat after durable write
                SF->>DDB: release source lease
            else incomplete export or document failure
                SF->>SNS: alert and withhold watermark
                SF->>DDB: release source lease
            end
        else FAILED or STOPPED
            KB-->>SF: FAILED
            SF->>SNS: publish failure and fail the execution
            SF->>DDB: release source lease
        end
    end
```

---

## 5. Sequence: query to answer

The whole serving path. The two most important orderings: the **cost guard runs before any paid
call**, and **`AnswerPolicy` is the only exit** — no path can ship an answer without passing
through it. Note also that the answered path fails closed on audit, while the edge-rejected path
does not.

```mermaid
sequenceDiagram
    participant U as Browser - SPA, Backstage or built-in console
    participant GW as API Gateway REST
    participant L as QueryFn Lambda
    participant R as Router
    participant DX as DynamoDB exact index
    participant J as Jira
    participant DC as DynamoDB cost table
    participant DF as DynamoDB freshness control
    participant B as Bedrock Knowledge Base
    participant G as Bedrock Guardrails
    participant A as CloudWatch audit log

    U->>GW: POST /query with text and x-idempotency-key
    alt source IP not allowlisted
        GW-->>U: 403 - resource policy denies before any Lambda runs
    else allowlisted
        GW->>L: proxy event
        L->>L: decode, parse, validate text and idempotency key
        alt invalid request
            L->>A: best effort audit with outcome rejected
            L-->>U: 400
        else valid
            L->>R: routeWithMetadata
            R->>R: classify - identifiers found or not
            R->>DF: authorizeAnswering - strongly consistent read of pause and every source watermark
            alt paused, stale past 28h, or unreadable
                R->>A: audit with the tier it would have taken
                R-->>U: 503 freshness/paused or freshness/stale-or-unknown
            else fresh
                R->>R: admitted - this runs before any lane and before any paid work
            end
            alt exact tier
                R->>DX: lookup identifiers
                DX-->>R: matches, a miss is an omission and a failure is fatal
                R->>J: fetch live ticket status - fail soft
                J-->>R: live context or degraded flag
                R->>B: Retrieve - supplementary evidence
                B-->>R: passages
                R->>R: merge live, then exact, then retrieved
            else agentic tier
                R->>DC: authorize - kill switch, idempotency and counter in one transaction
                alt blocked
                    DC-->>R: blocked by cap or kill switch
                    R-->>L: error mapped to 429
                else allowed
                    DC-->>R: allowed
                    R->>B: RetrieveAndGenerate with top k 12 and the deprecated filter - model ARN is Sonnet 4.5 today, Haiku 4.5 intended
                    B-->>R: generated answer plus retrieved references
                end
            end
            R->>G: AnswerPolicy - ApplyGuardrail with query, evidence and answer
            G-->>R: grounded or intervened
            opt generated answer and judge enabled
                R->>B: answerability judge - does this actually answer the question
                B-->>R: verdict, fails open
            end
            R-->>L: Answer with resolved citations, or refused true
            L->>A: audit record with tier, outcome, traceId and degraded flags
            alt audit write fails
                A-->>L: error
                L-->>U: 502 - the answered path fails closed
            else audit written
                L-->>U: 200 with answer, citations, lane, latencyMs, traceId, contextUsagePercent
            end
        end
    end
```

---

## 6. Data flow: a document becomes a retrievable chunk

Following one Markdown file from its source repository to the moment it can be cited in an answer.
The dashed boundary marks the handover: everything to its left is code in this repository,
everything to its right is managed by Bedrock and merely configured by us.

```mermaid
flowchart LR
    SRC["Source file - repo/docs/guide.md"]
    NORM["normalize - unify line endings, strip trailing whitespace"]
    FM["parse front matter - title, identifiers, deprecated, modified_at"]
    SHA["content_sha - sha256 of the normalized body"]
    GATE{"SHA differs from the manifest"}
    SKIP["Skip - no rewrite and no re-embed"]
    BODY["S3 object - gitlab/repo/docs/guide.md"]
    SIDE["S3 sidecar - gitlab/repo/docs/guide.md.metadata.json with typed metadataAttributes"]
    IDX["DynamoDB exact rows - kind hash value"]
    MAN["Manifest - ingestion-state/gitlab/manifest.json"]
    JOB["StartIngestionJob on the prefix data source"]
    CHUNK["Bedrock chunking - FIXED_SIZE, 512 tokens, 20 percent overlap"]
    EMB["Titan Text Embeddings V2 - 1024 dimensions"]
    VEC["S3 Vectors record - embedding plus metadata, chunk text held non filterable"]
    QRY["Query time - RetrieveAndGenerate with cosine search, top k 12, notEquals deprecated true - generation on Sonnet 4.5 today, Haiku 4.5 intended"]
    CITE["Passage plus ResponseCitation - snippet, title, sourceUri, modifiedAt"]

    SRC --> NORM --> FM --> SHA --> GATE
    GATE -->|"unchanged"| SKIP
    GATE -->|"changed"| BODY
    GATE -->|"changed"| SIDE
    FM --> IDX
    BODY --> MAN
    SIDE --> MAN
    MAN --> JOB
    JOB -.managed by Bedrock.-> CHUNK
    CHUNK --> EMB --> VEC
    VEC --> QRY --> CITE
    IDX -.exact tier bypass.-> CITE
```

**Two constraints on this flow that are hard to reverse.** Chunking is fixed at data-source
creation — changing it means recreating the data source and re-ingesting everything. And the set of
non-filterable metadata keys is fixed at index creation — changing it replaces the index. Both are
replacement operations, not configuration changes.
