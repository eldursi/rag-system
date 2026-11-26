# Code tour: one question through the code

This page follows 1 question from the employee's browser to the audit record. Each step names the
file and the symbol (a function, class or constant name) that does the work. Search for the symbol to
find the line: names stay correct after a refactor, line numbers do not
([architecture.md](architecture.md) explains this rule).

Facts on this page were first checked against the code at commit `03bb0f5` on 2026-11-18. The rows on
follow-up sessions, the personal-data mask and the exporter allowlists were checked again at `a18430a`
on 2026-11-19. The input guardrail rows follow D-155 and were checked on 2026-11-25. The generation
rows (hybrid search, the guardrail on Converse, follow-ups) follow D-180, checked on 2026-11-26. Rows with no
later date can be older than the code: search for the symbol to confirm. Which languages the code
uses and why, and every dependency, are in [languages-and-dependencies.md](languages-and-dependencies.md).

Some words used below:

- A **port** is an interface in `src/modules/ports/`. The core code calls the port and does not know
  which AWS service is behind it.
- An **adapter** is a class in `src/adapters/` that implements a port with a real AWS service, or a
  fake for tests.
- A **seam** is a place where you can plug in a new adapter without editing the code that calls it.
- A **Draft** is the generated text, its evidence and the retrieval trace, before the answer gate
  checks it.

## The path, layer by layer

| # | Layer | What happens | File and symbol | What can stop it |
|---|---|---|---|---|
| 1 | Browser | The chat widget in Backstage sends `{text}`. A follow-up also sends the last answer's `sessionId` in the `x-rag-session-id` header (D-120). The view-model turns the reply into what the screen shows, including the index age and the "Related pages" list (D-160). | `frontend/packages/rag-chat-core/src/client.ts` `RagClient.query`; `frontend/packages/rag-chat-core/src/conversation.ts` `addTurn`; `frontend/packages/rag-chat-core/src/answer-view.ts` `toAnswerView` | `RagClient` never throws. It returns a result value. |
| 2 | Backstage backend | The backend plugin forwards the body. It adds `x-rag-user` (a SHA-256 hash of the user, D-93) and, when `rag.proxySecret` is set, the proxy secret header. On `/query` it also forwards `x-rag-session-id`. | `frontend/packages/backstage-plugin-rag-backend/src/router.ts` `createRouter`; `apiProtection.ts` `protectRequest`, `withSessionHeader` | No answer in 35 s (`DEFAULT_TIMEOUT_MS`): 504. API unreachable: 502. |
| 3 | API Gateway | A public REST API. Mode `none` adds nothing; mode `secret-header` adds a secret the Lambda checks (ADR-0019, ADR-0020). | `infra/api-protection.ts` `MODES`; `infra/constructs/query-api-construct.ts` `STAGE_THROTTLE_RATE`, `STAGE_THROTTLE_BURST` | 3 requests per second, burst 10: 429 (D-139, D-141). |
| 4 | Edge (the Lambda entry) | Checks the proxy secret first (secret-header mode), then the browser origin, the content type and the body. A rejected request is audited best effort. | `src/adapters/serving/entry.ts` `handler`; `src/adapters/serving/lambda-handler.ts` `makeApiGatewayHandler`, `MAX_QUERY_CHARS` (4,000) | Wrong secret or origin: 403. Bad body: 400. Not JSON: 415. |
| 5 | Serving | In mode `secret-header` it opens the caller's session token and seals the returned id for the same user (D-122). Runs the pipeline under a deadline, then builds 2 views of the 1 outcome: the HTTP response and the audit record. | `src/modules/serving/handler.ts` `handleQuery`, `toResponse`, `toAuditRecord`, `statusForError`; `src/modules/serving/session-binding.ts` `openSession`, `sealSession` | Each typed error becomes 429, 503, 504 or 502 in `statusForError`. |
| 6 | Query pipeline | Classifies the question once, then runs the fixed lane: freshness gate, cost guard, exact lookup, generation, answer policy (D-53, D-69). | `src/modules/router/router.ts` `Router.run`; `src/modules/router/classifier.ts` `classify`; `src/adapters/dynamo/dynamo-freshness-gate.ts` `DynamoFreshnessGate.authorizeAnswering` | Operator pause: 503. A stale index still answers and warns (D-75). A lookup fault only drops the related links (D-98). |
| 7 | Cost guard | 1 strongly consistent read checks the kill switch; 1 conditional update counts the question (D-138). | `src/adapters/dynamo/dynamo-cost-guard.ts` `DynamoCostGuard.authorizeAgenticCall` | Over the daily cap (`DEFAULT_DAILY_CAP` 40 in `infra/config.ts`) or kill switch on: 429. |
| 8 | Generation | `AnswerGenerationPort.generate` returns a Draft. The default adapter is `ConverseGeneration` (D-180). It reads the session's last turns, and a follow-up is first rewritten into a standalone question. The hybrid retriever embeds the question and calls S3 Vectors `QueryVectors` (vector plus keyword): top 12 passages (`DEFAULT_NUMBER_OF_RESULTS`). Then `Converse` runs with the input-output guardrail inside the call, and the turn is saved. The rollback (`generationPath=retrieve-and-generate`) is `S3VectorsRetrieval`: 1 `RetrieveAndGenerate` call with a Bedrock session (D-120, D-122). | `src/modules/ports/answer-generation-port.ts` `AnswerGenerationPort`; `src/adapters/bedrock/converse-generation.ts` `ConverseGeneration`; `src/adapters/s3vectors/hybrid-retrieval.ts` `hybridRetriever`; `src/adapters/dynamo/dynamo-conversation-store.ts` `DynamoConversationStore`; `src/adapters/bedrock/s3-vectors-retrieval.ts` `S3VectorsRetrieval` | Timeout: 504. Empty text, an unknown citation marker or a blocked question: an empty Draft, so the answer policy refuses. A conversation-store fault fails soft (`sessionSaveFailed`). |
| 9 | Answer policy | Resolves the citations, runs the 1 grounding check, then the answerability judge (D-49). | `src/modules/answering/answer-policy.ts` `AnswerPolicy.finalise` | No support: 200 with `refused: true` (a graceful refusal). |
| 10 | Audit | Writes the audit record with the retrieval trace and the latency. A conversation turn adds `sessionHash` (a SHA-256 of the id, never the id), `sessionRestarted` and `sessionOwnerMismatch`. The Converse path adds `retrievalMode`, `hybridFallback` and `sessionSaveFailed` (D-180). An answered question fails closed: no audit record, no answer. | `src/modules/serving/handler.ts` `AUDIT_FAILURE_POLICY`; `src/adapters/cloudwatch/cloudwatch-audit-log.ts` `CloudWatchAuditLog.recordQuery` | Write fails: 502 and the answer is withheld. |

The wiring for all of this is in 1 file: `src/compose.ts` (`createProductionApp`). It is the only place
that names adapters (AGENTS.md rule 3).

## 3 seams

### AnswerGenerationPort: how an answer is generated

The port has 1 method: `generate(query)` returns a Draft (text, Evidence, retrieval trace)
([D-68](../decision-log.md#d-68)). On the S3 Vectors engine it has 2 adapters:

- `ConverseGeneration` (`src/adapters/bedrock/converse-generation.ts`): the default
  ([D-180](../decision-log.md#d-180)). It retrieves, runs an optional Rerank in eu-central-1, then
  calls `Converse`. `parseCitationMarkers` turns `[n]` markers into citations. An unknown marker gives
  an empty Draft, so the answer policy refuses. The retrieval step is a `Retriever` function:
  `hybridRetriever` (`src/adapters/s3vectors/hybrid-retrieval.ts`, the default) or `semanticRetriever`
  (the KB `Retrieve`, `src/adapters/bedrock/knowledge-base-retrieval.ts`). `RETRIEVAL_MODE` picks it.
  Follow-up turns live in `ConversationTable` behind `ConversationStorePort`.
- `S3VectorsRetrieval` (`src/adapters/bedrock/s3-vectors-retrieval.ts`): `RetrieveAndGenerate`. The
  rollback: context `generationPath=retrieve-and-generate` (D-100).

`src/compose.ts` picks the adapter from 1 setting, `GENERATION_PATH` (unset means `converse`). All production adapters pass 1 shared test:
`src/adapters/bedrock/answer-generation-seam.test.ts`.

### The env contract: every query Lambda setting in 1 file

`contracts/query-lambda-env.contract.json` lists every environment variable of the query Lambda:
required or optional, the default, who reads it, and the CDK context key that sets it
([D-104](../decision-log.md#d-104)).

- The infrastructure writes the variables through `queryLambdaEnvironment`
  (`infra/constructs/query-api-construct.ts`).
- The Lambda reads them through `readConfig` (`src/compose.ts`).
- `cdk synth` fails on a variable that the contract does not list. A cold start fails on a missing
  required variable. `tests/fitness/env-contract.fitness.test.ts` pins both sides.

### The input-output guardrail: a second filter inside the call

A guardrail is a Bedrock filter that checks text. The system has 2:

- The grounding guardrail, called by the answer policy. It is the only grounding check (D-49).
- The input-output guardrail ([D-99](../decision-log.md#d-99), [D-180](../decision-log.md#d-180)), sent
  inside the `Converse` call (only the question is guard content) or inside `RetrieveAndGenerate`. It
  blocks prompt attacks and harmful questions. It masks 6 types of personal data in the answer
  (`OUTPUT_PII_ENTITIES`). It does not mask names (D-118), emails, phones or usernames (D-125,
  deployed to dev on 2026-11-25). CDK declares it
  as `InputOutputGuardrail` in `infra/constructs/query-api-construct.ts` and passes its id as
  `IO_GUARDRAIL_ID`.

On an input block, both adapters return an empty Draft with `guardrailBlocked`. `AnswerPolicy` then
refuses with `GUARDRAIL_BLOCK_TEXT` ("I can't help with this request.") and not `REFUSAL_TEXT`
(`src/adapters/bedrock/converse-generation.ts`, `src/adapters/bedrock/s3-vectors-retrieval.ts` `toDraft`,
`src/modules/answering/answer-policy.ts`). The trace says
`guardrail-intervened/input` or `guardrail-intervened/output` ([D-108](../decision-log.md#d-108)). On
the Converse path, an output intervention (a masked answer) goes on to the grounding check.

## Where to change what

| I want to… | File | Test that pins it |
|---|---|---|
| Change the model, the temperature or the answer length | CDK context `modelArn`, `generationTemperature`, `generationMaxTokens`; parsers and defaults in `infra/config.ts` (`DEFAULT_GENERATION_TEMPERATURE` 0.2, `DEFAULT_GENERATION_MAX_TOKENS` 800). The tagged model profile copy is declared in `infra/retrieval-stack.ts` (D-107). | `tests/model-config.test.ts`, `tests/model-residency.test.ts`, `tests/silent-limits.test.ts` |
| Change retrieval settings (top-k, the deprecated filter) | `src/adapters/bedrock/knowledge-base-retrieval.ts` (`vectorSearchConfiguration`) and `src/adapters/s3vectors/hybrid-retrieval.ts` (`hybridRetriever`) | `src/adapters/bedrock/knowledge-base-retrieval.test.ts`, `src/adapters/s3vectors/hybrid-retrieval.test.ts` |
| Switch between hybrid and semantic retrieval | CDK context `retrievalMode` (`hybrid` or `semantic`, Converse path only); parser `parseRetrievalMode` in `infra/constructs/query-api-construct.ts` (D-180) | `tests/hybrid-retrieval-wiring.test.ts`, `tests/fitness/env-contract.fitness.test.ts` |
| Add a generation path | A new class that implements `AnswerGenerationPort`, wired in `src/compose.ts` | `src/adapters/bedrock/answer-generation-seam.test.ts`, `tests/fitness/adapters.fitness.test.ts` |
| Change refusal or grounding rules | `src/modules/answering/answer-policy.ts` (`AnswerPolicy.finalise`) | `src/modules/answering/answer-policy.test.ts`, `tests/fitness/guardrail-version.fitness.test.ts` |
| Add an error or change a status code | `src/core/errors/errors.ts`, then `statusForError` in `src/modules/serving/handler.ts` | `src/modules/serving/handler.test.ts`, `tests/fitness/query-response-contract.fitness.test.ts` |
| Add a response or audit field | `QueryOutcome` in `src/modules/router/router.ts`, then `toResponse` or `toAuditRecord` in `handler.ts` | `src/modules/router/router.test.ts`, `src/modules/serving/handler.test.ts` |
| Change what an answer shows | `frontend/packages/rag-chat-core/src/answer-view.ts` (both surfaces render it) | `frontend/packages/rag-chat-core/test/answer-view.test.ts` |
| Add an AWS resource | `infra/constructs/` | A new or extended test in `tests/fitness/` (rule 9) |
| Add a document source | 1 adapter in `ingestion/<source>_export/adapter.py` (`list_changes`, `fetch`), its own construct, a `branches` entry in `infra/ingestion-stack.ts`, its numbers under `plan.sources` in `contracts/sync-protocol.contract.json` (AGENTS.md, "A third source needs") | `ingestion/tests/test_engine.py`, `tests/fitness/sync-alarms.fitness.test.ts`, `tests/fitness/sync-cadence.fitness.test.ts`, `tests/fitness/sync-machines.fitness.test.ts`, `tests/ingestion-engine-synth.test.ts` |
| Add a kind of identifier for related links | `src/modules/router/classifier.ts` (`detectIdentifiers`) | `src/modules/router/classifier.test.ts`, `classifier-ambiguity.test.ts` |
| Add an API protection mode | `infra/api-protection.ts` (`MODES`), the edge check in `src/adapters/serving/lambda-handler.ts` (`hasProxySecret`), the plugin side in `frontend/packages/backstage-plugin-rag-backend/src/apiProtection.ts`. A new mode needs an ADR. | `tests/api-protection.test.ts`, `tests/fitness/query-api.fitness.test.ts` |
| Add a query Lambda setting | 1 row in `contracts/query-lambda-env.contract.json`; written by `queryLambdaEnvironment`, read by `readConfig` | `tests/fitness/env-contract.fitness.test.ts` |
| Change a sync timeout, retrier, lock duration or the schedule | `SYNC_TIMING` and its neighbours in `infra/constructs/sync-timing.ts` (design 69, D-133; there is no in-Lambda time budget); the batch plan numbers in `contracts/sync-protocol.contract.json` (`plan`) | `tests/sync-timing.test.ts`, `tests/fitness/sync-cadence.fitness.test.ts`, `ingestion/tests/test_batch_plan.py` |
| Change which personal data the answer masks | `OUTPUT_PII_ENTITIES` in `infra/constructs/query-api-construct.ts`; `ioGuardrailVersionDescription` changes the version description so CloudFormation publishes a new guardrail version (D-118) | `tests/fitness/guardrail-version.fitness.test.ts` (block "output PII list and its version fingerprint (D-118)") |
| Change how follow-up questions keep their session | `src/modules/serving/session-binding.ts`; `SESSION_HEADER` and `USER_HEADER` in `src/adapters/serving/lambda-handler.ts`; on the Converse path `HISTORY_TURNS` and the rewrite in `src/adapters/bedrock/converse-generation.ts` and `TTL_SECONDS` in `src/adapters/dynamo/dynamo-conversation-store.ts` (D-180); on the rollback `SESSION_REFERENCE` in `src/adapters/bedrock/s3-vectors-retrieval.ts`; the client in `frontend/packages/rag-chat-core/src/conversation.ts` (D-120, D-122) | `src/modules/router/router.test.ts` (blocks for D-120 and D-122), `src/adapters/serving/lambda-handler.test.ts`, `src/adapters/bedrock/converse-generation.test.ts`, `src/adapters/dynamo/dynamo-conversation-store.test.ts`, `src/adapters/bedrock/s3-vectors-retrieval.test.ts` |
| Change the approved projects or spaces | `gitlabProjects` and `confluenceSpaces` in `deployment/production.json`, then a redeploy; CDK writes them into the exporter package (`allowlistJson`, `bundledFiles` in `infra/constructs/python-export-lambda.ts`, D-121) | `tests/export-allowlist-synth.test.ts`, `ingestion/tests/test_allowlist.py` |
| Add or rename an alarm | 1 of the 9 alarm files in `infra/constructs/` (AGENTS.md, "Alarms"), plus a row in `docs/RUNBOOK.md` | `tests/fitness/alarm-names.fitness.test.ts` (D-114, D-115) |
