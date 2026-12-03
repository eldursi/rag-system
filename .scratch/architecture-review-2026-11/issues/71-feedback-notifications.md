# 71 - Feedback that reaches the owner (email)

Status: ready-for-human (built, D-167; open: the dev deploy proof, deployer)
Blocked by: none
Plan row: owner question 2026-11-19 ("the feedback mechanism needs to be wired into SMS or something so I get a notification")
Spec: ../spec.md

## What is built
A thumbs-down sends 1 email to `OpsAlerts` through an EventBridge Pipe, `FeedbackNotify` (D-270). The Pipe reads the
`FeedbackTable` stream and passes only `verdict = down`. There is no daily cap. A failed record goes to
`FeedbackNotifyDlq`, and the alarm is `FeedbackNotifyDlqAlarm` (`docs/RUNBOOK.md`).

## Open checks (dev account only)
1. **No table replacement.** Run `cdk diff` for `RagRetrievalStack`. It must show `FeedbackTable` updated
   (`StreamSpecification` only), not replaced. Record the output.
2. **1 email per thumbs-down.** After the deploy, post 1 thumbs-down. 1 email must arrive in about 1 minute `[VERIFY]`.
   The subject is "AWS Notification Message". The body is JSON with `"report": "thumbs-down"`.
3. **A repeat sends again.** Post `down` again for the same answer. A second email must arrive.
4. **The DLQ message.** Force 1 failure and record what the `FeedbackNotifyDlq` message holds.

## Done when
- [ ] `cdk diff` output recorded: `FeedbackTable` is not replaced.
- [ ] The dev proof recorded: 1 thumbs-down gives 1 email, with the subject and body above.
- [ ] D-270 updated with the results.

## Not in scope
- SMS. The owner said no SMS for now (D-124). A new ticket can add an SMS subscription with a filter on the body field `report`.

## Comments
- 2026-11-26: built (D-167). Owner decisions: email only, thumbs-down only, `OpsAlerts`, cap 25, counter in `CostTable`.
- 2026-11-27: trimmed to the open checks. The design text moved to D-167.
- 2026-12-03: replaced by the Pipe (D-270). The Lambda, the daily cap and the `notify-cap#<date>` key are gone.
