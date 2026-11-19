# Functional requirements

What the RAG system is required to **do**, grouped by capability area. Every requirement carries a
stable ID, a one-line "The system shall…" statement, an **Implementation status** judged from the
code and tests (not from the docs' aspirations), and the source file(s) the requirement is grounded
in.

**Status vocabulary**

| Status | Meaning |
|---|---|
| `Implemented` | Code exists **and** is exercised by unit/fitness tests and/or recorded live evidence. |
| `Partial` | Code exists but a material part is missing, disabled by default, or never exercised against a real source. |
| `Planned` | Documented intent only (plan/roadmap/ADR); no implementing code found. |
| `Unverified` | Code exists but no test or live evidence was found for it in this repo. |

**Scope note.** The system deploys **one** engine: the ADR-0017 S3 Vectors engine
(`RagIngestionStack` + `RagRetrievalStack`, deployed and live-verified in dev 2026-07-28). The legacy single-stack
Managed Knowledge Base (`RagStack`, live from 2026-06-23) was deleted on 2026-11-18 (D-109); its adapter is code only. Unless a
requirement says otherwise, statuses below describe the **target S3 Vectors engine**.
Sources: `AGENTS.md`, `README.md`, `docs/decision-log.md` (D-45 to D-76), `docs/archive/15_production_readiness.md`, `docs/archive/PROJECT-PLAN.md`.

**Reconciled 2026-11-18 (ticket 46, D-79).** A requirement that a decision removed keeps its ID and reads
"Removed (D-nn)", so numbering holds. Where `docs/archive/15_production_readiness.md` and this page differ, this page
follows the code and the decision log.

---

## 1. Ingestion & source sync (`FR-ING`)

| ID | The system shall… | Status | Grounded in |
|---|---|---|---|
| FR-ING-01 | Export Markdown documents from an **explicit allowlist** of GitLab projects (and optional path prefixes) into the S3 evidence spine, never discovering projects on its own. | Partial | `ingestion/gitlab_export/config.py` (the bundled `allowed-projects.json` is required, empty = hard error, D-121), `ingestion/gitlab_export/adapter.py` (`GitLabAdapter`), `ingestion/tests/test_sync.py`, `tests/export-allowlist-synth.test.ts`; never run against a real GitLab (`docs/archive/15_production_readiness.md` "Real data / corpus 🔴") |
| FR-ING-02 | Write a document object to S3 **only when its content actually changed** (content-SHA gated, idempotent), so unchanged documents are never re-embedded (invariant I1). | Implemented | `ingestion/common/engine.py` (`plan_sync`, `run_sync`), `ingestion/tests/test_manifest.py`, `docs/04_domain_model.md` (I1) |
| FR-ING-03 | **Tombstone** a document that disappeared from the source (delete its S3 object, sidecar and exact-index rows) so a removed document is never cited (invariant F1). | Implemented | `ingestion/common/engine.py` (`run_sync`), `ingestion/tests/test_sync.py`, `ingestion/tests/test_confluence_sync.py`, `docs/04_domain_model.md` (F1) |
| FR-ING-04 | **Fail closed** on a source-listing failure — abort the whole sync rather than mistake unreadable documents for deletions. | Implemented | `ingestion/common/engine.py` (module docstring, `fail_closed_when_every_scope_is_stale`), `ingestion/gitlab_export/ports.py` (`GitLabSource.list_tree` contract), `ingestion/tests/test_sync.py` |
| FR-ING-05 | Publish **author-declared identifiers** (`jira-key`, `feature-flag`, `route`, `service-repo`) from document front-matter into the exact-lookup table, keyed `kind#value`, and index an identifier claimed by more than one document **for neither**. | Implemented | `ingestion/README.md` (front-matter contract), `ingestion/gitlab_export/manifest.py`, `ingestion/tests/test_manifest.py` |
| FR-ING-06 | Export selected Confluence spaces (pages → `confluence/`; attachments are not exported, D-71) with the same SHA-gating / tombstone / fail-closed discipline. | Partial | `ingestion/confluence_export/adapter.py` (`ConfluenceAdapter`), `ingestion/tests/test_confluence_sync.py`; closed by default (context `confluenceSpaces` empty ⇒ no Confluence exporter is built, `infra/ingestion-stack.ts`); the space list ships as the bundled file `allowed-spaces.json` (D-121); never exercised live (`docs/archive/15_production_readiness.md`) |
| FR-ING-08 | Emit a **typed metadata sidecar** per indexed document (`title`, `modified_at` epoch seconds, `deprecated`, source provenance) in the shape the Bedrock S3 connector requires. | Implemented | `ingestion/common/metadata.py`, `ingestion/tests/test_common.py`; live-proven (`docs/archive/15_production_readiness.md` "Freshness + rich citations 🟢", `docs/archive/STEP0_CONSOLE_GATE.md`) |
| FR-ING-09 | Trigger the Knowledge Base incremental sync (`StartIngestionJob`) **on every run**, so an asynchronously-failed ingestion job self-heals on the next run. With the sync workflow on, the workflow owns the trigger and the export reports `ingest_triggered: false`. | Implemented | `ingestion/common/engine.py` (`run_sync`), `ingestion/common/aws_adapters.py` (`kb_sync`), `ingestion/tests/test_sync.py` |
| FR-ING-10 | Run ingestion **twice daily** with Standard Step Functions machines as the single sync owner (export → `StartIngestionJob` → poll to terminal → alert on failure) whenever any exporter is configured. | Partial | Design 69 v5.3 (D-133): `infra/constructs/export-all-construct.ts` (ExportAll, its EventBridge Scheduler schedule), `infra/constructs/ingest-all-construct.ts` (IngestAll), `infra/constructs/sync-timing.ts` (`SYNC_SCHEDULE_HOURS_UTC = [3, 15]` — 03:00 and 15:00 UTC, 24 h timeouts, 60 s poll), `infra/ingestion-stack.ts`, `tests/fitness/stack-ownership.fitness.test.ts` ("ExportAll and IngestAll are the only sync owners when exporters are configured"); not deployed yet |
| FR-ING-11 | Index **only employee-readable, source-owner-approved** content; restricted content is made employee-readable upstream or excluded (ADR-0010). | Partial | `docs/adr/0010-index-only-employee-readable-corpus.md`, allowlists in `ingestion/*/config.py`; technical allowlist enforced, **source-owner attestations not recorded** (`docs/archive/15_production_readiness.md`) |

---

## 2. Chunking, embedding & indexing (`FR-IDX`)

| ID | The system shall… | Status | Grounded in |
|---|---|---|---|
| FR-IDX-01 | Delegate parsing, chunking and embedding to the Bedrock Knowledge Base with **fixed-size chunking (512 tokens, 20 % overlap)** and **Titan Text Embeddings V2** (1024 dimensions, float32). | Implemented | `infra/constructs/s3-vectors-kb-construct.ts` (`amazon.titan-embed-text-v2:0`, `FIXED_SIZE`, `maxTokens: 512`, `overlapPercentage: 20`), `tests/fitness/stack-ownership.fitness.test.ts` ("owns the S3 Vectors index with the pinned parameters") |
| FR-IDX-02 | Store vectors in an **S3 Vectors** index fronted by a classic `VECTOR` Knowledge Base, with **one single-prefix data source per indexed prefix** (`gitlab/`, `confluence/`). | Implemented | `infra/constructs/s3-vectors-kb-construct.ts`, `infra/config.ts` (`INDEXED_PREFIXES`), `tests/fitness/stack-ownership.fitness.test.ts` ("one single-prefix data source per indexed prefix") |
| FR-IDX-03 | Keep ingestion state (manifests) **outside** the indexed prefixes so they are never crawled. | Implemented | `infra/config.ts` (`INDEXED_PREFIXES` excludes `ingestion-state/`), `ingestion/README.md` |
| FR-IDX-04 | Index small child chunks and return larger parent chunks for generation context (hierarchical chunking). | Planned | `docs/14_rag_quality_roadmap.md` R4 ("effort M · re-sync required"); no implementing code |
| FR-IDX-05 | Combine keyword (BM25) and semantic retrieval (hybrid search with RRF). | Planned | `docs/14_rag_quality_roadmap.md` ("Genuinely blocked by S3 Vectors — would reverse ADR-0017"); explicitly deferred, no code |

---

## 3. Retrieval & routing (`FR-RET`)

| ID | The system shall… | Status | Grounded in |
|---|---|---|---|
| FR-RET-01 | Classify each query deterministically and attach any **identifiers** it contains (`jira-key`, `feature-flag`, `route`, `service-repo`). Every query takes the one `agentic` lane; the other declared tiers are unreachable (D-53). | Implemented | `src/modules/router/classifier.ts`, `src/modules/router/classifier.test.ts`, `contracts/query-response.contract.json` (`reachableLanes`), `tests/lane-reachability.test.ts` |
| FR-RET-02 | Run the **exact-identifier lookup** only when the classifier finds identifiers, and **hard-fail** (never silently skip the lookup) with `lookup/backend-unavailable` if that backend fails. | Implemented | `src/modules/router/router.ts` (`steps`), `src/modules/router/router.test.ts`, `src/adapters/dynamo/dynamo-exact-lookup.ts` |
| FR-RET-03 | Return an exact hit that the answer does not cite as a `related` link (`{ title, url }`), never as a citation. Removed: the exact lane, the exact-hit answer and the fail-soft supplement (D-53). | Removed (D-53); related links Implemented | `src/modules/router/router.ts` (`relatedLinks`), `src/modules/router/router.test.ts`, `contracts/query-response.contract.json` (`relatedLinkFields`) |
| FR-RET-04 | On the agentic tier, authorize the call through the cost guard **before** retrieval, then run `RetrieveAndGenerate` (default) or `Retrieve` and `Converse` (`generationPath=converse`, D-100). | Implemented | `src/modules/router/router.ts` (`steps`), `src/adapters/bedrock/s3-vectors-retrieval.ts`, `src/adapters/bedrock/converse-generation.ts` + their `.test.ts` |
| FR-RET-05 | Expose answer generation behind a single `AnswerGenerationPort` with **two selectable production adapters** (`S3VectorsRetrieval`, `ConverseGeneration`) chosen by `GENERATION_PATH`; both pass one seam suite (D-68, D-100). The managed-KB adapter and `RETRIEVAL_BACKEND` were removed (D-127). | Implemented | `src/modules/ports/answer-generation-port.ts`, `src/compose.ts`, `src/adapters/bedrock/answer-generation-seam.test.ts`, `tests/fitness/adapters.fitness.test.ts` ("AnswerGenerationPort is a real seam: 2 production adapters") |
| FR-RET-06 | Allow retrieval breadth (top-k) to be configured without a code change, defaulting to **12** results. | Implemented | `src/adapters/bedrock/s3-vectors-retrieval.ts` (`DEFAULT_NUMBER_OF_RESULTS = 12`), `infra/constructs/query-api-construct.ts` (`numberOfResults` → `NUMBER_OF_RESULTS`), `tests/fitness/stack-ownership.fitness.test.ts` |
| FR-RET-07 | Suppress documents flagged `deprecated: true` from retrieval by default, with an env toggle to disable the filter. | Implemented | `src/adapters/bedrock/s3-vectors-retrieval.ts` (`notEquals {key:'deprecated', value:true}`), `src/adapters/bedrock/s3-vectors-retrieval.test.ts`; live-proven per `docs/archive/15_production_readiness.md` |
| FR-RET-08 | Decompose compound questions into sub-queries natively (`QUERY_DECOMPOSITION`) when enabled. | Partial | `src/adapters/bedrock/s3-vectors-retrieval.ts` (`queryDecomposition`), `src/compose.ts`; **default OFF and unmeasured** (`docs/14_rag_quality_roadmap.md` R2, `docs/archive/PROJECT-PLAN.md`) |
| FR-RET-09 | Enrich identifier queries with live Jira issue status. | Removed (D-47) | The Jira live tier is deleted: no adapter, `LiveDataPort`, `liveDegraded` field or `JIRA_*` variable remains; `tests/no-live-tier.test.ts` keeps it out. The `jira-key` identifier kind stays, resolved through the exact index. |
| FR-RET-10 | Bound every agentic-runtime call with an explicit `maxAgentIteration` between 2 and 3 — never unbounded. | Removed (D-127) | The managed-KB engine, the only agentic caller, was removed with its bound (`agentic-config.ts`) and its fitness test. No path makes an agentic call. |
| FR-RET-11 | Rerank retrieved passages before generation. | Planned | `docs/14_rag_quality_roadmap.md` R3/gap #1, `docs/archive/PROJECT-PLAN.md` S7 — no Bedrock reranker in eu-west-1; accepted handicap (ADR-0015 amendment) |

---

## 4. Answering, grounding & the API contract (`FR-ANS`)

| ID | The system shall… | Status | Grounded in |
|---|---|---|---|
| FR-ANS-01 | Route **every** answer through the **single `AnswerPolicy.finalise`**, the only grounding check (D-49), so no path can ship ungrounded. | Implemented | `src/modules/answering/answer-policy.ts`, `src/modules/answering/answer-policy.test.ts`, `src/modules/router/router.ts` |
| FR-ANS-02 | Return a **graceful refusal** — `"I couldn't find a grounded answer in the docs."` as a 200 with `refused: true` — rather than a guess or a block page (invariant R1). | Implemented | `src/modules/answering/answer-policy.ts` (`REFUSAL_TEXT`), `src/modules/serving/handler.ts`, `scripts/smoke.mjs` |
| FR-ANS-03 | Enforce contextual grounding through a Bedrock Guardrail configured **BLOCK-only**, at a configurable threshold (default `0.7`). | Implemented | `infra/constructs/query-api-construct.ts` (`filtersConfig: [{type:'GROUNDING', threshold: 0.7, action:'BLOCK', enabled:true}]`), `tests/fitness/query-api.fitness.test.ts` ("synthesizes the Guardrail GROUNDING filter with Action BLOCK"), `src/adapters/bedrock/guardrails-grounding.ts` |
| FR-ANS-04 | Convert a **grounded non-answer** ("I couldn't find this in the docs") into a deterministic refusal via an answerability judge, failing **open** on judge outage. The judge runs on every grounded answer, because every answer is generated (D-53). | Implemented | `src/modules/answering/answer-policy.ts`, `src/adapters/bedrock/bedrock-answerability.ts` + `.test.ts`, `docs/adr/0008-…md` (2026-07-28 amendment, live-verified 3/3) |
| FR-ANS-05 | Return only citations that **resolve to a real retrieved passage**, de-duplicated by content, and refuse when no citation resolves (invariant C1). | Implemented | `src/modules/answering/answer-policy.ts` (`resolveCitations`), `src/modules/answering/answer-policy.test.ts`, `docs/04_domain_model.md` (C1) |
| FR-ANS-06 | Return a **response v2 envelope** on every `/query` response — `lane`, `latencyMs`, `traceId`, plus `degraded` (always `false`, D-53), `contextUsagePercent` and `index: { updatedAt, stale, partial }` (D-75) on answers. | Implemented | `src/modules/serving/handler.ts`, `src/modules/serving/handler.test.ts`, `scripts/smoke.mjs` (asserts the envelope) |
| FR-ANS-07 | Map typed domain errors exhaustively to HTTP-style statuses (429 cost, 400 lookup/validation, 502 backend, 504 timeout) and **never throw across a module boundary**. | Implemented | `src/modules/serving/handler.ts` (`statusForError` + `assertNever`), `src/core/result/result.ts`, `tests/fitness/no-aws-in-core.fitness.test.ts` |
| FR-ANS-08 | Validate and bound request input at the edge — non-empty `text` ≤ 4000 chars (the grounding check sees at most the first 1 000; D-32), a required client-supplied idempotency key ≤ 256 chars, JSON-object body. | Implemented | `src/adapters/serving/lambda-handler.ts`, `src/adapters/serving/lambda-handler.test.ts` |
| FR-ANS-09 | Answer **multi-turn follow-ups** using earlier turns as context. | Partial | Built (D-120, D-122): a follow-up sends `x-rag-session-id` and `RetrieveAndGenerate` continues the Bedrock session; in mode `secret-header` the session is sealed for 1 signed-in user. `src/adapters/serving/lambda-handler.ts` (`SESSION_HEADER`), `src/modules/serving/session-binding.ts`, `src/adapters/bedrock/s3-vectors-retrieval.ts`, `frontend/packages/rag-chat-core/src/conversation.ts`; tests `src/modules/router/router.test.ts` (blocks for D-120 and D-122), `frontend/packages/rag-chat-ui/test/useRagConversation.test.tsx`. Not yet proven live (deploy 11). The Converse path keeps no session. |
| FR-ANS-10 | Stream generated answers to the client. | Planned | `docs/archive/16_aws_architecture_review.md` gap #8 — precluded by the API Gateway REST requirement (ADR-0009, ADR-0019); no code |
| FR-ANS-11 | Answer from a stale, never-synced or unreadable index and say so: every answer and Refusal carries `index: { updatedAt, stale, partial }`; only the operator pause blocks (503 `freshness/paused`). `stale` is true when `updatedAt` is `null` or older than `indexWarnAfterHours` (default 48). The 28-hour refusal is removed (D-75). | Implemented (backend); UI rendering is ticket 10 | `src/modules/router/router.ts`, `contracts/query-response.contract.json` (`indexFields`), `tests/fitness/query-response-contract.fitness.test.ts`, D-75 |

---

## 5. Evaluation & feedback (`FR-EVAL`)

| ID | The system shall… | Status | Grounded in |
|---|---|---|---|
| FR-EVAL-01 | Maintain a **categorized golden set** (factual / exact-identifier / multi-hop / refusal) of real questions with expected sources. | Partial | `eval/golden_set.json` — **9-case starter** over `sample-corpus/`; target is ~100–150 owner-curated real cases (`eval/README.md`, `docs/archive/PROJECT-PLAN.md` E1) |
| FR-EVAL-02 | Score **retrieval accuracy** deterministically: does the expected source document appear among the cited sources? | Implemented through `/query` only: D-83 deleted the direct-`Retrieve` runner and its retrieval-parameters contract. The `deprecated != true` filter is pinned in `knowledge-base-retrieval.test.ts` | `eval/scoring.py` (`citation_hit`), `eval/live-runner.mjs`, `eval/tests/test_scoring.py` |
| FR-EVAL-03 | Score **refusal correctness** — an out-of-corpus query must refuse rather than answer — and report an un-exercised refusal case as a failure rather than silently passing. | Implemented | `eval/scoring.py` (`score_case`, `Observation.refused is None` ⇒ fail), `eval/score.py` |
| FR-EVAL-04 | Aggregate per-category accuracy against configurable **bars** and exit non-zero when any barred category falls below its bar (the CI regression gate). | Implemented | `eval/scoring.py` (`aggregate`), `eval/bars.json`, `eval/score.py` (`return 0 if report['passed'] else 1`) |
| FR-EVAL-05 | Run the golden set **end to end against a deployed `/query`** (router + generation + grounding + AnswerPolicy), scoring citation source, refusal and keyword hooks. | Implemented | `eval/run_live_eval.mjs`, `package.json` (`eval:live`) |
| FR-EVAL-06 | Judge **answer quality** (faithfulness, answer relevancy, context precision/recall) with an LLM judge. | Planned | `eval/README.md` ("deferred to the judge layer"), `docs/14_rag_quality_roadmap.md` R5, `docs/archive/PROJECT-PLAN.md` E3 (prefer managed Bedrock RAG Evaluation) |
| FR-EVAL-07 | Run the eval gate as a **blocking CI job** on every change. | Planned | `.gitlab-ci.yml` is validate-only (`pnpm run check`) and GitHub runs no CI (`README.md` "there is no active CI here yet"); `docs/archive/PROJECT-PLAN.md` E4 |
| FR-EVAL-08 | Capture per-answer **user feedback** (`POST /feedback` with `traceId`, `up`/`down`, optional comment) into a durable store for eval harvesting, never affecting the answer path. | Implemented | `src/modules/serving/feedback-handler.ts` + `.test.ts`, `src/adapters/dynamo/dynamo-feedback.ts`, `infra/retrieval-stack.ts` (`FeedbackTable`), `infra/constructs/query-api-construct.ts` |
| FR-EVAL-09 | Provide a **deploy smoke test** asserting the live contract: console serves, grounded question → cited un-refused answer with the v2 envelope, out-of-corpus → honest refusal, missing idempotency key → rejected. | Implemented | `scripts/smoke.mjs`, `package.json` (`smoke`) |
| FR-EVAL-10 | **Answer quality.** A change ships only if every barred golden-set category meets its bar in `eval/bars.json`: `factual` 0.8, `exact-identifier` 0.9, `multi-hop` 0.6, `refusal` 1.0 (the CI regression gate, FR-EVAL-04), and the live eval pass-rate meets `EVAL_BAR` (default 0.8, FR-EVAL-05). The bars are **placeholders**: they must be calibrated against the owner-curated golden set (FR-EVAL-01) before they gate launch. Faithfulness and relevancy scoring stay Planned (FR-EVAL-06). | Partial; **open, owner: the project owner** (golden set and bar calibration) | `eval/bars.json`, `eval/scoring.py` (`aggregate`), `eval/run_live_eval.mjs`, ADR-0002 |

---

## 6. Frontend & UX (`FR-UX`)

| ID | The system shall… | Status | Grounded in |
|---|---|---|---|
| FR-UX-01 | Serve a **query console** at `GET /` from a data-free Lambda on the same API, so it shares the API's one URL (ADR-0019). Dev only: the production template has no `GET /` and no `UiFn` (ticket 20). | Implemented | `infra/constructs/query-api-construct.ts` (`UiFn`), `infra/ui/handler.mjs`, `tests/fitness/query-api.fitness.test.ts` ("serves the console on GET / from a data-free UI Lambda"), `tests/query-console.test.ts` |
| FR-UX-02 | Provide a **framework-agnostic client** for `/query` and `/feedback` that never throws, returning a discriminated result instead. | Implemented | `frontend/packages/rag-chat-core/src/client.ts`, `frontend/packages/rag-chat-core/test/client.test.ts` |
| FR-UX-03 | Keep a **standalone chat app** (Vite SPA) as a local dev harness that asks questions and renders grounded answers with citations. Not hosted: the CloudFront stack was removed (ticket 20, D-51). | Implemented | `frontend/apps/standalone/` |
| FR-UX-04 | Ship the same experience as a **Backstage plugin** for embedding in the internal developer portal. | Partial | `frontend/packages/backstage-plugin-rag/`; "**Remaining:** verify the Backstage plugin in a real Backstage host" (`docs/archive/plans/features-today.md`) |
| FR-UX-05 | Render each citation with its **number and its title as a link** to the source. The card shows no snippet and no freshness date, and the answer has no footer chips (D-119); `modifiedAt` and `snippet` stay in the wire type. | Implemented | `frontend/packages/rag-chat-ui/src/CitationCard.tsx`, `frontend/packages/rag-chat-core/src/answer-view.ts` (`toCitationView`), `frontend/packages/rag-chat-core/test/answer-view.test.ts`, `frontend/packages/rag-chat-ui/test/RagChat.test.tsx` |
| FR-UX-06 | Let a user **report a problem** with an answer (👍/👎 plus a comment) from the UI. | Implemented | `frontend/packages/rag-chat-ui/src/FeedbackControl.tsx`, `frontend/packages/rag-chat-ui/test/RagChat.test.tsx`, browser-verified per `docs/archive/plans/features-today.md` |
| FR-UX-07 | Replace the static console with a React/shadcn query console. | Planned | `docs/archive/plans/shadcn-query-console-plan.md` ("proposal"), `docs/archive/PROJECT-PLAN.md` S3 |

> **Working-tree note (not a requirement):** at the time of writing, 30 tracked frontend source
> files are present in git (`HEAD`) but **missing from the working tree** (`git status` shows them
> as deleted). Frontend statuses above were verified against the committed content via
> `git show HEAD:<path>`.

---

## 7. Cost control, access & operations (`FR-OPS`)

| ID | The system shall… | Status | Grounded in |
|---|---|---|---|
| FR-OPS-01 | Enforce an **org-wide daily query-count cap** as one atomic DynamoDB transaction (kill-switch check + counter increment), with no per-team logic. | Implemented in code; live transaction proof pending | `src/adapters/dynamo/dynamo-cost-guard.ts`, `src/adapters/dynamo/dynamo-cost-guard.test.ts`, ADR-0005/0007 |
| FR-OPS-02 | Provide a **kill-switch** that blocks all cost-incurring query paths immediately when engaged, returning `429`. | Implemented | `src/adapters/dynamo/dynamo-cost-guard.ts`, `docs/RUNBOOK.md` §"Emergency stop"; live-proven (`docs/archive/15_production_readiness.md` "Kill-switch 429 proven live") |
| FR-OPS-03 | Count every fresh guarded retrieval/generation execution, including a repeated client request key; retain that key only as audit correlation. | Implemented in code; live transaction proof pending | `src/modules/serving/handler.test.ts`, `src/modules/router/router.test.ts`, ADR-0007 amendment |
| FR-OPS-04 | Trip the kill-switch automatically when the **monthly AWS Budgets** threshold is breached (Budgets → SNS → circuit-breaker Lambda). The daily budget only alerts OpsAlerts (D-84). | Implemented | `infra/constructs/cost-control-construct.ts`, `tests/circuit-breaker.test.ts`, `tests/fitness/cost-controls.fitness.test.ts` (D-84 monthly budget and alert-only daily budget) |
| FR-OPS-05 | **Audit every `/query` request** — including ones rejected at the edge — with timestamp, source IP, query text, tier, outcome, status, error kind, `traceId`, `latencyMs`, `retrievalTrace` (D-76) and cited URIs, to an immutable log group. Answered requests fail closed on the audit write; rejected requests log best effort (ADR-0019). | Implemented | `src/modules/serving/handler.ts`, `src/adapters/serving/lambda-handler.ts`, `src/adapters/cloudwatch/cloudwatch-audit-log.ts` + tests; ADR-0009 |
| FR-OPS-06 | Keep `/query` and `/feedback` on a **public REST API with no resource policy** (the IP allowlist was removed, ADR-0019), with throttling, reserved concurrency and the daily cap as the only bounds. | Implemented | `infra/constructs/query-api-construct.ts`, `tests/fitness/query-api.fitness.test.ts` |
| FR-OPS-07 | Raise **operational alarms** to a shared SNS topic for API 5xx, query-Lambda errors/throttles/p95 duration, ingestion DLQs, sync failures, KB per-document ingestion failures, and circuit-breaker errors. | Implemented | `infra/constructs/ops-alarm.ts`, `infra/constructs/query-api-construct.ts`, `infra/constructs/python-export-lambda.ts`, `infra/constructs/s3-vectors-kb-construct.ts`, `tests/fitness/observability.fitness.test.ts` (the synthesized stack declares **no subscriptions** on the topic, so nothing in this repo routes these alarms to a human — `infra/ingestion-stack.ts`, `docs/archive/15_production_readiness.md`; live subscriber state was not queried) |
| FR-OPS-08 | Let an operator **force a corpus re-ingest** and **roll back** a deployment via documented procedures. | Implemented | `docs/RUNBOOK.md` §"Re-ingest / refresh the corpus", §"Rollback" |
| FR-OPS-09 | Deploy production **only through CI** behind a manual-approval gate showing `cdk diff`; laptops deploy dev only. | Planned | `AGENTS.md` (Deploying), `docs/manual-cdk-deployment.md`, `.gitlab-ci.yml` (validate-only; prod deploy stage commented out — `docs/archive/15_production_readiness.md` "CI/CD 🔴") |

---

## 8. Acceptance criteria (top requirements)

The 16 requirements whose failure would most directly break the product charter
("high-accuracy, grounded, cited answers, safely and affordably").

### FR-ING-02 — SHA-gated idempotent writes
- Given a document whose bytes are unchanged since the last run, the sync reports it as `unchanged` and issues **no** S3 `PutObject` for body or sidecar.
- Given a cosmetic-only change (CRLF, trailing whitespace, front-matter-only edit), the body object is **not** rewritten.
- Given a genuine content change, exactly one body write and one sidecar write occur, and the manifest records the new content SHA.
- *Verified by:* `ingestion/tests/test_manifest.py`, `ingestion/tests/test_sync.py`.

### FR-ING-03 — Tombstones
- Given a document present in the previous manifest and absent from the current listing, its S3 object, its sidecar and all exact-index rows it owned are deleted.
- Given a document that exists but failed to fetch this run, it is **preserved**, not tombstoned.
- No delete touches an identifier key another live document still owns.
- *Verified by:* `ingestion/tests/test_sync.py`, `ingestion/tests/test_confluence_sync.py`.

### FR-IDX-01 — Pinned chunking & embedding parameters
- The synthesized KB declares `amazon.titan-embed-text-v2:0`, dimension 1024, float32.
- The data source declares `FIXED_SIZE` chunking with `maxTokens: 512`, `overlapPercentage: 20`.
- A change to these parameters is caught by the fitness test rather than silently drifting.
- *Verified by:* `tests/fitness/stack-ownership.fitness.test.ts`.

### FR-RET-01 — Deterministic classification
- A query containing `PROJ-1234`, `*_flag`, `/api/route`, or `group/repo` carries the matched identifiers.
- Every query classifies as `agentic` with `mode: 'answer'` (D-53).
- Classification never calls AWS.
- *Verified by:* `src/modules/router/classifier.test.ts`.

### FR-RET-02 / FR-RET-03 — Exact lookup fails loud; hits become related links
- An `ExactLookupPort` failure returns the typed error to the caller; no answer is produced in its place.
- An exact hit the answer does not cite appears in `related` as `{ title, url }`, never as a citation.
- *Verified by:* `src/modules/router/router.test.ts`.

### FR-RET-05 — Retrieval is a real seam
- Both `S3VectorsRetrieval` and `ConverseGeneration` implement `AnswerGenerationPort` and are selected by `GENERATION_PATH`; an unknown value throws at cold start.
- No module outside `src/adapters/**` imports an AWS SDK package.
- *Verified by:* `tests/fitness/adapters.fitness.test.ts`, `tests/fitness/no-aws-in-core.fitness.test.ts`, `src/compose.test.ts`.

### FR-RET-07 — Deprecation suppression
- Both `Retrieve` and `RetrieveAndGenerate` send `filter: { notEquals: { key: 'deprecated', value: true } }` unless `SUPPRESS_DEPRECATED=false`.
- Every indexed document carries a `deprecated` attribute, so the `notEquals` filter cannot drop live documents for a missing key.
- *Verified by:* `src/adapters/bedrock/s3-vectors-retrieval.test.ts`, `ingestion/common/metadata.py` + `ingestion/tests/test_common.py`.

### FR-ANS-01 / FR-ANS-02 — One grounding gate, graceful refusal
- Every answer passes through `AnswerPolicy.finalise(query, answerText, evidence)` before leaving the Router.
- Empty answer text, zero passages, or zero resolvable citations produce the canonical refusal **before** any Guardrails call.
- A refusal is HTTP 200 with `refused: true` and an empty `citations` array — never a 4xx/5xx and never a block page.
- *Verified by:* `src/modules/answering/answer-policy.test.ts`, `src/modules/serving/handler.test.ts`, `scripts/smoke.mjs`.

### FR-ANS-03 — Grounding enforced BLOCK-only
- The synthesized Guardrail carries a `GROUNDING` filter with `action: 'BLOCK'` and `enabled: true` (never detect-only).
- `GroundingPort.check` is called with **all three** inputs — query, answer, evidence — because contextual grounding rejects a call omitting the query (live finding, ADR-0008, 2026-06-23).
- The runtime adapter fails closed on a detected GROUNDING block even if the guardrail config drifts.
- *Verified by:* `tests/fitness/query-api.fitness.test.ts`, `src/adapters/bedrock/guardrails-grounding.test.ts`.

### FR-ANS-04 — Deterministic refusal (answerability judge)
- After grounding passes, a model-generated answer is classified ANSWERED / NO_ANSWER; only an explicit NO_ANSWER refuses.
- A judge backend failure **fails open** — the already-grounded answer ships.
- The judge runs on every grounded answer when it is wired: every answer is generated since D-53 (D-68).
- The out-of-corpus revenue case refuses on repeated runs (measured 3/3; `eval:live` refusal 2/2 across runs).
- *Verified by:* `src/adapters/bedrock/bedrock-answerability.test.ts`, `src/modules/answering/answer-policy.test.ts`, ADR-0008 amendment, `docs/archive/PROJECT-PLAN.md` Epic E.

### FR-ANS-05 — Citation integrity (C1)
- A citation whose `passageRef` does not resolve to a passage is dropped and never returned.
- Content-identical sources (same `sourceUri` + `title` + `text`) appear at most once.
- If no citation resolves, the answer refuses rather than shipping uncited.
- *Verified by:* `src/modules/answering/answer-policy.test.ts`.

### FR-ANS-06 — Response v2 envelope
- Every response — answer **and** error — carries `lane`, `latencyMs`, `traceId`.
- Answers additionally carry `refused`, `degraded` (always `false`), `index` and `contextUsagePercent` (cited ÷ retrieved passages, 0 when nothing was retrieved or cited).
- `traceId` is the API Gateway request id when present, otherwise a minted UUID, and it matches the `traceId` on the audit record.
- *Verified by:* `src/modules/serving/handler.test.ts`, `scripts/smoke.mjs`.

### FR-EVAL-04 — Category bars gate
- Per-category accuracy is compared against `eval/bars.json`; a category with no bar is **reported but does not gate**.
- Any barred category below its bar sets the overall result to failed and the runner exits non-zero.
- A refusal case that could not be exercised counts as failed, not skipped.
- *Verified by:* `eval/tests/test_scoring.py`, `eval/tests/test_score_cli.py`.

### FR-EVAL-05 — Live end-to-end eval
- Each case posts to the deployed `/query` with a unique idempotency key.
- A non-refusal case passes only when it is not refused, the expected source is cited, **and** the expected keyword appears in the answer.
- Overall pass-rate below `EVAL_BAR` (default `0.8`) exits non-zero.
- *Verified by:* `eval/run_live_eval.mjs`.

### FR-OPS-01 / FR-OPS-03 — Org-wide cap and paid attempts
- Authorization is a single `TransactWriteItems` with two items in order: kill-switch `ConditionCheck`, then counter `Update` (`count < cap`).
- A cancellation on item 1 returns `blocked/kill-switch`; on item 2 returns `blocked/cap`.
- A non-positive cap blocks before any write. A non-transaction/ambiguous admission failure returns typed unavailable and never starts retrieval.
- Every fresh application execution consumes a count, even where its client request key repeats; that key is written to audit records only.
- *Verified by:* `src/adapters/dynamo/dynamo-cost-guard.test.ts`.

### FR-OPS-05 — Audit completeness
- An answered/refused/errored query writes an audit record; an audit-write failure on that path **fails the request closed** (returns the audit error).
- A request rejected at the edge (bad JSON, missing text, oversize text, missing idempotency key) writes a best-effort `rejected` record and never turns a 400 into a 500.
- *Verified by:* `src/modules/serving/handler.test.ts`, `src/adapters/serving/lambda-handler.test.ts`.

### FR-OPS-06 — Public API, no IP allowlist
- The REST API has no resource policy. Backstage is the intended route, not an enforced boundary.
- Anyone with the URL can read the approved corpus (a confidentiality risk, ADR-0019).
- Answered requests audit fail-closed; rejected requests are logged best effort.
- *Verified by:* `tests/fitness/query-api.fitness.test.ts`.

---

## 9. Status summary

| Area | Implemented | Partial | Planned | Removed | Unverified | Total |
|---|---:|---:|---:|---:|---:|---:|
| Ingestion (`FR-ING`) | 6 | 5 | 0 | 0 | 0 | 11 |
| Indexing (`FR-IDX`) | 3 | 0 | 2 | 0 | 0 | 5 |
| Retrieval (`FR-RET`) | 7 | 1 | 1 | 2 | 0 | 11 |
| Answering (`FR-ANS`) | 9 | 0 | 2 | 0 | 0 | 11 |
| Evaluation (`FR-EVAL`) | 6 | 2 | 2 | 0 | 0 | 10 |
| Frontend (`FR-UX`) | 5 | 1 | 1 | 0 | 0 | 7 |
| Cost/Access/Ops (`FR-OPS`) | 8 | 0 | 1 | 0 | 0 | 9 |
| **Total** | **44** | **9** | **9** | **2** | **0** | **64** |

---|---:|---:|---:|---:|---:|
| Ingestion (`FR-ING`) | 6 | 5 | 0 | 0 | 11 |
| Indexing (`FR-IDX`) | 3 | 0 | 2 | 0 | 5 |
| Retrieval (`FR-RET`) | 8 | 2 | 1 | 0 | 11 |
| Answering (`FR-ANS`) | 8 | 0 | 2 | 0 | 10 |
| Evaluation (`FR-EVAL`) | 6 | 1 | 2 | 0 | 9 |
| Frontend (`FR-UX`) | 5 | 1 | 1 | 0 | 7 |
| Cost/Access/Ops (`FR-OPS`) | 8 | 0 | 1 | 0 | 9 |
| **Total** | **44** | **9** | **9** | **0** | **62** |

---

## 10. Where requirements are undefined or contradict the code

1. **Answer quality is defined only by placeholder bars (FR-EVAL-10).** `eval/` scores retrieval hit and a binary refusal flag; faithfulness / relevancy / context-recall are hooks (`expectAnswerContains`) with no scorer (`eval/README.md`, `eval/scoring.py`). The bars in `eval/bars.json` are placeholders until the owner calibrates them against the real golden set. Open.
2. **The golden set does not cover the real corpus.** 9 starter cases over `sample-corpus/` versus a stated target of ~100–150 owner-curated cases (`eval/golden_set.json`, `docs/archive/PROJECT-PLAN.md` E1). Every quality claim in the docs rests on those 9 cases.
3. **Capabilities that are switched off by default.** Confluence export and the Step Functions sync workflow are built but inert until `confluenceSpaces` / `gitlabProjects` are set (`infra/ingestion-stack.ts`). The Jira live tier no longer exists (D-47).
4. **"Multimodal RAG" is text-only.** Attachment capture and BDA extraction were deleted (D-71).
5. **No requirement covers per-user identity, per-document authorization, or PII handling of stored data.** ADR-0009/0010 deliberately defer identity and ACLs. *(Corrected 2026-11-19: conversation memory is now FR-ANS-09, built by D-120 and D-122. The input-output guardrail masks 9 types of personal data in answers, not names (D-99, D-118). No requirement yet covers PII in the corpus, in query text (which is written verbatim to the audit log), or in feedback comments.)*
