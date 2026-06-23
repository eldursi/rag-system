# AGENTS.md (copy to repo root)

> Ambient rules for any AI coding agent (Cursor Composer etc.). Loaded every request. Invariants, not the plan. The per-slice spec is provided separately each session.
>
> **Canonical sources (override stale prose):** decisions live in [`docs/adr/`](./adr/); terminology in [`../CONTEXT.md`](../CONTEXT.md). When the architecture docs and an ADR disagree, the ADR wins. (Claude Code reads the mirrored `../CLAUDE.md`; keep the two consistent.)

## Project
Internal, org-wide, high-accuracy RAG on AWS **eu-west-1**, built on **Amazon Bedrock Managed Knowledge Base + agentic retrieval** (`AgenticRetrieveStream`; **deployed & live-verified 2026-06-23**). IaC: AWS CDK (TypeScript). Ingestion: Python. Hexagonal: deep modules behind ports; AWS only in adapters.

## Hard invariants (most enforced by tooling)
1. **Region eu-west-1 only.** (Enforced: region fitness test on stacks.)
2. **No AWS SDK imports in `src/core/**` or `src/modules/**`.** AWS only in `src/adapters/**`. (Enforced: ESLint no-restricted-imports.)
3. **Boundaries sealed; seams honest (ADR-0012).** (a) Every `core`/`modules` dependency on AWS/SaaS sits behind a no-AWS interface with **one real adapter + one fake** (no-AWS-in-core + testability). (b) A port is a **real seam** only with **≥2 production adapters** — a fake does not count. Classification: `RetrievalPort` = real seam; `ExactLookupPort`/`LiveDataPort`/`CostGuardPort`/`AuditLogPort` = external-boundary ports; `IngestionSourcePort` = boundary port for real custom ingestion only. (Enforced: fitness test.)
4. **Errors are discriminated unions in `Result`.** No throwing across module boundaries.
5. **Public API and port signatures are stable.** Don't change a port without instruction.
6. **Tests are author-owned.** Never weaken a test to pass. `*.fitness.test.ts` is off-limits to agents.
7. **One slice per session.** Only touch what the slice owns.

## Managed-KB specifics (get these right)
- Before implementing any AWS-dependent slice, confirm the current AWS facts in the target account (ADR-0011): eu-west-1 Managed KB/connectors, live managed-KB SDK/API shapes for the Lambda custom resource, and the exact agentic runtime operation shape. Pricing evidence is not a Step 0 blocker; reconcile it after the bake-off / before budget approval or a `CUSTOM` model decision. The docs keep design baselines, not a license to skip verification.
- Retrieval goes through the **`RetrievalPort`**, never direct AWS calls in core. Simple → `Retrieve`; complex → the verified agentic runtime operation (launch-week name `AgenticRetrieveStream`).
- The agentic runtime call MUST set **`maxAgentIteration`** (min 2; use 2–3) — a latency bound, and a **cost knob on the `CUSTOM` FM path** (see ADR-0006: `MANAGED` is flat ~$0.006/query, `CUSTOM` is token-metered). Never call it unbounded.
- **Guardrail** is `BLOCK`-only (not `MASK`). Attach `policyConfiguration.bedrockGuardrailConfiguration` in-call **only on `CUSTOM`** — `AgenticRetrieveStream` rejects an in-call guardrail on `MANAGED` (live finding). On `MANAGED`, grounding runs **post-retrieval** via `AnswerPolicy`/`ApplyGuardrail` (which is the cross-path gate anyway).
- Use `foundationModelType: "MANAGED"` unless a slice specifies a model ARN. `MANAGED` = AWS-selected model, billed flat in the $4/1k agentic-call fee; `CUSTOM` = your `modelArn`, billed at standard Bedrock token rates. The FM choice is a cost+accuracy decision (bake-off, ADR-0004).
- IAM for agentic calls — **CONFIRMED LIVE:** the action is `bedrock:AgenticRetrieveStream` (granted on `*` — it has no resource-level support), plus `bedrock:Retrieve`, `ApplyGuardrail`, `InvokeModel`, `InvokeModelWithResponseStream`, `GetDocumentContent`. Ingestion uses `bedrock:StartIngestionJob`.
- Provision the Managed KB only through the **`ManagedKbConstruct`** wrapper — a **Lambda-backed custom resource** (no native `Cfn` type for the managed KB yet, VERIFY C; local CLI exposes managed SDK shapes but live create/get/delete proof is still required; the KB is created async `CREATING→ACTIVE`, so poll `isComplete` and handle create/update/delete). Behind a `useNativeCfn` flag for when AWS ships the native type. Never inline ad-hoc, never raw `AwsCustomResource` for the KB.
- GitLab has **no native connector** — it goes export → S3 → S3 connector via `IngestionSourcePort`. Native text Confluence is a **data source configured on `ManagedKbConstruct`** (it self-syncs — **not** an `IngestionSourcePort` adapter; ADR-0012). Confluence **skips multimodal** (images/diagrams/tables — VERIFY B resolved): route diagram-heavy spaces through a custom export → S3 path (which *is* `IngestionSourcePort`).

## Cross-cutting decisions (still apply)
- **Access (ADR-0009):** `/query` uses an **API Gateway REST API** with a resource-policy IP allowlist (`aws:SourceIp`, office/VPN CIDRs). MVP has **no SSO/per-user auth**; this is an explicit accepted risk, so do not invent user identity, `userContext`, per-user throttling, or HTTP API + WAF unless a later slice changes ADR-0009.
- **Audit (ADR-0009):** every `/query` request goes through `AuditLogPort` and records source IP, timestamp, query text, routed Tier, outcome/status, and error kind. This is the MVP substitute for per-user audit.
- **Corpus access (ADR-0010):** index only employee-readable sources approved for org-wide retrieval. Restricted Confluence spaces, GitLab repos/paths, or S3 prefixes are made employee-readable upstream or excluded. Do not build document-level ACL or source-permission mirroring in MVP.
- **Cost (ADR-0005/0007):** **org-wide** real-time **query-count cap** — atomic DynamoDB counter incremented per agentic call, reject when over the daily limit (~2,000/day); plus a kill-switch (DynamoDB item checked atomically with the counter — ADR-0007 update; `/rag/kill-switch` is the admin handle) + daily Budgets alarm. **No per-team breakdown; no per-call cost reserve/reconcile** (overkill at flat ~$0.006/query). `maxAgentIteration` bounds each call.
- **Grounding & refusal (ADR-0008):** answers pass the contextual-grounding check or are **refused gracefully** ("I couldn't find a grounded answer in the docs"). The check needs all three inputs — `grounding_source` + `query` + `guard_content` (omitting the query is rejected — live finding). `AnswerPolicy` applies it on every path. Threshold provisional; refusal is non-deterministic on borderline queries (calibrate with the eval harness).
- **Freshness (ADR-linked, invariant I1):** nightly GitLab sync (MVP). **SHA-gated idempotent S3 writes** — write only on real content change so unchanged docs are never re-embedded. Removed/changed docs tombstoned; never cite a tombstoned doc. (Webhook on-merge sync is a post-MVP fast-follow.)
- **KMS:** prod CMKs on every sensitive store; dev AWS-managed defaults.
- **Identifiers:** detected deterministically (regex + catalogues) for the exact-lookup tier.

## Green-checkpoint ritual (every session ends here)
`tsc` clean → `eslint` clean (incl. no-AWS-in-core) → `vitest` (unit + fitness) pass → `cdk synth` green → slice acceptance criteria met → commit. Never leave red. Never deploy without showing `cdk diff` first.

## Fact-checking rule
Every change must be grounded in one of: local command output, an ADR/internal source,
official AWS/source documentation, or explicitly labeled user-provided console evidence. If a
claim cannot be proven, keep it marked `[VERIFY]` and do not use it to unblock implementation.

## Deployment
- **Local:** `cdk synth` → `cdk diff --context env=dev` → `cdk deploy --context env=dev` (DEV only).
- **Prod:** GitLab CI only, manual approval gate showing `cdk diff`.

## When unsure
Stop and ask. Don't invent a model ID, port, connector, or structure. Don't fix a failing test by changing it. Provision the managed KB only via the Lambda-backed custom resource inside `ManagedKbConstruct` — don't bypass the wrapper or reach for a native `Cfn` KB type (none exists yet). Don't reintroduce per-team cost logic (cost is org-wide — ADR-0005/0007).
