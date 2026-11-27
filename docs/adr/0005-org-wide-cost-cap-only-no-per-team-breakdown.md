# ADR-0005 - Org-wide cost cap only, no per-team breakdown

- **Status:** accepted. Still holds.

## Rule today

Cost control is org-wide only. "Org-wide" means this project: the budgets filter on the project's cost tag
(ADR-0018).

- 1 shared daily question cap and 1 kill switch govern spend (mechanism: ADR-0007).
- No per-team quotas, counters, budget splits or cost attribution. No mapping from a user to a team.
- `CostGuardPort` has 1 call, `authorizeAnswer()`. It checks the kill switch and adds 1 to the org-wide daily
  count. Client request keys only link audit records.

## Why

We cannot break down cost by team. The cap defends against the whole system running away (a bug or abuse). It
does not defend against 1 team starving another.

## History

- First version: the v3.1 docs planned per-team reserve-and-reconcile and per-team inference profiles. This ADR
  dropped them (D-14).
- 2026-09-11: the budgets filter on the project cost tag, not the whole account (ADR-0018, D-21).
- 2026-11-27: `authorizeAgenticCall()` was renamed `authorizeAnswer()` (D-191).
