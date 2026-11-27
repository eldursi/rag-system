---
title: Data Classification Policy
date: 2024-09-16
---

# Data Classification Policy

**Status:** Internal · **Owner:** Security Team

## Tiers
- **Public** - may be shared outside the company (marketing, public docs).
- **Internal** - default for everything in this handbook; employee-readable, not for outside sharing.
- **Confidential** - restricted to a named group (e.g. unreleased financials, security incidents).
- **Restricted/PII** - personal data (names, emails, payment details); strictest handling.

## Rules
- **Never** write Restricted/PII (names, emails, card numbers) to application logs. Logs are
  **Internal** at most.
- Confidential and Restricted content is **excluded** from the org-wide knowledge base - only
  Internal-and-below, employee-readable content is indexed.
- Card data is tokenized at the edge; raw PANs never reach `checkout-api` or the ledger.

## Retention (summary)
- Application logs: **90 days** hot, then 1 year cold, then deleted.
- Audit logs: **7 years** (compliance).
- See the platform team's logging policy for the authoritative detail.
