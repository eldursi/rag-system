# Agents Rules

This page mirrors the root `AGENTS.md` for MkDocs navigation. The root `AGENTS.md` is the file agent tools should load. `CLAUDE.md` remains the detailed Codex/Claude session guide. ADRs in `docs/adr/` override prose when they conflict. Root `CONTEXT.md` is the canonical glossary; `docs/CONTEXT.md` is the MkDocs-visible glossary summary.

## Current Status

- **Current deployed proof:** one single `RagStack`, live-verified on 2026-06-23 in `eu-west-1`.
- **Current repo shape:** `src/` ports/adapters, one `infra/app.ts` stack, Python GitLab ingestion, Managed KB baseline, `/query`, exact lookup, cost guard, audit, and Jira live adapter.
- **Proposed target:** ADR-0015/0016 split into `IngestionStack` and `RetrievalStack`, add S3 Vectors challenger, add Step Functions sync, and compare retrieval paths on real questions.
- **Not implemented yet:** no two-stack split, no S3 Vectors adapter/construct, no Step Functions sync.
- **2026-07-13 fact-check (ADR-0015/0016 amendments):** S3 Vectors is GA in eu-west-1 with native CFN/CDK shapes (aws-cdk-lib ≥ 2.260.0); KB-on-S3-Vectors is semantic-only with a 1 KB / 35-key custom-metadata cap; no Bedrock reranker in eu-west-1 (accepted challenger handicap); the sync workflow is Standard Step Functions, not Express.
- **Still pre-launch:** real office/VPN CIDRs, real GitLab token/projects, selected Confluence proof, calibrated eval harness, and measured accuracy/cost comparison.

## Hard Invariants

1. **Region:** `eu-west-1` only.
2. **Dependency direction:** no AWS SDK imports in `src/core/**` or `src/modules/**`; AWS/SaaS calls live in `src/adapters/**` or `infra/**`.
3. **Ports:** external boundaries have one production adapter plus one fake. A port is a real seam only with at least two production adapters. `RetrievalPort` becomes a real seam only after the S3 Vectors challenger exists.
4. **Errors:** return typed `Result` errors across module boundaries; do not throw through ports.
5. **Managed KB:** provision the current Managed Knowledge Base path only through `ManagedKbConstruct`.
6. **Retrieval:** route through `RetrievalPort`; core/modules never call Bedrock directly.
7. **Agentic calls:** always set `maxAgentIteration`; default `foundationModelType` is `MANAGED` unless a slice pins a `modelArn`.
8. **Grounding:** `AnswerPolicy` is the cross-path grounding/refusal gate. In-call agentic guardrails are only for a verified `CUSTOM` path; the live `MANAGED` path uses post-retrieval `ApplyGuardrail`.
9. **Access:** MVP `/query` is API Gateway REST plus IP allowlist. Do not add SSO, per-user auth, `userContext`, or document ACL mirroring unless ADR-0009/0010 changes.
10. **Corpus:** index only employee-readable, source-owner-approved content.
11. **Confluence:** diagram-heavy or multimodal spaces use custom Confluence-to-S3 export. The classic (customer-managed) connector is proof-only while its documented path depends on OpenSearch Serverless. The Managed KB's native Confluence connector (documented 2026-07-13 with a built-in multimodal parser) needs target-account proof before it replaces custom export.
12. **Jira:** changing tickets stay live lookup. Ingest only curated stable Jira postmortems or runbooks.
13. **Cost:** org-wide query-count cap, kill switch, and Budgets circuit breaker. No per-team cost logic.
14. **Tests:** do not weaken tests to pass. Treat `*.fitness.test.ts` as architecture guardrails.

## Verification Rule

Ground every code or doc change in local command output, an ADR/internal source, official AWS/source documentation, or explicitly labeled user-provided console evidence. Keep unproven claims marked `[VERIFY]`.

## Green Checkpoint

For code changes, run the narrow relevant test first, then the full checkpoint when practical:

```bash
npm run check
cd ingestion && python3 -m unittest discover -s tests -t .
```

For docs-only changes, run:

```bash
.venv-docs/bin/mkdocs build --clean --strict
```
