# Functional requirements

What the RAG system is required to **do**, grouped by capability area. Every requirement has 4 parts. They are a
stable ID, a one-line "The system shall…" statement, an **Implementation status** and the source files that ground the requirement.
The status comes from the code and tests, not from the docs' aspirations.

**Status vocabulary**

| Status | Meaning |
|---|---|
| `Implemented` | Code exists **and** is exercised by unit/fitness tests and/or recorded live evidence. |
| `Partial` | Code exists but a material part is missing, disabled by default, or never exercised against a real source. |
| `Planned` | Documented intent only (plan/roadmap/ADR); no implementing code found. |
| `Unverified` | Code exists but no test or live evidence was found for it in this repo. |

**Scope note.**

- **Engine:** the system deploys **one** engine, the ADR-0017 S3 Vectors engine (`RagIngestionStack` +
  `RagRetrievalStack`, deployed and live-verified in dev).
- **Sources of this page:** `AGENTS.md`, `README.md`, `docs/decision-log.md`.
- **Code wins:** where a document and the code differ, this page follows the code and the decision log.
- **Stable IDs:** a gap in the numbering is a requirement that no longer applies.
- **One home:** this page and [non-functional requirements](non-functional-requirements.md) are the only
  requirement lists. The old short IDs (FR-1 to FR-23) map to rows here through the index in
  [Requirements](../requirements.md).
- **How we know:** the last column ends with the evidence, where a row has it.
    - `Test:` a test file and the test name.
    - `Live 11-18:` a row of the [live proof of 2026-11-18](../live-proof-2026-11-18.md).
    - `Live 11-26:` a row of the [live seam tests of 2026-11-26](../live-proof-2026-11-26.md).
    - `Not yet proven:` what is still needed.

---

## 1. Ingestion & source sync (`FR-ING`)

| ID | The system shall… | Status | Grounded in |
|---|---|---|---|
| FR-ING-01 | Export Markdown documents from an **explicit allowlist** of GitLab projects (and optional path prefixes) into the S3 evidence spine, never discovering projects on its own. | Partial | `ingestion/gitlab_export/config.py` (the bundled `allowed-projects.json` is required, empty = hard error, D-121), `ingestion/gitlab_export/adapter.py` (`GitLabAdapter`), `ingestion/tests/test_sync.py`, `tests/export-allowlist-synth.test.ts`; never run against the company GitLab<br>**How we know:** Test: `ingestion/tests/test_change_only_sync.py` class `TestGitLabScope`; `ingestion/tests/test_confluence_config.py`; `ingestion/tests/test_allowlist.py`; `tests/export-allowlist-synth.test.ts` "keeps the lists out of the Lambda environment, which stays far below 4 KB". Live 11-18: the seed corpus was indexed, 11 of 11 documents. Not yet proven: a real source and token. |
| FR-ING-02 | Write a document object to S3 **only when its content actually changed** (content-SHA gated, idempotent), so unchanged documents are never re-embedded (invariant I1). | Implemented | `ingestion/common/engine.py` (`plan_sync`, `export_batch`), `ingestion/tests/test_manifest.py`, `docs/04_domain_model.md` (I1) |
| FR-ING-03 | **Tombstone** a document that disappeared from the source (delete its S3 object, metadata file and exact-index rows) so a removed document is never cited (invariant F1). | Implemented | `ingestion/common/engine.py` (`export_batch`), `ingestion/tests/test_sync.py`, `ingestion/tests/test_confluence_sync.py`, `docs/04_domain_model.md` (F1)<br>**How we know:** Test: `ingestion/tests/test_engine.py` `test_a_key_missing_from_seen_keys_is_tombstoned`; `ingestion/tests/test_confluence_sync.py` `test_removed_page_tombstones_page_and_metadata_file`. Not yet proven: a real source and token. |
| FR-ING-04 | Never mistake unreadable documents for deletions. A project or space that cannot be listed is marked stale and keeps its documents; the run completes with `partial: true` (D-74, D-157 M5). The export **fails closed** only when every scope is stale. | Implemented | `ingestion/common/engine.py` (module docstring, `fail_closed_when_every_scope_is_stale`), `ingestion/gitlab_export/ports.py` (`GitLabSource.list_tree` contract), `ingestion/tests/test_sync.py`<br>**How we know:** Test: `ingestion/tests/test_project_isolation.py` `test_the_other_projects_sync_and_nothing_in_the_failing_one_is_tombstoned`, `test_partial_is_true_with_a_stale_project_and_cleared_after_repair`. |
| FR-ING-05 | Publish **author-declared identifiers** (`jira-key`, `feature-flag`, `route`, `service-repo`) from document front-matter into the exact-lookup table, keyed `kind#value`, and index an identifier claimed by more than one document **for neither**. | Implemented | `ingestion/README.md` (front-matter contract), `ingestion/gitlab_export/manifest.py`, `ingestion/tests/test_manifest.py` |
| FR-ING-06 | Export selected Confluence spaces (pages as rendered HTML → `confluence/`, D-126) with the same SHA-gating / tombstone / fail-closed discipline. | Partial | `ingestion/confluence_export/adapter.py` (`ConfluenceAdapter`), `ingestion/tests/test_confluence_sync.py`; closed by default: with context `confluenceSpaces` empty the Confluence exporter, data source and alarms are still built but stay idle, and no sync branch runs it (`infra/ingestion-stack.ts`, D-158); the space list ships as the bundled file `allowed-spaces.json` (D-121); never exercised live<br>**How we know:** Test: `ingestion/tests/test_change_only_sync.py` `test_both_base_url_forms_build_correct_request_urls`, `test_a_fetched_page_stores_the_rendered_export_view_body`; `ingestion/tests/test_confluence_sync.py` `test_page_text_is_the_rendered_body_under_an_escaped_title_heading`. Not yet proven: real Confluence pages (the 20-page dev check of the D-126 research). |
| FR-ING-08 | Emit a **typed metadata file** per indexed document (`title`, `modified_at` epoch seconds, `deprecated`, source provenance) in the shape the Bedrock S3 connector requires. | Implemented | `ingestion/common/metadata.py`, `ingestion/tests/test_common.py`; live-proven in dev |
| FR-ING-09 | IngestAll triggers the Knowledge Base incremental sync (`StartIngestionJob`) **on every run**, so an asynchronously-failed ingestion job self-heals on the next run. The exporters start no job. | Implemented | `infra/constructs/ingest-all-construct.ts`, `tests/ingest-all-construct.test.ts` |
| FR-ING-10 | Run ingestion **twice daily** with 2 Standard Step Functions machines, ExportAll then IngestAll, as the only sync owners (export → `StartIngestionJob` → poll to terminal → alert on failure) whenever any exporter is configured. | Partial | Design 69 v5.3 (D-133): `infra/constructs/export-all-construct.ts` (ExportAll, its EventBridge Scheduler schedule), `infra/constructs/ingest-all-construct.ts` (IngestAll), `infra/constructs/sync-timing.ts` (`SYNC_SCHEDULE_HOURS_UTC = [3, 12]` - 03:00 and 12:00 UTC, 24 h timeouts, 60 s poll), `infra/ingestion-stack.ts`, `tests/fitness/stack-ownership.fitness.test.ts` ("ExportAll and IngestAll are the only sync owners when exporters are configured")<br>**How we know:** Test: `tests/fitness/sync-cadence.fitness.test.ts` "deploys exactly the declared schedule"; `ingestion/tests/test_change_only_sync.py` `test_an_unchanged_project_reads_only_its_head`. Live 11-26: the ExportAll failure path ran in dev on a 401 token: lock taken and released, email, alarm, source left stale (D-163). Not yet proven: IngestAll has not run; a real GitLab or Confluence token. |
| FR-ING-11 | Index **only employee-readable, source-owner-approved** content; restricted content is made employee-readable upstream or excluded (ADR-0010). | Partial | `docs/adr/0010-index-only-employee-readable-corpus.md`, allowlists in `ingestion/*/config.py`; technical allowlist enforced, **source-owner attestations not recorded** |
| FR-ING-12 | Stop citing **withdrawn content**: a page labelled deprecated without an edit, a confirmed deletion, and an old version whose newer version could not be read (D-101, amends D-61 and D-77). | Implemented | `ingestion/common/engine.py` (module docstring), `ingestion/confluence_export/adapter.py` (`ConfluenceAdapter.list_changes`), `src/adapters/bedrock/knowledge-base-retrieval.ts` (the `deprecated` filter, FR-RET-07), `docs/RUNBOOK.md` ("Withdrawn content")<br>**How we know:** Test: `ingestion/tests/test_withdrawn_content.py` `test_a_deprecated_label_added_without_an_edit_refetches_the_page_and_flags_its_metadata_file`, `test_the_old_object_stays_but_its_metadata_file_says_deprecated`. Live 11-26: a deprecated page was never cited. Not yet proven: a real Confluence space. |
| FR-ING-13 | Set aside (**quarantine**) a document that cannot be used, and raise an alarm. Examples: not UTF-8, over 1 MB, or a metadata file over the metadata cap (the exporter quarantines at 921 bytes and 30 keys, D-25). The rest of the sync continues (D-61). | Implemented | `ingestion/common/engine.py` (`MAX_DOCUMENT_BYTES`, `check_metadata_cap`, `QUARANTINE_LOG_EVENT`), `infra/constructs/python-export-lambda.ts` (`addQuarantineAlarm`)<br>**How we know:** Test: `ingestion/tests/test_error_policy.py` `test_a_non_utf8_file_is_quarantined_and_nothing_else_is_affected`, `test_a_file_over_1_mb_is_quarantined`; `tests/fitness/sync-alarms.fitness.test.ts` "alarms every quarantined document through a metric filter on each exporter log group". |
| FR-ING-14 | Split a sync that is too large for 1 exporter call into **batches**, save the progress (a checkpoint) every 200 documents, and resume from the last checkpoint after a call stops (D-133, design 69). | Implemented | `ingestion/common/protocol.py` (`plan_batches`), `ingestion/common/engine.py` (`CHECKPOINT_EVERY_DOCUMENTS = 200`, `export_batch`)<br>**How we know:** Test: `ingestion/tests/test_batch_plan.py` `test_960_new_gitlab_projects_make_48_batches_of_20` (48 batches in 1 run); `ingestion/tests/test_checkpoint.py`. Not yet proven: a real source of that size. |

---

## 2. Chunking, embedding & indexing (`FR-IDX`)

| ID | The system shall… | Status | Grounded in |
|---|---|---|---|
| FR-IDX-01 | Delegate parsing, chunking and embedding to the Bedrock Knowledge Base with **semantic chunking (512 tokens, buffer 1, breakpoint percentile 95; ADR-0021, D-128)** and the embedding model from context `embeddingModelArn` (default **Titan Text Embeddings V2**, 1024 dimensions, float32). | Implemented | `infra/constructs/s3-vectors-kb-construct.ts` (`SEMANTIC`, `maxTokens: 512`, `bufferSize: 1`, `breakpointPercentileThreshold: 95`), `tests/fitness/stack-ownership.fitness.test.ts` ("owns the S3 Vectors index with the pinned parameters") |
| FR-IDX-02 | Store vectors in an **S3 Vectors** index fronted by a classic `VECTOR` Knowledge Base, with **one single-prefix data source per indexed prefix** (`gitlab/`, `confluence/`). | Implemented | `infra/constructs/s3-vectors-kb-construct.ts`, `infra/config.ts` (`INDEXED_PREFIXES`), `tests/fitness/stack-ownership.fitness.test.ts` ("one single-prefix data source per indexed prefix") |
| FR-IDX-03 | Keep ingestion state (manifests) **outside** the indexed prefixes so they are never crawled. | Implemented | `infra/config.ts` (`INDEXED_PREFIXES` excludes `ingestion-state/`), `ingestion/README.md` |
| FR-IDX-05 | Combine keyword (BM25) and semantic retrieval (hybrid search with RRF). | Implemented | D-180: full-text search on `AMAZON_BEDROCK_TEXT` (`infra/constructs/s3-vectors-kb-construct.ts`, custom resource `TextSearchConfig`); 1 `QueryVectors` with a vector and a keyword part (`src/adapters/s3vectors/hybrid-retrieval.ts` `hybridRetriever`), the default on the Converse path. ADR-0017 amendment 2026-11-26.<br>**How we know:** Test: `src/adapters/s3vectors/hybrid-retrieval.test.ts`, `tests/hybrid-search-index.test.ts`, `tests/hybrid-retrieval-wiring.test.ts`. Live 11-26 (D-180): the field is `ACTIVE`, the index `ENHANCED`; the retrieval A/B over 25 golden cases raised exact-identifier recall@1 from 4 to 5. The current dev state is in [system map](system-map.md), "Where it runs". |

---

## 3. Retrieval & routing (`FR-RET`)

| ID | The system shall… | Status | Grounded in |
|---|---|---|---|
| FR-RET-01 | Classify each query deterministically and attach any **identifiers** it contains (`jira-key`, `feature-flag`, `route`, `service-repo`). Every query takes the one `answer` lane (D-53, D-155). | Implemented | `src/modules/router/classifier.ts`, `src/modules/router/classifier.test.ts`, `contracts/query-response.contract.json` (`reachableLanes`), `tests/lane-reachability.test.ts` |
| FR-RET-02 | Run the **exact-identifier lookup** only when the classifier finds identifiers. A lookup fault fails soft: the answer ships without `related` links, and the audit record keeps the fault in `lookupFault` (D-98). | Implemented | `src/modules/router/router.ts` (`steps`), `src/modules/router/router.test.ts`, `src/adapters/dynamo/dynamo-exact-lookup.ts` |
| FR-RET-03 | Return an exact hit that the answer does not cite as a `related` link (`{ title, url }`), never as a citation (D-53). | Implemented | `src/modules/router/router.ts` (`relatedLinks`), `src/modules/router/router.test.ts`, `contracts/query-response.contract.json` (`relatedLinkFields`)<br>**How we know:** Test: `src/modules/router/router.test.ts` "returns an uncited exact hit under related, not as a citation". Live 11-18: "An identifier question gets an answer." |
| FR-RET-04 | On the answer lane, authorize the call through the cost guard **before** retrieval, then run retrieval and `Converse` (the default, D-180) or `RetrieveAndGenerate` (the rollback, `generationPath=retrieve-and-generate`, D-100). 1 question uses 1 cap unit, whatever the number of calls (D-180). | Implemented | `src/modules/router/router.ts` (`steps`), `src/adapters/bedrock/s3-vectors-retrieval.ts`, `src/adapters/bedrock/converse-generation.ts` + their `.test.ts`, `src/modules/router/router.test.ts` |
| FR-RET-05 | Expose answer generation behind a single `AnswerGenerationPort` with **two selectable production adapters** (`S3VectorsRetrieval`, `ConverseGeneration`) chosen by `GENERATION_PATH` (default `converse`, D-180); both pass one seam suite (D-68, D-100). | Implemented | `src/modules/ports/answer-generation-port.ts`, `src/compose.ts`, `src/adapters/bedrock/answer-generation-seam.test.ts`, `tests/fitness/adapters.fitness.test.ts` ("AnswerGenerationPort is a real seam: 2 production adapters") |
| FR-RET-06 | Allow retrieval breadth (top-k) to be configured without a code change, defaulting to **12** results. | Implemented | `src/adapters/bedrock/knowledge-base-retrieval.ts` (`DEFAULT_NUMBER_OF_RESULTS = 12`), `infra/constructs/query-api-construct.ts` (`numberOfResults` → `NUMBER_OF_RESULTS`), `tests/fitness/stack-ownership.fitness.test.ts` |
| FR-RET-07 | Suppress documents flagged `deprecated: true` from retrieval by default, with an env toggle to disable the filter. | Implemented | `src/adapters/bedrock/knowledge-base-retrieval.ts` (`notEquals {key:'deprecated', value:true}`), `src/adapters/bedrock/knowledge-base-retrieval.test.ts` |
| FR-RET-08 | Decompose compound questions into sub-queries natively (`QUERY_DECOMPOSITION`) when enabled. | Partial | `src/adapters/bedrock/s3-vectors-retrieval.ts` (`queryDecomposition`), `src/compose.ts`; **default OFF and unmeasured** (`docs/14_rag_quality_roadmap.md` R2). Only on the rollback path `retrieve-and-generate`; the default Converse path has no decomposition (D-180). |
| FR-RET-11 | Rerank retrieved passages before generation. | Partial | Only on the Converse path, the default (D-180), and only with `rerankerModelArn` set (D-100): `src/adapters/bedrock/converse-generation.ts`, `src/adapters/bedrock/client.ts` (`RERANK_REGION`, eu-central-1). Off by default, because eu-west-1 has no Rerank (ADR-0015 amendment). Ticket 21 measures it. |

---

## 4. Answering, grounding & the API contract (`FR-ANS`)

| ID | The system shall… | Status | Grounded in |
|---|---|---|---|
| FR-ANS-01 | Route **every** answer through the **single `AnswerPolicy.finalise`**, the only grounding check (D-49), so no path can ship ungrounded. | Implemented | `src/modules/answering/answer-policy.ts`, `src/modules/answering/answer-policy.test.ts`, `src/modules/router/router.ts`<br>**How we know:** Test: `src/modules/serving/handler.test.ts` "refuses an ungrounded generated answer through one Answer policy grounding check (D-49)". |
| FR-ANS-02 | Return a **graceful refusal** - `"I couldn't find a grounded answer in the docs."` as a 200 with `refused: true` - rather than a guess or a block page (invariant R1). A guardrail block of the question is also a 200 `refused: true`, with its own text `GUARDRAIL_BLOCK_TEXT` (D-155); the chat shows it under the title "Outside what I can answer", chosen by an exact match of that text (contract `guardrailBlockText`, pinned on both sides). | Implemented | `src/modules/answering/answer-policy.ts` (`REFUSAL_TEXT`), `src/modules/serving/handler.ts`, `scripts/smoke.mjs`<br>**How we know:** Test: `src/modules/answering/answer-policy.test.ts` "refuses gracefully (not a block) when ungrounded (ADR-0008)"; `src/modules/serving/handler.test.ts` "returns 200 with refused=true when ungrounded". Live 11-18: "An out-of-corpus question is refused." |
| FR-ANS-03 | Enforce contextual grounding through a Bedrock Guardrail configured **BLOCK-only**, at a configurable threshold (default `0.7`). | Implemented | `infra/constructs/query-api-construct.ts` (`filtersConfig: [{type:'GROUNDING', threshold: 0.7, action:'BLOCK', enabled:true}]`), `tests/fitness/query-api.fitness.test.ts` ("synthesizes the Guardrail GROUNDING filter with Action BLOCK"), `src/adapters/bedrock/guardrails-grounding.ts` |
| FR-ANS-04 | Convert a **grounded non-answer** ("I couldn't find this in the docs") into a deterministic refusal via an answerability judge, failing **open** on judge outage. The judge runs on every grounded answer, because every answer is generated (D-53). | Implemented | `src/modules/answering/answer-policy.ts`, `src/adapters/bedrock/bedrock-answerability.ts` + `.test.ts`, `docs/adr/0008-…md` (2026-07-28 amendment, live-verified 3/3) |
| FR-ANS-05 | Return only citations that **resolve to a real retrieved passage**, de-duplicated by content, and refuse when no citation resolves (invariant C1). | Implemented | `src/modules/answering/answer-policy.ts` (`resolveCitations`), `src/modules/answering/answer-policy.test.ts`, `docs/04_domain_model.md` (C1)<br>**How we know:** Test: `src/modules/serving/handler.test.ts` "returns 200 with an answer for a question"; `src/modules/answering/answer-policy.test.ts` "returns a grounded answer with resolved citations when the grounding check passes". Live 11-18: "A grounded question gets a cited answer." |
| FR-ANS-06 | Return a **response v2 envelope** on every `/query` response - `lane`, `latencyMs`, `traceId`, plus `degraded` (always `false`, D-53), `contextUsagePercent` and `index: { updatedAt, stale, partial }` (D-75) on answers. | Implemented | `src/modules/serving/handler.ts`, `src/modules/serving/handler.test.ts`, `scripts/smoke.mjs` (asserts the envelope) |
| FR-ANS-07 | Map typed domain errors exhaustively to HTTP-style statuses (429 cost, 503 operator pause, 502 backend, 504 timeout; the edge returns 400 for invalid input) and **never throw across a module boundary**. | Implemented | `src/modules/serving/handler.ts` (`statusForError` + `assertNever`), `src/core/result/result.ts`, `tests/fitness/no-aws-in-core.fitness.test.ts` |
| FR-ANS-08 | Validate and bound request input at the edge - non-empty `text` ≤ 4000 chars (the grounding check sees at most the first 1,000; `QUERY_MAX_CHARS` in `src/adapters/bedrock/guardrails-grounding.ts`), a required client-supplied idempotency key ≤ 256 chars, JSON-object body. | Implemented | `src/adapters/serving/lambda-handler.ts`, `src/adapters/serving/lambda-handler.test.ts`<br>**How we know:** Test: `src/adapters/serving/lambda-handler.test.ts` "rejects a missing idempotency key with 400", "rejects text over the max length with 400". Live 11-18: the Bruno run passed "400 on a missing idempotency key" (step 9). |
| FR-ANS-09 | Answer **multi-turn follow-ups** using earlier turns as context. | Partial | Built (D-120, D-122; on the default Converse path, D-180). Live in dev on `RetrieveAndGenerate`: the stale-id retry (deploy 11) and a real follow-up (2026-11-26). Open: a live follow-up on the Converse path, an expired id, the exact Bedrock error text, mode `secret-header`. Evidence in the list "FR-ANS-09 evidence" below this table. |
| FR-ANS-10 | Stream generated answers to the client. | Planned | Precluded by the API Gateway REST requirement (ADR-0019); no code |
| FR-ANS-11 | Answer from a stale, never-synced or unreadable index and say so: every answer and Refusal carries `index: { updatedAt, stale, partial }`; only the operator pause blocks (503 `freshness/paused`). `stale` is true when `updatedAt` is `null` or older than `indexWarnAfterHours` (default 48) (D-75). | Implemented | `src/modules/router/router.ts`, `contracts/query-response.contract.json` (`indexFields`), `tests/fitness/query-response-contract.fitness.test.ts`, `frontend/packages/rag-chat-core/src/answer-view.ts` (the index age the UI shows)<br>**How we know:** Test: `src/modules/serving/handler.test.ts` "answers from a stale index and marks it stale", "answers from a partial index and marks it partial"; `frontend/packages/rag-chat-core/test/answer-view.test.ts` "warns when the index is stale". Not yet proven: a completed real sync, then 48 hours without one. |
| FR-ANS-12 | Refuse a question that looks like a **prompt attack** (200 `refused: true` with `GUARDRAIL_BLOCK_TEXT`), and mask 6 types of personal data in an answer. Names, emails, phones and usernames are not masked (D-99, D-118, D-125; D-125 in dev since 2026-11-25). On the default Converse path the same guardrail runs in the Converse call (D-180). | Implemented | `infra/constructs/query-api-construct.ts` (`InputOutputGuardrail`, `OUTPUT_PII_ENTITIES`), ADR-0008; see NFR-SEC-15 and NFR-SEC-17<br>**How we know:** Test: `src/modules/serving/handler.test.ts` "refuses a question the input guardrail blocked, and audits the guardrail kind (ticket 15)"; `tests/fitness/guardrail-version.fitness.test.ts` "masks PII in the answer (ANONYMIZE on output only) and carries no grounding filter", "does not mask NAME, EMAIL, PHONE or USERNAME, and still masks the other 6 entities (D-125)". Live: a prompt attack was refused on deploy 8 ([verification](../archive/verification-2026-11-18.md) 2.6). Live 11-26: a prompt attack was refused, and the audit trace is `guardrail-intervened/input` (D-108); an offline `ApplyGuardrail` call masked the card, address and NI number. Not yet proven: output masking in a live answer (that answer was refused by grounding, D-163 item D5), and a live block on the Converse path (test: `src/adapters/bedrock/converse-generation.test.ts`). |

**FR-ANS-09 evidence** (D-120, D-122):

- **How it works:** a follow-up sends `x-rag-session-id`. On the default Converse path, `ConverseGeneration` reads the
  last 3 turns from `ConversationTable` (TTL 24 h) and rewrites the question into a standalone one for retrieval (D-180).
  On the rollback path, `RetrieveAndGenerate` continues the Bedrock session.
- **Mode `secret-header`:** the session is sealed for 1 signed-in user.
- **Code:** `src/adapters/serving/lambda-handler.ts` (`SESSION_HEADER`), `src/modules/serving/session-binding.ts`,
  `src/adapters/bedrock/s3-vectors-retrieval.ts`, `src/adapters/bedrock/converse-generation.ts`,
  `src/adapters/dynamo/dynamo-conversation-store.ts`, `frontend/packages/rag-chat-core/src/conversation.ts`.
- **Tests:** `src/modules/router/router.test.ts` "hands the caller session to generation and returns the session
  the turn ended in", "another user's token starts a new session: 200, never a 4xx, and the mismatch is in the audit
  record"; `frontend/packages/rag-chat-ui/test/useRagConversation.test.tsx`.
- **Live, deploy 11 (2026-11-19):** a made-up id in `x-rag-session-id` answered 200 with a new session and
  `sessionRestarted: true` ([owner checklist](../owner-checklist.md) row 8.3, D-122).
- **Live 11-26:** a real follow-up continued the session of turn 1 (`sessionRestarted: false`). A bogus id again
  started a new session with status 200.
- **Open:**
    - An expired session id.
    - Bedrock's exact error text: the audit record has no `errorDetail` after a successful retry.
    - The user binding in mode `secret-header` (owner checklist row 8.5; dev runs mode `none`).
- **Limit:** on the Converse path, 2 requests at the same moment in 1 session: the last write wins and 1 turn drops (D-180).

---

## 5. Evaluation & feedback (`FR-EVAL`)

| ID | The system shall… | Status | Grounded in |
|---|---|---|---|
| FR-EVAL-01 | Maintain a **categorized golden set** (factual / exact-identifier / multi-hop / refusal) of real questions with expected sources. | Partial | `eval/golden_set.json` - **9-case starter** over `sample-corpus/`; target is ~100–150 owner-curated real cases (`eval/README.md`, ticket 13) |
| FR-EVAL-02 | Score **retrieval accuracy** deterministically: does the expected source document appear among the cited sources? | Implemented, through `/query` only (D-83). The `deprecated != true` filter is pinned in `knowledge-base-retrieval.test.ts` | `eval/scoring.py` (`citation_hit`), `eval/live-runner.mjs`, `eval/tests/test_scoring.py` |
| FR-EVAL-03 | Score **refusal correctness** - an out-of-corpus query must refuse rather than answer - and report an un-exercised refusal case as a failure rather than silently passing. | Implemented | `eval/scoring.py` (`score_case`, `Observation.refused is None` ⇒ fail), `eval/score.py` |
| FR-EVAL-04 | Aggregate per-category accuracy against configurable **bars** and exit non-zero when any barred category falls below its bar (the CI regression gate). | Implemented | `eval/scoring.py` (`aggregate`), `eval/bars.json`, `eval/score.py` (`return 0 if report['passed'] else 1`) |
| FR-EVAL-05 | Run the golden set **end to end against a deployed `/query`** (router + generation + grounding + AnswerPolicy), scoring citation source and refusal, per category against `eval/bars.json`. It checks no keyword. | Partial: the bars are placeholders (FR-EVAL-10) | `eval/run_live_eval.mjs`, `eval/live-runner.mjs`, `package.json` (`eval:live`) |
| FR-EVAL-06 | Judge **answer quality** (faithfulness, answer relevancy, context precision/recall) with a judge. | Partial | `eval/builtin_judges.py` calls the AgentCore Evaluations built-in judges (Faithfulness gates a case at 0.75 or lower; Correctness, relevance and the Refusal label are reported), opt-in with `score.py --judge agentcore` (D-155), `eval/tests/test_builtin_judges.py`. Not calibrated against human labels; no context precision or recall (`docs/14_rag_quality_roadmap.md` R5) |
| FR-EVAL-07 | Run the eval gate as a **blocking CI job** on every change. | Partial | `.gitlab-ci.yml` `eval-gate` (validate stage) proves the gate fails on a below-bar fixture, and scores `$EVAL_OBSERVATIONS` when set. No pipeline runs the live golden set per change. |
| FR-EVAL-08 | Capture per-answer **user feedback** (`POST /feedback` with `traceId`, `up`/`down`, optional comment, and on `down` an optional category of 4 keys) into a durable store for eval harvesting, never affecting the answer path. | Implemented | `src/modules/serving/feedback-handler.ts` + `.test.ts`, `src/adapters/dynamo/dynamo-feedback.ts`, `infra/retrieval-stack.ts` (`FeedbackTable`), `infra/constructs/query-api-construct.ts`<br>**How we know:** Test: `src/modules/serving/feedback-handler.test.ts` "records a valid up-vote and returns 200", "400s a missing traceId". Live 11-18: the Bruno run (step 9) passed the feedback request with a captured `traceId`. |
| FR-EVAL-09 | Provide a **deploy smoke test** asserting the live contract: grounded question → cited un-refused answer with the v2 envelope, out-of-corpus → honest refusal, missing idempotency key → rejected. | Implemented | `scripts/smoke.mjs`, `package.json` (`smoke`) |
| FR-EVAL-10 | **Answer quality.** A change ships only if every barred golden-set category meets its bar in `eval/bars.json` (table "Answer-quality bars" below). | Partial; **open, owner: the project owner** (golden set and bar calibration) | `eval/bars.json`, `eval/scoring.py` (`aggregate`), `eval/live-runner.mjs`, ADR-0002 |

**Answer-quality bars** (FR-EVAL-10; source: `eval/bars.json`).

| Category | Bar |
|---|---|
| `factual` | 0.8 |
| `exact-identifier` | 0.9 |
| `multi-hop` | 0.6 |
| `refusal` | 1.0 |

- **CI gate:** the bars are the CI regression gate (FR-EVAL-04).
- **Live eval:** FR-EVAL-05 gates per category on the same file, and exits 2 on an inconclusive run. It has no overall floor.
- **Placeholders:** the bars must be calibrated against the owner-curated golden set (FR-EVAL-01) before they gate launch.
- **Judges:** faithfulness and relevance scoring is Partial (FR-EVAL-06): `eval/builtin_judges.py` runs the built-in judges, opt-in (D-155).

---

## 6. Frontend & UX (`FR-UX`)

| ID | The system shall… | Status | Grounded in |
|---|---|---|---|
| FR-UX-01 | Serve a **query console** at `GET /` from a data-free Lambda on the same API, so it shares the API's one URL (ADR-0019). Dev only: the production template has no `GET /` and no `UiFn`. | Implemented | `infra/constructs/query-api-construct.ts` (`UiFn`), `infra/ui/handler.mjs`, `tests/fitness/query-api.fitness.test.ts` ("serves the console on GET / from a data-free UI Lambda"), `tests/query-console.test.ts`<br>**How we know:** Live 11-18: the Bruno run reached the dev console (step 9). |
| FR-UX-02 | Provide a **framework-agnostic client** for `/query` and `/feedback` that never throws, returning a discriminated result instead. | Implemented | `frontend/packages/rag-chat-core/src/client.ts`, `frontend/packages/rag-chat-core/test/client.test.ts` |
| FR-UX-03 | Keep a **standalone chat app** (Vite SPA) as a local dev harness that asks questions and renders grounded answers with citations. Not hosted. | Implemented | `frontend/apps/standalone/` |
| FR-UX-04 | Ship the same experience as a **Backstage plugin** for embedding in the internal developer portal. | Partial | `frontend/packages/backstage-plugin-rag/`; not yet verified in a real Backstage host<br>**How we know:** Test: `frontend/packages/backstage-plugin-rag/test/plugin.test.ts` "registers the classic plugin with id rag and exports the widget and the page". Not yet proven: an install in a real Backstage host. |
| FR-UX-05 | Render each citation with its **number and its title as a link** to the source. The card shows no snippet and no freshness date, and the answer has no footer chips (D-119); `modifiedAt` and `snippet` stay in the wire type. | Implemented | `frontend/packages/rag-chat-ui/src/CitationCard.tsx`, `frontend/packages/rag-chat-core/src/answer-view.ts` (`toCitationView`), `frontend/packages/rag-chat-core/test/answer-view.test.ts`, `frontend/packages/rag-chat-ui/test/RagChat.test.tsx` |
| FR-UX-06 | Let a user **report a problem** with an answer (👍/👎 plus an optional category and a comment) from the UI. | Implemented | `frontend/packages/rag-chat-ui/src/FeedbackControl.tsx`, `frontend/packages/rag-chat-ui/test/RagChat.test.tsx` |
| FR-UX-07 | Show the `related` links of a grounded answer as a plain "Related pages" list after the citations; not on refusals (D-160). | Implemented | `frontend/packages/rag-chat-ui/src/AnswerView.tsx` (`AnswerView`), `frontend/packages/rag-chat-core/src/answer-view.ts` (`toAnswerView`), `frontend/packages/rag-chat-ui/test/RagChat.test.tsx`, `frontend/packages/backstage-plugin-rag/test/RagChatWidget.test.tsx` |
| FR-UX-08 | Show the kill switch as its own error title, "Service paused", not "Daily limit reached" (D-159). | Implemented | `frontend/packages/rag-chat-core/src/types.ts` (`errorTitle`, `errorTone`), `frontend/packages/rag-chat-core/test/contract.test.ts`, `frontend/packages/rag-chat-core/test/answer-view.test.ts` |
| FR-UX-09 | In the Backstage **backend plugin**, check sign-in before a question goes to the API. Limit `/query`: per user, 1 question in flight and 10 a minute (burst 5); in total, 18 in flight. Retry a gateway 500 once, then return 503 (D-90 to D-93, D-139, D-141). | Implemented | `frontend/packages/backstage-plugin-rag-backend/src/router.ts` (`MAX_IN_FLIGHT_PER_USER`, `MAX_IN_FLIGHT_TOTAL`, `BUCKET_BURST`, `STILL_BUSY`)<br>**How we know:** Test: `frontend/packages/backstage-plugin-rag-backend/test/router.test.ts` "no credential gets 401 and the RAG API is not called", "allows 1 question in flight per user: a 2nd gets 429 with Retry-After: 5; another user still passes", "allows a burst of 5 per user, then 429; 1 more token every 6 s (10/min)", "caps the questions in flight at 18 in total: the 19th user gets 429", "a second gateway 500: 503 with Retry-After 5 and a contract kind". Not yet proven: an install in a real Backstage host. |

---

## 7. Cost control, access & operations (`FR-OPS`)

| ID | The system shall… | Status | Grounded in |
|---|---|---|---|
| FR-OPS-01 | Enforce an **org-wide daily query-count cap**: a strongly consistent kill-switch read, then 1 atomic conditional counter update, with no per-team logic (D-138). | Implemented in code; live proof pending | `src/adapters/dynamo/dynamo-cost-guard.ts`, `src/adapters/dynamo/dynamo-cost-guard.test.ts`, ADR-0005/0007<br>**How we know:** Test: `src/adapters/dynamo/dynamo-cost-guard.test.ts` "blocks when the org-wide daily cap is reached", "uses a fresh counter key after UTC day rollover". Live 11-18: "The daily cap blocks questions past 10." The cap values are in NFR-SCALE-03. |
| FR-OPS-02 | Provide a **kill-switch** that blocks all cost-incurring query paths immediately when engaged, returning `429`. | Implemented | `src/adapters/dynamo/dynamo-cost-guard.ts`, `docs/RUNBOOK.md` §"Emergency stop"; live-proven in dev |
| FR-OPS-03 | Count every fresh guarded retrieval/generation execution, including a repeated client request key; retain that key only as audit correlation. | Implemented in code (no transaction, D-138); live proof pending | `src/modules/serving/handler.test.ts`, `src/modules/router/router.test.ts`, ADR-0007 amendment |
| FR-OPS-04 | Trip the kill-switch automatically when the **monthly AWS Budgets** threshold is breached (Budgets → SNS → circuit-breaker Lambda). The daily budget only alerts OpsAlerts (D-84). | Implemented | `infra/constructs/cost-control-construct.ts`, `tests/circuit-breaker.test.ts`, `tests/fitness/cost-controls.fitness.test.ts` (D-84 monthly budget and alert-only daily budget) |
| FR-OPS-05 | **Audit every `/query` request** - including ones rejected at the edge - with timestamp, source IP, query text, tier, outcome, status, error kind, `traceId`, `latencyMs`, `retrievalTrace` (D-76) and cited URIs, to a CloudWatch log group with 1 month of retention. Answered requests fail closed on the audit write; rejected requests log best effort (ADR-0019). | Implemented | `src/modules/serving/handler.ts`, `src/adapters/serving/lambda-handler.ts`, `src/adapters/cloudwatch/cloudwatch-audit-log.ts` + tests; ADR-0019<br>**How we know:** Test: `src/modules/serving/handler.test.ts` "answers an identifier query in the answer lane and audits it". Live 11-18: "Every outcome is audited." |
| FR-OPS-06 | Keep `/query` and `/feedback` on a **public REST API with no resource policy** and no IP allowlist (ADR-0019), with throttling, reserved concurrency and the daily cap as the only bounds. | Implemented | `infra/constructs/query-api-construct.ts`, `tests/fitness/query-api.fitness.test.ts` |
| FR-OPS-07 | Raise **operational alarms** to a shared SNS topic for API 5xx, query-Lambda errors/throttles/p95 duration, the sync schedule DLQ, sync failures, KB per-document ingestion failures, and circuit-breaker errors. | Implemented | `infra/constructs/ops-alarm.ts`, `infra/constructs/query-api-construct.ts`, `infra/constructs/python-export-lambda.ts`, `infra/constructs/s3-vectors-kb-construct.ts`, `tests/fitness/observability.fitness.test.ts`. The topic gets an email subscription only when context `opsAlertEmail` is set, and AWS must confirm it (`infra/ingestion-stack.ts`) |
| FR-OPS-08 | Let an operator **force a corpus re-ingest** and **roll back** a deployment via documented procedures. | Implemented | `docs/RUNBOOK.md` §"Re-ingest / refresh the corpus", §"Rollback" |
| FR-OPS-09 | Deploy production **only through CI** behind a manual-approval gate showing `cdk diff`; laptops deploy dev only. | Partial | `.gitlab-ci.yml` (`deployment:review`, `deployment:production`, both manual), `scripts/deploy-production.ts`, `infra/production-deploy-guard.ts`, `DEPLOYER.md`. The pipeline has not run yet. |
| FR-OPS-10 | Let an operator **pause all answers** for an urgent withdrawal (HTTP 503 `freshness/paused`). Resume works only after the operator records that the withdrawn content is gone (D-26, D-42, D-75). | Implemented | `scripts/freshness-control.ts` (`controlCommand`), `src/adapters/dynamo/dynamo-freshness-gate.ts`, `docs/RUNBOOK.md` ("Urgent withdrawal pause")<br>**How we know:** Test: `tests/freshness-control.test.ts` "latches pause with an operator and reason", "refuses resume unless every evidence projection was verified and recorded"; `src/modules/serving/handler.test.ts` "returns 503 while an urgent withdrawal is paused". Live 11-18: "The operator pause blocks answers." |
| FR-OPS-11 | Ship a **Bruno collection** of 9 requests, so a person can call the deployed API by hand (`bruno/README.md`; no D- entry). | Implemented | `bruno/rag-system/`, `bruno/README.md`<br>**How we know:** Test: `tests/bruno-collection.test.ts` "finds the 9 requests", "names every public route of the serving handler". Live 11-26: the 8 requests of that day ran against dev; 7 passed and the wrong-proxy-secret request was skipped (mode `none`), 22 of 22 assertions. The thumbs-down request (D-167) was added after that run. Not yet proven: the wrong-proxy-secret request in mode `secret-header`; the thumbs-down request live. |

---

## 8. Acceptance criteria (top requirements)

The requirements whose failure would most directly break the product charter
("high-accuracy, grounded, cited answers, safely and affordably").

### FR-ING-02 — SHA-gated idempotent writes
- Given a document whose bytes are unchanged since the last run, the sync reports it as `unchanged` and issues **no** S3 `PutObject` for body or metadata file.
- Given a cosmetic-only change (CRLF, trailing whitespace, front-matter-only edit), the body object is **not** rewritten.
- Given a genuine content change, exactly one body write and one metadata file write occur, and the manifest records the new content SHA.
- *Verified by:* `ingestion/tests/test_manifest.py`, `ingestion/tests/test_sync.py`.

### FR-ING-03 — Tombstones
- Given a document present in the previous manifest and absent from the current listing, its S3 object, its metadata file and all exact-index rows it owned are deleted.
- Given a document that exists but failed to fetch this run, it is **preserved**, not tombstoned.
- No delete touches an identifier key another live document still owns.
- *Verified by:* `ingestion/tests/test_sync.py`, `ingestion/tests/test_confluence_sync.py`.

### FR-IDX-01 — Pinned chunking & embedding parameters
- The synthesized KB declares `amazon.titan-embed-text-v2:0`, dimension 1024, float32.
- The data source declares `SEMANTIC` chunking with `maxTokens: 512`, `bufferSize: 1`, `breakpointPercentileThreshold: 95`.
- A change to these parameters is caught by the fitness test rather than silently drifting.
- *Verified by:* `tests/fitness/stack-ownership.fitness.test.ts`.

### FR-RET-01 — Deterministic classification
- A query containing `PROJ-1234`, `*_flag`, `/api/route`, or `group/repo` carries the matched identifiers.
- Every query classifies as `answer` with `mode: 'answer'` (D-53).
- Classification never calls AWS.
- *Verified by:* `src/modules/router/classifier.test.ts`.

### FR-RET-02 / FR-RET-03 — Exact lookup fails soft; hits become related links
- An `ExactLookupPort` failure does not stop the question: the answer ships without `related`, and the audit record carries `lookupFault` (D-98).
- An exact hit the answer does not cite appears in `related` as `{ title, url }`, never as a citation.
- *Verified by:* `src/modules/router/router.test.ts`.

### FR-RET-05 — Retrieval is a real seam
- Both `S3VectorsRetrieval` and `ConverseGeneration` implement `AnswerGenerationPort` and are selected by `GENERATION_PATH` (default `converse`, D-180); an unknown value throws at cold start. On the Converse path, `RETRIEVAL_MODE` selects the hybrid or the semantic retriever.
- No module outside `src/adapters/**` imports an AWS SDK package.
- *Verified by:* `tests/fitness/adapters.fitness.test.ts`, `tests/fitness/no-aws-in-core.fitness.test.ts`, `src/compose.test.ts`.

### FR-RET-07 — Deprecation suppression
- Both `Retrieve` and `RetrieveAndGenerate` send `filter: { notEquals: { key: 'deprecated', value: true } }` unless `SUPPRESS_DEPRECATED=false`.
- Every indexed document carries a `deprecated` attribute, so the `notEquals` filter cannot drop live documents for a missing key.
- *Verified by:* `src/adapters/bedrock/knowledge-base-retrieval.test.ts`, `ingestion/common/metadata.py` + `ingestion/tests/test_common.py`.

### FR-ANS-01 / FR-ANS-02 — One grounding gate, graceful refusal
- Every answer passes through `AnswerPolicy.finalise(query, answerText, evidence)` before leaving the Router.
- Empty answer text, zero passages, or zero resolvable citations produce the canonical refusal **before** any Guardrails call.
- A refusal is HTTP 200 with `refused: true` and an empty `citations` array - never a 4xx/5xx and never a block page.
- *Verified by:* `src/modules/answering/answer-policy.test.ts`, `src/modules/serving/handler.test.ts`, `scripts/smoke.mjs`.

### FR-ANS-03 — Grounding enforced BLOCK-only
- The synthesized Guardrail carries a `GROUNDING` filter with `action: 'BLOCK'` and `enabled: true` (never detect-only).
- `GroundingPort.check` is called with **all three** inputs - query, answer, evidence - because contextual grounding rejects a call omitting the query (live finding, ADR-0008, 2026-06-23).
- The runtime adapter fails closed on a detected GROUNDING block even if the guardrail config drifts.
- *Verified by:* `tests/fitness/query-api.fitness.test.ts`, `src/adapters/bedrock/guardrails-grounding.test.ts`.

### FR-ANS-04 — Deterministic refusal (answerability judge)
- After grounding passes, a model-generated answer is classified ANSWERED / NO_ANSWER; only an explicit NO_ANSWER refuses.
- A judge backend failure **fails open** - the already-grounded answer ships.
- The judge runs on every grounded answer when it is wired, because every answer is generated (D-53).
- The out-of-corpus revenue case refuses on repeated runs (measured 3/3; `eval:live` refusal 2/2 across runs).
- *Verified by:* `src/adapters/bedrock/bedrock-answerability.test.ts`, `src/modules/answering/answer-policy.test.ts`, ADR-0008 amendment.

### FR-ANS-05 — Citation integrity (C1)
- A citation whose `passageRef` does not resolve to a passage is dropped and never returned.
- Content-identical sources (same `sourceUri` + `title` + `text`) appear at most once.
- If no citation resolves, the answer refuses rather than shipping uncited.
- *Verified by:* `src/modules/answering/answer-policy.test.ts`.

### FR-ANS-06 — Response v2 envelope
- Every response - answer **and** error - carries `lane`, `latencyMs`, `traceId`.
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
- A non-refusal case passes only when it is not refused and the expected source is cited. No keyword check exists.
- The runner gates per category on `eval/bars.json` (placeholders). A category below its bar exits 1. A run with a case that gave no answer is inconclusive and exits 2.
- *Verified by:* `eval/tests/` (live-runner tests); no live run is recorded yet.

### FR-OPS-01 / FR-OPS-03 — Org-wide cap and paid attempts
- Authorization is 2 calls, no transaction (D-138): a strongly consistent `GetItem` on the kill-switch item, then 1 conditional `UpdateItem` on the day counter (`count < cap`).
- `engaged` present and not exactly `false` returns `blocked/kill-switch` and does not touch the counter; `ConditionalCheckFailedException` on the counter returns `blocked/cap`.
- A non-positive cap blocks before any call. A failed kill-switch read, or an ambiguous counter failure (500, timeout), returns typed unavailable and never starts retrieval. Only a throttled counter update is retried in code (full jitter, at most 2 retries).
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

| Area | Implemented | Partial | Planned | Unverified | Total |
|---|---:|---:|---:|---:|---:|
| Ingestion (`FR-ING`) | 9 | 4 | 0 | 0 | 13 |
| Indexing (`FR-IDX`) | 4 | 0 | 0 | 0 | 4 |
| Retrieval (`FR-RET`) | 7 | 2 | 0 | 0 | 9 |
| Answering (`FR-ANS`) | 10 | 1 | 1 | 0 | 12 |
| Evaluation (`FR-EVAL`) | 5 | 5 | 0 | 0 | 10 |
| Frontend (`FR-UX`) | 8 | 1 | 0 | 0 | 9 |
| Cost/Access/Ops (`FR-OPS`) | 10 | 1 | 0 | 0 | 11 |
| **Total** | **53** | **14** | **1** | **0** | **68** |

---

## 10. Where requirements are undefined or contradict the code

1. **Answer quality is defined only by placeholder bars (FR-EVAL-10).** Open.
    - `eval/` scores retrieval hit and a binary refusal flag (`eval/scoring.py`).
    - The AgentCore judges score faithfulness, correctness and relevance, but are not calibrated (`eval/builtin_judges.py`).
    - Context recall has no scorer.
    - The bars in `eval/bars.json` are placeholders until the owner calibrates them against the real golden set.
2. **The golden set does not cover the real corpus.** 28 starter cases over `sample-corpus/` and the Confluence samples in `sample-confluence/` (D-179, D-180) versus a stated target of ~100–150 owner-curated cases (`eval/golden_set.json`, ticket 13). Every quality claim in the docs rests on those 28 cases.
3. **Capabilities that are switched off by default.** Confluence export and the 2 Step Functions sync machines are built. They stay inert until `confluenceSpaces` / `gitlabProjects` are set (`infra/ingestion-stack.ts`).
4. **The corpus is text only.** No requirement covers images or attachments (ticket 62).
5. **No requirement covers per-user identity, per-document authorization, or PII handling of stored data.**
    - ADR-0019 and ADR-0010 defer identity and ACLs on purpose.
    - The input-output guardrail masks 6 types of personal data in answers (D-99, D-118, D-125).
    - No requirement covers PII in the corpus, in query text (written verbatim to the audit log), or in feedback comments.
    - `docs/system/data-flow-inventory.md` lists where personal data goes.

---

## 11. Not required (by decision)

These are left out on purpose. Adding one starts with a new decision.

- **Jira.** There is no Jira source. Source: D-47; `tests/no-live-tier.test.ts` keeps it out.
- **Document-level access control.** Only employee-readable pages are indexed instead. Source: ADR-0010, AGENTS.md rule 7.
- **Webhooks or real-time sync.** The owner decided that 1 batch update a day is enough (plan decision OD8).
  The code syncs more often: twice a day, at 03:00 and 12:00 UTC (D-39, D-137).
  A webhook adds a public route and a GitLab Premium dependency. Source: Owner 2026-11-18, spec "Out of Scope".
- **Per-team cost.** The cost cap is org-wide only. Source: ADR-0005, AGENTS.md rule 6.
- **IP allowlist.** There is none. Source: D-48, ADR-0019; `query-api.fitness.test.ts` "keeps no allowedCidrs or aws:SourceIp gate in code, scripts or deployment config".
- **Non-EU models.** `global.` and non-EU profiles are refused at deploy. Source: D-45, AGENTS.md rule 1.
- **Attachments.** Attachments are not exported. Source: D-71; `tests/no-attachment-extraction.test.ts`.

### Future work, not MVP

The owner wants these after the MVP (owner, 2026-11-26). Each one starts with a new decision.

- **Attachments and images.** Index Confluence attachments and the images in pages. Today the exporter
  writes page text only (D-71), and the Bedrock default parser drops images and keeps only their alt text
  (D-179). This reverses D-71 and needs a parser choice (a parsing configuration is a one-way door, D-22).
- **An MCP server.** Let coding tools ask the corpus through the Model Context Protocol. The earlier
  decisions are D-152 (only our own server), D-154 (later, Cursor and Kiro first) and D-162 (on AgentCore Gateway).

---

## 12. How the system compares with common RAG practice

RAG (retrieval-augmented generation) means: find the passages that match a question, then let a
model write the answer from them. The retrieval is close to "naive RAG"; the answering is not.

| Stage | Ours | Common practice | Open ticket |
|---|---|---|---|
| Retrieval | Hybrid search: the question is embedded once, and 1 S3 Vectors query merges a keyword (BM25) and a vector ranking with RRF. The top 12 passages go on (D-180). Chunking is `SEMANTIC` (ADR-0021). | Hybrid (keyword plus vector) search; see [alternatives and cost](alternatives-and-cost.md#accuracy-evidence). | Ticket 21: measure reranking and query decomposition against today's path |
| Reranker | None by default. The Converse path reranks only when `rerankerModelArn` is set (D-100, D-180). | A reranker re-orders passages by relevance (Anthropic, Contextual Retrieval, 2024). | Ticket 21 |
| Follow-up questions | The last 3 turns are kept for 24 h, and a follow-up is rewritten into a standalone question for retrieval (D-180). The rollback path continues a Bedrock session (D-120). | n/a | none |
| Answering | An exact-ID lookup adds related links. Deprecated documents are filtered out. A cite-or-refuse gate runs 1 grounding check and an answerability judge. | "Naive RAG" answers from whatever it retrieved. | none |
| Visibility and brakes | Every answer shows the index age. An audit record keeps the retrieval trace. Hard cost brakes stop a runaway bill. | Often absent `[VERIFY]`. | none |
| Evaluation | Not yet measured against a golden set. | A measured golden set (ADR-0002). | Tickets 13 and 42 |

The AWS best-practices check ([aws-best-practices-2026-11-18.md](../aws-best-practices-2026-11-18.md))
covers the deployed system.
