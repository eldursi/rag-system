---
name: ask-the-docs
description: Ask the company's internal engineering docs (indexed GitLab Markdown and Confluence pages) a question and get a cited answer. Use when the user asks how an internal service, process, API or team convention works, asks where something is documented, or asks a follow-up to an earlier Ask the Docs answer.
---

# Ask the Docs

Ask the Docs answers questions from indexed internal documentation. Each answer is **cited**: it comes with the
pages it was built from. The citations are the evidence; the answer is only as good as they are.

Base URL: `${ASK_THE_DOCS_URL:-https://782bgq1zob.execute-api.eu-west-1.amazonaws.com/prod/}` (development
environment). The API needs no credentials. Every question spends 1 of a shared daily allowance, so ask each question once.

## Steps

1. **Ask.** Send the user's question as written, in 4,000 characters or fewer:

   ```bash
   BASE="${ASK_THE_DOCS_URL:-https://782bgq1zob.execute-api.eu-west-1.amazonaws.com/prod/}"
   BODY=$(python3 -c 'import json,sys; print(json.dumps({"text": sys.argv[1]}))' "$QUESTION")
   curl -sS -w '\nHTTP %{http_code}\n' -X POST "${BASE}query" \
     -H 'Content-Type: application/json' \
     ${SESSION_ID:+-H "x-rag-session-id: $SESSION_ID"} \
     --data "$BODY"
   ```

   Done when you have the HTTP status and the JSON body.

2. **Read the status.** Done when you have taken the row's action.

   | Status | Meaning | Action |
   | --- | --- | --- |
   | 200 | An answer or a refusal | Go to step 3 |
   | 400 | Empty or too-long question | Shorten or fix the question, then ask again |
   | 429 | Daily question limit reached, or spending stopped | Show the body's `error` text to the user and stop |
   | 503 | Answers are paused by the owner | Show the `error` text and stop |
   | 502, 504 | Service error or timeout | Ask once more; if it fails again, show the `error` and `traceId` |

3. **Report.** From a 200 body:
   - `refused: false`: give the `answer`, then list each cited page once, as `title` with its `sourceUri` link
     (several citations can point to the same page). Show the sources even when the answer seems obvious:
     the user checks the source, not the tone.
   - `refused: true`: tell the user the docs do not cover this question, in those words. A refusal is a
     correct result: the docs hold no evidence for an answer.
   - `index.stale: true` or `index.partial: true`: add 1 line saying the docs index may be out of date or incomplete.
   - Anything you add from your own knowledge goes after the cited answer, under the label "Not from the docs:".

   Done when every cited page in the body appears in your reply, or the refusal is stated.

## Follow-up questions

The body carries a `sessionId`. Keep it for this conversation and send it as `SESSION_ID` with the next question
on the same topic, so the service reads the earlier turns ("which of those…", "and who owns it?"). Start a new
topic without it. A session lasts 24 hours and holds the last 3 turns.

## Feedback

When the user says an answer is wrong or unhelpful, send the `traceId` of that answer with `verdict: "down"`,
a `category` (`not-factually-correct`, `outdated`, `missing-source` or `other`) and the user's reason as `comment`
(2,000 characters or fewer). When the user says an answer helped, send `verdict: "up"` with no category.

```bash
curl -sS -X POST "${BASE}feedback" -H 'Content-Type: application/json' \
  --data '{"traceId":"<traceId>","verdict":"down","category":"outdated","comment":"<what was wrong>"}'
```
