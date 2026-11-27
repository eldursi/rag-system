---
title: auth-service Service
identifiers: service-repo:identity/auth-service, route:/api/auth
date: 2025-05-03
---

# auth-service

**Status:** Internal · **Owner:** Team Identity · **Repo:** `identity/auth-service`

## What it does
`auth-service` issues and validates JSON Web Tokens (JWTs) for all internal services. It serves
**`/api/auth`** (login, token refresh, introspection). Every other service calls it to validate a
caller before acting.

## Token model
- Access tokens are short-lived (**15 minutes**); refresh tokens last **30 days**.
- Each token carries an `aud` (audience) claim naming the target service. A mismatch produces
  **AUTH-4031** (see the Incident Response Runbook).

## Dependencies
- **identity-db** - stores users, sessions, and refresh-token state.
- No outbound dependency on checkout or ledger - auth sits *below* them in the stack.

## Operational notes
auth-service is the highest-criticality service: if it is down, checkout and ledger both fail closed
(they refuse rather than serve unauthenticated). Treat any auth outage as **SEV1**.
