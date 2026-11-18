# 14 — Choose generation and judge models by measurement

Status: ready-for-agent
Blocked by: 13
Plan row: R4
Spec: ../spec.md

## What to build
Run the golden set on Claude Haiku 5.5 (`eu.`), Sonnet 4.5 and any other `eu.` candidate; pick the cheapest generation model meeting the bars and the cheapest judge that keeps answerability accuracy; set the models and change the dev deploy default away from Sonnet 4.5 (Legacy since 2026-10-08).

## Done when
- [ ] A recorded eval run per candidate.
- [ ] Deployment config and the dev default use the chosen models.
- [ ] Decision-log entry with cost and quality numbers.
- [ ] Green checkpoint: `pnpm run check`, both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Quality (eval).

## Comments
- 2026-11-18 (consistency lint row 1.13): `Blocked by: 12, 13` changed to `Blocked by: 13`. Ticket 12 is done. Live: 13. Alternatives: keep the line as a record (rejected: AGENTS.md says a ticket is picked when its `Blocked by` tickets are done, so a stale line hides or misstates work), or change Status (rejected: the build state did not change).
