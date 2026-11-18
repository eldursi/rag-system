# RAG System

**An internal, org-wide, high-accuracy RAG assistant over your GitLab and Confluence docs - built on Amazon Bedrock Knowledge Bases and running entirely in AWS `eu-west-1`.**

Ask a question in plain English; get a grounded answer with citations back to the source document, or a graceful refusal when the corpus can't support an answer. The intended route is Backstage: a chat widget plus a backend plugin that checks sign-in and forwards to the API. The API is public by default (`apiProtection: none`, ADR-0019); the optional `secret-header` mode accepts only the backend plugin's shared secret (ADR-0020). One org-wide cost cap; a twice-daily sync of changed GitLab Markdown and Confluence pages.

<div class="rag-status-callout" role="note" aria-label="What you can do right now">
  <div class="rag-status-item">
    <strong>🔎 Ask the docs</strong>
    <span>A chat UI that queries the live <code>/query</code> API and renders answers, citations, and freshness.</span>
  </div>
  <div class="rag-status-item">
    <strong>🧩 Drop-in or Backstage</strong>
    <span>The same chat component ships as a Backstage widget and page, with a Backstage backend plugin in front of the API. Both are packaged for install but not yet proven in a real Backstage host. A standalone app is a local dev harness.</span>
  </div>
  <div class="rag-status-item">
    <strong>🚩 Report a problem</strong>
    <span>Every answer carries a trace ID and a 👍 / 👎 "report a problem" control that records feedback.</span>
  </div>
  <div class="rag-status-item">
    <strong>💸 Cost-capped</strong>
    <span>Org-wide daily question cap, a monthly budget that trips a kill switch, and an alert-only daily budget - no runaway spend.</span>
  </div>
</div>

## Start here

| I want to… | Go to |
|---|---|
| **Deploy this on a fresh AWS account** | [Deploy to a new AWS account](deploy-to-a-new-aws-account.md) → [Secrets & tokens](17_secrets_and_tokens.md) |
| **See what the first dev deploy proved** | [Live proof 2026-11-18](live-proof-2026-11-18.md) |
| **Operate it: alarms and first actions** | [Operations runbook](RUNBOOK.md) · [Failure modes](system/failure-modes.md) |
| **Install it in Backstage** | `frontend/packages/backstage-plugin-rag/README.md` (in the repo, both plugins) |
| **Call the API by hand** | The Bruno collection, `bruno/README.md` (in the repo) |
| **Understand the architecture** | [Core architecture](01_architecture.md) · [AWS architecture diagram](aws-architecture.html) |
| **See how it maps to AWS best practices** | [AWS architecture review](archive/16_aws_architecture_review.md) |
| **Learn the domain language** | [Glossary](CONTEXT.md) |
| **Know why each decision was made** | [Decision log](decision-log.md) · [ADRs](adr/0017-owner-selects-s3-vectors-two-stack-target.md) |
| **Check what's built vs. still open** | [Production readiness](archive/15_production_readiness.md) · [status tables below](#live-today-vs-target-architecture) |

## Live (dev) endpoints

Dev URLs change on each recreate, so none is recorded here. Read them from the stack outputs: `QueryApiEndpoint` (public `/query`) on `RagRetrievalStack`, and the CloudFront URL on `RagDocsStack` (this site).

## How it works, in one picture

```
  GitLab / Confluence
            │  (Python ingestion: SHA-gated, .md-only for GitLab,
            │   custom Confluence→S3 export)
            ▼
   ┌──────────────────────┐        RagIngestionStack
   │  Corpus S3 (evidence)│  ───►  • embeddings (default Titan V2)
   │  + metadata sidecars │        • S3 Vectors Knowledge Base
   │  + exact-lookup table│        • Standard Step Functions sync
   └──────────────────────┘
            │  exported KB / table IDs (one-way dependency)
            ▼
   ┌──────────────────────┐        RagRetrievalStack
   │  API Gateway REST     │  ───►  • Query Lambda (ports/adapters)
   │  /query  /feedback    │        • RetrieveAndGenerate + eu. Claude
   │  public, or secret hdr│        • input-output guardrail in-call
                                   • AnswerPolicy grounding + refusal
   └──────────────────────┘        • Cost guard · audit · trace IDs
            │
            ▼
   Backstage widget → backend plugin → /query → grounded answer + citations
```

See the [AWS architecture diagram](aws-architecture.html) for the full icon-level view and [core architecture](01_architecture.md) for the ports/adapters detail.

## Status at a glance

The system runs on a **ports/adapters** core (no AWS SDK in the domain), IaC in **AWS CDK (TypeScript)**, and ingestion in **Python**. One engine is live in dev, and it is the chosen architecture:

- ✅ **S3 Vectors engine** (`RagIngestionStack` + `RagRetrievalStack`, ADR-0017) - built and **deployed to dev**. It was last redeployed on 2026-11-18 ([live proof](live-proof-2026-11-18.md)).
- ⏳ **Legacy `RagStack`** (Managed Bedrock KB) - still in `infra/app.ts`, but not deployed: it is built only with `--context legacyStack=true` (D-105). Ticket 25 deletes it after the cutover decision.
- ⏳ **Not yet proven live** - a real GitLab or Confluence sync (it needs a source token), the alert email (it needs a confirmed subscription), and tagged spend in Cost Explorer.

---

## Live today vs target architecture

*"Live today" = what runs in the dev account after the 2026-11-18 redeploy. "Target" = the chosen architecture (ADR-0017). The dev account now runs the target; the open gates are a real source sync, the golden set and its bars (ticket 13), and the cutover decision (ticket 25). The destination-account experimental trial is a separate workstream with its own open slices - see the [decision log](decision-log.md); the earlier board is [archived](archive/PROJECT-PLAN.md).*

| Area | Live today (dev account, 2026-11-18) | Target architecture (ADR-0017) |
|---|---|---|
| CDK shape | `RagIngestionStack` and `RagRetrievalStack`. The legacy `RagStack` is not deployed. | Separate `RagIngestionStack` and `RagRetrievalStack`. |
| Sources | The seed sample corpus only. The GitLab exporter runs, but with no token it fails with HTTP 401. | GitLab (`.md`-only, SHA-gated) + custom Confluence→S3 page-text export. There is no Jira tier (D-47). |
| Processing | The seed corpus is indexed in the S3 Vectors KB (11/11 documents). | Text-first normalization, metadata sidecars, exact index. Attachments and Bedrock Data Automation were deleted (D-71). |
| Retrieval | The target engine: `RetrieveAndGenerate` with Haiku 4.5 through a tagged application inference profile, the input-output guardrail, and exact lookup for `related` links. | Classic `VECTOR` KB on **S3 Vectors**, embedding model from `embeddingModelArn` (default Titan V2, D-104), `RetrieveAndGenerate` + `eu.` Claude with an in-call input-output guardrail (D-99). A Converse path is an experiment, off by default (D-100). |
| Serving | API Gateway REST in mode `none`, Query Lambda, cost guard, audit, feedback. | The same, plus mode `secret-header` behind the Backstage backend plugin where the target account needs it (ADR-0020). Every response carries a trace ID, a refusal when grounding fails, and the index age. |

Use this status model while reading the rest of the docs:

| Status | Meaning |
|---|---|
| **Live / deployed** | Exists and serving in AWS today. |
| **Built, not yet cut over** | Coded, tested, deployed to dev; awaiting the cutover spot check. |
| **Still verify** | Must be proven in *your* target account before launch: Confluence behavior, S3 Vectors limits, pricing (first bill), real-query quality. |
| **Historic / superseded** | Older pre-gate plans and earlier drafts - context only. Current docs and ADRs win. |
| **Excluded** | Deliberately out of scope. OpenSearch and other high standing-cost search platforms are excluded on cost. |

## The one hinge decision

The architecture question was decided by **owner choice, not a measured bake-off** (ADR-0017): the **S3 Vectors engine** in the two-stack split is the production target. The legacy Managed KB code stays until the cutover decision, then its constructs - including the custom-resource Lambda - are deleted (ticket 25). It is not deployed today. Accepted trade-offs are recorded in [ADR-0017](adr/0017-owner-selects-s3-vectors-two-stack-target.md): semantic-only retrieval, no reranker in `eu-west-1`, no managed agentic multi-hop, and the S3 Vectors metadata cap. The Converse experiment can call a reranker in eu-central-1 (D-100); ticket 21 decides whether it stays.

## Main links

- [Documentation index](00_README.md) - the full map, with verified facts
- [Requirements](requirements.md) - what the system must do and how we know it does
- [Core architecture](01_architecture.md) · [Diagrams & data flows](02_architecture_diagrams.md) · [AWS architecture diagram](aws-architecture.html)
- [Deploy to a new AWS account](deploy-to-a-new-aws-account.md) · [Live proof](live-proof-2026-11-18.md) · [Dev deploy reference](DEPLOY.md) · [Secrets & tokens (fresh account)](17_secrets_and_tokens.md) · [Operations runbook](RUNBOOK.md) · [Failure modes](system/failure-modes.md)
- [GitLab CI pipeline](ci-pipeline.md) · [Data-flow inventory](system/data-flow-inventory.md) · [System architecture (code-grounded)](system/architecture.md)
- [Build plan](archive/03_build_plan.md) · [Implementation tickets](archive/08_tickets.md) · [Glossary](CONTEXT.md)
- [Decision log](decision-log.md) · [ADRs](adr/0017-owner-selects-s3-vectors-two-stack-target.md)

*The Markdown documentation is the source of truth for architecture. The [visual architecture review](archive/architecture-review-2026-07-12/index.html) is a point-in-time static report.*
