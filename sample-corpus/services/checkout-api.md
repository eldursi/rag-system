---
title: checkout-api Service
identifiers: service-repo:payments/checkout-api, route:/api/payments, feature-flag:new_checkout_v2
date: 2024-01-06
---

# checkout-api

**Status:** Internal · **Owner:** Team Payments · **Repo:** `payments/checkout-api`

## What it does
`checkout-api` handles the customer checkout flow: cart validation, payment authorization, and
order creation. It serves the public route **`/api/payments`** behind the API gateway.

## Dependencies
- **auth-service** - validates the caller's JWT before any payment action.
- **ledger-service** - checkout posts each successful order to the ledger (asynchronously; see
  error code PAY-5009 in the Incident Response Runbook).
- **payments-db** - the system of record for orders and payment intents.

## Feature flags
- **new_checkout_v2** - the redesigned checkout flow. Currently rolled out to **25%** of production
  traffic, owned by Team Payments. Toggle via the flag service; a full rollout is gated on the
  PEOPLE/UX review and the SEV-free soak completing.

## On-call
Paged via the Team Payments rotation. The most common page is **PAY-5009** (ledger timeout) - check
ledger-service first.
