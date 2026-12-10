# ADR-0005 - Cost control is org-wide only, with no per-team breakdown

- **Status:** accepted
- **Date:** 2026-06-22
- **Decision:** Cost control covers this project as a whole: 1 shared daily question cap and 1 Spend stop, with no per-team quotas, counters or cost attribution.
- **Decided by:** owner

## Context

The system answers questions for everyone with access to the internal tool. Cost comes from model calls, and
the system needs a limit on how much it spends.

A per-team limit looks natural: each team gets a quota or a budget share, and the system attributes each
question to a team. That requires a mapping from a user to a team, a counter per team and a way to split the
bill. It also needs reserve-and-reconcile logic, which holds an estimated cost for each request and corrects
it when the real cost is known, and per-team inference profiles, which are Bedrock model endpoints with their
own cost tracking.

The risk the limit covers is the whole system running away, for example because of a bug or abuse. It is not
the risk that 1 team starves another. The per-team machinery adds code, state and configuration without
reducing the risk that matters.

## Decision

Cost control is org-wide only. "Org-wide" means this project: the budgets filter on the project's cost tag
(`user:project$rag-system`), not on the whole AWS account.

- 1 shared daily question cap and 1 Spend stop govern spend. The mechanism is in ADR-0007.
- The system has no per-team quotas, counters, budget splits or cost attribution, and no mapping from a user
  to a team.
- `CostGuard` has 1 call, `authorizeAnswer()`. It checks the Spend stop and adds 1 to the org-wide daily
  count. Client request keys only link audit records.

We considered per-team reserve-and-reconcile and per-team inference profiles. We did not choose them because
the cap defends against the whole system running away, not against 1 team starving another, and the extra
machinery does not serve that purpose.

## Consequences

- The system cannot break down cost by team.
- 1 team can use the whole daily cap. The cap does not prevent that.
- `CostGuard` stays small: 1 call, 1 shared counter.
- We revisit this decision if the owner needs cost reported or limited per team.
