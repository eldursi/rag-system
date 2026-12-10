# ADR-0023 - Exact index rows per document

- **Status:** superseded by [ADR-0024](0024-three-dynamodb-tables.md)
- **Date:** 2026-12-02
- **Decision:** Exact lookup and deterministic related links do not exist; hybrid retrieval supplies answer evidence.
- **Decided by:** owner

## Context

An exact index would let us find a document by its identifier, and it would let answers show up to 3 related links for each identifier. We proposed to build it in DynamoDB, so that each document owns its own rows in the table. The query Lambda would only read it with a strongly consistent query, never with a scan, and it would return the links in sort-key order.

Hybrid retrieval already finds exact identifiers. Each question runs 1 S3 Vectors query that has a vector part and a keyword (BM25) part. While the text-search field is not ready, the retriever sends 1 more, vector-only query. In a dev test on 25 Evaluation set cases, the keyword part raised exact-identifier recall@1 from 4 to 5 and recall@5 from 7 to 8. The exact index would add only optional related links. In return it would cost us a fourth table, rows that each document owns, repair work whenever a document changes, and a `Query` permission for the query Lambda.

## Decision

ADR-0024 replaces this ADR. We do not build the exact index or the deterministic related links. Hybrid retrieval supplies answer evidence, including for exact identifiers. We chose this because a separate index adds a table, per-document row ownership and repair work for links that answers do not need.

## Consequences

- No exact table exists, so the query Lambda has no `Query` permission on one.
- An identifier that appears only in stripped front matter is not findable.
- An identifier that BM25 ranks low has no guaranteed match.
- Answers show no "Related pages" links.

### Where it lives

| What | Where |
| --- | --- |
| Key layout that the exact index would have used | `pk = <kind>#<value>`, `sk = <document key>` |
| DynamoDB calls that the query Lambda would have made | `dynamodb:Query` on the exact table only, never `Scan` |
| Hybrid retrieval | `src/implementations/s3vectors/hybrid-retrieval.ts` |
