# 08 — Deployer: switch the company account

Status: ready-for-human
Blocked by: 07
Spec: ../spec.md (sections 7 level 5, 8)

## What to build
The deployer follows `DEPLOYER.md` and spec section 8 in the company account: pause the sync,
deploy the reviewed commit, empty `gitlab/`, `confluence/` and `ingestion-state/`, delete the
`lock#` and `source#` items, run 1 sync by hand, resume. Ticket 06 adds these steps to
`DEPLOYER.md` before this ticket starts. No code change; stop and report if one looks necessary.

## Done when
- [ ] The first run completes for both sources and the Last complete sync moves.
- [ ] The second scheduled run writes 0 bodies and 0 metadata files.
- [ ] No alarm fires in the first 24 hours.
- [ ] Results recorded with dates in `docs/decision-log.md`.

## Test seam
Manual, company account.

## Comments
