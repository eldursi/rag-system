---
title: Feature Flag Register
date: 2026-04-25
---

# Feature Flag Register

**Status:** Internal · **Owner:** Engineering Enablement

A directory of active production feature flags. **Note:** each flag's authoritative owner doc is its
service page - this register links to them rather than re-declaring the flag identifiers, so the
exact-lookup index points at the owning service (one identifier, one owner).

## Active flags
| Flag | Owner | Service | State |
|---|---|---|---|
| `new_checkout_v2` | Team Payments | `payments/checkout-api` | 25% rollout |
| `ledger_async_post` | Team Finance | `finance/ledger-service` | fully on |

## Conventions
- Flags are named `snake_case`; prefer additive flags that can be dialled back without a rollback.
- Every flag has an owner and a removal plan - stale flags are cleaned up each quarter.
- A flagged change that causes a SEV is turned **off first**, then investigated; that's the point of
  shipping behind a flag rather than a bare deploy.
