# 71 - Feedback that reaches the owner (email)

Status: ready-for-human (built, D-167; open: the dev deploy proof, deployer)
Blocked by: none
Plan row: owner question 2026-11-19 ("the feedback mechanism needs to be wired into SMS or something so I get a notification")
Spec: ../spec.md

## What is built
A thumbs-down sends 1 email to `OpsAlerts`, at most 25 a day. `FeedbackTable` has a stream, and
`FeedbackNotifyFn` reads it. The design, the alternatives and the evidence are in D-167 (`docs/decision-log.md`).
The alarm is `FeedbackNotifyErrorsAlarm` (`docs/RUNBOOK.md`).

## Open checks (dev account only)
1. **No table replacement.** Run `cdk diff` for `RagRetrievalStack`. It must show `FeedbackTable` updated
   (`StreamSpecification` only), not replaced. Record the output.
2. **1 email per thumbs-down.** After the deploy, post 1 thumbs-down. 1 email must arrive within about
   6 minutes. Then post 12 in a row: at most 1 more email arrives (the 300 s batch window).

## Done when
- [ ] `cdk diff` output recorded: `FeedbackTable` is not replaced.
- [ ] The dev proof recorded: 1 thumbs-down gives 1 email; 12 more give at most 1 more email.
- [ ] D-167 updated with both results.

## Not in scope
- SMS. The owner said no SMS for now (D-124). A new ticket can add an SMS subscription with the filter `source = feedback`.

## Comments
- 2026-11-26: built (D-167). Owner decisions: email only, thumbs-down only, `OpsAlerts`, cap 25, counter in `CostTable`.
- 2026-11-27: trimmed to the open checks. The design text moved to D-167.
