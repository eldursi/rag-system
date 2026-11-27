# src/ - the query Lambda and the feedback email Lambda

TypeScript, Node 24, ESM. The query Lambda serves `POST /query` and `POST /feedback`. A 2nd Lambda, `FeedbackNotifyFn`, reads the FeedbackTable stream and sends the thumbs-down email.
Rules: see the root AGENTS.md.

## What lives here
- `core/` - entities, the `AppError` unions (`errors/errors.ts`), `Result`. It imports from no other folder.
- `modules/ports/` - the port interfaces. AWS-free.
- `modules/router/` - the Query pipeline: `Router.run` returns one `QueryOutcome`.
- `modules/answering/` - `AnswerPolicy.finalise`, the only answer gate (rule 5).
- `modules/serving/` - `handleQuery` and `handleFeedback`: the response and the audit record are 2 projections of one outcome.
- `adapters/` - AWS code: `bedrock/`, `s3vectors/` (the hybrid retriever), `dynamo/`, `cloudwatch/`, `serving/` (the HTTP edge), `notify/` (the stream Lambda: entry point and stream parser) and `sns/` (the ops-topic publisher).
  `fake/` holds test doubles; a fake is not a production adapter (ADR-0012). `test-support/clients.ts` holds the shared mock SDK clients and SDK-shaped errors for adapter tests.
- `adapters/aws-send-client.ts` - `AwsSendClient`, the one narrow client type every adapter takes.
- `adapters/aws-client-config.ts` - the one region and every retry budget: 1 attempt for writes and model calls, 3 for
  the DynamoDB read client (kill switch, freshness), the audit log and the ops email.
  `adapters/bedrock/client.ts` pins the Rerank client to eu-central-1.
- `adapters/bedrock/converse-generation.ts` - `ConverseGeneration`, the default path: retrieve, optional Rerank, Converse with the
  input-output guardrail, and follow-ups from the conversation store.
- `adapters/bedrock/generation-shared.ts` - what both generation adapters share: the session id rule, the blocked-input text, `emptyDraft`.
- `adapters/s3vectors/hybrid-retrieval.ts` - `hybridRetriever`, the default retriever (`RETRIEVAL_MODE=hybrid`): 1 embedding with
  the KB's model, then 1 S3 Vectors `QueryVectors` with a vector and a keyword (BM25) part. While the full-text field builds, it
  runs vector-only and the audit record says `hybridFallback`. `RETRIEVAL_MODE=semantic` uses the KB `Retrieve` (`semanticRetriever`).
- `adapters/dynamo/dynamo-conversation-store.ts` - the `ConversationStorePort` adapter: 1 item per
  session in `ConversationTable`, the last 3 turns, TTL 24 h, `GetItem` and `PutItem` only.
- `compose.ts` - the composition root of the query Lambda (rule 3 names 2 roots). `createProductionApp` wires from env; `createFakeRouter` wires fakes.
  It reads env only through `readConfig`, built from `../contracts/query-lambda-env.contract.json` (D-104).
  A new variable goes in that file first.

## Entry points
- Lambda: `adapters/serving/entry.ts` → `adapters/serving/lambda-handler.ts` → `modules/serving/handler.ts`.
- `FeedbackNotifyFn`: `adapters/notify/feedback-notify-entry.ts` → `modules/serving/feedback-notify.ts`. It has its own composition root and reads its own env vars (`CAP_TABLE_NAME`, `OPS_TOPIC_ARN`, `FEEDBACK_TABLE_NAME`, `FEEDBACK_NOTIFY_DAILY_MAX`), not the query Lambda contract.
- Edge order (`edgeGate` in `lambda-handler.ts`, both routes): in mode `secret-header`, the `x-rag-proxy-secret` check (403 `request/forbidden`), then the origin check, then the content type, then the body parse.
- Pipeline (`modules/router/router.ts`): freshness gate → cost guard → exact lookup → generate → Answer policy.

## Seams
- `AnswerGenerationPort` is the only real seam. `GENERATION_PATH` selects `ConverseGeneration` (the default) or `S3VectorsRetrieval` (RetrieveAndGenerate, the rollback).
  On the Converse path, `RETRIEVAL_MODE` selects the retriever: `hybrid` (the default) or `semantic`.
- Every retriever maps results through `toPassage` in `adapters/bedrock/knowledge-base-retrieval.ts`, and every SDK error through `toRetrievalError`.
- Every other port has one production adapter and one fake.

## Tests that pin the rules
- `adapters/bedrock/answer-generation-seam.test.ts` - every engine returns the same Draft and the same error kinds.
- `modules/answering/answer-policy.test.ts` - grounding fails closed; the answerability judge fails open (rule 5).
- `modules/serving/handler.test.ts` - no internal detail reaches the caller; the audit write fails closed (ADR-0019).
- `adapters/dynamo/source-record.contract.test.ts` - `../contracts/source-record.contract.json`.
- `adapters/serving/lambda-handler.test.ts`, `../tests/api-protection.test.ts` - the 2 `apiProtection` modes.
- `adapters/aws-client-retry-policy.test.ts` - the retry budget of every client factory.
- `../tests/fitness/no-aws-in-core`, `adapters`, `wiring`, `query-response-contract` (`*.fitness.test.ts`) - layering and wiring.
- `../tests/fitness/env-contract.fitness.test.ts` - compose reads nothing outside the env contract. It also pins the Converse + hybrid default.

## Gotchas
- A new error kind goes in `errors.ts`, `APP_ERROR_KINDS`, both `switch` blocks in `modules/serving/handler.ts`, `../contracts/query-response.contract.json` and
  `../frontend/packages/rag-chat-core/src/types.ts`, in 1 change.
- A new response field goes on `QueryOutcome` first, then into the projection that reads it.
- Env contract `presence`: `required` fails synth and cold start; `required-at-cold-start` (`MODEL_ARN`) may be absent at synth, because the dev default sets no model.
- Exact-lookup hits are `related` links, never citations. A lookup fault fails soft: no `related`, and the fault goes to `lookupFault` on the audit record only (D-98).
- Both generation adapters send the input-output guardrail in-call; neither does grounding, which stays the one check in `AnswerPolicy`.
  `ConverseGeneration` guards only the question as guard content; an output intervention goes on to grounding.
  A guardrail block is an empty Draft with `Evidence.guardrailBlocked`; `AnswerPolicy.finalise` refuses it with `GUARDRAIL_BLOCK_TEXT`, not `REFUSAL_TEXT`.
- Module tests can import `adapters/fake/`; production module code cannot.
- The query Lambda times out at 25 s; the edge keeps `QUERY_DEADLINE_AUDIT_RESERVE_MS` (4 s) for the audit write.
- Conversations: the edge carries `x-rag-session-id` to `handleQuery`. In mode `secret-header` the session is bound to `x-rag-user`
  (`modules/serving/session-binding.ts`, D-122): the answer returns a sealed token, and a token sealed for someone else starts a new session.
  `S3VectorsRetrieval` sends the id to Bedrock or starts a new session (a malformed id, or 1 retry when Bedrock's error names the session).
  `ConverseGeneration` keeps its own sessions in `ConversationTable`; a follow-up is rewritten into a standalone question for retrieval only.
  A session fault never errors: a read fault starts a new session; a save fault sets `sessionSaveFailed`. The audit record keeps
  `sessionHash` (SHA-256 of the id, never the raw id), `sessionRestarted`, `sessionOwnerMismatch`, `retrievalMode` and `hybridFallback`.
