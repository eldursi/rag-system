# Functional requirements

What the RAG system is required to **do**, grouped by capability area. Every requirement has 4 parts. They are a
stable ID, a one-line "The system shall…" statement, an **Implementation status** and the source files that ground the requirement.
The status comes from the code and tests, not from the docs' aspirations.

Use sections 1 to 4 for the path from a source to an answer. Sections 5 to 7 cover evaluation, the
user interface and operations. Section 8 gives acceptance criteria; section 9 lists unresolved gaps.

**Status vocabulary**

| Status | Meaning |
|---|---|
| `Implemented` | Code exists **and** is exercised by unit/architecture tests and/or recorded live evidence. |
| `Partial` | Code exists but a material part is missing, disabled by default, or never exercised against a real source. |
| `Planned` | Documented intent only (plan/roadmap/ADR); no implementing code found. |
| `Unverified` | Code exists but no test or live evidence was found for it in this repo. |
| `Not built (owner decision)` | Left out on purpose; the row names the decision. A change needs a new decision. |
| `Retired` | No longer applies; the row names the decision that retired it. |

A status has no qualifier. A limit or a missing proof goes in the last column.

**Scope note.**

- **Engine:** the system deploys **one** engine, the ADR-0017 S3 Vectors engine (`RagIngestionStack` +
  `RagRetrievalStack`, deployed and live-verified in dev).
- **Sources of this page:** `AGENTS.md`, `README.md`, `docs/decision-log.md`.
- **Code wins:** where a document and the code differ, this page follows the code and the decision log.
- **Stable IDs:** a gap in the numbering is a requirement that no longer applies.
- **One home:** this page and [non-functional requirements](non-functional-requirements.md) are the only
  requirement lists. Older records cite short IDs (FR-1 to FR-23). The map to these rows is in the git
  history of the old `docs/requirements.md`.
- **How we know:** the last column ends with the evidence, where a row has it: the test files, and a link to
  the dated live record ([live 11-18](../archive/live-proof-2026-11-18.md),
  [live 11-26](../archive/live-proof-2026-11-26.md)). The live record has the details.

---

## 1. Ingestion & source sync (`FR-ING`)

| ID | The system shall… | Status | Grounded in |
|---|---|---|---|
| FR-ING-01 | Export Markdown documents from an **explicit allowlist** of GitLab projects into the Corpus bucket, never discovering projects on its own. | Partial | `ingestion/gitlab_export/config.py` (the bundled `allowed-projects.json` is required, empty = hard error), `ingestion/gitlab_export/adapter.py` (`GitLabAdapter`); never run against the company GitLab<br>**How we know:** `ingestion/tests/test_allowlist.py`, `tests/export-allowlist-synth.test.ts`; seed corpus, 11 of 11 documents, [live 11-18](../archive/live-proof-2026-11-18.md). |
| FR-ING-02 | Write a document object to S3 **only when its content actually changed** (content-SHA gated, idempotent), so unchanged documents are never re-embedded (invariant I1). | Implemented | `ingestion/common/engine.py` (`plan_checkpoint`, `export_scope`), `ingestion/tests/test_plan_sync.py`, `docs/04_domain_model.md` (I1) |
| FR-ING-03 | Put a **removal marker** on a document that disappeared from the source (delete its S3 object, metadata file and exact-index rows) so a removed document is never cited (invariant F1). | Implemented | `ingestion/common/engine.py` (`export_scope`), `docs/04_domain_model.md` (F1)<br>**How we know:** `ingestion/tests/test_engine.py`, `ingestion/tests/test_change_only_sync.py`. |
| FR-ING-04 | Never mistake unreadable documents for deletions. A project or space that cannot be listed is marked stale and keeps its documents; the run completes with `partial: true`. The export stops with an error only when every scope is stale. | Implemented | `ingestion/common/engine.py` (module docstring, `fail_closed_when_every_scope_is_stale`), `ingestion/gitlab_export/ports.py` (`GitLabSource.list_tree` contract)<br>**How we know:** `ingestion/tests/test_project_isolation.py`, `ingestion/tests/test_sync.py`. |
| FR-ING-05 | Publish **author-declared identifiers** (`jira-key`, `feature-flag`, `route`, `service-repo`) from document front-matter into the exact-lookup table, keyed `kind#value`, and index an identifier claimed by more than one document **for neither**. | Implemented | `ingestion/README.md` (front-matter contract), `ingestion/common/engine.py` (`plan_checkpoint`), `ingestion/tests/test_plan_sync.py` `test_duplicate_identifier_across_docs_is_dropped_not_indexed` |
| FR-ING-06 | Export selected Confluence spaces (pages as rendered HTML → `confluence/`) with the same rules: the SHA gate, removal markers, and an error when every scope is stale. | Partial | `ingestion/confluence_export/adapter.py` (`ConfluenceAdapter`); closed by default: with context `confluenceSpaces` empty the Confluence exporter, data source and alarms are built but stay idle, and no sync branch runs it (`infra/ingestion-stack.ts`); the space list ships as the bundled file `allowed-spaces.json`; never run against real Confluence pages<br>**How we know:** `ingestion/tests/test_change_only_sync.py`, `ingestion/tests/test_confluence_content.py`. |
| FR-ING-08 | Emit a **typed metadata file** per indexed document (`title`, `modified_at` epoch seconds, `deprecated`, source provenance) in the shape the Bedrock S3 connector requires. | Implemented | `ingestion/common/metadata.py`, `ingestion/tests/test_common.py`; live-proven in dev |
| FR-ING-09 | IngestSource starts the Knowledge Base Ingestion job (`StartIngestionJob`) for **every ingestion request**, so an asynchronously-failed ingestion job self-heals on the next run. The exporters start no job. Only 1 ingestion job runs across the Knowledge Base at a time. | Implemented | `infra/constructs/ingest-source-construct.ts`, `tests/ingest-source-construct.test.ts` |
| FR-ING-10 | Run ingestion **twice daily** with 2 Standard Step Functions machines, ExportSource (1 execution per source) then IngestSource, as the only sync owners (export → `StartIngestionJob` → poll to terminal → alert on failure) whenever any exporter is configured. | Partial | Design 69 v5.3 (D-133): `infra/constructs/export-source-construct.ts` (ExportSource, 1 EventBridge Scheduler schedule per source, off until `syncSchedulesEnabled` is `true`), `infra/constructs/ingest-source-construct.ts` (IngestSource), `infra/constructs/sync-timing.ts` (`SYNC_SCHEDULE_HOURS_UTC = [3, 12]`, 24 h timeouts, 60 s poll)<br>**How we know:** `tests/architecture/sync-cadence.architecture.test.ts`, `tests/architecture/stack-ownership.architecture.test.ts`; the old ExportAll machine on a 401 token (before ADR-0022), [live 11-26](../archive/live-proof-2026-11-26.md). IngestSource has not run on a real token. |
| FR-ING-11 | Index **only employee-readable, Content-owner-approved** content; restricted content is made employee-readable upstream or excluded (ADR-0010). | Partial | `docs/adr/0010-index-only-employee-readable-corpus.md`, allowlists in `ingestion/*/config.py`; technical allowlist enforced, Content owner approvals are recorded per deploy (`DEPLOYER.md` section 2, step 5, D-233); **none recorded yet** |
| FR-ING-12 | Stop citing **withdrawn content**: a page labelled deprecated without an edit, a confirmed deletion, and an old version whose newer version could not be read. | Implemented | `ingestion/common/engine.py` (module docstring), `ingestion/confluence_export/adapter.py` (`ConfluenceAdapter.list_scope_resumable`), `src/implementations/s3vectors/hybrid-retrieval.ts` (the `deprecated` filter, FR-RET-07), `docs/RUNBOOK.md` ("Withdrawn content")<br>**How we know:** `ingestion/tests/test_withdrawn_content.py`; [live 11-26](../archive/live-proof-2026-11-26.md). |
| FR-ING-13 | **Hold back** a document that cannot be used (a held-back document), and raise an alarm. Examples: not UTF-8, over 1 MB, or a metadata file over the metadata cap (the exporter holds a document back at 921 bytes and 30 keys, D-25). The rest of the sync continues. | Implemented | `ingestion/common/engine.py` (`MAX_DOCUMENT_BYTES`, `check_document`, `HELD_BACK_LOG_EVENT`), `ingestion/common/metadata.py` (`check_budget`), `infra/constructs/python-export-lambda.ts` (`addLogEventAlarms`)<br>**How we know:** `ingestion/tests/test_error_policy.py`, `tests/architecture/sync-alarms.architecture.test.ts`. |
| FR-ING-14 | Split a sync that is too large for 1 exporter call into **scopes**. ExportSource runs 1 Standard child execution per scope, and the exporter works in rounds. Each scope saves 1 checkpoint (`ingestion-state/<source>/scopes/<scope>.json`) every 200 documents and resumes from it after a call stops (D-256 to D-262, ADR-0022). | Implemented | `infra/constructs/scope-export-steps.ts`, `ingestion/common/scope_worker.py` (`export_one_scope`), `ingestion/common/engine.py` (`CHECKPOINT_EVERY_DOCUMENTS = 200`, `export_scope`)<br>**How we know:** `ingestion/tests/test_scope_worker.py`, `ingestion/tests/test_checkpoint.py`. |

---

## 2. Chunking, embedding & indexing (`FR-IDX`)

| ID | The system shall… | Status | Grounded in |
|---|---|---|---|
| FR-IDX-01 | Delegate parsing, chunking and embedding to the Bedrock Knowledge Base with **semantic chunking (512 tokens, buffer 1, breakpoint percentile 95; ADR-0021)** and the embedding model from context `embeddingModelArn` (default **Titan Text Embeddings V2**, 1024 dimensions, float32). | Implemented | `infra/constructs/s3-vectors-kb-construct.ts` (`SEMANTIC`, `maxTokens: 512`, `bufferSize: 1`, `breakpointPercentileThreshold: 95`), `tests/architecture/stack-ownership.architecture.test.ts` ("owns the S3 Vectors index with the pinned parameters") |
| FR-IDX-02 | Store vectors in an **S3 Vectors** index fronted by a classic `VECTOR` Knowledge Base, with **one single-prefix data source per indexed prefix** (`gitlab/`, `confluence/`). | Implemented | `infra/constructs/s3-vectors-kb-construct.ts`, `infra/config.ts` (`INDEXED_PREFIXES`), `tests/architecture/stack-ownership.architecture.test.ts` ("one single-prefix data source per indexed prefix") |
| FR-IDX-03 | Keep the sync state (`ingestion-state/<source>/scopes/<scope>.json` and `ingestion-state/<source>/listings/<scope>.json`) **outside** the indexed prefixes so they are never crawled. | Implemented | `infra/config.ts` (`INDEXED_PREFIXES` excludes `ingestion-state/`), `ingestion/README.md` |
| FR-IDX-05 | Combine keyword (BM25) and semantic retrieval (hybrid search with RRF). | Implemented | `src/implementations/s3vectors/hybrid-retrieval.ts` (`hybridRetriever`: 1 `QueryVectors` with a vector and a keyword part), `infra/constructs/s3-vectors-kb-construct.ts` (`TextSearchConfig` on `AMAZON_BEDROCK_TEXT`); D-180, ADR-0017 amendment<br>**How we know:** `hybrid-retrieval.test.ts`, `tests/hybrid-search-index.test.ts`; [live 11-26](../archive/live-proof-2026-11-26.md); the A/B result is in [alternatives and cost](alternatives-and-cost.md#accuracy-evidence). |

---

## 3. Retrieval & routing (`FR-RET`)

| ID | The system shall… | Status | Grounded in |
|---|---|---|---|
| FR-RET-01 | Find the **identifiers** in each Question deterministically (`jira-key`, `feature-flag`, `route`, `service-repo`). Every Question takes the same steps. | Implemented | `src/modules/router/classifier.ts`, `src/modules/router/classifier.test.ts` |
| FR-RET-02 | Run the **exact-identifier lookup** only when the classifier finds identifiers. A lookup fault does not stop the answer: it ships without `related` links, and the audit record keeps the fault in `lookupFault`. | Implemented | `src/modules/router/router.ts` (`steps`), `src/modules/router/router.test.ts`, `src/implementations/dynamo/dynamo-exact-lookup.ts` |
| FR-RET-03 | Return an exact hit that the answer does not cite as a `related` link (`{ title, url }`), never as a citation. | Implemented | `src/modules/router/router.ts` (`relatedLinks`), `contracts/query-response.contract.json` (`relatedLinkFields`)<br>**How we know:** `src/modules/router/router.test.ts`; [live 11-18](../archive/live-proof-2026-11-18.md). |
| FR-RET-04 | Authorize the call through the cost guard **before** retrieval, then run retrieval and `Converse`. 1 question uses 1 cap unit, whatever the number of calls. | Implemented | `src/modules/router/router.ts` (`steps`), `src/implementations/bedrock/converse-generation.ts` + its `.test.ts`, `src/modules/router/router.test.ts` |
| FR-RET-05 | Expose answer generation behind a single `AnswerGeneration` with 1 production implementation (`ConverseGeneration`) and a fake; both pass 1 shared test suite. The `RetrieveAndGenerate` rollback implementation was deleted (D-203). | Implemented | `src/modules/interfaces/answer-generation.ts`, `src/compose.ts`, `src/implementations/bedrock/answer-generation-fake-contract.test.ts`, `tests/architecture/interface-fake-coverage.architecture.test.ts` (every interface has a fake) |
| FR-RET-06 | Allow retrieval breadth (top-k) to be configured without a code change, defaulting to **12** results. | Implemented | `src/implementations/s3vectors/hybrid-retrieval.ts` (`DEFAULT_NUMBER_OF_RESULTS = 12`), `infra/constructs/query-api-construct.ts` (`numberOfResults` → `NUMBER_OF_RESULTS`), `tests/architecture/stack-ownership.architecture.test.ts` |
| FR-RET-07 | Suppress documents flagged `deprecated: true` from retrieval by default, with an env toggle to disable the filter. | Implemented | `src/implementations/s3vectors/hybrid-retrieval.ts` (filter `deprecated: { $ne: true }`), `src/compose.ts` (`SUPPRESS_DEPRECATED`), `src/implementations/s3vectors/hybrid-retrieval.test.ts` |
| FR-RET-11 | Rerank retrieved passages before generation. | Partial | Only on the Converse path, the default, and only with `rerankerModelArn` set: `src/implementations/bedrock/converse-generation.ts`, `src/implementations/bedrock/client.ts` (`RERANK_REGION` from `contracts/runtime-constants.ts`, eu-central-1). Off by default, because eu-west-1 has no Rerank (ADR-0015 amendment). Ticket 21 measures it. |

---

## 4. Answering, grounding & the API contract (`FR-ANS`)

| ID | The system shall… | Status | Grounded in |
|---|---|---|---|
| FR-ANS-01 | Route **every** answer through the **single `AnswerPolicy.finalise`**, the only grounding check, so no path can ship ungrounded. | Implemented | `src/modules/answering/answer-policy.ts`, `src/modules/router/router.ts`<br>**How we know:** `answer-policy.test.ts`, `src/modules/serving/handler.test.ts`. |
| FR-ANS-02 | Return a **graceful refusal** - `"I couldn't find an answer to this in the docs."` as a 200 with `refused: true` - rather than a guess or a block page (invariant R1). A guardrail block of the question is also a 200 `refused: true`, with its own text `GUARDRAIL_BLOCK_TEXT`; the chat shows it under the title "Outside what I can answer", chosen by an exact match of that text (contract `guardrailBlockText`, pinned on both sides). | Implemented | `src/modules/answering/answer-policy.ts` (`REFUSAL_TEXT`), `src/modules/serving/handler.ts`, `scripts/quick-check.mjs`<br>**How we know:** `answer-policy.test.ts`, `handler.test.ts`; [live 11-18](../archive/live-proof-2026-11-18.md). |
| FR-ANS-03 | Enforce contextual grounding through a Bedrock Guardrail configured **BLOCK-only**, at a configurable threshold (default `0.7`). | Implemented | `infra/constructs/query-guardrails.ts` (`filtersConfig: [{type:'GROUNDING', threshold: 0.7, action:'BLOCK', enabled:true}]`), `tests/architecture/query-api.architecture.test.ts` ("synthesizes the Guardrail GROUNDING filter with Action BLOCK"), `src/implementations/bedrock/guardrails-grounding.ts` |
| FR-ANS-04 | Convert a **grounded non-answer** ("I couldn't find this in the docs") into a deterministic refusal with the Non-answer check. When the check is unavailable, the grounded answer ships unchecked. The check runs on every grounded answer, because every answer is generated. | Implemented | `src/modules/answering/answer-policy.ts`, `src/implementations/bedrock/bedrock-non-answer-check.ts` + `.test.ts`, `docs/adr/0008-…md` (2026-07-28 amendment, live-verified 3/3) |
| FR-ANS-05 | Return only citations that **resolve to a real retrieved passage**, de-duplicated by content, and refuse when no citation resolves (invariant C1). | Implemented | `src/modules/answering/answer-policy.ts` (`resolveCitations`), `docs/04_domain_model.md` (C1)<br>**How we know:** `answer-policy.test.ts`, `src/modules/serving/handler.test.ts`; [live 11-18](../archive/live-proof-2026-11-18.md). |
| FR-ANS-06 | Return a **response v2 envelope** on every `/query` response - `latencyMs`, `traceId`, plus `contextUsagePercent` and `index: { updatedAt, stale, partial }` on answers. The always-false `degraded` field was removed (D-203). | Implemented | `src/modules/serving/handler.ts`, `src/modules/serving/handler.test.ts`, `scripts/quick-check.mjs` (asserts the envelope) |
| FR-ANS-07 | Map typed domain errors exhaustively to HTTP-style statuses (429 cost, 503 Content pause, 502 backend, 504 timeout; the API entry returns 400 for invalid input) and **never throw across a module boundary**. | Implemented | `src/modules/serving/handler.ts` (`statusForError` + `assertNever`), `src/core/result/result.ts`, `tests/architecture/no-aws-in-core.architecture.test.ts` |
| FR-ANS-08 | Validate and bound request input at the API entry - non-empty `text` ≤ 4000 chars (the grounding check sees at most the first 1,000; `QUERY_MAX_CHARS` in `src/implementations/bedrock/guardrails-grounding.ts`), JSON-object body. | Implemented | `src/implementations/serving/lambda-handler.ts`<br>**How we know:** `src/implementations/serving/lambda-handler.test.ts`. |
| FR-ANS-09 | Answer **multi-turn follow-ups** using earlier turns as context. | Partial | Built on the Converse path (the only path since D-203). Live in dev: the stale-id restart (deploy 11, removed `RetrieveAndGenerate` path), and a Converse follow-up on 2026-11-27 (D-205). Open: an expired id, mode `secret-header`. Evidence in the list "FR-ANS-09 evidence" below this table. |
| FR-ANS-10 | Stream generated answers to the chat UI. | Not built (owner decision) | ADR-0019: the API Gateway REST API precludes streaming; no code |
| FR-ANS-11 | Answer from a stale, never-synced or unreadable index and say so: every answer and Refusal carries `index: { updatedAt, stale, partial }`; only the Content pause blocks (503 `content/paused`). `stale` is true when `updatedAt` is `null` or older than `indexWarnAfterHours` (default 48). | Implemented | `src/modules/router/router.ts`, `contracts/query-response.contract.json` (`indexFields`), `frontend/packages/backstage-plugin-rag/src/chat/answer-view.ts` (the index age the UI shows)<br>**How we know:** `src/modules/serving/handler.test.ts`, `tests/architecture/query-response-contract.architecture.test.ts`, `frontend/packages/backstage-plugin-rag/test/chat/answer-view.test.ts`. A completed real sync followed by 48 hours without one is not yet proven. |
| FR-ANS-12 | Refuse a question that looks like a **prompt attack** (200 `refused: true` with `GUARDRAIL_BLOCK_TEXT`), and mask 6 types of personal data in an answer. Names, emails, phones and usernames are not masked. On the default Converse path the same guardrail runs in the Converse call. | Implemented | `infra/constructs/query-guardrails.ts` (`InputOutputGuardrail`, `OUTPUT_PII_ENTITIES`), ADR-0008; see NFR-SEC-15 and NFR-SEC-17<br>**How we know:** `handler.test.ts`, `tests/architecture/guardrail-version.architecture.test.ts`, `converse-generation.test.ts`; [verification 2026-11-18](../archive/verification-2026-11-18.md) 2.6, [live 11-26](../archive/live-proof-2026-11-26.md). Not yet proven live: output masking in an answer. |

**FR-ANS-09 evidence**:

- **How it works:** a follow-up sends `x-rag-session-id`. `ConverseGeneration` reads the
  last 3 turns from `ConversationTable` and rewrites the question into a standalone one for retrieval.
- **Mode `secret-header`:** the session id is signed for 1 signed-in User.
- **Code:** `src/implementations/serving/lambda-handler.ts` (`SESSION_HEADER` from `contracts/http-headers.ts`), `src/modules/serving/session-binding.ts`,
  `src/implementations/bedrock/converse-generation.ts`,
  `src/implementations/dynamo/dynamo-conversation-store.ts`, `frontend/packages/backstage-plugin-rag/src/chat/conversation.ts`.
- **Tests:** `src/modules/router/router.test.ts` "hands the caller session to generation and returns the session
  the turn ended in", "another user's token starts a new session: 200, never a 4xx, and the mismatch is in the audit
  record"; `frontend/packages/backstage-plugin-rag/test/chat/useRagConversation.test.tsx`.
- **Live, deploy 11 (2026-11-19):** a made-up id in `x-rag-session-id` answered 200 with a new session and
  `sessionRestarted: true` ([owner checklist](../owner-checklist.md) row 7.1, D-122).
- **Live, 2026-11-27:** "What is its escalation path?" after a question on the incident process answered in
  context with 1 citation; `ConversationTable` held 2 turns, audit `sessionRestarted: false` (D-205).
- **Open:**
    - An expired session id.
    - The user binding in mode `secret-header` (owner checklist row 7.1; dev runs mode `none`).
- **Limit:** on the Converse path, 2 requests at the same moment in 1 session: the last write wins and 1 turn drops.

---

## 5. Evaluation & feedback (`FR-EVAL`)

| ID | The system shall… | Status | Grounded in |
|---|---|---|---|
| FR-EVAL-01 | Maintain a **categorized Evaluation set** (factual / exact-identifier / multi-hop / refusal) of real questions with expected sources. | Partial | `eval/evaluation_set.json` - **28 starter cases** (15 factual, 8 exact-identifier, 3 refusal, 2 multi-hop) over `sample-corpus/` and `sample-confluence/`. The Deployer drafts the real set and the Owner approves each case (`DEPLOYER.md` section 5, check 8; D-226) |
| FR-EVAL-02 | Score **retrieval accuracy** deterministically: does the expected source document appear among the cited sources? | Implemented | `eval/scoring.py` (`citation_hit`), `eval/live-runner.mjs`, `eval/tests/test_scoring.py`. Through `/query` only |
| FR-EVAL-03 | Score **refusal correctness** - an out-of-corpus Question must refuse rather than answer - and report an un-exercised refusal case as a failure rather than silently passing. | Implemented | `eval/scoring.py` (`score_case`, `Observation.refused is None` ⇒ fail), `eval/score.py` |
| FR-EVAL-04 | Aggregate per-category accuracy against configurable **pass marks** and exit non-zero when any category with a pass mark falls below it (the CI regression check). | Implemented | `eval/scoring.py` (`aggregate`), `eval/pass_marks.json`, `eval/score.py` (`return 0 if report['passed'] else 1`) |
| FR-EVAL-05 | Run the Evaluation set **end to end against a deployed `/query`** (router + generation + grounding + AnswerPolicy), scoring citation source and refusal, per category against `eval/pass_marks.json`. It checks no keyword. | Partial | `eval/run_live_eval.mjs`, `eval/live-runner.mjs`, `package.json` (`eval:live`). The pass marks are placeholders (FR-EVAL-10) |
| FR-EVAL-06 | Score **answer quality** (faithfulness, answer relevancy, context precision/recall) with an Eval judge. | Partial | `eval/builtin_judges.py` calls the AgentCore Evaluations built-in Eval judges (Faithfulness gates a case at 0.75 or lower; Correctness, relevance and the Refusal label are reported), opt-in with `score.py --judge agentcore`, `eval/tests/test_builtin_judges.py`. Not calibrated against human labels; no context precision or recall (`docs/14_rag_quality_roadmap.md` R5) |
| FR-EVAL-07 | Run the Evaluation scorer as a **CI job** on every change. | Partial | `.gitlab-ci.yml` `eval-gate` (validate stage) proves the scorer fails on a fixture below the pass mark, and scores `$EVAL_OBSERVATIONS` when set. No pipeline runs the live Evaluation set per change. |
| FR-EVAL-08 | Capture per-answer **user feedback** (`POST /feedback` with `traceId`, `up`/`down`, optional comment, and on `down` an optional category of 4 keys) into a durable store as a source of new Evaluation set cases, never affecting the answer path. | Implemented | `src/modules/serving/feedback-handler.ts`, `src/implementations/dynamo/dynamo-feedback.ts`, `infra/retrieval-stack.ts` (`FeedbackTable`), `infra/constructs/query-api-construct.ts`<br>**How we know:** `feedback-handler.test.ts`; Bruno step 9, [live 11-18](../archive/live-proof-2026-11-18.md). |
| FR-EVAL-09 | Provide a **deploy Quick check** asserting the live contract: grounded question → cited un-refused answer with the v2 envelope, out-of-corpus → honest refusal, empty text → rejected. | Implemented | `scripts/quick-check.mjs`, `package.json` (`quick-check`) |
| FR-EVAL-10 | **Answer quality.** Report each Evaluation set category against its pass mark in `eval/pass_marks.json` (table "Answer-quality pass marks" below). A score below a pass mark blocks no release (D-213). | Partial | `eval/pass_marks.json`, `eval/scoring.py` (`aggregate`), `eval/live-runner.mjs`, ADR-0002. Open: the Owner calibrates the pass marks on the real-corpus Evaluation set (D-226) |

**Answer-quality pass marks** (FR-EVAL-10; source: `eval/pass_marks.json`).

| Category | Pass mark |
|---|---|
| `factual` | 0.8 |
| `exact-identifier` | 0.9 |
| `multi-hop` | 0.6 |
| `refusal` | 1.0 |

- **CI check:** the pass marks are the CI regression check (FR-EVAL-04).
- **Live Evaluation:** FR-EVAL-05 checks each category against the same file, and exits 2 on an inconclusive run. It has no overall floor.
- **Placeholders:** the pass marks must be calibrated against the owner-curated Evaluation set (FR-EVAL-01).
- **Eval judges:** faithfulness and relevance scoring is Partial (FR-EVAL-06): `eval/builtin_judges.py` runs the built-in Eval judges, opt-in.

---

## 6. Frontend & UX (`FR-UX`)

| ID | The system shall… | Status | Grounded in |
|---|---|---|---|
| FR-UX-02 | Provide a **framework-agnostic client** for `/query` and `/feedback` that never throws, returning a discriminated result instead. | Implemented | `frontend/packages/backstage-plugin-rag/src/chat/client.ts`, `frontend/packages/backstage-plugin-rag/test/chat/client.test.ts` |
| FR-UX-03 | Keep a **standalone chat UI** (Vite SPA) as a local dev harness that asks questions and renders grounded answers with citations. Not hosted. | Retired | [D-242](../decision-log.md#d-242): the chat runs only inside Backstage. |
| FR-UX-04 | Ship the same experience as a **Backstage plugin** for embedding in the internal developer portal. | Partial | `frontend/packages/backstage-plugin-rag/`; not yet installed in a real Backstage host<br>**How we know:** `frontend/packages/backstage-plugin-rag/test/plugin.test.ts`. |
| FR-UX-05 | Render each citation with its **number and its title as a link** to the source. The card shows no snippet and no freshness date, and the answer has no footer chips; `modifiedAt` and `snippet` stay in the wire type. | Implemented | `frontend/packages/backstage-plugin-rag/src/chat/CitationCard.tsx`, `frontend/packages/backstage-plugin-rag/src/chat/answer-view.ts` (`toCitationView`), `frontend/packages/backstage-plugin-rag/test/chat/answer-view.test.ts`, `frontend/packages/backstage-plugin-rag/test/chat/RagChat.test.tsx` |
| FR-UX-06 | Let a user **report a problem** with an answer (👍/👎 plus an optional category and a comment) from the UI. | Implemented | `frontend/packages/backstage-plugin-rag/src/chat/FeedbackControl.tsx`, `frontend/packages/backstage-plugin-rag/test/chat/RagChat.test.tsx` |
| FR-UX-07 | Show the `related` links of a grounded answer as a plain "Related pages" list after the citations; not on refusals. | Implemented | `frontend/packages/backstage-plugin-rag/src/chat/AnswerView.tsx` (`AnswerView`), `frontend/packages/backstage-plugin-rag/src/chat/answer-view.ts` (`toAnswerView`), `frontend/packages/backstage-plugin-rag/test/chat/RagChat.test.tsx`, `frontend/packages/backstage-plugin-rag/test/RagChatWidget.test.tsx` |
| FR-UX-08 | Show the Spend stop as its own error title, "Paused: spending limit", not "Daily limit reached". | Implemented | `frontend/packages/backstage-plugin-rag/src/chat/types.ts` (`errorTitle`, `errorTone`), `frontend/packages/backstage-plugin-rag/test/chat/contract.test.ts`, `frontend/packages/backstage-plugin-rag/test/chat/answer-view.test.ts` |
| FR-UX-09 | In the Backstage **backend plugin**, check sign-in before a question goes to the API. Limit `/query`: per user, 1 question in flight and 10 a minute (burst 5); in total, 18 in flight. Retry a gateway 500 once, then return 503. | Implemented | `frontend/packages/backstage-plugin-rag-backend/src/router.ts` (`MAX_IN_FLIGHT_PER_USER`, `MAX_IN_FLIGHT_TOTAL`, `BUCKET_BURST`, `STILL_BUSY`)<br>**How we know:** `frontend/packages/backstage-plugin-rag-backend/test/router.test.ts`. Not yet installed in a real Backstage host. |

---

## 7. Cost control, access & operations (`FR-OPS`)

| ID | The system shall… | Status | Grounded in |
|---|---|---|---|
| FR-OPS-01 | Enforce an **org-wide Daily question cap**: a strongly consistent Spend stop read, then 1 atomic conditional counter update, with no per-team logic (D-138). | Implemented | `src/implementations/dynamo/dynamo-cost-guard.ts`, ADR-0005/0007; cap values in NFR-SCALE-03<br>**How we know:** `dynamo-cost-guard.test.ts`; [live 11-18](../archive/live-proof-2026-11-18.md) (dev cap 10). |
| FR-OPS-02 | Provide a **Spend stop** that blocks every Question that costs money as soon as it is set, returning `429`. | Implemented | `src/implementations/dynamo/dynamo-cost-guard.ts`, `docs/RUNBOOK.md` §"Spend stop"; live-proven in dev |
| FR-OPS-03 | Count every fresh guarded retrieval and generation attempt, also when the caller repeats a request key; keep that key only to link audit records. | Implemented | `src/modules/serving/handler.test.ts`, `src/modules/router/router.test.ts`, ADR-0007 amendment; no transaction (D-138) |
| FR-OPS-04 | Set the Spend stop automatically when the **monthly AWS Budgets** threshold is breached (Budgets → SNS → Budget watcher Lambda). The daily budget only alerts OpsAlerts. | Implemented | `infra/constructs/cost-control-construct.ts`, `tests/budget-watcher.test.ts`, `tests/architecture/cost-controls.architecture.test.ts` (D-84 monthly budget and alert-only daily budget) |
| FR-OPS-05 | **Audit every `/query` request** - including ones rejected at the API entry - with timestamp, source IP, Question text, outcome, status, error kind, `traceId`, `latencyMs`, `retrievedSources` and cited URIs, to a CloudWatch log group with fixed retention ([data-flow inventory](data-flow-inventory.md)). An answered request is refused when its audit write fails; rejected requests log best effort (ADR-0019). | Implemented | `src/modules/serving/handler.ts`, `src/implementations/serving/lambda-handler.ts`, `src/implementations/cloudwatch/cloudwatch-audit-log.ts`; ADR-0019<br>**How we know:** `handler.test.ts`, `lambda-handler.test.ts`; [live 11-18](../archive/live-proof-2026-11-18.md). |
| FR-OPS-06 | Keep `/query` and `/feedback` on a **public REST API with no resource policy** and no IP allowlist (ADR-0019), with throttling, reserved concurrency and the daily cap as the only bounds. | Implemented | `infra/constructs/query-api-construct.ts`, `tests/architecture/query-api.architecture.test.ts` |
| FR-OPS-07 | Raise **operational alarms** to a shared SNS topic for API 5xx, query-Lambda errors/throttles/p95 duration, the sync schedule DLQ, sync failures, KB per-document ingestion failures, and Budget watcher errors. | Implemented | `infra/constructs/ops-alarm.ts`, `infra/constructs/query-api-construct.ts`, `infra/constructs/python-export-lambda.ts`, `infra/constructs/s3-vectors-kb-construct.ts`, `tests/architecture/observability.architecture.test.ts`. The topic gets an email subscription only when context `opsAlertEmail` is set, and AWS must confirm it (`infra/ingestion-stack.ts`) |
| FR-OPS-08 | Let an Owner **force a corpus re-ingest** and **roll back** a deployment via documented procedures. | Implemented | `docs/RUNBOOK.md` §"Re-ingest / refresh the corpus", §"Rollback" |
| FR-OPS-09 | Deploy production **only through CI** behind a manual-approval gate showing `cdk diff`; laptops deploy dev only. | Partial | `.gitlab-ci.yml` (`deployment:review`, `deployment:production`, both manual), `scripts/deploy-production.ts`, `infra/production-deploy-guard.ts`, `DEPLOYER.md`. The pipeline has not run yet. |
| FR-OPS-10 | Let an Owner **pause all answers** with the Content pause while a page must disappear at once (HTTP 503 `content/paused`). Resume works only after the Owner records that the withdrawn content is gone. | Implemented | `scripts/content-pause.ts` (`controlCommand`), `src/implementations/dynamo/dynamo-freshness-check.ts`, `docs/RUNBOOK.md` ("Content pause")<br>**How we know:** `tests/content-pause.test.ts`, `handler.test.ts`; [live 11-18](../archive/live-proof-2026-11-18.md). |
| FR-OPS-11 | Ship a **Bruno collection** of 8 requests, so a person can call the deployed API by hand (`bruno/README.md`; no D- entry). | Implemented | `bruno/rag-system/`, `bruno/README.md`<br>**How we know:** `tests/bruno-collection.test.ts`; 7 of 8 requests, [live 11-26](../archive/live-proof-2026-11-26.md). Not yet proven live: the wrong-shared-secret request (mode `secret-header`) and the thumbs-down request. |

---

## 8. Acceptance criteria (top requirements)

The requirements whose failure would most directly break the product charter
("high-accuracy, grounded, cited answers, safely and affordably").

### FR-ING-02 — SHA-gated idempotent writes
- Given a document whose bytes are unchanged since the last run, the sync reports it as `unchanged` and issues **no** S3 `PutObject` for body or metadata file.
- Given a cosmetic-only change (CRLF, trailing whitespace, front-matter-only edit), the body object is **not** rewritten.
- Given a genuine content change, exactly one body write and one metadata file write occur, and the sync state records the new content SHA.
- *Verified by:* `ingestion/tests/test_plan_sync.py`, `ingestion/tests/test_sync.py`.

### FR-ING-03 — Removal markers
- Given a document present in the previous sync state and absent from the current listing, its S3 object, its metadata file and all exact-index rows it owned are deleted.
- Given a document that exists but failed to fetch this run, it is **preserved**, not marked removed.
- No delete touches an identifier key another live document still owns.
- *Verified by:* `ingestion/tests/test_sync.py`, `ingestion/tests/test_plan_sync.py`, `ingestion/tests/test_change_only_sync.py`.

### FR-IDX-01 — Pinned chunking & embedding parameters
- The synthesized KB declares `amazon.titan-embed-text-v2:0`, dimension 1024, float32.
- The data source declares `SEMANTIC` chunking with `maxTokens: 512`, `bufferSize: 1`, `breakpointPercentileThreshold: 95`.
- A change to these parameters is caught by the architecture test rather than changing unnoticed.
- *Verified by:* `tests/architecture/stack-ownership.architecture.test.ts`.

### FR-RET-01 — Deterministic classification
- A Question containing `PROJ-1234`, `*_flag`, `/api/route`, or `group/repo` carries the matched identifiers.
- A plain Question has no identifiers.
- Identifier detection never calls AWS.
- *Verified by:* `src/modules/router/classifier.test.ts`.

### FR-RET-02 / FR-RET-03 — An exact lookup fault does not stop the answer; hits become related links
- An `ExactLookup` failure does not stop the question: the answer ships without `related`, and the audit record carries `lookupFault`.
- An exact hit the answer does not cite appears in `related` as `{ title, url }`, never as a citation.
- *Verified by:* `src/modules/router/router.test.ts`.

### FR-RET-05 — Answer generation sits behind 1 interface
- `ConverseGeneration` and `FakeAnswerGeneration` implement `AnswerGeneration` and pass 1 shared test suite. Since D-203 the interface has 1 production implementation, so it marks a boundary only; no second implementation swaps in (ADR-0012).
- No module outside `src/implementations/**` imports an AWS SDK package.
- *Verified by:* `tests/architecture/interface-fake-coverage.architecture.test.ts`, `tests/architecture/no-aws-in-core.architecture.test.ts`, `src/compose.test.ts`.

### FR-RET-07 — Deprecation suppression
- The hybrid `QueryVectors` (`$ne`) drops `deprecated: true` unless `SUPPRESS_DEPRECATED=false`.
- Every indexed document carries a `deprecated` attribute, so the `$ne` filter cannot drop live documents for a missing key.
- *Verified by:* `src/implementations/s3vectors/hybrid-retrieval.test.ts`, `ingestion/common/metadata.py` + `ingestion/tests/test_common.py`.

### FR-ANS-01 / FR-ANS-02 — One grounding gate, graceful refusal
- Every answer passes through `AnswerPolicy.finalise(question, answerText, evidence)` before leaving the Router.
- Empty answer text, zero passages, or zero resolvable citations produce the canonical refusal **before** any Guardrails call.
- A refusal is HTTP 200 with `refused: true` and an empty `citations` array - never a 4xx/5xx and never a block page.
- *Verified by:* `src/modules/answering/answer-policy.test.ts`, `src/modules/serving/handler.test.ts`, `scripts/quick-check.mjs`.

### FR-ANS-03 — Grounding enforced BLOCK-only
- The synthesized Guardrail carries a `GROUNDING` filter with `action: 'BLOCK'` and `enabled: true` (never detect-only).
- `Grounding.check` is called with **all three** inputs - the Question (Bedrock's `query` qualifier), the answer and the Evidence - because contextual grounding rejects a call without the `query` qualifier (live finding, ADR-0008, 2026-06-23).
- The runtime implementation refuses the answer on a detected GROUNDING block, even if the guardrail config changes.
- *Verified by:* `tests/architecture/query-api.architecture.test.ts`, `src/implementations/bedrock/guardrails-grounding.test.ts`.

### FR-ANS-04 — Deterministic refusal (Non-answer check)
- After grounding passes, a model-generated answer is classified ANSWERED / NO_ANSWER; only an explicit NO_ANSWER refuses.
- If the check's backend fails, the already-grounded answer ships unchecked.
- The check runs on every grounded answer when it is wired, because every answer is generated.
- The out-of-corpus revenue case refuses on repeated runs (measured 3/3; `eval:live` refusal 2/2 across runs).
- *Verified by:* `src/implementations/bedrock/bedrock-non-answer-check.test.ts`, `src/modules/answering/answer-policy.test.ts`, ADR-0008 amendment.

### FR-ANS-05 — Citation integrity (C1)
- A citation whose `passageRef` does not resolve to a passage is dropped and never returned.
- Content-identical sources (same `sourceUri` + `title` + `text`) appear at most once.
- If no citation resolves, the answer refuses rather than shipping uncited.
- *Verified by:* `src/modules/answering/answer-policy.test.ts`.

### FR-ANS-06 — Response v2 envelope
- Every response - answer **and** error - carries `latencyMs` and `traceId`.
- Answers additionally carry `refused`, `index` and `contextUsagePercent` (cited ÷ retrieved passages, 0 when nothing was retrieved or cited).
- `traceId` is the API Gateway request id when present, otherwise a minted UUID, and it matches the `traceId` on the audit record.
- *Verified by:* `src/modules/serving/handler.test.ts`, `scripts/quick-check.mjs`.

### FR-EVAL-04 — Category pass marks
- Per-category accuracy is compared against `eval/pass_marks.json`; a category with no pass mark is **reported only**.
- Any category below its pass mark sets the overall result to failed and the runner exits non-zero.
- A refusal case that could not be exercised counts as failed, not skipped.
- *Verified by:* `eval/tests/test_scoring.py`, `eval/tests/test_score_cli.py`.

### FR-EVAL-05 — Live end-to-end eval
- Each case posts to the deployed `/query` with its question text.
- A non-refusal case passes only when it is not refused and the expected source is cited. No keyword check exists.
- The runner gates per category on `eval/pass_marks.json` (placeholders). A category below its pass mark exits 1. A run with a case that gave no answer is inconclusive and exits 2.
- *Verified by:* `eval/tests/` (live-runner tests). An earlier sample-corpus run is recorded in
  [D-19](../decision-log.md#d-19). A company-corpus run is not yet recorded.

### FR-OPS-01 / FR-OPS-03 — Org-wide cap and paid attempts
- Authorization is 2 calls, no transaction (D-138): a strongly consistent `GetItem` on the Spend stop item, then 1 conditional `UpdateItem` on the day counter (`count < cap`).
- `engaged` present and not exactly `false` returns `blocked` with cause `spend-stop` and does not touch the counter; `ConditionalCheckFailedException` on the counter returns `blocked` with cause `cap`.
- A non-positive cap blocks before any call. A failed Spend stop read, or an ambiguous counter failure (500, timeout), returns typed unavailable and never starts retrieval. Only a throttled counter update is retried in code (full jitter, at most 2 retries).
- Every fresh attempt counts once, even when the caller repeats its request key; that key is written to audit records only.
- *Verified by:* `src/implementations/dynamo/dynamo-cost-guard.test.ts`.

### FR-OPS-05 — Audit completeness
- An answered, refused or failed Question writes an audit record; an audit-write failure on that path **refuses the request** (returns the audit error).
- A request rejected at the API entry (bad JSON, missing text, oversize text) writes a best-effort `rejected` record and never turns a 400 into a 500.
- *Verified by:* `src/modules/serving/handler.test.ts`, `src/implementations/serving/lambda-handler.test.ts`.

### FR-OPS-06 — Public API, no IP allowlist
- The REST API has no resource policy. Backstage is the intended route, not an enforced boundary.
- The confidentiality risk: [system map](system-map.md#read-this-first-access-and-status) (ADR-0019).
- An answered request is refused when its audit write fails; rejected requests are logged best effort.
- *Verified by:* `tests/architecture/query-api.architecture.test.ts`.

---

## 9. Where requirements are undefined or contradict the code

1. **Answer quality is defined only by placeholder pass marks (FR-EVAL-10).** Open.
    - `eval/` scores retrieval hit and a binary refusal flag (`eval/scoring.py`).
    - The AgentCore Eval judges score faithfulness, correctness and relevance, but are not calibrated (`eval/builtin_judges.py`).
    - Context recall has no scorer.
    - The pass marks in `eval/pass_marks.json` are placeholders until the owner calibrates them against the real Evaluation set.
2. **The Evaluation set does not cover the real corpus.** 28 starter cases over `sample-corpus/` and the Confluence samples in `sample-confluence/` versus a stated target of ~100–150 owner-curated cases (`eval/evaluation_set.json`). The Deployer drafts the real set after the first sync (`DEPLOYER.md` section 5, check 8; D-226). Every quality claim in the docs rests on those 28 cases.
3. **Capabilities that are switched off by default.** Confluence export and the 2 Step Functions sync machines are built. They stay inert until `confluenceSpaces` / `gitlabProjects` are set (`infra/ingestion-stack.ts`).
4. **The corpus is text only.** No requirement covers images or attachments. Attachments are future
   work. Images are excluded for now (section 10, "Future work, not MVP").
5. **No requirement covers per-user identity, per-document authorization, or PII handling of stored data.**
    - ADR-0019 and ADR-0010 defer identity and ACLs on purpose.
    - The input-output guardrail masks 6 types of personal data in answers.
    - No requirement covers PII in the corpus, in Question text (written verbatim to the audit log), or in feedback comments.
    - `docs/system/data-flow-inventory.md` lists where personal data goes.

---

## 10. Not required (by decision)

These are left out on purpose. Adding one starts with a new decision.

- **Jira.** There is no Jira source. Source: D-47; `tests/removed-features.test.ts` keeps it out.
- **Document-level access control.** Only employee-readable pages are indexed instead. Source: ADR-0010, AGENTS.md rule 7.
- **Webhooks or real-time sync.** The owner decided that 1 sync a day is enough (plan decision OD8).
  The code syncs more often: twice a day ([times](architecture.md#the-ingestion-path-end-to-end)).
  A webhook adds a public route and a GitLab Premium dependency. Source: Owner 2026-11-18, spec "Out of Scope".
- **Per-team cost.** The cost cap is org-wide only. Source: ADR-0005, AGENTS.md rule 6.
- **IP allowlist.** There is none. Source: D-48, ADR-0019; `query-api.architecture.test.ts` "keeps no allowedCidrs or aws:SourceIp gate in code, scripts or deployment config".
- **Non-EU models.** `global.` and non-EU profiles are refused at deploy. Source: D-45, AGENTS.md rule 1.
- **Attachments.** Attachments are not exported. Source: D-71; `tests/removed-features.test.ts`.

### Future work, not MVP

The owner wants these after the MVP (owner, 2026-11-26). Each one starts with a new decision.

- **Attachments.** Index the text attachments of a page (PDF, Word, Excel) and diagram source files
  (draw.io), not only the page text. The Bedrock default parser already reads PDF, Word and Excel
  text. The engine accepts only UTF-8 text up to 1 MB (`readable_text`, `ingestion/common/engine.py`),
  so attachments need their own path for binary files. Each attachment needs a metadata file
  that points to its parent page. This reverses D-71 (no attachments are exported).
- **Images, to be considered later.** The owner excluded images and video for now (owner, 2026-11-27).
  Today the default parser keeps only the alt text of an image (D-179). Open questions before images
  come back:
    - The answer has no field for an image, and there is no authenticated route to serve one. Public
      image links are not acceptable while `apiProtection` is `none`.
    - Each vision-model call adds cost and run time, with no per-run limit.
    - The page SHA misses an image that changes while the page text stays the same.
    - A generated image description raises grounding and prompt-injection questions.
    - EU options are limited. Nova Multimodal Embeddings is US East only. BDA as a KB parser in the EU
      is unconfirmed. Titan Multimodal Embeddings accepts only 256 text tokens. A KB parser change
      cannot change in place (D-22).
- **An MCP server.** Let coding tools ask the corpus through the Model Context Protocol. The owner decided:
  only our own server, Cursor and Kiro first, hosted on AgentCore Gateway.

---

## 11. How the system compares with common RAG practice

RAG (retrieval-augmented generation) means: find the passages that match a question, then let a
model write the answer from them. The retrieval is close to "naive RAG"; the answering is not.

| Stage | Ours | Common practice | Open ticket |
|---|---|---|---|
| Retrieval | Hybrid search: the question is embedded once, and 1 S3 Vectors query merges a keyword (BM25) and a vector ranking with RRF. The top 12 passages go on. Chunking is `SEMANTIC` (ADR-0021). | Hybrid (keyword plus vector) search; see [alternatives and cost](alternatives-and-cost.md#accuracy-evidence). | Ticket 21: measure reranking and query decomposition against today's path |
| Reranker | None by default. The Converse path reranks only when `rerankerModelArn` is set. | A reranker re-orders passages by relevance (Anthropic, Contextual Retrieval, 2024). | Ticket 21 |
| Follow-up questions | The last 3 turns are kept ([retention](data-flow-inventory.md)), and a follow-up is rewritten into a standalone question for retrieval. | n/a | none |
| Answering | An exact-ID lookup adds related links. Deprecated documents are filtered out. A cite-or-refuse gate runs 1 grounding check and the Non-answer check. | "Naive RAG" answers from whatever it retrieved. | none |
| Visibility and brakes | Every answer shows the index age. An audit record keeps the steps. Hard cost brakes stop a runaway bill. | Often absent `[VERIFY]`. | none |
| Evaluation | Not yet measured against an Evaluation set. | A measured Evaluation set (ADR-0002). | The real-corpus Evaluation set (D-226); ticket 42 |

The AWS best-practices check ([aws-best-practices-2026-11-18.md](../archive/aws-best-practices-2026-11-18.md))
covers the deployed system.
