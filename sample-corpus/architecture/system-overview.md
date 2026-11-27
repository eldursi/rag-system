---
title: System Architecture Overview
date: 2024-02-20
---

# System Architecture Overview

**Status:** Internal · **Owner:** Architecture Guild

## The request path
A customer request enters at the **API gateway**, which routes by path:
- `/api/payments` → **checkout-api** (Team Payments)
- `/api/auth` → **auth-service** (Team Identity)
- `/api/ledger` → **ledger-service** (Team Finance, internal only)

## How the services relate (multi-hop)
`checkout-api` depends on **auth-service** to validate the caller, then on **ledger-service** to
record the order. `ledger-service` in turn also calls **auth-service** for service-to-service
validation. So **auth-service is a dependency of both checkout and ledger** - and is therefore the
single most critical service: an auth outage cascades into both (a SEV1).

## Data stores
- **payments-db** - orders/payment intents, shared (read-only) with ledger.
- **identity-db** - users, sessions, refresh tokens (auth-service only).

## Cross-cutting
- All inter-service calls carry a JWT with an `aud` claim (mismatch → AUTH-4031).
- Deploys flow through `platform/deployer`; rollbacks re-deploy the last-good tag.
- Routine changes ride feature flags (e.g. `new_checkout_v2`, `ledger_async_post`) so they can be
  dialled back without a rollback.
