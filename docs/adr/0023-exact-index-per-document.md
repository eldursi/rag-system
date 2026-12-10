# ADR-0023 - Exact index rows per document

- **Status:** superseded by [ADR-0024](0024-three-dynamodb-tables.md)
- **Date:** 2026-12-02
- **Decision:** Exact lookup and deterministic related links do not exist; hybrid retrieval supplies answer evidence.
- **Decided by:** owner

## Context

This ADR proposed an exact index in DynamoDB, keyed by `pk = <kind>#<value>` and `sk = <document key>`, so that
each document owned its own rows. The query Lambda would call `dynamodb:Query` on the exact table only, never
`Scan`, with a strongly consistent query returning up to 3 links per identifier in sort-key order.

## Decision

ADR-0024 replaces this ADR. The exact index and deterministic related links are not part of the system.
Hybrid retrieval supplies answer evidence.

## Consequences

- No exact table exists, so the query Lambda has no `Query` permission on one.
