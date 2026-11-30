# System diagrams

All diagrams of the system, drawn from the code. [architecture.md](architecture.md) cites the code by
file and symbol. The diagrams show the 2 stacks `RagIngestionStack` and `RagRetrievalStack`. What runs in
the dev account now is on the [system map](system-map.md#where-it-runs).

**Read the diagrams in this order** (new to the system?):

1. [User journeys](journeys.md), the overview.
2. [The system on AWS](#the-system-on-aws), on this page.
3. [System map](system-map.md), the flow.
4. [Journey 1](journey-employee.md) and [Journey 2](journey-content-owner.md).
5. This page, section 5, then section 4.
6. The developer views: sections 1, 2, 3 and 6 to 10 of this page.

**Which view answers which question:**

| Section | The question it answers |
|---|---|
| [The system on AWS](#the-system-on-aws) | Which AWS services run, and what calls what? |
| [1. Context](#1-context) | Who and what does the system talk to? |
| [2. Components and dependency edges](#2-components-and-dependency-edges) | Which code depends on which, and where does AWS code live? |
| [3. Deployment](#3-deployment) | Which AWS resources are in which stack, with their limits and alarms? |
| [4. Sequence: document ingestion](#4-sequence-document-ingestion) | What happens, step by step, in 1 scheduled sync? |
| [5. Sequence: question to answer](#5-sequence-question-to-answer) | What happens, step by step, to 1 question? |
| [6. Data flow: a document becomes a retrievable chunk](#6-data-flow-a-document-becomes-a-retrievable-chunk) | How does 1 GitLab file become a passage that an answer can cite? |
| [7. Sync machines, state by state](#7-sync-machines-state-by-state) | Which Step Functions states does 1 source pass through? |
| [8. Answer generation implementations](#8-answer-generation-implementations) | What does each implementation behind `AnswerGeneration` do? |
| [9. Cost control](#9-cost-control) | How do the Daily question cap, the monthly budget and the Spend stop work? |
| [10. Deploy-time checks](#10-deploy-time-checks) | What do `cdk synth` and the deploy tools check? |

These diagrams are the current CDK and runtime design, not proof of deployed resources.

---

## The system on AWS

1 picture in 3 parts, drawn from `infra/app.ts`, `infra/ingestion-stack.ts` and `infra/retrieval-stack.ts`.
All resources are in eu-west-1, except the optional Rerank call in eu-central-1. Sections 1 to 3 below
show the same resources in more detail.

**Part 1 of 3 - a question (`RagRetrievalStack`).** The 1 answer path is Converse with hybrid
search. Context `retrievalMode=semantic` uses the Knowledge Base `Retrieve` instead.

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
        CONV[("DynamoDB ConversationTable<br/>last 3 turns, TTL 24 h")]
        COST[("DynamoDB CostTable<br/>day counter, Spend stop")]
        FB[("DynamoDB FeedbackTable")]
        AUD["CloudWatch Logs<br/>/rag/audit-retrieval, 1 month"]
    end
    subgraph ing["RagIngestionStack"]
        VI["S3 Vectors index<br/>vector plus full-text search"]
        EXT[("DynamoDB ExactIndexTable")]
        FRESH[("DynamoDB FreshnessTable<br/>last complete syncs, Content pause")]
        KB["Bedrock Knowledge Base<br/>Retrieve, retrievalMode=semantic only"]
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
    QFN -.->|"semantic:<br/>Retrieve"| KB
```

**Part 2 of 3 - the sync (`RagIngestionStack`).** The 2 sync machines exist only when at least 1 source
is configured (context `gitlabProjects` or `confluenceSpaces`). Each exporter is 1 `SourceExportConstruct`
(`infra/constructs/source-export-construct.ts`).

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 200, "nodeSpacing": 30, "rankSpacing": 40, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
    GL["GitLab Markdown<br/>outside AWS"]
    CF["Confluence Cloud pages<br/>outside AWS"]
    subgraph ing["RagIngestionStack"]
        SCH["EventBridge Scheduler<br/>03:00 and 12:00 UTC"]
        EA["Step Functions ExportAll<br/>1 parallel branch per source"]
        EX["2 exporter Lambdas, Python<br/>SourceExportConstruct gitlab and confluence"]
        SEC["Secrets Manager<br/>GitlabToken, ConfluenceToken"]
        S3["S3 corpus bucket<br/>gitlab/, confluence/, ingestion-state/"]
        EXT[("DynamoDB ExactIndexTable")]
        FRESH[("DynamoDB FreshnessTable<br/>Source lock, last complete sync")]
        IA["Step Functions IngestAll<br/>1 ingestion job at a time"]
        KB["Bedrock Knowledge Base<br/>SEMANTIC chunking, embedding model<br/>from context, default Titan V2"]
        VI["S3 Vectors index"]
    end

    SCH --> EA --> EX
    GL --> EX
    CF --> EX
    EX -.->|"read token"| SEC
    EX -->|"changed documents<br/>and metadata files"| S3
    EX -->|"identifier rows"| EXT
    EX -->|"lock, last<br/>complete sync"| FRESH
    EA -->|"start"| IA
    IA -->|"acquire, commit, release"| EX
    IA -->|"StartIngestionJob"| KB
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

## 1. Context

Who and what the system talks to. The only inbound path is the public `/query` and `/feedback` API. It has
no IP allowlist, no resource policy and no authentication: `apiProtection` mode `none` is the
owner-accepted default (ADR-0019). The optional mode `secret-header` (ADR-0020) admits only callers that
send the `x-rag-shared-secret` header. In practice that is the Backstage backend plugin. Backstage is the
intended route. Only mode `secret-header` enforces it.

[![Animation of the architecture diagram from the talk: the question path 1 to 7, then the sync path A to F added](../assets/animations/architecture-full.gif)](../assets/animations/architecture-full.gif)

*Animation, 2 steps (talk slide 8): first the question path 1 to 7, then the sync path A to F joins it.*

**Part 1 of 4 - the employee asks through Backstage.** Part 1b below adds the dev-only MCP route.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph TD
    subgraph people["People"]
        EMP["Employee - Backstage, or the local standalone app in dev"]
    end

    subgraph bs["Backstage host"]
        BSB["plugin-rag-backend - sign-in, hashed x-rag-user, optional shared secret, forwards x-rag-session-id. Limits: 1 in flight per user, 10 per minute with burst 5, 18 in flight in total, 1 retry of a gateway 500"]
    end

    subgraph rag["RAG System - this repository"]
        API["/query and /feedback REST API - public, apiProtection none or secret-header"]
    end

    EMP -->|"question, gets a cited<br/>answer or a Refusal,<br/>plus index age"| BSB
    EMP -->|"up or down verdict"| BSB
    BSB -->|"POST /query and /feedback"| API
    EMP -.->|"dev only - local<br/>standalone app, mode none"| API
```

**Part 1b - dev only, temporary: an AI coding tool asks through the test MCP gateway.** The gateway has no
sign-in. It goes when the company gateway exists. [How to connect](../connect-ai-coding-tool.md).

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph TD
    TOOL["AI coding tool - Claude Code, Cursor or Kiro"]
    GW["Test MCP gateway - AgentCore Gateway, no sign-in, dev only, temporary. Tool: ask_the_docs"]
    API["API Gateway - POST /query only"]

    TOOL -->|"MCP over HTTPS"| GW
    GW -->|"POST /query"| API
```

**Part 2 of 4 - the API calls the managed AWS services.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph TD
    subgraph rag["RAG System - this repository"]
        API["/query and /feedback REST API - public, apiProtection none or secret-header"]
    end

    subgraph aws["Managed AWS services - eu-west-1"]
        BR["Amazon Bedrock - Knowledge Base, embedding model from embeddingModelArn, 2 guardrails, eu. model profile"]
        S3V["Amazon S3 Vectors - the vector index"]
        RRK["Amazon Bedrock Rerank - eu-central-1, converse path only"]
        CW["CloudWatch - audit log, metrics, dashboard, alarms"]
    end

    API -->|"embed the question, Converse<br/>with the guardrail, then<br/>ApplyGuardrail"| BR
    API -->|"QueryVectors - vector<br/>plus keyword, hybrid"| S3V
    API -.->|"optional Rerank -<br/>rerankerModelArn"| RRK
    BR -.->|"retrievalMode=semantic only -<br/>KB Retrieve<br/>vector search"| S3V
    API -->|"one audit record per<br/>request, with its<br/>steps"| CW
```

**Part 3 of 4 - the sources are synced.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph TD
    subgraph sources["Content sources - read only, configured by context"]
        GL["GitLab - Markdown in configured projects"]
        CF["Confluence - rendered page HTML in configured spaces"]
    end

    subgraph rag["RAG System - this repository"]
        ING["Scheduled sync - one engine, 2 implementations"]
    end

    subgraph aws["Managed AWS services - eu-west-1"]
        BR["Amazon Bedrock - Knowledge Base, embedding model from embeddingModelArn, 2 guardrails, eu. model profile"]
    end

    GL -->|"changed files only -<br/>HEAD SHA and compare"| ING
    CF -->|"changed pages only -<br/>page versions"| ING
    ING -->|"writes the Corpus, starts<br/>ingestion job"| BR
```

**Part 4 of 4 - the budget, the alarms and the Owner.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph TD
    subgraph aws["Managed AWS services - eu-west-1"]
        CW["CloudWatch - audit log, metrics, dashboard, alarms"]
        BUD["AWS Budgets - monthly budget trips, daily alerts, tag-scoped"]
    end

    subgraph rag["RAG System - this repository"]
        API["/query and /feedback REST API - public, apiProtection none or secret-header"]
    end

    subgraph people["People"]
        OPS["Owner"]
    end

    BUD -->|"budget breached -<br/>Spend stop"| API
    OPS -->|"deploys and tunes"| rag
    CW -->|"alarms via SNS OpsAlerts"| OPS
```

---

## 2. Components and dependency edges

The hexagonal shape of `src/`. Read the arrows as "depends on".
**`modules/` points only at `interfaces/`, and only `implementations/` touch AWS**. 2 wiring files name
implementations (AGENTS.md rule 3): `compose.ts` for the query Lambda (parts 1 to 4) and
`notify/feedback-notify-entry.ts` for the feedback email Lambda `FeedbackNotifyFn` (parts 5 and 6).
`src/modules/interfaces/` holds 10 interface files: 9 for the query Lambda and 1 with the 2 interfaces of the feedback
email. `AnswerGeneration` hides the answer engine. Its 1 production implementation, Converse with hybrid
retrieval, returns a Draft: the answer text, its Evidence and its steps. A fake returns a
canned Draft for tests. The `RetrieveAndGenerate` rollback implementation was deleted (D-203). `compose.ts` reads its settings only
through `readConfig`, which is built from `contracts/query-lambda-env.contract.json`.

**Part 1 of 6 - who depends on whom: the API entry, the wiring file and the application.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph TD
    subgraph edge["API entry - src/implementations/serving"]
        ENTRY["entry.ts - Lambda handler"]
        LH["lambda-handler.ts - shared secret, origin, validate, auditRejected"]
    end

    subgraph compose["Wiring file"]
        CMP["compose.ts - createProductionApp, readConfig"]
        ENVC["contracts/query-lambda-env.contract.json - every env var"]
    end

    subgraph modules["Application - src/modules, no AWS"]
        SRV["serving/handler.ts - toResponse, toAuditRecord"]
        FBH["serving/feedback-handler.ts - /feedback"]
        SB["serving/session-binding.ts - binds a session to x-rag-user"]
        RTR["router/router.ts - answer path, QueryOutcome"]
        CLS["router/classifier.ts - identifiers"]
        POL["answering/answer-policy.ts - finalise"]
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
```

**Part 2 of 6 - the application calls 8 of the query Lambda's 9 interfaces, and everything points at `core/`.**
The 9th, `ConversationStore`, is called only inside `ConverseGeneration` (part 3).

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph LR
    subgraph edge["API entry - src/implementations/serving"]
        LH["lambda-handler.ts - shared secret, origin, validate, auditRejected"]
    end

    subgraph modules["Application - src/modules, no AWS"]
        SRV["serving/handler.ts - toResponse, toAuditRecord"]
        FBH["serving/feedback-handler.ts - /feedback"]
        RTR["router/router.ts - answer path, QueryOutcome"]
        POL["answering/answer-policy.ts - finalise"]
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
    end

    CORE["core/ - Result, entities, errors"]

    LH --> PAU
    FBH --> PF
    SRV --> PAU
    RTR --> PFG
    RTR --> PC
    RTR --> PE
    RTR --> PR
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
        AH["s3vectors/hybrid-retrieval.ts - hybridRetriever, embedding and QueryVectors"]
        AK["bedrock/knowledge-base-retrieval.ts - semanticRetriever, KB Retrieve"]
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
    A0 -->|"retriever, semantic"| AK
    A0 -->|"uses"| PCS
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
    CMP["compose.ts - createProductionApp, readConfig"]

    subgraph implementations["Implementations - src/implementations, AWS confined here"]
        A0["bedrock/converse-generation.ts - the 1 answer path - retriever, optional Rerank, Converse with the guardrail"]
        AFG["dynamo/dynamo-freshness-check.ts"]
        A4["dynamo/dynamo-cost-guard.ts"]
        A3["dynamo/dynamo-exact-lookup.ts"]
        A5["bedrock/guardrails-grounding.ts - ApplyGuardrail"]
        A6["bedrock/bedrock-non-answer-check.ts"]
        A8["cloudwatch/cloudwatch-audit-log.ts"]
        A9["dynamo/dynamo-feedback.ts"]
        AH["s3vectors/hybrid-retrieval.ts - retrievalMode hybrid"]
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

## 3. Deployment

AWS resources and the one-way stack dependency. `RagRetrievalStack`
imports 7 values from `RagIngestionStack`: Knowledge Base ID, exact table, control table
(freshness, pause, lock), the configured source list, the shared OpsAlerts topic, and for hybrid
search the vector index ARN and the KB's embedding model ARN.

A plain `cdk synth` builds 2 stacks. The context flag `--context docsStack=true` adds `RagDocsStack`.
There is no chat-app stack and no console. Every compute unit is Lambda or Step Functions.

The query Lambda's environment variables come from 1 file,
`contracts/query-lambda-env.contract.json`. `queryLambdaEnvironment` writes them from that
list, and synth fails on a variable the list does not name. The embedding model (the model that
turns text into vectors for search) is context `embeddingModelArn`, default Titan Text Embeddings
V2. Changing it replaces the Knowledge Base and needs a full re-ingest (D-22).

**Part 1 of 11 - the sync machines and the exporters.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph TD
    subgraph ing["RagIngestionStack - owns the Corpus"]
        direction TB
        LGL["Lambda - GitLab exporter, engine plus GitLab implementation, 15 min, reserved concurrency 1"]
        LCF["Lambda - Confluence exporter, engine plus Confluence implementation, 15 min, reserved concurrency 1"]
        SCH["EventBridge Scheduler - 03:00 and 12:00 UTC"]
        SFN["Step Functions ExportAll - parallel exports in batches, 24 hour timeout"]
        SFI["Step Functions IngestAll - 1 ingestion job at a time, commit, 24 hour timeout"]
        KB["Bedrock Knowledge Base - VECTOR on S3_VECTORS, one data source per prefix, embedding model from embeddingModelArn"]
    end

    SCH -->|"start"| SFN
    SFN -->|"acquire,<br/>exportBatch,<br/>summarise,<br/>release"| LGL
    SFN --> LCF
    SFN -->|"start, same name"| SFI
    SFI -->|"acquire, commit,<br/>release"| LGL
    SFI --> LCF
    SFI -->|"StartIngestionJo<br/>b and poll"| KB
```

**Part 2 of 11 - what the exporters and the Knowledge Base use.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph LR
    subgraph ing["RagIngestionStack - owns the Corpus"]
        direction LR
        BUCK["S3 corpus bucket - gitlab/, confluence/, ingestion-state/ - versioned, old versions expire after 30 days"]
        EXT["DynamoDB ExactIndexTable"]
        FRESH["DynamoDB control table - lock and source items, pause"]
        VB["S3 vector bucket and index - float32, 1024 dims, cosine, full-text search on AMAZON_BEDROCK_TEXT"]
        TSC["AwsCustomResource TextSearchConfig - UpdateMetadataConfiguration"]
        KB["Bedrock Knowledge Base - VECTOR on S3_VECTORS, one data source per prefix, embedding model from embeddingModelArn"]
        LGL["Lambda - GitLab exporter, engine plus GitLab implementation, 15 min, reserved concurrency 1"]
        LCF["Lambda - Confluence exporter, engine plus Confluence implementation, 15 min, reserved concurrency 1"]
        GLT["Secrets Manager GitlabToken - read_api token, filled by hand"]
        CFT["Secrets Manager ConfluenceToken - email and token JSON, filled by hand"]
    end

    TSC -->|"turns on<br/>full-text search"| VB

    LGL -->|"changed bodies<br/>and metadata files"| BUCK
    LCF --> BUCK
    LGL -->|"exact rows"| EXT
    LGL -->|"source record -<br/>only writer"| FRESH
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
        LGL["Lambda - GitLab exporter, engine plus GitLab implementation, 15 min, reserved concurrency 1"]
        LCF["Lambda - Confluence exporter, engine plus Confluence implementation, 15 min, reserved concurrency 1"]
        SFN["Step Functions ExportAll - parallel exports in batches, 24 hour timeout"]
        SFI["Step Functions IngestAll - 1 ingestion job at a time, commit, 24 hour timeout"]
        DLQ["1 SQS dead letter queue - the schedule"]
        KB["Bedrock Knowledge Base - VECTOR on S3_VECTORS, one data source per prefix, embedding model from embeddingModelArn"]
        OPS["SNS OpsAlerts"]
    end

    LGL -.->|"errors,<br/>duration,<br/>held back,<br/>stale project"| OPS
    LCF -.-> OPS
    SFN -.->|"failed, timed<br/>out, aborted"| OPS
    SFI -.->|"failed, timed<br/>out, aborted, no<br/>heartbeat"| OPS
    DLQ -.-> OPS
    KB -.->|"documents failed<br/>in an ingestion<br/>job"| OPS
```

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
        ENVC["contracts/query-lambda-env.contract.json - the only source of QueryFn env vars"]
        QFN["Lambda QueryFn - answer path, Node 24, reserved concurrency 20"]
    end

    APIGW --> QFN
    ENVC -->|"queryLambdaEnvironment<br/>writes env at synth"| QFN
```

**Part 6 of 11 - the query Lambda reads the vector index, the Knowledge Base, Rerank and the secret.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph LR
    subgraph ing["RagIngestionStack - owns the Corpus"]
        VB["S3 vector index - hybrid search"]
        KB["Bedrock Knowledge Base - VECTOR on S3_VECTORS, one data source per prefix, embedding model from embeddingModelArn"]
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
    QFN -->|"QueryVectors -<br/>default, hybrid"| VB
    QFN -.->|"Retrieve -<br/>semantic only"| KB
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
        CONV["DynamoDB ConversationTable - last 3 turns per session, TTL 24 h"]
        AUD["CloudWatch Logs /rag/audit-retrieval"]
    end

    QFN -->|"authorize"| COST
    QFN -->|"lookup"| EXT
    QFN -->|"read Content pause and<br/>last complete syncs"| FRESH
    QFN -->|"verdicts"| FB
    QFN -->|"GetItem and PutItem<br/>- follow-up turns"| CONV
    QFN -->|"audit record"| AUD
```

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
        CFD["CloudFront plus private S3 - MkDocs site"]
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

## 4. Sequence: document ingestion

The sync machines follow design 69 Shape C ([D-133](../decision-log.md#d-133): no time budget). One scheduled run for one
source `n` (`gitlab` or `confluence`). ExportAll runs the sources at the same time (1 Parallel
branch each); IngestAll runs them 1 after the other. Every exporter call runs the one engine
(`ingestion/common/engine.py`) through 1 protocol action (`ingestion/common/protocol.py`). The
engine is the only writer of the source record; the machines write no DynamoDB item. Each
machine takes its own Source lock, `lock#n`, and releases it again. A run that finds the lock held skips the source
and sends no email (design 69 D17, D27). No clock decides anything (design 69 D5).

The sources are independent. A failed source ends its own failure path and the other source
carries on; the machine ends failed after all sources ran.

Withdrawn content stops being cited. The Confluence implementation also lists the pages that
carry the `deprecated` label in each space. When a stored document's newer version is held back,
the engine sets `deprecated: true` in its stored metadata file. A metadata file is the small
`.metadata.json` file stored next to each document that holds its metadata. The retrieval
filter then drops that document.

[![Animation of the sync path, part 1: steps A to C, from Scheduler to the S3 bucket](../assets/animations/sync-path.gif)](../assets/animations/sync-path.gif)

*Animation, part 1 of 2, 4 steps (talk slide 14): A to C copy the changed pages to S3.*

[![Animation of the sync path, part 2: steps D to F, from IngestAll to the last complete sync in DynamoDB](../assets/animations/sync-path-2.gif)](../assets/animations/sync-path-2.gif)

*Animation, part 2 of 2, 5 steps (talk slide 15): D to F index the pages and record the last complete sync; the last step shows where both paths meet.*

**Part 1 of 6 - ExportAll takes the lock and plans the batches.**

```mermaid
%%{init: {"sequence": {"wrap": true, "width": 130, "actorMargin": 30, "messageMargin": 25}}}%%
sequenceDiagram
    participant EB as EventBridge Scheduler
    participant EA as ExportAll
    participant EX as Exporter Lambda - engine plus implementation
    participant S3 as S3 corpus and sync state
    participant DDB as DynamoDB exact rows and source record

    EB->>EA: start a run
    EA->>EX: AddLock-n - acquire, owner export#run, plan true
    EX->>DDB: conditional put of lock#n - free, expired or own
    alt lock held by another run
        EX-->>EA: acquired false - log RAG_SYNC_SOURCE_SKIPPED
        EA->>EA: Skipped-n - no email
    else lock taken
        EX->>S3: read sync state - which scopes are known
        EX-->>EA: batch plan - new scopes first, no cap
        Note over EA,EX: the batches follow in part 2
    end
```

**Part 2 of 6 - ExportAll runs the batches, 1 at a time.**

```mermaid
%%{init: {"sequence": {"wrap": true, "width": 130, "actorMargin": 30, "messageMargin": 25}}}%%
sequenceDiagram
    participant EA as ExportAll
    participant EX as Exporter Lambda - engine plus implementation
    participant SRC as GitLab or Confluence API
    participant S3 as S3 corpus and sync state
    participant DDB as DynamoDB exact rows and source record

    loop each batch, 1 at a time
        EA->>EX: ExportBatch-n - exportBatch
        EX->>DDB: re-read lock#n - LockLost if another owner
        EX->>SRC: list_changes for the batch's scopes only
        opt Confluence -
            EX->>SRC: list the space's content labels, then the pages labelled deprecated
        end
        Note over EX,S3: each changed document is handled as shown in part 3
        EX->>S3: Removal markers for removed documents, save sync state
        EX-->>EA: batch result - complete, heldBack, stale
        Note over EA,EX: a batch timeout is caught - complete false, later batches run
    end
```

**Part 3 of 6 - the engine handles each changed document.**

```mermaid
%%{init: {"sequence": {"wrap": true, "width": 170, "actorMargin": 25, "messageMargin": 22}}}%%
sequenceDiagram
    participant EX as Exporter Lambda - engine plus implementation
    participant SRC as GitLab or Confluence API
    participant S3 as S3 corpus and sync state
    participant DDB as DynamoDB exact rows and source record

    loop each changed document
        EX->>SRC: fetch
        alt not UTF-8, over 1 MiB, or metadata file over the KB metadata cap
            EX->>EX: hold back, log RAG_INGEST_HELD_BACK
            opt an older version is stored -
                EX->>S3: set deprecated true in its stored metadata file
                EX->>DDB: delete its exact rows (GitLab only)
            end
        else readable
            EX->>S3: put body and metadata file only if SHA changed
        end
        opt every 200 documents
            EX->>DDB: re-read lock#n
            EX->>S3: save sync state - checkpoint
        end
    end
```

**Part 4 of 6 - ExportAll ends the source and hands over to IngestAll.**

```mermaid
%%{init: {"sequence": {"wrap": true, "width": 170, "actorMargin": 25, "messageMargin": 22}}}%%
sequenceDiagram
    participant EA as ExportAll
    participant IA as IngestAll
    participant EX as Exporter Lambda - engine plus implementation
    participant SNS as SNS OpsAlerts

    Note over EA,EX: the lock is taken and every batch has run
    EA->>EX: Summarise-n, then RemoveLock-n - release
    alt a batch or another step failed
        EA->>EX: ReleaseLockOnFailure-n - release
        EA->>SNS: NotifyFailure-n - source, error, execution
    end
    alt at least 1 source is ok or incomplete - AnyExportUsable
        EA->>IA: StartIngestAll - same execution name, 1 outcome per source
    else no source is usable
        Note over EA,IA: StartIngestAll does not run - ExportAll ends at AnyExportFailed
    end
```

**Part 5 of 6 - IngestAll takes the lock and runs the ingestion job.**

```mermaid
%%{init: {"sequence": {"wrap": true, "width": 170, "actorMargin": 25, "messageMargin": 22}}}%%
sequenceDiagram
    participant IA as IngestAll
    participant EX as Exporter Lambda - engine plus implementation
    participant KB as Bedrock Knowledge Base

    IA->>EX: AddLock-n - acquire, owner ingest#run
    alt lock held, or Knowledge Base busy after retries
        IA->>IA: Skipped-n - no email
    else lock taken
        IA->>KB: StartIngestionJob - ClientToken SHA-256 of owner and source
        loop until terminal - no poll limit
            IA->>IA: wait 60 seconds
            IA->>KB: GetIngestionJob - 30 s timeout, 4 retries on a timeout or a transient error
        end
        Note over IA,KB: the job ended - the outcome follows in part 6
    end
```

**Part 6 of 6 - IngestAll acts on the outcome of the job.**

```mermaid
%%{init: {"sequence": {"wrap": true, "width": 170, "actorMargin": 25, "messageMargin": 22}}}%%
sequenceDiagram
    participant IA as IngestAll
    participant EX as Exporter Lambda - engine plus implementation
    participant DDB as DynamoDB exact rows and source record
    participant SNS as SNS OpsAlerts

    alt COMPLETE with zero failed documents and export complete
        IA->>EX: CommitSource-n - commit
        EX->>DDB: one transaction - put source item, delete lock item if owner
        Note over DDB: source item holds snapshotCapturedAt, indexedAt, jobId, partial
        IA->>IA: PublishLastCompleteSync-n heartbeat metric
    else COMPLETE but export incomplete
        IA->>EX: ReleaseLock-n - release, last complete sync not moved
    else FAILED, STOPPED or failed documents
        IA->>SNS: NotifyFailure-n
        IA->>EX: ReleaseLockOnFailure-n - release
    else GetIngestionJob timeout, or an unknown error from GetIngestionJob or StartIngestionJob
        IA->>SNS: NotifyHold-n
        Note over IA,EX: no release - the lock stays until it expires
    end
    IA->>IA: next source, then AnyFailed - IngestAllFailed if any source failed
```

---

## 5. Sequence: question to answer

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
  in eu-central-1, then Converse. Context `retrievalMode=semantic` uses the KB `Retrieve` instead.
- **A failed exact lookup does not stop the answer (D-98).** A lookup fault does not stop the Question. The answer
  ships without `related` links, and the audit record keeps the fault in `lookupFault`.
- **Follow-up questions.** A follow-up sends the last answer's `sessionId` in the
  header `x-rag-session-id`. `ConverseGeneration` reads the last 3 turns from
  `ConversationTable` and rewrites the question for retrieval. In mode
  `secret-header` the `sessionId` is a session id signed for the signed-in User (`x-rag-user`); a session id
  signed for anyone else starts a new Conversation. The audit record keeps only `sessionHash`, a SHA-256 of the id.

[![Animation of the question path, part 1: steps 1 to 3 and 7, from Backstage to the Query Lambda and back](../assets/animations/question-path.gif)](../assets/animations/question-path.gif)

*Animation, part 1 of 2, 5 steps (talk slides 9 and 10): 1 to 3 the request and the pause and cap checks; 7 the reply and the audit record.*

[![Animation of the question path, part 2: steps 4 to 6, the Bedrock call, the search and the grounding check](../assets/animations/question-path-2.gif)](../assets/animations/question-path-2.gif)

*Animation, part 2 of 2, 3 steps (talk slide 10): 4 the Bedrock call; 5 the search in S3 Vectors and the draft; 6 the grounding check and the Non-answer check.*

**Part 1 of 4 - the request is checked.**

```mermaid
%%{init: {"sequence": {"wrap": true, "width": 170, "actorMargin": 25, "messageMargin": 22}}}%%
sequenceDiagram
    participant U as Browser - Backstage or the local standalone app
    participant GW as API Gateway REST - public
    participant L as QueryFn - lambda-handler and handleQuery
    participant A as CloudWatch audit log

    U->>GW: POST /query with text and, for a follow-up, x-rag-session-id
    GW->>L: proxy event
    L->>L: secret-header mode only - check x-rag-shared-secret
    L->>L: decode, validate origin, body, text and key
    alt missing or wrong shared secret
        L->>A: auditRejected - best effort
        L-->>U: 403 request/forbidden
    else browser origin not allowed
        L->>A: auditRejected - best effort
        L-->>U: 403 request/disallowed-origin
    else content type is not application/json
        L->>A: auditRejected - best effort
        L-->>U: 415 request/unsupported-media-type
    else invalid request
        L->>A: auditRejected - best effort
        L-->>U: 400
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
    participant R as Router.run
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
    R->>CT: PutItem - save the turn, TTL 24 h, a fault sets sessionSaveFailed
```

**Part 4 of 4 - the Answer policy, the audit record and the response.**

```mermaid
%%{init: {"sequence": {"wrap": true, "width": 112, "actorMargin": 14, "messageMargin": 25}}}%%
sequenceDiagram
    participant U as Browser - Backstage or the local standalone app
    participant L as QueryFn - lambda-handler and handleQuery
    participant R as Router.run
    participant G as Bedrock grounding Guardrail
    participant B as Bedrock eu-west-1 - KB and model
    participant A as CloudWatch audit log

    R->>G: Answer policy - the single grounding check, ApplyGuardrail with source, Question and answer
    G-->>R: grounded or intervened - an answer clamped at 5000 characters counts as not grounded -
    opt Non-answer check wired
        R->>B: does the answer answer the Question - on a fault the answer continues, with a step -
    end
    R->>R: uncited exact hits become related links
    R-->>L: one QueryOutcome - result, index, related, retrievedSources, lookupFault
    L->>A: toAuditRecord - outcome, status, citedUris, retrievedSources, steps, lookupFault, latencyMs, sessionHash, retrievalMode, hybridFallback, sessionSaveFailed
    alt audit write fails
        L->>L: log audit-delivery-failed - AuditDeliveryFailedAlarm -
        L-->>U: 502 - the request is refused
    else audit written
        L-->>U: toResponse - answer or Refusal, citations, related, index, traceId, sessionId
    end
```

---

## 6. Data flow: a document becomes a retrievable chunk

One GitLab Markdown file from its project to the moment it can be
cited. Everything left of `StartIngestionJob` is code in this repository; everything right of it
is managed by Bedrock and configured by us.

**Part 1 of 3 - the changed file is read and checked.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
    HEAD["Project HEAD SHA differs from the sync state"]
    CMPR["GitLab compare - changed paths only"]
    SRC["Changed file - repo/docs/guide.md"]
    READ["fetch - UTF-8 and at most 1 MiB"]
    QUAR["Held back - kept, alarm, not fetched until its blob changes - a stored older version is marked deprecated"]
    NORM["normalize text, parse front matter"]
    SHA["body SHA and metadata SHA"]
    GATE{"SHA differs from the sync state"}
    IDX["DynamoDB exact rows - one owner per identifier"]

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
    GATE{"SHA differs from the sync state"}
    SKIP["Skip - no rewrite and no re-embed"]
    BODY["S3 object - gitlab/repo/docs/guide.md"]
    SIDE["S3 metadata file - .metadata.json, typed attributes"]
    STATE["Sync state - ingestion-state/gitlab/"]
    IA["IngestAll machine - after ExportAll"]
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
    IDX["DynamoDB exact rows - one owner per identifier"]
    CHUNK["Bedrock chunking - SEMANTIC, 512 tokens, buffer 1, breakpoint 95, ADR-0021"]
    EMB["Embedding model from embeddingModelArn - default Titan Text Embeddings V2, 1024 dimensions"]
    VEC["S3 Vectors record - embedding plus metadata"]
    QRY["QueryVectors - hybrid, the default - or Retrieve - top k 12, deprecated filtered"]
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

## 7. Sync machines, state by state

These are the Step Functions states for 1 source `n` in the 2 sync machines
([D-133](../decision-log.md#d-133) explains why they have no time budget):

- ExportAll: `infra/constructs/export-all-construct.ts`, with the states built by `exportBranch` in
  `infra/constructs/sync-steps.ts`. It runs the sources in parallel.
- IngestAll: `infra/constructs/ingest-all-construct.ts`. It runs the sources 1 after the other.

Every Lambda state calls the same exporter Lambda. Only the engine writes the source record.

ExportAll, with the states of 1 source `n` and the abort and not-started paths:

**Part 1 of 3 - taking the Source lock.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
    ADD[AddLock-n<br/>take the Source lock, batch plan]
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
    BTO[BatchTimedOut-n<br/>batch result complete false]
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
    ADD2[AddLock-n<br/>take the Source lock]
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
    HOLD[NotifyHold-n - 1 email,<br/>lock held until it expires]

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
    COMMIT[CommitSource-n<br/>last complete sync + lock delete]
    PUB[PublishLastCompleteSync-n - heartbeat]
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

**Justification.**

- The last complete sync heartbeat feeds `SourceFreshnessAlarm-n`, which fires when the heartbeat stops. That 1 alarm
  covers a failed, timed-out, aborted, incomplete or often skipped run, and a schedule that never fired.
- Separate alarms watch each machine's failed, timed-out and aborted runs, and the schedule DLQ.
- A failed source never stops the other one.
- StartIngestAll runs only when at least 1 export is usable. A held lock or a busy Knowledge Base is a skip,
  not a failure. ExportAll does not wait for IngestAll.
- A timeout or a server error on StartIngestionJob or GetIngestionJob does not prove that the job stopped. So
  IngestAll sends 1 email and keeps the lock until it expires ([D-134](../decision-log.md#d-134)). GetIngestionJob has a 30 s timeout and
  retries 4 times first.
- A batch that times out goes to `BatchTimedOut-n`. The later batches run, and the source ends incomplete,
  with no new last complete sync.
- In ExportAll, an error that no branch catch can take goes to `ReleaseOnAbort-n`, then
  `NotifyExportsAborted`, then `ExportAllFailed`.
- A failed start of IngestAll sends `NotifyIngestNotStarted` and ends in `IngestAllNotStarted`. An
  `ExecutionAlreadyExists` error on that start goes straight to `AnyExportFailed?`.
- In IngestAll, `InputValid?` rejects a bad input with `NotifyInputRejected` and `InputRejected`.

---

## 8. Answer generation implementations

What the 1 implementation behind `AnswerGeneration` does. It returns a Draft, as the test fake does. So the
Router and the Answer policy do not change if a second engine is added.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TB
    Q[Question]
    subgraph Now["ConverseGeneration"]
        HYB[hybrid: embed the question,<br/>QueryVectors vector + keyword<br/>hybrid-retrieval.ts - default]
        SEM[semantic: Retrieve via<br/>knowledge-base-retrieval.ts<br/>retrievalMode semantic]
        RR[optional Rerank eu-central-1<br/>only with rerankerModelArn]
        CNV[Converse<br/>citation markers 1 to k<br/>input-output guardrail in-call]
        HYB --> RR
        SEM --> RR
        RR --> CNV
    end
    D[Draft<br/>text · Evidence · steps]
    POL[Answer policy]

    Q -->|default| HYB
    Q -.->|semantic| SEM
    CNV --> D
    D --> POL
```

**Justification.** Converse with hybrid retrieval is the 1 answer path (ADR-0017, D-203). Bedrock Knowledge Bases have no hybrid search on S3 Vectors, so the Lambda calls the index
itself. While the full-text field builds, the search runs vector-only and the audit record says
`hybridFallback`. The implementation
records every retrieved result with its score and a `cited` flag. Its prompt numbers the
passages, and the answer cites them as markers. An unknown marker, or no marker, gives an empty Draft. Then
the Answer policy refuses. Rerank runs in eu-central-1, the only EU Region that has it. Grounding is checked
once, in the Answer policy, never in-call. The in-call guardrail does no grounding.

---

## 9. Cost control

Every Question that passes the Content pause check takes one unit of the
org-wide Daily question cap. Every Question counts the same. The cap is context `dailyCap`: default 40
(`DEFAULT_DAILY_CAP`, `infra/config.ts`), production 125 (`deployment/production.json`).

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
[section 3, part 10](#3-deployment).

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

## 10. Deploy-time checks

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
    CTX[CDK context: modelArn, nonAnswerCheckModelArn,<br/>apiProtection none or secret-header,<br/>indexWarnAfterHours,<br/>retrievalMode, rerankerModelArn,<br/>guardrailTier, embeddingModelArn] --> SYN{cdk synth}
    ENVC[contracts/query-lambda-env.contract.json<br/>every QueryFn env var] --> SYN
    SYN -->|assertEuModelArn -<br/>eu. only| STACKS[2 stacks: RagIngestionStack,<br/>RagRetrievalStack]
    SYN -->|unknown apiProtection,<br/>retrievalMode or guardrailTier,<br/>env var not in the contract| STOP[synth fails]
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
