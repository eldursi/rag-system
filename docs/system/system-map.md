# System map

This page is the short orientation for anyone new to the system: a developer, the deployer or a reviewer. It says what
the system is, names its parts and gives the current status. Each part links to the page that explains it in full.

The system answers employees' questions from the GitLab Markdown and Confluence pages configured for import. Each answer has cited
sources, or it is an honest refusal. It runs serverless on AWS in `eu-west-1`.

Paths in backticks are repo-relative code paths. Pages under `docs/` are links.

## Read this first: access and status

**The API has no authentication by default.** Context `apiProtection` has 2 modes. The default, `none`, is an
owner-accepted risk ([ADR-0019](../adr/0019-public-unauthenticated-query-api-no-ip-allowlist.md)).
`deployment/production.json` does not set the mode, so production also runs in mode `none`. In that mode anyone with
the API URL can read the indexed corpus through the answers. Whoever holds a session id can continue that
conversation. The risk is acceptable only because the corpus holds employee-readable content only
([ADR-0010](../adr/0010-index-only-employee-readable-corpus.md)).

Mode `secret-header` ([ADR-0020](../adr/0020-api-protection-modes-none-and-secret-header.md)) accepts only requests
with a shared secret header from the Backstage backend. Both modes are explained in
[architecture.md, API protection modes](architecture.md#api-protection-modes). Setup is in `DEPLOYER.md`.

**Status.** The 2 stacks run in the dev account (see below). Production is not deployed, and the GitLab CI pipeline
has not run. `deployment/production.json` still holds placeholder values.

## Where it runs

This is the only dev status block. Other pages link here and do not repeat it.

- Dev account: both stacks are deployed in the cutover order
  ([dynamodb-cutover.md](../archive/dynamodb-cutover.md), archived): `RagRetrievalStack` first, then `RagIngestionStack`. The
  feedback email Pipe ([D-270](../decision-log.md#d-270)) is deployed. Only the 3 DynamoDB tables
  exist ([D-268](../decision-log.md#d-268)).
- Dev imports from the source mock (context `sourceMock=true`, `gitlabProjects=meridian/handbook`,
  `confluenceSpaces=ENG`), not from a real GitLab or Confluence. Both schedules are `DISABLED`; a person starts each
  sync by hand.
- Dev answer path: Converse, the only path ([D-203](../decision-log.md#d-203)). Retrieval is hybrid
  ([D-235](../decision-log.md#d-235)), with no reranker.
- Proven in dev: a question, a guardrail block and an unknown session answer as designed. A follow-up answers in
  context with a citation ([D-205](../decision-log.md#d-205)).
- Proven in dev ([D-268](../decision-log.md#d-268)): the daily counter, a stored follow-up, a new session
  after expiry, the daily cap, the Spend stop, the Content pause and a stale source record. Open: 1 follow-up that
  needs the earlier turn was refused by grounding; the cause is not known.
- Also in dev: the REGIONAL API with TLS 1.2 or 1.3 and access mode `BASIC`, and the feedback email Pipe
  `FeedbackNotify`. In a dev test, 6 thumbs-down reports gave 6 emails and an empty DLQ ([D-270](../decision-log.md#d-270)).
- Dev sync: the ImportSource and IndexSource design of [D-265](../decision-log.md#d-265) runs on the source mock.
  The 6 ingestion Lambdas are the TypeScript ingestion on Node.js 24, with 1 state file per project or
  space ([ADR-0026](../adr/0026-ingestion-state-one-file-per-scope.md)). Every ticket 19 scenario passed
  on dev, except a live DynamoDB throttle in acceptance, which could not be forced ([D-285](../decision-log.md#d-285)).
  1 run read a real public gitlab.com project (`pages/plain-html`, no token); no sync has read a real Confluence.
- Alarm email: proven in dev, with the ops topic policy that lets CloudWatch alarms publish
  ([D-285](../decision-log.md#d-285)). Not yet proven in dev: tagged spend in Cost Explorer (the `project` cost tag is
  active).
- Dev daily cap: 40 questions, the code default (`DEFAULT_DAILY_CAP`, `contracts/query-settings.ts`). A plain redeploy
  keeps 40. Production cap: 125 (`deployment/production.json`).

## The 2 parts

[![Indexing prepares passages and answering searches them](../assets/slides/phases.png)](../assets/slides/phases.png)

[View the steps](../assets/slides/phases.gif)

The system has 2 parts. **Ingestion** copies configured documents into the Corpus bucket and keeps the index up to
date. **Answering** takes a question and returns an answer or a Refusal. The 2 parts fail and deploy apart.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 50, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
    subgraph P1["Ingestion"]
        SRC[GitLab · Confluence<br/>changed documents only]
        BUCKET[(One engine · Corpus bucket + metadata files<br/>+ source record in SystemStateTable)]
        KB[(Knowledge Base · S3 Vectors)]
    end

    subgraph P2["Answering"]
        API[REST /query<br/>audit record · error to HTTP status]
        ROUTER[freshness check · cost guard<br/>open Conversation · generate · Answer policy<br/>record the turn]
    end

    SRC --> BUCKET --> KB --> ROUTER
    BUCKET -.freshness.-> ROUTER
    API -->|question| ROUTER
    ROUTER -->|one QueryOutcome -<br/>answer or Refusal +<br/>index| API
```

| Part | Step | Its job | Main code |
|---|---|---|---|
| Ingestion | Import | Reads only the changed documents of the configured GitLab projects and Confluence spaces. 1 scope run writes them to the Corpus bucket, with metadata files, and keeps 1 state file per project or space. | `ingestion/core/scope-run.ts`, `ingestion/core/<source>-scope-adapter.ts` |
| Ingestion | Indexing | IndexSource starts 1 Knowledge Base ingestion job per index request. | `infra/constructs/index-source-construct.ts` |
| Answering | Answer path | Gives 1 outcome per question: an answer or a Refusal. | `src/modules/router/router.ts` |
| Answering | API and chat UI | The `/query` API writes the audit record and the response. The chat widget in Backstage draws the answer. | `src/modules/serving/handler.ts`, `frontend/` |
| Both | Controls | Alarms, budgets, Spend stop, Evaluation, audit, source configuration. | `infra/constructs/` |

## Stacks

The CDK entry point is `infra/app.ts` `buildApp`. Every stack deploys to eu-west-1.

| Stack | Owns | Entry point |
|---|---|---|
| `RagIngestionStack` | Corpus bucket, SystemStateTable, Knowledge Base on S3 Vectors, `OpsAlerts` topic. With at least 1 source: the importer and cleanup Lambdas, ImportSource and its schedules, the index request queue and consumer, IndexSource and its 2 Lambdas | `infra/ingestion-stack.ts` |
| `RagRetrievalStack` | API Gateway, query Lambda, guardrails, model profiles, feedback and conversation tables, audit log group, dashboard, alarms, budgets, feedback email | `infra/retrieval-stack.ts` |
| `RagDocsStack` | This site on CloudFront and S3, only with `--context docsStack=true` | `infra/web-stack.ts` |

`RagRetrievalStack` depends on `RagIngestionStack` in 1 direction only. There is no chat UI stack: the chat runs only
inside Backstage. The full resource list is in [architecture.md](architecture.md), section 3.3 and section 5.

## The 3 paths

### Path 1: Question

A question goes through these steps. [code-tour.md](code-tour.md) follows them through the code.

1. The Backstage chat widget sends the question to the Backstage backend plugin.
2. The backend plugin adds the user headers, applies per-user limits and calls API Gateway `POST /query`.
3. The query Lambda checks the request, then runs the 1 answer path: freshness check, cost guard,
   generation and the Answer policy.
4. Generation embeds the question, searches the S3 Vectors index (hybrid), and calls Bedrock `Converse`.
5. The Answer policy checks grounding with Bedrock `ApplyGuardrail`, or refuses.
6. The Lambda writes the audit record, then returns the answer.

```mermaid
flowchart TD
  subgraph QP["Question path"]
    FP["Backstage frontend plugin"] --> BP["Backstage backend plugin<br/>per-user limits"]
    BP --> AG["API Gateway<br/>POST /query, POST /feedback"]
    AG --> QL["Query Lambda<br/>freshness, cost guard,<br/>generate, answer policy, audit"]
  end
  QL -->|"embedding, Converse,<br/>ApplyGuardrail"| BR["Amazon Bedrock<br/>Rerank only if configured,<br/>in eu-central-1"]
  QL -->|"QueryVectors, hybrid"| VI["S3 Vectors index"]
  QL -->|"reads and writes<br/>the last 6 turns"| CT["Conversation table"]
  QL -->|"reads pause, source records, Spend stop<br/>updates the daily counter"| RD["SystemStateTable"]
  QL -->|"writes"| WR["Audit log group"]
  QL -->|"POST /feedback"| FT["Feedback table"]
  subgraph OP["Ops path"]
    AL["CloudWatch alarms"] --> SNS["SNS OpsAlerts"]
    BU["AWS Budgets"] --> CB["Budget watcher"]
    CB --> KS["Spend stop item<br/>in SystemStateTable"]
  end
  FN["EventBridge Pipe FeedbackNotify<br/>1 email per report"]
  KS -.-> QL
  FT -.->|"stream,<br/>thumbs-down only"| FN
  FN --> SNS
```

Read next: [architecture.md](architecture.md) section 4 (the RAG stages) and
[The question path, end to end](architecture.md#the-question-path-end-to-end);
[failure-modes.md](failure-modes.md).

### Path 2: Sync

The sync copies configured pages into S3, then indexes them. It exists only when at least 1 source is configured. It
runs in dev on the source mock, not yet in production. Each source runs on its own:

1. A schedule starts 1 ImportSource execution per source at 03:00 and 12:00 UTC.
2. ImportSource takes the source lock, or skips this run.
3. It runs 1 child per project or space. Each child calls the importer until the project or space is done.
4. The cleanup Lambda removes the documents of projects and spaces that left the allowlist.
5. ImportSource sends 1 index request to the SQS queue.
6. A consumer Lambda starts 1 IndexSource run for the request.
7. IndexSource starts 1 Knowledge Base ingestion job and waits for it.
8. A clean job after a complete import commits the last complete sync and releases the source lock.

A failed run sends 1 email to `OpsAlerts`. The full story, with resume, failure endings, recovery and limits, is in
[The ingestion path, end to end](architecture.md#the-ingestion-path-end-to-end). The state diagrams are in
[diagrams.md](diagrams.md) section 6.

```mermaid
flowchart TD
  GL["GitLab Markdown"] --> EXG
  CF["Confluence pages"] --> EXC
  subgraph SG["Source gitlab"]
    SCG["EventBridge Scheduler<br/>03:00 and 12:00 UTC"] --> EAG["ImportSource<br/>1 execution"]
    EAG --> EXG["GitLab importer<br/>1 child per project"]
    EAG --> CLG["Cleanup Lambda"]
  end
  subgraph SC["Source confluence"]
    SCC["EventBridge Scheduler<br/>03:00 and 12:00 UTC"] --> EAC["ImportSource<br/>1 execution"]
    EAC --> EXC["Confluence importer<br/>1 child per space"]
    EAC --> CLC["Cleanup Lambda"]
  end
  EXG --> S3["S3 Corpus bucket"]
  EXC --> S3
  EAG -->|"acquire, drain, release"| LOCK["SystemStateTable<br/>source lock, last complete sync"]
  EAC -->|"acquire, drain, release"| LOCK
  EAG -->|"index request"| Q["SQS queue"]
  EAC -->|"index request"| Q
  Q --> CO["Consumer Lambda"] --> IS["IndexSource<br/>1 run per request"]
  IS -->|"take over, commit, release"| LOCK
  IS --> KB["Knowledge Base ingestion job<br/>S3 Vectors"]
  S3 -.-> KB
  EAG -.->|"failure email"| OPS["SNS OpsAlerts"]
  EAC -.->|"failure email"| OPS
  IS -.->|"failure email"| OPS
```

### Path 3: Ops

The ops path tells the Owner when something breaks, and stops spend at the money limit.

- CloudWatch alarms publish to the SNS topic `OpsAlerts`. Each alarm and its first action are in
  [RUNBOOK.md](../RUNBOOK.md).
- The monthly budget at 100 % starts the Budget watcher, which sets the Spend stop. The cost guard then answers 429
  until a person clears it. Why, and the values: [alternatives-and-cost.md](alternatives-and-cost.md) and `DEPLOYER.md`.
- The freshness alarm of each source fires after 22 h with no new last complete sync.
- A thumbs-down passes the Pipe `FeedbackNotify`, which sends 1 email per report to `OpsAlerts`.
- An optional schedule runs the Evaluation set through `/query` (context `evalSchedule`).

Read next: [RUNBOOK.md](../RUNBOOK.md), [failure-modes.md](failure-modes.md),
[architecture.md, CloudWatch alarms](architecture.md#cloudwatch-alarms), [diagrams.md](diagrams.md) section 7.

## Design choices

| Concern | Current design | Why |
|---|---|---|
| CDK shape | 2 stacks (ADR-0016). | Ingestion and Answering fail and deploy apart. |
| Chunking, embedding, vector store | Bedrock KB on S3 Vectors (ADR-0017), `SEMANTIC` chunking (ADR-0021). | No vector cluster to operate; OpenSearch is excluded on cost. |
| Hybrid search and reranking | Hybrid search on S3 Vectors through `QueryVectors`. Rerank is optional, in eu-central-1. | A KB on S3 Vectors has no hybrid search type, so the Lambda calls the index itself. eu-west-1 has no Bedrock reranker. |
| Answer generation | Behind `AnswerGeneration`. `ConverseGeneration` is the 1 production implementation. | A boundary interface, not a real choice of 2 (ADR-0012, D-203). |
| Sources | Custom import to S3 through 1 TypeScript scope run, 1 adapter per source. Confluence as rendered page HTML. No Jira, no attachments. | Bedrock KB has no GitLab connector; the Corpus bucket can be re-indexed. |
| Sync | 1 import per source, then 1 index request on SQS, then 1 index run (ADR-0022, D-265). | A source failure does not stop the other source. |
| Exact identifiers | No exact lookup. Hybrid search finds identifiers in the page text (ADR-0024). | The exact index added only optional links and much consistency work. |
| Operational storage | 3 DynamoDB tables: SystemStateTable, `ConversationTable`, `FeedbackTable` (ADR-0024). | The operational records use independent keys; the 2 data tables keep their own lifetimes. |
| Cost | Org-wide daily cap, Spend stop, Budget watcher on the monthly budget (ADR-0005, ADR-0007). | No per-team cost logic (AGENTS.md rule 6). |
| Cost scope | Both budgets filter on `user:project$rag-system` (`COST_TAG_FILTER`, `infra/config.ts`), and `buildApp()` tags every resource (ADR-0018). | Without the filter, another project in the account could set this system's Spend stop. Trade-off: the filter matches spend only after the `project` cost-allocation tag is active in the Billing console. Until then the budget never fires, with no warning. Activation is not retroactive and takes up to 24 h. |
| Grounding | 1 `AnswerPolicy` on every answer. The in-call guardrail does no grounding. | 1 refusal gate (AGENTS.md rule 5). |
| Access control | API mode `none` by default; no document-level ACL (ADR-0010, ADR-0019). | Corpus is employee-readable only. |
| KB resources | Every Bedrock KB is a native CloudFormation resource. | No custom resource for a KB (AGENTS.md rule 12). |

**AWS facts the design relies on.** A Bedrock KB on S3 Vectors caps custom metadata at 1 KB and 35 keys per vector,
not the raw S3 Vectors 2 KB and 50 keys. It has no `startsWith` or `stringContains` filter. Amazon Rerank and Cohere
Rerank do not list eu-west-1. Titan Text Embeddings V2 is supported for KB embeddings in eu-west-1. The `eu.` inference
profiles route only across EU Regions. `ApplyGuardrail` contextual grounding needs the source, the query and the
content to check. Model calls are metered by token; the budget still needs a real bill to confirm the estimate.

## Risks and open items

- **Access.** Mode `none`, as stated at the top of this page.
- **Data governance.** The audit log keeps the raw question and the source IP. Deletion is by automatic expiry, and
  only the Owner's AWS role reads the audit logs, feedback table and Corpus bucket (D-236). A project or space stays
  indexed while it is configured for import (D-269). See the
  [data-flow inventory](data-flow-inventory.md) for the remaining constraints.
- **Accuracy on the real corpus is unproven.** The Evaluation set has 28 starter cases over the sample corpus. The
  Deployer builds the real-corpus Evaluation set after the first sync (`DEPLOYER.md` section 5, check 8; D-226). The
  owner then sets the pass marks. The reranker is on: 100 candidates, top 20 to the model ([D-289](../decision-log.md#d-289)).
- **Cost.** Model token rates are estimates until the first real bill (ticket 02).
- **Production.** The destination account needs model access, configured sources, a protected GitLab CI run,
  Backstage-host proof and the operational drills. The live KB lifecycle must be proven again there (ticket 00f).
- **Lock-in and black-box tuning.** The managed service owns chunking, embedding and indexing. The Corpus bucket and
  the generation interface reduce the lock-in. The guardrails and the steps in the audit record give
  control around the box.

## Where to read next

| I want to… | Start here |
|---|---|
| Follow 1 question through the code | [code-tour.md](code-tour.md) |
| Find the file for a change, or understand the sync | [architecture.md](architecture.md) |
| See every diagram | [diagrams.md](diagrams.md) |
| Name things correctly | `GLOSSARY.md` |
| Know why a choice was made | [decision-log.md](../decision-log.md), `docs/adr/` (ADRs override prose) |
| Deploy or change settings | `DEPLOYER.md`, `infra/AGENTS.md`, [ci-pipeline.md](../ci-pipeline.md) |
| Act on an alarm | [RUNBOOK.md](../RUNBOOK.md) |
| Check personal data and retention | [data-flow-inventory.md](data-flow-inventory.md) |
| Run or change the Evaluation | `eval/AGENTS.md` |
| Change tests or architecture rules | `tests/AGENTS.md`, `tests/architecture/` |
| Call the API by hand | `bruno/README.md` |
| Reach the docs assistant from an AI coding tool (dev only) | [connect-ai-coding-tool.md](../connect-ai-coding-tool.md) |
| Pick the next ticket | The ticket files (in the repository, not on this site), [the plan](../plans/architecture-review-2026-11-plan.md) |
| Find any document | The [home page](../index.md) |

## References

- [Amazon Bedrock data source connectors](https://docs.aws.amazon.com/bedrock/latest/userguide/data-source-connectors.html)
- [Amazon S3 Vectors](https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors.html); [S3 Vectors with Bedrock KB](https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors-bedrock-kb.html); [S3 Vectors limitations](https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors-limitations.html)
- [CloudFormation Bedrock KnowledgeBase StorageConfiguration](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-properties-bedrock-knowledgebase-storageconfiguration.html)
- [Reranking Regions](https://docs.aws.amazon.com/bedrock/latest/userguide/rerank-supported.html); [KB supported models and Regions](https://docs.aws.amazon.com/bedrock/latest/userguide/knowledge-base-supported.html); [inference profiles](https://docs.aws.amazon.com/bedrock/latest/userguide/inference-profiles-support.html)
- [Amazon Bedrock pricing](https://aws.amazon.com/bedrock/pricing/)
