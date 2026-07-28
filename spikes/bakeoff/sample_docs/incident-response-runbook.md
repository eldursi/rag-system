# Incident Response Runbook

**Status:** Internal · **Owner:** SRE

## Severity levels
- **SEV1** - customer-facing outage. **SEV2** - degraded. **SEV3** - minor.

## Escalation path
On-call engineer → team lead → incident commander → VP Engineering (SEV1 only).
The status page is updated every **30 minutes** during a SEV1.

## Error codes
- **AUTH-4031 - Token audience mismatch.** The JWT `aud` claim does not match the service.
  **Resolution:** reissue the token with the correct audience, or update the service's
  expected audience in the auth config.
- **AUTH-4010 - Expired token.** Refresh the token and retry.
- **PAY-5002 - Downstream payments timeout.** Check `payments-db` health, then retry with backoff.
