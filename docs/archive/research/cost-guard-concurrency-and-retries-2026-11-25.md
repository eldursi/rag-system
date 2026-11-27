# Cost guard: concurrency, the kill-switch read and SDK retries (2026-11-25)

> **Closed: D-138. The cost guard does 1 strong kill-switch read, then 1 conditional counter update.** This page is an archived record.

**Can I do a strong read?** Yes. A strongly consistent `GetItem` on the kill-switch item, then 1 conditional
`UpdateItem` on the day counter, is safe and follows AWS guidance. It removes every transaction conflict. It costs
1 extra round trip (single-digit ms inside DynamoDB) and 1 read request unit per question.

Scope: review rows KB-5 and KB-6 in [the scalability review](../../research/scalability-review-2026-11-25.md). Code read:
`src/adapters/dynamo/dynamo-cost-guard.ts`, `src/adapters/aws-client-config.ts`, `src/compose.ts`,
`src/adapters/{dynamo,bedrock,cloudwatch}/client.ts`, ADR-0007.

Labels: **CONFIRMED** means an AWS page says it (quoted or closely paraphrased, source in brackets).
**Inference** means my reasoning from confirmed facts and the code. `[VERIFY]` means not proven here.

## Recommendation

1. Replace the 2-item `TransactWriteItems` with 2 calls:
   1. `GetItem` on `pk=killswitch` with `ConsistentRead: true`. If `engaged = true`, block with cause `kill-switch`.
      Do not touch the counter.
   2. `UpdateItem` on `count#<day>`: `ADD #c :one SET #ttl = :ttl`, condition `attribute_not_exists(#c) OR #c < :cap`.
      `ConditionalCheckFailedException` means cause `cap`.
2. Use the strong read, not a 5-10 s cache. It keeps ADR-0007's words "agentic calls stop at once". The extra cost is
   about 0.5 read request unit and a few ms per question.
3. Delete the `MAX_TRANSACTION_ATTEMPTS` loop. Without transactions, `TransactionConflict` cannot occur on these items.
4. Retries:
   - The kill-switch `GetItem` is a read. Give it 2-3 SDK attempts (standard mode).
   - The counter `UpdateItem` is not idempotent. Keep 1 SDK attempt, as the ADR-0007 amendment requires. In app code,
     retry only on a throttling error (`ThrottlingException`, `ProvisionedThroughputExceededException`), with full
     jitter, at most 2 retries. Fail closed (`cost/backend-unavailable`) on a 500 or a timeout.
5. Fix the KB-6 list before you amend ADR-0007 (see topic 5). The judge is a model call. `PutLogEvents` already retries.
6. Keep reserved concurrency 0 as a documented manual "big red button" in `docs/RUNBOOK.md`. Do not make it the
   primary kill-switch: the next CDK deploy resets it to 20.

Trade-offs of this recommendation:

| Property | Today (transaction) | Strong read + UpdateItem | 5-10 s cache + UpdateItem |
|---|---|---|---|
| Conflicts at 18 concurrent | Yes, most overlap | None | None |
| Kill-switch staleness | 0 (same transaction) | 0 at read time; ~ms gap to the update | Up to the cache TTL, per Lambda container |
| DynamoDB calls per question | 1 (2 items, 2x capacity) | 2 | 1 (plus 1 read per TTL per container) |
| Write units per question | 2 underlying operations per item (prepare + commit), also when cancelled (CONFIRMED, topic 1) | 1 | 1 |
| Read units per question | 0 | 1 strong read | ~0 |
| Added latency | Retry loop on conflict | 1 round trip | ~0 |
| Code size | Largest (cancellation mapping) | Small | Small plus a cache and its tests |

## 1. When `TransactWriteItems` raises `TransactionConflict`

CONFIRMED [Transactions]. A transaction conflict "can occur during concurrent item-level requests on an item within a
transaction". The listed scenarios:

- A `PutItem`, `UpdateItem` or `DeleteItem` on an item conflicts with an ongoing `TransactWriteItems` that includes the
  same item. That single-item request fails with `TransactionConflictException`.
- "An item within a `TransactWriteItems` request is part of another ongoing `TransactWriteItems` request."
- An item in a `TransactGetItems` is part of an ongoing `TransactWriteItems`, `BatchWriteItem`, `PutItem`,
  `UpdateItem` or `DeleteItem`.

CONFIRMED [Transactions]. A rejected transaction fails with `TransactionCanceledException`. Its `CancellationReasons`
follow the `TransactItems` order. "If that request fails, AWS SDKs do not retry the request." The
`TransactionConflict` CloudWatch metric counts each failed item-level request.

CONFIRMED [Transactions]. A plain `GetItem` does not cause a conflict: "If an ongoing `TransactWriteItems` or
`TransactGetItems` operation conflicts with a concurrent `GetItem` request, both operations can succeed."

CONFIRMED [Transactions], capacity. "DynamoDB performs two underlying reads or writes of every item in the
transaction: one to prepare the transaction and one to commit the transaction." A cancelled transaction "still consumes
the underlying read or write capacity".

CONFIRMED [Transactions], best practices for hot items:

- "Don't group operations together in a transaction if it's not necessary. ... Simpler transactions improve
  throughput and are more likely to succeed."
- "Multiple transactions updating the same items simultaneously can cause conflicts that cancel the transactions."
- "If a set of attributes is often updated across multiple items as part of a single transaction, consider grouping
  the attributes into a single item to reduce the scope of the transaction."

Inference for this code. Every admission puts the same 2 items (`killswitch` and `count#<day>`) in a transaction.
The `ConditionCheck` on `killswitch` is read-only, but the item is still "part of another ongoing" transaction. So 2
admissions that overlap in time conflict on both items. With up to 18 simultaneous arrivals, most overlap. The guard
retries at once with no backoff, so the retries collide again. After 3 attempts it returns 502. This matches the KB-5
risk. The burst size at which this starts is `[VERIFY]` (KB-2 load test, metric `TransactionConflict`).

## 2. Does a single conditional `UpdateItem` with `ADD` conflict or serialize?

CONFIRMED [Working with items, atomic counters]. An `UpdateItem` counter increments "without interfering with other write
requests. (All write requests are applied in the order in which they were received.)" CONFIRMED [Working with items,
conditional writes]: "Conditional writes check their conditions against the most recently updated version of the item."

CONFIRMED [UpdateItem API]. `TransactionConflictException` on `UpdateItem` means: "Operation was rejected because there
is an ongoing transaction for the item."

Inference. When no transaction touches the counter item, concurrent conditional `UpdateItem` calls serialize. They do not
conflict. Each one sees the latest count, so the cap is exact: with 18 racers and 2 slots left, 2 succeed and 16 get
`ConditionalCheckFailedException`. That is the same outcome the current test "maps concurrent counter contention to one
allowance and one cap block" pins.

CONFIRMED [Partition key design]. "Every partition in a DynamoDB table is designed to deliver a maximum capacity of 3,000
read units per second and 1,000 write units per second." 1 write unit is 1 write per second for an item up to 1 KB.

Inference. The counter item is under 1 KB (`pk`, `count`, `ttl`). 18 concurrent updates in 1 second use about 18 write
units, under 2% of the 1,000 limit. 18 strong reads use about 18 of 3,000 read units. Reserved concurrency 20 caps the
rate well below either limit. The cost table is on-demand (`BillingMode.PAY_PER_REQUEST`, `infra/retrieval-stack.ts`).
A hot-key limit is not a risk at this scale.

CONFIRMED [Working with items]. A failed condition still consumes write capacity (minimum 1).

## 3. Strongly consistent reads

Semantics, CONFIRMED [Read consistency]. With `ConsistentRead` true, "DynamoDB returns a response with the most up-to-date
data, reflecting the updates from all prior write operations that were successful." Strong reads work on tables and
LSIs, not on GSIs or streams. The kill-switch is a base-table item, so this applies.

Eventual reads, CONFIRMED [Read consistency]. A response "might not reflect the results of a recently completed write
operation. If you repeat your read request after a short time, the response should eventually return the more recent
item." AWS gives no number for "a short time". A typical value under 1 s is `[VERIFY]`.

Cost, CONFIRMED [Read consistency] [GetItem API]. "Eventually consistent reads are half the cost of strongly consistent
reads." The `GetItem` example shows 1 unit with `ConsistentRead` true and 0.5 without.

Latency, CONFIRMED [GetItem API]. "a strongly consistent read might take more time than an eventually consistent read".
CONFIRMED [Troubleshooting latency]: eventual reads "can come from multiple availability zones, allowing selection of an
availability zone co-located to the requester". Single-item operations have "single-digit millisecond" average service
latency. Inference: the strong read adds 1 round trip, a few ms plus network, to a request that takes seconds.

Availability. The DynamoDB 5xx Knowledge Center article says strong reads are more likely to fail with HTTP 500 during a
network delay or outage `[VERIFY]` (the page returned 403 to the fetch tool; seen only in a search summary). CONFIRMED
[Error handling]: `InternalServerError` is "OK to retry", and "Any failed requests can be retried immediately".
Inference: give the kill-switch read 2-3 SDK attempts, so a rare 500 does not become a 502.

Conflicts with transactions, CONFIRMED [Transactions]. `GetItem` is serializable with `TransactWriteItems`. A concurrent
`GetItem` and transaction "can both succeed". `TransactionInProgressException` belongs to transactions that reuse a
`ClientRequestToken`, not to `GetItem`. In the new design no transaction touches either item, so the question does not
arise. The circuit breaker writes the switch with a plain `PutItem` (`infra/lambdas/circuit-breaker/index.ts`).

### Staleness window of each kill-switch option

| Option | Staleness window | Source |
|---|---|---|
| Strong `GetItem` | 0 at read time. Then the read-to-update gap, about 1 round trip (ms). | CONFIRMED semantics; gap is inference |
| Eventual `GetItem` | "a short time" after the write; no number given | CONFIRMED wording; size `[VERIFY]` |
| In-Lambda cache, TTL T | Up to T per warm container, plus the eventual-read window if the refresh is eventual | Inference |

### Is the time-of-check-to-time-of-use (TOCTOU) gap acceptable?

TOCTOU: the state can change between the check and the action.

Inference. Yes, for this switch:

1. The gap is 1 round trip. In it, at most 1 question per running Lambda can pass: 20 at most, at reserved concurrency 20.
2. The current transaction does not stop those either. A question admitted 1 ms before the switch flips still runs its
   full paid `RetrieveAndGenerate`. The transaction is atomic only at the admission instant. So the strong read loses
   about 1 round trip of protection, not more.
3. Every admitted question still increments the counter. The daily cap stays exact, because the cap check and the
   increment are 1 atomic `UpdateItem`.
4. Layer 3 (Budgets) engages the switch hours after the spend (ADR-0007: "Actual spend is reported late"). A ms gap is
   irrelevant next to that.
5. A 5-10 s cache is also acceptable for cost, but it breaks "stop at once" for a manual engage (abuse, data leak).
   At about 3 questions/s (KB-3), a 10 s cache lets about 30 more questions start, across up to 20 containers with
   different refresh times.

ADR-0007's 2026-06-22 update chose the transaction to close this TOCTOU gap. Its argument holds for an SSM read (no
strong-read option, extra service). For a strong DynamoDB read the gap is about 1 round trip. The ADR amendment must
record this trade.

## 4. Alternatives

**A. Kill-switch flag on the counter item.** One `UpdateItem` with condition
`(attribute_not_exists(#c) OR #c < :cap) AND (attribute_not_exists(#k) OR #k = :false)`.

- CONFIRMED basis [Transactions]: AWS suggests "grouping the attributes into a single item". A condition expression sees
  only the item it writes [UpdateItem API: `ConditionExpression` applies to the updated item]. So both flags must be on
  1 item.
- Problem (inference): the counter key changes each UTC day. A switch set on `count#2026-11-25` does not exist on
  `count#2026-11-26`. The switch would silently reset at midnight UTC. Fixes: write the flag to today and tomorrow
  (still breaks after 2 days), or use 1 fixed counter item with a `day` attribute and a 2-step reset on day change. Both
  add logic to the breaker and the guard, and a manual engage needs the same writes.
- Verdict: possible, but more code than the strong read for no practical gain.

**B. 1 condition across 2 items without a transaction.** Not possible. Only `TransactWriteItems` checks a condition on
another item (`ConditionCheck`) [Transactions].

**C. Keep the transaction, add jittered backoff.** Backoff spreads retries [Builders' Library], but the 2 hot items stay in
every transaction. AWS advises against needless grouping [Transactions]. Each attempt costs 2 writes per item, including
cancelled ones. Inference: it reduces 502s but keeps the cause.

**D. Lambda reserved concurrency 0.** CONFIRMED [Lambda reserved concurrency]: "To intentionally throttle an Event
Function, set its reserved concurrency to 0. This stops your Event Function from processing any events until you remove
the limit."

- Pros: no data-path code; works when DynamoDB is down; free.
- Cons (inference): it also stops non-paid paths (exact lookup, feedback). CDK sets `reservedConcurrentExecutions: 20`
  (`infra/constructs/query-api-construct.ts`), so the next deploy silently lifts the stop. The breaker would need
  `lambda:PutFunctionConcurrency`. The client sees a throttle error, not the typed `cost/kill-switch` 429. The exact
  status API Gateway returns for a throttled Lambda proxy is `[VERIFY]`.
- Verdict: good as a manual last resort in the runbook. Not the primary switch.

**E. API Gateway stage throttle 0.** Same deploy-reset problem: CDK sets `throttlingRateLimit` and
`throttlingBurstLimit`. Same verdict as D.

## 5. Retry best practice and the KB-6 list

CONFIRMED [Builders' Library]:

- "Retries are 'selfish.'" "When failures are caused by overload, retries that increase load can make matters
  significantly worse."
- "our best practice is to retry at a single point in the stack."
- Use exponential backoff; "Jitter adds some amount of randomness to the backoff to spread the retries around in time."
- "limit the number of times that the client retries"; use a local token bucket.
- "APIs with side effects aren't safe to retry unless they provide idempotency."

CONFIRMED [Error handling]: with concurrent clients, "jitter can help your requests succeed faster".

CONFIRMED [SDK retry behavior]:

- Standard mode is the default and "Default for all workloads". It uses "exponential backoff with full jitter":
  `delay = random(0,1) × min(20 s, base × 2^retry)`. It has a retry quota of 500 tokens.
- Adaptive mode adds a client-side rate limiter that "can delay or block the initial request". It is for a client
  that "targets a single resource". "Adaptive mode is not recommended as a general default." Inference: do not use it
  here; the DynamoDB client serves the cost guard, the freshness gate and the exact lookup.
- Explicit client configuration in code wins over env vars and config files.
- Throttling errors retried include `ThrottlingException`, `ProvisionedThroughputExceededException` and
  `TransactionInProgressException`. `TransactionConflictException` is not in the list. Inference: the SDK does not
  retry it.
- The updated retry behavior needs opt-in `AWS_NEW_RETRIES_2026=true`. Under it, DynamoDB clients default to 4
  attempts and a 25 ms base delay. A search summary of the AWS announcement says JS v3 support starts at 3.1166.0
  `[VERIFY]`. The repo uses `@aws-sdk/client-dynamodb` 3.1170.0. This repo sets `maxAttempts` in code, so the opt-in
  does not change the attempt count.

CONFIRMED [Working with items]: "With an atomic counter, the updates are not idempotent"; a retry can overcount. CONFIRMED [Error
handling]: after a 500 on `UpdateItem`, "the operation may have succeeded or failed".

### Which calls are safe to retry

| Call | Spend per call | Safe to retry? | Today | Proposed |
|---|---|---|---|---|
| Kill-switch `GetItem` (new) | 1 read unit | Yes, a read | n/a | 2-3 SDK attempts |
| Counter `UpdateItem` | 1 write unit | Only on throttling (request rejected). Not on 500/timeout. | 1 attempt | 1 SDK attempt; app retry on throttling, full jitter, max 2 |
| Freshness `BatchGetItem` | Read units | Yes, a read | 1 attempt | 2-3 SDK attempts. SDK retries do not cover `UnprocessedKeys`; the gate already checks them. |
| `ApplyGuardrail` (grounding) | $0.10 per 1,000 text units (contextual grounding) [Bedrock pricing] | Yes on throttling. A retry after a timeout can bill twice `[VERIFY]`. | 1 attempt | 2-3 SDK attempts |
| Answerability judge (`Converse`) | **Model tokens** | Yes on throttling if a throttled call bills no tokens `[VERIFY]`. A timeout retry can bill twice. | 1 attempt | Owner decision |
| `PutLogEvents` (audit) | Log ingestion | Yes; a retry can duplicate a line `[VERIFY]` | **Already SDK default** (`src/adapters/cloudwatch/client.ts` sets no `maxAttempts`) | No change |
| `RetrieveAndGenerate` | Model tokens + retrieval | No: not idempotent, paid | 1 attempt | Keep 1 |
| `Rerank` (eu-central-1, Converse adapter only) | Per query | Not in KB-6 | 1 attempt | Keep 1 unless decided |

Is the KB-6 list right? Partly:

1. **The judge is model spend.** `BedrockAnswerability` sends a `ConverseCommand` (`src/adapters/bedrock/bedrock-answerability.ts`).
   KB-6 says "calls that add no model spend". Either drop the judge or reword the row to "small, bounded spend".
2. **`PutLogEvents` already retries.** No change is needed. Only the docs must say so.
3. **`ApplyGuardrail` is not free.** It bills per text unit, but it is not model inference. Keeping it in the list is
   reasonable.
4. **Client sharing blocks a per-call setting.** `compose.ts` passes 1 `docClient` to the cost guard and the freshness
   gate. The grounding check and the judge each get their own `makeBedrockRuntimeClient()` instance. Inference: the
   change needs separate factories, for example `makeDynamoReadClient()` with 3 attempts. `maxAttempts` is a client
   setting in SDK v3.
5. **Deadline.** Every client is wrapped by `deadlineAwareClient`. Retries must fit inside the request deadline.
   Standard-mode throttling backoff averages about 1.5 s over 2 retries [SDK retry behavior]. That is significant next
   to the deadline `[VERIFY]` against `src/adapters/request-deadline.ts`.

## 6. Tests and ADR impact

These tests pin the current behaviour. A KB-5 or KB-6 change must update them.

| File | What it pins |
|---|---|
| `src/adapters/dynamo/dynamo-cost-guard.test.ts` | The transaction shape; 2 tests on `TransactionConflict` retry (3 attempts, then `cost/backend-unavailable`); concurrent contention mapping |
| `src/adapters/aws-client-retry-policy.test.ts` | `maxAttempts() === 1` for the DynamoDB document client, the agent-runtime client and the runtime client |
| `tests/fitness/query-api-iam.fitness.test.ts` | The template contains `dynamodb:TransactWriteItems` (would need `GetItem`/`UpdateItem` instead; `grantReadWriteData` already covers them) |
| `tests/circuit-breaker.test.ts` | The breaker writes `pk=killswitch, engaged=true`, "what DynamoCostGuard reads". Still valid with a strong read. |
| `tests/fitness/cost-controls.fitness.test.ts` | Breaker engage rules and alerts. Not affected. |
| `src/modules/router/router.test.ts`, `src/modules/serving/handler.test.ts` | Every fresh run consumes 1 count (ADR-0007 amendment). Not affected. |

Code and config that name the current design: `infra/constructs/query-api-construct.ts:368-372` (the
`TransactWriteItems` grant and its comment), `src/adapters/aws-client-config.ts` (`MAX_ATTEMPTS_PER_APPLICATION_EXECUTION`),
`src/adapters/{dynamo,bedrock}/client.ts`.

ADR impact:

- ADR-0007 needs an amendment. It replaces the 2026-06-22 update ("checks the item with a `ConditionCheck` inside the
  same atomic `TransactWrite`"). It records the read-to-update gap and why it is acceptable (topic 3).
- The 2026-09-22 amendment forbids SDK retries that "silently retry an uncertain admission write". The proposal keeps
  this for the counter. Retries on reads and on throttling only are a new, explicit rule in the amendment.
- `docs/system/architecture.md` and `docs/system/functional-requirements.md` mention `TransactWriteItems`; update them.
- AGENTS.md rule 6 says the cap "lives in `src/adapters/dynamo/dynamo-cost-guard.ts` (1 `TransactWriteItems`)". Update it.

Unrelated: the repo has iCloud duplicate files such as `src/adapters/aws-client-config 2.ts` and
`infra/constructs/python-export-lambda 2.ts`. Grep results include them.

## Sources

| Key | URL | Date shown |
|---|---|---|
| Transactions | https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/transaction-apis.html | No date shown; read 2026-11-25 |
| Read consistency | https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/HowItWorks.ReadConsistency.html | No date shown; read 2026-11-25 |
| Working with items | https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/WorkingWithItems.html | No date shown; read 2026-11-25 |
| Partition key design | https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/bp-partition-key-design.html | No date shown; read 2026-11-25 |
| Error handling | https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/Programming.Errors.html | No date shown; read 2026-11-25 |
| Troubleshooting latency | https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/TroubleshootingLatency.html | No date shown; read 2026-11-25 |
| GetItem API | https://docs.aws.amazon.com/amazondynamodb/latest/APIReference/API_GetItem.html | No date shown; read 2026-11-25 |
| UpdateItem API | https://docs.aws.amazon.com/amazondynamodb/latest/APIReference/API_UpdateItem.html | No date shown; read 2026-11-25 |
| DynamoDB 5xx (Knowledge Center) | https://repost.aws/knowledge-center/dynamodb-http-5xx-errors | Fetch returned 403; content from a search summary `[VERIFY]` |
| Builders' Library | https://builder.aws.com/content/3EumjoZascWd1oZiEgL8ORlv3qE/timeouts-retries-and-backoff-with-jitter (moved from aws.amazon.com/builders-library/timeouts-retries-and-backoff-with-jitter/) | Published 2019-12-05 |
| Backoff and jitter blog | https://aws.amazon.com/blogs/architecture/exponential-backoff-and-jitter/ | Body not readable by the fetch tool; 2015 date `[VERIFY]` |
| SDK retry behavior | https://docs.aws.amazon.com/sdkref/latest/guide/feature-retry-behavior.html | No date shown; read 2026-11-25 |
| SDK retry announcement | https://aws.amazon.com/blogs/developer/announcing-updated-retry-behavior-for-aws-sdks-and-tools/ | Body not readable by the fetch tool `[VERIFY]` |
| JS v3 retry strategy (`@smithy/util-retry`) | https://www.npmjs.com/package/@smithy/util-retry | Package page; seen in search only |
| Lambda reserved concurrency | https://docs.aws.amazon.com/lambda/latest/dg/configuration-concurrency.html | No date shown; read 2026-11-25 |
| Bedrock pricing | https://aws.amazon.com/bedrock/pricing/ | No date shown; read 2026-11-25 |

## Follow-up after the build (2026-11-25, D-138)

The build (KB-5, KB-6) checked some `[VERIFY]` items above. The text above stays as written; this section records what changed.

- **CONFIRMED.** The DynamoDB throttling error names, the rule that a 500 on a write "may have succeeded or failed", and the example backoff. Source: https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/Programming.Errors.html (read 2026-11-25). The counter update retries only the throttling names, never a 500 or a timeout.
- **Still no number** for "a short time" on an eventual read. "Typically within a second" appears only for global-table replication: https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/HowItWorks.ReadConsistency.html. The kill switch now uses a strongly consistent read, so this no longer matters.
- **Deadline (from the code).** The Lambda timeout is 25 s and the request deadline is the remaining time minus 4 s. The worst-case backoff is about 3 s on the read client and 150 ms on the counter update.
- **SDK default (from installed code, not docs).** `@smithy/core` 3.41.0 turns on the 2026 retry behaviour, and `@aws-sdk/client-dynamodb` 3.1170.0 defaults to 4 attempts with a 25 ms base delay. The explicit `maxAttempts` in `src/adapters/aws-client-config.ts` overrides it.
- **No longer relevant.** Double billing on an `ApplyGuardrail` or `Converse` retry: the owner declined those retries (grill Q7).
- **Still `[VERIFY]`.** The burst size at which conflicts start (KB-2 load test), the DynamoDB 5xx Knowledge Center page, the status API Gateway returns for a throttled Lambda proxy, and the dates of the backoff blog and the retry announcement.
