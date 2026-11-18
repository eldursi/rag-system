> **Archived 2026-11-18.** Historical record; it describes the system as it was on 2026-06-23. Current facts: AGENTS.md, docs/decision-log.md, docs/system/.

# Handoff - RAG System (deployed proof + target architecture plan)

> Snapshot 2026-06-23 - **deployed & live-verified** in eu-west-1. Reflects the design after
> adversarial review (Codex), the full implementation, and a live `cdk deploy` that proved the
> create/runtime shapes. Authoritative decisions are the ADRs in `adr/`; this is the orientation doc.

## What this is
An **internal, org-wide, high-accuracy RAG system**: colleagues ask natural-language questions and get grounded, cited answers from internal docs (GitLab, Confluence, Jira). Built on **AWS eu-west-1** with **Amazon Bedrock Managed Knowledge Base + agentic retrieval** as the retrieval core (`AgenticRetrieveStream`; **deployed & live-verified 2026-06-23**), and a **decoupled ports/adapters application layer** (CDK TypeScript; Python ingestion). The managed service owns chunking/embedding/hybrid-search/reranking/agentic retrieval; you own routing, exact-identifier lookup, cost control, ingestion, grounding, and eval.

## Current state
**DEPLOYED & verified live - 2026-06-23, eu-west-1 (acct <aws-account-id>).** `cdk bootstrap` + `cdk
deploy` created the full `RagStack` (`CREATE_COMPLETE`, 85 resources): the Managed KB reached
**ACTIVE**, the S3 data source **AVAILABLE**, an ingestion job indexed the seeded sample corpus
**10/10 docs**, and a live `Retrieve` returned the correct cited content. The three core `[VERIFY]`
unknowns are resolved with live evidence: `CreateKnowledgeBase`(MANAGED) shape; the data-source
`connectorParameters` shape (corrected after the first deploy's "Connector type is required" error to
`type:S3`/`version:1`/`connectionConfiguration.bucketName`/`filterConfiguration.inclusionPrefixes`);
and the ingestion op is `StartIngestionJob`. The whole app + infra is also mock/unit/synth-validated
(159 TS tests + 2 todo, 47 Python, `cdk synth` clean). **Still pre-LAUNCH:** Bedrock model access is an account
toggle, `/query` needs real office/VPN CIDRs, real GitLab ingestion needs the token + projects, and
the measured FM accuracy/cost comparison hasn't run. Repo: `rag-system/`. Deploy runbook: `DEPLOY.md`.

**Rethink (2026-07-12 - ADR-0015/0016; _historical snapshot - superseded by ADR-0017 and now built in code, see the "Current state addendum" below_):** the launch comparison is
the live **Managed Knowledge Base path** measured against a **classic `VECTOR` KB + S3 Vectors
challenger** (native `CfnKnowledgeBase`/`S3VectorsConfiguration`, Titan V2, `RetrieveAndGenerate`
+ eu. Haiku-class, same `AnswerPolicy` gate) on the same corpus and real queries. The losing retrieval
path's constructs are deleted. `RagStack` splits into **IngestionStack** (corpus
bucket, export, exact-lookup table, both retrieval candidates, Step Functions sync polling both `StartIngestionJob`s)
and **RetrievalStack** (`/query` REST + allowlist, cost guard, Guardrail, audit), one-way dependency.
Serving stays framework-free (Strands pre-sanctioned for future loops only; amended ADR-0014); Gate-2's
instrument becomes an LLM-judge over real queries with a ~30-question manual side-by-side smoke pass
first (amended ADR-0002; judge query-source + calibration still open). Everything below this line
describes the deployed single-stack system until the split lands.

**Fact-check (2026-07-13, against current AWS docs - recorded as ADR-0015/0016 amendments):** S3
Vectors is **GA in eu-west-1** and the native CFN/CDK shapes exist (`S3_VECTORS` storage type;
`AWS::S3Vectors` L1s in aws-cdk-lib ≥ 2.260.0, installed) - the challenger is buildable natively.
Constraints now on record: KB-on-S3-Vectors is **semantic-only** with a binding **1 KB total /
35-key** custom-metadata cap per vector (D-25 as amended 2026-09-24; the raw S3 Vectors service's
2 KB-filterable / 50-key figure is looser and does not bind a Bedrock KB); **no Bedrock reranker is available in eu-west-1** (Managed KB keeps its built-in
reranker - accepted challenger handicap); the `eu.` Haiku profile routes across EU regions (residency
decision pending); the sync state machine is **Standard** Step Functions (Express's 5-minute cap can't
cover ingestion-job polling); standalone BDA is GA in eu-west-1 but the KB's BDA parser option is
us-west-2 preview only. New nuance for #12: the Managed KB now documents **7 native connectors
including Confluence with a built-in multimodal parser** - verify it before building a custom
Confluence exporter. Pre-implementation checks live in `docs/09` Phase 0.

## Current state addendum (2026-07-16 - ADR-0017 build, code-complete not yet deployed; DEPLOYED TO DEV 2026-07-28, live-verified)

Everything above this line describes the **2026-06-23 single-stack deployed proof** and the
2026-07-12/13 *plan*. Since then the owner locked **ADR-0017** (the S3 Vectors path IS the
production target; no bake-off *gate* - a ~30-question cutover spot check decides), and the
target architecture has been **built in code** on `feat/pre-gate-implementation`. It is
`cdk synth`-clean and green through `npm run check` + the Python suite, and **deployed to dev
(2026-07-28, live-verified)** - the slice-1 first dev deploy that stood up the S3 Vectors engine
landed 2026-07-28; the remaining gate is now the ~30-question cutover spot check.

**Built since the addendum (each Codex-reviewed, findings fixed, regression-locked):**
- **Two-stack split (ADR-0016) is real code now:** `IngestionStack` (corpus bucket, GitLab +
  Confluence exporters, BDA attachment extraction, exact-lookup table, the S3 Vectors KB, a
  **Standard Step Functions** sync workflow, shared `OpsAlerts` SNS topic) and `RetrievalStack`
  (`/query` REST + allowlist, cost guard, Guardrail/`AnswerPolicy`, audit, the query console UI),
  one-way dependency via exported IDs. Legacy `RagStack` still synthesizes alongside for the
  side-by-side cutover; the owner deletes the loser.
- **S3 Vectors retrieval adapter** (`src/adapters/bedrock/s3-vectors-retrieval.ts`) behind
  `RetrievalPort`: `simple`⇒`Retrieve`, `agentic`⇒`RetrieveAndGenerate` with an `eu.` Haiku
  profile ARN (read live at first deploy, never typed from memory - `MODEL_ARN` required).
  `RETRIEVAL_BACKEND` env selects `managed-kb` (legacy) vs `s3-vectors`.
- **Confluence multimodal capture** (`ingestion/confluence_export/`) + **BDA attachment
  extraction** (`ingestion/attachment_extract/`), wired into BOTH engines; BDA OFF until a real
  `bdaProfileArn` is supplied. **GitLab ingestion consumes `.md` file changes only** (owner
  constraint 2026-07-16 - do not broaden).
- **Hardening slices (docs/10 list):** ops alarms + explicit log retention; **response v2**
  (`lane`/`latencyMs`/`traceId` on every `/query` response, answer **or** error; `degraded` +
  `contextUsagePercent` on answer bodies);
  a framework-free dark **query console UI** at `GET /` (shadcn build deferred); **freshness**
  (`modified_at` metadata + `deprecated` suppression); **chunk metadata in the prompt**
  (title/date attribution); **Jira live tier WIRED** (exact tier enriches jira-key queries with
  current status, fail-soft, `liveDegraded` audited - ON only when Jira env is configured).

**The open gate (corrected 2026-09-25):** the first dev deploy is **done** - 2026-07-28,
live-verified, evidence in `STEP0_CONSOLE_GATE.md`. This paragraph still called it "the open gate"
while the section heading two lines above already recorded the deploy, so the file contradicted
itself; the heading was right. The KB lifecycle and the `eu.` profile are resolved, and
**sidecar-fits-metadata-cap is now measured rather than `[VERIFY]`**: a realistic enterprise
document sits at 70% of the 1 KB cap after [D-44](../decision-log.md#d-44) dropped `repo` and `path`
(it was 95%, and one directory level deeper went over). What remains is the **~30-question cutover
spot check**, then flip the endpoint and delete `RagStack`/`ManagedKbConstruct`. The parked eval
harness (ADR-0002) still gates org-wide rollout.
Validation last recorded (2026-07-16): `npm run check` green (210 passed, 1 todo), Python 88 passed.

## Actual implementation
- `src/core`: dependency-free `Result`, typed error unions, domain entities, and `assertNever`.
- `src/modules/router`: classifier + Router. The current v1 is agentic-by-default with an exact tier for identifiers; exact routing combines `ExactLookup + Retrieve` and offsets citation references.
- `src/modules/answering`: `AnswerPolicy` applies the grounding/refusal stance to all answer paths and carries refusal trace events for later audit tuning.
- `src/modules/serving`: transport-agnostic `/query` handler shape; records every request through `AuditLogPort`, includes refusal trace events when present, and fails closed on audit-write failure.
- `src/modules/agentic`: `buildAgenticConfig` enforces bounded `maxAgentIteration` and defaults to `MANAGED`.
- `src/modules/ports`: no-AWS interfaces for retrieval, exact lookup, live data, cost guard, grounding, ingestion, and audit logging.
- `src/adapters/fake`: fake adapters for every port. These are test doubles only; they do not count as production adapters.
- `src/adapters/bedrock`: `BedrockRetrieval` covers simple `Retrieve` + `AgenticRetrieveStream` behind `RetrievalPort`; the in-call Guardrail is attached only on `CUSTOM` (rejected on `MANAGED`), with `_source_uri`/`_document_title` extracted into agentic citations. `GuardrailsGrounding` wraps `ApplyGuardrail` (query+evidence+answer) for the post-retrieval grounding all paths use.
- `src/adapters/dynamo`: exact lookup and org-wide cost cap adapters.
- `src/adapters/cloudwatch`: query audit logging adapter.
- `src/adapters/jira`: `JiraLiveData` behind `LiveDataPort` (ticket #13) - read-only, time-boxed (`AbortSignal.timeout`), fail-soft Jira Cloud issue lookup. **Now WIRED into the Router (2026-07-16):** the exact tier enriches jira-key queries with current issue status, merged fail-soft (Jira outage → doc-only answer, `liveDegraded` audited); the live status leads the answer text. `NoopLiveData` is the production default until `JIRA_BASE_URL`/`JIRA_EMAIL`/`JIRA_API_TOKEN` are set (`compose.ts`).
- `src/adapters/serving`: API Gateway REST Lambda adapter; requires a client-supplied idempotency key.
- `infra/app.ts`: eu-west-1 stack wiring it all together - cost/exact tables, audit log group, an **S3 corpus bucket** (private/encrypted), `ManagedKbConstruct` (KB + S3 data source), a dev **sample-corpus seed** (BucketDeployment, dev-only), `QueryApiConstruct`, a **GitLab token Secret**, `IngestionConstruct`, and `CostControlConstruct`. The API allowlist defaults to the RFC 5737 TEST-NET range (`203.0.113.0/24`) - closed by default until real office/VPN CIDRs are provided; invalid/global CIDRs rejected before synth.
- `infra/constructs/managed-kb-construct.ts` + `infra/lambdas/managed-kb/index.ts`: Lambda-backed Managed KB custom resource **plus a second custom resource for the S3 data source** (`MANAGED_KNOWLEDGE_BASE_CONNECTOR`; the live-confirmed `connectorParameters` shape - `type:S3`/`version:1`/`connectionConfiguration.bucketName`/`filterConfiguration.inclusionPrefixes`). Both lifecycles unit-tested + **live-provisioned** (KB ACTIVE, data source AVAILABLE, `cdk destroy` clean).
- `infra/constructs/query-api-construct.ts`: Guardrail + query Lambda + REST API resource-policy IP allowlist (+ stage throttle, reserved concurrency, configurable grounding threshold); **deployed & live-verified** (`/query` exact+agentic answers, 403 from non-allowlisted IPs).
- `infra/constructs/ingestion-construct.ts`: the nightly GitLab export Lambda (the Python `ingestion/` package, **stdlib-only so it ships with no Docker/bundling**) + EventBridge schedule + SQS DLQ + least-privilege IAM (S3 rw, exact-table write, `bedrock:StartIngestionJob`, secret read). Writes to the corpus bucket; triggers the KB sync.
- `infra/constructs/cost-control-construct.ts` + `infra/lambdas/circuit-breaker/index.ts`: daily AWS Budgets alarm → SNS → circuit-breaker Lambda that engages the DynamoDB kill-switch item the cost guard already checks (ADR-0007, #14). Breaker core is unit-tested.
- `tests/fitness`: region pin, no-AWS-in-core, adapter-rule visibility, max-agent-iteration guard, `/query` REST API/IP-allowlist shape, and `/query` IAM + Guardrail hardening (TransactWriteItems grant, agentic streaming actions, Guardrail BLOCK, KB-role retention).
- `spikes/bakeoff`: throwaway boto3 comparison spike script with placeholders and fail-fast checks until Step 0 proves live runtime/API shapes; includes a 20-question template and `SCORING.md` human scoring rubric.
- `ingestion/` (Python, GitLab export - ticket #11): pure I1 core (content-SHA-gated idempotent writes, manifest diff keyed by `repo+path`, tombstoning) behind injected Protocol ports, with a **stdlib-only** GitLab client (urllib - so the Lambda ships with no Docker/bundling), boto3 adapters (runtime SDK), and a nightly Lambda handler. Codex-hardened (fail-closed enumeration, cross-repo key isolation, ambiguous-identifier conflict-drop, unconditional self-healing `StartIngestionJob`). 47 stdlib-`unittest` tests green, zero AWS. **Now deployed by `IngestionConstruct`** (above). Still open: live real-GitLab run against target S3/Dynamo resources with approved projects and target IAM/CMK.
- `sample-corpus/`: a fake Meridian-company knowledge base (10 Markdown docs with the ingestion front-matter contract) - dev seed content + ingestion/comparison fixtures. Verified through the ingestion planner: 12 identifiers, 0 conflicts.
- `eval/` (ticket #15 scaffold): pure scoring (`scoring.py`, 10 unit tests) + a live runner (`run_eval.py`) + a starter golden set/bars. Runs as the launch-gate CI check (exits non-zero below per-category bars). First live run: retrieval 100%, refusal gate correctly failed (non-deterministic refusal). Needs the real corpus + owner + judge layer to gate a real launch.

Validation last recorded (2026-07-13): `npm run typecheck`, `npm run lint`, `npm test` (159 passed, 2 todo),
`npm run synth` (clean), and `cd ingestion && python3 -m unittest discover -s tests -t .` (47 passed).
`npm run synth` passes outside the local sandbox; sandboxed `tsx` cannot create its IPC pipe. The
CDK fitness tests bundle the query Lambda and the managed-KB custom-resource Lambda.

### Hardening pass - Codex full review (2026-06-22)
A comprehensive Codex review of the TS app + infra found 5 High / 4 Medium / 1 Low; all fixed and
regression-tested except one deliberate deferral:
- **H1** cost Lambda now granted `dynamodb:TransactWriteItems` (grantReadWriteData omits it → the
  first agentic authorize would have AccessDenied'd).
- **H2 (historical, superseded by P2 on 2026-09-23)** the cost-guard previously bound a request
  key to query content. P2 removed replay/deduplication: every fresh execution now counts and the
  key remains audit correlation only (ADR-0007 amendment).
- **H3** Guardrail contextual-grounding filter set to `action: BLOCK` + `enabled` in CDK, and the
  grounding adapter now fails closed on a GROUNDING filter that reports `detected`/`BLOCKED`/score<threshold
  (defense in depth - grounding enforced even if the guardrail action config drifts).
- **H4** AnswerPolicy returns a graceful refusal *before* calling Guardrails when the answer/evidence/
  citations are empty (was risking a 502 or an empty "answer").
- **H5** query Lambda granted `bedrock:InvokeModelWithResponseStream` + `bedrock:GetDocumentContent`
  for the agentic loop (AgenticRetrieveStream action name still `[VERIFY]` at the gate).
- **M6** the managed-KB service role now shares the KB's removal policy (no orphaned role under RETAIN).
- **M7** the managed-KB custom-resource Lambda now esbuild-bundles the pinned `@aws-sdk/client-bedrock-agent`
  (the brand-new MANAGED API won't be in the runtime SDK at deploy time).
- **M9** rejected `/query` edge requests are now audit-logged (best-effort, outcome `rejected`) - ADR-0009
  logs every request. **Decision:** best-effort (not fail-closed) for rejects, so a malformed-request flood
  can't amplify into 500s; the answered path still fails closed.
- **L10** `RagStack` asserts eu-west-1 in its constructor (not just `buildApp()`).

All 10 are regression-locked: H2/H4/M9/L10 by unit tests, and the infra fixes (H1/H3/H5/M6) by a new
`tests/fitness/query-api-iam.fitness.test.ts` (synth-level assertions). Re-reviewed by Codex: clean.
- **M8 (deferred then DONE 2026-07-16):** wiring the Jira live tier into the Router - was intentionally
  deferred at Router v1 (agentic + exact only); now wired as docs/10 hardening slice 7 (see the current-state
  addendum above), fail-soft with `liveDegraded` audited and OFF until Jira env is configured.

### Live deploy & verification (2026-06-23, eu-west-1)
Deployed via `cdk bootstrap` + `cdk deploy` and tested against the live stack:
- **Health:** stack `CREATE_COMPLETE`, KB ACTIVE, S3 data source AVAILABLE.
- **Ingestion:** a `StartIngestionJob` indexed the seed corpus 10/10 (resolves the old `StartIngest` vs `StartIngestionJob` question - it's `StartIngestionJob`).
- **Retrieval:** live `Retrieve` returns correct, cited content for factual/exact queries.
- **IP allowlist:** `/query` from a non-allowlisted IP returns **403** (ADR-0009 control working).
- **Full app path (Lambda invoke):** classifier → exact tier → DynamoDB lookup → Retrieve → grounding → **200 grounded, cited answer**; the request is recorded in `/rag/audit`.
- **Agentic tier (Lambda invoke):** a multi-hop question returned a **200 synthesized answer** reasoning across multiple docs - works on **MANAGED FM with no customer model access** (AWS manages the planning LLM).
- **Four bugs found & fixed live** (none caught by unit/synth tests): (1) data-source `connectorParameters` shape (ADR-0011); (2) contextual grounding required the **query** (ADR-0008); (3) the agentic IAM action is `bedrock:AgenticRetrieveStream` (no resource-level support → granted on `*`); (4) the in-call guardrail is rejected on MANAGED - grounding runs post-retrieval via `AnswerPolicy` instead (ADR-0008). Each was fixed, redeployed, re-verified 200.
- **Cost controls verified live (2026-06-23):** org-wide cap → `429 cost/over-cap` at the limit; kill-switch → `429 cost/kill-switch`; the circuit-breaker Lambda engages the kill-switch item (`engagedBy=budget-circuit-breaker`) - the Budgets→SNS→breaker→block chain works (only the real budget *alarm firing* is unsimulated). Reset after; system unblocked.
- **Grounding refusal (R1) verified live:** an out-of-corpus question returns `200 refused:true` ("I couldn't find a grounded answer in the docs") - honest refusal, not a guess. A grounded query returns a normal cited answer.
- **Citations verified live on BOTH tiers:** exact + agentic answers carry resolvable title + S3 `sourceUri` (C1).
- **Still pending for launch:** real CIDRs to open `/query`; real GitLab token+projects for live ingestion; the measured FM accuracy/cost comparison; the eval harness (#15).

## Where everything lives
- **`docs/00_README.md`** - index.
- **`docs/01_architecture.md`** - architecture, ports + terminology, CDK reality, accuracy stack, `[VERIFY]` status, references.
- **`docs/02_architecture_diagrams.md`** - 14 Mermaid diagrams (proposed target, current proof, and legacy views - each labeled).
- **`docs/03_build_plan.md`** - **START HERE**: execution order, slices, launch bar, cost model, ratify list.
- **`docs/04_domain_model.md`** - invariants (C1/G1/R1/F1/I1/B1).
- **`AGENTS.md`** (repo root) - ambient agent rules; `CLAUDE.md` imports it.
- **`docs/06_prompting_playbook.md`** - Composer prompting + the intended CI gate. Its pipeline listing is illustrative and no pipeline has executed yet - do not read it as evidence that CI enforces anything.
- **`docs/08_tickets.md`** - the **16 dependency-ordered tickets** (the grabbable execution units) + decision tickets.
- **`docs/adr/0001–0017`** - the authoritative decisions (override prose on conflict; ADR-0017 is the current hinge).
- **`CONTEXT.md`** - domain glossary. **`CLAUDE.md`** - imports `AGENTS.md`; the decision ledger lives in `docs/adr/` and `docs/decision-log.md`.

*Plan reading rule:* tickets (`08`) = **order**; slices (`03`) = **done**. They don't map 1:1.

## How to start (the plan)
> **Updated 2026-07-16 (ADR-0017 + current-state addendum above):** the steps below were written when the repo was one `RagStack` and a measured bake-off was the gate. Both changed - see the addendum near the top. The accurate current plan is: (1) the legacy `RagStack` is still the live proof; (2) the ADR-0017 two-stack S3 Vectors engine is **built in code** (`RagIngestionStack` + `RagRetrievalStack`, Step Functions sync included), `cdk synth`-clean and **deployed to dev (2026-07-28, live-verified)**; (3) the first dev deploy of that engine landed (2026-07-28), so the remaining gate is the **~30-question cutover spot check** (ADR-0017), **not** a measured accuracy/cost comparison; (4) resolve launch inputs before production use.
1. **Start from the deployed proof.** The legacy single `RagStack` has live proof for Managed KB creation, S3 data source, seed ingestion, `/query`, exact lookup, agentic retrieval, IP allowlist, cost cap, kill switch, and circuit breaker - it keeps serving until cutover.
2. **The ADR-0016/0017 two-stack split is now real code, deployed to dev (2026-07-28, live-verified).** `RagIngestionStack` + `RagRetrievalStack` + the S3 Vectors adapter + Standard Step Functions sync all synthesize alongside `RagStack`; the first dev **deploy** landed 2026-07-28, so the remaining gate is the cutover spot check.
3. **Cutover, not a measured comparison, is the gate (ADR-0017).** Run the ~30-question spot check across both `/query`s on identical frozen corpus; on the owner's go, flip the endpoint and delete `RagStack`/`ManagedKbConstruct`.
4. **Resolve launch inputs before production use.** Configure real office/VPN CIDRs, GitLab token/projects, selected Confluence path, source-owner approvals, and (for org-wide rollout) calibrated eval bars; reconcile the first real bill.

## The decisions you're inheriting (ADRs)
- **0001** Early eval is the risk control - the self-managed fallback is *not* a buildable Plan B.
- **0002** Defer the formal eval harness; week-one smoke test gates MVP. **Two-gate launch:** pilot on the smoke test, **org-wide only after the eval harness (ticket #15) passes numeric bars.**
- **0004** Foundation model chosen by the **measured accuracy-and-cost comparison** (cheapest that clears the accuracy bar).
- **0005 / 0007** Cost control is **org-wide only** (no per-team): a real-time **agentic query-count cap** + kill-switch + Budgets alarm. The historical ~2,000/day target is superseded for day-one deployment by the conservative default of 10 per UTC day. No per-call reserve/reconcile.
- **0006** Agentic pricing is **mode-dependent**: `MANAGED` uses flat API pricing; the working **$0.006/query** and **$66/mo at 11k q** estimates assume about two underlying retrieves per query. `CUSTOM` is token-metered; the Sonnet-class **$0.068/q** and **$748/mo** figures are estimates that likely break the £600 budget once storage/Guardrails/infra/FX are added. **MANAGED is the default unless accuracy forces CUSTOM (FM-mode choice, ADR-0004/0006 - separate from the ADR-0017 retrieval-engine decision).**
- **0008** Grounding via Guardrails (`BLOCK`-only) → **graceful refusal**, provisional threshold, applied on **all** answer paths via one `AnswerPolicy` module.
- **0009** **No SSO** in MVP; `/query` is an **API Gateway REST API + resource-policy IP allowlist** (office/VPN), **+ request logging** (IP+timestamp+query). Accepted risk: no per-user audit/revocation/throttle.
- **0010** **Index only employee-readable content** - per-source owner attestation before ingesting. *Confirmed: all MVP content is employee-readable.*
- **0011** AWS launch-week claims are **design baselines** - verify in-account before building dependent slices.
- **0012** Split the adapter rule: **external-boundary ports** (1 real + 1 fake) vs **real seams** (≥2 production adapters). Only `RetrievalPort` is a real seam; `GenerationPort` was deleted.
- **0013** Explicitly permits the AWS-free skeleton before the measured-comparison gate, but keeps all AWS-touching work blocked.
- **0014** Use CDK/AWS libraries where they carry real weight; hand-roll only the tiny local `Result` core. *(Amended 2026-07-12: Strands Agents pre-sanctioned if a future slice needs a real multi-tool loop; serving stays framework-free until then.)*
- **0015** Challenger architecture: keep the live Managed KB path; stand up a classic `VECTOR` KB + **S3 Vectors engine** (native CFN/CDK, Titan V2, `RetrieveAndGenerate` + eu. Haiku-class, same `AnswerPolicy` gate). ~~Measured accuracy + real bills decide~~ **→ retrieval gate superseded by 0017 (owner chose S3 Vectors; cutover spot check decides)**; the technical shape of the arm stands. *(Amended 2026-07-13: S3 Vectors GA in eu-west-1; semantic-only + 1 KB/35-key metadata cap; no Bedrock reranker in eu-west-1 - accepted handicap; `eu.` profile residency decision is Phase 0.)*
- **0016** Split `RagStack` into **RagIngestionStack** + **RagRetrievalStack**, one-way dependency via exported KB IDs; Standard (not Express) Step Functions owns ingestion sync polling. **Now built in code (2026-07-16, `cdk synth`-clean) and deployed to dev (2026-07-28, live-verified).**
- **0017** **Owner chose the S3 Vectors path as the production target** (2026-07-14) - supersedes ADR-0015's bake-off *gate* (keeps the arm's technical shape). No measured comparison; a ~30-question **cutover spot check** decides, then the legacy Managed KB (incl. the custom-resource Lambda) is deleted. Accepted risks: semantic-only, no eu-west-1 reranker, no managed agentic multi-hop, 1 KB/35-key metadata cap, `eu.` Haiku EU-wide routing. Plan: `docs/10`.

## Architecture shape
- **Ports:** `RetrievalPort` (real seam: two production adapters - legacy `BedrockRetrieval` and target `S3VectorsRetrieval`, `RETRIEVAL_BACKEND`-selected), `ExactLookupPort`, `LiveDataPort`, `CostGuardPort.authorizeAgenticCall(...)`, `AuditLogPort.recordQuery(...)` (boundary ports). No TS ingestion port - deleted 2026-07-17 (owner-confirmed, zero production adapters); Python owns GitLab export/custom Confluence export end-to-end via its own `KbSync`/`ObjectStore` Protocols in `ingestion/common/ports.py` (native text Confluence is data-source config on `ManagedKbConstruct`, not an adapter). `AnswerPolicy` module owns grounding/refusal.
- **Invariants:** eu-west-1 only; no AWS SDK in `core`/`modules`; `maxAgentIteration` always set (≥2); errors as `Result` discriminated unions; SHA-gated idempotent ingestion (I1); never cite a tombstoned doc.

## Open items the next owner must close
- **Ratify decisions** - now tracked as **decision tickets D1–D4 in `08_tickets.md`** (assign owners): numeric eval bars, golden-set composition+owner, regression tolerance/cadence, nightly-freshness sign-off.
- **`[VERIFY]`:** A is partially verified in the eu-west-1 console (Managed KB can be created with a managed vector store; S3, Confluence, Custom present; cheap/capable model access enabled), but AWS docs currently mark Confluence preview and selected Confluence spaces/auth/attachments/deletes still need configuration proof. C is now a narrower CDK/CloudFormation gate: managed data-source and S3 Vectors shapes exist, but full native managed-KB workflow coverage must be proven before replacing `ManagedKbConstruct`'s Lambda-backed custom resource. Runtime agentic API shape is verified in current JS SDK/botocore/public API references, but still needs a live measured-comparison/account run.
- **Pre-deploy config:** replace the default `allowedCidrs` (`203.0.113.0/24`) with real office/VPN ranges. The day-one `dailyCap=10` is deliberately conservative; raise it only after measured usage, token cost and fairness review. The stack rejects invalid CIDRs and global `/0` ranges. Example synth context: `npx cdk synth --context allowedCidrs=203.0.113.10/32 --context dailyCap=10`.
- **Measured comparison outputs:** FM mode, whether the simple Tier is needed, the real per-query cost, the daily cap number.
- **AgentCore Gateway** - **out of MVP scope** (optional fast-follow; see `08`).
- **Confluence modality inventory** (diagram-heavy spaces → custom S3 path) - inside ticket #12.

## Prereqs to line up now
AWS eu-west-1 account access + Bedrock model access (Haiku + Sonnet); a representative corpus sample; a **named owner** for the 20-question golden-set seed.

## Risk register (top 4)
1. **Days-old managed service** - unproven on your corpus; mitigated by the cutover spot check (ADR-0017) before deleting the legacy engine (abort cheaply if it fails).
2. **`CUSTOM`-capable cost** - breaks the £600 budget; default to `MANAGED`, only go `CUSTOM` if accuracy forces it.
3. **No per-user identity** - accepted because the corpus is all-employee-readable; revisit (add identity + `userContext` ACL) the moment any restricted source enters scope.
4. **Runtime API/service maturity** - current JS SDK/botocore/public API references expose `AgenticRetrieveStream`, but the first live measured-comparison/account run still needs to prove IAM actions, event-stream behavior, and managed-service behavior on this corpus.
