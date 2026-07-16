# RAG System Docs

Start here to understand what exists today, what is proposed next, and what still needs proof before implementation.

> **⚠️ Status update — read `docs/adr/0017`, `CLAUDE.md`, and `docs/10` first (2026-07-16).** The
> tables below call the "Proposed target" something that "still needs implementation" and treat
> S3 Vectors as a **"measured challenger, not the default."** Both are superseded. **ADR-0017 chose
> the S3 Vectors path as the production target** (a ~30-question cutover spot check decides — no
> measured bake-off), and the two-stack engine (`IngestionStack` + `RetrievalStack`) plus its
> hardening is **built in code** (`cdk synth`-clean, green through `npm run check` + Python tests,
> **not yet deployed**). The open gate is the **first dev deploy**, then the cutover. Read
> "measured challenger" below as "the chosen S3 Vectors engine."

## What To Do Next

Use this status model while reading:

| Status | Meaning |
|---|---|
| Current deployed proof | Exists today as one deployed `RagStack`. It proves the Bedrock path works, but it is not the recommended final architecture. |
| Proposed target | The 2026-07-12 four-plane architecture (`IngestionStack` + `RetrievalStack`). Chosen (ADR-0017) and **built in code (2026-07-16, `cdk synth`-clean, not yet deployed)**; the open work is the first dev deploy, then the cutover spot check. |
| Historic / superseded | Older pre-gate plans, earlier architecture drafts, and stale implementation notes. Use for context only; do not implement from them unless reconciled with current docs and ADRs. |
| Excluded | Deliberately not part of the proposed architecture. OpenSearch and other high standing-cost search platforms are excluded because of cost. |
| Still verify | Must be proven in the target AWS account before launch. This includes Confluence behavior, S3 Vectors behavior, Bedrock Data Automation limits, pricing, and real-query quality. |

## Current vs Proposed

| Area | Current deployed proof | Proposed target |
|---|---|---|
| CDK shape | One `RagStack`. | Separate `IngestionStack` and `RetrievalStack`. |
| Sources | GitLab export to S3; Jira live adapter. | GitLab plus custom Confluence-to-S3 export for diagram-heavy or multimodal spaces feed the S3 evidence spine. Native text-heavy Confluence is only a proof-only candidate. Current AWS docs tie the Confluence connector to OpenSearch Serverless, so it is not part of the default target while OpenSearch is excluded for cost. Jira stays live for changing tickets. |
| Processing | Seed corpus and S3 Knowledge Base ingestion prove the path. | Text-first normalization, metadata sidecars, exact index, then Bedrock Data Automation for useful multimodal content. |
| Retrieval | Managed Bedrock Knowledge Base with exact lookup and agentic retrieval (legacy, live). | **S3 Vectors is the chosen target engine (ADR-0017)**, built in code; legacy Managed KB runs until the cutover spot check passes, then is deleted. |
| Serving | API Gateway REST, Query Lambda, cost guard, audit, and IP allowlist. | Same controlled serving boundary, with retrieval strategy, citations, refusal, trace IDs, and evaluation metrics made explicit. |

<div class="rag-status-callout" role="note" aria-label="Current and proposed architecture status">
  <div class="rag-status-item">
    <strong>Current deployed proof</strong>
    <span>One <code>RagStack</code> proves the Bedrock path works. It is not the final architecture.</span>
  </div>
  <div class="rag-status-item">
    <strong>Proposed target</strong>
    <span>Two stacks across four planes: <code>IngestionStack</code> for evidence and indexing; <code>RetrievalStack</code> for query serving.</span>
  </div>
  <div class="rag-status-item">
    <strong>Historic / superseded</strong>
    <span>Older pre-gate plans and earlier architecture drafts are background only. Current docs and ADRs win.</span>
  </div>
  <div class="rag-status-item">
    <strong>Still verify</strong>
    <span>Confluence behavior, S3 Vectors target-account behavior, Bedrock Data Automation quality, CDK coverage, pricing, and real-query quality.</span>
  </div>
</div>

Read the architecture docs in this order:

1. [Visual architecture review](architecture-review-2026-07-12/index.html)
2. [Four planes](architecture-review-2026-07-12/planes.html)
3. [Target state](architecture-review-2026-07-12/target.html)
4. [Architecture options](architecture-review-2026-07-12/options.html)
5. [Implementation action plan](09_implementation_action_plan.md)

When a page mentions a pre-gate plan, bake-off-era skeleton, or old connector assumption, treat it as historic unless the same claim appears in the status tables above, `CLAUDE.md`, `AGENTS.md`, or an active ADR.

Before writing implementation code, confirm these decisions:

- The four-plane model is accepted: source sync, document processing and indexing, retrieval strategy, and serving.
- OpenSearch and other high standing-cost search platforms are out of the proposed architecture.
- The retrieval target is the S3 Vectors engine (chosen, ADR-0017); the legacy Managed Bedrock Knowledge Base runs until the cutover spot check passes.
- The first ingestion slice uses one approved GitLab repo and one diagram-heavy Confluence space through the custom-to-S3 path. If the space is text-only, treat native Confluence as a separate proof spike, not the default path.
- Jira remains live lookup for changing tickets. Curated Jira snapshots are optional and only for stable postmortems or runbooks.

Build the first vertical slice before expanding scope:

1. Create separate CDK `IngestionStack` and `RetrievalStack`.
2. Ingest one GitLab repo and one diagram-heavy Confluence space into raw S3 through the custom export path. If the space is text-only, treat native Confluence as a separate proof spike, not the default path.
3. Process text into normalized S3 objects and metadata sidecars.
4. Sync the normalized evidence into the Managed Knowledge Base baseline.
5. Expose `/query` through API Gateway REST and Lambda.
6. Return answers with citations, refusal status, trace IDs, audit logs, and cost guard checks.
7. The S3 Vectors engine is the chosen target (built in code); the legacy Managed KB path runs in parallel until the cutover spot check passes.

Do not start with the full multimodal system. Build the text-first path end to end, measure it, then add Bedrock Data Automation for images, diagrams, PDFs, audio, and video.

## Main Links

- [Documentation index](00_README.md)
- [Core architecture](01_architecture.md)
- [Architecture diagrams](02_architecture_diagrams.md)
- [Build plan](03_build_plan.md)
- [Implementation tickets](08_tickets.md)
- [Implementation action plan](09_implementation_action_plan.md)
- [Glossary](CONTEXT.md)
- [Visual architecture review](architecture-review-2026-07-12/index.html)

The visual architecture review is a static HTML report. The Markdown documentation is the source of truth for ongoing architecture changes.
