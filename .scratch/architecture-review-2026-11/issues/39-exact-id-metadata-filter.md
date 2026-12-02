# 39 - Can a filtered hybrid query replace the exact-ID table? (experiment)

Status: ready-for-human (code part built, D-166; the live test needs a real GitLab sync by the deployer)
Blocked by: none
Plan row: R26 (simplify)
Spec: ../spec.md

## Question
Can a hybrid `QueryVectors` call with an identifier filter replace `src/implementations/dynamo/dynamo-exact-lookup.ts`
and its table?

Facts today:
- The default retriever is `src/implementations/s3vectors/hybrid-retrieval.ts` (D-180). It calls `QueryVectors`
  directly, with the filter `deprecated $ne true`. It sends no identifier filter yet.
- The GitLab metadata file carries `identifiers` as a `STRING_LIST`, at most 10 per document (D-166).
  Each element is `kind#value`, the same key that the exact table uses.
- Hybrid search alone already ranks identifier questions higher: in the D-180 A/B, exact-identifier
  recall@1 went from 4 to 5, and IDN-388 went from rank 10 to rank 2.
- S3 Vectors documents that `$eq` on a list matches any element. `[VERIFY]` that the Knowledge Base
  writes the `STRING_LIST` attribute to the vector as a list.

## What to do
1. After a real GitLab sync, check that `KbIngestionFailure` did not alarm and that `GetIndex` shows `ENHANCED`.
2. For each of at least 10 identifier fixtures, call `QueryVectors` with `identifiers $eq <kind#value>`
   AND `deprecated $ne true`. Record hit or miss.
3. If every fixture hits: add the filter to the hybrid retriever for detected identifiers, then delete the
   exact table, its writer and its ownership rules. Else: close this ticket with the evidence and keep the table.

## Done when
- [ ] `GetIndex` shows `ENHANCED` before the test (recorded).
- [ ] Live dev test over at least 10 identifier fixtures recorded (hit or miss each).
- [ ] Either the exact tier uses the filter and the table is gone, with the exact-identifier tests passing, or the ticket is closed with evidence.
- [ ] Green checkpoint: `pnpm run check`, both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Comments
- 2026-11-26: code part built (D-166). The live test waits for real GitLab data (the dev GitLab token gives 401).
- 2026-11-27: rewritten for the hybrid retriever (D-180). The old text planned a filtered Knowledge Base `Retrieve`.
- 2026-12-02 doc audit: ADR-0023 and D-259 made the exact table permanent; this ticket is likely obsolete (owner to confirm). Ticket 00f is blocked by it.
