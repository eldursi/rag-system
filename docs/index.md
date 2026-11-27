# RAG System

**An internal, org-wide, high-accuracy RAG assistant over your GitLab and Confluence docs - built on Amazon Bedrock Knowledge Bases and running entirely in AWS `eu-west-1`.**

Ask a question in plain English. You get an answer with citations, or a refusal when the docs cannot support one.

## Who are you?

Pick your row. Each row gives a reading path. Open the steps in order.

| You are | Your reading path |
|---|---|
| **Owner** (decides scope, cost and risk) | 1. [System map](system/system-map.md) (what runs now, what is open) → 2. [Requirements](system/functional-requirements.md) ([non-functional](system/non-functional-requirements.md)) → 3. [User journeys](system/journeys.md) → 4. [Owner checklist](owner-checklist.md)<br>Then: [Alternatives and cost](system/alternatives-and-cost.md), [Decision log](decision-log.md) |
| **Content owner** (writes the pages in GitLab or Confluence) | 1. [Journey 2: a content owner edits](system/journey-content-owner.md) → 2. [Connect data sources](13_connecting_data_sources.md) |
| **New team member** | 1. [System map](system/system-map.md) → 2. [User journeys](system/journeys.md) → 3. [The system on AWS, 1 picture](aws-architecture.html)<br>Then: [System diagrams](system/diagrams.md), [Glossary](CONTEXT.md) |
| **Operator** (on call) | 1. [Runbook](RUNBOOK.md) → 2. [Failure modes](system/failure-modes.md) → 3. [System map](system/system-map.md) |
| **Builder** (changes the code) | 1. [System map](system/system-map.md) → 2. [Code tour](system/code-tour.md) → 3. [Architecture reference](system/architecture.md)<br>Then: [Builder rules (`AGENTS.md`)](agent-rules.md) |
| **Deployer** (configures and deploys) | 1. [Deployer guide (`DEPLOYER.md`)](deployer-guide.md) → 2. [Secrets and tokens](17_secrets_and_tokens.md) → 3. [Connect data sources](13_connecting_data_sources.md)<br>Then: [CI pipeline](ci-pipeline.md) |

Need a page that is not in a path? Use the [documentation map](documentation-map.md). It lists every document.

## What the system does

- **Answers:** a grounded answer with citations back to the source document, or a graceful refusal when the corpus cannot support an answer.
- **Follow-ups:** a follow-up in the same chat keeps the earlier turns in mind (D-120, D-180).
- **Search:** hybrid search finds a passage by its words and by its meaning (D-180).
- **Route:** Backstage is the intended route: a chat widget plus a backend plugin that checks sign-in and forwards to the API.
- **Protection modes:** the API is public by default (`apiProtection: none`, ADR-0019). The optional `secret-header` mode accepts only the backend plugin's shared secret (ADR-0020).
- **Cost and sync:** 1 org-wide cost cap; a twice-daily sync of changed GitLab Markdown and Confluence pages.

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
    <span>Every answer carries a trace ID (in the reply, not on screen) and a 👍 / 👎 "report a problem" control that records feedback. A 👎 can carry an optional category (D-155). A new 👎 sends an email to the alarm inbox, at most 25 a day, with no SMS (D-167).</span>
  </div>
  <div class="rag-status-item">
    <strong>💸 Cost-capped</strong>
    <span>Org-wide daily question cap, a monthly budget that trips a kill switch, and an alert-only daily budget - no runaway spend.</span>
  </div>
</div>

## Live (dev) endpoints

Dev URLs change on each recreate, so none is recorded here. Read them from the stack outputs: `QueryApiEndpoint` (public `/query`) on `RagRetrievalStack`, and the CloudFront URL on `RagDocsStack` (this site).

## How it works, in one picture

Three groups of people use the system. They meet at the corpus, the API and the deployment. Terms are in the [glossary](CONTEXT.md).

**Part 1 of 2 - employees and content owners reach the corpus.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
  EMP["Employees<br/>ask questions in Backstage"]
  CO["Content owners<br/>write pages in GitLab or Confluence"]

  subgraph SYS["The system in eu-west-1"]
    API["The API<br/>answers with citations, or refuses"]
    CORPUS["The corpus<br/>copies of the approved pages"]
    SYNC["The sync<br/>copies changed pages, twice a day"]
  end

  EMP -->|"ask, read the answer,<br/>give feedback"| API
  API -->|"finds passages"| CORPUS
  CO -->|"publish, change,<br/>remove"| SYNC
  SYNC -->|"writes changed<br/>pages only"| CORPUS
```

**Part 2 of 2 - the owner and the deployer shape the system.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
  DEP["Owner and deployer<br/>approve sources, set limits, deploy"]

  subgraph SYS["The system in eu-west-1"]
    DEPLOY["The deployment<br/>2 CDK stacks and the approved-source list"]
    SYNC["The sync<br/>copies changed pages, twice a day"]
    API["The API<br/>answers with citations, or refuses"]
  end

  DEP -->|"settings and deploy"| DEPLOY
  DEPLOY -.->|"sets which sources<br/>the sync may read"| SYNC
  DEPLOY -.->|"sets the cap, the model<br/>and the protection mode"| API
```

See the [user journeys](system/journeys.md) for each person step by step, the [AWS picture](aws-architecture.html) for the services, and [core architecture](01_architecture.md) for the 4 planes.

## Status at a glance

The system runs on a **ports/adapters** core (no AWS SDK in the domain), IaC in **AWS CDK (TypeScript)**, and ingestion in **Python**. One engine is live in dev, and it is the chosen architecture. The current dev state (last deploys, corpus, daily cap) is in 1 place: [Where it runs](system/system-map.md#where-it-runs), at the top of the system map.

| Part | Status | Since |
|---|---|---|
| **S3 Vectors engine** (`RagIngestionStack` + `RagRetrievalStack`, ADR-0017) | ✅ Built and **deployed to dev**. First dated proof: [live proof 2026-11-18](live-proof-2026-11-18.md). | 2026-11-18 |
| A real GitLab or Confluence sync | ⏳ Not yet proven live: it needs a source token. | - |
| A delivered test alarm | ⏳ Not yet proven. The email subscription was confirmed. | 2026-11-18 |
| Tagged spend in Cost Explorer | ⏳ Not yet proven. The `project` cost tag is active. | 2026-11-25 |
| Changes since 2026-11-18 (follow-up questions, names no longer masked, bundled allowlists, ExportAll and IngestAll, per-user limits) | ⏳ Not yet proven live: [owner checklist](owner-checklist.md) section 8. | - |
| Converse with hybrid search, the default path (D-180) | ✅ Measured in dev with `/query` on 2026-11-26. The dev state after the deploy on the new default: [Where it runs](system/system-map.md#where-it-runs). | 2026-11-26 |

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

The architecture question was decided by **owner choice, not a measured bake-off** (ADR-0017): the **S3 Vectors engine** in the two-stack split is the production target. Accepted trade-offs are recorded in [ADR-0017](adr/0017-owner-selects-s3-vectors-two-stack-target.md): no reranker in `eu-west-1`, no managed agentic multi-hop, and the S3 Vectors metadata cap. Semantic-only retrieval is closed: the default path is Converse with hybrid (keyword plus vector) search on the S3 Vectors index ([D-180](decision-log.md#d-180), ADR-0017 amendment 2026-11-26). The Converse path can call a reranker in eu-central-1 when one is set (D-100).

## Still to prove in the target account

Do not treat these as finished:

- Confluence spaces, permissions and delete behaviour. Attachments are not exported (D-71).
- GitLab at company scale: a first sync of about 960 projects, on the 2 sync machines of ticket 69.
- The S3 Vectors create, update and delete lifecycle, its pricing, and the Knowledge Base behaviour in that account.
- The metadata file fits the Knowledge Base cap of 1 KB and 35 keys per vector (D-25). A metadata file is a small JSON file next to each document that holds its metadata.
- Residency: an `eu.` inference profile routes across EU Regions. Check this if you need strict eu-west-1 residency.
- The real bill, reconciled in Cost Explorer, before the budget is approved.

## Conventions

- eu-west-1 only. No OpenSearch. CDK in TypeScript; ingestion in Python.
- `/query` is a REST API in mode `none` (public, ADR-0019) or `secret-header` (ADR-0020). There is no IP allowlist and no per-user sign-in. A new ADR is needed to add either.
- Diagrams are Mermaid. The Markdown docs are the source of truth for architecture.
