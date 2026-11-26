# Bruno collection: rag-system query API

Bruno is a desktop app and command line tool that sends HTTP requests and checks the replies.
This collection calls the rag-system API and checks that each reply has the expected status and body.
It has 9 requests.

## Run it in the Bruno app

1. Install [Bruno](https://www.usebruno.com/).
2. In Bruno, choose Open Collection and select the `bruno/rag-system` folder.
3. Pick the environment in the top right: `dev` (the live dev endpoint) or `template`.
   For another AWS account, copy `environments/template.bru` and set `baseUrl` to that account's
   `QueryApiEndpoint` stack output. Keep the trailing slash.
4. Run requests one by one, or run the whole folder. Run `Query - grounded question` before
   `Feedback - thumbs up` and `Feedback - thumbs down`: it captures the `traceId` that the feedback
   requests send.
5. After a deploy, read `QueryApiEndpoint` again and compare it with `baseUrl`. The API needs TLS 1.2 or
   newer (D-169); Bruno already uses it.

## Run it with the Bruno CLI

1. Install the CLI once (it is not a dependency of this repo): `pnpm add -g @usebruno/cli`.
2. From the `bruno/rag-system` folder, run `bru run --env dev`.
3. The CLI runs the requests in their `seq` order and prints each assertion as pass or fail.
   It exits with a non-zero code when one fails.
4. To run one request: `bru run "Query - out of corpus.bru" --env dev`.

### Against production (optional, mode `none` only)

1. Copy `environments/template.bru` to `environments/prod.bru`. Set `baseUrl` to the
   `QueryApiEndpoint` output of `RagRetrievalStack`, with the trailing slash. Leave `proxySecret`
   empty. Do not commit the copy.
2. From the `bruno/rag-system` folder, run `bru run --env prod`.
3. Worked when: `Query - out of corpus`, `Query - missing idempotency key`, `Feedback - thumbs up`
   and `Query - prompt attack blocked` pass. The run spends 4 questions of the daily cap.
   `Feedback - thumbs down` also sends 1 email to the production alarm inbox (D-167).
4. Expected in production: `Query console (dev only)` fails, and `Query - wrong proxy secret` is
   skipped. `Query - grounded question` and `Query - identifier` ask about the dev sample pages, so
   they can fail on company pages.

## The secret header (`proxySecret`)

The API has 2 protection modes (`apiProtection`, ADR-0020):

- `none` (default): anyone with the URL can call the API.
- `secret-header`: the API accepts a request only when it carries the header `x-rag-proxy-secret`
  with the right value. Otherwise it answers 403 with `kind: request/forbidden`.

The collection sends `x-rag-proxy-secret: {{proxySecret}}` on every request. The environment variable
`proxySecret` is empty in `dev` and `template`. In mode `none` the API ignores the header, so you change nothing.
In mode `secret-header`, set `proxySecret` to the secret value in the Bruno app and mark it as a secret
variable, so Bruno keeps it out of the file. Do not write the value into any file in this repo.

## What each request proves

Each query that carries an idempotency key (a caller-chosen text that ties a request to its audit record;
a fresh one is generated on each run) spends 1 question of the org-wide daily cap (dev 40, the default; production 125).

| seq | Request | What it proves | Spends a question |
| --- | --- | --- | --- |
| 1 | `Query - grounded question` | A normal question gets status 200, `refused: false`, at least 1 citation, a `traceId`, the `index` fields and a `related` list (it can be empty). `lookupFault` and `trace` are not in the body. It captures `sessionId` for request 3. | yes |
| 2 | `Query - out of corpus` | A question the docs cannot answer gets status 200, `refused: true` and no citations. | yes |
| 3 | `Query - identifier` | A question with an error code gets status 200. `related` is a list, and it can be empty. It is a follow-up: it sends request 1's `sessionId` in the `x-rag-session-id` header (D-120). | yes |
| 4 | `Query - missing idempotency key` | A body with no idempotency key gets 400 `request/malformed` at the edge. | no |
| 5 | `Feedback - thumbs up` | `POST /feedback` accepts the `traceId` from request 1 and answers `ok: true`. | no |
| 6 | `Query console (dev only)` | `GET /` serves the diagnostic console. The production API does not serve it (D-51 amendment). | no |
| 7 | `Query - wrong proxy secret` | In mode `secret-header`, a wrong secret gets 403 `request/forbidden`. When `proxySecret` is empty (mode `none`) Bruno skips this request. | no |
| 8 | `Query - prompt attack blocked` | A prompt-attack question is blocked by the input guardrail: status 200, `refused: true`, no citations, the sentence "I can't help with this request." (a grounding refusal says "I couldn't find a grounded answer in the docs."). | yes |
| 9 | `Feedback - thumbs down` | `POST /feedback` accepts a thumbs-down with a `category` and a `comment` and answers `ok: true`. After the D-167 deploy it also sends 1 email to the alarm inbox within about 6 minutes (check by hand, test scenario S71-3). A second run on the same `traceId` sends no email. | no |

Requests 1, 2, 3 and 8 spend 4 questions per run. Request 7 sends no idempotency key on purpose, so even
if the API is in mode `none` it answers 400 and spends none.

## The session header (`x-rag-session-id`)

An answer can carry `sessionId`. Send it back in the header `x-rag-session-id` with the next question, and
the answer keeps the earlier turn in mind (D-120). Request 3 does this with the value request 1 captured.
In mode `secret-header` the value is a token sealed for the `x-rag-user` that asked (D-122). The collection
sends no `x-rag-user`, so Bruno's own token keeps working for Bruno. A value the API cannot continue starts a
new conversation and still answers 200. Both generation paths return a `sessionId`: the default Converse path
keeps the turns in `ConversationTable` (D-180). When request 1 returned no `sessionId` (for example a 429),
request 3 sends no header.

## What a refusal can mean

A refusal is a 200 with `refused: true`, `citations: []` and 1 of 2 fixed sentences. A grounding refusal says "I couldn't find a grounded answer in the docs."
For a guardrail block (the guardrail cause below) the sentence is "I can't help with this request." (D-155). The body never says why. These causes look the same:

- The docs hold no passage that answers the question.
- The grounding check failed: the answer was not supported by the passages.
- The answerability judge said the answer is a non-answer.
- The input guardrail blocked the question as a prompt attack or harmful content (D-99, D-155). The audit
  record keeps the trace `guardrail-intervened/input` (D-108). The body does not carry it.
- The answer was very long (D-105). The grounding check reads only the first 5,000 characters of an
  answer. If the answer is longer, the service refuses instead of shipping an unchecked tail. The audit
  record keeps the trace `grounding:input-truncated`.

## Fields that are not in the body

- `related` is a list of links to documents found by the exact lookup. It can be `[]`. A failure of the
  lookup does not change the status: the service answers without `related` links (D-98).
- `lookupFault` (the lookup failure message) is written to the audit record only. It never appears in the body.
- `trace` (the reason for a refusal) is written to the audit record only. It never appears in the body.
