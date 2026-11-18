# Cost-control mechanism: real-time org-wide query-count cap + kill-switch + Budgets alarm

Builds on ADR-0005 (org-wide only) and ADR-0006 (`MANAGED` agentic uses flat API pricing; the working `$0.006/query` estimate assumes about two underlying retrieves). Because per-query cost on the expected `MANAGED` path is likely small, the cost guard's job is **runaway/abuse protection**, not defending a fragile budget. So we choose the simplest mechanism that gives a real-time hard stop.

**Decision - three layers, no per-call cost reserve/reconcile:**
1. **Real-time org-wide daily query-count cap** - a single DynamoDB counter, atomically incremented per agentic call, rejecting when over a daily limit. **Historical decision:** expected ~500 agentic queries/day ⇒ cap ~2,000/day. **Superseded for day-one deployment:** the configured default is 10 agentic queries per UTC day while token cost is measured; raise only after cost and fairness review.
2. **Kill-switch** - a flag the Cost Guard checks before every agentic call; flips agentic calls off immediately (manual, or auto via layer 3). *(Implemented as a DynamoDB item - see the update note below - not an SSM parameter; `/rag/kill-switch` is kept only as the conceptual admin handle.)*
3. **Daily AWS Budgets alarm** - ~£40/day (≈2× expected) → SNS → circuit-breaker Lambda → flips the kill-switch. A money backstop for the lagging-but-authoritative actual spend.

**Update (2026-06-22, implemented - kill-switch substrate = DynamoDB, not SSM):** the shipped `DynamoCostGuard` realises the kill-switch as a **DynamoDB item** (`pk='killswitch'`, attribute `engaged`) checked via a `ConditionCheck` in the **same atomic `TransactWrite`** as the counter increment, rather than a separate SSM parameter read. **Why:** it makes "kill-switch off AND under cap THEN increment" a single race-free transaction (an SSM read followed by a Dynamo write is two steps with a TOCTOU gap), needs one round-trip and one IAM grant, and keeps the whole cost decision in one place. **Trade-off:** ops flip the switch by writing the DynamoDB item (a tiny admin script / console edit) instead of `aws ssm put-parameter`; acceptable. The layer-3 circuit-breaker Lambda flips that item's `engaged` attribute. This update supersedes the "SSM parameter" wording in layer 2.

**Explicitly dropped for MVP:** per-call **reserve-worst-case-cost / reconcile-actual**. For the `MANAGED` baseline, a query-count cap is simpler and gives an immediate ceiling. (If the measured comparison lands on `CUSTOM`-capable at roughly `$0.068/query`, revisit - a cost-based reserve may then be worth it.)

**Consequences:**
- `CostGuardPort`'s **interface collapses to a single domain-specific call** - `authorizeAgenticCall() -> Allowed | Blocked{reason}` (ADR-0012) - an atomic check-and-increment against the daily cap, **not** `reserve`/`reconcile` (that two-method shape was vestigial once per-call cost stopped varying). `maxAgentIteration` still bounds each call. Client request keys remain audit correlation, not admission state. *(Corrects the earlier "keeps its shape" wording - the shape changes; the mechanism is the query-count cap.)*
- The domain `Reservation` concept becomes an **org-wide query-count increment**, not a per-call cost reservation.
- Layers are independent: the query-count cap stops volume runaways in real time; Budgets+kill-switch catches cost anomalies (e.g. an accidental `CUSTOM` model swap) even if volume looks normal.


## Amendment — fresh attempts consume a new count (accepted 2026-09-22; **implemented, corrected 2026-09-25**)

The owner chose conservative per-attempt counting for the production pilot. Every fresh guarded retrieval/generation execution must obtain a new atomic count allowance, including a rerun with the same client key and question. A prior authorization does not authorize fresh paid work for free. Client request keys may remain correlation data; durable answer replay and concurrent-request coalescing are deferred. This supersedes any interpretation of the existing idempotency-key interface as permission to rerun without incrementing the counter.

The trade-off is deliberate: a retry after a timeout or post-model audit failure can consume another allowance even when the caller received no answer. Required audit remains fail-closed. Ambiguous admission failures must not trigger blind paid execution, and model work already performed cannot be rolled back. The allowance bounds admitted application executions, not dollars or every internal model/SDK retry; those require explicit work bounds and telemetry.

The count cap, atomic kill-switch check and project-scoped Budgets remain in place. ~~This amendment changes the target contract, not the current implementation status; production code and tests still require the P2 correction in the final-improvements plan.~~

> **Status correction (2026-09-25).** The decision above is unchanged; only its implementation
> status was wrong. The amendment **is** implemented and guarded. `src/modules/router/router.ts`
> calls `costGuard.authorizeAgenticCall()` on every guarded execution, with a comment restating
> this amendment's rule ("Every fresh retrieval/generation execution consumes a new allowance, even
> when the caller repeats its request key"). Two tests pin it from both sides:
> `router.test.ts` — *counts successive agentic executions as fresh paid attempts* — and
> `handler.test.ts` — *counts an identical client-key retry as a fresh paid attempt*. The first is
> demonstrably load-bearing: it fails when the cost-guard decision path is mutated.
>
> This matters because an ADR outranks the prose docs where they conflict, so an ADR carrying a
> false implementation status is the most expensive kind of stale claim in the repository — it
> would send the next reader to build something that already exists.

## Amendment - layer 3 moves to a monthly budget; the daily budget only alerts (accepted 2026-11-18, D-84)

This amendment supersedes the "daily AWS Budgets alarm → circuit-breaker" wording of layer 3.

1. **Monthly budget, the automatic stop.** A tag-scoped monthly cost budget (CDK context
   `monthlyBudgetUsd`, default 50 USD) has 4 notifications: ACTUAL above 50 % and 80 % and
   FORECASTED above 100 % go to the OpsAlerts topic; ACTUAL above 100 % goes to the existing
   circuit-breaker topic and trips the kill-switch. A Budgets notification takes 1 SNS subscriber,
   so the ops team learns of the trip from the existing `KillSwitchEngaged` alarm. The FORECASTED
   alert stays silent until AWS has about 5 weeks of usage data in a new account.
2. **Daily budget, alert only.** The daily budget (context `dailyBudgetUsd`, default 20 USD, was
   50 USD) notifies OpsAlerts at ACTUAL above 100 % and never trips the kill-switch.
3. **Cost Anomaly Detection, alert only.** One monitor (on the `project` tag in a management
   account, otherwise on AWS services; ADR-0018 amendment) and one subscription: `IMMEDIATE`
   frequency to OpsAlerts, `ThresholdExpression` total impact of 10 USD or more (`Threshold` is
   deprecated). The OpsAlerts topic policy lets `budgets.amazonaws.com` and
   `costalerts.amazonaws.com` publish for this account only.

**Why.** Budgets data is "updated up to three times a day … typically 8–12 hours after the previous
update" (https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-managing-costs.html),
so a daily budget trips late and on noise. A monthly ceiling is the backstop; layer 1 (the daily
query-count cap) is the hard real-time limit; API Gateway throttling is best effort.

**Rejected.** A Budget action that attaches a deny policy: it can act up to a day late, has no
clean automatic reset, and callers would see errors instead of the "paused" message.

**Consequence.** After a monthly trip, a manual reset of the kill-switch is not re-armed by
Budgets in the same month: Budgets sends each notification once per period `[VERIFY]`. Until the month ends,
only the query-count cap and the alerts protect spend.
