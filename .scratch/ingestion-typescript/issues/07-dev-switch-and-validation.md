# 07 — Switch dev and validate end to end with the source mock

Status: ready-for-agent
Blocked by: 06
Spec: ../spec.md (sections 7 level 4, 8)

## What to build
Deploy dev with `sourceMock=true` through `./scripts/deploy-dev.sh`, follow the switch procedure
(spec section 8: pause, deploy, empty `gitlab/`, `confluence/`, `ingestion-state/`, delete the
`lock#` and `source#` items, 1 sync by hand, resume), then run every scenario of spec section 7
level 4. Use the dev account only.

## Done when
- [ ] Each scenario of spec section 7 level 4 has a dated result in Comments: execution ARN, the
      objects written, the alarm or metric seen.
- [ ] The second run with no change writes 0 bodies and 0 metadata files.
- [ ] A throttled DynamoDB call in acceptance is retried and the run succeeds (R1).
- [ ] A question through the query API cites a GitLab and a Confluence document.
- [ ] `Duration` and `Init Duration` of each Lambda are recorded (no
      regression above 20 % against the Python values in the same dev account, recorded before the deploy).
- [ ] A `docs/decision-log.md` entry with the results.

## Test seam
Live dev account, source mock.

## Comments
