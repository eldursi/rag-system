# src/ - the query Lambda and the feedback email Lambda

TypeScript, Node 24, ESM. The query Lambda serves `POST /query` and `POST /feedback`. A 2nd Lambda, `FeedbackNotifyFn`, reads the FeedbackTable stream and sends the thumbs-down email (D-167).
Rules: see the root AGENTS.md.

## What lives here
- `core/` - entities, the `AppError` unions (`errors/errors.ts`), `Result`. It imports from no other folder.
- `modules/ports/` - the port interfaces. AWS-free.
- `modules/router/` - the Query pipeline: `Router.run` returns one `QueryOutcome` (D-69).
- `modules/answering/` - `AnswerPolicy.finalise`, the only answer gate (rule 5, D-49).
- `modules/serving/` - `handleQuery` and `handleFeedback`: the response and the audit record are 2 projections of one outcome.
- `adapters/` - AWS code: `bedrock/`, `s3vectors/` (the hybrid retriever, D-180), `dynamo/`, `cloudwatch/`, `serving/` (the HTTP edge), `notify/` (the stream Lambda: entry point and stream parser) and `sns/` (the ops-topic publisher).
  `fake/` holds test doubles; a fake is not a production adapter (ADR-0012).
- `adapters/secrets/extension-secret.ts` - reads the `secret-header` value once per cold start through the
  Parameters and Secrets Lambda Extension; a failed read is not kept (ADR-0020, D-95).
- `adapters/aws-client-config.ts` - the one region and the retry budgets: 1 attempt for writes and model calls, 3 for
  the DynamoDB read client (`makeDynamoReadClient`: kill switch, freshness; D-86, D-138).
  `adapters/bedrock/client.ts` pins the Rerank client to eu-central-1 (D-100).
- `adapters/bedrock/converse-generation.ts` - `ConverseGeneration`, the default path since D-180: retrieve, optional Rerank, Converse with the
  input-output guardrail, and follow-ups from the conversation store (D-100, D-180).
- `adapters/s3vectors/hybrid-retrieval.ts` - `hybridRetriever`, the default retriever (`RETRIEVAL_MODE=hybrid`, D-180): 1 embedding with
  the KB's model, then 1 S3 Vectors `QueryVectors` with a vector and a keyword (BM25) part. While the full-text field builds, it
  runs vector-only and the audit record says `hybridFallback`. `RETRIEVAL_MODE=semantic` uses the KB `Retrieve` (`semanticRetriever`).
- `adapters/dynamo/dynamo-conversation-store.ts` - `DynamoConversationStore`, the `ConversationStorePort` adapter: 1 item per
  session in `ConversationTable`, the last 3 turns, TTL 24 h, `GetItem` and `PutItem` only (D-180).
- `compose.ts` - the composition root of the query Lambda (rule 3 names 2 roots; the other is `adapters/notify/feedback-notify-entry.ts`). `createProductionApp` wires from env; `createFakeRouter` wires fakes.
  It reads env only through `readConfig`, built from `../contracts/query-lambda-env.contract.json` (D-104).
  A new variable goes in that file first.

## Entry points
- Lambda: `adapters/serving/entry.ts` → `adapters/serving/lambda-handler.ts` → `modules/serving/handler.ts`.
- 2nd Lambda, `FeedbackNotifyFn` (D-167): `adapters/notify/feedback-notify-entry.ts` → `modules/serving/feedback-notify.ts`. It has its own composition root. It reads its own env vars (`CAP_TABLE_NAME`, `OPS_TOPIC_ARN`, `FEEDBACK_TABLE_NAME`, `FEEDBACK_NOTIFY_DAILY_MAX`), not the query Lambda contract (D-104). It uses the port `modules/ports/feedback-notify-port.ts`, `adapters/dynamo/dynamo-notify-cap.ts` and `adapters/sns/sns-ops-notifier.ts`.
- Edge order (`lambda-handler.ts`): in mode `secret-header`, the `x-rag-proxy-secret` check (403 `request/forbidden`), then the origin check, then the body parse (ADR-0020).
- Pipeline (`modules/router/router.ts`): freshness gate → cost guard → exact lookup → generate → Answer policy.

## Seams
- `AnswerGenerationPort` is the only real seam. One engine, the classic KB on S3 Vectors (ADR-0017, D-127).
  `GENERATION_PATH` selects `ConverseGeneration` (the default since D-180) or `S3VectorsRetrieval` (RetrieveAndGenerate, the rollback, D-100).
  On the Converse path, `RETRIEVAL_MODE` selects the retriever: `hybrid` (the default) or `semantic` (D-180).
- Both S3 Vectors adapters share `adapters/bedrock/knowledge-base-retrieval.ts`: search settings and the one result-to-Passage mapping (D-68).
  The hybrid retriever maps each vector through the same `toPassage` (D-180).
- Every other port has one production adapter and one fake.

## Tests that pin the rules
- `adapters/bedrock/answer-generation-seam.test.ts` - every engine returns the same Draft (D-68).
- `modules/answering/answer-policy.test.ts` - grounding fails closed; the answerability judge fails open (rule 5).
- `modules/serving/handler.test.ts` - no internal detail reaches the caller (D-36); the audit write fails closed (ADR-0019).
- `adapters/dynamo/source-record.contract.test.ts` - `../contracts/source-record.contract.json`.
- `adapters/serving/lambda-handler.test.ts`, `../tests/api-protection.test.ts` - the 2 `apiProtection` modes (D-95).
- `../tests/fitness/no-aws-in-core`, `adapters`, `wiring`, `query-response-contract` (`*.fitness.test.ts`) - layering and wiring.
- `../tests/fitness/env-contract.fitness.test.ts` - compose reads nothing outside the env contract (D-104). It also pins the Converse + hybrid default (D-180).
- `adapters/s3vectors/hybrid-retrieval.test.ts`, `adapters/dynamo/dynamo-conversation-store.test.ts`, `../tests/hybrid-retrieval-wiring.test.ts` - the hybrid retriever, the conversation store and their wiring (D-180).

## Gotchas
- A new error kind goes in `errors.ts`, `APP_ERROR_KINDS`, both `switch` blocks in `modules/serving/handler.ts`, `../contracts/query-response.contract.json` and
  `../frontend/packages/rag-chat-core/src/types.ts`, in 1 change (D-86).
- A new response field goes on `QueryOutcome` first, then into the projection that reads it.
- The cost guard is 1 strongly consistent kill-switch `GetItem` and 1 conditional counter `UpdateItem`. It uses no transaction (D-138).
- Only the operator pause blocks; a stale index answers and warns (D-75).
- Exact-lookup hits are `related` links, never citations (D-53). A lookup fault fails soft: no `related`,
  and the fault goes to `lookupFault` on the audit record only (D-98).
- `S3VectorsRetrieval` sends the input-output guardrail in-call (D-99). It does no grounding: grounding
  stays the one check in `AnswerPolicy`. `ConverseGeneration` sends the same guardrail in the Converse call, with only
  the question as guard content; an output intervention goes on to grounding (D-180).
  A guardrail block (the blocked-input message, read by exact text in `toDraft`) is an empty Draft with
  `Evidence.guardrailBlocked`; `AnswerPolicy.finalise` refuses it with `GUARDRAIL_BLOCK_TEXT`, not `REFUSAL_TEXT` (ticket 72, D-155).
- Module tests can import `adapters/fake/`; production module code cannot.
- The query Lambda times out at 25 s; the edge keeps `QUERY_DEADLINE_AUDIT_RESERVE_MS` (4 s) for the audit write (D-33).
- Conversations (D-120, D-122): the edge carries `x-rag-session-id` to `handleQuery`. In mode `secret-header`
  the session is bound to `x-rag-user` (`modules/serving/session-binding.ts`): the answer returns a sealed token,
  and a token sealed for someone else starts a new session. `S3VectorsRetrieval` sends the id to Bedrock or starts
  a new session (a malformed id, or 1 retry when Bedrock's error names the session), never an error. The audit record
  keeps `sessionHash` (SHA-256 of the id, never the raw id), `sessionRestarted` and `sessionOwnerMismatch`.
  `ConverseGeneration` keeps its own sessions in `ConversationTable` (D-180). A follow-up is rewritten into a standalone
  question for retrieval only. A store fault fails soft: a read fault starts a new session; a save fault sets
  `sessionSaveFailed` on the audit record. The audit record also keeps `retrievalMode` and `hybridFallback`.
