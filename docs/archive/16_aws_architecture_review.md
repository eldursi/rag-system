> **Archived 2026-11-18.** Historical record; it describes the system as it was on its date. Current facts: AGENTS.md, docs/decision-log.md, docs/system/.

# AWS RAG architecture review - do we follow best practice?

An honest assessment of this system against AWS's canonical RAG guidance (2025-2026). Short answer:
**strongly aligned on IaC, cost control, ingestion, grounding, generation, and least-privilege
structure; below best practice on exactly two things - retrieval accuracy (no rerank/hybrid) and
evaluation - which matter more here because the charter is *high-accuracy* RAG.** The S3 Vectors,
IP-allowlist, single-region, and no-streaming choices are all **AWS-sanctioned trade-offs** for an
internal, cost-capped MVP. Feeds `docs/15_production_readiness.md` and `docs/14_rag_quality_roadmap.md`.

> **Status boundary.** This is an architecture/trade-off review of the current CDK design;
> “aligned” means the design implements the control, not that it has been proven in a destination
> AWS account. Current implementation state and remaining operational proof are in
> `NEXT_AGENT_HANDOFF.md`.

## The canonical AWS reference shape
AWS's guidance ([Well-Architected **Generative AI Lens**](https://docs.aws.amazon.com/wellarchitected/latest/generative-ai-lens/generative-ai-lens.html),
[Bedrock **Knowledge Bases**](https://aws.amazon.com/bedrock/knowledge-bases/), the
[**Security Reference Architecture** Gen-AI RAG capability](https://docs.aws.amazon.com/prescriptive-guidance/latest/security-reference-architecture/gen-ai-rag.html),
[prescriptive-guidance RAG patterns](https://docs.aws.amazon.com/prescriptive-guidance/latest/patterns/deploy-rag-use-case-on-aws.html))
converges on: S3/connector source → managed KB (semantic or **hierarchical** chunking) → Titan V2
embeddings → **OpenSearch Serverless** vector store → **hybrid + reranked** retrieval → Guardrails-gated
generation on a **cross-region inference profile** → all in a **VPC with PrivateLink + KMS-CMK**,
**IAM-authenticated** access, **CloudTrail/CloudWatch + KB observability logs**, **Bedrock RAG
Evaluation** in the loop, **IaC-deployed**. Note: AWS itself positions
[**S3 Vectors** (GA Dec 2025)](https://aws.amazon.com/blogs/aws/amazon-s3-vectors-now-generally-available-with-increased-scale-and-performance/)
for "serverless / cost-optimized / internal knowledge base, low-QPS" - *exactly* our profile - not for
high-QPS consumer apps.

## Scorecard
✅ follows best practice · ⚠️ partial / justified gap · ❌ below best practice

| Dimension | | Gap vs AWS best practice |
|---|:--:|---|
| Embeddings (Titan V2) | ✅ | First-class KB embedding model - on-pattern. |
| Generation (`eu.` Claude via `RetrieveAndGenerate`) | ✅ | Cross-region inference profile - exactly the resilience pattern AWS recommends. |
| Grounding / Guardrails | ✅ | Contextual-grounding + graceful refusal matches SRA I/O-validation guidance. |
| Cost controls | ✅ | Daily query cap + Budgets → breaker → kill-switch implements the Lens cost-optimization guidance. |
| IaC (two-stack CDK) | ✅ | Squarely the prescriptive-guidance IaC-first pattern. |
| Least-privilege structure | ✅ | Ports/adapters + no-AWS-in-core + ingest/query stack split = SRA role-splitting. |
| Data ingestion / sync | ✅ | SHA-gated idempotent writes + tombstones + Standard SFN polling `StartIngestionJob` + BDA image extraction is on-pattern. |
| Vector store (S3 Vectors) | ⚠️ | AWS-sanctioned for this cost-first internal profile, but the situational pick (not the OpenSearch default); semantic-only is the real handicap. (Metadata cap, corrected per the D-25 amendment 2026-09-24: **1 KB total custom metadata / 35 keys per vector** via Bedrock Knowledge Bases - tighter, not more generous, than the raw S3 Vectors service limits.) |
| Chunking | ✅ | Fixed 512/20%. AWS recommends hierarchical for complex/domain docs *in general*, but states it **is not recommended when using an S3 vector bucket** - roadmap R4 is struck (2026-09-24). |
| Auth (IP allowlist) | ⚠️ | Below IAM/Cognito/SSO reference; justified MVP (ADR-0009), documented risk. |
| Data protection | ⚠️ | Encryption on, but **no KMS customer-managed keys** called out (SRA recommends CMK). |
| Observability | ✅ | App audit log + alarms + **KB ingestion observability logs now enabled** (2026-07-29): native CloudWatch Logs delivery from the KB + a `number_of_resources_failed > 0` metric-filter alarm to OpsAlerts (catches silent per-document embed failures). |
| Reliability / DR | ⚠️ | Single-region eu-west-1, no DR/failover; cross-region inference helps only the generation tier. |
| Network security | ❌ | **No VPC / PrivateLink** private path to Bedrock/KB; IP-allowlist on public API GW isn't equivalent. |
| **Retrieval quality** | ❌ | **No hybrid search, no reranker** - AWS's top-two accuracy levers; managed KBs get them by default. |
| **Evaluation** | ❌ | **Bedrock RAG Evaluation is GA** (managed LLM-judge) and not wired in; our eval is parked/uncalibrated. |

## Ranked gaps (with verdict: real deficiency vs justified trade-off)
1. **No reranker + no hybrid search - ❌ real deficiency, partly forced.** AWS's #1/#2 accuracy levers.
   The forcing constraint is genuine (no Bedrock reranker in eu-west-1; classic-VECTOR-on-S3-Vectors is
   semantic-only), but for a *high-accuracy* charter it's the highest-impact gap. **Mitigations that stay
   in-region/in-store:** roadmap **R3** (wide retrieve + prompt reordering), and an **application-side
   rerank pass** (an LLM rerank call, or Cohere Rerank via a cross-region call - weigh against the
   eu-west-1 residency invariant). Hybrid search itself needs OpenSearch/Aurora (leaves ADR-0017).
2. **Evaluation not wired - ❌ real deficiency, not justified.** [Bedrock RAG Evaluation is GA](https://aws.amazon.com/about-aws/whats-new/2025/03/amazon-bedrock-rag-evaluation-generally-available/)
   and purpose-built for this (LLM-judge over context relevance/coverage + faithfulness/correctness). The
   clearest "free AWS capability not turned on." **Action:** adopt it as (or alongside) roadmap **R5** -
   it may replace hand-rolling RAGAS, and it calibrates R1's thresholds.
3. **No VPC/PrivateLink - ❌→⚠️ deficiency, weakly justified.** For an internal-only corpus, keeping
   Bedrock/KB traffic off the public internet is standard SRA guidance and cheap. **New readiness item.**
4. **IP allowlist vs IAM/SSO - ⚠️ justified MVP (ADR-0009).** Below reference; real gap the moment
   per-user accountability/ACLs are needed. Already a documented accepted risk.
5. **S3 Vectors vs OpenSearch Serverless - ⚠️ justified.** AWS positions S3 Vectors for exactly this
   cost-first internal use; legitimate *provided retrieval accuracy is otherwise addressed* (gap #1).
6. **Single-region / no DR - ⚠️ justified MVP.** The Lens would flag the absent recovery story.
7. **No KMS CMK - ⚠️ minor, easy fix.** Adopt before any data-sensitivity increase.
8. **REST / no streaming - ⚠️ justified.** `RetrieveAndGenerateStream` exists but the API-GW-REST +
   IP-allowlist requirement (ADR-0009) precludes client streaming; UX cost only, not correctness.

## What this changes in our plan (folded into docs/14 + docs/15)
- **R5 (eval):** prefer **Bedrock RAG Evaluation (managed)** as the judge layer, not only hand-rolled RAGAS.
- **R3 (no-reranker):** add an **application-side rerank pass** as an explicit mitigation option.
- **New security/ops items** (readiness Phase 4): enable **KB observability logs**, adopt **KMS CMK**,
  add **VPC endpoints/PrivateLink** for Bedrock+KB. None require leaving S3 Vectors.
- Everything else AWS flags, we already accept via an ADR (S3 Vectors, IP allowlist, single-region, REST).

**Verdict:** on-pattern where it counts for an internal cost-capped RAG; the two must-fix items before a
*high-accuracy* launch are **reranking/retrieval-quality (R1+R3 + app-side rerank)** and **wiring in
evaluation (R5, ideally Bedrock RAG Evaluation)**.
