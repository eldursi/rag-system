# Alternatives and cost

This page answers 2 questions:

1. Why did we build on a Bedrock Knowledge Base with S3 Vectors, and not on one of the AWS options?
2. What does it cost, what stops a runaway bill, and how do the documents stay fresh?

Code facts were first checked at commit `03bb0f5` on 2026-11-18. Later changes (to 2026-11-25) are included, but their rows carry no separate stamp. Prices are the pricing research of **2026-11-18**.
Each claim carries a label:

- **VERIFIED**: read on an AWS or Anthropic page on 2026-11-18.
- **REPO**: read in our code or ADRs.
- **INFERRED**: a calculation or judgement, with the reason given.
- `[VERIFY]`: not yet proven. Keep the mark until someone proves it.

Some words used below:

- A **Knowledge Base (KB)** is the Bedrock service that cuts documents into chunks, turns them into
  vectors, stores them and searches them.
- **S3 Vectors** is the AWS store for vectors. Ours is a customer-managed KB on S3 Vectors in eu-west-1.
- A **Managed KB** is a newer Bedrock KB type. Bedrock picks and runs its vector store, so it cannot
  use our S3 Vectors bucket.
- **Hybrid search** combines keyword search with vector search. A **reranker** re-orders the
  retrieved passages by relevance.

## The decision

**Owner decision (2026-11-18): stay on Knowledge Base plus S3 Vectors, for cost.** The
[managed-services review](../research/managed-services-review-2026-11-18.md) confirms it: a Managed
KB cannot use our S3 Vectors bucket, and since 2026-09-30 no new Confluence connector can feed a
customer-managed KB. Data stays in the EU: storage, vectors, embeddings and guardrails run in
eu-west-1, and generation uses an `eu.` profile. The deploy refuses any model whose destination
Regions leave the EU (D-45, D-56). REPO

**Update 2026-11-25.** The owner closed 2 options and set the load:

- **Managed KB: closed.** The store must be our own S3 vector bucket ([D-149](../decision-log.md#d-149)). The reason
  is owning the store, not cost ([D-148](../decision-log.md#d-148), ADR-0017 amendment).
- **Amazon Q Business: closed** ([D-149](../decision-log.md#d-149)).
- **MCP:** only our own MCP server, later, not MVP ([D-152](../decision-log.md#d-152), ticket 76).
- **Frameworks:** none is banned by name; AGENTS.md rule 11's code test decides ([D-151](../decision-log.md#d-151)).
- **Load:** about 25 daily users, production cap 125 questions a day ([D-147](../decision-log.md#d-147)).

The independent reviews of that day: [why not native AWS](../research/why-not-native-aws-2026-11-25.md) and
[why not X](../research/why-not-x-and-aws-samples-2026-11-25.md). The measured cost of 1 question:
[cost of 1 request](../research/cost-per-request-2026-11-25.md).

Our policy layer is stronger than any AWS reference design: cite or refuse, the index age on every
answer, a hard cost cap, an audit record. Our retrieval layer is weaker than the managed option: no
hybrid search, and the reranker is only on the Converse path, which is off. INFERRED

AWS's own decision guide says to try Amazon Q Business first, then Bedrock Knowledge Bases, then a
custom build. VERIFIED We sit between the second and third options. The table gives the reason for
each step away from Q Business.

## Ours against the options

| Option | What it gives that we lack | Why we did not choose it | Decision |
|---|---|---|---|
| **Ours: KB on S3 Vectors** (`RagIngestionStack` + `RagRetrievalStack`) | n/a | Lowest running cost; plain CloudFormation; full control of the answer gate, cost cap and audit. Retrieval is semantic only. REPO | [ADR-0017](../adr/0017-owner-selects-s3-vectors-two-stack-target.md); owner 2026-11-18 |
| **Bedrock Managed KB** | Hybrid search always on; a managed reranker (with the managed embedding model only); native connectors including Confluence; sync scheduling; your own KMS key. VERIFIED | It cannot use our S3 Vectors bucket (owner rule: S3 Vectors in eu-west-1). AWS does not say where its own managed models run, so the EU rule is unconfirmed. Price: about 4 USD per 1,000 agentic calls plus 5 USD per GB-month. VERIFIED | Closed by the owner ([D-149](../decision-log.md#d-149)); ADR-0017 |
| **KB on OpenSearch Serverless** | Hybrid search through the KB (AWS documents KB hybrid search on RDS, OpenSearch Serverless and MongoDB, not on S3 Vectors). The Confluence connector on a customer-managed KB works only with OpenSearch Serverless. VERIFIED | OpenSearch has a standing cost whether or not anyone asks a question, which does not fit about 100 users. The Confluence connector is closed to new customer-managed KBs since 2026-09-30 anyway. The standing price was not re-checked on 2026-11-18 `[VERIFY]`. | ADR-0015 amendment (hybrid search facts); ADR-0017 (lowest running cost) |
| **Amazon Q Business** | Per-user permissions (Identity Center); connectors for Confluence, Jira, GitHub. VERIFIED | No GitLab connector; you cannot choose or pin the model; about 400 USD per month fixed at 100 users; AWS calls Quick Suite its "next evolution". VERIFIED | Closed by the owner ([D-149](../decision-log.md#d-149)); D-45 (models are configuration) |
| **AWS sample: `aws-samples/bedrock-chat`** (and the Generative AI Application Builder solution) | Cognito sign-in with WAF; hybrid search through OpenSearch Serverless; multi-tenant KBs; WebSocket streaming. VERIFIED from each README | It has no cite-or-refuse gate, no freshness gate and no hard query cap. Its default lets anyone with the URL sign up. It defaults Bedrock to us-east-1. AWS support for the Application Builder ends 2027-02-28, and AWS points to native Bedrock KB instead. `aws-genai-llm-chatbot` is archived. VERIFIED | AGENTS.md rule 11: a library earns its place by removing more code than it adds ([D-151](../decision-log.md#d-151) removed the LangChain ban of ADR-0014) |

Also checked: Amazon Kendra is closed to new customers. VERIFIED

**What would change the decision.** Only the owner reopens a closed option. The Managed KB reopens only if
the owner drops the requirement that the store is our own S3 vector bucket ([D-149](../decision-log.md#d-149)).
An agent loop reopens only with golden-set evidence and a new ADR ([D-142](../decision-log.md#d-142)).

### Accuracy evidence

- Anthropic measured 49 % fewer failed retrievals with contextual embeddings plus keyword search,
  and 67 % with reranking added. VERIFIED Their datasets, 2024, not ours.
- Our exact-ID lookup covers their example failure ("Error code TS-999") for known ID formats. REPO
- We have no measured comparison of 2 engines. ADR-0017 lists this as an accepted risk. The golden
  set (ticket 13) and the comparison tickets (14, 21) close it. REPO

## The cost model

Monthly cost at 9,000 questions (100 users, 3 questions a day each). Generation plus listed service
fees, from the pricing research of 2026-11-18. INFERRED

*Update 2026-11-25:* the owner now expects about 25 daily users ([D-147](../decision-log.md#d-147)): about 31 USD a
month at 2,750 questions, grounding check included (estimate,
[why not native AWS](../research/why-not-native-aws-2026-11-25.md)). On the sample corpus, 1 question measured about
0.007 USD ([cost of 1 request](../research/cost-per-request-2026-11-25.md)). The table below keeps the 100-user model
of 2026-11-18.

| Questions per month | Ours, Claude Haiku 5.5 | Ours, Claude Haiku 4.5 (the dev model) | Managed KB | Q Business Lite |
|---|---|---|---|---|
| 300 (the 10 per day cap) | 0.26 USD | 2.55 USD | 7 USD | 402 USD |
| 9,000 | 8 USD | 77 USD | 59 USD | 402 USD |
| 60,000 (a planned cap) | 51 USD | 510 USD | 365 USD | 402 USD |

Assumptions:

- Ours: 6,000 input and 500 output tokens per question at the Anthropic list price. Haiku 5.5 costs
  0.10 USD / 0.50 USD per million tokens; Haiku 4.5 costs 1 USD / 5 USD, so 10 times more. The Bedrock
  EU price is unconfirmed `[VERIFY]`. Cutting top-k from 12 to 6 roughly halves the input tokens.
- The 5.x models answer "not available for this account" in the dev account (live probe,
  2026-11-18), so dev runs Haiku 4.5.
- Managed KB: 4 USD per 1,000 agentic calls, 2 retrievals at 1 USD per 1,000, and 5 USD storage
  (1 GB corpus).
- Q Business: 3 USD per user plus 1 starter index unit (0.14 USD per hour).
- Left out because they are small and similar across options: guardrails, S3 Vectors storage and
  queries, embeddings at ingestion, Lambda.

At Haiku 4.5 prices our generation costs more than the Managed KB line at 9,000 questions. The Managed
KB stays out of scope because it cannot use S3 Vectors (owner rule). The owner checks this trade.

## 3 cost brakes

| Brake | How it works | Where |
|---|---|---|
| **Daily question cap** | 10 questions per UTC day by default; then 429 and `CapReachedAlarm` emails OpsAlerts. 1 strongly consistent kill-switch read and 1 conditional counter update count each question, with no transaction; only a throttled update is retried, at most 2 times (D-138). It works from minute 1. Dev runs 40 (dev only). | `DEFAULT_DAILY_CAP` (`infra/config.ts`); `DynamoCostGuard` (`src/adapters/dynamo/dynamo-cost-guard.ts`) |
| **Kill switch** | 1 DynamoDB item closes `/query`. A manual engage always works (`docs/RUNBOOK.md`, Emergency stop). | `DynamoCostGuard.authorizeAgenticCall` |
| **Monthly budget that trips the kill switch** | 50 USD per month, filtered on the `project` tag. Alerts at 50 % and 80 % actual and 100 % forecast; 100 % actual trips the circuit breaker, which engages the kill switch. A daily 20 USD budget and a Cost Anomaly alert at 10 USD only email (D-84). The `project` cost tag is active since 2026-11-25. | `infra/constructs/cost-control-construct.ts` |

Other guards:

- API Gateway allows 3 requests per second (burst 10, D-139, D-141).
- The query Lambda runs at most 20 at once.
- The Backstage backend allows each user 1 question in flight and 10 per minute.
- A question has at most 4,000 characters.
- Generation uses temperature 0.2 and at most 800
  output tokens (D-57).

Model spend is tagged. CDK copies the `eu.` profile into a tagged application
inference profile (D-107).

What is still missing:

- **Anonymous callers can spend the cap.** In mode `none`, anyone with the URL can use the org-wide
  cap (review B1). Mode `secret-header` is the control (D-95); dev runs `none` until the owner decides.
  Caller fairness is ticket 55.
- **Rejected requests still cost a little.** They read the freshness record and write an audit event
  (review H4). Ticket 55.
- **Tagged spend not yet proven.** The `project` cost tag is active since 2026-11-25. Tagged spend
  appears in Cost Explorer only for usage after activation (ticket 02). [VERIFY] that it shows.
- **Budget data lags.** Billing data arrives hours late, so a budget trips after the money is spent.
  The query cap is the real-time brake. INFERRED
- **Ingestion is not capped.** A large first sync is limited only by the budget.

## Sync resilience

The sync runs twice a day, at 03:00 and 12:00 UTC (`SYNC_SCHEDULE_HOURS_UTC`). 2 Step Functions state
machines own it (ExportAll, then IngestAll; D-133); each takes its own hold on the source's lock, the 1 item per source. These
properties keep it going when something fails:

1. **Only changes are fetched.** GitLab compares the stored commit with the new HEAD; Confluence
   compares page versions. An unchanged GitLab project costs 2 API calls (D-77).
2. **1 bad file does not stop a source.** Transient errors are retried (4 attempts, 180 s wait budget
   per run). A permanently bad file is quarantined until its content changes (D-61).
3. **1 bad project does not stop the others.** A project the token cannot read goes stale, keeps its
   documents, and the answer carries `index.partial: true` (D-74).
4. **A large first sync ends in 1 run.** ExportAll splits each list into batches that fit half of 1
   15-minute exporter call and exports them 1 after the other (design 69, D-133). A batch saves its
   state every 200 documents, so a timeout loses little and the next run goes on. A first GitLab
   import of about 960 projects is 48 batches, about 6 hours (`failure-modes.md` D3.10).
5. **An over-cap sidecar fails 1 document, not the job.** A sidecar (the small JSON metadata file
   next to each document) over 921 bytes or 30 keys is quarantined as `sidecar-over-cap`
   (`SIDECAR_MAX_BYTES`, `SIDECAR_MAX_KEYS`, D-61 amendment).
6. **1 failed source hands on to the next.** A GitLab failure does not stop the Confluence branch
   (D-98). The GitLab failure path is proven live; the Confluence hand-on is proven by a fitness test
   only, because dev has no Confluence space.
7. **The source record is committed once.** Only after a complete job does the engine write the
   watermark and `partial` and remove the lock, in 1 DynamoDB transaction (D-70, proven live).
8. **Withdrawn content stops being cited.** A label-only deprecation, a confirmed deletion and a
   quarantined newer version are handled (D-101). A project the token can no longer list stays an
   operator step (`docs/RUNBOOK.md`, "Withdrawn content").
9. **A stale index answers and warns.** Past 48 hours (`DEFAULT_INDEX_WARN_AFTER_HOURS`) every answer
   shows a warning; only the operator pause blocks answers (D-75, D-78).

No webhook is used: with a twice-daily batch it would add a public route and a GitLab Premium
dependency, and no speed. No AWS service has a GitLab connector, so the GitLab exporter stays.

## Sources (read 2026-11-18)

- AWS Prescriptive Guidance: choosing a RAG option; AWS blog on Managed KB features and pricing
  (2026-11-12); Bedrock "create a Managed KB"; CloudFormation `KnowledgeBaseConfiguration` type `MANAGED`.
- Q Business connectors, Regions and pricing; Generative AI Application Builder architecture; Amazon
  Kendra index types.
- Anthropic: Contextual Retrieval (2024-09-19); Anthropic API prices; Bedrock Legacy models.
- GitHub READMEs: `bedrock-chat`, `generative-ai-application-builder-on-aws`, `aws-genai-llm-chatbot`,
  `generative-ai-cdk-constructs`.
- In this repo: [managed-services review](../research/managed-services-review-2026-11-18.md),
  [ADR-0015](../adr/0015-challenger-classic-kb-s3-vectors-bakeoff-decides.md),
  [ADR-0017](../adr/0017-owner-selects-s3-vectors-two-stack-target.md).
