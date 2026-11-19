# Serverless best-practices review of the sync design and the built stack (2026-11-19)

> **Classification: CONFIDENTIAL.** This page names controls and open gaps.
> Share it only with the owner and the people who build or deploy this system.

## Scope and method

This review checks 2 things against AWS serverless guidance:

1. The target sync design: design 69 v5.2
   (`.scratch/architecture-review-2026-11/design-69-sync-shape-c-v5.md`, commit `e1f1ed9`) and its
   diagram `docs/diagrams/sync-design-69-v5-2026-11-19.png`.
2. The built serverless parts at HEAD `e1f1ed9`: `infra/constructs/*`, `infra/ingestion-stack.ts`,
   the query Lambda in `src/adapters/serving/`, and the exporters in `ingestion/common/`.

Method:

1. Loaded the AWS MCP skills `aws-serverless` (with `references/production.md`) and
   `aws-step-functions` (with `references/error-handling.md`).
2. Searched the AWS documentation through the AWS MCP server. Quotes below are verbatim chunks.
3. Read the code and the design. No git command, deploy or AWS change was made.

Status words:

- **meets**: the evidence follows the AWS guidance.
- **partly**: some of it, or only in the design, or with a documented reason.
- **gap**: the evidence does not follow the guidance.
- **n.a.**: the practice does not apply here.

"Design" means v5.2. "Built" means today's `SyncWorkflowConstruct` and the other constructs.
Design 69 is not built yet. Where only the design meets a practice, the status says so.

## Top 10 findings, ranked by risk

| # | Finding | Status | Smallest fix |
|---|---|---|---|
| 1 | The catch removes the lock at once, but AWS says a Lambda keeps running after its Task or Parallel fails (SF7, D3). | gap (owner) | `reservedConcurrentExecutions: 1` on each exporter. Lambda then refuses a 2nd concurrent call. |
| 2 | No reserved concurrency on the 2 exporters (L6). Nothing at platform level stops 2 calls for 1 source. | gap | Same as 1. It costs 2 units of account concurrency and no money. |
| 3 | No load test, and the batch weights are guesses (L3). AWS says to load test to set the timeout. | gap (owner) | 1 measured dev batch on real gitlab.com. Record calls per scope. Not a gate. |
| 4 | No in-Lambda time budget (L4). A heavy batch now ends in `Sandbox.Timedout`, a failed source and an email. | partly (owner) | Stop at the next 200-document checkpoint when less than 60 s remain. |
| 5 | No Duration alarm on the exporters (L12). With no budget, Duration near 900 s is the only early warning. | gap | Alarm on `Duration` Maximum at 80 % of the 900 s timeout. |
| 6 | `exportBatch` checks the lock only at its start (D4). A released lock is not seen for up to 900 s. | partly | Re-read `lock#<s>` at each checkpoint. Stop when the owner differs. |
| 7 | "Do not redrive" lives only in the runbook (SF12). Redrive resets Task timeouts and breaks the lock proof. | partly | Deny `states:RedriveExecution` on the 2 machines for operator roles. |
| 8 | Scheduled EventBridge rules, which AWS now calls legacy (E1). | gap | 2 EventBridge Scheduler schedules with the same retries, event age and DLQ. |
| 9 | No `TimeoutSeconds` on any built Task (SF1). The design fixes this. | partly | Build 69c as designed: every Task timeout from `SYNC_TIMING`. |
| 10 | OpsAlerts is unencrypted and receives the whole state as the email body (N1, N3). | partly | Send only source, error and execution ARN. SSE needs a customer managed key. |

## Owner decisions that conflict with AWS guidance

The owner decides each one. This section states the conflict and its risk only.

### C1. The catch removes the lock at once (D16, v5.2)

- AWS, Parallel state: "When a parallel state fails, invoked Lambda functions continue to run."
  And: "Running Lambda functions cannot be stopped. If you have implemented a fallback, use a
  `Wait` state so that cleanup work happens after the Lambda function has finished."
  (https://docs.aws.amazon.com/step-functions/latest/dg/state-parallel.html)
- v5.2 does the cleanup (the lock release) at once, with no Wait. AWS names the opposite.
- When it is safe: a `Sandbox.Timedout` proves the call ended. Most batch failures are timeouts.
- When it is not safe: a `Lambda.*` service error, or the `Exports` catch while the other branch
  runs a batch. The `Exports` case is not rare: any uncaught error in 1 branch triggers it.
- Risk: a manual or 69f chained run takes the lock and writes the same scopes beside the old call.
  The S3 objects then depend on write order. The Sync State checkpoint can be overwritten by the
  older call. The next run repairs it, but 1 run can index a mixed state.
- Smallest fix that keeps "remove at once": reserved concurrency 1 per exporter (finding 1).
  Each source has its own function, and its states run 1 at a time, so 1 is enough.
  A 2nd call while the old one runs fails with `Lambda.TooManyRequestsException` `[VERIFY]`.
  That failure is loud and writes nothing.

### C2. No in-Lambda time budget (D5)

- AWS gives the API: "`get_remaining_time_in_millis` - Returns the number of milliseconds left
  before the execution times out." (https://docs.aws.amazon.com/lambda/latest/dg/python-context.html)
- AWS, Lambda design guide: "In any scheduled task that processes a batch, there is the potential
  for the volume of transactions to grow beyond what can be processed within the Lambda duration
  limit." (https://docs.aws.amazon.com/lambda/latest/dg/concepts-application-design.html)
- Our own research found no AWS page that prescribes the budget pattern `[VERIFY]`
  (`long-export-patterns-aws-2026-11-19.md`, section 5). So this is a conflict with the research
  advice, not with a written AWS rule.
- Risk: a wrong weight makes the same batch time out every run. Checkpoints move the scope
  forward, but the source fails each run. The watermark then stops, and the freshness alarm fires.
- Note: the query Lambda keeps a remaining-time deadline (`src/modules/serving/request-deadline.ts`).
  So the codebase has 2 policies for 1 problem.

### C3. No load test (D4)

- AWS: "Load test your Lambda Event Function to determine an optimum timeout value."
  (https://docs.aws.amazon.com/lambda/latest/dg/best-practices.html)
- AWS: "Performance testing your Lambda Event Function is a crucial part in ensuring you pick
  the optimum memory size configuration." (same page)
- Risk: K = 6, the 120 min ExportAll timeout and the 6 h lock all derive from guessed weights.
  The first production run is the first measurement.

### C4. Retries off on the batch call (`retryOnServiceExceptions: false`)

- AWS: "As a best practice, proactively handle these exceptions in your state machine to `Retry`
  invoking your Lambda function, or to `Catch` the error."
  (https://docs.aws.amazon.com/step-functions/latest/dg/sfn-best-practices.html)
- The design catches the error, so it follows the "or `Catch`" half. The reason for no retry is
  documented: the exporter is not idempotent within 1 call. This is a defensible deviation.
- Risk: a transient Lambda fault fails the source for 12 h. It is loud, not silent.

## Step Functions

| ID | Practice | Our evidence | AWS guidance | Status | Smallest fix |
|---|---|---|---|---|---|
| SF1 | A timeout on every Task | Built: no `taskTimeout` in `sync-workflow-construct.ts`. Design §3.4: every Task from `SYNC_TIMING`, test in 69c. | "specify a reasonable timeout when you create a `Task` in your state machine" (sfn-best-practices.html) | partly (design meets) | Build 69c as designed. |
| SF2 | A state-machine timeout | Built: `SYNC_MACHINE_TIMEOUT` 4 h. Design: 120 and 210 min. TimedOut alarms in both. | "You can set a timeout for your state machine using the `TimeoutSeconds` field" (sfn-best-practices.html) | meets | - |
| SF3 | Heartbeats | No activity and no `.waitForTaskToken`. | Heartbeats apply to callbacks and activities (sfn-best-practices.html). | n.a. | - |
| SF4 | Retry Lambda service errors | Built and design: `retryOnServiceExceptions: false` on the export. Release and commit keep the default retries. | "proactively handle these exceptions ... to `Retry` ... or to `Catch`" (sfn-best-practices.html) | partly (C4) | None. Keep the documented reason. |
| SF5 | Correct error names | Design §6: `Sandbox.Timedout` marked `[VERIFY]`. Catches use `States.ALL`. | "In newer runtimes, timeouts are reported as `Sandbox.Timedout` in the error output." (sfn-best-practices.html) | meets | Remove that `[VERIFY]` in §6. The Map's passed-on error name stays `[VERIFY]`. |
| SF6 | Catch on every Task, Map and Parallel | Built: every Task has a Catch. Design: Map Catch and `Exports` catch. | "`Retry` and `Catch` are available on: Task, Parallel, and Map states." (AWS skill `aws-step-functions`, error handling) | meets | - |
| SF7 | Cleanup after a failed Parallel or Task | Design v5.2 releases the lock at once in the catch. | "use a `Wait` state so that cleanup work happens after the Lambda function has finished" (state-parallel.html) | gap (C1) | Reserved concurrency 1 per exporter. |
| SF8 | Payload under 256 KiB | Design §11: names, about 47 KB for 960 paths; test under 64 KB; `Summarise` drops the plan. | "If the data you are passing between states might grow to over 256 KiB, use Amazon S3" (sfn-best-practices.html) | meets | - |
| SF9 | Execution history under 25,000 events | Design §9: about 25 and 165 transitions a run. Poll counter of 60. | "AWS Step Functions has a hard quota of 25,000 entries in the execution event history." (sfn-best-practices.html) | meets | - |
| SF10 | Standard or Express | Standard (D-13): runs last hours; polls a job. | Express: "5 minutes" maximum (service-quotas.html). | meets | - |
| SF11 | Idempotent starts | Design: `StartIngestAll` name = `$$.Execution.Name`. Built: `ClientToken` per execution and source. | "Executions with the same `name` and `input` are considered idempotent." (StartExecution, `ExecutionAlreadyExists`) | meets | 69f must use unique chained names, as §10 says. |
| SF12 | Redrive | Design §6: "do not use it", runbook only. | "When you redrive an execution that reruns a Task state, the `TimeoutSeconds` for the state, if defined, is reset to 0." Redrivable for 14 days. (redrive-executions.html, service-quotas.html) | partly | IAM Deny on `states:RedriveExecution` for the 2 machine ARNs in operator roles. |
| SF13 | JSONata for new machines | Design 69c and 69d: JSONPath, "no JSONata". | "For new state machines, we recommend using `JSONata`" (CDK `aws-stepfunctions` readme); JSONPath stays the default (transforming-data.html). | partly | None needed. JSONPath is supported. |
| SF14 | Inline or Distributed Map | Inline Map, `MaxConcurrency: 1`, at most 6 items. | "Use the `Map` state in Inline mode if your workflow's execution history won't exceed 25,000 entries" (state-map.html) | meets | - |
| SF15 | Execution logging | Built: `LogLevel.ERROR` to a 1-month log group. CDK leaves execution data out. | "Enable CloudWatch Logs for executions (log level `ALL` or `ERROR`...)" (AWS skill `aws-step-functions`, security) | meets | Keep the same in 69c and 69d. |
| SF16 | X-Ray on state machines | Built: `tracingEnabled` not set. | X-Ray lets you "identify performance bottlenecks, and troubleshoot requests that resulted in an error" (xray-services-stepfunctions.html) | gap (low) | `tracingEnabled: true` on ExportAll and IngestAll. |
| SF17 | Polling a job without `.sync` | Poll every 60 s, at most 60 polls (design). Bedrock ingestion has no `.sync` integration `[VERIFY]`. | Use a bound so "an execution is [not] stuck waiting for a response that will never come" (sfn-best-practices.html) | meets | - |
| SF18 | Least-privilege role | CDK grants per Task; design 69d IAM tests; only ExportAll may start IngestAll. | "Scope the state machine's IAM role to the specific resources and actions it invokes" (AWS skill `aws-step-functions`) | meets | - |

## Lambda

| ID | Practice | Our evidence | AWS guidance | Status | Smallest fix |
|---|---|---|---|---|---|
| L1 | Lambda timeout below the Task timeout | Design: 900 s Lambda, 960 s Task. Query: 25 s Lambda, 29 s API. | "align the timeout at each layer so that each layer allows the layer below it to finish" (repost.aws, lambda-function-retry-timeout-sdk) | meets (design) | - |
| L2 | Idempotent code | Exporter: lock, content-SHA gate, checkpoint. No Powertools Idempotency. Query: required `x-idempotency-key`. | "Write idempotent code." (lambda best-practices.html) | partly | None. The lock is the idempotency key per source. |
| L3 | Load test for timeout and memory | D4: no load test. Weights are guesses (design §4.2, R4). | "Load test your Lambda Event Function to determine an optimum timeout value." (best-practices.html) | gap (C3) | 1 measured dev batch; record `RAG_INGEST_SCOPE_DONE` calls. |
| L4 | Graceful stop before the timeout | D5 removes D-96. Checkpoint every 200 documents (§5). | `get_remaining_time_in_millis` (python-context.html); Lambda design guide on batch volume (C2). | partly (C2) | Stop at a checkpoint when less than 60 s remain. |
| L5 | Memory sizing | 512 MB fixed, never measured (`python-export-lambda.ts`, `EXPORT_MEMORY_MB`). | "we recommend using the open source AWS Lambda Power Tuning project" (best-practices.html) | partly | Read `Max Memory Used` from the first dev run. |
| L6 | Reserved concurrency | Query: `QUERY_RESERVED_CONCURRENCY`. Exporters: none. | "Reserved concurrency sets the maximum and minimum number of concurrent instances" (lambda-concurrency.html) | gap | `reservedConcurrentExecutions: 1` on each exporter. |
| L7 | Initialize outside the handler | Query: `createProductionApp()` at module load (`entry.ts`). Exporter: boto3 session per call (`handler.py`). | "Initialize SDK clients and database connections outside of the function handler" (best-practices.html) | partly | None. 1 session per 15-min call costs little. |
| L8 | Config in environment, secrets elsewhere | Env vars; allowlists as bundled files (D-121, 4 KB cap); tokens in Secrets Manager. | "Use environment variables to pass operational parameters to your function." (best-practices.html) | meets | - |
| L9 | Structured JSON logs | Query: `JSON.stringify` events. Exporter: `"%s %s"` text with a JSON tail. No `loggingFormat`. | "Use structured JSON logging for better observability." (best-practices.html) | partly | `loggingFormat: JSON` on exporters. `[VERIFY]` the literal metric filters still match. |
| L10 | Powertools | Not used. AGENTS.md rule 11: no new frameworks; exporters are stdlib only. | "Consider using the Logger utility from Powertools" (best-practices.html) | n.a. (owner rule) | - |
| L11 | X-Ray on functions | Query: `Tracing.ACTIVE` when `tracingAndAccessLogs` (on in `retrieval-stack.ts`). Exporters: off. | Production checklist: "X-Ray active tracing" (AWS skill `aws-serverless`, production.md) | partly | `tracing: ACTIVE` on exporters, if trace cost is accepted. |
| L12 | Alarms: errors, throttles, duration | Query: errors, throttles, p95 duration. Exporters: `ExportErrorsAlarm` only. | "Duration P99 > 80% of timeout" (production.md, minimum alarm set) | gap | Exporter `Duration` Maximum alarm at 720 s. |
| L13 | Current runtimes | Python 3.14, Node.js 24. | "Do not use non-documented, non-public APIs"; use supported runtimes (best-practices.html) | meets | - |
| L14 | DLQ on async invocations | Exporter DLQ exists, unused (sync calls). Eval rule: `retryAttempts: 0`, no DLQ (`evaluation-schedule-construct.ts`). | "Use a dead-letter queue mechanism to retain, investigate, and retry failed transactions." (Serverless Lens, failure-management.html) | partly | DLQ on the eval rule target, or accept the loss of 1 eval run. |
| L15 | Log retention | `opsLogGroup`: 1 month on every group. | "Set log retention when creating log groups" (production.md) | meets | - |
| L16 | No recursive loops | 69f (open): ExportAll and IngestAll start each other, counter stops at 12. | "Avoid using recursive invocations" (best-practices.html) | partly (design) | Test the counter, as §10 says. Alarm on started executions per day. |

## EventBridge schedules

| ID | Practice | Our evidence | AWS guidance | Status | Smallest fix |
|---|---|---|---|---|---|
| E1 | Scheduler, not scheduled rules | 2 `Rule`s, `Schedule.cron` at 03:00 and 15:00 UTC (D9). | "Scheduled rules are a legacy feature of EventBridge." "We recommend that you use Scheduler to invoke targets on a schedule." (eb-scheduled-rule-pattern.html) | gap | 2 `aws-scheduler` schedules, flexible window off, same retry, age and DLQ. |
| E2 | Retries, event age, DLQ, DLQ alarm | `retryAttempts: 2`, `maxEventAge` 1 h, `SyncTargetDlq`, `SyncTargetDlqAlarm`. | Scheduler and rules both support "the number of retries, the time for the event to be retained, and the dead letter queue" (introducing-amazon-eventbridge-scheduler blog) | meets | - |
| E3 | Overlapping and duplicate runs | 12 h gap above the 6 h lock. A duplicate start meets the lock and sends 1 conflict email. | "EventBridge Scheduler provides at-least-once event delivery to targets" (same blog) | meets | - |

## DynamoDB lock

| ID | Practice | Our evidence | AWS guidance | Status | Smallest fix |
|---|---|---|---|---|---|
| D1 | Conditional write to acquire | `DynamoSourceLease.acquire`: conditional `PutItem` (free, expired, or own). | "The lock client uses conditional writes to make sure that only one process can acquire a lock at a time." (BestPractices_DistributedLocking.html) | meets | - |
| D2 | Lease with heartbeat | Fixed 6 h lease, no heartbeat. Bound by the 2 machine timeouts (§3.4). | "A heartbeat that the lock holder sends periodically to extend the lease." (same page) | partly | None. The timeout proof replaces the heartbeat. |
| D3 | Release only after the holder ends | v5.2 releases in the catch while a call may run. | Parallel state: cleanup after the Lambda "has finished" (state-parallel.html) | gap (C1) | Reserved concurrency 1 (L6). |
| D4 | The writer re-checks ownership | `exportBatch` reads the lock once, at its start (R8). | The lease "prevents the lock from expiring while the holder is still actively processing" (DistributedLocking.html) | partly | Re-read the lock at each 200-document checkpoint. |
| D5 | Least privilege on the table | `grantSourceLease`: 3 actions, `LeadingKeys` = own `lock#` and `source#`, `Null` guard. | "Use most-restrictive permissions when setting IAM policies." (lambda best-practices.html) | meets | - |
| D6 | Backups of state | PITR on the freshness table in production (D-115). | Production checklist on data protection (production.md) | meets | - |

## SNS alerting

| ID | Practice | Our evidence | AWS guidance | Status | Smallest fix |
|---|---|---|---|---|---|
| N1 | Encryption at rest | `OpsAlerts` topic, no `masterKey` (`ingestion-stack.ts`). | SSE "protects the contents of messages in Amazon SNS topics" (sns-server-side-encryption.html). For alarms "the default alias/aws/sns ... doesn't work" (repost.aws, cloudwatch-configure-alarm-sns). | partly | Customer managed key with a `cloudwatch.amazonaws.com` grant, if the owner wants SSE. |
| N2 | Delivery proven | Email subscription; the runbook P6b drill proves confirmation. | Not an AWS rule; SNS email needs confirmation. | meets | - |
| N3 | No sensitive data in the body | `NotifyFailure-*` publishes `TaskInput.fromJsonPathAt('$')`, the whole state. | "Do not place PII ... in SQS/SNS message bodies; pass a reference ID" (AWS skill `aws-step-functions`, security) | partly | Publish source, error, cause and execution ARN only. |

## Observability

| ID | Practice | Our evidence | AWS guidance | Status | Smallest fix |
|---|---|---|---|---|---|
| O1 | Alarms on failed, timed-out and aborted executions | Built: 3 alarms. Design: 9 new alarms, 28 in total. | "set CloudWatch Alarms on execution failures" (AWS skill `aws-step-functions`) | meets | - |
| O2 | Alarm on silence | `SourceFreshnessAlarm-*` with `TreatMissingData.BREACHING`. | "Use CloudWatch metrics ... and CloudWatch Alarms" (lambda best-practices.html) | meets | - |
| O3 | Custom metrics through EMF | Metric filters on log lines; `PutMetricData` from the state machine for the heartbeat. | "Emit custom metrics asynchronously using Embedded Metric Format (EMF)." (best-practices.html) | partly | None. The heartbeat must come from the state machine, so `PutMetricData` is right there. |
| O4 | Tracing end to end | API and query Lambda traced; state machines and exporters not. | X-Ray integrates with Step Functions (xray-services-stepfunctions.html). | partly | SF16 and L11. |

## API Gateway and the query path (built)

| ID | Practice | Our evidence | AWS guidance | Status | Smallest fix |
|---|---|---|---|---|---|
| A1 | Throttle at the stage and the function | Stage rate and burst; reserved concurrency; daily cost cap. | "Reserved concurrency set to protect downstream" (production.md) | meets | - |
| A2 | Access logs and tracing | `tracingAndAccessLogs: true` in `retrieval-stack.ts`: JSON access logs, X-Ray. | "Create an API Gateway stage with CloudWatch logging, X-Ray tracing" (AWS skill `aws-serverless`, SOP list) | meets | - |
| A3 | Authentication and WAF | No authorizer (ADR-0019), optional `secret-header` (ADR-0020). No WAF. | "Public HTTP endpoints ... should sit behind AWS WAF with throttling, input validation" (AWS skill `aws-serverless`, security) | gap (owner) | Owner-accepted in ADR-0019. Mode `secret-header` narrows it. |
| A4 | HTTP API unless REST features are needed | REST API. Its exclusive features (WAF, usage plans, validation) are not used. | "put API Gateway HTTP API in front of Event Functions by default - up to ~70% lower per-request price" (AWS skill `aws-serverless`) | partly | None now. The saving is small at this volume. |

## Serverless Lens (Well-Architected)

| ID | Practice | Our evidence | AWS guidance | Status | Smallest fix |
|---|---|---|---|---|---|
| W1 | State machines for long transactions | Step Functions owns the sync; Lambdas do 1 batch each. | "Favor state machines for long-running transaction instead of handling them within application code" (rel-foundations.html) | meets | - |
| W2 | Duplicate and unwanted events | Lock, SHA gate, allowlist check in `exportBatch` (D15). | "Design your applications to process multiple identical requests to have the same effect as making a single request." (rel-foundations.html) | partly | C1 and D4. |
| W3 | Failure capture | Target DLQ, per-source email, execution alarms. | "Use a dead-letter queue mechanism to retain, investigate, and retry failed transactions." (failure-management.html) | meets | - |
| W4 | Safe deployments | No aliases (D3). Rollback by redeploy (design §9). | Checklist: "Aliases + weighted shifting (or CodeDeploy canary/linear) with rollback alarms" (production.md) | n.a. (owner) | Batch workflow with no live traffic; the owner rejected aliases. |

## Counts per status

58 practices checked (18 Step Functions, 16 Lambda, 3 EventBridge, 6 DynamoDB, 3 SNS,
4 observability, 4 API Gateway, 4 Serverless Lens).

| Status | Count | IDs |
|---|---|---|
| meets | 27 | SF2, SF5, SF6, SF8, SF9, SF10, SF11, SF14, SF15, SF17, SF18, L1, L8, L13, L15, E2, E3, D1, D5, D6, N2, O1, O2, A1, A2, W1, W3 |
| partly | 20 | SF1, SF4, SF12, SF13, L2, L4, L5, L7, L9, L11, L14, L16, D2, D4, N1, N3, O3, O4, A4, W2 |
| gap | 8 | SF7, SF16, L3, L6, L12, E1, D3, A3 |
| n.a. | 3 | SF3, L10, W4 |

Gaps that are owner decisions: SF7 and D3 (the same decision, C1), L3 (C3) and A3 (ADR-0019).
The other 4 gaps (SF16, L6, L12, E1) have no recorded owner decision.

## Notes on the diagram

The PNG matches v5.2: "Catch, remove the DynamoDB lock, publish to SNS OpsAlerts". It shows the
6 h lock formula and the 120 and 210 min timeouts. It does not show the Task timeouts or the
`Exports` catch. That is fine for a 1-page picture.

## Sources

- Step Functions best practices: https://docs.aws.amazon.com/step-functions/latest/dg/sfn-best-practices.html
- Parallel state: https://docs.aws.amazon.com/step-functions/latest/dg/state-parallel.html
- Map state: https://docs.aws.amazon.com/step-functions/latest/dg/state-map.html
- Redrive: https://docs.aws.amazon.com/step-functions/latest/dg/redrive-executions.html
- Step Functions quotas: https://docs.aws.amazon.com/step-functions/latest/dg/service-quotas.html
- JSONata: https://docs.aws.amazon.com/step-functions/latest/dg/transforming-data.html
- Request Response timeouts: https://docs.aws.amazon.com/step-functions/latest/dg/connect-to-resource.html
- X-Ray and Step Functions: https://docs.aws.amazon.com/xray/latest/devguide/xray-services-stepfunctions.html
- Lambda best practices: https://docs.aws.amazon.com/lambda/latest/dg/best-practices.html
- Lambda concurrency: https://docs.aws.amazon.com/lambda/latest/dg/lambda-concurrency.html
- Lambda Python logging: https://docs.aws.amazon.com/lambda/latest/dg/python-logging.html
- Timeout layers: https://repost.aws/knowledge-center/lambda-function-retry-timeout-sdk
- EventBridge scheduled rules (legacy): https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-scheduled-rule-pattern.html
- EventBridge Scheduler: https://aws.amazon.com/blogs/compute/introducing-amazon-eventbridge-scheduler/
- DynamoDB distributed locking: https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/BestPractices_DistributedLocking.html
- SNS SSE: https://docs.aws.amazon.com/sns/latest/dg/sns-server-side-encryption.html
- Alarms and encrypted topics: https://repost.aws/knowledge-center/cloudwatch-configure-alarm-sns
- Serverless Lens, failure management: https://docs.aws.amazon.com/wellarchitected/latest/serverless-applications-lens/failure-management.html
- Serverless Lens, foundations: https://docs.aws.amazon.com/wellarchitected/latest/serverless-applications-lens/rel-foundations.html
- AWS MCP skills: `aws-serverless` (`references/production.md`), `aws-step-functions` (`references/error-handling.md`).
