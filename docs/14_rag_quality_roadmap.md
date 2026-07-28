# RAG quality roadmap

A prioritized, research-backed list of retrieval/answer-quality improvements for **this** system - a
customer-managed classic `VECTOR` Knowledge Base on **S3 Vectors** (Titan V2, `Retrieve` /
`RetrieveAndGenerate`, `eu.` Claude), eu-west-1. Highest ROI first. Each notes effort and whether it
stays inside the **managed-KB / S3 Vectors** constraints (ADR-0017). This is a roadmap, not a
commitment; items graduate to `docs/plans/` when picked up.

> **Key scoping correction (2026, from a best-practices review):** because ours is a *customer-managed*
> KB (not the fully-managed one), **native query reformulation/decomposition and hierarchical
> (parent-child) chunking ARE available to us.** Only **two** levers are genuinely blocked: **hybrid
> search** (blocked by the S3 Vectors store) and the **managed reranker** (not in eu-west-1). Earlier
> docs over-stated the constraints - see the flags below.

## Top 3 - small effort, fully S3-Vectors-compatible, close the known gaps

### R1. Deterministic pre-generation retrieval-score gate + canonical refusal sentinel  ·  effort S
**Directly fixes the measured non-deterministic-refusal gap** (`docs/PROJECT-PLAN.md` Epic E finding:
out-of-corpus questions sometimes ship a grounded "I couldn't find it" as `refused:false`). Root cause:
our only gate is a *post-generation* grounding check (0.7) - it can't catch a faithful "not found"
sentence. Fix, three deterministic layers:
- **(a)** Read the top-1 similarity score from `Retrieve`; below a **calibrated floor**, short-circuit
  to the canonical refusal **before the LLM runs** (also a cost win - skips generation on out-of-corpus).
- **(b)** Instruct generation to emit an exact **sentinel** (e.g. `NO_ANSWER`) when unsupported;
  post-process sentinel → the one fixed refusal message. Collapses hard-refuse vs. soft-miss into one branch.
- **(c)** Keep the 0.7 grounding check as the third layer for fabrication on answered queries.
Calibrate all three thresholds together on the eval set (R5) - not a guessed 0.7. Touches
`AnswerPolicy`/`Router` + the retrieval adapter; **needs an ADR-0008 amendment** (adds a pre-gen gate to
the refusal contract). *Evidence: multi-stage retrieval-failure detection > relying on generation
confidence (arxiv 2509.01476).*

### R2. Turn on native query reformulation / decomposition  ·  effort S
`RetrieveAndGenerate` `orchestrationConfiguration` supports `QUERY_DECOMPOSITION` - rewrites/splits
multi-part questions and retrieves per sub-query. **Our best partial substitute for the missing managed
multi-hop.** Config flag, no infra. *Skip HyDE / aggressive expansion:* limited benefit and can hurt on
precise identifier/numeric queries - our exact tier already covers those (arxiv 2504.08231). Decomposition
is `RetrieveAndGenerate`-only (not plain `Retrieve`).

### R3. Wide retrieve + prompt-side reordering (the reranker replacement)  ·  effort S
Raise `numberOfResults` (env-configurable already) from 12 toward **20-40** to fix recall, then, since we
can't rerank, **place highest-scoring chunks at the top AND bottom** of the prompt context to counter
"lost in the middle", and cap what's actually passed to the LLM. Watch input-token cost/latency (R9).
**Also consider an application-side rerank pass** (a cheap Haiku LLM rerank of the wide-retrieve set, or
Cohere Rerank via a cross-region call - weigh against the eu-west-1 residency invariant) as the in-store
substitute for the missing managed reranker (`docs/16` gap #1).

## Medium effort

### R4. Hierarchical (parent-child) chunking  ·  effort M · re-sync required
Index small child chunks for precise matching, return larger parents for generation context - "the most
widely adopted production pattern in 2025-2026" (firecrawl benchmark). Our fixed-512/20% is a *reasonable*
baseline (recursive/fixed often beats semantic), so this is an upgrade, not a fix. **Caveats:** chunking is
**frozen once a data source is created** → delete+recreate the data source + full re-sync (do it **before
cutover**); parent-child multiplies vectors → mind the **1 KB / 35-key** S3 Vectors metadata cap; prove it
on the eval set first (win is corpus-dependent).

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
- **R9. Cost/latency:** each added stage multiplies model calls (decomposition + wide-retrieve + judge can
  be 3-5 calls). Use **Haiku (latency-optimized)** for judge/decomposition hops, reserve Sonnet for final
  generation; cap chunks passed after wide retrieve; R1's pre-gen gate is itself a cost win.

## Genuinely blocked by S3 Vectors (would reverse ADR-0017) - flagged, deferred
- **Hybrid search (BM25 + semantic, RRF)** - the single biggest lever we forgo. **Blocked by the S3
  Vectors store, not the KB**; unlocking it means moving the vector store to **OpenSearch Serverless or
  Aurora pgvector**, reversing ADR-0017's cost decision. Try R1-R4 first; revisit only if the eval set
  shows a keyword/identifier recall gap reformulation can't close. (Setting `overrideSearchType: HYBRID`
  on an unsupported store **silently falls back to semantic** - no error, no gain.)
- **Managed reranker** - not in eu-west-1; a cross-region call would violate the eu-west-1-only invariant
  (#1) + residency posture. R3 (wide retrieve + reordering) is the sanctioned substitute.

## Bottom line
**R1 + R2 + R3** are all small-effort, S3-Vectors-compatible, and together close the refusal gap and
recover most of the no-reranker loss. **R5** (eval) is the calibration backbone R1 depends on and the
instrument the cutover/launch gates already need. Hybrid search is the only high-value technique locked
behind S3 Vectors - defer unless the eval proves a keyword-recall gap.
