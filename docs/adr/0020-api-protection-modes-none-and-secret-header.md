# ADR-0020 - API protection modes: `none` and `secret-header`

- **Status:** accepted (2026-11-18). Rewritten 2026-11-27 to state the current rule.
- **Related:** [ADR-0019](0019-public-unauthenticated-query-api-no-ip-allowlist.md). The owner re-confirmed `none`
  as the default on 2026-11-27 ([D-198](../decision-log.md#d-198)).

## Rule today

Context `apiProtection` on `RagRetrievalStack` has exactly 2 modes. The registry is `infra/api-protection.ts`.

- **`none` (default):** the public API of ADR-0019. No secret and no protection environment variables.
- **`secret-header`:** the query Lambda accepts a request only when the header `x-rag-shared-secret` equals a
  shared secret.

**How `secret-header` works:**

- The retrieval stack creates a Secrets Manager secret (logical ID `ProxySecret`). CDK fills it with a random value.
  The operator keeps that value or sets a new one with `put-secret-value`.
- The query Lambda gets `API_PROTECTION=secret-header`, `API_PROTECTION_SECRET_ARN`, a read grant on that secret
  only, and the AWS Parameters and Secrets Lambda Extension. It reads the value once per cold start.
- The edge (`src/implementations/serving/lambda-handler.ts`) checks the header first: before the browser origin, the
  content type, the body parse, the freshness gate and the cost guard. It compares SHA-256 digests with
  `timingSafeEqual`, so timing does not leak the secret.
- A missing or wrong header gets 403 `request/forbidden`. On `/query` the reject is audited best effort
  (ADR-0019). `/feedback` gets the same check.
- If the Lambda cannot read the secret, every request fails closed. The next request tries the read again.
- The Backstage backend plugin (`@internal/plugin-rag-backend`) sends the header when `rag.sharedSecret` is set.
  `config.d.ts` marks the key `visibility: secret`.
- An unknown mode fails synth with the list of allowed modes. An unknown `API_PROTECTION` value fails the Lambda at
  cold start.

**Session binding.** In `secret-header` mode only the backend plugin can call the API, so the Lambda trusts its
`x-rag-user` header. It seals each conversation session for that user with a key derived from the secret
(`src/modules/serving/session-binding.ts`). A new secret value invalidates old session tokens; the next question
starts a new conversation.

## Why

The daily cap is org-wide (ADR-0007): 40 questions a day by default in dev, 125 in production. In mode `none`,
anonymous callers can use up the cap, and every employee then gets 429 `cost/over-cap` until 00:00 UTC. The shared
secret header is the smallest fix. It also keeps callers who know only the URL away from the corpus.

## Consequences

- With `secret-header` on, an anonymous caller cannot use up the cap. With the default `none`, that risk stays open
  (`docs/system/failure-modes.md`).
- It is a shared secret, not user authentication. Anyone who holds the value is trusted. The value lives in
  Secrets Manager and in the Backstage host configuration.
- Rejected requests still reach the Lambda: 1 invocation and a best-effort audit write each. The check removes the
  expensive part (DynamoDB, Bedrock), not the request.
- Direct callers that send no header get 403 in this mode: `scripts/smoke.mjs`, the live eval
  (`eval/run_live_eval.mjs`) and the scheduled eval (`evalSchedule`). Run them against a `none` deployment.
- Rotation: the Lambda keeps the value it read until its execution environment ends. Both sides must hold the new
  value. Expect some 403 responses in between.
- API Gateway admits every request. The REST API still has no resource policy and no authorizer.
- A third mode (for example IAM, a private API or Entra ID) needs its own ADR (ticket 77).

## Tests

`tests/architecture/query-api.architecture.test.ts` pins exactly these 2 modes: `none` deploys no secret and no protection
variables; `secret-header` deploys 1 secret, the 2 variables and the read grant.
`tests/architecture/env-contract.architecture.test.ts` proves that the composition root accepts the `secret-header`
environment.

## History

- 2026-11-18: built as the second mode of the `apiProtection` switch (D-63, D-95). It answered the review's only
  Blocker (B1): anonymous use of the cap.
- 2026-11-19: the secret also binds a conversation session to the Backstage user (D-122).
- 2026-11-26: the default dev cap became 40, not 10 (D-177).
- 2026-11-27: the dev console at `GET /` was deleted, with its same-origin allowance
  ([D-186](../decision-log.md#d-186)).
- 2026-11-27: the owner re-confirmed `none` as the default ([D-198](../decision-log.md#d-198)).
