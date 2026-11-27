---
title: Engineering Onboarding
identifiers: jira-key:PEOPLE-42
date: 2025-11-17
---

# Engineering Onboarding

**Status:** Internal · **Owner:** Engineering Enablement · **Tracking:** PEOPLE-42

## Day one
1. Get your accounts provisioned (raise the onboarding ticket under **PEOPLE-42**).
2. Join `#engineering`, `#incidents`, and your team channel.
3. Clone the handbook repo and your team's service repo (e.g. `payments/checkout-api`).

## Local setup
- Install the toolchain from the team README. You deploy to **dev** from your laptop; **prod is CI
  only** with a manual approval gate.
- Request office/VPN access - internal endpoints (like the deployer's `/internal/deploy`) and the
  `/query` knowledge-base endpoint are reachable only from allowlisted networks.

## First week
- Pair with your buddy on a small change behind a **feature flag** - that's how we ship safely.
- Read the Incident Response Runbook and shadow an on-call shift before joining the rotation.
- Skim the System Architecture Overview so you know who owns what.

## Who to ask
- Platform/deploys → Platform Team. Auth/tokens → Team Identity. Payments → Team Payments.
- People/access problems → raise under PEOPLE-42.
