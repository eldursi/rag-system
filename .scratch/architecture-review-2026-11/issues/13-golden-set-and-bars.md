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

## Comments
- 2026-11-25: added 2 comparison cases (m6, m7) to `golden-set-draft.md`. They are the evidence that D-142 needs before any agentic loop: if multi-part questions fail, a new ADR may reopen it. m6 has 6 parts; the runner scores 1 `expectSource`, so score its parts by hand in the first run.
- 2026-11-25 (late evening, D-154): owner: ignore this ticket for now. The pass bars in `eval/bars.json` wait for it.
