# 01 - Dev check: how the KB treats torn pairs (decides Z+ or fallback X)

Status: ready-for-agent
Blocked by: none
Spec: ../spec.md (RD-4, sections 2.7, 2.12, 4 K1, K2, K8)

## What to build
A manual check on the dev account, not code. It answers what the Bedrock KB does with the 4 object states that the Z+ write
order can leave after a crash. Nothing is built from the result until the lead reads it. Do not commit anything.

Setup:
1. Dev account only. Confirm context `syncSchedulesEnabled` is off, no ImportSource or IndexSource run is open and no `lock#`
   item exists in the dev table. Find the dev KB, the `gitlab` data source and the S3 Vectors index in the `RagIngestionStack` outputs and resources.
2. Write test objects only under `gitlab/spike-2026-12-03/` in the dev corpus bucket. Give each document 1 unique nonsense phrase in its body.
3. After each step: `StartIngestionJob` on the `gitlab` data source, wait for `COMPLETE`, record the full `statistics` of `GetIngestionJob`.
   Find the document's vectors with S3 Vectors `ListVectors` (metadata on) by the phrase in the text key. Read their metadata with `GetVectors`.
   Then run `QueryVectors` with the filter `{"deprecated": {"$ne": true}}` (the filter of `src/implementations/s3vectors/hybrid-retrieval.ts`) and the
   vector of that document as the query vector. Record: is the document returned?
Cases (each a fresh document):
- C1 control: body plus metadata file with `deprecated: false`.
- C2 body only, no metadata file (a new live document after a crash).
- C3 body replaced by new bytes, old metadata file kept. Run it twice: old file with `deprecated: false`, then with `deprecated: true`.
- C4 metadata file replaced with `deprecated: true`, body unchanged (the metadata-first write of a newly deprecated version).
- C5 body deleted, metadata file kept (an orphan, a removal after a crash).
- C6 identical bytes rewritten: body, then metadata file (new `LastModified`, same ETag).
- C7 metadata file changed with a new title only, body unchanged.
Also read the Bedrock quota "ingestion job file size" per file (Service Quotas or the Bedrock quotas page) and record the number (RQ-34).
Last, delete the spike objects, run 1 job and confirm the spike vectors are gone.

## Done when
- [ ] The Comments hold 1 table: case, job status, the statistics that changed, the vector attributes found, and whether `$ne: true` returns it.
- [ ] Each premise below is answered "holds" or "fails" with the evidence:

| Premise | Evidence | If it holds | If it fails |
|---|---|---|---|
| P1: after C4 and 1 job, the vector of the unchanged body has `deprecated = true` and `$ne: true` excludes it (the KB applies a metadata-only change) | C4, C7 | Z+ holds on this point | STOP. Withdrawal by metadata fails in every design, also today's. Report to the lead. |
| P2: C2, C3 (both) and C5 each end in a job with status `COMPLETE` and `numberOfDocumentsFailed = 0` | C2, C3, C5 | Z+ holds | Switch to X |
| P3: in C3 with the old file `deprecated: true`, the new body is hidden by the filter or visible, never failing; in C2 the document is indexed or skipped | C2, C3 | Z+ holds (record which). A body with no metadata file is only ever a live new document, and a stale `true` only hides it | Switch to X if the KB serves content that its own metadata file marks deprecated |
| P4 (question b): does `$ne: true` return a vector that has no `deprecated` key? | C2 | Either answer: Z+ holds. Record it. (`toPassage` falls back to the S3 location when `url` is missing.) | |
| P5 (question c): do C6 jobs show `numberOfModifiedDocumentsIndexed` above 0 for identical bytes? | C6 | Either answer: Z+ holds. If yes, the adopt rule of the spec (DR-3) is a must, not a saving. Record the cost per document | |

- [ ] A last line in the Comments says "Z+ holds" or "switch to X", and names the failed premises.
- [ ] The per-file KB quota is recorded, with its source link or console path.
- [ ] The spike objects are deleted and the vectors are gone.

## Test seam
Dev account, AWS MCP or CLI. No repo test.

## Comments
