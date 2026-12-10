# ADR-0007 - Cost control: a daily question cap, a kill switch and a monthly budget

- **Status:** accepted
- **Date:** 2026-12-02
- **Decision:** Cost is controlled by 3 independent layers: an exact daily question cap, a Spend stop item that blocks all answers, and AWS Budgets that trip the Spend stop; there is no per-call cost reserve.
- **Decided by:** owner

## Context

The cost cap is org-wide only (ADR-0005). The system must stop answering when spend gets too high, and the
stop must work in real time.

The cost of 1 answer varies little, so a count of admitted questions is a close proxy for dollars. AWS Budgets
measures money directly, but its data updates "up to three times a day", so a budget trips late. A cap that
relies only on Budgets can overspend by up to a day. A cap that reserves and reconciles the cost of each call
needs much more code for little extra accuracy.

The cost of a wrong design is money spent past the limit, or answers that stop for the wrong reason. Concurrent
requests make the count hard to keep exact: a `TransactWrite` on the counter and the Spend stop made concurrent
requests cancel each other (`TransactionConflict`).

## Decision

3 independent layers control cost. There is no per-call cost reserve.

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

**Layer 2: the Spend stop.** The Spend stop is a switch that blocks every answer. It is a DynamoDB item
(`pk=spend-stop`) in SystemStateTable (ADR-0024), not an SSM parameter. An operator sets `engaged`, or the Budget
watcher Lambda sets it (layer 3). Answers stop on the next request.

**Layer 3: AWS Budgets (late, authoritative money backstop).** `infra/constructs/cost-control-construct.ts`.
Both budgets filter on the project cost tag (ADR-0018).

- **Monthly budget** (context `monthlyBudgetUsd`, default `DEFAULT_MONTHLY_BUDGET_USD` = 84 USD; production 263).
  ACTUAL above 100 % goes to the Budget watcher topic and trips the Spend stop. The Budget watcher is the Lambda
  that subscribes to that topic and sets `engaged`. ACTUAL above 50 % and 80 %, and FORECASTED above 100 %, go to
  the OpsAlerts topic. The default is a month at the default cap: 40 x 30 x 0.07 = 84.
- **Daily budget** (context `dailyBudgetUsd`, default 20 USD). ACTUAL above 100 % alerts OpsAlerts only.
- **Cost Anomaly Detection.** 1 subscription, `IMMEDIATE`, total impact of 10 USD or more, to OpsAlerts. Alert only.
- A Budgets notification has 1 SNS subscriber. So the ops team learns of a trip from the `SpendStopSet` alarm.
- After a monthly trip, an operator resets the Spend stop by hand. Budgets does not re-arm it in the same month:
  "Actual alerts are only sent out once per budget, per budget period" (AWS docs:
  [Best practices for AWS Budgets](https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-best-practices.html)).
  Until the month ends, only the cap and the alerts protect spend.

This decision does not cover per-team cost logic. The cap is org-wide.

We considered a per-call reserve-then-reconcile of cost. We did not choose it because a count cap gives a hard
stop in real time with the simplest code.

We considered a Budget action that attaches a deny policy. We did not choose it because it can act a day late
and has no clean reset.

We considered a 5 to 10 s cache of the Spend stop. We did not choose it because a manual engage would not stop
answers at once.

We considered a Spend stop flag on the counter item. We did not choose it because the counter key changes each
UTC day.

We considered a `TransactWrite` on the counter and the Spend stop. We did not choose it because concurrent
requests cancel each other. Concurrent conditional `UpdateItem` calls on 1 item apply in order, so the cap stays
exact.

## Consequences

- A count cap gives a hard stop in real time. It limits admitted runs, not dollars, so a change in the cost of 1
  answer changes the real spend under the same cap.
- Budgets trips late, so it is a backstop, not the limit. After a monthly trip an operator must reset the Spend
  stop by hand, and until the month ends only the cap and the alerts protect spend.
- The accepted gap lets at most 1 question per running Lambda pass between the read and the update.
- Production fails to deploy without `dailyCap`.
- Tests: `src/implementations/dynamo/dynamo-cost-guard.test.ts`, `src/implementations/aws-client-retry-policy.test.ts`,
  `tests/architecture/query-api-iam.architecture.test.ts` (no `dynamodb:TransactWriteItems` grant) and
  `tests/architecture/cost-controls.architecture.test.ts` (the default cap 40, the default budget 84 and the tag filter).
- We revisit this decision if the cost of 1 answer starts to vary widely, or if the budget trips late enough to
  cause real overspend.
