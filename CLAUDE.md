# CLAUDE.md — RAG System

Internal, org-wide, **high-accuracy** RAG over internal docs (GitLab, Confluence, Jira) on AWS **eu-west-1**, built on **Amazon Bedrock Managed Knowledge Base + agentic retrieval** (`AgenticRetrieveStream`; **deployed & live-verified 2026-06-23**), with a decoupled application layer (ports/adapters). IaC: AWS CDK (TypeScript). Ingestion: Python.

> **Status: DEPLOYED & verified live (2026-06-23, eu-west-1).** A full `cdk deploy` created the stack (`CREATE_COMPLETE`): Managed KB ACTIVE, S3 data source AVAILABLE, ingestion job indexed the seed corpus 10/10, and a live `Retrieve` returned cited content. The three core `[VERIFY]` unknowns are now resolved with live evidence — `CreateKnowledgeBase`(MANAGED) shape, the data-source `connectorParameters` shape (`type:S3`/`version:1`/`connectionConfiguration.bucketName`/`filterConfiguration.inclusionPrefixes`), and the ingestion op (`StartIngestionJob`). Still pre-LAUNCH: enable Bedrock model access, real CIDRs + GitLab token, and the bake-off. See `DEPLOY.md`. (Prior status, for history: design complete; pre-gate implementation built against verified SDK shapes.) The repo holds the design (`docs/`), the decisions (`docs/adr/`), the glossary (`CONTEXT.md`), the throwaway bake-off spike (`spikes/bakeoff/`), and a hexagonal implementation: `src/` (core/modules + **production adapters** for Bedrock retrieval/Guardrails, DynamoDB exact-lookup/cost-guard, CloudWatch audit, Jira live data, API Gateway serving — each with fakes), `infra/` (eu-west-1 stack: tables, audit log group, `ManagedKbConstruct`, `QueryApiConstruct`), `ingestion/` (Python GitLab export), tests, and CI fitness gates. **On explicit user instruction (overriding the ADR-0011/0013 gate ordering)** the AWS-touching adapters/infra/ingestion were built ahead of the bake-off, de-risked against verified shipped SDK shapes and exercised with **mocks only — zero live AWS/network calls**. Still absent until the console gate (#1) + bake-off (#2): deploy targets, live KB/`/query` proof, the ingestion CDK construct, the cost-control CDK construct (#14), Confluence (#12), and the eval harness (#15). Green checkpoint: `npm run check` (tsc → eslint → vitest → cdk synth) + `cd ingestion && python3 -m unittest discover -s tests -t .`.

## Read first
- **`docs/00_README.md`** — index + 30-second summary + verified facts.
- **`CONTEXT.md`** — the ubiquitous language (glossary). Use these terms; respect the `_Avoid_` lists.
- **`docs/adr/`** — the 14 decisions that override the prose docs where they conflict (see ledger below).
- **`docs/01_architecture.md`** — architecture, ports, router, CDK reality, `[VERIFY]` status.
- `docs/03_build_plan.md` — slices 0–11 + launch gate. `docs/05_agents_md.md` — destined to become the repo-root `AGENTS.md` (Cursor etc.); keep it and this file consistent.

## Decision ledger (authoritative — `docs/adr/`)
1. Early eval (week-one smoke test) is the risk control — **not** a self-managed fallback.
2. Defer the formal eval harness; the **smoke test** (accuracy + cost + FM bake-off) gates MVP.
3. *(superseded by 0006)*
4. Foundation model chosen by **measured accuracy-and-cost bake-off**.
5. **Org-wide cost cap only — no per-team breakdown** (constraint: per-team is infeasible).
6. **Pricing is mode-dependent:** `MANAGED` flat ~$0.006/query; `CUSTOM` token-metered. (Ref: https://aws.amazon.com/bedrock/pricing/)
7. Cost mechanism: org-wide **query-count cap** (~2,000/day) + kill-switch + Budgets alarm — no per-call reserve/reconcile.
8. Grounding: **graceful refusal**, moderate-high threshold, calibrated later; `BLOCK`-only.
9. Access: **no SSO/per-user auth for MVP**; `/query` is API Gateway **REST API + resource-policy IP allowlist**. Accepted risk: no per-user audit/revocation/throttling/ACL enforcement.
10. Corpus access: **index only employee-readable content**. Restricted spaces/repos/prefixes are made employee-readable upstream or excluded; no document-level ACL in MVP.
11. AWS launch-week facts stay as design baselines, but must be verified before implementation where they affect build shape: eu-west-1 availability, managed-KB custom-resource SDK/API shapes, and the agentic runtime operation. Pricing evidence is not a Step 0 blocker; reconcile after the bake-off / before budget approval (ADR-0011).
12. **Split the adapter rule:** external-boundary ports = 1 real + 1 fake; a port is a "real seam" only with ≥2 production adapters (a fake never counts). Only `RetrievalPort` is a real seam; `GenerationPort` deleted (ADR-0012).
13. **AWS-free skeleton (#3) may be built before the bake-off gate** as an explicit exception (ADR-0013): ports/fakes/`Result`/CDK-app-stub/CI-fitness-gates only, zero AWS calls. Hard stop before any AWS-touching work (#4 deploy targets, #5, #6+), which stays blocked by #1/#2 (ADR-0011).
14. **Library strategy:** use a library when it removes more code than it adds or does platform work (CDK, vitest, tsx, boto3); hand-roll only small dependency-defining primitives (the ~20-line `Result` core). No `langchain`/`langgraph` — the managed agentic runtime owns retrieval orchestration (ADR-0014).

**The hinge:** everything (router scope, cost posture, whether the simple Tier is needed) pivots on the week-one **`MANAGED` vs `CUSTOM` bake-off**. If `MANAGED` clears the accuracy bar, the system is cheap (~$66/mo) and simple.

## Hard invariants (enforce when building)
1. **eu-west-1 only.** (Region fitness test on every stack.)
2. **No AWS SDK in `src/core/**` or `src/modules/**`** — AWS only in `src/adapters/**`. (ESLint no-restricted-imports.)
3. **Boundaries sealed; seams honest (ADR-0012).** External-boundary ports have one production adapter + one fake; a port is a "real seam" only with ≥2 production adapters. A fake never counts as proof of substitutability. Pre-gate, fakes exist and production adapter-count assertions stay visible as `todo`s.
4. **Errors are discriminated unions in `Result`** — no throwing across module boundaries.
5. **The agentic runtime call always sets `maxAgentIteration`** (min 2; use 2–3). Never unbounded.
6. **Guardrails are `BLOCK`-only** (`MASK` unsupported) — block-or-allow + graceful refusal. **Live-corrected:** the in-call agentic guardrail works **only on `CUSTOM`** (`AgenticRetrieveStream` rejects it on `MANAGED`); on `MANAGED`, grounding runs **post-retrieval via `AnswerPolicy`/`ApplyGuardrail`**. Contextual grounding requires **all three** inputs — `grounding_source` + `query` + `guard_content` (omitting the query is rejected). `AnswerPolicy` is the real cross-path grounding gate.
7. **`foundationModelType`: `MANAGED` unless a slice pins a `modelArn`.** The choice is the bake-off's (ADR-0004/0006).
8. **Cost control is org-wide** (query-count cap) — never reintroduce per-team logic (ADR-0005/0007).
9. **Provision the managed KB only via `ManagedKbConstruct`** — Lambda-backed custom resources (no native `Cfn` type; `01 §3`), behind a `useNativeCfn` flag. It provisions the KB **and its S3 data source** (`MANAGED_KNOWLEDGE_BASE_CONNECTOR`; `connectorParameters` needs `type:'S3'`/`version:'1'`/`connectionConfiguration.bucketName`/`filterConfiguration.inclusionPrefixes` — bucket name, not ARN; live-confirmed). Ingestion sync op is `StartIngestionJob`. Never inline ad-hoc.
10. **GitLab ingestion: SHA-gated idempotent S3 writes** — write only on real content change so unchanged docs are never re-embedded (invariant I1). Tombstone removed/changed docs; never cite a tombstoned doc.
11. **Tests are author-owned.** Never weaken a test to pass; `*.fitness.test.ts` is off-limits.
12. **MVP `/query` access is REST API + resource-policy IP allowlist.** Do not use HTTP API + WAF for the IP gate, and do not add SSO/per-user auth unless ADR-0009 changes.
13. **MVP corpus is employee-readable only.** Before enabling any source, require source-owner approval for org-wide retrieval. Do not add restricted content, source-permission mirroring, or `userContext` ACL logic unless ADR-0010 changes.
14. **Verify AWS facts before dependent slices (ADR-0011).** Do not implement Managed KB provisioning or Agentic Retrieval assumptions until the console gate/bake-off records live evidence for region availability, SDK/API shapes, and the runtime operation. Pricing evidence is not a Step 0 blocker; reconcile it after the bake-off / before budget approval or a `CUSTOM` decision.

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
- **Confluence skips multimodal** (confirmed) — diagram-heavy spaces take the custom export → S3 path.

## Still open / to-verify (the real launch gate)
- **Bake-off (ticket #2):** measured **accuracy + cost** on a real corpus; exact eu-west-1 `CUSTOM` model IDs + `eu.` inference-profile; reconcile pricing against a real bill. This is the main remaining gate.
- **Eval harness (#15):** `eval/` scaffold exists + runs live; needs an owner-curated golden set, calibrated numeric bars, and the LLM-judge answer-quality layer (ADR-0002).
- **Confluence (#12):** selected spaces/auth/attachments not yet exercised.
- **Guardrail threshold (0.7)** uncalibrated; refusal is non-deterministic on borderline queries — calibrate with eval data.
- **Pre-launch ops (deferred by request):** SSO/per-user auth, observability, multi-account + CI/CD, real GitLab token/corpus + source-owner attestations.
