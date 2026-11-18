# 42 — Keep the answerability judge only if it earns its cost

Status: ready-for-agent
Blocked by: 13
Plan row: R26 (simplify)
Spec: ../spec.md

## What to build
Run the golden set with the runtime answerability judge on and off. If turning it off keeps Refusal correctness and faithfulness within the bars, remove the judge, its model setting and its extra model call per question; otherwise keep it and record why.

## Done when
- [ ] Both runs recorded with Refusal correctness, faithfulness and cost per question.
- [ ] Decision recorded in the decision log; code matches it.
- [ ] Green checkpoint: `pnpm run check`, both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Quality (eval) + query behaviour.

## Comments
- 2026-11-18 (consistency lint row 1.19): `Blocked by: 12, 13` changed to `Blocked by: 13`. Ticket 12 is done. Live: 13. Alternatives: keep the line as a record (rejected: AGENTS.md says a ticket is picked when its `Blocked by` tickets are done, so a stale line hides or misstates work), or change Status (rejected: the build state did not change).
