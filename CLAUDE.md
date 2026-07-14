# CLAUDE.md — RAG System

Internal, org-wide, **high-accuracy** RAG over internal docs (GitLab, Confluence, Jira) on AWS **eu-west-1**, built on **Amazon Bedrock Managed Knowledge Base + agentic retrieval** (`AgenticRetrieveStream`; **deployed & live-verified 2026-06-23**), with a decoupled application layer (ports/adapters). IaC: AWS CDK (TypeScript). Ingestion: Python.

> **Status: DEPLOYED proof, target split not implemented (2026-07-13).** A full `cdk deploy` on 2026-06-23 created the current single `RagStack` (`CREATE_COMPLETE`): Managed KB ACTIVE, S3 data source AVAILABLE, ingestion job indexed the seed corpus 10/10, live `Retrieve` returned cited content, `/query` exact + agentic paths were live-verified, IP allowlist worked, and cost cap / kill switch / circuit breaker were proven. The three core `[VERIFY]` unknowns are resolved with live evidence: `CreateKnowledgeBase`(MANAGED) shape, data-source `connectorParameters` shape (`type:S3`/`version:1`/`connectionConfiguration.bucketName`/`filterConfiguration.inclusionPrefixes`), and the ingestion op (`StartIngestionJob`). Current repo shape: `src/` has core/modules plus production adapters for Bedrock retrieval/Guardrails, DynamoDB exact lookup/cost guard, CloudWatch audit, Jira live data, and API Gateway serving, each with fakes; `infra/` has one eu-west-1 `RagStack` with tables, audit log group, S3 corpus bucket, `ManagedKbConstruct`, `QueryApiConstruct`, `IngestionConstruct`, `CostControlConstruct`, the managed-KB custom-resource Lambda, and the Budgets circuit-breaker Lambda; `ingestion/` has the Python GitLab export. **ADR-0015/0016 target state is decided but not implemented:** no `IngestionStack`/`RetrievalStack` split, no S3 Vectors challenger construct/adapter, and no Step Functions sync yet. Still pre-LAUNCH: Bedrock model access, real office/VPN CIDRs, real GitLab token/projects, selected Confluence proof, calibrated eval harness, and measured accuracy/cost comparison. See `DEPLOY.md` and `docs/HANDOFF.md`. Green checkpoint: `npm run check` (tsc → eslint → vitest → cdk synth) + `cd ingestion && python3 -m unittest discover -s tests -t .`.

## Read first
- **`docs/00_README.md`** — index + 30-second summary + verified facts.
- **`CONTEXT.md`** — the ubiquitous language (glossary). Use these terms; respect the `_Avoid_` lists.
- **`docs/adr/`** — the 16 decisions that override the prose docs where they conflict (see ledger below).
- **`docs/01_architecture.md`** — architecture, ports, router, CDK reality, `[VERIFY]` status.
- `docs/03_build_plan.md` — slices 0–11 + launch gate. `AGENTS.md` — ambient rules for non-Claude agents; `docs/05_agents_md.md` is the MkDocs-visible mirror. Keep both consistent with this file.

## Decision ledger (authoritative — `docs/adr/`)
1. Early eval (week-one smoke test) is the risk control — **not** a self-managed fallback.
2. Defer the formal eval harness; early smoke-test evidence informs MVP, while the measured retrieval comparison and calibrated eval harness gate broader launch.
3. *(superseded by 0006)*
4. Foundation model chosen by **measured accuracy-and-cost comparison**.
5. **Org-wide cost cap only — no per-team breakdown** (constraint: per-team is infeasible).
6. **Pricing is mode-dependent:** `MANAGED` uses flat API pricing; the working `$0.006/query` estimate assumes about two underlying retrieves. `CUSTOM` is token-metered. Reconcile estimates with measured usage and billing. (Ref: https://aws.amazon.com/bedrock/pricing/)
7. Cost mechanism: org-wide **query-count cap** (~2,000/day) + kill-switch + Budgets alarm — no per-call reserve/reconcile.
8. Grounding: **graceful refusal**, moderate-high threshold, calibrated later. Contextual grounding is block/allow; do not generalize that to every Guardrails policy.
9. Access: **no SSO/per-user auth for MVP**; `/query` is API Gateway **REST API + resource-policy IP allowlist**. Accepted risk: no per-user audit/revocation/throttling/ACL enforcement.
10. Corpus access: **index only employee-readable content**. Restricted spaces/repos/prefixes are made employee-readable upstream or excluded; no document-level ACL in MVP.
11. AWS launch-week facts stay as design baselines, but must be verified before implementation where they affect build shape: eu-west-1 availability, managed-KB custom-resource SDK/API shapes, and the agentic runtime operation. Pricing evidence is not a Step 0 blocker; reconcile after the measured comparison / before budget approval (ADR-0011).
12. **Split the adapter rule:** external-boundary ports = 1 real + 1 fake; a port is a "real seam" only with ≥2 production adapters (a fake never counts). Only `RetrievalPort` is a real seam; `GenerationPort` deleted (ADR-0012).
13. **AWS-free skeleton (#3) may be built before the measured-comparison gate** as an explicit exception (ADR-0013). Historical note: the later user-directed deployed proof intentionally went beyond that ordering and live-verified the single-stack Bedrock path. Do not infer that ADR-0015/0016 target work is implemented.
14. **Library strategy:** use a library when it removes more code than it adds or does platform work (CDK, vitest, tsx, boto3); hand-roll only small dependency-defining primitives (the ~20-line `Result` core). No `langchain`/`langgraph` — the managed agentic runtime owns retrieval orchestration. *(Amended 2026-07-12: Strands Agents pre-sanctioned if a future slice needs a real multi-tool loop; serving path stays framework-free until then.)*
15. **Challenger architecture (2026-07-12 rethink):** keep the live Managed Knowledge Base path and stand up a classic `VECTOR` KB + **S3 Vectors challenger** (native CFN, Titan V2 embeddings, `RetrieveAndGenerate` + eu. Haiku-class, same `AnswerPolicy` gate). The measured comparison (accuracy + real bills, same corpus/queries) decides; the losing retrieval path's constructs are deleted. The challenger's stated risk: semantic-only retrieval (ADR-0015). *(Amended 2026-07-13 fact-check: S3 Vectors is GA in eu-west-1 and native CFN/CDK shapes exist (aws-cdk-lib ≥ 2.260.0); KB-on-S3-Vectors is semantic-only with a 1 KB / 35-key custom-metadata cap; **no Bedrock reranker in eu-west-1** — accepted challenger handicap; the `eu.` Haiku profile routes across EU regions — residency decision is a Phase 0 item.)*
16. **Target two-stack split, not current repo shape:** ADR-0016 says the current single `RagStack` should split into **IngestionStack** (corpus bucket, GitLab export, exact-lookup table, both retrieval candidates, Step Functions sync polling `StartIngestionJob` for both KBs) and **RetrievalStack** (REST `/query` + allowlist, cost guard, Guardrail/`AnswerPolicy`, audit), one-way dependency via exported KB IDs. This split is decided architecture, not implemented code yet. *(Amended 2026-07-13: the sync state machine is a **Standard** Step Functions workflow — Express's 5-minute cap cannot cover ingestion-job polling.)* *(ADR-0002 also amended: Gate 2's instrument becomes LLM-judge over real queries; curated-set gate rejected; golden set returns only as the harvested CI regression gate.)*

17. **Owner decision 2026-07-14 (ADR-0017): the S3 Vectors path IS the production target, built as the ADR-0016 two-stack split.** Supersedes ADR-0015's bake-off *gate* (keeps its technical shape of the arm). The live Managed KB keeps serving until a ~30-question side-by-side cutover spot check passes, then its constructs (incl. the custom-resource Lambda) are deleted. Accepted risks recorded in the ADR: semantic-only, no eu-west-1 reranker, no managed agentic multi-hop, 1 KB/35-key metadata cap, `eu.` Haiku EU-wide routing, no measured comparison. Plan: `docs/10_next_phase_vertical_slices.md`.

**The hinge (updated 2026-07-14):** the architecture question is decided by owner choice, not measurement (ADR-0017): build the **S3 Vectors engine** (classic `VECTOR` KB on S3 Vectors, Titan V2, `RetrieveAndGenerate` + `eu.` Haiku) in **IngestionStack + RetrievalStack**, keep the live Managed KB only until the cutover spot check passes, then delete it. The remaining gates are the slice-0 live proofs (S3 Vectors KB lifecycle, exact `eu.` Haiku profile ID, sidecar-fits-metadata-cap) and the cutover check itself. The parked eval harness (ADR-0002) still gates org-wide rollout.

## Hard invariants (enforce when building)
1. **eu-west-1 only.** (Region fitness test on every stack.)
2. **No AWS SDK in `src/core/**` or `src/modules/**`** — AWS only in `src/adapters/**`. (ESLint no-restricted-imports.)
3. **Boundaries sealed; seams honest (ADR-0012).** External-boundary ports have one production adapter + one fake; a port is a "real seam" only with ≥2 production adapters. A fake never counts as proof of substitutability. `RetrievalPort` has the live Managed KB production adapter today; it becomes the real seam only after the S3 Vectors challenger production adapter exists.
4. **Errors are discriminated unions in `Result`** — no throwing across module boundaries.
5. **The agentic runtime call always sets `maxAgentIteration`** (min 2; use 2–3). Never unbounded.
6. **Contextual grounding is block/allow** — graceful refusal on failure. Do not generalize this to every Guardrails policy. **Live-corrected:** the in-call agentic guardrail works **only on `CUSTOM`** (`AgenticRetrieveStream` rejects it on `MANAGED`); on `MANAGED`, grounding runs **post-retrieval via `AnswerPolicy`/`ApplyGuardrail`**. Contextual grounding requires **all three** inputs — `grounding_source` + `query` + `guard_content` (omitting the query is rejected). `AnswerPolicy` is the real cross-path grounding gate.
7. **`foundationModelType`: `MANAGED` unless a slice pins a `modelArn`.** The choice belongs to the measured comparison (ADR-0004/0006).
8. **Cost control is org-wide** (query-count cap) — never reintroduce per-team logic (ADR-0005/0007).
9. **Provision the managed KB only via `ManagedKbConstruct`** — keep the live-proven Lambda-backed custom resource until target-account proof shows native CDK/CloudFormation covers the full managed-KB workflow. Current AWS docs expose managed data-source pieces and S3 Vectors storage, so the old blanket "no CFN support" claim is too broad. The construct provisions the KB **and its S3 data source** (`MANAGED_KNOWLEDGE_BASE_CONNECTOR`; `connectorParameters` needs `type:'S3'`/`version:'1'`/`connectionConfiguration.bucketName`/`filterConfiguration.inclusionPrefixes` — bucket name, not ARN; live-confirmed). Ingestion sync op is `StartIngestionJob`. Never inline ad-hoc.
10. **GitLab ingestion: SHA-gated idempotent S3 writes** — write only on real content change so unchanged docs are never re-embedded (invariant I1). Tombstone removed/changed docs; never cite a tombstoned doc.
11. **Tests are author-owned.** Never weaken a test to pass; `*.fitness.test.ts` is off-limits.
12. **MVP `/query` access is REST API + resource-policy IP allowlist.** Do not use HTTP API + WAF for the IP gate, and do not add SSO/per-user auth unless ADR-0009 changes.
13. **MVP corpus is employee-readable only.** Before enabling any source, require source-owner approval for org-wide retrieval. Do not add restricted content, source-permission mirroring, or `userContext` ACL logic unless ADR-0010 changes.
14. **Verify AWS facts before dependent slices (ADR-0011).** The single-stack Managed KB proof is live-verified, but new target work still needs proof before it replaces or widens the current path: S3 Vectors behavior, Step Functions sync, native CDK/CloudFormation coverage, selected Confluence configuration, pricing, and the measured accuracy/cost comparison. Keep unproven claims marked `[VERIFY]`.

## Working agreement
- **Fact-check every change.** Each code/doc change must be grounded in one of: local command
  output, an ADR/internal source, official AWS/source documentation, or explicitly labeled
  user-provided console evidence. If a claim cannot be proven, keep it marked `[VERIFY]` and
  do not use it to unblock implementation.
- **Keep docs + ADRs + CONTEXT in sync.** A decision → an ADR (sparingly: hard-to-reverse + surprising + real trade-off). A sharpened term → update `CONTEXT.md` (glossary only, no implementation detail). Don't let the prose docs drift from the ADRs.
- **One slice per session.** Touch only what the slice owns.
- **When unsure, stop and ask** — don't invent a model ID, port, connector, or CDK approach.
- **Green checkpoint before commit (when code exists):** `tsc` → `eslint` (incl. no-AWS-in-core) → `vitest` (unit + fitness) → `cdk synth` → slice acceptance met. Never leave red. Never deploy without showing `cdk diff`.

## Deployment (when infra exists)
- **Local → dev only:** `cdk synth` → `cdk diff --context env=dev` → `cdk deploy --context env=dev`.
- **Prod → GitLab CI only**, manual-approval gate showing `cdk diff`. Laptop never deploys prod.

## Resolved live (2026-06-23 deploy) — no longer to-verify
- **Managed KB + S3 data source create/get/delete in eu-west-1** — PROVEN (KB ACTIVE, data source AVAILABLE, `cdk destroy` clean). The data-source `connectorParameters` shape, `StartIngestionJob`, `bedrock:AgenticRetrieveStream` (on `*`), in-call-guardrail-CUSTOM-only, grounding-requires-query, typed sidecars, and "MANAGED needs no model access" are all confirmed and in code.
- **The classic Confluence connector skips multimodal** (confirmed; it is also preview, Cloud-only, and documented as requiring OpenSearch Serverless) — diagram-heavy spaces take the custom export → S3 path. **Nuance (2026-07-13):** the Managed KB now documents its own native Confluence connector with a built-in multimodal parser — verify its behavior before building the custom exporter (see Still open).

## Still open / to-verify (the real launch gate)
- **Measured comparison (ticket #2):** measured **accuracy + cost** on a real corpus for the Managed Knowledge Base path vs the S3 Vectors challenger; capture exact eu-west-1 `CUSTOM` model IDs + `eu.` inference-profile only if testing that variant; reconcile pricing against a real bill. This is the main remaining gate.
- **Eval harness (#15):** `eval/` scaffold exists + runs live; needs an owner-curated golden set, calibrated numeric bars, and the LLM-judge answer-quality layer (ADR-0002).
- **Confluence (#12):** selected spaces/auth/attachments not yet exercised; verify whether the Managed KB's native Confluence connector (7 managed connectors, built-in multimodal parser — 2026-07-13 docs) covers diagram-heavy spaces before building a custom exporter.
- **Challenger pre-implementation checks (docs/09 Phase 0, from the 2026-07-13 fact-check):** live `S3_VECTORS` KB create/update/delete lifecycle; the sidecar contract vs the 1 KB / 35-key metadata cap; the Haiku residency stance (`eu.` profile routes across EU regions vs in-region invocation). Reranking is unavailable in eu-west-1 — recorded as an accepted challenger handicap (ADR-0015 amendment), not a to-do.
- **Guardrail threshold (0.7)** uncalibrated; refusal is non-deterministic on borderline queries — calibrate with eval data.
- **Pre-launch ops (deferred by request):** SSO/per-user auth, observability, multi-account + CI/CD, real GitLab token/corpus + source-owner attestations.
