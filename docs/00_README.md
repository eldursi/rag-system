# RAG System Documentation Index

> **Current-state notice (2026-09-23).** This index preserves historical deployment evidence; it
> does not prove the current branch is deployed in any destination account. The current code target
> is `RagIngestionStack` + `RagRetrievalStack` in `eu-west-1`, with text-only source ingestion by
> default, a 28-hour freshness/pause gate, explicit trusted origins, Node 24 query deadline
> handling, and a default agentic cap of 10/day. Start with
> [`NEXT_AGENT_HANDOFF.md`](NEXT_AGENT_HANDOFF.md) for current status and
> [`01_architecture.md`](01_architecture.md) for the reconciled architecture. Treat historical
> “live” assertions below as evidence to re-check in the destination account.

Start here.

This documentation describes an internal RAG system on AWS in `eu-west-1`.

Document status:

- Version: `v3.4`.
- Current deployed proof verified: 2026-06-23 (legacy `RagStack`, still live).
- Target architecture rethink: 2026-07-12; **owner decision locked 2026-07-14 (ADR-0017)**.
- **ADR-0017 target DEPLOYED & LIVE-VERIFIED IN DEV 2026-07-28** (shared account 284455008985, eu-west-1): `RagIngestionStack` + `RagRetrievalStack`. `/query` returns grounded cited answers + honest refusals; freshness, deprecation suppression, and the kill-switch are proven live. Generation on **Claude Sonnet 4.5** (Haiku 4.5 access not yet enabled). Evidence: `STEP0_CONSOLE_GATE.md`; path to production: `15_production_readiness.md`; AWS best-practice review: `16_aws_architecture_review.md`.
- Current proof: the legacy `RagStack` (Managed KB) also still runs, in parallel until the cutover spot check passes.

!!! warning "This page predates the destination-account trial workstream"
    The cutover spot check is the remaining gate for the **legacy-to-S3-Vectors architecture
    switch** in the shared dev account. It is **not** the only remaining work. The owner-confirmed
    experimental-trial plan ([final improvements plan](plans/final-improvements-plan.md)) carries
    slices P0-P8b, and the 2026-09-23 final review found seven defects whose repairs are recorded
    as [D-27 to D-30](decision-log.md). Read the [project board](PROJECT-PLAN.md) for actual
    status before drawing any go/no-go conclusion from this page.

- Target design (now deployed in dev): four architecture planes, an S3 evidence spine, separate `IngestionStack` and `RetrievalStack`, and the **S3 Vectors engine** (classic `VECTOR` KB on S3 Vectors, Titan V2, `RetrieveAndGenerate` + `eu.` Claude).

The short version: the two-stack **S3 Vectors engine** is now live in dev and functionally proven; the legacy Bedrock Managed-KB proof runs alongside until the ~30-question cutover spot check passes, then is deleted. Ingestion is split from retrieval; GitLab (`.md` changes only) plus custom Confluence-to-S3 export for diagram-heavy or multimodal spaces feed the same S3 evidence spine. Remaining work is the production launch (real account, model access, real approved data, refusal/eval calibration, cutover) **plus the destination-account experimental trial** - see the [project board](PROJECT-PLAN.md) and [final improvements plan](plans/final-improvements-plan.md). `15_production_readiness.md` predates that workstream and its checklist is incomplete.

## Live endpoints (dev)

Deployed to the shared dev account `284455008985`, eu-west-1 (first dev deploy 2026-07-28; IDs change on each recreate - read live from stack outputs). `/query` is **IP-allowlisted** (ADR-0009) - a request from a non-allowlisted IP gets `403`.

| Surface | URL | Stack |
|---|---|---|
| **`/query` API** | `https://zciuki7m21.execute-api.eu-west-1.amazonaws.com/prod/` | `RagRetrievalStack` (`QueryApiEndpoint` output) |
| **Docs site** | https://dmrk48kaxes01.cloudfront.net/ | `RagDocsStack` (CloudFront) |
| **Standalone chat app** | https://d2d74m9yuabw9c.cloudfront.net/ | `RagWebStack` (CloudFront) |

Read the current values live instead of trusting this table:
```bash
aws cloudformation describe-stacks --stack-name RagRetrievalStack --region eu-west-1 \
  --query "Stacks[0].Outputs[?contains(OutputKey,'QueryApiEndpoint')].OutputValue" --output text
```
Generation currently runs on **Claude Sonnet 4.5** (Haiku 4.5 model access not yet enabled). Live deploy evidence: `STEP0_CONSOLE_GATE.md`.

## Status Legend

| Status | Meaning |
|---|---|
| **Current deployed proof** | Exists today as one deployed `RagStack`. It proves the Bedrock path works, but it is not the recommended final architecture. |
| **Target architecture** | The 2026-07-12 four-plane architecture, split into `RagIngestionStack` and `RagRetrievalStack` (D-21 namespacing). **Chosen (ADR-0017), built in code, and now DEPLOYED TO DEV (first dev deploy 2026-07-28, live-verified; see `STEP0_CONSOLE_GATE.md`).** The remaining open work **for the architecture switch** is the ~30-question cutover spot check, then deleting the legacy `RagStack`. That is not the whole remaining work - see the trial slices on the [project board](PROJECT-PLAN.md). |
| **Historic / superseded** | Older pre-gate plans, earlier architecture drafts, and stale implementation notes. Keep for context only; do not implement from them unless reconciled with current docs and ADRs. |
| **Excluded** | Deliberately not part of the proposed architecture. OpenSearch and other high standing-cost search platforms are excluded because the standing cost does not fit this system. |
| **Still verify** | Must be proven in the target AWS account before launch: Confluence behavior, S3 Vectors behavior, Bedrock Data Automation limits, pricing, and real-query quality. |

## Live Today vs Target Architecture

*"Live today" = the legacy `RagStack` still serves production. "Target" = the chosen architecture (ADR-0017), **built in code and deployed to DEV (2026-07-28, live-verified)**; the cutover to replace the legacy path is the remaining gate.*


| Area | Current deployed proof | Target architecture |
|---|---|---|
| CDK boundary | One deployed `RagStack`. | Two stacks: `IngestionStack` and `RetrievalStack`. |
| Source sync | GitLab export to S3 is proven. Jira live lookup exists. | GitLab plus custom Confluence-to-S3 export for diagram-heavy or multimodal spaces feed the same S3 evidence spine. Native text-heavy Confluence is only a proof-only candidate and is not default while the documented path depends on OpenSearch Serverless. Jira changing tickets stay live; curated Jira snapshots are optional only for stable postmortems or runbooks. |
| Document processing | S3 data source ingestion proves the path for the seed corpus. | Text-first processing writes normalized S3 objects, metadata sidecars, exact identifiers, and tombstones. Bedrock Data Automation is added for useful multimodal content. |
| Retrieval | Managed Bedrock Knowledge Base, exact lookup, and agentic retrieval are the live baseline. | **S3 Vectors is the chosen target engine (ADR-0017), built in code behind `RetrievalPort`.** The legacy Managed KB runs in parallel only until the ~30-question cutover spot check passes, then it is deleted - no measured bake-off. |
| Serving | API Gateway REST, Query Lambda, DynamoDB cost guard, CloudWatch audit, IP allowlist, and Jira live adapter. | Same controlled `/query` boundary, but with retrieval strategy, citations, refusal, trace IDs, cost data, and evaluation outputs treated as first-class architecture. |

## 30-Second Summary

- Goal: colleagues ask natural-language questions and get grounded answers with citations.
- Current state: the single-stack Bedrock proof works against the live API.
- Target state: split the system into four planes and two CDK stacks.
- Main sources: GitLab and custom Confluence-to-S3 exports. Jira stays live lookup for changing tickets.
- Evidence spine: raw S3, normalized S3, metadata sidecars, manifests, tombstones, and exact-index records.
- Retrieval target (chosen, ADR-0017): the S3 Vectors engine, built in code and deployed to dev (2026-07-28, live-verified); cutover to prod is the remaining gate.
- Legacy retrieval: Managed Knowledge Base - still live, deleted once the cutover spot check passes.
- Access model: `/query` is an API Gateway REST API with an IP allowlist for MVP. No per-user SSO yet.
- Corpus rule: index only content approved for org-wide employee retrieval.
- Main risk: accuracy, freshness, citations, and cost must be measured on real questions before launch.
- Cost note: `MANAGED` agentic retrieval is expected to be flat API pricing. `CUSTOM` model planning is token-metered and likely too expensive for the current budget.
- Historic note: older pre-gate plans and earlier architecture drafts are retained for evidence, not as build instructions.

## The document set
1. **`00_README.md`** - this index.
2. **`01_architecture.md`** - the architecture: four planes, verified facts, CDK/IaC reality, kept/replaced/new, ports + terminology, tiered router, VERIFY caveats, references.
3. **`02_architecture_diagrams.md`** - updated Mermaid diagrams: four-plane architecture, source sync, document processing, retrieval strategy, serving, context, current proof, target split, and data flows.
4. **`03_build_plan.md`** - production cut: launch bar, three tracks, **execution order**, per-slice definition-of-done, slices 0–11, cost model, adversarial review, ratify list.
5. **`04_domain_model.md`** - ubiquitous language + invariants (sufficiency/merge now managed; routing/exact-lookup/cost stay ours).
6. **`05_agents_md.md`** - MkDocs-visible mirror of the root `AGENTS.md`: ambient invariants including the managed-KB specifics.
7. **`06_prompting_playbook.md`** - Composer prompting + the intended GitLab CI gate (lint, fitness tests, `cdk diff`/manual-approval). Its pipeline listing is illustrative: the real `.gitlab-ci.yml` differs, and no pipeline has executed yet (the project URL is still a placeholder), so this is a design, not an enforced gate.
8. **`07_architecture_review_2026_07_12.html`** and **`architecture-review-2026-07-12/`** - visual architecture review, split into navigable HTML pages.
9. **`08_tickets.md`** - the 16 dependency-ordered implementation tickets (vertical tracer bullets).
10. **`09_implementation_action_plan.md`** - later-implementation action plan for the proposed `IngestionStack` + `RetrievalStack` architecture.
11. **`10_next_phase_vertical_slices.md`** - the active build plan (2026-07-14, ADR-0017): the S3 Vectors engine as production target, built as `IngestionStack` + `RetrievalStack`, with slice-0 live proofs first and a side-by-side cutover check before the Managed KB path is deleted.
12. **`11_s3_vectors_build_design.md`** - the detailed per-part engineering design for that build (stacks, sync state machine, adapter contract, cutover procedure, cost estimate, `[VERIFY]` register).
13. **`12_production_deployment.md`** - deploy the S3 Vectors engine to a **separate production account** (bootstrap, model access, `env=prod` RETAIN + termination protection, secrets, prod safeguards).
14. **`13_connecting_data_sources.md`** - connect **GitLab** (repos/token/webhook), **Confluence** (spaces/creds/multimodal), and the **Jira** live tier.
15. **`14_rag_quality_roadmap.md`** - prioritized retrieval/answer-quality improvements (R1–R9) for the managed KB; R1 (deterministic refusal) is DONE.
16. **`15_production_readiness.md`** - the launch plan: scorecard, definition-of-done checklist, phased path (owner-gated vs autonomous). **It predates D-26 (2026-09-22) and carries its own warning saying so - for "what's left" TODAY, start at the [board](PROJECT-PLAN.md), which is authoritative for status.** This page is still the right read for the phasing and the definition of done.
17. **`16_aws_architecture_review.md`** - scorecard vs AWS's canonical RAG best practices (Well-Architected GenAI Lens, Bedrock KB, SRA); where we're on-pattern vs the two real gaps.

**Planning & status** (kept current as work lands):
- `PROJECT-PLAN.md`: the execution board (Epics 1–4 deploy path, H hardening, E eval, S backlog) - single source of truth for *progress*.
- `decision-log.md`: lightweight numbered log (D-01…) for sub-ADR decisions + live findings.
- `plans/`: per-feature "proposal, not yet built" docs (e.g. shadcn query console, multi-turn chat).
- `NEXT_AGENT_HANDOFF.md`: current branch status, validation, remaining work and the no-deployment boundary for a successor agent.
- `HANDOFF.md`: historical implementation snapshot.

**Operations & deployment:**
- `manual-cdk-deployment.md`: human-operated deployment runbook, including the safe dev CDK path, the protected production path, and a principal-engineer review.
- `../DEPLOY.md`: day-to-day / dev deploy reference. `RUNBOOK.md`: ops (kill-switch, alarms, re-ingest, rollback).
- `STEP0_CONSOLE_GATE.md`: live AWS deploy evidence.

**Reference:**
- `../CONTEXT.md`: domain glossary. `../CLAUDE.md`: Claude Code front door + decision ledger.
- `CLAUDE_CRITICAL_REVIEW_PROMPT.md`: architecture-review prompt.
- `adr/`: architecture decision records. ADRs are authoritative when they conflict with prose.

## 2026-07-12 Rethink

The rethink changes the target architecture, not the fact that the current proof works.

Main decisions:

- The S3 Vectors engine is the chosen retrieval target (ADR-0017), built in code.
- Keep the legacy Managed Knowledge Base path running only until the cutover spot check passes, then delete it.
- Use the same frozen corpus, metadata, answer policy, and real questions for both paths during the cutover check.
- Delete the losing retrieval path after the comparison.
- Split `RagStack` into `IngestionStack` and `RetrievalStack`.
- Use an LLM judge plus human review for real-query evaluation.

## Key Verified Facts

These facts are either proven locally/live in the current proof, or confirmed by AWS documentation. Claims that still need target-account proof remain in the next section.

- Managed Knowledge Base works in `eu-west-1`.
- S3 data source ingestion works.
- AWS Bedrock Knowledge Bases documents S3 and Confluence connectors. The same connector list does not include GitLab, so GitLab content must go through custom export into S3 unless AWS adds a connector later.
- AWS documentation says multimodal content is supported only with S3 and custom data sources for *classic* (customer-managed) knowledge bases; the classic Confluence connector is preview, Cloud-only, and documented as requiring OpenSearch Serverless. The *Managed Knowledge Base* now documents 7 native connectors including Confluence with a built-in multimodal parser (2026-07-13) - its multimodal behavior still needs target-account proof.
- S3 Vectors is GA in eu-west-1 (2026-07-13 fact-check), with native CloudFormation/CDK shapes (`S3_VECTORS` storage type + `AWS::S3Vectors` L1s in aws-cdk-lib ≥ 2.260.0). Bedrock KB on S3 Vectors is semantic-only, caps custom metadata at **1 KB total custom metadata / 35 keys per vector** when used via Bedrock Knowledge Bases (the looser raw-service limits - 2 KB filterable / 40 KB total / 50 keys - do not apply here; D-25 amendment 2026-09-24), and Bedrock reranking models are not available in eu-west-1 - see `01_architecture.md` Fact-Check Status and the ADR-0015 amendment.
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

- Confluence spaces, permissions, attachments, and delete behavior - including whether the Managed KB's native Confluence connector really handles multimodal content (its built-in parser is documented but unproven here).
- S3 Vectors live create/update/delete lifecycle, pricing, and Knowledge Base integration behavior in the target account (region availability and CFN/CDK shapes are doc-confirmed as of 2026-07-13).
- The metadata sidecar fitting the S3 Vectors engine's **1 KB total / 35-key** custom-metadata cap (D-25 amendment 2026-09-24).
- The Haiku residency stance: `eu.` inference profile routes across EU regions - verify in-region invocation if strict eu-west-1 residency is required.
- The ~30-question cutover spot check between the legacy Managed Knowledge Base and the S3 Vectors engine (ADR-0017 - qualitative go/no-go, not a measured bake-off).
- Final model IDs and inference profiles for any `CUSTOM` path.
- Real bill or Cost Explorer reconciliation before budget approval.

## Reading orders
- **Principal review (~40 min):** README → `01_architecture` → `02_diagrams` → `03_build_plan` adversarial review + ratify list.
- **Implementer:** README → `01` → `09_implementation_action_plan.md` → `06_playbook` + `05_agents_md` (set up build process) → `03` slices → `04` for language.

## What to do next

**Updated 2026-07-28:** the "before implementation" framing below is largely done - the two-stack
S3 Vectors engine (`RagIngestionStack` + `RagRetrievalStack`, custom Confluence-to-S3 export, BDA
attachment extraction, `/query` + citations/refusal/trace/audit/cost-guard) is built, green through
`pnpm run check` + Python tests, and **deployed & live-verified in dev (2026-07-28,
`STEP0_CONSOLE_GATE.md`)**. The decisions that still stand
as accepted constraints: the four-plane model; OpenSearch stays out; Jira stays live lookup for
changing tickets. The retrieval decision is settled - **S3 Vectors is the chosen target (ADR-0017),
not a measured challenger.**

The real next steps (see `docs/10_next_phase_vertical_slices.md`):

1. ~~**First dev deploy** of `RagIngestionStack` + `RagRetrievalStack`~~ - **DONE 2026-07-28**, live
   proof in `STEP0_CONSOLE_GATE.md`: S3 Vectors KB create/update/delete lifecycle, the `eu.`
   inference-profile ARN, and the metadata sidecar vs the binding **1 KB / 35-key** Bedrock-KB cap
   (D-25 amendment 2026-09-24). Still owner-gated:
   **Haiku 4.5 model access - generation currently runs on Sonnet 4.5**, not the documented Haiku.
2. **Real sources:** point ingestion at approved GitLab repos (`.md` changes only) + selected
   Confluence spaces with source-owner sign-off; real office/VPN CIDRs on the allowlist.
3. **Cutover spot check (ADR-0017):** ~30 real questions across both `/query`s on identical frozen
   corpus; owner go/no-go; on go, flip the endpoint and delete the legacy `RagStack`.
4. **After cutover:** first-bill reconciliation; the eval harness (ADR-0002) before org-wide rollout.

## Conventions
- eu-west-1 only; OpenSearch not used; CDK TypeScript; ingestion Python.
- MVP `/query` access = REST API resource-policy IP allowlist only; no HTTP API + WAF IP gate.
- Retrieval core = the chosen S3 Vectors engine (ADR-0017) + the legacy Managed KB path, both behind `RetrievalPort` (now a real seam), selected by `RETRIEVAL_BACKEND`; app layer decoupled behind ports.
- Diagrams are Mermaid - render in GitHub/wikis/Cursor; ask for a pre-rendered PDF if your viewer doesn't.
- Earlier documents (`rag_architecture_v2.md`, `rag_architecture_v3_managed_kb.md`, the eu-west-1 appendix, old pre-gate plans, etc.) are **historic / superseded**. They are retained for evidence only; implement from the current docs, active ADRs, `CLAUDE.md`, and `AGENTS.md`.
