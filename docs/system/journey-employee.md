# Journey 1: An employee asks a question

Part of the [user journeys](journeys.md). The words follow the [glossary](../CONTEXT.md). Each source names the file and the symbol (a function, constant or class), or the file and the section heading for a doc. A source gives no line numbers, because lines move. A bare file name means the full path named earlier in the same table.

**Entry.** The chat "Ask the docs" in Backstage. The browser calls the Backstage backend plugin. The plugin calls
`POST /query` on API Gateway, and API Gateway starts the query Lambda. Every outcome below is a screen the
employee can see. A second, smaller picture below the table shows the follow-up question and the feedback.

**Part 1 of 5 - the screen and the Backstage limits.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
  A["Employee types a question<br/>and presses Ask"] --> B["Screen shows Thinking..."]
  B --> C{"Backstage backend:<br/>1 question in flight for this user?<br/>10 per minute, burst 5?<br/>18 in flight in total?"}
  C -->|"no"| BUSY["<b>Ask the docs is busy</b><br/>try again in a few seconds"]
  C -->|"yes, allowed"| D["API Gateway and the Lambda<br/>have a free slot? (part 2)"]
  B -->|"no reply after 35 s,<br/>or Stop pressed"| STOP["<b>Request stopped</b>"]

  classDef warn fill:#7a5a00,stroke:#f0c24b,color:#ffffff
  class BUSY,STOP warn
```

**Part 2 of 5 - the free slot in API Gateway and the Lambda.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 20, "rankSpacing": 18, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
  C["Backstage backend<br/>allows the question"]
  C --> D{"API Gateway and<br/>the Lambda have a free slot?"}
  D -->|"no, Lambda full:<br/>gateway 500"| E["Backend waits 1 to 2 s<br/>and retries once"]
  D -->|"no, stage throttle:<br/>429, no retry"| BUSY["<b>Ask the docs is busy</b><br/>try again in a few seconds"]
  E --> D2{"Slot free now?"}
  D2 -->|"no"| BUSY
  D2 -->|"yes"| F
  D -->|"yes"| F["Query Lambda reads the freshness table"]

  classDef warn fill:#7a5a00,stroke:#f0c24b,color:#ffffff
  class BUSY warn
```

**Part 3 of 5 - the pause and the daily limit.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
  F["Query Lambda reads the freshness table"]
  F --> G{"Operator pause on?"}
  G -->|"yes"| PAUSED["<b>Answering is paused</b><br/>please try again later"]
  G -->|"no"| H["Cost guard reads the kill switch<br/>and adds 1 to today's counter"]
  H --> I{"Kill switch on?"}
  I -->|"yes"| KS["<b>Service paused</b><br/>an operator stopped answering"]
  I -->|"no"| I2{"Daily cap reached?"}
  I2 -->|"yes"| CAP["<b>Daily limit reached</b>"]
  I2 -->|"no"| J["Exact lookup, then Bedrock finds passages<br/>and writes a draft with the guardrail"]

  classDef warn fill:#7a5a00,stroke:#f0c24b,color:#ffffff
  class PAUSED,KS,CAP warn
```

**Part 4 of 5 - the guardrail and the Answer policy.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
  J["Exact lookup, then Bedrock finds passages<br/>and writes a draft with the guardrail"]
  J --> K{"Guardrail blocks<br/>the question?"}
  K -->|"yes"| BLOCK["<b>Outside what I can answer</b><br/>I can't help with this request."]
  K -->|"no"| L["Answer policy checks<br/>citations and grounding"]
  L --> M{"Cited and grounded?"}
  M -->|"no"| REF["<b>Couldn't find a grounded answer</b><br/>I couldn't find a grounded answer in the docs."]
  M -->|"yes"| ANS["Cited answer<br/>with numbered source links"]
  J -->|"Bedrock, audit or other<br/>fault"| FAIL["<b>Something went wrong</b>"]

  classDef good fill:#1f6b33,stroke:#6fcf86,color:#ffffff
  classDef bad fill:#8a2330,stroke:#f08a96,color:#ffffff
  class ANS good
  class FAIL,BLOCK,REF bad
```

**Part 5 of 5 - the line under the answer.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
  ANS["Cited answer<br/>with numbered source links"]
  ANS --> N{"Index older than 48 h<br/>or partly updated?"}
  N -->|"no"| OK["Answer and the line<br/>Index updated N hours ago"]
  N -->|"yes"| WARN["Same answer plus a warning line"]

  classDef good fill:#1f6b33,stroke:#6fcf86,color:#ffffff
  classDef warn fill:#7a5a00,stroke:#f0c24b,color:#ffffff
  class OK,ANS good
  class WARN warn
```

## What the employee sees, and what the system does

The table lists the steps in the order of the picture. The shorthand "client" means `rag-chat-core`, the shared code
that decides every wording (D-60). The "backend plugin" is `frontend/packages/backstage-plugin-rag-backend`.

| Step | The employee does or sees | The system does (component) | How long | Source |
|---|---|---|---|---|
| 1. Ask | Types in the box "Ask a question" (hint "Ask about internal docs..."). Presses Ask, or Enter. The button reads "Asking…". | The client posts the text to `/query`. The box keeps the text until an answer arrives. | At once. | `frontend/packages/rag-chat-ui/src/RagChat.tsx` (`RagChat`: the label, the placeholder, `submit`, the Ask button) |
| 2. Wait | Sees "Thinking…". A Stop button shows while the request runs. | The client holds the request open. | Up to 35 s, then the client stops it (constant `RAG_QUERY_TIMEOUT_MS`). | `RagChat.tsx` (`RagChat`: the status line, the Stop button); `frontend/packages/rag-chat-core/src/errors.ts` (`RAG_QUERY_TIMEOUT_MS`) |
| 3. Backend limits | If a limit trips: title "Ask the docs is busy". The text is "You already have a question in progress. Wait for its answer, then ask again.", or "You asked many questions in a short time. Wait a few seconds, then ask again.", or "Ask the docs is busy. Try again in a few seconds." | Backend plugin: 1 question in flight per user, a bucket of 10 per minute with burst 5, 18 in flight in total. It answers 429 with kind `request/rate-limited` and `Retry-After: 5`. It also hashes the user name into `x-rag-user`. | In memory, so at once. A closed tab keeps its total slot for 30 s. | `frontend/packages/backstage-plugin-rag-backend/src/router.ts` (`MAX_IN_FLIGHT_PER_USER`, `MAX_IN_FLIGHT_TOTAL`, `BUCKET_BURST`, `BUCKET_REFILL_PER_MS`, `LAMBDA_MAY_RUN_MS`, `USER_BUSY`, `USER_RATE`, `ALL_BUSY`, `createQueryLimiter`, `forward`); title: `frontend/packages/rag-chat-core/src/types.ts` (`errorTitle`) |
| 4. API throttle | Same title "Ask the docs is busy". The text is "Ask the docs is busy. Try again in a few seconds." | API Gateway stage throttle: 3 requests per second, burst 10, best effort. Over that rate the gateway answers 429. The backend passes the 429 on, and the client shows "busy". The Lambda holds 20 answers at once. When all 20 are busy, API Gateway answers HTTP 500 with its own body `{"message": "Internal server error"}`. Only that exact 500 makes the backend wait 1 s plus up to 1 s, then retry once (D-141). A second throttle 500 gives 503 with the same kind. | A 429: at once. A throttle 500: 1 to 2 s wait before the retry. | `infra/constructs/query-api-construct.ts` (`QUERY_RESERVED_CONCURRENCY`, `STAGE_THROTTLE_RATE`, `STAGE_THROTTLE_BURST`); `frontend/packages/backstage-plugin-rag-backend/src/router.ts` (`GATEWAY_THROTTLE_BODY`, `callApi`, `forward`, `STILL_BUSY`); `frontend/packages/rag-chat-core/src/client.ts` (`isBusy`) |
| 5. Pause check | If paused: title "Answering is paused". Text "Answering is paused while the document index is being updated. Please try again later." | `DynamoFreshnessGate.authorizeAnswering` reads the `pause` item and the Source Watermarks with a strongly consistent read. A set pause gives 503 `freshness/paused`. The reason stays in the audit record. | 1 DynamoDB read: milliseconds (estimate). | `src/modules/router/router.ts` (`Router.steps`); `src/adapters/dynamo/dynamo-freshness-gate.ts` (`DynamoFreshnessGate.authorizeAnswering`); `src/modules/serving/handler.ts` (`messageForError`) |
| 6. Cap check | If the cap is reached: title "Daily limit reached". Text "The daily query allowance for this service has been used up. It resets tomorrow." With the kill switch on, the title is "Service paused" (D-159) and the text is "This service has been paused by an operator and is not answering questions right now." It stays on until an operator resets it. | `DynamoCostGuard`: 1 strongly consistent read of the kill switch, then 1 conditional counter update. Both blocks give 429 (`cost/over-cap`, `cost/kill-switch`). The cap is org-wide, per UTC day. Default 10 questions. | 2 DynamoDB calls: milliseconds (estimate). The counter resets at 00:00 UTC. | `src/modules/router/router.ts` (`Router.steps`); `src/adapters/dynamo/dynamo-cost-guard.ts` (`DynamoCostGuard.authorizeAgenticCall`, `countOne`); `src/modules/serving/handler.ts` (`statusForError`, `messageForError`); `infra/config.ts` (`DEFAULT_DAILY_CAP`) |
| 7. Find and write | Nothing new on screen. | The exact lookup runs only when the text holds an identifier. A failed lookup fails soft (D-98). Bedrock `RetrieveAndGenerate` finds passages in the Knowledge Base and writes a draft. The input and output guardrail runs inside this call. | Limit: about 21 s (the Lambda timeout is 25 s, minus a 4 s reserve for the audit write). The typical time is not fixed in code `[VERIFY]` in dev. | `src/modules/router/router.ts` (`Router.steps`); `infra/constructs/query-api-construct.ts` (`queryTimeout` in `QueryApiConstruct`); `src/adapters/serving/lambda-handler.ts` (`QUERY_DEADLINE_AUDIT_RESERVE_MS`, `makeApiGatewayHandler`) |
| 8. Blocked question | Title "Outside what I can answer". Text "I can't help with this request." Shown as a refusal, not an error. The question still uses 1 unit of the cap. | When the guardrail blocks, the draft has no evidence. `AnswerPolicy.finalise` returns a Refusal with the fixed block text. The client picks the title by matching that exact text. | Same call as step 7. | `src/modules/answering/answer-policy.ts` (`GUARDRAIL_BLOCK_TEXT`, `AnswerPolicy.finalise`); `frontend/packages/rag-chat-core/src/answer-view.ts` (`toAnswerView`); `types.ts` (`GUARDRAIL_BLOCK_TEXT`) |
| 9. Not grounded | Title "Couldn't find a grounded answer". Text "I couldn't find a grounded answer in the docs." Also shown when the draft has no citation, or the answerability judge (optional) says it is a non-answer. | `AnswerPolicy.finalise` is the only answer gate (D-49). It runs the contextual grounding check with source, query and answer. A failed check becomes a Refusal. | 1 Bedrock Guardrails call: about 1 s (estimate). | `answer-policy.ts` (`REFUSAL_TEXT`, `AnswerPolicy.finalise`); `answer-view.ts` (`toAnswerView`) |
| 10. Cited answer | The answer in Markdown, then a numbered list "Citations". Each card shows only a link (D-119). | The policy keeps the citations that resolve to a real passage, once per source. The serving module writes the audit record first. An audit failure gives 502 and no answer. | Whole request: under 25 s by the Lambda timeout. | `answer-policy.ts` (`resolveCitations`); `src/modules/serving/handler.ts` (`handleQuery`); `frontend/packages/rag-chat-ui/src/AnswerView.tsx` (`AnswerView`) |
| 11. Index age and warnings | Under every answer and every refusal: "Index updated 3 hours ago" (or "Index has not been updated yet"). If the index is old: "The index may be out of date. This answer could miss recent changes." If a source is partly updated: "Some sources could not be updated." | Freshness gate: `stale` is true when the oldest Source Watermark is older than 48 h (default `indexWarnAfterHours`), or unknown. `partial` is true when a source kept content it could not update. Neither one blocks the answer (D-75). | 48 h is the default threshold. | `answer-view.ts` (`toIndexView`); `dynamo-freshness-gate.ts` (`DynamoFreshnessGate.indexStatus`); `infra/config.ts` (`DEFAULT_INDEX_WARN_AFTER_HOURS`) |
| 12. Something went wrong | Title "Something went wrong". Text "Something went wrong on our side and the question was not answered. Please try again shortly." The timeout of Bedrock shows "The search took too long and was stopped. Please try again." (title "Something went wrong"). | `statusForError` maps retrieval, lookup, cost-store, grounding and audit faults to 502, and a timeout to 504. The raw AWS message stays in the audit record. | See step 7. | `src/modules/serving/handler.ts` (`statusForError`, `messageForError`) |
| 13. No reply, Stop, or no network | Title "Request stopped". Text "No response after 35 seconds, so the request was stopped. The service may be busy — please try again." or "Request cancelled." A network fault shows "Something went wrong". | The client aborts its own request. The backend plugin has the same 35 s deadline and answers 504 `retrieval/timeout`. | 35 s. | `errors.ts` (`RAG_QUERY_TIMEOUT_MS`, `ragErrorMessage`); `frontend/packages/backstage-plugin-rag-backend/src/router.ts` (`DEFAULT_TIMEOUT_MS`, `TIMED_OUT`) |
| 14. Follow-up question | Types the next question in the same thread. The earlier turns stay on screen. "New conversation" starts again. | The client sends the last `sessionId` as `x-rag-session-id`. The backend plugin forwards it. In mode `secret-header` the session is a sealed token tied to the user, and a token from another user starts a new session. In mode `none` whoever holds the id can continue it (D-122). Bedrock keeps the earlier turns. If Bedrock refuses an expired or unknown session, the question is asked once more without it. | The session lifetime is Bedrock's. The repo sets none `[VERIFY]`. | `frontend/packages/rag-chat-core/src/client.ts` (`RagClient.query`); `frontend/packages/rag-chat-core/src/conversation.ts` (`addTurn`); `frontend/packages/backstage-plugin-rag-backend/src/apiProtection.ts` (`SESSION_HEADER`, `withSessionHeader`); `src/modules/serving/handler.ts` (`handleQuery`); `src/modules/serving/session-binding.ts` (`sealSession`, `openSession`); `src/adapters/bedrock/s3-vectors-retrieval.ts` (`S3VectorsRetrieval.generate`); `RagChat.tsx` (`RagChat`: the "New conversation" button) |
| 15. Feedback | Under an answer or a refusal: a thumbs-up button and "Report a problem". The report form has "Category (optional)" with Not factually correct, Outdated, Missing source, Other, and "What went wrong?". Then Submit. Success shows "Thanks — reported". A fault shows "Couldn't submit feedback. Please try again." | `POST /feedback` stores 1 verdict per answer. It answers 400 for 5 bad inputs. They are a missing trace id, a bad verdict, an unknown category, a category on a thumbs up, and a comment over 2000 characters. The store failing gives 502. Feedback never changes an answer. The backend plugin forwards it with no per-user limit. | At once (estimate: 1 DynamoDB write). | `frontend/packages/rag-chat-ui/src/FeedbackControl.tsx` (`FeedbackControl`); `types.ts` (`FEEDBACK_CATEGORIES`, `feedbackCategoryLabel`); `src/modules/serving/feedback-handler.ts` (`handleFeedback`); `frontend/packages/backstage-plugin-rag-backend/src/router.ts` (`forward`: no limit on `/feedback`) |

The follow-up question and the feedback start from any answer or refusal on screen.

**Part 1 of 3 - a follow-up question: the session check.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 20, "rankSpacing": 18, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
  S0["Answer or refusal<br/>is on screen"] --> NEXT{"What does the<br/>employee do next?"}
  NEXT -->|"asks a follow-up"| FU{"API protection mode?"}
  FU -->|"secret-header"| S2{"Session token sealed<br/>for this user?"}
  FU -->|"none"| S3["Bedrock knows the session id?<br/>(part 2)"]
  S2 -->|"yes"| S3
  S2 -->|"no"| NEW["A new session starts<br/>and no error shows"]

  classDef info fill:#244a8a,stroke:#8fb4f0,color:#ffffff
  class NEW info
```

**Part 2 of 3 - a follow-up question: the conversation continues or starts new.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
  S3{"Bedrock knows<br/>the session id?"}
  S3 -->|"yes"| CONT["Bedrock continues<br/>the conversation"]
  S3 -->|"expired or unknown"| NEW["A new session starts<br/>and no error shows"]
  CONT --> Q1["Question runs the same path<br/>as the first picture"]
  NEW --> Q1

  classDef info fill:#244a8a,stroke:#8fb4f0,color:#ffffff
  class CONT,NEW info
```

**Part 3 of 3 - feedback on an answer.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
  NEXT{"What does the<br/>employee do next?"}
  NEXT -->|"rates the answer"| FB{"Thumbs up or<br/>Report a problem?"}
  FB -->|"thumbs up"| FB1["POST /feedback, verdict up"]
  FB -->|"Report a problem"| FB2["Optional category and comment,<br/>then Submit: verdict down"]
  FB1 --> FB3{"API accepts it?"}
  FB2 --> FB3
  FB3 -->|"yes"| THX["Thanks - reported"]
  FB3 -->|"no"| FBERR["Couldn't submit feedback.<br/>Please try again."]

  classDef good fill:#1f6b33,stroke:#6fcf86,color:#ffffff
  classDef bad fill:#8a2330,stroke:#f08a96,color:#ffffff
  class THX good
  class FBERR bad
```

**Things to know about this journey.**

- A blocked question, a refusal and an answer each use 1 unit of the daily cap. A fault after the cost guard also uses 1. A "busy" stop, a pause and a cap stop use none.
- A stale or partial warning appears on answers, refusals and on the pause error (when the gate read the index).
- When the question names an exact identifier, the answer also shows "Related pages": plain links to the matching documents (D-160). They come from the GitLab front-matter `identifiers` ([Journey 2](journey-content-owner.md)).
