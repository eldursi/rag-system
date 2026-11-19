# RAG System

**An internal, org-wide, high-accuracy RAG assistant over your GitLab and Confluence docs - built on Amazon Bedrock Knowledge Bases and running entirely in AWS `eu-west-1`.**

Ask a question in plain English; get a grounded answer with citations back to the source document, or a graceful refusal when the corpus can't support an answer. Ask a follow-up in the same chat and the answer keeps the earlier turns in mind (D-120). The intended route is Backstage: a chat widget plus a backend plugin that checks sign-in and forwards to the API. The API is public by default (`apiProtection: none`, ADR-0019); the optional `secret-header` mode accepts only the backend plugin's shared secret (ADR-0020). One org-wide cost cap; a twice-daily sync of changed GitLab Markdown and Confluence pages.

<div class="rag-status-callout" role="note" aria-label="What you can do right now">
  <div class="rag-status-item">
    <strong>🔎 Ask the docs</strong>
    <span>A chat UI that queries the live <code>/query</code> API and renders answers, numbered citation links, and the index age. Follow-up questions continue the same conversation; "New conversation" starts over.</span>
  </div>
  <div class="rag-status-item">
    <strong>🧩 Drop-in or Backstage</strong>
    <span>The same chat component ships as a Backstage widget and page, with a Backstage backend plugin in front of the API. Both are packaged for install but not yet proven in a real Backstage host. A standalone app is a local dev harness.</span>
  </div>
  <div class="rag-status-item">
    <strong>🚩 Report a problem</strong>
    <span>Every answer carries a trace ID (in the reply, not on screen) and a 👍 / 👎 "report a problem" control that records feedback. Nobody is notified of a new report yet: ticket 71 plans an email to the alarm inbox, with no SMS (D-124).</span>
  </div>
  <div class="rag-status-item">
    <strong>💸 Cost-capped</strong>
    <span>Org-wide daily question cap, a monthly budget that trips a kill switch, and an alert-only daily budget - no runaway spend.</span>
  </div>
</div>

## Start here

| I want to… | Go to |
|---|---|
| **Deploy to the company account** | `DEPLOYER.md` (repo root). It is the only page the deployer reads. |
| **Deploy to a dev account from a laptop** | [Deploy to a dev account from a laptop](deploy-dev-from-a-laptop.md) → [Secrets & tokens](17_secrets_and_tokens.md). Never for the company account. |
| **Read the launch gate and stop conditions** | [Production path and launch gate](manual-cdk-deployment.md) (GitLab CI only) |
| **See what the first dev deploy proved** | [Live proof 2026-11-18](live-proof-2026-11-18.md) (dated record) |
| **Operate it: alarms and first actions** | [Operations runbook](RUNBOOK.md) · [Failure modes](system/failure-modes.md) |
| **Install it in Backstage** | `frontend/packages/backstage-plugin-rag/README.md` (in the repo, both plugins) |
| **Call the API by hand** | The Bruno collection, `bruno/README.md` (in the repo) |
| **Understand the architecture** | [Core architecture](01_architecture.md) · [AWS architecture diagram](aws-architecture.html) |
| **See how it maps to AWS best practices** | [AWS best practices check 2026-11-18](aws-best-practices-2026-11-18.md) (live evidence, 5 next improvements) · [older review (archived)](archive/16_aws_architecture_review.md) |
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
- ✅ **Legacy `RagStack`** (Managed Bedrock KB) - deleted on 2026-11-18 (D-109), together with the `legacyStack` flag and the managed-KB custom resource.
- ⏳ **Not yet proven live** - a real GitLab or Confluence sync (it needs a source token), a delivered test alarm (the email subscription was confirmed on 2026-11-18), tagged spend in Cost Explorer, and the 2026-11-19 changes (follow-up questions, names no longer masked, bundled allowlists: [owner checklist](owner-checklist.md) section 8).
- ⚠️ **Known limit** - a first GitLab sync of about 960 projects does not finish today; ticket 69 (design v4, not built) fixes it ([failure mode D3.10](system/failure-modes.md)).

---

## Live today vs target architecture

*"Live today" = what runs in the dev account after the 2026-11-18 redeploy. "Target" = the chosen architecture (ADR-0017). The dev account now runs the target; the open gates are a real source sync and the golden set and its bars (ticket 13). The destination-account experimental trial is a separate workstream with its own open slices - see the [decision log](decision-log.md); the earlier board is [archived](archive/PROJECT-PLAN.md).*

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
| **Built, not yet cut over** | Coded, tested, deployed to dev; not yet in the company account. (The cutover spot check is history: the legacy stack is deleted, D-109.) |
| **Still verify** | Must be proven in *your* target account before launch: Confluence behavior, S3 Vectors limits, pricing (first bill), real-query quality. |
| **Historic / superseded** | Older pre-gate plans and earlier drafts - context only. Current docs and ADRs win. |
| **Excluded** | Deliberately out of scope. OpenSearch and other high standing-cost search platforms are excluded on cost. |

## The one hinge decision

The architecture question was decided by **owner choice, not a measured bake-off** (ADR-0017): the **S3 Vectors engine** in the two-stack split is the production target. The legacy stack and its custom-resource Lambda were deleted on 2026-11-18 (D-109). The `managed-kb` engine value in `src/compose.ts` is still code only, deployed by no stack (ticket 61 decides its removal). Accepted trade-offs are recorded in [ADR-0017](adr/0017-owner-selects-s3-vectors-two-stack-target.md): semantic-only retrieval, no reranker in `eu-west-1`, no managed agentic multi-hop, and the S3 Vectors metadata cap. The Converse experiment can call a reranker in eu-central-1 (D-100); ticket 21 decides whether it stays.

## Document map

This is the full list of current pages. It replaces the old `00_README.md` index (archived, D-110).
Dated history lives in the [archive](archive/index.md).

**Start and status**

- [Requirements](requirements.md) - what the system must do, and how we know it does.
- [Owner checklist](owner-checklist.md): the decisions only the owner can make, tracked with dates.
- [Decision log](decision-log.md) - every numbered decision. Current status lives here and in the ticket `Status:` lines under `.scratch/`.
- [ADRs](adr/0017-owner-selects-s3-vectors-two-stack-target.md) - the architecture decision records. An ADR wins when it conflicts with other prose.
- [RAG quality roadmap](14_rag_quality_roadmap.md) - the planned answer-quality improvements.
- [Feature plans](plans/README.md) - proposals that are not built yet.

**Architecture**

- [Core architecture](01_architecture.md) - the 4 planes, the ports and the query pipeline.
- [System architecture (code-grounded)](system/architecture.md) - the reference that cites files by symbol.
- [Diagrams and data flows](02_architecture_diagrams.md) · [System diagrams](system/diagrams.md) · [AWS architecture diagram](aws-architecture.html)
- [Glossary](CONTEXT.md) - the meaning of each term. [Domain model](04_domain_model.md) - who owns each concept, and the rules the tests check.
- [Services](system/services.md) · [Dependencies](system/dependencies.md) · [Failure modes](system/failure-modes.md) · [Data-flow inventory](system/data-flow-inventory.md)
- [Code tour](system/code-tour.md) - one question through the code, and where to change what. [Languages and dependencies](system/languages-and-dependencies.md). [Alternatives and cost](system/alternatives-and-cost.md) - the AWS options compared, the cost model, the cost brakes. [Build record 2026-11](build-record-2026-11.md) - the dated record of the November build.

**Deploy and operate**

- `DEPLOYER.md` (repo root) - the start page for the company account. The deploy steps for production are there.
- [Deploy to a dev account from a laptop](deploy-dev-from-a-laptop.md) - the laptop deploy to a dev account, step by step, then every flag. Never for the company account.
- [Production path and launch gate](manual-cdk-deployment.md) - the launch gate, `env=prod`, first sync and the proof needed before trial traffic.
- [Secrets and tokens](17_secrets_and_tokens.md) · [Connecting data sources](13_connecting_data_sources.md)
- [GitLab CI pipeline](ci-pipeline.md) · [Operations runbook](RUNBOOK.md)
- [Live proof 2026-11-18](live-proof-2026-11-18.md) · [Verification of deploy 8](verification-2026-11-18.md) - dated evidence from the dev account.

**In the repository, not on this site**

- `AGENTS.md` - the rules for agents and the map of the code. `CLAUDE.md` only imports it.
- `DEPLOYER.md` - the 1-page handbook for the person who deploys to the company account. Its section 2 replaced the pre-build questions in `deployment/deployer-questions.md`.
- `contracts/query-lambda-env.contract.json` - every query Lambda environment variable (D-104).
- `frontend/packages/backstage-plugin-rag/README.md` (Backstage install) and `bruno/README.md` (call the API by hand).

## Still to prove in the target account

Do not treat these as finished:

- Confluence spaces, permissions and delete behaviour. Attachments are not exported (D-71).
- GitLab at company scale: a first sync of about 960 projects does not finish until ticket 69 is built.
- The S3 Vectors create, update and delete lifecycle, its pricing, and the Knowledge Base behaviour in that account.
- The metadata sidecar fits the Knowledge Base cap of 1 KB and 35 keys per vector (D-25). A sidecar is a small JSON file next to each document that holds its metadata.
- Residency: an `eu.` inference profile routes across EU Regions. Check this if you need strict eu-west-1 residency.
- The real bill, reconciled in Cost Explorer, before the budget is approved.

## Conventions

- eu-west-1 only. No OpenSearch. CDK in TypeScript; ingestion in Python.
- `/query` is a REST API in mode `none` (public, ADR-0019) or `secret-header` (ADR-0020). There is no IP allowlist and no per-user sign-in. A new ADR is needed to add either.
- Diagrams are Mermaid. The Markdown docs are the source of truth for architecture. The [visual architecture review](archive/architecture-review-2026-07-12/index.html) is a point-in-time report.
