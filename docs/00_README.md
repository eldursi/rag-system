# RAG System Documentation Index

Start here.

This documentation describes an internal RAG system on AWS in `eu-west-1`.

Document status:

- Version: `v3.4`.
- Current deployed proof verified: 2026-06-23 (legacy `RagStack`, still live).
- Target architecture rethink: 2026-07-12; **owner decision locked 2026-07-14 (ADR-0017)**.
- **ADR-0017 target BUILT IN CODE 2026-07-16** on `feat/pre-gate-implementation` — `cdk synth`-clean, green through `npm run check` + Python tests, **not yet deployed**.
- Current proof: one deployed `RagStack` using Amazon Bedrock Managed Knowledge Base and agentic retrieval.
- Target design: four architecture planes, an S3 evidence spine, separate `IngestionStack` and `RetrievalStack`, and the **S3 Vectors engine** (classic `VECTOR` KB on S3 Vectors, Titan V2, `RetrieveAndGenerate` + `eu.` Haiku).

> **Superseded framing (read `docs/adr/0017` first):** earlier revisions of this file said a **measured accuracy/cost comparison decides** between Managed KB and S3 Vectors. **ADR-0017 replaced that gate with an owner choice:** the S3 Vectors path IS the production target; the legacy Managed KB keeps serving only until a ~30-question side-by-side **cutover spot check** passes, then it is deleted. Where the tables/prose below still say "measured challenger, not default until it wins," treat that as historical — the engine is chosen and built; the open gate is its first dev deploy, not a bake-off.

The short version: keep the deployed Bedrock proof running, but the final architecture is the two-stack **S3 Vectors engine**, now built in code and awaiting its first dev deploy. Ingestion is split from retrieval; GitLab (`.md` changes only) plus custom Confluence-to-S3 export for diagram-heavy or multimodal spaces feed the same S3 evidence spine. Native text-heavy Confluence is only a proof-only candidate; current AWS docs tie that connector to OpenSearch Serverless, so it is not part of the default target while OpenSearch is excluded for cost.

## Status Legend

| Status | Meaning |
|---|---|
| **Current deployed proof** | Exists today as one deployed `RagStack`. It proves the Bedrock path works, but it is not the recommended final architecture. |
| **Proposed target** | Recommended 2026-07-12 architecture. It splits the system into `IngestionStack` and `RetrievalStack` across four planes. It still needs implementation. |
| **Historic / superseded** | Older pre-gate plans, earlier architecture drafts, and stale implementation notes. Keep for context only; do not implement from them unless reconciled with current docs and ADRs. |
| **Excluded** | Deliberately not part of the proposed architecture. OpenSearch and other high standing-cost search platforms are excluded because the standing cost does not fit this system. |
| **Still verify** | Must be proven in the target AWS account before launch: Confluence behavior, S3 Vectors behavior, Bedrock Data Automation limits, pricing, and real-query quality. |

## Current vs Proposed

| Area | Current deployed proof | Proposed target |
|---|---|---|
| CDK boundary | One deployed `RagStack`. | Two stacks: `IngestionStack` and `RetrievalStack`. |
| Source sync | GitLab export to S3 is proven. Jira live lookup exists. | GitLab plus custom Confluence-to-S3 export for diagram-heavy or multimodal spaces feed the same S3 evidence spine. Native text-heavy Confluence is only a proof-only candidate and is not default while the documented path depends on OpenSearch Serverless. Jira changing tickets stay live; curated Jira snapshots are optional only for stable postmortems or runbooks. |
| Document processing | S3 data source ingestion proves the path for the seed corpus. | Text-first processing writes normalized S3 objects, metadata sidecars, exact identifiers, and tombstones. Bedrock Data Automation is added for useful multimodal content. |
| Retrieval | Managed Bedrock Knowledge Base, exact lookup, and agentic retrieval are the live baseline. | Managed Knowledge Base remains the baseline. S3 Vectors is a measured challenger on the same corpus and questions, not the default until it wins. |
| Serving | API Gateway REST, Query Lambda, DynamoDB cost guard, CloudWatch audit, IP allowlist, and Jira live adapter. | Same controlled `/query` boundary, but with retrieval strategy, citations, refusal, trace IDs, cost data, and evaluation outputs treated as first-class architecture. |

## 30-Second Summary

- Goal: colleagues ask natural-language questions and get grounded answers with citations.
- Current state: the single-stack Bedrock proof works against the live API.
- Target state: split the system into four planes and two CDK stacks.
- Main sources: GitLab and custom Confluence-to-S3 exports. Jira stays live lookup for changing tickets.
- Evidence spine: raw S3, normalized S3, metadata sidecars, manifests, tombstones, and exact-index records.
- Retrieval baseline: Managed Knowledge Base.
- Retrieval challenger: S3 Vectors, measured on the same corpus and questions.
- Access model: `/query` is an API Gateway REST API with an IP allowlist for MVP. No per-user SSO yet.
- Corpus rule: index only content approved for org-wide employee retrieval.
- Main risk: accuracy, freshness, citations, and cost must be measured on real questions before launch.
- Cost note: `MANAGED` agentic retrieval is expected to be flat API pricing. `CUSTOM` model planning is token-metered and likely too expensive for the current budget.
- Historic note: older pre-gate plans and earlier architecture drafts are retained for evidence, not as build instructions.

## The document set
1. **`00_README.md`** — this index.
2. **`01_architecture.md`** — the architecture: four planes, verified facts, CDK/IaC reality, kept/replaced/new, ports + terminology, tiered router, VERIFY caveats, references.
3. **`02_architecture_diagrams.md`** — updated Mermaid diagrams: four-plane architecture, source sync, document processing, retrieval strategy, serving, context, current proof, target split, and data flows.
4. **`03_build_plan.md`** — production cut: launch bar, three tracks, **execution order**, per-slice definition-of-done, slices 0–11, cost model, adversarial review, ratify list.
5. **`04_domain_model.md`** — ubiquitous language + invariants (sufficiency/merge now managed; routing/exact-lookup/cost stay ours).
6. **`05_agents_md.md`** — MkDocs-visible mirror of the root `AGENTS.md`: ambient invariants including the managed-KB specifics.
7. **`06_prompting_playbook.md`** — Composer prompting + GitLab CI enforcement (lint, fitness tests, `cdk diff`/manual-approval gates).
8. **`07_architecture_review_2026_07_12.html`** and **`architecture-review-2026-07-12/`** — visual architecture review, split into navigable HTML pages.
9. **`08_tickets.md`** — the 16 dependency-ordered implementation tickets (vertical tracer bullets).
10. **`09_implementation_action_plan.md`** — later-implementation action plan for the proposed `IngestionStack` + `RetrievalStack` architecture.
11. **`10_next_phase_vertical_slices.md`** — the active build plan (2026-07-14, ADR-0017): the S3 Vectors engine as production target, built as `IngestionStack` + `RetrievalStack`, with slice-0 live proofs first and a side-by-side cutover check before the Managed KB path is deleted.
12. **`11_s3_vectors_build_design.md`** — the detailed per-part engineering design for that build (stacks, sync state machine, adapter contract, cutover procedure, cost estimate, `[VERIFY]` register).

Other useful files:

- `../DEPLOY.md`: deploy runbook.
- `STEP0_CONSOLE_GATE.md`: AWS evidence checklist.
- `HANDOFF.md`: current implementation snapshot.
- `CLAUDE_CRITICAL_REVIEW_PROMPT.md`: prompt for the architecture review.
- `../CONTEXT.md`: domain glossary.
- `../CLAUDE.md`: Claude Code front door and decision ledger.
- `adr/`: architecture decision records. ADRs are authoritative when they conflict with prose.

## 2026-07-12 Rethink

The rethink changes the target architecture, not the fact that the current proof works.

Main decisions:

- Keep the live Managed Knowledge Base path as the baseline.
- Add S3 Vectors only as a measured challenger.
- Use the same corpus, metadata, answer policy, and real questions for both paths.
- Delete the losing retrieval path after the comparison.
- Split `RagStack` into `IngestionStack` and `RetrievalStack`.
- Use an LLM judge plus human review for real-query evaluation.

## Key Verified Facts

These facts are either proven locally/live in the current proof, or confirmed by AWS documentation. Claims that still need target-account proof remain in the next section.

- Managed Knowledge Base works in `eu-west-1`.
- S3 data source ingestion works.
- AWS Bedrock Knowledge Bases documents S3 and Confluence connectors. The same connector list does not include GitLab, so GitLab content must go through custom export into S3 unless AWS adds a connector later.
- AWS documentation says multimodal content is supported only with S3 and custom data sources for *classic* (customer-managed) knowledge bases; the classic Confluence connector is preview, Cloud-only, and documented as requiring OpenSearch Serverless. The *Managed Knowledge Base* now documents 7 native connectors including Confluence with a built-in multimodal parser (2026-07-13) — its multimodal behavior still needs target-account proof.
- S3 Vectors is GA in eu-west-1 (2026-07-13 fact-check), with native CloudFormation/CDK shapes (`S3_VECTORS` storage type + `AWS::S3Vectors` L1s in aws-cdk-lib ≥ 2.260.0). Bedrock KB on S3 Vectors is semantic-only, caps custom metadata at 1 KB / 35 keys per vector, and Bedrock reranking models are not available in eu-west-1 — see `01_architecture.md` Fact-Check Status and the ADR-0015 amendment.
- Runtime APIs used by the current proof are `Retrieve`, `StartIngestionJob`, and `AgenticRetrieveStream`.
- `MANAGED` agentic retrieval does not require customer model access.
- AWS APIs expose retrieval-time user context for access-aware retrieval, but the MVP does not rely on document-level ACL filtering because the indexed corpus must be employee-readable and `/query` has no per-user identity.

Fact-check sources to refresh before build decisions:

- [Amazon Bedrock data source connectors](https://docs.aws.amazon.com/bedrock/latest/userguide/data-source-connectors.html)
- [Amazon Bedrock Confluence connector](https://docs.aws.amazon.com/bedrock/latest/userguide/confluence-data-source-connector.html)
- [Amazon Bedrock multimodal Knowledge Bases](https://docs.aws.amazon.com/bedrock/latest/userguide/kb-multimodal.html)
- [Choosing a multimodal processing approach](https://docs.aws.amazon.com/bedrock/latest/userguide/kb-multimodal-choose-approach.html)
- [Amazon S3 Vectors](https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors.html)
- [CloudFormation Bedrock DataSourceConfiguration](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-properties-bedrock-datasource-datasourceconfiguration.html)
- [CloudFormation Bedrock KnowledgeBase StorageConfiguration](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-properties-bedrock-knowledgebase-storageconfiguration.html)
- [CloudFormation Bedrock KnowledgeBaseConfiguration](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-properties-bedrock-knowledgebase-knowledgebaseconfiguration.html)
- [Amazon Bedrock pricing](https://aws.amazon.com/bedrock/pricing/)

## Still Needs Verification

Do not treat these as finished:

- Confluence spaces, permissions, attachments, and delete behavior — including whether the Managed KB's native Confluence connector really handles multimodal content (its built-in parser is documented but unproven here).
- S3 Vectors live create/update/delete lifecycle, pricing, and Knowledge Base integration behavior in the target account (region availability and CFN/CDK shapes are doc-confirmed as of 2026-07-13).
- The Phase 2 metadata sidecar fitting the challenger's 1 KB / 35-key custom-metadata cap.
- The Haiku residency stance: `eu.` inference profile routes across EU regions — verify in-region invocation if strict eu-west-1 residency is required.
- Side-by-side accuracy and cost between Managed Knowledge Base and S3 Vectors.
- Final model IDs and inference profiles for any `CUSTOM` path.
- Real bill or Cost Explorer reconciliation before budget approval.

## Reading orders
- **Principal review (~40 min):** README → `01_architecture` → `02_diagrams` → `03_build_plan` adversarial review + ratify list.
- **Implementer:** README → `01` → `09_implementation_action_plan.md` → `06_playbook` + `05_agents_md` (set up build process) → `03` slices → `04` for language.

## What to do next

Before implementation, confirm five decisions:

1. The four-plane model is accepted: source sync, document processing/indexing, retrieval strategy, and serving/interaction.
2. OpenSearch and other high standing-cost search platforms stay out of the proposed architecture.
3. Managed Bedrock Knowledge Base is the baseline retrieval path.
4. S3 Vectors is a measured challenger, not the default until it wins on the same corpus and real questions.
5. Jira stays live lookup for changing tickets; curated Jira snapshots are optional and only for stable postmortems or runbooks.

The first implementation slice should be text-first:

1. Create separate CDK `IngestionStack` and `RetrievalStack`.
2. Ingest one approved GitLab repo and one diagram-heavy Confluence space into raw S3 through the custom export path. If the space is text-only, treat native Confluence as a separate proof spike, not the default path.
3. Process text into normalized S3 objects and `.metadata.json` sidecars.
4. Sync the normalized evidence into the Managed Knowledge Base baseline.
5. Expose `/query` through API Gateway REST and Lambda.
6. Return answers with citations, refusal status, trace IDs, audit logs, and cost guard checks.
7. Add S3 Vectors as the challenger after the baseline path works end to end.

Do not start with the full multimodal system. Add Bedrock Data Automation for images, diagrams, PDFs, audio, and video after the text-first path is working and measurable.

## Conventions
- eu-west-1 only; OpenSearch not used; CDK TypeScript; ingestion Python.
- MVP `/query` access = REST API resource-policy IP allowlist only; no HTTP API + WAF IP gate.
- Retrieval core = Managed Knowledge Base path as live baseline + S3 Vectors challenger measured behind `RetrievalPort`; app layer decoupled behind ports.
- Diagrams are Mermaid — render in GitHub/wikis/Cursor; ask for a pre-rendered PDF if your viewer doesn't.
- Earlier documents (`rag_architecture_v2.md`, `rag_architecture_v3_managed_kb.md`, the eu-west-1 appendix, old pre-gate plans, etc.) are **historic / superseded**. They are retained for evidence only; implement from the current docs, active ADRs, `CLAUDE.md`, and `AGENTS.md`.
