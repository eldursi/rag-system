# ADR-0018 - Scope the budgets to this project's cost-allocation tag, not to the whole account

- **Status:** accepted (2026-09-11). Rewritten 2026-11-27 to state the current rule.
- **Context:** `rag-system` and another project share 1 AWS account in eu-west-1 (D-21). That is why every stack
  name starts with `Rag`.

## Rule today

A cost-allocation tag is a label on a resource that lets AWS group spend.

1. **1 tag, defined once** in `infra/config.ts`: `COST_TAG_KEY = 'project'`, `COST_TAG_VALUE = 'rag-system'`,
   `COST_TAG_FILTER = 'user:project$rag-system'` (the AWS Budgets filter grammar `user:<key>$<value>`).
2. **On every resource.** `Tags.of(app).add(COST_TAG_KEY, COST_TAG_VALUE)` in `buildApp()` (`infra/app.ts`) tags
   every resource in every stack.
3. **Both budgets filter on it.** The monthly budget (the automatic stop) and the daily budget (alert only) carry
   `costFilters: { TagKeyValue: ['user:project$rag-system'] }` (ADR-0007). A budget with no filter is not
   supported: it would couple the Spend stop to the whole account again.
4. **Pinned.** `tests/architecture/cost-controls.architecture.test.ts` checks the filter on both budgets.

**The anomaly monitor depends on the account type.** AWS allows a tag-based anomaly monitor only in the management
account. With context `organizationManagementAccount=true`, the monitor watches `project = rag-system`. Otherwise
(the default) it watches AWS services across the whole account, so it also sees the other project's spend. It only
alerts; it never sets the Spend stop.

## The prerequisite, which fails silently

An operator must activate `project` as a cost-allocation tag in the Billing console (`DEPLOYER.md`, step 10).
Until then, the filter matches no spend: the budgets never reach 100 %, and the money backstop does nothing, with
no alarm and no error.

- Activation can take up to 48 hours: up to 24 h for the key to appear, then up to 24 h to activate.
- It does not backfill earlier usage.
- The tag is active in the Billing console since 2026-11-25 (ticket 63 still shows `ready-for-human`).
- Partly verified (live dev, 2026-12-03): the `project` tag is active, and Cost Explorer shows `project$rag-system` spend (1.22 USD for November). Still `[VERIFY: split the tagged spend by service to see the Bedrock model profile line]`.

## Why

Without a filter, the daily budget measured the whole shared account. The other project's spend could trip the
kill switch and stop `/query`. That failure was unbounded and outside our control. The new failure (an inactive tag)
is 1 documented step, and Cost Explorer shows it. The real-time layers of ADR-0007 (the cap and the kill switch) do
not depend on the tag.

Rejected: no filter; a daily limit large enough for both projects; separate AWS accounts now (the right long-term
fix, but a migration of several days).

## What the tag does not fix

These stay shared between the 2 projects (`docs/system/services.md`, "Cross-project coupling"):

- Bedrock throughput quotas per account and Region.
- Lambda concurrency: `QueryFn` reserves 20; the exporters, the sync machines and the Budget watcher use the
  unreserved rest.
- General service quotas and the IAM blast radius.

Separate accounts are the only real fix.

## History

- 2026-09-11: the daily budget, then the only budget, got the tag filter (D-21).
- 2026-11-18: the monthly budget became the automatic stop with the same filter; the anomaly monitor was added;
  activation time corrected to 48 h (D-84).
- 2026-11-25: the tag was activated in the Billing console.
