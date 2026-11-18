> **Archived 2026-11-18.** Historical record; it describes the system as it was on its date. Current facts: AGENTS.md, docs/decision-log.md, docs/system/.

# RAG System - Implementation Action Plan For The Proposed Architecture

> This is the later-implementation plan for the target architecture (ADR-0017: the **S3 Vectors engine** as the chosen production target - a ~30-question cutover spot check decides, no measured bake-off). It combines the two subagent reviews (ingestion/document-processing and retrieval/serving). The two-stack engine + hardening is now **built in code** and **deployed to dev (2026-07-28, live-verified)**; the slice-1 live-verification checks (S3 Vectors KB lifecycle, `eu.` Haiku profile ID, sidecar-vs-metadata-cap) landed 2026-07-28, and the remaining gate is the ~30-question cutover spot check. Not an implementation ticket list yet; use it to update `08_tickets.md`. Active plan: `docs/10_next_phase_vertical_slices.md`.

## Current And Proposed State

**Current architecture:** one deployed `RagStack` proves the Bedrock path: Managed Knowledge Base, S3 data source, GitLab export, DynamoDB exact lookup, API Gateway REST, Query Lambda, DynamoDB cost guard, CloudWatch audit, and Jira live adapter.

**Proposed architecture:** split the system into two CDK stacks across four planes:

- `IngestionStack`: source sync, S3 evidence spine, document processing, metadata, exact index, Bedrock Data Automation, Managed Knowledge Base baseline, S3 Vectors engine, and Step Functions sync.
- `RetrievalStack`: `/query`, retrieval strategy, Managed Knowledge Base adapter, S3 Vectors engine adapter, Jira live lookup, answer policy, citations, Guardrails, cost guard, audit, and API serving. Add a frontend later, after the API response shape is stable.

**Excluded option:** high-cost self-managed search platforms are not suitable for this architecture because the standing cost floor does not fit the target system. Treat them as rejected, not as default escalation paths.

**Still verify:** Confluence connector behavior, S3 Vectors target-account behavior, Bedrock Data Automation limits and extraction quality, native CDK/CloudFormation coverage, pricing, and real-query quality.

Status terms used below:

| Status | Meaning |
|---|---|
| Current | Exists in the deployed `RagStack` proof. |
| Proposed | Recommended target work that has not been fully implemented yet. |
| Historic / superseded | Older pre-gate plans, earlier architecture drafts, and stale connector assumptions. Keep for context only; do not implement from them unless reconciled with current docs and active ADRs. |
| Excluded | Deliberately outside the proposed architecture because of cost or ownership. |
| Verify | Must be proven in the target AWS account or corpus before launch. |

## What To Do Next

Use this document after the architecture review has been read. The immediate job is not to build the whole future system. The immediate job is to prove the first end-to-end path with the smallest useful corpus.

### Decisions To Confirm Before Coding

1. Accept the four-plane model: source sync, document processing and indexing, retrieval strategy, and serving.
2. Keep OpenSearch and other high standing-cost search platforms out of the proposed architecture.
3. Use Managed Bedrock Knowledge Base as the baseline retrieval path.
4. S3 Vectors is the chosen target engine (ADR-0017), built in code; the legacy Managed KB runs in parallel only until the ~30-question cutover spot check passes, then it is deleted (no measured bake-off).
5. Pick one approved GitLab repo and one diagram-heavy Confluence space for the custom-to-S3 ingestion slice. If the space is text-only, treat native Confluence as a separate proof spike, not the default path.
6. Keep Jira live lookup for changing tickets. Only curated stable Jira postmortems or runbooks should be ingested as snapshots.

### First Vertical Slice

Build this before adding the full multimodal system:

1. Create separate CDK `IngestionStack` and `RetrievalStack`.
2. Ingest one GitLab repo and one diagram-heavy Confluence space into raw S3 through the custom export path. If the space is text-only, treat native Confluence as a separate proof spike, not the default path.
3. Process text into normalized S3 objects and `.metadata.json` sidecars.
4. Sync the normalized evidence into the Managed Knowledge Base baseline.
5. Expose `/query` through API Gateway REST and Lambda.
6. Return answers with citations, refusal status, trace IDs, audit records, and cost guard checks.
7. The S3 Vectors engine is the chosen target (built in code); the legacy Managed KB path runs in parallel until the cutover spot check passes.

### Scope Control

Do not start by processing every image, diagram, PDF, audio file, or video. Start text-first so the source sync, S3 evidence contract, metadata, Knowledge Base sync, query API, citations, audit, and cost guard can be measured. Add Bedrock Data Automation after that path is stable and the first multimodal sources are known.

## Dependency Chain

1. Lock prerequisites and comparison inputs.
2. Split CDK into `IngestionStack` and `RetrievalStack`.
3. Define the S3 evidence spine and manifest contract.
4. Refactor source exporters and add Confluence export.
5. Add Bedrock Data Automation processing.
6. Provision both retrieval candidates.
7. Replace fire-and-forget sync with Step Functions.
8. Add the S3 Vectors engine retrieval adapter.
9. Implement retrieval strategy policy and Jira live merge.
10. Extend serving, audit, cost guard, and frontend output.
11. Run the cutover spot check (ADR-0017).
12. Delete the losing retrieval path.

## Phase 0 - Lock Prerequisites

**Goal:** avoid building infrastructure before the comparison can actually be run.

**Actions:**

1. Confirm target-account support for S3 Vectors, Bedrock Data Automation, Managed Knowledge Base, and Confluence configuration.
2. Capture exact Haiku/Sonnet model IDs and whether `eu.` inference profiles are required.
3. Confirm approved GitLab repos/paths and Confluence spaces are employee-readable for org-wide retrieval.
4. Name the real-query owner and assemble about 30 representative questions.
5. Define the comparison scorecard: answer quality, citation quality, refusal behavior, freshness, latency, and measured cost.
6. Verify the Managed Knowledge Base Confluence connector's multimodal behavior. AWS now documents 7 managed connectors including Confluence with a built-in multimodal parser (checked 2026-07-13); if it genuinely handles diagrams/attachments, the custom Confluence exporter may only be needed for the S3 Vectors engine (which indexes from the shared S3 evidence spine), not for the managed path.
7. Decide the Haiku residency stance: the `eu.` cross-region inference profile routes across EU regions (data leaves eu-west-1 but stays in the EU geography). Verify in-region Haiku 4.5 invocation in eu-west-1 if strict in-region residency is required (ADR-0015 amendment).
8. Prove the S3 Vectors metadata budget: Bedrock KB on S3 Vectors allows only **1 KB total custom metadata / 35 keys per vector** when used via Bedrock Knowledge Bases (the looser raw-service limits - 2 KB filterable / 40 KB total / 50 keys - do not apply here; D-25 amendment 2026-09-24) - test the Phase 2 sidecar contract against that cap before committing to it.
9. Prove the `AWS::S3Vectors` + `S3_VECTORS` knowledge-base create/update/delete lifecycle live. The CDK types exist (aws-cdk-lib 2.260.0, installed); runtime behavior in the target account is unproven.

**Risks:**

- AWS launch-week shapes may drift.
- Building candidate infra before real comparison inputs exist creates churn.
- Missing model/profile IDs blocks `CUSTOM` or S3 Vectors engine (`eu.` Haiku) cost tests.

**Likely files:**

- `docs/08_tickets.md`
- `docs/STEP0_CONSOLE_GATE.md`
- `eval/`
- `spikes/bakeoff/`

## Phase 1 - Split CDK Ownership

**Goal:** make deployment boundaries match system lifecycles.

**Actions:**

1. Split the current single `RagStack` into `IngestionStack` and `RetrievalStack`.
2. Move existing corpus buckets, source credentials, source manifests, and exact-index ownership into `IngestionStack`.
3. Create new target resources for retrieval candidates, document-processing jobs, and the Step Functions sync workflow in `IngestionStack`.
4. Keep API Gateway REST, Query Lambda, Guardrail, audit log, cost guard, and circuit breaker in `RetrievalStack`.
5. Export only stable identifiers across stacks: bucket names/prefixes, DynamoDB table names, Knowledge Base IDs, data source IDs, and Guardrail IDs.
6. Update CDK fitness tests so they assert stack ownership and prevent resources from drifting back into the wrong stack.

**Risks:**

- Cross-stack exports can make dev migration awkward.
- Current fitness tests may assume a single-stack shape.
- Moving resources without a migration plan can orphan state.

**Likely files:**

- `infra/app.ts`
- `infra/constructs/managed-kb-construct.ts`
- `infra/constructs/query-api-construct.ts`
- `infra/constructs/ingestion-construct.ts`
- `tests/fitness/`
- `DEPLOY.md`

## Phase 2 - Define The S3 Evidence Spine

**Goal:** make GitLab and custom Confluence-to-S3 exports produce the same retrieval-ready evidence contract.

**Actions:**

1. Standardize S3 prefixes for raw and normalized content, for example `raw/gitlab/`, `raw/confluence/`, `normalized/gitlab/`, and `normalized/confluence/`.
2. Define typed `.metadata.json` sidecars for every normalized object.
3. Required metadata fields should include source URL, title, owner, source type, modified time, access class, deprecation status, canonical document ID, content SHA, sidecar SHA, tombstone status, and last sync run.
4. Preserve the invariant that unchanged content is not rewritten or re-embedded.
5. Budget the sidecar payload against the **binding** cap: a Bedrock KB on S3 Vectors allows only **1 KB of custom metadata total and 35 keys per vector** (D-25 as amended 2026-09-24). The raw-service 2 KB filterable / 40 KB total / 50 keys is looser and does not bind here - see item 8. Long source URLs and titles count against it.
6. Decide whether source manifests live fully in DynamoDB or whether S3 manifests remain as a replay artifact.

**Recommended decision:** use DynamoDB as the operational source-manifest table and keep S3 manifests only as replay/debug artifacts.

**Risks:**

- Current GitLab code assumes GitLab-only paths.
- Moving manifests can break SHA-gated idempotency if conditional writes are not careful.
- Native Confluence can bypass S3, which makes comparison unfair unless sampled content also flows through S3.

**Likely files:**

- `ingestion/gitlab_export/content.py`
- `ingestion/gitlab_export/manifest.py`
- `ingestion/gitlab_export/sync.py`
- `src/core/entities/entities.ts`
- `docs/04_domain_model.md`

## Phase 3 - Refactor Source Sync

**Goal:** separate source export from Knowledge Base ingestion.

**Actions:**

1. Refactor GitLab export so it writes raw/normalized documents, metadata sidecars, exact rows, and manifest state, then returns a sync summary.
2. Stop making the GitLab export Lambda own `StartIngestionJob`; Step Functions should own sync orchestration.
3. Treat the classic (customer-managed) Confluence connector as a proof spike only, not the default implementation path, while its documented path depends on OpenSearch Serverless. Note (2026-07-13): the Managed Knowledge Base now documents its own native Confluence connector with a built-in multimodal parser - run the Phase 0 verification before assuming Confluence needs custom export on the managed path.
4. Add a custom Confluence-to-S3 exporter for diagram-heavy or multimodal spaces so screenshots, diagrams, tables, PDFs, audio, and video can be processed before indexing - the S3 Vectors engine indexes from the shared S3 evidence spine either way. *(Built 2026-07-14, docs/10 slice 2b/2c.)*
5. Keep Jira changing tickets live. Only curated stable Jira postmortems or runbooks should enter S3.

**Risks:**

- Confluence permissions, attachments, and deletes need target-account proof.
- Native Confluence and custom Confluence paths can diverge.
- Jira 404 can mean missing permission, not nonexistence.

**Likely files:**

- `ingestion/gitlab_export/`
- new `ingestion/confluence_export/`
- `infra/constructs/ingestion-construct.ts`
- `docs/01_architecture.md`

*(Built 2026-07-17: `confluence_export` now mirrors `gitlab_export`'s module shape - `config.py`
(fail-fast `Config.from_env()`), `models.py`, `ports.py`, `content.py`, `sync.py`, `handler.py`. The
shared SHA/sidecar/Protocol primitives common to all three exporters were consolidated into
`ingestion/common/` - `hashing.py` (`content_sha`), `ports.py` (`KbSync`/`ObjectStore`/`NoopKbSync`),
and `metadata.py` (extended with `serialize_sidecar`) - imported and re-exported per package.)*

## Phase 4 - Add Document Processing And Indexing

**Goal:** make multimodal processing an explicit architecture plane, not an implicit connector feature.

**Actions:**

1. Add a document-processing construct and processing jobs.
2. Classify raw S3 objects by type.
3. Use Bedrock Data Automation where diagrams, screenshots, tables, PDFs, audio, or video matter, but measure extraction quality. Do not assume it fully understands technical diagrams or visual relationships. Run BDA as a standalone processing step writing text back to S3: standalone BDA is GA in eu-west-1, but the Bedrock KB built-in BDA parser option is us-west-2 preview only (checked 2026-07-13) - do not use the KB parser.
4. Write normalized text and metadata sidecars back to S3.
5. Write exact identifiers, freshness records, and tombstones to DynamoDB.
6. Make processing output the only input to both retrieval candidates.

**Risks:**

- Bedrock Data Automation API/IAM/runtime limits need target-account verification.
- Bad chunk metadata will damage retrieval quality.
- Multimodal extraction can be expensive or slow if applied to everything rather than targeted content.

**Likely files:**

- new `infra/constructs/document-processing-construct.ts`
- new Python processing package under `ingestion/`
- `infra/constructs/ingestion-construct.ts`
- `tests/fitness/`

*(Built 2026-07-17: the Python processing package is `ingestion/attachment_extract/`, now split
`config.py`/`models.py`/`ports.py`/`content.py`/`sync.py`/`handler.py` - same shape as
`gitlab_export`. Its construct is `infra/constructs/attachment-extract-construct.ts`.)*

## Phase 5 - Provision Both Retrieval Candidates

**Goal:** stand up both engines so the cutover spot check (ADR-0017) can run.

**Actions:**

1. Keep the Managed Knowledge Base path behind `ManagedKbConstruct`.
2. Add the S3 Vectors engine as a classic `VECTOR` Bedrock Knowledge Base backed by S3 Vectors.
3. Use the same normalized S3 prefix and metadata contract for both candidates.
4. Export both Knowledge Base IDs and data source IDs to `RetrievalStack`.
5. Add target-account proof for S3 Vectors CloudFormation/CDK behavior, pricing, delete behavior, and Knowledge Base integration.

**Risks:**

- S3 Vectors may underperform on exact identifiers and rare terms unless metadata filters and DynamoDB exact lookup compensate.
- Bedrock reranking models (Amazon Rerank 1.0, Cohere Rerank 3.5) are not available in eu-west-1, so the S3 Vectors engine runs unreranked semantic retrieval while the legacy Managed Knowledge Base includes a built-in reranker - an accepted handicap (ADR-0015/0017).
- Candidate indexes drifting apart invalidates the comparison.
- Response citation shapes may differ between candidates.

**Likely files:**

- `infra/constructs/managed-kb-construct.ts`
- new `infra/constructs/s3-vectors-kb-construct.ts`
- `infra/app.ts`
- `docs/adr/0015-challenger-classic-kb-s3-vectors-bakeoff-decides.md`

## Phase 6 - Orchestrate Sync With Step Functions

**Goal:** make ingestion observable, retryable, and comparable across candidates.

**Actions:**

1. Create a Standard Step Functions state machine (ADR-0016 amendment 2026-07-13: Express's 5-minute cap cannot cover ingestion-job polling; Standard is the decision).
2. Run export and processing stages.
3. Write sync-run status.
4. Start ingestion jobs for the Managed Knowledge Base path and S3 Vectors engine in parallel.
5. Poll both jobs to terminal state.
6. Alarm or DLQ on failure.
7. Expose sync status for operators and evaluation.

**Risks:**

- Fire-and-forget ingestion can hide candidate drift.
- Missing sync status makes evaluation results hard to trust.
- Delete/rename failures can produce stale citations.

**Likely files:**

- `infra/constructs/ingestion-construct.ts`
- new Step Functions construct or module
- `ingestion/gitlab_export/handler.py`
- CloudWatch alarm definitions

*(Built 2026-07-17: the Step Functions construct is `infra/constructs/sync-workflow-construct.ts`.
The three Python-export constructs (`ingestion-construct.ts`, `confluence-ingestion-construct.ts`,
`attachment-extract-construct.ts`) share their DLQ/Lambda/log-group/schedule/alarm bundle via a
helper-in-original-scope, `infra/constructs/python-export-lambda.ts`, chosen over an L3 child
construct specifically to keep CloudFormation logical IDs - and therefore the stateful DLQs/log
groups - unchanged.)*

## Phase 7 - Build Retrieval Candidate Adapters

**Goal:** make `RetrievalPort` a real production seam.

**Actions:**

1. Widen `RetrievalPort` so callers can select candidate and lane.
2. Add telemetry fields: candidate, retrieval lane, latency, cost/tokens where available, freshness, deprecation state, citation quality, and trace IDs.
3. Keep the Managed Knowledge Base adapter.
4. Add an S3 Vectors engine adapter using `RetrieveAndGenerate` or a retrieve path, depending on target-account proof.
5. Normalize both adapters into the same `Evidence` and citation shape.
6. Pass both paths through the same `AnswerPolicy`.

**Risks:**

- Current `RetrievalMode = simple | agentic` is not enough to represent backend candidate choice.
- `RetrieveAndGenerate` citation shape may differ from `AgenticRetrieveStream`.
- Cost/tokens may not be directly returned and may require billing reconciliation.

**Likely files:**

- `src/modules/ports/retrieval-port.ts`
- `src/core/entities/entities.ts`
- `src/adapters/bedrock/bedrock-retrieval.ts`
- new `src/adapters/bedrock/s3-vectors-retrieval.ts`
- `src/compose.ts`

## Phase 8 - Implement Retrieval Strategy

**Goal:** centralize retrieval policy instead of scattering quality rules across adapters.

**Actions:**

1. Keep exact lookup before semantic retrieval for identifier-heavy queries.
2. Add `RETRIEVAL_BACKEND` engine selection (legacy Managed KB vs S3 Vectors) for the cutover spot check.
3. Apply metadata filters, source freshness, deprecation suppression, and tombstone denial.
4. Rerank by exactness, freshness, source quality, and citation quality.
5. Merge Jira live evidence for changing tickets.
6. Log chosen candidate, tier, latency, source freshness, refusal status, and citation quality.

**Risks:**

- Overbuilding the classifier before comparison results.
- Stale or deprecated docs being cited during connector lag.
- Exact and semantic evidence conflict without clear precedence rules.

**Likely files:**

- `src/modules/router/classifier.ts`
- `src/modules/router/router.ts`
- `src/adapters/dynamo/dynamo-exact-lookup.ts`
- `src/adapters/jira/`
- `src/modules/answering/answer-policy.ts`

## Phase 9 - Harden Serving, Audit, Cost, And Frontend Output

**Goal:** keep the user-facing path controlled and explainable.

**Actions:**

1. Keep the browser behind one `/query` API.
2. Return answer text, citations, refusal status, degraded status, source freshness, and trace IDs.
3. Extend audit events with candidate, retrieval lane, latency, cost/tokens where available, citation quality, and refusal reason.
4. Revisit `CostGuardPort`, because S3 Vectors `RetrieveAndGenerate` is also paid generation, not only agentic retrieval.
5. Keep API Gateway REST with the MVP IP allowlist until an explicit identity decision replaces ADR-0009.
6. Add a frontend only after the API response shape is stable.

**Risks:**

- Current repo has no frontend package.
- Current cost guard is agentic-specific.
- Without per-user identity, employee-readable corpus remains a hard requirement.

**Likely files:**

- `src/modules/serving/handler.ts`
- `src/adapters/serving/lambda-handler.ts`
- `src/modules/ports/audit-log-port.ts`
- `src/adapters/dynamo/dynamo-cost-guard.ts`
- `infra/constructs/query-api-construct.ts`
- future frontend package or static site

## Phase 10 - Evaluation And Verification Gates

**Goal:** choose the retrieval path from evidence, not preference.

**Actions:**

1. Extend `eval/` to compare the Managed Knowledge Base path and S3 Vectors engine.
2. Add an LLM judge calibrated against human labels.
3. Score answer quality, citation quality, refusal, freshness, delete/rename canaries, latency, and measured cost.
4. Run no-op resync tests to prove unchanged docs are not rewritten.
5. Run delete/rename canaries to prove tombstoned docs are not cited.
6. Reconcile Cost Explorer or first-bill data before approving budget.
7. Run the ~30-question cutover spot check (ADR-0017 - owner go/no-go, not a measured winner); on go, cut over to the S3 Vectors engine and delete the legacy Managed KB path.

**Verification order:**

1. `npm run typecheck`
2. `npm run lint`
3. `npm test`
4. `npm run synth`
5. Python unit tests
6. CDK fitness tests for two-stack ownership
7. Ingestion canary
8. Both retrieval candidate canaries
9. `/query` 200/403 serving test
10. Cost cap and kill-switch test
11. ~30-query cutover spot check (ADR-0017)
12. Cost Explorer or first-bill reconciliation

**Risks:**

- Deterministic tests miss nuanced faithfulness and refusal behavior.
- A side-by-side test is invalid if candidates ingest different corpora or metadata.
- S3 Vectors may lose on rare terms even if average semantic quality looks acceptable.

**Likely files:**

- `eval/`
- `spikes/bakeoff/`
- `tests/fitness/`
- `docs/08_tickets.md`

## Highest-Risk Items

1. S3 Vectors may underperform exact identifiers and rare terms unless metadata filters and DynamoDB exact lookup compensate.
2. Confluence native connector can bypass the S3 evidence spine and weaken comparison fairness.
3. Freshness depends on deletes, tombstones, and connector behavior, not only retrieval ranking.
4. `CUSTOM` or S3 Vectors engine (`RetrieveAndGenerate` + `eu.` Haiku) generation cost can exceed Managed Knowledge Base assumptions.
5. No per-user identity is acceptable only while all indexed content is employee-readable.
6. The stack split should happen before deeper retrieval or serving work, otherwise the old coupling will harden.

## Implementation Rule

Do not start with a self-managed search platform. Do not start with a new generic RAG framework. Start with stack ownership, evidence contract, source sync, and the S3 Vectors engine as the chosen retrieval target (ADR-0017), validated by the cutover spot check against the legacy Managed KB.
