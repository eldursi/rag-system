---
title: ledger-service Service
identifiers: service-repo:finance/ledger-service, route:/api/ledger, feature-flag:ledger_async_post
date: 2025-03-31
---

# ledger-service

**Status:** Internal · **Owner:** Team Finance · **Repo:** `finance/ledger-service`

## What it does
`ledger-service` is the double-entry financial ledger. It records every order posted by checkout
and is the source of truth for revenue reporting. It serves **`/api/ledger`** (internal only).

## Dependencies
- **payments-db** - shared with checkout for order references (read-only from ledger's side).
- **auth-service** - validates the service-to-service token on every post.

## Feature flags
- **ledger_async_post** - when enabled, checkout posts to the ledger asynchronously via a queue
  instead of synchronously in the request path. Enabled in production; this is why a ledger blip
  surfaces as the self-healing **PAY-5009** rather than a hard checkout failure.

## SLA
Posts must be durably recorded within **5 seconds** (async) of the order completing. The backlog
alarm fires if the queue depth exceeds **1,000** unposted orders.
