---
title: Deployment and Rollback Runbook
identifiers: service-repo:platform/deployer, route:/internal/deploy
date: 2025-06-03
---

# Deployment and Rollback Runbook

**Status:** Internal · **Owner:** Platform Team

## How deploys work
All production deploys go through the **deployer** service (`platform/deployer`), triggered from
GitLab CI on a merge to `main`. The CI pipeline runs `validate → test → synth → deploy-dev`, and a
**manual approval gate** is required before the `deploy-prod` stage. Engineers never deploy prod
from a laptop - laptops deploy to `dev` only.

The deployer exposes an internal-only endpoint at `/internal/deploy` (reachable from the office/VPN
network), which kicks off a rolling deployment with health checks between batches.

## Rollback
To roll back, re-run the deployer pointing at the **previous released image tag**:
1. Find the last-good tag in the release log.
2. Trigger `/internal/deploy` with `tag=<last-good>` and `strategy=immediate`.
3. A rollback skips the canary stage and replaces all tasks at once - it is the fast path.

Rollbacks are expected to complete within **10 minutes**. If a rollback itself fails, page the
on-call platform engineer (see the Incident Response Runbook) and freeze further deploys.

## Deploy windows
Routine deploys happen during business hours. **No deploys after 16:00 on Fridays** unless it is a
SEV1 fix approved by the incident commander.
