# 39 — Exact identifiers through a metadata filter (experiment)

Status: ready-for-human (code part built, D-166; the live filter test needs a real GitLab sync by the deploying agent)
Blocked by: none
Plan row: R26 (simplify)
Spec: ../spec.md

## What to build
Test whether a filtered Retrieve can replace the separate exact-ID table. On the current Knowledge Base after its index is `ENHANCED` (ticket 51; asserted with `s3vectors:GetIndex` before the test), write each document's front-matter identifiers as a filterable list attribute (at most 10 per document, within the 1 KB / 35-key cap). For a Query that contains an identifier, Retrieve with `equals` on that attribute (native S3 Vectors `$eq` matches any list element; through the Knowledge Base `equals` is documented only for string, number and boolean, so this is unverified and the live test decides), falling back to `listContains` only if AWS confirms it for S3 Vectors. If a live test returns the right document for every identifier fixture, switch the exact tier to the filtered Retrieve and delete the table, its writes and its ownership rules. If not, close this ticket with the evidence and keep the table.

## Done when
- [ ] `GetIndex` shows `indexMode: ENHANCED` before the test (recorded).
- [ ] Live dev test over at least 10 identifier fixtures recorded (hit or miss each).
- [ ] Either: exact tier uses the filter, the table and its writer are gone, exact-identifier tests pass. Or: ticket closed with evidence.
- [ ] Green checkpoint: `pnpm run check`, both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Query behaviour + live dev test.

## Notes
Adding the identifier attribute changes metadata files, so documents re-embed once. On a CLASSIC index a filter with few matches can return fewer than top-k results, which is why ticket 51 comes first. Sources: https://docs.aws.amazon.com/bedrock/latest/userguide/kb-test-config.html (no `startsWith`/`stringContains` on S3 Vectors) ; https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors-metadata-filtering.html ; https://docs.aws.amazon.com/bedrock/latest/userguide/knowledge-base-setup.html (1 KB, 35 keys).

## Comments
- 2026-11-26 (owner): build the code part now (identifiers as a filterable attribute). The live test over
  10 identifier fixtures waits for real GitLab data from the deployer's sync.
- 2026-11-26: code part built (D-166): `identifiers` `STRING_LIST` in the GitLab metadata file, at most 10, budget wins.
  Open: the live test (needs real GitLab data and `GetIndex`), then the switch or the close. The seed corpus generator
  now emits `identifiers` too; a test compares each seed metadata file with `build_metadata`.
