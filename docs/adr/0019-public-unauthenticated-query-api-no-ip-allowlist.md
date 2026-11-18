# ADR-0019 - The query API is public and unauthenticated; the IP allowlist is removed

- **Status:** accepted (owner decision, 2026-11-18)
- **Supersedes:** [ADR-0009](0009-no-sso-ip-allowlist-for-query.md) (no SSO; IP allowlist for
  `/query`). The audit requirement of ADR-0009 is replaced by the policy per request kind below.
- **Decision log:** D-48; audit policy per request kind amended by D-69 (2026-11-18).

## Decision

Delete the IP allowlist. The API Gateway REST API has no resource policy, the `allowedCidrs`
configuration key no longer exists, and `scripts/deploy-dev.sh` no longer detects the caller's IP.
The API stays public and unauthenticated. The owner chose this on 2026-11-18.

Backstage is the intended route to the API. It is **not an enforced boundary**: nothing in the
system checks that a request came through Backstage.

What stays: Lambda reserved concurrency, stage throttling, the daily query-count cap and the AWS
Budgets circuit breaker (ADR-0007, ADR-0018). These bound cost and abuse.

## Accepted risk: confidentiality, not only cost

A public, unauthenticated API is a **confidentiality risk**. Anyone who finds the URL can:

- ask questions and read answers and Citations from the whole approved corpus (GitLab and Confluence
  text, and Jira when it is enabled). The corpus is employee-readable (ADR-0010), but the caller
  does not need to be an employee;
- post feedback to `POST /feedback`.

The cost controls above limit how much anyone can ask per day. They do not limit what any one
question can reveal. The API URL is not a secret: it appears in the Backstage configuration, in
browser network traffic and in logs. The exposure is not reversible for content a caller has
already copied.

The owner has accepted this risk for now. A security reviewer must read this ADR as "the corpus is
effectively public to anyone who learns the URL".

## Audit policy

The audit requirement of ADR-0009 ("every request is logged") is replaced by this policy per
request kind:

- **Answered requests fail closed.** The system writes the audit record before it returns an
  answer. If the audit write fails, the caller gets an error and no answer. No audit means no answer.
  This covers every request that reaches the Query pipeline, including one that ends in a typed
  error (cost cap, freshness pause, timeout): it returns the audit error instead (D-69).
- **Rejected requests are logged best effort.** A request that the edge rejects (for example a
  malformed body) gets an audit record with outcome `rejected`. If that write fails, the system
  still returns the original rejection (a 400 stays a 400). No data was accessed, so a missing
  record is acceptable.

One function builds both kinds of record, and the policy is stated once in code
(`AUDIT_FAILURE_POLICY`, `src/modules/serving/handler.ts`). Both kinds of record carry the source IP, the timestamp and the outcome. Without an allowlist the
source IP is the only caller attribute, and it is coarse.

## Options considered and rejected for now

Both options are cheap enough to add later. The owner chose to keep the API public (2026-11-18).

- **Shared secret header.** The Backstage proxy adds a secret header and the API checks it. This is
  the cheapest available control. It is a shared secret, not user authentication: it keeps out
  callers who only know the URL. It adds a secret to store and rotate, and a check in the Lambda or
  an authorizer. Authentication of users stays out of scope.
- **Private API Gateway endpoint.** Make the API a private REST API and reach it through an
  `execute-api` VPC endpoint
  ([AWS documentation](https://docs.aws.amazon.com/apigateway/latest/developerguide/apigateway-private-apis.html)).
  This removes the public path. It needs a VPC and a route from Backstage into that VPC, and the
  console served at `GET /` is no longer reachable from outside it.

Not considered: per-user authentication (SSO). It remains out of scope (owner decision 2026-11-18).

## Consequences

- No source-network configuration is needed to deploy, smoke test or run the live eval.
  A `403` from the API now means something in front of it refuses the request.
- Ticket 52 added the `apiProtection` switch (D-63) with the single mode `none`, which is this ADR's
  behaviour. A second mode is a follow-up ticket. The switch can enable one of
  the rejected options above. It needs its own ADR and changes the fitness test
  `tests/fitness/query-api.fitness.test.ts`, which pins "no resource policy" today.
- **Amended by [ADR-0020](0020-api-protection-modes-none-and-secret-header.md) (D-95,
  2026-11-18):** the shared secret header above is now the `apiProtection` mode `secret-header`.
  The default stays `none`, which is this ADR's behaviour. In `secret-header` mode a `403
  request/forbidden` comes from the Lambda itself, and the query-api fitness test pins both modes.
  The resource-policy pin is unchanged: the check lives in the Lambda, not in a policy.
- **Reversal:** adding either control later does not change the application code path for answers.
- The `query-api` fitness test now asserts that the REST API has no resource policy and that no
  `allowedCidrs` or `aws:SourceIp` text remains in `infra/`, `src/`, `scripts/` or `deployment/`.
