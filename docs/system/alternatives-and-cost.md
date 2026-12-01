# Alternatives and cost

This page answers 2 questions:

1. Why did we build on a Bedrock Knowledge Base with S3 Vectors, and not on one of the AWS options?
2. What does it cost, what stops a runaway bill, and how do the documents stay fresh?

Prices are the pricing research of **2026-11-18**. Code facts match the code in this repository.

Each claim carries a label:

- **VERIFIED**: read on an AWS or Anthropic page on 2026-11-18.
- **REPO**: read in our code or ADRs.
- **INFERRED**: a calculation or judgement, with the reason given.
- `[VERIFY]`: not yet proven. Keep the mark until someone proves it.

Some words used below:

- A **Knowledge Base (KB)** is the Bedrock service that cuts documents into chunks and turns them into
  vectors. It also stores and searches them.
- **S3 Vectors** is the AWS store for vectors. Ours is a customer-managed KB on S3 Vectors in eu-west-1.
- A **Managed KB** is a newer Bedrock KB type. Bedrock picks and runs its vector store, so it cannot
  use our S3 Vectors bucket. The owner closed it as an option.
- **Hybrid search** combines keyword search with vector search. A **reranker** re-orders the
  retrieved passages by relevance.

## The decision

**Owner decision (2026-11-18): stay on Knowledge Base plus S3 Vectors, for cost.** REPO

| Topic | Decision | Source |
|---|---|---|
| Engine | KB plus S3 Vectors, chosen for cost. | Owner 2026-11-18; [managed-services review](../archive/research/managed-services-review-2026-11-18.md) |
| Managed KB | Closed. The store must be our own S3 vector bucket. The reason is owning the store, not cost. | [D-149](../decision-log.md#d-149), ADR-0017 amendment |
| Confluence connector | Since 2026-09-30, no new Confluence connector can feed a customer-managed KB. | [managed-services review](../archive/research/managed-services-review-2026-11-18.md) |
| Amazon Q Business | Closed. | [D-149](../decision-log.md#d-149) |
| MCP | Only our own MCP server, later, not MVP. | [D-152](../decision-log.md#d-152) |
| Frameworks | None is banned by name. The code test of AGENTS.md rule 11 decides. | AGENTS.md rule 11 |
| Load | About 25 daily users. Production cap 125 questions a day. | `deployment/production.json` |
| EU data | Storage, vectors, embeddings and guardrails run in eu-west-1. Generation uses an `eu.` profile. | AGENTS.md rule 1 |
| Non-EU models | The deploy refuses a model whose destination Regions leave the EU. | `infra/model-region-check.ts` |

Reviews of 2026-11-25:

- [Why not native AWS](../research/why-not-native-aws-2026-11-25.md).
- [Why not X](../research/why-not-x-and-aws-samples-2026-11-25.md).
- The measured cost of 1 question: [cost of 1 request](../archive/research/cost-per-request-2026-11-25.md).

How we compare (INFERRED):

- **Policy layer: stronger** than any AWS reference design. We have cite or refuse, the index age on every
  answer, a hard cost cap and an audit record.
- **Retrieval layer: closer** to the managed option. We have hybrid
  search on the S3 Vectors index itself. A reranker runs only when `rerankerModelArn` is set, which is off by default.

AWS's decision guide says: try Amazon Q Business first, then Bedrock Knowledge Bases, then a custom build.
VERIFIED We sit between the second and third options. The table gives the reason for each step away from Q
Business.

## Ours against the options

| Option | What it gives that we lack | Why we did not choose it | Decision |
|---|---|---|---|
| **Ours: KB on S3 Vectors** (`RagIngestionStack` + `RagRetrievalStack`) | n/a | Lowest running cost; plain CloudFormation; full control of the answer gate, cost cap and audit. Retrieval is hybrid (keyword plus vector), with no reranker by default. REPO | [ADR-0017](../adr/0017-owner-selects-s3-vectors-two-stack-target.md); owner 2026-11-18 |
| **Bedrock Managed KB** | Hybrid search always on; a managed reranker (with the managed embedding model only); native connectors including Confluence; sync scheduling; your own KMS key. VERIFIED | It cannot use our S3 Vectors bucket (owner rule: S3 Vectors in eu-west-1). AWS does not say where its own managed models run. So the EU rule is unconfirmed. Price: about 4 USD per 1,000 agentic calls plus 5 USD per GB-month. VERIFIED | Closed by the owner ([D-149](../decision-log.md#d-149)); ADR-0017 |
| **KB on OpenSearch Serverless** | Hybrid search through the KB. AWS documents KB hybrid search on RDS, OpenSearch Serverless and MongoDB, not on S3 Vectors. Our code calls the S3 Vectors hybrid query itself instead. The Confluence connector on a customer-managed KB works only with OpenSearch Serverless. VERIFIED | OpenSearch has a standing cost, with or without questions. That does not fit about 100 users. The Confluence connector is closed to new customer-managed KBs since 2026-09-30. The standing price was not re-checked on 2026-11-18 `[VERIFY]`. | ADR-0015 amendment (hybrid search facts); ADR-0017 (lowest running cost) |
| **Amazon Q Business** | Per-user permissions (Identity Center); connectors for Confluence, Jira, GitHub. VERIFIED | No GitLab connector; you cannot choose or pin the model; about 400 USD per month fixed at 100 users. AWS calls Quick Suite its "next evolution". VERIFIED | Closed by the owner ([D-149](../decision-log.md#d-149)) |
| **AWS sample: `aws-samples/bedrock-chat`** (and the Generative AI Application Builder solution) | Cognito sign-in with WAF; hybrid search through OpenSearch Serverless; multi-tenant KBs; WebSocket streaming. VERIFIED from each README | No cite-or-refuse gate, no Content pause and no hard Daily question cap.<br>By default, anyone with the URL can sign up.<br>It defaults Bedrock to us-east-1.<br>AWS support for the Application Builder ends 2027-02-28; AWS points to native Bedrock KB.<br>`aws-genai-llm-chatbot` is archived.<br>VERIFIED | AGENTS.md rule 11: a library earns its place by removing more code than it adds. |

Also checked: Amazon Kendra is closed to new customers. VERIFIED

**What would change the decision.** Only the owner reopens a closed option.

- The Managed KB reopens only if the owner drops the "own S3 vector bucket" rule ([D-149](../decision-log.md#d-149)).
- An agent loop reopens only with Evaluation set evidence and a new ADR ([D-142](../decision-log.md#d-142)).

### Accuracy evidence

- Anthropic measured 49 % fewer failed retrievals with contextual embeddings plus keyword search.
  With reranking added, it was 67 %. VERIFIED Their datasets, 2024, not ours.
- Our exact-ID lookup covers their example failure ("Error code TS-999") for known ID formats. REPO
- Semantic against hybrid on our index, in dev: over 25 Evaluation set cases recall@12 is equal in every category.
  Exact-identifier recall@1 goes from 4 to 5, recall@5 from 7 to 8 (the A/B script has since been removed, D-235). REPO
- We have no measured comparison of 2 engines. ADR-0017 lists this as an accepted risk. The real-corpus Evaluation
  set (a Deployer step, `DEPLOYER.md` section 5, check 8; D-226) and the comparison tickets (14, 21) close it. REPO

## The cost model

These estimates describe the removed `RetrieveAndGenerate` path. The current Converse path has not
been re-measured against them `[VERIFY]`. Use the estimates for comparison, not a current bill.

### Cost by volume

The chart shows the monthly cost in equal steps of 50 questions a day. The table is its data. INFERRED

**Colour key:** blue = ours, generation only; orange = ours, all-in; green = Managed KB (closed, shown for comparison only).

USD a month, by questions a day (30 days a month):

| Line | 0 | 50 | 100 | 125 (production cap) | 150 | 200 | 250 | 300 (old 100-user model) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| **Blue:** ours, generation only (0.0085 USD a question) | 0 | 12.8 | 25.5 | 31.9 | 38.3 | 51.0 | 63.8 | 76.5 |
| **Orange:** ours, all-in (0.0114 USD a question) | 0 | 17.1 | 34.2 | 42.8 | 51.3 | 68.4 | 85.5 | 102.6 |
| **Green:** Managed KB (0.006 USD a question + 5 USD storage) | 5.0 | 14.0 | 23.0 | 27.5 | 32.0 | 41.0 | 50.0 | 59.0 |

The 125 column is the production cap. It is in the table, not on the chart, so the chart keeps equal steps.

```mermaid
%%{init: {"xyChart": {"width": 640, "height": 400}, "themeVariables": {"xyChart": {"backgroundColor": "transparent", "titleColor": "var(--md-mermaid-label-fg-color)", "xAxisLabelColor": "var(--md-mermaid-label-fg-color)", "xAxisTitleColor": "var(--md-mermaid-label-fg-color)", "xAxisTickColor": "var(--md-mermaid-label-fg-color)", "xAxisLineColor": "var(--md-mermaid-label-fg-color)", "yAxisLabelColor": "var(--md-mermaid-label-fg-color)", "yAxisTitleColor": "var(--md-mermaid-label-fg-color)", "yAxisTickColor": "var(--md-mermaid-label-fg-color)", "yAxisLineColor": "var(--md-mermaid-label-fg-color)", "plotColorPalette": "#2563eb, #ea580c, #059669"}}}}%%
xychart-beta
  title "Monthly cost by questions a day (USD)"
  x-axis "Questions a day" ["none", "50", "100", "150", "200", "250", "300"]
  y-axis "USD a month" 0 --> 110
  line [0, 12.8, 25.5, 38.3, 51.0, 63.8, 76.5]
  line [0, 17.1, 34.2, 51.3, 68.4, 85.5, 102.6]
  line [5.0, 14.0, 23.0, 32.0, 41.0, 50.0, 59.0]
```

How each line is built (30 days a month):

| Line | Per question | Source |
|---|---|---|
| Blue | Claude Haiku 4.5: 6,000 input tokens at 1 USD and 500 output tokens at 5 USD per million | Pricing research 2026-11-18 |
| Orange | Model, grounding check, Lambda and storage | [Why not native AWS](../research/why-not-native-aws-2026-11-25.md), "Today, `RetrieveAndGenerate`" row |
| Green | 4 USD per 1,000 agentic calls; 2 retrievals at 1 USD per 1,000; 5 USD storage (1 GB corpus) | Pricing research 2026-11-18 |

Not in the chart, because they flatten the lines:

- **Q Business Lite (closed):** 402 USD a month, flat.
- **Production monthly budget:** 263 USD (`monthlyBudgetUsd`, `deployment/production.json`). At 0.0114 USD a question it trips
  at about 770 questions a day. INFERRED

Other estimates:

- The 2026-11-25 review puts a Managed KB with `Retrieve` + Converse at 0.0124 USD a question.
  That is 46.61 USD a month at the cap ([why not native AWS](../research/why-not-native-aws-2026-11-25.md)).
- At the expected 2,750 questions a month, ours costs about 31 USD.
- On the sample corpus, 1 question measured about 0.007 USD ([cost of 1 request](../archive/research/cost-per-request-2026-11-25.md)).
- The answer path is Converse with hybrid search. It adds 1 embedding and 1 `QueryVectors` per
  question, and 1 rewrite call per follow-up: about 0 USD a month at the dev cap `[VERIFY]`.

### Cost by model

Generation plus listed service fees, from the pricing research of 2026-11-18. The Managed KB and Q Business columns are closed
options, shown for comparison only. INFERRED

| Questions per month | Ours, Claude Haiku 5.5 | Ours, Claude Haiku 4.5 (the dev model) | Managed KB | Q Business Lite |
|---|---|---|---|---|
| 1,200 (code default cap, 40 a day) | 1.02 USD | 10.20 USD | 12.20 USD | 402 USD |
| 3,750 (production cap, 125 a day) | 3.19 USD | 31.88 USD | 27.50 USD | 402 USD |
| 9,000 (old model: 100 users, 3 questions a day) | 8 USD | 77 USD | 59 USD | 402 USD |

Assumptions:

| Item | Assumption | Status |
|---|---|---|
| Our tokens | 6,000 input and 500 output tokens a question, at the Anthropic list price. Cutting top-k from 12 to 6 roughly halves the input tokens. | INFERRED |
| Model prices | Haiku 5.5: 0.10 / 0.50 USD per million tokens. Haiku 4.5: 1 / 5 USD, so 10 times more. | VERIFIED (Anthropic); Bedrock EU price `[VERIFY]` |
| Dev model | The 5.x models answer "not available for this account" in dev. So dev runs Haiku 4.5. | REPO |
| Managed KB | 4 USD per 1,000 agentic calls; 2 retrievals at 1 USD per 1,000; 5 USD storage (1 GB corpus). | VERIFIED |
| Q Business | 3 USD per user plus 1 starter index unit (0.14 USD per hour). | VERIFIED |
| Left out | Guardrails, S3 Vectors storage and queries, embeddings at ingestion, Lambda. They are small and similar across options. | INFERRED |

At Haiku 4.5 prices, our generation costs more than the Managed KB at 3,750 and 9,000 questions. The Managed KB
stays out because it cannot use S3 Vectors (owner rule). The owner checks this trade.

## 3 cost brakes

The slide shows dated cost estimates. The current answer path has not been re-measured against them.

[![The question cap acts immediately and budget data arrives later](../assets/slides/cost-timeline.png)](../assets/slides/cost-timeline.png)

[View the steps](../assets/slides/cost-timeline.gif)

| Brake | Values | How it works | Where |
|---|---|---|---|
| **Daily question cap** | Context `dailyCap`, per UTC day. Values: `DEPLOYER.md`, "The file, filled". | Past the cap: 429, and `CapReachedAlarm` emails OpsAlerts. Each question costs 1 strongly consistent Spend stop read and 1 conditional counter update, with no transaction. Only a throttled update is retried, at most 2 times. It works from minute 1. | `deployment/production.json` (`dailyCap`); `DEFAULT_DAILY_CAP` (`infra/config.ts`); `DynamoCostGuard` (`src/implementations/dynamo/dynamo-cost-guard.ts`) |
| **Spend stop** | 1 DynamoDB item | It closes `/query`. Setting it by hand always works (`docs/RUNBOOK.md`, "Spend stop"). | `DynamoCostGuard.authorizeAnswer` |
| **Monthly budget that sets the Spend stop** | Context `monthlyBudgetUsd`, at least `dailyCap` × 30 × 0.07. Values: `DEPLOYER.md`, "The file, filled". The daily budget only emails. | Filtered on the `project` tag. Alerts at 50 % and 80 % actual and 100 % forecast. 100 % actual starts the Budget watcher, which sets the Spend stop. The daily budget and a Cost Anomaly alert at 10 USD only email. | `deployment/production.json` (`monthlyBudgetUsd`); `infra/config.ts`; `infra/constructs/cost-control-construct.ts` |

Other guards:

- API Gateway allows 3 requests per second (burst 10).
- The query Lambda runs at most 20 at once.
- The Backstage backend allows each User 1 question in flight and 10 per minute.
- A question has at most 4,000 characters.
- Generation uses temperature 0.2 and at most 800 output tokens (the `generationTemperature` and `generationMaxTokens` defaults, `contracts/query-settings.ts`).
- Model spend is tagged. CDK copies the `eu.` profile into a tagged application inference profile.

What is still missing:

| Gap | Detail | Next step |
|---|---|---|
| **Anonymous Users can spend the cap** | In mode `none` ([access](system-map.md#read-this-first-access-and-status)), any caller can use the org-wide cap. Mode `secret-header` is the control (ADR-0020). | Ticket 55 (caller fairness) |
| **Rejected requests still cost a little** | They read the freshness record and write an audit event. | Ticket 55 (caller fairness) |
| **Tagged spend not yet proven** | Cost Explorer shows tagged spend only for usage after the `project` tag is activated. | Ticket 02; `[VERIFY]` that it shows |
| **Budget data lags** | Billing data arrives hours late, so a budget trips after the money is spent. The Daily question cap is the real-time brake. | INFERRED |
| **Ingestion is not capped** | The budget alerts and the Spend stop do not stop a large first sync. | none |

## Sync resilience

The sync runs twice a day ([times](architecture.md#the-ingestion-path-end-to-end)). 2 Step Functions state
machines own it: ExportAll, then IngestAll. Each takes the Source lock in turn (1 item per
source). The limits at company size are in the picture
[sync path at company size](non-functional-requirements.md#sync-path-at-company-size).

What keeps the sync going when something fails:

| # | Failure | What happens | Source |
|---|---|---|---|
| 1 | Nothing changed | Only changes are fetched. GitLab compares the stored commit with the new HEAD; Confluence compares page versions. An unchanged GitLab project costs 2 API calls. | `ingestion/gitlab_export/adapter.py` |
| 2 | 1 bad file | Transient errors are retried: 4 attempts, 180 s wait budget per run. A permanently bad file is held back until its content changes. The source goes on. | `ingestion/common/retry.py` |
| 3 | 1 project the token cannot read | The project goes stale and keeps its documents. The answer carries `index.partial: true`. The other projects go on. | `ingestion/common/engine.py` |
| 4 | A large first sync | ExportAll splits each list into batches that fit half of 1 15-minute exporter call. It exports them 1 after the other. A batch saves its state every 200 documents, so a timeout loses little. A first GitLab import of about 960 projects is 48 batches: about 6 hours, at most 12 hours. | `failure-modes.md` D3.10; `exportBoundSeconds` (`infra/constructs/sync-timing.ts`) |
| 5 | 1 batch times out | Only that batch is incomplete. The later batches and the ingest still run. | `infra/constructs/sync-steps.ts` |
| 6 | An over-cap metadata file | A metadata file is the small JSON file next to each document. Over 921 bytes or 30 keys, its document is held back as `metadata-over-cap`. Only that document fails, not the job. | `METADATA_MAX_BYTES`, `METADATA_MAX_KEYS` (`ingestion/common/metadata.py`) |
| 7 | 1 source fails | A GitLab failure does not stop the Confluence branch. The GitLab failure path is proven live. The Confluence hand-on is proven by an architecture test only: dev has no Confluence space. | `infra/constructs/export-all-construct.ts` |
| 8 | A job ends half-way | The engine writes the last complete sync and `partial` and releases the Source lock only after a complete job. It does this in 1 DynamoDB transaction (proven live). | `ingestion/common/lock.py` |
| 9 | Content is withdrawn | A label-only deprecation, a confirmed deletion and a held-back newer version stop being cited. A project the token can no longer list stays an Owner step (`docs/RUNBOOK.md`, "Withdrawn content"). | `docs/RUNBOOK.md` |
| 10 | The index is old | Past 48 hours (the `indexWarnAfterHours` default, `contracts/query-settings.ts`), every answer shows a warning. Only the Content pause blocks answers. | `src/implementations/dynamo/dynamo-freshness-check.ts` |

No webhook is used:

- With a twice-daily batch, a webhook adds a public route and a GitLab Premium dependency, and no speed.
- No AWS service has a GitLab connector, so the GitLab exporter stays.

## Sources (read 2026-11-18)

- AWS Prescriptive Guidance: choosing a RAG option; AWS blog on Managed KB features and pricing
  (2026-11-12); Bedrock "create a Managed KB"; CloudFormation `KnowledgeBaseConfiguration` type `MANAGED`.
- Q Business connectors, Regions and pricing; Generative AI Application Builder architecture; Amazon
  Kendra index types.
- Anthropic: Contextual Retrieval (2024-09-19); Anthropic API prices; Bedrock Legacy models.
- GitHub READMEs: `bedrock-chat`, `generative-ai-application-builder-on-aws`, `aws-genai-llm-chatbot`,
  `generative-ai-cdk-constructs`.
- In this repo: [managed-services review](../archive/research/managed-services-review-2026-11-18.md),
  [ADR-0015](../archive/adr/0015-challenger-classic-kb-s3-vectors-bakeoff-decides.md),
  [ADR-0017](../adr/0017-owner-selects-s3-vectors-two-stack-target.md).
