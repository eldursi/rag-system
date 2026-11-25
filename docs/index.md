# RAG System

**An internal, org-wide, high-accuracy RAG assistant over your GitLab and Confluence docs - built on Amazon Bedrock Knowledge Bases and running entirely in AWS `eu-west-1`.**

Ask a question in plain English; get a grounded answer with citations back to the source document, or a graceful refusal when the corpus can't support an answer. Ask a follow-up in the same chat and the answer keeps the earlier turns in mind (D-120). The intended route is Backstage: a chat widget plus a backend plugin that checks sign-in and forwards to the API. The API is public by default (`apiProtection: none`, ADR-0019); the optional `secret-header` mode accepts only the backend plugin's shared secret (ADR-0020). One org-wide cost cap; a twice-daily sync of changed GitLab Markdown and Confluence pages.

<div class="rag-status-callout" role="note" aria-label="What you can do right now">
  <div class="rag-status-item">
    <strong>🔎 Ask the docs</strong>
    <span>A chat UI that queries the live <code>/query</code> API and renders answers, numbered citation links, related links (D-160), and the index age. Follow-up questions continue the same conversation; "New conversation" starts over.</span>
  </div>
  <div class="rag-status-item">
    <strong>🧩 Drop-in or Backstage</strong>
    <span>The same chat component ships as a Backstage widget and page, with a Backstage backend plugin in front of the API. Both are packaged for install but not yet proven in a real Backstage host. A standalone app is a local dev harness.</span>
  </div>
  <div class="rag-status-item">
    <strong>🚩 Report a problem</strong>
    <span>Every answer carries a trace ID (in the reply, not on screen) and a 👍 / 👎 "report a problem" control that records feedback. A 👎 can carry an optional category (D-155). Nobody is notified of a new report yet: ticket 71 plans an email to the alarm inbox, with no SMS (D-124).</span>
  </div>
  <div class="rag-status-item">
    <strong>💸 Cost-capped</strong>
    <span>Org-wide daily question cap, a monthly budget that trips a kill switch, and an alert-only daily budget - no runaway spend.</span>
  </div>
</div>

## Who are you?

Pick your row. Each row gives a reading path. Open the steps in order.

| You are | Your reading path |
|---|---|
| **Owner** (decides scope, cost and risk) | 1. [Requirements](requirements.md) → 2. [User journeys](system/journeys.md) → 3. [Owner checklist](owner-checklist.md)<br>Then: [Alternatives and cost](system/alternatives-and-cost.md), [Decision log](decision-log.md) |
| **New team member** | 1. [User journeys](system/journeys.md) → 2. [The system on AWS, 1 picture](aws-architecture.html) → 3. [System map](system/system-map.md)<br>Then: [System diagrams](system/diagrams.md), [Glossary](CONTEXT.md) |
| **Operator** (on call) | 1. [Runbook](RUNBOOK.md) → 2. [Failure modes](system/failure-modes.md) → 3. [System map](system/system-map.md) |
| **Builder** (changes the code) | 1. [System map](system/system-map.md) → 2. [Code tour](system/code-tour.md) → 3. [Architecture reference](system/architecture.md)<br>Then: `AGENTS.md` (repo root, not on this site) |
| **Deployer** (configures and deploys) | 1. `DEPLOYER.md` (repo root, not on this site) → 2. [Secrets and tokens](17_secrets_and_tokens.md) → 3. [Connect data sources](13_connecting_data_sources.md)<br>Then: [CI pipeline](ci-pipeline.md) |

Need a page that is not in a path? Use the [documentation map](documentation-map.md). It lists every document.

## Live (dev) endpoints

Dev URLs change on each recreate, so none is recorded here. Read them from the stack outputs: `QueryApiEndpoint` (public `/query`) on `RagRetrievalStack`, and the CloudFront URL on `RagDocsStack` (this site).

## How it works, in one picture

Three groups of people use the system. They meet at the corpus, the API and the deployment. Terms are in the [glossary](CONTEXT.md).

```mermaid
flowchart LR
  EMP["Employees<br/>ask questions in Backstage"]
  CO["Content owners<br/>write pages in GitLab or Confluence"]
  DEP["Owner and deployer<br/>approve sources, set limits, deploy"]

  subgraph SYS["The system in eu-west-1"]
    API["The API<br/>answers with citations, or refuses"]
    CORPUS["The corpus<br/>copies of the approved pages"]
    SYNC["The sync<br/>copies changed pages, twice a day"]
    DEPLOY["The deployment<br/>2 CDK stacks and the approved-source list"]
  end

  EMP -->|"ask, read the answer, give feedback"| API
  API -->|"finds passages"| CORPUS
  CO -->|"publish, change, remove"| SYNC
  SYNC -->|"writes changed pages only"| CORPUS
  DEP -->|"settings and deploy"| DEPLOY
  DEPLOY -.->|"sets which sources the sync may read"| SYNC
  DEPLOY -.->|"sets the cap, the model and the protection mode"| API
```

See the [user journeys](system/journeys.md) for each person step by step, the [AWS picture](aws-architecture.html) for the services, and [core architecture](01_architecture.md) for the 4 planes.

## Status at a glance

The system runs on a **ports/adapters** core (no AWS SDK in the domain), IaC in **AWS CDK (TypeScript)**, and ingestion in **Python**. One engine is live in dev, and it is the chosen architecture:

- ✅ **S3 Vectors engine** (`RagIngestionStack` + `RagRetrievalStack`, ADR-0017) - built and **deployed to dev**. It was last redeployed on 2026-11-25 (both stacks, the code at `main`; first dated proof: [live proof 2026-11-18](live-proof-2026-11-18.md)). The dev corpus is empty (the GitLab token returns 401).
- ⏳ **Not yet proven live** - a real GitLab or Confluence sync (it needs a source token), a delivered test alarm (the email subscription was confirmed on 2026-11-18), tagged spend in Cost Explorer (the `project` cost tag is active since 2026-11-25), and the changes since 2026-11-18 (follow-up questions, names no longer masked, bundled allowlists, ExportAll and IngestAll, per-user limits: [owner checklist](owner-checklist.md) section 8).
- ⏳ **Deployed to dev, never run on a real source** - the 2 sync machines ExportAll and IngestAll (ticket 69, D-133). They run at 03:00 and 12:00 UTC. They export in batches and save a checkpoint every 200 documents, so a large first sync resumes on the next run.

## Status model

The [documentation map](documentation-map.md) and the [decision log](decision-log.md) hold the current status. The dev account runs the chosen architecture (ADR-0017).

Use this status model while reading the rest of the docs:

| Status | Meaning |
|---|---|
| **Live / deployed** | Exists and serving in AWS today. |
| **Built, not yet cut over** | Coded, tested, deployed to dev; not yet in the company account. |
| **Still verify** | Must be proven in *your* target account before launch: Confluence behavior, S3 Vectors limits, pricing (first bill), real-query quality. |
| **Excluded** | Deliberately out of scope. OpenSearch and other high standing-cost search platforms are excluded on cost. |

## The one hinge decision

The architecture question was decided by **owner choice, not a measured bake-off** (ADR-0017): the **S3 Vectors engine** in the two-stack split is the production target. Accepted trade-offs are recorded in [ADR-0017](adr/0017-owner-selects-s3-vectors-two-stack-target.md): semantic-only retrieval, no reranker in `eu-west-1`, no managed agentic multi-hop, and the S3 Vectors metadata cap. The Converse experiment can call a reranker in eu-central-1 (D-100); ticket 21 decides whether it stays.

## Still to prove in the target account

Do not treat these as finished:

- Confluence spaces, permissions and delete behaviour. Attachments are not exported (D-71).
- GitLab at company scale: a first sync of about 960 projects, on the 2 sync machines of ticket 69.
- The S3 Vectors create, update and delete lifecycle, its pricing, and the Knowledge Base behaviour in that account.
- The metadata sidecar fits the Knowledge Base cap of 1 KB and 35 keys per vector (D-25). A sidecar is a small JSON file next to each document that holds its metadata.
- Residency: an `eu.` inference profile routes across EU Regions. Check this if you need strict eu-west-1 residency.
- The real bill, reconciled in Cost Explorer, before the budget is approved.

## Conventions

- eu-west-1 only. No OpenSearch. CDK in TypeScript; ingestion in Python.
- `/query` is a REST API in mode `none` (public, ADR-0019) or `secret-header` (ADR-0020). There is no IP allowlist and no per-user sign-in. A new ADR is needed to add either.
- Diagrams are Mermaid. The Markdown docs are the source of truth for architecture.
