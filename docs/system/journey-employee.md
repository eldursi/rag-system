# Journey 1: An employee asks a question

<div role="region" aria-label="An example question moves from search to a cited answer. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/slides/worked-example.png"><img src="../assets/slides/worked-example.png" alt="An example question moves from search to a cited answer" style="width: 1200px; max-width: none;"></a>
</div>

Scroll horizontally or open the image to read the diagram.

[View the steps](../assets/slides/worked-example.gif)

![A chat answer with citations](../assets/slides/ui-answer.png)

<div role="region" aria-label="An unanswered question returns a refusal. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/slides/refusal.png"><img src="../assets/slides/refusal.png" alt="An unanswered question returns a refusal" style="width: 1200px; max-width: none;"></a>
</div>

Scroll horizontally or open the image to read the diagram.

[View the steps](../assets/slides/refusal.gif)

<div role="region" aria-label="Guardrails check the question and the answer. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/slides/guardrails.png"><img src="../assets/slides/guardrails.png" alt="Guardrails check the question and the answer" style="width: 1200px; max-width: none;"></a>
</div>

Scroll horizontally or open the image to read the diagram.

[View the steps](../assets/slides/guardrails.gif)

- Part of the [user journeys](journeys.md). The words follow the [glossary](../glossary.md).
- Each source names the file and the symbol. The [user journeys](journeys.md) page gives the full source rule.
- A bare file name means the full path named earlier in the same table.

**Entry.** The chat "Ask the docs" in Backstage. Every outcome below is a screen the employee can see. A
second, smaller picture below the table shows the follow-up question and the feedback.

<div role="region" aria-label="The question reaches the API and the cost controls. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/slides/question-path.png"><img src="../assets/slides/question-path.png" alt="The question reaches the API and the cost controls" style="width: 1200px; max-width: none;"></a>
</div>

Scroll horizontally or open the image to read the diagram.

[View the steps](../assets/slides/question-path.gif)


<div role="region" aria-label="The system searches, generates and checks an answer. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/slides/question-path-2.png"><img src="../assets/slides/question-path-2.png" alt="The system searches, generates and checks an answer" style="width: 1200px; max-width: none;"></a>
</div>

Scroll horizontally or open the image to read the diagram.

[View the steps](../assets/slides/question-path-2.gif)


**The request path.** The browser calls the Backstage backend plugin. The plugin calls `POST /query` on API
Gateway, and API Gateway starts the query Lambda.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30}}}%%
flowchart TD
  EMP["Employee<br/>types a question, presses Ask"] --> UI["Browser<br/>rag-chat-core"]
  UI -->|"POST /query"| BE["Backstage backend plugin<br/>checks the limits, adds x-rag-user"]
  BE -->|"POST /query"| GW["API Gateway<br/>stage throttle"]
  GW -->|"starts"| QL["Query Lambda<br/>pause, cost guard, Answer policy"]
  QL -->|"hybrid search, then Converse<br/>(default path)"| BR["S3 Vectors index, Bedrock model<br/>and guardrail"]
  QL -.->|"answer, refusal or error,<br/>back the same way"| UI
```

**Part 1 of 5 - the screen and the Backstage limits.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
  A["Employee types a question<br/>and presses Ask"] --> B["Screen shows Thinking..."]
  B --> C{"Backstage backend:<br/>1 question in flight for this user?<br/>10 per minute, burst 5?<br/>18 in flight in total?"}
  C -->|"no"| BUSY["<b>Ask the docs is busy</b><br/>try again in a few seconds"]
  C -->|"yes, allowed"| D["API Gateway and the Lambda<br/>have a free slot? (part 2)"]
  B -->|"no reply after 35 s,<br/>or Stop pressed"| STOP["<b>Request stopped</b>"]

  classDef warn fill:#f0c24b33,stroke:#b07d00,stroke-width:2px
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

  classDef warn fill:#f0c24b33,stroke:#b07d00,stroke-width:2px
  class BUSY warn
```

**Part 3 of 5 - the pause and the daily limit.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
  F["Query Lambda reads the freshness table"]
  F --> G{"Content pause on?"}
  G -->|"yes"| PAUSED["<b>Paused for a content fix</b><br/>please try again later"]
  G -->|"no"| H["Cost guard reads the Spend stop<br/>and adds 1 to today's counter"]
  H --> I{"Spend stop on?"}
  I -->|"yes"| KS["<b>Paused: spending limit</b><br/>not answering right now"]
  I -->|"no"| I2{"Daily cap reached?"}
  I2 -->|"yes"| CAP["<b>Daily limit reached</b>"]
  I2 -->|"no"| J["Exact lookup, then Bedrock finds passages<br/>and writes a draft with the guardrail"]

  classDef warn fill:#f0c24b33,stroke:#b07d00,stroke-width:2px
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
  M -->|"no"| REF["<b>Couldn't find an answer</b><br/>I couldn't find an answer to this in the docs."]
  M -->|"yes"| ANS["Cited answer<br/>with numbered source links"]
  J -->|"Bedrock, audit or other<br/>fault"| FAIL["<b>Something went wrong</b>"]

  classDef good fill:#6fcf8633,stroke:#1f8a43,stroke-width:2px
  classDef bad fill:#f08a9633,stroke:#b8323f,stroke-width:2px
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

  classDef good fill:#6fcf8633,stroke:#1f8a43,stroke-width:2px
  classDef warn fill:#f0c24b33,stroke:#b07d00,stroke-width:2px
  class OK,ANS good
  class WARN warn
```

## What the employee sees, and what the system does

The table lists the steps in the order of the picture. The shorthand "chat code" means `rag-chat-core`, the shared code
that decides every wording. The "backend plugin" is `frontend/packages/backstage-plugin-rag-backend`.

| Step | The employee does or sees | The system does (component) | How long | Source |
|---|---|---|---|---|
| 1. Ask | Types in the box "Ask a question" (hint "Ask about internal docs..."). Presses Ask, or Enter. The button reads "Asking…". | The chat code posts the text to `/query`. The box keeps the text until an answer arrives. | At once. | `frontend/packages/rag-chat-ui/src/RagChat.tsx` (`RagChat`: the label, the placeholder, `submit`, the Ask button) |
| 2. Wait | Sees "Thinking…". A Stop button shows while the request runs. | The chat code holds the request open. | Up to 35 s, then the chat code stops it (constant `RAG_QUERY_TIMEOUT_MS`). | `RagChat.tsx` (`RagChat`: the status line, the Stop button); `frontend/packages/rag-chat-core/src/errors.ts` (`RAG_QUERY_TIMEOUT_MS`) |
| 3. Backend limits | If a limit trips: title "Ask the docs is busy". The text depends on the limit (see "The 3 Backstage limits" below the table). | Backend plugin: 3 limits, in memory. It answers 429 with kind `request/rate-limited` and `Retry-After: 5`. It also hashes the user name into `x-rag-user`. | In memory, so at once. A closed tab keeps its total slot for 30 s. | `frontend/packages/backstage-plugin-rag-backend/src/router.ts` (`MAX_IN_FLIGHT_PER_USER`, `MAX_IN_FLIGHT_TOTAL`, `BUCKET_BURST`, `BUCKET_REFILL_PER_MS`, `LAMBDA_MAY_RUN_MS`, `USER_BUSY`, `USER_RATE`, `ALL_BUSY`, `createQueryLimiter`, `forward`); title: `frontend/packages/rag-chat-core/src/types.ts` (`errorTitle`) |
| 4. API throttle | Same title "Ask the docs is busy". The text is "Ask the docs is busy. Try again in a few seconds." | API Gateway stage throttle: 3 requests per second, burst 10, best effort. The Lambda holds 20 answers at once. See "The 2 gateway answers" below the table. | A 429: at once. A throttle 500: 1 to 2 s wait before the retry. | `infra/constructs/query-api-construct.ts` (`QUERY_RESERVED_CONCURRENCY`, `STAGE_THROTTLE_RATE`, `STAGE_THROTTLE_BURST`); `frontend/packages/backstage-plugin-rag-backend/src/router.ts` (`GATEWAY_THROTTLE_BODY`, `callApi`, `forward`, `STILL_BUSY`); `frontend/packages/rag-chat-core/src/client.ts` (`isBusy`) |
| 5. Pause check | If paused: title "Paused for a content fix". Text "Ask the docs is paused while a page is removed. Please try again later." | `DynamoFreshnessCheck.authorizeAnswering` reads the Content pause item (`pk=content-pause`) and the last complete sync items with a strongly consistent read. A set pause gives 503 `content/paused`. The reason stays in the audit record. | 1 DynamoDB read: milliseconds (estimate). | `src/modules/router/router.ts` (`Router.steps`); `src/implementations/dynamo/dynamo-freshness-check.ts` (`DynamoFreshnessCheck.authorizeAnswering`); `src/modules/serving/handler.ts` (`messageForError`) |
| 6. Cap check | If the cap is reached: title "Daily limit reached". Text "Ask the docs has reached its daily question limit. It resets tomorrow." With the Spend stop on, the title is "Paused: spending limit" and the text is "Ask the docs has reached its spending limit and is not answering right now." It stays on until an Owner clears it. | `DynamoCostGuard`: 1 strongly consistent read of the Spend stop, then 1 conditional counter update. Both blocks give 429 (`cost/over-cap`, `cost/spend-stop`). The cap is org-wide, per UTC day (values: `DEPLOYER.md`, "The file, filled"). | 2 DynamoDB calls: milliseconds (estimate). The counter resets at 00:00 UTC. | `src/modules/router/router.ts` (`Router.steps`); `src/implementations/dynamo/dynamo-cost-guard.ts` (`DynamoCostGuard.authorizeAnswer`, `countOne`); `src/modules/serving/handler.ts` (`statusForError`, `messageForError`); `infra/config.ts` (`DEFAULT_DAILY_CAP`) |
| 7. Find and write | Nothing new on screen. | The exact lookup runs only when the text holds an identifier. When the lookup fails, the answer goes on without related links. Hybrid search finds passages in the S3 Vectors index: 1 embedding and 1 `QueryVectors` call with a keyword and a vector part. Then `Converse` writes a draft. The input and output guardrail runs inside the `Converse` call. | Limit: about 21 s (the Lambda timeout is 25 s, minus a 4 s reserve for the audit write). The typical time is not fixed in code `[VERIFY]` in dev. | `src/modules/router/router.ts` (`Router.steps`); `src/implementations/s3vectors/hybrid-retrieval.ts` (`hybridRetriever`); `src/implementations/bedrock/converse-generation.ts` (`ConverseGeneration`); `infra/constructs/query-api-construct.ts` (`queryTimeout` in `QueryApiConstruct`); `src/implementations/serving/lambda-handler.ts` (`QUERY_DEADLINE_AUDIT_RESERVE_MS`, `makeApiGatewayHandler`) |
| 8. Blocked question | Title "Outside what I can answer". Text "I can't help with this request." Shown as a refusal, not an error. The question still uses 1 unit of the cap. | When the guardrail blocks, the draft has no Evidence. `AnswerPolicy.finalise` returns a Refusal with the fixed block text. The chat code picks the title by matching that exact text. | Same call as step 7. | `src/modules/answering/answer-policy.ts` (`GUARDRAIL_BLOCK_TEXT`, `AnswerPolicy.finalise`); `frontend/packages/rag-chat-core/src/answer-view.ts` (`toAnswerView`); `types.ts` (`GUARDRAIL_BLOCK_TEXT`) |
| 9. Not grounded | Title "Couldn't find an answer". Text "I couldn't find an answer to this in the docs." Also shown when the draft has no citation, or the Non-answer check (optional) says it is a non-answer. | `AnswerPolicy.finalise` is the only answer gate. It runs the contextual grounding check with source, Question and answer. A failed check becomes a Refusal. | 1 Bedrock Guardrails call: about 1 s (estimate). | `answer-policy.ts` (`REFUSAL_TEXT`, `AnswerPolicy.finalise`); `answer-view.ts` (`toAnswerView`) |
| 10. Cited answer | The answer in Markdown, then a numbered list "Citations". Each card shows only a link. | The policy keeps the citations that resolve to a real passage, once per source. The serving module writes the audit record first. An audit failure gives 502 and no answer. | Whole request: under 25 s by the Lambda timeout. | `answer-policy.ts` (`resolveCitations`); `src/modules/serving/handler.ts` (`handleQuery`); `frontend/packages/rag-chat-ui/src/AnswerView.tsx` (`AnswerView`) |
| 11. Index age and warnings | Under every answer and every refusal: "Index updated 3 hours ago" (or "Index has not been updated yet"). If the index is old: "The index may be out of date. This answer could miss recent changes." If a source is partly updated: "Some sources could not be updated." | Index age check: `stale` is true when the oldest last complete sync is older than 48 h (default `indexWarnAfterHours`), or unknown. `partial` is true when a source kept content it could not update. Neither one blocks the answer. | 48 h is the default threshold. | `answer-view.ts` (`toIndexView`); `dynamo-freshness-check.ts` (`DynamoFreshnessCheck.indexStatus`); `infra/config.ts` (`DEFAULT_INDEX_WARN_AFTER_HOURS`) |
| 12. Something went wrong | Title "Something went wrong". Text "Something went wrong on our side and the question was not answered. Please try again shortly." The timeout of Bedrock shows "The search took too long and was stopped. Please try again." (title "Something went wrong"). | `statusForError` maps retrieval, lookup, cost-store, grounding and audit faults to 502, and a timeout to 504. The raw AWS message stays in the audit record. | See step 7. | `src/modules/serving/handler.ts` (`statusForError`, `messageForError`) |
| 13. No reply, Stop, or no network | Title "Request stopped". Text "No response after 35 seconds, so the request was stopped. The service may be busy — please try again." or "Request cancelled." A network fault shows "Something went wrong". | The chat code stops its own request. The backend plugin has the same 35 s deadline and answers 504 `retrieval/timeout`. | 35 s. | `errors.ts` (`RAG_QUERY_TIMEOUT_MS`, `ragErrorMessage`); `frontend/packages/backstage-plugin-rag-backend/src/router.ts` (`DEFAULT_TIMEOUT_MS`, `TIMED_OUT`) |
| 14. Follow-up question | Types the next question in the same thread. The earlier turns stay on screen. "New conversation" starts again. | The chat code sends the last `sessionId` as `x-rag-session-id`. The backend plugin forwards it. The conversation table keeps the last 3 turns, and the question is rewritten into a standalone one for the search. See "Sessions by protection mode" below the table. | 24 h after the last turn (DynamoDB TTL). | `frontend/packages/rag-chat-core/src/client.ts` (`RagClient.query`); `frontend/packages/rag-chat-core/src/conversation.ts` (`addTurn`); `frontend/packages/backstage-plugin-rag-backend/src/router.ts` (`SESSION_HEADER`, `forward`); `src/modules/serving/handler.ts` (`handleQuery`); `src/modules/serving/session-binding.ts` (`signSession`, `openSession`); `src/implementations/bedrock/converse-generation.ts` (`ConverseGeneration`); `src/implementations/dynamo/dynamo-conversation-store.ts` (`DynamoConversationStore`); `RagChat.tsx` (`RagChat`: the "New conversation" button) |
| 15. Feedback | Under an answer or a refusal: a thumbs-up button and "Report a problem". The report form has "Category (optional)" with Not factually correct, Outdated, Missing source, Other, and "What went wrong?". Then Submit. Success shows "Thanks — reported". A fault shows "Couldn't submit feedback. Please try again." | `POST /feedback` stores 1 verdict per answer. It answers 400 for 6 bad inputs (see "Feedback that the API refuses" below the table). The store failing gives 502. Feedback never changes an answer. The backend plugin forwards it with no per-user limit. | At once (estimate: 1 DynamoDB write). | `frontend/packages/rag-chat-ui/src/FeedbackControl.tsx` (`FeedbackControl`); `types.ts` (`FEEDBACK_CATEGORIES`, `feedbackCategoryLabel`); `src/modules/serving/feedback-handler.ts` (`handleFeedback`, `MAX_TRACE_ID_CHARS`, `MAX_COMMENT_CHARS`); `frontend/packages/backstage-plugin-rag-backend/src/router.ts` (`forward`: no limit on `/feedback`) |

**The 3 Backstage limits** (step 3; source: `router.ts` of the backend plugin, symbols in the step 3 row).

| Limit | Value | Message shown |
|---|---|---|
| Questions in flight for 1 User | 1 | "You already have a question in progress. Wait for its answer, then ask again." |
| Questions per User over time | A bucket of 10 per minute, burst 5 | "You asked many questions in a short time. Wait a few seconds, then ask again." |
| Questions in flight in total | 18 | "Ask the docs is busy. Try again in a few seconds." |

**The 2 gateway answers** (step 4; source: the step 4 row).

| Gateway answer | Cause | Backend action | Chat UI shows |
|---|---|---|---|
| 429 | Over the stage throttle (3 per second, burst 10) | Passes the 429 on. No retry. | "Ask the docs is busy" |
| 500 with the body `{"message": "Internal server error"}` | All 20 Lambda slots are busy | Only this exact 500: waits 1 s plus up to 1 s, then retries once | The answer, if the retry gets a slot |
| A second throttle 500 | The retry also found no slot | Answers 503 with kind `request/rate-limited` | "Ask the docs is busy" |

**Sessions by protection mode** (step 14; source: `session-binding.ts`, the step 14 row).

| Mode | Session id sent | Another User's id | Expired or unknown session |
|---|---|---|---|
| `secret-header` | A signed session id tied to the User | Starts a new session | The table holds no turns for it, so a new session starts. |
| `none` | The raw session id | Whoever holds the id can continue it | The same as `secret-header` |

**Feedback that the API refuses** (step 15; HTTP 400; source: `feedback-handler.ts`, `handleFeedback`):

- A missing Trace id.
- A Trace id over 256 characters.
- A verdict that is not `up` or `down`.
- An unknown category.
- A category on a thumbs up.
- A comment over 2000 characters.

The follow-up question and the feedback start from any answer or refusal on screen.

**Part 1 of 3 - a follow-up question: the session check.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 20, "rankSpacing": 18, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
  S0["Answer or refusal<br/>is on screen"] --> NEXT{"What does the<br/>employee do next?"}
  NEXT -->|"asks a follow-up"| FU{"API protection mode?"}
  FU -->|"secret-header"| S2{"Session id signed<br/>for this User?"}
  FU -->|"none"| S3["Turns stored for the session id?<br/>(part 2)"]
  S2 -->|"yes"| S3
  S2 -->|"no"| NEW["A new session starts<br/>and no error shows"]

  classDef info fill:#5b8def40,stroke:#2f62b8,stroke-width:2px
  class NEW info
```

**Part 2 of 3 - a follow-up question: the conversation continues or starts new.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
  S3{"Turns stored for<br/>the session id?"}
  S3 -->|"yes"| CONT["The last 3 turns go with<br/>the question"]
  S3 -->|"expired or unknown"| NEW["A new session starts<br/>and no error shows"]
  CONT --> Q1["Question runs the same path<br/>as the first picture"]
  NEW --> Q1

  classDef info fill:#5b8def40,stroke:#2f62b8,stroke-width:2px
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

  classDef good fill:#6fcf8633,stroke:#1f8a43,stroke-width:2px
  classDef bad fill:#f08a9633,stroke:#b8323f,stroke-width:2px
  class THX good
  class FBERR bad
```

**Things to know about this journey.**

Which outcomes use 1 unit of the daily cap (source: `dynamo-cost-guard.ts`, `DynamoCostGuard.authorizeAnswer`; `router.ts`, `Router.steps`):

| Outcome | Uses 1 cap unit? |
|---|---|
| A cited answer | Yes |
| A refusal | Yes |
| A blocked question | Yes |
| A fault after the cost guard | Yes |
| A "busy" stop | No |
| The Content pause | No |
| The cap stop | No |
| The Spend stop ("Paused: spending limit") | No |

- A stale or partial warning appears on answers, refusals and on the pause error (when the check read the index).
- "Related pages" shows exact hits that the answer does not cite, as plain links. It shows only on a grounded answer, never on a refusal. The hits come from the GitLab front-matter `identifiers` ([Journey 2](journey-content-owner.md)). Source: `src/modules/router/router.ts` (`relatedLinks`); `frontend/packages/rag-chat-core/src/answer-view.ts` (`toAnswerView`).
