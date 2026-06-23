# RAG System — Documentation Index (v3.1)

> Start here. Internal, org-wide, **high-accuracy** RAG on AWS **eu-west-1**, built on **Amazon Bedrock Managed Knowledge Base + Agentic Retrieval** (runtime operation: `AgenticRetrieveStream`), with a decoupled application layer (ports/adapters). IaC: AWS CDK (TypeScript). Ingestion: Python. This set is **v3.1**, fact-checked against the AWS pricing page, SDK/API service models, and the Bedrock KB CDK/CloudFormation references. Runtime agentic API shape is verified in current SDK/API references; live account behavior still needs bake-off proof.

## 30-second summary
- **What:** colleagues ask in natural language → grounded, cited answers from internal docs.
- **Retrieval core:** Managed KB owns chunking, embedding, hybrid search, reranking, multimodal Smart Parsing, and multi-hop **agentic retrieval**. You call `Retrieve` (simple) or the verified agentic runtime operation (complex; launch-week name `AgenticRetrieveStream`).
- **Your application layer (decoupled):** retrieval router (simple/exact/agentic/live), org-wide cost control (no per-team breakdown — ADR-0005), Guardrails grounding, GitLab ingestion, Jira live tool, eval harness — all behind ports so the backend is swappable.
- **MVP access (ADR-0009):** `/query` is an API Gateway **REST API** with a resource-policy IP allowlist for office/VPN CIDRs. No SSO/per-user auth for MVP; this is an explicit accepted risk, not authentication.
- **MVP corpus (ADR-0010):** index only content approved for org-wide employee retrieval. Restricted spaces/repos/prefixes are made employee-readable upstream or excluded; no document-level ACL in MVP.
- **Why this shape:** the old self-managed design existed to compensate for missing hybrid search; Managed KB now provides hybrid + agentic out of the box, so the core goes managed and the app layer stays yours.
- **The bar:** high accuracy — a **measured** launch gate, proven on your corpus, not taken on faith from a days-old service.
- **Cost (CLARIFIED — ADR-0006, supersedes ADR-0003):** agentic pricing is **mode-dependent**. `foundationModelType: MANAGED` is *"$4.00 per 1,000 Agentic Retrieve API calls + $1.00 per 1,000 underlying Retrieve API calls"* ⇒ **~$0.006/query, flat** (~$66/mo at our volume — original "flat" claim was right for this mode). `CUSTOM` (your model) is token-metered (~$0.068/query on Sonnet ⇒ ~$748/mo, breaks budget). So on `MANAGED` the router is **not** a cost lever; on `CUSTOM`-capable it is. The FM bake-off (ADR-0004) decides. Ref: https://aws.amazon.com/bedrock/pricing/.

## The document set
1. **`00_README.md`** — this index.
2. **`01_architecture.md`** — the architecture: verified facts (with the ADR-0011 verification gate), the CDK/IaC reality (Lambda-backed custom resource until native `Cfn`), kept/replaced/new, ports + terminology, tiered router, VERIFY caveats, references.
3. **`02_architecture_diagrams.md`** — nine updated Mermaid diagrams: context, components/adapters, GitLab ingestion, query-to-answer, **agentic-loop internals**, org-wide cost, the **IaC provisioning decision**, slice graph, phases.
4. **`03_build_plan.md`** — production cut: launch bar, three tracks, **execution order**, per-slice definition-of-done, slices 0–11, cost model, adversarial review, ratify list.
5. **`04_domain_model.md`** — ubiquitous language + invariants (sufficiency/merge now managed; routing/exact-lookup/cost stay ours).
6. **`05_agents_md.md`** — `AGENTS.md` for the repo root (rename on copy): ambient invariants incl. the managed-KB specifics.
7. **`06_prompting_playbook.md`** — Composer prompting + GitLab CI enforcement (lint, fitness tests, `cdk diff`/manual-approval gates).
8. **`08_tickets.md`** — the 16 dependency-ordered implementation tickets (vertical tracer bullets). *(No `07_` — the slot is intentionally unused.)*

Plus, not numbered: **`../DEPLOY.md`** (one-command `cdk deploy` runbook + the non-CDK prerequisites),
**`STEP0_CONSOLE_GATE.md`** (live AWS evidence checklist),
**`HANDOFF.md`** (current implementation snapshot), **`CLAUDE_CRITICAL_REVIEW_PROMPT.md`**
(prompt for the requested Claude review), **`../CONTEXT.md`** (domain glossary),
**`../CLAUDE.md`** (Claude Code front door + decision ledger), and **`adr/`** (14 ADRs —
the authoritative decisions; they override the prose where they conflict).

## Key verified facts (June 2026)
- **Implementation warning (ADR-0011):** the facts below remain the design baseline, but AWS launch-week behavior is not trusted for live use until verified in your AWS account. Before deploying AWS-dependent slices, capture evidence for (a) eu-west-1 Managed KB + connectors, (b) the managed-KB API shape used by the Lambda custom resource, and (c) the agentic runtime operation behavior. Current pricing evidence is not a Step 0 blocker; reconcile pricing after the bake-off / before budget approval. Local AWS CLI `2.35.9` does not expose `agentic-retrieve-stream`, but current JS SDK/botocore/public API references expose `AgenticRetrieveStream`.
- Managed KB is **GA in eu-west-1 (Dublin)**. ✓
- Connectors: S3, SharePoint, Confluence, Web Crawler, Google Drive, OneDrive, **Custom**. **No GitLab connector.** ✓
- Same APIs as before (`Retrieve`, `StartIngest`, `IngestKnowledgeBaseDocuments`) — migration is a new KB ID. ✓
- Agentic runtime operation: current SDK/API shape includes `maxAgentIteration` (cost bound), `foundationModelType=MANAGED` or your `modelArn`, Guardrail via `policyConfiguration`, `userContext.userId` ACLs, cross-KB `retrievers[]`, streamed `traceEvent` + citations as index spans. Live account behavior still needs bake-off proof.
- AgentCore Gateway: Managed KB is a native MCP target (AWS's pushed multi-agent integration path; named adopter Sony). ✓
- **Agentic pricing is mode-dependent (CLARIFIED — ADR-0006).** `MANAGED` planning LLM = flat ~$0.006/query ($4/1k agentic + $1/1k underlying, ~2 retrieves). `CUSTOM` = $1/1k underlying **+ your model's token bill** (token-metered). The original "flat per-query" was right for `MANAGED`, incomplete for `CUSTOM`. eu Haiku/Nova rates + `eu.` profile still console-verify. Ref: bedrock/pricing.
- Document-level ACL filtering on all connectors **except Web Crawler** exists, but is **unused in MVP** because the corpus is employee-readable by policy (ADR-0010) and `/query` has no per-user identity (ADR-0009). ✓
- Launch blog updated 19 Jun 2026 — docs iterating fast; re-verify [VERIFY] items periodically.

## [VERIFY] items — investigated 2026-06-21/22 (detail in `01_architecture` §8)
- **A — Confluence connector + managed vector store in eu-west-1 — PARTIAL:** Managed KB can
  be created with a managed vector store in eu-west-1, and connector presence is verified in
  the eu-west-1 console (S3, Confluence, Custom; Confluence has no preview badge). Still
  verify Confluence configuration with selected spaces/auth/attachments.
- **B — multimodal** — **RESOLVED:** the Confluence connector **skips** images/diagrams/tables (S3/Custom only). Diagram-heavy spaces → custom S3 path.
- **C — CDK coverage** — **RESOLVED as design baseline:** no native managed-KB `Cfn` type yet; use a **Lambda-backed custom resource** behind `ManagedKbConstruct`. **Must verify before implementation:** the live eu-west-1 SDK/API accepts the claimed managed-KB create/update/delete shapes.
- **D — pricing/models/runtime** — **PARTIAL:** pricing is resolved as a public-pricing baseline (ADR-0006): `MANAGED` flat ~$0.006/query, `CUSTOM` token-metered. **Pricing evidence is not a Step 0 blocker;** reconcile first bake-off bill/Cost Explorer data before budget approval or a `CUSTOM` decision. Model access is enabled, but exact model IDs / `eu.` profile still need recording for the bake-off; agentic runtime shape is verified in current SDK/API references, with live account behavior still pending.

## Reading orders
- **Principal review (~40 min):** README → `01_architecture` → `02_diagrams` → `03_build_plan` adversarial review + ratify list.
- **Implementer:** README → `01` → `06_playbook` + `05_agents_md` (set up build process) → `03` slices → `04` for language.

## Conventions
- eu-west-1 only; OpenSearch not used; CDK TypeScript; ingestion Python.
- MVP `/query` access = REST API resource-policy IP allowlist only; no HTTP API + WAF IP gate.
- Retrieval core = Managed KB + verified agentic runtime operation; app layer decoupled behind ports.
- Diagrams are Mermaid — render in GitHub/wikis/Cursor; ask for a pre-rendered PDF if your viewer doesn't.
- Earlier documents (`rag_architecture_v2.md`, `rag_architecture_v3_managed_kb.md`, the eu-west-1 appendix, etc.) are **superseded by this 00–06 set** but retained in the folder for history.
