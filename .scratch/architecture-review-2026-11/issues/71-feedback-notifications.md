# 71 — Feedback that reaches the owner (email first, SMS optional)

Status: ready-for-human (built, D-167; open: the dev deploy proof, deployer)
Blocked by: none
Plan row: owner question 2026-11-19 ("the feedback mechanism needs to be wired into SMS or something so I get a notification, otherwise what's the point?"); handoff `20261119-0010`, section 4
Spec: ../spec.md (Operations)

## Problem
`POST /feedback` writes one item to the DynamoDB table `FeedbackTable` and stops
(`src/modules/serving/feedback-handler.ts`, `src/adapters/dynamo/dynamo-feedback.ts`). Nobody is told.
A thumbs-down only gets read if the owner opens the table. Items also expire after 30 days
(`ttl`, D-26), so an unread complaint silently disappears.

Today's facts (read from the repo on 2026-11-19):
- The table and the query Lambda live in `RetrievalStack` (`infra/retrieval-stack.ts`, `FeedbackTable`).
  The table has no stream.
- The shared ops topic `OpsAlerts` (display name `rag-ops-alerts`) lives in `IngestionStack`
  (`infra/ingestion-stack.ts`). It has one email subscription (context `opsAlertEmail`). Only alarms
  publish to it.
- The route is public in mode `none` (ADR-0019). Anyone with the URL can post any number of
  verdicts, up to the stage throttle of 20 requests per second (`query-api-construct.ts`,
  `STAGE_THROTTLE_RATE`). Any notification path must stay quiet under that traffic.
- The item holds `traceId`, `verdict` (`up` or `down`), `timestamp`, optional `comment` (up to 2000
  characters of free text) and optional `sourceIp`. The same `traceId` written again replaces the item
  (last write wins), so one answer can produce many stream events.

## What to build
A small path from "a user gives a thumbs-down" to "the owner gets one short email", with a hard
limit on how many emails can ever be sent. SMS is a later, optional add-on to the same path.

Recommended design (option B below):
1. Turn on a DynamoDB stream on `FeedbackTable` (`stream: NEW_AND_OLD_IMAGES`). A stream is an
   ordered feed of the changes to a table. Enabling it on an existing table is an in-place change,
   not a replacement `[VERIFY: run cdk diff and confirm no replacement]`.
2. Add a small Lambda, `FeedbackNotifyFn`, in a new construct
   `infra/constructs/feedback-notify-construct.ts`, wired into `RetrievalStack`. An event source mapping
   (the AWS setting that makes Lambda read the stream) calls it with:
   - an event filter that passes only items with `verdict = down` (all other events cost nothing and
     do not start the Lambda),
   - `batchSize` 25 and `maxBatchingWindow` 300 seconds (the documented maximum is 5 minutes), so a burst
     becomes one email,
   - `retryAttempts` 2, `startingPosition` LATEST, and a failure destination so a poison batch cannot
     loop for 24 hours.
3. The Lambda counts, caps and publishes:
   - skip a record whose old image was already `down` (a repeated post of the same answer is not new),
   - take 1 conditional `UpdateItem` on a counter item `pk = notify-cap#<UTC date>` in the same table
     (`ttl` 2 days). Allow at most `FEEDBACK_NOTIFY_DAILY_MAX` emails per UTC day (default 10),
   - on the first refusal of the day, send one final line "daily notification limit reached; N more
     thumbs-down are in the table" and then stay silent until the next UTC day,
   - publish 1 message to the ops topic with a message attribute `source = feedback` (so an SMS
     subscription can filter on it later).
4. Put the pure logic (what to skip, what to write, cap decision) in `src/modules/serving/`, AWS-free,
   and the SNS and DynamoDB calls in `src/adapters/` (AGENTS.md rule 3). Compose in a new entry file; do
   not touch the query Lambda's code path or its env contract (D-104).
5. Add one alarm, `FeedbackNotifyErrorsAlarm`, on the new Lambda's errors. Update
   `tests/fitness/alarm-names.fitness.test.ts` and the alarm table in `docs/RUNBOOK.md` (D-114, D-115).

The feedback endpoint itself does not change. A failure of the notification path must never change
what `/feedback` returns.

### What the message contains
Plain text. The subject holds no text a user wrote.
- Allowed: the count of new thumbs-down in this batch, the oldest and newest `timestamp`, up to 5
  `traceId` values, the `comment` of each of those up to 5 items (in the body only), the table name,
  and the runbook section name.
- Not allowed: `sourceIp`, the question text, and any answer text.

Owner decision 2026-11-19 (D-124): the email includes the comment. The comment is the useful part of
a thumbs-down, and opening the table for each one defeats the purpose of the email.
The cost of that choice: `docs/system/data-flow-inventory.md` lists the comment as personal data that
lives in `FeedbackTable` for 30 days. The email is a copy outside that 30-day rule, in an inbox we do not
control, and SNS email bodies cannot be edited later. The owner accepts this.
Size: a comment is at most 2000 characters, so 5 comments are about 10 KB. The SNS message limit is
256 KB, so the body needs no cut. The body prints the comment as plain text, after a fixed label, on its
own lines, so a comment cannot pose as part of the notice.
The question text and `sourceIp` stay out. The `traceId` is enough to find the question in the audit
record (`/rag/audit-retrieval`, kept 1 month) with the steps in RUNBOOK "Diagnosing a 👎 report".
The inventory row "Feedback comments" gains one line: the notifier copies counts, `traceId` values and
comments into email, and keeps the cap counter item (30 days at most).

## Options compared

| | A. Handler publishes to SNS | B. DynamoDB stream to a small Lambda (recommended) | C. EventBridge Pipes (stream to SNS) |
|---|---|---|---|
| What changes | `handleFeedback` calls `sns:Publish` after the write | Stream on the table, 1 new Lambda | Stream on the table, 1 pipe, no Lambda |
| Effect on `/feedback` | Adds a network call and a new failure mode to a public endpoint. Must be swallowed, so it can fail silently. | None. The endpoint does not know. | None |
| Batching | None. 1 post is 1 publish. A flood is a flood of emails. | Native: batch size and a window up to 5 minutes, then 1 digest. | Pipes batch settings exist. How an SNS target handles a batch is not stated in the docs `[VERIFY]` (docs say only that Lambda and Step Functions get the batch as a JSON array). |
| Hard daily cap | Needs a counter in the handler path (extra write on every post) | 1 counter write per email, off the hot path | Not possible without an enrichment Lambda, which removes the benefit of C |
| Filter to thumbs-down only | In code | Free: the event filter stops the Lambda from starting | Free: pipe filter |
| Message control (only the allowed fields) | Full | Full (code builds the text) | Input template only. A mistake could pass `sourceIp` through. |
| Cost per month at expected volume | about $0 | about $0 (stream reads by Lambda are free) | about $0 (see below) |
| New moving parts | 0 resources, more code in a hot path | stream + Lambda + log group + alarm | stream + pipe + role |
| Test effort | Small | Medium (pure module + adapters + synth test) | Synth test only, but cap and dedupe untestable |

Why B wins. It is the only option that keeps the public endpoint unchanged and still gives a hard
cap and a digest. A fails the "cannot spam" rule because the endpoint is open to anyone (ADR-0019) and
publishes per request. C is the smallest build, but its cap cannot be built without adding the
Lambda that B already has, and its batch behaviour for SNS is unverified. If the owner rejects the
extra Lambda, C with only a batching window is the fallback; it loses the daily cap.

Cost evidence (official pages read on 2026-11-19):
- DynamoDB stream reads by Lambda: "you are not charged for GetRecords API calls invoked through
  DynamoDB triggers on AWS Lambda" (aws.amazon.com/dynamodb/pricing/on-demand).
- Pipes: each 64 KB payload chunk is 1 request; the page's example is $0.40 per million requests
  (aws.amazon.com/eventbridge/pricing). Filtered-out events are not billed.
- SNS: the free tier includes 1,000 email deliveries per month (aws.amazon.com/sns/pricing). The price
  per email above that is not on the page text I could read `[VERIFY]`. With a cap of 10 per day the
  maximum is 310 per month, inside the free tier.
- Lambda: at most 12 invocations per hour from the batching window, on a small function. Well inside
  the Lambda free tier `[VERIFY in the bill after the first month]`.
- Expected total: $0.00 per month for email. Hard ceiling with the default cap: 310 emails, still
  free-tier.

## Email first, SMS optional

Email: reuse `OpsAlerts`. The owner already confirms one subscription there (`opsAlertEmail`), so
there is no second confirmation step. Alternative: a separate topic `FeedbackAlerts`. It keeps
complaints out of the alarm inbox, but needs a second confirmed subscription and a second
`opsAlertEmail`-style setting. Cost-reducing and fewer-settings options win ties (AGENTS.md rule 6), so
reuse. The owner can add a mail filter on the header `source: feedback` if the mix is noisy
(question 2).

SMS (verified against official docs, 2026-11-19):
- Region. AWS End User Messaging SMS lists an endpoint in Europe (Ireland) `eu-west-1`
  (docs.aws.amazon.com/general/latest/gr/end-user-messaging.html). SNS SMS uses that service for
  delivery (SNS "Origination identities" page). I did not confirm a separate SNS-only list `[VERIFY]`.
- Sandbox. A new SNS SMS account starts in the SMS sandbox. It can send only to verified
  destination numbers, up to 10 per account, and a number cannot be deleted for 24 hours after
  verification (docs.aws.amazon.com/sns/latest/dg/sns-sms-sandbox.html). One owner number fits inside
  the sandbox, so we do not need to leave it. This also stops SMS to strangers by design.
- Spend limit. The default is USD 1.00 per account per month, per Region, and raising it needs a
  support request. SNS "stops publishing within minutes" of the limit, so a little overspend is
  possible (docs.aws.amazon.com/sns/latest/dg/sms_preferences.html; quotas table in the End User
  Messaging endpoints page). The default limit is itself a spam brake.
- Origination identity (the "from"). The United Kingdom row lists short codes yes, long codes yes,
  sender IDs "registration required", two-way yes (phone-numbers-sms-by-country.html, note 7:
  "Sender IDs for the United Kingdom are required to be registered", through the MEF registry with a
  letter of authorisation dated within 30 days). Ireland: long codes yes, sender ID "registration
  required" (note 9, ComReg registry), unregistered IDs show as "Likely Scam". A dedicated UK short
  code costs $1,500 per month and about 16 weeks to provision (sns/sms-pricing page), so rule it
  out. A UK long code costs $0 setup and $2 per month, about 1 week (end-user-messaging pricing page).
  Whether SNS may send to a UK mobile with no identity at all, from a shared pool, I could not
  confirm `[VERIFY]`. Treat "a long code, $2 per month" as the planning number.
- Price per SMS to the UK or Ireland: not stated on the pages I could read `[VERIFY]` (they point
  to a per-country CSV). With the spend limit at $1 the worst case is bounded anyway.
- Opt-out. A recipient can reply STOP; after that SNS does not deliver until someone opts the number
  back in, and an opt-in is allowed once per 30 days (sns/latest/dg/sms_manage.html).

Plan for SMS (a later step, not required for Done): add an SMS subscription to `OpsAlerts` with a
filter policy `source = feedback`, in the sandbox, verified for one number. The filter matters: without
it the owner would get an SMS for every alarm too. It needs a separate decision from the owner
(question 3) because of the $2 long code and the destination country.

Cost summary for the owner: email $0 per month; SMS about $2 per month for a long code plus the
per-message price (unverified), bounded by the $1 default spend limit unless raised.

## Rate limit and anti-spam (all four layers must hold)
1. Filter: only `verdict = down` reaches the Lambda.
2. Window: 1 email per 5 minutes at most per batch (up to 12 per hour).
3. Dedupe: a record whose old image was already `down` is skipped.
4. Daily cap: at most `FEEDBACK_NOTIFY_DAILY_MAX` (default 10) emails per UTC day, enforced by 1
   conditional write. One closing line on the first refusal.
The cap value is an env var of the new Lambda, set from a CDK context key `feedbackNotifyDailyMax`
only if the owner asks to tune it; otherwise a constant. No other new context key is added.

## Done when
- [ ] Owner confirms the recommendation, the message content and the default cap (questions below).
- [ ] A failing test first: a pure module test in `src/modules/serving/` shows (a) only `down` records
      become a notice, (b) a repeated `down` is skipped, (c) the text has the count, the time range, up
      to 5 `traceId` values with their comments in the body, never a comment in the subject, and never
      the `sourceIp` (use a comment `COMMENT-TEXT` and an IP: the comment appears in the body only, the
      IP nowhere), (d) a batch of 100 gives 1 message.
- [ ] A cap test with a fake counter: the 10th email of the day sends, the 11th does not, the first
      refusal sends exactly one closing line, the next day starts again.
- [ ] An adapter test with a stubbed client (as `dynamo-feedback.test.ts`): the counter uses a
      conditional `UpdateItem`; a condition failure is "cap reached", not an exception; an SNS failure
      returns a typed error and does not throw across the boundary (rule 4).
- [ ] A synth test (`tests/`): `FeedbackTable` has a stream; the event source mapping has the `down`
      filter, batch size 25, window 300 seconds, 2 retries and a failure destination; the Lambda role can
      publish only to the ops topic and write only to `FeedbackTable`; the topic ARN reaches the
      Lambda; `FeedbackNotifyErrorsAlarm` exists. No `Publish` permission is added to the query Lambda.
- [ ] The fitness test `alarm-names.fitness.test.ts` lists the new alarm and `docs/RUNBOOK.md` has its
      row (see next section). `pnpm run check` passes with counts recorded.
- [ ] `cdk diff` for `RagRetrievalStack` shows no replacement of `FeedbackTable` (record the output).
- [ ] The query Lambda's behaviour is unchanged: `feedback-handler.test.ts` and `lambda-handler.test.ts`
      pass without edits.
- [ ] A check that no reader of `FeedbackTable` breaks on the counter item (it has no `verdict`).
      Today `scripts/smoke.mjs` and the Bruno requests only post; the eval harvest described in ADR-0002
      is not in this repo, so state in the ticket comment how a future harvest must skip `notify-cap#`
      keys.
- [ ] `docs/system/data-flow-inventory.md` updated (the notifier, the email copy, the counter item) and
      `docs/system/architecture.md` alarm table updated; `mkdocs build --strict` passes.
- [ ] A decision-log entry (next free D- number from the chief of staff) with the alternatives and the
      evidence above.
- [ ] Deployer step, proved once in the dev account only by the owner: post one thumbs-down, receive
      one email within about 6 minutes; post 12 in a row, receive at most 1 more. (Subagents make no AWS
      calls.)
- [ ] Optional, separate: SMS subscription with the filter policy, verified owner number in the SMS
      sandbox, spend limit left at the default. Not needed for the ticket to be done.

## Runbook row (to add in `docs/RUNBOOK.md`, "Alarms & audit" table)
| Alarm | What it means | First action |
|---|---|---|
| `FeedbackNotifyErrorsAlarm` | The function that emails thumbs-down reports failed at least once in 5 minutes. Users are not affected, but the owner may miss complaints. | Open the log group of `FeedbackNotifyFn`. If the error is SNS `AuthorizationError` or `NotFound`, check the topic permission and the `OPS_TOPIC_ARN` env var. If it is a DynamoDB error, check the table and the counter item. Missed reports are still in `FeedbackTable` for 30 days: query items with `verdict = down` by `timestamp`. |

Also add a short subsection "Feedback emails" under the Alarms section: what the email says, where
the cap is, how to read the full comment (console, `FeedbackTable`, item `pk = <traceId>`), how to see
the audit record by `traceId`, and how to turn the feature off (remove the event source mapping or set
`FEEDBACK_NOTIFY_DAILY_MAX` to 0).

## Owner questions
1. ~~Is it right that the email carries no comment text?~~ Answered 2026-11-19 (D-124): the email
   includes the comment. The question text and `sourceIp` stay out.
2. ~~Same address as the alarms?~~ Answered 2026-11-19 (D-124): yes. Feedback emails go to
   `OpsAlerts` with a `source: feedback` attribute. No new topic.
3. ~~SMS?~~ Answered 2026-11-19 (D-124): no SMS for now. The SMS add-on is out of this ticket's
   build; a new ticket can add it later.
4. Is a limit of 10 emails per day right? One thumbs-down may be the only signal you get on a quiet
   day, but a public endpoint can be flooded.

## Not in scope
- Notifying on thumbs-up, or on comments only.
- Changing `/feedback` validation, retention (30 days) or the 1-month audit retention.
- A web page or dashboard for feedback.
- WAF or caller-fairness rules for `/feedback` (ticket 55).

## Comments
- 2026-11-19: filed from the owner's question and handoff section 4. Facts read from the repo and from
  the official AWS pages named above; items marked `[VERIFY]` are not confirmed by a source I could
  read. No AWS calls were made.
- 2026-11-19: owner answered question 1 (D-124): the email includes the comment. "What the message
  contains" and the first "Done when" test changed to match.
- 2026-11-19: owner answered questions 2 and 3 (D-124): reuse the alarm inbox (`OpsAlerts`); no SMS
  for now. Question 4 (the cap of 10 a day) stays open.
- 2026-11-25 (night, D-155): ticket 74 added an optional `category` to each feedback item (1 of 4 keys:
  `not-factually-correct`, `outdated`, `missing-source`, `other`; thumbs-down only). The email design must
  show it next to the comment.
- 2026-11-26 (owner): build email now. Thumbs-down only (design B), to the existing `OpsAlerts` topic
  (`opsAlertEmail`), daily cap 25 (`FEEDBACK_NOTIFY_DAILY_MAX` default 25, not 10). Question 4 is closed.
- 2026-11-26 (owner): `@aws-sdk/client-sns` approved; the counter lives in `CostTable` (a caller chooses
  `FeedbackTable` keys). Built (D-167). Open: the dev proof (1 thumbs-down, 1 email; no table replacement).
