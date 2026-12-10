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

### 2026-12-10: the judge caught a non-answer that grounding passed (dev, after D-291)
- Case: "How long is each team on call?" -> "How many days is that?" -> "Tell me more". Turn 3 was refused by the judge
  (audit steps `non-answer-check` `NO_ANSWER`), while grounding passed and all 4 passages were cited.
- With the judge off (dev, 3 sessions), the turn-3 reply opened "I don't have additional information to provide beyond what was
  in my previous responses", repeated the on-call fact, listed 3 unrelated facts and asked for a more specific question.
  It is a non-answer: the mock corpus has 1 sentence about on-call. So the refusal was right.
- Judge verdicts on the same 3 replies, 2 calls each: typed question "Tell me more" (production) NO_ANSWER 6 of 6; the
  standalone rewrite ("How long is each team on call and what are the details of the on-call schedule?") ANSWERED 6 of 6;
  earlier turns prepended ANSWERED 4 of 6. Giving the judge the rewrite would let this non-answer through: do not do it.
- Evidence for this ticket: the judge earned its call here. Grounding cannot catch a faithful non-answer.
- Owner decision the same day: the user reads the model's own reply, counted as refused. See D-294.
