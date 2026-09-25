# Agents Rules

This page mirrors the root `AGENTS.md` for MkDocs navigation. The root `AGENTS.md` is the file agent tools should load. `CLAUDE.md` remains the detailed Codex/Claude session guide. ADRs in `docs/adr/` override prose when they conflict. Root `CONTEXT.md` is the canonical glossary; `docs/CONTEXT.md` is the MkDocs-visible glossary summary.

## Current Status

- **Owner decision (ADR-0017, 2026-07-14):** the **S3 Vectors path IS the production target** - no measured bake-off gate; a ~30-question cutover spot check decides. Legacy Managed KB serves until then, then is deleted.
- **ADR-0017 target BUILT IN CODE (2026-07-16, `feat/pre-gate-implementation`):** `cdk synth`-clean, green through `npm run check` + Python tests, and **deployed to dev (2026-07-28, live-verified)**. Three stacks synthesize: legacy `RagStack` (kept for cutover) + `RagIngestionStack` + `RagRetrievalStack`.
- **Current repo shape:** `src/` ports/adapters (now incl. `S3VectorsRetrieval` alongside `BedrockRetrieval`, `RETRIEVAL_BACKEND`-selected; Jira live tier WIRED); `infra/` synthesizes `RagStack` + `IngestionStack` (corpus bucket, GitLab `.md`-only export + Confluence multimodal + BDA attachment extraction, exact table, S3 Vectors KB, Standard Step Functions sync, `OpsAlerts` SNS) + `RetrievalStack` (`/query` REST + allowlist, cost guard, Guardrail/`AnswerPolicy`, audit, query console UI); Python ingestion.
- **Built hardening (docs/10):** ops alarms + log retention, response v2, query console UI, `modified_at` freshness + deprecation suppression, chunk-metadata-in-prompt, wired Jira live tier.
- **Legacy deployed proof:** one single `RagStack`, live-verified 2026-06-23 in `eu-west-1` (still running).
- **2026-07-13 fact-check (ADR-0015/0016 amendments, still valid):** S3 Vectors is GA in eu-west-1 with native CFN/CDK shapes (aws-cdk-lib ≥ 2.260.0); KB-on-S3-Vectors is semantic-only with a **1 KB total / 35-key** custom-metadata cap (the original 2026-07-13 note had this right; D-25 wrongly "corrected" it to the looser raw-service limits and was itself corrected by its 2026-09-24 amendment); no Bedrock reranker in eu-west-1 (accepted handicap); the sync workflow is Standard Step Functions, not Express.
- **Open gate / still pre-launch:** the first dev DEPLOY of the S3 Vectors engine is **DONE** (2026-07-28, live-verified; KB lifecycle, sidecar-vs-metadata-cap resolved - `docs/STEP0_CONSOLE_GATE.md`). The remaining gate is the ~30-question cutover spot check; plus Haiku 4.5 model access (**generation currently runs on Sonnet 4.5**, not the documented Haiku), real office/VPN CIDRs, real GitLab token/projects, selected Confluence proof, and the parked eval harness (gates org-wide rollout).

## Hard Invariants

1. **Region:** `eu-west-1` only.
2. **Dependency direction:** no AWS SDK imports in `src/core/**` or `src/modules/**`; AWS/SaaS calls live in `src/adapters/**` or `infra/**`.
3. **Ports:** external boundaries have one production adapter plus one fake. A port is a real seam only with at least two production adapters. `RetrievalPort` **is now a real seam (2026-07-16): `BedrockRetrieval` + `S3VectorsRetrieval`, `RETRIEVAL_BACKEND`-selected** (proven in code/synth; S3 Vectors deployed to dev (2026-07-28, live-verified)).
4. **Errors:** return typed `Result` errors across module boundaries; do not throw through ports.
5. **Managed KB:** provision the current Managed Knowledge Base path only through `ManagedKbConstruct`.
6. **Retrieval:** route through `RetrievalPort`; core/modules never call Bedrock directly.
7. **Agentic calls:** always set `maxAgentIteration`; default `foundationModelType` is `MANAGED` unless a slice pins a `modelArn`.
8. **Grounding:** `AnswerPolicy` is the cross-path grounding/refusal gate. In-call agentic guardrails are only for a verified `CUSTOM` path; the live `MANAGED` path uses post-retrieval `ApplyGuardrail`.
9. **Access:** MVP `/query` is API Gateway REST plus IP allowlist. Do not add SSO, per-user auth, `userContext`, or document ACL mirroring unless ADR-0009/0010 changes.
10. **Corpus:** index only employee-readable, source-owner-approved content.
11. **Confluence:** diagram-heavy or multimodal spaces use custom Confluence-to-S3 export. The classic (customer-managed) connector is proof-only while its documented path depends on OpenSearch Serverless. The Managed KB's native Confluence connector (documented 2026-07-13 with a built-in multimodal parser) needs target-account proof before it replaces custom export.
12. **Jira:** changing tickets stay live lookup. Ingest only curated stable Jira postmortems or runbooks.
13. **Cost:** org-wide query-count cap, kill switch, and Budgets circuit breaker. No per-team cost logic. The daily Budget MUST keep its `user:project$rag-system` cost filter (ADR-0018): `project-agent` shares this AWS account, and an unfiltered budget lets its spend trip our kill-switch. The filter is inert until `project` is activated as a cost-allocation tag in the Billing console (`DEPLOY.md` prereq 3).
14. **Tests:** do not weaken tests to pass. Treat `*.fitness.test.ts` as architecture guardrails.

## Verification Rule

Ground every code or doc change in local command output, an ADR/internal source, official AWS/source documentation, or explicitly labeled user-provided console evidence. Keep unproven claims marked `[VERIFY]`.

## Green Checkpoint

For code changes, run the narrow relevant test first, then the full checkpoint when practical:

```bash
npm run check   # tsc, eslint, vitest, eval gate, cdk synth - runs NO Python
cd ingestion && python3 -m unittest discover -s tests -t .
cd eval && python3 -m unittest discover -s tests -t .
```

All three. `npm run check` runs no Python, so on its own it leaves the cross-language sidecar guard
(D-44) and the Python half of the retrieval-parameters contract (D-43) silent - which is why
`.gitlab-ci.yml` runs them as the separate `ingestion` and `eval-harness` jobs.

For docs-only changes, run:

```bash
python3 -m mkdocs build --clean --strict   # .venv-docs was removed; install requirements-docs.txt
```
