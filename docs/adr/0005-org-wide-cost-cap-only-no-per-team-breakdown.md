# Org-wide cost cap only - no per-team breakdown

The v3.1 docs build cost control around **per-team** reserve/reconcile (reserve a budget before a call, then settle the real cost after it) and per-team quotas. They also use one Application Inference Profile for *each team* to attribute cost. The text says: "org-wide means per-team quotas, not a single shared cap" (diagram §6). This is not possible here. We **cannot break down cost by team**. We can only set caps for the whole organisation.

**Decision:** cost control is **org-wide only**. One org-wide cap, plus a kill-switch, governs spend. We do no per-team enforcement. We do not rely on per-team attribution or tagging. This removes three things from scope: the mapping from identity to team, the policy for splitting the budget, and the per-team counters.

**Consequences:**
- `CostGuardPort` (the code interface for cost control) uses the shape from ADR-0007 and ADR-0012. It has one `authorizeAgenticCall()` check that also increments a counter. The counter is the org-wide daily cap on the number of queries. Each new execution uses up one allowance. Request keys serve only to link audit records. The older reserve/reconcile shape is dropped. Cost control in the MVP is not per-team. On the expected `MANAGED` path it is also not metered per call.
- The per-team Application Inference Profile tagging in diagram §6 and build-plan slice 6 is **removed** from the MVP.
- We defend against *the whole system running away*, for example a buggy loop or abuse. We do not defend against *one team starving another*. Org-wide enforcement covers the first risk.
- `Reservation` in the domain model is replaced by an **org-wide increment of the query count**. It is not a per-team or per-call cost reservation.
