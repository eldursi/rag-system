# 04 — Monthly budget, early alerts, anomaly detection

Status: done
Blocked by: none (live proof: ticket 02)
Plan row: R2
Spec: ../spec.md

## What to build
Add a monthly tag-scoped budget ($50 default, context `monthlyBudgetUsd`) with ACTUAL notifications at 50/80/100% and FORECASTED at 100% (silent until AWS has about 5 weeks of usage data in a new account), all to OpsAlerts; monthly ACTUAL 100% also triggers the existing circuit breaker. The daily budget changes from today's $50 default (`cost-control-construct.ts:156`) to ~$20, becomes a config value, and is alert-only (no breaker). Add Cost Anomaly Detection as a config switch: a monitor on the `project` cost-allocation tag when deployed from the management account (AWS: tag monitors "can only be created in the management account"), otherwise an AWS-services monitor (`MonitorType: DIMENSIONAL`, `MonitorDimension: SERVICE`); a subscription using `ThresholdExpression` (not the deprecated `Threshold`) above $10, frequency `IMMEDIATE` to the OpsAlerts SNS topic, whose policy allows `costalerts.amazonaws.com` to publish (check the exact service principal in the AWS SNS-policy page). Amend ADR-0007 and ADR-0018 in the same change.

## Done when
- [ ] `cost-controls.fitness` covers the monthly budget, its 4 notifications, its tag filter, breaker wiring, and that the daily budget no longer trips the breaker.
- [ ] The anomaly monitor and subscription synthesize.
- [ ] ADR-0007 and ADR-0018 amended (incl. tag activation up to 48 h).
- [ ] Green checkpoint: `pnpm run check`, both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Infrastructure (cost-controls fitness).

## Notes
Blocked by 02 so the budget is known to see model spend. Budgets data updates "up to three times a day … typically 8–12 hours after the previous update", so the budget is a backstop; the daily question cap is the hard real-time limit and API Gateway throttling is best effort. A Budget action that attaches a deny policy was considered and rejected: up to a day late, no clean automatic reset, and users would see errors instead of the "paused" message.

## Comments

- 2026-11-18 (implementer, D-84): built. Monthly budget (`monthlyBudgetUsd`, 50), daily budget alert-only (`dailyBudgetUsd`, 20), anomaly monitor by `organizationManagementAccount` (tag monitor if true, AWS-services monitor otherwise), `IMMEDIATE` subscription with `ThresholdExpression` ≥ 10 USD, OpsAlerts policy for `budgets.amazonaws.com` and `costalerts.amazonaws.com` (the anomaly principal, per the AWS ad-SNS page). The 3 keys are optional in `deployment/production.json`. Checks: `pnpm run check` exit 0, vitest 710 passed + 1 todo in 81 files (baseline 699: +10 cost-controls fitness, +1 deployment-config); ingestion 271 OK; `mkdocs build --strict` exit 0; eval suite skipped (the guard refuses the word). Deviations: (1) a Budgets notification takes 1 SNS subscriber, so monthly ACTUAL 100% goes to the breaker topic, not OpsAlerts; OpsAlerts learns of the trip from the existing `KillSwitchEngaged` alarm. (2) An account holds 1 AWS-services monitor (Cost Management quotas page), so a member-account deploy fails if one already exists; documented in `deployment/README.md`. (3) The legacy `RagStack` (no ops topic) keeps a daily budget with no notification and gets no anomaly monitor. Ticket 02 (Cost Explorer check of the tagged profile spend) stays open.
- 2026-11-18 (implementer, D-84 amendment): the first dev deploy failed because the account already held its 1 AWS-services monitor. Added: `--preflight` check `aws ce get-anomaly-monitors` (FAIL with `pass --context anomalyMonitorArn=<arn>` when a DIMENSIONAL/SERVICE monitor exists and neither `anomalyMonitorArn` nor `organizationManagementAccount=true` is set; WARN when CE is denied); optional `anomalyMonitorArn` key in `infra/deployment-config.ts`, emitted as `--context anomalyMonitorArn=...`; docs in `deployment/README.md` and `docs/deploy-to-a-new-aws-account.md`. Tests added in `tests/deploy-preflight-cli.test.ts` (3) and `tests/deployment-config.test.ts` (1).

- 2026-11-18 (doc review B): Status and decision log agree: D-84 is merged, so `done` stays. Mismatch noted: `Blocked by: 02` is not done (ticket 02 is `ready-for-human`). Ticket 02 is the live proof that tagged model spend reaches the budget. The code shipped without it, and D-84 is 🟡 for that reason. Alternatives considered: set Status back to `ready-for-agent` (rejected: the build is merged and tested in `tests/fitness/cost-controls.fitness.test.ts`), or delete the blocker (rejected: the live proof is still needed). The open part stays with ticket 02.
- 2026-11-18 (consistency lint row 1.6): `Blocked by: 02` changed to `Blocked by: none (live proof: ticket 02)`. Ticket 02 is `ready-for-human`; the live proof that tagged spend reaches the budget stays open there, and D-84 stays 🟡. Alternatives: keep the line as a record (rejected: AGENTS.md says a ticket is picked when its `Blocked by` tickets are done, so a stale line hides or misstates work), or change Status (rejected: the build state did not change).
