# Services

Every cloud service, model and SaaS integration this system uses, with the concrete resources
declared in the CDK stacks and the file that declares them.

Everything is pinned to **`eu-west-1`** (invariant #1, asserted in every stack constructor and in
`infra/config.ts`). CloudFront and AWS Budgets are global services used from the regional stacks.

> **Current-state boundary.** This inventory is read from the current CDK/runtime source. It does
> not prove that any named resource exists in an AWS account. Deployment status and remaining
> acceptance work are in [`docs/decision-log.md`](../decision-log.md).

## Stacks

| Stack (CFN name) | Built by | Role |
|---|---|---|
| `RagIngestionStack` | `infra/ingestion-stack.ts` | Target engine - corpus, exporters, **S3 Vectors KB**, the 2 sync machines and their schedule, shared ops SNS |
| `RagRetrievalStack` | `infra/retrieval-stack.ts` | Target engine - `/query` + `/feedback`, cost guard, guardrail, audit, the feedback email (D-167) |
| `RagDocsStack` | `infra/web-stack.ts` | Published MkDocs site (added only by `--context docsStack=true`; needs `site/`) |

---

## AWS services

### 1. Amazon Bedrock — Knowledge Bases (the vector store)

**Target engine - a classic `VECTOR` Bedrock Knowledge Base backed by Amazon S3 Vectors.**
Declared in `infra/constructs/s3-vectors-kb-construct.ts`, fully native CloudFormation:

| Logical ID | Resource | Detail |
|---|---|---|
| `VectorBucket` | `AWS::S3Vectors::VectorBucket` (`CfnVectorBucket`) | The vector store. Deletes only when empty |
| `VectorIndex` | `AWS::S3Vectors::Index` (`CfnIndex`) | `dataType: float32`, `dimension: 1024`, `distanceMetric: cosine`; `nonFilterableMetadataKeys: ['AMAZON_BEDROCK_TEXT','AMAZON_BEDROCK_METADATA','url','title','commit']`. Full-text (BM25) search on `AMAZON_BEDROCK_TEXT`, set by `TextSearchConfig` ([D-180](../decision-log.md#d-180)) |
| `TextSearchConfig` | `AwsCustomResource` (CDK-provided Lambda, `installLatestAwsSdk: true`, log group `TextSearchConfigLogs`) | Calls S3 Vectors `UpdateMetadataConfiguration` to add the full-text field on the index. Its role may call only that action, on this index. The CloudFormation update handler for this field fails in eu-west-1, so the custom resource stands in until it works (D-180) |
| `KnowledgeBase` | `AWS::Bedrock::KnowledgeBase` | name **`rag-s3v-kb`**, `type: VECTOR`, `storageConfiguration.type: S3_VECTORS`; embedding model from context `embeddingModelArn`, default Titan Text Embeddings V2 ([D-104](../decision-log.md#d-104), a one-way door) |
| `KbRole` | IAM role assumed by `bedrock.amazonaws.com` (scoped by `aws:SourceAccount` and `ArnLike aws:SourceArn` on `knowledge-base/*`, D-144) | `s3vectors:` Get/List/Put/Query/DeleteVectors + GetVectorBucket/GetIndex on this bucket+index; `bedrock:InvokeModel` on the embedding model; S3 read on the indexed prefixes only |
| `CorpusDataSource-gitlab` | `AWS::Bedrock::DataSource` | name `rag-s3v-kb-s3-gitlab-sem`, inclusion prefix `gitlab/` |
| `CorpusDataSource-confluence` | `AWS::Bedrock::DataSource` | name `rag-s3v-kb-s3-confluence-sem`, inclusion prefix `confluence/` |

One data source **per prefix** because the classic S3 data source accepts at most one inclusion
prefix. Both use `dataDeletionPolicy: DELETE` and `SEMANTIC` chunking (`maxTokens: 512`,
`bufferSize: 1`, `breakpointPercentileThreshold: 95`; ADR-0021, D-128). Chunking is a one-way door
after data-source creation; a change must also change the `-sem` name suffix.

> There is **no OpenSearch Serverless collection, no Aurora/pgvector, no Pinecone**. The vector store
> is S3 Vectors, and `docs/17_secrets_and_tokens.md` states it explicitly: "No OpenSearch / reranker
> credentials". Hybrid search (keyword plus vector) runs on the S3 Vectors index itself (`QueryVectors`,
> D-180). The optional Rerank step on the Converse path (D-100) is a Bedrock API call under the query
> role, not a separate store or credential.

### 2. Amazon Bedrock — Guardrails
A guardrail is a Bedrock filter that checks text. There are 2, both in
`infra/constructs/query-api-construct.ts`.

- **Grounding guardrail.** `Guardrail` (`CfnGuardrail`, name `rag-grounding-guardrail-s3-vectors`)
  with a single `contextualGroundingPolicyConfig` filter
  `{ type: 'GROUNDING', threshold: 0.7 (overridable), action: 'BLOCK', enabled: true }`, plus
  `GuardrailVersion` (`CfnGuardrailVersion`). Used only post-answer via `ApplyGuardrail`
  (`src/adapters/bedrock/guardrails-grounding.ts`): one grounding check per answer. No retrieval call
  attaches it in-call ([D-49](../decision-log.md#d-49)).
- **Input-output guardrail** ([D-99](../decision-log.md#d-99)).
  `InputOutputGuardrail` (name `rag-input-output-guardrail-s3-vectors`) plus `InputOutputGuardrailVersion`. It checks the question for prompt
  attacks (HIGH) and 5 kinds of harmful content (BLOCK; sexual and hate HIGH, violence, insults and misconduct
  MEDIUM, D-125). It masks 6 types of personal data in the
  answer (ANONYMIZE; not names, D-118; not emails, phones or usernames, D-125). D-125 is in dev since 2026-11-25. It has no grounding filter. `S3VectorsRetrieval` sends it with each
  RetrieveAndGenerate call (`IO_GUARDRAIL_ID`, `IO_GUARDRAIL_VERSION`). `ConverseGeneration` sends it in
  each answer `Converse` call, with only the question as guard content ([D-180](../decision-log.md#d-180)).

Context `guardrailTier` sets the tier: `classic` (default) or `standard`. `standard` adds the EU
guardrail profile `eu.guardrail.v1:0` (`crossRegionConfig`) to both guardrails, and gives the
query role `bedrock:ApplyGuardrail` on that profile in each EU destination Region. CloudFormation
has no tier setting for the contextual-grounding filter, so grounding stays Classic on `standard`.
Each version description names the tier, so a tier change cuts new versions.

### 3. Amazon Bedrock — Agent Runtime & Runtime APIs
- `RetrieveAndGenerate` - `src/adapters/bedrock/s3-vectors-retrieval.ts`, the rollback path since
  [D-180](../decision-log.md#d-180) (context `generationPath=retrieve-and-generate`). It sets
  `orchestrationConfiguration.queryTransformationConfiguration.type = 'QUERY_DECOMPOSITION'` when enabled.
  A follow-up question sends the caller's `sessionId`, so Bedrock continues that conversation
  ([D-120](../decision-log.md#d-120)). When Bedrock refuses the session id, the adapter asks once more
  without it, inside the same cost-guard unit ([D-122](../decision-log.md#d-122)). The search settings it
  shares with the Converse path are in `src/adapters/bedrock/knowledge-base-retrieval.ts` (top-k and a
  `notEquals` metadata filter on `deprecated` for freshness).
- `ApplyGuardrail`, `Converse` - `src/adapters/bedrock/{guardrails-grounding,bedrock-answerability}.ts`.
- `Converse`, `Rerank`, and `Retrieve` with `retrievalMode=semantic` - `src/adapters/bedrock/converse-generation.ts`,
  the default path (context `generationPath=converse`, [D-100](../decision-log.md#d-100), D-180). `Converse`
  carries the input-output guardrail. A follow-up adds 1 `Converse` call that rewrites the question
  (`ANSWERABILITY_MODEL_ARN`, else `MODEL_ARN`). `Rerank` runs only when
  `rerankerModelArn` is set, through a client pinned to eu-central-1 (`RERANK_REGION`,
  `src/adapters/bedrock/client.ts`): eu-west-1 has no Rerank. `bedrock:Rerank` has no resource
  type, so the query role gets it on `*`, and only when a reranker is set.
- `InvokeModel` on the Knowledge Base's embedding model (`EMBEDDING_MODEL_ARN`) - `src/adapters/s3vectors/hybrid-retrieval.ts`,
  in mode `hybrid` (the default on Converse, D-180): 1 embedding of the question per request.
- `StartIngestionJob`, `GetIngestionJob` - `infra/constructs/ingest-all-construct.ts` (IngestAll). A
  `ConflictException` or `ServiceQuotaExceededException` from `StartIngestionJob` is retried
  (`KB_BUSY_RETRY`), then the source is skipped; no code calls `ListIngestionJobs`.

### 4. Amazon S3
| Logical ID | Stack / file | Purpose |
|---|---|---|
| `CorpusBucket` | `RagIngestionStack` (`infra/ingestion-stack.ts`) | The evidence spine. Prefixes: `gitlab/` and `confluence/` (indexed), `ingestion-state/` (SHA manifests). `S3_MANAGED` encryption, `BLOCK_ALL` public access, `enforceSSL`, auto-delete only in dev. In `RagIngestionStack` it is versioned, and old versions expire after 30 days ([D-105](../decision-log.md#d-105)). Versioning cannot be turned off later, only suspended |
| `SeedCorpus` | RagIngestionStack, conditional | `BucketDeployment` of `sample-corpus/` to `gitlab/meridian/handbook` - dev only, and only while no real GitLab projects are configured |
| `Site/Bucket` | `RagDocsStack` (`infra/constructs/static-site-construct.ts`) | Private origin bucket for the docs site |

### 5. Amazon S3 Vectors
See §1 - `CfnVectorBucket` + `CfnIndex` in `infra/constructs/s3-vectors-kb-construct.ts`. This is the
system's vector database. The query Lambda calls `QueryVectors` on the index directly in mode `hybrid`
(`src/adapters/s3vectors/hybrid-retrieval.ts`, [D-180](../decision-log.md#d-180)): the query vector plus a
full-text query on `AMAZON_BEDROCK_TEXT`, fused by S3 Vectors with RRF, with `deprecated` pages filtered out.
While the full-text field is `BUILDING`, it runs vector-only and the audit record says `hybridFallback: true`.
`deploy:review` reads the index mode with the SDK (`GetIndex`) and refuses a production index that is not
`ENHANCED` (`indexModeVerdict`, `scripts/deploy-production.ts`).

### 6. Amazon DynamoDB
All `PAY_PER_REQUEST`. Partition key `pk` (string), except `ConversationTable` (`sessionId`).

| Logical ID | Stack / file | Purpose |
|---|---|---|
| `CostTable` | `RagRetrievalStack` | Org-wide query counter + the kill-switch item (`pk='killswitch'`); `ttl` expires daily-counter items after two days. Each fresh guarded execution increments atomically through `src/adapters/dynamo/dynamo-cost-guard.ts`. It also holds the feedback email's daily counter, `pk = notify-cap#<UTC date>` (`src/adapters/dynamo/dynamo-notify-cap.ts`, D-167) |
| `ExactIndexTable` | `RagIngestionStack` | Exact-lookup index, key value `kind#value` (`src/adapters/dynamo/dynamo-exact-lookup.ts`) |
| `FreshnessTable` | `RagIngestionStack`, imported by `RagRetrievalStack` | Per-source complete-index watermark, latched urgent-withdrawal pause and source lock (`lock#<source>`, design 69). Query admission batch-reads it strongly consistently and blocks answering only when the operator pause is set; a missing, stale (older than `indexWarnAfterHours`, default 48) or partial watermark answers and reports itself in `index` ([D-75](../decision-log.md#d-75)). |
| `FeedbackTable` | `RagRetrievalStack` only | One item per answer (`pk = traceId`) for `/feedback` verdicts, harvested into the eval golden set. An item can hold an optional `category` on a 👎 (D-155). `ttl` expires it after 30 days (`src/adapters/dynamo/dynamo-feedback.ts`). A `NEW_AND_OLD_IMAGES` stream feeds `FeedbackNotify/Fn` (D-167) |
| `ConversationTable` | `RagRetrievalStack` only | Follow-ups on the Converse path ([D-180](../decision-log.md#d-180)): 1 item per session (`sessionId`), the last 3 turns, `ttl` 24 h after the last turn (`src/adapters/dynamo/dynamo-conversation-store.ts`). The query role has only `GetItem` and `PutItem` on it. No point-in-time recovery |

### 7. AWS Lambda
| Logical ID | Runtime | File | Purpose |
|---|---|---|---|
| `QueryApi/QueryFn` | `NODEJS_24_X`, 25 s, 512 MB, reserved concurrency 20 | `infra/constructs/query-api-construct.ts` → `src/adapters/serving/entry.ts` | The composed app: `/query` + `/feedback`; its application deadline reserves four seconds for auditing. |
| `QueryApi/UiFn` | `NODEJS_24_X`, 10 s, 128 MB | same → `infra/ui/handler.mjs` | Static query console on `GET /`, stdlib-only, no SDK, so it shares the API's one URL. **Dev only**: absent from the production template |
| `CostControl/CircuitBreaker` | `NODEJS_24_X`, 30 s | `infra/constructs/cost-control-construct.ts` → `infra/lambdas/circuit-breaker/index.ts` | Validated Budgets notification → writes the kill-switch item |
| `FeedbackNotify/Fn` (`FeedbackNotifyFn`) | `NODEJS_24_X`, 30 s, 256 MB | `infra/constructs/feedback-notify-construct.ts` → `src/adapters/notify/feedback-notify-entry.ts` | The feedback email (D-167). The `FeedbackTable` stream starts it only for `verdict = down`: batch 25, window 300 s, 2 retries, `LATEST`. 1 email per batch to `OpsAlerts`, at most 25 a UTC day. A failed batch goes to `FeedbackNotify/FailureQueue` |
| `Ingestion/ExportFn` | `PYTHON_3_14`, 15 min (`SYNC_TIMING.exporterLambdaTimeout`), 512 MB, reserved concurrency 1 | `infra/constructs/ingestion-construct.ts` → `ingestion/gitlab_export/handler.py` | GitLab export, invoked by ExportAll and IngestAll with 1 protocol action at a time (`ingestion/common/protocol.py`). Saves the sync state every 200 documents; no time budget (design 69, D-133) |
| `ConfluenceIngestion/ExportFn` | `PYTHON_3_14`, 15 min, 512 MB, reserved concurrency 1 | `infra/constructs/confluence-ingestion-construct.ts` → `ingestion/confluence_export/handler.py` | Confluence page export, invoked the same way when spaces are configured |
| `EvaluationSchedule/Runner` | `NODEJS_24_X`, 15 min | `infra/constructs/evaluation-schedule-construct.ts` → `infra/lambdas/eval-runner/index.ts` | Opt-in (context `evalSchedule`, D-83): runs the golden set through `/query` and reads the audit records |
| `SeedCorpus` / `Site/Deploy` handlers | CDK-provided | `aws-s3-deployment` | Asset uploads |
| `AwsCustomResource` provider | CDK-provided | `infra/constructs/invocation-logging-construct.ts` (`aws-cdk-lib/custom-resources`) | Opt-in (context `invocationLogging=on`, D-153): calls `PutModelInvocationLoggingConfiguration` |
| `AwsCustomResource` provider (`TextSearchConfig`) | CDK-provided | `infra/constructs/s3-vectors-kb-construct.ts` | Always: calls S3 Vectors `UpdateMetadataConfiguration` to turn on full-text search on the index (D-180) |

The 2 Python Lambdas share `infra/constructs/python-export-lambda.ts` (helper function, not an L3
construct, deliberately - so logical IDs of the stateful log groups never move).

### 8. Amazon API Gateway (REST)
`infra/constructs/query-api-construct.ts`: `QueryApi/QueryApi` - `RestApi` named
`rag-query-api-s3-vectors`, stage `prod`,
throttling 3 req/s steady / 10 burst, below the 20 Lambda slots (D-139, D-141). Routes: `POST /query`, `POST /feedback` (always), `GET /` (console, dev only: not in the production template). CORS is **off by default**. When `allowedOrigins` contains
exact HTTP(S) origins, API Gateway exposes POST/OPTIONS preflight and the Lambda independently
enforces the same origin list. The preflight allows the headers `x-idempotency-key` and
`x-rag-session-id` (follow-up questions, D-120); wildcard origins are rejected.
There is **no access control** on the API: no resource policy, no IP allowlist (ADR-0019). `AuthorizationType.NONE` on every method - there is no Cognito,
no authorizer, no WAF. Backstage is the intended route, not an enforced boundary. The optional
`apiProtection` mode `secret-header` (ADR-0020, D-95) adds a check in the Lambda, not in API
Gateway. A request without the right `x-rag-proxy-secret` header gets 403 `request/forbidden`.

### 9. Amazon CloudWatch Logs
- Audit sink: `/rag/audit-retrieval` belongs to
  `RagRetrievalStack`. Target audit and operational logs retain for **one month**. Written by
  `src/adapters/cloudwatch/cloudwatch-audit-log.ts`.
- Operational groups: every Lambda and both sync machines get an explicit `ONE_MONTH` group via
  `opsLogGroup()` (`infra/constructs/log-retention.ts`) rather than the deprecated `logRetention` prop.
- **Vended log delivery from the Knowledge Base**: `KbLogs` (log group), `KbLogSource`
  (`CfnDeliverySource`, `logType: APPLICATION_LOGS`, named `<stackName>-kb-logs`), `KbLogDest`
  (`CfnDeliveryDestination`), `KbLogDelivery` (`CfnDelivery`) - `infra/constructs/s3-vectors-kb-construct.ts`.
- `KbIngestionFailures` - `MetricFilter` on
  `$.event.resource_statistics.number_of_resources_failed`, namespace **`RagIngestion`**, metric
  **`KbDocumentIngestionFailures`**.
- Opt-in Bedrock model invocation logging (context `invocationLogging=on`, D-153): log group
  `/rag/bedrock-invocations`, 30 days, encrypted with its own KMS key, with a data-protection policy that
  masks personal data on read. A Bedrock delivery role writes to it. `infra/constructs/invocation-logging-construct.ts`.

### 10. Amazon CloudWatch (alarms)
Via `opsAlarm()` (`infra/constructs/ops-alarm.ts`), each wired to the ops SNS topic on both ALARM and OK.
The ids below are the logical ids pinned in `tests/fitness/alarm-names.fitness.test.ts`.

- `RagIngestionStack` (18): `S3VectorsKbKbIngestionFailureAlarm`; per exporter, `IngestionExportErrorsAlarm`,
  `IngestionExportDurationAlarm`, `IngestionQuarantineAlarm`, `IngestionStaleProjectAlarm` and the 4
  `ConfluenceIngestion...` twins; per sync machine, `ExportAll` and `IngestAll` with
  `FailedExecutionsAlarm`, `TimedOutExecutionsAlarm` and `AbortedExecutionsAlarm`;
  `ExportAllScheduleDlqAlarm`; `IngestAllSourceFreshnessAlarmgitlab` and `IngestAllSourceFreshnessAlarmconfluence`.
- `RagRetrievalStack` (13): `QueryApiApi5xxAlarm`, `QueryApiQueryFnErrorsAlarm`, `QueryApiQueryFnThrottlesAlarm`,
  `QueryApiQueryFnDurationAlarm` (p95 > 80 % of the 25 s timeout), `ObservabilityBedrockThrottlesAlarm`,
  `ObservabilityRefusalRateAlarm`, `ObservabilityAuditDeliveryFailedAlarm`, `CostControlCircuitBreakerErrorsAlarm`,
  `CostControlKillSwitchEngagedAlarm`, `FeedbackNotifyErrorsAlarm` (`FeedbackNotifyFn` `Errors` >= 1 in 5 min,
  `infra/constructs/feedback-notify-construct.ts`, D-167) and the 3 alarms below.

These alarms fire on the first event:

- `ObservabilityCapReachedAlarm` and `ObservabilityPermanentRetrievalErrorsAlarm`
  (`infra/constructs/observability-construct.ts`): metric filters on `/rag/audit-retrieval` for `errorKind`
  `cost/over-cap` and `retrieval/permanent`, Sum >= 1 in 5 min (D-94).
- `CostControlBreakerUnrecognisedAlarm` (`infra/constructs/cost-control-construct.ts`): the circuit breaker got a
  delivery it cannot read as a Budgets message (`RAG_BREAKER_UNRECOGNISED`, D-97).
- Per exporter (`infra/constructs/python-export-lambda.ts`): quarantine (`RAG_INGEST_QUARANTINE`), stale
  project or space (`RAG_INGEST_PROJECT_STALE`) and the `ExportDurationAlarm` (`Duration` Maximum at 720 s,
  80 % of the timeout, design 69 D23).

### 11. Amazon SNS
| Logical ID | File | Purpose |
|---|---|---|
| `OpsAlerts` | `infra/ingestion-stack.ts` (display name `rag-ops-alerts`) | One ops topic for both stacks. A supplied `opsAlertEmail` context creates an email subscription; the checked-in production value is deliberately non-routable and AWS email confirmation is still required. `FeedbackNotifyFn` also publishes the thumbs-down emails here, with the attribute `source = feedback` (D-167). |
| `CostControl/BudgetAlarmTopic` | `infra/constructs/cost-control-construct.ts` | Budgets → circuit breaker; resource policy allows `budgets.amazonaws.com` to publish |

### 12. Amazon SQS
The sync machines invoke the exporters synchronously, so the exporters have no DLQ (D-87, D-135).
The sync schedule has a DLQ, `ExportAll/ScheduleDlq`, with `ExportAllScheduleDlqAlarm`
(`infra/constructs/export-all-construct.ts`).
The feedback email has a failure destination, `FeedbackNotify/FailureQueue` (`FeedbackNotifyFailureQueue`):
14 days, SQS-managed encryption, SSL enforced. It gets only the shard and sequence numbers of a stream batch
that failed 3 times, no item data (`infra/constructs/feedback-notify-construct.ts`, D-167).

### 13. Amazon EventBridge Scheduler
1 schedule, `ExportAll/Schedule` (`CfnSchedule`), `cron(0 3,12 * * ? *)` in UTC - **03:00 and 12:00 UTC**
(`SYNC_SCHEDULE_HOURS_UTC`, `infra/constructs/sync-timing.ts`) - flexible window off, 2 retries within
1 h, then the DLQ. Its role (`ExportAll/ScheduleRole`, trusted only for this account) may start ExportAll
and send to the DLQ, nothing else. It exists when at least one GitLab project or Confluence space is
configured. The sync uses no EventBridge rule (design 69 D9: AWS calls scheduled rules a legacy feature).
The opt-in eval schedule (context `evalSchedule`) uses 1 EventBridge `Rule`
(`infra/constructs/evaluation-schedule-construct.ts`).

### 14. AWS Step Functions
2 **Standard** state machines (Express's 5-minute cap is too short for ingestion-job polling), each with
a 24-hour timeout (a backstop) and `ERROR`-level execution logs (design 69 v5.3, D-133). Created only
when at least one exporter is configured.
- `ExportAll/Machine` (`infra/constructs/export-all-construct.ts`): a Parallel state, 1 branch per
  source (`AddLock-<s>` → `ExportBatches-<s>`, an inline Map of `ExportBatch-<s>` → `Summarise-<s>` →
  `RemoveLock-<s>`), then `StartIngestAll` with the same execution name.
- `IngestAll/IngestAllMachine` (`infra/constructs/ingest-all-construct.ts`): per source, 1 at a time,
  `AddLock-<s>` → `StartIngestionJob-<s>` (deterministic `ClientToken`) → poll → only a complete export
  with a successful job and zero document failures reaches `CommitSource-<s>` → `PublishWatermark-<s>`.
  The commit invokes the exporter: the engine writes the watermark and removes the lock in one
  transaction (D-70); no machine writes a DynamoDB item.
- The managed policy `SyncNoRedrive` (`infra/ingestion-stack.ts`) denies `states:RedriveExecution` on
  both machines' executions (design 69 D25); the deployer attaches it to operator roles.

### 15. AWS Secrets Manager
`GitlabToken` and `ConfluenceToken` in `RagIngestionStack`
(`infra/ingestion-stack.ts`) - created **empty** by CDK, populated after deploy with
`put-secret-value`. Rotation is manual (`docs/17_secrets_and_tokens.md`).
`ProxySecret` in `RagRetrievalStack`, only in `apiProtection` mode `secret-header` (D-95): CDK
generates a value. The query Lambda reads it once per cold start through the Parameters and Secrets
Lambda Extension (`src/adapters/secrets/extension-secret.ts`). After a rotation, warm Lambdas keep
the old value until they recycle.

### 16. AWS Budgets
`CostControl/MonthlyBudget` (`CfnBudget`) - `budgetType: COST`, `timeUnit: MONTHLY`, default limit
**84 USD** (context `monthlyBudgetUsd`, `DEFAULT_MONTHLY_BUDGET_USD`, D-178), notification `ACTUAL > 100 %` → the breaker SNS topic → the
circuit-breaker Lambda → kill-switch item in DynamoDB. ACTUAL above 50 % and 80 % and FORECASTED above
100 % go to OpsAlerts. `CostControl/DailyBudget` - `timeUnit: DAILY`, default limit **20 USD** (context
`dailyBudgetUsd`), `ACTUAL > 100 %` → OpsAlerts only: it alerts and never trips the kill-switch (D-84).
`infra/constructs/cost-control-construct.ts`.

**Cost Anomaly Detection.** `CostControl/AnomalyMonitor` (`CfnAnomalyMonitor`) watches AWS services, or the
project tag in a management account. Context `anomalyMonitorArn` reuses an existing monitor instead.
`CostControl/AnomalySubscription` (`CfnAnomalySubscription`) sends each anomaly of 10 USD or more to
OpsAlerts at once (`IMMEDIATE`).

**Scoped to this project, not to the account.** Both budgets carry
`costFilters: { TagKeyValue: ['user:project$rag-system'] }` - AWS Budgets tag-filter grammar
`user:<TagKey>$<TagValue>`, built from `COST_TAG_KEY` / `COST_TAG_VALUE` / `COST_TAG_FILTER` in
`infra/config.ts`. The matching tag is stamped on **every** resource in **every** stack by
`Tags.of(app).add(COST_TAG_KEY, COST_TAG_VALUE)` in `buildApp()` (`infra/app.ts`). The construct
takes an optional `costTagFilter` prop for a future tag scheme. It deliberately does *not* accept `undefined`.
An unfiltered budget silently re-couples this kill-switch to every other
project in the account. `tests/fitness/cost-controls.fitness.test.ts` asserts the filter on both
target budgets. `tests/fitness/wiring.fitness.test.ts` asserts it on the 2 target stacks.

> **The filter depends on a manual Billing-console step, and it fails *silently*.** You must
> **activate `project` as a cost-allocation tag** (**Billing → Cost allocation tags → User-defined**). Until you
> do, the filter matches **no spend at all**. So the budget never reaches 100 %, the circuit
> breaker never fires, and the money backstop is **inert rather than wrong-but-loud**. Activation
> applies only to usage recorded *after* you switch it on. It does not backfill. It can take up
> to **48 h** to take effect (24 h to appear, then 24 h to activate; ADR-0018). Verify with a tag-scoped Cost Explorer query before relying on the
> breaker. See `docs/deploy-dev-from-a-laptop.md` "Account steps that CDK cannot do, and why".

### 17. Amazon CloudFront + AWS Certificate-free default domain
`infra/constructs/static-site-construct.ts`: `Site/Distribution` with
`S3BucketOrigin.withOriginAccessControl(bucket)` (OAC, no public bucket, no OAI),
`REDIRECT_TO_HTTPS`, `defaultRootObject: index.html`, used only by `RagDocsStack`. `Site/Deploy` uploads and invalidates `/*` on every deploy.
The distribution domain is emitted as the `Site/Url` stack output.

### 18. AWS IAM
The stacks use roles and inline policies throughout. The code documents the notable scoping decisions in-file.
The KB service role trust has an `aws:SourceAccount` condition and an `ArnLike aws:SourceArn` condition on `knowledge-base/*` (confused-deputy guard, D-144).
`iam:PassRole` has a condition on `iam:PassedToService = bedrock.amazonaws.com`.
S3 grants are per-prefix (`gitlab/*`, `confluence/*`). Each exporter gets only its own sync state: `ingestion-state/gitlab/*` or `ingestion-state/confluence-manifest.json` (D-175).
`FeedbackNotifyFn` may call `dynamodb:UpdateItem` on `CostTable` only for keys `notify-cap#*` (condition `dynamodb:LeadingKeys`), so it cannot touch the kill switch or the question counter (D-167).
The query role has `dynamodb:GetItem` and `dynamodb:PutItem` on `ConversationTable` only, and `s3vectors:QueryVectors` and `s3vectors:GetVectors` on the 1 index ARN, never a wildcard (D-180).
The `TextSearchConfig` custom resource may call only `s3vectors:UpdateMetadataConfiguration`, on that index (D-180).

### 19. AWS CloudFormation / CDK
`cdk.json` runs `pnpm exec tsx infra/app.ts`. `cdk bootstrap` is a documented prerequisite (creates the
bootstrap S3 bucket/ECR repo/SSM version parameter in the account - `docs/deploy-dev-from-a-laptop.md` Step 8). No custom resource declares a Knowledge Base
(AGENTS.md rule 12). Production safety is `--context env=prod` →
`RemovalPolicy.RETAIN` + stack `terminationProtection`.

### 20. AWS STS (tooling only)
`scripts/deploy-dev.sh` calls `aws sts get-caller-identity` to fail early
on unresolvable credentials. Not a runtime dependency.

### 21. Amazon Bedrock AgentCore Evaluations (offline, opt-in)
`eval/score.py --judge agentcore` scores a run's observations document on a laptop. It calls `Evaluate`
with 4 built-in judges per answered case (`eval/builtin_judges.py`, D-154, D-155). No stack deploys
anything for it. Not a runtime dependency.

---

## Models

| Identifier (exact string as found) | Role | Where |
|---|---|---|
| `amazon.titan-embed-text-v2:0` | **Embedding** for the S3 Vectors KB, the default. Context `embeddingModelArn` replaces it ([D-104](../decision-log.md#d-104)); `parseEmbeddingModelArn` (`infra/config.ts`) accepts only a foundation-model ARN in eu-west-1. A change replaces the Knowledge Base and needs a full re-ingest. Output dimension 1024 matching the index. The query Lambda embeds the question with the same model (`EMBEDDING_MODEL_ARN`, passed from `RagIngestionStack`, D-180) | `infra/constructs/s3-vectors-kb-construct.ts` |
| *(context `rerankerModelArn`, no default)* | **Reranker**, Converse path only, when set ([D-100](../decision-log.md#d-100)). A foundation-model ARN in eu-central-1 | `src/adapters/bedrock/converse-generation.ts`, `infra/model-residency.ts` |
| `eu.anthropic.claude-haiku-4-5-20251001-v1:0` | **Generation** - the dev deploy helper's default `MODEL_PROFILE_ID` (models are configuration, [D-45](../decision-log.md#d-45); Sonnet 4.5 is Legacy and refused, D-52). The helper resolves it to an ARN and passes it as `--context modelArn`; `MODEL_ARN` overrides it. `RagRetrievalStack` copies the profile into a tagged application inference profile, so model spend carries `project=rag-system` (D-56, D-107). Feeds `Converse` (the default path, D-180) or `RetrieveAndGenerate` (the rollback), the follow-up rewrite when no `answerabilityModelArn` is set, **and** the answerability judge (same `MODEL_ARN`) | `scripts/deploy-dev.sh` |

**No reranking model is used unless `rerankerModelArn` is set.** The accuracy levers in code are hybrid search
(`retrievalMode=hybrid`, the default, D-180), `QUERY_DECOMPOSITION` (RetrieveAndGenerate only), the
`deprecated` metadata filter and `numberOfResults`. A reranker runs only on the Converse path, when
`rerankerModelArn` is set (D-100).

> Strings such as `arn:aws:bedrock:eu-west-1::inference-profile/eu.anthropic.claude-haiku`,
> `eu.test`, `eu.x` and `eu.test-model` appear in `src/adapters/bedrock/*.test.ts`. These are **test
> doubles**, not real model identifiers - do not treat them as configuration.

---

## Third-party / SaaS integrations

| Integration | Purpose | Credentials |
|---|---|---|
| **GitLab** (gitlab.com or self-managed via `gitlabBaseUrl`) | Twice-daily export of employee-readable Markdown into `gitlab/`, SHA-gated idempotent writes, tombstones on removal, exact-lookup rows. Stdlib `urllib` client (`ingestion/gitlab_export/gitlab_client.py`) | Group or project access token (bot user), scope `read_api` (`read_repository` cannot call `/projects` or `/repository/tree`), in the Secrets Manager secret `GitlabToken`; the Lambda reads `GITLAB_TOKEN_SECRET_ARN` |
| **Atlassian Confluence Cloud** | Twice-daily export of allowlisted spaces: pages as rendered HTML → `confluence/` (indexed, D-126) | Basic auth JSON `{"email","token"}` in the Secrets Manager secret `ConfluenceToken`; the Lambda reads `CONFLUENCE_SECRET_ARN` |
| **Backstage** | Hosts 2 plugins. `@internal/plugin-rag` (frontend): the "Ask the docs" widget and an optional page. `@internal/plugin-rag-backend` (backend): needs a Backstage user sign-in, then forwards to the RAG API with a hashed `x-rag-user`, and on `/query` the `x-rag-session-id` of a follow-up (D-120). The Backstage proxy is only a fallback (`rag.transport: proxy`). The API itself does not enforce this route | Host `app-config.yaml`: `rag.apiBaseUrl` (the `QueryApiEndpoint` output, required), `rag.timeoutMs` (optional, 35000), `rag.apiProtection.mode` (optional, only `none`), `rag.proxySecret` (optional, a Backstage secret; sent as `x-rag-proxy-secret` for the API's secret-header mode, D-95), `rag.transport` (optional, frontend). See the plugin README |
| **Google Fonts** (build time only) | `scripts/vendor-fonts.mjs` fetches the css2 stylesheet and the woff2 files once and vendors them into `docs/stylesheets/fonts/`. The published site makes **no** runtime request to Google | none |

---

## CI/CD and docs hosting

- **CI: GitLab CI** (`.gitlab-ci.yml`) is defined but has not run yet. The stages, jobs and gates are in
  [`ci-pipeline.md`](../ci-pipeline.md) (D-103).
- **Deploy**: `scripts/deploy-dev.sh` (resolves the model ARN live from Bedrock, diffs by default,
  checks the account read-only with `--preflight`, deploys with `--deploy`; D-67).
- **Smoke / eval**: `scripts/smoke.mjs` (`pnpm run smoke`, needs `RAG_BASE_URL`)
  and `eval/run_live_eval.mjs` (`pnpm run eval:live`).
- **Docs hosting**: MkDocs Material builds `docs/` → `site/`, published by `RagDocsStack` to a private
  S3 bucket behind CloudFront OAC. Mermaid and fonts are vendored so the site works offline/behind a
  firewall. No GitLab Pages, no GitHub Pages, no external docs SaaS.
- **App hosting**: none. The standalone chat app is a local dev harness only.

---

## Secrets & configuration

Names only. No values, tokens, ARNs or account identifiers are reproduced here, and none belong in
this repo - `docs/17_secrets_and_tokens.md`: tokens go **only** into Secrets Manager; deploy-time
context is for non-secret config.

**Secrets Manager (logical IDs; created empty, populated post-deploy)**
`GitlabToken`, `ConfluenceToken` - one pair, in `RagIngestionStack`.
`ProxySecret` (`RagRetrievalStack`, mode `secret-header` only) - generated by CDK, not empty.

**SSM Parameter Store** - not used by the application. The kill-switch substrate is DynamoDB, not SSM
(ADR-0007 update, noted in `infra/lambdas/circuit-breaker/index.ts`). CDK bootstrap creates its own
version parameter, which is infrastructure, not app config.

**CDK context keys** (`--context k=v`, re-supplied on every deploy; parsed in `infra/config.ts`)
`env`, `modelArn`, `answerabilityModelArn`, `dailyCap`, `groundingThreshold`, `gitlabProjects`,
`gitlabBaseUrl`, `confluenceSpaces`, `confluenceBaseUrl`, `numberOfResults`, `suppressDeprecated`,
`generationMaxTokens`, `generationTemperature`, `queryDecomposition`,
`allowedOrigins`, `indexWarnAfterHours`, `opsAlertEmail`, `apiProtection` (`none` or `secret-header`),
`answerabilityCheck`, `generationPath`, `retrievalMode` (D-180), `rerankerModelArn`, `guardrailTier`, `embeddingModelArn`,
`queryApiMigration` (`regional-first`, D-169),
`monthlyBudgetUsd`, `dailyBudgetUsd`, `organizationManagementAccount`, `anomalyMonitorArn`,
`evalSchedule`, `invocationLogging` (`on` or `off`, D-153), `docsStack`. The list is `grep tryGetContext infra`.

**Query Lambda environment**: the full list, with defaults, readers and context keys, is
`contracts/query-lambda-env.contract.json` (D-104). `infra/constructs/query-api-construct.ts` writes
from it; `readConfig` in `src/compose.ts` reads through it.

| Required | Optional |
|---|---|
| `KNOWLEDGE_BASE_ID`, `EXACT_TABLE_NAME`, `COST_TABLE_NAME`, `DAILY_CAP`, `FRESHNESS_TABLE_NAME`, `INDEX_WARN_AFTER_HOURS`, `GUARDRAIL_ID`, `GUARDRAIL_VERSION`, `AUDIT_LOG_GROUP`, `AUDIT_LOG_STREAM`, `FEEDBACK_TABLE_NAME`, `CONVERSATION_TABLE_NAME` | `MODEL_ARN`, `IO_GUARDRAIL_*` and `FRESHNESS_REQUIRED_SOURCES` (optional in the contract, but compose requires them), `TRUSTED_ORIGINS`, `NUMBER_OF_RESULTS`, `SUPPRESS_DEPRECATED`, `GENERATION_TEMPERATURE`, `GENERATION_MAX_TOKENS`, `GENERATION_PATH`, `RETRIEVAL_MODE`, `VECTOR_INDEX_ARN` and `EMBEDDING_MODEL_ARN` (compose requires both in mode `hybrid`), `RERANKER_MODEL_ARN`, `QUERY_DECOMPOSITION`, `ANSWERABILITY_MODEL_ARN`, `ANSWERABILITY_CHECK`, `API_PROTECTION` (`none` default), `API_PROTECTION_SECRET_ARN` (required when `secret-header`) |

**Circuit-breaker Lambda**: `COST_TABLE_NAME`, `PARTITION_KEY_NAME`, `KILL_SWITCH_KEY`.

**GitLab export Lambda** (`ingestion/gitlab_export/config.py`)
`S3_BUCKET`, `EXACT_TABLE_NAME`, `GITLAB_BASE_URL`,
`GITLAB_TOKEN_SECRET_ARN`, `ALLOWED_PATH_PREFIXES`, `SOURCE_NAME`, `CONTROL_TABLE_NAME`,
`SOURCE_LEASE_SECONDS`, `AWS_REGION`.
The project allowlist is not an env var: it is the bundled file `allowed-projects.json` (D-121; Lambda env vars hold 4 KB in total).

**Confluence export Lambda** (`ingestion/confluence_export/config.py`)
`S3_BUCKET`, `CONFLUENCE_BASE_URL`, `CONFLUENCE_SECRET_ARN`, `SOURCE_NAME`, `CONTROL_TABLE_NAME`,
`SOURCE_LEASE_SECONDS`, `AWS_REGION`.
The space allowlist is the bundled file `allowed-spaces.json` (D-121).

**Frontend build-time**: `VITE_RAG_API_BASE_URL` (baked into the bundle at `vite build`; defaults to
`http://localhost:3000` if unset - `frontend/apps/standalone/src/App.tsx` `RAG_API_BASE_URL`).

**Operator / script environment**: `AWS_PROFILE`, `AWS_REGION`, `AWS_DEFAULT_REGION`, `REGION`,
`MODEL_ARN`, `MODEL_PROFILE_ID`, `EXPECTED_ACCOUNT_ID`, `OPS_ALERT_EMAIL` (`scripts/deploy-dev.sh`),
`RAG_BASE_URL`, `RAG_SMOKE_GROUNDED_Q`, `RAG_SMOKE_OUT_OF_CORPUS_Q` (`scripts/smoke.mjs`).

**Account-level toggles that no IaC can create** (`docs/deploy-dev-from-a-laptop.md` Steps 6 and 14) are 3 items:

1. Bedrock **model access** in eu-west-1 for the embedding model (Titan Text Embeddings V2 unless `embeddingModelArn`
   names another) and for at least one Claude model via its `eu.` inference profile.
2. `cdk bootstrap` for the account and region.
3. **Activation of the `project` cost-allocation tag** in the Billing console. Without it, the tag-scoped budgets (§16) match
   no spend and never fire.

---

## Cross-project coupling (shared AWS account)

`rag-system` is **not alone in its AWS account**. The `project-agent` project
(github.com/eldursi/project-agent) deploys into the **same account, same region** (decision-log
**D-21**). That is why every stack here carries the `Rag*` prefix:
`RagIngestionStack`, `RagRetrievalStack` and `RagDocsStack`. Without the prefix, CloudFormation would have applied rag-system's
`IngestionStack` template as an **update to
project-agent's live `IngestionStack`**.

**What the cost tag fixes.** A `CfnBudget` with **no `costFilters`** is *account-wide* in AWS
Budgets. project-agent's spend would then count against this project's monthly budget ceiling (§16).
At 100 % the notification drives the circuit-breaker Lambda to write the kill-switch item.
`DynamoCostGuard` then blocks every cost-incurring path. So **project-agent's bill could take
rag-system's `/query` offline**. The `user:project$rag-system` tag filter plus the app-wide
`Tags.of(app)` stamp scopes the budget to this project's own resources and closes that path.
(Caveat: it works only after you activate the tag in the Billing console - see §16.)

**Couplings that REMAIN - the tag filter does not touch these.** They are account-level quotas, and
no tag can partition them:

| Shared thing | Why it stays shared | Effect if the co-tenant is busy |
|---|---|---|
| **Bedrock throughput quotas** (model/inference-profile requests-per-minute and tokens-per-minute) | Applied **per account + region**, not per stack or per tag | `Converse`, `RetrieveAndGenerate` / `Retrieve` and the query embedding can be **throttled** by project-agent's Bedrock traffic - surfaced as retrieval errors / raised latency, not as a budget breach |
| **Lambda concurrency** (the account's regional concurrent-execution pool) | A single per-account pool; `QueryFn`'s reserved concurrency of 20 *carves out* of it but also *caps* it | Co-tenant bursts can exhaust the unreserved pool and throttle the sync machines' other tasks and the circuit breaker itself; each exporter reserves 1 instance (design 69 D20) |
| **Service quotas generally** (CloudFormation stacks, S3 buckets, Secrets Manager secrets, SNS topics…) | Per account | Quota exhaustion by either project fails the other's deploy |
| **IAM / blast radius** | One account, one set of principals | An over-broad deploy role in either project can reach the other's resources |

Separate AWS accounts are the only real fix for these; the tag filter is deliberately scoped to the
**money backstop** only.

---

## Explicitly *not* used

This list records what the system does not use, so nobody adds it by assumption.
The system has **no OpenSearch Serverless**, **no Aurora/pgvector**, **no
Pinecone/Neptune/RDS vector store** and **no reranking model by default** (the Converse
path calls Bedrock Rerank only when `rerankerModelArn` is set, D-100). It has **no Cognito or SSO on `/query`** and no IP
allowlist (ADR-0019). It has **no WAF** and **no KMS CMK by default**
(S3-managed encryption today; a CMK for the audit log is ticket 66). The opt-in invocation logging
(context `invocationLogging=on`, D-153) creates 1 KMS key for its log group. **No
VPC/PrivateLink**.
