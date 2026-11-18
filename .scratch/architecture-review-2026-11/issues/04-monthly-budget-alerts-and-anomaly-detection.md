# 04 — Monthly budget, early alerts, anomaly detection

Status: ready-for-agent
Blocked by: 02
Plan row: R2
Spec: ../spec.md

## What to build
Add a monthly tag-scoped budget ($50 default, context `monthlyBudgetUsd`) with ACTUAL notifications at 50/80/100% and FORECASTED at 100% (silent until AWS has about 5 weeks of usage data in a new account), all to OpsAlerts; monthly ACTUAL 100% also triggers the existing circuit breaker. The daily budget changes from today's $50 default (`cost-control-construct.ts:156`) to ~$20, becomes a config value, and is alert-only (no breaker). Add Cost Anomaly Detection as a config switch: a monitor on the `project` cost-allocation tag when deployed from the management account (AWS: tag monitors "can only be created in the management account"), otherwise an AWS-services monitor (`MonitorType: DIMENSIONAL`, `MonitorDimension: SERVICE`); a subscription using `ThresholdExpression` (not the deprecated `Threshold`) above $10, frequency `IMMEDIATE` to the OpsAlerts SNS topic, whose policy allows `costalerts.amazonaws.com` to publish (check the exact service principal in the AWS SNS-policy page). Amend ADR-0007 and ADR-0018 in the same change.

## Done when
- [ ] `cost-controls.fitness` covers the monthly budget, its 4 notifications, its tag filter, breaker wiring, and that the daily budget no longer trips the breaker.
- [ ] The anomaly monitor and subscription synthesize.
- [ ] ADR-0007 and ADR-0018 amended (incl. tag activation up to 48 h).
- [ ] Green checkpoint: `pnpm run check` (`npm run check` until ticket 00c is done), both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Infrastructure (cost-controls fitness).

## Notes
Blocked by 02 so the budget is known to see model spend. Budgets data updates "up to three times a day … typically 8–12 hours after the previous update", so the budget is a backstop; the daily question cap is the hard real-time limit and API Gateway throttling is best effort. A Budget action that attaches a deny policy was considered and rejected: up to a day late, no clean automatic reset, and users would see errors instead of the "paused" message.

## Comments
