# 51 — Move the vector index to ENHANCED mode

Status: ready-for-human
Blocked by: none (needs AWS credentials for the dev account on the builder machine)
Plan row: R26 (accuracy)
Spec: ../spec.md

## What to build
The dev vector bucket predates 2026-09-30, so its index is `CLASSIC`: metadata filters are applied during the vector search, so today's `deprecated != true` filter can return fewer than the 12 requested results. AWS recommends moving such indexes to `ENHANCED`, which filters first; the change is in place, "with no re-ingestion, no changes to your queries or your application, and no additional charge", and reversible for buckets created before 2026-09-30. Operator steps: (1) check `s3vectors:GetIndex` shows `indexMode`; (2) `aws s3vectors update-index-mode --vector-bucket-name <bucket> --index-name <index> --index-mode ENHANCED`; (3) `aws s3vectors put-vector-bucket-default-index-mode --vector-bucket-name <bucket> --default-index-mode ENHANCED`; assert `index.indexMode` and `vectorBucket.defaultIndexMode`; (4) re-run `npm run smoke` and the live eval. A production bucket created after 2026-09-30 is `ENHANCED` by default; the go-live checklist (ticket 34) asserts it with `GetIndex`. CloudFormation has no index-mode property, so this stays an operator step, not code.

## Done when
- [ ] `GetIndex` output showing `indexMode: ENHANCED` for the dev index recorded in the decision log.
- [ ] `GetVectorBucket` output showing the bucket's default index mode `ENHANCED` recorded (ticket 17 creates its index after this).
- [ ] Smoke test and live eval re-run after the change; filtered-query p95 latency before and after recorded.
- [ ] Every Knowledge Base filter the code sends uses supported operators (no `startsWith`/`stringContains` through the Knowledge Base) and at most 100 constraints (test on the request builders).
- [ ] Ticket 34 lists the production `GetIndex` assertion.
- [ ] Green checkpoint: `pnpm run check` (`npm run check` until ticket 00c is done), both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Manual (`GetIndex`, smoke, live eval).

## Notes
Source: https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors-index-mode.html . Queries must use 100 or fewer filter constraints on ENHANCED; ours use 1.

## Comments
