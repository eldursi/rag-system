# RAG System Documentation Index

> **Current-state notice (2026-11-18).** This index describes the repository as of the 2026-11 review. Current status: [`docs/decision-log.md`](decision-log.md) (D-45 onwards). Deployment evidence below is dated and does not prove any account is deployed now; re-check it in the destination account.

Start here.

This documentation describes an internal RAG system on AWS in `eu-west-1`.

Document status:

- Version: `v3.4`.
- Target architecture rethink: 2026-07-12; **owner decision locked 2026-07-14 (ADR-0017)**.
- ADR-0017 target: `RagIngestionStack` + `RagRetrievalStack` first deployed and live-verified in dev on 2026-07-28 (dated evidence: `docs/archive/STEP0_CONSOLE_GATE.md`). They were last redeployed to dev on 2026-11-18 ([live proof](live-proof-2026-11-18.md)). The generation model is configuration (`modelArn`, D-45); the dev default is Claude Haiku 4.5; Sonnet 4.5 is Legacy and refused (D-52).
- The legacy `RagStack` (Managed KB) still exists in `infra/app.ts` until ticket 25 deletes it. It synthesizes only with `--context legacyStack=true` (D-105), and it is not deployed in the dev account ([managed-services review](research/managed-services-review-2026-11-18.md)).

!!! warning "This page predates the destination-account trial workstream"
    The cutover spot check is the remaining gate for the **legacy-to-S3-Vectors architecture
    switch** in the shared dev account. It is **not** the only remaining work. The owner-confirmed
    experimental-trial plan ([final improvements plan](archive/plans/final-improvements-plan.md)) carries
    slices P0-P8b, and the 2026-09-23 final review found seven defects whose repairs are recorded
    as [D-27 to D-30](decision-log.md). Read the [decision log](decision-log.md) for actual
    status before drawing any go/no-go conclusion from this page.

- Target design (now deployed in dev): four architecture planes, an S3 evidence spine, separate `IngestionStack` and `RetrievalStack`, and the **S3 Vectors engine** (classic `VECTOR` KB on S3 Vectors, Titan V2, `RetrieveAndGenerate` + `eu.` Claude).

The short version: the two-stack **S3 Vectors engine** is now live in dev and functionally proven. The legacy Bedrock Managed-KB code is not deployed; it stays in the repository until the cutover decision, then ticket 25 deletes it. Ingestion is split from retrieval; GitLab (`.md` changes only) plus custom Confluence-to-S3 page-text export feed the same S3 evidence spine. Remaining work is the production launch (real account, model access, real approved data, refusal/eval calibration, cutover) **plus the destination-account experimental trial** - see the [decision log](decision-log.md) and [final improvements plan](archive/plans/final-improvements-plan.md). `docs/archive/15_production_readiness.md` predates that workstream and its checklist is incomplete.

## Live endpoints (dev)

Dev URLs and ids change on each recreate; they are not recorded here. Read them from the stack outputs:
`QueryApiEndpoint` on `RagRetrievalStack`, and the CloudFront URL on `RagDocsStack` when deployed. `/query` is **public and unauthenticated** (ADR-0019); Backstage is the intended route, not an enforced boundary.

```bash
aws cloudformation describe-stacks --stack-name RagRetrievalStack --region eu-west-1 \
  --query "Stacks[0].Outputs[?contains(OutputKey,'QueryApiEndpoint')].OutputValue" --output text
```
The generation model is configuration (`modelArn`, D-45). The dev default is Claude Haiku 4.5 (Active). Sonnet 4.5 is Legacy and Bedrock refuses it (D-45, D-52).

## Status Legend

| Status | Meaning |
|---|---|
| **Current deployed proof** | What runs in the dev account today: `RagIngestionStack` and `RagRetrievalStack`, last redeployed on 2026-11-18. The legacy `RagStack` is not deployed. |
| **Target architecture** | The 2026-07-12 four-plane architecture, split into `RagIngestionStack` and `RagRetrievalStack` (D-21 namespacing). **Chosen (ADR-0017), built in code, and now DEPLOYED TO DEV (first dev deploy 2026-07-28, live-verified; see `docs/archive/STEP0_CONSOLE_GATE.md`).** The remaining open work **for the architecture switch** is the ~30-question cutover spot check, then deleting the legacy `RagStack`. That is not the whole remaining work - see the trial slices on the [project board](archive/PROJECT-PLAN.md). |
| **Historic / superseded** | Older pre-gate plans, earlier architecture drafts, and stale implementation notes. Keep for context only; do not implement from them unless reconciled with current docs and ADRs. |
| **Excluded** | Deliberately not part of the proposed architecture. OpenSearch and other high standing-cost search platforms are excluded because the standing cost does not fit this system. |
| **Still verify** | Must be proven in the target AWS account before launch: Confluence behavior, S3 Vectors behavior, pricing, and real-query quality. |

## Live Today vs Target Architecture

*"Live today" = what runs in the dev account after the 2026-11-18 redeploy. No production account is deployed. "Target" = the chosen architecture (ADR-0017). The dev account now runs the target stacks; a real source sync, the golden set (ticket 13) and the cutover decision (ticket 25) remain.*


| Area | Current deployed proof | Target architecture |
|---|---|---|
| CDK boundary | `RagIngestionStack` and `RagRetrievalStack` in dev. The legacy `RagStack` is not deployed. | Two stacks: `IngestionStack` and `RetrievalStack`. |
| Source sync | Only the seed sample corpus is indexed. The sync workflow runs; with no token the GitLab export fails with HTTP 401 and the workflow cleans up. A real GitLab or Confluence sync is not proven. | GitLab plus custom Confluence-to-S3 page-text export feed the same S3 evidence spine. Native text-heavy Confluence is only a proof-only candidate and is not default while the documented path depends on OpenSearch Serverless. There is no Jira tier (D-47). |
| Document processing | The seed corpus is indexed in the S3 Vectors KB (11/11 documents). | Text-first processing writes normalized S3 objects, metadata sidecars, exact identifiers, and tombstones. Attachment capture and Bedrock Data Automation were deleted (D-71); ingestion is text only. |
| Retrieval | The S3 Vectors engine: `RetrieveAndGenerate` with Haiku 4.5 through a tagged application inference profile, the input-output guardrail, and exact lookup for `related` links. | **S3 Vectors is the chosen target engine (ADR-0017), built in code behind `AnswerGenerationPort` (D-68).** The legacy Managed KB runs in parallel only until the ~30-question cutover spot check passes, then it is deleted - no measured bake-off. |
| Serving | API Gateway REST in mode `none`, Query Lambda, DynamoDB cost guard, CloudWatch audit, feedback. | Same controlled `/query` boundary, but with retrieval strategy, citations, refusal, trace IDs, cost data, and evaluation outputs treated as first-class architecture. |

## 30-Second Summary

- Goal: colleagues ask natural-language questions and get grounded answers with citations.
- Current state: the two-stack S3 Vectors engine is deployed to dev and proved on 2026-11-18 ([live proof](live-proof-2026-11-18.md)); the legacy `RagStack` stays in code until ticket 25.
- Target state: split the system into four planes and two CDK stacks.
- Main sources: GitLab and custom Confluence-to-S3 exports.
- Evidence spine: raw S3, normalized S3, metadata sidecars, sync state, tombstones, and exact-index records.
- Retrieval target (chosen, ADR-0017): the S3 Vectors engine, built in code and deployed to dev (first 2026-07-28, last 2026-11-18); a production deploy is still open.
- Legacy retrieval: Managed Knowledge Base - in code only, not deployed; ticket 25 deletes it after the cutover decision.
- Access model: `/query` is an API Gateway REST API. Mode `none` (default) is public (ADR-0019; the IP allowlist was removed); mode `secret-header` accepts only the shared secret that the Backstage backend plugin sends (ADR-0020). No per-user SSO.
- Backstage: a chat widget and page (`@internal/plugin-rag`) plus a backend plugin (`@internal/plugin-rag-backend`) that checks sign-in and forwards to the API (D-90 to D-93).
- Corpus rule: index only content approved for org-wide employee retrieval.
- Main risk: accuracy, freshness, citations, and cost must be measured on real questions before launch.
- Cost note: the S3 Vectors engine pays per model token for each `RetrieveAndGenerate` answer, which is why every question counts against the daily cap. Flat `MANAGED` agentic pricing applies only to the legacy path.
- Historic note: older pre-gate plans and earlier architecture drafts are retained for evidence, not as build instructions.

## The document set
1. **`00_README.md`** - this index.
2. **`01_architecture.md`** - the architecture: four planes, verified facts, CDK/IaC reality, kept/replaced/new, ports + terminology, the query router (one lane since D-53), VERIFY caveats, references.
3. **`02_architecture_diagrams.md`** - updated Mermaid diagrams: four-plane architecture, source sync, document processing, retrieval strategy, serving, context, current proof, target split, and data flows.
4. **`docs/archive/03_build_plan.md`** - production cut: launch bar, three tracks, **execution order**, per-slice definition-of-done, slices 0–11, cost model, adversarial review, ratify list.
5. **`04_domain_model.md`** - ubiquitous language + invariants (sufficiency/merge now managed; routing/exact-lookup/cost stay ours).
6. **`../AGENTS.md`** (repo root, not on this site) - ambient agent rules. The `docs/05` mirror was deleted (D-64).
7. **`06_prompting_playbook.md`** - Composer prompting + the intended GitLab CI gate (lint, fitness tests, `cdk diff`/manual-approval). Its pipeline listing is illustrative: the real `.gitlab-ci.yml` differs, and no pipeline has executed yet (the project URL is still a placeholder), so this is a design, not an enforced gate. The real pipeline is described in **`ci-pipeline.md`** (D-103).
8. **`docs/archive/07_architecture_review_2026_07_12.html`** and **`docs/archive/architecture-review-2026-07-12/`** - visual architecture review, split into navigable HTML pages.
9. **`docs/archive/08_tickets.md`** - the 16 dependency-ordered implementation tickets (vertical tracer bullets).
10. **`docs/archive/09_implementation_action_plan.md`** - later-implementation action plan for the proposed `IngestionStack` + `RetrievalStack` architecture.
11. **`docs/archive/10_next_phase_vertical_slices.md`** - the active build plan (2026-07-14, ADR-0017): the S3 Vectors engine as production target, built as `IngestionStack` + `RetrievalStack`, with slice-0 live proofs first and a side-by-side cutover check before the Managed KB path is deleted.
12. **`docs/archive/11_s3_vectors_build_design.md`** - the detailed per-part engineering design for that build (stacks, sync state machine, adapter contract, cutover procedure, cost estimate, `[VERIFY]` register).
13. **`12_production_deployment.md`** - deploy the S3 Vectors engine to a **separate production account** (bootstrap, model access, `env=prod` RETAIN + termination protection, secrets, prod safeguards).
14. **`13_connecting_data_sources.md`** - connect **GitLab** (repos/token; the push webhook is design only, D-77) and **Confluence** (spaces/creds).
15. **`14_rag_quality_roadmap.md`** - prioritized retrieval/answer-quality improvements (R1–R9) for the managed KB; R1 (deterministic refusal) is DONE.
16. **`docs/archive/15_production_readiness.md`** - the launch plan: scorecard, definition-of-done checklist, phased path (owner-gated vs autonomous). **It predates D-26 (2026-09-22) and carries its own warning saying so - for "what's left" TODAY, start at the [decision log](decision-log.md); this page is archived.** This page is still the right read for the phasing and the definition of done.
17. **`docs/archive/16_aws_architecture_review.md`** - scorecard vs AWS's canonical RAG best practices (Well-Architected GenAI Lens, Bedrock KB, SRA); where we're on-pattern vs the two real gaps.

**Planning & status** (kept current as work lands):
- `docs/archive/PROJECT-PLAN.md`: the archived execution board (2026-09-24). Progress now lives in `decision-log.md` and the ticket `Status:` lines under `.scratch/`.
- `decision-log.md`: lightweight numbered log (D-01…) for sub-ADR decisions + live findings.
- `plans/`: per-feature "proposal, not yet built" docs (e.g. shadcn query console, multi-turn chat).
- `docs/archive/NEXT_AGENT_HANDOFF.md`: archived branch handoff (2026-09-28).
- `docs/archive/HANDOFF.md`: historical implementation snapshot.

**Operations & deployment:**
- `deploy-to-a-new-aws-account.md`: the deployer runbook for a new AWS account (start here).
- `live-proof-2026-11-18.md`: what the first dev deploy proved, and how to repeat each check.
- `system/failure-modes.md`: what can fail, what catches it, and which D-entry closed it.
- `system/data-flow-inventory.md`: where each kind of data (questions, audit records, corpus copies) lives, in which Region, and for how long.
- `ci-pipeline.md`: the GitLab CI jobs, gates, variables and the local checks that match them (D-103).
- `frontend/packages/backstage-plugin-rag/README.md` (repo, not on this site): the Backstage install guide for both plugins.
- `bruno/README.md` (repo, not on this site): the Bruno collection to call the API by hand.
- `manual-cdk-deployment.md`: human-operated deployment runbook, including the safe dev CDK path, the protected production path, and a principal-engineer review.
- `../DEPLOY.md`: day-to-day / dev deploy reference. `RUNBOOK.md`: ops (kill-switch, alarms, re-ingest, rollback).
- `docs/archive/STEP0_CONSOLE_GATE.md`: live AWS deploy evidence.

**Reference:**
- `../CONTEXT.md`: domain glossary. `../CLAUDE.md`: imports `../AGENTS.md`, the source of the agent rules.
- `system/architecture.md`: the code-grounded reference, file by file.
- `../contracts/query-lambda-env.contract.json` (repo, not on this site): every query Lambda environment variable, its default and the context key that sets it (D-104).
- `docs/archive/CLAUDE_CRITICAL_REVIEW_PROMPT.md`: architecture-review prompt.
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
- Runtime APIs used: `StartIngestionJob` (both engines), `RetrieveAndGenerate` (the S3 Vectors engine, D-68) and `AgenticRetrieveStream` (the legacy Managed KB engine only; plain `Retrieve` mode was removed, D-68). The Converse experiment (D-100, off by default) uses `Retrieve`, `Converse`, and `Rerank` in eu-central-1, the only EU Region with Rerank.
- CloudFormation has no tier setting for the contextual-grounding filter, so grounding stays Classic when `guardrailTier=standard` (D-99).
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

- Confluence spaces, permissions and delete behavior. Attachments are not exported (D-71).
- S3 Vectors live create/update/delete lifecycle, pricing, and Knowledge Base integration behavior in the target account (region availability and CFN/CDK shapes are doc-confirmed as of 2026-07-13).
- The metadata sidecar fitting the S3 Vectors engine's **1 KB total / 35-key** custom-metadata cap (D-25 amendment 2026-09-24).
- The Haiku residency stance: `eu.` inference profile routes across EU regions - verify in-region invocation if strict eu-west-1 residency is required.
- The ~30-question cutover spot check between the legacy Managed Knowledge Base and the S3 Vectors engine (ADR-0017 - qualitative go/no-go, not a measured bake-off).
- Final model IDs and inference profiles for any `CUSTOM` path.
- Real bill or Cost Explorer reconciliation before budget approval.

## Reading orders
- **Principal review (~40 min):** README → `01_architecture` → `02_diagrams` → `03_build_plan` adversarial review + ratify list.
- **Implementer:** README → `01` → `docs/archive/09_implementation_action_plan.md` → `06_playbook` + `AGENTS.md` (set up build process) → `03` slices → `04` for language.

## What to do next

**Updated 2026-07-28:** the "before implementation" framing below is largely done - the two-stack
S3 Vectors engine (`RagIngestionStack` + `RagRetrievalStack`, custom Confluence-to-S3 export,
`/query` + citations/refusal/trace/audit/cost-guard) is built, green through
`pnpm run check` + Python tests, and **deployed & live-verified in dev (2026-07-28,
`docs/archive/STEP0_CONSOLE_GATE.md`)**. The decisions that still stand
as accepted constraints: the four-plane model; OpenSearch stays out; there is no Jira tier (D-47). The retrieval decision is settled - **S3 Vectors is the chosen target (ADR-0017),
not a measured challenger.**

The real next steps (see `docs/archive/10_next_phase_vertical_slices.md`):

1. ~~**First dev deploy** of `RagIngestionStack` + `RagRetrievalStack`~~ - **DONE 2026-07-28**, live
   proof in `docs/archive/STEP0_CONSOLE_GATE.md`: S3 Vectors KB create/update/delete lifecycle, the `eu.`
   inference-profile ARN, and the metadata sidecar vs the binding **1 KB / 35-key** Bedrock-KB cap
   (D-25 amendment 2026-09-24). Still owner-gated:
   model access for the model you choose (the dev default is Haiku 4.5; Sonnet 4.5 is AWS Legacy and refused, D-52).
2. **Real sources:** point ingestion at approved GitLab repos (`.md` changes only) + selected
   Confluence spaces with source-owner sign-off.
3. **Cutover spot check (ADR-0017):** ~30 real questions across both `/query`s on identical frozen
   corpus; owner go/no-go; on go, flip the endpoint and delete the legacy `RagStack`. The legacy
   stack is not deployed today, so this check first needs `--context legacyStack=true` (D-105).
4. **After cutover:** first-bill reconciliation; the owner-reviewed golden set and bars for the
   evaluation through `/query` (ticket 13, D-83) before org-wide rollout.

## Conventions
- eu-west-1 only; OpenSearch not used; CDK TypeScript; ingestion Python.
- `/query` access = REST API, mode `none` (public, ADR-0019) or `secret-header` (ADR-0020), no IP allowlist; do not add SSO/per-user auth without a new ADR.
- Retrieval core = the chosen S3 Vectors engine (ADR-0017) + the legacy Managed KB path, both behind `AnswerGenerationPort` (D-68), selected by `RETRIEVAL_BACKEND` (until ticket 25); app layer decoupled behind ports.
- Diagrams are Mermaid - render in GitHub/wikis/Cursor; ask for a pre-rendered PDF if your viewer doesn't.
- Earlier documents (`rag_architecture_v2.md`, `rag_architecture_v3_managed_kb.md`, the eu-west-1 appendix, old pre-gate plans, etc.) are **historic / superseded**. They are retained for evidence only; implement from the current docs, active ADRs and `AGENTS.md`.
