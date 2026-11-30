# RAG System

**An internal, org-wide, high-accuracy RAG assistant over your GitLab and Confluence docs - built on Amazon Bedrock Knowledge Bases and running entirely in AWS `eu-west-1`.**

Ask a question in plain English. You get an answer with citations, or a refusal when the docs cannot support one.

## Who are you?

Pick your row. Each row gives a reading path. Open the steps in order.

| You are | Your reading path |
|---|---|
| **Owner** (decides scope, cost and risk) | 1. [System map](system/system-map.md) (what runs now, what is open) → 2. [Requirements](system/functional-requirements.md) ([non-functional](system/non-functional-requirements.md)) → 3. [User journeys](system/journeys.md) → 4. [Owner checklist](owner-checklist.md)<br>Then: [Alternatives and cost](system/alternatives-and-cost.md), [Decision log](decision-log.md) |
| **Content owner** (writes the pages in GitLab or Confluence) | 1. [Journey 2: a content owner edits](system/journey-content-owner.md) → 2. [Connect data sources](13_connecting_data_sources.md) |
| **New team member** | 1. [System map](system/system-map.md) → 2. [User journeys](system/journeys.md) → 3. [The system on AWS](system/diagrams.md#the-system-on-aws)<br>Then: [System diagrams](system/diagrams.md), [Glossary](glossary.md) |
| **Owner** (on call) | 1. [Runbook](RUNBOOK.md) → 2. [Failure modes](system/failure-modes.md) → 3. [System map](system/system-map.md) |
| **Developer** (changes the code) | 1. [System map](system/system-map.md) → 2. [Code tour](system/code-tour.md) → 3. [Architecture reference](system/architecture.md)<br>Then: [Builder rules (`AGENTS.md`)](agent-rules.md) |
| **Deployer** (configures and deploys) | 1. [Deployer guide (`DEPLOYER.md`)](deployer-guide.md) → 2. [Secrets and tokens](13_connecting_data_sources.md) → 3. [Connect data sources](13_connecting_data_sources.md)<br>Then: [CI pipeline](ci-pipeline.md) |

Need a page that is not in a path? Use the site navigation. It lists every current page. Archived and internal research pages are not listed.

## Overview pages

- [System map](system/system-map.md): the current state and the main paths. Start with its [status block](system/system-map.md#read-this-first-access-and-status).
- [User journeys](system/journeys.md): what each person does and sees.
- [System diagrams](system/diagrams.md): the AWS picture and the flows.
- [Architecture reference](system/architecture.md): the full design, by file and symbol.
- [Code tour](system/code-tour.md): 1 question followed through the code.
- [Current decisions](decision-log.md#current-decisions): the rules in force, with the reason for each.

## What the system does

- **Answers:** a grounded answer with citations back to the source document, or a graceful refusal when the corpus cannot support an answer.
- **Follow-ups:** a follow-up in the same chat keeps the earlier turns in mind (the last 3 turns; retention: [data-flow inventory](system/data-flow-inventory.md)).
- **Search:** hybrid search finds a passage by its words and by its meaning.
- **Route:** Backstage is the intended route: a chat widget plus a backend plugin that checks sign-in and forwards to the API.
- **Protection modes:** the API has no authentication by default (`apiProtection: none`, an owner-accepted risk, ADR-0019). The optional `secret-header` mode accepts only the backend plugin's shared secret (ADR-0020). What this means: [system map](system/system-map.md#read-this-first-access-and-status).
- **Cost and sync:** 1 org-wide cost cap; a twice-daily sync of changed GitLab Markdown and Confluence pages.

<div class="rag-status-callout" role="note" aria-label="What you can do right now">
  <div class="rag-status-item">
    <strong>🔎 Ask the docs</strong>
    <span>A chat UI that calls the live <code>/query</code> API and renders answers, numbered citation links, related links, and the index age. Follow-up questions continue the same conversation; "New conversation" starts over.</span>
  </div>
  <div class="rag-status-item">
    <strong>🧩 Drop-in or Backstage</strong>
    <span>The same chat component ships as a Backstage widget and page, with a Backstage backend plugin in front of the API. Both are packaged for install but not yet proven in a real Backstage host. A standalone app is a local dev harness.</span>
  </div>
  <div class="rag-status-item">
    <strong>🚩 Report a problem</strong>
    <span>Every answer carries a Trace id (in the reply, not on screen) and a 👍 / 👎 "report a problem" control that records feedback. A 👎 can carry an optional category. A new 👎 sends an email to the alarm inbox, at most 25 a day, with no SMS.</span>
  </div>
  <div class="rag-status-item">
    <strong>💸 Cost-capped</strong>
    <span>An org-wide daily question cap and a monthly budget can stop answers. The daily budget alerts only. These controls do not stop ingestion spend.</span>
  </div>
</div>

## Live (dev) endpoints

Dev URLs change on each recreate, so none is recorded here. Read them from the stack outputs: `QueryApiEndpoint` (public `/query`) on `RagRetrievalStack`, and the CloudFront URL on `RagDocsStack` (this site).

## How it works, in one picture

Three groups of people use the system. They meet at the corpus, the API and the deployment. Terms are in the [glossary](glossary.md).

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

See the [user journeys](system/journeys.md) for each person step by step, the [AWS picture](system/diagrams.md#the-system-on-aws) for the services, and the [system map](system/system-map.md) for the 2 parts, Ingestion and Answering.

## Status

The system runs on a core of **interfaces and implementations** (no AWS SDK in the domain), IaC in **AWS CDK (TypeScript)**, and
ingestion in **Python**. The 2 stacks run in the dev account. Production is not deployed. What runs now and
what is open is in 1 place: [Where it runs](system/system-map.md#where-it-runs), on the system map.

## The one hinge decision

The architecture question was decided by **owner choice, not a measured bake-off** (ADR-0017): the **S3 Vectors engine** in the two-stack split is the production target. Accepted trade-offs are recorded in [ADR-0017](adr/0017-owner-selects-s3-vectors-two-stack-target.md): no reranker in `eu-west-1`, no managed agentic multi-hop, and the S3 Vectors metadata cap. The default path is Converse with hybrid (keyword plus vector) search on the S3 Vectors index (ADR-0017 amendment). The Converse path can call a reranker in eu-central-1 when one is set.

## Still to prove in the target account

Do not treat these as finished:

- Confluence spaces, permissions and delete behaviour. Attachments are not exported.
- GitLab at company scale: a first sync of about 960 projects, on the 2 sync machines.
- The S3 Vectors create, update and delete lifecycle, its pricing, and the Knowledge Base behaviour in that account.
- The metadata file fits the Knowledge Base cap of 1 KB and 35 keys per vector. A metadata file is a small JSON file next to each document that holds its metadata.
- Residency: an `eu.` inference profile routes across EU Regions. Check this if you need strict eu-west-1 residency.
- The real bill, reconciled in Cost Explorer, before the budget is approved.

## Conventions

- eu-west-1 only. No OpenSearch. CDK in TypeScript; ingestion in Python.
- `/query` is a REST API in mode `none` (public, ADR-0019) or `secret-header` (ADR-0020). There is no IP allowlist and no per-user sign-in. A new ADR is needed to add either.
- Diagrams are Mermaid. The Markdown docs are the source of truth for architecture.
