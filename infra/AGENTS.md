# infra/ - CDK app, deploy scripts, production config

Rules: see the root AGENTS.md.

## What lives here
- `app.ts` - the CDK entry point. `buildApp(context)` builds `RagIngestionStack` and `RagRetrievalStack`.
  `RagDocsStack` (`web-stack.ts`) needs `--context docsStack=true`.
- `ingestion-stack.ts` - Ingestion: the Corpus bucket, S3 Vectors KB, exporters (1 `SourceExportConstruct` per
  configured source, `constructs/source-export-construct.ts`, configs in `SOURCE_EXPORTS`), the 2 sync machines
  (ExportSource, IngestSource, ADR-0022), the `SyncNoRedrive` managed policy, ops topic.
- `retrieval-stack.ts` - Answering: `/query`, 2 guardrails (grounding, and the in-call `InputOutputGuardrail`;
  context `guardrailTier`), cost guard, audit log, dashboard, the `ConversationTable` (Converse-path follow-ups:
  pk `sessionId`, TTL 24 h, `GetItem` and `PutItem` only), and the feedback email: the `FeedbackTable` stream,
  `FeedbackNotifyFn` and its alarm (`constructs/feedback-notify-construct.ts`, always created; the ops topic is a
  required prop).
- `constructs/mcp-gateway-construct.ts` - the dev-only test MCP gateway (AgentCore Gateway in front of `POST /query`),
  created only with context `mcpGateway=true`; a production build throws (D-207).
- `constructs/` - one construct per concern. `lambdas/` - the Budget watcher, the opt-in scheduled answer-quality run
  (`eval-runner`, context `evalSchedule`). Every KB is native CloudFormation (rule 12). The 1 custom
  resource for Bedrock is `InvocationLoggingConstruct` (context `invocationLogging=on`): CloudFormation has no type for
  that setting. `S3VectorsKbConstruct` has 1 `AwsCustomResource`, `TextSearchConfig`: it calls the S3 Vectors
  `UpdateMetadataConfiguration` to make `AMAZON_BEDROCK_TEXT` full-text searchable, because the CloudFormation update
  handler for that property fails. It configures the index, not a KB, so rule 12 holds. Move it back to the
  native property when the handler works.
- The dashboard prices model tokens from `../deployment/unit-prices.json`; a model without a price there
  gets no cost widgets and a synth warning.
- `config.ts` - the other context parsers and `assertEuModelArn` (rule 1); the query settings parse in `../contracts/query-settings.ts`. `deployment-config.ts` - the production config contract.
- `api-protection.ts` - the `apiProtection` registry: `none` (default, ADR-0019) and `secret-header`
  (a `ProxySecret` secret and the `x-rag-shared-secret` check, ADR-0020). An unknown mode fails synth.
- `region.ts` - `assertEuWest1`, the one region check for every stack.
- `model-region-check.ts` - the deploy-time model region check. Synth makes no AWS call.
- `../scripts/`:
  - `toolchain-check.sh` - the toolchain check.
  - `deploy-dev.sh` - dev pre-deploy checks, diff and deploy (the only laptop deploy path).
  - `deploy-production.ts` - `validate`, `review`, `deploy` (deploy runs in GitLab CI only).
  - `quick-check.mjs` - 7-check quick check of a deployed API (`pnpm run quick-check`).
  - `try-it.sh` - 9-stage manual wizard for the dev stack; needs `EXPECTED_ACCOUNT_ID` (`README-try-it.md`).
  - `content-pause.ts` - Content pause and resume (`pnpm run content-pause`).
  - `gen_seed_metadata.py`, `gen_confluence_samples.py` - build the sample metadata files through the real exporters.
  - `lint-mermaid.mjs` - Mermaid lint in `pnpm run check`. `vendor-fonts.mjs` - downloads the docs fonts.
  - `block-non-dev-deploy.sh` - Claude Code hook that blocks deploy commands other than `deploy-dev.sh`.
- `../deployment/production.json` - the reviewed production context. It holds no secrets.

## Entry points
- Synth: `pnpm run synth` (repo root) runs `app.ts`. Tests call `buildApp(context)`.
- Dev deploy (repo root): `./scripts/deploy-dev.sh` (preview), `--checks`, `--deploy`.
- Production: `pnpm run deploy:validate`, `deploy:review`, `deploy:production` (see `../DEPLOYER.md` and
  `../deployment/README.md`). The GitLab CI jobs and their gates: `../docs/ci-pipeline.md`.

## Links between stacks
- Ingestion to retrieval: `RetrievalStackProps` takes the exact table, the freshness table and sources, the ops topic,
  and for hybrid search the vector index ARN and the KB's embedding model ARN.
- Infra to Lambda code: `import type` only from `../src/` (a construct's `ENTRY` path string is fine). A shared value lives
  in `../contracts/`: header names in `http-headers.ts`, table keys and runtime facts in `runtime-constants.ts`.
  Pinned by `../tests/architecture/no-aws-in-core.architecture.test.ts`.
- Infra to the query Lambda: environment variables only. Each setting is 1 row in `../contracts/query-settings.ts`
  (env name, context key, presence, parser with its range, default). `retrieval-stack.ts` parses the context once
  (`parseQueryContext`) and passes `settings` to `QueryApiConstruct`, which writes the env with `toQueryLambdaEnv`;
  the Lambda reads it back with `readQuerySettings`. Pinned by `../tests/architecture/env-contract.architecture.test.ts`
  and `../contracts/query-settings.test.ts`.
- New query Lambda setting: (1) a row in `../contracts/query-settings.ts` and a valid and a bad sample in
  `../contracts/query-settings.test.ts`; (2) use the value: `settings.<key>` in `../src/compose.ts`, or in the construct
  for a synth-only setting. A stack-made value (a resource name or ARN) is a row without a context key, passed in the
  `toQueryLambdaEnv` call. A production setting also needs a row in the key table of `deployment-config.ts` (its
  `parse` reuses the row: `setting('<key>', <JSON type>)`) and a row in `../deployment/README.md`.
- ExportSource to exporter: 1 Map item per scope, payload `{source, scope, owner}`; the worker returns
  `{status, outcome?, waitSeconds?, heldBack, stale}` (`../ingestion/common/scope_worker.py`). The machine adds and removes the Source lock in native DynamoDB states;
  the exporter only reads the lock before it writes.

## Tests that pin the rules
- `../tests/architecture/`: `region`, `stack-ownership`, `query-api`, `query-api-iam`, `env-contract`,
  `sync-alarms`, `sync-cadence`, `sync-machines`, `source-record`, `observability`, `cost-controls`, `wiring` (`*.architecture.test.ts`).
- `../tests/static-stacks.test.ts`, `../tests/deployment-config.test.ts`, `../tests/stack-namespace.test.ts`.

## Gotchas
- A changed construct ID on a stateful resource changes its logical ID; CloudFormation then replaces the resource.
- KB chunking, index dimension, metric and non-filterable keys cannot change in place (root `AGENTS.md`). Nor can context
  `embeddingModelArn`: a new embedding model replaces the KB and needs a full re-ingest.
- The reranker (context `rerankerModelArn`) lives in eu-central-1;
  `model-region-check.ts` allows it there. `bedrock:Rerank` has no resource type, so it is granted on `*`, and only when
  `rerankerModelArn` is set.
- There is 1 answer path, Converse, with hybrid retrieval (D-235). It has no retriever switch; the
  the removed retriever switch (D-235) and context `generationPath` (D-203) are not read. The query role holds no `bedrock:Retrieve`.
- `scripts/deploy-production.ts` review refuses a production vector index that is not `ENHANCED` (`indexModeVerdict`);
  a first deploy only warns, because a new vector bucket defaults to `ENHANCED`.
- Context `queryApiMigration=regional-first` is deploy 1 of 2 for a query API that is still `EDGE`: API Gateway
  refuses the endpoint type and the enhanced TLS policy in 1 update. `deploy-dev.sh --checks` check 4d reads the live API.
  `deployment/production.json` cannot carry the flag: a new API gets the end state in 1 deploy.
- `SOURCE_LOCK_SECONDS` is `SOURCE_LOCK` (`constructs/sync-timing.ts`): the longer machine timeout (24 h) plus
  the 30 min queue handoff plus 30 min (ADR-0022). Keep one lock number.
- Every sync timeout, retrier, lock number, the schedule hours and
  the freshness window live in `SYNC_TIMING` and its neighbours in `constructs/sync-timing.ts` (the exporter Lambda
  timeout too); `constructs/sync-steps.ts` holds the shared parts (`notify`, the ingestion request contract, the export
  owner). The scope loop of 1 Map item: `constructs/scope-export-steps.ts`. `constructs/export-source-construct.ts` (`ExportSource`) is the export machine,
  with 1 EventBridge Scheduler schedule per source (off until context `syncSchedulesEnabled` is `true`); `constructs/ingest-source-construct.ts` (`IngestSource`) is the ingest machine (native reconcile, start, poll, lock renewal), its 2 Lambdas
  (`../ingestion/accept_ingestion_request`, `../ingestion/commit_ingestion`), its SQS request queue, DLQ,
  consumer (`../ingestion/sync_consumer`) and the freshness alarms (ADR-0022). Pinned by
  `../tests/architecture/sync-machines.architecture.test.ts` and `../tests/ingest-source-construct.test.ts`.
  Per-source rate, concurrency and round caps: `sourceExportSettings` in `sync-timing.ts` (context `sourceExport`).
- Each exporter's reserved concurrency is its `concurrency` setting (default 1), a cost cap only: the account needs a Lambda concurrency limit of at
  least 122 (`../DEPLOYER.md`, section 2, check 8).
- Alarms are defined in 9 files in `constructs/`: `observability-construct.ts`, `feedback-notify-construct.ts`,
  `query-api-construct.ts`, `cost-control-construct.ts`, `python-export-lambda.ts`, `export-source-construct.ts`,
  `ingest-source-construct.ts`, `ops-alarm.ts` (`executionAlarms`, 2 per sync machine), `s3-vectors-kb-construct.ts`.
  Full table: `../docs/system/architecture.md`, "CloudWatch alarms". A new or renamed alarm updates
  `../tests/architecture/alarm-names.architecture.test.ts` and its `../docs/RUNBOOK.md` row (D-114, D-115).
- `model-region-check.ts` runs in `../scripts/deploy-dev.sh --checks` and `pnpm run deploy:review`.
- An alarm whose subject is silence must set `TreatMissingData.BREACHING` (`constructs/ops-alarm.ts`).
- A new alarm on a literal log term: use `logEventAlarm` (`constructs/ops-alarm.ts`), which makes the metric filter
  and the first-event alarm. Every alarm id needs a row in `../docs/RUNBOOK.md` (`../tests/architecture/alarm-names.architecture.test.ts`).
- First-event alarms: `CapReachedAlarm` and `PermanentRetrievalErrorsAlarm`
  (`constructs/observability-construct.ts`), `BudgetWatcherUnrecognisedAlarm` (`constructs/cost-control-construct.ts`),
  and `ExportDurationAlarm` per exporter (`Duration` Maximum at 80 % of the timeout).
- The exporter allowlists are bundled files, not env vars (Lambda env vars hold 4 KB in total, 960
  GitLab paths are about 47 KB). Pass them as `bundledFiles` (`allowlistJson(...)`) to `addPythonExportLambda`:
  `allowed-projects.json` and `allowed-spaces.json` in the package root. Never put a list in `environment`.
  Pinned by `../tests/export-allowlist-synth.test.ts`; the reader is `ingestion/common/allowlist.py`.
- `addPythonExportLambda` owns the exporter timeout: `EXPORT_TIMEOUT` (`SYNC_TIMING.exporterLambdaTimeout`), 15 min,
  the Lambda maximum. The lock (25 h) must stay at least 10 times that timeout.
- The output PII list is `OUTPUT_PII_ENTITIES` in `constructs/query-guardrails.ts` (6 types; no `NAME`, `EMAIL`,
  `PHONE` or `USERNAME`, D-125). Content filter strengths are `INPUT_CONTENT_FILTERS` and `PROMPT_ATTACK_STRENGTH`;
  the version description fingerprints both lists.
  `ioGuardrailVersionDescription` puts a fingerprint of that list in the version description; `Description` is the
  only property that makes CloudFormation publish a new `GuardrailVersion`, so never set it by hand.
- The input-output guardrail has no denied topics (D-155). `converse-generation.ts` reads the blocked-input message by
  exact text as a fallback signal (`IO_GUARDRAIL_BLOCKED_INPUT_MESSAGE`); do not change it without the implementation constant.
- The query API has a CORS OPTIONS route only when context `allowedOrigins` is set; it then allows
  `x-rag-session-id`.
- The stage throttle is 3 requests a second, burst 10 (`STAGE_THROTTLE_RATE`, `STAGE_THROTTLE_BURST`), best effort.
  Raise rate and burst together with `QUERY_RESERVED_CONCURRENCY`. A `THROTTLED` gateway response returns a contract body (429, kind `request/rate-limited`);
  that kind is in `GATEWAY_ERROR_KINDS`, which the contract architecture test reads.
- The cost budget filter works only when the `project` cost-allocation tag is active in Billing.
- A laptop deploys dev only. Production runs only in GitLab CI.
