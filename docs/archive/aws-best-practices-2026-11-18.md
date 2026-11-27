# AWS best practices check (2026-11-18)

This page checks the system against the AWS Well-Architected Framework and its Generative AI Lens.
The Well-Architected Framework is the AWS list of best practices, grouped in 6 pillars
(security, reliability, operational excellence, performance, cost, sustainability). A lens is an
extra set of questions for one kind of workload. The Generative AI Lens covers systems that call
large language models.

**How this check was done.** It is a quick review: one row per framework question, not per best
practice. The question list was read live from the AWS documentation on 2026-11-18 (57 framework
questions and 29 Generative AI Lens questions). Each row quotes the evidence. "Live" means a
read-only AWS call against the dev deployment in eu-west-1 on 2026-11-18. "Code" means a file in
this repository. The dev deployment is the only one that exists. Production settings that differ
from dev (keep data on delete, stack termination protection) are checked in code only.

Status values:

- **Met**: the practice is in place and the evidence shows it.
- **Partly**: some of it is in place; the gap column says what is missing.
- **Not met**: it is not in place. "By decision" means an ADR or decision-log entry accepts this.
- **N/A**: the practice does not apply to this system.

The open items are tickets 63, 64, 66, 67 and 68 in `.scratch/architecture-review-2026-11/issues/`.
An item marked "not filed" has no ticket yet. Rows that later code fixed are deleted.

## 1. Summary

| Pillar | Met | Partly | Not met | N/A |
|---|---|---|---|---|
| Security | 7 | 9 | 2 | 0 |
| Reliability | 10 | 3 | 1 | 1 |
| Operational excellence | 7 | 2 | 1 | 0 |
| Performance efficiency | 3 | 3 | 1 | 0 |
| Cost optimization | 5 | 4 | 1 | 1 |
| Sustainability | 4 | 1 | 1 | 0 |
| Generative AI Lens | 14 | 4 | 2 | 2 |

1. The system is serverless, built only from CDK code, and deploys to production only from GitLab CI behind a reviewed diff.
2. Every IAM role is scoped to named tables, prefixes, secrets and one Knowledge Base; 1 wildcard on model ARNs stays in the query role.
3. All data at rest is encrypted with AWS-owned or AWS-managed keys; no bucket is public; the corpus bucket refuses plain HTTP.
4. The biggest gap: the `project` cost-allocation tag is not active, so both budgets read 0 USD and the monthly stop cannot fire.
5. The API accepts TLS 1.0 (security policy `TLS_1_0`); it should require TLS 1.2.
6. Bedrock model invocation logging is off, and the account has no CloudTrail trail, GuardDuty or Security Hub.
7. The API has no authentication in mode `none`; this is an accepted risk (ADR-0019); mode `secret-header` closes it (ADR-0020).
8. The 4 next improvements are in section 4; the first takes 5 minutes in the Billing console.

## 2. Findings per pillar

### Security

| Best practice | How we meet it (evidence) | Status | Gap and the exact fix |
|---|---|---|---|
| SEC01 Securely operate the workload (SEC01-BP01 separate workloads using accounts) | Stacks are `Rag*`-namespaced so they can share an account with another project ([D-21](../decision-log.md#d-21)). Threat review: the 2026-11-18 adversarial review. | Partly | The dev account is shared. Fix: deploy production to its own account, as `DEPLOYER.md` already plans. No ticket needed. |
| SEC02-BP03 Store and use secrets securely (secrets never in env or code) | Live: the exporter's environment holds only `GITLAB_TOKEN_SECRET_ARN`, never the token. The query Lambda reads `ProxySecret` through the Parameters and Secrets Lambda Extension (`query-api-construct.ts`). Code: `tests/no-committed-credentials.test.ts`. | Met | None. |
| SEC02-BP05 Audit and rotate credentials | Live: `RotationEnabled` is empty (not set) on `GitlabToken` and `ConfluenceToken`. The tokens are third-party personal access tokens, so AWS cannot rotate them by itself. | Not met | No reminder exists before a token expires; a dead token shows only as a failed sync. Fix (not filed): a CloudWatch alarm or a preflight check on the secret's `LastChangedDate` age, plus a runbook row "rotate the GitLab token". |
| SEC03-BP01 Least privilege: the query role | Live: the query role's 11 statements name each DynamoDB table, the Knowledge Base, the 2 guardrails, the application inference profile and the `eu.` Haiku 4.5 profile. The audit log write is limited to `/rag/audit-retrieval`. | Partly | Live: the Bedrock statement also allows `foundation-model/*` in every Region (`arn:aws:bedrock:*::…`), and the read grants include `dynamodb:Scan`, which the code never calls. Fix: ticket 68, list the 6 EU destination Regions of the profile instead of `*`, and grant only `GetItem`, `BatchGetItem` and `Query`. |
| SEC03-BP01 Least privilege: the Knowledge Base role | Live: read only on the corpus bucket prefixes `gitlab/*` and `confluence/*`; 7 `s3vectors` actions on the one vector bucket and index; `bedrock:InvokeModel` on Titan Text Embeddings V2 only. The trust policy has `aws:SourceAccount`. | Met | Small: add `aws:SourceArn` (the Knowledge Base ARN) to the trust policy as well. Include it in ticket 68. |
| SEC03-BP01 Least privilege: the exporters and the sync machines | Live: each exporter writes only its own prefix plus `ingestion-state/*`, reads only its own secret, and may touch only its own rows in `FreshnessTable` (`dynamodb:LeadingKeys` limited to `lock#gitlab`, `source#gitlab`). The IngestAll role starts jobs on 1 Knowledge Base. | Met | Small: the CDK grant adds `s3:PutObjectLegalHold` and `s3:PutObjectRetention`, which do nothing without Object Lock. No fix needed. |
| SEC03-BP03 Analyze public access (no public buckets) | Live: the corpus bucket's public access block has all 4 settings `true`; ownership is `BucketOwnerEnforced`; the vector bucket has no bucket policy at all. | Met | None. |
| SEC04 Detection (SEC04-BP01 configure service and application logging) | Live: every stack log group has 30-day retention; API Gateway access logs and X-Ray are on; the Knowledge Base delivers its logs to a log group; 30 alarms exist (`tests/fitness/alarm-names.fitness.test.ts`). | Partly | Live: the account has no CloudTrail trail (`describe-trails` returned none), no GuardDuty detector, no Security Hub (`not subscribed`), no IAM Access Analyzer. These are account-level controls. Fix: the destination account must have them; add them to the `DEPLOYER.md` prerequisites (ticket 66). |
| SEC05 Protecting networks | All compute is Lambda outside a VPC; it calls AWS services over HTTPS. API Gateway stage throttle: rate 20, burst 40 (live on 2026-11-18; rate 3, burst 10 since D-139 and D-141). | Partly | Live: no WAF web ACL on the API. Whether to add one is open question 2 of ticket 55 (see the note below the table). |
| The API in mode `none` (no authentication) | The default context `apiProtection=none` leaves the API open: live `authorizationType: NONE` on `POST /query`. Bounded by the daily cap, the stage throttle and reserved concurrency 20 (live). Mode `secret-header` makes the Lambda refuse requests without `x-rag-proxy-secret` before any paid work ([D-95](../decision-log.md#d-95)). | Not met (by decision) | Accepted risk, [ADR-0019](../adr/0019-public-unauthenticated-query-api-no-ip-allowlist.md). Anyone with the URL can read the approved corpus. Production should use `secret-header` ([ADR-0020](../adr/0020-api-protection-modes-none-and-secret-header.md)). |
| SEC06 Protecting compute | Live runtimes: `nodejs24.x` and `python3.14`, both current managed runtimes. No servers or images to patch. | Met | None. |
| SEC07 Data classification | `docs/system/data-flow-inventory.md` lists every data class, its store and its retention. The input-output guardrail masks 6 kinds of personal data and credentials in answers (`OUTPUT_PII_ENTITIES`, D-125). | Partly | The inventory is a draft with 3 `OWNER:` gaps (deletion time, the human access role, the recertification period). Fix: ticket 33 (owner input), which owns the [data-flow inventory](../system/data-flow-inventory.md). |
| SEC08-BP02 Encryption at rest: S3, DynamoDB, Secrets Manager | Live: corpus bucket `SSEAlgorithm: AES256` with SSE-C blocked; vector bucket `sseType: AES256`; the 4 DynamoDB tables use the AWS-owned key (`SSEDescription` empty, which is the default encryption); the 2 secrets use the AWS-managed key (`KmsKeyId` empty); the schedule dead-letter queue uses SQS-managed encryption. | Met | A customer-managed KMS key would add key-use audit and the option to revoke. No requirement asks for it. No fix. |
| SEC08 Encryption at rest: logs and alert topics | Log groups use CloudWatch's default encryption (live `kmsKeyId` empty on every group). | Partly | The audit log holds query text and source IP (personal data per the inventory), with no KMS key. Live: the `OpsAlerts` topic has no `KmsMasterKeyId`. The Budgets topic is unencrypted on purpose ([D-87](../decision-log.md#d-87)). Fix: ticket 66, a KMS key for `/rag/audit-retrieval`, decided together with the owner's access role (ticket 33). |
| SEC09-BP02 Enforce encryption in transit | Live: the corpus bucket policy denies every request with `aws:SecureTransport: false`. All AWS SDK calls and the GitLab and Confluence calls use HTTPS. | Partly | Live: the REST API has `securityPolicy: TLS_1_0`. Fix: ticket 64, set the API security policy to TLS 1.2 in `query-api-construct.ts`. `[VERIFY]` that an edge-optimized API's default endpoint accepts the setting; if not, ticket 64 also switches the endpoint to `REGIONAL`. |
| EU residency | Live: both stacks run in eu-west-1. The application inference profile routes Haiku 4.5 to 6 EU Regions only (eu-north-1, eu-west-3, eu-south-1, eu-south-2, eu-west-1, eu-central-1). Guardrails use the `CLASSIC` tier, so they run in eu-west-1 (live `crossRegionDetails` empty). Code: `assertEuModelArn` refuses other geographies ([D-45](../decision-log.md#d-45)). | Partly | Live: the API is `EDGE` (edge-optimized), so a caller's TLS connection ends at the nearest CloudFront edge, which can be outside the EU for a caller outside the EU. Data is stored only in the EU. Fix: ticket 64, a `REGIONAL` endpoint. |
| SEC10 Incident response | The runbook has a kill switch (stops all paid answers) and an urgent withdrawal pause (stops every answer, [D-75](../decision-log.md#d-75)). | Partly | No security incident playbook (for example a leaked proxy secret) and no drill record. Fix (not filed): a "leaked secret" runbook entry: rotate, redeploy Backstage, read the audit log. |
| SEC11 Application security | Merge requests run tests, lint, typecheck, the eval gate and `cdk synth` (`.gitlab-ci.yml`). Fitness tests pin the layering rules. The query Lambda returns no internal error detail (NFR-13). | Met | None. |

Note on WAF: ticket 55 is not published on this site. It is
`.scratch/architecture-review-2026-11/issues/55-caller-fairness-and-abuse.md` in the repository.
Its question 2 asks the owner whether a WAF (about 5 USD a month, `[VERIFY]` the price) is wanted.

### Reliability

| Best practice | How we meet it (evidence) | Status | Gap and the exact fix |
|---|---|---|---|
| REL01 Manage service quotas | `BedrockThrottlesAlarm` pages on 5 throttles in 5 minutes. The EU inference profile spreads model calls over 6 Regions. | Partly | No document lists the Bedrock quotas this load needs (tokens per minute for Haiku 4.5, Knowledge Base `Retrieve` rate). Fix (not filed): a quota table in `docs/system/non-functional-requirements.md` read from Service Quotas at the destination account. |
| REL02 Plan the network topology | No VPC, no on-premises link. | N/A | None. |
| REL03 Design the service architecture | 2 stacks: ingestion and retrieval ([ADR-0016](../adr/0016-split-ragstack-into-ingestion-and-retrieval-stacks.md)). Ports and adapters inside the query Lambda (AGENTS.md rule 3). | Met | None. |
| REL04-BP04 Make mutating operations idempotent (idempotent sync with a lease) | Ingestion writes only changed content (a SHA gate: a hash comparison that skips unchanged files). A lock with an expiry (`lock#<source>` in `FreshnessTable`) gives one sync owner per source ([D-28](../decision-log.md#d-28), D-133). Code: the lock expires after 24 h 30 min (`SOURCE_LOCK`, `sync-timing.ts`), the 24-hour machine timeout plus a margin. `StartIngestionJob` sends a `ClientToken` built from the execution name, so a retry cannot start a second job. | Met | None. |
| REL05-BP03 Control and limit retries (retries with backoff) | Code: `ingestion/common/retry.py`, 4 attempts, full-jitter exponential backoff from 1 s up to 20 s, honours `Retry-After` up to 60 s. Code (`sync-timing.ts`): `StartIngestionJob` retries throttling 3 times and a busy Knowledge Base 6 times, with backoff rate 2; an exporter call refused for concurrency retries 6 times. The query Lambda makes 1 SDK attempt on purpose, so a hidden retry cannot spend money unseen ([ADR-0007](../adr/0007-cost-control-mechanism-query-count-cap.md)). | Met | None. |
| REL05-BP05 Set client timeouts | Live: the query Lambda timeout is 25 s, under the API Gateway limit of 29 s ([D-33](../decision-log.md#d-33)). HTTP calls to the sources time out after 30 s (`ingestion/common/http.py`). Exporters: 900 s. ExportAll and IngestAll: 24 hours each, a backstop no healthy run reaches (`sync-timing.ts`). | Met | None. |
| REL05-BP02 Throttle requests | Live on 2026-11-18: stage throttle rate 20, burst 40 (rate 3, burst 10 since D-139 and D-141); reserved concurrency 20 on the query Lambda; daily cap `DAILY_CAP: 40` questions in dev. | Met | None. |
| REL06 Monitor workload resources | Code: 30 alarms, each with 1 alarm action to an SNS topic. Live: the `OpsAlerts` topic has 1 confirmed subscription. | Met | None. |
| REL07 Adapt to changes in demand | Lambda and DynamoDB on-demand scale by themselves. | Met | None. |
| REL08 Implement change | CDK only; production through the GitLab CI review and deploy jobs ([D-103](../decision-log.md#d-103)). | Met | None. |
| REL09 Back up data (PITR on the tables) | The corpus bucket is versioned; old versions expire after 30 days ([D-105](../decision-log.md#d-105)). The corpus, vectors and exact-lookup rows rebuild from GitLab and Confluence. Production retains every stateful resource and enables PITR on `FeedbackTable` and `FreshnessTable` ([D-115](../decision-log.md#d-115), `tests/production-data-protection.test.ts`). | Met | None. |
| REL10 Use fault isolation | Lambda, DynamoDB, S3 and Step Functions run across Availability Zones by default. One Region by rule ([D-45](../decision-log.md#d-45)). | Met | None. |
| REL11 Withstand component failures (the sync machines' failure branches, the DLQ on the schedule target) | Code: each ExportAll and IngestAll step catches its errors, sends 1 SNS email, releases the source lock and ends failed (`sync-steps.ts`, `ingest-all-construct.ts`). A failed source does not stop the other source. The schedule target has `deadLetterConfig` to `ScheduleDlq`, `maximumRetryAttempts: 2`, `maximumEventAgeInSeconds: 3600` (`export-all-construct.ts`). | Met | None. |
| REL12 Test reliability | `pnpm run smoke` checks a deployment in 7 steps; the runbook has an operational-readiness drill. | Partly | No failure-injection test (for example a revoked token or a Bedrock throttle) runs on a schedule. Fix (not filed): add a revoked-token case as a smoke-test step. |
| REL13 Plan for disaster recovery | No recovery time or recovery point is promised. | Not met (by decision) | The owner requires no SLA; recovery is a manual rebuild ([D-26](../decision-log.md#d-26), NFR-9). |

### Operational excellence

| Best practice | How we meet it (evidence) | Status | Gap and the exact fix |
|---|---|---|---|
| OPS01-BP01 Application telemetry (structured audit log) | Every `/query` request writes one JSON audit record to `/rag/audit-retrieval` with `outcome`, `status`, `errorKind`, `retrievalTrace` and `citedUris` ([D-76](../decision-log.md#d-76)). Live: 9 metric filters read it. An answer is never sent without its record (fail closed). | Met | None. |
| OPS01-BP04 Distributed tracing | Live: `TracingConfig.Mode: Active` on the query Lambda; `tracingEnabled: true` on the API stage. | Partly | Code: the ExportAll and IngestAll machines have no X-Ray tracing, and their log level is `ERROR`. Fix: optional; turn on X-Ray in `export-all-construct.ts` and `ingest-all-construct.ts` only if a sync needs step timing. No ticket. |
| OPS02 Derive insights (dashboard, KPIs) | Live: 1 CloudWatch dashboard; a refusal-rate alarm; a context-usage metric. | Met | None. |
| OPS03-BP01 Configuration, build and release pipeline (IaC only) | Every resource is CDK in `infra/`. Live: both stacks are `UPDATE_COMPLETE` with no hand-made resources in them. The application inference profile is also CDK ([D-107](../decision-log.md#d-107)). | Met | None. |
| OPS03-BP04 Automate integration and deployment (CI with a reviewed diff) | `deployment:review` writes `deployment-review.json`; `deployment:production` consumes that artifact, so it cannot deploy a different diff. Both are manual, protected, and never run on a merge request. A laptop deploys only to dev (`tests/production-deploy-guard.test.ts`). | Met | None. |
| OPS04-BP02 Automate testing and rollback | The runbook has a manual "Rollback" section. | Partly | No automatic rollback: a bad Lambda version stays until someone redeploys. Fix: optional; a Lambda alias with a CodeDeploy canary is more than this pilot needs. No ticket. |
| OPS05-BP04 Assess operational readiness (the preflight, the doctor) | `./scripts/doctor.sh` checks the toolchain. `./scripts/deploy-dev.sh --preflight` checks the account read-only, including each model's lifecycle ([D-67](../decision-log.md#d-67)). | Met | None. |
| OPS06-BP01 Actionable alerts | Live: every alarm has 1 action; the ops topic subscription is confirmed. The circuit breaker alarms on an unrecognised Budgets message ([D-97](../decision-log.md#d-97)). | Met | None. |
| OPS06-BP03 Escalation paths | One operator receives every alert. | Not met (by decision) | The owner is the only operator, with no out-of-hours response ([D-26](../decision-log.md#d-26)). Revisit before an all-employee launch. |
| OPS07 Learn from events | Each fix and review gets a decision-log entry and, when needed, a fitness test. | Met | None. |

### Performance efficiency

| Best practice | How we meet it (evidence) | Status | Gap and the exact fix |
|---|---|---|---|
| PERF01 Performance requirements | `QueryFnDurationAlarm` fires at p95 above 80 % of the 25 s timeout (20 s). | Partly | No latency target exists in `docs/requirements.md`. Fix (not filed): a p95 target measured from the audit `latencyMs` field. |
| PERF02-BP03 Right-size compute (Lambda memory and cold start) | Live: query Lambda 512 MB, exporters 512 MB, UI Lambda 128 MB. The code comment says 512 MB is for the start-up cost of the bundled SDK, and marks it `[VERIFY]`. Live: SnapStart `Off`. | Partly | No measured cold start. Fix (not filed): read `Init Duration` from the query Lambda's REPORT log lines after a week of use, then set the memory from the data. |
| PERF03 Data management | DynamoDB on-demand for key lookups; S3 Vectors for embeddings ([ADR-0017](../adr/0017-owner-selects-s3-vectors-two-stack-target.md)). | Met | None. |
| Knowledge Base retrieval top-k | Code: `DEFAULT_NUMBER_OF_RESULTS = 12` ([D-43](../decision-log.md#d-43)); `deployment/production.json` sets `numberOfResults: 12`. Deprecated documents are filtered out. Live dev: `NUMBER_OF_RESULTS` is not set, so the code default 12 applies. Chunks: `SEMANTIC`, at most 512 tokens ([ADR-0021](../adr/0021-semantic-chunking-on-both-kb-data-sources.md), D-128). | Met | None. |
| PERF04 Networking | Live: the API is edge-optimized (`EDGE`). Callers are Backstage in the company's EU network. | Partly | An edge endpoint adds a CloudFront hop for a caller that is already in the EU. Fix: ticket 64 (`REGIONAL`). |
| PERF05 Monitor and improve | X-Ray, the latency metric filter and the dashboard. | Met | None. |
| Caching | Live: API Gateway `cacheClusterEnabled: false`. No answer cache. | Not met (by decision) | Saved-answer replay is deferred ([D-26](../decision-log.md#d-26)); every answer passes the freshness, pause and cost checks again. |

### Cost optimization

| Best practice | How we meet it (evidence) | Status | Gap and the exact fix |
|---|---|---|---|
| COST01-BP01 Budgets and caps (the daily cap) | The daily question cap is a DynamoDB counter checked before any paid call. Live dev: `DAILY_CAP: 40`. | Met | None. |
| COST01-BP01 Monthly budget stop and daily budget | Live: a daily budget of 20 USD (alert only) and a monthly budget of 50 USD. At 100 % actual, the monthly budget triggers the circuit breaker, which sets the kill switch ([D-84](../decision-log.md#d-84)). | Partly | Live: both budgets show `ActualSpend: 0.0`, because their filter `user:project$rag-system` sees nothing (next row). Until then the monthly stop cannot fire. Fix: ticket 63. |
| COST02-BP01 Tags for cost allocation | Code: `Tags.of(app).add('project', 'rag-system')` tags every resource. Live: the stacks, the bucket, the secrets and the application inference profile carry `project=rag-system`, so model spend is tagged ([D-56](../decision-log.md#d-56)). | Not met | Live: `list-cost-allocation-tags` does not list the `project` key at all, so it is not active. Fix: ticket 63, a human step: activate `project` under Billing, Cost allocation tags, User-defined; then add a preflight check that fails while the tag is inactive. |
| COST02-BP03 Monitor cost proactively (anomaly alert) | Live: subscription `rag-system-anomalies`, threshold 10 USD, `IMMEDIATE`, to the ops topic. | Partly | Live: it watches `Default-Services-Monitor` (all services in the account), not this project's tag. A tag monitor needs the management account (`cost-control-construct.ts`). Accept in a dedicated production account, where the 2 are the same. |
| COST03 Manage resource lifecycle | Live: 30-day retention on every stack log group; old object versions expire after 30 days; TTL on `CostTable` and `FeedbackTable`. | Partly | Live: 30 log groups left behind by deleted stacks (`RagStack`, `RagDocsStack`, `RagWebStack` and old custom-resource Lambdas) have no retention, about 200 KB in total. Fix: ticket 67, delete them in dev (operator step) and add a runbook note. |
| COST04 Plan for data transfer | Traffic is small text; everything is in one Region. | N/A | None. |
| COST05 Select services by cost | S3 Vectors instead of OpenSearch Serverless, which has a minimum hourly charge ([ADR-0015](../adr/0015-challenger-classic-kb-s3-vectors-bakeoff-decides.md)). Haiku 4.5 for generation. | Met | None. |
| COST06 Lambda sizing | See PERF02: 512 MB, not measured. | Partly | Fix (not filed): see PERF02. |
| COST07 Pricing model | On-demand everywhere fits a small, uneven load. | Met | None. |
| COST08 Manage demand | Stage throttle, reserved concurrency, daily cap. | Met | None. |
| COST09 Optimize over time | Cost reviews are recorded in the decision log (D-84). | Met | None. |

### Sustainability

| Best practice | How we meet it (evidence) | Status | Gap and the exact fix |
|---|---|---|---|
| SUS01-BP03 Region choice | eu-west-1 by the EU rule. | Met | None. |
| SUS02 Serverless, no idle compute | Live: 6 Lambda functions, on-demand DynamoDB, S3 Vectors. Nothing runs between requests. | Met | None. |
| SUS02-BP03 Match use to need (scheduled sync) | Code: 1 EventBridge Scheduler schedule starts ExportAll at 03:00 and 12:00 UTC (`SYNC_SCHEDULE_HOURS_UTC`). Only changed documents are written and re-embedded. | Met | None. |
| SUS03-BP04 Efficient hardware | Live: every Lambda is `x86_64`. | Not met | Arm64 (Graviton) Lambdas use less energy and cost about 20 % less per GB-second. Fix (not filed): set `architecture: Architecture.ARM_64` on the 2 Node.js and 2 Python functions after a dev test (the Python bundle must be built for arm64). |
| SUS04 Optimize data (keep only what is needed) | SHA gate, tombstones for removed documents, 30-day retention on logs, versions and feedback. | Met | None. |
| SUS04-BP01 Remove unneeded data | See COST03: 30 leftover log groups. | Partly | Fix: ticket 67. |

### Generative AI Lens

| Best practice | How we meet it (evidence) | Status | Gap and the exact fix |
|---|---|---|---|
| GENOPS01 Evaluate model performance | A golden set runs through `/query` and gates CI on citation recall and refusal correctness (NFR-25, [D-83](../decision-log.md#d-83)). `/feedback` stores user verdicts. | Met | The scheduled evaluation construct is not deployed in dev (no such resource in either stack). |
| GENOPS02 Monitor model metrics | `BedrockThrottlesAlarm`, `RefusalRateAlarm`, the context-usage metric. | Met | None. |
| GENOPS03 Prompt templates and tracing | The generation prompt is a checked-in file (`infra/prompts/generation-prompt.txt`, D-129); synth and cold start fail if it lacks either of its 2 placeholders ([D-58](../decision-log.md#d-58)). The audit record carries the retrieval trace. | Met | None. |
| GENOPS04 Lifecycle as IaC | Knowledge Base, data sources, guardrails, guardrail versions and the inference profile are native CloudFormation resources (AGENTS.md rule 12). | Met | None. |
| GENOPS05 Model customization | No fine-tuning. | N/A | None. |
| GENSEC01 Least privilege to model endpoints (inference profiles) | Live: generation goes through the application inference profile `RagRetrievalStack-generation-…`, tagged `project=rag-system`, built on the `eu.` Haiku 4.5 profile. | Partly | The region wildcard on `foundation-model/*` (Security, query role). Fix: ticket 68. |
| GENSEC02 Guardrails on input and output | Live: the grounding guardrail version 2 blocks answers below a grounding score of 0.7. The input-output guardrail blocks `PROMPT_ATTACK` at `HIGH` and 5 harmful-content types on input (2 at `HIGH`, 3 at `MEDIUM`), and masks 6 kinds of personal data and credentials on output ([D-99](../decision-log.md#d-99), D-125). | Partly | Live: every content filter has `outputStrength: NONE` (output filtering off). Answers come from approved internal pages, so the risk is low. Fix: ticket 68 records the owner's choice on output filters. |
| Guardrail versioning | Live: the query Lambda pins `GUARDRAIL_VERSION: 2` and `IO_GUARDRAIL_VERSION: 1`, both `READY`; versions are `AWS::Bedrock::GuardrailVersion` resources, never `DRAFT`. | Met | None. |
| GENSEC03 Monitor model access (invocation logging) | Bedrock model invocation logging is **off**. Live: `get-model-invocation-logging-configuration` returns no configuration. The audit log keeps the question but not the passages or the answer, on purpose (a second copy of document text, `audit-log-port.ts`). | Not met | No decision records this. Fix: ticket 66, a decision-log entry that either keeps it off (privacy: logs would copy prompts and passages) or turns it on with text delivery disabled, if that gives metadata only (`[VERIFY]` in the Bedrock user guide). A CloudTrail trail (Security, SEC04) records the control-plane calls either way. |
| GENSEC04 Sanitize user input | The edge refuses questions over 4,000 characters; the input guardrail blocks prompt attacks; grounding inputs are clamped ([D-32](../decision-log.md#d-32)). | Met | None. |
| GENSEC05 Excessive agency | No tools or actions, and no agentic loop: the managed-KB agentic path was removed (D-127). | Met | None. |
| GENSEC06 Data poisoning | No training. Only owner-approved, employee-readable sources are indexed ([ADR-0010](../adr/0010-index-only-employee-readable-corpus.md)). | N/A | None. |
| GENREL01 Throughput | The EU profile spreads calls over 6 EU Regions; the throttle alarm pages. | Met | None. |
| GENREL03 Recover prompt flows; timeouts | Every failure becomes a typed error; checks fail closed (NFR-7); a 25 s Lambda timeout. | Met | None. |
| GENREL04 Prompt and model catalog (model lifecycle checks) | Models are CDK context, never code (AGENTS.md rule 2). The preflight fails on a model that is not `ACTIVE`. Live: Haiku 4.5 and Titan Text Embeddings V2 are both `status: ACTIVE`. A `Legacy` refusal at run time maps to `retrieval/permanent` and pages. | Met | None. |
| GENREL05 Distributed availability | The Knowledge Base and vectors exist only in eu-west-1. | Not met (by decision) | EU only and no SLA ([D-45](../decision-log.md#d-45), [D-26](../decision-log.md#d-26)). |
| GENPERF01-02 Ground truth, load test, inference settings | Golden set (above). Live: `GENERATION_TEMPERATURE: 0.2`, `GENERATION_MAX_TOKENS: 800`. | Partly | No load test of `/query`. Fix (not filed): a short load test at the stage throttle (20 requests per second) in dev. |
| GENPERF04 / GENCOST04 Vector size | Live index: `dimension 1024`, `cosine`, `float32`; Titan V2 also offers 512 and 256. | Partly | Smaller vectors cost less to store and query. The dimension is a one-way door: a change replaces the index ([D-22](../decision-log.md#d-22)). Fix: measure recall at 512 with the golden set before the next planned index rebuild. No ticket now. |
| GENCOST01 Right-size the model | Haiku 4.5, the small Claude model, for generation. | Met | None. |
| GENCOST03 Cost-aware prompting (prompt caching?) | `maxTokens` is set (800). Prompt caching is not used. | Met | Caching is not worth it here. A Haiku 4.5 cache point needs at least 4,096 tokens of identical prefix, and the prefix here is a short prompt followed by passages that change per question. `RetrieveAndGenerate` has no cache-point setting (`[VERIFY]`). |
| GENCOST05 Stopping conditions | The timeouts above. No call repeats (the agentic path was removed, D-127). | Met | None. |
| GENSUS01-03 Serverless and small models | Managed Bedrock, serverless compute, a small generation model. | Met | None. |

The framework also has a new organisation-level section, Foundations (`FND01` to `FND07`): accounts,
central logging, central billing. It applies to the AWS organisation, not to 1 workload, so this
check does not score it. The account-level facts it would need are in the SEC04 row.

## 3. Not met, by decision

| What | Why it is accepted | Source |
|---|---|---|
| No authentication on the API in mode `none` | Backstage is the intended route; anyone with the URL can read the approved corpus. Mode `secret-header` closes it. | [ADR-0019](../adr/0019-public-unauthenticated-query-api-no-ip-allowlist.md), [ADR-0020](../adr/0020-api-protection-modes-none-and-secret-header.md) |
| No IP allowlist | Removed; not an identity control. | [ADR-0019](../adr/0019-public-unauthenticated-query-api-no-ip-allowlist.md), [D-48](../decision-log.md#d-48) |
| No disaster-recovery target, no second Region | No SLA; recovery is a manual rebuild. | [D-26](../decision-log.md#d-26), NFR-9 |
| One operator, no escalation | The owner is the only operator. | [D-26](../decision-log.md#d-26) |
| No answer cache | Saved-answer replay is deferred, so every answer passes the checks again. | [D-26](../decision-log.md#d-26), [ADR-0007](../adr/0007-cost-control-mechanism-query-count-cap.md) |
| 1 SDK attempt per question on model calls and the counter write | A hidden retry would be an unseen paid model call or a double count. DynamoDB reads get 3 attempts; a throttled counter write is retried in code (D-138). | [ADR-0007](../adr/0007-cost-control-mechanism-query-count-cap.md) |
| No document-level access control | Only employee-readable pages are indexed. | [ADR-0010](../adr/0010-index-only-employee-readable-corpus.md) |
| Knowledge Base in 1 Region | EU only. | [D-45](../decision-log.md#d-45) |
| The Budgets topic is unencrypted | Budgets cannot publish to an encrypted topic unless the key policy grants it. | [D-87](../decision-log.md#d-87) |

## 4. The 4 improvements worth doing next

Ranked by risk removed per hour of work. Effort: XS is under 1 hour, S is under 1 day.

1. **Activate the `project` cost-allocation tag (ticket 63, XS).** Today both budgets read 0 USD, so the monthly stop cannot fire and the daily budget never alerts. A human activates the tag in the Billing console; AWS needs up to 24 hours to show it. Then add a preflight check that fails while the tag is inactive. The daily question cap still protects spend meanwhile.
2. **Require TLS 1.2 on the API, and decide on a `REGIONAL` endpoint (ticket 64, S).** Live `securityPolicy: TLS_1_0`. A regional endpoint also keeps the caller's TLS connection in eu-west-1 and removes a CloudFront hop. Check in dev whether the URL changes before production.
3. **Add account-level detection and decide on invocation logging (ticket 66, S).** The destination account needs a CloudTrail trail, GuardDuty and IAM Access Analyzer (list them in `DEPLOYER.md`). Record a decision on Bedrock invocation logging, and on a KMS key for `/rag/audit-retrieval`.
4. **Tighten the query role and the output guardrail (ticket 68, S).** Replace `arn:aws:bedrock:*::foundation-model/*` with the 6 EU Regions, drop `dynamodb:Scan`, add `aws:SourceArn` to the Knowledge Base trust policy, and decide the output content filters.

Smaller items in the tables: the leftover log groups (ticket 67). Not filed: a token-age alarm, a
"leaked secret" runbook entry, quota, latency and load measurements, and arm64 Lambdas.

## What this check could not read

- Production: it is not deployed, so retain-on-delete, termination protection and the CI jobs are checked in code only.
- The GitLab CI project and its protected variables, Backstage, and the email inbox behind the ops topic.
- Whether an edge-optimized API accepts a TLS 1.2 security policy on its default endpoint (`[VERIFY]`).
