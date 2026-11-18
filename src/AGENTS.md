# src/ - the query Lambda

TypeScript, Node 24, ESM. One Lambda serves `POST /query` and `POST /feedback`.
Rules: see the root AGENTS.md.

## What lives here
- `core/` - entities, the `AppError` unions (`errors/errors.ts`), `Result`. It imports from no other folder.
- `modules/ports/` - the port interfaces. AWS-free.
- `modules/router/` - the Query pipeline: `Router.run` returns one `QueryOutcome` (D-69).
- `modules/answering/` - `AnswerPolicy.finalise`, the only answer gate (rule 5, D-49).
- `modules/serving/` - `handleQuery` and `handleFeedback`: the response and the audit record are 2 projections of one outcome.
- `adapters/` - AWS code: `bedrock/`, `dynamo/`, `cloudwatch/`, `serving/` (the HTTP edge). `fake/` holds test doubles; a fake is not a production adapter (ADR-0012).
- `compose.ts` - the only file that names adapters (rule 3). `createProductionApp` wires from env; `createFakeRouter` wires fakes.

## Entry points
- Lambda: `adapters/serving/entry.ts` → `adapters/serving/lambda-handler.ts` → `modules/serving/handler.ts`.
- Pipeline (`modules/router/router.ts`): freshness gate → cost guard → exact lookup → generate → Answer policy.

## Seams
- `AnswerGenerationPort` is the only real seam. `RETRIEVAL_BACKEND` selects `S3VectorsRetrieval` (target, ADR-0017) or `BedrockRetrieval` (legacy, ticket 25).
- Both S3 Vectors paths share `adapters/bedrock/knowledge-base-retrieval.ts`: search settings and the one result-to-Passage mapping (D-68).
- Every other port has one production adapter and one fake.

## Tests that pin the rules
- `adapters/bedrock/answer-generation-seam.test.ts` - every engine returns the same Draft (D-68).
- `modules/answering/answer-policy.test.ts` - grounding fails closed; the answerability judge fails open (rule 5).
- `modules/serving/handler.test.ts` - no internal detail reaches the caller (D-36); the audit write fails closed (ADR-0019).
- `adapters/dynamo/source-record.contract.test.ts`, `adapters/bedrock/retrieval-parameters.contract.test.ts` - the files in `../contracts/`.
- `../tests/fitness/no-aws-in-core`, `adapters`, `wiring`, `query-response-contract` (`*.fitness.test.ts`) - layering and wiring.

## Gotchas
- A new error kind goes in `errors.ts`, `APP_ERROR_KINDS`, both `switch` blocks in `modules/serving/handler.ts`, and `../contracts/query-response.contract.json`.
- A new response field goes on `QueryOutcome` first, then into the projection that reads it.
- Only the operator pause blocks; a stale index answers and warns (D-75).
- Exact-lookup hits are `related` links, never citations (D-53).
- Module tests can import `adapters/fake/`; production module code cannot.
- The query Lambda times out at 25 s; the edge keeps `QUERY_DEADLINE_AUDIT_RESERVE_MS` (4 s) for the audit write (D-33).
