# AWS blogs sweep, 2026-11-25

> **Closed: no single decision. This is a dated sweep; its findings fed D-109, D-121, D-133 and D-149.** This page is an archived record.

Research only. No code, no AWS write, no commit. Commit base: HEAD fc1f4bf.

## Method and limits

- The tool found posts through the public AWS blog directory feed, loaded in a Chrome tab. The feed ignores search words.
- The sweep read the title and excerpt of 8,100 posts from 2025-01-01 to 2026-11-25. It filtered them by keyword.
- About 100 posts matched the Bedrock, S3 Vectors, Step Functions and Lambda topics. About 75 matched the throttling, WAF and API Gateway topics.
- The tool opened 25 posts and read the key sentences of each. It did not read every paragraph. Treat each summary as the post's claim, not as a verified fact.
- Posts already cited in `docs/research` are not repeated here.
- No post from 2025 or 2026 in the feed has Backstage, Harmonix or "developer portal" in its title or excerpt. This is a title and excerpt search only.
- Items marked `[VERIFY]` need a check in the AWS documentation before use.

Row IDs come from [scalability-review-2026-11-25.md](../../research/scalability-review-2026-11-25.md).

## 1. Knowledge Base, S3 Vectors, data sources

### Introducing Amazon Bedrock Managed Knowledge Base
- Date: 2026-06-17
- URL: https://aws.amazon.com/blogs/aws/introducing-amazon-bedrock-managed-knowledge-base-for-faster-more-accurate-enterprise-ai-applications/
- Summary: A fully managed RAG pipeline. Launch connectors are S3, SharePoint, Confluence, Web Crawler, Google Drive and OneDrive. Regions include Europe (Dublin). Pricing has 2 parts: indexed data size and retrievals.
- What it means for us: adds, to ING-* (ING-9, ING-10). A native Confluence connector could replace our Confluence exporter and its scale problems. It does not cover GitLab. Our exporter has custom rules (D-121 allowlists, D-126 rendered HTML) that the connector may not match `[VERIFY]`. Cost is also unproven against S3 Vectors. Update 2026-11-26: Managed KB is closed (D-149).

### Amazon S3 Vectors now supports metadata pre-filtering for higher recall on filtered searches
- Date: 2026-09-30
- URL: https://aws.amazon.com/blogs/aws/amazon-s3-vectors-now-supports-metadata-pre-filtering-for-higher-recall-on-filtered-searches/
- Summary: S3 Vectors applies the metadata filter before the similarity search. It adds `$startsWith` for path prefixes. It costs nothing extra and needs no re-ingestion.
- What it means for us: adds, new idea. Filters by source or path prefix now keep recall. The post cites 2 KB of filterable metadata per vector. Our Knowledge Base caps custom metadata at 1 KB and 35 keys (AGENTS.md one-way doors, D-25, D-44), so the Knowledge Base limit still rules `[VERIFY]` that the Knowledge Base layer passes the new behaviour through.

### Selecting a vector store for Amazon Bedrock Knowledge Bases
- Date: 2026-09-17
- URL: https://aws.amazon.com/blogs/machine-learning/selecting-a-vector-store-for-amazon-bedrock-knowledge-bases/
- Summary: Compares vector stores by use case. OpenSearch Serverless gives low-millisecond latency for thousands of concurrent queries. S3 Vectors gives sub-second queries at up to 90% lower storage cost.
- What it means for us: confirms the S3 Vectors choice for a low-QPS internal tool (KB-11). The post gives a reason to move to OpenSearch only if peak concurrency grows far past 15 questions per second.

### Evaluate models or RAG systems using Amazon Bedrock Evaluations, now generally available
- Date: 2025-04-04
- URL: https://aws.amazon.com/blogs/machine-learning/evaluate-models-or-rag-systems-using-amazon-bedrock-evaluations-now-generally-available/
- Summary: RAG evaluation jobs for Retrieve and RetrieveAndGenerate. New metrics: citation precision and citation coverage. A dataset entry uses `referenceResponses`.
- What it means for us: adds to the eval harness (D-107 area, `eval/`). Citation precision and coverage match our grounding gate goals. The open question stays in the decision log: is Bedrock evaluation available in eu-west-1 `[VERIFY]`.

### Multi-tenancy in RAG applications in a single Amazon Bedrock Knowledge Base with metadata filtering
- Date: 2025-04-07
- URL: https://aws.amazon.com/blogs/machine-learning/multi-tenancy-in-rag-applications-in-a-single-amazon-bedrock-knowledge-base-with-metadata-filtering/
- Summary: Uses S3 folder layout plus metadata filters to separate tenants in one knowledge base.
- What it means for us: confirms that per-source filters by prefix work (rule 7). It does not add document-level access control, which rule 7 excludes.

## 2. Ingestion at scale: Step Functions and Lambda

### Processing Amazon S3 objects at scale with AWS Step Functions Distributed Map S3 prefix
- Date: 2025-10-24
- URL: https://aws.amazon.com/blogs/compute/processing-amazon-s3-objects-at-scale-with-aws-step-functions-distributed-map-s3-prefix/
- Summary: A Distributed Map reads objects from an S3 prefix with an `ItemReader`. It starts child workflows in parallel.
- What it means for us: confirms ING-9 (JSONL plan in S3, `ItemReader`, `ItemBatcher`).

### Orchestrating big data processing with AWS Step Functions Distributed Map
- Date: 2025-11-04
- URL: https://aws.amazon.com/blogs/compute/orchestrating-big-data-processing-with-aws-step-functions-distributed-map/
- Summary: Distributed Map reads Athena manifests and Parquet files directly. The default is up to 10,000 parallel child executions. Each child has its own history. New CloudWatch metrics show Distributed Map usage.
- What it means for us: adds to ING-9. The 10,000 default is far above our need, so set `MaxConcurrency` low to respect the GitLab pacer (D-61). The new metrics can feed an alarm.

### Build multi-step applications and AI workflows with AWS Lambda durable functions
- Date: 2025-12-02
- URL: https://aws.amazon.com/blogs/aws/build-multi-step-applications-and-ai-workflows-with-aws-lambda-durable-functions/
- Summary: A Lambda function checkpoints its steps and replays after a failure. It can wait up to 1 year with no compute charge.
- What it means for us: adds, new idea, for ING-1 and ING-10. A durable function could run one long export with checkpoints, in place of a batch timeout. D-133 chose Step Functions machines, so this is an option, not a fix. Replay means a step can run twice, so exporter steps must stay idempotent.

### Best practices for Lambda durable functions using a fraud detection example
- Date: 2026-03-23
- URL: https://aws.amazon.com/blogs/compute/best-practices-for-lambda-durable-functions-using-a-fraud-detection-example/
- Summary: Design idempotent steps. Use external idempotency keys or the at-most-once step semantics.
- What it means for us: adds to ING-1. Our engine already saves state every 200 documents, which is the same idea.

### AWS Lambda Durable Functions observability with OpenTelemetry
- Date: 2026-11-19
- URL: https://aws.amazon.com/blogs/compute/aws-lambda-durable-functions-observability-with-opentelemetry/
- Summary: Each invocation of a durable execution makes its own trace. A plugin joins them.
- What it means for us: adds to ING-4 only if we adopt durable functions. No action now.

## 3. Query path: capacity, streaming, limits

### Building responsive APIs with Amazon API Gateway response streaming
- Date: 2025-11-19
- URL: https://aws.amazon.com/blogs/compute/building-responsive-apis-with-amazon-api-gateway-response-streaming/
- Summary: REST APIs can stream responses. Payloads can pass 10 MB. Requests can run up to 15 minutes. It works with Lambda proxy integration, HTTP proxy and private integrations.
- What it means for us: adds to KB-10 and UI-4. Our API Gateway REST API and Lambda proxy fit. We can send progress events with no API change of type. The raw-token rule of KB-10 stays: send the answer only after `AnswerPolicy.finalise`. The query Lambda needs a streaming handler `[VERIFY]`. The current 29 s integration limit (UI-8) stops being a hard cap.

### Building an AI gateway to Amazon Bedrock with Amazon API Gateway
- Date: 2025-11-19
- URL: https://aws.amazon.com/blogs/architecture/building-an-ai-gateway-to-amazon-bedrock-with-amazon-api-gateway/
- Summary: Dynatrace pattern. API Gateway fronts Bedrock with JWT checks, usage quotas, throttling, canary releases and WAF.
- What it means for us: confirms KB-3 and UI-2. A usage plan keyed by API key can give a per-client quota. Our users share one proxy secret, so a per-user key needs the `x-rag-user` hash. A WAF rate-based rule can aggregate on a custom header such as `x-rag-user` `[VERIFY]`.

### Configure rate limits for AI traffic on AgentCore gateway
- Date: 2026-08-06
- URL: https://aws.amazon.com/blogs/machine-learning/configure-rate-limits-for-ai-traffic-on-agentcore-gateway/
- Summary: Per-user limits on requests per minute, concurrent connections and token throughput.
- What it means for us: adds, new idea, to UI-2. It shows the 3 limits we want: requests, in-flight and tokens. AgentCore gateway is a new component, so the Backstage router bucket in UI-2 stays simpler.

### New Amazon Bedrock service tiers help you match AI workload performance with cost
- Date: 2025-11-18
- URL: https://aws.amazon.com/blogs/aws/new-amazon-bedrock-service-tiers-help-you-match-ai-workload-performance-with-cost/
- Summary: Three tiers: Priority, Standard and Flex. Flex has lower price and longer latency. The post lists model evaluations as a Flex use case.
- What it means for us: adds, new idea, to KB-9 and KB-2. Priority could ease throttling at peak. Flex could cut the cost of the eval runs and the answerability judge if latency allows. Support for our model and for `eu.` profiles is unproven `[VERIFY]`.

### Unlocking AI flexibility in Europe: a guide to cross-Region inference for EU data processing and model access
- Date: 2026-06-08
- URL: https://aws.amazon.com/blogs/machine-learning/unlocking-ai-flexibility-in-europe-a-guide-to-cross-region-inference-for-eu-data-processing-and-model-access/
- Summary: EU inference profiles route within EU Regions to use wide capacity.
- What it means for us: confirms rule 1 and D-107. Capacity in the `eu.` profile is already pooled, so KB-9 gains come from quotas, not from a profile change.

### Securing Amazon Bedrock cross-Region inference: geographic and global
- Date: 2026-01-13
- URL: https://aws.amazon.com/blogs/machine-learning/securing-amazon-bedrock-cross-region-inference-geographic-and-global/
- Summary: Geographic profiles keep processing in a geography. Global profiles route to Regions worldwide.
- What it means for us: confirms that `assertEuModelArn` must keep refusing `global.` profiles (AGENTS.md rule 1).

### Optimizing cost and latency with Amazon Bedrock prompt caching
- Date: 2026-09-15
- URL: https://aws.amazon.com/blogs/machine-learning/optimizing-cost-and-latency-with-amazon-bedrock-prompt-caching/
- Summary: Explicit `cachePoint` through the Converse API. Up to 4 checkpoints, a 512-token minimum prefix, TTL of 5 minutes or 1 hour. The post covers open-weight models such as Mistral Large 3.
- What it means for us: adds, new idea, to KB-1 and KB-11. Caching fits only the `GENERATION_PATH=converse` path (D-100), not `RetrieveAndGenerate`. Our generation prompt is a fixed prefix, but the retrieved passages change per question, so the gain is small. The numbers do not apply to Claude Haiku 4.5 until checked `[VERIFY]`.

### Rate-limiting calls to Amazon DynamoDB using Python Boto3, Part 2: Distributed Coordination
- Date: 2025-11-13
- URL: https://aws.amazon.com/blogs/database/rate-limiting-calls-to-amazon-dynamodb-using-python-boto3-part-2-distributed-coordination/
- Summary: Clients share a summary object and lower their local rate when shared use is too high.
- What it means for us: weak add to ING-6 (pacer) and KB-5. It targets DynamoDB call rates, not our model quotas. No action.

## 4. Cost control and answer checks

### Managing Amazon Bedrock costs end to end: a playbook for FinOps and platform teams
- Date: 2026-10-30
- URL: https://aws.amazon.com/blogs/machine-learning/managing-amazon-bedrock-costs-end-to-end-a-playbook-for-finops-and-platform-teams/
- Summary: A 5-stage loop: attribute, observe, enforce, optimize, review. Budgets need hard blocks where risk demands them.
- What it means for us: confirms AGENTS.md rule 6 (cost cap with a hard block, D-94 alarms). No contradiction.

### Introducing granular cost attribution for Amazon Bedrock
- Date: 2026-04-17
- URL: https://aws.amazon.com/blogs/machine-learning/introducing-granular-cost-attribution-for-amazon-bedrock/
- Summary: Bedrock attributes inference cost to the IAM principal. Cost allocation tags group cost by team or project in Cost Explorer.
- What it means for us: adds, new idea. Our budget uses the `user:project$rag-system` tag filter. Per-principal attribution could split query, judge and eval cost with no code change `[VERIFY]` in eu-west-1.

### Effective cost optimization strategies for Amazon Bedrock
- Date: 2025-06-10
- URL: https://aws.amazon.com/blogs/machine-learning/effective-cost-optimization-strategies-for-amazon-bedrock/
- Summary: Tagging, model choice, caching, batch and Knowledge Base tuning.
- What it means for us: confirms rule 6. It lists nothing new for us beyond the posts above.

### Minimize AI hallucinations and deliver up to 99% verification accuracy with Automated Reasoning checks
- Date: 2025-08-06
- URL: https://aws.amazon.com/blogs/aws/minimize-ai-hallucinations-and-deliver-up-to-99-verification-accuracy-with-automated-reasoning-checks-now-available/
- Summary: A Guardrails policy that checks answers against formal rules from a domain model.
- What it means for us: new idea, low value. It checks rules you write, not source passages. Our contextual grounding check (rule 5) stays the gate.

## 5. Chat assistants and portals

### Create AI-powered chat assistants for your enterprise with AWS Quick
- Date: 2025-12-09
- URL: https://aws.amazon.com/blogs/machine-learning/create-ai-powered-chat-assistants-for-your-enterprise-with-amazon-quick-suite/
- Summary: Chat agents in AWS Quick built from identity, instructions and knowledge layers.
- What it means for us: new idea, low value. It is a different UI, not Backstage. It does not change UI-* rows. No Backstage or Harmonix post exists in the 2025-2026 feed by title or excerpt.

## Top 5 takeaways, ranked by impact

1. **Managed Knowledge Base now has a Confluence connector and a Dublin Region (2026-06-17).** It may remove the Confluence exporter and its ING-1, ING-3, ING-10 risks. Run a cost and fidelity test against D-121 and D-126 first. GitLab stays on the custom exporter. Update 2026-11-26: Managed KB is closed (D-149).
2. **API Gateway REST response streaming (2025-11-19).** It allows progress events and removes the 29 s limit with no API type change. It supports KB-10, UI-4 and UI-8. Keep the answer-after-gate rule.
3. **Bedrock service tiers (2025-11-18).** Priority may ease peak throttling (KB-9). Flex may cut judge and eval cost. Check `eu.` support first.
4. **Step Functions Distributed Map and Lambda durable functions.** Distributed Map confirms ING-9. Set `MaxConcurrency` low. Durable functions are an alternative for ING-1 and ING-10, not a replacement for D-133.
5. **Per-user limits through API Gateway usage plans or a WAF rate rule on `x-rag-user` (UI-2), plus per-principal cost attribution.** Both add a second layer behind the Backstage router bucket. Verify the WAF custom-key option before use.

## Posts that contradict a decision

No post contradicts a numbered decision in `docs/decision-log.md`. Two decisions rest on a premise that changed. Review them:

- **D-127 and D-109** (managed-KB engine and custom resource deleted): their reasons were old Managed KB limits. Managed KB now has a Confluence connector and a Dublin Region. D-109 already says a future Managed KB uses `AWS::Bedrock::KnowledgeBase` with `Type: MANAGED`. Treat takeaway 1 as a new decision candidate, not a reversal.
- **D-133** (sync machines with no time budget): durable functions are a valid alternative. They do not show D-133 is wrong.
