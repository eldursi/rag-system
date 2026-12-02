# ADR-0023 - Exact index rows per document

- **Status:** retired 2026-12-02 by [ADR-0024](0024-three-dynamodb-tables.md), owner decision D-268.

## Rule today

Exact lookup and deterministic related links are retired. Hybrid retrieval supplies answer evidence.
The following section records the former design.

## Former rule

The exact index uses `pk = <kind>#<value>` and `sk = <document key>`. Each document owns its own rows.
The query Lambda may call `dynamodb:Query` on the exact table only; it must not call `Scan`. The reader
uses a strongly consistent query and returns up to 3 links per identifier in sort-key order.

The owner approved this rule on 2026-12-02 (D1). Multiple documents can name the same identifier,
and their related links remain available. This removes cross-scope identifier ownership. It amends
D-164's prohibition on `Query`. Changing the table key replaces the table; existing source state can
prevent unchanged documents from refilling it, so an existing deployment needs a reviewed rebuild.
