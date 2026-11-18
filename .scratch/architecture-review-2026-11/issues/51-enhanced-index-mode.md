# 51 — Move the vector index to ENHANCED mode

Status: done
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

### 2026-11-18 - closed (D-106)
The target state is already true, so nothing was changed. Source: `docs/research/bedrock-guardrail-rerank-s3vectors-2026-11-18.md`, section 3.
- Evidence: a raw `GetIndex` call on the dev index `ragingestionstack-s3vectorskbvectorindex21db8e44-dwvekvulwnxq` returns `"indexMode":"ENHANCED"`. A raw `GetVectorBucket` call on the bucket `ragingestionstack-s3vectorskbvectorbucketf84d2ab0-ja8vy8mmpvdx` returns `"defaultIndexMode":"ENHANCED"`. Both were read on 2026-11-18 with `aws s3vectors get-index ... --debug` (and `get-vector-bucket ... --debug`), which print the raw HTTP body.
- Why the ticket saw no field: AWS CLI 2.36.43 on the builder machine drops `indexMode` and `defaultIndexMode` from its parsed output. Its service model is older than the field. That CLI also has no `update-index-mode` command, so steps (2) and (3) fail with "invalid choice".
- Why it is already ENHANCED: the bucket was created on 2026-11-18. A bucket created after 2026-09-30 uses ENHANCED by default. The ticket's premise ("the dev bucket predates 2026-09-30") was wrong for this bucket.
- CloudFormation has no index-mode property on `AWS::S3Vectors::Index` or `AWS::S3Vectors::VectorBucket`. So the deploy guide's check (ticket 34) cannot read the mode from the template. It must use the raw API: `aws s3vectors get-index` with `--debug`, a CLI new enough to show the field, or the SDK.
- If a future account's bucket defaults to CLASSIC (a bucket created before 2026-09-30): call the `UpdateIndexMode` API on the index and `PutVectorBucketDefaultIndexMode` on the bucket. Use the SDK or a newer CLI; the CLI above lacks both commands. The change is in place, needs no re-ingestion and costs nothing extra.
- Done-when items: items 1 and 2 are met by the evidence above. Item 3 (smoke, eval, latency before and after) does not apply, because nothing changed. Item 4: the only Knowledge Base filter is 1 `notEquals` on `deprecated`; the return type in `src/adapters/bedrock/knowledge-base-retrieval.ts` allows no other shape, so no extra test was added. Item 5: ticket 34 already lists the `GetIndex` assertion; the raw-API caveat belongs in the deploy guide, which another agent owns now.
- Alternatives considered: keep the ticket open until a newer CLI shows the field (rejected: the raw body is the API's own answer, so a newer CLI adds no evidence); run `UpdateIndexMode` anyway (rejected: the index is already ENHANCED, and this change makes no AWS calls).
- Checks: see D-106 (no code change for this ticket).
