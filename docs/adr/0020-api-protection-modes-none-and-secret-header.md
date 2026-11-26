# ADR-0020 - API protection modes: none and secret-header; the secret header is the control for anonymous cap exhaustion

- **Status:** accepted (2026-11-18)
- **Supersedes:** nothing.
- **Amends:** the Consequences of [ADR-0019](0019-public-unauthenticated-query-api-no-ip-allowlist.md).
  ADR-0019 named the header with a shared secret as the cheapest control. It left it as a follow-up of the
  `apiProtection` switch (D-63). This ADR builds it as a second mode.
- **Decision log:** D-95.

## Context

The cost cap is org-wide (ADR-0005, ADR-0007). By default it allows 10 questions a day (40 since D-177). In mode `none`, the
API is public (ADR-0019). So 10 anonymous requests use up the cap, and every employee gets a 429
`cost/over-cap` until 00:00 UTC. The adversarial system review of 2026-11-18 rates this as its only
Blocker (B1). The smallest fix is the secret header that ADR-0019 already names. The same header
also keeps callers who know only the URL away from the corpus (review H1) and from the path that costs money.

## Decision

`apiProtection` (CDK context on `RagRetrievalStack`, registry `infra/api-protection.ts`) has exactly
2 modes:

- **`none`** (default): the behaviour of ADR-0019. It has no secret and no environment variables for protection.
- **`secret-header`**: the query Lambda accepts a request only when the header
  `x-rag-proxy-secret` equals the secret.
  - The retrieval stack creates a Secrets Manager secret (logical ID `ProxySecret`). CDK fills it
    with a random value. The operator keeps that value, or sets a new one with `put-secret-value`. This is the
    same pattern as `GitlabToken`.
  - The query Lambda gets `API_PROTECTION=secret-header` and `API_PROTECTION_SECRET_ARN`. It gets a read
    grant on that secret only. It also gets the AWS Parameters and Secrets Lambda Extension layer. It reads
    the value once for each cold start through the extension, so the bundle needs no new SDK client. (A cold start is the first run of a new Lambda instance.)
  - The edge (`src/adapters/serving/lambda-handler.ts`) checks the header first. It does this before the check of the origin, the parse of the body, the freshness gate and the cost guard. The comparison takes the same time for every input. It uses a SHA-256 hash of both values, then `timingSafeEqual`. This stops an attacker from learning the secret by measuring the time.
  - A header that is missing or wrong gets a 403 `request/forbidden`. On `/query`, the system audits the reject
    on a best-effort basis, like every other reject at the edge (the audit policy of ADR-0019). `/feedback` gets the same
    check and writes nothing.
  - If the system cannot read the secret, every request fails (it fails closed). The next request tries
    the read again.
- **Backstage side:** the backend plugin (`@internal/plugin-rag-backend`) sends the header whenever
  `rag.proxySecret` is set. `config.d.ts` marks the key `visibility: secret`.

An unknown mode still makes synth fail, and the error shows the list of allowed modes. An unknown `API_PROTECTION` value makes
the Lambda fail at cold start.

## Consequences

- With `secret-header` on, an anonymous caller cannot use up the cap. The Blocker (B1) and S2 in
  `docs/system/failure-modes.md` are mitigated when the mode is on. With the default `none`,
  they stay open.
- It is a shared secret. It does not authenticate users. The system trusts anyone who holds the value. The value
  lives in Secrets Manager and in the configuration of the Backstage host.
- Rejected requests still reach the Lambda. They still cost one invocation and a best-effort audit
  write (review H4). The header removes the expensive part (DynamoDB, Bedrock). It does not remove the request.
- The query console (`GET /`, dev only) sends no secret. So in this mode its questions get 403.
  The same is true for the other direct callers that do not send the header yet: `scripts/smoke.mjs`, the live
  eval (`eval/run_live_eval.mjs`) and the optional scheduled evaluation (`evalSchedule`, D-83).
  Work to teach them the header is still open. Until then, run them against a deployment with mode `none`.
- Rotation: the Lambda keeps the value that it read until its execution environment ends. Both sides
  must hold the new value. Expect some 403 responses in between.
- Amendment 2026-11-19 (D-122): the secret has a second use. In this mode only the backend plugin can
  call the API, so the Lambda trusts its `x-rag-user` header. It seals each conversation session for
  that user with a key derived from the secret. A new secret value makes old session tokens invalid.
  The next question then starts a new conversation; no request fails.
- The REST API still has no resource policy and no authorizer. API Gateway admits every request.
  The check is in the Lambda.
- `tests/fitness/query-api.fitness.test.ts` pins exactly these 2 modes. Mode `none` deploys no secret and
  no variables for protection. Mode `secret-header` deploys 1 secret, the 2 variables and the read grant.
  `tests/fitness/env-contract.fitness.test.ts` proves that the composition root (the one place where the code wires its parts together) accepts the
  environment of `secret-header`.
- We still do not know the access pattern of the target account (for example IAM or a private API). It
  would be a third mode with its own ADR (ticket 52).
