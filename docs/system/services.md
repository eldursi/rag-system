# Services

This page lists every cloud service, model and SaaS integration the system uses, with the resources the CDK
stacks declare and the file that declares each one. A developer reads it to find where a resource is built.
An owner on call reads it to find what a name in the AWS console is.

The regional stacks deploy to **`eu-west-1`** (AGENTS.md rule 1). EU inference profiles can route model
calls to other EU Regions. The optional reranker runs in `eu-central-1`. CloudFront and AWS Budgets are
global services used from the regional stacks.

> **Current-state boundary.** This inventory is read from the current CDK/runtime source. It does
> not prove that any named resource exists in an AWS account. What runs in dev now is in
> [Where it runs](system-map.md#where-it-runs).

## Stacks

| Stack (CFN name) | Built by | Role |
|---|---|---|
| `RagIngestionStack` | `infra/ingestion-stack.ts` | Ingestion - corpus, importers, **S3 Vectors KB**, the 2 sync machine definitions (ImportSource, IndexSource), their schedules and the index request queue, shared ops SNS |
| `RagRetrievalStack` | `infra/retrieval-stack.ts` | Answering - `/query` + `/feedback`, cost guard, guardrails, audit, the conversation table, the feedback email |
| `RagDocsStack` | `infra/web-stack.ts` | Published Zensical site (added only by `--context docsStack=true`; needs `site/`) |

---

## AWS services

Find resources by the task they support:

- **Ingest and index:** Bedrock Knowledge Bases, S3, S3 Vectors, Lambda, Step Functions and Scheduler.
- **Answer questions:** API Gateway, Lambda, DynamoDB, Bedrock Runtime and Guardrails.
- **Operate and protect:** CloudWatch, SNS, SQS, Secrets Manager, Budgets and IAM.
- **Deploy and host:** CloudFormation, STS, CloudFront and the docs stack.

### 1. Amazon Bedrock — Knowledge Bases (the vector store)

**A classic `VECTOR` Bedrock Knowledge Base backed by Amazon S3 Vectors.**
Declared in `infra/constructs/s3-vectors-kb-construct.ts`, fully native CloudFormation:

| Logical ID | Resource | Detail |
|---|---|---|
| `VectorBucket` | `AWS::S3Vectors::VectorBucket` (`CfnVectorBucket`) | The vector store. Deletes only when empty |
| `VectorIndex` | `AWS::S3Vectors::Index` (`CfnIndex`) | `dataType: float32`, `dimension: 1024`, `distanceMetric: cosine`; `nonFilterableMetadataKeys: ['AMAZON_BEDROCK_TEXT','AMAZON_BEDROCK_METADATA','url','title','commit']`. Full-text (BM25) search on `AMAZON_BEDROCK_TEXT`, set by `TextSearchConfig` |
| `TextSearchConfig` | `AwsCustomResource` (CDK-provided Lambda, `installLatestAwsSdk: true`, log group `TextSearchConfigLogs`) | Calls S3 Vectors `UpdateMetadataConfiguration` to add the full-text field on the index. Its role may call only that action, on this index. The CloudFormation handler for this field fails in eu-west-1 |
| `KnowledgeBase` | `AWS::Bedrock::KnowledgeBase` | name **`rag-s3v-kb`**, `type: VECTOR`, `storageConfiguration.type: S3_VECTORS`; embedding model from context `embeddingModelArn`, default Titan Text Embeddings V2 (it cannot change in place: a change replaces the KB) |
| `KbRole` | IAM role assumed by `bedrock.amazonaws.com` (scoped by `aws:SourceAccount` and `ArnLike aws:SourceArn` on `knowledge-base/*`) | `s3vectors:` Get/List/Put/Query/DeleteVectors + GetVectorBucket/GetIndex on this bucket+index; `bedrock:InvokeModel` on the embedding model; S3 read on the indexed prefixes only |
| `CorpusDataSource-gitlab` | `AWS::Bedrock::DataSource` | name `rag-s3v-kb-s3-gitlab-sem`, inclusion prefix `gitlab/` |
| `CorpusDataSource-confluence` | `AWS::Bedrock::DataSource` | name `rag-s3v-kb-s3-confluence-sem`, inclusion prefix `confluence/` |

One data source **per prefix** because the classic S3 data source accepts at most one inclusion
prefix. Both use `dataDeletionPolicy: DELETE` and `SEMANTIC` chunking (`maxTokens: 512`,
`bufferSize: 1`, `breakpointPercentileThreshold: 95`; ADR-0021). Chunking cannot change in place
after data-source creation; a change must also change the `-sem` name suffix.

> There is **no OpenSearch Serverless collection, no Aurora/pgvector, no Pinecone**. The vector store
> is S3 Vectors, and `docs/13_connecting_data_sources.md` states it: the deploy needs no OpenSearch and no reranker
> credential. Hybrid search (keyword plus vector) runs on the S3 Vectors index itself (`QueryVectors`).
> The optional Rerank step is a Bedrock API call under the query role, not a separate store or credential.

### 2. Amazon Bedrock — Guardrails
A guardrail is a Bedrock filter that checks text. There are 2, both in
`infra/constructs/query-guardrails.ts`.

- **Grounding guardrail.** `GroundingGuardrail` (an `AwsCustomResource`, name `rag-grounding-guardrail`)
  with a single `contextualGroundingPolicyConfig` filter
  `{ type: 'GROUNDING', threshold: 0.7 (overridable), action: 'BLOCK', enabled: true }` on the Standard tier
  through the EU guardrail profile, plus `GuardrailVersion` (`CfnGuardrailVersion`). CloudFormation cannot set the
  grounding tier, so the custom resource creates, updates (with the full policy every time) and deletes it (D-291). Used only post-answer via `ApplyGuardrail`
  (`src/implementations/bedrock/guardrails-grounding.ts`): one grounding check per answer. No retrieval call
  attaches it in-call.
- **Input-output guardrail**.
  `InputOutputGuardrail` (name `rag-input-output-guardrail-s3-vectors`) plus `InputOutputGuardrailVersion`. It checks the question for prompt
  attacks (HIGH) and 5 kinds of harmful content (BLOCK; sexual and hate HIGH, violence, insults and misconduct
  MEDIUM). It masks 6 types of personal data in the
  answer (ANONYMIZE, `OUTPUT_PII_ENTITIES`), not names, emails, phones or usernames
  ([D-118](../decision-log.md#d-118), [D-125](../decision-log.md#d-125) give the reasons). It has no grounding filter. `ConverseGeneration` sends it in
  each answer `Converse` call (`IO_GUARDRAIL_ID`, `IO_GUARDRAIL_VERSION`), with only the question as guard content.

Context `guardrailTier` sets the tier of the input-output guardrail: `classic` (default) or `standard`. `standard`
adds the EU guardrail profile `eu.guardrail.v1:0` (`crossRegionConfig`) to it. The grounding guardrail always uses that
profile, so the query role always has `bedrock:ApplyGuardrail` on it in each EU destination Region. Each version
description names the tier and a fingerprint of its policy, so a policy change cuts a new version.

### 3. Amazon Bedrock — Agent Runtime & Runtime APIs
- `RetrieveAndGenerate` is not used: the rollback path was deleted ([D-203](../decision-log.md#d-203)).
  The KB `Retrieve` call is not used either (D-235): retrieval is the hybrid `QueryVectors` call, which keeps a
  `$ne` filter on `deprecated` for freshness.
- `ApplyGuardrail`, `Converse` - `src/implementations/bedrock/{guardrails-grounding,bedrock-non-answer-check}.ts`.
- `Converse` and `Rerank` - `src/implementations/bedrock/converse-generation.ts`, the only answer path.
  `Converse` carries the input-output guardrail. A follow-up adds 1 `Converse` call that rewrites the question
  (`NON_ANSWER_CHECK_MODEL_ARN`, else `MODEL_ARN`). `Rerank` runs only when
  `rerankerModelArn` is set, through a client pinned to eu-central-1 (`RERANK_REGION`,
  `contracts/runtime-constants.ts`): eu-west-1 has no Rerank. `bedrock:Rerank` has no resource
  type, so the query role gets it on `*`, and only when a reranker is set.
- `InvokeModel` on the Knowledge Base's embedding model (`EMBEDDING_MODEL_ARN`) - `src/implementations/s3vectors/hybrid-retrieval.ts`,
  1 embedding of the question per request.
- `StartIngestionJob`, `GetIngestionJob` - `infra/constructs/index-source-construct.ts` (IndexSource). Bedrock allows
  1 active ingestion job across the Knowledge Base. A `ConflictException`, `ServiceQuotaExceededException` or
  `ThrottlingException` from `StartIngestionJob` is retried 3 times, 300 s apart (`INDEX_CAPACITY_RETRY`,
  `infra/constructs/sync-timing.ts`). If the start still fails, `FinaliseResult` decides the outcome.
- `ListIngestionJobs` - the acceptance Lambda and `FinaliseResult` (`ingestion/aws/inspection.ts`). Each runs 1 complete
  inspection of the active jobs (filter `STATUS`) before a recovery or a release. There is no job search by description.
  `GetIngestionJob`: the acceptance Lambda reads the recorded job (`indexJobId`) instead, when the record names one.

### 4. Amazon S3
| Logical ID | Stack / file | Purpose |
|---|---|---|
| `CorpusBucket` | `RagIngestionStack` (`infra/ingestion-stack.ts`) | The Corpus bucket. `gitlab/` and `confluence/` hold the indexed documents. `ingestion-state/` holds the state files (`<source>/<project or space>.json`). `S3_MANAGED` encryption, `BLOCK_ALL`, `enforceSSL`. Versioned; old versions expire after 30 days. Auto-delete is dev only |
| `SeedCorpus` | RagIngestionStack, conditional | `BucketDeployment` of `sample-corpus/` to `gitlab/meridian/handbook` - dev only, and only while no real GitLab projects are configured |
| `Site/Bucket` | `RagDocsStack` (`infra/constructs/static-site-construct.ts`) | Private origin bucket for the docs site |

### 5. Amazon S3 Vectors
See §1 - `CfnVectorBucket` + `CfnIndex` in `infra/constructs/s3-vectors-kb-construct.ts`. This is the
system's vector database. The query Lambda calls `QueryVectors` on the index directly
(`src/implementations/s3vectors/hybrid-retrieval.ts`): the question vector plus a
full-text search on `AMAZON_BEDROCK_TEXT`, fused by S3 Vectors with RRF, with `deprecated` pages filtered out.
While the full-text field is `BUILDING`, it runs vector-only and the audit record says `hybridFallback: true`.
`deploy:review` reads the index mode with the SDK (`GetIndex`) and refuses a production index that is not
`ENHANCED` (`indexModeVerdict`, `scripts/deploy-production.ts`).

### 6. Amazon DynamoDB
All `PAY_PER_REQUEST`. Partition key `pk` (string), except `ConversationTable` (`sessionId`).

| Logical ID | Stack / file | Purpose |
|---|---|---|
| `FreshnessTable` (SystemStateTable) | `RagIngestionStack`, imported by `RagRetrievalStack` | 1 item per key: `lock#<source>`, `source#<source>`, `content-pause`, `spend-stop`, `count#<date>`. Only counters get a `ttl` (2 days). Production has point-in-time recovery ([ADR-0024](../adr/0024-three-dynamodb-tables.md)) |
| `FeedbackTable` | `RagRetrievalStack` only | One item per answer (`pk = traceId`) for `/feedback` verdicts, harvested into the Evaluation set. An item can hold an optional `category` on a thumbs-down. `ttl` expires it ([retention](data-flow-inventory.md), `src/implementations/dynamo/dynamo-feedback.ts`). A `NEW_AND_OLD_IMAGES` stream feeds the Pipe `FeedbackNotify` |
| `ConversationTable` | `RagRetrievalStack` only | Follow-ups: 1 item per session (`sessionId`), the last 6 turns (setting `conversationWindowTurns`), with a `ttl` ([retention](data-flow-inventory.md), `src/implementations/dynamo/dynamo-conversation-store.ts`). The query role has only `GetItem` and `PutItem` on it. No point-in-time recovery |

### 7. AWS Lambda
| Logical ID | Runtime | File | Purpose |
|---|---|---|---|
| `QueryApi/QueryFn` | `NODEJS_24_X`, 25 s, 512 MB, reserved concurrency 20 | `infra/constructs/query-api-construct.ts` → `src/implementations/serving/entry.ts` | The composed app: `/query` + `/feedback`; its application deadline reserves four seconds for auditing. |
| `CostControl/BudgetWatcher` | `NODEJS_24_X`, 30 s | `infra/constructs/cost-control-construct.ts` → `infra/lambdas/budget-watcher/index.ts` | Validated Budgets notification → writes the Spend stop item |
| `GitLabImport/Fn` | `NODEJS_24_X`, 15 min (`SYNC_TIMING.importerLambdaTimeout`), 512 MB, reserved concurrency from `sourceImport.gitlab.concurrency` (default 1) | `infra/constructs/source-import-construct.ts` (`SourceImportConstruct`, source `gitlab`) → `ingestion/handlers/gitlab-import.ts` | GitLab importer (the construct id keeps `ImportFn`), invoked by each project child of ImportSource (`ImportBatch`, `ingestion/core/scope-worker.ts`). Saves the state file after every batch of 25 documents and returns `more`, `retry`, `complete` or `failed` |
| `ConfluenceImport/Fn` | `NODEJS_24_X`, 15 min, 512 MB, reserved concurrency from `sourceImport.confluence.concurrency` (default 1) | `infra/constructs/source-import-construct.ts` (source `confluence`) → `ingestion/handlers/confluence-import.ts` | Confluence page importer, invoked the same way when spaces are configured |
| `GitLabImport/Cleanup/Fn`, `ConfluenceImport/Cleanup/Fn` | `NODEJS_24_X`, 15 min, 512 MB | `infra/constructs/cleanup-source-construct.ts` → `ingestion/handlers/cleanup-removed-content.ts` | `CleanupRemovedContent`: removes the documents and the state file of projects and spaces that are no longer configured for import, by prefix. Returns `done` or `more`, and `deferred`: the number of removed scopes skipped because another call holds a live owner mark. No round cap |
| `IndexSource/Consumer` | `NODEJS_24_X`, 30 s | `infra/constructs/index-source-construct.ts` → `ingestion/handlers/index-consumer.ts` | Reads 1 index request from SQS (batch 1) and starts the IndexSource run `<source>-<import id>` |
| `IndexSource/AcceptFn`, `IndexSource/FinaliseFn` | `NODEJS_24_X`, 30 s | `infra/constructs/index-source-construct.ts` → `ingestion/handlers/accept-index-request.ts`, `ingestion/handlers/finalise-index.ts` | `AcceptFn` (acceptance Lambda): `acquireImport` takes the source lock for ImportSource; `acceptIndexRequest` checks the 5-key request and moves the lock to `index#<name>`. `FinaliseFn` (`FinaliseResult`): every final index outcome, and the commit with the lock delete in 1 transaction |
| `EvaluationSchedule/Runner` | `NODEJS_24_X`, 15 min | `infra/constructs/evaluation-schedule-construct.ts` → `infra/lambdas/eval-runner/index.ts` | Opt-in (context `evalSchedule`): runs the Evaluation set through `/query` and reads the audit records |
| `SeedCorpus` / `Site/Deploy` handlers | CDK-provided | `aws-s3-deployment` | Asset uploads |
| `AwsCustomResource` provider | CDK-provided | `infra/constructs/invocation-logging-construct.ts` (`aws-cdk-lib/custom-resources`) | Opt-in (context `invocationLogging=on`): calls `PutModelInvocationLoggingConfiguration` |
| `AwsCustomResource` provider (`TextSearchConfig`) | CDK-provided | `infra/constructs/s3-vectors-kb-construct.ts` | Always: calls S3 Vectors `UpdateMetadataConfiguration` to turn on full-text search on the index |

The 2 importers are 2 `SourceImportConstruct`s with ids `GitLabImport` and `ConfluenceImport`.
Each builds its Lambda with `addImportLambda` (`infra/constructs/import-lambda.ts`). The construct ids
and so the logical IDs of the Lambdas, log groups and alarms keep their old `Export` and `Ingest` names.

### 8. Amazon API Gateway (REST)
`infra/constructs/query-api-construct.ts`: `QueryApi/QueryApi` - `RestApi` named
`rag-query-api-s3-vectors`, stage `prod`,
throttling 3 req/s steady / 10 burst, below the 20 Lambda slots. Routes: `POST /query` and `POST /feedback` only; there is no `GET` method. CORS is **off by default**. When `allowedOrigins` contains
exact HTTP(S) origins, API Gateway exposes a CORS OPTIONS route and the Lambda independently
enforces the same origin list. The OPTIONS route allows the header
`x-rag-session-id` (follow-up questions); wildcard origins are rejected.
There is **no access control** on the API in the default mode `none`, an owner-accepted risk: no resource policy, no IP allowlist (ADR-0019). `AuthorizationType.NONE` on every method - there is no Cognito,
no authorizer, no WAF. Backstage is the intended route, not an enforced boundary. The optional
`apiProtection` mode `secret-header` (ADR-0020) adds a check in the Lambda, not in API
Gateway. A request without the right `x-rag-shared-secret` header gets 403 `request/forbidden`.

### 9. Amazon CloudWatch Logs
- Audit sink: `/rag/audit-retrieval` belongs to
  `RagRetrievalStack`. Retention of audit and operational logs: [data-flow inventory](data-flow-inventory.md). Written by
  `src/implementations/cloudwatch/cloudwatch-audit-log.ts`.
- Operational groups: every Lambda and both sync machines get an explicit `ONE_MONTH` group via
  `opsLogGroup()` (`infra/constructs/log-retention.ts`) rather than the deprecated `logRetention` prop.
- **Vended log delivery from the Knowledge Base**: `KbLogs` (log group), `KbLogSource`
  (`CfnDeliverySource`, `logType: APPLICATION_LOGS`, named `<stackName>-kb-logs`), `KbLogDest`
  (`CfnDeliveryDestination`), `KbLogDelivery` (`CfnDelivery`) - `infra/constructs/s3-vectors-kb-construct.ts`.
- `KbIngestionFailures` - `MetricFilter` on
  `$.event.resource_statistics.number_of_resources_failed`, namespace **`RagIngestion`**, metric
  **`KbDocumentIngestionFailures`**.
- Opt-in Bedrock model invocation logging (context `invocationLogging=on`): log group
  `/rag/bedrock-invocations` ([retention](data-flow-inventory.md)), encrypted with its own KMS key, with a data-protection policy that
  masks personal data on read. A Bedrock delivery role writes to it. `infra/constructs/invocation-logging-construct.ts`.

### 10. Amazon CloudWatch (alarms)
Via `opsAlarm()` (`infra/constructs/ops-alarm.ts`), each wired to the ops SNS topic on both ALARM and OK.
The ids below are the logical ids pinned in `tests/architecture/alarm-names.architecture.test.ts`.

- `RagIngestionStack` (18): `S3VectorsKbKbIngestionFailureAlarm`; per importer, `GitLabImportErrorsAlarm`,
  `GitLabImportDurationAlarm`, `GitLabImportHeldBackAlarm`, `GitLabImportStaleProjectAlarm` and the 4
  `ConfluenceImport...` twins; per sync machine, `ImportSource` and `IndexSource` with
  `TimedOutExecutionsAlarm` (for ImportSource: the 12 h timeout) and `AbortedExecutionsAlarm` (no alarm covers a failed run; a failed run sends its own email);
  `ImportSourceScheduleDlqAlarm`; `IndexSourceDlqAlarm`, `IndexSourceQueueAgeAlarm`;
  `IndexSourceSourceFreshnessAlarmgitlab` and `IndexSourceSourceFreshnessAlarmconfluence`.
- `RagRetrievalStack` (13): `QueryApiApi5xxAlarm`, `QueryApiQueryFnErrorsAlarm`, `QueryApiQueryFnThrottlesAlarm`,
  `QueryApiQueryFnDurationAlarm` (p95 > 80 % of the 25 s timeout), `ObservabilityBedrockThrottlesAlarm`,
  `ObservabilityRefusalRateAlarm`, `ObservabilityAuditDeliveryFailedAlarm`, `CostControlBudgetWatcherErrorsAlarm`,
  `CostControlSpendStopSetAlarm`, `FeedbackNotifyDlqAlarm` (`FeedbackNotifyDlq` visible messages >= 1 in 5 min,
  `infra/constructs/feedback-notify-construct.ts`) and the 3 alarms below.

These alarms fire on the first event:

- `ObservabilityCapReachedAlarm` and `ObservabilityPermanentRetrievalErrorsAlarm`
  (`infra/constructs/observability-construct.ts`): metric filters on `/rag/audit-retrieval` for `errorKind`
  `cost/over-cap` and `retrieval/permanent`, Sum >= 1 in 5 min.
- `CostControlBudgetWatcherUnrecognisedAlarm` (`infra/constructs/cost-control-construct.ts`): the Budget watcher got a
  delivery it cannot read as a Budgets message (`RAG_BUDGET_WATCHER_UNRECOGNISED`).
- Per importer (`addLogEventAlarms` in `infra/constructs/import-lambda.ts`, through `logEventAlarm` in
  `ops-alarm.ts`): excluded document (`RAG_INGEST_HELD_BACK`) and unreadable project or space (`RAG_INGEST_PROJECT_STALE`);
  and from `addImportLambda` the `GitLabImportDurationAlarm` and `ConfluenceImportDurationAlarm` (`Duration` Maximum at 840 s: above the worker stop point at
  780 s, below the 900 s timeout, D-266).

### 11. Amazon SNS
| Logical ID | File | Purpose |
|---|---|---|
| `OpsAlerts` | `infra/ingestion-stack.ts` (display name `rag-ops-alerts`) | One ops topic for both stacks. Context `opsAlertEmail` creates an email subscription; AWS email confirmation is still required. The checked-in production value is non-routable. The Pipe `FeedbackNotify` also publishes thumbs-down emails here (1 per report; the body has `"report": "thumbs-down"`). |
| `CostControl/BudgetAlarmTopic` | `infra/constructs/cost-control-construct.ts` | Budgets → Budget watcher; resource policy allows `budgets.amazonaws.com` to publish |

### 12. Amazon SQS
The sync machines invoke the importers synchronously, so the importers have no DLQ.
The sync schedules share a DLQ, `ImportSource/ScheduleDlq`, with `ImportSourceScheduleDlqAlarm`
(`infra/constructs/import-source-construct.ts`).
The sources share 1 index request queue, `IndexSource/Requests` (Standard, 14 days, SSL enforced, batch 1).
A request that fails 5 receives goes to its DLQ, `IndexSource/Dlq` (14 days), with `IndexSourceDlqAlarm`.
`IndexSourceQueueAgeAlarm` fires when the oldest request waits over 1 h (`infra/constructs/index-source-construct.ts`).
The feedback email has a dead-letter queue, `FeedbackNotifyDlq` (`FeedbackNotify/Dlq`):
14 days, SQS-managed encryption, SSL enforced. It gets only the stream position of a record that
failed 3 tries or was over 1 hour old, no item data (`infra/constructs/feedback-notify-construct.ts`).

### 13. Amazon EventBridge Scheduler
1 schedule per source, `ImportSource/Schedule-gitlab` and `ImportSource/Schedule-confluence` (`CfnSchedule`), twice a day
in UTC ([times](architecture.md#the-ingestion-path-end-to-end)). The flexible window is off. A failed start retries 2 times within
1 h, then goes to the DLQ. Each starts 1 ImportSource execution with input `{"source":"<name>"}`. The schedules are off
until the setting `syncSchedulesEnabled` is `true`; with `sourceMock=true` that setting fails synth. Their role
(`ImportSource/ScheduleRole`, trusted only for this account) may start ImportSource and send to the DLQ, nothing else. It exists when at least one GitLab project or Confluence space is
configured. The sync uses no EventBridge rule, because AWS calls scheduled rules a legacy feature.
The opt-in eval schedule (context `evalSchedule`) uses 1 EventBridge `Rule`
(`infra/constructs/evaluation-schedule-construct.ts`).

The feedback email uses 1 EventBridge Pipe, `FeedbackNotify` (`AWS::Pipes::Pipe`, D-270). It reads the `FeedbackTable`
stream (`LATEST`, batch 1, 2 retries, max record age 3600 s) and passes only `NewImage.verdict = down`. An input
template copies 4 fields into 1 JSON message, sent to `OpsAlerts`. Its role (`FeedbackNotify/PipeRole`, trusted only
for this account) may read that stream, publish to `OpsAlerts` and send to `FeedbackNotifyDlq`, nothing else.
The Pipe writes errors at level `ERROR`, without the record, to its own log group.

### 14. AWS Step Functions
2 reusable **Standard** state machine definitions (Express's 5-minute cap is too short for ingestion-job polling), with
`ERROR`-level execution logs ([ADR-0022](../adr/0022-queue-driven-ingestion-after-each-source-export.md) and
[D-256 to D-266](../decision-log.md) hold the design). Created only when at least one importer is configured.
The CDK construct ids and AWS state machine names are `ImportSource` and `IndexSource` (D-266).
- `ImportSource/Machine` = **ImportSource** (`infra/constructs/import-source-construct.ts`; 15 states; 12 h timeout, a backstop):
  each source runs as its own execution, with no barrier between sources. `SelectSource` → `AcquireImport` (the
  acceptance Lambda checks ownership) → `Acquired?` (or `Skipped`) → `ImportProjectsOrSpaces` (a Distributed Map, 1 Standard
  child per project or space; the 5-state child is in `infra/constructs/import-batch-steps.ts`) → `CleanupRemovedContent` →
  `ImportResult?` → `SendIndexRequest` (SQS) → `RequestSent`. An unsafe import marks the record draining (`MarkDraining`),
  waits 960 s (`DrainBeforeRelease`), then runs `Release` and `NotifyFailure` and ends in the Fail state `ImportFailed`.
  Unsafe means a child call that may still write, a removed project or space that cleanup had to skip, a failed Map Run or a cleanup error.
  Any other failure goes to `Release` at once. If `MarkDraining` fails, the run keeps ownership and sends the email.
- `IndexSource/Machine` = **IndexSource** (`infra/constructs/index-source-construct.ts`; 10 states; 24 h timeout, a backstop):
  1 run per index request, started by the consumer. `AcceptIndexRequest` → `StartIngestionJob` (deterministic
  `ClientToken`) → `RecordIndexJob` (native DynamoDB update: the job id on the source lock) → `WaitJob` / `GetJob` (60 s poll, no renewal) → `Finished?` → `FinaliseResult` → `Done`, or
  `Notify` and the Fail state `Failed` (error `IndexFailed`). `FinaliseResult` invokes the finalise Lambda, which writes the last
  complete sync and removes the source lock in one transaction and then publishes the freshness metric (best
  effort); `RecordIndexJob` is IndexSource's only DynamoDB write. ImportSource writes in `MarkDraining` and `Release`.
- The managed policy `SyncNoRedrive` (`infra/ingestion-stack.ts`) denies `states:RedriveExecution` on
  both machines' executions and on the Map children, because a redrive resets the machine timeout; the deployer attaches it to the Owner's roles.
- 1 new IAM policy resource, `IndexSourceOwnershipInspection` (`states:DescribeExecution` only on the 2 machines' executions, for the acceptance Lambda), is an
  owner-accepted deviation from "no new infrastructure" (D-265). It runs in dev on the source mock; its live acceptance checks passed on 2026-12-02 and 2026-12-03
  ([where it runs](system-map.md#where-it-runs)).

### 15. AWS Secrets Manager
`GitlabToken` and `ConfluenceToken` in `RagIngestionStack`
(`infra/ingestion-stack.ts`). CDK creates them with random placeholder values; `put-secret-value` fills them after deploy. Rotation is manual (`docs/13_connecting_data_sources.md`).
`ProxySecret` in `RagRetrievalStack`, only in `apiProtection` mode `secret-header`: CDK
generates a value. The query Lambda reads it once per cold start through the Parameters and Secrets
Lambda Extension (`src/implementations/secrets/extension-secret.ts`). After a rotation, warm Lambdas keep
the old value until they recycle.

### 16. AWS Budgets
`CostControl/MonthlyBudget` (`CfnBudget`) - `budgetType: COST`, `timeUnit: MONTHLY`, default limit
**84 USD** (context `monthlyBudgetUsd`, `DEFAULT_MONTHLY_BUDGET_USD`; production value: `DEPLOYER.md`, "The file, filled"), notification `ACTUAL > 100 %` → the budget SNS topic → the
Budget watcher Lambda → Spend stop item in DynamoDB. ACTUAL above 50 % and 80 % and FORECASTED above
100 % go to OpsAlerts. `CostControl/DailyBudget` - `timeUnit: DAILY`, default limit **20 USD** (context
`dailyBudgetUsd`), `ACTUAL > 100 %` → OpsAlerts only: it alerts and never sets the Spend stop.
`infra/constructs/cost-control-construct.ts`.

**Cost Anomaly Detection.** `CostControl/AnomalyMonitor` (`CfnAnomalyMonitor`) watches AWS services, or the
project tag in a management account. Context `anomalyMonitorArn` reuses an existing monitor instead.
`CostControl/AnomalySubscription` (`CfnAnomalySubscription`) sends each anomaly of 10 USD or more to
OpsAlerts at once (`IMMEDIATE`).

**Scoped to this project, not to the account.** Both budgets carry
`costFilters: { TagKeyValue: ['user:project$rag-system'] }`. This is the AWS Budgets tag-filter grammar
`user:<TagKey>$<TagValue>`, built from `COST_TAG_KEY` / `COST_TAG_VALUE` / `COST_TAG_FILTER` in
`infra/config.ts`. The matching tag is stamped on **every** resource in **every** stack by
`Tags.of(app).add(COST_TAG_KEY, COST_TAG_VALUE)` in `buildApp()` (`infra/app.ts`). The filter is
fixed in code; no context key turns it off. An unfiltered budget silently ties this Spend stop to every other
project in the account. `tests/architecture/cost-controls.architecture.test.ts` asserts the filter on both
budgets. `tests/architecture/wiring.architecture.test.ts` asserts it on the 2 stacks.

> **The filter depends on a manual Billing-console step, and it fails *silently*.** You must
> **activate `project` as a cost-allocation tag** (**Billing → Cost allocation tags → User-defined**). Until you
> do, the filter matches **no spend at all**. So the budget never reaches 100 %, the Budget
> watcher never fires, and the money backstop is **inert rather than wrong-but-loud**. Activation
> applies only to usage recorded *after* you switch it on. It does not backfill. It can take up
> to **48 h** to take effect (24 h to appear, then 24 h to activate; ADR-0018). Verify with a tag-scoped Cost Explorer query before relying on the
> Budget watcher. See `docs/deploy-dev-from-a-laptop.md` "Account steps that CDK cannot do, and why".

### 17. Amazon CloudFront + AWS Certificate-free default domain
`infra/constructs/static-site-construct.ts`: `Site/Distribution` with
`S3BucketOrigin.withOriginAccessControl(bucket)` (OAC, no public bucket, no OAI),
`REDIRECT_TO_HTTPS`, `defaultRootObject: index.html`, used only by `RagDocsStack`. `Site/Deploy` uploads and invalidates `/*` on every deploy.
The distribution domain is emitted as the `Site/Url` stack output.

### 18. AWS IAM
The stacks use roles and inline policies throughout. The code documents the notable scoping decisions in-file.
The KB service role trust has an `aws:SourceAccount` condition and an `ArnLike aws:SourceArn` condition on `knowledge-base/*` (confused-deputy guard).
`iam:PassRole` has a condition on `iam:PassedToService = bedrock.amazonaws.com`.
S3 grants are per-prefix (`gitlab/*`, `confluence/*`). Each importer gets only its own state files: `ingestion-state/gitlab/*` or `ingestion-state/confluence/*` (`objectKeyPatterns` in `SOURCE_IMPORTS`, `infra/constructs/source-import-construct.ts`).
The Pipe role has no SystemStateTable grant. It cannot touch the Spend stop or the question counter.
The query role may read `content-pause`, `source#<source>` and `spend-stop` and update only `count#*`. The Budget watcher may put only `spend-stop`.
The query role has `dynamodb:GetItem` and `dynamodb:PutItem` on `ConversationTable` only, and `s3vectors:QueryVectors` and `s3vectors:GetVectors` on the 1 index ARN, never a wildcard, and only when hybrid runs.
The `TextSearchConfig` custom resource may call only `s3vectors:UpdateMetadataConfiguration`, on that index.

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
with 4 built-in Eval judges per answered case (`eval/builtin_judges.py`). No stack deploys
anything for it. Not a runtime dependency.

---

## Models

| Identifier (exact string as found) | Role | Where |
|---|---|---|
| `amazon.titan-embed-text-v2:0` | **Embedding** for the S3 Vectors KB, the default. Context `embeddingModelArn` replaces it (`parseEmbeddingModelArn` accepts only an eu-west-1 foundation-model ARN) and replaces the Knowledge Base. Dimension 1024. The query Lambda embeds with the same model (`EMBEDDING_MODEL_ARN`) | `infra/constructs/s3-vectors-kb-construct.ts` |
| *(context `rerankerModelArn`, no default)* | **Reranker**, only when set. A foundation-model ARN in eu-central-1 | `src/implementations/bedrock/converse-generation.ts`, `infra/model-region-check.ts` |
| `eu.anthropic.claude-haiku-4-5-20251001-v1:0` | **Generation.** The dev default `MODEL_PROFILE_ID`; `MODEL_ARN` overrides it (AGENTS.md rule 2). The deploy helper passes it as `--context modelArn`. `RagRetrievalStack` copies it into a tagged profile, so spend carries `project=rag-system` ([D-107](../decision-log.md#d-107)). It runs `Converse`, the Non-answer check and the rewrite | `scripts/deploy-dev.sh` |

**No reranking model is used unless `rerankerModelArn` is set.** The accuracy levers in code are hybrid search
(the only retriever, D-235), the
`deprecated` metadata filter and `numberOfResults`. A reranker runs only when
`rerankerModelArn` is set.

> Strings such as `arn:aws:bedrock:eu-west-1::inference-profile/eu.anthropic.claude-haiku`,
> `eu.test`, `eu.x` and `eu.test-model` appear in `src/implementations/bedrock/*.test.ts`. These are **test
> doubles**, not real model identifiers - do not treat them as configuration.

---

## Third-party / SaaS integrations

| Integration | Purpose | Credentials |
|---|---|---|
| **GitLab** (gitlab.com or self-managed via `gitlabBaseUrl`) | Twice-daily import of employee-readable Markdown into `gitlab/`, SHA-gated idempotent writes, removal markers on removal. Client on the built-in `fetch` (`ingestion/sources/gitlab-client.ts`) | Group or project access token (bot user), scope `read_api` (`read_repository` cannot call `/projects` or `/repository/tree`), in the Secrets Manager secret `GitlabToken`; the Lambda reads `GITLAB_TOKEN_SECRET_ARN` |
| **Atlassian Confluence Cloud** | Twice-daily import of allowlisted spaces: pages as rendered HTML → `confluence/` (indexed) | Basic auth JSON `{"email","token"}` in the Secrets Manager secret `ConfluenceToken`; the Lambda reads `CONFLUENCE_SECRET_ARN` |
| **Backstage** | Hosts 2 plugins. `@internal/plugin-rag` (frontend): the "Ask the docs" widget. `@internal/plugin-rag-backend` (backend): needs a Backstage sign-in, then forwards to the RAG API with a hashed `x-rag-user` and, for a follow-up, `x-rag-session-id`. The API does not enforce this route | Host `app-config.yaml`: `rag.apiBaseUrl` (the `QueryApiEndpoint` output, required), `rag.timeoutMs` (optional, 35000), `rag.sharedSecret` (optional, a Backstage secret; sent as `x-rag-shared-secret` for the API's secret-header mode). See the plugin README |
| **Google Fonts** (build time only) | `scripts/vendor-fonts.mjs` fetches the css2 stylesheet and the woff2 files once and vendors them into `docs/stylesheets/fonts/`. The published site makes **no** runtime request to Google | none |

---

## CI/CD and docs hosting

- **CI: GitLab CI** (`.gitlab-ci.yml`) is defined but has not run yet. The stages, jobs and gates are in
  [`ci-pipeline.md`](../ci-pipeline.md).
- **Deploy**: dev with `scripts/deploy-dev.sh` (resolves the model ARN live from Bedrock, diffs by default,
  checks the account read-only with `--checks`, deploys with `--deploy`). Production with
  `pnpm run deploy:validate`, `deploy:review` and `deploy:production` (`scripts/deploy-production.ts`), in CI only.
- **Quick check / Evaluation**: `scripts/quick-check.mjs` (`pnpm run quick-check`, needs `RAG_BASE_URL`)
  and `eval/run_live_eval.mjs` (`pnpm run eval:live`).
- **Docs hosting**: Zensical builds `docs/` → `site/`, published by `RagDocsStack` to a private
  S3 bucket behind CloudFront OAC. Mermaid and fonts are vendored so the site works offline/behind a
  firewall. No GitLab Pages, no GitHub Pages, no external docs SaaS.
- **App hosting**: none. The chat runs only inside Backstage.

---

## Secrets & configuration

Names only. No values, tokens, ARNs or account identifiers are reproduced here, and none belong in
this repo - `docs/13_connecting_data_sources.md`: tokens go **only** into Secrets Manager; deploy-time
context is for non-secret config.

**Secrets Manager (logical IDs; source tokens are populated post-deploy)**
`GitlabToken`, `ConfluenceToken` - one pair, in `RagIngestionStack`.
`ProxySecret` (`RagRetrievalStack`, mode `secret-header` only) - generated by CDK, not empty.

**SSM Parameter Store** - not used by the application. The Spend stop item lives in DynamoDB, not SSM
(ADR-0007 update, noted in `infra/lambdas/budget-watcher/index.ts`). CDK bootstrap creates its own
version parameter, which is infrastructure, not app config.

**CDK context keys** (`--context k=v`, re-supplied on every deploy; parsed in `infra/config.ts`)
`env`, `modelArn`, `nonAnswerCheckModelArn`, `dailyCap`, `groundingThreshold`, `gitlabProjects`,
`gitlabBaseUrl`, `confluenceSpaces`, `confluenceBaseUrl`, `numberOfResults`, `suppressDeprecated`,
`generationMaxTokens`, `generationTemperature`,
`allowedOrigins`, `indexWarnAfterHours`, `opsAlertEmail`, `apiProtection` (`none` or `secret-header`),
`nonAnswerCheck`, `rerankerModelArn`, `guardrailTier`, `embeddingModelArn`,
`queryApiMigration` (`regional-first`, [D-169](../decision-log.md#d-169)),
`monthlyBudgetUsd`, `dailyBudgetUsd`, `organizationManagementAccount`, `anomalyMonitorArn`,
`evalSchedule`, `invocationLogging` (`on` or `off`), `docsStack`, `sourceImport`, `syncSchedulesEnabled`,
`mcpGateway` (dev only), and the dev mock keys `sourceMock`, `sourceMockLatencyMs`, `sourceMockRetryAfterSeconds`,
`sourceMockSlowGitlab`. The list is `grep tryGetContext infra`.

**Query Lambda environment**: the full list, with defaults, readers and context keys, is
`contracts/query-settings.ts` ([D-104](../decision-log.md#d-104)). `infra/retrieval-stack.ts` parses the context with it,
`infra/constructs/query-api-construct.ts` writes the variables with it, and `src/compose.ts` reads them with it.

| Required at cold start | Optional |
|---|---|
| `SYSTEM_STATE_TABLE_NAME`, `DAILY_CAP`, `INDEX_WARN_AFTER_HOURS`, `GUARDRAIL_ID`, `GUARDRAIL_VERSION`, `IO_GUARDRAIL_ID`, `IO_GUARDRAIL_VERSION`, `AUDIT_LOG_GROUP`, `AUDIT_LOG_STREAM`, `FEEDBACK_TABLE_NAME`, `CONVERSATION_TABLE_NAME`, `VECTOR_INDEX_ARN`, `EMBEDDING_MODEL_ARN`, `MODEL_ARN` (`required-at-cold-start`: synth runs without it, a cold start fails) | `FRESHNESS_REQUIRED_SOURCES` (empty = no source, D-206), `TRUSTED_ORIGINS`, `NUMBER_OF_RESULTS`, `SUPPRESS_DEPRECATED`, `GENERATION_TEMPERATURE`, `GENERATION_MAX_TOKENS`, `RERANKER_MODEL_ARN`, `NON_ANSWER_CHECK_MODEL_ARN`, `NON_ANSWER_CHECK`, `API_PROTECTION` (`none` default), `API_PROTECTION_SECRET_ARN` (required when `secret-header`) |

**Budget watcher Lambda**: `SYSTEM_STATE_TABLE_NAME`, `BUDGET_TOPIC_ARN`, `EXPECTED_ACCOUNT_ID`.

**GitLab importer Lambda** (`gitlabConfig` in `ingestion/handlers/config.ts`; the 2 rate settings are read in `ingestion/handlers/run-import.ts`)
`S3_BUCKET`, `GITLAB_BASE_URL`,
`GITLAB_TOKEN_SECRET_ARN`, `SOURCE_NAME`, `SYSTEM_STATE_TABLE_NAME`,
`REQUESTS_PER_MINUTE`, `CONCURRENCY` (from context `sourceImport.<source>`; only these 2 keys), `AWS_REGION`. The importer has no path-prefix setting;
every `.md` path in a configured project is imported.
The project allowlist is not an env var: it is the bundled file `allowed-projects.json` (Lambda env vars hold 4 KB in total).

**Confluence importer Lambda** (`confluenceConfig` in `ingestion/handlers/config.ts`)
`S3_BUCKET`, `CONFLUENCE_BASE_URL`, `CONFLUENCE_SECRET_ARN`, `SOURCE_NAME`, `SYSTEM_STATE_TABLE_NAME`,
`REQUESTS_PER_MINUTE`, `CONCURRENCY`, `AWS_REGION`.
The space allowlist is the bundled file `allowed-spaces.json`.

**Owner / script environment**: `AWS_PROFILE`, `AWS_REGION`, `AWS_DEFAULT_REGION`, `REGION`,
`MODEL_ARN`, `MODEL_PROFILE_ID`, `EXPECTED_ACCOUNT_ID`, `OPS_ALERT_EMAIL` (`scripts/deploy-dev.sh`),
`RAG_BASE_URL`, `RAG_QUICK_CHECK_GROUNDED_Q`, `RAG_QUICK_CHECK_OUT_OF_CORPUS_Q` (`scripts/quick-check.mjs`).

**Account-level toggles that no IaC can create** (`docs/deploy-dev-from-a-laptop.md` Steps 6 and 14) are 3 items:

1. Bedrock **model access** in eu-west-1 for the embedding model (Titan Text Embeddings V2 unless `embeddingModelArn`
   names another) and for at least one Claude model via its `eu.` inference profile.
2. `cdk bootstrap` for the account and region.
3. **Activation of the `project` cost-allocation tag** in the Billing console. Without it, the tag-scoped budgets (§16) match
   no spend and never fire.

---

## Cross-project coupling (shared AWS account)

`rag-system` is **not alone in its AWS account**. The `project-agent` project deploys into the
**same account, same region**. That is why every stack here carries the `Rag*` prefix:
`RagIngestionStack`, `RagRetrievalStack` and `RagDocsStack`. Without the prefix, CloudFormation would have applied rag-system's
`IngestionStack` template as an **update to
project-agent's live `IngestionStack`**.

**What the cost tag fixes.** A `CfnBudget` with **no `costFilters`** is *account-wide* in AWS
Budgets. project-agent's spend would then count against this project's monthly budget ceiling (§16).
At 100 % the notification drives the Budget watcher Lambda to write the Spend stop item.
`DynamoCostGuard` then blocks every cost-incurring path. So **project-agent's bill could take
rag-system's `/query` offline**. The `user:project$rag-system` tag filter plus the app-wide
`Tags.of(app)` stamp scopes the budget to this project's own resources and closes that path.
(Caveat: it works only after you activate the tag in the Billing console - see §16.)

**Couplings that REMAIN - the tag filter does not touch these.** They are account-level quotas, and
no tag can partition them:

| Shared thing | Why it stays shared | Effect if the co-tenant is busy |
|---|---|---|
| **Bedrock throughput quotas** (model/inference-profile requests-per-minute and tokens-per-minute) | Applied **per account + region**, not per stack or per tag | `Converse` and the question embedding can be **throttled** by project-agent's Bedrock traffic - seen as retrieval errors / raised latency, not as a budget breach |
| **Lambda concurrency** (the account's regional concurrent-execution pool) | A single per-account pool; `QueryFn`'s reserved concurrency of 20 *carves out* of it but also *caps* it | Co-tenant bursts can exhaust the unreserved pool and throttle the sync machines' other tasks and the Budget watcher itself; each importer reserves `sourceImport.<source>.concurrency` instances (default 1, maximum 40) |
| **Service quotas generally** (CloudFormation stacks, S3 buckets, Secrets Manager secrets, SNS topics…) | Per account | Quota exhaustion by either project fails the other's deploy |
| **IAM** | One account, one set of principals | An over-broad deploy role in either project can reach the other's resources |

Separate AWS accounts are the only real fix for these; the tag filter is deliberately scoped to the
**money backstop** only.

---

## Explicitly *not* used

This list records what the system does not use, so nobody adds it by assumption.
The system has **no OpenSearch Serverless**, **no Aurora/pgvector**, **no
Pinecone/Neptune/RDS vector store** and **no reranking model by default** (the answer
path calls Bedrock Rerank only when `rerankerModelArn` is set). It has **no Cognito or SSO on `/query`** and no IP
allowlist (ADR-0019). It has **no WAF** and **no KMS CMK by default**
(S3-managed encryption today; a CMK for the audit log is ticket 66). The opt-in invocation logging
(context `invocationLogging=on`) creates 1 KMS key for its log group. **No
VPC/PrivateLink**.
