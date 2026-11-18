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
| `RagStack` | `infra/app.ts` | Legacy single-stack **Managed KB** engine (ADR-0015 arm A); kept until cutover. Built only with `--context legacyStack=true` ([D-105](../decision-log.md#d-105)) |
| `RagIngestionStack` | `infra/ingestion-stack.ts` | Target engine — corpus, exporters, **S3 Vectors KB**, sync workflow, shared ops SNS |
| `RagRetrievalStack` | `infra/retrieval-stack.ts` | Target engine — `/query` + `/feedback`, cost guard, guardrail, audit |
| `RagDocsStack` | `infra/web-stack.ts` | Published MkDocs site (added only by `--context docsStack=true`; needs `site/`) |

---

## AWS services

### 1. Amazon Bedrock — Knowledge Bases (the vector store)

Two engines coexist; they use **different** knowledge-base types.

**Target engine — a classic `VECTOR` Bedrock Knowledge Base backed by Amazon S3 Vectors.**
Declared in `infra/constructs/s3-vectors-kb-construct.ts`, fully native CloudFormation:

| Logical ID | Resource | Detail |
|---|---|---|
| `VectorBucket` | `AWS::S3Vectors::VectorBucket` (`CfnVectorBucket`) | The vector store. Deletes only when empty |
| `VectorIndex` | `AWS::S3Vectors::Index` (`CfnIndex`) | `dataType: float32`, `dimension: 1024`, `distanceMetric: cosine`; `nonFilterableMetadataKeys: ['AMAZON_BEDROCK_TEXT','AMAZON_BEDROCK_METADATA','url','title','commit']` |
| `KnowledgeBase` | `AWS::Bedrock::KnowledgeBase` | name **`rag-s3v-kb`**, `type: VECTOR`, `storageConfiguration.type: S3_VECTORS`; embedding model from context `embeddingModelArn`, default Titan Text Embeddings V2 ([D-104](../decision-log.md#d-104), a one-way door) |
| `KbRole` | IAM role assumed by `bedrock.amazonaws.com` (scoped by `aws:SourceAccount`) | `s3vectors:` Get/List/Put/Query/DeleteVectors + GetVectorBucket/GetIndex on this bucket+index; `bedrock:InvokeModel` on the embedding model; S3 read on the indexed prefixes only |
| `CorpusDataSource-gitlab` | `AWS::Bedrock::DataSource` | name `rag-s3v-kb-s3-gitlab`, inclusion prefix `gitlab/` |
| `CorpusDataSource-confluence` | `AWS::Bedrock::DataSource` | name `rag-s3v-kb-s3-confluence`, inclusion prefix `confluence/` |

One data source **per prefix** because the classic S3 data source accepts at most one inclusion
prefix. Both use `dataDeletionPolicy: DELETE` and `FIXED_SIZE` chunking (`maxTokens: 512`,
`overlapPercentage: 20`) — chunking is a one-way door after data-source creation.

> There is **no OpenSearch Serverless collection, no Aurora/pgvector, no Pinecone**. The vector store
> is S3 Vectors, and `docs/17_secrets_and_tokens.md` states it explicitly: "No OpenSearch / reranker
> credentials — S3 Vectors is semantic-only (ADR-0017)". The optional Rerank step on the Converse
> path (D-100) is a Bedrock API call under the query role, not a separate store or credential.

**Legacy engine — a Bedrock *Managed* Knowledge Base** (`type: MANAGED`, `embeddingModelType: MANAGED`,
no customer storage configuration, so no customer-visible vector store). Provisioned through
Lambda-backed custom resources because the repo's standing rule is to keep provisioning this legacy
path through `ManagedKbConstruct` — the live-proven Lambda-backed custom resource — until
target-account proof shows native CDK/CloudFormation covers the full managed-KB workflow
(`AGENTS.md` rule 12). That is a provisioning rule, not evidence that no native type
exists: the same invariant explicitly records the old blanket "no CFN support" claim as **too
broad**, since current AWS docs expose managed data-source pieces and S3 Vectors storage.
Declared in `infra/constructs/managed-kb-construct.ts` + `infra/lambdas/managed-kb/index.ts`:
logical IDs `KbServiceRole`, `KbOnEvent`, `KbIsComplete`, `KbProvider`, `ManagedKb` (KB name
**`rag-managed-kb`**), `KbDsOnEvent`, `KbDsIsComplete`, `KbDsProvider`, `ManagedKbDataSource`
(name `rag-managed-kb-s3`).

### 2. Amazon Bedrock — Guardrails
A guardrail is a Bedrock filter that checks text. There are 2, both in
`infra/constructs/query-api-construct.ts`.

- **Grounding guardrail.** `Guardrail` (`CfnGuardrail`, name `rag-grounding-guardrail-<backend>`)
  with a single `contextualGroundingPolicyConfig` filter
  `{ type: 'GROUNDING', threshold: 0.7 (overridable), action: 'BLOCK', enabled: true }`, plus
  `GuardrailVersion` (`CfnGuardrailVersion`). Used only post-answer via `ApplyGuardrail`
  (`src/adapters/bedrock/guardrails-grounding.ts`): one grounding check per answer. No retrieval call
  attaches it in-call ([D-49](../decision-log.md#d-49)).
- **Input-output guardrail** ([D-99](../decision-log.md#d-99), S3 Vectors engine only).
  `InputOutputGuardrail` plus `InputOutputGuardrailVersion`. It checks the question for prompt
  attacks and 5 kinds of harmful content (HIGH, BLOCK), and masks 10 types of personal data in the
  answer (ANONYMIZE). It has no grounding filter. `S3VectorsRetrieval` sends it with each
  RetrieveAndGenerate call (`IO_GUARDRAIL_ID`, `IO_GUARDRAIL_VERSION`). The Converse path does not
  use it.

Context `guardrailTier` sets the tier: `classic` (default) or `standard`. `standard` adds the EU
guardrail profile `eu.guardrail.v1:0` (`crossRegionConfig`) to both guardrails, and gives the
query role `bedrock:ApplyGuardrail` on that profile in each EU destination Region. CloudFormation
has no tier setting for the contextual-grounding filter, so grounding stays Classic on `standard`.
Each version description names the tier, so a tier change cuts new versions.

### 3. Amazon Bedrock — Agent Runtime & Runtime APIs
- `RetrieveAndGenerate` — `src/adapters/bedrock/s3-vectors-retrieval.ts`; the search settings it
  shares with the Converse path are in `src/adapters/bedrock/knowledge-base-retrieval.ts` (includes `orchestrationConfiguration.queryTransformationConfiguration.type = 'QUERY_DECOMPOSITION'`
  when enabled, and a `notEquals` metadata filter on `deprecated` for freshness).
- `AgenticRetrieveStream` (legacy engine) — `src/adapters/bedrock/bedrock-retrieval.ts`.
  IAM note recorded live: `bedrock:AgenticRetrieveStream` does not support resource-level
  permissions and must be granted on `*`.
- `ApplyGuardrail`, `Converse` — `src/adapters/bedrock/{guardrails-grounding,bedrock-answerability}.ts`.
- `Retrieve`, `Converse`, `Rerank` — `src/adapters/bedrock/converse-generation.ts`, only with
  context `generationPath=converse` ([D-100](../decision-log.md#d-100)). `Rerank` runs only when
  `rerankerModelArn` is set, through a client pinned to eu-central-1 (`RERANK_REGION`,
  `src/adapters/bedrock/client.ts`): eu-west-1 has no Rerank. `bedrock:Rerank` has no resource
  type, so the query role gets it on `*`, and only on this path.
- `StartIngestionJob`, `GetIngestionJob` — `infra/constructs/sync-workflow-construct.ts`. A
  `ConflictException` from `StartIngestionJob` is retried (`startJob.addRetry`); no code calls
  `ListIngestionJobs`.

### 4. Amazon Bedrock — Data Automation (BDA)
Removed (D-71). No construct, grant or setting uses it.

### 5. Amazon S3
| Logical ID | Stack / file | Purpose |
|---|---|---|
| `CorpusBucket` | `RagStack` (`infra/app.ts`), `RagIngestionStack` (`infra/ingestion-stack.ts`) | The evidence spine. Prefixes: `gitlab/` and `confluence/` (indexed), `ingestion-state/` (SHA manifests). `S3_MANAGED` encryption, `BLOCK_ALL` public access, `enforceSSL`, auto-delete only in dev. In `RagIngestionStack` it is versioned, and old versions expire after 30 days ([D-105](../decision-log.md#d-105)). Versioning cannot be turned off later, only suspended |
| `SeedCorpus` | both, conditional | `BucketDeployment` of `sample-corpus/` to `gitlab/meridian/handbook` — dev only, and only while no real GitLab projects are configured |
| `Site/Bucket` | `RagDocsStack` (`infra/constructs/static-site-construct.ts`) | Private origin bucket for the docs site |

### 6. Amazon S3 Vectors
See §1 — `CfnVectorBucket` + `CfnIndex` in `infra/constructs/s3-vectors-kb-construct.ts`. This is the
system's vector database.

### 7. Amazon DynamoDB
All `PAY_PER_REQUEST`, partition key `pk` (string).

| Logical ID | Stack / file | Purpose |
|---|---|---|
| `CostTable` | `RagStack`, `RagRetrievalStack` | Org-wide query counter + the kill-switch item (`pk='killswitch'`); `ttl` expires daily-counter items after two days. Each fresh guarded execution increments atomically through `src/adapters/dynamo/dynamo-cost-guard.ts` |
| `ExactIndexTable` | `RagStack`, `RagIngestionStack` | Exact-lookup index, key value `kind#value` (`src/adapters/dynamo/dynamo-exact-lookup.ts`) |
| `FreshnessTable` | `RagIngestionStack`, imported by `RagRetrievalStack` | Per-source complete-index watermark, latched urgent-withdrawal pause and source lease. Query admission batch-reads it strongly consistently and blocks answering only when the operator pause is set; a missing, stale (older than `indexWarnAfterHours`, default 48) or partial watermark answers and reports itself in `index` ([D-75](../decision-log.md#d-75)). |
| `FeedbackTable` | `RagRetrievalStack` only | One item per answer (`pk = traceId`) for `/feedback` verdicts, harvested into the eval golden set |

### 8. AWS Lambda
| Logical ID | Runtime | File | Purpose |
|---|---|---|---|
| `QueryApi/QueryFn` | `NODEJS_24_X`, 25 s, 512 MB, reserved concurrency 20 | `infra/constructs/query-api-construct.ts` → `src/adapters/serving/entry.ts` | The composed app: `/query` + `/feedback`; its application deadline reserves four seconds for auditing. |
| `QueryApi/UiFn` | `NODEJS_24_X`, 10 s, 128 MB | same → `infra/ui/handler.mjs` | Static query console on `GET /`, stdlib-only, no SDK, so it shares the API's one URL. **Dev only**: absent from the production template (ticket 20) |
| `CostControl/CircuitBreaker` | `NODEJS_24_X`, 30 s | `infra/constructs/cost-control-construct.ts` → `infra/lambdas/circuit-breaker/index.ts` | Validated Budgets notification → writes the kill-switch item |
| `Ingestion/ExportFn` | `PYTHON_3_14`, 15 min (`EXPORT_TIMEOUT`, D-96), 512 MB | `infra/constructs/ingestion-construct.ts` → `ingestion/gitlab_export/handler.py` | GitLab export, invoked by the workflow when a GitLab source is configured. Saves the sync state per scope and stops 90 s before the timeout (`BUDGET_RESERVE_MS`, env `EXPORT_RESERVE_SECONDS`) |
| `ConfluenceIngestion/ExportFn` | `PYTHON_3_14`, 15 min (`EXPORT_TIMEOUT`), 512 MB | `infra/constructs/confluence-ingestion-construct.ts` → `ingestion/confluence_export/handler.py` | Confluence page-text export, invoked by the workflow when spaces are configured |
| `ManagedKb/Kb{OnEvent,IsComplete,DsOnEvent,DsIsComplete}` + 2 `Provider` framework functions | `NODEJS_24_X` | `infra/constructs/managed-kb-construct.ts` | Managed-KB custom resources (legacy stack only) |
| `SeedCorpus` / `Site/Deploy` handlers | CDK-provided | `aws-s3-deployment` | Asset uploads |

The 2 Python Lambdas share `infra/constructs/python-export-lambda.ts` (helper function, not an L3
construct, deliberately — so logical IDs of the stateful DLQ/log groups never move).

### 9. Amazon API Gateway (REST)
`infra/constructs/query-api-construct.ts`: `QueryApi/QueryApi` — `RestApi` named
`rag-query-api-<backend>` (`rag-query-api-managed-kb` / `rag-query-api-s3-vectors`), stage `prod`,
throttling 20 req/s steady / 40 burst. Routes: `POST /query`, `POST /feedback` (only when a feedback
table is supplied), `GET /` (console, dev only: not in the production template, ticket 20). CORS is **off by default**. When `allowedOrigins` contains
exact HTTP(S) origins, API Gateway exposes POST/OPTIONS preflight and the Lambda independently
enforces the same origin list, including `x-idempotency-key`; wildcard origins are rejected.
There is **no access control** on the API: no resource policy, no IP allowlist (removed, ADR-0019;
supersedes ADR-0009). `AuthorizationType.NONE` on every method — there is no Cognito,
no authorizer, no WAF. Backstage is the intended route, not an enforced boundary. The optional
`apiProtection` mode `secret-header` (ADR-0020, D-95) adds a check in the Lambda, not in API
Gateway: a request without the right `x-rag-proxy-secret` header gets 403 `request/forbidden`.

### 10. Amazon CloudWatch Logs
- Audit sinks: `/rag/audit` belongs to the legacy `RagStack`; `/rag/audit-retrieval` belongs to
  `RagRetrievalStack`. Target audit and operational logs retain for **one month**. Written by
  `src/adapters/cloudwatch/cloudwatch-audit-log.ts`.
- Operational groups: every Lambda and the state machine get an explicit `ONE_MONTH` group via
  `opsLogGroup()` (`infra/constructs/log-retention.ts`) rather than the deprecated `logRetention` prop.
- **Vended log delivery from the Knowledge Base**: `KbLogs` (log group), `KbLogSource`
  (`CfnDeliverySource`, `logType: APPLICATION_LOGS`, named `<stackName>-kb-logs`), `KbLogDest`
  (`CfnDeliveryDestination`), `KbLogDelivery` (`CfnDelivery`) — `infra/constructs/s3-vectors-kb-construct.ts`.
- `KbIngestionFailures` — `MetricFilter` on
  `$.event.resource_statistics.number_of_resources_failed`, namespace **`RagIngestion`**, metric
  **`KbDocumentIngestionFailures`**.

### 11. Amazon CloudWatch (alarms)
Via `opsAlarm()` (`infra/constructs/ops-alarm.ts`), each wired to the ops SNS topic on both ALARM and OK:
`KbIngestionFailureAlarm`, `Api5xxAlarm`, `QueryFnErrorsAlarm`, `QueryFnThrottlesAlarm`,
`QueryFnDurationAlarm` (p95 > 80 % of the 25 s timeout), `BedrockThrottlesAlarm`, `RefusalRateAlarm`,
`AuditDeliveryFailedAlarm`, the exporter `ExportErrorsAlarm` (Lambda `Errors`, D-87), sync
failed/timed-out/aborted alarms, `SourceFreshnessAlarm-<branch>`, the EventBridge target-DLQ alarm,
`CircuitBreakerErrorsAlarm` and `KillSwitchEngagedAlarm`. Alarms on the first event:

- `CapReachedAlarm` and `PermanentRetrievalErrorsAlarm` (`infra/constructs/observability-construct.ts`):
  metric filters on `/rag/audit-retrieval` for `errorKind` `cost/over-cap` and `retrieval/permanent`,
  Sum ≥ 1 in 5 min (D-94).
- `BreakerUnrecognisedAlarm` (`infra/constructs/cost-control-construct.ts`): the circuit breaker got a
  delivery it cannot read as a Budgets message (`RAG_BREAKER_UNRECOGNISED`, D-97).
- Per exporter (`infra/constructs/python-export-lambda.ts`): quarantine (`RAG_INGEST_QUARANTINE`), stale
  project or space (`RAG_INGEST_PROJECT_STALE`) and `BudgetStopAlarm`, metric `BudgetStops-<source>` (`RAG_INGEST_BUDGET_STOP`:
  a run stopped before the timeout and left scopes for the next run, D-96).

### 12. Amazon SNS
| Logical ID | File | Purpose |
|---|---|---|
| `OpsAlerts` | `infra/ingestion-stack.ts` (display name `rag-ops-alerts`) | One ops topic for both stacks. A supplied `opsAlertEmail` context creates an email subscription; the checked-in production value is deliberately non-routable and AWS email confirmation is still required. |
| `CostControl/BudgetAlarmTopic` | `infra/constructs/cost-control-construct.ts` | Budgets → circuit breaker; resource policy allows `budgets.amazonaws.com` to publish |

### 13. Amazon SQS
Dead-letter queues, 14-day retention, one per Python exporter, wired both as the Lambda DLQ and as the
EventBridge target DLQ (`infra/constructs/python-export-lambda.ts`): `IngestionDlq`, `ConfluenceDlq`.
The workflow invokes the exporters synchronously, so nothing writes to them on the target path (D-87).
The sync workflow's schedule rules have their own target DLQ, `SyncTargetDlq`, with
`SyncTargetDlqAlarm` (`infra/constructs/sync-workflow-construct.ts`).

### 14. Amazon EventBridge (Scheduler rules)
The target workflow uses `SyncWorkflow/SyncSchedule03` and `SyncWorkflow/SyncSchedule15` — **03:00 and 15:00 UTC** (`SYNC_SCHEDULE_HOURS_UTC`) — when at least one GitLab project
or Confluence space is configured. It is the single source-sync owner: exporter schedules are disabled
and `TRIGGER_INGESTION=false`. The helper can create individual EventBridge rules for legacy/direct
invocation modes, but those are not the configured-source target path.

### 15. AWS Step Functions
`SyncWorkflow/SyncMachine` — a **Standard** state machine (Express's 5-minute cap is too short for
ingestion-job polling), 4-hour timeout, `ERROR`-level execution logs.
States per branch take a source lease before export, then run `Export-<n>` →
`StartIngestionJob-<n>` (deterministic `ClientToken`; a conflict is retried, never attached to a
different run) → terminal poll. Only a complete export with a successful job and zero document
failures reaches `CommitSource-<n>` → `PublishWatermark-<n>`. The commit invokes the exporter
Lambda again: the ingestion engine writes the watermark and releases the lease in one transaction
(D-70); the workflow writes no DynamoDB item. An incomplete export alerts, deliberately withholds
its watermark and invokes the engine's release. Created only when at least one exporter is
configured. File: `infra/constructs/sync-workflow-construct.ts`.

### 16. AWS Secrets Manager
`GitlabToken` and `ConfluenceToken` in both `RagStack` (`infra/app.ts`) and `RagIngestionStack`
(`infra/ingestion-stack.ts`) — created **empty** by CDK, populated after deploy with
`put-secret-value`. Rotation is manual (`docs/17_secrets_and_tokens.md`).
`ProxySecret` in `RagRetrievalStack`, only in `apiProtection` mode `secret-header` (D-95): CDK
generates a value; the query Lambda reads it once per cold start through the Parameters and Secrets
Lambda Extension (`src/adapters/secrets/extension-secret.ts`), so after a rotation warm Lambdas keep
the old value until they recycle.

### 17. AWS Budgets
`CostControl/MonthlyBudget` (`CfnBudget`) — `budgetType: COST`, `timeUnit: MONTHLY`, default limit
**50 USD** (context `monthlyBudgetUsd`), notification `ACTUAL > 100 %` → the breaker SNS topic → the
circuit-breaker Lambda → kill-switch item in DynamoDB. ACTUAL above 50 % and 80 % and FORECASTED above
100 % go to OpsAlerts. `CostControl/DailyBudget` — `timeUnit: DAILY`, default limit **20 USD** (context
`dailyBudgetUsd`), `ACTUAL > 100 %` → OpsAlerts only: it alerts and never trips the kill-switch (D-84).
`infra/constructs/cost-control-construct.ts`.

**Scoped to this project, not to the account.** Both budgets carry
`costFilters: { TagKeyValue: ['user:project$rag-system'] }` — AWS Budgets tag-filter grammar
`user:<TagKey>$<TagValue>`, built from `COST_TAG_KEY` / `COST_TAG_VALUE` / `COST_TAG_FILTER` in
`infra/config.ts`. The matching tag is stamped on **every** resource in **every** stack by
`Tags.of(app).add(COST_TAG_KEY, COST_TAG_VALUE)` in `buildApp()` (`infra/app.ts`). The construct
takes an optional `costTagFilter` prop for a future tag scheme; passing `undefined` is deliberately
*not* supported, because an unfiltered budget silently re-couples this kill-switch to every other
project in the account. `tests/fitness/cost-controls.fitness.test.ts` asserts the filter on both
target budgets; `tests/fitness/wiring.fitness.test.ts` asserts it on the legacy `RagStack`.

> **The filter depends on a manual Billing-console step, and it fails *silently*.** `project` must be
> **activated as a cost-allocation tag** (**Billing → Cost allocation tags → User-defined**). Until it
> is activated the filter matches **no spend at all**, so the budget never reaches 100 %, the circuit
> breaker never fires, and the money backstop is **inert rather than wrong-but-loud**. Activation
> applies only to usage recorded *after* it is switched on — it does not backfill — and can take up
> to **24 h** to take effect. Verify with a tag-scoped Cost Explorer query before relying on the
> breaker. See `DEPLOY.md` §"Prerequisites that `cdk deploy` CANNOT create".

### 18. Amazon CloudFront + AWS Certificate-free default domain
`infra/constructs/static-site-construct.ts`: `Site/Distribution` with
`S3BucketOrigin.withOriginAccessControl(bucket)` (OAC, no public bucket, no OAI),
`REDIRECT_TO_HTTPS`, `defaultRootObject: index.html`, used only by `RagDocsStack` (the CloudFront chat
app, `RagWebStack`, was removed by ticket 20). `Site/Deploy` uploads and invalidates `/*` on every deploy.
The distribution domain is emitted as the `Site/Url` stack output.

### 19. AWS IAM
Roles and inline policies throughout; notable scoping decisions are documented in-file: the KB service
role trust is constrained with `aws:SourceAccount` (confused-deputy guard), `iam:PassRole` is
conditioned on `iam:PassedToService = bedrock.amazonaws.com`, and S3 grants are per-prefix
(`gitlab/*`, `confluence/*`, `ingestion-state/*`).

### 20. AWS CloudFormation / CDK
`cdk.json` runs `pnpm exec tsx infra/app.ts`. `cdk bootstrap` is a documented prerequisite (creates the
bootstrap S3 bucket/ECR repo/SSM version parameter in the account — `DEPLOY.md` §2). `custom-resources.Provider`
is used for the managed-KB lifecycle. Production safety is `--context env=prod` →
`RemovalPolicy.RETAIN` + stack `terminationProtection`.

### 21. AWS STS (tooling only)
`scripts/deploy-dev.sh` calls `aws sts get-caller-identity` to fail early
on unresolvable credentials. Not a runtime dependency.

---

## Models

| Identifier (exact string as found) | Role | Where |
|---|---|---|
| `amazon.titan-embed-text-v2:0` | **Embedding** for the S3 Vectors KB, the default. Context `embeddingModelArn` replaces it ([D-104](../decision-log.md#d-104)); `parseEmbeddingModelArn` (`infra/config.ts`) accepts only a foundation-model ARN in eu-west-1. A change replaces the Knowledge Base and needs a full re-ingest. Output dimension 1024 matching the index | `infra/constructs/s3-vectors-kb-construct.ts` |
| *(context `rerankerModelArn`, no default)* | **Reranker**, Converse path only ([D-100](../decision-log.md#d-100)). A foundation-model ARN in eu-central-1 | `src/adapters/bedrock/converse-generation.ts`, `infra/model-residency.ts` |
| `eu.anthropic.claude-haiku-4-5-20251001-v1:0` | **Generation** — the dev deploy helper's default `MODEL_PROFILE_ID` (models are configuration, [D-45](../decision-log.md#d-45); Sonnet 4.5 is Legacy and refused, D-52). The helper resolves it to an ARN and passes as `--context modelArn`; `MODEL_ARN` overrides it. Since 2026-11-18 the dev account passes a tagged application inference profile copied from this profile, so model spend carries `project=rag-system` (D-56). Feeds `RetrieveAndGenerate` **and** the answerability judge (same `MODEL_ARN`) | `scripts/deploy-dev.sh` |
| *(a Haiku-class `eu.` inference profile — no exact ID committed)* | Intended cheaper **generation** model. `DEPLOY.md` and `docs/17_secrets_and_tokens.md` instruct reading the ARN live (`aws bedrock list-inference-profiles … contains(inferenceProfileId,'haiku')`) and name it "Claude Haiku 4.5", but **no literal model ID string exists in the code** — the working agreement is "never type an inference-profile ARN" | `DEPLOY.md` §Prerequisites step 4, `docs/17_secrets_and_tokens.md` §2 |
| *(none — `foundationModel: { type: 'MANAGED' }`)* | Legacy engine generation. AWS selects the model; no customer model ID and no customer model access needed | `src/modules/agentic/agentic-config.ts`, `src/compose.ts` |

**No reranking model is used on the default path.** `docs/17_secrets_and_tokens.md` states S3 Vectors
is semantic-only; the accuracy levers in code are `QUERY_DECOMPOSITION`, the `deprecated` metadata
filter and `numberOfResults`. A reranker runs only in the Converse experiment, when
`rerankerModelArn` is set (D-100).

> Strings such as `arn:aws:bedrock:eu-west-1::inference-profile/eu.anthropic.claude-haiku`,
> `eu.test`, `eu.x` and `eu.test-model` appear in `src/adapters/bedrock/*.test.ts`. These are **test
> doubles**, not real model identifiers — do not treat them as configuration.

---

## Third-party / SaaS integrations

| Integration | Purpose | Credentials |
|---|---|---|
| **GitLab** (gitlab.com or self-managed via `gitlabBaseUrl`) | Twice-daily export of employee-readable Markdown into `gitlab/`, SHA-gated idempotent writes, tombstones on removal, exact-lookup rows. Stdlib `urllib` client (`ingestion/gitlab_export/gitlab_client.py`) | Group or project access token (bot user), scope `read_api` (`read_repository` cannot call `/projects` or `/repository/tree`), in the Secrets Manager secret `GitlabToken`; the Lambda reads `GITLAB_TOKEN_SECRET_ARN` |
| **Atlassian Confluence Cloud** | Twice-daily export of allowlisted spaces: pages → `confluence/` (indexed) | Basic auth JSON `{"email","token"}` in the Secrets Manager secret `ConfluenceToken`; the Lambda reads `CONFLUENCE_SECRET_ARN` |
| **Atlassian Jira Cloud** | Removed (D-47). The live tier, its adapter and the `JIRA_*` variables are deleted. A `jira-key` front-matter identifier still resolves through the exact index. | None |
| **Backstage** | Hosts 2 plugins. `@internal/plugin-rag` (frontend): the "Ask the docs" widget and an optional page. `@internal/plugin-rag-backend` (backend): needs a Backstage user sign-in, then forwards to the RAG API with a hashed `x-rag-user`. The Backstage proxy is only a fallback (`rag.transport: proxy`). The API itself does not enforce this route | Host `app-config.yaml`: `rag.apiBaseUrl` (the `QueryApiEndpoint` output, required), `rag.timeoutMs` (optional, 35000), `rag.apiProtection.mode` (optional, only `none`), `rag.proxySecret` (optional, a Backstage secret; sent as `x-rag-proxy-secret` for the API's secret-header mode, D-95), `rag.transport` (optional, frontend). See the plugin README |
| **Google Fonts** (build time only) | `scripts/vendor-fonts.mjs` fetches the css2 stylesheet and the woff2 files once and vendors them into `docs/stylesheets/fonts/`. The published site makes **no** runtime request to Google | none |

---

## CI/CD and docs hosting

- **CI: GitLab CI** (`.gitlab-ci.yml`) — 3 stages: `validate`, `review`, `deploy`. The `validate`
  jobs need no AWS credentials: `backend` (`pnpm install --frozen-lockfile` then `pnpm run check`:
  `tsc --noEmit` → `eslint .` → `lint:mermaid` → `vitest run` → the gate test → `cdk synth`; `cdk.out/`
  kept 1 day on failure), the ingestion and harness Python tests, the offline score gate,
  `documentation` (`mkdocs build --strict`), `frontend` and `backstage-plugin`. `deployment:review` and
  `deployment:production` run only when `DEPLOYMENT_ENABLED` is set and never on a merge request
  (D-103). Each job is described in [`ci-pipeline.md`](../ci-pipeline.md). The pipeline has not run in
  GitLab yet. No GitHub Actions workflows exist.
- **Deploy**: `scripts/deploy-dev.sh` (resolves the model ARN live from Bedrock, diffs by default,
  checks the account read-only with `--preflight`, deploys with `--deploy`; D-67).
- **Smoke / eval**: `scripts/smoke.mjs` (`pnpm run smoke`, needs `RAG_BASE_URL`)
  and `eval/run_live_eval.mjs` (`pnpm run eval:live`).
- **Docs hosting**: MkDocs Material builds `docs/` → `site/`, published by `RagDocsStack` to a private
  S3 bucket behind CloudFront OAC. Mermaid and fonts are vendored so the site works offline/behind a
  firewall. No GitLab Pages, no GitHub Pages, no external docs SaaS.
- **App hosting**: none. The standalone chat app is a local dev harness only (ticket 20, D-51).

---

## Secrets & configuration

Names only. No values, tokens, ARNs or account identifiers are reproduced here, and none belong in
this repo — `docs/17_secrets_and_tokens.md`: tokens go **only** into Secrets Manager; deploy-time
context is for non-secret config.

**Secrets Manager (logical IDs; created empty, populated post-deploy)**
`GitlabToken`, `ConfluenceToken` — one pair per stack (`RagStack`, `RagIngestionStack`).
`ProxySecret` (`RagRetrievalStack`, mode `secret-header` only) — generated by CDK, not empty.

**SSM Parameter Store** — not used by the application. The kill-switch substrate is DynamoDB, not SSM
(ADR-0007 update, noted in `infra/lambdas/circuit-breaker/index.ts`). CDK bootstrap creates its own
version parameter, which is infrastructure, not app config.

**CDK context keys** (`--context k=v`, re-supplied on every deploy; parsed in `infra/config.ts`)
`env`, `modelArn`, `answerabilityModelArn`, `dailyCap`, `groundingThreshold`, `gitlabProjects`,
`gitlabBaseUrl`, `confluenceSpaces`, `confluenceBaseUrl`, `numberOfResults`, `suppressDeprecated`,
`generationPromptTemplate`, `generationMaxTokens`, `generationTemperature`, `queryDecomposition`,
`allowedOrigins`, `indexWarnAfterHours`, `opsAlertEmail`, `apiProtection` (`none` or `secret-header`),
`answerabilityCheck`, `generationPath`, `rerankerModelArn`, `guardrailTier`, `embeddingModelArn`,
`legacyStack`, `monthlyBudgetUsd`, `dailyBudgetUsd`, `organizationManagementAccount`, `anomalyMonitorArn`,
`evalSchedule`, `docsStack`. The list is `grep tryGetContext infra`.

**Query Lambda environment**: the full list, with defaults, readers and context keys, is
`contracts/query-lambda-env.contract.json` (D-104). `infra/constructs/query-api-construct.ts` writes
from it; `readConfig` in `src/compose.ts` reads through it.

| Required | Optional |
|---|---|
| `KNOWLEDGE_BASE_ID`, `RETRIEVAL_BACKEND`, `EXACT_TABLE_NAME`, `COST_TABLE_NAME`, `DAILY_CAP`, `FRESHNESS_TABLE_NAME`, `INDEX_WARN_AFTER_HOURS`, `GUARDRAIL_ID`, `GUARDRAIL_VERSION`, `AUDIT_LOG_GROUP`, `AUDIT_LOG_STREAM` | `MODEL_ARN` and `IO_GUARDRAIL_*` (required when `RETRIEVAL_BACKEND=s3-vectors`), `FRESHNESS_REQUIRED_SOURCES`, `FEEDBACK_TABLE_NAME`, `TRUSTED_ORIGINS`, `NUMBER_OF_RESULTS`, `SUPPRESS_DEPRECATED`, `GENERATION_PROMPT_TEMPLATE`, `GENERATION_TEMPERATURE`, `GENERATION_MAX_TOKENS`, `GENERATION_PATH`, `RERANKER_MODEL_ARN`, `QUERY_DECOMPOSITION`, `ANSWERABILITY_MODEL_ARN`, `ANSWERABILITY_CHECK`, `API_PROTECTION` (`none` default), `API_PROTECTION_SECRET_ARN` (required when `secret-header`) |

**Console Lambda**: `ENGINE_LABEL`.
**Circuit-breaker Lambda**: `COST_TABLE_NAME`, `PARTITION_KEY_NAME`, `KILL_SWITCH_KEY`.

**GitLab export Lambda** (`ingestion/gitlab_export/config.py`)
`S3_BUCKET`, `EXACT_TABLE_NAME`, `KNOWLEDGE_BASE_ID`, `DATA_SOURCE_ID`, `GITLAB_BASE_URL`,
`GITLAB_TOKEN_SECRET_ARN`, `ALLOWED_PROJECTS`, `ALLOWED_PATH_PREFIXES`, `TRIGGER_INGESTION`, `AWS_REGION`.

**Confluence export Lambda** (`ingestion/confluence_export/config.py`)
`S3_BUCKET`, `KNOWLEDGE_BASE_ID`, `DATA_SOURCE_ID`, `CONFLUENCE_BASE_URL`, `CONFLUENCE_SECRET_ARN`,
`CONFLUENCE_SPACES`, `TRIGGER_INGESTION`, `AWS_REGION`.

**Frontend build-time**: `VITE_RAG_API_BASE_URL` (baked into the bundle at `vite build`; defaults to
`http://localhost:3000` if unset — see the warning in `DEPLOY.md`).

**Operator / script environment**: `AWS_PROFILE`, `AWS_REGION`, `AWS_DEFAULT_REGION`, `REGION`,
`MODEL_ARN`, `MODEL_PROFILE_ID`, `EXPECTED_ACCOUNT_ID`, `OPS_ALERT_EMAIL` (`scripts/deploy-dev.sh`),
`RAG_BASE_URL`, `RAG_SMOKE_GROUNDED_Q`, `RAG_SMOKE_OUT_OF_CORPUS_Q` (`scripts/smoke.mjs`).

**Account-level toggles that no IaC can create** (`DEPLOY.md` §"Prerequisites"): Bedrock **model
access** in eu-west-1 for the embedding model (Titan Text Embeddings V2 unless `embeddingModelArn`
names another) and at least one Claude model via its `eu.`
inference profile; `cdk bootstrap` for the account+region; and **activation of the `project`
cost-allocation tag** in the Billing console, without which the tag-scoped budgets (§17) match
no spend and never fire.

---

## Cross-project coupling (shared AWS account)

`rag-system` is **not alone in its AWS account**. The `project-agent` project
(github.com/eldursi/project-agent) deploys into the **same account, same region** (decision-log
**D-21**). That is why every stack here carries the `Rag*` prefix — `RagStack`,
`RagIngestionStack`, `RagRetrievalStack`, `RagDocsStack`: without it, rag-system's
`IngestionStack` template would have been applied by CloudFormation as an **update to
project-agent's live `IngestionStack`**.

**What the cost tag fixes.** The daily `CfnBudget` (§17), which then tripped the kill-switch, used to have
**no `costFilters`**, which in AWS Budgets means *account-wide*. So project-agent's spend counted against
this project's 50 USD/day ceiling (since D-84 the monthly budget trips it, with the same tag filter); at 100 % the notification drives the circuit-breaker Lambda to write the kill-switch item,
and `DynamoCostGuard` then blocks every cost-incurring path — i.e. **project-agent's bill could take
rag-system's `/query` offline**. The `user:project$rag-system` tag filter plus the app-wide
`Tags.of(app)` stamp scopes the budget to this project's own resources and closes that path.
(Caveat: it only works once the tag is activated in the Billing console — see §17.)

**Couplings that REMAIN — the tag filter does not touch these.** They are account-level quotas, and
no tag can partition them:

| Shared thing | Why it stays shared | Effect if the co-tenant is busy |
|---|---|---|
| **Bedrock throughput quotas** (model/inference-profile requests-per-minute and tokens-per-minute) | Applied **per account + region**, not per stack or per tag | `RetrieveAndGenerate` / `Retrieve` can be **throttled** by project-agent's Bedrock traffic — surfaced as retrieval errors / raised latency, not as a budget breach |
| **Lambda concurrency** (the account's regional concurrent-execution pool) | A single per-account pool; `QueryFn`'s reserved concurrency of 20 *carves out* of it but also *caps* it | Co-tenant bursts can exhaust the unreserved pool and throttle the exporters, the sync workflow and the circuit breaker itself |
| **Service quotas generally** (CloudFormation stacks, S3 buckets, Secrets Manager secrets, SNS topics…) | Per account | Quota exhaustion by either project fails the other's deploy |
| **IAM / blast radius** | One account, one set of principals | An over-broad deploy role in either project can reach the other's resources |

Separate AWS accounts are the only real fix for these; the tag filter is deliberately scoped to the
**money backstop** only.

---

## Explicitly *not* used

Recorded so nobody adds them by assumption: **no OpenSearch Serverless**, **no Aurora/pgvector**, **no
Pinecone/Neptune/RDS vector store**, **no reranking model on the default path** (the Converse
experiment can call Bedrock Rerank, D-100), **no Cognito or SSO on `/query`** and no IP
allowlist (ADR-0019), **no WAF**, **no KMS CMK**
(S3-managed encryption today; a CMK is an SRA follow-up in `docs/archive/16_aws_architecture_review.md`), **no
VPC/PrivateLink**.
