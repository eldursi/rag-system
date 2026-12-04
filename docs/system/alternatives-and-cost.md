# Alternatives and cost

This page is for the owner who judges the engine choice and the cost. It answers 3 questions:

1. Why did we build on a Bedrock Knowledge Base with S3 Vectors, and not on one of the AWS options?
2. What does a question cost, and what brakes limit the spend?
3. What keeps the documents fresh when a sync step fails?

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

**Owner decision (2026-11-18): stay on Knowledge Base plus S3 Vectors, to own the vector store.** REPO

| Topic | Decision | Source |
|---|---|---|
| Engine | KB plus S3 Vectors, chosen to own the vector store, not for cost. | Owner 2026-11-18; [ADR-0017](../adr/0017-owner-selects-s3-vectors-two-stack-target.md); D-149 |
| Managed KB | Closed. The store must be our own S3 vector bucket. The reason is owning the store, not cost. | [D-149](../decision-log.md#d-149), ADR-0017 amendment |
| Confluence connector | Since 2026-09-30, no new Confluence connector can feed a customer-managed KB. | D-149 |
| Amazon Q Business | Closed. | [D-149](../decision-log.md#d-149) |
| MCP | Only our own MCP server, later, not MVP. | [D-152](../decision-log.md#d-152) |
| Frameworks | None is banned by name. The code test of AGENTS.md rule 11 decides. | AGENTS.md rule 11 |
| Load | About 25 daily users. Production cap 125 questions a day. | `deployment/production.json` |
| EU data | Storage, vectors, embeddings and guardrails run in eu-west-1. Generation uses an `eu.` profile. | AGENTS.md rule 1 |
| Non-EU models | The deploy refuses a model whose destination Regions leave the EU. | `infra/model-region-check.ts` |

Reviews of 2026-11-25:

- [Why not native AWS](../research/why-not-native-aws-2026-11-25.md).
- [Why not X](../research/why-not-x-and-aws-samples-2026-11-25.md).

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
| **Bedrock Managed KB** | Hybrid search always on; a managed reranker (with the managed embedding model only); native connectors including Confluence; sync scheduling; your own KMS key. VERIFIED | It cannot use our S3 Vectors bucket (owner rule). AWS does not say where its managed models run, so the EU rule is unconfirmed. Price: about 4 USD per 1,000 agentic calls plus 5 USD per GB-month. VERIFIED | Closed by the owner ([D-149](../decision-log.md#d-149)); ADR-0017 |
| **KB on OpenSearch Serverless** | AWS documents KB hybrid search on RDS, OpenSearch Serverless and MongoDB, not on S3 Vectors. Our code calls the S3 Vectors hybrid query itself instead. The Confluence connector on a customer-managed KB works only with OpenSearch Serverless. VERIFIED | Classic OpenSearch Serverless had a standing cost, with or without questions. That did not fit about 100 users. Correction 2026-12-03: a collection group now accepts a minimum of 0 OCUs for indexing and for search, so idle compute can cost 0 (AWS docs: Managing capacity limits for Amazon OpenSearch Serverless, https://docs.aws.amazon.com/opensearch-service/latest/developerguide/serverless-scaling.html, read 2026-12-03). An OCU above the minimum costs 0.251 USD an hour in eu-west-1 (Price List API, read 2026-12-03: SKU `2YZ5SY9HGB8A5FTN` search, `DBZRWXD8CUQAHNXK` indexing). Whether a Bedrock KB works on a 0-OCU collection group is `[VERIFY: needs a test KB]`. The Confluence connector is closed to new customer-managed KBs since 2026-09-30. | ADR-0015 (archived) amendment (hybrid search facts); ADR-0017 (lowest running cost) |
| **Amazon Q Business** | Per-user permissions (Identity Center); connectors for Confluence, Jira, GitHub. VERIFIED | No GitLab connector; you cannot choose or pin the model; about 400 USD per month fixed at 100 users. AWS calls Quick Suite its "next evolution". VERIFIED | Closed by the owner ([D-149](../decision-log.md#d-149)) |
| **AWS sample: `aws-samples/bedrock-chat`** (and the Generative AI Application Builder solution) | Cognito sign-in with WAF; hybrid search through OpenSearch Serverless; multi-tenant KBs; WebSocket streaming. VERIFIED from each README | No cite-or-refuse gate, no Content pause and no hard Daily question cap.<br>By default, anyone with the URL can sign up.<br>It defaults Bedrock to us-east-1.<br>AWS support for the Application Builder ends 2027-02-28; AWS points to native Bedrock KB.<br>`aws-genai-llm-chatbot` is archived.<br>VERIFIED | AGENTS.md rule 11: a library earns its place by removing more code than it adds. |

Also checked: Amazon Kendra is closed to new customers. VERIFIED

**What would change the decision.** Only the owner reopens a closed option.

- The Managed KB reopens only if the owner drops the "own S3 vector bucket" rule ([D-149](../decision-log.md#d-149)).
- An agent loop reopens only with Evaluation set evidence and a new ADR ([D-142](../decision-log.md#d-142)).

### Accuracy evidence

- Anthropic measured 49 % fewer failed retrievals with contextual embeddings plus keyword search.
  With reranking added, it was 67 %. VERIFIED Their datasets, 2024, not ours.
- Our exact-ID lookup is retired ([D-268](../decision-log.md#d-268), ADR-0024). Their example failure ("Error code TS-999")
  now depends on the keyword (BM25) part of hybrid search, which matches the identifier in the page text. REPO
- Semantic against hybrid on our index, in dev: over 25 Evaluation set cases recall@12 is equal in every category.
  Exact-identifier recall@1 goes from 4 to 5, recall@5 from 7 to 8 (the A/B script has since been removed, D-235). REPO
- We have no measured comparison of 2 engines. ADR-0017 lists this as an accepted risk. The real-corpus Evaluation
  set (a Deployer step, `DEPLOYER.md` section 5, check 8; D-226) and the comparison tickets (14, 21) close it. REPO

## The cost model

This projection covers the answer path: 1 `Converse` call over a hybrid search (D-203, D-235). It replaces the estimates of
the removed `RetrieveAndGenerate` path. Prices are the AWS Price List API (`GetProducts`, eu-west-1, list
price, no free tier, no discount), read on **2026-12-01**.

**The production model is configuration** (`context.modelArn` is still `replace-me` in
`deployment/production.json`). This projection uses Claude Haiku 4.5 on the `eu.` profile, as in dev.

### Calls per question

REPO: `src/modules/answering/answer-policy.ts`, `src/implementations/bedrock/converse-generation.ts`,
`src/implementations/s3vectors/hybrid-retrieval.ts`.

| Call | First question, answered | Follow-up, answered | Refusal at gate 1 |
|---|---:|---:|---:|
| Titan Text Embeddings V2 `InvokeModel` (the question) | 1 | 1 | 1 |
| S3 Vectors `QueryVectors` (hybrid) | 1 | 1 | 1 |
| Converse rewrite (Haiku, no guardrail) | 0 | 1 | 0 |
| Converse answer (Haiku, input-output guardrail) | 1 | 1 | 1 |
| `ApplyGuardrail` contextual grounding | 1 | 1 | 0 |
| Converse non-answer check (Haiku) | 1 | 1 | 0 |

The input-output guardrail checks the question with content filters and the prompt-attack filter. It masks
personal data in the answer (`infra/constructs/query-guardrails.ts`).

### Token and text sizes: an upper bound

The dev answers of 2026-11-30 record latency and answer length only
(`.claude/reports/dev-answers-2026-11-30/`). So each size below is the largest size the code allows. INFERRED
CloudWatch holds measured token counts per Haiku call (`AWS/Bedrock` `InputTokenCount`, `OutputTokenCount`).
In the 14 days to 2026-12-03, across 4 dev model ids (641 calls with token data), the largest call had 5,231 input tokens and the
largest answer 412 output tokens. Both are under the bounds below (live dev, 2026-12-03, `GetMetricData`, statistic `Maximum`).

| Input | Upper bound | Derivation |
|---|---:|---|
| Question | 4,000 tokens | `MAX_QUERY_CHARS` = 4,000 (`src/modules/serving/handler.ts`), at most 1 token a character `[VERIFY: needs a token count of non-Latin text, for example Bedrock CountTokens]` for non-Latin text |
| Passages | 6,144 tokens | 12 passages (`numberOfResults`, `deployment/production.json`) × 512 tokens (`maxTokens`, `infra/constructs/s3-vectors-kb-construct.ts`). The KB counts with the embedding tokenizer, not the Claude one `[VERIFY: AWS docs name no tokenizer for maxTokens; needs a token count of a stored chunk]`. Passage titles are sent too (`[n] title` before each passage, code: `src/implementations/bedrock/converse-generation.ts:278`) and are not in this count |
| Answer system prompt | 363 tokens | 363 characters (`SYSTEM_PROMPT`, `converse-generation.ts`) |
| Answer output | 800 tokens | `generationMaxTokens` default (`contracts/query-settings.ts`) |
| Answer call input | 10,507 tokens | 363 + 6,144 + 4,000 |
| Earlier turns (follow-up) | 28,800 tokens | 6 turns (`conversationWindowTurns` default, D-273) × (4,000 + 800) |
| Follow-up answer call input | 39,307 tokens | 10,507 + 28,800 |
| Rewrite call | 33,021 in, 200 out | 221-character prompt + 28,800 + 4,000; `REWRITE_MAX_TOKENS` = 200 |
| Non-answer check | 5,250 in, 8 out | 408-character prompt + 4,000 + 800 + labels, rounded up; `maxTokens: 8` (`bedrock-non-answer-check.ts`) |
| Grounding check | 56 text units | Clamps in `guardrails-grounding.ts`: source 50 + query 1 + answer 5. AWS bills all 3: it counts "all the characters in the source, query, and model response" (Amazon Bedrock pricing, https://aws.amazon.com/bedrock/pricing/, read 2026-12-03) |
| Content and prompt-attack filters | 4 text units | 4,000 characters; 1 text unit = 1,000 characters |
| Personal-data masking | 5 text units | Correction 2026-12-03: masking runs in the Converse call on the whole answer (`converse-generation.ts:39`; `outputEnabled: true`, `infra/constructs/query-guardrails.ts:119`), before grounding. So the 5,000-character grounding clamp does not bound it. The bound is 800 output tokens × characters per token / 1,000: 5 units holds only at 6.25 characters a token or less `[VERIFY: needs characters per output token]` |

### Prices

| Item | Price (USD) | Unit | SKU (Price List API, eu-west-1) |
|---|---:|---|---|
| Claude Haiku 4.5 input, `eu.` profile | 1.10 | 1 million tokens | `Y5XUHY8VXAWRCZYQ` (`EU-MP:EU_InputTokenCount-Units`, "Regional") |
| Claude Haiku 4.5 output, `eu.` profile | 5.50 | 1 million tokens | `KNQVRYRHS3G7EDBA` (`EU-MP:EU_OutputTokenCount-Units`, "Regional") |
| Titan Text Embeddings V2 | 0.000026004 | 1,000 tokens | `3WCTR7VK48VUCXDZ` |
| Guardrail contextual grounding | 0.10 | 1,000 text units | `YHDM8CUH7R33FGFC` |
| Guardrail content filters (prompt attack is a content filter) | 0.15 | 1,000 text units | `DNBN6C5UR33R4K85` |
| Guardrail sensitive information (personal data) | 0.10 | 1,000 text units | `NPW68ZD7BGZPHCV6` (paid units). The free SKU `CBYZU98UJTTT7AGT` is the regex filter: its usage type is `EU-Guardrail-SensitiveInformationPolicyFreeUnitsConsumed` at 0 USD (Price List API, read 2026-12-03), and the pricing page lists "regular-expression sensitive information filters" as free (https://aws.amazon.com/bedrock/pricing/, read 2026-12-03) |
| S3 Vectors `QueryVectors` | 0.0025 | 1,000 requests | `ZKD7YDW4CCCFT4D4` |
| S3 Vectors storage | 0.06 | GB-month | `YETM5A6BS576AP85` |
| S3 Vectors PUT | 0.20 | GB put | `UE6SCDEFKZ5FG6ZE` |
| S3 Vectors query bytes returned | 0.01 | GB | `75VMCJJK9UG9PEZ7` |
| Lambda requests (x86) | 0.20 | 1 million requests | `B5V2RNHAWGVJBZD3` |
| Lambda compute (x86, first tier) | 0.0000166667 | GB-second | `SGGKTWDV7PGMPPSJ` |
| API Gateway REST requests (first 333 million) | 3.50 | 1 million requests | `97HEGEHSUXEP2W8Y` |
| DynamoDB on-demand reads | 0.1415 | 1 million read units | `3ERQSZWPAMX2JWHN` |
| DynamoDB on-demand writes | 0.705 | 1 million write units | `F4EZE5SAMS3D49NJ` |
| CloudWatch Logs ingestion (Standard) | 0.57 | GB | `KJBTQPDHW2H92B8Y` |
| CloudWatch Logs storage | 0.03 | GB-month | `M93YPPU987S2T6U9` |
| Step Functions Standard | 0.000025 | state transition | `XGGWEYVMS82UQ68Y` |

The `eu.` profile is a geographic cross-Region profile. AWS bills it at the "Regional" usage type: the
Global profile is about 10 % cheaper (1.00 and 5.00 USD), per the Bedrock user guide, "Global cross-Region
inference". VERIFIED

### Cost per question: upper bound

USD, from the sizes and prices above. INFERRED

| Item | Arithmetic | First question | Follow-up |
|---|---|---:|---:|
| Embedding | 4,000 / 1,000 × 0.000026004 | 0.000104 | 0.000104 |
| Rewrite | 33,021 × 1.10 / 1 M + 200 × 5.50 / 1 M | 0 | 0.037423 |
| Answer | 10,507 (follow-up: 39,307) × 1.10 / 1 M + 800 × 5.50 / 1 M | 0.015958 | 0.047638 |
| Content and prompt-attack filters | 4 × 0.15 / 1,000 | 0.000600 | 0.000600 |
| Personal-data masking | 5 × 0.10 / 1,000 | 0.000500 | 0.000500 |
| Grounding check | 56 × 0.10 / 1,000 | 0.005600 | 0.005600 |
| Non-answer check | 5,250 × 1.10 / 1 M + 8 × 5.50 / 1 M | 0.005819 | 0.005819 |
| `QueryVectors` | 1 × 0.0025 / 1,000 | 0.000003 | 0.000003 |
| Lambda | 0.5 GB (`QUERY_MEMORY_MB`) × 25 s (timeout) × 0.0000166667 + 1 request | 0.000209 | 0.000209 |
| API Gateway | 1 × 3.50 / 1 M | 0.000004 | 0.000004 |
| DynamoDB, cost guard | 1 read unit + 1 write unit | 0.000001 | 0.000001 |
| Audit record | 1,764 bytes (`audit-lisbon.json`, a refusal) × 0.57 / GB | 0.000001 | 0.000001 |
| **Total** | | **0.0288** | **0.0979** |

The Haiku calls make 76 % (first question) to 93 % (follow-up) of the total. The guardrail checks make
most of the rest. The measured Lambda time is lower: the longest recorded answer took 3.2 s (`latencyMs`
3,196, `q-escalation-21.json`), 0.000027 USD.

Not in the total:

- DynamoDB calls other than the cost guard (freshness, conversation). Each extra write
  unit a question adds 0.0026 USD a month at the cap. The number of units a question uses is `[VERIFY: needs a measured count]`.
- S3 Vectors bytes processed and returned. Processed bytes depend on the index size `[VERIFY: needs a measured size]`.
- Lambda log lines: 36,510 bytes for 81 invocations in 14 days, about 450 bytes a question, under 0.000001 USD
  (live dev, 2026-12-03: `AWS/Logs` `IncomingBytes` of the query Lambda log group, `AWS/Lambda` `Invocations`).
- Audit records: in dev, answered records are at most 1,664 bytes (23 records), refused records at most 1,449 bytes
  (25 records). So the 1,764-byte refusal above is larger than every dev record, and an answered record is not
  larger than it (live dev, 2026-12-03: `/rag/audit-retrieval`, 62 records of 2026-12-02 and 2026-12-03).
- Bedrock model invocation logging. It is off unless context `invocationLogging=on` (D-153). In dev it is off:
  `GetModelInvocationLoggingConfiguration` returns no configuration (live dev, 2026-12-03).

### Cost a month at the production cap

The cap is 125 questions a day (`dailyCap`, `deployment/production.json`): 3,750 questions in 30 days. INFERRED

| Mix | Arithmetic | USD a month |
|---|---|---:|
| Every question a first question, every size at its maximum | 3,750 × 0.028797 | 107.99 |
| Every question a follow-up with 6 full earlier turns | 3,750 × 0.097902 | 367.13 |

The real cost is lower: real questions and answers are far shorter than the maximum. The recorded answers
were 142 to 641 characters. A measured typical cost needs the token counts that Bedrock reports per call
(the `InputTokenCount` and `OutputTokenCount` metrics). That measurement is outstanding.

The production monthly budget is 263 USD (`monthlyBudgetUsd`). The first-question upper bound stays below it. The follow-up
upper bound at the 6-turn window does not: it is 367 USD. With the 3-turn window it was 248 USD. If real
follow-ups came near this bound, the Spend stop would stop answers at 100 % of the budget (D-273).

Fixed monthly items: outstanding. They depend on the production corpus size and its daily change rate,
which nobody has measured:

- S3 Vectors storage: 0.06 USD a GB-month.
- Ingestion, twice a day, of changed content only (SHA gate): embedding at 0.000026004 USD per 1,000
  tokens, S3 Vectors PUT at 0.20 USD a GB, and Step Functions at 0.000025 USD a state transition.
- DynamoDB storage: free for the first 25 GB-months.
- CloudWatch Logs storage: 0.03 USD a GB-month, 30-day retention.

For scale: dev tagged spend for 1 to 30 November 2026 was 1.17 USD (`cost-explorer-nov.json`, read
2026-11-30). Dev has 21 sample pages and few questions.

### Closed options, for comparison

From the pricing research of 2026-11-18. Not re-read on 2026-12-01.

- **Managed KB (closed):** about 4 USD per 1,000 agentic calls plus 5 USD per GB-month. VERIFIED
- **Q Business Lite (closed):** 402 USD a month, flat at 100 users. VERIFIED

## 3 cost brakes

[![The question path checks index age, the spend stop and the daily question cap before any model call](../assets/slides/cost-timeline.png)](../assets/slides/cost-timeline.png)

[View the steps](../assets/slides/cost-timeline.gif)

Why 3 brakes: billing data arrives hours late, so no budget can stop spend in real time. The daily question cap is the real-time brake.
The monthly budget is the slow brake. When it reaches 100 % actual, it sets the Spend stop. The Spend stop is 1 DynamoDB item that closes `/query` until a person clears it.
A person can also set it by hand at any time. All 3 brakes limit answers only. None of them limits the cost of the sync.

| Brake | Values | How it works | Where |
|---|---|---|---|
| **Daily question cap** | Context `dailyCap`, per UTC day. Values: `DEPLOYER.md`, "The file, filled". | Past the cap, the API returns 429 and `CapReachedAlarm` emails OpsAlerts. Each question costs 1 strongly consistent Spend stop read and 1 conditional counter update. It works from minute 1. | `deployment/production.json` (`dailyCap`); `DEFAULT_DAILY_CAP` (`contracts/query-settings.ts`); `DynamoCostGuard` (`src/implementations/dynamo/dynamo-cost-guard.ts`) |
| **Spend stop** | 1 DynamoDB item | It closes `/query`. Setting it by hand always works (`docs/RUNBOOK.md`, "Spend stop"). | `DynamoCostGuard.authorizeAnswer` |
| **Monthly budget that sets the Spend stop** | Context `monthlyBudgetUsd`, at least `dailyCap` × 30 × 0.07. Values: `DEPLOYER.md`, "The file, filled". The daily budget only emails. | Filtered on the `project` tag. Alerts at 50 % and 80 % actual and 100 % forecast. 100 % actual starts the Budget watcher, which sets the Spend stop. A Cost Anomaly alert at 10 USD only emails. | `deployment/production.json` (`monthlyBudgetUsd`); `infra/config.ts`; `infra/constructs/cost-control-construct.ts` |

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
| **Tagged spend shown in dev, not yet in production** | Cost Explorer shows tagged spend only for usage after the `project` tag is activated. In dev the tag is `Active` since 2026-11-25, and Cost Explorer shows `project$rag-system` 1.22 USD for November 2026 and 0.13 USD for 2026-12-01 to 2026-12-02 (live dev, 2026-12-03: `ListCostAllocationTags`, `GetCostAndUsage`). | Ticket 02; check the company account after its first month `[VERIFY: needs the company account]` |
| **Budget data lags** | Billing data arrives hours late, so a budget trips after the money is spent. The Daily question cap is the real-time brake. | INFERRED |
| **The sync is not capped** | The budget and the Spend stop close `/query` only. They do not stop import or indexing, so a large first sync still runs. | none |

## Sync resilience

The sync runs twice a day ([times](architecture.md#the-ingestion-path-end-to-end)). 2 Step Functions state machines run it.
ImportSource runs 1 execution per source and imports changed content. It then sends 1 index request, and IndexSource indexes the content.
Both machines use 1 source lock per source, with a fixed expiry and no renewal (D-265). The design is in [system diagrams](diagrams.md) and the [architecture reference](architecture.md).
The limits at company size are in [sync path at company size](non-functional-requirements.md#sync-path-at-company-size).

What keeps the sync going when something fails:

| # | Failure | What happens | Source |
|---|---|---|---|
| 1 | Nothing changed | Only changes are fetched. GitLab compares the stored commit with the new HEAD; Confluence compares page versions. An unchanged GitLab project costs 2 API calls. | `ingestion/core/gitlab-scope-adapter.ts` |
| 2 | 1 bad file | Transient errors are retried: 4 attempts, with a 180 s wait budget per importer call. A permanently bad file (not UTF-8) is held back until its content changes. A file that fails to read in 3 runs is held back too, and read again on every import. The source goes on. | `ingestion/core/retry.ts` |
| 3 | 1 project the token cannot read | The project is unreadable and keeps its documents. The answer carries `index.partial: true`. The other projects go on. If every project is unreadable, the import fails and sends 1 email. | `ingestion/core/scope-run.ts` |
| 4 | A large first sync | ImportSource saves 1 state file per project or space, after each batch of 25 documents, so a timeout loses at most 25 documents of work. The time of a first import of about 960 projects is not measured. It depends on `requestsPerMinute` and `concurrency`. | `failure-modes.md` D3.10; `SOURCE_IMPORT_DEFAULTS` (`infra/constructs/sync-timing.ts`) |
| 5 | An unsafe import | An unsafe import (a call that may still write, a removed project or space that cleanup had to skip, a failed Map Run or a cleanup error) marks the lock draining, waits 960 s, releases it and sends 1 email. Other failures release at once. | `infra/constructs/import-source-construct.ts` (`MarkDraining`, `DrainBeforeRelease`) |
| 6 | An over-cap metadata file | A metadata file is the small JSON file next to each document. Over 921 bytes or 30 keys, its document is held back as `metadata-over-budget`. Only that document fails, not the job. | `METADATA_MAX_BYTES`, `METADATA_MAX_KEYS` (`ingestion/core/metadata.ts`) |
| 7 | 1 source fails | Each source runs in its own ImportSource execution, so a GitLab failure cannot affect Confluence. An architecture test proves the separation. Live check L2 in dev (source mock, 2026-12-02) proves it: GitLab failed and Confluence succeeded. | `infra/constructs/import-source-construct.ts` |
| 8 | A job ends half-way | IndexSource writes the last complete sync and `partial` and deletes the source lock only after a clean job on a complete import. It does this in 1 DynamoDB transaction. Live check L1 in dev (source mock, 2026-12-02) passed. | `ingestion/aws/source-lock.ts`, `ingestion/handlers/finalise-index.ts` |
| 9 | Content is withdrawn | A label-only deprecation, a confirmed deletion and a held-back newer version stop being cited. A project the token can no longer list stays an Owner step (`docs/RUNBOOK.md`, "Withdrawn content"). | `docs/RUNBOOK.md` |
| 10 | The index is old | Past 48 hours (the `indexWarnAfterHours` default, `contracts/query-settings.ts`), every answer shows a warning. Only the Content pause blocks answers. | `src/implementations/dynamo/dynamo-freshness-check.ts` |

No webhook is used:

- With a twice-daily sync, a webhook adds a public route and a GitLab Premium dependency, and no speed.
- No AWS service has a GitLab connector, so the GitLab importer stays.

## Sources (read 2026-11-18)

- AWS Prescriptive Guidance: choosing a RAG option; AWS blog on Managed KB features and pricing
  (2026-11-12); Bedrock "create a Managed KB"; CloudFormation `KnowledgeBaseConfiguration` type `MANAGED`.
- Q Business connectors, Regions and pricing; Generative AI Application Builder architecture; Amazon
  Kendra index types.
- Anthropic: Contextual Retrieval (2024-09-19); Anthropic API prices; Bedrock Legacy models.
- GitHub READMEs: `bedrock-chat`, `generative-ai-application-builder-on-aws`, `aws-genai-llm-chatbot`,
  `generative-ai-cdk-constructs`.
- In this repo: D-149,
  [ADR-0015 (archived)](../archive/adr/0015-challenger-classic-kb-s3-vectors-bakeoff-decides.md),
  [ADR-0017](../adr/0017-owner-selects-s3-vectors-two-stack-target.md).
