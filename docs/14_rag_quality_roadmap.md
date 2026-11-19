# RAG quality roadmap

A prioritized, research-backed list of retrieval/answer-quality improvements for **this** system - a
customer-managed classic `VECTOR` Knowledge Base on **S3 Vectors** (Titan V2, `Retrieve` /
`RetrieveAndGenerate`, `eu.` Claude), eu-west-1. Highest ROI first. Each notes effort and whether it
stays inside the **managed-KB / S3 Vectors** constraints (ADR-0017). This is a roadmap, not a
commitment; items graduate to tickets in `.scratch/` when picked up.

Because ours is a *customer-managed* KB (not the fully-managed one), **native query
reformulation/decomposition is available to us.** Two levers are blocked outright: **hybrid search**
(the S3 Vectors store) and an **in-region reranker** (not in eu-west-1). Hierarchical (parent-child)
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

## Open levers - small effort, S3-Vectors-compatible

### R2. Native query decomposition  ·  effort S  ·  built, default OFF
`RetrieveAndGenerate` `orchestrationConfiguration` supports `QUERY_DECOMPOSITION` - it rewrites/splits
multi-part questions and retrieves per sub-query. Env `QUERY_DECOMPOSITION=on` turns it on. Ticket 21
measures it on the golden set. *Skip HyDE / aggressive expansion:* limited benefit and can hurt on
precise identifier/numeric queries - the exact-identifier lookup (shown as `related` links, D-53)
already covers those (arxiv 2504.08231). Decomposition is `RetrieveAndGenerate`-only (not plain `Retrieve`).

### R3. Wide retrieve + rerank or reordering  ·  effort S
Raise `numberOfResults` (env-configurable already) from 12 toward **20-40** to fix recall. Then either
rerank or, without a reranker, **place highest-scoring chunks at the top AND bottom** of the prompt
context to counter "lost in the middle", and cap what is passed to the LLM. The Converse experiment
(D-100) can already rerank in eu-central-1, inside the EU. Ticket 21 decides whether it stays. Watch
input-token cost/latency (R9).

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
- **R8. Multi-turn query rewriting (S):** follow-ups continue a Bedrock `RetrieveAndGenerate` session,
  and Bedrock rewrites the follow-up inside the same call (D-120). Add our own rewrite step only if
  the evaluation shows weak follow-up answers or too many follow-up refusals.
- **R9. Cost/latency:** each added stage multiplies model calls (decomposition + wide-retrieve + judge can
  be 3-5 calls). Use **Haiku** for judge/decomposition hops; cap chunks passed after wide retrieve.

## Blocked by S3 Vectors (would reverse ADR-0017) - deferred
- **Hybrid search (BM25 + semantic, RRF)** - the single biggest lever we forgo. **Blocked by the S3
  Vectors store, not the KB**; unlocking it means moving the vector store to **OpenSearch Serverless or
  Aurora pgvector**, reversing ADR-0017's cost decision. Try R2-R3 first; revisit only if the eval set
  shows a keyword/identifier recall gap reformulation can't close. (Setting `overrideSearchType: HYBRID`
  on an unsupported store **silently falls back to semantic** - no error, no gain.)
- **In-region reranker** - not in eu-west-1. The EU-only rule (AGENTS.md rule 1) allows eu-central-1,
  which the Converse experiment uses (R3).

## Bottom line
**R2 + R3** are small-effort and S3-Vectors-compatible; ticket 21 measures both. **R5** (eval) is the
calibration backbone R1 depends on and the instrument the launch gate needs. Hybrid search is the only
high-value technique locked behind S3 Vectors - defer unless the eval proves a keyword-recall gap.
