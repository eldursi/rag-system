# 14 — Choose generation and judge models by measurement

Status: ready-for-agent
Blocked by: 13
Plan row: R4
Spec: ../spec.md

## What to build
The dev default is already the `eu.` Haiku 4.5 profile, and `scripts/deploy-dev.sh` refuses Sonnet 4.5 (D-45). What is left: run the golden set once per candidate `eu.` model, and record the cost and quality of each run. Then pick the cheapest generation model that meets the bars, and the cheapest judge that keeps answerability accuracy, and set it in the deployment config.

## Done when
- [ ] A recorded eval run per candidate.
- [ ] Deployment config uses the chosen models (the dev default is already the Haiku 4.5 profile).
- [ ] Decision-log entry with cost and quality numbers.
- [ ] Green checkpoint: `pnpm run check`, both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Quality (eval).

## Comments
