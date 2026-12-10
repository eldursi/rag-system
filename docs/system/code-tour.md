# Code tour: one question through the code

This page follows 1 question from the employee's browser to the audit record. Each step explains what happens in plain words, and then lists the file and the symbol (a function, class or constant name) that does the work. We name symbols and not line numbers, because a symbol stays correct after a refactor and a line number does not ([architecture.md](architecture.md) explains this rule). If a symbol is not found, the code moved. Search for it and trust the code.

The sync is not on this path. For it, read [The ingestion path, end to end](architecture.md#the-ingestion-path-end-to-end). For the languages the code uses, why we chose them and every dependency, read [dependencies.md](dependencies.md). The full list of interfaces and the words for them is in [architecture.md](architecture.md), section 2 and section 7.

Words used below:

- An **interface** is a type in `src/modules/interfaces/`. The core code calls the interface and does not know which AWS service is behind it.
- An **implementation** is a class in `src/implementations/` that implements an interface with a real AWS service, or a fake for tests.
- A **Draft** is the generated text, its Evidence and the retrieved sources, before the answer policy checks it.

## The path, layer by layer

A question passes through 10 layers. The steps below say what the layer does, where the code lives, and what happens when it stops.

### 1. Browser

The chat widget in Backstage sends the text of the question. A follow-up also sends the session id of the last answer in a header. When the reply arrives, the view-model turns it into what the screen shows, including the index age.

**Code:** `frontend/packages/backstage-plugin-rag/src/chat/client.ts` `RagClient.query`; `frontend/packages/backstage-plugin-rag/src/chat/conversation.ts` `addTurn`; `frontend/packages/backstage-plugin-rag/src/chat/answer-view.ts` `toAnswerView`

**Names:** the body is `{text}`; the header is `x-rag-session-id`, which carries the `sessionId` of the last answer.

**If it stops:** `RagClient` returns an error result. It does not throw.

### 2. Backstage backend

The backend plugin forwards the body and adds the identity of the caller. It adds a SHA-256 hash of the user, and it adds the shared secret when one is set. On a query it also forwards the session id, and it applies the per-user and total limits.

**Code:** `frontend/packages/backstage-plugin-rag-backend/src/router.ts` `createRouter`, `createQueryLimiter`

**Names:** the headers are `x-rag-user` and `x-rag-session-id`; the secret is set in `rag.sharedSecret`; the route is `/query`; the timeout is `DEFAULT_TIMEOUT_MS`.

**If it stops:** No answer in 35 s: 504. API unreachable: 502. Over a limit: 429.

### 3. API Gateway

The API is a public REST API. By default it checks nothing, an owner-accepted choice. In the other mode it adds a secret that the Lambda checks.

**Code:** `infra/api-protection.ts` `MODES`; `infra/constructs/query-api-construct.ts` `STAGE_THROTTLE_RATE`, `STAGE_THROTTLE_BURST`

**Names:** the default mode is `none` (ADR-0019); the other mode is `secret-header` (ADR-0020).

**If it stops:** 3 requests per second, burst 10: 429.

### 4. API entry (the Lambda entry)

It checks the shared secret first when the mode is `secret-header`, then the browser origin, the content type and the body. A rejected request is audited on a best-effort basis.

**Code:** `src/implementations/serving/entry.ts` `handler`; `src/implementations/serving/lambda-handler.ts` `makeApiGatewayHandler`; `src/modules/serving/handler.ts` `MAX_QUERY_CHARS` (4,000)

**If it stops:** Wrong secret or origin: 403. Bad body: 400. Not JSON: 415.

### 5. Serving

Serving runs the pipeline under a deadline, then builds 2 views of the 1 outcome: the HTTP response and the audit record. In mode `secret-header` it also opens the session id of the caller, which is signed, and signs the returned id for the same user.

**Code:** `src/modules/serving/handler.ts` `handleQuery`, `toResponse`, `toAuditRecord`, `statusForError`; `src/modules/serving/session-binding.ts` `openSession`, `signSession`

**If it stops:** `statusForError` turns each typed error into 429, 503, 504 or 502.

### 6. Answer path

All questions take the same single answer path. It runs a freshness check, then the cost guard, then generation, and last the answer policy.

**Code:** `src/modules/router/router.ts` `Router.run`; `src/implementations/dynamo/dynamo-freshness-check.ts` `DynamoFreshnessCheck.authorizeAnswering`

**If it stops:** Content pause: 503. A stale index still answers and warns.

### 7. Cost guard

The cost guard makes 1 strongly consistent read to check the Spend stop, and then 1 conditional update to count the question. SystemStateTable stores both items.

**Code:** `src/implementations/dynamo/dynamo-cost-guard.ts` `DynamoCostGuard.authorizeAnswer`

**Names:** the Spend stop is the item `pk=spend-stop`; the count is the item `pk=count#<date>`; the cap is the context `dailyCap` (values: `DEPLOYER.md`, "The file, filled").

**If it stops:** Over the daily cap, or Spend stop set: 429.

### 8. Generation

Generation finds the sources and writes the text, and it returns a Draft. The Router gives it the answered turns of the Conversation, and a follow-up is first rewritten into a standalone question. Then the hybrid retriever embeds the question and queries S3 Vectors with vector and keyword search, which returns the top 12 passages (`numberOfResults`). With a reranker (`rerankerModelArn`), it returns 100 candidates (`rerankCandidates`), Rerank keeps 20 (`passagesToModel`) and those go to the model. After that, `Converse` runs with the input-output guardrail inside the call. The Router saves the turn after the Answer policy.

**Code:** `src/modules/interfaces/answer-generation.ts` `AnswerGeneration`; `src/implementations/bedrock/converse-generation.ts` `ConverseGeneration`; `src/implementations/s3vectors/hybrid-retrieval.ts` `hybridRetriever`; `src/implementations/dynamo/dynamo-conversation-store.ts` `DynamoConversationStore`; `src/modules/conversation/conversation.ts` (the saved turn)

**Names:** `ConverseGeneration` is the 1 production implementation; the S3 Vectors call is `QueryVectors`; the count of 12 is `DEFAULT_NUMBER_OF_RESULTS`.

**If it stops:** Timeout: 504. An unknown citation marker, no citation marker or a blocked question gives an empty Draft, so the answer policy refuses. Empty model text is a backend error (502). A conversation-store fault lets the answer continue without a saved turn, and the audit record shows `sessionSaveFailed`.

### 9. Answer policy

The answer policy resolves the citations, runs the 1 grounding check, and then runs the Non-answer check.

**Code:** `src/modules/answering/answer-policy.ts` `AnswerPolicy.finalise`

**Names:** the class is `AnswerPolicy`.

**If it stops:** No support: 200 with `refused: true`, a graceful refusal.

### 10. Audit

The audit step writes the audit record with its steps and the latency. A conversation turn adds a hash of the session id, and never the id itself. It also adds 2 flags for a restarted session and for an owner mismatch. It can also add a flag for a hybrid fallback and a flag for a failed session save. An answered question must have its audit record, and without the record the answer is withheld.

**Code:** `src/modules/serving/handler.ts` `AUDIT_FAILURE_POLICY`; `src/implementations/cloudwatch/cloudwatch-audit-log.ts` `CloudWatchAuditLog.recordQuery`

**Names:** the fields are `sessionHash` (a SHA-256 of the id), `sessionRestarted`, `sessionOwnerMismatch`, `hybridFallback` and `sessionSaveFailed`.

**If it stops:** Write fails: 502 and the answer is withheld.

The wiring for all of this is in 1 file, and it is the only wiring file that names implementations.

**Code:** `src/compose.ts` `createProductionApp` (AGENTS.md rule 3)

## 3 extension points

This section describes 3 extension points: 1 interface, 1 settings file and 1 filter.

### AnswerGeneration: how an answer is generated

The interface has 1 method. It takes the question and the history, and it returns a Draft with the text, the Evidence and the retrieved sources. It has 2 implementations. The production one retrieves the passages, runs an optional Rerank in eu-central-1, and then calls `Converse`. It turns the `[n]` markers outside code into citations, and an unknown marker gives an empty Draft, so the answer policy refuses. The retrieval step is a function, and the hybrid retriever is the only one. The other implementation is a fake that serves as the test double. The implementation and the fake pass 1 shared test.

| What | Where it lives |
|---|---|
| The method | `AnswerGeneration.generate(question, history)` |
| The production implementation | `ConverseGeneration` in `src/implementations/bedrock/converse-generation.ts` |
| The citation parser | `parseCitationMarkers` in the same file |
| The retriever | `hybridRetriever` in `src/implementations/s3vectors/hybrid-retrieval.ts`; it maps results with `toPassage` in the same file |
| The retrieval function type | `Retriever` |
| The follow-up turns | `ConversationTable`, behind `ConversationStore` |
| The test double | `FakeAnswerGeneration` in `src/implementations/fake/fake-answer-generation.ts` |
| The wiring | `src/compose.ts` |
| The shared test | `src/implementations/bedrock/answer-generation-fake-contract.test.ts` |

### The query settings: every query Lambda setting in 1 file

Every setting of the query Lambda has 1 row in 1 file. A row holds the environment variable, the CDK context key that sets it, whether it is required or optional, the parser with its range, the default and who reads it. The infrastructure parses the context once, writes the variables, and the Lambda reads them at cold start. A bad value fails synth and cold start with the same message, and a missing required variable fails the cold start. A test checks both sides.

| What | Where it lives |
|---|---|
| The settings file | `contracts/query-settings.ts` ([D-104](../decision-log.md#d-104)) |
| The context parser | `parseQueryContext` in `contracts/query-settings.ts`; `infra/retrieval-stack.ts` calls it |
| The environment writer | `toQueryLambdaEnv` in `contracts/query-settings.ts`; `infra/constructs/query-api-construct.ts` calls it |
| The settings reader | `readQuerySettings` in `contracts/query-settings.ts`; `src/compose.ts` calls it |
| The test of both sides | `tests/architecture/env-contract.architecture.test.ts` |

### The input-output guardrail: a second filter inside the call

A guardrail is a Bedrock filter that checks text. The system has 2 guardrails. The grounding guardrail is called by the answer policy, and it is the only grounding check. The input-output guardrail is sent inside the `Converse` call, and only the question is guard content. It blocks prompt attacks and harmful questions, and it masks 6 types of personal data in the answer. It does not mask names, emails, phones or usernames.

On an input block, generation returns an empty Draft that carries a block flag. The answer policy then refuses with a fixed text, "I can't help with this request.", and not the usual refusal text. An input block records the step `guardrail-intervened/input`. An output intervention records `guardrail-intervened/output`. A cited, masked answer goes on to the grounding check, and the answer policy keeps that step in the audit record, whether it answers or refuses. An output intervention that blocks the answer carries no citation marker, so the answer policy refuses it before grounding.

| What | Where it lives |
|---|---|
| The guardrail declaration | `InputOutputGuardrail` in `infra/constructs/query-guardrails.ts`; its id is passed as `IO_GUARDRAIL_ID` |
| The masked types | `OUTPUT_PII_ENTITIES` |
| The reasons for the masking | [D-118](../decision-log.md#d-118) and [D-125](../decision-log.md#d-125) |
| The block flag | `guardrailBlocked`, set in `toDraft` in `src/implementations/bedrock/converse-generation.ts` |
| The refusal texts | `GUARDRAIL_BLOCK_TEXT` and `REFUSAL_TEXT`, used in `src/modules/answering/answer-policy.ts` |
| The audit step values | `guardrail-intervened/input` and `guardrail-intervened/output` |

## Where to change what

| I want to… | File | Test that pins it |
|---|---|---|
| Change the model, the temperature or the answer length | CDK context `modelArn`, `generationTemperature`, `generationMaxTokens`; parsers and defaults in `contracts/query-settings.ts` (rows `generationTemperature`, default 0.2, and `generationMaxTokens`, default 800). The tagged model profile copy is declared in `infra/retrieval-stack.ts` (`taggedProfile`). | `tests/model-config.test.ts`, `tests/model-region-check.test.ts`, `tests/silent-limits.test.ts` |
| Change retrieval settings (top-k, the deprecated filter) | `src/implementations/s3vectors/hybrid-retrieval.ts` (`DEFAULT_NUMBER_OF_RESULTS`, `hybridRetriever`) | `src/implementations/s3vectors/hybrid-retrieval.test.ts` |
| Add a generation path | A new class that implements `AnswerGeneration`, wired in `src/compose.ts` | `src/implementations/bedrock/answer-generation-fake-contract.test.ts`, `tests/architecture/interface-fake-coverage.architecture.test.ts` |
| Change refusal or grounding rules | `src/modules/answering/answer-policy.ts` (`AnswerPolicy.finalise`) | `src/modules/answering/answer-policy.test.ts`, `tests/architecture/guardrail-version.architecture.test.ts` |
| Add an error or change a status code | `src/core/errors/errors.ts`, then `statusForError` in `src/modules/serving/handler.ts` | `src/modules/serving/handler.test.ts`, `tests/architecture/query-response-contract.architecture.test.ts` |
| Add a response or audit field | `QueryOutcome` in `src/modules/router/router.ts`, then `toResponse` or `toAuditRecord` in `handler.ts` | `src/modules/router/router.test.ts`, `src/modules/serving/handler.test.ts` |
| Change what an answer shows | `frontend/packages/backstage-plugin-rag/src/chat/answer-view.ts` (the chat widget renders it) | `frontend/packages/backstage-plugin-rag/test/chat/answer-view.test.ts` |
| Add an AWS resource | `infra/constructs/` | A new or extended test in `tests/architecture/` (rule 9) |
| Add a document source | 1 adapter in `ingestion/core/<source>-scope-adapter.ts` (`list`, `read`), its content module, client and handler; follow `ingestion/AGENTS.md`, "Adding a source". | `ingestion/tests/source-isolation.test.ts`, `tests/architecture/sync-alarms.architecture.test.ts`, `tests/architecture/sync-cadence.architecture.test.ts`, `tests/architecture/sync-machines.architecture.test.ts`, `tests/ingestion-engine-synth.test.ts` |
| Add an API protection mode | `infra/api-protection.ts` (`MODES`), the API entry check in `src/implementations/serving/lambda-handler.ts` (`hasSharedSecret`), the plugin side in `frontend/packages/backstage-plugin-rag-backend/src/router.ts` (`createRouter`). A new mode needs an ADR. | `tests/api-protection.test.ts`, `tests/architecture/query-api.architecture.test.ts` |
| Add a query Lambda setting | 1 row in `contracts/query-settings.ts`; written by `toQueryLambdaEnv`, read by `readQuerySettings` | `tests/architecture/env-contract.architecture.test.ts` |
| Change a sync timeout, retrier, ownership expiry or the schedule | `SYNC_TIMING` and its neighbours in `infra/constructs/sync-timing.ts`; the per-source rate and concurrency settings in `sourceImportSettings` (context `sourceImport.<source>`). Inside the Lambdas: `TIME_MARGIN_MS` (120 s) in `ingestion/core/scope-worker.ts` and `BATCH_SIZE` (25) in `ingestion/core/scope-run.ts`; `CLEANUP_TIME_MARGIN_MS` (60 s) in `ingestion/handlers/cleanup-removed-content.ts` and `CLEANUP_BATCH` (1,000) in `ingestion/core/cleanup-by-prefix.ts` | `tests/sync-timing.test.ts`, `tests/architecture/sync-cadence.architecture.test.ts`, `tests/import-batch-steps.test.ts`, `ingestion/tests/scope-worker.test.ts`, `ingestion/tests/cleanup-handler.test.ts` |
| Change which personal data the answer masks | `OUTPUT_PII_ENTITIES` in `infra/constructs/query-guardrails.ts`; `ioGuardrailVersionDescription` changes the version description so CloudFormation publishes a new guardrail version | `tests/architecture/guardrail-version.architecture.test.ts` (block "output PII list and its version fingerprint (D-118)") |
| Change how follow-up questions keep their session | `src/modules/serving/session-binding.ts`; `SESSION_HEADER` and `USER_HEADER` in `contracts/http-headers.ts`, read in `src/implementations/serving/lambda-handler.ts`; `src/modules/conversation/conversation.ts` (the window and what is stored), the rewrite in `src/implementations/bedrock/converse-generation.ts` and `TTL_SECONDS` in `src/implementations/dynamo/dynamo-conversation-store.ts`; the client in `frontend/packages/backstage-plugin-rag/src/chat/conversation.ts` | `src/modules/router/router.test.ts`, `src/modules/serving/handler.test.ts`, `src/implementations/serving/lambda-handler.test.ts`, `src/modules/conversation/conversation.test.ts`, `src/implementations/bedrock/converse-generation.test.ts`, `src/implementations/dynamo/dynamo-conversation-store.test.ts` |
| Change the configured projects or spaces | `gitlabProjects` and `confluenceSpaces` in `deployment/production.json`, then a redeploy; CDK writes them into the importer package (`allowlistJson`, `bundledFiles` in `infra/constructs/import-lambda.ts`) | `tests/export-allowlist-synth.test.ts`, `ingestion/tests/allowlist.test.ts` |
| Add or rename an alarm | 1 of the 9 alarm files in `infra/constructs/` (AGENTS.md, "Alarms"), plus a row in `docs/RUNBOOK.md` | `tests/architecture/alarm-names.architecture.test.ts` |
