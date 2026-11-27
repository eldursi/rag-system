# 13 — Golden set and calibrated bars (owner)

Status: needs-info
Blocked by: none
Plan row: R13 (data)
Spec: ../spec.md

## What to build
The owner names case owners, approves real questions (seeded from `/feedback` harvests and expected queries), sets per-category bars from a first measured run, and agrees retention for harvested feedback.

## Done when
- [ ] `eval/golden_set.json` is owner-approved; the `note` in `eval/bars.json` no longer says PLACEHOLDER and each bar comes from a measured run.
- [ ] Retention rule for harvested feedback recorded.
- [ ] Green checkpoint: `pnpm run check`, both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Quality (eval).

## Notes
Needs: case owners, approval, retention rule.
Input: `../golden-set-draft.md` holds the proposed cases and, in section 7, the model-drafted candidates (merged 2026-11-27).

## Comments
- 2026-11-25: added 2 comparison cases (m6, m7) to `golden-set-draft.md`. They are the evidence that D-142 needs before any agentic loop: if multi-part questions fail, a new ADR may reopen it. m6 has 6 parts; the runner scores 1 `expectSource`, so score its parts by hand in the first run.
- 2026-11-25 (late evening, D-154): owner: ignore this ticket for now. The pass bars in `eval/bars.json` wait for it.
- 2026-11-25 (night, D-155): inputs for this ticket from the judge work (ticket 73).
  - Judge gate: with `python3 eval/score.py --judge agentcore`, a case fails when `Builtin.Faithfulness` is 0.75 or
    lower (`FAITHFULNESS_FAILS_AT`, `eval/scoring.py`; owner: the bar must be above 0.75). Correctness and
    ResponseRelevance gate only through a `judge` key in `eval/bars.json`; set those bars from the first measured run.
  - Expected answers: Correctness is only as strict as the expected answer. In fault test A1 a wrong flag name passed
    because the expected answer was only "async". Each expected answer must name every fact that must be right
    (names, numbers, flags). The 3 exact-identifier cases `e1` to `e3` have no expected answer today, so they get no Correctness.
  - Calibration (ticket 73 step 3): about 30 hand labels against the judge (Cohen's kappa) and a sealed holdout.
  - Denied topics were removed (D-155), so the ticket 72 "must still pass" candidates are no longer needed as guard
    cases; they stay good HR, legal and finance process questions for the set.
