# ADR-0018 - Scope the daily Budget to this project's cost-allocation tag, not to the whole account

- **Status:** accepted (2026-09-11)
- **Amends:** ADR-0007 layer 3 (the daily AWS Budgets alarm) and the word "org-wide" in ADR-0005.
  The mechanism is unchanged - Budgets → SNS → circuit-breaker Lambda → kill-switch item. What
  changes is *whose spend the budget measures*.
- **Context:** decision-log **D-21** - `rag-system` and `project-agent`
  (github.com/eldursi/project-agent) are independent projects that share one AWS account in
  eu-west-1. That is why every stack here is `Rag*`-namespaced.

## The problem

`CostControl/DailyBudget` was created with **no `costFilters`**. In AWS Budgets that means
*account-wide*: the budget measured every dollar spent in the shared account, including
`project-agent`'s.

The budget is not an advisory alarm. At `ACTUAL > 100 %` of the 50 USD/day limit it notifies an SNS
topic whose only subscriber is the circuit-breaker Lambda, which writes the kill-switch item; the
`DynamoCostGuard` then blocks every cost-incurring query path with a `429`. So the chain was:
**`project-agent` spends its own money → rag-system's `/query` stops answering.** A co-tenant
project could take this system offline, and nothing in the repository said so.

## Decision

1. Define the cost-allocation tag once, in `infra/config.ts`: `COST_TAG_KEY = 'project'`,
   `COST_TAG_VALUE = 'rag-system'`, and `COST_TAG_FILTER = 'user:project$rag-system'` (the AWS
   Budgets tag-filter grammar `user:<TagKey>$<TagValue>`).
2. Stamp it on **everything**: `Tags.of(app).add(COST_TAG_KEY, COST_TAG_VALUE)` in `buildApp()`
   (`infra/app.ts`), so every resource in every stack - legacy, ingestion, retrieval, docs, web -
   carries it without per-construct opt-in.
3. Filter the budget with it: `costFilters: { TagKeyValue: [props.costTagFilter ?? COST_TAG_FILTER] }`
   in `CostControlConstruct`. The new `costTagFilter` prop exists for a future tag scheme only;
   **passing `undefined` is not supported**, because an unfiltered budget silently re-couples the
   kill-switch to the whole account.
4. Guard it with a fitness test - `tests/fitness/wiring.fitness.test.ts` asserts
   `CostFilters: { TagKeyValue: ['user:project$rag-system'] }` is still on the synthesized budget, so
   the filter cannot be dropped by accident.

## The prerequisite this decision buys, and it fails silently

`project` **must be activated as a cost-allocation tag** in the Billing console
(**Billing and Cost Management → Cost allocation tags → User-defined**). Until it is activated:

- the filter matches **no spend at all**;
- the budget therefore never reaches 100 %;
- the circuit breaker never runs, the kill-switch is never written;
- and the money backstop is **inert rather than wrong-but-loud** - no alarm, no error, no signal of
  any kind that it has stopped protecting anything.

Activation also **applies only to usage recorded after it is switched on** (it does not backfill)
and can take **up to 24 h** to take effect. It is therefore recorded as an explicit manual step in
`DEPLOY.md` §"Prerequisites that `cdk deploy` CANNOT create", to be done **before** relying on the
breaker and verified with a tag-scoped Cost Explorer query.

## Why this trade-off is the right one

The failure mode we accept (a backstop that is inert until someone flips a console switch) is
**bounded and detectable**: it is one documented step, verifiable in Cost Explorer, and the two
real-time layers of ADR-0007 - the atomic query-count cap and the manual kill-switch - are
unaffected and keep working. The failure mode we removed (an unrelated project silently taking
`/query` offline) was **unbounded and outside this project's control**.

Rejected alternatives:

- *Leave the budget unfiltered.* Keeps the coupling; the cheaper option only until the first time
  project-agent has a busy day.
- *Raise the daily limit to cover both projects.* Makes the budget meaningless as a backstop for
  either one, and still trips on the co-tenant's runaway rather than ours.
- *Move to separate AWS accounts.* The correct long-term fix and the only one that addresses the
  couplings below, but it is a multi-day migration (D-21 already notes the prefix becomes
  unnecessary then). Out of scope here.

## What this does NOT fix

The tag filter scopes **money**. It does nothing for the account-level quotas the two projects still
share, because no tag can partition them:

- **Bedrock throughput quotas** (requests- and tokens-per-minute for a model / inference profile)
  are per account + region. `project-agent`'s Bedrock traffic can still throttle
  `Retrieve` / `RetrieveAndGenerate` here.
- **Lambda concurrency** comes from one per-account regional pool. `QueryFn`'s reserved concurrency
  of 20 carves out of that pool; the exporters, sync workflow and the circuit-breaker Lambda itself
  run in the unreserved remainder and can be throttled by a co-tenant burst.
- General **service quotas** (stacks, buckets, secrets, topics) and the shared **IAM blast radius**.

These stay documented as accepted couplings in `docs/system/services.md`
§"Cross-project coupling". Separate accounts are the only real fix.

## What stays true from earlier ADRs

Unchanged: cost control is **org-wide within this project** and never per-team (ADR-0005,
invariant 8) - no per-team counters, quotas or attribution are introduced here; the three-layer
mechanism of ADR-0007 (query-count cap, kill-switch, Budgets → breaker) is intact; the kill-switch
substrate is still the DynamoDB item, not SSM.

## Amendment - the monthly budget, the anomaly monitor and tag activation (2026-11-18, D-84)

- **Two budgets, one filter.** The monthly budget (the new automatic stop, ADR-0007 amendment) and
  the alert-only daily budget both carry `costFilters: { TagKeyValue: ['user:project$rag-system'] }`.
  `tests/fitness/cost-controls.fitness.test.ts` pins the filter on both.
- **Tag activation takes up to 48 h, not 24 h.** AWS: "it can take up to 24 hours for the tag keys
  to appear on your cost allocation tags page for activation. It can then take up to 24 hours for
  tag keys to activate"
  (https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/activating-tags.html). Activation
  still does not backfill earlier usage. Until it is active, both budgets and the tag anomaly
  monitor see no spend.
- **The anomaly monitor follows the account type.** AWS: "Cost monitors for linked accounts, cost
  allocation tags, and cost categories can only be created in the management account"
  (https://docs.aws.amazon.com/cost-management/latest/userguide/getting-started-ad.html). With CDK
  context `organizationManagementAccount=true`, the monitor is a customer-managed monitor on
  `project` = `rag-system`. Otherwise (the default) it is the AWS-services monitor
  (`MonitorType: DIMENSIONAL`, `MonitorDimension: SERVICE`), which is account-wide: in a shared
  account it also sees `project-agent` spend. It only alerts; it never trips the kill-switch.
- **Open (ticket 02).** The owner must confirm in Cost Explorer that the tagged application
  inference profile's model spend carries the tag and reaches the budget. `[VERIFY]` until then.
