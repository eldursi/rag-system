# RAG quality roadmap

A prioritized, research-backed list of retrieval/answer-quality improvements for **this** system - a
customer-managed classic `VECTOR` Knowledge Base on **S3 Vectors** (Titan V2, `Retrieve` /
`RetrieveAndGenerate`, `eu.` Claude), eu-west-1. Highest ROI first. Each notes effort and whether it
stays inside the **managed-KB / S3 Vectors** constraints (ADR-0017). This is a roadmap, not a
commitment; items graduate to `docs/plans/` when picked up.

> **Key scoping correction (2026, from a best-practices review):** because ours is a *customer-managed*
> KB (not the fully-managed one), **native query reformulation/decomposition is available to us.**
> Two levers are blocked outright: **hybrid search** (the S3 Vectors store) and the **managed
> reranker** (not in eu-west-1). Earlier docs over-stated the constraints - see the flags below.
>
> **Amended 2026-09-24.** This paragraph also listed **hierarchical (parent-child) chunking** as
> available, which contradicts R4 below - struck the same day because AWS states it *"is not
> recommended when using S3 vector bucket as your vector store"*. Both readings are literally true
> and that is exactly the problem: it is **technically available and explicitly advised against**,
> so listing it as an unlocked lever invited someone to pick it up. Availability is not the test;
> whether AWS recommends it on the store we actually use is.

## Top 3 - small effort, fully S3-Vectors-compatible, close the known gaps

### R1. Deterministic refusal via an answerability judge  ·  effort S  ·  ✅ DONE (2026-07-28)
**Fixed the measured non-deterministic-refusal gap.** Root cause: the only gate was a *post-generation*
grounding check - it can't catch a *faithful* "I couldn't find it", which passed grounding and shipped
as `refused:false`. **Calibration finding (measured live):** a **top-1 retrieval-score gate cannot fix
this** - in/out scores overlap (in-corpus 0.588-0.882, out-of-corpus 0.516-0.631; "Q3 revenue" = 0.631,
above a real in-corpus query at 0.588), so no floor separates them without false-refusing good queries.
**What shipped instead:** a narrow **answerability judge** (`AnswerabilityPort` → `BedrockAnswerability`,
a one-word ANSWERED/NO_ANSWER Converse call). `AnswerPolicy`, after grounding passes, refuses only on an
explicit non-answer; fails open on a judge outage; defaults toward ANSWERED (never over-refuses);
env-toggle `ANSWERABILITY_CHECK=off`. **Live-verified:** revenue refuses 3/3, in-corpus still answers,
`eval:live` 9/9 = 100% incl. refusal 2/2 across runs (was non-deterministic). ADR-0008 amended.
*Still open:* calibrate the grounding threshold + judge together on the real golden set (R5). *Evidence:
multi-stage retrieval-failure detection > relying on generation
confidence (arxiv 2509.01476).*

### R2. Native query decomposition  ·  effort S  ·  ✅ WIRED (default OFF, 2026-07-29)
`RetrieveAndGenerate` `orchestrationConfiguration` supports `QUERY_DECOMPOSITION` - rewrites/splits
multi-part questions and retrieves per sub-query. **Our best partial substitute for the missing managed
multi-hop.** Config flag, no infra. *Skip HyDE / aggressive expansion:* limited benefit and can hurt on
precise identifier/numeric queries - the exact-identifier lookup (shown as `related` links, D-53) already covers those (arxiv 2504.08231). Decomposition
is `RetrieveAndGenerate`-only (not plain `Retrieve`).

### R3. Wide retrieve + prompt-side reordering (the reranker replacement)  ·  effort S
Raise `numberOfResults` (env-configurable already) from 12 toward **20-40** to fix recall, then, since we
can't rerank, **place highest-scoring chunks at the top AND bottom** of the prompt context to counter
"lost in the middle", and cap what's actually passed to the LLM. Watch input-token cost/latency (R9).
**Also consider an application-side rerank pass** (a cheap Haiku LLM rerank of the wide-retrieve set, or
Cohere Rerank via a cross-region call - weigh against the eu-west-1 residency invariant) as the in-store
substitute for the missing managed reranker (`docs/16` gap #1).

## Medium effort

### ~~R4. Hierarchical (parent-child) chunking~~  ·  **STRUCK 2026-09-24** · AWS advises against it on this vector store
~~Index small child chunks for precise matching, return larger parents for generation context.~~

**Struck, not deferred.** Two AWS pages, both quoted verbatim and re-verified 2026-09-24:

- [How content chunking works](https://docs.aws.amazon.com/bedrock/latest/userguide/kb-chunking.html):
  *"Hierarchical chunking is not recommended when using S3 vector bucket as your vector store. When
  using high number of tokens for chunking (over 8000 tokens combined), you may run into metadata
  size limitations."*
- [Vector store prerequisites](https://docs.aws.amazon.com/bedrock/latest/userguide/knowledge-base-setup.html):
  *"When using very high token counts with hierarchical chunking in Amazon Bedrock Knowledge Bases,
  you can exceed the maximum metadata size limits as parent-child chunk relationships and
  hierarchical context are stored as non-filterable metadata in Amazon S3 Vectors."* The Bedrock-KB cap counts filterable
**and** non-filterable metadata together at **1 KB total / 35 keys per vector**, so "chunk text is
non-filterable, therefore free" does not hold.

This entry previously argued the opposite, on the strength of D-25's metadata figures. Those figures
cited the raw S3 Vectors *service* limits rather than the tighter limits that apply *via* Bedrock
Knowledge Bases; see the **D-25 amendment (2026-09-24)**. Fixed 512/20% stays.

**Reverses if:** AWS withdraws the "not recommended" guidance for S3 vector buckets, or raises the
Bedrock-KB per-vector metadata cap.

### R5. Evaluation (Bedrock RAG Evaluation + golden set as CI gate)  ·  effort M · prerequisite for calibrating R1
**Prefer the managed [Bedrock RAG Evaluation](https://aws.amazon.com/about-aws/whats-new/2025/03/amazon-bedrock-rag-evaluation-generally-available/)
(GA) LLM-judge** over hand-rolling RAGAS - it's purpose-built for this KB and AWS flags "eval not wired
in" as our clearest missing free capability (`docs/16`). Either way, make `eval/` measure the right
things, split so regressions are attributable: **retrieval** (Context
Precision + **Context Recall**, Recall@k/MRR/NDCG where gold chunks exist), **generation** (Faithfulness +
Answer Relevancy, LLM-as-judge), and **abstention** (refusal precision/recall on out-of-corpus - the
instrument for R1's thresholds and the cutover spot check). Wire the golden set as the harvested CI
regression gate (ADR-0002). Keep a human-reviewed golden subset (LLM-judge faithfulness is imperfect).

### R6. Post-generation answerability self-check  ·  effort M
A cheap Haiku LLM-as-judge over (query, context, draft answer) → supported / partial / unsupported →
route unsupported to the canonical refusal. Complements R1 as the "multi-stage validation" the literature
recommends. Overlaps with R5's generation metrics.

## Lower / ongoing
- **R7. Metadata-filter hardening (S):** S3 Vectors KBs support only `equals/greaterThan/lessThan/in/notIn`
  (no `startsWith`/`stringContains`). Our `deprecated!=true` + `modified_at` filters are within that set -
  good. Optionally test Bedrock *implicit* metadata filtering (adds an inference hop).
- **R8. Multi-turn query rewriting (S):** condense a follow-up + history into a standalone query before
  retrieval (semantic-only retrieval degrades on "what about X?"). Overlaps R2; pairs with [[S1]].
  *Status 2026-11-19:* follow-ups are built another way: they continue a Bedrock `RetrieveAndGenerate`
  session, and Bedrock rewrites the follow-up inside the same call (D-120). Our own rewrite step stays
  the fallback if the evaluation shows weak follow-up answers or too many follow-up refusals.
- **R9. Cost/latency:** each added stage multiplies model calls (decomposition + wide-retrieve + judge can
  be 3-5 calls). Use **Haiku (latency-optimized)** for judge/decomposition hops, reserve Sonnet for final
  generation; cap chunks passed after wide retrieve; R1's pre-gen gate is itself a cost win.

## Genuinely blocked by S3 Vectors (would reverse ADR-0017) - flagged, deferred
- **Hybrid search (BM25 + semantic, RRF)** - the single biggest lever we forgo. **Blocked by the S3
  Vectors store, not the KB**; unlocking it means moving the vector store to **OpenSearch Serverless or
  Aurora pgvector**, reversing ADR-0017's cost decision. Try R1-R3 first (R4 is struck); revisit only if the eval set
  shows a keyword/identifier recall gap reformulation can't close. (Setting `overrideSearchType: HYBRID`
  on an unsupported store **silently falls back to semantic** - no error, no gain.)
- **Managed reranker** - not in eu-west-1; a cross-region call would violate the eu-west-1-only invariant
  (#1) + residency posture. R3 (wide retrieve + reordering) is the sanctioned substitute.

## Bottom line
**R1 + R2 + R3** are all small-effort, S3-Vectors-compatible, and together close the refusal gap and
recover most of the no-reranker loss. **R5** (eval) is the calibration backbone R1 depends on and the
instrument the cutover/launch gates already need. Hybrid search is the only high-value technique locked
behind S3 Vectors - defer unless the eval proves a keyword-recall gap.
