# Services

Every cloud service, model and SaaS integration this system uses, with the concrete resources
declared in the CDK stacks and the file that declares them.

Everything is pinned to **`eu-west-1`** (invariant #1, asserted in every stack constructor and in
`infra/config.ts`). CloudFront and AWS Budgets are global services used from the regional stacks.

> **Current-state boundary.** This inventory is read from the current CDK/runtime source. It does
> not prove that any named resource exists in an AWS account. Deployment status and remaining
> acceptance work are in [`NEXT_AGENT_HANDOFF.md`](../NEXT_AGENT_HANDOFF.md).

## Stacks

| Stack (CFN name) | Built by | Role |
|---|---|---|
| `RagStack` | `infra/app.ts` | Legacy single-stack **Managed KB** engine (ADR-0015 arm A); kept until cutover |
| `RagIngestionStack` | `infra/ingestion-stack.ts` | Target engine — corpus, exporters, **S3 Vectors KB**, sync workflow, shared ops SNS |
| `RagRetrievalStack` | `infra/retrieval-stack.ts` | Target engine — `/query` + `/feedback`, cost guard, guardrail, audit |
| `RagDocsStack` | `infra/web-stack.ts` | Published MkDocs site (added only by `--context docsStack=true`; needs `site/`) |
| `RagWebStack` | `infra/web-stack.ts` | Standalone chat SPA (added only by `--context webStack=true`; needs `frontend/apps/standalone/dist`) |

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
| `KnowledgeBase` | `AWS::Bedrock::KnowledgeBase` | name **`rag-s3v-kb`**, `type: VECTOR`, `storageConfiguration.type: S3_VECTORS` |
| `KbRole` | IAM role assumed by `bedrock.amazonaws.com` (scoped by `aws:SourceAccount`) | `s3vectors:` Get/List/Put/Query/DeleteVectors + GetVectorBucket/GetIndex on this bucket+index; `bedrock:InvokeModel` on the embedding model; S3 read on the indexed prefixes only |
| `CorpusDataSource-gitlab` | `AWS::Bedrock::DataSource` | name `rag-s3v-kb-s3-gitlab`, inclusion prefix `gitlab/` |
| `CorpusDataSource-confluence` | `AWS::Bedrock::DataSource` | name `rag-s3v-kb-s3-confluence`, inclusion prefix `confluence/` |

One data source **per prefix** because the classic S3 data source accepts at most one inclusion
prefix. Both use `dataDeletionPolicy: DELETE` and `FIXED_SIZE` chunking (`maxTokens: 512`,
`overlapPercentage: 20`) — chunking is a one-way door after data-source creation.

> There is **no OpenSearch Serverless collection, no Aurora/pgvector, no Pinecone**. The vector store
> is S3 Vectors, and `docs/17_secrets_and_tokens.md` states it explicitly: "No OpenSearch / reranker
> credentials — S3 Vectors is semantic-only (ADR-0017)".

**Legacy engine — a Bedrock *Managed* Knowledge Base** (`type: MANAGED`, `embeddingModelType: MANAGED`,
no customer storage configuration, so no customer-visible vector store). Provisioned through
Lambda-backed custom resources because the repo's standing rule is to keep provisioning this legacy
path through `ManagedKbConstruct` — the live-proven Lambda-backed custom resource — until
target-account proof shows native CDK/CloudFormation covers the full managed-KB workflow
(invariant #9, `CLAUDE.md`). That is a provisioning rule, not evidence that no native type
exists: the same invariant explicitly records the old blanket "no CFN support" claim as **too
broad**, since current AWS docs expose managed data-source pieces and S3 Vectors storage.
Declared in `infra/constructs/managed-kb-construct.ts` + `infra/lambdas/managed-kb/index.ts`:
logical IDs `KbServiceRole`, `KbOnEvent`, `KbIsComplete`, `KbProvider`, `ManagedKb` (KB name
**`rag-managed-kb`**), `KbDsOnEvent`, `KbDsIsComplete`, `KbDsProvider`, `ManagedKbDataSource`
(name `rag-managed-kb-s3`).

### 2. Amazon Bedrock — Guardrails
`infra/constructs/query-api-construct.ts`: `Guardrail` (`CfnGuardrail`, name
`rag-grounding-guardrail-<backend>`) with a single `contextualGroundingPolicyConfig` filter
`{ type: 'GROUNDING', threshold: 0.7 (overridable), action: 'BLOCK', enabled: true }`, plus
`GuardrailVersion` (`CfnGuardrailVersion`). Used only post-answer via `ApplyGuardrail`
(`src/adapters/bedrock/guardrails-grounding.ts`): one grounding check per answer. No retrieval call
attaches it in-call ([D-49](../decision-log.md#d-49)).

### 3. Amazon Bedrock — Agent Runtime & Runtime APIs
- `Retrieve`, `RetrieveAndGenerate` — `src/adapters/bedrock/s3-vectors-retrieval.ts`
  (includes `orchestrationConfiguration.queryTransformationConfiguration.type = 'QUERY_DECOMPOSITION'`
  when enabled, and a `notEquals` metadata filter on `deprecated` for freshness).
- `AgenticRetrieveStream` (legacy engine) — `src/adapters/bedrock/bedrock-retrieval.ts`.
  IAM note recorded live: `bedrock:AgenticRetrieveStream` does not support resource-level
  permissions and must be granted on `*`.
- `ApplyGuardrail`, `Converse` — `src/adapters/bedrock/{guardrails-grounding,bedrock-answerability}.ts`.
- `StartIngestionJob`, `GetIngestionJob`, `ListIngestionJobs` — `infra/constructs/python-export-lambda.ts`
  and `infra/constructs/sync-workflow-construct.ts`.

### 4. Amazon Bedrock — Data Automation (BDA)
`infra/constructs/attachment-extract-construct.ts`: when explicitly enabled, converts captured
Confluence images/PDFs under `confluence-attachments/` into indexed text under
`confluence/<space>/attachments/`. IAM: `bedrock:InvokeDataAutomationAsync`,
`bedrock:GetDataAutomationStatus` (currently on `*`, marked `[VERIFY at first live run]`). It is
**not provisioned by default**: `captureAttachments=true` creates the extractor; that enabled
Lambda fails closed at cold start if its required BDA configuration is absent.

### 5. Amazon S3
| Logical ID | Stack / file | Purpose |
|---|---|---|
| `CorpusBucket` | `RagStack` (`infra/app.ts`), `RagIngestionStack` (`infra/ingestion-stack.ts`) | The evidence spine. Prefixes: `gitlab/` and `confluence/` (indexed), `confluence-attachments/` (raw binaries, not indexed), `ingestion-state/` (SHA manifests), `bda-output/`. `S3_MANAGED` encryption, `BLOCK_ALL` public access, `enforceSSL`, auto-delete only in dev |
| `SeedCorpus` | both, conditional | `BucketDeployment` of `sample-corpus/` to `gitlab/meridian/handbook` — dev only, and only while no real GitLab projects are configured |
| `Site/Bucket` | `RagDocsStack`, `RagWebStack` (`infra/constructs/static-site-construct.ts`) | Private origin buckets for the docs site and the SPA |

### 6. Amazon S3 Vectors
See §1 — `CfnVectorBucket` + `CfnIndex` in `infra/constructs/s3-vectors-kb-construct.ts`. This is the
system's vector database.

### 7. Amazon DynamoDB
All `PAY_PER_REQUEST`, partition key `pk` (string).

| Logical ID | Stack / file | Purpose |
|---|---|---|
| `CostTable` | `RagStack`, `RagRetrievalStack` | Org-wide query counter + the kill-switch item (`pk='killswitch'`); `ttl` expires daily-counter items after two days. Each fresh guarded execution increments atomically through `src/adapters/dynamo/dynamo-cost-guard.ts` |
| `ExactIndexTable` | `RagStack`, `RagIngestionStack` | Exact-lookup index, key value `kind#value` (`src/adapters/dynamo/dynamo-exact-lookup.ts`) |
| `FreshnessTable` | `RagIngestionStack`, imported by `RagRetrievalStack` | Per-source complete-index watermark, latched urgent-withdrawal pause and source lease. Query admission batch-reads it strongly consistently and blocks every answer lane when paused, missing or older than 28 hours. |
| `FeedbackTable` | `RagRetrievalStack` only | One item per answer (`pk = traceId`) for `/feedback` verdicts, harvested into the eval golden set |

### 8. AWS Lambda
| Logical ID | Runtime | File | Purpose |
|---|---|---|---|
| `QueryApi/QueryFn` | `NODEJS_24_X`, 25 s, 512 MB, reserved concurrency 20 | `infra/constructs/query-api-construct.ts` → `src/adapters/serving/entry.ts` | The composed app: `/query` + `/feedback`; its application deadline reserves four seconds for auditing. |
| `QueryApi/UiFn` | `NODEJS_24_X`, 10 s, 128 MB | same → `infra/ui/handler.mjs` | Static query console on `GET /`, stdlib-only, no SDK, so it inherits the API's IP allowlist |
| `CostControl/CircuitBreaker` | `NODEJS_24_X`, 30 s | `infra/constructs/cost-control-construct.ts` → `infra/lambdas/circuit-breaker/index.ts` | Validated Budgets notification → writes the kill-switch item |
| `Ingestion/ExportFn` | `PYTHON_3_14`, 10 min, 512 MB | `infra/constructs/ingestion-construct.ts` → `ingestion/gitlab_export/handler.py` | GitLab export, invoked by the workflow when a GitLab source is configured |
| `ConfluenceIngestion/ExportFn` | `PYTHON_3_14`, 10 min, 512 MB | `infra/constructs/confluence-ingestion-construct.ts` → `ingestion/confluence_export/handler.py` | Confluence page-text export, invoked by the workflow when spaces are configured |
| `AttachmentExtract/ExtractFn` | `PYTHON_3_14`, 15 min, 512 MB | `infra/constructs/attachment-extract-construct.ts` → `ingestion/attachment_extract/handler.py` | Optional BDA extraction; absent unless `captureAttachments=true` |
| `ManagedKb/Kb{OnEvent,IsComplete,DsOnEvent,DsIsComplete}` + 2 `Provider` framework functions | `NODEJS_24_X` | `infra/constructs/managed-kb-construct.ts` | Managed-KB custom resources (legacy stack only) |
| `SeedCorpus` / `Site/Deploy` handlers | CDK-provided | `aws-s3-deployment` | Asset uploads |

The three Python Lambdas share `infra/constructs/python-export-lambda.ts` (helper function, not an L3
construct, deliberately — so logical IDs of the stateful DLQ/log groups never move).

### 9. Amazon API Gateway (REST)
`infra/constructs/query-api-construct.ts`: `QueryApi/QueryApi` — `RestApi` named
`rag-query-api-<backend>` (`rag-query-api-managed-kb` / `rag-query-api-s3-vectors`), stage `prod`,
throttling 20 req/s steady / 40 burst. Routes: `POST /query`, `POST /feedback` (only when a feedback
table is supplied), `GET /` (console). CORS is **off by default**. When `allowedOrigins` contains
exact HTTP(S) origins, API Gateway exposes POST/OPTIONS preflight and the Lambda independently
enforces the same allowlist, including `x-idempotency-key`; wildcard origins are rejected.
Access control is a **resource policy IP allowlist** — ALLOW-invoke followed by a DENY with
`NotIpAddress: aws:SourceIp` against `allowedCidrs` (ADR-0009; invariant #12: REST + resource policy,
explicitly **not** HTTP API + WAF). `AuthorizationType.NONE` on every method — there is no Cognito,
no authorizer, no WAF.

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
`QueryFnDurationAlarm` (p95 > 80 % of the 25 s timeout), exporter DLQ alarms, sync failed/timed-out/
aborted alarms, the EventBridge target-DLQ alarm, `CircuitBreakerErrorsAlarm`, and the
kill-switch-engaged alarm. The current blind spots — synchronous workflow invocations do not use an
export Lambda DLQ, and execution outcome alarms do not detect a successful-but-incomplete export —
are tracked in `NEXT_AGENT_HANDOFF.md`.

### 12. Amazon SNS
| Logical ID | File | Purpose |
|---|---|---|
| `OpsAlerts` | `infra/ingestion-stack.ts` (display name `rag-ops-alerts`) | One ops topic for both stacks. A supplied `opsAlertEmail` context creates an email subscription; the checked-in production value is deliberately non-routable and AWS email confirmation is still required. |
| `CostControl/BudgetAlarmTopic` | `infra/constructs/cost-control-construct.ts` | Budgets → circuit breaker; resource policy allows `budgets.amazonaws.com` to publish |

### 13. Amazon SQS
Dead-letter queues, 14-day retention, one per Python exporter, wired both as the Lambda DLQ and as the
EventBridge target DLQ (`infra/constructs/python-export-lambda.ts`): `IngestionDlq`, `ConfluenceDlq`,
`ExtractDlq`.

### 14. Amazon EventBridge (Scheduler rules)
The target workflow uses `SyncWorkflow/SyncSchedule03` and `SyncWorkflow/SyncSchedule15` — **03:00 and 15:00 UTC** (`SYNC_SCHEDULE_HOURS_UTC`) — when at least one GitLab project
or Confluence space is configured. It is the single source-sync owner: exporter schedules are disabled
and `TRIGGER_INGESTION=false`. The helper can create individual EventBridge rules for legacy/direct
invocation modes, but those are not the configured-source target path. Attachment extraction remains
an explicit opt-in, not a default scheduled workload.

### 15. AWS Step Functions
`SyncWorkflow/SyncMachine` — a **Standard** state machine (Express's 5-minute cap is too short for
ingestion-job polling), 4-hour timeout, `ERROR`-level execution logs.
States per branch take a source lease before export, then run `Export-<n>` →
`StartIngestionJob-<n>` (deterministic `ClientToken`; a conflict is retried, never attached to a
different run) → terminal poll. Only a complete export with a successful job and zero document
failures reaches `MarkFresh-<n>` → `PublishWatermark-<n>` → lease release. An incomplete export
alerts and deliberately withholds its watermark. Created only when at least one exporter is
configured. File: `infra/constructs/sync-workflow-construct.ts`.

### 16. AWS Secrets Manager
`GitlabToken` and `ConfluenceToken` in both `RagStack` (`infra/app.ts`) and `RagIngestionStack`
(`infra/ingestion-stack.ts`) — created **empty** by CDK, populated after deploy with
`put-secret-value`. Rotation is manual (`docs/17_secrets_and_tokens.md`).

### 17. AWS Budgets
`CostControl/DailyBudget` (`CfnBudget`) — `budgetType: COST`, `timeUnit: DAILY`, default limit
**50 USD**, notification `ACTUAL > 100 %` → the SNS topic → the circuit-breaker Lambda → kill-switch
item in DynamoDB. `infra/constructs/cost-control-construct.ts`.

**Scoped to this project, not to the account.** The budget carries
`costFilters: { TagKeyValue: ['user:project$rag-system'] }` — AWS Budgets tag-filter grammar
`user:<TagKey>$<TagValue>`, built from `COST_TAG_KEY` / `COST_TAG_VALUE` / `COST_TAG_FILTER` in
`infra/config.ts`. The matching tag is stamped on **every** resource in **every** stack by
`Tags.of(app).add(COST_TAG_KEY, COST_TAG_VALUE)` in `buildApp()` (`infra/app.ts`). The construct
takes an optional `costTagFilter` prop for a future tag scheme; passing `undefined` is deliberately
*not* supported, because an unfiltered budget silently re-couples this kill-switch to every other
project in the account. `tests/fitness/wiring.fitness.test.ts` asserts the filter is still there
("scopes the daily budget to this project, so a co-tenant project cannot trip our kill-switch").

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
`REDIRECT_TO_HTTPS`, `defaultRootObject: index.html`. `RagWebStack` adds SPA rewrites (403/404 → 200
`/index.html`); `RagDocsStack` does not. `Site/Deploy` uploads and invalidates `/*` on every deploy.
The distribution domain is emitted as the `Site/Url` stack output.

### 19. AWS IAM
Roles and inline policies throughout; notable scoping decisions are documented in-file: the KB service
role trust is constrained with `aws:SourceAccount` (confused-deputy guard), `iam:PassRole` is
conditioned on `iam:PassedToService = bedrock.amazonaws.com`, and S3 grants are per-prefix
(`gitlab/*`, `confluence/*`, `confluence-attachments/*`, `ingestion-state/*`, `bda-output/*`).

### 20. AWS CloudFormation / CDK
`cdk.json` runs `pnpm exec tsx infra/app.ts`. `cdk bootstrap` is a documented prerequisite (creates the
bootstrap S3 bucket/ECR repo/SSM version parameter in the account — `DEPLOY.md` §2). `custom-resources.Provider`
is used for the managed-KB lifecycle. Production safety is `--context env=prod` →
`RemovalPolicy.RETAIN` + stack `terminationProtection`.

### 21. AWS STS (tooling only)
`scripts/deploy-dev.sh` and `scripts/deploy-web.sh` call `aws sts get-caller-identity` to fail early
on unresolvable credentials. Not a runtime dependency.

---

## Models

| Identifier (exact string as found) | Role | Where |
|---|---|---|
| `amazon.titan-embed-text-v2:0` | **Embedding** for the S3 Vectors KB. `EMBEDDING_MODEL_ID` constant; ARN built as `arn:aws:bedrock:<region>::foundation-model/amazon.titan-embed-text-v2:0`; output dimension 1024 matching the index | `infra/constructs/s3-vectors-kb-construct.ts` |
| `eu.anthropic.claude-sonnet-4-5-20250929-v1:0` | **Generation** — the inference-profile *ID* the dev deploy helper resolves to an ARN and passes as `--context modelArn`. Feeds `RetrieveAndGenerate` **and** the answerability judge (same `MODEL_ARN`) | `scripts/deploy-dev.sh` |
| *(a Haiku-class `eu.` inference profile — no exact ID committed)* | Intended cheaper **generation** model. `DEPLOY.md` and `docs/17_secrets_and_tokens.md` instruct reading the ARN live (`aws bedrock list-inference-profiles … contains(inferenceProfileId,'haiku')`) and name it "Claude Haiku 4.5", but **no literal model ID string exists in the code** — the working agreement is "never type an inference-profile ARN" | `DEPLOY.md` §Prerequisites step 5, `docs/17_secrets_and_tokens.md` §2 |
| *(none — `foundationModel: { type: 'MANAGED' }`)* | Legacy engine generation. AWS selects the model; no customer model ID and no customer model access needed | `src/modules/agentic/agentic-config.ts`, `src/compose.ts` |
| *(none — a BDA profile/project ARN)* | **Extraction** (image/PDF → text). Supplied as `--context bdaProfileArn` / `bdaProjectArn`; no model identifier appears in code | `infra/constructs/attachment-extract-construct.ts` |

**No reranking model is used.** `docs/17_secrets_and_tokens.md` states S3 Vectors is semantic-only; the
accuracy levers in code are `QUERY_DECOMPOSITION`, the `deprecated` metadata filter and
`numberOfResults`, not a reranker.

> Strings such as `arn:aws:bedrock:eu-west-1::inference-profile/eu.anthropic.claude-haiku`,
> `eu.test`, `eu.x` and `eu.test-model` appear in `src/adapters/bedrock/*.test.ts`. These are **test
> doubles**, not real model identifiers — do not treat them as configuration.

---

## Third-party / SaaS integrations

| Integration | Purpose | Credentials |
|---|---|---|
| **GitLab** (gitlab.com or self-managed via `gitlabBaseUrl`) | Twice-daily export of employee-readable Markdown into `gitlab/`, SHA-gated idempotent writes, tombstones on removal, exact-lookup rows. Stdlib `urllib` client (`ingestion/gitlab_export/gitlab_client.py`) | Group or project access token (bot user), scope `read_api` (`read_repository` cannot call `/projects` or `/repository/tree`), in the Secrets Manager secret `GitlabToken`; the Lambda reads `GITLAB_TOKEN_SECRET_ARN` |
| **Atlassian Confluence Cloud** | Twice-daily export of allowlisted spaces: pages → `confluence/` (indexed), attachments → `confluence-attachments/` (raw, for BDA) | Basic auth JSON `{"email","token"}` in the Secrets Manager secret `ConfluenceToken`; the Lambda reads `CONFLUENCE_SECRET_ARN` |
| **Atlassian Jira Cloud** | Optional "live tier": current issue status fetched at query time (read-only, time-boxed 2 s, fail-soft). `src/adapters/jira/{client,jira-live-data}.ts` | Basic auth built from env `JIRA_BASE_URL` + `JIRA_EMAIL` + `JIRA_API_TOKEN` on the query Lambda. If any is missing, `NoopLiveData` is wired instead. `src/compose.ts` carries a follow-up note to move the token into Secrets Manager |
| **Backstage** | Hosts `@internal/plugin-rag` ("Ask the docs" page). Calls the RAG API through the Backstage **proxy**, so only Backstage's egress IP needs allowlisting and Backstage SSO gates users | Host-side `app-config.yaml`: a `proxy` endpoint with `reviveConsumedRequestBodies: true`; `rag.apiBaseUrl` optional, since the plugin resolves the proxy via `discoveryApi` (`docs/17_secrets_and_tokens.md` §5) |
| **Google Fonts** (build time only) | `scripts/vendor-fonts.mjs` fetches the css2 stylesheet and the woff2 files once and vendors them into `docs/stylesheets/fonts/`. The published site makes **no** runtime request to Google | none |
| `checkip.amazonaws.com` | `scripts/deploy-dev.sh` auto-detects the operator's public IP for `allowedCidrs` | none |

---

## CI/CD and docs hosting

- **CI: GitLab CI** (`.gitlab-ci.yml`) — image `node:24`, single `validate` stage, job `check`:
  `pnpm install --frozen-lockfile` then `pnpm run check` (`tsc --noEmit` → `eslint .` → `lint:mermaid` → `vitest run` →
  `cdk synth`). Node modules cached on the lockfile hash; `cdk.out/` uploaded as a 1-day artifact on
  failure. The pipeline is **AWS-credential-free** by design. Deploy stages exist only as a commented
  sketch (laptop → dev; prod → GitLab CI behind manual approval). No GitHub Actions workflows exist.
- **Deploy**: `scripts/deploy-dev.sh` (resolves the model ARN live from Bedrock, auto-detects the
  caller CIDR, diffs by default, deploys with `--deploy`) and `scripts/deploy-web.sh` (reads the live
  `/query` endpoint, bakes it into the Vite bundle, asserts it landed, then deploys `RagWebStack`).
- **Smoke / eval**: `scripts/smoke.mjs` (`pnpm run smoke`, needs `RAG_BASE_URL` from an allowlisted IP)
  and `eval/run_live_eval.mjs` (`pnpm run eval:live`).
- **Docs hosting**: MkDocs Material builds `docs/` → `site/`, published by `RagDocsStack` to a private
  S3 bucket behind CloudFront OAC. Mermaid and fonts are vendored so the site works offline/behind a
  firewall. No GitLab Pages, no GitHub Pages, no external docs SaaS.
- **App hosting**: `RagWebStack` — same S3 + CloudFront OAC shape, with SPA rewrites.

---

## Secrets & configuration

Names only. No values, tokens, ARNs or account identifiers are reproduced here, and none belong in
this repo — `docs/17_secrets_and_tokens.md`: tokens go **only** into Secrets Manager; deploy-time
context is for non-secret config.

**Secrets Manager (logical IDs; created empty, populated post-deploy)**
`GitlabToken`, `ConfluenceToken` — one pair per stack (`RagStack`, `RagIngestionStack`).

**SSM Parameter Store** — not used by the application. The kill-switch substrate is DynamoDB, not SSM
(ADR-0007 update, noted in `infra/lambdas/circuit-breaker/index.ts`). CDK bootstrap creates its own
version parameter, which is infrastructure, not app config.

**CDK context keys** (`--context k=v`, re-supplied on every deploy; parsed in `infra/config.ts`)
`env`, `allowedCidrs`, `modelArn`, `dailyCap`, `groundingThreshold`, `gitlabProjects`,
`gitlabBaseUrl`, `confluenceSpaces`, `confluenceBaseUrl`, `bdaProfileArn`, `bdaProjectArn`,
`numberOfResults`, `suppressDeprecated`, `generationPromptTemplate`, `queryDecomposition`.

**Query Lambda environment** (`infra/constructs/query-api-construct.ts`, read in `src/compose.ts`)

| Required | Optional |
|---|---|
| `KNOWLEDGE_BASE_ID`, `EXACT_TABLE_NAME`, `COST_TABLE_NAME`, `DAILY_CAP`, `GUARDRAIL_ID`, `GUARDRAIL_VERSION`, `AUDIT_LOG_GROUP`, `AUDIT_LOG_STREAM` | `RETRIEVAL_BACKEND`, `MODEL_ARN` (required when `RETRIEVAL_BACKEND=s3-vectors`), `FEEDBACK_TABLE_NAME`, `NUMBER_OF_RESULTS`, `SUPPRESS_DEPRECATED`, `GENERATION_PROMPT_TEMPLATE`, `QUERY_DECOMPOSITION`, `MAX_AGENT_ITERATION`, `ANSWERABILITY_CHECK`, `JIRA_BASE_URL`, `JIRA_EMAIL`, `JIRA_API_TOKEN` |

**Console Lambda**: `ENGINE_LABEL`.
**Circuit-breaker Lambda**: `COST_TABLE_NAME`, `PARTITION_KEY_NAME`, `KILL_SWITCH_KEY`.

**GitLab export Lambda** (`ingestion/gitlab_export/config.py`)
`S3_BUCKET`, `EXACT_TABLE_NAME`, `KNOWLEDGE_BASE_ID`, `DATA_SOURCE_ID`, `GITLAB_BASE_URL`,
`GITLAB_TOKEN_SECRET_ARN`, `ALLOWED_PROJECTS`, `ALLOWED_PATH_PREFIXES`, `TRIGGER_INGESTION`, `AWS_REGION`.

**Confluence export Lambda** (`ingestion/confluence_export/config.py`)
`S3_BUCKET`, `KNOWLEDGE_BASE_ID`, `DATA_SOURCE_ID`, `CONFLUENCE_BASE_URL`, `CONFLUENCE_SECRET_ARN`,
`CONFLUENCE_SPACES`, `TRIGGER_INGESTION`, `AWS_REGION`.

**Attachment-extract Lambda** (`ingestion/attachment_extract/config.py`)
`S3_BUCKET`, `KNOWLEDGE_BASE_ID`, `DATA_SOURCE_ID`, `MAX_ATTACHMENTS_PER_RUN`, `BDA_PROFILE_ARN`,
`BDA_PROJECT_ARN`, `AWS_REGION`.

**Frontend build-time**: `VITE_RAG_API_BASE_URL` (baked into the bundle at `vite build`; defaults to
`http://localhost:3000` if unset — see the warning in `DEPLOY.md`).

**Operator / script environment**: `AWS_PROFILE`, `AWS_REGION`, `AWS_DEFAULT_REGION`, `REGION`,
`MODEL_ARN`, `ALLOWED_CIDRS`, `API_BASE`, `RAG_BASE_URL`, `EVAL_BAR`.

**Account-level toggles that no IaC can create** (`DEPLOY.md` §"Prerequisites"): Bedrock **model
access** in eu-west-1 for Titan Text Embeddings V2 and at least one Claude model via its `eu.`
inference profile; `cdk bootstrap` for the account+region; and **activation of the `project`
cost-allocation tag** in the Billing console, without which the tag-scoped daily budget (§17) matches
no spend and never fires.

---

## Cross-project coupling (shared AWS account)

`rag-system` is **not alone in its AWS account**. The `project-agent` project
(github.com/eldursi/project-agent) deploys into the **same account, same region** (decision-log
**D-21**). That is why every stack here carries the `Rag*` prefix — `RagStack`,
`RagIngestionStack`, `RagRetrievalStack`, `RagDocsStack`, `RagWebStack`: without it, rag-system's
`IngestionStack` template would have been applied by CloudFormation as an **update to
project-agent's live `IngestionStack`**.

**What the cost tag fixes.** The daily `CfnBudget` (§17) used to have **no `costFilters`**, which in
AWS Budgets means *account-wide*. So project-agent's spend counted against this project's 50 USD/day
ceiling; at 100 % the notification drives the circuit-breaker Lambda to write the kill-switch item,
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
Pinecone/Neptune/RDS vector store**, **no reranking model**, **no Cognito or SSO on `/query`** (IP
allowlist only, ADR-0009), **no WAF** (REST API resource policy instead, invariant #12), **no KMS CMK**
(S3-managed encryption today; a CMK is an SRA follow-up in `docs/16_aws_architecture_review.md`), **no
VPC/PrivateLink**.
