# 60 — Later: replace the circuit-breaker Lambda with a Budgets IAM-deny action

Status: ready-for-human
Blocked by: none
Plan row: managed-services review 2026-11-18, recommendation 3 (owner agreed "later", 2026-11-18)
Spec: ../spec.md (Cost)

## What to build
A Budgets action that attaches an IAM deny policy to the query role when the monthly budget is
exceeded would remove 1 Lambda, 1 SNS topic and 2 alarms. Known trade-offs: the user gets a 502
instead of the `cost/over-cap` refusal; Budgets evaluates up to 3 times a day, so it is not
faster; whether the action resets each month is not documented. Do this only after a dev test
that measures the time to stop and checks the monthly reset. The daily DynamoDB cap stays.

## Done when
- [ ] A dev test shows the stop time and the reset behaviour, recorded in the ticket.
- [ ] Decision log entry; runbook and failure-modes rows updated; the Lambda path removed only then.

## Comments
