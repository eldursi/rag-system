# ADR-0023 - Exact index rows per document

- **Status:** superseded by [ADR-0024](0024-three-dynamodb-tables.md)
- **Date:** 2026-12-02
- **Decision:** Exact lookup and deterministic related links do not exist; hybrid retrieval supplies answer evidence.
- **Decided by:** owner

## Context

This ADR proposed an exact index in DynamoDB, keyed by `pk = <kind>#<value>` and `sk = <document key>`, so that
each document owned its own rows. The query Lambda would call `dynamodb:Query` on the exact table only, never
`Scan`, with a strongly consistent query returning up to 3 links per identifier in sort-key order.

Hybrid retrieval already finds exact identifiers. Each question runs 1 S3 Vectors query with a vector part and
a keyword (BM25) part (`src/implementations/s3vectors/hybrid-retrieval.ts`). In a dev test on 25 Evaluation set
cases, the keyword part raised exact-identifier recall@1 from 4 to 5 and recall@5 from 7 to 8. The exact index
would add only optional related links, at the cost of a fourth table, rows that each document owns, repair
work when a document changes, and a `Query` permission for the query Lambda.

## Decision

ADR-0024 replaces this ADR. The exact index and deterministic related links are not part of the system.
Hybrid retrieval supplies answer evidence, including for exact identifiers. We chose this because a separate
index adds a table, per-document row ownership and repair work for links that answers do not need.

## Consequences

- No exact table exists, so the query Lambda has no `Query` permission on one.
- An identifier that appears only in stripped front matter is not findable, and an identifier that BM25 ranks
  low has no guaranteed match.
- Answers show no "Related pages" links.
