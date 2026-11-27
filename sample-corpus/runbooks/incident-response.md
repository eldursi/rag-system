---
title: Incident Response Runbook
identifiers: jira-key:SRE-204
date: 2024-08-09
---

# Incident Response Runbook

**Status:** Internal · **Owner:** SRE · **Tracking epic:** SRE-204

## Severity levels
- **SEV1** - customer-facing outage or data loss.
- **SEV2** - significant degradation, no full outage.
- **SEV3** - minor issue, workaround available.

## Escalation path
On-call engineer → team lead → **incident commander (IC)** → VP Engineering (SEV1 only). The IC
owns comms; engineers own the fix. The public status page is updated **every 30 minutes** during a
SEV1.

## Declaring an incident
1. Post in `#incidents` with severity, impact, and a one-line summary.
2. The on-call engineer becomes IC until formally handed over.
3. Open a ticket under epic **SRE-204** and link it in the channel topic.

## Common error codes
- **AUTH-4031 - Token audience mismatch.** The JWT `aud` claim does not match the calling service's
  expected audience. **Resolution:** reissue the token with the correct audience, or correct the
  service's expected-audience config. Owned by the auth-service team.
- **PAY-5009 - Downstream ledger timeout.** Checkout could not post to the ledger within the SLA.
  **Resolution:** check ledger-service health; checkout retries posting asynchronously, so most of
  these self-heal - only page if the backlog alarm also fires.

## Post-incident
Every SEV1/SEV2 gets a blameless postmortem within **5 business days**, tracked under SRE-204.
