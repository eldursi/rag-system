# Documentation map

This page lists every document in the repository. Use it to find the right document in 1 step.

Pages under `docs/` are links. Files outside `docs/` are not part of this site. They show as repo
paths in backticks: open them in the repository.

**Kind** tells you how far to trust a document:

- **current reference**: describes the system as it is now. It is kept up to date.
- **how-to**: steps to follow. It is kept up to date.
- **decision**: a settled choice and its reason.
- **dated record**: true on its date. It is not updated.
- **plan**: proposed or open work.

## Dated records

Research pages, verification and live-proof pages, plans and the archive record a date. Nobody
updates them after that date. The current truth is the system docs, the [decision log](decision-log.md)
and the code. When a dated record and a current reference disagree, the current reference wins.

## Start here by role

**Owner** (decides scope, cost and risk):

1. `README.md`, the project summary.
2. [Owner checklist](owner-checklist.md), the open decisions only you can take.
3. [Decision log](decision-log.md), the recent choices at the top.
4. [Open suggestions of 2026-11-25](research/scalability-review-2026-11-25.md).
5. [Alternatives and cost](system/alternatives-and-cost.md).

**Builder** (a coding agent that implements tickets):

1. `AGENTS.md`, the rules and where to look.
2. [System map](system/system-map.md), each part and its code entry point.
3. `CONTEXT.md`, the glossary.
4. [Code tour](system/code-tour.md), 1 question through the code.
5. `.scratch/architecture-review-2026-11/issues/`, the tickets (not tracked by this map).
6. `tests/AGENTS.md`, the tests and fitness rules.

**Deployer** (configures and deploys only):

1. `DEPLOYER.md`, the 1-page deploy guide.
2. `deployment/README.md`, the production settings.
3. [GitLab CI pipeline](ci-pipeline.md), the jobs, gates and variables.
4. [Secrets and tokens](17_secrets_and_tokens.md).
5. [Connecting data sources](13_connecting_data_sources.md).
6. `frontend/packages/backstage-plugin-rag/README.md`, the Backstage install.

**Operator** (on call):

1. [Operations runbook](RUNBOOK.md), each alarm and its first action.
2. [Failure modes](system/failure-modes.md), what can fail and what catches it.
3. [System map](system/system-map.md), path 3 (ops).
4. `scripts/README-try-it.md`, a guided live check of dev.
5. `bruno/README.md`, calling the API by hand.

**Talk audience** (engineers who see the presentation):

1. `presentation/README.md`, the talk and how to run it.
2. [Home page](index.md), what the system does.
3. [AWS architecture diagram](diagrams/README.md).
4. [System diagrams](system/diagrams.md).
5. `presentation/qa-prep.md`, the likely questions with answers.

## Orientation

| Document | What it answers | Kind |
|---|---|---|
| `README.md` | What is this project, and how do I start? | current reference |
| [index.md](index.md) | What does the system do for an employee? (the site home page) | current reference |
| `AGENTS.md` | What rules apply, and where is each thing? | current reference |
| `CLAUDE.md` and the 6 folder `CLAUDE.md` files | How does Claude Code load the rules? Each file imports the `AGENTS.md` next to it. | current reference |
| `CONTEXT.md` | What does each project term mean, and which words must I avoid? | current reference |
| [CONTEXT.md](CONTEXT.md) (in `docs/`) | Where is the glossary? It points to the root `CONTEXT.md`. | current reference |
| [Documentation map](documentation-map.md) | Which document answers my question? (this page) | current reference |
| [System map](system/system-map.md) | Which part does what, and where is its code? | current reference |
| [Code tour](system/code-tour.md) | Which file and symbol handle each step of 1 question? | current reference |

## System and architecture

| Document | What it answers | Kind |
|---|---|---|
| [System architecture](system/architecture.md) | How is the code built, module by module, with file citations? | current reference |
| [Core architecture](01_architecture.md) | What are the 4 planes and how do they work together? | current reference |
| [Diagrams and data flows](02_architecture_diagrams.md) | What do the stacks and data flows look like as diagrams? | current reference |
| [System diagrams](system/diagrams.md) | What are the 6 views of the system, drawn from the code? | current reference |
| [AWS architecture page](aws-architecture.html) | Which AWS services run, shown as 1 HTML page? | current reference |
| [Domain model](04_domain_model.md) | Who owns each concept, and which rules do the tests check? | current reference |
| [Services](system/services.md) | Which AWS services and models are used, and which file declares each? | current reference |
| [Dependencies](system/dependencies.md) | Which packages are declared, and why? | current reference |
| [Languages and dependencies](system/languages-and-dependencies.md) | Which languages does the repository use, and why? | current reference |
| [Alternatives and cost](system/alternatives-and-cost.md) | Why this design and not another AWS option, and what does it cost? | current reference |
| [Data-flow inventory](system/data-flow-inventory.md) | Which personal data is stored, where, and for how long? | current reference |
| [Diagrams folder](diagrams/README.md) | Which slide-ready AWS diagram files exist, and how do I edit them? | current reference |

The diagram files in `docs/diagrams/`: [HTML](diagrams/aws-architecture-2026-11-19.html),
[PNG](diagrams/aws-architecture-2026-11-19.png), [dark PNG](diagrams/aws-architecture-2026-11-19-dark.png),
[SVG](diagrams/aws-architecture-2026-11-19.svg), the editable source `aws-architecture-2026-11-19.drawio`,
and the sync design picture ([PNG](diagrams/sync-design-69-v5-2026-11-19.png),
[SVG](diagrams/sync-design-69-v5-2026-11-19.svg)). The README says which state of the system they show.

## Requirements

| Document | What it answers | Kind |
|---|---|---|
| [Requirements](requirements.md) | What must the system do, in a short list with evidence? | current reference |
| [Functional requirements](system/functional-requirements.md) | What must the system do, by capability, with status? | current reference |
| [Non-functional requirements](system/non-functional-requirements.md) | How well must the system behave, with status? | current reference |

## Decisions

| Document | What it answers | Kind |
|---|---|---|
| [Decision log](decision-log.md) | Why was each choice made? Entries D-01 to D-141. | decision |
| `docs/adr/` (17 ADRs, listed below) | Which hard-to-reverse decisions hold? ADRs override prose. | decision |
| [Owner checklist](owner-checklist.md) | Which decisions and actions wait for the owner? | plan |

The ADRs (architecture decision records):

- [ADR-0001](adr/0001-early-eval-is-the-risk-control-not-a-self-managed-fallback.md): an early evaluation is the risk control, not a self-managed fallback.
- [ADR-0002](adr/0002-defer-eval-harness-keep-week-one-smoke-test.md): defer the formal Eval Harness; gate the MVP on a week-one Smoke Test.
- [ADR-0005](adr/0005-org-wide-cost-cap-only-no-per-team-breakdown.md): org-wide cost cap only, no per-team breakdown.
- [ADR-0007](adr/0007-cost-control-mechanism-query-count-cap.md): cost control is a query-count cap, a kill switch and a Budgets alarm.
- [ADR-0008](adr/0008-grounding-graceful-refusal-provisional-threshold.md): grounding with a graceful Refusal and a provisional threshold.
- [ADR-0010](adr/0010-index-only-employee-readable-corpus.md): index only content every employee can read; no document-level ACL.
- [ADR-0011](adr/0011-aws-claims-require-implementation-verification.md): AWS claims need a check against the built system.
- [ADR-0012](adr/0012-split-adapter-rule-boundary-vs-real-seam.md): split the 2-adapter rule into boundary ports and real seams.
- [ADR-0013](adr/0013-allow-aws-free-skeleton-before-bakeoff-gate.md): build the AWS-free skeleton before the measured comparison.
- [ADR-0014](adr/0014-library-strategy-handroll-only-the-tiny-result-core.md): use libraries; hand-write only the small `Result` core.
- [ADR-0015](adr/0015-challenger-classic-kb-s3-vectors-bakeoff-decides.md): the S3 Vectors design measured against the managed path (decider superseded by ADR-0017).
- [ADR-0016](adr/0016-split-ragstack-into-ingestion-and-retrieval-stacks.md): split into an ingestion stack and a retrieval stack.
- [ADR-0017](adr/0017-owner-selects-s3-vectors-two-stack-target.md): the owner selects the S3 Vectors engine, built as 2 stacks.
- [ADR-0018](adr/0018-scope-the-daily-budget-to-this-projects-cost-allocation-tag.md): scope the budget to this project's cost tag.
- [ADR-0019](adr/0019-public-unauthenticated-query-api-no-ip-allowlist.md): the query API is public and unauthenticated; no IP allowlist.
- [ADR-0020](adr/0020-api-protection-modes-none-and-secret-header.md): API protection modes `none` and `secret-header`.
- [ADR-0021](adr/0021-semantic-chunking-on-both-kb-data-sources.md): semantic chunking on both data sources.

## Deploying

| Document | What it answers | Kind |
|---|---|---|
| `DEPLOYER.md` | How do I deploy to the company account, and what may I change? | how-to |
| `deployment/README.md` | What does each setting in `production.json` mean? | current reference |
| [GitLab CI pipeline](ci-pipeline.md) | Which CI jobs, gates and variables exist? | current reference |
| [Production path and launch gate](manual-cdk-deployment.md) | When may production launch, and what stops it? | how-to |
| [Deploy to a dev account from a laptop](deploy-dev-from-a-laptop.md) | How do I deploy a dev account from my laptop? | how-to |
| [Secrets and tokens](17_secrets_and_tokens.md) | Which tokens, secrets and account settings must I supply? | how-to |
| [Connecting data sources](13_connecting_data_sources.md) | How do I point the system at GitLab and Confluence? | how-to |
| `infra/AGENTS.md` | Where are the CDK stacks, deploy scripts and production config? | current reference |

## Operating

| Document | What it answers | Kind |
|---|---|---|
| [Operations runbook](RUNBOOK.md) | What does each alarm mean, and what do I do first? | how-to |
| [Failure modes](system/failure-modes.md) | What can fail, who notices, and how do I probe it? | current reference |
| `scripts/README-try-it.md` | How do I run the guided live check of dev? | how-to |
| `bruno/README.md` | How do I call the API by hand and check the replies? | how-to |
| `infra/ui/index.html` | The dev query console page, served on `GET /` in dev only. | current reference |

## Ingestion

| Document | What it answers | Kind |
|---|---|---|
| `ingestion/AGENTS.md` | Where is the engine, the protocol and each source adapter? | current reference |
| `ingestion/README.md` | What does 1 export run do, and how do I run its tests? | current reference |
| [Connecting data sources](13_connecting_data_sources.md) | Which settings select the GitLab projects and Confluence spaces? | how-to |

## Query and frontend

| Document | What it answers | Kind |
|---|---|---|
| `src/AGENTS.md` | How is the query Lambda built, and where is each part? | current reference |
| `frontend/AGENTS.md` | Which frontend package does what? | current reference |
| `frontend/README.md` | How is the frontend workspace set up, and how do I check the page in a browser? | current reference |
| `frontend/packages/backstage-plugin-rag/README.md` | How do I install both plugins in Backstage? | how-to |
| `frontend/docs/backstage-chat-ui-design.md` | What is the chat UX design in Backstage? | dated record |
| `frontend/docs/why-the-frontend-is-shaped-this-way.md` | Why are there 5 frontend packages? | dated record |
| `frontend/apps/standalone/index.html` | The page of the local dev harness; it is not deployed. | current reference |

## Testing and the Eval Harness

| Document | What it answers | Kind |
|---|---|---|
| `tests/AGENTS.md` | Which repo tests and fitness rules exist, and how do I run them? | current reference |
| `eval/AGENTS.md` | How does the Eval Harness score answers and refusals? | current reference |
| `eval/README.md` | How do I run the Eval Harness, and what are its limits? | current reference |

## Plans and archive

| Document | What it answers | Kind |
|---|---|---|
| [Feature plans](plans/README.md) | How do we write a plan before code? | how-to |
| [Architecture review 2026-11 plan](plans/architecture-review-2026-11-plan.md) | Which review rows are still open, and why? | plan |
| [RAG quality roadmap](14_rag_quality_roadmap.md) | Which quality improvements come next, in order? | plan |
| [Final improvements plan](archive/plans/final-improvements-plan.md) | What was planned on 2026-09-23? (archived) | dated record |
| [Sidecar metadata cap plan](archive/plans/sidecar-metadata-cap-plan.md) | How was the 1 KB metadata cap handled? (archived) | dated record |

## Research and dated records

| Document | What it answers | Kind |
|---|---|---|
| [Live proof 2026-11-18](live-proof-2026-11-18.md) | What did the first dev deploy prove? | dated record |
| [Live verification 2026-11-18](verification-2026-11-18.md) | What did the live check of deploy 8 show? | dated record |
| [AWS best practices check 2026-11-18](aws-best-practices-2026-11-18.md) | How did the system score against Well-Architected? | dated record |
| [Open suggestions 2026-11-25](research/scalability-review-2026-11-25.md) | Which scale and stack changes did the review suggest? | dated record |
| [Backstage host sign-in](research/backstage-host-auth-2026-11-25.md) | How does the company Backstage sign users in, and what does it mean for our plugins? Owner-reported (2026-11-25) | dated record |
| [Scoped Bedrock logging](research/scoped-bedrock-logging-2026-11-25.md) | Can Bedrock logging cover only our Knowledge Base or model? What can? (2026-11-25) | dated record |
| [Judge trial](research/judge-trial-2026-11-25.md) | How did the 2 AWS judges score the same 5 dev answers? (2026-11-25, ticket 73) | dated record |
| [Denied topics trial](research/denied-topics-trial-2026-11-25.md) | Can denied topics block advice without blocking process questions? Why the 3 topics were removed (2026-11-25, ticket 72) | dated record |
| [Proposal checked against Well-Architected](research/well-architected-proposal-2026-11-25.md) | Sign-in, cost per answered question and answer grading: architecture and flow diagrams, and the Well-Architected check (2026-11-25, tickets 73, 75, 77) | dated record |
| [AgentCore Evaluations input](research/agentcore-evaluations-input-2026-11-25.md) | Which spans, evaluators and AWS settings does AgentCore Evaluations need from our pipeline? (2026-11-25, ticket 73) | dated record |
| [Cost of 1 request](research/cost-per-request-2026-11-25.md) | Where can the model tokens of 1 request come from, and what text does each way store? (2026-11-25, ticket 75) | dated record |
| [Backstage to API auth with Entra ID](research/backstage-entra-m2m-auth-2026-11-25.md) | How should the Backstage backend prove itself to our API? (2026-11-25, ticket 77) | dated record |
| [Sync failure isolation and per-user throttling](research/sync-failure-isolation-and-per-user-throttling-2026-11-25.md) | How to isolate a failed batch and limit each user? (2026-11-25) | dated record |
| [Cost guard concurrency and retries](research/cost-guard-concurrency-and-retries-2026-11-25.md) | Can the cost guard read strongly and retry safely? (2026-11-25) | dated record |
| [Modern frontend stack](research/frontend-modern-stack-2026-11-25.md) | Backstage UI or shadcn? Superseded by the owner decision (2026-11-25). | dated record |
| [AWS blogs sweep](research/aws-blogs-sweep-2026-11-25.md) | Which recent AWS blog posts matter here? (2026-11-25) | dated record |
| [Why not X? and aws-samples](research/why-not-x-and-aws-samples-2026-11-25.md) | Why not Strands, LangChain, AgentCore Gateway or other products? What can aws-samples teach us? Assumptions audit (2026-11-25) | dated record |
| [Why not native AWS?](research/why-not-native-aws-2026-11-25.md) | Should AgentCore, AgentCore Gateway or a Managed Knowledge Base replace what we built? Independent review at 25 users (2026-11-25) | dated record |
| [AgentCore fit](research/agentcore-fit-2026-11-25.md) | Should we have used Amazon Bedrock AgentCore, and where could it help later? (2026-11-25) | dated record |
| [Generative AI Lens, knowledge worker co-pilot](research/genai-lens-knowledge-worker-copilot-2026-11-25.md) | What from the AWS co-pilot scenario applies to us? (2026-11-25) | dated record |
| [Serverless best-practices review](research/serverless-best-practices-review-2026-11-19.md) | Does the sync design follow serverless practice? (2026-11-19) | dated record |
| [Generative AI Lens review](research/genai-lens-review-2026-11-19.md) | Do the owner's changes meet the GenAI Lens? (2026-11-19) | dated record |
| [Knowledge Base chunking](research/kb-chunking-hierarchical-semantic-2026-11-19.md) | Hierarchical or semantic chunking? (2026-11-19) | dated record |
| [Confluence rendered HTML or Markdown](research/confluence-rendered-html-vs-markdown-2026-11-19.md) | Store Confluence as HTML or convert it? (2026-11-19) | dated record |
| [Long exports in serverless workflows](research/long-export-patterns-aws-2026-11-19.md) | What does AWS recommend for long exports? (2026-11-19) | dated record |
| [Conversation context verdict](research/bedrock-conversation-context-verdict-2026-11-19.md) | Does our follow-up handling match the AWS guides? (2026-11-19) | dated record |
| [How teams present internal-docs RAG](research/rag-internal-docs-talks-2026-11-19.md) | How do other teams present a similar assistant? (2026-11-19) | dated record |
| [How explainers introduce RAG](research/rag-intro-explainers-2026-11-19.md) | How do known explainers teach RAG to newcomers? (2026-11-19) | dated record |
| [Bedrock sessions for follow-ups](research/bedrock-rag-sessions-2026-11-18.md) | How do `RetrieveAndGenerate` sessions work? (2026-11-18) | dated record |
| [Knowledge Base ingestion orchestration](research/kb-ingestion-orchestration-2026-11-18.md) | How many ingestion jobs can run, and who starts them? (2026-11-18) | dated record |
| [RAG best practices check](research/rag-best-practices-check-2026-11-18.md) | How does our RAG compare with AWS guidance? (2026-11-18) | dated record |
| [Managed services review](research/managed-services-review-2026-11-18.md) | Which hand-built parts can a managed service replace? (2026-11-18) | dated record |
| [Guardrail tiers, Rerank IAM, S3 Vectors](research/bedrock-guardrail-rerank-s3vectors-2026-11-18.md) | Which guardrail tier, Rerank grant and index mode apply? (2026-11-18) | dated record |
| [Confluence labels and cost tag](research/confluence-labels-and-cost-tag-2026-11-18.md) | How do Confluence labels and cost tag activation work? (2026-11-18) | dated record |
| [GitLab discovery API](research/gitlab-discovery-api-2026-11-18.md) | Which GitLab and Backstage API facts hold? (2026-11-18) | dated record |
| [Presenting an architecture](research/architecture-presentation-practices-2026-11-18.md) | How to present an architecture to 120 engineers? (2026-11-18) | dated record |
| [How AWS explains RAG](research/rag-talks-and-aws-diagram-style-2026-11-18.md) | How does AWS explain RAG and draw diagrams? (2026-11-18) | dated record |

## Presentation

| Document | What it answers | Kind |
|---|---|---|
| `presentation/README.md` | What is the talk, and how do I give it? | current reference |
| `presentation/qa-prep.md` | Which questions will the audience ask, and what are the answers? | current reference |
| `presentation/slidev/README.md` | How do I install, present and export the slide deck? | how-to |
| `presentation/slidev/slides.md` | The slides and speaker notes. | current reference |

## Not documentation

| Folder | Why it is here |
|---|---|
| `sample-corpus/` | Test data: fake handbook pages for the dev Knowledge Base and the Eval Harness. It is not documentation. |
