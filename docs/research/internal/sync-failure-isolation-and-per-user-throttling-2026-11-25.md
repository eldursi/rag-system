# Sync failure isolation and per-user throttling: AWS best practice (2026-11-25)

> **Classification: CONFIDENTIAL.** This page names controls and open gaps.
> Share it only with the owner and the people who build or deploy this system.

- **Date:** 2026-11-25. **Commit:** `fc1f4bf` on `feat/scale-and-context`.
- **Type:** research and recommendation only. This page changes no code.
- **Rows:** ING-1, ING-2, ING-3, ING-5, ING-7, KB-3 and UI-2 of
  [the scalability review](../scalability-review-2026-11-25.md).
- **Builds on:** [long export patterns](../../archive/research/long-export-patterns-aws-2026-11-19.md) (continue-as-new, Distributed Map
  sizing, redrive, the semaphore lock pattern) and
  [the serverless review](serverless-best-practices-review-2026-11-19.md) (Task timeouts, Lambda service retries).
  This page does not repeat them.
- **Method:** AWS documentation and AWS blogs, read in Chrome on 2026-11-25. Each limit or behaviour cites a URL
  in [Sources](#sources). The code facts cite a file and a symbol.

## Summary

| Problem | Recommendation | Effort | ADR impact |
|---|---|---|---|
| A. 1 batch timeout fails the whole source | Catch the timeout inside each Map iteration and return an incomplete batch result (ING-1). | S | Yes: `sync-machines` fitness test |
| A. 1 slow `GetIngestionJob` holds the lock for 24 h 30 min | Retry transient errors with backoff; send a transient failure back to the poll loop, not to `NotifyHold` (ING-2). | S | No fitness test |
| A. A dead holder keeps the lock for 24 h 30 min | Later, after ING-4: a 1 h lease that each exporter call renews. | M | Yes: `sync-cadence` fitness test |
| B. 1 user takes all 20 query slots | Per-user in-flight cap in the Backstage backend (UI-2); stage and method throttle sized by Little's law (KB-3). WAF only as an optional backstop. | S + S (WAF: M) | ADR amendment for the throttle numbers; new ADR only if WAF is added |

## Problem A: failure isolation in the sync

### A.1 What happens today

1. `ExportBatches-<s>` is an Inline Map with `maxConcurrency: 1` (`infra/constructs/sync-steps.ts`, `exportBranch`).
   Its only Catch goes to `ReleaseLockOnFailure-<s>`, and then the source ends `failed`.
2. `ExportBatch-<s>` retries only `Lambda.TooManyRequestsException` (`EXPORTER_BUSY_RETRY`, `sync-timing.ts`).
3. The exporter Lambda timeout is 900 s. The Task timeout is 960 s (`SYNC_TIMING.exportBatchTaskTimeout`).
   So the Lambda times out first, and the Task reports a Lambda error, not `States.Timeout`.
4. AWS documents that in Inline mode "the failure of any iteration causes the state to fail" [S3].
   So 1 timed-out batch stops all later batches of that source. `summarise` never runs. IngestAll gets
   `{outcome: "failed"}` for that source and does not ingest it (`ingest-all-construct.ts`, `Usable?-<s>`).
5. `GetIngestionJob-<s>` has a 10 s timeout (`SYNC_TIMING.getJobTimeout`) and no Retry. Its Catch sends every
   error except throttling to `NotifyHold-<s>`. That path keeps the lock until the TTL ends: 24 h 30 min
   (`SOURCE_LOCK`, D-134, failure mode D6.2a in `docs/system/failure-modes.md`).

The engine already makes a retry or a continue safe. It saves the Sync State every 200 documents, and a scope
keeps its old cursor until it ends (`ingestion/common/engine.py`, `CHECKPOINT_EVERY_DOCUMENTS`). The SHA gate
writes only changed content (rule 7). So a timed-out batch loses at most 200 documents of work.

### A.2 What AWS recommends

- **Error names.** A Lambda timeout is reported as `Sandbox.Timedout` in newer runtimes, and historically as
  `Lambda.Unknown`. AWS says to match `Lambda.Unknown`, `Sandbox.Timedout` and `States.TaskFailed` [S1].
- **`States.TaskFailed` does not match `States.Timeout`.** A Catch must name `States.Timeout` on its own [S1].
- **Catch, not fail.** "When a state reports an error, Step Functions defaults to failing the entire state
  machine execution." Catchers are the tool to stop that [S1].
- **Tolerated failures exist only in Distributed mode.** `ToleratedFailurePercentage` and
  `ToleratedFailureCount` are Distributed Map fields [S2]. Over the threshold, the Map fails with
  `States.ExceedToleratedFailureThreshold` [S1].
- **Heartbeats need a worker that sends them.** `HeartbeatSeconds` makes sense for activities and callback
  tasks. A worker sends `SendTaskHeartbeat`. A missed heartbeat ends the Task with `States.Timeout` [S4].
  A synchronous `lambda:invoke` sends no heartbeat, so `HeartbeatSeconds` adds nothing here.
- **Retry fields.** `IntervalSeconds`, `MaxAttempts` (default 3), `BackoffRate` (default 2.0),
  `MaxDelaySeconds` and `JitterStrategy` (`FULL` or `NONE`, default `NONE`) [S1].
- **SDK retries.** The AWS SDK standard mode is the default. It retries with backoff and 3 attempts by
  default. AWS says adaptive mode "is not recommended as a general default" [S6]. The machines call Bedrock
  through Step Functions, so the state's Retry, not an SDK client, owns these retries.
- **Leases.** The DynamoDB Lock Client pattern uses a short lease and a heartbeat. The holder renews the lock
  with a conditional `UpdateItem`. A waiter takes the lock only after the lease passes with no renewal [S7].
  Lock heartbeat and TTL "based on the read and write latency" let a system hold locks "only for the amount of
  time you need" [S7].
- **Idempotency.** Powertools for AWS Lambda (Python) stores an in-progress record that expires when the
  Lambda invocation times out, and a completed record that expires after 3,600 s by default [S5].

### A.3 Options for ING-1, and the choice

| Option | Effect | Verdict |
|---|---|---|
| a. Catch the timeout inside each iteration and return `{index, complete: false}` | Later batches still run. `summarise` gives `incomplete`. IngestAll ingests the source without a watermark (D-27). | **Choose.** 1 Pass state per source. No new service. |
| b. Distributed Map with `ToleratedFailureCount` | Child executions and a Map Run per source. A failed item gives an error object, which `summarise` treats as malformed. Over the count, the whole Map fails again. | Reject. More parts, same failure at the limit. |
| c. Retry `Sandbox.Timedout` on `ExportBatch` | The same oversized scopes time out again. It doubles the run time. | Reject. The next run resumes from the checkpoint anyway. |
| d. Powertools idempotency on the exporter | The actions are already idempotent: `acquire` accepts its own owner, `commit` is conditional, and the SHA gate skips unchanged content. | Reject. It adds a dependency (rule: ask first) and solves no open problem. |

**Recommended ASL for `ExportBatch-<s>` (ING-1).** The Retry stays the same. A Catch and a Pass are new.

```json
"ExportBatch-gitlab": {
  "Type": "Task",
  "Resource": "arn:aws:states:::lambda:invoke",
  "TimeoutSeconds": 960,
  "Retry": [
    { "ErrorEquals": ["Lambda.TooManyRequestsException"], "IntervalSeconds": 30, "MaxAttempts": 6,
      "BackoffRate": 2, "MaxDelaySeconds": 300, "JitterStrategy": "NONE" }
  ],
  "Catch": [
    { "ErrorEquals": ["Sandbox.Timedout", "Lambda.Unknown", "States.Timeout"],
      "ResultPath": null, "Next": "BatchTimedOut-gitlab" }
  ],
  "End": true
},
"BatchTimedOut-gitlab": {
  "Type": "Pass",
  "Parameters": { "index.$": "$.index", "complete": false, "quarantined": 0, "stale": 0 },
  "End": true
}
```

Notes on this shape:

1. `ResultPath: null` keeps the iteration input, so `$.index` is still there. The Pass output has the 4
   fields of `batch_result` (`ingestion/common/protocol.py`), so `summarise` accepts it.
2. Do not catch `States.TaskFailed` or `States.ALL` here. `LockLost` must still fail the Map and release
   the lock. A Python error class name reaches Step Functions as its own error name, not as `Lambda.Unknown`
   [VERIFY with 1 simulator test and 1 dev run].
3. `States.Timeout` means the Lambda did not answer in 960 s, so it can still run. The next batch call then
   gets `Lambda.TooManyRequestsException` (reserved concurrency 1). `EXPORTER_BUSY_RETRY` waits up to 1,050 s,
   longer than 1 call. So continuing stays safe (failure mode D2.6).
4. `quarantined: 0` and `stale: 0` under-count the timed-out batch. That is safe: an incomplete export never
   writes a watermark (`watermark_item`, D-27). The quarantine alarm reads the log metric filter, not this count.
5. The worst-case run length does not change. `exportBoundSeconds` already assumes that every batch runs to
   the Lambda timeout.

**What ING-1 does not fix.** A new scope that never fits in 900 s still times out on every run. The checkpoint
saves its progress, so it finishes over several runs. ING-3 (lower `batchBudgetSeconds` or raise
`newScopeCalls`), ING-5 (`path=` on the GitLab tree call) and ING-7 (measured weights, a first-seen scope in
its own batch) reduce how often this happens. Do ING-3 with ING-1: it is 1 number in
`contracts/sync-protocol.contract.json`.

### A.4 ING-2: `GetIngestionJob-<s>`

`GetIngestionJob` only reads, so a retry is safe. Change 3 things:

1. Raise `SYNC_TIMING.getJobTimeout` from 10 s to 30 s, the same as `startJobTimeout`.
2. Add 1 Retry for transient errors.
3. Send a transient failure that outlives the Retry back to `WaitIngestion-<s>`. Keep `NotifyHold-<s>` for
   errors that a retry cannot fix.

```json
"GetIngestionJob-gitlab": {
  "Type": "Task",
  "Resource": "arn:aws:states:::aws-sdk:bedrockagent:getIngestionJob",
  "TimeoutSeconds": 30,
  "Retry": [
    { "ErrorEquals": ["States.Timeout", "BedrockAgent.InternalServerException"],
      "IntervalSeconds": 5, "MaxAttempts": 4, "BackoffRate": 2, "MaxDelaySeconds": 60, "JitterStrategy": "FULL" }
  ],
  "Catch": [
    { "ErrorEquals": ["BedrockAgent.ThrottlingException", "States.Timeout", "BedrockAgent.InternalServerException"],
      "ResultPath": null, "Next": "WaitIngestion-gitlab" },
    { "ErrorEquals": ["States.ALL"], "ResultPath": "$.error", "Next": "NotifyHold-gitlab" }
  ],
  "Next": "IngestionDone?-gitlab"
}
```

- The Retry waits at most 5 + 10 + 20 + 40 = 75 s. Then the loop polls again after 60 s.
- A long Bedrock outage keeps the machine polling until its 24 h timeout. The existing `ExecutionsTimedOut`
  alarm pages. The lock then outlives the machine by 30 min (`lockMargin`), not 24 h 30 min.
- `AccessDeniedException`, `ResourceNotFoundException` and `ValidationException` still go to `NotifyHold`
  (D-134 unchanged). [VERIFY] the full `GetIngestionJob` error list in the Bedrock Agent API reference before
  coding. The `BedrockAgent.` prefix follows the existing `THROTTLED` constant.
- History events: the current bound already counts 60 s polls for 24 h (`historyBound`). Retries add at most
  2 events per retry attempt. Re-check `historyBound` in the same change.

### A.5 Lease TTL: fixed 24 h 30 min now, heartbeat lease later

Today the lease is `SOURCE_LOCK` = the longest machine timeout (24 h) + `lockMargin` (30 min). Its proof is
simple: an expired lock proves the holder stopped. Its cost is a long block after a crash, an abort or a
`NotifyHold`.

The AWS lock pattern [S7] is a short lease that the live holder renews. For this system:

| Item | Value | Why |
|---|---|---|
| Lease | 1 h | Longest gap between 2 renewals: 1 `ExportBatch` Task (960 s) + the full `EXPORTER_BUSY_RETRY` wait (1,050 s) = 2,010 s, plus margin. |
| Who renews | Every exporter action: `acquire`, `exportBatch` at each 200-document checkpoint, `summarise`, and a new `renew` action | `exportBatch` already reads the lock at each checkpoint (`assert_owner`). The renewal is the same conditional write on `leaseOwner = :me`. |
| IngestAll | A `renew` call every 10th poll (about every 10 min) | The machine holds the lock while it waits for Bedrock. |
| Writer | `lease.py` stays the only writer (D-70) | No direct DynamoDB Task in the machines. |

Result: a dead holder frees the source in at most 1 h, not 24 h 30 min. The cost: a protocol change (a new
action in `contracts/sync-protocol.contract.json`), a counter in IngestAll, and a new safety proof.
**Do this only after ING-4.** A real-size run shows whether a 24 h 30 min block happens in practice.
Until then, ING-2 removes the most likely cause.

### A.6 Fitness tests that change

Rule 9: a `*.fitness.test.ts` changes only with an ADR.

| Test | Case | Changes with | ADR needed |
|---|---|---|---|
| `tests/fitness/sync-machines.fitness.test.ts` | "GitLab batch 3 of 48 times out: batches 4 to 48 never start, 1 release, ..." | ING-1. The new expected result: 48 batch calls, no release on failure, outcome `incomplete`, no `ExportAllFailed`. | **Yes** |
| same file | "each iteration is 1 Task; ExportBatch retries only Lambda.TooManyRequestsException" | ING-1. The item processor gets a 2nd state (`BatchTimedOut-<s>`, a Pass). The Retry list stays the same. | **Yes** |
| same file | "every exporter Task has EXPORTER_BUSY_RETRY with no jitter" (`SOURCES.length * 6` Lambda Tasks) | Not by ING-1 (a Pass is not a Task). Changes with the heartbeat lease, if `renew` is a new Task. | Only for A.5 |
| `tests/fitness/sync-cadence.fitness.test.ts` | "SOURCE_LOCK outlives every machine timeout plus 1 exporter call" | A.5 only. The new rule: the lease outlives the longest gap between 2 renewals. | **Yes**, for A.5 |
| `tests/fitness/sync-alarms.fitness.test.ts` | "runs the Confluence ingest after a GitLab failure, then fails the execution (D-98)" | Not by ING-2, if the test fails the job with a non-transient error. [VERIFY] by running it. | No |

ING-2 changes `tests/ingest-all-construct.test.ts` and `tests/sync-timing.test.ts` (a new retrier and a new
timeout). Those are not fitness tests. Record ING-1 and ING-2 as 1 decision-log entry that amends D-134 and the
design 69 note on "1 batch timeout fails the source".

## Problem B: per-user limits on the query API

### B.1 How 1 user takes all 20 slots

1. Each answer holds 1 Lambda slot for about 6 to 25 s. The Lambda timeout is 25 s
   (`query-api-construct.ts`, `queryTimeout`).
2. Little's law: concurrency = requests per second x average duration [S8]. So 20 slots serve at most
   20 / 25 = 0.8 to 20 / 6 = 3.3 questions per second.
3. The Backstage backend is the only intended caller. It forwards every `/query` at once, with no per-user
   limit and no global limit (`frontend/packages/backstage-plugin-rag-backend/src/router.ts`, `forward`).
4. So 1 user with 20 tabs, or a script with the user's Backstage token, sends 20 parallel questions. That is
   20 requests in a few seconds: under the stage throttle of 20 rps and burst 40. All 20 slots fill.
   Every other user then gets a Lambda throttle (failure mode Q2.2), not a clean 429.
5. A closed tab does not abort the upstream fetch. The slot and the Bedrock cost stay spent (UI-2).
6. In mode `none`, anyone with the URL can call the API directly and set any `x-rag-user` value
   (rule 8, D-93: `x-rag-user` is correlation, never trust).

The scarce resource is **slots held at the same time**, not requests per second. A rate limit counts
requests per window. A concurrency limit counts requests in flight. Only the 2nd stops this case.

### B.2 The AWS options, checked

| Option | What AWS says | Fit here |
|---|---|---|
| Stage and method throttle | Token bucket. The burst is "the target maximum number of concurrent request submissions". Throttles are best effort, "targets rather than guaranteed request ceilings" [S9]. Method limits apply before account limits [S9]. | **Use**, sized to the Lambda (B.3). It caps the total, not 1 user. |
| Usage plans and API keys | Per-client limits for "clients that use API keys" [S9]. "Don't use API keys for authentication or authorization"; usage plan limits are not hard limits [S10]. | **Reject.** Behind 1 proxy there is 1 client. 1 key per user means Backstage stores a key per user, and the limit is still best effort. |
| AWS WAF rate-based rule | Windows of 60, 120, 300 or 600 s. Lowest limit: 10 [S11]. Custom keys can be a header [S12]. A request without every key component is not counted [S12]. Not for precise limits; detection can lag "up to several minutes", usually under 30 s [S13]. | **Optional backstop.** It counts requests, not slots, and it reacts late. 20 parallel requests pass before it acts. |
| Lambda reserved concurrency | AWS suggests a reserved limit per function "to control throughput based on different workloads" [S14]. | **Keep 20** (ADR-0007). It is the hard cap on cost and blast radius. |
| Lambda provisioned concurrency | It keeps environments initialised to cut cold starts. It does not limit any caller. | **Reject** for this problem. |
| DynamoDB per-user token bucket in the query Lambda | The check runs inside the slot it should protect. It costs 1 write per question. `x-rag-user` is trusted only in mode `secret-header`. | **Reject** as the main control. Revisit only for a per-user daily quota. |
| Limit in the Backstage backend | The only layer that knows the signed-in user and the requests in flight. | **Use** as the main per-user control (UI-2). |
| Async submit and poll | The REST integration timeout is 29 s by default; Regional APIs can raise it [S15]. AWS shows async (queue) invocation for work that does not need a response at once [S14]. | **Not needed.** Answers end in 25 s. Async adds a queue, a store and polling, but no Bedrock capacity. |

### B.3 Recommended layered design

1. **Backstage backend, per user (UI-2).** In `router.ts`, before `callApi` for `/query`:
    - at most **1** question in flight per user hash (owner decision, 2026-11-25); the 2nd gets 429 with `Retry-After: 5`;
    - a token bucket of **10 questions per minute** per user, burst **5**;
    - a global cap of **18** questions in flight per Backstage instance, so 2 slots stay free for other
      callers (for example the dev harness and the eval runs);
    - abort the upstream fetch when the client closes the connection (`req.on('close')` with an `AbortController`).

    With 1 in flight each, at least 18 users share the 18 slots. An in-memory limiter is per Backstage replica.
    With R replicas, the per-user cap is 1 x R. [VERIFY] the replica count with the Backstage owner. Use the
    Backstage cache service if R > 1.
2. **API Gateway, total (KB-3).** Size the stage and the `POST /query` method by Little's law.
    - Rate = 20 slots / p95 duration. With p95 at 6 s: **3 rps**. [VERIFY] p95 from the
      `QueryFn` Duration metric after real use, then set rate = 20 / p95.
    - Burst = **20**, the slot count. The bucket cannot then admit more than the Lambda can hold.
    - Give `POST /feedback` its own method limit (for example 5 rps, burst 10), so feedback does not use
      question tokens. The excess now gets a clean API Gateway 429 instead of a Lambda throttle.
    - Add the missing 4xx alarm of failure mode Q2.1 in the same change, with its `docs/RUNBOOK.md` row
      (`alarm-names.fitness.test.ts`, D-114).
3. **Lambda (no change).** Reserved concurrency 20 stays the hard cap.
4. **AWS WAF (optional, M).** Add it only if the API stays in mode `none`, or as a backstop for a limiter bug.
    - Mode `secret-header`: 1 rate-based rule, custom key = header `x-rag-user`, window 60 s, limit **20**,
      action Block. Add 1 rule that blocks requests without `x-rag-user`, because the rate rule skips them [S12].
    - Mode `none`: the header can be forged, so key on the source IP instead: window 300 s, limit **100**.
    - Cost from 2027-02-01: $0.01 per hour per protected stage (about $7.30 per month) plus $0.60 per
      1 million requests; rules are free [S16]. Pricing until 2027-01-31 is on the same page, other tab
      [VERIFY before you quote a number].

### B.4 Effort and ADR impact for B

| Change | Effort | Record |
|---|---|---|
| UI-2 Backstage limiter and abort | S | Decision-log entry. Run `pnpm run backstage:check`. |
| KB-3 stage and method throttle | S | ADR-0007 amendment (the throttle numbers and why). No test matches `STAGE_THROTTLE` today; [VERIFY] the "fitness test" note in KB-3. |
| Q2.1 4xx alarm | S | `alarm-names.fitness.test.ts` and a RUNBOOK row (D-114, D-115). |
| WAF web ACL | M | New ADR: it adds a service and a monthly cost, and it touches ADR-0019 and ADR-0020. |

A per-user limit is fairness, not cost logic. It does not conflict with rule 6 (no per-team cost logic).

## Suggested order

1. ING-1 + ING-3, with the 2 `sync-machines` fitness test changes and their ADR note.
2. ING-2.
3. UI-2, then KB-3 with the Q2.1 alarm.
4. After ING-4 (a real-size dev run): decide the heartbeat lease (A.5) and WAF (B.3 step 4).

## Open questions

1. What is the real p95 of `QueryFn` Duration? It sets the stage rate (B.3 step 2).
2. How many Backstage backend replicas run? It sets the real per-user cap (B.3 step 1).
3. Which mode runs in production: `none` or `secret-header`? It decides the WAF key (B.3 step 4).

## Sources

All read in Chrome on 2026-11-25.

- [S1] Handling errors in Step Functions workflows:
  <https://docs.aws.amazon.com/step-functions/latest/dg/concepts-error-handling.html>
- [S2] Map state in Distributed mode (`ToleratedFailurePercentage`, `ToleratedFailureCount`):
  <https://docs.aws.amazon.com/step-functions/latest/dg/state-map-distributed.html>
- [S3] Map state in Inline mode ("the failure of any iteration causes the state to fail"; up to 40 concurrent iterations):
  <https://docs.aws.amazon.com/step-functions/latest/dg/state-map-inline.html>
- [S4] Task workflow state (`TimeoutSeconds`, `HeartbeatSeconds`):
  <https://docs.aws.amazon.com/step-functions/latest/dg/state-task.html>
- [S5] Powertools for AWS Lambda (Python), Idempotency:
  <https://docs.aws.amazon.com/powertools/python/latest/utilities/idempotency/>
- [S6] AWS SDKs and Tools, Retry behavior (standard and adaptive modes):
  <https://docs.aws.amazon.com/sdkref/latest/guide/feature-retry-behavior.html>
- [S7] AWS Database Blog, Building Distributed Locks with the DynamoDB Lock Client:
  <https://aws.amazon.com/blogs/database/building-distributed-locks-with-the-dynamodb-lock-client/>
- [S8] Understanding Lambda function scaling (concurrency formula, reserved and provisioned concurrency):
  <https://docs.aws.amazon.com/lambda/latest/dg/lambda-concurrency.html>
- [S9] Throttle requests to your REST APIs in API Gateway:
  <https://docs.aws.amazon.com/apigateway/latest/developerguide/api-gateway-request-throttling.html>
- [S10] Usage plans and API keys for REST APIs in API Gateway:
  <https://docs.aws.amazon.com/apigateway/latest/developerguide/api-gateway-api-usage-plans.html>
- [S11] AWS WAF, rate-based rule high-level settings:
  <https://docs.aws.amazon.com/waf/latest/developerguide/waf-rule-statement-type-rate-based-high-level-settings.html>
- [S12] AWS WAF, aggregating rate-based rules:
  <https://docs.aws.amazon.com/waf/latest/developerguide/waf-rule-statement-type-rate-based-aggregation-options.html>
- [S13] AWS WAF, rate-based rule caveats:
  <https://docs.aws.amazon.com/waf/latest/developerguide/waf-rule-statement-type-rate-based-caveats.html>
- [S14] AWS Architecture Blog, Rate Limiting Strategies for Serverless Applications:
  <https://aws.amazon.com/blogs/architecture/rate-limiting-strategies-for-serverless-applications/>
- [S15] Quotas for configuring and running a REST API in API Gateway (integration timeout):
  <https://docs.aws.amazon.com/apigateway/latest/developerguide/api-gateway-execution-service-limits-table.html>
- [S16] AWS WAF pricing: <https://aws.amazon.com/waf/pricing/>
- Also checked: [Step Functions best practices](https://docs.aws.amazon.com/step-functions/latest/dg/sfn-best-practices.html)
  (timeouts, Lambda service exceptions) and
  [Use AWS WAF to protect your REST APIs](https://docs.aws.amazon.com/apigateway/latest/developerguide/apigateway-control-access-aws-waf.html)
  (WAF on a REST API stage). The Builders' Library page "Fairness in multi-tenant systems" redirected to a
  sign-in page, so this page does not cite it.
