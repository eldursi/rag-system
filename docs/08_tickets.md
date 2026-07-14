# RAG System — Implementation Tickets

> Vertical tracer-bullet issues for the build, dependency-ordered. Derived from `03_build_plan.md` (execution order + slices) and the ADRs. Vocabulary follows `CONTEXT.md`; decisions follow `docs/adr/`. Not yet published to a tracker (no GitHub/GitLab remote configured) — this file is the source list.
>
> **Legend:** 🧑 = human spike (not an AFK-agent issue) · 🧱 = prefactor/foundation · 🎯 = vertical tracer bullet (demoable).
>
> **LIVE-DEPLOY STATUS (2026-06-23):** the baseline single stack is deployed to eu-west-1 and verified end-to-end.
> Proven live: **#5** (KB + S3 data source create/ACTIVE/delete), **#6** (`/query` exact-tier cited
> answer + IP-allowlist 403 + audit), **#7** (agentic multi-hop synthesized answer + citations,
> `bedrock:AgenticRetrieveStream`), **#10** (grounding pass + honest refusal), **#11** (ingestion
> indexed the seed corpus 10/10 via `StartIngestionJob`), **#14** (org-wide cap, kill-switch, and
> circuit-breaker all live-tested), **#15** (eval harness scaffold runs as the gate). 2026-07-12 rethink:
> split `RagStack` into `IngestionStack` + `RetrievalStack`, feed both retrieval candidates from the
> same S3 evidence spine, and compare the **Managed Knowledge Base path** against the **S3 Vectors
> challenger**. Remaining gate:
> **#2** measured comparison, **#12** Confluence, calibrated real-query evaluation, and the deferred ops
> tracks (#4 multi-account CI/CD, #16 observability, SSO). Acceptance boxes that require the *real
> corpus / prod accounts / measured accuracy* stay unchecked; see `docs/HANDOFF.md` for detail.

---

## 1 🧑 Console gate: Managed KB GA in eu-west-1 + Bedrock model access

### What to build
Confirm, in the **eu-west-1 console**, that the Managed Knowledge Base is GA, a managed vector store is selectable, and the connectors we need (S3, Confluence) exist. Enable Bedrock model access for Haiku- and Sonnet-class models (needed by the S3 Vectors challenger and any `CUSTOM` variant). Verify the managed-KB SDK/API shapes, S3 Vectors support, and runtime operation shapes in the target account (ADR-0011). Resolves `[VERIFY] A` and records implementation evidence for the C/D design baselines. Current pricing evidence is no longer a Step 0 requirement; reconcile pricing after measured comparison / before budget approval.

### Acceptance criteria
- [x] Managed KB can be created in eu-west-1 with a managed vector store (no self-managed OpenSearch/Aurora/Pinecone brought by us)
- [x] Required connectors present; Confluence status recorded. Current AWS docs mark Confluence as preview, so selected spaces/auth/attachments/deletes still need target-account proof.
- [x] Bedrock model access enabled for a cheap (Haiku-class) and capable (Sonnet-class) model
- [x] Managed-KB API shapes needed by `ManagedKbConstruct` verified/accepted for eu-west-1
- [x] Agentic retrieval runtime operation shape verified in the target SDK/API; local AWS CLI `2.35.9` not exposing `agentic-retrieve-stream` is resolved as CLI/streaming tooling lag
- [x] Managed-KB/vector-store and connector-presence findings written back to `01_architecture §8` ([VERIFY] A still partial only for Confluence configuration details)

Added by the 2026-07-13 fact-check (ADR-0015/0016 amendments; details in `docs/09` Phase 0):
- [ ] Managed KB Confluence connector multimodal behavior verified in the target account (AWS docs now list 7 managed connectors incl. Confluence with a built-in multimodal parser) — decides whether #12 needs a custom exporter on the managed path
- [ ] Live `S3_VECTORS` KB create/update/delete lifecycle proven (region + CFN/CDK shapes are doc-confirmed; `AWS::S3Vectors` L1s ship in aws-cdk-lib ≥ 2.260.0)
- [ ] Metadata sidecar contract tested against the challenger's 1 KB / 35-key custom-metadata cap
- [ ] Haiku residency stance decided: `eu.` inference profile routes across EU regions vs verified in-region Haiku 4.5 invocation

### Research record
User-verified 2026-06-22: Managed KB can be created in eu-west-1 with a managed vector store;
cheap/capable Bedrock model access is enabled; required connectors are present. Codex research
2026-06-22: local AWS CLI `2.35.9` exposes managed-KB SDK model members
(`knowledgeBaseConfiguration.type=MANAGED`, `managedKnowledgeBaseConfiguration`,
`embeddingModelType=MANAGED`, `MANAGED_KNOWLEDGE_BASE_CONNECTOR`), and the user accepts that
live managed-KB create/get/delete works in eu-west-1. CloudFormation/CDK `aws-cdk-lib@2.260.0`
still lacks a managed-KB `Type=MANAGED`, so ticket #5 keeps the Lambda-backed SDK custom
resource. Runtime retrieval is now verified against current packages: `@aws-sdk/client-bedrock-agent-runtime@3.1073.0`
exports `AgenticRetrieveStreamCommand`, botocore `1.43.34` includes
`AgenticRetrieveStream` at `POST /agenticRetrieveStream`, and the public AWS API reference
documents the same operation. Do **not** switch the Managed Knowledge Base path to `RetrieveAndGenerate`; current SDK/docs say
that path cannot be used with managed knowledge bases. The comparison script now requires
`boto3==1.43.34` and uses the verified request/event-stream shape.

### Blocked by
None — can start immediately.

### Status
Complete as a gate for ticket #2 prep. Exact model IDs/inference profiles, a real KB id, a
representative corpus sample, and a named question owner are ticket #2 inputs, not remaining
ticket #1 blockers.

---

## 2 🧑 Measured comparison: Managed Knowledge Base path vs S3 Vectors challenger

### What to build
A throwaway spike first, then the CDK-backed comparison once both retrieval candidates exist. Ingest a representative sample of real docs through the same S3 evidence spine; assemble ~30 real queries (factual, exact-identifier, multi-hop, freshness-sensitive, live Jira). Run the **Managed Knowledge Base path** and the **S3 Vectors challenger** against the same corpus, metadata, `AnswerPolicy`, grounding, citation checks, and logging. Record answer quality, citation quality, refusal behavior, latency, and real cost. `CUSTOM` Haiku/Sonnet remains a model variant inside the comparison, not the primary architecture split. (ADR-0002/0004/0006/0015.)

### Acceptance criteria
- [ ] ~30 real queries exist with expected source evidence or human-labeled judgments
- [ ] Accuracy, citation quality, refusal behavior, latency, and measured cost recorded for the Managed Knowledge Base path
- [ ] Accuracy, citation quality, refusal behavior, latency, and measured cost recorded for the S3 Vectors challenger
- [ ] Both candidates use the same S3 evidence spine, metadata contract, AnswerPolicy, and logging shape
- [ ] First billing/Cost Explorer data reconciled against ADR-0006 pricing assumptions when available
- [ ] Go/no-go recorded against the high-accuracy bar
- [ ] Retrieval winner, FM decision, and router scope written to `03_build_plan` / relevant ADRs

### Prep record
AWS-free prep exists under the historical `spikes/bakeoff/` path: `questions.example.json`
provides a question template, and `SCORING.md` defines the human scoring rubric.
This does **not** complete the ticket; the placeholders still need a named human owner, real
corpus questions, expected answers/source evidence, both retrieval candidates, and measured results.

### Blocked by
- #1

---

## 3 🧱 Repo skeleton: ports, fakes, `Result`/errors + CI fitness gates

### What to build
Scaffold the hexagonal skeleton: `src/core` (`Result`, errors, entities), `src/modules`, `src/adapters` with fakes, a CDK app stub. Wire the CI fitness gates: region pin (eu-west-1), no-AWS-SDK-in-core (ESLint), adapter-rule visibility, and an agentic-call-always-sets-`maxAgentIteration` unit test.

### Acceptance criteria
- [x] `tsc`, `eslint`, `vitest`, `cdk synth` all green
- [x] Fitness tests enforce: region, no-AWS-in-core, fake coverage for every port, current production adapter coverage, and `maxAgentIteration` set; only the S3 Vectors challenger remains a visible retrieval-seam `todo`
- [x] Stub router runs against fakes
- [x] `*.fitness.test.ts` present and author-owned

### Implementation record
Completed as an AWS-free skeleton on **2026-06-22** under ADR-0013. Implemented `src/core`
(`Result`, errors, entities, `assertNever`), `src/modules` (router/classifier,
`AnswerPolicy`, agentic config builder, serving handler), no-AWS ports, fake adapters for every
port, an empty eu-west-1 CDK stack, and fitness tests. Verified with `npm run typecheck`,
`npm run lint`, `npm test`, and `npm run synth` (synth passes outside the local sandbox because
`tsx` needs an IPC pipe). This does **not** unblock AWS-touching work; #4/#5/#6+ remain blocked
by the Step 0/1 gates.

### Blocked by
- ~~#2 (start only once the core is proven viable)~~ — **exception granted (ADR-0013):** the AWS-free skeleton (ports, fakes, `Result`/errors, CDK app stub, CI fitness gates) may be built before the measured-comparison gate is green, since it makes zero AWS calls and is backend-agnostic. Hard stop before new AWS-touching target work remains governed by #1/#2 evidence (ADR-0011).

---

## 4 🧱 Environments + GitLab CI

### What to build
dev/staging/prod accounts; GitLab CI pipeline (validate → test → synth → deploy-dev → deploy-prod) with `cdk diff` shown and a manual-approval gate on prod. Laptop deploys dev only.

### Acceptance criteria
- [ ] Empty stack deploys to staging via the pipeline
- [ ] Prod stage is `when: manual` and shows `cdk diff`
- [ ] `--context env=` switches dev/prod targets

### Blocked by
- #1
- #2
- #3

---

## 5 🧱 Retrieval candidate infrastructure: Managed Knowledge Base path + S3 Vectors challenger

### What to build
Provision both retrieval candidates in the `IngestionStack`. Keep the **Managed Knowledge Base path** behind `ManagedKbConstruct` while full native CFN/CDK managed-KB create/update/delete support is unproven or incomplete. Add the **S3 Vectors challenger** as a classic `VECTOR` Bedrock Knowledge Base backed by S3 Vectors using native CDK/CloudFormation where available. Both candidates must ingest from the same S3 evidence spine and export their Knowledge Base IDs for `RetrievalStack`.

### Acceptance criteria
- [ ] Managed Knowledge Base path provisions and reaches ACTIVE; delete cleans up (no orphans)
- [ ] S3 Vectors challenger provisions through native CDK/CloudFormation resources or is explicitly blocked with target-account evidence
- [ ] Both candidates ingest from the same S3 evidence spine and metadata contract
- [ ] The exact SDK/API request/response shapes used by the custom resource are captured from the live eu-west-1 API or SDK docs used by the implementation
- [ ] Construct interfaces hide candidate-specific provisioning mechanisms
- [ ] `useNativeCfn` flag stubbed for the future native path
- [ ] KB resources appear only inside ingestion-owned constructs (review/fitness check)

### Pre-gate implementation record
`infra/constructs/managed-kb-construct.ts` exists as a Lambda-backed custom resource with async
create/delete polling, `iam:PassRole`, and a future `useNativeCfn` guard. It is wired into
`infra/app.ts` and has been live-proven for the baseline Managed Knowledge Base path. This ticket
is not complete under the 2026-07-12 rethink until the S3 Vectors challenger and two-stack export
shape are implemented or explicitly blocked by target-account evidence.

### Blocked by
- #1
- #2
- #3

---

## 6 🎯 One doc → cited answer (`/query` behind REST API IP allowlist)

### What to build
The thinnest end-to-end path: ingest one S3 sample doc into the KB, call simple `Retrieve` through `RetrievalPort`, expose an API Gateway **REST API** `/query` gated by an API Gateway **resource-policy IP allowlist** (`aws:SourceIp`, office/VPN CIDRs; include IPv6 if applicable). No SSO/per-user auth in MVP; this is the accepted risk documented in ADR-0009. Thin handler returns an Answer + Citation.

### Acceptance criteria
- [ ] `/query` returns a grounded Answer with a resolvable Citation for the sample doc
- [ ] Endpoint reachable only from allowlisted (office/VPN) CIDRs; blocked otherwise
- [ ] No implementation relies on HTTP API + WAF IP-set for the MVP IP gate
- [ ] Every request logged through `AuditLogPort` with source IP + timestamp + query text + routed Tier + outcome (ADR-0009 audit control)
- [ ] Retrieval goes through `RetrievalPort` (no AWS types in core)
- [ ] Demoable end to end

### Pre-gate implementation record
`QueryApiConstruct` is wired into the CDK stack: Bedrock Guardrail, query Lambda, REST API, and
resource-policy IP allowlist. The app defaults to `dailyCap=2000` and a closed-by-default
placeholder allowlist (`203.0.113.0/24`) until real office/VPN CIDRs are supplied via CDK context or stack props.
The stack validates CDK context and direct stack props, rejecting invalid CIDRs and global `/0`
ranges before synth. `npm run synth` bundles the query Lambda successfully. This does **not**
complete the ticket: there is no deployed endpoint and no sample-doc live answer yet.

### Blocked by
- #4, #5

---

## 7 🎯 Agentic Retrieval path

### What to build
Add retrieval adapters behind `RetrievalPort`: the Managed Knowledge Base adapter (`Retrieve` and `AgenticRetrieveStream`) and the S3 Vectors challenger adapter (`RetrieveAndGenerate` / retrieve path). The Managed path must set `maxAgentIteration` for agentic calls. Both candidates must return comparable evidence, citations, trace, latency, and cost metadata.

### Acceptance criteria
- [ ] A multi-hop question returns a synthesised Answer + Citations
- [ ] `maxAgentIteration` always set (unit-test enforced); never unbounded
- [ ] TraceEvents captured for diagnosis
- [ ] `RetrievalPort` has two production candidate adapters: Managed Knowledge Base path and S3 Vectors challenger

### Pre-gate implementation record
`BedrockRetrieval` maps both simple `Retrieve` and agentic `AgenticRetrieveStream` behind
`RetrievalPort`, with mocked tests and live baseline proof. This does **not**
complete the rethink: the S3 Vectors challenger adapter and comparable side-by-side logging remain.

### Blocked by
- #6

---

## 8 🎯 Exact Tier

### What to build
A DynamoDB exact-lookup index plus deterministic Identifier detection (regex + catalogues), routed via `ExactLookupPort`. Identifiers: Jira key, error code, feature-flag, route, service/repo.

### Acceptance criteria
- [ ] A query containing an Identifier returns the deterministic ExactMatch
- [ ] Identifier detection is deterministic and unit-tested
- [ ] Lookup goes through `ExactLookupPort`

### Blocked by
- #6

---

## 9 🎯 Retrieval Router + classifier

### What to build
The Router that performs QueryClassification and selects a Tier (simple / exact / agentic). Deterministic Identifier rules + a small complexity heuristic. Log routing + Tier (+ per-query cost) for eval.

### Acceptance criteria
- [ ] Queries route to the correct Tier across the four categories
- [ ] Router orchestrates ports only (never calls AWS directly)
- [ ] Routing decision + Tier logged

### Blocked by
- #7, #8

---

## 10 🎯 Grounding + graceful Refusal

### What to build
A single **`AnswerPolicy` module** that applies grounding + graceful Refusal to **every** answer-producing path — simple, exact, agentic, live — not just agentic calls. The current proof found that in-call `policyConfiguration.bedrockGuardrailConfiguration` works only on `CUSTOM`; on the default `MANAGED` path, agentic and non-agentic answers both go through post-retrieval `ApplyGuardrail`. For contextual grounding, the decision is block/allow; do not generalize that to every Guardrails policy. On a failed grounding check, return a graceful Refusal ("I couldn't find a grounded answer in the docs") and log the block with its TraceEvent. Threshold moderate-high, provisional (ADR-0008).

### Acceptance criteria
- [ ] Ungrounded answers refused gracefully (not block-paged) on **all** paths (simple/exact/agentic/live)
- [ ] No answer path ships ungrounded
- [ ] Every block is logged with its TraceEvent
- [ ] Threshold is configurable for later calibration

### Prep record
Trace plumbing exists: `GroundingPort` can return optional trace events, `AnswerPolicy` carries
them on graceful refusals, and `AuditLogPort` receives them from the serving handler.
`GuardrailsGrounding` wraps Bedrock `ApplyGuardrail` for non-agentic paths, and agentic calls
carry `policyConfiguration.bedrockGuardrailConfiguration` in-call. This does **not** complete the
ticket: the threshold still needs calibration, live Guardrails behavior needs proof, and production
block logging must be observed on deployed paths.

### Blocked by
- #7

---

## 11 🎯 GitLab ingestion → S3

### What to build
The GitLab export Lambda (Python): list only employee-readable repos/paths approved for org-wide retrieval (ADR-0010), SHA-gated idempotent writes of clean `.md` + `.metadata.json` to S3 (write only on real content change — invariant I1), tombstone removed/changed docs, write exact-lookup entries, and trigger the `IngestionStack` sync workflow. Nightly (EventBridge Scheduler). The sync workflow starts both retrieval candidates' `StartIngestionJob`s and polls completion.

### Acceptance criteria
- [ ] GitLab docs are answerable with citations through the selected retrieval candidate
- [ ] Source-owner approval recorded that selected repos/paths are employee-readable for org-wide retrieval
- [ ] Restricted repos/paths are excluded from ingestion
- [ ] Unchanged docs are not rewritten or re-embedded on re-sync (I1)
- [ ] Removed/changed docs are tombstoned and never cited
- [ ] Idempotent writes; DLQ on failure; Step Functions sync status visible for both candidates

### Pre-gate implementation record
`ingestion/gitlab_export/` implements the export as a pure I1 core (SHA-gated idempotent writes,
manifest diff, tombstoning) behind injected Protocol ports (`GitLabSource`/`ObjectStore`/
`ExactIndex`/`KbSync`), with boto3 + python-gitlab adapters and a nightly Lambda handler. Only
allowlisted employee-readable projects/paths are read (ADR-0010 — closed by default; empty
`ALLOWED_PROJECTS` is a hard error). Exact-index rows use the `kind#value` key scheme + `text`
field that `DynamoExactLookup` reads. Tombstones delete the `.md` + sidecar + exact rows. Hardened
after a Codex review: enumeration **fails closed** (a transient GitLab error never tombstones real
docs; a fetch-failed-but-existing doc is preserved), the manifest is keyed by `repo+path` (no
cross-repo collision) and lives outside the connector's crawl prefix, ambiguous identifiers
claimed by >1 doc are dropped, and `StartIngestionJob` is **unconditional** so an asynchronously-failed
ingestion job self-heals on the next nightly run. 43 stdlib-`unittest` tests pass with **zero AWS calls**; modules
`py_compile` clean. This does **not** complete the ticket: live GitLab read, live S3/Dynamo
writes, the two-candidate sync workflow, least-privilege IAM, and the source-owner approval record are all still gated (ADR-0011/0016).

---

## 12 🎯 Confluence source

### What to build
Configure the native Confluence connector as a data source on the KB for employee-readable spaces approved for org-wide retrieval (ADR-0010). Route diagram-heavy spaces through the custom export → S3 path instead, since the connector skip of multimodal files is confirmed (VERIFY B resolved). Test permissions, incremental sync, deletes, citations.

### Acceptance criteria
- [ ] Text Confluence content is answerable with Citations
- [ ] Source-owner approval recorded that selected spaces are employee-readable for org-wide retrieval
- [ ] Restricted spaces are excluded from ingestion
- [ ] Diagram-heavy spaces routed to the S3 path (images preserved)
- [ ] Incremental sync (add/update/delete) verified

### Blocked by
- #5

---

## 13 🎯 Jira Live Tool

### What to build
A `LiveDataPort` adapter that fetches LiveContext from Jira at query time when a query references a live ticket: time-boxed, cached, fail-soft, read-only. Enriches without breaking doc-only answers.

### Acceptance criteria
- [ ] A query referencing a live ticket is enriched with LiveContext
- [ ] Time-boxed and fail-soft (a Jira outage doesn't break doc answers)
- [ ] Read-only

### Pre-gate implementation record
`src/adapters/jira/` implements `JiraLiveData` behind `LiveDataPort`: read-only GETs to Jira
Cloud `/rest/api/3/issue/{key}`, each **time-boxed** via `AbortSignal.timeout` (default 2s), and
**fail-soft** — per-issue 404s are omitted, a total outage maps to `live/unavailable`, a total
timeout to `live/timeout`, and partial success returns the issues it could fetch (best-effort
enrichment, never throws across the boundary — invariant #4). The HTTP/auth seam (`JiraHttp`,
Basic email:token) is injected so 10 mock tests prove the mapping with **zero network calls**
(ADR-0013). `LiveDataPort` now has one production adapter + one fake (a boundary port, not a real
seam — ADR-0012). **Not yet done:** the live *tier* is not wired into the Router (v1 is
agentic-by-default + exact), and live Jira credentials/behaviour are unproven.

### Blocked by
- #9

---

## 14 🎯 Org-wide cost cap + kill-switch + Budgets alarm

### What to build
`CostGuardPort` enforcing a real-time **org-wide query-count cap** (atomic DynamoDB counter, ~2,000/day, reject when over — ADR-0005/0007). Kill-switch **DynamoDB item** (`pk='killswitch'`, attr `engaged`) checked atomically with the counter in the same `TransactWrite` (ADR-0007 update 2026-06-22 — *not* an SSM param; `/rag/kill-switch` is the conceptual admin handle). Daily AWS Budgets alarm → circuit-breaker Lambda → flips the kill-switch item. No per-team breakdown; no per-call cost reserve/reconcile. **The `DynamoCostGuard` adapter is already implemented + mock-tested (the cap/kill-switch/idempotency transaction); the remaining work is the CDK construct — table, kill-switch admin path, Budgets alarm + SNS + circuit-breaker Lambda.**

### Acceptance criteria
- [ ] Org-wide daily query-count cap enforced in real time
- [ ] Kill-switch immediately halts agentic calls
- [ ] Budgets alarm trips the circuit-breaker
- [ ] No per-team logic anywhere

### Blocked by
- #7

---

## 15 🎯 Eval harness + golden set + CI regression gate

### What to build
The evaluation harness after the 2026-07-12 rethink: binding quality measurement comes from real queries judged by an LLM-as-judge calibrated against human labels; a harvested golden set remains as the CI regression gate. The system must not go org-wide until retrieval accuracy, citation quality, groundedness, refusal, freshness, latency, and cost pass agreed bars. Runs against the **real launch corpus** (GitLab + Confluence + Jira), not a sample.

### Acceptance criteria
- [ ] Real-query source and judge-calibration protocol agreed
- [ ] Golden regression set harvested from real pilot/comparison queries with a named owner
- [ ] Per-category accuracy + grounding measured; four launch gates green
- [ ] Side-by-side metrics compare Managed Knowledge Base path and S3 Vectors challenger
- [ ] Regression gate blocks merges below tolerance
- [ ] Freshness/delete-canary tests pass per source (invariant I1/F1)

### Pre-gate implementation record
`eval/` scaffolds the harness: pure scoring (`scoring.py`, 10 unit tests, zero AWS), a live runner
(`run_eval.py` — `Retrieve` for retrieval cases + query-Lambda invoke for refusal cases, exits
non-zero below per-category bars = the CI gate), a STARTER `golden_set.json` over `sample-corpus/`,
and placeholder `bars.json`. **Run live 2026-06-23** against the deployed KB: retrieval 100%
(factual 2/2, exact 3/3, multi-hop 2/2); refusal 1/2 → gate correctly **FAILED** (exit 1), surfacing
that refusal is non-deterministic on borderline queries. Deterministic retrieval+refusal scoring
works now; the **LLM-judge answer-quality layer**, real-query harvesting, calibrated bars,
and CI wiring remain (need the real corpus + a named owner — D1/D2).

### Blocked by
- #9, #10, #11, #12, #13 (must evaluate against the actual ingested sources, not just the retrieval paths)

---

## 16 🎯 Production hardening

### What to build
Observability, runbooks, DLQs, throttling, an org-wide cost dashboard (no per-team), and the kill-switch runbook. Least-privilege IAM reviewed across the stack. Includes source freshness/tombstone monitoring for the real ingestion paths.

### Acceptance criteria
- [ ] Dashboards + alarms live; DLQs on every writer
- [ ] Kill-switch runbook tested
- [ ] Least-privilege IAM verified per slice
- [ ] Freshness/stale-source monitoring live for GitLab + Confluence

### Blocked by
- #11, #12, #13, #14, #15 (hardening must cover the real ingestion sources, not just routing/cost/eval)

---

## Out of MVP scope (acknowledged, not ticketed for build)

- **AgentCore Gateway** (was slice 10) — expose the KB as an MCP target *only if* you need MCP/session-memory/managed observability or to share the KB with other agents. Otherwise call the verified agentic runtime operation directly. **Optional fast-follow; not part of the 16 MVP tickets.**
- **`GenerationPort` / self-synthesis** — deleted for MVP (ADR-0012); reintroduce only when a slice sets `generateResponse=false`.
- **Per-user identity / SSO / `userContext` ACL** — deferred (ADR-0009/0010); required before any restricted source is indexed.

---

## Decision tickets (need a human owner — not AFK-agent work)

> The build tickets above can't fully close without these ratify decisions (`03_build_plan.md` §"Decisions the panel must ratify"). Assign an owner to each. They mostly land alongside the eval harness (ticket #15).

### D1 🧑 Numeric eval bar per category — **Owner: TBD**
Set the pass thresholds per query category (factual, exact-identifier, multi-hop, refusal) for retrieval accuracy + answer quality. This defines "green" for the org-wide launch gate (ticket #15). *Blocks org-wide launch.*

### D2 🧑 Golden-set composition + owner — **Owner: TBD**
Decide size (~100–150), category mix, and source provenance of the golden regression set; name its curator. Seeded from real pilot/comparison queries rather than invented examples. *Blocks #15.*

### D3 🧑 Regression tolerance + eval re-validation cadence — **Owner: TBD**
Define how much per-category regression fails CI, and how often the golden set is re-validated against the live corpus. *Blocks #15 CI gate.*

### D4 🧑 Nightly-freshness sign-off for highest-stakes docs — **Owner: TBD**
Confirm nightly GitLab sync is acceptable for runbooks/security, or scope the on-merge webhook fast-follow (ticket #11 note) into MVP. *Informs #11.*
