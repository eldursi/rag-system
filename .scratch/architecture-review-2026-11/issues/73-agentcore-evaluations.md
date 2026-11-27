# 73 - Calibrate the AgentCore Evaluations judges

Status: ready-for-human (only step 3 is left: about 30 hand labels, kappa, sealed holdout)
Blocked by: 13 (calibration needs the owner's golden set)
Plan row: owner decision 2026-11-25 ([D-149](../../../docs/decision-log.md#d-149))
Spec: ../spec.md (Evaluation)

## What is built
The offline scorer calls the 4 AgentCore built-in judges per answered case:
`python3 eval/score.py --judge agentcore` (`eval/builtin_judges.py`). Faithfulness of 0.75 or lower fails a
case. The exact `refused` flag gates refusals. D-155 records the decision and the fault test.

## Open step: calibrate
1. Label about 30 answers by hand (pass or fail for faithfulness and correctness).
2. Compare the labels with the built-in judges. Report Cohen's kappa per judge.
3. Keep a sealed holdout: cases that nobody tunes against.

## Done when
- [ ] About 30 hand labels recorded, with Cohen's kappa against each built-in judge.
- [ ] A sealed holdout exists, and its location is recorded.
- [ ] Green checkpoint with test counts.

## Cost
Built-in judges: 2.40 USD per million input tokens and 12.00 USD per million output tokens (AWS Price List
API, eu-west-1, read 2026-11-25). A live run spends the daily cap: 1 unit per case.

## Later (separate ticket)
Online evaluation of live traffic. It needs spans from the query Lambda and CloudWatch Transaction Search.

## Comments
- 2026-11-25: steps 1, 2 and 4 done (D-155). The owner kept the built-in judges only.
- 2026-11-27: trimmed to the open step. The removed plan and its deleted files are in D-155.
