# ADR-0007 - Cost control: a daily question cap, a kill switch and a monthly budget

- **Status:** accepted. Builds on ADR-0005 (org-wide only). Rewritten 2026-11-27 to state the current rule.

## Rule today

3 independent layers. There is no per-call cost reserve.

**Layer 1: the daily question cap (real time, exact).** `DynamoCostGuard.authorizeAnswer()`
(`src/implementations/dynamo/dynamo-cost-guard.ts`) runs before every fresh guarded answer run. It makes 2 calls, with
no transaction:

1. A strongly consistent `GetItem` on the Spend stop item (`pk = 'spend-stop'`). No cache. If `engaged` is
   present and not exactly `false`, the guard blocks with `cost/spend-stop` and does not touch the counter.
2. 1 conditional `UpdateItem` on today's counter (UTC day): `ADD count 1`, condition
   `attribute_not_exists(count) OR count < cap`. A failed condition blocks with `cost/over-cap`. The counter item
   expires after 2 days (`ttl`).

`statusForError` (`src/modules/serving/handler.ts`) maps both causes to 429.

- **Every attempt counts.** A retry with the same client request key and the same question uses a new unit.
  Request keys only link audit records. A unit limits admitted runs, not dollars.
- **The cap value.** Context `dailyCap`, else env `DAILY_CAP`, else `DEFAULT_DAILY_CAP` = 40 (`contracts/query-settings.ts`).
  Only dev uses the default. Production must set `dailyCap` in `deployment/production.json` (125 today);
  `parseDeploymentConfig` refuses a production config without it.
- **Retries.** The counter update makes 1 SDK attempt. The code retries it only on a throttling error, with full
  jitter, at most 2 times. A 500 or a timeout is not retried, because the write may have happened. The
  Spend stop read uses a separate client with 3 SDK attempts (`makeDynamoReadClient`).
- **Accepted gap.** The state can change between the read and the update: 1 round trip, a few milliseconds. In
  that gap at most 1 question per running Lambda passes.

**Layer 2: the Spend stop.** A DynamoDB item (`pk=spend-stop`) in SystemStateTable, not an SSM parameter (amended 2026-12-02, ADR-0024; it was the cost table). An operator sets
`engaged`, or the Budget watcher Lambda sets it (layer 3). Answers stop on the next request.

**Layer 3: AWS Budgets (late, authoritative money backstop).** `infra/constructs/cost-control-construct.ts`.
Both budgets filter on the project cost tag (ADR-0018).

- **Monthly budget** (context `monthlyBudgetUsd`, default `DEFAULT_MONTHLY_BUDGET_USD` = 84 USD; production 263).
  ACTUAL above 100 % goes to the Budget watcher topic and trips the Spend stop. ACTUAL above 50 % and 80 %, and
  FORECASTED above 100 %, go to the OpsAlerts topic. The default is a month at the default cap: 40 x 30 x 0.07 = 84.
- **Daily budget** (context `dailyBudgetUsd`, default 20 USD). ACTUAL above 100 % alerts OpsAlerts only.
- **Cost Anomaly Detection.** 1 subscription, `IMMEDIATE`, total impact of 10 USD or more, to OpsAlerts. Alert only.
- A Budgets notification has 1 SNS subscriber. So the ops team learns of a trip from the `SpendStopSet` alarm.
- After a monthly trip, an operator resets the Spend stop by hand. Budgets does not re-arm it in the same month:
  "Actual alerts are only sent out once per budget, per budget period" (AWS docs:
  [Best practices for AWS Budgets](https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-best-practices.html),
  read 2026-12-03). Until the month ends, only the cap and the alerts protect spend.

## Why

- A count cap gives a hard stop in real time with the simplest code. The cost of 1 answer varies little.
- Budgets data updates "up to three times a day", so a budget trips late. It is a backstop, not the limit.
- Concurrent conditional `UpdateItem` calls on 1 item apply in order, so the cap stays exact. A `TransactWrite`
  on the same 2 items made concurrent requests cancel each other (`TransactionConflict`).

## Rejected

- A per-call reserve-then-reconcile of cost.
- A Budget action that attaches a deny policy: it can act a day late and has no clean reset.
- A 5 to 10 s Spend stop cache: a manual engage would not stop answers at once.
- A Spend stop flag on the counter item: the counter key changes each UTC day.

## Tests

`src/implementations/dynamo/dynamo-cost-guard.test.ts`, `src/implementations/aws-client-retry-policy.test.ts`,
`tests/architecture/query-api-iam.architecture.test.ts` (no `dynamodb:TransactWriteItems` grant) and
`tests/architecture/cost-controls.architecture.test.ts` (the default cap 40, the default budget 84 and the tag filter).

## History

- First version: a count cap (about 2,000 a day), an SSM kill switch and a daily budget that trips it.
- 2026-06-22: the kill switch moved to a DynamoDB item, checked in 1 `TransactWrite` with the counter.
- 2026-09-22: every fresh attempt uses a new unit. Implemented and tested 2026-09-25.
- 2026-11-18: the monthly budget became the automatic stop; the daily budget and the anomaly monitor only alert (D-84).
- 2026-11-25: a strong kill-switch read and 1 conditional update replaced the transaction (D-138).
- 2026-11-26: the default cap is 40 (D-177) and the default monthly budget is 84 USD (D-178).
- 2026-11-27: the port call `authorizeAgenticCall()` was renamed `authorizeAnswer()` (D-191).
