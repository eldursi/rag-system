# Alternatives and cost

This page answers 2 questions:

1. Why did we build on a Bedrock Knowledge Base with S3 Vectors, and not on one of the AWS options?
2. What does it cost, what stops a runaway bill, and how do the documents stay fresh?

It came from tabs 6 and 7 of the retired System Map ([D-117](../decision-log.md#d-117)). Code facts
were checked at commit `03bb0f5` on 2026-11-18. Prices are the pricing research of **2026-11-18**.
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
| **Bedrock Managed KB** | Hybrid search always on; a managed reranker (with the managed embedding model only); native connectors including Confluence; sync scheduling; your own KMS key. VERIFIED | It cannot use our S3 Vectors bucket (owner rule: S3 Vectors in eu-west-1). AWS does not say where its own managed models run, so the EU rule is unconfirmed. Price: about 4 USD per 1,000 agentic calls plus 5 USD per GB-month. VERIFIED | ADR-0017; the managed-services review; [D-109](../decision-log.md#d-109) deleted our old Managed KB stack |
| **KB on OpenSearch Serverless** | Hybrid search through the KB (AWS documents KB hybrid search on RDS, OpenSearch Serverless and MongoDB, not on S3 Vectors). The Confluence connector on a customer-managed KB works only with OpenSearch Serverless. VERIFIED | OpenSearch has a standing cost whether or not anyone asks a question, which does not fit about 100 users. The Confluence connector is closed to new customer-managed KBs since 2026-09-30 anyway. The standing price was not re-checked on 2026-11-18 `[VERIFY]`. | ADR-0015 amendment (hybrid search facts); ADR-0017 (lowest running cost) |
| **Amazon Q Business** | Per-user permissions (Identity Center); connectors for Confluence, Jira, GitHub. VERIFIED | No GitLab connector; you cannot choose or pin the model; about 400 USD per month fixed at 100 users; AWS calls Quick Suite its "next evolution". VERIFIED | Owner 2026-11-18 (cost first); D-45 (models are configuration) |
| **AWS sample: `aws-samples/bedrock-chat`** (and the Generative AI Application Builder solution) | Cognito sign-in with WAF; hybrid search through OpenSearch Serverless; multi-tenant KBs; WebSocket streaming. VERIFIED from each README | It has no cite-or-refuse gate, no freshness gate and no hard query cap. Its default lets anyone with the URL sign up. It defaults Bedrock to us-east-1. AWS support for the Application Builder ends 2027-02-28, and AWS points to native Bedrock KB instead. `aws-genai-llm-chatbot` is archived. VERIFIED | ADR-0014 (no framework, no LangChain); AGENTS.md rule 11 |

Also checked: Amazon Kendra is closed to new customers. VERIFIED

**What would change the decision.** Ask AWS in writing where the Managed KB's own models run; they
must stay in the EU. Then run the 30-question cutover check as a scored A/B test on the same model.
The `AnswerGenerationPort` seam ([code tour](code-tour.md)) makes either result a configuration change.

### Accuracy evidence

- Anthropic measured 49 % fewer failed retrievals with contextual embeddings plus keyword search,
  and 67 % with reranking added. VERIFIED Their datasets, 2024, not ours.
- Our exact-ID lookup covers their example failure ("Error code TS-999") for known ID formats. REPO
- We have no measured comparison of 2 engines. ADR-0017 lists this as an accepted risk. The golden
  set (ticket 13) and the comparison tickets (14, 17, 21) close it. REPO

## The cost model

Monthly cost at 9,000 questions (100 users, 3 questions a day each). Generation plus listed service
fees, from the pricing research of 2026-11-18. INFERRED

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
| **Daily question cap** | 10 questions per UTC day by default; then 429 and `CapReachedAlarm` emails OpsAlerts. 1 atomic DynamoDB transaction counts each question; a conflicting transaction is retried, 3 attempts in all (D-105). It works from minute 1. Dev runs 40 since deploy 8 (dev only). | `DEFAULT_DAILY_CAP` (`infra/config.ts`); `DynamoCostGuard` (`src/adapters/dynamo/dynamo-cost-guard.ts`) |
| **Kill switch** | 1 DynamoDB item closes `/query`. A manual engage always works (`docs/RUNBOOK.md`, Emergency stop). | `DynamoCostGuard.authorizeAgenticCall` |
| **Monthly budget that trips the kill switch** | 50 USD per month, filtered on the `project` tag. Alerts at 50 % and 80 % actual and 100 % forecast; 100 % actual trips the circuit breaker, which engages the kill switch. A daily 20 USD budget and a Cost Anomaly alert at 10 USD only email (D-84). Silent until the `project` cost tag is active. | `infra/constructs/cost-control-construct.ts` |

Other guards: API Gateway allows 20 requests per second (burst 40); the query Lambda runs at most 20
at once; a question has at most 4,000 characters; generation uses temperature 0.2 and at most 800
output tokens (D-57). Model spend is tagged: CDK copies the `eu.` profile into a tagged application
inference profile (D-107).

What is still missing:

- **Anonymous callers can spend the cap.** In mode `none`, anyone with the URL can use the org-wide
  cap (review B1). Mode `secret-header` is the control (D-95); dev runs `none` until the owner decides.
  Caller fairness is ticket 55.
- **Rejected requests still cost a little.** They read the freshness record and write an audit event
  (review H4). Ticket 55.
- **Tagged spend not yet proven.** On 2026-11-18 the tag activation answered "Tag keys not found:
  project". Retry the next day, then allow up to 24 hours more (ticket 02).
- **Budget data lags.** Billing data arrives hours late, so a budget trips after the money is spent.
  The query cap is the real-time brake. INFERRED
- **Ingestion is not capped.** A large first sync is limited only by the budget.

## Sync resilience

The sync runs twice a day, at 03:00 and 15:00 UTC (`SYNC_SCHEDULE_HOURS_UTC`). 1 Step Functions state
machine owns it; the shared engine (`ingestion/common/engine.py`) takes a lease per source. These
properties keep it going when something fails:

1. **Only changes are fetched.** GitLab compares the stored commit with the new HEAD; Confluence
   compares page versions. An unchanged GitLab project costs 2 API calls (D-77).
2. **1 bad file does not stop a source.** Transient errors are retried (4 attempts, 180 s wait budget
   per run). A permanently bad file is quarantined until its content changes (D-61).
3. **1 bad project does not stop the others.** A project the token cannot read goes stale, keeps its
   documents, and the answer carries `index.partial: true` (D-74).
4. **A large first sync resumes.** The engine saves its state after each scope and starts no new
   scope with less than 90 s left (`BUDGET_RESERVE_MS`). The exporter runs up to 15 minutes. The next
   run skips finished scopes (D-96). 1 scope larger than 1 run still times out. Known limit: the
   listing of every scope runs before the first time check, so a first GitLab sync of about 960
   projects never finishes (ticket 69, design v4, not built; `failure-modes.md` D3.10).
5. **An over-cap sidecar fails 1 document, not the job.** A sidecar (the small JSON metadata file
   next to each document) over 921 bytes or 30 keys is quarantined as `sidecar-over-cap`
   (`SIDECAR_MAX_BYTES`, `SIDECAR_MAX_KEYS`, D-61 amendment).
6. **1 failed source hands on to the next.** A GitLab failure no longer stops the Confluence branch
   (D-98). The GitLab failure path is proven live; the Confluence hand-on is proven by a fitness test
   only, because dev has no Confluence space.
7. **The source record is committed once.** Only after a complete job does the engine write the
   watermark and `partial` and release the lease, in 1 DynamoDB transaction (D-70, proven live).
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
