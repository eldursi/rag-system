# ADR-0020 - The API has 2 protection modes: `none` and `secret-header`

- **Status:** accepted
- **Date:** 2026-11-27
- **Decision:** The context `apiProtection` on `RagRetrievalStack` has exactly 2 modes: `none` (the default, no authentication) and `secret-header` (the query Lambda accepts a request only when the header `x-rag-shared-secret` equals a shared secret).
- **Decided by:** owner

## Context

The default mode is `none`: the API is public and has no authentication (ADR-0019). The daily question cap is org-wide (ADR-0007): 40 questions a day by default in dev and 125 in production.

This breaks when an anonymous caller who knows the URL sends enough questions to use up the cap. Every employee then gets 429 `cost/over-cap` until 00:00 UTC. The same caller can also read the corpus.

The cost is a day without answers for all employees, caused by 1 caller who needs no credentials. The security review named this its only Blocker.

## Decision

Context `apiProtection` has exactly 2 modes. The registry is `infra/api-protection.ts`.

- **`none` (default):** the public API of ADR-0019. No secret and no protection environment variables. The owner re-confirmed this default ([D-198](../decision-log.md#d-198)).
- **`secret-header`:** the query Lambda accepts a request only when the header `x-rag-shared-secret` equals a shared secret.

**How `secret-header` works:**

- The retrieval stack creates a Secrets Manager secret (logical ID `ProxySecret`). Secrets Manager is the AWS service that stores secret values. CDK fills the secret with a random value. The operator keeps that value or sets a new one with `put-secret-value`.
- The query Lambda gets `API_PROTECTION=secret-header`, `API_PROTECTION_SECRET_ARN`, a read grant on that secret only, and the AWS Parameters and Secrets Lambda Extension. It reads the value once per cold start.
- The edge (`src/implementations/serving/lambda-handler.ts`) checks the header first: before the browser origin, the content type, the body parse, the freshness gate and the cost guard. It compares SHA-256 digests with `timingSafeEqual`, so timing does not leak the secret.
- A missing or wrong header gets 403 `request/forbidden`. On `/query` the reject is audited best effort (ADR-0019). `/feedback` gets the same check.
- If the Lambda cannot read the secret, every request fails closed, which means it is refused. The next request tries the read again.
- The Backstage backend plugin (`@internal/plugin-rag-backend`) sends the header when `rag.sharedSecret` is set. `config.d.ts` marks the key `visibility: secret`.
- An unknown mode fails synth with the list of allowed modes. An unknown `API_PROTECTION` value fails the Lambda at cold start.

**Session binding.** In `secret-header` mode only the backend plugin can call the API, so the Lambda trusts its `x-rag-user` header. It seals each conversation session for that user with a key derived from the secret (`src/modules/serving/session-binding.ts`). A new secret value invalidates old session tokens; the next question starts a new conversation.

A third mode (for example IAM, a private API or Entra ID) needs its own ADR (ticket 77).

The shared secret header is the smallest fix that stops anonymous use of the cap. It also keeps callers who know only the URL away from the corpus.

## Consequences

- With `secret-header` on, an anonymous caller cannot use up the cap. With the default `none`, that risk stays open (`docs/system/failure-modes.md`).
- It is a shared secret, not user authentication. Anyone who holds the value is trusted. The value lives in Secrets Manager and in the Backstage host configuration.
- Rejected requests still reach the Lambda: 1 invocation and a best-effort audit write each. The check removes the expensive part (DynamoDB, Bedrock), not the request.
- API Gateway admits every request. The REST API has no resource policy and no authorizer.
- Direct callers that send no header get 403 in this mode: `scripts/smoke.mjs`, the live eval (`eval/run_live_eval.mjs`) and the scheduled eval (`evalSchedule`). Run them against a `none` deployment.
- Rotation: the Lambda keeps the value it read until its execution environment ends. Both sides must hold the new value. Some 403 responses occur in between.
- `tests/architecture/query-api.architecture.test.ts` pins exactly these 2 modes: `none` deploys no secret and no protection variables; `secret-header` deploys 1 secret, the 2 variables and the read grant. `tests/architecture/env-contract.architecture.test.ts` proves that the composition root accepts the `secret-header` environment.
- We revisit this decision if the owner changes the default away from `none`, or if a third mode is needed.
