> **Archived 2026-11-18.** Historical record; it describes the system as it was on 2026-07-16. Current facts: AGENTS.md, docs/decision-log.md, docs/system/.

# RAG System - Production Build Plan (v3.4)

> Companion to `01_architecture.md`. Re-cuts the work around the 2026-07-12 rethink: four architecture planes, `IngestionStack` + `RetrievalStack`, and S3-first multimodal ingestion. *(The original "measured comparison" between the Managed KB path and the S3 Vectors engine was superseded by ADR-0017 - see the banner below.)*
>
> **⚠️ Superseded by ADR-0017 + `docs/10` (2026-07-16).** The "measured comparison between the Managed KB path and the S3 Vectors engine" was replaced by an **owner decision (ADR-0017): S3 Vectors IS the target**, decided by a ~30-question **cutover spot check**, not a measured bake-off. The **active build plan is now `docs/10_next_phase_vertical_slices.md`**, whose functional slices + hardening list (much of it already built in code) supersede the slice framing here. Use this doc for the four-plane background; use `docs/10` for what to build next.

## Execution order - START HERE
> The slices below are the *full* build. But per **ADR-0001** (prove the days-old core cheaply *before* scaffolding around it), do these first - don't jump to Slice 0.

**Step 0 - Console gate (~½ day). [complete for baseline prep; still document open evidence]**
In the **eu-west-1 console**: confirm Managed Knowledge Base is GA, a managed vector store is selectable, and the connectors you need exist (resolves **[VERIFY] A**). Enable **Bedrock model access** (Haiku + Sonnet, used by the S3 Vectors engine and any `CUSTOM` variant). Confirm the SDK/API shapes needed for both retrieval candidates. Current pricing evidence is no longer a Step 0 blocker; reconcile pricing against the first real bill / before budget approval (ADR-0006). **Added by the 2026-07-13 fact-check (docs/09 Phase 0, ticket #1):** verify the Managed KB Confluence connector's multimodal behavior, the live `S3_VECTORS` KB lifecycle, the sidecar contract vs the **1 KB total / 35-key** metadata cap (D-25 amendment 2026-09-24), and the Haiku residency stance (`eu.` profile vs in-region).

**Step 1 - ~~Measured retrieval comparison~~ → cutover spot check (ADR-0017 reframed the hinge).**
The retrieval engine is no longer chosen by a measured accuracy/cost bake-off - the owner chose the S3 Vectors engine (ADR-0017). What remains is a qualitative **cutover spot check**: after the first dev deploy, run ~30 real questions through both `/query`s (legacy Managed KB vs S3 Vectors) on identical frozen corpus, owner go/no-go, then delete the legacy engine. A `CUSTOM` Haiku/Sonnet FM variant remains a separate open choice. (ADR-0002/0004/0006/0015/0017.)

**Step 2 - Lock the remaining decisions:** FM mode, router scope, org-wide daily cap, and whether future document-level access controls are needed. (The retrieval engine is already decided - ADR-0017.)

**Step 3 - Scaffold / build.** Split `RagStack` into `IngestionStack` and `RetrievalStack`. Build the S3 evidence spine, metadata contract, two retrieval adapters, retrieval strategy, query API, evaluation, cost guard, and audit trail.

**Prereqs to line up now:** AWS eu-west-1 access + Bedrock model access; a representative corpus sample; a **named owner** for the 20-question set.

---

## Actual implementation status - 2026-06-23 (DEPLOYED & live-verified)

> The full stack is **deployed to eu-west-1** (`cdk deploy` → `CREATE_COMPLETE`) and end-to-end
> verified live: KB ACTIVE, S3 data source AVAILABLE, ingestion indexed the seed corpus, both tiers
> (exact + agentic) return cited grounded answers, honest refusal works, the cost cap/kill-switch/
> circuit-breaker and the IP allowlist are proven, and the eval-harness scaffold runs as the gate.
> The legacy single-stack proof is live. The remaining gate is the **first dev deploy** of the S3 Vectors engine then the **cutover spot check** (ADR-0017), plus Confluence live exercise and eval calibration. See `docs/10`, `DEPLOY.md` + `01_architecture` top.

### Pre-gate build status (historical, 2026-06-22)

**Completed / pre-gate implemented:**
- TypeScript project scaffold with `npm` scripts for `typecheck`, `lint`, `test`, and `synth`.
- `src/core`: dependency-free `Result`, typed error unions, domain entities, and `assertNever`.
- `src/modules`: deterministic classifier, port-only `Router`, shared `AnswerPolicy`, bounded agentic config builder, and a transport-agnostic serving handler.
- `src/modules/ports`: AWS-free ports for retrieval, exact lookup, live data, cost guard, grounding, ingestion, and audit logging.
- `src/adapters/fake`: in-memory fakes for every port.
- Pre-gate production adapters with mock/unit coverage: Bedrock retrieval (`Retrieve` + `AgenticRetrieveStream`), Bedrock Guardrails (`ApplyGuardrail`), DynamoDB exact lookup/cost cap, CloudWatch audit logging, API Gateway Lambda serving, and a Jira live-data adapter (`LiveDataPort`: read-only, time-boxed, fail-soft - ticket #13; **now router-wired**, docs/10 slice 7).
- `infra/app.ts`: eu-west-1 CDK stack with cost/exact tables, audit log group, `ManagedKbConstruct`, and a wired `QueryApiConstruct` (Guardrail + query Lambda + REST API resource-policy IP allowlist). The API allowlist is closed by default with `203.0.113.0/24` until real office/VPN CIDRs are passed by context or props; invalid CIDRs and global `/0` ranges are rejected at synth time.
- `tests/fitness`: region pin, no-AWS-in-core, adapter-rule visibility, max-agent-iteration checks, `/query` REST API/IP-allowlist shape, and `/query` IAM + Guardrail hardening (TransactWriteItems, agentic streaming actions, Guardrail BLOCK, KB-role retention).
- `ingestion/` (Python, GitLab export, ticket #11): pure I1 core (SHA-gated idempotent writes, manifest diff keyed by `repo+path`, tombstoning) behind injected Protocol ports, with a **stdlib-only** GitLab client (urllib - no Docker/bundling needed for the Lambda) + boto3 adapters (runtime SDK) + a nightly Lambda handler, now deployed by `IngestionConstruct` (Lambda + EventBridge nightly + SQS DLQ). 47 stdlib-`unittest` tests green with **zero AWS calls** (ADR-0013); `python3 -m py_compile` clean. Hardened across Codex reviews: fail-closed enumeration, cross-repo key isolation, ambiguous-identifier conflict-drop, unconditional self-healing `StartIngestionJob`, case-insensitive pagination, malformed-content preservation. Exact-index writes match the `DynamoExactLookup` `kind#value` key scheme; the manifest lives outside the connector's crawl prefix.
- `spikes/bakeoff`: historical name for the throwaway comparison scripts; update it to compare the Managed Knowledge Base path and S3 Vectors engine on the same S3 evidence spine.
- `spikes/bakeoff/questions.example.json` and `SCORING.md`: 20-question category-balanced
  template plus human scoring rubric for the Step 1 smoke test.

**Implementation decisions already encoded in code:**
- `GenerationPort` is absent; managed generation is represented by the retrieval evidence path and `AnswerPolicy` owns grounding/refusal.
- Exact-tier routing is `ExactLookup + Retrieve`, with citation references offset when evidence is combined.
- Agentic/default routing calls `CostGuardPort.authorizeAgenticCall(...)` before retrieval; exact routing does not spend from the agentic cap.
- `/query` application logic records every request through `AuditLogPort` and fails closed if the audit write fails, matching ADR-0009's MVP audit substitute.
- Grounding refusals preserve optional trace events from `GroundingPort` into the audit event, so ticket #10's "log every block with traceEvent" requirement has an AWS-free path ready for the real Guardrails adapter.
- `buildAgenticConfig` rejects missing/under/over-bounded `maxAgentIteration`; it does not silently clamp.
- `AnswerPolicy` resolves internal citation pointers into caller-facing snippets/source metadata and drops dangling passage refs at the boundary.
- Agentic Bedrock calls carry the same Guardrail id/version that `GuardrailsGrounding` uses for non-agentic `ApplyGuardrail`.

**Validation snapshot:**
- `python3 -m py_compile spikes/bakeoff/bakeoff.py` and `ingestion/gitlab_export/*.py`
- `cd ingestion && python3 -m unittest discover -s tests -t .` (47 passed, zero AWS)
- `npm run typecheck`
- `npm run lint`
- `npm test` (156 passed, 3 todo; CDK fitness tests bundle the query + managed-KB Lambdas)
- `npm run synth` (passes outside the local sandbox; sandboxed `tsx` hits an IPC-pipe `EPERM`)
- `git diff --check`

**Now deployed & live-verified** (baseline KB/data-source provisioning, ingestion, `/query` exact+agentic, cost controls - all proven against the real API). **Remaining gates:** the measured retrieval comparison, exact model IDs/inference profiles, representative corpus, named real-query owner, Confluence (#12), and deferred ops tracks (SSO, observability, multi-account CI/CD).

## Confirmed context
- **Users:** internal colleagues, org-wide.
- **Accuracy bar:** high - the launch gate and organising principle.
- **Access:** all indexed docs are employee-readable by policy (ADR-0010) → permission-free retrieval; **no SSO/per-user auth for MVP (ADR-0009)** - `/query` is an **API Gateway REST API** gated by a resource-policy IP allowlist (office/VPN). This is an accepted MVP risk: no per-user audit, revocation, throttling, abuse attribution, or `userContext` ACL enforcement; restricted docs are made employee-readable upstream or excluded.
- **Backend:** Managed Knowledge Base path as the live baseline; S3 Vectors engine as the measured alternative; both behind `RetrievalPort`.
- **Latency:** forgiving (internal); agentic multi-hop latency acceptable for complex queries.

## Launch bar (four gates; all must be green on the eval set)
1. **Retrieval accuracy** - right passages retrieved, incl. exact-identifier categories.
2. **Groundedness** - answers supported by retrieved evidence (Guardrails contextual grounding via `policyConfiguration`).
3. **Honest refusal** - unanswerable/weak queries refuse, not guess.
4. **Freshness** - no stale citations (GitLab tombstoning; connector incremental sync).
Accuracy leads; it does not trail.

## Three tracks (parallel, gate each other)
- **Product spine:** KB construct, source eligibility, ingestion, router, serving, cost, Jira - built to the DoD below.
- **Platform foundation:** dev/staging/prod accounts; GitLab CI with `cdk diff` + manual prod approval; VPC + endpoints; REST API resource-policy IP allowlist on `/query` (no SSO/per-user auth - ADR-0009); Secrets + rotation; KMS (prod CMK / dev default).
- **Trust/quality (leads):** eval harness from Phase 1; golden-set regression gate in CI; Guardrails grounding; freshness tests.

## Definition of done (every product slice)
Works through its interface with a real adapter; emits metrics; has a failure mode + DLQ; integration-tested against a real test account; least-privilege IAM; idempotent where it writes state; contributes to/passes the eval gate where it touches retrieval/answers.

## Slices (accuracy-front-loaded)
> **Two views of the same work - read this.** The **slices below are the narrative + definition-of-done** (the "what good looks like" per area). The **grabbable execution units are the 16 vertical tracer-bullet tickets in [`08_tickets.md`](08_tickets.md)** - that's what you pick up and build, with explicit `Blocked by` dependencies. Slice numbers and ticket numbers do **not** map 1:1 (tickets are thinner vertical slices). When in doubt, the tickets are the source of truth for *order*; the slices are the source of truth for *done*.
- **0 - Skeleton & ports.** Folders, `Result`/errors, all ports + fakes, CDK app, CI (no-AWS-in-core lint; **boundary/real-seam fitness test per ADR-0012** - boundary ports = 1 real + 1 fake, real seams = ≥2 production adapters; region fitness test). *Exit:* builds; `cdk synth` green; stub router on fakes.
- **0.5 - Environments & pipeline.** dev/staging/prod accounts; GitLab CI; prod manual-approval gate with `cdk diff`. *Exit:* empty stack deploys to staging via pipeline.
- **1 - IngestionStack + S3 evidence spine.** S3 raw/normalized evidence, metadata sidecars, exact index, Step Functions sync, Managed Knowledge Base path, and S3 Vectors engine. *Exit:* both retrieval candidates receive the same corpus and sync status is visible.
- **2 - Confluence connector + VERIFY A/B.** Connect one employee-readable space; record source-owner approval for org-wide retrieval (ADR-0010); test permissions, incremental sync, deletes, attachments, images, citations. Decide native-vs-custom per space. *Exit:* Confluence retrieval verified or routed to custom path; no restricted spaces indexed.
- **3 - GitLab export → S3 → S3 connector.** Custom Python ingestion, metadata, tombstoning, `StartIngestionJob`. **Nightly** sync is the MVP deliverable. Scope only employee-readable repos/paths with source-owner approval for org-wide retrieval (ADR-0010). **SHA-gated idempotent writes** - write an S3 object only on real content change so the KB's incremental sync never re-embeds unchanged docs (invariant I1). **Post-MVP fast-follow:** GitLab push-webhook → on-merge sync for near-real-time freshness on a critical path-prefix (e.g. `runbooks/`, `security/`), pushing only changed files. *Exit:* GitLab docs answerable with citations; unchanged docs not reprocessed on re-sync; no restricted repos/paths indexed.
- **4 - Query API + IP allowlist (ADR-0009).** API Gateway **REST API** gated by a **resource-policy IP allowlist** (`aws:SourceIp`, include IPv6 ranges if applicable) - no SSO/per-user auth in MVP, accepted risk documented in ADR-0009; thin handler → router. *Exit:* `/query` returns answers, reachable only from allowlisted (office/VPN) networks.
- **5 - Retrieval strategy + classifier.** Tiered routing (simple/exact/agentic/live), deterministic identifier detection, metadata filters, freshness/deprecation rules, and selection between the Managed Knowledge Base path and S3 Vectors engine. *Exit:* routing, retrieval candidate, citations, cost, and latency are logged for evaluation.
- **6 - Cost controls (org-wide only - ADR-0005/0007).** Real-time **org-wide agentic query-count cap** (atomic DynamoDB counter, day-one default 10 per UTC day; no per-team breakdown, no per-call cost reserve/reconcile); `maxAgentIteration` cap; max tokens; kill switch (DynamoDB item checked atomically with the counter - ADR-0007 update; `/rag/kill-switch` is the admin handle); daily Budgets alarm → circuit-breaker. *Exit:* org-wide daily cap enforced; agentic cost bounded. *Note:* this deliberately conservative cap is a shared hard ceiling while token costs are measured; revisit it with cost and fairness evidence.
- **7 - Guardrails grounding (ADR-0008).** Apply contextual grounding + honest refusal through one `AnswerPolicy`. Attach in-call `policyConfiguration.bedrockGuardrailConfiguration` only for a verified `CUSTOM` path; on the default `MANAGED` path, use post-retrieval `ApplyGuardrail`. Contextual grounding is block/allow, not redaction; do not generalize that to every Guardrails policy. MVP stance: **moderate-high** threshold; on failure a **graceful refusal** ("I couldn't find a grounded answer in the docs"), not a block-page; **log every block with its `traceEvent`** for tuning; precise threshold **calibrated later with the eval harness** (ADR-0002, ratify #3). Honest-refusal over confident-guessing. **Applies to every answer-producing path** (simple / exact / agentic / live) via a single Answer Policy module, so no path ships ungrounded. *Exit:* ungrounded answers refused gracefully and logged, on all paths.
- **8 - Jira live tool.** Live expansion, time-boxed, fail-soft, read-only. *Exit:* live ticket queries enriched without breaking doc-only answers.
- **9 - Full eval harness + regression gate.** Categorised golden set; CI regression gate; Guardrails grounding measured; trace-event-based failure attribution. *Exit (LAUNCH GATE):* four accuracy gates green.
- **10 - AgentCore Gateway (optional).** Expose KB as MCP target if you need MCP/session memory/managed observability or to share the KB with other agents. Else call the verified agentic runtime operation directly. *Exit:* decided on need.
- **11 - Production hardening.** Observability, runbooks, DLQs, throttling, org-wide cost dashboard (no per-team breakdown - ADR-0005), kill-switch runbook.

## Cost model (CLARIFIED - ADR-0006, supersedes the ADR-0003 retraction)
- **Implementation warning (ADR-0011):** keep the numbers below as the design baseline, but do not rely on them for budget approval or a `CUSTOM` model decision until Step 1 captures measured billing data and pricing is reconciled against the current AWS bill / Cost Explorer. Pricing evidence is not a Step 0 blocker.
- Dimensions (verbatim, https://aws.amazon.com/bedrock/pricing/, region-uniform): storage *"$5.00 per GB of raw data / month"*; standard retrieval *"$1.00 per 1,000 API calls."*
- **Agentic pricing is mode-dependent:**
  - **`MANAGED` planning LLM** - *"$4.00 per 1,000 Agentic Retrieve API calls + $1.00 per 1,000 underlying Retrieve API calls"*. This is API-metered managed pricing with no customer model token charge. With about two underlying retrieves it works out to **~$0.006/query**, but the per-query estimate depends on the underlying retrieve count.
  - **`CUSTOM` (your model)** - *"$1.00 per 1,000 underlying Retrieve API calls plus model provider pricing for the LLM"* ⇒ token-metered (Sonnet-class ~$0.068/query, Haiku-class ~$0.011/query).
- Avoids a standing vector-database cost floor entirely - still true. Multimodal parsing, embeddings, reranking included free.
- **Router-as-cost-lever is mode-dependent:** on `MANAGED` cost is uniform, so the simple lane is only a latency tweak (likely skip for MVP); on `CUSTOM`-capable the simple lane is a real cost lever. Don't over-build the classifier; decide from smoke-test numbers.
- **Levers:** `maxAgentIteration`=2–3 (cost knob on `CUSTOM`), org-wide cap + kill-switch (ADR-0005 - no per-team breakdown), the cheap simple lane.
- **Action:** measure the Managed Knowledge Base path against the S3 Vectors engine on accuracy **and** cost before committing retrieval backend, FM mode, router scope, and cap.
- **Cost target against budget (fills ratify #5):** ~100 users × ~5 q/day × ~22 days ⇒ **~11,000 queries/month**; budget **£600/month (~$760)**. **`MANAGED` ≈ $66/mo + storage is a working estimate, not a promise; it assumes about two underlying retrieves per query.** `CUSTOM`+Sonnet ≈ **$748/mo** and `CUSTOM`+Haiku ≈ **$121/mo** are also estimates that must be reconciled against selected models, token use, storage, Guardrails, infra, FX, and real billing.
- **Full cost model - the per-query figures are NOT the whole bill (Codex finding #5).** Budget against *all* dimensions, in one USD model with a GBP FX policy:
  - **Storage:** corpus GB × $5/GB·mo.
  - **Guardrails contextual grounding:** priced separately by text units - add it (every answered query is assessed).
  - **Infra:** API Gateway (REST) + Lambda + DynamoDB (cost counter, exact-lookup) + S3 + CloudWatch + Secrets/KMS.
  - **FX:** £/$ moves - hold a **10–20% buffer**; £600≈$760 today is not a fixed ceiling.
  - **Implication:** `CUSTOM`+Sonnet likely **blows £600 outright** once storage + Guardrails + infra + FX are added - reinforcing `MANAGED` as the default. `MANAGED` likely keeps comfortable headroom, but confirm with measured usage and billing.

## Adversarial review
- **Days-old service, no field precedent for the new Agentic Retriever.** Mitigation (ADR-0001): early eval (week-one smoke test) is the risk control; the port allows swapping to a different *managed* backend - the self-managed pipeline is **not** a buildable fallback.
- **Accuracy unproven on your corpus** - measured gate (slices 1, 9), not faith.
- **CDK/CloudFormation coverage uncertainty for managed KB** - the old broad claim "no native CloudFormation support" is stale. Current docs expose managed data-source pieces and S3 Vectors storage, but still document Knowledge Base configuration types as `VECTOR | KENDRA | SQL`. Keep the live-proven **Lambda-backed custom resource** behind `ManagedKbConstruct` until target-account proof shows native CDK/CloudFormation covers the full managed-KB create/update/delete workflow.
- **Cost** - **mode-dependent (ADR-0006).** `MANAGED` agentic uses flat API pricing; `~$0.006/query` and `~$66/mo` are estimates based on about two underlying retrieves and 11k monthly queries. The S3 Vectors engine adds vector storage/query and Haiku-class generation costs; `CUSTOM`-capable Sonnet remains the high-cost variant. Guarded by an org-wide cap + kill-switch (ADR-0005, no per-team breakdown). eu Haiku/Nova token rates + `eu.` profile remain console-verify.
- **Lock-in** - the proposed target keeps GitLab and diagram-heavy or multimodal Confluence in the S3 evidence spine. Native text-heavy Confluence is only a proof-only shortcut while its documented connector path depends on OpenSearch Serverless. The port boundary keeps the app portable.
- **VERIFY items (investigated 2026-06-21/22, refreshed 2026-07):** A is partially verified: Managed KB can be created with a managed vector store, and S3/Confluence/Custom connectors are present. AWS docs currently mark the Confluence connector as preview, and selected spaces/auth/attachments/deletes still need configuration proof. B (multimodal source choice) is resolved by AWS docs: S3/custom sources are required for multimodal content; extraction quality still needs corpus tests. C (CDK/CloudFormation) is not a blanket "missing support" claim anymore: managed data-source and S3 Vectors shapes exist, but full managed-KB workflow coverage must be proven before replacing the custom resource. D pricing remains a public-pricing baseline to reconcile against the first real bill (ADR-0006). Runtime shape is now verified: current JS SDK and botocore expose `AgenticRetrieveStream`; local AWS CLI `2.35.9` is not sufficient for streaming-operation proof.

## Decisions the panel must ratify
1. Numeric eval bar per category (launch gate; proves Managed KB / agentic on your corpus).
2. Golden-set size/composition + owner.
3. Guardrails grounding threshold + judge-validation method - *started* at moderate-high with graceful refusal (ADR-0008); *finalised* with the eval harness.
4. Regression tolerance + eval re-validation cadence.
5. **Org-wide** daily cost cap + `maxAgentIteration` value (no per-team breakdown - ADR-0005). Retrieval engine is chosen (S3 Vectors, ADR-0017); FM mode still from ADR-0004/0006.
6. Whether nightly GitLab freshness is acceptable for highest-stakes docs.
7. Source-owner approval that selected Confluence spaces, GitLab repos/paths, and S3 prefixes are employee-readable for org-wide retrieval (ADR-0010).
8. Resolution of VERIFY A/B/C/D plus the target agentic runtime operation shape (Confluence connector; multimodal; CDK coverage; pricing/models/API).
