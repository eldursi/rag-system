# 21 — Retrieval accuracy: query rewriting and reranking on evidence

Status: ready-for-agent
Blocked by: 13
Plan row: R14
Spec: ../spec.md

## What to build
Stay on Knowledge Base + S3 Vectors (owner decision: cost). Measure two levers on the golden set and keep only what wins: (a) query decomposition, already built and off (`QUERY_DECOMPOSITION=on`); (b) reranking: on the Converse path (ticket 16), retrieve a wider top-k, rerank with the Bedrock Rerank API in eu-central-1 (Frankfurt; no reranker in eu-west-1; whether RetrieveAndGenerate's `rerankingConfiguration` accepts an eu-central-1 reranker ARN is undocumented: test it once in dev, and use the Converse path only if it does not), keep the best k. Record cost per question and latency for each. Record the decision as an ADR amending ADR-0017.

## Done when
- [ ] Golden-set results recorded for baseline, (a) and (b), with cost and p95 latency.
- [ ] A lever that does not beat the baseline is switched off or removed.
- [ ] Reranker calls stay in the EU (destination check, ticket 01).
- [ ] ADR recorded.
- [ ] Green checkpoint: `pnpm run check`, both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Query behaviour (RetrievalPort adapter tests) + quality.

## Notes
Managed Knowledge Base and S3 Vectors native hybrid search are out of scope: the first is ruled out by cost, the second is not reachable through a Knowledge Base.

## Comments
- 2026-11-18 (consistency lint row 1.15): `Blocked by: 12, 13, 16` changed to `Blocked by: 13`. Tickets 12 and 16 are done. Live: 13. Alternatives: keep the line as a record (rejected: AGENTS.md says a ticket is picked when its `Blocked by` tickets are done, so a stale line hides or misstates work), or change Status (rejected: the build state did not change).
