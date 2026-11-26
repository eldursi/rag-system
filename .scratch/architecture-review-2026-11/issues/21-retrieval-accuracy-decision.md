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
Managed Knowledge Base and S3 Vectors native hybrid search are out of scope: the first is closed because we keep our own vector store, not by cost (D-148, D-149), the second is not reachable through a Knowledge Base.

## Comments
