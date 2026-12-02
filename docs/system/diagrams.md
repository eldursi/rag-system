# System diagrams

All diagrams of the system, drawn from the code. [architecture.md](architecture.md) cites the code by
file and symbol. The diagrams show the 2 stacks `RagIngestionStack` and `RagRetrievalStack`. What runs in
the dev account now is on the [system map](system-map.md#where-it-runs).

**Read the diagrams in this order** (new to the system?):

1. [User journeys](journeys.md), the overview.
2. [The system on AWS](#the-system-on-aws), on this page.
3. [System map](system-map.md), the flow.
4. [Journey 1](journey-employee.md) and [Journey 2](journey-content-owner.md).
5. This page, section 4, then section 3.
6. The developer views: sections 1, 2 and 5 to 8 of this page.

**Which view answers which question:**

| Section | The question it answers |
|---|---|
| [The system on AWS](#the-system-on-aws) | Which AWS services run, and what calls what? |
| [1. Components and dependency edges](#1-components-and-dependency-edges) | Which code depends on which, and where does AWS code live? |
| [2. Deployment](#2-deployment) | Which AWS resources are in which stack, with their limits and alarms? |
| [3. Sequence: document ingestion](#3-sequence-document-ingestion) | What happens, step by step, in 1 scheduled sync? |
| [4. Sequence: question to answer](#4-sequence-question-to-answer) | What happens, step by step, to 1 question? |
| [5. Data flow: a document becomes a retrievable chunk](#5-data-flow-a-document-becomes-a-retrievable-chunk) | How does 1 GitLab file become a passage that an answer can cite? |
| [6. Sync machines, state by state](#6-sync-machines-state-by-state) | Which Step Functions states does 1 source pass through? |
| [7. Cost control](#7-cost-control) | How do the Daily question cap, the monthly budget and the Spend stop work? |
| [8. Deploy-time checks](#8-deploy-time-checks) | What do `cdk synth` and the deploy tools check? |

These diagrams are the current CDK and runtime design, not proof of deployed resources.

---

## The system on AWS

<div role="region" aria-label="The question and sync paths across AWS services. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/slides/architecture-full.png"><img src="../assets/slides/architecture-full.png" alt="The question and sync paths across AWS services" style="width: 1200px; max-width: none;"></a>
</div>

Scroll horizontally or open the image to read the diagram.

[View the steps](../assets/slides/architecture-full.gif)

1 picture in 3 parts, drawn from `infra/app.ts`, `infra/ingestion-stack.ts` and `infra/retrieval-stack.ts`.
The regional stacks are in eu-west-1. EU inference profiles can route model calls to other EU Regions.
The optional Rerank call runs in eu-central-1. Section 2 shows the resources in more detail.

**Part 1 of 3 - a question (`RagRetrievalStack`).** The 1 answer path is Converse with hybrid
search.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 200, "nodeSpacing": 30, "rankSpacing": 40, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
    BS["Backstage - frontend plugin and backend plugin<br/>outside AWS"]
    AIT["AI coding tool - Claude Code, Cursor, Kiro<br/>dev only, temporary"]
    subgraph ret["RagRetrievalStack"]
        MCPGW["AgentCore Gateway - test MCP gateway<br/>context mcpGateway=true, no sign-in, dev only"]
        APIGW["API Gateway REST, REGIONAL<br/>POST /query, POST /feedback<br/>no authorizer, apiProtection none by default"]
        QFN["Lambda QueryFn<br/>Node 24, 25 s, reserved concurrency 20"]
        BR["Bedrock - Converse with the tagged eu. model profile,<br/>input-output guardrail in the call,<br/>grounding guardrail ApplyGuardrail, Non-answer check"]
        CONV[("DynamoDB ConversationTable<br/>last 3 turns")]
        COST[("DynamoDB CostTable<br/>day counter, Spend stop")]
        FB[("DynamoDB FeedbackTable")]
        AUD["CloudWatch Logs<br/>/rag/audit-retrieval"]
    end
    subgraph ing["RagIngestionStack"]
        VI["S3 Vectors index<br/>vector plus full-text search"]
        EXT[("DynamoDB ExactIndexTable")]
        FRESH[("DynamoDB FreshnessTable<br/>last complete syncs, Content pause")]
    end
    RRK["Bedrock Rerank, eu-central-1<br/>optional, rerankerModelArn"]

    BS -->|"POST /query"| APIGW --> QFN
    AIT -.->|"MCP, tool ask_the_docs"| MCPGW -.->|"POST /query"| APIGW
    QFN -->|"QueryVectors, hybrid"| VI
    QFN -->|"embed, Converse,<br/>ApplyGuardrail"| BR
    QFN -.->|"optional"| RRK
    QFN -->|"GetItem, PutItem"| CONV
    QFN -->|"cap check"| COST
    QFN -->|"exact lookup"| EXT
    QFN -->|"read"| FRESH
    QFN -->|"verdicts"| FB
    QFN -->|"1 audit record"| AUD
```

**Part 2 of 3 - the sync (`RagIngestionStack`).** The sync machines and the queue exist only when at least 1
source is configured (context `gitlabProjects` or `confluenceSpaces`). Each source has its own schedule and its
own **ExportSource** execution. The 2 executions share no step and wait for each other never. Each exporter is
1 `SourceExportConstruct` (`infra/constructs/source-export-construct.ts`). After its export, a source sends
1 ingestion request to 1 shared queue. **IngestSource** then indexes the sources in turn.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 200, "nodeSpacing": 30, "rankSpacing": 40, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
    GL["GitLab Markdown<br/>outside AWS"]
    CF["Confluence Cloud pages<br/>outside AWS"]
    subgraph ing["RagIngestionStack"]
        subgraph lg["Lane gitlab - independent execution"]
            SCHG["EventBridge Scheduler<br/>Schedule-gitlab, 03:00 and 12:00 UTC"]
            EAG["Step Functions ExportSource<br/>1 execution, 1 child per project"]
            EXG["Lambdas, Python<br/>GitLab exporter and cleanup"]
        end
        subgraph lc["Lane confluence - independent execution"]
            SCHC["EventBridge Scheduler<br/>Schedule-confluence, 03:00 and 12:00 UTC"]
            EAC["Step Functions ExportSource<br/>1 execution, 1 child per space"]
            EXC["Lambdas, Python<br/>Confluence exporter and cleanup"]
        end
        SEC["Secrets Manager<br/>GitlabToken, ConfluenceToken"]
        S3["S3 corpus bucket<br/>gitlab/, confluence/, ingestion-state/"]
        EXT[("DynamoDB ExactIndexTable<br/>GitLab rows only")]
        FRESH[("DynamoDB FreshnessTable<br/>Source lock, last complete sync")]
        Q["SQS ingestion request queue<br/>1 queue, DLQ after 5 receives"]
        CONS["Lambda consumer<br/>1 IngestSource run per request"]
        IS["Step Functions IngestSource<br/>1 ingestion job at a time"]
        KB["Bedrock Knowledge Base<br/>SEMANTIC chunking, embedding model<br/>from context, default Titan V2"]
        VI["S3 Vectors index"]
    end

    SCHG --> EAG --> EXG
    SCHC --> EAC --> EXC
    GL --> EXG
    CF --> EXC
    EXG -.->|"read token"| SEC
    EXC -.-> SEC
    EXG -->|"changed documents,<br/>metadata files, checkpoints"| S3
    EXC --> S3
    EXG -->|"identifier rows"| EXT
    EAG -->|"adds and removes lock"| FRESH
    EAC --> FRESH
    EAG -->|"1 ingestion request<br/>after the export"| Q
    EAC -->|"1 ingestion request<br/>after the export"| Q
    Q --> CONS --> IS
    IS -->|"takes over the lock,<br/>commits, releases"| FRESH
    IS -->|"StartIngestionJob"| KB
    KB -->|"reads"| S3
    KB -->|"writes vectors"| VI
```

**Part 3 of 3 - alarms, money and the feedback email.** Both stacks publish to 1 SNS topic, `OpsAlerts`,
created in `RagIngestionStack`.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 200, "nodeSpacing": 30, "rankSpacing": 40, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
    subgraph ret["RagRetrievalStack"]
        FB[("DynamoDB FeedbackTable<br/>stream")]
        FN["Lambda FeedbackNotifyFn<br/>thumbs-down only, at most 25 a day"]
        BUD["AWS Budgets<br/>monthly trips, daily alerts"]
        BT["SNS BudgetAlarmTopic"]
        CB["Lambda Budget watcher"]
        COST[("DynamoDB CostTable<br/>Spend stop item")]
        AN["Cost Anomaly Detection"]
        CWA["CloudWatch alarms<br/>and 1 dashboard"]
    end
    subgraph ing["RagIngestionStack"]
        OPS["SNS OpsAlerts<br/>email from context opsAlertEmail"]
    end
    ONCALL["Owner email"]

    FB --> FN --> OPS
    BUD -->|"100 percent of the<br/>monthly budget"| BT --> CB --> COST
    BUD -.->|"other notices"| OPS
    AN -.-> OPS
    CWA --> OPS
    OPS --> ONCALL
```

---

## 1. Components and dependency edges

The hexagonal shape of `src/`. Read the arrows as "depends on".
**`modules/` points only at `interfaces/`, and only `implementations/` touch AWS**. 2 wiring files name
implementations (AGENTS.md rule 3): `compose.ts` for the query Lambda (parts 1 to 4) and
`notify/feedback-notify-entry.ts` for the feedback email Lambda `FeedbackNotifyFn` (parts 5 and 6).
`src/modules/interfaces/` holds 10 interface files: 9 for the query Lambda and 1 with the 2 interfaces of the feedback
email. `AnswerGeneration` hides the answer engine. Its 1 production implementation, Converse with hybrid
retrieval, returns a Draft: the answer text, its Evidence and its steps. A fake returns a
canned Draft for tests. The `RetrieveAndGenerate` rollback implementation was deleted (D-203). `compose.ts` reads its settings only
through `readQuerySettings` (`contracts/query-settings.ts`).

**Part 1 of 6 - who depends on whom: the API entry, the wiring file and the application.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph TD
    subgraph edge["API entry - src/implementations/serving"]
        ENTRY["entry.ts - Lambda handler"]
        LH["lambda-handler.ts - shared secret, origin, content type, JSON decode, auditRejected"]
    end

    subgraph compose["Wiring file"]
        CMP["compose.ts - createProductionApp"]
        ENVC["contracts/query-settings.ts - every setting, readQuerySettings"]
    end

    subgraph modules["Application - src/modules, no AWS"]
        SRV["serving/handler.ts - checks the body, toResponse, toAuditRecord"]
        FBH["serving/feedback-handler.ts - /feedback, checks the body"]
        SB["serving/session-binding.ts - binds a session to x-rag-user"]
        RTR["router/router.ts - answer path, QueryOutcome"]
        CLS["router/classifier.ts - identifiers"]
        POL["answering/answer-policy.ts - finalise"]
        CNV["conversation/conversation.ts - open, record after the gate"]
    end

    ENTRY --> CMP
    ENTRY --> LH
    LH --> SRV
    LH --> FBH
    SRV --> SB
    CMP --> ENVC
    CMP --> RTR
    CMP --> POL
    SRV --> RTR
    RTR --> CLS
    RTR --> POL
    CMP --> CNV
    RTR --> CNV
```

**Part 2 of 6 - the application calls all 9 of the query Lambda's interfaces, and everything points at `core/`.**
The Router opens the Conversation before generation and records the turn after the Answer policy (D-246).

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph LR
    subgraph edge["API entry - src/implementations/serving"]
        LH["lambda-handler.ts - shared secret, origin, content type, JSON decode, auditRejected"]
    end

    subgraph modules["Application - src/modules, no AWS"]
        SRV["serving/handler.ts - checks the body, toResponse, toAuditRecord"]
        FBH["serving/feedback-handler.ts - /feedback, checks the body"]
        RTR["router/router.ts - answer path, QueryOutcome"]
        POL["answering/answer-policy.ts - finalise"]
        CNV["conversation/conversation.ts - open, record after the gate"]
    end

    subgraph interfaces["Interfaces - src/modules/interfaces, no AWS"]
        PR["AnswerGeneration - generate returns Draft"]
        PFG["FreshnessCheck"]
        PC["CostGuard"]
        PE["ExactLookup"]
        PG["Grounding"]
        PA["NonAnswerCheck"]
        PAU["AuditLog"]
        PF["Feedback"]
        PCS2["ConversationStore"]
    end

    CORE["core/ - Result, entities, errors"]

    LH --> PAU
    FBH --> PF
    SRV --> PAU
    RTR --> PFG
    RTR --> PC
    RTR --> PE
    RTR --> PR
    RTR --> CNV
    CNV --> PCS2
    POL --> PG
    POL --> PA

    modules --> CORE
    interfaces --> CORE
```

**Part 3 of 6 - implementations implement the interfaces.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph LR
    subgraph interfaces["Interfaces - src/modules/interfaces, no AWS"]
        PR["AnswerGeneration - generate returns Draft"]
        PFG["FreshnessCheck"]
        PC["CostGuard"]
        PE["ExactLookup"]
        PG["Grounding"]
        PA["NonAnswerCheck"]
        PAU["AuditLog"]
        PF["Feedback"]
        PCS["ConversationStore"]
    end

    subgraph implementations["Implementations - src/implementations, AWS confined here"]
        A0["bedrock/converse-generation.ts - the 1 answer path - retriever, optional Rerank, Converse with the guardrail"]
        AH["s3vectors/hybrid-retrieval.ts - hybridRetriever, embedding and QueryVectors, toPassage, the Retriever type"]
        ACS["dynamo/dynamo-conversation-store.ts - GetItem and PutItem"]
        AFG["dynamo/dynamo-freshness-check.ts"]
        A4["dynamo/dynamo-cost-guard.ts"]
        A3["dynamo/dynamo-exact-lookup.ts"]
        A5["bedrock/guardrails-grounding.ts - ApplyGuardrail"]
        A6["bedrock/bedrock-non-answer-check.ts"]
        A8["cloudwatch/cloudwatch-audit-log.ts"]
        A9["dynamo/dynamo-feedback.ts"]
        AF["fake/ - test doubles"]
    end

    CORE["core/ - Result, entities, errors"]

    A0 -.implements.-> PR
    A0 -->|"retriever, hybrid"| AH
    ACS -.implements.-> PCS
    AFG -.implements.-> PFG
    A4 -.implements.-> PC
    A3 -.implements.-> PE
    A5 -.implements.-> PG
    A6 -.implements.-> PA
    A8 -.implements.-> PAU
    A9 -.implements.-> PF
    AF -.implement.-> interfaces

    implementations --> CORE
```

**Part 4 of 6 - the query Lambda's wiring file names the implementations.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph LR
    CMP["compose.ts - createProductionApp"]

    subgraph implementations["Implementations - src/implementations, AWS confined here"]
        A0["bedrock/converse-generation.ts - the 1 answer path - retriever, optional Rerank, Converse with the guardrail"]
        AFG["dynamo/dynamo-freshness-check.ts"]
        A4["dynamo/dynamo-cost-guard.ts"]
        A3["dynamo/dynamo-exact-lookup.ts"]
        A5["bedrock/guardrails-grounding.ts - ApplyGuardrail"]
        A6["bedrock/bedrock-non-answer-check.ts"]
        A8["cloudwatch/cloudwatch-audit-log.ts"]
        A9["dynamo/dynamo-feedback.ts"]
        AH["s3vectors/hybrid-retrieval.ts - hybridRetriever"]
        ACS["dynamo/dynamo-conversation-store.ts - ConversationTable"]
        ASEC["secrets/extension-secret.ts - secret-header mode only"]
    end

    CMP --> A0
    CMP --> AH
    CMP --> ACS
    CMP --> AFG
    CMP --> A4
    CMP --> A3
    CMP --> A5
    CMP --> A6
    CMP --> A8
    CMP --> A9
    CMP --> ASEC
```


**Part 5 of 6 - the second wiring file names its implementations (the feedback email).**
`FeedbackNotifyFn` runs on the `FeedbackTable` stream. Its entry does not import `compose.ts` and does not
read the query Lambda env contract.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 220, "nodeSpacing": 25, "rankSpacing": 40, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph TD
    FNE["Wiring file 2 - notify/feedback-notify-entry.ts - FeedbackNotifyFn handler, reads 4 env vars"]

    subgraph notify["Stream decoder - src/implementations/notify"]
        FST["feedback-stream.ts - toFeedbackChanges"]
    end

    subgraph modules["Application - src/modules, no AWS"]
        FNM["serving/feedback-notify.ts - notifyThumbsDown, skips a repeated down, daily cap"]
    end

    subgraph implementations["Implementations - src/implementations, AWS confined here"]
        ACAP["dynamo/dynamo-notify-cap.ts - 1 counter per UTC day in CostTable"]
        ASNS["sns/sns-ops-notifier.ts - publish to OpsAlerts"]
    end

    FNE --> FST
    FNE --> FNM
    FNE --> ACAP
    FNE --> ASNS
```

**Part 6 of 6 - the feedback email calls 2 interfaces, and 2 implementations implement them.** For tests,
`fake/fake-feedback-notify.ts` implements both interfaces.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 220, "nodeSpacing": 25, "rankSpacing": 40, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph TD
    subgraph modules["Application - src/modules, no AWS"]
        FNM["serving/feedback-notify.ts - notifyThumbsDown"]
    end

    subgraph interfaces["Interfaces - src/modules/interfaces/feedback-notify.ts, no AWS"]
        PCAP["NotifyCap"]
        POPS["OpsNotifier"]
    end

    subgraph implementations["Implementations - src/implementations, AWS confined here"]
        ACAP["dynamo/dynamo-notify-cap.ts"]
        ASNS["sns/sns-ops-notifier.ts"]
    end

    FNM --> PCAP
    FNM --> POPS
    ACAP -.implements.-> PCAP
    ASNS -.implements.-> POPS
```

---

## 2. Deployment

AWS resources and the one-way stack dependency. `RagRetrievalStack`
imports 6 values from `RagIngestionStack`: the exact table, the control table
(freshness, pause, lock), the configured source list, the shared OpsAlerts topic, and for hybrid
search the vector index ARN and the KB's embedding model ARN.

A plain `cdk synth` builds 2 stacks. The context flag `--context docsStack=true` adds `RagDocsStack`.
There is no chat-app stack and no console. Every compute unit is Lambda or Step Functions.

The query Lambda's settings come from 1 file, `contracts/query-settings.ts`. `parseQueryContext` reads
the context, `toQueryLambdaEnv` writes the variables, and a bad value fails synth and cold start with the same message. The embedding model (the model that
turns text into vectors for search) is context `embeddingModelArn`, default Titan Text Embeddings
V2. Changing it replaces the Knowledge Base and needs a full re-ingest (D-22).

### Sync resources

**Part 1 of 11 - the sync machines and the exporters.** The 2 sources run as 2 independent ExportSource
executions of 1 reusable machine definition. IngestSource is 1 reusable definition. Its runs are started by the queue.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph TD
    subgraph ing["RagIngestionStack - owns the Corpus"]
        direction TB
        subgraph lg["Lane gitlab"]
            SCHG["EventBridge Scheduler - Schedule-gitlab, 03:00 and 12:00 UTC"]
            SFG["Step Functions ExportSource - execution for gitlab, 1 Distributed Map child per project"]
            LGL["Lambda - GitLab exporter, engine plus GitLab implementation, 15 min, reserved concurrency from sourceExport.gitlab.concurrency"]
            LGC["Lambda - GitLab cleanup of removed projects, 15 min"]
        end
        subgraph lc["Lane confluence"]
            SCHC["EventBridge Scheduler - Schedule-confluence, 03:00 and 12:00 UTC"]
            SFC["Step Functions ExportSource - execution for confluence, 1 Distributed Map child per space"]
            LCF["Lambda - Confluence exporter, engine plus Confluence implementation, 15 min, reserved concurrency from sourceExport.confluence.concurrency"]
            LCC["Lambda - Confluence cleanup of removed spaces, 15 min"]
        end
        Q["SQS ingestion request queue - 1 shared queue, 14 days, DLQ after 5 receives"]
        CONS["Lambda consumer - batch 1, starts IngestSource run source-export id"]
        SFI["Step Functions IngestSource - 1 run per request, accept, ingestion job, commit, 24 hour timeout"]
        KB["Bedrock Knowledge Base - VECTOR on S3_VECTORS, one data source per prefix, embedding model from embeddingModelArn"]
    end

    SCHG -->|"start"| SFG
    SCHC -->|"start"| SFC
    SFG -->|"one call per round,<br/>cleanup"| LGL
    SFG --> LGC
    SFC -->|"one call per round,<br/>cleanup"| LCF
    SFC --> LCC
    SFG -->|"ingestion request"| Q
    SFC -->|"ingestion request"| Q
    Q --> CONS -->|"start run"| SFI
    SFI -->|"StartIngestionJob<br/>and poll"| KB
```

**Part 2 of 11 - what the exporters and the Knowledge Base use.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph LR
    subgraph ing["RagIngestionStack - owns the Corpus"]
        direction LR
        BUCK["S3 corpus bucket - gitlab/, confluence/ indexed, ingestion-state/ scopes/ and listings/ not indexed - versioned, old versions expire after 30 days"]
        EXT["DynamoDB ExactIndexTable - pk identifier, sk document, GitLab rows only"]
        FRESH["DynamoDB control table - lock and source items, pause"]
        VB["S3 vector bucket and index - float32, 1024 dims, cosine, full-text search on AMAZON_BEDROCK_TEXT"]
        TSC["AwsCustomResource TextSearchConfig - UpdateMetadataConfiguration"]
        KB["Bedrock Knowledge Base - VECTOR on S3_VECTORS, one data source per prefix, embedding model from embeddingModelArn"]
        LGL["Lambda - GitLab exporter and cleanup, engine plus GitLab implementation, 15 min"]
        LCF["Lambda - Confluence exporter and cleanup, engine plus Confluence implementation, 15 min"]
        GLT["Secrets Manager GitlabToken - read_api token, filled by hand"]
        CFT["Secrets Manager ConfluenceToken - email and token JSON, filled by hand"]
    end

    TSC -->|"turns on<br/>full-text search"| VB

    LGL -->|"changed bodies, metadata files,<br/>1 checkpoint per project"| BUCK
    LCF -->|"1 checkpoint per space"| BUCK
    LGL -->|"identifier rows"| EXT
    LGL -.->|"reads lock"| FRESH
    LCF --> FRESH
    KB --> VB
    KB --> BUCK
    LGL -.->|"read token"| GLT
    LCF -.->|"read token"| CFT
```

**Part 3 of 11 - alarms of the ingestion stack.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 220, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph LR
    subgraph ing["RagIngestionStack - owns the Corpus"]
        direction LR
        LGL["Lambda - GitLab exporter, engine plus GitLab implementation, 15 min"]
        LCF["Lambda - Confluence exporter, engine plus Confluence implementation, 15 min"]
        SFN["Step Functions ExportSource - 1 execution per source, 24 hour timeout"]
        SFI["Step Functions IngestSource - 1 run per request, 24 hour timeout"]
        DLQ["SQS ScheduleDlq - a schedule that could not start ExportSource"]
        QDLQ["SQS IngestSourceDlq - a request the consumer could not start"]
        KB["Bedrock Knowledge Base - VECTOR on S3_VECTORS, one data source per prefix, embedding model from embeddingModelArn"]
        OPS["SNS OpsAlerts"]
    end

    LGL -.->|"errors,<br/>duration,<br/>held back,<br/>stale project"| OPS
    LCF -.-> OPS
    SFN -.->|"failed export email,<br/>timed out, aborted"| OPS
    SFI -.->|"failed ingest email, timed<br/>out, aborted, no<br/>heartbeat, queue age"| OPS
    DLQ -.-> OPS
    QDLQ -.-> OPS
    KB -.->|"documents failed<br/>in an ingestion<br/>job"| OPS
```

### Answering resources

**Part 4 of 11 - the query Lambda calls the models and the guardrails.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph LR
    subgraph ret["RagRetrievalStack - owns the judgment"]
        QFN["Lambda QueryFn - answer path, Node 24, reserved concurrency 20"]
        GR["Bedrock grounding Guardrail - contextual grounding only, used by ApplyGuardrail"]
        GRIO["Bedrock InputOutputGuardrail - prompt attack and content filters on the question, PII mask on the answer - 6 types, not names, emails, phones or usernames"]
        MOD["application inference profile (CDK copy of modelArn), tagged project"]
    end

    QFN -->|"Converse"| MOD
    QFN -->|"in-call on Converse"| GRIO
    QFN -->|"ApplyGuardrail"| GR
```

**Part 5 of 11 - the API and the environment contract.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph TD
    subgraph ret["RagRetrievalStack - owns the judgment"]
        APIGW["API Gateway REST, REGIONAL - public, throttle 3 per s burst 10 best effort, X-Ray, access logs"]
        ENVC["contracts/query-settings.ts - the only source of QueryFn env vars"]
        QFN["Lambda QueryFn - answer path, Node 24, reserved concurrency 20"]
    end

    APIGW --> QFN
    ENVC -->|"toQueryLambdaEnv<br/>writes env at synth"| QFN
```

**Part 6 of 11 - the query Lambda reads the vector index, the embedding model, Rerank and the secret.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph LR
    subgraph ing["RagIngestionStack - owns the Corpus"]
        VB["S3 vector index - hybrid search"]
        EMB["Bedrock embedding model - the KB's own, EMBEDDING_MODEL_ARN"]
    end

    subgraph ret["RagRetrievalStack - owns the judgment"]
        QFN["Lambda QueryFn - answer path, Node 24, reserved concurrency 20"]
        SEC["Secrets Manager ProxySecret - secret-header mode only"]
    end

    subgraph central["eu-central-1"]
        RRK["Bedrock Rerank - only with rerankerModelArn"]
    end

    QFN -->|"embed the<br/>question"| EMB
    QFN -->|"QueryVectors -<br/>hybrid"| VB
    QFN -.->|"Rerank,<br/>optional"| RRK
    QFN -.->|"read once per<br/>cold start"| SEC
```

**Part 7 of 11 - the query Lambda and its state.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph LR
    subgraph ing["RagIngestionStack - owns the Corpus"]
        EXT["DynamoDB ExactIndexTable"]
        FRESH["DynamoDB control table - lock and source items, pause"]
    end

    subgraph ret["RagRetrievalStack - owns the judgment"]
        QFN["Lambda QueryFn - answer path, Node 24, reserved concurrency 20"]
        COST["DynamoDB CostTable - daily counter, Spend stop"]
        FB["DynamoDB FeedbackTable"]
        CONV["DynamoDB ConversationTable - last 3 turns per session"]
        AUD["CloudWatch Logs /rag/audit-retrieval"]
    end

    QFN -->|"authorize"| COST
    QFN -->|"lookup"| EXT
    QFN -->|"read Content pause and<br/>last complete syncs"| FRESH
    QFN -->|"verdicts"| FB
    QFN -->|"GetItem and PutItem<br/>- follow-up turns"| CONV
    QFN -->|"audit record"| AUD
```

### Operations and optional resources

**Part 8 of 11 - alarms and observability of the retrieval stack.** The stack has 13 alarms: these 9, `FeedbackNotifyErrorsAlarm` in part 9 and the 3 cost alarms in part 10.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph TD
    subgraph ing["RagIngestionStack - owns the Corpus"]
        OPS["SNS OpsAlerts"]
    end

    subgraph ret["RagRetrievalStack - owns the judgment"]
        APIGW["API Gateway REST"]
        QFN["Lambda QueryFn - answer path, Node 24, reserved concurrency 20"]
        AUD["CloudWatch Logs /rag/audit-retrieval"]
        OBS["ObservabilityConstruct - metric filters, dashboard, 5 alarms incl. CapReached, PermanentRetrievalErrors"]
    end

    AUD -->|"metric filters"| OBS
    OBS -.->|"5 alarms"| OPS
    APIGW -.->|"API 5xx"| OPS
    QFN -.->|"errors, throttles,<br/>p95 duration"| OPS
```

**Part 9 of 11 - the feedback email.** A new thumbs-down becomes at most 1
email per batch to `OpsAlerts`, at most 25 a UTC day. The query Lambda and `/feedback` do not change.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph TD
    subgraph ret["RagRetrievalStack - owns the judgment"]
        FB["DynamoDB FeedbackTable - NEW_AND_OLD_IMAGES stream"]
        FNF["Lambda FeedbackNotifyFn - Node 24, 30 s, batch 25, window 300 s, 2 retries"]
        COST["DynamoDB CostTable - 1 notify-cap counter per UTC day, at most 25"]
        FQ["SQS FeedbackNotifyFailureQueue - failed batches, 14 days"]
        ALM["CloudWatch FeedbackNotifyErrorsAlarm - 1 error in 5 min"]
    end

    subgraph ing["RagIngestionStack - owns the Corpus"]
        OPS["SNS OpsAlerts"]
    end

    FB -->|"stream, verdict<br/>down only"| FNF
    FNF -->|"1 conditional<br/>UpdateItem per email"| COST
    FNF -.->|"a batch that<br/>fails 3 times"| FQ
    FNF -.->|"Errors"| ALM
    FNF -->|"1 email per batch,<br/>source = feedback"| OPS
    ALM -.-> OPS
```

**Part 10 of 11 - the Budget watcher.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph TD
    subgraph ing["RagIngestionStack - owns the Corpus"]
        OPS["SNS OpsAlerts"]
    end

    subgraph ret["RagRetrievalStack - owns the judgment"]
        COST["DynamoDB CostTable - daily counter, Spend stop"]
        BRK["Lambda Budget watcher - its log group and errors feed 3 alarms"]
        BUDG["AWS Budgets monthly - 100 percent starts the Budget watcher, tag-scoped"]
        BSNS["SNS BudgetAlarmTopic - Budget watcher topic"]
        DBUD["AWS Budgets daily - alert only, tag-scoped"]
        ANOM["Cost Anomaly Detection - monitor and subscription, 10 USD or more, IMMEDIATE"]
    end

    BUDG --> BSNS --> BRK
    BRK -->|"set Spend<br/>stop item"| COST
    BRK -.->|"Spend stop set,<br/>unrecognised message,<br/>Budget watcher errors"| OPS
    BUDG -.->|"50 and 80 percent,<br/>forecast 100 percent"| OPS
    DBUD -.->|"100 percent"| OPS
    ANOM -.->|"anomaly"| OPS
```

**Part 11 of 11 - the opt-in parts and the docs stack.** AgentCore Evaluations deploys nothing: a laptop runs it
offline, opt-in, on the eval runner's output.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph TD
    subgraph ret["RagRetrievalStack - owns the judgment"]
        APIGW["API Gateway REST, REGIONAL - public, throttle 3 per s burst 10 best effort, X-Ray, access logs"]
        MOD["application inference profile (CDK copy of modelArn), tagged project"]
        ILC["InvocationLoggingConstruct - opt-in, context invocationLogging=on - KMS key, log group /rag/bedrock-invocations, 1 AwsCustomResource"]
        EVS["EvaluationScheduleConstruct - opt-in, context evalSchedule - scheduled run through /query"]
        AUD["CloudWatch Logs /rag/audit-retrieval"]
    end

    subgraph web["RagDocsStack - only by context flag"]
        CFD["CloudFront plus private S3 - Zensical site"]
    end

    subgraph laptop["Laptop - offline, deploys nothing"]
        AGC["eval/score.py --judge agentcore - AgentCore built-in Eval judges, opt-in"]
    end

    ILC -.->|"logs Bedrock<br/>model calls in<br/>the account and<br/>Region"| MOD
    EVS -.->|"scheduled POST<br/>/query"| APIGW
    EVS -.->|"reads audit<br/>records by traceId"| AUD
    AGC -.->|"scores the eval<br/>runner output"| EVS
```

---

## 3. Sequence: document ingestion

The sync follows ADR-0022 and ADR-0023 ([D-256 to D-262](../decision-log.md)). One scheduled run for one
source `n` (`gitlab` or `confluence`). Each source has its own schedule. Each schedule starts 1
**ExportSource** execution with input `{"source":"n"}`. The 2 executions run on their own, with no step
that waits for the other. When a source has exported, it sends 1 ingestion request to 1 shared SQS queue.
A consumer Lambda starts 1 **IngestSource** run per request.

Each ExportSource execution splits its source into scopes (a GitLab project or a Confluence space). A Distributed Map
(a Step Functions state that runs many child executions) runs 1 child execution per scope. Each scope has
its own checkpoint file, so a scope can stop and resume over several Lambda calls. Every exporter call runs the
one engine (`ingestion/common/engine.py`) through `export_scope`. ExportSource adds and removes the Source
lock, `lock#n`, in native DynamoDB states. The exporter only reads it. A run that finds the lock held skips
the source and sends no email. No clock decides anything except the export deadline, which stops new rounds
and lets the execution end before its 24 hour timeout.

Knowledge Base ingestion is sequential: Bedrock allows 1 active ingestion job across the Knowledge Base. So
the 2 exports run at the same time, but IngestSource waits (`WaitCapacity`, 300 s) while the other source indexes.

Withdrawn content stops being cited. The Confluence implementation also lists the pages that
carry the `deprecated` label in each space. When a stored document's newer version is held back,
the engine sets `deprecated: true` in its stored metadata file. A metadata file is the small
`.metadata.json` file stored next to each document that holds its metadata. The retrieval
filter then drops that document.

<div role="region" aria-label="On each scheduled run, changed documents are detected, written, removed and indexed. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/slides/sync-path.png"><img src="../assets/slides/sync-path.png" alt="On each scheduled run, changed documents are detected, written, removed and indexed" style="width: 1200px; max-width: none;"></a>
</div>

Scroll horizontally or open the image to read the diagram.

[View the steps](../assets/slides/sync-path.gif)


<div role="region" aria-label="IngestSource indexes content and records the last complete sync. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/slides/sync-path-2.png"><img src="../assets/slides/sync-path-2.png" alt="IngestSource indexes content and records the last complete sync" style="width: 1200px; max-width: none;"></a>
</div>

Scroll horizontally or open the image to read the diagram.

[View the steps](../assets/slides/sync-path-2.gif)

**Part 1 of 7 - ExportSource takes the lock.**

```mermaid
%%{init: {"sequence": {"wrap": true, "width": 130, "actorMargin": 30, "messageMargin": 25}}}%%
sequenceDiagram
    participant EB as EventBridge Scheduler
    participant EA as ExportSource
    participant DDB as DynamoDB lock and source record

    EB->>EA: Schedule-n starts 1 execution - source n
    EA->>EA: Route, then Config-n - scopes, concurrency, limits fixed at synth - an unknown source fails at UnknownSource
    EA->>DDB: AddLock - native conditional put of lock#n, owner export#run
    alt lock held by another run
        EA->>EA: Skipped - no email
    else lock taken
        EA->>EA: the export deadline is set - execution start plus deadlineSeconds
        Note over EA: the scopes follow in part 2
    end
```

**Part 2 of 7 - ExportScopes runs 1 child execution per scope.**

```mermaid
%%{init: {"sequence": {"wrap": true, "width": 130, "actorMargin": 30, "messageMargin": 25}}}%%
sequenceDiagram
    participant EA as ExportSource
    participant CH as Child execution of 1 scope
    participant EX as Exporter Lambda - engine plus implementation

    EA->>CH: ExportScopes - Distributed Map, at most sourceExport.n.concurrency children at once
    loop each round, up to maxRoundsPerScope
        CH->>CH: CheckDeadline - past the deadline the scope ends incomplete
        CH->>EX: ExportScope - source, scope, owner
        EX-->>CH: done, more, wait or busy
        alt wait
            CH->>CH: WaitForSource - Retry-After, then the next round
        else busy
            CH->>CH: WaitScopeBusy - 60 s, then the next round
        else more
            CH->>CH: the next round
        end
    end
    CH-->>EA: scope, outcome, heldBack, stale
    Note over EA,CH: a Lambda timeout ends only that scope - killed
```

**Part 3 of 7 - 1 exporter call works on 1 scope.**

```mermaid
%%{init: {"sequence": {"wrap": true, "width": 170, "actorMargin": 25, "messageMargin": 22}}}%%
sequenceDiagram
    participant EX as Exporter Lambda - engine plus implementation
    participant SRC as GitLab or Confluence API
    participant S3 as S3 corpus, checkpoints and listings
    participant DDB as DynamoDB lock and source record

    EX->>DDB: read lock#n - LockLost if another owner or draining
    EX->>S3: claim ingestion-state/n/scopes/scope.json - conditional write
    opt a stopped call left a claim
        EX->>S3: repair the torn pair - delete body, metadata file and exact rows
    end
    EX->>S3: read ingestion-state/n/listings/scope.json - the saved listing, if any
    EX->>SRC: list_scope_resumable - changes of this scope only
    opt Confluence -
        EX->>SRC: list the space's content labels, then the pages labelled deprecated
    end
    Note over EX,S3: each changed document is handled as shown in part 4
    alt the time margin is reached
        EX->>S3: save the listing, release the claim
        EX-->>EX: return more
    else the source asks for a wait
        EX-->>EX: return wait with waitSeconds
    else every document is handled
        EX->>S3: Removal markers for removed documents, final checkpoint, delete the listing
        EX-->>EX: return done - complete or incomplete
    end
```

**Part 4 of 7 - the engine handles each changed document.**

```mermaid
%%{init: {"sequence": {"wrap": true, "width": 170, "actorMargin": 25, "messageMargin": 22}}}%%
sequenceDiagram
    participant EX as Exporter Lambda - engine plus implementation
    participant SRC as GitLab or Confluence API
    participant S3 as S3 corpus and checkpoints
    participant DDB as DynamoDB exact rows and source record

    loop each changed document
        EX->>SRC: fetch
        alt not UTF-8, over 1 MiB, or metadata file malformed or over the metadata budget
            EX->>EX: hold back, log RAG_INGEST_HELD_BACK
            opt an older version is stored -
                EX->>S3: set deprecated true in its stored metadata file
                EX->>DDB: delete its exact rows (GitLab only)
            end
        else readable
            EX->>S3: put body and metadata file only if SHA changed
            EX->>DDB: put identifier rows - pk identifier, sk document (GitLab only)
        end
        opt every 25 documents
            EX->>DDB: re-read lock#n
            EX->>S3: save the scope checkpoint
        end
    end
```

**Part 5 of 7 - ExportSource cleans up, ends the source and sends the ingestion request.**

```mermaid
%%{init: {"sequence": {"wrap": true, "width": 170, "actorMargin": 25, "messageMargin": 22}}}%%
sequenceDiagram
    participant EA as ExportSource
    participant CL as Cleanup Lambda
    participant DDB as DynamoDB lock
    participant Q as SQS ingestion request queue
    participant SNS as SNS OpsAlerts

    Note over EA,DDB: every scope child has ended
    loop CleanupRemovedScopes - until done, up to maxCleanupRounds
        EA->>CL: remove the documents of scopes no longer approved
        CL-->>EA: done or more
    end
    EA->>EA: Completion - ok, incomplete, interrupted or failed
    alt ok or incomplete
        EA->>Q: SendIngestionRequest - the lock stays for IngestSource
        Note over Q: a consumer starts IngestSource run n-export id
    else interrupted - a scope was killed
        EA->>DDB: ReleaseInterrupted - no email
    else failed
        opt the Map or the cleanup failed
            EA->>DDB: MarkDraining, then DrainBeforeRelease waits 960 s
        end
        EA->>DDB: ReleaseAfterError
        EA->>SNS: NotifyFailure - email RAG sync - export failed, then ExportFailed
    end
```

**Part 6 of 7 - the consumer starts IngestSource, which takes over the lock and runs the ingestion job.**

```mermaid
%%{init: {"sequence": {"wrap": true, "width": 170, "actorMargin": 25, "messageMargin": 22}}}%%
sequenceDiagram
    participant Q as SQS ingestion request queue
    participant CO as Consumer Lambda
    participant IS as IngestSource
    participant AC as Accept Lambda
    participant KB as Bedrock Knowledge Base

    Q->>CO: 1 message, batch 1 - the ingestion request
    CO->>IS: start run source-export id - a duplicate request starts nothing new
    IS->>AC: AcceptIngestionRequest - check the request, take over the lock, owner ingest#run
    loop until the job starts - ListIngestionJobs first
        IS->>KB: StartIngestionJob - ClientToken SHA-256 of the run name
        alt the Knowledge Base is busy with the other source
            IS->>IS: WaitCapacity - 300 s
        else the start result is unknown
            IS->>KB: ListIngestionJobs - adopt the job whose description is the run name, up to 10 checks
        end
    end
    loop until terminal - no poll limit
        IS->>IS: WaitJob - 60 s
        IS->>IS: RenewLock - extend the lock expiry
        IS->>KB: GetJob - 30 s timeout, retries on a timeout or a transient error
    end
    Note over IS,KB: the job ended - the outcome follows in part 7
```

**Part 7 of 7 - IngestSource acts on the outcome of the job.**

```mermaid
%%{init: {"sequence": {"wrap": true, "width": 170, "actorMargin": 25, "messageMargin": 22}}}%%
sequenceDiagram
    participant IS as IngestSource
    participant CM as Commit Lambda
    participant DDB as DynamoDB source record and lock
    participant SNS as SNS OpsAlerts

    alt COMPLETE with zero failed documents and export complete
        IS->>CM: CommitIngestion
        CM->>DDB: one TransactWriteItems - put source item, delete lock item if owner
        Note over DDB: source item holds snapshotCapturedAt, indexedAt, jobId, partial
        IS->>IS: PublishHeartbeat - metric for SourceFreshnessAlarm
    else COMPLETE but export incomplete
        IS->>DDB: ReleaseIncomplete - last complete sync not moved, no email
    else FAILED, STOPPED or failed documents
        IS->>DDB: ReleaseFailedJob
        IS->>SNS: Notify - email RAG sync - ingest failed
    else the start stays unresolved after 10 checks
        IS->>SNS: Notify - email, the lock stays for the Owner
    end
```

---

## 4. Sequence: question to answer

[![A single search and answer compared with an agent loop](../assets/slides/no-agent-loop.png)](../assets/slides/no-agent-loop.png)

[View the steps](../assets/slides/no-agent-loop.gif)

The answer path, the same for every Question:
Content pause check, cost guard, exact lookup, generate, Answer policy, and one `QueryOutcome`. The
serving module projects that outcome twice: the audit record first (if that write fails, the request is refused), then the
response. A stale index answers and says so in `index`; only the Content pause blocks.

Key behaviours:

- **Two guardrails, one grounding check.** A guardrail is a Bedrock filter that checks text.
  The input-output guardrail runs inside the generation call, `Converse` (the question
  only is guard content).
  It blocks prompt attacks and harmful questions. It masks 6 types of personal data in the answer. Names
  are not masked. Emails, phones and usernames are not masked either (an owner choice: fewer false masks).
  It does no grounding. The grounding check (is the answer supported by the sources?) runs once, in
  `AnswerPolicy`, so every answer path passes the same gate.
- **Converse with hybrid search, the 1 answer path.** The implementation embeds the question
  and calls S3 Vectors `QueryVectors` with a vector and a keyword part. Then it runs an optional Rerank
  in eu-central-1, then Converse.
- **A failed exact lookup does not stop the answer (D-98).** A lookup fault does not stop the Question. The answer
  ships without `related` links, and the audit record keeps the fault in `lookupFault`.
- **Follow-up questions.** A follow-up sends the last answer's `sessionId` in the
  header `x-rag-session-id`. The Conversation module reads the last 3 turns from
  `ConversationTable`, and `ConverseGeneration` rewrites the question for retrieval. In mode
  `secret-header` the `sessionId` is a session id signed for the signed-in User (`x-rag-user`); a session id
  signed for anyone else starts a new Conversation. The audit record keeps only `sessionHash`, a SHA-256 of the id.

<div role="region" aria-label="The runtime sequence of one question, from the API to the reply. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/slides/question-path.png"><img src="../assets/slides/question-path.png" alt="The runtime sequence of one question, from the API to the reply" style="width: 1200px; max-width: none;"></a>
</div>

Scroll horizontally or open the image to read the diagram.

[View the steps](../assets/slides/question-path.gif)


<div role="region" aria-label="Each validation check can end the request with a refusal or an error. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/slides/question-path-2.png"><img src="../assets/slides/question-path-2.png" alt="Each validation check can end the request with a refusal or an error" style="width: 1200px; max-width: none;"></a>
</div>

Scroll horizontally or open the image to read the diagram.

[View the steps](../assets/slides/question-path-2.gif)

**Part 1 of 4 - the request is checked.**

```mermaid
%%{init: {"sequence": {"wrap": true, "width": 170, "actorMargin": 25, "messageMargin": 22}}}%%
sequenceDiagram
    participant U as Browser - Backstage chat widget
    participant GW as API Gateway REST - public
    participant L as QueryFn - lambda-handler and handleQuery
    participant A as CloudWatch audit log

    U->>GW: POST /query with text and, for a follow-up, x-rag-session-id
    GW->>L: proxy event
    L->>L: secret-header mode only - check x-rag-shared-secret
    L->>L: check the origin and the content type, decode the JSON body - handleQuery then checks the text
    alt missing or wrong shared secret
        L->>A: auditRejected - best effort
        L-->>U: 403 request/forbidden
    else browser origin not allowed
        L->>A: auditRejected - best effort
        L-->>U: 403 request/disallowed-origin
    else content type is not application/json
        L->>A: auditRejected - best effort
        L-->>U: 415 request/unsupported-media-type
    else body is not JSON, or text is missing, not a string or over 4000 characters
        L->>A: auditRejected - best effort
        L-->>U: 400 request/malformed
    else valid
        Note over L,A: the request goes to the Router - part 2
    end
```

**Part 2 of 4 - the Content pause check and the cost guard.**

```mermaid
%%{init: {"sequence": {"wrap": true, "width": 170, "actorMargin": 25, "messageMargin": 22}}}%%
sequenceDiagram
    participant L as QueryFn - lambda-handler and handleQuery
    participant R as Router.run
    participant DF as DynamoDB control table
    participant DC as DynamoDB cost table

    opt secret-header mode and a session token sent -
        L->>L: openSession - a session id signed for another User starts a new Conversation
    end
    L->>R: run with the request deadline
    R->>DF: Content pause check - strongly consistent read of the pause and last complete syncs
    alt Content pause set or pause record invalid
        DF-->>R: blocked
        Note over R: outcome is content/paused with index
    else not paused
        DF-->>R: available with index updatedAt, stale, partial
        R->>DC: cost guard - strong read of the Spend stop, then 1 conditional counter update
        alt over cap or Spend stop
            DC-->>R: blocked
            Note over R: outcome is cost/over-cap or cost/spend-stop with index
        else allowed - one unit used
            Note over R,DC: lookup and generation follow in part 3
        end
    end
```

**Part 3 of 4 - the exact lookup and the generation: Converse with hybrid search.**

```mermaid
%%{init: {"sequence": {"wrap": true, "width": 170, "actorMargin": 25, "messageMargin": 22}}}%%
sequenceDiagram
    participant R as Router.run - with Conversation and ConverseGeneration
    participant DX as DynamoDB exact index
    participant CT as DynamoDB ConversationTable
    participant B as Bedrock eu-west-1 - models
    participant SV as S3 Vectors index
    participant RR as Bedrock Rerank - eu-central-1

    opt question has identifiers
        R->>DX: exact lookup
        DX-->>R: matches, or a fault - kept as lookupFault, no related links -
    end
    opt a sessionId was sent
        R->>CT: GetItem - the last 3 turns, a fault starts a new session
        R->>B: Converse - rewrite the follow-up into a standalone question, for retrieval only
    end
    R->>B: InvokeModel - embed the question with the KB's embedding model
    R->>SV: QueryVectors - vector plus keyword on AMAZON_BEDROCK_TEXT, top k 12, deprecated filtered
    SV-->>R: passages fused with RRF - vector-only with hybridFallback while the text field builds
    opt rerankerModelArn set
        R->>RR: Rerank the passages
    end
    R->>B: Converse - Evidence numbered, input-output guardrail in-call, answer cites markers
    B-->>R: Draft - cited subset, or an empty Draft on an input block or unknown marker
```

**Part 4 of 4 - the Answer policy, the audit record and the response.**

```mermaid
%%{init: {"sequence": {"wrap": true, "width": 112, "actorMargin": 14, "messageMargin": 25}}}%%
sequenceDiagram
    participant U as Browser - Backstage chat widget
    participant L as QueryFn - lambda-handler and handleQuery
    participant R as Router.run - with AnswerPolicy and Conversation
    participant G as Bedrock grounding Guardrail
    participant B as Bedrock eu-west-1 - KB and model
    participant CT as DynamoDB ConversationTable
    participant A as CloudWatch audit log

    R->>G: Answer policy - the single grounding check, ApplyGuardrail with source, Question and answer
    G-->>R: grounded or intervened - an answer clamped at 5000 characters counts as not grounded -
    opt Non-answer check wired
        R->>B: does the answer answer the Question - on a fault the answer continues, with a step -
    end
    R->>CT: PutItem - record the turn after the gate, a refused turn with an empty answer, a fault sets sessionSaveFailed
    R->>R: uncited exact hits become related links
    R-->>L: one QueryOutcome - result, index, related, retrievedSources, lookupFault
    L->>A: toAuditRecord - outcome, status, citedUris, retrievedSources, steps, lookupFault, latencyMs, sessionHash, hybridFallback, sessionSaveFailed
    alt audit write fails
        L->>L: log audit-delivery-failed - AuditDeliveryFailedAlarm -
        L-->>U: 502 - the request is refused
    else audit written
        L-->>U: toResponse - answer or Refusal, citations, related, index, traceId, sessionId
    end
```

---

## 5. Data flow: a document becomes a retrievable chunk

One GitLab Markdown file from its project to the moment it can be
cited. Everything left of `StartIngestionJob` is code in this repository; everything right of it
is managed by Bedrock and configured by us.

**Part 1 of 3 - the changed file is read and checked.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
    HEAD["Project HEAD SHA differs from the scope checkpoint"]
    CMPR["GitLab compare - changed paths only"]
    SRC["Changed file - repo/docs/guide.md"]
    READ["fetch - UTF-8 and at most 1 MiB"]
    QUAR["Held back - kept, alarm, not fetched until its blob changes - a stored older version is marked deprecated"]
    NORM["normalize text, parse front matter"]
    SHA["body SHA and metadata SHA"]
    GATE{"SHA differs from the scope checkpoint"}
    IDX["DynamoDB exact rows - 1 row per identifier and document"]

    HEAD --> CMPR --> SRC --> READ
    READ -->|"permanent failure"| QUAR
    READ -->|"readable"| NORM --> SHA --> GATE
    SHA -->|"metadata file over 921 bytes<br/>or 30 keys"| QUAR
    NORM -->|"declared identifiers"| IDX
```

**Part 2 of 3 - the file is written to S3 and the ingestion job starts.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
    GATE{"SHA differs from the scope checkpoint"}
    SKIP["Skip - no rewrite and no re-embed"]
    BODY["S3 object - gitlab/repo/docs/guide.md"]
    SIDE["S3 metadata file - .metadata.json, typed attributes"]
    STATE["Scope checkpoint - ingestion-state/gitlab/scopes/"]
    IA["IngestSource machine - after ExportSource"]
    JOB["StartIngestionJob on the prefix data source"]

    GATE -->|"unchanged"| SKIP
    GATE -->|"changed"| BODY
    GATE -->|"changed"| SIDE
    BODY --> STATE
    SIDE --> STATE
    IA --> JOB
```

**Part 3 of 3 - Bedrock indexes the file and a question can cite it.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
    JOB["StartIngestionJob on the prefix data source"]
    IDX["DynamoDB exact rows - 1 row per identifier and document"]
    CHUNK["Bedrock chunking - SEMANTIC, 512 tokens, buffer 1, breakpoint 95, ADR-0021"]
    EMB["Embedding model from embeddingModelArn - default Titan Text Embeddings V2, 1024 dimensions"]
    VEC["S3 Vectors record - embedding plus metadata"]
    QRY["QueryVectors - hybrid - top k 12, deprecated filtered"]
    CITE["Citation - title, sourceUri, modifiedAt"]
    REL["related link - title and url, not a citation"]

    JOB -.managed by Bedrock.-> CHUNK
    CHUNK --> EMB --> VEC
    VEC --> QRY --> CITE
    IDX -.exact hit the answer does not cite.-> REL
```

**2 constraints on this flow are hard to reverse.** Chunking is fixed when the data source is created. A
change recreates the data source and re-ingests everything. The set of non-filterable metadata keys is fixed
when the index is created. A change replaces the index. Both are replacements, not configuration changes.

---

## 6. Sync machines, state by state

<div role="region" aria-label="Each source runs its own ExportSource execution, 1 child execution per scope. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/slides/export-source.png"><img src="../assets/slides/export-source.png" alt="Each source runs its own ExportSource execution, 1 child execution per scope" style="width: 1200px; max-width: none;"></a>
</div>

Scroll horizontally or open the image to read the diagram.

[View the steps](../assets/slides/export-source.gif)

<div role="region" aria-label="IngestSource indexes 1 source and records its last complete sync. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/slides/ingest-source.png"><img src="../assets/slides/ingest-source.png" alt="IngestSource indexes 1 source and records its last complete sync" style="width: 1200px; max-width: none;"></a>
</div>

Scroll horizontally or open the image to read the diagram.

[View the steps](../assets/slides/ingest-source.gif)

These are the Step Functions states of the 2 reusable sync machine definitions
([D-256 to D-262](../decision-log.md) hold the design). Each source runs ExportSource as its own execution.

- ExportSource: `infra/constructs/export-source-construct.ts`. 1 execution per source, input `{"source":"n"}`.
  The 2 sources share no state and no wait. The scope loop is `infra/constructs/scope-export-steps.ts`.
- IngestSource: `infra/constructs/ingest-source-construct.ts`. 1 run per ingestion request. The runs share the Knowledge
  Base, which allows 1 active ingestion job, so they index 1 source after the other.

ExportSource adds and removes the Source lock in native DynamoDB states. Its Lambda states call the exporter
Lambda (`ExportScope`) and the cleanup Lambda (`CleanupRemovedScopes`) of source `n`.

ExportSource, with the states of 1 source `n`:

**Part 1 of 3 - the lock, the scopes and the cleanup.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
    ROUTE{Route<br/>on source}
    UNK[UnknownSource - Fail]
    CFG[Config-n<br/>fixed at synth]
    ADD[AddLock<br/>native conditional put]
    SKIP[Skipped - no email]
    MAP[ExportScopes<br/>Distributed Map, 1 child per scope,<br/>concurrency from sourceExport.n]
    CLEAN[CleanupRemovedScopes<br/>cleanup Lambda]
    CMORE{CleanupMore?<br/>up to maxCleanupRounds}
    COMP[Completion<br/>see part 3]
    MD[MarkDraining]
    DRAIN[DrainBeforeRelease<br/>wait 960 s]
    RAE[ReleaseAfterError]

    ROUTE -->|known| CFG --> ADD
    ROUTE -->|otherwise| UNK
    ADD -->|lock taken| MAP --> CLEAN --> CMORE
    CMORE -->|more| CLEAN
    CMORE -->|done| COMP
    ADD -.held by another run.-> SKIP
    ADD -.other error.-> RAE
    MAP -.child error,<br/>for example LockLost.-> MD
    CLEAN -.error.-> MD
    MD --> DRAIN --> RAE
```

**Part 2 of 3 - the child execution of 1 scope.** The Map starts 1 child per scope. Each child loops up to
`maxRoundsPerScope` rounds.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
    CD[CheckDeadline]
    PD{PastDeadline?}
    SPD[ScopePastDeadline<br/>outcome incomplete]
    EXS[ExportScope<br/>exporter Lambda]
    SB{ScopeBusy?}
    WSB[WaitScopeBusy<br/>60 s]
    CC[CheckScopeCounts]
    VC{ValidScopeCounts}
    SR{ScopeResult}
    SC[ScopeComplete<br/>complete or incomplete]
    INC[IncrementScopeRound]
    RL{ScopeRoundLimit}
    SI[ScopeIncomplete]
    WOC{WaitOrContinue}
    WFS[WaitForSource<br/>waitSeconds]
    KILL[ScopeKilled<br/>Lambda timeout]
    INV[InvalidScopeResult - Fail]

    CD --> PD
    PD -->|yes| SPD
    PD -->|no| EXS --> SB
    SB -->|busy| WSB --> INC
    SB -->|otherwise| CC --> VC
    VC -->|yes| SR
    VC -->|no| INV
    SR -->|done| SC
    SR -->|more or wait| INC
    SR -->|otherwise| INV
    INC --> RL
    RL -->|round at the limit| SI
    RL -->|otherwise| WOC
    WOC -->|wait within maxWait| WFS --> CD
    WOC -->|wait too long| SI
    WOC -->|otherwise| CD
    EXS -.->|"Sandbox.Timedout,<br/>Lambda.Unknown,<br/>States.Timeout"| KILL
```

**Part 3 of 3 - the outcome and the release.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
    COMP[Completion<br/>native Pass]
    USE{Usable?}
    SEND[SendIngestionRequest<br/>SQS, the lock stays]
    SENT[RequestSent]
    RI[ReleaseInterrupted]
    INT[Interrupted - no email]
    CF[CompletionFailed]
    RAE[ReleaseAfterError]
    NF[NotifyFailure - 1 email]
    EF[ExportFailed]

    COMP --> USE
    USE -->|ok or incomplete| SEND --> SENT
    USE -->|interrupted| RI --> INT
    USE -->|failed or otherwise| CF --> RAE
    SEND -.error after retries.-> RAE
    RAE --> NF --> EF
```

IngestSource, with the states of 1 run for 1 source `n`:

**Part 1 of 3 - accept the request, then find or start the job.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
    AIR[AcceptIngestionRequest<br/>check the request,<br/>take over the lock]
    IM[InitialMode]
    RS[ResetJobSearch]
    LIST[ListIngestionJobs]
    EV{EvaluateJobSearch}
    WC[WaitCapacity<br/>300 s]
    ADOPT[AdoptJob]
    SJ[StartIngestionJob<br/>ClientToken SHA-256]
    RR[ReleaseRefusedStart]
    MU[MarkUnresolvedStart]
    WU[WaitUnresolved<br/>30 s]
    CU[CountUnresolved]
    MORE{MoreUnresolvedChecks?<br/>fewer than 10}
    SU[StartUnresolved]
    NF[Notify<br/>1 email]
    WJ[WaitJob<br/>part 2]

    AIR --> IM --> RS --> LIST --> EV
    AIR -.error.-> NF
    EV -->|another run's job is active| WC --> RS
    EV -->|a job has this run's name| ADOPT --> WJ
    EV -->|otherwise| SJ --> WJ
    EV -->|start unresolved, no match| CU --> MORE
    MORE -->|yes| WU
    MORE -->|no| SU --> NF
    SJ -.KB busy.-> WC
    SJ -.throttled.-> RS
    SJ -.refused: validation,<br/>access, not found.-> RR --> NF
    SJ -.unknown error.-> MU --> WU --> RS
```

**Part 2 of 3 - the poll.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
    WJ[WaitJob<br/>60 s]
    RN[RenewLock<br/>extend the lock expiry]
    GJ[GetJob<br/>30 s timeout]
    JE{JobEnded?}
    LL[LockLost]
    NF[Notify<br/>1 email]
    OUT[SuccessfulJob?<br/>part 3]

    WJ --> RN --> GJ --> JE
    JE -->|no| WJ
    JE -->|COMPLETE, FAILED or STOPPED| OUT
    GJ -.timeout or transient error<br/>after retries.-> WJ
    GJ -.other error.-> NF
    RN -.lock not mine.-> LL --> NF
```

**Part 3 of 3 - the outcome of the job and the end of the run.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
    SJ{SuccessfulJob?}
    CE{CompleteExport?}
    CI[CommitIngestion<br/>last complete sync + lock delete]
    PH[PublishHeartbeat]
    RI[ReleaseIncomplete<br/>no email]
    JF[IngestionJobFailed]
    RFJ[ReleaseFailedJob]
    NF[Notify<br/>1 email]
    HF[HeartbeatFailed]
    DN[Done]
    FL[Failed]

    SJ -->|COMPLETE,<br/>zero failed documents| CE
    SJ -->|otherwise| JF --> RFJ --> NF --> FL
    CE -->|yes| CI --> PH --> DN
    CE -->|no| RI --> DN
    CI -.error.-> NF
    PH -.error after retries.-> HF --> NF
```

**Justification.**

- The last complete sync heartbeat feeds `SourceFreshnessAlarm-n`, which fires when the heartbeat stops. That 1 alarm
  covers a failed, timed-out, aborted, incomplete or often skipped run, and a schedule that never fired.
- Separate alarms watch each machine's timed-out and aborted runs, the schedule DLQ, the age of the oldest
  request in the queue and the queue's DLQ. A failed ExportSource run sends its own email, so it has no
  failed-run alarm.
- A failed source never stops the other one. The 2 ExportSource executions share no state.
- ExportSource sends an ingestion request only when the export is usable. A held lock is a skip, not a failure.
  ExportSource does not wait for IngestSource.
- A busy Knowledge Base is not a failure. IngestSource waits 300 s and checks again, because Bedrock allows 1
  active ingestion job across the Knowledge Base.
- A start that IngestSource cannot resolve does not prove that the job stopped. IngestSource lists the jobs and adopts
  the one with its run name. After 10 checks it sends 1 email and keeps the lock for the Owner ([D-134](../decision-log.md#d-134)).
- A scope that times out ends `killed`. The other scopes run on. `Completion` then gives `interrupted`: the lock
  is removed, no email is sent and no ingestion request is sent.
- A child failure fails the Map. A failed Map does not stop the exporter calls it already started. So
  `MarkDraining` makes every later lock check fail, and `DrainBeforeRelease` waits 960 s (the exporter timeout
  plus 60 s) before the release. A failed acquire or a request that cannot be sent releases at once, because
  no exporter call can still run.
- A request whose send result is unknown is retried with the same body. The consumer's fixed run name
  (`<source>-<export id>`) makes a duplicate harmless. After the release, IngestSource's takeover refuses a
  request that did arrive.
- `AcceptIngestionRequest` is the 1 trust boundary: it rejects a malformed request and a lock that the
  request's owner no longer holds.

---

## 7. Cost control

Every Question that passes the Content pause check takes one unit of the
org-wide Daily question cap. Every Question counts the same. The cap is context `dailyCap` (values: `DEPLOYER.md`, "The file, filled").

**Part 1 of 2 - the Daily question cap.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TB
    Q[Question] --> GATE[Cost guard: strong read of the Spend stop<br/>then 1 conditional counter update]
    KS[(Spend stop item: set)] -.strongly consistent GetItem.-> GATE
    GATE -->|over cap or Spend stop| BLOCK[429 - no lookup, no model call]
    GATE -->|under cap| GEN[Exact lookup, generate, Answer policy]
    BLOCK -.CapReached alarm<br/>when over cap.-> OPS[OpsAlerts]
```

**Part 2 of 2 - the monthly budget and the Spend stop.** The resources are in
[section 2, part 10](#2-deployment).

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TB
    KS[(Spend stop item: set)]
    PROF[application inference profile<br/>CDK copy of modelArn,<br/>tagged project=rag-system] -.model spend.-> BUD
    BUD[Budgets monthly - user:project rag-system filter<br/>100 percent starts the Budget watcher] --> SNS[SNS] --> CB[Budget watcher Lambda]
    CB -.sets the Spend stop.-> KS
```

**Justification.**

- **Org-wide cap only, no per-team breakdown (ADR-0005).**
- The Spend stop is a DynamoDB item. The cost guard reads it with a strongly consistent `GetItem` before the
  conditional counter update, with no transaction. The cap stays exact. The gap between the read and the
  update is 1 round trip ([D-138](../decision-log.md#d-138)).
- Model spend reaches the tag-scoped budget, because each model is called through an application inference
  profile. CDK creates that profile with the tag `project=rag-system` (ADR-0018).
- The monthly budget sets the Spend stop. The daily budget and the anomaly monitor only alert.
- `CapReachedAlarm` pages on the first over-cap question. `BudgetWatcherUnrecognisedAlarm` pages when the
  Budget watcher gets a message it cannot read. `BudgetWatcherErrorsAlarm` pages when the Budget watcher Lambda
  itself fails.
- The monthly budget also notifies OpsAlerts at 50 % and 80 % of actual spend, and at 100 % of forecast spend
  (`infra/constructs/cost-control-construct.ts`). Only the 100 % actual notice sets the Spend stop.

---

## 8. Deploy-time checks

What CDK builds natively, and where the EU-only rule is checked (AGENTS.md rules 1 and 2). The KB and
the other resources are native. There are 2 exceptions:

- `TextSearchConfig`, always on, is 1 `AwsCustomResource` that turns on full-text search on the vector
  index (`UpdateMetadataConfiguration`). The native CloudFormation property fails in eu-west-1 with a 403
  (`infra/constructs/s3-vectors-kb-construct.ts`).
- Context `invocationLogging=on` adds 1 `AwsCustomResource` that sets Bedrock model invocation logging.
  CloudFormation has no resource type for it (`infra/constructs/invocation-logging-construct.ts`).

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
    CTX[CDK context: modelArn, nonAnswerCheckModelArn,<br/>apiProtection none or secret-header,<br/>indexWarnAfterHours,<br/>rerankerModelArn,<br/>guardrailTier, embeddingModelArn] --> SYN{cdk synth}
    ENVC[contracts/query-settings.ts<br/>every QueryFn setting] --> SYN
    SYN -->|assertEuModelArn -<br/>eu. only| STACKS[2 stacks: RagIngestionStack,<br/>RagRetrievalStack]
    SYN -->|unknown apiProtection<br/>or guardrailTier,<br/>env var not in the contract| STOP[synth fails]
    STACKS --> NATIVE[S3 Vectors KB, Lambda, API GW, DynamoDB,<br/>Step Functions, Guardrail - native CDK]
    PRE[deploy-dev.sh --checks /<br/>pnpm run deploy:review] --> RES{check_model_region<br/>GetInferenceProfile destinations}
    RES -->|all in<br/>EU_INFERENCE_REGIONS| DEP[deploy]
    RES -->|any other Region| REF[refuse]
    REV[pnpm run deploy:review -<br/>production] --> IDXM{indexModeVerdict<br/>vector index mode}
    IDXM -->|ENHANCED, or no<br/>index yet - warn| DEP
    IDXM -->|any other mode| REF
```

**Justification.**

- CloudFormation now supports a Managed Knowledge Base natively (`Type: MANAGED`, ADR-0011 amendment). New
  managed-KB work uses the native type, not a new custom resource.
- An application inference profile has a random ID, so the `eu.` prefix rule cannot see where it routes. The
  deploy tools resolve the profile and refuse a destination outside the EU set.
- The query Lambda's environment comes only from the env contract file. Synth fails on a variable that the
  file does not list. The Lambda fails at cold start when a required variable is missing.
- The embedding model is context `embeddingModelArn` (default Titan Text Embeddings V2). A change replaces the
  Knowledge Base and needs a full re-ingest (D-22).
- Hybrid search runs only on an `ENHANCED` vector index. `pnpm run deploy:review` reads the index mode with
  the S3 Vectors SDK and refuses any other mode. On a first deploy there is no index yet, so it only warns
  (`indexModeVerdict`, `scripts/deploy-production.ts`).
- The dev pre-deploy checks (`scripts/deploy-dev.sh --checks`, check 4d) reads the live query API. It fails on an `EDGE` API
  without `--context queryApiMigration=regional-first`, because that API needs 2 deploys ([D-169](../decision-log.md#d-169)).

---

## Notes for developers

> **Generation model.** The model is configuration, not code (AGENTS.md rule 2). `modelArn` and the optional
> `nonAnswerCheckModelArn` are CDK context: the `eu.` profile. `RagRetrievalStack` copies each into an
> application inference profile tagged `project=rag-system`, so the budget sees model spend. `assertEuModelArn` refuses a non-`eu.`
> profile at synth. The deploy tools resolve every profile and refuse a destination Region outside
> `EU_INFERENCE_REGIONS` (`infra/config.ts`). No diagram names a model ID.

> **Mermaid lint.** `pnpm run lint:mermaid` (`scripts/lint-mermaid.mjs`) checks these diagrams. It fails the
> build on a semicolon inside a fenced mermaid block. Mermaid reads `;` as a statement separator, and 1 stray
> semicolon blanks that diagram and every diagram after it.
