# 20 - Deployer: switch the company account

Status: ready-for-human
Blocked by: 19
Spec: ../spec.md (sections 6 item 9, 7)

## What to build
Replaces old ticket `ingestion-typescript/08`. The deployer follows `DEPLOYER.md` and spec section 7 in the company account: pause the sync,
deploy the reviewed commit, empty `gitlab/`, `confluence/` and `ingestion-state/`, delete the `lock#` and `source#` items, run 1 sync by hand, resume.
Ticket 18 puts these steps in `DEPLOYER.md` before this ticket starts. No code change: stop and report if one looks necessary.

## Done when
- [ ] The first run completes for both sources and the Last complete sync moves.
- [ ] The KB job after the first import has `numberOfDocumentsFailed = 0`.
- [ ] The second scheduled run writes 0 bodies and 0 metadata files.
- [ ] No alarm fires in the first 24 hours.
- [ ] The real Confluence answers match the client's "[VERIFY at first live run]" items (listing fields, label read, `Link` header). Record each answer.
- [ ] Results recorded with dates in `docs/decision-log.md`.

## Test seam
Manual, company account.

## Comments
