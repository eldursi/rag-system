# ADR-0019 - The query API is public and unauthenticated; no IP allowlist

- **Status:** accepted
- **Date:** 2026-11-27
- **Decision:** The query REST API has no authentication, no resource policy, no authorizer, no WAF and no IP allowlist, and context `apiProtection` defaults to `none`.
- **Decided by:** owner

## Context

The query API is a REST API on API Gateway (`REGIONAL`, TLS 1.2 or 1.3). Backstage, the company developer portal, is the intended route to it through its backend plugin. Nothing checks that a request came through Backstage, so the URL is the only thing a caller needs. The URL is not a secret: it is in the Backstage configuration, in browser traffic and in logs.

Anyone who learns the URL can:

- ask questions and read the answers and citations from the whole indexed corpus (GitLab and Confluence text);
- post feedback to `POST /feedback`;
- continue a conversation if they hold its session id. In mode `none` the API cannot tell users apart, so per-user session privacy is impossible.

The cost is a confidentiality risk, not only a cost risk: in effect, the corpus is public to anyone who finds the URL. The cost controls limit how much anyone can ask in a day, not what 1 answer reveals.

## Decision

The API has no resource policy, no authorizer and no IP allowlist. Context `apiProtection` defaults to `none` (`infra/api-protection.ts`). In that mode the Lambda checks no secret. The owner accepts the risk above, and the default `none` stands. `apiProtection` has a second mode, `secret-header`, that is not the default (see [ADR-0020](0020-api-protection-modes-none-and-secret-header.md)).

Cost and abuse controls:

- the query Lambda's reserved concurrency (the number of Lambda slots set aside for it): 20;
- the stage throttle (the request rate limit of the API stage): 3 requests per second, burst 10 (`infra/constructs/query-api-construct.ts`);
- the daily question cap and the budgets;
- in the Backstage backend plugin, on `/query` only: 1 question in flight per user, 10 a minute with a burst of 5 per user, and 18 in flight in total. Over a limit: 429 with `Retry-After: 5`.

A caller who skips Backstage skips its limits. Only the stage throttle, the reserved concurrency and the cap remain. AWS applies stage throttles best effort: in dev, 40 parallel requests passed a burst of 10.

The API has no WAF (AWS's web application firewall). A rate-based rule counts requests, not Lambda slots, and reacts late.

Audit policy (`AUDIT_FAILURE_POLICY` in `src/modules/serving/handler.ts` states it once):

- **Answered requests fail closed.** The audit record is written before the answer returns. If the write fails, the caller gets an error and no answer. This covers every request that reaches the pipeline, also one that ends in a typed error such as the cost cap.
- **Rejected requests log best effort.** A request the edge rejects (for example a malformed body) gets an audit record with outcome `rejected`. If that write fails, the original rejection still returns.

Both carry the source IP, the timestamp and the outcome. The record keeps only a SHA-256 hash of a session id, so an audit reader cannot continue a conversation.

We considered a shared secret header. It exists as mode `secret-header` and is not the default.

We considered a private API endpoint through an `execute-api` VPC endpoint. We did not choose it because it needs a VPC and a route from Backstage.

We considered per-user authentication (SSO). It is out of scope. A future mode needs its own ADR (ticket 77, `needs-info`).

## Consequences

- Anyone who has the URL can read the corpus and post feedback. Anyone who holds a session id can continue that conversation.
- The only limits for a caller who skips Backstage are the stage throttle, the reserved concurrency and the daily cap. The stage throttle is best effort.
- An answer fails when its audit write fails.
- Adding a control later does not change the answer code path.
- `tests/architecture/query-api.architecture.test.ts` pins: no resource policy; exactly the modes `none` and `secret-header`; no `allowedCidrs` or `aws:SourceIp` text in `infra/`, `src/`, `scripts/` or `deployment/`; no `GET` method. `tests/silent-limits.test.ts` pins the stage numbers.
- We revisit this decision if the owner stops accepting that anyone with the URL can read the corpus, or if SSO is decided (ticket 77).
