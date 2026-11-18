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
- 2026-11-18 (consistency lint row 1.12): `Blocked by: 12` changed to `Blocked by: none`. Ticket 12 is done. Alternatives: keep the line as a record (rejected: AGENTS.md says a ticket is picked when its `Blocked by` tickets are done, so a stale line hides or misstates work), or change Status (rejected: the build state did not change).
