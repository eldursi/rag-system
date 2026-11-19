# System Diagrams

Six views of the same system, each drawn from the code cited in
[`architecture.md`](architecture.md). They show the system **as of 2026-11-18, D-80** (refreshed
by D-81, then for the backend plugin, `secret-header`, the new alarms and per-scope checkpoints, D-90 to D-97,
then for D-98 to D-105): the ADR-0017 target engine, `RagIngestionStack` plus `RagRetrievalStack`. The legacy
single `RagStack` was deleted on 2026-11-18 (D-109).

> **Status boundary:** these are the current CDK and runtime design, not proof of deployed
> resources. The 2 target stacks were last redeployed to the dev account on 2026-11-18
> ([live proof](../live-proof-2026-11-18.md)). Sources are GitLab Markdown and Confluence page text only: the Jira tier (D-47) and
> attachment capture with BDA (D-71) are deleted.

> These diagrams are checked by `pnpm run lint:mermaid` (`scripts/lint-mermaid.mjs`), which fails the
> build on a semicolon inside a fenced mermaid block — Mermaid reads `;` as a statement separator and
> one stray semicolon silently blanks that diagram *and* every diagram after it.
>
> **Generation model.** The model is configuration, not code (D-45). `modelArn` and the optional
> `answerabilityModelArn` are CDK context: the `eu.` profile. `RagRetrievalStack` copies each
> into an application inference profile tagged `project=rag-system` (D-107). `assertEuModelArn` refuses a non-`eu.` profile at synth, and the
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

    subgraph sources["Content sources - read only, configured by context"]
        GL["GitLab - Markdown in configured projects"]
        CF["Confluence - page text in configured spaces"]
    end

    subgraph aws["Managed AWS services - eu-west-1"]
        BR["Amazon Bedrock - Knowledge Base, embedding model from embeddingModelArn, 2 guardrails, eu. model profile"]
        S3V["Amazon S3 Vectors - the vector index"]
        RRK["Amazon Bedrock Rerank - eu-central-1, converse path only"]
        CW["CloudWatch - audit log, metrics, dashboard, alarms"]
        BUD["AWS Budgets - monthly budget trips, daily alerts, tag-scoped"]
    end

    subgraph bs["Backstage host"]
        BSB["plugin-rag-backend - sign-in, hashed x-rag-user, optional proxy secret, forwards x-rag-session-id"]
    end

    EMP -->|"question, gets a cited answer or a Refusal, plus index age"| BSB
    EMP -->|"up or down verdict"| BSB
    BSB -->|"POST /query and /feedback"| API
    EMP -.->|"dev only - SPA and console, mode none"| API
    API -->|"RetrieveAndGenerate by default, or Retrieve and Converse, then ApplyGuardrail"| BR
    API -.->|"optional Rerank - generationPath converse"| RRK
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
place that names adapters. `AnswerGenerationPort` is the one real seam (D-68). A seam is the
one place where you can swap one implementation for another. Each adapter behind it returns a
Draft: the answer text, its Evidence and a retrieval trace. There are 3 adapters. Context
`generationPath` picks between the 2 target ones: RetrieveAndGenerate (the default) or Converse
(an experiment, D-100). `compose.ts` reads its settings only through `readConfig`, which is built
from `contracts/query-lambda-env.contract.json` (D-104).

```mermaid
graph LR
    subgraph edge["Edge - src/adapters/serving"]
        ENTRY["entry.ts - Lambda handler"]
        LH["lambda-handler.ts - proxy secret, origin, validate, auditRejected"]
    end

    subgraph compose["Composition root"]
        CMP["compose.ts - createProductionApp, readConfig"]
        ENVC["contracts/query-lambda-env.contract.json - every env var, D-104"]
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
        A1["bedrock/s3-vectors-retrieval.ts - RetrieveAndGenerate, input-output guardrail in-call"]
        A2["bedrock/bedrock-retrieval.ts - legacy, code only, deployed by no stack"]
        A0["bedrock/converse-generation.ts - Retrieve, optional Rerank, Converse - generationPath converse"]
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
    CMP --> ENVC
    CMP --> RTR
    CMP --> POL
    CMP --> A1
    CMP --> A0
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
    A0 -.implements.-> PR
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
(freshness, pause, lease), the configured source list and the shared OpsAlerts topic.

A plain `cdk synth` builds 2 stacks. The context flag `--context docsStack=true` adds `RagDocsStack` (D-51).

There is no chat-app stack. `UiFn` (the `GET /` console) exists only in dev (ticket 20). Every
compute unit is Lambda or Step Functions.

The query Lambda's environment variables come from 1 file,
`contracts/query-lambda-env.contract.json` (D-104). `queryLambdaEnvironment` writes them from that
list, and synth fails on a variable the list does not name. The embedding model (the model that
turns text into vectors for search) is context `embeddingModelArn`, default Titan Text Embeddings
V2. Changing it replaces the Knowledge Base and needs a full re-ingest (D-22, D-104).

```mermaid
graph TD
    subgraph ing["RagIngestionStack - owns the evidence"]
        BUCK["S3 corpus bucket - gitlab/, confluence/, ingestion-state/ - versioned, old versions expire after 30 days, D-105"]
        EXT["DynamoDB ExactIndexTable"]
        FRESH["DynamoDB control table - lock and source items, pause"]
        VB["S3 vector bucket and index - float32, 1024 dims, cosine"]
        KB["Bedrock Knowledge Base - VECTOR on S3_VECTORS, one data source per prefix, embedding model from embeddingModelArn, D-104"]
        LGL["Lambda - GitLab exporter, engine plus GitLab adapter, 15 min"]
        LCF["Lambda - Confluence exporter, engine plus Confluence adapter, 15 min"]
        SFN["Step Functions Standard - 03:00 and 15:00 UTC, 4 hour timeout"]
        DLQ["3 SQS dead letter queues - 2 exporters, 1 schedule target"]
        OPS["SNS OpsAlerts"]
    end

    subgraph ret["RagRetrievalStack - owns the judgment"]
        APIGW["API Gateway REST - public, throttle 20 per s, X-Ray, access logs"]
        ENVC["contracts/query-lambda-env.contract.json - the only source of QueryFn env vars, D-104"]
        QFN["Lambda QueryFn - Query pipeline, Node 24, reserved concurrency 20"]
        SEC["Secrets Manager ProxySecret - secret-header mode only"]
        UIFN["Lambda UiFn - query console on GET /, dev only"]
        GR["Bedrock grounding Guardrail - contextual grounding only, used by ApplyGuardrail"]
        GRIO["Bedrock InputOutputGuardrail - prompt attack and content filters on the question, PII mask on the answer - 6 types, not names, emails, phones or usernames, D-99, D-118 and D-125"]
        MOD["application inference profile (CDK copy of modelArn), tagged project"]
        COST["DynamoDB CostTable - daily counter, kill switch"]
        FB["DynamoDB FeedbackTable"]
        AUD["CloudWatch Logs /rag/audit-retrieval"]
        OBS["ObservabilityConstruct - metric filters, dashboard, 5 alarms incl. CapReached, PermanentRetrievalErrors"]
        BRK["Lambda circuit breaker - BreakerUnrecognised alarm"]
        BUDG["AWS Budgets monthly - 100 percent trips the breaker, tag-scoped"]
    end

    subgraph central["eu-central-1"]
        RRK["Bedrock Rerank - rerankerModelArn, converse path only, D-100"]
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
    ENVC -->|"queryLambdaEnvironment writes env at synth"| QFN
    QFN -->|"RetrieveAndGenerate, or Retrieve on the converse path"| KB
    QFN -->|"generation, or Converse"| MOD
    QFN -->|"in-call on RetrieveAndGenerate"| GRIO
    QFN -->|"ApplyGuardrail"| GR
    QFN -.->|"Rerank, optional"| RRK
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
Known limit: `list_changes` (the listing step below) runs before the first time check and saves
nothing. About 960 GitLab projects do not list inside 1 run, so a first GitLab sync at that size never
finishes. Ticket 69 (design v4, not built) fixes it with batches.

The branches are independent (D-98). When one branch fails, its failure path ends in
`MarkFailed-n`. That state records the failure and hands on to the next source, so a GitLab
outage no longer skips Confluence. After the last branch, the Choice `AnyBranchFailed` ends the
execution in `SyncFailed` if any branch failed, else in `SyncComplete`.

Withdrawn content stops being cited (D-101). The Confluence adapter also lists the pages that
carry the `deprecated` label in each space. When a stored document's newer version is quarantined,
the engine sets `deprecated: true` in its stored sidecar. A sidecar is the small
`.metadata.json` file stored next to each document that holds its metadata. The retrieval
filter then drops that document.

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
        opt Confluence - D-101
            EX->>SRC: list the space's content labels, then the pages labelled deprecated
        end
        alt every scope fails to list
            EX-->>SF: raise - nothing Tombstoned
            SF->>SNS: NotifyFailure-n
            SF->>EX: ReleaseLockOnFailure-n - action release
            SF->>SF: MarkFailed-n - records n failed, hands on - D-98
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
                            opt an older version is stored - D-101
                                EX->>S3: set deprecated true in its stored sidecar
                                EX->>DDB: delete its exact rows
                            end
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
                SF->>SNS: NotifyFailure-n
                SF->>EX: ReleaseLockOnFailure-n - action release
                SF->>SF: MarkFailed-n - records n failed, hands on - D-98
            end
        end
    end
    SF->>SF: next branch, then AnyBranchFailed - SyncFailed if any branch failed, else SyncComplete
```

---

## 5. Sequence: query to answer

*As of 2026-11-19 (D-80; follow-up sessions D-120, D-122).* The Query pipeline (D-69): one lane for every question (D-53),
freshness gate, cost guard, exact lookup, generate, Answer policy, and one `QueryOutcome`. The
serving module projects that outcome twice: the audit record first (fail closed), then the
response. A stale index answers and says so in `index` (D-75); only the operator pause blocks.

Changes since D-97:

- **Two guardrails, one grounding check (D-99).** A guardrail is a Bedrock filter that checks text.
  On the default path, RetrieveAndGenerate applies the input-output guardrail inside the same call.
  It blocks prompt attacks and harmful questions, and masks 6 types of personal data in the answer
  (names are not masked, D-118; emails, phones and usernames are not masked, D-125, not deployed as of 2026-11-19). It does no grounding. The grounding check (is the answer supported by the sources?) runs once, in
  `AnswerPolicy` (D-49).
- **Converse path (D-100).** With context `generationPath=converse` the adapter calls `Retrieve`,
  then an optional Rerank in eu-central-1, then Converse. This path has no input-output guardrail.
- **Exact lookup fails soft (D-98).** A lookup fault no longer stops the question. The answer
  ships without `related` links, and the audit record keeps the fault in `lookupFault`.
- **Follow-up questions (D-120, D-122).** A follow-up sends the last answer's `sessionId` in the
  header `x-rag-session-id`, and RetrieveAndGenerate continues that Bedrock session. In mode
  `secret-header` the `sessionId` is a token sealed for the signed-in user (`x-rag-user`); a token
  for anyone else starts a new session. The audit record keeps only `sessionHash`, a SHA-256 of the id.

```mermaid
sequenceDiagram
    participant U as Browser - Backstage, SPA or console
    participant GW as API Gateway REST - public
    participant L as QueryFn - lambda-handler and handleQuery
    participant R as Router.run
    participant DF as DynamoDB control table
    participant DC as DynamoDB cost table
    participant DX as DynamoDB exact index
    participant B as Bedrock eu-west-1 - KB and model
    participant RR as Bedrock Rerank - eu-central-1
    participant G as Bedrock grounding Guardrail
    participant A as CloudWatch audit log

    U->>GW: POST /query with text, x-idempotency-key and, for a follow-up, x-rag-session-id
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
        opt secret-header mode and a session token sent - D-122
            L->>L: openSession - a token sealed for another user starts a new session
        end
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
                    DX-->>R: matches, or a fault - kept as lookupFault, no related links - D-98
                end
                alt generationPath retrieve-and-generate - the default
                    R->>B: RetrieveAndGenerate - top k 12, deprecated filtered, input-output guardrail in-call - D-99, sessionId when continuable - D-120
                    opt Bedrock refuses the session id and its error names the session - D-122
                        R->>B: RetrieveAndGenerate again without the session id - a new session
                    end
                    B-->>R: Draft - an input block or no references is an empty Draft, trace guardrail-intervened/input or no-evidence - D-108
                else generationPath converse - D-100
                    R->>B: Retrieve - top k 12, deprecated filtered
                    opt rerankerModelArn set
                        R->>RR: Rerank the passages
                    end
                    R->>B: Converse - Evidence numbered, answer cites markers
                    B-->>R: Draft - cited subset, retrieval trace with scores
                end
                R->>G: Answer policy - the single grounding check, ApplyGuardrail with source, query and answer
                G-->>R: grounded or intervened - an answer clamped at 5000 characters counts as not grounded - D-105
                opt answerability judge wired
                    R->>B: does the answer answer the question - fails open with a trace event - D-105
                end
                R->>R: uncited exact hits become related links
            end
        end
        R-->>L: one QueryOutcome - tier, result, index, related, retrievalTrace, lookupFault
        L->>A: toAuditRecord - outcome, status, citedUris, retrievalTrace, trace, lookupFault, latencyMs, sessionHash
        alt audit write fails
            L->>L: log audit-delivery-failed - AuditDeliveryFailedAlarm - D-105
            L-->>U: 502 - the routed path fails closed
        else audit written
            L-->>U: toResponse - answer or Refusal, citations, related, index, lane, traceId, sessionId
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
    QUAR["Quarantine - kept, alarm, not fetched until its blob changes - a stored older version is marked deprecated, D-101"]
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
    EMB["Embedding model from embeddingModelArn - default Titan Text Embeddings V2, 1024 dimensions, D-104"]
    VEC["S3 Vectors record - embedding plus metadata"]
    QRY["RetrieveAndGenerate, or Retrieve on the converse path - top k 12, deprecated filtered"]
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
