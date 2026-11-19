# Cost-control mechanism: real-time org-wide query-count cap + kill-switch + Budgets alarm

This ADR builds on ADR-0005 (org-wide only) and on the Bedrock pricing of the time: `MANAGED` agentic retrieval uses flat API pricing. Its working estimate of `$0.006/query` assumes about two underlying retrieves. On the expected `MANAGED` path, the cost of one query is probably small. So the job of the cost guard is to protect against **runaway use and abuse**. It does not have to defend a fragile budget. We therefore choose the simplest mechanism that gives a hard stop in real time.

**Decision - three layers, with no per-call cost reserve/reconcile:**
1. **A real-time daily cap on the number of queries for the whole organisation.** One DynamoDB counter goes up by 1 (atomically, so two calls cannot clash) for each agentic call. The system rejects a call when the counter is over the daily limit. **Historical decision:** we expected about 500 agentic queries a day, so the cap was about 2,000 a day. **Superseded for the day-one deployment:** the configured default is 10 agentic queries per UTC day while we measure the token cost. We raise it only after a review of cost and fairness.
2. **A kill-switch.** This is a flag that the Cost Guard checks before every agentic call. When the flag is on, agentic calls stop at once. A person can flip it, or layer 3 can flip it. *(It is built as a DynamoDB item, not an SSM parameter. See the update note below. The name `/rag/kill-switch` is kept only as the idea of an admin handle.)*
3. **A daily AWS Budgets alarm.** The limit is about £40 a day, which is about 2 times the expected spend. The alarm sends a message through SNS (the AWS notification service) to a circuit-breaker Lambda function. That function flips the kill-switch. This is a backstop for money. Actual spend is reported late, but it is the authoritative number.

**Update (2026-06-22, implemented - the kill-switch lives in DynamoDB, not SSM):** the shipped `DynamoCostGuard` stores the kill-switch as a **DynamoDB item** (`pk='killswitch'`, attribute `engaged`). It checks the item with a `ConditionCheck` inside the **same atomic `TransactWrite`** as the counter increment. The first design read a separate SSM parameter. **Why we changed:** now "kill-switch off AND under cap THEN increment" is one transaction with no race. An SSM read followed by a DynamoDB write is two steps, and the state can change between them (a TOCTOU gap, "time of check to time of use"). The new way also needs only one round-trip and one IAM grant. And it keeps the whole cost decision in one place. **Trade-off:** ops flip the switch by writing the DynamoDB item (a small admin script or a console edit). They no longer use `aws ssm put-parameter`. We accept this. The layer-3 circuit-breaker Lambda flips the `engaged` attribute of that item. This update replaces the words "SSM parameter" in layer 2.

**Explicitly dropped for the MVP:** a **reserve-worst-case-cost, then reconcile-actual** step for each call. For the `MANAGED` baseline, a cap on the query count is simpler and gives an immediate ceiling. If the measured comparison ends on `CUSTOM`-capable at about `$0.068/query`, we revisit this. A reserve based on cost may then be worth it.

**Consequences:**
- The **interface of `CostGuardPort` shrinks to one call that is specific to the domain**: `authorizeAgenticCall() -> Allowed | Blocked{reason}` (ADR-0012). It is an atomic check-and-increment against the daily cap. It is **not** `reserve`/`reconcile`. That two-method shape became vestigial (a leftover that no longer has a use) once the cost of each call stopped varying. `maxAgentIteration` still limits each call. Client request keys remain only a way to link audit records. They are not admission state. *(This corrects the earlier words "keeps its shape". The shape changes. The mechanism is the query-count cap.)*
- The domain concept `Reservation` becomes an **increment of the query count for the whole organisation**. It is not a reservation of cost for each call.
- The layers are independent. The query-count cap stops runaway volume in real time. Budgets and the kill-switch catch cost anomalies, for example an accidental swap to a `CUSTOM` model, even when the volume looks normal.


## Amendment — fresh attempts consume a new count (accepted 2026-09-22; **implemented, corrected 2026-09-25**)

The owner chose to count every attempt, to stay on the safe side for the production pilot. Every fresh guarded retrieval or generation run must get a new atomic count allowance. This includes a rerun with the same client key and the same question. An earlier authorization does not allow fresh paid work for free. Client request keys can stay as data to link records. We defer two features: durable replay of answers, and merging of concurrent requests. This replaces any reading of the existing idempotency-key interface (a key that lets a caller retry safely) as permission to rerun without a counter increment.

We accept the trade-off on purpose. After a timeout, or after an audit failure that comes after the model call, a retry can use another allowance, even when the caller received no answer. The required audit still fails closed (if the audit write fails, the request fails). We must not start a blind paid run when admission fails in an unclear way. We cannot undo model work that has already happened. The allowance limits the application runs that we admit. It does not limit dollars, and it does not limit every internal retry by the model or the SDK. Those limits need explicit bounds on work and telemetry.

The count cap, the atomic kill-switch check and the Budgets scoped to the project all stay in place. ~~This amendment changes the target contract, not the current implementation status; production code and tests still require the P2 correction in the final-improvements plan.~~

> **Status correction (2026-09-25).** The decision above does not change. Only its implementation
> status was wrong. The amendment **is** implemented and guarded. `src/modules/router/router.ts`
> calls `costGuard.authorizeAgenticCall()` on every guarded execution. A comment there repeats the
> rule of this amendment ("Every fresh retrieval/generation execution consumes a new allowance, even
> when the caller repeats its request key"). Two tests pin the rule from both sides:
> `router.test.ts` — *counts successive agentic executions as fresh paid attempts* — and
> `handler.test.ts` — *counts an identical client-key retry as a fresh paid attempt*. The first test
> is demonstrably load-bearing: it fails when the cost-guard decision path is mutated.
>
> This matters because an ADR outranks the prose docs where they conflict. An ADR with a false
> implementation status is the most expensive kind of stale claim in the repository. It would
> send the next reader to build something that already exists.

## Amendment - layer 3 moves to a monthly budget; the daily budget only alerts (accepted 2026-11-18, D-84)

This amendment replaces the words "daily AWS Budgets alarm → circuit-breaker" in layer 3.

1. **A monthly budget is the automatic stop.** The monthly cost budget is scoped by tag (CDK context `monthlyBudgetUsd`, default 50 USD). It has 4 notifications:
    - ACTUAL above 50 %, ACTUAL above 80 % and FORECASTED above 100 % go to the OpsAlerts topic.
    - ACTUAL above 100 % goes to the existing circuit-breaker topic and trips the kill-switch.

    A Budgets notification can have only 1 SNS subscriber. So the ops team learns of the trip from the existing `KillSwitchEngaged` alarm. The FORECASTED alert stays silent until AWS has about 5 weeks of usage data in a new account.
2. **The daily budget only alerts.** The daily budget (context `dailyBudgetUsd`, default 20 USD, was 50 USD) notifies OpsAlerts at ACTUAL above 100 %. It never trips the kill-switch.
3. **Cost Anomaly Detection only alerts.** There is one monitor and one subscription. The monitor looks at the `project` tag in a management account. Otherwise it looks at AWS services (ADR-0018 amendment). The subscription has `IMMEDIATE` frequency and sends to OpsAlerts. Its `ThresholdExpression` is a total impact of 10 USD or more (`Threshold` is deprecated). The OpsAlerts topic policy lets `budgets.amazonaws.com` and `costalerts.amazonaws.com` publish, for this account only.

**Why.** AWS says that Budgets data is "updated up to three times a day … typically 8–12 hours after the previous update" (https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-managing-costs.html). So a daily budget trips late, and it trips on noise. A monthly ceiling is the backstop. Layer 1 (the daily cap on the query count) is the hard limit in real time. API Gateway throttling is best effort.

**Rejected.** A Budget action that attaches a deny policy. It can act up to a day late. It has no clean automatic reset. And callers would see errors instead of the "paused" message.

**Consequence.** After a monthly trip, someone must reset the kill-switch by hand. Budgets does not arm it again in the same month, because Budgets sends each notification once for each period `[VERIFY]`. Until the month ends, only the query-count cap and the alerts protect spend.
