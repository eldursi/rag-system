# Logging and Retention Policy

**Status:** Internal · **Owner:** Platform Team

## Application logs
Application logs are retained for **90 days** in hot storage, then archived for **1 year**
in cold storage before deletion.

## Audit logs
Audit logs are retained for **7 years** to meet compliance requirements.

## Rules
- **Never** write PII (names, emails, card numbers) to application logs.
- Logs are shipped to the central logging platform within 5 minutes of emission.
