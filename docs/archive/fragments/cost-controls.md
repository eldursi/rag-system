> **Archived 2026-11-18 (D-110).** Historical record: an unfiled decision draft from 2026-09-23. It was never added to the decision log, and its proposed numbers were later used for other decisions. Current facts: docs/decision-log.md, `infra/constructs/cost-control-construct.ts`.

# Fragment: cost-control hardening (for `docs/decision-log.md` + `docs/PROJECT-PLAN.md`)

Not filed in `docs/` on purpose: MkDocs builds `--strict`, so any file under `docs/` that is not
in the nav fails the build. Another agent owns the decision log and the board; paste these two
blocks in and delete this file.

---

## Proposed decision-log entry (renumber `D-#` to the next free number)

**D-# (2026-09-23) - Cost kill-switch: confine the Budgets topic, validate before engaging, alert
on engage, and drop the daily cap to 10.**

Four defects in the money backstop (`infra/constructs/cost-control-construct.ts`,
`infra/lambdas/circuit-breaker/index.ts`), fixed together because they are one failure story: the
kill-switch could be tripped by a stranger, would trip on anything, and told nobody when it did.

1. **The Budgets SNS topic policy was unconditioned.** It granted `SNS:Publish` to
   `budgets.amazonaws.com` with no `Condition` at all. AWS service principals act on behalf of
   whichever account asked them to, so anyone who learned the topic ARN could create a $0.01 budget
   **in their own account**, point its notification at our topic, and trip our kill-switch - a
   remote, unauthenticated full outage of `/query` needing a manual DynamoDB reset. Now conditioned
   on `StringEquals aws:SourceAccount` + `ArnLike aws:SourceArn`
   `arn:aws:budgets::<account>:budget/*`. Source:
   <https://docs.aws.amazon.com/cost-management/latest/userguide/cross-service-confused-deputy-prevention.html>

   *Rejected: `StringEquals` on a full budget ARN.* AWS does not document the exact ARN Budgets
   stamps on a notification. A pinned value that turns out to be wrong drops every notification
   silently - no error, no alarm, no log - and the backstop is offline while looking configured.
   The wildcard is as tight as this can be made without guessing. Note the **empty region segment**
   (`budgets::`): Budgets is a global service, and inserting `eu-west-1` matches nothing, with the
   same silent-failure consequence.

   *Also recorded in the code:* AWS documents that Budgets cannot publish to an SNS topic in a
   different account (so pinning `aws:SourceAccount` costs nothing legitimate), and that enabling
   SSE on a Budgets target topic breaks delivery unless the KMS key policy additionally grants
   `budgets.amazonaws.com`. **This topic must stay unencrypted** - a blanket "encrypt every topic"
   sweep would silently disable the backstop. A fitness test locks that.

2. **The breaker parsed nothing.** `handler()` took no argument: receipt of *any* SNS delivery
   meant "over budget". Conditioning the topic narrows who can deliver; validating the message is
   the check that actually decides, and it is the half that survives a future loosening or
   mis-edit of the policy. The breaker now requires an `aws:sns` record **from this exact topic**
   carrying a message identifiable as an AWS Budgets notification **naming this account**
   (`BUDGET_TOPIC_ARN` / `EXPECTED_ACCOUNT_ID` env, both from `Stack.of(this)`).

   *Fail-safe direction, deliberately asymmetric:* an unidentifiable message is logged and **not**
   engaged. A missed trip is recoverable (the Budgets alert and cost dashboards still fire, and the
   real-time query-count cap - now 10 - is the first line anyway); a spurious trip is a full outage
   with a manual reset. *Accepted risk:* the Budgets SNS text format is not a documented, versioned
   contract, so if AWS rewords it the automated trip goes quiet. Mitigated by matching only two
   loose signals ("AWS Budget Notification" + the account id as a substring) rather than pinning
   the wording, and by the fact that misconfiguration cannot degrade to "engage on anything".

3. **Engaging was silent.** The breaker wrote the item and told nobody; the only alarm in the
   construct fires when the breaker *errors*, so a clean, successful trip took the whole system
   dark with zero notification. Engage now emits `RAG_KILL_SWITCH_ENGAGED`, and a CloudWatch metric
   filter on the breaker's log group alarms to the shared ops topic (`opsTopic`, already passed by
   `RagRetrievalStack`; kept **optional** so the legacy `RagStack`, which has no ops topic, still
   synthesizes).

   *Rejected: publishing to the ops topic directly from the breaker Lambda.* That is the more
   direct design and was the intended one, but it needs `@aws-sdk/client-sns`, and `package.json`
   is outside this slice's file ownership (another agent is editing the repo concurrently). The
   metric filter reaches the same topic with no new runtime dependency and no new IAM grant on the
   breaker. **Cost: latency** - CloudWatch Logs ingestion plus a 1-minute alarm period, so the ops
   alert lands roughly 1-3 minutes after the trip rather than immediately, and it depends on the
   breaker's log line. The log term is a shared constant (`KILL_SWITCH_ENGAGED_LOG_EVENT` in
   `infra/config.ts`) imported by both sides, so a rename cannot silently unhook the alert.
   **If the direct publish is preferred, this is a small follow-up:** add the dependency, grant
   `topic.grantPublish(breaker)`, publish in `handleBudgetEvent`, and delete the metric filter.

4. **Daily cap 2000 → 10.** Owner decision. 2000 was calibrated against flat per-request `MANAGED`
   pricing (ADR-0007). That calibration no longer holds: the same cap now sits on a **token-metered**
   path on a more expensive model, so 2000 calls is an unknown - potentially very large - bill
   rather than a known one. 10 is a deliberately conservative day-one number, to be raised from the
   first week's measurements, not from guesswork. **The cap is a cliff, not a throttle, and there
   is no per-caller fairness anywhere in the path** (ADR-0005: no per-team logic): one user or one
   loop consumes the whole day and every other caller is refused until reset. **It must be raised,
   and fairness revisited, before any all-employee announcement** - otherwise the cost control
   becomes a self-inflicted outage on day one. Changed in `infra/config.ts` (`DEFAULT_DAILY_CAP`)
   and `deployment/production.json` (`dailyCap`), which a fitness test keeps in agreement.
   *Note:* `deployment/production.json` is strict JSON with no comment slot, so the reasoning lives
   in the `DEFAULT_DAILY_CAP` comment and here; `deployment/README.md` was outside this slice.

Guarded by `tests/fitness/cost-controls.fitness.test.ts` (19 cases). Every guard was
mutation-tested: the change was reverted, the test confirmed failing, then restored.

---

## Project-board row (`docs/PROJECT-PLAN.md`)

| H-# | Cost kill-switch hardening: Budgets topic confused-deputy conditions, breaker message validation (fail-safe), ops alert on engage, daily cap 2000 → 10 | DONE 2026-09-23 | `npm run check` green; conditions verified in the synthesized `RagRetrievalStack` template; 19 mutation-tested fitness cases. Follow-up: raise the cap from week-one measurements and revisit per-caller fairness **before** any all-employee announcement. |
