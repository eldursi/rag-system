# infra/ - CDK app, deploy scripts, production config

Rules: see the root AGENTS.md.

## What lives here
- `app.ts` - the CDK entry point. `buildApp(context)` builds `RagIngestionStack` and `RagRetrievalStack`.
  `RagDocsStack` (`web-stack.ts`) needs `--context docsStack=true` (D-51).
- `ingestion-stack.ts` - the evidence: corpus bucket, S3 Vectors KB, exporters, the 2 sync machines
  (ExportAll, IngestAll; design 69, D-133), the `SyncNoRedrive` managed policy, ops topic.
- `retrieval-stack.ts` - the judgment: `/query`, 2 guardrails (grounding, and the in-call `InputOutputGuardrail`;
  context `guardrailTier`, D-99), cost guard, audit log, dashboard.
- `constructs/` - one construct per concern. `lambdas/` - the circuit breaker, the opt-in scheduled answer-quality run
  (`eval-runner`, context `evalSchedule`, D-83). Every KB is native CloudFormation (rule 12, D-109). The 1 custom
  resource for Bedrock is `InvocationLoggingConstruct` (context `invocationLogging=on`): CloudFormation has no type for
  that setting (D-153).
- Opt-in, dev: `evalTrial=on` adds the judge-trial bucket, job role and custom AgentCore judge (`EvaluationTrialConstruct`,
  D-153). The dashboard prices model tokens from `../deployment/unit-prices.json`; a model without a price there
  gets no cost widgets and a synth warning (D-153).
- `config.ts` - context parsers and `assertEuModelArn` (rule 1). `deployment-config.ts` - the production config contract.
- `api-protection.ts` - the `apiProtection` registry: `none` (default, ADR-0019) and `secret-header`
  (a `ProxySecret` secret and the `x-rag-proxy-secret` check, ADR-0020, D-95). An unknown mode fails synth.
- `region.ts` - `assertEuWest1`, the one region check for every stack (D-87).
- `model-residency.ts` - the deploy-time model region check (D-56). Synth makes no AWS call.
- `../scripts/` - `deploy-dev.sh` (dev only), `deploy-production.ts` (GitLab CI only), `smoke.mjs`, `doctor.sh`.
- `../deployment/production.json` - the reviewed production context. It holds no secrets.

## Entry points
- Synth: `pnpm run synth` (repo root) runs `app.ts`. Tests call `buildApp(context)`.
- Dev deploy (repo root): `./scripts/deploy-dev.sh` (preview), `--preflight`, `--deploy` (D-67).
- Production: `pnpm run deploy:validate`, `deploy:review`, `deploy:production` (see `../deployment/README.md`).
  The GitLab CI jobs and their gates: `../docs/ci-pipeline.md` (D-103).

## Seams
- Ingestion to retrieval: `RetrievalStackProps` takes the KB id, the exact table, the freshness table and sources, and the ops topic.
- Infra to the query Lambda: environment variables only. Each one is listed in `../contracts/query-lambda-env.contract.json`;
  `queryLambdaEnvironment` (`constructs/query-api-construct.ts`) writes them from that list (D-104).
  Pinned by `../tests/fitness/env-contract.fitness.test.ts`.
- New env variable on the query Lambda, in this order: (1) a row in the contract JSON; (2) the read in
  `readConfig` (`../src/compose.ts`); (3) the value in the `queryLambdaEnvironment` call
  (`constructs/query-api-construct.ts`); (4) a construct prop there, set from `retrieval-stack.ts`, which
  parses the context key with a parser from `config.ts` (example: `dailyCap` → `DAILY_CAP`); (5) run
  `../tests/fitness/env-contract.fitness.test.ts`. A production setting also needs `deployment-config.ts`
  and a row in `../DEPLOYER.md`.
- Sync machines to exporter: the Lambda payload `action` (`acquire`, `exportBatch`, `summarise`, `release`,
  `commit`), always with `source`; shapes in `../contracts/sync-protocol.contract.json` (D-131, D-133).

## Tests that pin the rules
- `../tests/fitness/`: `region`, `stack-ownership`, `query-api`, `query-api-iam`, `env-contract`,
  `sync-alarms`, `sync-cadence`, `sync-machines`, `source-record`, `observability`, `cost-controls`, `wiring` (`*.fitness.test.ts`).
- `../tests/static-stacks.test.ts`, `../tests/deployment-config.test.ts`, `../tests/stack-namespace.test.ts`.

## Gotchas
- A changed construct ID on a stateful resource changes its logical ID; CloudFormation then replaces the resource.
- KB chunking, index dimension, metric and non-filterable keys are one-way doors (D-22). So is context
  `embeddingModelArn`: a new embedding model replaces the KB and needs a full re-ingest (D-104).
- The reranker (context `rerankerModelArn`, Converse path only, D-100) lives in eu-central-1;
  `model-residency.ts` allows it there. `bedrock:Rerank` has no resource type, so it is granted on `*`.
- `SOURCE_LEASE_SECONDS` is `SOURCE_LOCK` (`constructs/sync-timing.ts`): the longer machine timeout (24 h) plus
  30 min. Keep one lock number.
- Design 69 (Shape C, D-133): every sync timeout, retrier, lock number, the schedule hours and
  the freshness window live in `SYNC_TIMING` and its neighbours in `constructs/sync-timing.ts` (the exporter Lambda
  timeout too); the shared states are built by `constructs/sync-steps.ts` (`exporterCall`, `releaseLock`, `notify`,
  `exportBranch`). `constructs/export-all-construct.ts` (`ExportAll`) is the export machine with its EventBridge
  Scheduler schedule; `constructs/ingest-all-construct.ts` (`IngestAllConstruct`) is the ingest machine with the
  freshness alarms. Pinned by `../tests/fitness/sync-machines.fitness.test.ts` and `../tests/ingest-all-construct.test.ts`.
  The batch plan numbers (pacer rates, scope weights, batch budget) live only in `../contracts/sync-protocol.contract.json`
  (`plan`); `sync-timing.ts` imports it and `addPythonExportLambda` ships it in each exporter package (D-131).
- Each exporter has `reservedConcurrentExecutions: 1` (D20): the account needs a Lambda concurrency limit of at
  least 122 (`../DEPLOYER.md`, section 2, check 8).
- An alarm whose subject is silence must set `TreatMissingData.BREACHING` (`constructs/ops-alarm.ts`).
- First-event alarms: `CapReachedAlarm` and `PermanentRetrievalErrorsAlarm`
  (`constructs/observability-construct.ts`, D-94), `BreakerUnrecognisedAlarm` (`constructs/cost-control-construct.ts`, D-97),
  and `ExportDurationAlarm` per exporter (`Duration` Maximum at 80 % of the timeout, design 69 D23, D-133).
- The exporter allowlists are bundled files, not env vars (D-121; Lambda env vars hold 4 KB in total, 960
  GitLab paths are about 47 KB). Pass them as `bundledFiles` (`allowlistJson(...)`) to `addPythonExportLambda`:
  `allowed-projects.json` and `allowed-spaces.json` in the package root. Never put a list in `environment`.
  Pinned by `../tests/export-allowlist-synth.test.ts`; the reader is `ingestion/common/allowlist.py`.
- `addPythonExportLambda` owns the exporter timeout: `EXPORT_TIMEOUT` (`SYNC_TIMING.exporterLambdaTimeout`), 15 min,
  the Lambda maximum. The lock (24 h 30 min) must stay at least 10 times that timeout.
- The output PII list is `OUTPUT_PII_ENTITIES` in `constructs/query-api-construct.ts` (6 types; no `NAME`, D-118; no `EMAIL`, `PHONE` or `USERNAME`, D-125). Content filter strengths are
  `INPUT_CONTENT_FILTERS` and `PROMPT_ATTACK_STRENGTH`; the version description fingerprints both lists (D-125).
  `ioGuardrailVersionDescription` puts a fingerprint of that list in the version description; `Description` is the
  only property that makes CloudFormation publish a new `GuardrailVersion`, so never set it by hand.
- The denied topics are `DENIED_TOPICS` in the same file (ticket 72, D-155; 3 topics, `deniedTopicPolicyItems` puts them in the
  fingerprint). AWS limits: definition at most 200 characters, at most 5 examples of at most 100. A topic edit must keep
  `tests/guardrail-denied-topics.test.ts` green. The blocked-input and blocked-output messages are read by exact text in
  `s3-vectors-retrieval.ts`; do not change them without the adapter constants.
- Never give 1 Lambda function both an `AWS::Lambda::Permission` (CDK `addPermission`, `grantInvoke`, an
  EventBridge target) and an `AWS::Lambda::ResourcePolicy` (CDK `CfnResourcePolicy`). AWS says: "Don't use both
  `AWS::Lambda::Permission` and `AWS::Lambda::ResourcePolicy` to set permissions on a function"
  (https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/aws-resource-lambda-resourcepolicy.html).
  A `ResourcePolicy` owns the whole policy document; a `Permission` adds 1 statement to it. They can overwrite
  each other or fail the deploy. To switch a function from `Permission` to `ResourcePolicy`, remove every
  `Permission` in 1 deploy, then add the `ResourcePolicy` in a later deploy.
- The query API's CORS preflight allows `x-idempotency-key` and `x-rag-session-id` (follow-up questions, D-120).
- The stage throttle is 3 requests a second, burst 10 (`STAGE_THROTTLE_RATE`, `STAGE_THROTTLE_BURST`), best effort (D-139, D-141).
  Raise rate and burst together with `QUERY_RESERVED_CONCURRENCY`. A `THROTTLED` gateway response returns a contract body (429, kind `request/rate-limited`, D-143);
  that kind is in `GATEWAY_ERROR_KINDS`, which the contract fitness test reads.
- The cost budget filter works only when the `project` cost-allocation tag is active in Billing.
- A laptop deploys dev only. Production runs only in GitLab CI.
