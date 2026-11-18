# Adapters

Adapters hold the AWS/SaaS specifics behind the `src/modules/ports` interfaces. **AWS SDK
types live only here** (invariant #2) - never in `core` or `modules`.

## Present now

- `fake/` - in-memory test doubles for every port. A fake is **not** a production adapter
  (ADR-0012); it never counts toward the "real seam" rule.
- `bedrock/` - `BedrockRetrieval` (`AnswerGenerationPort`, legacy, deleted by ticket 25). **Built ahead of the bake-off gate on
  explicit user instruction** (the gate normally blocks this - ADR-0011/0013). De-risked: written
  against the *verified* SDK shapes (`@aws-sdk/client-bedrock-agent-runtime` 3.1073.0, Step 0
  §5b), `MANAGED`-default + optional `CUSTOM` `modelArn` so it survives either bake-off outcome
  (#7), bounded `maxAgentIteration` via `buildAgenticConfig` (#5), and tested **only with a mock
  client - zero live AWS calls** (ADR-0013). It generates through `AgenticRetrieveStream`; its
  plain `Retrieve` lane was removed by ticket 47 (D-68).
  **Pending (console-gated):** a live integration test against a real KB.
- `bedrock/` - `GuardrailsGrounding` (`GroundingPort`). Same gate-override + de-risking as above
  (verified `@aws-sdk/client-bedrock-runtime` 3.1073.0 `ApplyGuardrail` shapes, mock-tested, zero
  live calls). BLOCK-only (ADR-0008): any intervention → `grounded:false` → AnswerPolicy graceful
  refusal; fails CLOSED if contextual grounding didn't actually run. **Pending (gate/eval):**
  provisioning the guardrail + calibrating the grounding threshold (ADR-0002); and RELEVANCE-filter
  support needs the query threaded through the port.
- `dynamo/` - `DynamoExactLookup` (`ExactLookupPort`) + `DynamoCostGuard` (`CostGuardPort`). Same
  gate-override + de-risking (verified `@aws-sdk/lib-dynamodb` 3.1073.0 `BatchGet` / `TransactWrite`,
  mock-tested, zero live calls). ExactLookup: composite key `kind#value`; a miss is omitted (Router
  supplements with Retrieve), a backend failure returns `lookup/backend-unavailable` (Router
  hard-fails - no semantic fallback on failure). CostGuard: ONE atomic transaction (kill-switch
  ConditionCheck + capped daily counter) = org-wide query-count cap (ADR-0005/0007). Every fresh
  guarded execution consumes an allowance; a request key is audit correlation only. No per-team or
  reserve/reconcile. **Pending (gate):** live DynamoDB transaction evidence and the real cap number.
- `cloudwatch/` - `CloudWatchAuditLog` (`AuditLogPort`). Verified `@aws-sdk/client-cloudwatch-logs`
  3.1073.0 (`PutLogEvents`, no sequence token; lazy stream create), mock-tested, zero live calls.
  Fails CLOSED - a rejected/failed write surfaces `audit/backend-unavailable` so the handler 502s
  (ADR-0009 immutable audit substitute for the no-SSO MVP). **Pending (gate):** the log group/IAM.
- `serving/` - `makeApiGatewayHandler` (API Gateway REST → `handleQuery`) + `entry.ts` (Lambda
  entrypoint wiring `createProductionApp` from env). There is no IP allowlist: the API is public
  (ADR-0019). **Pending (gate):** deploy.

GitLab (and Confluence/attachment) ingestion has no TS port - `IngestionSourcePort` was deleted
2026-07-17 (owner-confirmed): it had zero production adapters and no `compose.ts` wiring. Python
owns ingestion end-to-end (`ingestion/gitlab_export/`, `ingestion/confluence_export/`,
`ingestion/attachment_extract/`), with its own `KbSync`/`ObjectStore` seam in
`ingestion/common/ports.py`.

`AnswerGenerationPort` (was `RetrievalPort` until D-68) has **two** production adapters -
`BedrockRetrieval` (legacy Managed KB) and `S3VectorsRetrieval` (the target S3 Vectors engine,
RetrieveAndGenerate, ADR-0017), selected by `RETRIEVAL_BACKEND` - so it **is a real seam**
(ADR-0012/0017; a fake never counts). The fitness check enforces both, and both pass one seam
suite, `bedrock/answer-generation-seam.test.ts`. Both S3 Vectors paths (RetrieveAndGenerate now,
Converse in ticket 16) build on one in-process module, `bedrock/knowledge-base-retrieval.ts`: the
vector search settings, the one mapping from a Knowledge Base result to a Passage (object key,
score where the API returns one) and the plain `Retrieve` call.
