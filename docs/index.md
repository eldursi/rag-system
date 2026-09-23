# RAG System

**An internal, org-wide, high-accuracy RAG assistant over your GitLab, Confluence, and Jira docs - built on Amazon Bedrock Knowledge Bases and running entirely in AWS `eu-west-1`.**

Ask a question in plain English; get a grounded answer with citations back to the source document, or a graceful refusal when the corpus can't support an answer. No hallucinated answers, no per-user auth to manage for the MVP, one org-wide cost cap.

<div class="rag-status-callout" role="note" aria-label="What you can do right now">
  <div class="rag-status-item">
    <strong>🔎 Ask the docs</strong>
    <span>A chat UI that queries the live <code>/query</code> API and renders answers, citations, and freshness.</span>
  </div>
  <div class="rag-status-item">
    <strong>🧩 Drop-in or Backstage</strong>
    <span>The same chat component ships as a standalone app, and as a Backstage plugin packaged for install but not yet proven in a real Backstage host.</span>
  </div>
  <div class="rag-status-item">
    <strong>🚩 Report a problem</strong>
    <span>Every answer carries a trace ID and a 👍 / 👎 "report a problem" control that records feedback.</span>
  </div>
  <div class="rag-status-item">
    <strong>💸 Cost-capped</strong>
    <span>Org-wide query cap, kill switch, and Budgets alarm - no runaway spend.</span>
  </div>
</div>

## Start here

| I want to… | Go to |
|---|---|
| **Deploy this on a fresh AWS account** | [Deploy guide](DEPLOY.md) → [Secrets & tokens](17_secrets_and_tokens.md) |
| **Understand the architecture** | [Core architecture](01_architecture.md) · [AWS architecture diagram](aws-architecture.html) |
| **See how it maps to AWS best practices** | [AWS architecture review](16_aws_architecture_review.md) |
| **Learn the domain language** | [Glossary](CONTEXT.md) |
| **Know why each decision was made** | [Decision log](decision-log.md) · [ADRs](adr/0017-owner-selects-s3-vectors-two-stack-target.md) |
| **Check what's built vs. still open** | [Production readiness](15_production_readiness.md) · [status tables below](#live-today-vs-target-architecture) |

## Live (dev) endpoints

These are the current dev deployments in `eu-west-1`. Replace them with your own after a fresh-account deploy.

| Surface | URL | Stack |
|---|---|---|
| Docs site (this site) | <https://dmrk48kaxes01.cloudfront.net/> | `RagDocsStack` |
| Chat app | <https://d2d74m9yuabw9c.cloudfront.net/> | `RagWebStack` |
| `/query` API (IP-allowlisted) | `https://zciuki7m21.execute-api.eu-west-1.amazonaws.com/prod/` | `RagRetrievalStack` |

## How it works, in one picture

```
  GitLab / Confluence / Jira
            │  (Python ingestion: SHA-gated, .md-only for GitLab,
            │   custom Confluence→S3 export, BDA attachment extract)
            ▼
   ┌──────────────────────┐        RagIngestionStack
   │  Corpus S3 (evidence)│  ───►  • Titan V2 embeddings
   │  + metadata sidecars │        • S3 Vectors Knowledge Base
   │  + exact-lookup table│        • Standard Step Functions sync
   └──────────────────────┘
            │  exported KB / table IDs (one-way dependency)
            ▼
   ┌──────────────────────┐        RagRetrievalStack
   │  API Gateway REST     │  ───►  • Query Lambda (ports/adapters)
   │  /query  /feedback    │        • RetrieveAndGenerate + eu. Claude
   │  IP allowlist         │        • AnswerPolicy grounding + refusal
   └──────────────────────┘        • Cost guard · audit · trace IDs
            │
            ▼
   Chat UI (standalone app + Backstage plugin) → grounded answer + citations
```

See the [AWS architecture diagram](aws-architecture.html) for the full icon-level view and [core architecture](01_architecture.md) for the ports/adapters detail.

## Status at a glance

The system runs on a **ports/adapters** core (no AWS SDK in the domain), IaC in **AWS CDK (TypeScript)**, and ingestion in **Python**. Two things are live and one architecture is chosen:

- ✅ **Legacy `RagStack`** (Managed Bedrock KB) - deployed and serving.
- ✅ **S3 Vectors engine** (`RagIngestionStack` + `RagRetrievalStack`, ADR-0017) - built and **deployed to dev**; the chat app and docs site above run against it.
- ⏳ **Cutover** - the legacy Managed KB stays until a ~30-question side-by-side spot check passes, then it's deleted.

---

## Live today vs target architecture

*"Live today" = deployed and serving. "Target" = the chosen architecture (ADR-0017), now deployed to dev; the open gates for the architecture switch are the cutover spot check and the parked eval harness. The destination-account experimental trial is a separate workstream with its own open slices - see the [project board](PROJECT-PLAN.md).*

| Area | Live today (deployed proof) | Target architecture (ADR-0017) |
|---|---|---|
| CDK shape | One `RagStack`. | Separate `RagIngestionStack` and `RagRetrievalStack`. |
| Sources | GitLab export to S3; Jira live adapter. | GitLab (`.md`-only, SHA-gated) + custom Confluence→S3 export for diagram-heavy spaces + BDA attachment extraction. Jira stays live for changing tickets. |
| Processing | Seed corpus + S3 KB ingestion prove the path. | Text-first normalization, metadata sidecars, exact index, then Bedrock Data Automation for multimodal content. |
| Retrieval | Managed Bedrock KB + exact lookup + agentic retrieval. | Classic `VECTOR` KB on **S3 Vectors**, Titan V2, `RetrieveAndGenerate` + `eu.` Claude. |
| Serving | API Gateway REST, Query Lambda, cost guard, audit, IP allowlist. | Same controlled boundary + response v2 (lane, latency, trace ID), refusal, freshness, feedback. |

Use this status model while reading the rest of the docs:

| Status | Meaning |
|---|---|
| **Live / deployed** | Exists and serving in AWS today. |
| **Built, not yet cut over** | Coded, tested, deployed to dev; awaiting the cutover spot check. |
| **Still verify** | Must be proven in *your* target account before launch: Confluence behavior, S3 Vectors limits, Bedrock Data Automation quality, pricing (first bill), real-query quality. |
| **Historic / superseded** | Older pre-gate plans and earlier drafts - context only. Current docs and ADRs win. |
| **Excluded** | Deliberately out of scope. OpenSearch and other high standing-cost search platforms are excluded on cost. |

## The one hinge decision

The architecture question was decided by **owner choice, not a measured bake-off** (ADR-0017): the **S3 Vectors engine** in the two-stack split is the production target. The legacy Managed KB keeps serving until the cutover spot check passes, then its constructs - including the custom-resource Lambda - are deleted. Accepted trade-offs are recorded in [ADR-0017](adr/0017-owner-selects-s3-vectors-two-stack-target.md): semantic-only retrieval, no `eu-west-1` reranker, no managed agentic multi-hop, and the S3 Vectors metadata cap.

## Main links

- [Documentation index](00_README.md) - the full map, with verified facts
- [Core architecture](01_architecture.md) · [Diagrams & data flows](02_architecture_diagrams.md) · [AWS architecture diagram](aws-architecture.html)
- [Deploy guide](DEPLOY.md) · [Secrets & tokens (fresh account)](17_secrets_and_tokens.md) · [Operations runbook](RUNBOOK.md)
- [Build plan](03_build_plan.md) · [Implementation tickets](08_tickets.md) · [Glossary](CONTEXT.md)
- [Decision log](decision-log.md) · [ADRs](adr/0017-owner-selects-s3-vectors-two-stack-target.md)

*The Markdown documentation is the source of truth for architecture. The [visual architecture review](architecture-review-2026-07-12/index.html) is a point-in-time static report.*
