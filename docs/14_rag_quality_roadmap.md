# RAG quality roadmap

A prioritized, research-backed list of retrieval/answer-quality improvements for **this** system - a
customer-managed classic `VECTOR` Knowledge Base on **S3 Vectors** (Titan V2, hybrid `QueryVectors` +
`Converse` by default, `RetrieveAndGenerate` as the rollback, `eu.` Claude), eu-west-1. Highest ROI first. Each notes effort and whether it
stays inside the **managed-KB / S3 Vectors** constraints (ADR-0017). This is a roadmap, not a
commitment; items graduate to tickets in `.scratch/` when picked up.

Because ours is a *customer-managed* KB (not the fully-managed one), **native query
reformulation/decomposition is available to us.** Hybrid search is built since D-180: S3 Vectors added
full-text search on 16 Nov 2026. One lever stays blocked: an **in-region reranker** (not in eu-west-1). Hierarchical (parent-child)
chunking is not a lever: AWS advises against it on an S3 vector bucket
([How content chunking works](https://docs.aws.amazon.com/bedrock/latest/userguide/kb-chunking.html)).
Chunking is `SEMANTIC` (ADR-0021).

## Built - the measurement behind it

### R1. Answerability judge (built)
A **top-1 retrieval-score gate cannot decide answerability** on this corpus. In-corpus and
out-of-corpus scores overlap (in-corpus 0.588-0.882, out-of-corpus 0.516-0.631; "Q3 revenue" = 0.631,
above a real in-corpus query at 0.588). So no floor separates them without false refusals. The system
uses a narrow **answerability judge** instead (`AnswerabilityPort` → `BedrockAnswerability`, a one-word
ANSWERED/NO_ANSWER Converse call, ADR-0008 amendment). `AnswerPolicy` refuses only on an explicit
non-answer, after grounding passes. It fails open on a judge outage; env `ANSWERABILITY_CHECK=off`
turns it off. Ticket 42 decides on the golden set whether the judge earns its cost.

### Hybrid search (built, default ON, D-180)
S3 Vectors fuses a BM25 keyword ranking with the vector ranking (RRF) in 1 `QueryVectors` call. The
Knowledge Base still has no `HYBRID` search type on S3 Vectors, so `src/adapters/s3vectors/hybrid-retrieval.ts`
calls the index itself, on the Converse path. Measured in dev over 25 golden cases (`scripts/retrieval-ab.ts`):
recall@12 equal in every category; exact-identifier recall@1 4 to 5, recall@5 7 to 8. The rollback is
context `retrievalMode=semantic` (Converse) or `generationPath=retrieve-and-generate` (D-180, ADR-0017
amendment 2026-11-26).

## Open levers - small effort, S3-Vectors-compatible

### R2. Native query decomposition  ·  effort S  ·  built, default OFF
`RetrieveAndGenerate` `orchestrationConfiguration` supports `QUERY_DECOMPOSITION` - it rewrites/splits
multi-part questions and retrieves per sub-query. Env `QUERY_DECOMPOSITION=on` turns it on. Ticket 21
measures it on the golden set. *Skip HyDE / aggressive expansion:* limited benefit and can hurt on
precise identifier/numeric queries - the exact-identifier lookup (shown as `related` links, D-53)
already covers those (arxiv 2504.08231). Decomposition is `RetrieveAndGenerate`-only (not plain `Retrieve`),
so it does not run on the default Converse path (D-180).

### R3. Wide retrieve + rerank or reordering  ·  effort S
Raise `numberOfResults` (env-configurable already) from 12 toward **20-40** to fix recall. Then either
rerank or, without a reranker, **place highest-scoring chunks at the top AND bottom** of the prompt
context to counter "lost in the middle", and cap what is passed to the LLM. The Converse path (D-100,
the default since D-180) can already rerank in eu-central-1, inside the EU, when `rerankerModelArn` is
set. Ticket 21 decides whether to set it. Watch input-token cost/latency (R9).

## Medium effort

### R5. Evaluation (golden set as CI gate)  ·  effort M · prerequisite for calibrating R1
The harness in `eval/` runs every case through `/query` (D-83). Make it measure the right things,
split so regressions are attributable: **retrieval** (Context Precision + **Context Recall**,
Recall@k/MRR/NDCG where gold chunks exist), **generation** (Faithfulness + Answer Relevancy,
LLM-as-judge), and **abstention** (refusal precision/recall on out-of-corpus questions - the
instrument for R1). The managed
[Bedrock RAG Evaluation](https://aws.amazon.com/about-aws/whats-new/2025/03/amazon-bedrock-rag-evaluation-generally-available/)
LLM-judge is an alternative to a hand-rolled judge. Wire the golden set as the CI regression gate
(ADR-0002, ticket 13). Keep a human-reviewed golden subset (LLM-judge faithfulness is imperfect).

### R6. Graded post-generation self-check  ·  effort M
A cheap Haiku LLM-as-judge over (query, context, draft answer) → supported / partial / unsupported →
route unsupported to the canonical refusal. It extends R1's one-word judge. Overlaps with R5's
generation metrics.

## Lower / ongoing
- **R7. Metadata-filter hardening (S):** S3 Vectors KBs support only `equals/greaterThan/lessThan/in/notIn`
  (no `startsWith`/`stringContains`). Our `deprecated!=true` + `modified_at` filters are within that set.
  Optionally test Bedrock *implicit* metadata filtering (adds an inference hop).
- **R8. Multi-turn query rewriting (S, built, D-180):** on the default Converse path a follow-up is
  rewritten into a standalone question for retrieval (1 `Converse` call, the last 3 turns from
  `ConversationTable`). On the rollback, Bedrock rewrites it inside the `RetrieveAndGenerate` session (D-120).
  Open: measure follow-up answers on the golden set.
- **R9. Cost/latency:** each added stage multiplies model calls (decomposition + wide-retrieve + judge can
  be 3-5 calls). Use **Haiku** for judge/decomposition hops; cap chunks passed after wide retrieve.

## Blocked in eu-west-1 - deferred
- **In-region reranker** - not in eu-west-1. The EU-only rule (AGENTS.md rule 1) allows eu-central-1,
  which the Converse path uses when `rerankerModelArn` is set (R3).
- Hybrid search left this list on 2026-11-26 (D-180). The Knowledge Base `overrideSearchType: HYBRID`
  is still not supported on S3 Vectors, so our code calls `QueryVectors` itself.

## Bottom line
**R2 + R3** are small-effort and S3-Vectors-compatible; ticket 21 measures both. **R5** (eval) is the
calibration backbone R1 depends on and the instrument the launch gate needs. Hybrid search is built and on
by default (D-180).
