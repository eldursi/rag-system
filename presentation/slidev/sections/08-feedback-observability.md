---
layout: default
---

<div class="sec">8 · Feedback and observability</div>

# Phase 4: gathering feedback

<div class="w-map"><CoreMap focus="ops" :step="0" /></div>

<style>.w-map { width: 800px; margin: 0 auto; }</style>

<!--
The last part of the map is about hearing when an answer was wrong. It is not a stage that runs after answering: it sits underneath the other 3. The feedback table, the audit records, the alarms and the email topic serve import, indexing and answering alike.

2 things can end in an email: a thumbs-down, and a CloudWatch alarm. Both publish to the same SNS topic, so I hear from people and from the system in 1 inbox.

Next, I'll follow a thumbs-down from Backstage to that inbox, step by step.

**If useful:**
- The alarms cover import, indexing, answering, audit delivery and cost. Each alarm and its first action are in docs/RUNBOOK.md.
- The alert address is still a placeholder in the production settings, so in production alarms would notify no one until it is set. The production configuration check refuses to deploy with the placeholder.

**Reference (not spoken):**
- No trace on this slide (owner 2026-12-03: the zoomed trace duplicated the next slide); the next slide, FeedbackWalk.vue, walks the hops.
- Sources: components/anim/CoreMap.vue; infra/constructs/query-api-construct.ts:284-289 (POST /feedback on the query Lambda); infra/retrieval-stack.ts:74-82 (FeedbackTable and its stream); infra/constructs/feedback-notify-construct.ts:49-66 (the EventBridge Pipe and its filter, verdict = down); infra/ingestion-stack.ts:58-64 (OpsAlerts and its email subscription); infra/constructs/observability-construct.ts; docs/RUNBOOK.md:57-81; deployment/production.json; infra/deployment-config.ts:260-261.
-->

---
layout: default
clicks: 6
---

<div class="sec">8 · Feedback and observability</div>

# Giving feedback through Backstage

<div style="width: 900px; margin: 0 auto"><FeedbackWalk :step="$clicks" /></div>

<!--
Feedback doesn't change the index, the model or retrieval. It is a signal to a person. Under every answer in Backstage there is a thumbs-up and a "report a problem" button. A thumbs-down opens a short form: an optional category and a comment on what went wrong.

[click] The plugin sends that to POST /feedback on API Gateway, with the answer's trace id. API Gateway passes it to the same query Lambda that answered the question.

[click] The Lambda stores 1 item per answer in the FeedbackTable, keyed by the trace id. A second click on the same answer overwrites that item rather than adding one. A thumbs-up is stored too, but nothing else happens with it.

[click] The table has a DynamoDB stream: every change to an item goes onto it, with the item before and after the change.

[click] An Amazon EventBridge Pipe reads that stream. It has 1 filter: only a change whose new verdict is down gets through, so a thumbs-up never starts anything. There is no code of ours here, no Lambda function: just the Pipe, its filter and its target.

[click] For each thumbs-down the Pipe sends 1 message to the OpsAlerts SNS topic. 1 report, 1 email. There is no daily cap, and a second thumbs-down on the same answer sends again. I kept it that simple on purpose: the requirement is that a thumbs-down reaches operations.

[click] OpsAlerts delivers the email. The body is data only: the trace id, the time, the category and the comment. The subject is always "AWS Notification Message", because a Pipe can't set it. The email never holds the question, the answer or where the request came from. With the trace id I can open the audit record, which is the next slide. Today the email reaches my inbox; later it should go to the team that owns the documentation. Nobody owns reviewing feedback yet: that is an open operational decision.

**If useful:**
- Status: this Pipe design (D-270) is built and tested in code, but it is not deployed yet. No email from the Pipe has reached an inbox so far [VERIFY: a live thumbs-down in dev after the deploy would show it, and would check how quotes and new lines in a comment come through].
- If sending fails, the Pipe tries each record 3 times. A record that still fails, or is more than 1 hour old, goes to a dead-letter queue (Amazon SQS, kept 14 days), and an alarm emails OpsAlerts. The queue holds only the stream position, not the comment. The report stays in the table; only that email is lost.
- The Pipe logs errors only, without the event data, so the log names the failure but not the comment text.
- No cap means a flood of thumbs-downs on the public route would send a flood of emails. The owner accepted that risk (D-270). The daily question cap and the spend stop are the controls on model calls.
- Feedback items become eligible for deletion after 30 days (DynamoDB TTL). They are the source for new evaluation cases (D-226).

**Reference (not spoken):**
- Backstage: the thumbs-up posts verdict up at once; "report a problem" opens a category picker and a comment box, then posts verdict down (frontend/packages/backstage-plugin-rag/src/chat/FeedbackControl.tsx). The Backstage backend plugin forwards POST /api/rag/feedback to the API (frontend/packages/backstage-plugin-rag-backend/src/router.ts).
- Categories: not-factually-correct, outdated, missing-source, other; a category only with verdict down; comment up to 2,000 characters (src/modules/interfaces/feedback.ts:11; src/modules/serving/feedback-handler.ts).
- Route: POST /feedback integrates the query Lambda (infra/constructs/query-api-construct.ts:284-289; synth QueryApifeedbackPOST -> QueryApiQueryFn). The Lambda may only PutItem on FeedbackTable (:152).
- Item: pk = traceId, 30-day TTL, a changed verdict overwrites (src/implementations/dynamo/dynamo-feedback.ts:1-12). Table: stream NEW_AND_OLD_IMAGES, TTL attribute ttl (infra/retrieval-stack.ts:74-82).
- The Pipe (CfnPipe, infra/constructs/feedback-notify-construct.ts:49-66): source the FeedbackTable stream, startingPosition LATEST, batchSize 1, maximumRetryAttempts 2 (3 tries), maximumRecordAgeInSeconds 3600, deadLetterConfig the DLQ; filter {"dynamodb":{"NewImage":{"verdict":{"S":["down"]}}}}; target OpsAlerts with inputTemplate FEEDBACK_EMAIL_TEMPLATE (:15-17: report, traceId, timestamp, category, comment; a missing field is ""); logConfiguration level ERROR. Wired in infra/retrieval-stack.ts:138.
- Failure handling: the DLQ is an SQS queue, 14-day retention, SQS-managed encryption (:30-34). FeedbackNotifyDlqAlarm fires when the queue has 1 or more visible messages in a 5-minute period (:70-75; ops-alarm.ts default comparison is greater than or equal). D-270: not deployed; it removed FeedbackNotifyFn, the daily cap of 25 and the notify-cap# keys.
- Email: OpsAlerts gets an email subscription from context opsAlertEmail; AWS sends a confirmation email first (infra/ingestion-stack.ts:58-64).
- Diagram: components/anim/FeedbackWalk.vue. The stream uses the Amazon DynamoDB icon: public/aws-icons/ has no DynamoDB Streams icon. No official EventBridge Pipes icon is in the repo: the Pipe uses the Amazon EventBridge icon. Docs: docs/RUNBOOK.md, "Feedback emails"; D-270.
-->

---
layout: default
---

<div class="sec">8 · Feedback and observability</div>

# Where to look when an answer goes wrong

<div class="obs-audit">
  <div class="k">Audit record of a refusal · CloudWatch Logs Insights</div>
  <img class="obs-shot" src="/screenshots/audit-record.png" alt="CloudWatch Logs Insights result: the audit record of the Lisbon guest Wi-Fi question, outcome refused, steps no-evidence, 12 sources retrieved and none cited">
</div>

<style>
.obs-audit { display: flex; flex-direction: column; align-items: center; }
.obs-shot { display: block; border: 2px solid var(--line); border-radius: 8px; }
.obs-audit .obs-shot { height: 405px; width: auto; }
</style>

<!--
When someone tells me an answer was wrong, I start from the trace id. Every response carries one, the feedback email carries it, and the audit record is written under it.

This is the audit record of the Lisbon guest Wi-Fi question, a question the sample pages don't cover. The outcome is refused, and the steps field says why: no-evidence. 12 chunks were retrieved and none was cited, so the citation check refused it. That one record already tells me this was a retrieval or coverage problem, not the model ignoring a good chunk. The audit record keeps what retrieval returned, with the scores, precisely so that a retrieval miss can be told apart from a generation miss.

**If useful:**
- If the audit write fails, the request returns an error and no answer: an answer can't go out without its record. Rejected requests are logged on a best-effort basis.
- There are 2 levels of evidence. The audit record is always on and kept 1 month. It holds the question, the outcome and steps, and the pages retrieved and cited with their scores, as links only. It does not hold the answer text or the chunk text, so it can't rebuild the answer on its own.
- The Bedrock invocation log is the opposite: the full prompt, the retrieved chunks and the answer of every Bedrock call in the account and Region. It is opt-in, with the context switch invocationLogging=on. I turn it on in the dev account for this demo only, with synthetic questions, 1-month retention and a KMS key; turning it off deletes that log group. It is a second store of document text and questions, so it is off by default.
- The invocation log group masks names, email and postal addresses, card numbers and keys on read, for anyone without logs:Unmask. Masking starts when the data arrives; it is not retroactive.
- The conversation table separately keeps the last 3 turns, including answer text, for 24 hours after the last turn.
- A CloudWatch dashboard shows the trends from the same audit records: answered, refused and error counts, the refusal rate, latency at p50 and p95, and Bedrock throttles. It tells me whether something is wrong across many questions, not why 1 answer was wrong.

**Reference (not spoken):**
- The screenshot shows trace 65e49e7f, 2026-12-02 23:07 UTC, log group /rag/audit-retrieval: steps [{step 0, no-evidence}], 12 retrieved, 0 cited; sourceIp and sessionHash omitted. Same question and outcome as recorded trace 9c68d541 of 2026-11-30. The capture found records only from 2026-12-02 10:06 onward, so 9c68d541 was not in the log group.
- Audit record fields: src/modules/interfaces/audit-log.ts; toAuditRecord in src/modules/serving/handler.ts:233-275. Audit log group /rag/audit-retrieval, retention ONE_MONTH (infra/retrieval-stack.ts:85-89).
- Dashboard widgets: infra/constructs/observability-construct.ts:122-155.
- Invocation logging: infra/constructs/invocation-logging-construct.ts (log group /rag/bedrock-invocations, KMS key, ONE_MONTH retention, data protection policy); opt-in at infra/retrieval-stack.ts:141-142; D-153. Demo conditions: spec "Demo security".
- Conversation expiry: src/implementations/dynamo/dynamo-conversation-store.ts:4-12.
- Refusal record: .claude/reports/dev-answers-2026-11-30/audit-lisbon.json.
-->
