# RAG quality roadmap

This page lists ideas to improve retrieval and answer quality. The owner and the developer read it.
The system is a customer-managed classic `VECTOR` Knowledge Base on S3 Vectors (Titan V2), with a `QueryVectors` search and a `Converse` call to an `eu.` Claude profile, in eu-west-1.
The list starts with the highest return. Each item gives its effort and whether it fits the S3 Vectors limits (ADR-0017).
This is a roadmap, not a commitment. An item becomes a ticket when someone picks it up.

The answer path does not use Bedrock's native query decomposition, because the `RetrieveAndGenerate` path is not used (D-203).
Hybrid search is built, because S3 Vectors has full-text search. One lever stays blocked: an **in-region reranker** (not in eu-west-1). Hierarchical (parent-child)
chunking is not a lever: AWS advises against it on an S3 vector bucket
([How content chunking works](https://docs.aws.amazon.com/bedrock/latest/userguide/kb-chunking.html)).
Chunking is `SEMANTIC` (ADR-0021).

## Built - the measurement behind it

### R1. Non-answer check (built)
A **top-1 retrieval-score threshold cannot decide whether the docs hold the answer** on this corpus. In-corpus and
out-of-corpus scores overlap (in-corpus 0.588-0.882, out-of-corpus 0.516-0.631; "Q3 revenue" = 0.631,
above a real in-corpus Question at 0.588). No floor separates them without false refusals. The system
uses a narrow **Non-answer check** instead (`NonAnswerCheck` → `BedrockNonAnswerCheck`, a one-word
ANSWERED/NO_ANSWER Converse call, ADR-0008). `AnswerPolicy` refuses only on an explicit
non-answer, after grounding passes. When the check's model call fails, the answer continues unchecked; env `NON_ANSWER_CHECK=off`
turns it off. Ticket 42 decides on the Evaluation set whether the check earns its cost.

### Hybrid search (built)
S3 Vectors fuses a BM25 keyword ranking with the vector ranking (RRF) in 1 `QueryVectors` call. The
Knowledge Base has no `HYBRID` search type on S3 Vectors, so `src/implementations/s3vectors/hybrid-retrieval.ts`
calls the index itself. In a dev test over 25 Evaluation set cases,
recall@12 was equal in every category; exact-identifier recall@1 went from 4 to 5 and recall@5 from 7 to 8. Hybrid is the only
retriever (D-235). There is no `RetrieveAndGenerate` fallback (D-203).

## Open levers - small effort, S3-Vectors-compatible

### R2. Query decomposition  ·  effort M  ·  removed, not rebuilt
Bedrock's native `QUERY_DECOMPOSITION` exists only in `RetrieveAndGenerate`, which the system does not use (D-203).
It was never measured. A rebuilt version is 1 extra model call that splits the question; it is not an
agentic loop if it runs once. Skip HyDE (hypothetical document embeddings) and aggressive expansion: the benefit is limited and they can hurt on
precise identifier and numeric Questions, which the keyword part of hybrid search covers
(arxiv 2504.08231). The system has no exact-identifier lookup (ADR-0024).

### R3. Wide retrieve + rerank or reordering  ·  effort S
Raise `numberOfResults` (already configurable by env) from 12 toward **20-40** to fix recall. Then either
rerank or, without a reranker, **place highest-scoring chunks at the top AND bottom** of the prompt
context to counter "lost in the middle" (a model attends less to the middle of a long context), and cap what is passed to the LLM. The answer path can rerank in eu-central-1, inside the EU, when `rerankerModelArn` is
set. Ticket 21 decides whether to set it. Watch input-token cost and latency (R9).

## Medium effort

### R5. Evaluation (Evaluation set in CI)  ·  effort M · prerequisite for calibrating R1
The Evaluation in `eval/` runs every case through `/query`. The sample Evaluation set has 28 starter cases over the sample corpus. It must measure the right things,
split so each regression has a cause: **retrieval** (Context Precision + **Context Recall**,
Recall@k/MRR/NDCG where gold chunks exist), **generation** (Faithfulness + Answer Relevancy,
LLM-as-judge), and **abstention** (refusal precision/recall on out-of-corpus questions - the
instrument for R1). The managed
[Bedrock RAG Evaluation](https://aws.amazon.com/about-aws/whats-new/2025/03/amazon-bedrock-rag-evaluation-generally-available/)
LLM-judge is an alternative to a hand-rolled Eval judge. Run the Evaluation set in CI to catch regressions; it
blocks no release (D-213, ticket 88). Keep a human-reviewed subset, because LLM-judge faithfulness is imperfect.

### R6. Graded post-generation self-check  ·  effort M
A cheap Haiku LLM-as-judge over (Question, context, draft answer) → supported / partial / unsupported →
route unsupported to the canonical refusal. It extends R1's one-word Non-answer check. It overlaps with R5's
generation metrics.

## Lower / ongoing
- **R7. Metadata-filter hardening (S):** S3 Vectors KBs support only `equals/greaterThan/lessThan/in/notIn`
  (no `startsWith`/`stringContains`). The only filter is `deprecated != true` (`$ne`, `hybrid-retrieval.ts`); `modified_at` is read, not filtered.
  Option: test Bedrock *implicit* metadata filtering (it adds an inference hop).
- **R8. Multi-turn query rewriting (S, built):** a follow-up is
  rewritten into a standalone question for retrieval (1 `Converse` call, the last 6 turns from
  `ConversationTable`). It runs in dev (D-205). Open: measure follow-up answers on the Evaluation set.
- **R9. Cost/latency:** each added stage multiplies model calls (decomposition + wide-retrieve + check can
  be 3-5 calls). Use **Haiku** for check and decomposition hops; cap chunks passed after wide retrieve.

## Blocked in eu-west-1 - deferred
- **In-region reranker** - not in eu-west-1. The EU-only rule (AGENTS.md rule 1) allows eu-central-1,
  which the answer path uses when `rerankerModelArn` is set (R3).
- Hybrid search is built, so it is not blocked. The Knowledge Base `overrideSearchType: HYBRID`
  is not supported on S3 Vectors, so the code calls `QueryVectors` itself.

## Bottom line
**R2 + R3** are small-effort and S3-Vectors-compatible; ticket 21 measures both. **R5** (eval) is the
calibration backbone R1 depends on. Hybrid search is built and on
by default.
