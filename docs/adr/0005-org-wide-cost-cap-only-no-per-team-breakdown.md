# Org-wide cost cap only - no per-team breakdown

The v3.1 docs design cost control around **per-team** reserve/reconcile, per-team quotas, and an Application Inference Profile *per team* for attribution ("org-wide means per-team quotas, not a single shared cap" - diagram §6). That is not feasible here: we **cannot do a per-team breakdown**, only org-wide caps.

**Decision:** cost control is **org-wide only**. A single org-wide cap (plus kill-switch) governs spend. No per-team enforcement, and no reliance on per-team attribution/tagging. This drops the identity→team mapping, the budget-splitting policy, and per-team counters from scope entirely.

**Consequences:**
- `CostGuardPort` uses the ADR-0007/ADR-0012 shape: a single `authorizeAgenticCall()` check-and-increment against the org-wide daily query-count cap. Each fresh execution consumes an allowance; request keys are audit correlation only. The older reserve/reconcile shape is dropped because MVP cost control is not per-team and, on the expected `MANAGED` path, not per-call cost-metered.
- The per-team Application Inference Profile tagging in diagram §6 / build-plan slice 6 is **removed** from MVP.
- The failure mode we actually defend against is *the whole system running away* (a buggy loop, abuse), not *one team starving another*. Org-wide enforcement covers that.
- `Reservation` in the domain model is superseded by an **org-wide query-count increment**, not a per-team or per-call cost reservation.
