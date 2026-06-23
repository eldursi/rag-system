# RAG System — Production Build Plan (v3.1)

> Companion to `01_architecture.md`. Re-cuts the work for production given: internal, **org-wide**, **high-accuracy** bar, on **Managed Knowledge Base + Agentic Retrieval** in eu-west-1. Defines the launch bar, per-slice definition-of-done, slices, and the adversarial review. Carries over the production discipline from the earlier self-managed plan unchanged — only the retrieval mechanism changed.

## Execution order — START HERE
> The slices below are the *full* build. But per **ADR-0001** (prove the days-old core cheaply *before* scaffolding around it), do these first — don't jump to Slice 0.

**Step 0 — Console gate (~½ day). [complete for bake-off prep; still document evidence]**
In the **eu-west-1 console**: confirm Managed KB is GA, a managed vector store is selectable, and the connectors you need exist (resolves **[VERIFY] A**). Enable **Bedrock model access** (Haiku + Sonnet, for the bake-off). Confirm the SDK/API shape needed for the managed-KB custom resource, and prove the agentic retrieval runtime operation shape in the target account (ADR-0011). Current pricing evidence is no longer a Step 0 blocker; reconcile pricing after the bake-off / before budget approval. *If the managed KB or agentic runtime API isn't actually available in Dublin, STOP — the AWS-touching plan pauses here.*

**Step 1 — Bake-off spike (week 1). [the hinge]**
Console or a ~100-line boto3 script — **no CDK yet**. Ingest a representative real-doc sample; assemble **~20 categorized real questions** with known-good answers; run each through `Retrieve` and the verified agentic retrieval runtime operation in **`MANAGED`** and **`CUSTOM`(Haiku / Sonnet)**; record **accuracy** (eyeball) + **cost** (token bill / Cost Explorer once available). → go/no-go on the core; the **FM decision**; real per-query cost; whether the **simple Tier** is needed. (ADR-0002/0004/0006.)

**Step 2 — Lock the provisional decisions** the spike informed: FM mode (`MANAGED` vs `CUSTOM`), router scope (2-tier vs add the simple tier), the org-wide daily cap number (ADR-0007). Update the relevant ADRs.

**Step 3 — Scaffold / build.** The AWS-free skeleton exception has already been granted by ADR-0013: ports, fakes, `Result`/errors/entities, tests, and a CDK app stub may exist before the bake-off. Dev/staging/prod deploy targets, GitLab CI deploy stages, `ManagedKbConstruct`, real adapters, ingestion against AWS, and `/query` remain blocked until Step 0/1 are green and written back.

**Prereqs to line up now:** AWS eu-west-1 access + Bedrock model access; a representative corpus sample; a **named owner** for the 20-question set.

---

## Actual implementation status — 2026-06-23 (DEPLOYED & live-verified)

> The full stack is **deployed to eu-west-1** (`cdk deploy` → `CREATE_COMPLETE`) and end-to-end
> verified live: KB ACTIVE, S3 data source AVAILABLE, ingestion indexed the seed corpus, both tiers
> (exact + agentic) return cited grounded answers, honest refusal works, the cost cap/kill-switch/
> circuit-breaker and the IP allowlist are proven, and the eval-harness scaffold runs as the gate.
> Steps 0/1's *create/runtime* unknowns are resolved live; the remaining gate is the **bake-off**
> (accuracy/cost), Confluence (#12), and calibration. See `DEPLOY.md` + `01_architecture` top.

### Pre-gate build status (historical, 2026-06-22)

**Completed / pre-gate implemented:**
- TypeScript project scaffold with `npm` scripts for `typecheck`, `lint`, `test`, and `synth`.
- `src/core`: dependency-free `Result`, typed error unions, domain entities, and `assertNever`.
- `src/modules`: deterministic classifier, port-only `Router`, shared `AnswerPolicy`, bounded agentic config builder, and a transport-agnostic serving handler.
- `src/modules/ports`: AWS-free ports for retrieval, exact lookup, live data, cost guard, grounding, ingestion, and audit logging.
- `src/adapters/fake`: in-memory fakes for every port.
- Pre-gate production adapters with mock/unit coverage: Bedrock retrieval (`Retrieve` + `AgenticRetrieveStream`), Bedrock Guardrails (`ApplyGuardrail`), DynamoDB exact lookup/cost cap, CloudWatch audit logging, API Gateway Lambda serving, and a Jira live-data adapter (`LiveDataPort`: read-only, time-boxed, fail-soft — ticket #13; not yet router-wired).
- `infra/app.ts`: eu-west-1 CDK stack with cost/exact tables, audit log group, `ManagedKbConstruct`, and a wired `QueryApiConstruct` (Guardrail + query Lambda + REST API resource-policy IP allowlist). The API allowlist is closed by default with `203.0.113.0/24` until real office/VPN CIDRs are passed by context or props; invalid CIDRs and global `/0` ranges are rejected at synth time.
- `tests/fitness`: region pin, no-AWS-in-core, adapter-rule visibility, max-agent-iteration checks, `/query` REST API/IP-allowlist shape, and `/query` IAM + Guardrail hardening (TransactWriteItems, agentic streaming actions, Guardrail BLOCK, KB-role retention).
- `ingestion/` (Python, GitLab export, ticket #11): pure I1 core (SHA-gated idempotent writes, manifest diff keyed by `repo+path`, tombstoning) behind injected Protocol ports, with a **stdlib-only** GitLab client (urllib — no Docker/bundling needed for the Lambda) + boto3 adapters (runtime SDK) + a nightly Lambda handler, now deployed by `IngestionConstruct` (Lambda + EventBridge nightly + SQS DLQ). 47 stdlib-`unittest` tests green with **zero AWS calls** (ADR-0013); `python3 -m py_compile` clean. Hardened across Codex reviews: fail-closed enumeration, cross-repo key isolation, ambiguous-identifier conflict-drop, unconditional self-healing `StartIngestionJob`, case-insensitive pagination, malformed-content preservation. Exact-index writes match the `DynamoExactLookup` `kind#value` key scheme; the manifest lives outside the connector's crawl prefix.
- `spikes/bakeoff`: throwaway boto3 bake-off script using the verified `AgenticRetrieveStream` shape from current SDK/API packages, with placeholders for the real KB id/model ARNs/questions.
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

**Now deployed & live-verified** (KB/data-source provisioning, ingestion, `/query` exact+agentic, cost controls — all proven against the real API). **Remaining gates:** the **bake-off** (exact model IDs/inference profiles, representative corpus, named 20-question owner, measured accuracy/cost), the eval harness's real golden set + calibrated bars (#15), Confluence (#12), and the deferred ops tracks (SSO, observability, multi-account CI/CD).

## Confirmed context
- **Users:** internal colleagues, org-wide.
- **Accuracy bar:** high — the launch gate and organising principle.
- **Access:** all indexed docs are employee-readable by policy (ADR-0010) → permission-free retrieval; **no SSO/per-user auth for MVP (ADR-0009)** — `/query` is an **API Gateway REST API** gated by a resource-policy IP allowlist (office/VPN). This is an accepted MVP risk: no per-user audit, revocation, throttling, abuse attribution, or `userContext` ACL enforcement; restricted docs are made employee-readable upstream or excluded.
- **Backend:** Managed KB + the verified agentic retrieval runtime API, decoupled behind ports. The runtime operation is `AgenticRetrieveStream`; use current SDKs rather than the local AWS CLI for the streaming operation.
- **Latency:** forgiving (internal); agentic multi-hop latency acceptable for complex queries.

## Launch bar (four gates; all must be green on the eval set)
1. **Retrieval accuracy** — right passages retrieved, incl. exact-identifier categories.
2. **Groundedness** — answers supported by retrieved evidence (Guardrails contextual grounding via `policyConfiguration`).
3. **Honest refusal** — unanswerable/weak queries refuse, not guess.
4. **Freshness** — no stale citations (GitLab tombstoning; connector incremental sync).
Accuracy leads; it does not trail.

## Three tracks (parallel, gate each other)
- **Product spine:** KB construct, source eligibility, ingestion, router, serving, cost, Jira — built to the DoD below.
- **Platform foundation:** dev/staging/prod accounts; GitLab CI with `cdk diff` + manual prod approval; VPC + endpoints; REST API resource-policy IP allowlist on `/query` (no SSO/per-user auth — ADR-0009); Secrets + rotation; KMS (prod CMK / dev default).
- **Trust/quality (leads):** eval harness from Phase 1; golden-set regression gate in CI; Guardrails grounding; freshness tests.

## Definition of done (every product slice)
Works through its interface with a real adapter; emits metrics; has a failure mode + DLQ; integration-tested against a real test account; least-privilege IAM; idempotent where it writes state; contributes to/passes the eval gate where it touches retrieval/answers.

## Slices (accuracy-front-loaded)
> **Two views of the same work — read this.** The **slices below are the narrative + definition-of-done** (the "what good looks like" per area). The **grabbable execution units are the 16 vertical tracer-bullet tickets in [`08_tickets.md`](./08_tickets.md)** — that's what you pick up and build, with explicit `Blocked by` dependencies. Slice numbers and ticket numbers do **not** map 1:1 (tickets are thinner vertical slices). When in doubt, the tickets are the source of truth for *order*; the slices are the source of truth for *done*.
- **0 — Skeleton & ports.** Folders, `Result`/errors, all ports + fakes, CDK app, CI (no-AWS-in-core lint; **boundary/real-seam fitness test per ADR-0012** — boundary ports = 1 real + 1 fake, real seams = ≥2 production adapters; region fitness test). *Exit:* builds; `cdk synth` green; stub router on fakes.
- **0.5 — Environments & pipeline.** dev/staging/prod accounts; GitLab CI; prod manual-approval gate with `cdk diff`. *Exit:* empty stack deploys to staging via pipeline.
- **1 — Managed KB + minimal eval.** `ManagedKbConstruct` (native `Cfn` or Lambda-backed custom resource — design baseline is custom resource, but verify live SDK/API shape first); ingest a small S3 sample; call `Retrieve` and the verified agentic runtime operation; run a minimal eval set. *Exit:* real accuracy + cost numbers on your corpus, early.
- **2 — Confluence connector + VERIFY A/B.** Connect one employee-readable space; record source-owner approval for org-wide retrieval (ADR-0010); test permissions, incremental sync, deletes, attachments, images, citations. Decide native-vs-custom per space. *Exit:* Confluence retrieval verified or routed to custom path; no restricted spaces indexed.
- **3 — GitLab export → S3 → S3 connector.** Custom Python ingestion, metadata, tombstoning, `StartIngestionJob`. **Nightly** sync is the MVP deliverable. Scope only employee-readable repos/paths with source-owner approval for org-wide retrieval (ADR-0010). **SHA-gated idempotent writes** — write an S3 object only on real content change so the KB's incremental sync never re-embeds unchanged docs (invariant I1). **Post-MVP fast-follow:** GitLab push-webhook → on-merge sync for near-real-time freshness on a critical path-prefix (e.g. `runbooks/`, `security/`), pushing only changed files. *Exit:* GitLab docs answerable with citations; unchanged docs not reprocessed on re-sync; no restricted repos/paths indexed.
- **4 — Query API + IP allowlist (ADR-0009).** API Gateway **REST API** gated by a **resource-policy IP allowlist** (`aws:SourceIp`, include IPv6 ranges if applicable) — no SSO/per-user auth in MVP, accepted risk documented in ADR-0009; thin handler → router. *Exit:* `/query` returns answers, reachable only from allowlisted (office/VPN) networks.
- **5 — Retrieval router + classifier.** Tiered routing (simple/exact/agentic/live); deterministic identifier detection + a complexity heuristic. **Scope note (CLARIFIED — ADR-0006):** routing is a latency/appropriateness optimisation, and a **cost** lever *only on the `CUSTOM`-capable FM path* (on `MANAGED`, agentic is flat ~$0.006/query, so cost is uniform). Start with a simple v1 (agentic-by-default + exact-lookup); add the cheap simple tier before launch only if the bake-off lands on `CUSTOM`-capable and cost/latency demand it. Don't over-build the classifier. *Exit:* queries routed appropriately; routing + tier **+ per-query cost** logged for eval.
- **6 — Cost controls (org-wide only — ADR-0005/0007).** Real-time **org-wide query-count cap** (atomic DynamoDB counter, ~2,000/day; no per-team breakdown, no per-call cost reserve/reconcile); `maxAgentIteration` cap; max tokens; kill switch (DynamoDB item checked atomically with the counter — ADR-0007 update; `/rag/kill-switch` is the admin handle); daily Budgets alarm → circuit-breaker. *Exit:* org-wide daily cap enforced; agentic cost bounded. *Note:* mainly a runaway/abuse guard on `MANAGED` (flat ~$0.006/query); revisit a cost-based reserve only if the bake-off picks `CUSTOM`-capable.
- **7 — Guardrails grounding (ADR-0008).** Attach `policyConfiguration.bedrockGuardrailConfiguration` to agentic calls; contextual grounding + honest refusal. **`BLOCK` only — `MASK` unsupported** (block-or-allow, not redaction). MVP stance: **moderate-high** threshold; on failure a **graceful refusal** ("I couldn't find a grounded answer in the docs"), not a block-page; **log every block with its `traceEvent`** for tuning; precise threshold **calibrated later with the eval harness** (ADR-0002, ratify #3). Honest-refusal over confident-guessing. **Applies to every answer-producing path** (simple / exact / agentic / live) via a single Answer Policy module — non-agentic paths apply the Guardrail with `ApplyGuardrail` — not just agentic calls, so no path ships ungrounded. *Exit:* ungrounded answers refused gracefully and logged, on all paths.
- **8 — Jira live tool.** Live expansion, time-boxed, fail-soft, read-only. *Exit:* live ticket queries enriched without breaking doc-only answers.
- **9 — Full eval harness + regression gate.** Categorised golden set; CI regression gate; Guardrails grounding measured; trace-event-based failure attribution. *Exit (LAUNCH GATE):* four accuracy gates green.
- **10 — AgentCore Gateway (optional).** Expose KB as MCP target if you need MCP/session memory/managed observability or to share the KB with other agents. Else call the verified agentic runtime operation directly. *Exit:* decided on need.
- **11 — Production hardening.** Observability, runbooks, DLQs, throttling, org-wide cost dashboard (no per-team breakdown — ADR-0005), kill-switch runbook.

## Cost model (CLARIFIED — ADR-0006, supersedes the ADR-0003 retraction)
- **Implementation warning (ADR-0011):** keep the numbers below as the design baseline, but do not rely on them for budget approval or a `CUSTOM` model decision until Step 1 captures measured bake-off billing data and pricing is reconciled against the current AWS bill / Cost Explorer. Pricing evidence is not a Step 0 blocker.
- Dimensions (verbatim, https://aws.amazon.com/bedrock/pricing/, region-uniform): storage *"$5.00 per GB of raw data / month"*; standard retrieval *"$1.00 per 1,000 API calls."*
- **Agentic pricing is mode-dependent:**
  - **`MANAGED` planning LLM** — *"$4.00 per 1,000 Agentic Retrieve API calls + $1.00 per 1,000 underlying Retrieve API calls"* (~2 underlying) ⇒ **~$0.006/query, flat, no token charge.** The original docs' "flat per-query" was right for this mode.
  - **`CUSTOM` (your model)** — *"$1.00 per 1,000 underlying Retrieve API calls plus model provider pricing for the LLM"* ⇒ token-metered (Sonnet-class ~$0.068/query, Haiku-class ~$0.011/query).
- Avoids the Aurora/OpenSearch DB floor entirely (no vector store to run) — still true. Multimodal parsing, embeddings, reranking included free.
- **Router-as-cost-lever is mode-dependent:** on `MANAGED` cost is uniform, so the simple lane is only a latency tweak (likely skip for MVP); on `CUSTOM`-capable the simple lane is a real cost lever. Don't over-build the classifier; decide from smoke-test numbers.
- **Levers:** `maxAgentIteration`=2–3 (cost knob on `CUSTOM`), org-wide cap + kill-switch (ADR-0005 — no per-team breakdown), the cheap simple lane.
- **Action:** in the week-one smoke test (ADR-0002/0004) bake off `MANAGED` vs `CUSTOM`-capable on accuracy **and** cost before committing FM, router scope, and the cap.
- **Cost target against budget (fills ratify #5):** ~100 users × ~5 q/day × ~22 days ⇒ **~11,000 queries/month**; budget **£600/month (~$760)**. **`MANAGED` ≈ $66/mo + storage — trivially under budget.** `CUSTOM`+Sonnet ≈ **$748/mo** (breaches £600 once storage added); `CUSTOM`+Haiku ≈ **$121/mo**.
- **Full cost model — the per-query figures are NOT the whole bill (Codex finding #5).** Budget against *all* dimensions, in one USD model with a GBP FX policy:
  - **Storage:** corpus GB × $5/GB·mo.
  - **Guardrails contextual grounding:** priced separately by text units — add it (every answered query is assessed).
  - **Infra:** API Gateway (REST) + Lambda + DynamoDB (cost counter, exact-lookup) + S3 + CloudWatch + Secrets/KMS.
  - **FX:** £/$ moves — hold a **10–20% buffer**; £600≈$760 today is not a fixed ceiling.
  - **Implication:** `CUSTOM`+Sonnet (~$748 agentic alone) **blows £600 outright** once storage + Guardrails + infra + FX are added — reinforcing `MANAGED` as the default. `MANAGED` (~$66) keeps comfortable headroom even with all dimensions.

## Adversarial review
- **Days-old service, no field precedent for the new Agentic Retriever.** Mitigation (ADR-0001): early eval (week-one smoke test) is the risk control; the port allows swapping to a different *managed* backend — the self-managed pipeline is **not** a buildable fallback.
- **Accuracy unproven on your corpus** — measured gate (slices 1, 9), not faith.
- **CDK coverage gap for managed KB** — confirmed no native `Cfn` type (VERIFY C); use a **Lambda-backed custom resource** behind `ManagedKbConstruct` (async `CREATING→ACTIVE` polling), behind a `useNativeCfn` flag for when AWS ships it.
- **Cost** — **mode-dependent (ADR-0006).** `MANAGED` agentic is flat ~$0.006/query (~$66/mo) — de-risked; `CUSTOM`-capable is token-metered (~$748/mo) and breaches £600 — the real risk. Decided by the FM bake-off. Guarded by an org-wide cap + kill-switch (ADR-0005, no per-team breakdown). eu Haiku/Nova token rates + `eu.` profile remain console-verify.
- **Lock-in** — Confluence bypasses the S3 spine; GitLab retained in S3; port boundary keeps app portable.
- **VERIFY items (investigated 2026-06-21/22):** A is mostly verified in the eu-west-1 console: Managed KB can be created with a managed vector store, and S3/Confluence/Custom connectors are present with no Confluence preview badge. A still needs Confluence configuration proof with selected spaces/auth/attachments. B (multimodal) is resolved. C (CDK) is resolved as a design baseline: latest CDK/CloudFormation still lacks a managed-KB L1 type, so use a Lambda-backed SDK custom resource. D pricing remains a public-pricing baseline to reconcile after the bake-off. Runtime shape is now verified: current JS SDK and botocore expose `AgenticRetrieveStream`; local AWS CLI `2.35.9` is not sufficient for streaming-operation proof.

## Decisions the panel must ratify
1. Numeric eval bar per category (launch gate; proves Managed KB / agentic on your corpus).
2. Golden-set size/composition + owner.
3. Guardrails grounding threshold + judge-validation method — *started* at moderate-high with graceful refusal (ADR-0008); *finalised* with the eval harness.
4. Regression tolerance + eval re-validation cadence.
5. **Org-wide** daily cost cap + `maxAgentIteration` value (no per-team breakdown — ADR-0005). FM choice (`MANAGED` vs `CUSTOM`) from the bake-off (ADR-0004/0006).
6. Whether nightly GitLab freshness is acceptable for highest-stakes docs.
7. Source-owner approval that selected Confluence spaces, GitLab repos/paths, and S3 prefixes are employee-readable for org-wide retrieval (ADR-0010).
8. Resolution of VERIFY A/B/C/D plus the target agentic runtime operation shape (Confluence connector; multimodal; CDK coverage; pricing/models/API).
