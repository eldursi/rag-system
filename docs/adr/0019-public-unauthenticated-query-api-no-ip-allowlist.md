# ADR-0019 - The query API is public and unauthenticated; the IP allowlist is removed

- **Status:** accepted (owner decision, 2026-11-18)
- **Decision log:** D-48. D-69 (2026-11-18) amended the audit policy for each kind of request.

## Decision

We delete the IP allowlist. The API Gateway REST API has no resource policy. The `allowedCidrs`
configuration key no longer exists. `scripts/deploy-dev.sh` no longer detects the IP address of the caller.
The API stays public, and it needs no authentication. The owner chose this on 2026-11-18.

Backstage is the intended route to the API. It is **not an enforced boundary**. Nothing in the
system checks that a request came through Backstage.

These controls stay: the reserved concurrency of the Lambda, the throttling of the stage, the daily cap on the number of queries and the AWS
Budgets circuit breaker (ADR-0007, ADR-0018). They limit cost and abuse.

## Accepted risk: confidentiality, not only cost

A public API with no authentication is a **risk to confidentiality**. Anyone who finds the URL can do these things:

- Ask questions, and read the answers and the Citations (the source passages that an answer points to) from the whole approved corpus. That is the text of GitLab and Confluence, and Jira when it is enabled. Employees can read the corpus (ADR-0010). But the caller
  does not need to be an employee.
- Post feedback to `POST /feedback`.

The cost controls above limit how much anyone can ask in one day. They do not limit what one
question can reveal. The API URL is not a secret. It appears in the Backstage configuration, in
the network traffic of the browser and in logs. We cannot undo the exposure of content that a caller has
already copied.

The owner has accepted this risk for now. A security reviewer must read this ADR as "anyone who learns the URL can read the corpus. In effect, the corpus is public."

## Audit policy

The audit policy for each kind of request:

- **Answered requests fail closed.** The system writes the audit record before it returns an
  answer. If the audit write fails, the caller gets an error and no answer. No audit means no answer.
  This covers every request that reaches the Query pipeline. That includes a request that ends in a typed
  error (cost cap, freshness pause, timeout). Such a request returns the audit error instead (D-69).
- **Rejected requests are logged on a best-effort basis.** The edge may reject a request, for example because the body is malformed. That request gets an audit record with the outcome `rejected`. If that write fails, the system
  still returns the original rejection (a 400 stays a 400). The request accessed no data, so we accept a missing
  record.

One function builds both kinds of record. The code states the policy once (`AUDIT_FAILURE_POLICY`, `src/modules/serving/handler.ts`). Both kinds of record carry the source IP, the timestamp and the outcome. Without an allowlist, the
source IP is the only attribute of the caller, and it is coarse.

## Options considered and rejected for now

Both options are cheap enough to add later. The owner chose to keep the API public (2026-11-18).

- **A header with a shared secret.** The Backstage proxy adds a secret header, and the API checks it. This is
  the cheapest control that we have. It is a shared secret. It does not authenticate users. It keeps out
  callers who know only the URL. It adds a secret that we must store and rotate. It also adds a check in the Lambda or
  in an authorizer. Authentication of users stays out of scope.
- **A private API Gateway endpoint.** We make the API a private REST API. We reach it through an
  `execute-api` VPC endpoint
  ([AWS documentation](https://docs.aws.amazon.com/apigateway/latest/developerguide/apigateway-private-apis.html)).
  (A VPC is a private network in AWS.) This removes the public path. It needs a VPC and a route from Backstage into that VPC. The
  console that we serve at `GET /` is then no longer reachable from outside the VPC.

We did not consider authentication for each user (SSO). It remains out of scope (owner decision 2026-11-18).

## Consequences

- We need no configuration of the source network to deploy, to run a smoke test or to run the live eval.
  A `403` from the API now means that something in front of the API refuses the request.
- Ticket 52 added the `apiProtection` switch (D-63) with one mode, `none`. This mode is the behaviour of this ADR. A second mode is a follow-up ticket. The switch can enable one of
  the options above that we rejected. That needs its own ADR. It also changes the fitness test
  `tests/fitness/query-api.fitness.test.ts`, which today pins "no resource policy".
- **Amended by [ADR-0020](0020-api-protection-modes-none-and-secret-header.md) (D-95,
  2026-11-18):** the header with a shared secret above is now the `apiProtection` mode `secret-header`.
  The default stays `none`, which is the behaviour of this ADR. In `secret-header` mode, a `403
  request/forbidden` comes from the Lambda itself. The query-api fitness test pins both modes.
  The pin on the resource policy does not change: the check lives in the Lambda, not in a policy.
- **Reversal:** if we add either control later, the code path for answers does not change.
- The `query-api` fitness test now asserts that the REST API has no resource policy. It also asserts that no
  `allowedCidrs` or `aws:SourceIp` text remains in `infra/`, `src/`, `scripts/` or `deployment/`.

## Amendment - 2026-11-18 - no Jira in the corpus

The decision stands. The text above stays as written. The words "and Jira when it is enabled" in the accepted
risk no longer apply. The Jira live tier is deleted (D-47), so the API reads only the indexed GitLab and
Confluence text. `tests/no-live-tier.test.ts` keeps the tier out.

## Amendment - 2026-11-19 - conversation sessions (D-122)

The decision stands. Ticket 70 added follow-up questions (D-120). A follow-up continues a Bedrock session.
In mode `none` the API cannot tell users apart. Anyone can send any `x-rag-user` header.
So in mode `none` per-user session privacy is impossible. Whoever holds a session id can continue that
conversation and read its answers. This adds to the accepted risk above. The owner confirmed the addition on 2026-11-19 (D-124).
The audit record keeps only a SHA-256 of the session id (D-122). So an audit reader cannot continue a conversation.
Mode `secret-header` (ADR-0020) binds each session to the signed-in Backstage user.

## Amendment - 2026-11-25 - stage throttle sized to the Lambda, per-user limits in Backstage (D-139)

The decision stands. The owner decided on 2026-11-25 how the stage throttle in "These controls stay" is sized,
and added limits for each user on the intended route.

1. **Stage throttle: 3 requests per second, burst 10** (was 20 and 40; burst 20 on 2026-11-25 until the live check, D-141). The query Lambda has 20 reserved slots
   (ADR-0007). An answer holds a slot for about 6 s, so 20 slots serve about 20 / 6 = 3 questions per second.
   The burst is half the slot count. A steady overrun gets a clean API Gateway 429 with a contract body. AWS
   calls stage throttles targets, not guaranteed ceilings, and the live check proved it: 40 parallel requests
   passed both burst 20 and burst 10, and the Lambda throttled (HTTP 500). The Backstage backend's total of 18
   and its 1 retry of that 500 protect the Backstage route (D-141).
   `[VERIFY]` the `QueryFn` Duration p95 after real use, then set the rate to 20 / p95. Raise the rate,
   the burst and the reserved concurrency together.
2. **Per-user limits in the Backstage backend plugin**, on `/query` only: 1 question in flight per user,
   a token bucket of 10 per minute with burst 5 per user, and 18 in flight in total (2 slots stay for other
   callers). Over a limit: 429 with `Retry-After: 5`, and the API is not called. A closed browser tab aborts
   the upstream call. API Gateway does not stop a Lambda that is already running, so a closed question frees its user at once but keeps its place in the total of 18 for 30 s (the query Lambda times out after 25 s) (D-141). The counts are in memory, per backend process. In mode `none` a caller who skips
   Backstage skips these limits; only the stage throttle, the reserved concurrency and the daily cap remain.
3. **No WAF.** The owner rejected a WAF rate-based rule for now: it counts requests, not slots, and reacts late.

Test: `tests/silent-limits.test.ts` pins the stage numbers;
`frontend/packages/backstage-plugin-rag-backend/test/router.test.ts` pins the limits and the abort.

Update (2026-11-25, D-141): the numbers above are deployed in dev. The burst was lowered to 10 and the Backstage backend retries a gateway 500 once, then returns 503. A `THROTTLED` gateway response returns 429 with a contract body.
