# ADR-0020 - API protection modes: none and secret-header; the secret header is the control for anonymous cap exhaustion

- **Status:** accepted (2026-11-18)
- **Supersedes:** nothing.
- **Amends:** the Consequences of [ADR-0019](0019-public-unauthenticated-query-api-no-ip-allowlist.md).
  ADR-0019 named the shared secret header as the cheapest control and left it as a follow-up of the
  `apiProtection` switch (D-63). This ADR builds it as a second mode.
- **Decision log:** D-95.

## Context

The cost cap is org-wide (ADR-0005, ADR-0007) and 10 questions a day by default. In mode `none` the
API is public (ADR-0019), so 10 anonymous requests use up the cap and every employee gets 429
`cost/over-cap` until 00:00 UTC. The adversarial system review of 2026-11-18 rates this its only
Blocker (B1). Its smallest fix is the secret header that ADR-0019 already names. The same header
also keeps callers who only know the URL away from the corpus (review H1) and from the paid path.

## Decision

`apiProtection` (CDK context on `RagRetrievalStack`, registry `infra/api-protection.ts`) has exactly
2 modes:

- **`none`** (default): the ADR-0019 behaviour. No secret, no protection environment variables.
- **`secret-header`**: the query Lambda accepts a request only when the header
  `x-rag-proxy-secret` equals the secret.
  - The retrieval stack creates a Secrets Manager secret (logical ID `ProxySecret`). CDK fills it
    with a random value; the operator keeps it or sets a new one with `put-secret-value`, the
    same pattern as `GitlabToken`.
  - The query Lambda gets `API_PROTECTION=secret-header` and `API_PROTECTION_SECRET_ARN`, a read
    grant on that secret only, and the AWS Parameters and Secrets Lambda Extension layer. It reads
    the value once per cold start through the extension, so the bundle needs no new SDK client.
  - The edge (`src/adapters/serving/lambda-handler.ts`) checks the header first, before the origin
    check, the body parse, the freshness gate and the cost guard. The comparison is constant time
    (SHA-256 of both values, then `timingSafeEqual`).
  - A missing or wrong header gets 403 `request/forbidden`. On `/query` the reject is audited best
    effort, like every other edge reject (ADR-0019 audit policy). `/feedback` is checked the same
    way and writes nothing.
  - If the secret cannot be read, every request fails (fail closed), and the next request retries
    the read.
- **Backstage side:** the backend plugin (`@internal/plugin-rag-backend`) sends the header whenever
  `rag.proxySecret` is set. `config.d.ts` marks the key `visibility: secret`.

An unknown mode still fails synth with the allowed list, and an unknown `API_PROTECTION` value fails
the Lambda at cold start.

## Consequences

- With `secret-header` on, an anonymous caller cannot spend the cap. The Blocker (B1) and S2 in
  `docs/system/failure-modes.md` are mitigated when the mode is enabled. With the default `none`
  they stay open.
- It is a shared secret, not user authentication. Anyone who holds the value is trusted. The value
  lives in Secrets Manager and in the Backstage host's configuration.
- Rejected requests still reach the Lambda and still cost an invocation and a best-effort audit
  write (review H4). The header removes the expensive part (DynamoDB, Bedrock), not the request.
- The query console (`GET /`, dev only) sends no secret, so in this mode its questions get 403.
  So do the other direct callers that do not send the header yet: `scripts/smoke.mjs`, the live
  eval (`eval/run_live_eval.mjs`) and the opt-in scheduled evaluation (`evalSchedule`, D-83).
  Teaching them the header is open work; until then run them against a `none` deployment.
- Rotation: the Lambda keeps the value it read until the execution environment ends. Both sides
  must hold the new value; expect 403s in between.
- The REST API still has no resource policy and no authorizer. API Gateway admits every request;
  the check is in the Lambda.
- `tests/fitness/query-api.fitness.test.ts` pins exactly these 2 modes: `none` deploys no secret and
  no protection variables; `secret-header` deploys 1 secret, the 2 variables and the read grant.
  `tests/fitness/env-contract.fitness.test.ts` proves the composition root accepts the
  secret-header environment.
- The target account's own access pattern (for example IAM or a private API) is still unknown. It
  would be a third mode with its own ADR (ticket 52).
