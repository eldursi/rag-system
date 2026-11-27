# 21 - Retrieval accuracy: keep or remove the reranker, on evidence

Status: ready-for-agent
Blocked by: 13
Plan row: R14
Spec: ../spec.md

## What to build
Hybrid search is the default since D-180. It won the dev A/B over 25 golden cases. 2 levers are left:

- **Reranking.** It is built and off. It runs only on the Converse path when context `rerankerModelArn`
  is set (Bedrock Rerank in eu-central-1; eu-west-1 has none). Measure it on the owner's golden set:
  Converse plus hybrid, with and without the reranker.
- **Query decomposition.** It exists only on the `RetrieveAndGenerate` rollback path (`queryDecomposition`,
  off). The default path cannot use it. Decide to keep it on the rollback path or remove it.

Record the cost per question and the p95 latency for each run. Record the decision in an ADR amendment
to ADR-0017.

## Done when
- [ ] Golden-set results for Converse plus hybrid, with and without the reranker, with cost and p95 latency.
- [ ] A lever that does not beat the baseline stays off or is removed.
- [ ] Reranker calls stay in the EU (`infra/model-residency.ts` passes for the reranker ARN).
- [ ] ADR amendment recorded.
- [ ] Green checkpoint: `pnpm run check`, both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Query behaviour (generation adapter tests) and quality (`eval/score.py`, `scripts/retrieval-ab.ts`).

## Comments
- 2026-11-27: rewritten after D-180. The old text treated the Converse path and hybrid search as future work.
