# User journeys

This page follows 3 people through the system, 1 step at a time. The employee asks a question. The content owner
publishes, changes or removes a page. The deployer and the owner change the settings and deploy. Each journey has 1 picture
and 1 table. A picture that is too big for 1 screen is cut into parts: read the parts in order. The table says what the person sees, what the system does, how long it takes and which file proves it.
The code is the source of truth. A fact that the code does not prove is marked `[VERIFY]`. Timing that is not a
constant in the code is marked "estimate".

Paths are repo-relative and written as `file:line`. Line numbers are from `main` on 2026-11-25.
The words follow the [glossary](../CONTEXT.md). For the parts and their entry points, see the [system map](system-map.md).

## The 3 people and where their journeys meet

The journeys meet at 3 places. The corpus connects the content owner to the employee. The API connects the
employee to the system. The deployment connects the owner and the deployer to both.

**Part 1 of 2 - how the employee and the content owner reach the corpus.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
  EMP["Employee<br/>asks questions in Backstage"]
  CO["Content owner<br/>writes pages in GitLab or Confluence"]

  subgraph SYS["The system in eu-west-1"]
    API["The API<br/>POST /query and POST /feedback"]
    CORPUS["The corpus<br/>S3 files and the Knowledge Base"]
    SYNC["The sync<br/>twice a day"]
  end

  EMP -->|"Journey 1: question,<br/>answer, feedback"| API
  API -->|"reads passages"| CORPUS
  CO -->|"Journey 2: publish,<br/>change, remove"| SYNC
  SYNC -->|"writes changed pages only"| CORPUS
```

**Part 2 of 2 - how the owner and the deployer shape the system.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
  DEP["Owner and deployer<br/>approve sources, set limits, deploy"]

  subgraph SYS["The system in eu-west-1"]
    API["The API<br/>POST /query and POST /feedback"]
    SYNC["The sync<br/>twice a day"]
    DEPLOY["The deployment<br/>2 CDK stacks and the Allowlist"]
  end

  DEP -->|"Journey 3: settings and<br/>deploy"| DEPLOY
  DEPLOY -.->|"defines which sources<br/>the sync may read"| SYNC
  DEPLOY -.->|"defines the cap, the<br/>model and the protection<br/>mode"| API
```

---

## Journey 1: An employee asks a question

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
  D -->|"no, gateway 500 or 429"| E["Backend waits 1 to 2 s<br/>and retries once"]
  E --> D2{"Slot free now?"}
  D2 -->|"no"| BUSY["<b>Ask the docs is busy</b><br/>try again in a few seconds"]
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
  H --> I{"Kill switch on<br/>or daily cap reached?"}
  I -->|"yes"| CAP["<b>Daily limit reached</b>"]
  I -->|"no"| J["Exact lookup, then Bedrock finds passages<br/>and writes a draft with the guardrail"]

  classDef warn fill:#7a5a00,stroke:#f0c24b,color:#ffffff
  class PAUSED,CAP warn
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

### What the employee sees, and what the system does

The table lists the steps in the order of the picture. The shorthand "client" means `rag-chat-core`, the shared code
that decides every wording (D-60). The "backend plugin" is `frontend/packages/backstage-plugin-rag-backend`.

| Step | The employee does or sees | The system does (component) | How long | Source |
|---|---|---|---|---|
| 1. Ask | Types in the box "Ask a question" (hint "Ask about internal docs..."). Presses Ask, or Enter. The button reads "Asking…". | The client posts the text to `/query`. The box keeps the text until an answer arrives. | At once. | `frontend/packages/rag-chat-ui/src/RagChat.tsx:117`, `:133`, `:76`, `:139` |
| 2. Wait | Sees "Thinking…". A Stop button shows while the request runs. | The client holds the request open. | Up to 35 s, then the client stops it (constant `RAG_QUERY_TIMEOUT_MS`). | `RagChat.tsx:160`, `:149`; `frontend/packages/rag-chat-core/src/errors.ts:18` |
| 3. Backend limits | If a limit trips: title "Ask the docs is busy". The text is "You already have a question in progress. Wait for its answer, then ask again.", or "You asked many questions in a short time. Wait a few seconds, then ask again.", or "Ask the docs is busy. Try again in a few seconds." | Backend plugin: 1 question in flight per user, a bucket of 10 per minute with burst 5, 18 in flight in total. It answers 429 with kind `request/rate-limited` and `Retry-After: 5`. It also hashes the user name into `x-rag-user`. | In memory, so at once. A closed tab keeps its total slot for 30 s. | `frontend/packages/backstage-plugin-rag-backend/src/router.ts:51-59`, `:66-68`, `:165`, `:173-178`; title `frontend/packages/rag-chat-core/src/types.ts:216` |
| 4. API throttle | Same title "Ask the docs is busy". The text is "Ask the docs is busy. Try again in a few seconds." | API Gateway stage throttle: 3 requests per second, burst 10, best effort. The Lambda holds 20 answers at once. A gateway 500 or 429 makes the backend wait 1 s plus up to 1 s, then retry once. A second failure gives 503 with the same kind. | 1 to 2 s wait before the retry. | `infra/constructs/query-api-construct.ts:93`, `:101-102`; `router.ts:74-80`, `:186-189` |
| 5. Pause check | If paused: title "Answering is paused". Text "Answering is paused while the document index is being updated. Please try again later." | `DynamoFreshnessGate.authorizeAnswering` reads the `pause` item and the Source Watermarks with a strongly consistent read. A set pause gives 503 `freshness/paused`. The reason stays in the audit record. | 1 DynamoDB read: milliseconds (estimate). | `src/modules/router/router.ts:104-109`; `src/adapters/dynamo/dynamo-freshness-gate.ts:61`, `:83-88`; `src/modules/serving/handler.ts:119-120` |
| 6. Cap check | If the cap is reached: title "Daily limit reached". Text "The daily query allowance for this service has been used up. It resets tomorrow." With the kill switch on, the title is the same and the text is "This service has been paused by an operator and is not answering questions right now." | `DynamoCostGuard`: 1 strongly consistent read of the kill switch, then 1 conditional counter update. Both blocks give 429 (`cost/over-cap`, `cost/kill-switch`). The cap is org-wide, per UTC day. Default 10 questions. | 2 DynamoDB calls: milliseconds (estimate). The counter resets at 00:00 UTC. | `src/modules/router/router.ts:112-118`; `src/adapters/dynamo/dynamo-cost-guard.ts:77-80`, `:104`; `src/modules/serving/handler.ts:81-83`, `:112-115`; `infra/config.ts:52` |
| 7. Find and write | Nothing new on screen. | The exact lookup runs only when the text holds an identifier. A failed lookup fails soft (D-98). Bedrock `RetrieveAndGenerate` finds passages in the Knowledge Base and writes a draft. The input and output guardrail runs inside this call. | Limit: about 21 s (the Lambda timeout is 25 s, minus a 4 s reserve for the audit write). The typical time is not fixed in code `[VERIFY]` in dev. | `src/modules/router/router.ts:125-130`; `infra/constructs/query-api-construct.ts:315`; `src/adapters/serving/lambda-handler.ts:85`, `:209` |
| 8. Blocked question | Title "Outside what I can answer". Text "I can't help with this request." Shown as a refusal, not an error. The question still uses 1 unit of the cap. | When the guardrail blocks, the draft has no evidence. `AnswerPolicy.finalise` returns a Refusal with the fixed block text. The client picks the title by matching that exact text. | Same call as step 7. | `src/modules/answering/answer-policy.ts:15`, `:71-74`; `frontend/packages/rag-chat-core/src/answer-view.ts:109`; `types.ts:263` |
| 9. Not grounded | Title "Couldn't find a grounded answer". Text "I couldn't find a grounded answer in the docs." Also shown when the draft has no citation, or the answerability judge (optional) says it is a non-answer. | `AnswerPolicy.finalise` is the only answer gate (D-49). It runs the contextual grounding check with source, query and answer. A failed check becomes a Refusal. | 1 Bedrock Guardrails call: about 1 s (estimate). | `answer-policy.ts:11`, `:78-86`, `:96-100`; `answer-view.ts:109` |
| 10. Cited answer | The answer in Markdown, then a numbered list "Citations". Each card shows only a link (D-119). | The policy keeps the citations that resolve to a real passage, once per source. The serving module writes the audit record first. An audit failure gives 502 and no answer. | Whole request: under 25 s by the Lambda timeout. | `answer-policy.ts:21-45`; `src/modules/serving/handler.ts:334-336`; `frontend/packages/rag-chat-ui/src/AnswerView.tsx:49-62` |
| 11. Index age and warnings | Under every answer and every refusal: "Index updated 3 hours ago" (or "Index has not been updated yet"). If the index is old: "The index may be out of date. This answer could miss recent changes." If a source is partly updated: "Some sources could not be updated." | Freshness gate: `stale` is true when the oldest Source Watermark is older than 48 h (default `indexWarnAfterHours`), or unknown. `partial` is true when a source kept content it could not update. Neither one blocks the answer (D-75). | 48 h is the default threshold. | `answer-view.ts:87-93`; `dynamo-freshness-gate.ts:99-121`; `infra/config.ts:138` |
| 12. Something went wrong | Title "Something went wrong". Text "Something went wrong on our side and the question was not answered. Please try again shortly." The timeout of Bedrock shows "The search took too long and was stopped. Please try again." (title "Something went wrong"). | `statusForError` maps retrieval, lookup, cost-store, grounding and audit faults to 502, and a timeout to 504. The raw AWS message stays in the audit record. | See step 7. | `handler.ts:79-103`, `:122-136` |
| 13. No reply, Stop, or no network | Title "Request stopped". Text "No response after 35 seconds, so the request was stopped. The service may be busy — please try again." or "Request cancelled." A network fault shows "Something went wrong". | The client aborts its own request. The backend plugin has the same 35 s deadline and answers 504 `retrieval/timeout`. | 35 s. | `errors.ts:18`, `:70-78`; `router.ts:26`, `:44-47` |
| 14. Follow-up question | Types the next question in the same thread. The earlier turns stay on screen. "New conversation" starts again. | The client sends the last `sessionId` as `x-rag-session-id`. The backend plugin forwards it. In mode `secret-header` the session is a sealed token tied to the user, and a token from another user starts a new session. In mode `none` whoever holds the id can continue it (D-122). Bedrock keeps the earlier turns. If Bedrock refuses an expired or unknown session, the question is asked once more without it. | The session lifetime is Bedrock's. The repo sets none `[VERIFY]`. | `frontend/packages/rag-chat-core/src/client.ts:120`; `conversation.ts:31`; `backstage-plugin-rag-backend/src/apiProtection.ts:24-28`; `src/modules/serving/handler.ts:299-300`; `src/modules/serving/session-binding.ts:35-47`; `src/adapters/bedrock/s3-vectors-retrieval.ts:124-131`; `RagChat.tsx:167` |
| 15. Feedback | Under an answer or a refusal: a thumbs-up button and "Report a problem". The report form has "Category (optional)" with Not factually correct, Outdated, Missing source, Other, and "What went wrong?". Then Submit. Success shows "Thanks — reported". A fault shows "Couldn't submit feedback. Please try again." | `POST /feedback` stores 1 verdict per answer. It answers 400 for a missing trace id, a bad verdict, an unknown category, a category on a thumbs up, or a comment over 2000 characters. The store failing gives 502. Feedback never changes an answer. The backend plugin forwards it with no per-user limit. | At once (estimate: 1 DynamoDB write). | `frontend/packages/rag-chat-ui/src/FeedbackControl.tsx:41`, `:66`, `:72`, `:86`, `:107`; `types.ts:255`, `:266-276`; `src/modules/serving/feedback-handler.ts:40-72`; `router.ts:173` |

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
- The API also returns a `related` list of exact-match links. No chat screen shows it yet (`related` is not read in `frontend/packages/*/src`).

---

## Journey 2: A content owner publishes, changes or removes a page

**Entry.** A page in an allowlisted GitLab project (a `.md` file) or in an allowlisted Confluence space. There is no
webhook (D-77). The sync reads the source on a schedule, so the page becomes answerable only after the next run.
The content owner gets no message from the system. The operator gets the alert emails.

**Part 1 of 7 - from the save to the next sync.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
  A["Content owner saves a page<br/>GitLab Markdown or Confluence page"] --> B{"Project or space<br/>on the Allowlist?"}
  B -->|"no"| NOP["Nothing happens<br/>the page is never read"]
  B -->|"yes"| C["Waits for the next sync<br/>03:00 or 12:00 UTC"]
  C --> D["EventBridge Scheduler starts ExportAll"]
  D --> E{"Another run holds<br/>the Source Lock?"}
  E -->|"yes"| SKIP["Skip: this source waits<br/>for the next sync, no email"]
  E -->|"no"| F["Exporter lists what changed<br/>since the Sync State"]

  classDef warn fill:#7a5a00,stroke:#f0c24b,color:#ffffff
  classDef bad fill:#8a2330,stroke:#f08a96,color:#ffffff
  class SKIP warn
  class NOP bad
```

**Part 2 of 7 - listing the source.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
  F["Exporter lists what changed<br/>since the Sync State"]
  F --> G{"Can the project<br/>or space be listed?"}
  G -->|"no"| STALE["Marked stale, documents kept<br/>old text keeps answering<br/>index shows partial"]
  G -->|"yes"| H{"What happened<br/>to the page?"}
  STALE --> I["IngestAll starts 1 Knowledge Base job<br/>and checks it every 60 s"]

  classDef warn fill:#7a5a00,stroke:#f0c24b,color:#ffffff
  class STALE warn
```

**Part 3 of 7 - a page that is new or changed.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
  H{"What happened<br/>to the page?"}
  H -->|"new"| W1["Write body and sidecar to S3<br/>add its exact identifiers"]
  H -->|"changed"| SHA{"Bytes differ from<br/>the stored SHA?"}
  SHA -->|"no"| NOW["No write"]
  SHA -->|"yes"| W2["Overwrite body and sidecar"]
  W1 --> I["IngestAll starts 1 Knowledge Base job<br/>and checks it every 60 s"]
  W2 --> I

  classDef good fill:#1f6b33,stroke:#6fcf86,color:#ffffff
  class NOW good
```

**Part 4 of 7 - a page that is deleted or marked deprecated.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
  H{"What happened<br/>to the page?"}
  H -->|"deleted or renamed away"| TOMB["Tombstone: delete the S3 object<br/>and its exact rows"]
  H -->|"marked deprecated"| DEP["Sidecar gets deprecated true<br/>retrieval filter drops the page"]
  TOMB --> I["IngestAll starts 1 Knowledge Base job<br/>and checks it every 60 s"]
  DEP --> I
```

**Part 5 of 7 - a page that cannot be read.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
  H{"What happened<br/>to the page?"}
  H -->|"cannot be read"| Q{"Why?"}
  Q -->|"temporary fault"| INC["Old copy kept, run incomplete<br/>Source Watermark withheld"]
  Q -->|"over 1 MB, not UTF-8,<br/>or sidecar over cap"| QUAR["Quarantine: old copy kept,<br/>marked deprecated, exact rows deleted"]
  INC --> I["IngestAll starts 1 Knowledge Base job<br/>and checks it every 60 s"]
  QUAR --> I

  classDef warn fill:#7a5a00,stroke:#f0c24b,color:#ffffff
  class INC,QUAR warn
```

**Part 6 of 7 - the ingestion job and what the employees see.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
  I["IngestAll starts 1 Knowledge Base job<br/>and checks it every 60 s"] --> J{"Job COMPLETE, no failures,<br/>and the export was complete?"}
  J -->|"yes"| WM["Source Watermark written<br/>the change is answerable"]
  J -->|"no"| ALERT["Operator gets an alarm email<br/>watermark stays old"]
  ALERT --> AGE{"No new watermark<br/>for 48 h?"}
  AGE -->|"yes"| WARNUI["Employees see:<br/>The index may be out of date."]
  AGE -->|"no"| WAIT["Next sync tries again"]

  classDef good fill:#1f6b33,stroke:#6fcf86,color:#ffffff
  classDef warn fill:#7a5a00,stroke:#f0c24b,color:#ffffff
  class WM good
  class ALERT,WARNUI warn
```

**Part 7 of 7 - content that must disappear now.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
  U["Content must disappear now"] --> U1["Operator runs the pause command"]
  U1 --> U2["Every question shows<br/>Answering is paused"]
  U2 --> U3["Remove project or space from the Allowlist<br/>and deploy, then run a sync"]
  U3 --> U4{"Tombstones written and<br/>Knowledge Base job COMPLETE?"}
  U4 -->|"yes"| U5["Operator runs resume<br/>with the 3 verification flags"]
  U4 -->|"no"| U6["Pause stays on<br/>fix the sync and run it again"]

  classDef warn fill:#7a5a00,stroke:#f0c24b,color:#ffffff
  class U2,U6 warn
```

### What happens, and how long it takes

| Step | The content owner does or sees | The system does (component) | How long | Source |
|---|---|---|---|---|
| 1. Approve | Nothing. A project or space is read only if it is on the Allowlist. | Two bundled files, `allowed-projects.json` and `allowed-spaces.json`, hold the Allowlist. A missing, empty or bad file stops the exporter at start. GitLab reads only files that end in `.md`. | A change needs a redeploy (Journey 3). | `ingestion/common/allowlist.py`; `infra/constructs/ingestion-construct.ts:28-35`, `:80`; `ingestion/gitlab_export/gitlab_client.py:39`, `:46` |
| 2. Wait for the schedule | Nothing. | EventBridge Scheduler starts ExportAll at 03:00 and 12:00 UTC. 2 retries inside 1 h, then a dead-letter queue. | Gaps of 9 h and 15 h. | `infra/constructs/sync-timing.ts:43-45`; `infra/constructs/export-all-construct.ts:88-111` |
| 3. Take the lock | Nothing. | For each source, ExportAll takes the Source Lock (`acquire`). If another run holds it, the source is skipped. A skip writes nothing and sends no email. | Seconds (estimate). A skipped source waits for the next sync, up to 15 h more. | `infra/constructs/sync-steps.ts:175-195`; `infra/constructs/sync-timing.ts:41` |
| 4. List the changes | Nothing. | GitLab: compare the stored HEAD SHA with the new one (a tree walk if there is none or the compare is over 500 paths). Confluence: list the pages whose version, parent, title or `deprecated` label changed. Only changed documents are fetched. | A batch holds at most half of 1 exporter call (the Lambda timeout is 15 min). A first import of about 960 projects takes about 6 hours (DEPLOYER estimate). | `ingestion/gitlab_export/adapter.py:3-13`, `:25`; `ingestion/confluence_export/adapter.py:140-142`; `ingestion/common/engine.py:474`; `DEPLOYER.md:271-324` |
| 5. New page | The page becomes answerable after step 9. | The engine writes the body and the sidecar to S3 under `gitlab/` or `confluence/`. It adds the exact-index rows for the identifiers. | Seconds per page (estimate). The state is saved every 200 documents. | `ingestion/common/engine.py:88`, `:376-390` |
| 6. Changed page | Same wait as a new page. | The SHA gate: bytes that did not change are never rewritten. Changed bytes overwrite the body and the sidecar. | Same as step 5. | `ingestion/common/engine.py:344`, `:376-390` |
| 7. Deleted page | The page stops answering after the Knowledge Base job ends. | A key that the listing no longer reports is Tombstoned: the S3 object and its exact rows go. A confirmed deletion is Tombstoned even in an incomplete run. The vectors stay until 1 Knowledge Base job ends `COMPLETE`. | Same delay as step 5, plus the job. | `ingestion/common/engine.py:36-41`, `:389`; `docs/RUNBOOK.md:232-234`, `:250-252` |
| 8. Page that cannot be read | Nothing on screen. The operator gets an alarm email. | A temporary fault: the old copy stays, the run is incomplete and the Source Watermark is withheld. A permanent fault (over 1 MB, not UTF-8, sidecar over cap) puts the page in quarantine (D-61, D-101): it is not fetched again until its change token changes. Its old copy gets `deprecated: true` and its exact rows go. Alarm `QuarantineAlarm`. | Quarantine lasts until the page changes. | `ingestion/common/engine.py:21-29`, `:82`; `docs/RUNBOOK.md:238-241`, `:305-308` |
| 9. Project or space that cannot be listed | Nothing on screen. The operator gets an alarm email. | The scope is marked stale and keeps every document (D-74). The run still completes, and the Source Watermark moves on with `partial` true. Employees see "Some sources could not be updated." If every scope is stale, the exporter fails. Alarm `IngestionStaleProjectAlarm`. | Until the cause is fixed. | `ingestion/common/engine.py:29-34`, `:297-300`; `docs/RUNBOOK.md:413`; `answer-view.ts:93` |
| 10. Deprecated page | The page stops answering. GitLab: front matter `deprecated: true` or `status: deprecated`. Confluence: the label `deprecated`. | The sidecar gets `deprecated: true`. Retrieval drops the page while context `suppressDeprecated` is true (the default, and `true` in `deployment/production.json`). A deprecated page also loses its exact identifiers. | Same as step 5. | `ingestion/gitlab_export/content.py:127-146`; `ingestion/confluence_export/adapter.py:140-142`; `src/adapters/bedrock/knowledge-base-retrieval.ts:20-36`; `deployment/production.json:16` |
| 11. Index the change | Nothing. | IngestAll starts 1 Knowledge Base job for each source, one after the other, and polls it every 60 s. It has no time budget. | Polls every 60 s. The job time is not fixed in code (estimate: minutes for a small corpus). | `infra/constructs/ingest-all-construct.ts:215`, `:233`, `:249`; `infra/constructs/sync-timing.ts:22` |
| 12. Commit | The page is answerable. | If the job ends `COMPLETE` with no document failures, and the export was complete, `commit` writes the Source Watermark and releases the lock. | Seconds (estimate). | `infra/constructs/ingest-all-construct.ts:197-209`; `docs/RUNBOOK.md:208-214` |
| 13. Something fails | Nothing. The operator reads the email. | Subjects: "RAG sync: export failed (SOURCE)", "RAG sync: ingest failed (SOURCE)", "RAG sync: ingest outcome unknown (SOURCE) - lock held until it expires", "RAG sync: export aborted", "RAG sync: IngestAll did not start", "RAG sync: ingest input rejected". The watermark stays old. The freshness alarm fires after 22 h of silence. | Alarm window: 22 h. | `infra/constructs/sync-steps.ts:107`; `infra/constructs/ingest-all-construct.ts:100`, `:165`, `:171-172`; `infra/constructs/export-all-construct.ts:44`, `:69`; `infra/constructs/sync-timing.ts:58-65` |
| 14. Exact lookup by identifier (GitLab) | The author writes `identifiers: service-repo:payments-api, route:/checkout` in the front matter. Kinds: `jira-key`, `feature-flag`, `route`, `service-repo`. | The engine indexes an identifier only when exactly 1 current document claims it. When an employee question holds the identifier, the Router looks it up and adds a `related` link. It never answers from it (D-53). The chat does not show `related` yet. | Same as step 5. | `ingestion/README.md:40-50`; `ingestion/gitlab_export/content.py:42`, `:72`; `ingestion/common/engine.py:393-415`; `src/modules/router/classifier.ts:10-34`; `src/modules/router/router.ts:61-73` |
| 15. Urgent withdrawal | Employees see "Answering is paused". | The operator runs `pnpm run freshness:control pause`. It sets the `pause` item, and every question gets 503 `freshness/paused`. Then: remove the source from the Allowlist and deploy, run a sync, check S3, the exact index and the Knowledge Base job, and run `resume` with the 3 verification flags. A second withdrawal needs fresh checks (D-42). The pause is a script, not an HTTP endpoint. | The pause takes effect on the next question (strongly consistent read). The rest takes at least 1 sync. | `docs/RUNBOOK.md:201-300`; `scripts/freshness-control.ts:2`; `src/adapters/dynamo/dynamo-freshness-gate.ts:61`, `:83-88` |

### The longest wait from an edit to an answer

The longest healthy wait is the longest schedule gap plus 1 healthy run.

- The longest gap is 15 h. An edit made just after the 12:00 UTC run read the source waits until 03:00 UTC.
- The code assumes a healthy run takes up to 4 h (`HEALTHY_RUN_HOURS`). A typical steady-state run is under 1 h (a code comment, estimate).
- The total is 15 h + 4 h = **19 h** (constant `MAX_HEALTHY_WATERMARK_SILENCE_HOURS`, `infra/constructs/sync-timing.ts:56`).
- A skipped source adds the next gap: up to 9 h or 15 h more.
- A deleted page needs a successful Knowledge Base job as well. The wait is the same, but the job must end `COMPLETE`.
- A first import of a long list takes longer. The 960-project figure of about 6 h is an estimate in `DEPLOYER.md`.

---

## Journey 3: The deployer and the owner

The owner decides. The deployer configures and deploys, and changes no code (`AGENTS.md`, "Two roles"). The
company target is the GitLab pipeline. **That pipeline has not run yet.** The repo remote is GitHub, and only a
real run in the company GitLab can prove that it works (`docs/ci-pipeline.md:5-8`, D-103).

**Part 1 of 6 - the owner picks a source (3a).**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
  A1["Owner picks a GitLab project or Confluence space"] --> A2{"Employee-readable<br/>and owner-approved?"}
  A2 -->|"no"| A3["Not added<br/>rule 7 in AGENTS.md"]
  A2 -->|"yes"| A4["Add it to gitlabProjects or confluenceSpaces<br/>in deployment/production.json"]
  A4 --> C0["Deployer runs deploy:validate<br/>on the file"]

  classDef bad fill:#8a2330,stroke:#f08a96,color:#ffffff
  class A3 bad
```

**Part 2 of 6 - the owner picks the cap, the budget and the model (3b).**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
  B1["Owner picks the daily cap, the budget<br/>and the model"] --> B2["Edit dailyCap, monthlyBudgetUsd, modelArn<br/>in deployment/production.json"]
  B2 --> C0["Deployer runs deploy:validate<br/>on the file"]
```

**Part 3 of 6 - the deployer validates and the pipeline checks (3c).**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
  subgraph PROD["3c: Deployer, company account, GitLab CI"]
    direction TB
    C0["Deployer runs deploy:validate<br/>on the file"] --> C1{"File valid?"}
    C1 -->|"no"| C1X["Fix the key the error names"]
    C1 -->|"yes"| C2["Merge request, review,<br/>merge to the protected branch"]
    C2 --> C3["7 validation jobs run"]
    C3 --> C4{"All 7 green?"}
    C4 -->|"no"| C4X["Stop and report"]
    C4 -->|"yes"| C5["Click deployment:review<br/>manual job"]
  end

  classDef warn fill:#7a5a00,stroke:#f0c24b,color:#ffffff
  class C1X,C4X warn
```

**Part 4 of 6 - the review and the production deploy (3c).**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
  subgraph PROD["3c: Deployer, company account, GitLab CI"]
    direction TB
    C5["Click deployment:review<br/>manual job"] --> C6["Approver reads the diff<br/>and says yes in writing"]
    C6 --> C7["Click deployment:production<br/>manual job"]
    C7 --> C8{"Both stacks<br/>CREATE or UPDATE_COMPLETE?"}
    C8 -->|"no"| C8X["Read the first failed event<br/>and stop and report"]
  end

  classDef warn fill:#7a5a00,stroke:#f0c24b,color:#ffffff
  class C8X warn
```

**Part 5 of 6 - the human steps after the deploy (3c).**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
  C8{"Both stacks<br/>CREATE or UPDATE_COMPLETE?"}
  C8 -->|"yes"| C9["Human steps: confirm alert email,<br/>put in 2 tokens, activate cost tag"]
  C9 --> C10["Start 1 sync and ask 1 question"]

  classDef good fill:#1f6b33,stroke:#6fcf86,color:#ffffff
  class C10 good
```

**Part 6 of 6 - the developer deploys to the dev account (3d).**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
  subgraph DEV["3d: Developer, dev account, laptop"]
    direction TB
    D1["AWS_PROFILE=... deploy-dev.sh --preflight"] --> D2{"All checks PASS?"}
    D2 -->|"no"| D2X["Apply the fix line, run again"]
    D2 -->|"yes"| D3["deploy-dev.sh<br/>preview with cdk diff"]
    D3 --> D4["Read the diff"]
    D4 --> D5["deploy-dev.sh --deploy<br/>human approves the security prompt"]
    D5 --> D6["Run the smoke test"]
  end

  classDef good fill:#1f6b33,stroke:#6fcf86,color:#ffffff
  classDef warn fill:#7a5a00,stroke:#f0c24b,color:#ffffff
  class D6 good
  class D2X warn
```

### What each person does

| Step | The person does or sees | The system does (component) | How long | Source |
|---|---|---|---|---|
| 3a. Approve a source | The owner answers: "Which GitLab projects may the system index? Give each full path." A group is not enough. Same for Confluence space keys. The source must be employee-readable and owner-approved. The deployer adds the paths to `deployment/production.json`. | `parseDeploymentConfig` checks the keys. The production gate refuses an empty GitLab list or an empty Confluence list: it needs both. CDK writes the lists into `allowed-projects.json` and `allowed-spaces.json` inside the exporter package. A change needs a redeploy. The next sync reads the new list. A removed entry is Tombstoned. | A redeploy plus the next sync (up to 19 h, Journey 2). | `AGENTS.md`, rule 7; `DEPLOYER.md:53-56`, `:271-324`; `infra/deployment-config.ts:138-149`, `:245-262`; `infra/constructs/ingestion-construct.ts:80` |
| 3a (dev). Add a source in dev | Passes `--context gitlabProjects=<group>/<project>` to `./scripts/deploy-dev.sh`, after owner approval. The dev guide says to leave sources unset by default. | The script passes extra arguments to `cdk`. A configured source switches the seed corpus off. | A redeploy. | `docs/deploy-dev-from-a-laptop.md:71`, `:354-360`, `:554-575`; `scripts/deploy-dev.sh:318-346` |
| 3b. Set the cap, budget or model | The owner answers: how many questions per day, and what monthly spend stops the service. The deployer edits `dailyCap`, `monthlyBudgetUsd` and `modelArn` (an `eu.` inference profile). `deployment/production.json` holds 125 and 263 now, with placeholder ids. | `parseDeploymentConfig` needs `dailyCap` as a positive integer and refuses a non-EU model. `dailyCap` becomes the context the cost guard reads. The budget trips the kill switch at 100 % of the month. Defaults without the keys: cap 10, budget 50 USD a month, 20 USD a day. | A redeploy. | `deployment/production.json:8-10`; `infra/deployment-config.ts:145`, `:179`; `infra/config.ts:52`; `infra/constructs/cost-control-construct.ts:39-44`, `:207`, `:222`; `DEPLOYER.md:63-64`, `:236-251` |
| 3b (note). The budget rule | `DEPLOYER.md` says `monthlyBudgetUsd` must be at least `dailyCap` x 30 x 0.07. | No code checks this rule `[VERIFY]`: a search of `infra/` and `scripts/` for the factor 0.07 found nothing. | - | `DEPLOYER.md:249-251` |
| 3c. Check the file | Runs `pnpm run deploy:validate --config deployment/production.json`. Sees "Deployment configuration is structurally valid (sha256 …)". | The command refuses unknown keys, secrets, a wrong stack list and a non-EU model. It makes no AWS call. | Seconds (estimate). | `DEPLOYER.md:262-266`; `infra/deployment-config.ts:122-143` |
| 3c. Validate in CI | Opens a merge request. A human reviews and merges it. The 7 `validate` jobs run on every branch. | GitLab runs `backend`, `ingestion`, `eval-harness`, `eval-gate`, `documentation`, `frontend` and `backstage-plugin`. | Not measured: the pipeline has not run `[VERIFY]`. | `docs/ci-pipeline.md:10-26`; `DEPLOYER.md:335-345` |
| 3c. Review | Clicks `deployment:review` (manual). Reads the whole diff in the job log. In a new account every resource is an addition. | `pnpm run deploy:review` writes `deployment-review.json`. That artifact expires after 1 day. | Get the "yes" and deploy within 1 day. | `.gitlab-ci.yml:141-158`; `DEPLOYER.md:346-358` |
| 3c. Approve | The approver says "yes" in writing. | Nothing. The click on the next job is the approval. | - | `DEPLOYER.md:354-358` |
| 3c. Deploy | Clicks `deployment:production` (manual, protected environment `production`). | `pnpm run deploy:production` deploys only the stacks, revision, config hash and account that the review recorded. The jobs exist only when the protected variable `DEPLOYMENT_ENABLED` is `true`. | The first deploy takes 15 to 30 minutes (`DEPLOYER.md` estimate). | `.gitlab-ci.yml:161-175`; `docs/ci-pipeline.md:38-52`; `DEPLOYER.md:359-367` |
| 3c. Later change | Edits `deployment/production.json` or code through a merge request. Runs review, reads the diff, gets a "yes", deploys. | CDK updates the 2 stacks. Same gates as the first deploy. | A change takes minutes `[VERIFY]` (no later deploy has run). | `DEPLOYER.md:325-367` |
| 3c. Human-only steps | Confirms the alert email. Puts the 2 tokens into Secrets Manager. In mode `secret-header`, the Backstage owner sets the proxy secret. Activates the `project` cost tag. | The cost tag lets the budget see spend. Without it the monthly kill switch never trips. Until the tokens are in, every sync fails with HTTP 401. | The tag takes up to 24 h to appear and up to 24 h more to activate. | `DEPLOYER.md:390-448` |
| 3c. Prove it | Starts 1 sync, then asks 1 question that an approved page answers. Sees `"refused":false` and at least 1 citation. | ExportAll then IngestAll run. Each answered call uses 1 unit of the daily cap. | The first sync of a long list is about 6 h plus indexing (estimate). | `DEPLOYER.md:450-512` |
| 3d. Dev: preflight | Runs `AWS_PROFILE=<profile> ./scripts/deploy-dev.sh --preflight`. Sees 1 PASS or FAIL line for each check, with the fix. | Read-only checks: identity, region, bootstrap, models, alert email. It exits 1 on a FAIL. | Seconds to a minute (estimate). | `scripts/deploy-dev.sh:15`, `:47-53`, `:271-282`; `docs/deploy-dev-from-a-laptop.md:246-273` |
| 3d. Dev: preview | Runs `./scripts/deploy-dev.sh` with no flag. Reads the `cdk diff`. | Without `--deploy` the script only runs `cdk diff`. It reads the model ARN live from Bedrock. | Seconds (estimate). | `scripts/deploy-dev.sh:14-16`, `:293-309`, `:344-346`; `docs/deploy-dev-from-a-laptop.md:274-288` |
| 3d. Dev: deploy | Runs `./scripts/deploy-dev.sh --deploy`. A human approves the IAM prompt (`--yes` skips it, for a terminal-less agent). Runs the smoke test it prints. | `cdk deploy RagIngestionStack RagRetrievalStack` with the context. Production never deploys from a laptop. | Not fixed in code `[VERIFY]`. | `scripts/deploy-dev.sh:17-18`, `:331-343`; `docs/deploy-dev-from-a-laptop.md:289-311` |
