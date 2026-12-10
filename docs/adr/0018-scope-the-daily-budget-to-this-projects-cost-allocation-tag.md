# ADR-0018 - Budgets filter on this project's cost-allocation tag, not on the whole account

- **Status:** accepted
- **Date:** 2026-11-18
- **Decision:** Every resource carries the cost-allocation tag `project = rag-system`, and both AWS budgets filter on it.
- **Decided by:** owner

## Context

`rag-system` and another project share 1 AWS account in eu-west-1. That is why every stack name starts with `Rag`.
A cost-allocation tag is a label on a resource that lets AWS group spend.

An AWS budget with no filter measures the whole account. In a shared account, the other project's spend can push the
daily budget over its limit and trip the kill switch, which stops `/query`. This failure has no upper bound and is
outside our control.

A filter on a tag removes that coupling, but it adds a prerequisite that fails silently. An operator must activate
`project` as a cost-allocation tag in the Billing console (`DEPLOYER.md`, step 10). Until then, the filter matches no
spend: the budgets never reach 100 %, and the money backstop does nothing, with no alarm and no error.

- Activation takes up to 48 h: up to 24 h for the key to appear, then up to 24 h to activate.
- Activation does not backfill earlier usage.

## Decision

1. **1 tag, defined once** in `infra/config.ts`: `COST_TAG_KEY = 'project'`, `COST_TAG_VALUE = 'rag-system'`,
   `COST_TAG_FILTER = 'user:project$rag-system'` (the AWS Budgets filter grammar `user:<key>$<value>`).
2. **On every resource.** `Tags.of(app).add(COST_TAG_KEY, COST_TAG_VALUE)` in `buildApp()` (`infra/app.ts`) tags
   every resource in every stack.
3. **Both budgets filter on it.** The monthly budget (the automatic stop) and the daily budget (alert only) carry
   `costFilters: { TagKeyValue: ['user:project$rag-system'] }`. A budget with no filter is not supported.
4. **Pinned.** `tests/architecture/cost-controls.architecture.test.ts` checks the filter on both budgets.

The anomaly monitor depends on the account type. AWS allows a tag-based anomaly monitor only in the management
account. With context `organizationManagementAccount=true`, the monitor watches `project = rag-system`. Otherwise
(the default) it watches AWS services across the whole account, so it also sees the other project's spend. It only
alerts; it never sets the Spend stop.

The real-time layers (the daily cap and the kill switch, ADR-0007) do not depend on the tag.

The tag does not separate the 2 projects in these areas (`docs/system/services.md`, "Cross-project coupling"):

- Bedrock throughput quotas per account and Region.
- Lambda concurrency: `QueryFn` reserves 20; the exporters, the sync machines and the Budget watcher use the
  unreserved rest.
- General service quotas and the IAM blast radius.

We considered no filter. We did not choose it because the other project's spend then trips the kill switch.
We considered a daily limit large enough for both projects. We did not choose it because the limit then does not
protect this project. We considered separate AWS accounts. They are the only complete fix, including for the shared
quotas above, but they take several days of work to set up.

## Consequences

- The budgets see only tagged spend, so the other project cannot trip the Spend stop.
- A missing tag activation is a silent failure. Cost Explorer shows it: if `project$rag-system` spend is absent, the
  tag is not active. The tag is active in the Billing console, and Cost Explorer shows `project$rag-system` spend
  (1.22 USD for November in the live dev account). Not yet verified: 
  `[VERIFY: split the tagged spend by service to see the Bedrock model profile line]`.
- Quotas, concurrency and IAM stay shared between the 2 projects.
- The default anomaly monitor also sees the other project's spend.
- We revisit this decision if the 2 projects move to separate AWS accounts.
