# ADR-0018 - Scope the daily Budget to this project's cost-allocation tag, not to the whole account

- **Status:** accepted (2026-09-11)
- **Amends:** ADR-0007 layer 3 (the daily AWS Budgets alarm) and the word "org-wide" in ADR-0005.
  The mechanism does not change: Budgets → SNS → circuit-breaker Lambda → kill-switch item. What
  changes is *whose spend the budget measures*.
- **Context:** decision-log **D-21**. `rag-system` and `project-agent`
  (github.com/eldursi/project-agent) are independent projects. They share one AWS account in
  eu-west-1. That is why every stack here has a name that starts with `Rag`.

## The problem

AWS Budgets is the AWS service that tracks spend and sends alerts. We created `CostControl/DailyBudget` with **no `costFilters`**. In AWS Budgets, that means
*the whole account*. The budget measured every dollar that was spent in the shared account, including
the spend of `project-agent`.

This budget is not only an advisory alarm. At `ACTUAL > 100 %` of the limit of 50 USD a day, it notifies an SNS
topic. The only subscriber of that topic is the circuit-breaker Lambda. That function writes the kill-switch item. Then the
`DynamoCostGuard` blocks every query path that costs money, and it returns a `429`. So the chain was:
**`project-agent` spends its own money → `/query` of rag-system stops answering.** A project that shares the account
could take this system offline, and nothing in the repository said so.

## Decision

1. We define the cost-allocation tag once, in `infra/config.ts`. A cost-allocation tag is a label on a resource that lets AWS group spend. The three values are `COST_TAG_KEY = 'project'`,
   `COST_TAG_VALUE = 'rag-system'` and `COST_TAG_FILTER = 'user:project$rag-system'`. The last one uses the grammar of
   the AWS Budgets tag filter: `user:<TagKey>$<TagValue>`.
2. We put the tag on **everything**. `Tags.of(app).add(COST_TAG_KEY, COST_TAG_VALUE)` in `buildApp()`
   (`infra/app.ts`) does this. So every resource in every stack carries the tag, with no opt-in for each construct. This covers the legacy, ingestion, retrieval, docs and web stacks.
3. We filter the budget with the tag: `costFilters: { TagKeyValue: [props.costTagFilter ?? COST_TAG_FILTER] }`
   in `CostControlConstruct`. The new `costTagFilter` prop exists only for a future scheme of tags.
   **Passing `undefined` is not supported.** A budget with no filter couples the kill-switch to the whole account again, and nobody would notice.
4. We guard the filter with a fitness test. `tests/fitness/wiring.fitness.test.ts` asserts
   that `CostFilters: { TagKeyValue: ['user:project$rag-system'] }` is still on the synthesized budget. So nobody can drop the filter by accident.

## The prerequisite that this decision creates, and it fails silently

You **must** activate `project` as a cost-allocation tag in the Billing console
(**Billing and Cost Management → Cost allocation tags → User-defined**). Until you activate it:

- the filter matches **no spend at all**;
- so the budget never reaches 100 %;
- the circuit breaker never runs, and nobody writes the kill-switch;
- the backstop for money is **inert. It is not wrong in a loud way.** There is no alarm, no error and no signal that it has stopped protecting anything.

Activation also **applies only to usage that AWS records after you switch it on**. It does not backfill.
It can take **up to 24 h** to take effect. So we record it as an explicit manual step in
`DEPLOY.md` §"Prerequisites that `cdk deploy` CANNOT create". Do this step **before** you rely on the
breaker. Then verify it with a Cost Explorer query that uses the tag.

Note 2026-11-25: the file is `DEPLOYER.md`, not `DEPLOY.md`. It has no section with the quoted name. The step is section 4, step 10, "Human only: activate the cost tag".

## Why this trade-off is the right one

We accept one failure mode: a backstop that stays inert until someone flips a switch in the console. It is
**bounded and detectable**. It is one documented step, and you can verify it in Cost Explorer. The two
layers in real time from ADR-0007 are not affected, and they keep working. They are the atomic cap on the query count and the manual kill-switch. We removed another failure mode: an unrelated project silently taking
`/query` offline. That one was **unbounded and outside the control of this project**.

Alternatives that we rejected:

- *Leave the budget with no filter.* This keeps the coupling. It is cheaper only until the first
  busy day of project-agent.
- *Raise the daily limit to cover both projects.* The budget would then be useless as a backstop for
  either project. It would also still trip on the runaway spend of the other project, not ours.
- *Move to separate AWS accounts.* This is the right fix in the long term. It is also the only fix for the
  couplings below. But it is a migration of several days. (D-21 already notes that the prefix is
  then unnecessary.) It is out of scope here.

## What this does NOT fix

The tag filter scopes **money**. It does nothing for the quotas at account level that the two projects still
share, because no tag can split them:

- **Bedrock throughput quotas** are limits on requests and tokens a minute for a model or an inference profile.
  They apply to each account and region. The Bedrock traffic of `project-agent` can still throttle
  `Retrieve` and `RetrieveAndGenerate` here.
- **Lambda concurrency** comes from one pool for each account and region. The reserved concurrency of `QueryFn`
  is 20. It is carved out of that pool. The exporters, the sync workflow and the circuit-breaker Lambda itself
  run in the unreserved rest. A burst of traffic from the other project can throttle them.
- General **service quotas** (stacks, buckets, secrets, topics), and the shared **IAM blast radius** (how far a mistake in IAM permissions can reach).

We keep these documented as accepted couplings in `docs/system/services.md`
§"Cross-project coupling". Separate accounts are the only real fix.

## What stays true from earlier ADRs

These points do not change:

- Cost control is **org-wide within this project**, and never per team (ADR-0005, invariant 8). We add no counters, quotas or attribution for each team.
- The mechanism of ADR-0007 with three layers (query-count cap, kill-switch, Budgets → breaker) is intact.
- The kill-switch is still a DynamoDB item, not SSM.

## Amendment - the monthly budget, the anomaly monitor and tag activation (2026-11-18, D-84)

- **Two budgets, one filter.** The monthly budget is the new automatic stop (ADR-0007 amendment). The daily budget only alerts. Both carry `costFilters: { TagKeyValue: ['user:project$rag-system'] }`.
  `tests/fitness/cost-controls.fitness.test.ts` pins the filter on both.
- **Tag activation takes up to 48 h, not 24 h.** AWS says: "it can take up to 24 hours for the tag keys
  to appear on your cost allocation tags page for activation. It can then take up to 24 hours for
  tag keys to activate"
  (https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/activating-tags.html). Activation
  still does not backfill earlier usage. Until the tag is active, both budgets and the anomaly monitor for the tag see no spend.
- **The anomaly monitor depends on the type of account.** An anomaly monitor is an AWS tool that watches for unusual spend. AWS says: "Cost monitors for linked accounts, cost
  allocation tags, and cost categories can only be created in the management account"
  (https://docs.aws.amazon.com/cost-management/latest/userguide/getting-started-ad.html). With the CDK
  context `organizationManagementAccount=true`, the monitor is a monitor that the customer manages. It watches
  `project` = `rag-system`. Otherwise (the default) it is the monitor for AWS services
  (`MonitorType: DIMENSIONAL`, `MonitorDimension: SERVICE`). That monitor covers the whole account. In a shared
  account it also sees the spend of `project-agent`. It only alerts. It never trips the kill-switch.
- **Open (ticket 02).** The owner must confirm in Cost Explorer that the model spend of the tagged application
  inference profile carries the tag and reaches the budget. This stays `[VERIFY]` until then.
- **Update (2026-11-25): the `project` cost tag is active** in the Billing console since 2026-11-25 (ticket 63 still shows `ready-for-human`). The model-spend check of ticket 02 stays open `[VERIFY]`. The reserved concurrency of `QueryFn` is still 20 (`QUERY_RESERVED_CONCURRENCY`, `infra/constructs/query-api-construct.ts`).
