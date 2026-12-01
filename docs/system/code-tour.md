# Code tour: one question through the code

This page follows 1 question from the employee's browser to the audit record. Each step names the
file and the symbol (a function, class or constant name) that does the work. Search for the symbol to
find the line: names stay correct after a refactor, line numbers do not
([architecture.md](architecture.md) explains this rule).

If a symbol is not found, the code moved: search for it and trust the code. Which languages the code
uses and why, and every dependency, are in [dependencies.md](dependencies.md). The full list of interfaces
and the words for them are in [architecture.md](architecture.md), section 2 and section 7.

Some words used below:

- An **interface** is a type in `src/modules/interfaces/`. The core code calls the interface and does not know
  which AWS service is behind it.
- An **implementation** is a class in `src/implementations/` that implements an interface with a real AWS
  service, or a fake for tests.
- A **Draft** is the generated text, its Evidence and the retrieved sources, before the answer gate
  checks it.

## The path, layer by layer

### 1. Browser

The chat widget in Backstage sends `{text}`. A follow-up also sends the last answer's `sessionId` in the `x-rag-session-id` header. The view-model turns the reply into what the screen shows, including the index age and the "Related pages" list.

**Code:** `frontend/packages/backstage-plugin-rag/src/chat/client.ts` `RagClient.query`; `frontend/packages/backstage-plugin-rag/src/chat/conversation.ts` `addTurn`; `frontend/packages/backstage-plugin-rag/src/chat/answer-view.ts` `toAnswerView`

**If it stops:** `RagClient` returns an error result. It does not throw.

### 2. Backstage backend

The backend plugin forwards the body. It adds `x-rag-user` (a SHA-256 hash of the user) and, when `rag.sharedSecret` is set, the shared secret header. On `/query` it also forwards `x-rag-session-id`, and applies the per-user and total limits.

**Code:** `frontend/packages/backstage-plugin-rag-backend/src/router.ts` `createRouter`, `createQueryLimiter`

**If it stops:** No answer in 35 s (`DEFAULT_TIMEOUT_MS`): 504. API unreachable: 502. Over a limit: 429.

### 3. API Gateway

A public REST API. Mode `none` (the default, owner-accepted, ADR-0019) checks nothing; mode `secret-header` adds a secret the Lambda checks (ADR-0020).

**Code:** `infra/api-protection.ts` `MODES`; `infra/constructs/query-api-construct.ts` `STAGE_THROTTLE_RATE`, `STAGE_THROTTLE_BURST`

**If it stops:** 3 requests per second, burst 10: 429.

### 4. API entry (the Lambda entry)

Checks the shared secret first (secret-header mode), then the browser origin, the content type and the body. A rejected request is audited best effort.

**Code:** `src/implementations/serving/entry.ts` `handler`; `src/implementations/serving/lambda-handler.ts` `makeApiGatewayHandler`; `src/modules/serving/handler.ts` `MAX_QUERY_CHARS` (4,000)

**If it stops:** Wrong secret or origin: 403. Bad body: 400. Not JSON: 415.

### 5. Serving

In mode `secret-header` it opens the caller's signed session id and signs the returned id for the same user. Runs the pipeline under a deadline, then builds 2 views of the 1 outcome: the HTTP response and the audit record.

**Code:** `src/modules/serving/handler.ts` `handleQuery`, `toResponse`, `toAuditRecord`, `statusForError`; `src/modules/serving/session-binding.ts` `openSession`, `signSession`

**If it stops:** Each typed error becomes 429, 503, 504 or 502 in `statusForError`.

### 6. Answer path

Classifies the question once, then runs the 1 answer path: freshness check, cost guard, exact lookup, generation, answer policy.

**Code:** `src/modules/router/router.ts` `Router.run`; `src/modules/router/classifier.ts` `detectIdentifiers`; `src/implementations/dynamo/dynamo-freshness-check.ts` `DynamoFreshnessCheck.authorizeAnswering`

**If it stops:** Content pause: 503. A stale index still answers and warns. A lookup fault only drops the related links.

### 7. Cost guard

1 strongly consistent read checks the Spend stop; 1 conditional update counts the question.

**Code:** `src/implementations/dynamo/dynamo-cost-guard.ts` `DynamoCostGuard.authorizeAnswer`

**If it stops:** Over the daily cap (context `dailyCap`; values: `DEPLOYER.md`, "The file, filled") or Spend stop set: 429.

### 8. Generation

`AnswerGeneration.generate` returns a Draft. The 1 production implementation is `ConverseGeneration`. It gets the answered turns of the Conversation from the Router, and a follow-up is first rewritten into a standalone question. The hybrid retriever embeds the question and calls S3 Vectors `QueryVectors` (vector plus keyword): top 12 passages (`DEFAULT_NUMBER_OF_RESULTS`). Then `Converse` runs with the input-output guardrail inside the call. The Router saves the turn after the Answer policy (`src/modules/conversation/conversation.ts`).

**Code:** `src/modules/interfaces/answer-generation.ts` `AnswerGeneration`; `src/implementations/bedrock/converse-generation.ts` `ConverseGeneration`; `src/implementations/s3vectors/hybrid-retrieval.ts` `hybridRetriever`; `src/implementations/dynamo/dynamo-conversation-store.ts` `DynamoConversationStore`

**If it stops:** Timeout: 504. Empty text, an unknown citation marker or a blocked question: an empty Draft, so the answer policy refuses. A conversation-store fault lets the answer continue without a saved turn (`sessionSaveFailed`).

### 9. Answer policy

Resolves the citations, runs the 1 grounding check, then the Non-answer check.

**Code:** `src/modules/answering/answer-policy.ts` `AnswerPolicy.finalise`

**If it stops:** No support: 200 with `refused: true` (a graceful refusal).

### 10. Audit

Writes the audit record with its steps and the latency. A conversation turn adds `sessionHash` (a SHA-256 of the id, never the id), `sessionRestarted` and `sessionOwnerMismatch`. The Converse path adds `hybridFallback` and `sessionSaveFailed`. An answered question needs its audit record: no audit record, no answer.

**Code:** `src/modules/serving/handler.ts` `AUDIT_FAILURE_POLICY`; `src/implementations/cloudwatch/cloudwatch-audit-log.ts` `CloudWatchAuditLog.recordQuery`

**If it stops:** Write fails: 502 and the answer is withheld.

The wiring for all of this is in 1 file: `src/compose.ts` (`createProductionApp`). It is 1 of the 2
wiring files that name implementations; the other is `src/implementations/notify/feedback-notify-entry.ts`, for
the feedback email (AGENTS.md rule 3).

## 3 extension points

### AnswerGeneration: how an answer is generated

The interface has 1 method: `generate(question)` returns a Draft (text, Evidence, retrieved sources).
It has 2 implementations:

- `ConverseGeneration` (`src/implementations/bedrock/converse-generation.ts`): the 1 production implementation (D-203). It retrieves, runs an optional Rerank in eu-central-1, then
  calls `Converse`. `parseCitationMarkers` turns `[n]` markers outside code into citations. An unknown marker gives
  an empty Draft, so the answer policy refuses. The retrieval step is a `Retriever` function:
  `hybridRetriever` (`src/implementations/s3vectors/hybrid-retrieval.ts`, the only retriever, D-235). It maps results
  with `toPassage` (`src/implementations/bedrock/knowledge-base-retrieval.ts`).
  Follow-up turns live in `ConversationTable` behind `ConversationStore`.
- `FakeAnswerGeneration` (`src/implementations/fake/fake-answer-generation.ts`): the test double.

`src/compose.ts` wires the implementation. The implementation and the fake pass 1 shared test:
`src/implementations/bedrock/answer-generation-fake-contract.test.ts`.

### The query settings: every query Lambda setting in 1 file

`contracts/query-settings.ts` has 1 row per setting of the query Lambda: the environment variable,
the CDK context key that sets it, required or optional, the parser with its range, the default and who
reads it ([D-104](../decision-log.md#d-104)).

- `infra/retrieval-stack.ts` parses the context once with `parseQueryContext`.
- The infrastructure writes the variables with `toQueryLambdaEnv` (`infra/constructs/query-api-construct.ts`).
- The Lambda reads them with `readQuerySettings` (`src/compose.ts`).
- A bad value fails synth and cold start with the same message. A cold start fails on a missing
  required variable. `tests/architecture/env-contract.architecture.test.ts` pins both sides.

### The input-output guardrail: a second filter inside the call

A guardrail is a Bedrock filter that checks text. The system has 2:

- The grounding guardrail, called by the answer policy. It is the only grounding check.
- The input-output guardrail, sent
  inside the `Converse` call (only the question is guard content). It
  blocks prompt attacks and harmful questions. It masks 6 types of personal data in the answer
  (`OUTPUT_PII_ENTITIES`). It does not mask names, emails, phones or usernames
  ([D-118](../decision-log.md#d-118) and [D-125](../decision-log.md#d-125) give the reasons). CDK declares it
  as `InputOutputGuardrail` in `infra/constructs/query-guardrails.ts` and passes its id as
  `IO_GUARDRAIL_ID`.

On an input block, `ConverseGeneration` returns an empty Draft with `guardrailBlocked`. `AnswerPolicy` then
refuses with `GUARDRAIL_BLOCK_TEXT` ("I can't help with this request.") and not `REFUSAL_TEXT`
(`src/implementations/bedrock/converse-generation.ts` `toDraft`,
`src/modules/answering/answer-policy.ts`). The audit record's steps say
`guardrail-intervened/input` or `guardrail-intervened/output`. An output intervention (a masked answer) goes on to the grounding check.

## Where to change what

| I want to… | File | Test that pins it |
|---|---|---|
| Change the model, the temperature or the answer length | CDK context `modelArn`, `generationTemperature`, `generationMaxTokens`; parsers and defaults in `contracts/query-settings.ts` (rows `generationTemperature`, default 0.2, and `generationMaxTokens`, default 800). The tagged model profile copy is declared in `infra/retrieval-stack.ts` (`taggedProfile`). | `tests/model-config.test.ts`, `tests/model-region-check.test.ts`, `tests/silent-limits.test.ts` |
| Change retrieval settings (top-k, the deprecated filter) | `src/implementations/bedrock/knowledge-base-retrieval.ts` (`vectorSearchConfiguration`) and `src/implementations/s3vectors/hybrid-retrieval.ts` (`hybridRetriever`) | `src/implementations/bedrock/knowledge-base-retrieval.test.ts`, `src/implementations/s3vectors/hybrid-retrieval.test.ts` |
| Add a generation path | A new class that implements `AnswerGeneration`, wired in `src/compose.ts` | `src/implementations/bedrock/answer-generation-fake-contract.test.ts`, `tests/architecture/interface-fake-coverage.architecture.test.ts` |
| Change refusal or grounding rules | `src/modules/answering/answer-policy.ts` (`AnswerPolicy.finalise`) | `src/modules/answering/answer-policy.test.ts`, `tests/architecture/guardrail-version.architecture.test.ts` |
| Add an error or change a status code | `src/core/errors/errors.ts`, then `statusForError` in `src/modules/serving/handler.ts` | `src/modules/serving/handler.test.ts`, `tests/architecture/query-response-contract.architecture.test.ts` |
| Add a response or audit field | `QueryOutcome` in `src/modules/router/router.ts`, then `toResponse` or `toAuditRecord` in `handler.ts` | `src/modules/router/router.test.ts`, `src/modules/serving/handler.test.ts` |
| Change what an answer shows | `frontend/packages/backstage-plugin-rag/src/chat/answer-view.ts` (the chat widget renders it) | `frontend/packages/backstage-plugin-rag/test/chat/answer-view.test.ts` |
| Add an AWS resource | `infra/constructs/` | A new or extended test in `tests/architecture/` (rule 9) |
| Add a document source | 1 source adapter in `ingestion/<source>_export/adapter.py` (`list_scope`, `fetch`), 1 entry in `SOURCE_EXPORTS` (`infra/constructs/source-export-construct.ts`) and a `SourceExportConstruct`, a `branches` entry in `infra/ingestion-stack.ts`, its numbers under `plan.sources` in `contracts/sync-protocol.contract.json` (AGENTS.md, "A third source needs") | `ingestion/tests/test_engine.py`, `tests/architecture/sync-alarms.architecture.test.ts`, `tests/architecture/sync-cadence.architecture.test.ts`, `tests/architecture/sync-machines.architecture.test.ts`, `tests/ingestion-engine-synth.test.ts` |
| Add a kind of identifier for related links | `src/modules/router/classifier.ts` (`detectIdentifiers`) | `src/modules/router/classifier.test.ts` |
| Add an API protection mode | `infra/api-protection.ts` (`MODES`), the API entry check in `src/implementations/serving/lambda-handler.ts` (`hasSharedSecret`), the plugin side in `frontend/packages/backstage-plugin-rag-backend/src/router.ts` (`createRouter`). A new mode needs an ADR. | `tests/api-protection.test.ts`, `tests/architecture/query-api.architecture.test.ts` |
| Add a query Lambda setting | 1 row in `contracts/query-settings.ts`; written by `toQueryLambdaEnv`, read by `readQuerySettings` | `tests/architecture/env-contract.architecture.test.ts` |
| Change a sync timeout, retrier, lock duration or the schedule | `SYNC_TIMING` and its neighbours in `infra/constructs/sync-timing.ts` (there is no in-Lambda time budget, [D-133](../decision-log.md#d-133)); the batch plan numbers in `contracts/sync-protocol.contract.json` (`plan`) | `tests/sync-timing.test.ts`, `tests/architecture/sync-cadence.architecture.test.ts`, `ingestion/tests/test_batch_plan.py` |
| Change which personal data the answer masks | `OUTPUT_PII_ENTITIES` in `infra/constructs/query-guardrails.ts`; `ioGuardrailVersionDescription` changes the version description so CloudFormation publishes a new guardrail version | `tests/architecture/guardrail-version.architecture.test.ts` (block "output PII list and its version fingerprint (D-118)") |
| Change how follow-up questions keep their session | `src/modules/serving/session-binding.ts`; `SESSION_HEADER` and `USER_HEADER` in `contracts/http-headers.ts`, read in `src/implementations/serving/lambda-handler.ts`; `src/modules/conversation/conversation.ts` (the window and what is stored), the rewrite in `src/implementations/bedrock/converse-generation.ts` and `TTL_SECONDS` in `src/implementations/dynamo/dynamo-conversation-store.ts`; the client in `frontend/packages/backstage-plugin-rag/src/chat/conversation.ts` | `src/modules/router/router.test.ts`, `src/modules/serving/handler.test.ts`, `src/implementations/serving/lambda-handler.test.ts`, `src/modules/conversation/conversation.test.ts`, `src/implementations/bedrock/converse-generation.test.ts`, `src/implementations/dynamo/dynamo-conversation-store.test.ts` |
| Change the approved projects or spaces | `gitlabProjects` and `confluenceSpaces` in `deployment/production.json`, then a redeploy; CDK writes them into the exporter package (`allowlistJson`, `bundledFiles` in `infra/constructs/python-export-lambda.ts`) | `tests/export-allowlist-synth.test.ts`, `ingestion/tests/test_allowlist.py` |
| Add or rename an alarm | 1 of the 9 alarm files in `infra/constructs/` (AGENTS.md, "Alarms"), plus a row in `docs/RUNBOOK.md` | `tests/architecture/alarm-names.architecture.test.ts` |
