# ADR-0019 - The query API is public and unauthenticated; no IP allowlist

- **Status:** accepted (owner decision, 2026-11-18). **Re-confirmed by the owner on 2026-11-27:** `apiProtection`
  mode `none` (no authentication) stays the default ([D-198](../decision-log.md#d-198)).
- **Related:** [ADR-0020](0020-api-protection-modes-none-and-secret-header.md) adds the optional mode
  `secret-header`.

## Rule today

- **Public, no authentication.** The REST API (`REGIONAL`, TLS 1.2 or 1.3) has no resource policy, no authorizer
  and no IP allowlist. Context `apiProtection` defaults to `none` (`infra/api-protection.ts`). In that mode the
  Lambda checks no secret.
- **Backstage is the intended route, not an enforced boundary.** Nothing checks that a request came through
  Backstage.
- **Cost and abuse controls:**
    - the query Lambda's reserved concurrency: 20;
    - the stage throttle: 3 requests per second, burst 10 (`infra/constructs/query-api-construct.ts`);
    - the daily question cap and the budgets (ADR-0007, ADR-0018);
    - in the Backstage backend plugin, on `/query` only: 1 question in flight per user, 10 a minute with a burst of
      5 per user, and 18 in flight in total. Over a limit: 429 with `Retry-After: 5`.

  A caller who skips Backstage skips its limits. Only the stage throttle, the reserved concurrency and the cap
  remain. AWS applies stage throttles best effort: in dev, 40 parallel requests passed a burst of 10 (D-141).
- **No WAF.** A rate-based rule counts requests, not Lambda slots, and reacts late.

## Accepted risk: confidentiality, not only cost

Read this ADR as: anyone who learns the URL can read the corpus. In effect, the corpus is public. The URL is not a
secret: it is in the Backstage configuration, browser traffic and logs.

Anyone who finds the URL can:

- ask questions and read the answers and citations from the whole indexed corpus (GitLab and Confluence text);
- post feedback to `POST /feedback`;
- continue a conversation if they hold its session id. In mode `none` the API cannot tell users apart, so
  per-user session privacy is impossible (D-122, confirmed by the owner in D-124).

The cost controls limit how much anyone can ask in a day, not what 1 answer reveals.

## Audit policy

`AUDIT_FAILURE_POLICY` (`src/modules/serving/handler.ts`) states it once:

- **Answered requests fail closed.** The audit record is written before the answer returns. If the write fails, the
  caller gets an error and no answer. This covers every request that reaches the pipeline, also one that ends in a
  typed error such as the cost cap.
- **Rejected requests log best effort.** A request the edge rejects (for example a malformed body) gets an audit
  record with outcome `rejected`. If that write fails, the original rejection still returns.

Both carry the source IP, the timestamp and the outcome. The record keeps only a SHA-256 hash of a session id, so an
audit reader cannot continue a conversation.

## Options not taken

- **A shared secret header.** Built as mode `secret-header` (ADR-0020). Not the default.
- **A private API endpoint** through an `execute-api` VPC endpoint. It needs a VPC and a route from Backstage.
- **Per-user authentication (SSO).** Out of scope. A future mode needs its own ADR (ticket 77, `needs-info`).

Adding a control later does not change the answer code path.

## Tests

`tests/architecture/query-api.architecture.test.ts` pins: no resource policy; exactly the modes `none` and `secret-header`;
no `allowedCidrs` or `aws:SourceIp` text in `infra/`, `src/`, `scripts/` or `deployment/`; no `GET` method.
`tests/silent-limits.test.ts` pins the stage numbers.

## History

- 2026-11-18: the IP allowlist was deleted; the API became public (D-48). Audit policy per request kind (D-69).
  The Jira live tier was deleted (D-47). Mode `secret-header` was added (ADR-0020, D-95).
- 2026-11-19: follow-up sessions added to the accepted risk (D-122, D-124).
- 2026-11-25: stage throttle sized to the Lambda; per-user limits in Backstage (D-139, D-141).
- 2026-11-26: the API is `REGIONAL` with TLS 1.2 or 1.3 (D-169).
- 2026-11-27: the dev console at `GET /` was deleted. `query-api.fitness.test.ts` now pins "no `GET` method"
  ([D-186](../decision-log.md#d-186)).
- 2026-11-27: the owner re-confirmed mode `none` as the default ([D-198](../decision-log.md#d-198)).
