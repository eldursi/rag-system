# Functional requirements

This page lists what the RAG system must do, grouped by capability. The owner, the developer and the deployer read it to check what is built, what is proven and what is open.
The other requirement list is [non-functional requirements](non-functional-requirements.md).

Each requirement has a stable ID, 1 sentence that says what the system must do, its status, and 2 short lines:
how the system meets it, and the evidence (a test path, a D- number or an ADR). The status comes from the code and
tests, not from plans.

| Status | Meaning |
|---|---|
| `Implemented` | The code exists, and tests or recorded live evidence exercise it. |
| `Partial` | The code exists, but a material part is missing, off by default or never run against a real source. |
| `Planned` | Only a plan, roadmap or ADR describes it. No code exists. |
| `Unverified` | The code exists, but the repo has no test or live evidence for it. |
| `Not built (owner decision)` | Left out on purpose. The entry names the decision; a change needs a new decision. |
| `Retired` | No longer applies. The entry names the decision that retired it. |

A status has no qualifier. A limit or a missing proof goes in the evidence line.

- **Engine:** the system deploys 1 engine, the S3 Vectors engine (ADR-0017): `RagIngestionStack` and `RagRetrievalStack`.
- **Code wins:** where a document and the code differ, this page follows the code and the [decision log](../decision-log.md).
- **Stable IDs:** a gap in the numbering is a requirement that no longer applies. Older records cite short IDs (FR-1 to FR-23); the map is in the git history of the old `docs/requirements.md`.
- **Live record:** the evidence line links the dated live record ([live 11-26](../archive/live-proof-2026-11-26.md)) where one exists.
- **Owner pages:** this page links to the page that owns a design instead of repeating it. Sync design: [architecture](architecture.md) and [diagrams](diagrams.md). Source lock: [domain model](../04_domain_model.md). Cost cap: [alternatives and cost](alternatives-and-cost.md). API protection: [architecture](architecture.md).

---

## 1. Ingestion and source sync (`FR-ING`)

- **FR-ING-01** (`Partial`) The system must import Markdown documents only from an explicit allowlist of GitLab projects.
    - How: the bundled `allowed-projects.json` is required, and an empty list is a hard error (`gitlabConfig` in `ingestion/handlers/config.ts`, `loadAllowlist`).
    - Evidence: `ingestion/tests/allowlist.test.ts`, `tests/export-allowlist-synth.test.ts`; seed corpus, 11 of 11 documents. The importer has never run against the company GitLab.
- **FR-ING-02** (`Implemented`) The system must write a document to S3 only when its content changed, so an unchanged document is never embedded again (invariant I1).
    - How: a content SHA gate in the planner and the scope run (`ingestion/core/plan.ts`, `ingestion/core/scope-run.ts`).
    - Evidence: `ingestion/tests/plan.test.ts`, `ingestion/tests/scope-run-batches.test.ts`; [domain model](../04_domain_model.md) (I1).
- **FR-ING-03** (`Implemented`) The system must put a removal marker on a document that left the source, so a removed document is never cited (invariant F1).
    - How: the scope run deletes the S3 object and the metadata file of the document (`ingestion/core/scope-run.ts`).
    - Evidence: `ingestion/tests/plan.test.ts`, `ingestion/tests/gitlab-scope-adapter.test.ts`; [domain model](../04_domain_model.md) (F1).
- **FR-ING-04** (`Implemented`) The system must never treat an unreadable document as a deletion.
    - How: a project or space that cannot be listed is marked unreadable and keeps its documents (D-74). The import ends with `partial: true`. It fails with `ListingUnavailable` and sends 1 email only when every project or space is unreadable.
    - Evidence: `ingestion/tests/scope-run.test.ts`, `ingestion/tests/source-isolation.test.ts`; `ListingUnavailable` in `ingestion/core/errors.ts`.
- **FR-ING-05** (`Retired`) Exact-lookup rows for the identifiers a document declares in its front matter.
    - How: retired with the exact index ([D-268](../decision-log.md#d-268), ADR-0024). The metadata file still carries `identifiers` for evaluation drafting (`ingestion/core/gitlab-content.ts`, `eval/draft_evaluation_set.py`).
    - Evidence: none.
- **FR-ING-06** (`Partial`) The system must import selected Confluence spaces (pages as rendered HTML, into `confluence/`) with the same rules: the SHA gate, removal markers and an error when every space is unreadable.
    - How: `ConfluenceScopeAdapter` (`ingestion/core/confluence-scope-adapter.ts`) with the bundled `allowed-spaces.json`. It is off by default: with context `confluenceSpaces` empty, the importer, data source and alarms exist but no sync branch runs (`infra/ingestion-stack.ts`).
    - Evidence: `ingestion/tests/confluence-scope-adapter.test.ts`, `ingestion/tests/confluence-content.test.ts`. It has never run against real Confluence pages.
- **FR-ING-08** (`Implemented`) The system must write a typed metadata file for each indexed document in the shape the Bedrock S3 connector requires (`title`, `modified_at` in epoch seconds, `deprecated`, source provenance).
    - How: `ingestion/core/metadata.ts`.
    - Evidence: `ingestion/tests/common.test.ts`, `ingestion/tests/metadata-module.test.ts`; proven live in dev.
- **FR-ING-09** (`Implemented`) The system must start 1 Knowledge Base ingestion job for every index request, so a job that failed later heals on the next run.
    - How: IndexSource calls `StartIngestionJob` per request; the importers start no job. Only 1 ingestion job runs across the Knowledge Base at a time. An index request has exactly 5 keys: `source`, `importId`, `snapshotCapturedAt`, `importComplete`, `partial`.
    - Evidence: `infra/constructs/index-source-construct.ts`, `tests/index-source-construct.test.ts`.
- **FR-ING-10** (`Partial`) The system must sync every configured source twice a day with 2 Standard Step Functions machines, as the only sync owners.
    - How: ImportSource runs 1 execution per source, then IndexSource runs 1 execution per index request. Each source has its own schedule, off until `syncSchedulesEnabled` is `true` (`infra/constructs/sync-timing.ts`: `SYNC_SCHEDULE_HOURS_UTC`). Design: [architecture](architecture.md), [diagrams](diagrams.md) section 6, ADR-0022, D-133, D-265.
    - Evidence: `tests/architecture/sync-cadence.architecture.test.ts`, `tests/architecture/stack-ownership.architecture.test.ts`. Dev runs it on the source mock: its live acceptance checks passed on 2026-12-02 and 2026-12-03 ([where it runs](system-map.md#where-it-runs)). It has not run against a real GitLab or Confluence.
- **FR-ING-11** (`Partial`) The system must index only employee-readable GitLab projects and Confluence spaces configured for import.
    - How: restricted content is made employee-readable upstream or excluded (ADR-0010). The allowlists (`loadAllowlist`, `ingestion/aws/allowlist.ts`) enforce the technical part.
    - Evidence: `docs/adr/0010-index-only-employee-readable-corpus.md`; the configuration is the record; no separate approval exists (D-269). No company source is configured yet.
- **FR-ING-12** (`Implemented`) The system must stop citing withdrawn content: a page labelled deprecated without an edit, a confirmed deletion, and an old version whose newer version could not be read.
    - How: the scope run and `ConfluenceScopeAdapter` mark the document; retrieval drops `deprecated` documents (FR-RET-07). A stored document whose new version is held back, also after 3 failed reads, gets `deprecated: true` (spec rule 7, ticket 22).
    - Evidence: `ingestion/tests/plan.test.ts` (rule 7), `ingestion/tests/gitlab-scope-adapter.test.ts` (FR-ING-12), `ingestion/tests/confluence-scope-adapter.test.ts`; [live 11-26](../archive/live-proof-2026-11-26.md); [RUNBOOK](../RUNBOOK.md) "Withdrawn content".
- **FR-ING-13** (`Implemented`) The system must exclude a document it cannot use, raise an alarm, and continue the rest of the sync.
    - How: a document that is not UTF-8, has a malformed metadata file, or has a metadata file over the cap (the importer holds it back at 921 bytes and 30 keys, D-25), or that fails to read in 3 runs, logs `RAG_INGEST_HELD_BACK` (`ingestion/core/plan.ts`, `checkBudget`). A body has no size cap.
    - Evidence: `ingestion/tests/plan.test.ts`, `tests/architecture/sync-alarms.architecture.test.ts`.
- **FR-ING-14** (`Implemented`) The system must split a source that is too large for 1 importer call into projects or spaces, and resume each one after a call stops.
    - How: ImportSource runs 1 Standard child per project or space. The importer returns `more`, `retry`, `complete` or `failed`, and saves the state file after every batch of 25 documents (`BATCH_SIZE` in `ingestion/core/scope-run.ts`). No round cap and no deadline apply; the 12 h ImportSource timeout is the backstop (D-256 to D-262, D-265, ADR-0022).
    - Evidence: `ingestion/tests/scope-worker.test.ts`, `ingestion/tests/scope-run-batches.test.ts`; `infra/constructs/import-batch-steps.ts`.

---

## 2. Chunking, embedding and indexing (`FR-IDX`)

- **FR-IDX-01** (`Implemented`) The system must delegate parsing, chunking and embedding to the Bedrock Knowledge Base with semantic chunking and the embedding model from context `embeddingModelArn`.
    - How: `SEMANTIC` chunking, 512 tokens, buffer 1, breakpoint percentile 95 (ADR-0021). The default model is Titan Text Embeddings V2, 1024 dimensions, float32.
    - Evidence: `tests/architecture/stack-ownership.architecture.test.ts` ("owns the S3 Vectors index with the pinned parameters"); `infra/constructs/s3-vectors-kb-construct.ts`.
- **FR-IDX-02** (`Implemented`) The system must store vectors in an S3 Vectors index behind a classic `VECTOR` Knowledge Base, with 1 single-prefix data source per indexed prefix (`gitlab/`, `confluence/`).
    - How: `infra/constructs/s3-vectors-kb-construct.ts`, `INDEXED_PREFIXES` in `infra/config.ts`.
    - Evidence: `tests/architecture/stack-ownership.architecture.test.ts` ("one single-prefix data source per indexed prefix").
- **FR-IDX-03** (`Implemented`) The system must keep the state files (`ingestion-state/<source>/...`) outside the indexed prefixes, so the Knowledge Base never crawls them.
    - How: `INDEXED_PREFIXES` excludes `ingestion-state/` (`infra/config.ts`).
    - Evidence: `ingestion/README.md`.
- **FR-IDX-05** (`Implemented`) The system must combine keyword (BM25) and vector retrieval with reciprocal rank fusion (RRF).
    - How: `hybridRetriever` sends 1 `QueryVectors` call with a vector part and a keyword part (`src/implementations/s3vectors/hybrid-retrieval.ts`; D-180, ADR-0017 amendment).
    - Evidence: `hybrid-retrieval.test.ts`, `tests/hybrid-search-index.test.ts`; [live 11-26](../archive/live-proof-2026-11-26.md); A/B result in [alternatives and cost](alternatives-and-cost.md#accuracy-evidence).

---

## 3. Retrieval and routing (`FR-RET`)

- **FR-RET-01** (`Retired`) Deterministic identifier classification of each Question.
    - How: retired with the exact lookup ([D-268](../decision-log.md#d-268), ADR-0024). Hybrid retrieval finds identifiers in the document text.
    - Evidence: none.
- **FR-RET-02** (`Retired`) The exact-identifier lookup, with a fault that does not stop the answer.
    - How: retired ([D-268](../decision-log.md#d-268)). There is no exact table and no `lookupFault`.
    - Evidence: none.
- **FR-RET-03** (`Retired`) Uncited exact hits returned as `related` links.
    - How: retired ([D-268](../decision-log.md#d-268)). The API response has no `related` field.
    - Evidence: none.
- **FR-RET-04** (`Implemented`) The system must authorize a Question through the cost guard before retrieval, and 1 Question must use 1 cap unit however many calls it makes.
    - How: `steps` in `router.ts` runs the cost guard, then retrieval, then `Converse`.
    - Evidence: `src/modules/router/router.test.ts`, `src/implementations/bedrock/converse-generation.test.ts`.
- **FR-RET-05** (`Implemented`) The system must expose answer generation behind 1 `AnswerGeneration` interface, with 1 production implementation (`ConverseGeneration`) and a fake that pass 1 shared test suite.
    - How: `src/modules/interfaces/answer-generation.ts`, `src/compose.ts`. The `RetrieveAndGenerate` rollback was deleted (D-203).
    - Evidence: `src/implementations/bedrock/answer-generation-fake-contract.test.ts`, `tests/architecture/interface-fake-coverage.architecture.test.ts`.
- **FR-RET-06** (`Implemented`) The system must let an operator set the retrieval breadth (top-k) without a code change, with a default of 12.
    - How: context `numberOfResults` sets `NUMBER_OF_RESULTS`; `DEFAULT_NUMBER_OF_RESULTS = 12` in `hybrid-retrieval.ts`.
    - Evidence: `tests/architecture/stack-ownership.architecture.test.ts`.
- **FR-RET-07** (`Implemented`) The system must suppress documents flagged `deprecated: true` by default, with an environment toggle to turn the filter off.
    - How: the filter `deprecated: { $ne: true }` in `hybrid-retrieval.ts`; `SUPPRESS_DEPRECATED` in `src/compose.ts`.
    - Evidence: `src/implementations/s3vectors/hybrid-retrieval.test.ts`.
- **FR-RET-11** (`Partial`) The system must rerank retrieved passages before generation.
    - How: `converse-generation.ts` calls Bedrock Rerank in eu-central-1 (`RERANK_REGION`, `contracts/runtime-constants.ts`), only when `rerankerModelArn` is set. It is off by default because eu-west-1 has no Rerank ([ADR-0015 amendment](../archive/adr/0015-challenger-classic-kb-s3-vectors-bakeoff-decides.md), archived).
    - Evidence: ticket 21 measures it. No test proves a gain.

---

## 4. Answering, grounding and the API contract (`FR-ANS`)

- **FR-ANS-01** (`Implemented`) The system must send every answer through the single `AnswerPolicy.finalise`, the only grounding check, so no path ships an ungrounded answer.
    - How: `src/modules/answering/answer-policy.ts`, called from `src/modules/router/router.ts`.
    - Evidence: `answer-policy.test.ts`, `src/modules/serving/handler.test.ts`.
- **FR-ANS-02** (`Implemented`) The system must return a refusal, not a guess or a block page, when it cannot ground an answer (invariant R1).
    - How: a refusal is HTTP 200 with `refused: true` and the text `"I couldn't find an answer to this in the docs."` (`REFUSAL_TEXT`). A reply that the Non-answer check judges a non-answer is also `refused: true`, with the model's own reply as its text and no citations (D-294). A guardrail block of the question is also a 200 `refused: true`, with its own text `GUARDRAIL_BLOCK_TEXT`. The chat shows that text under "Outside what I can answer", chosen by an exact match (contract `guardrailBlockText`).
    - Evidence: `answer-policy.test.ts`, `handler.test.ts`, `scripts/quick-check.mjs`.
- **FR-ANS-03** (`Implemented`) The system must enforce contextual grounding through a Bedrock Guardrail set to BLOCK only, at a configurable threshold (default 0.7).
    - How: `infra/constructs/query-guardrails.ts` (`GROUNDING` filter, `BLOCK`); `src/implementations/bedrock/guardrails-grounding.ts` calls it with the source, the query and the answer.
    - Evidence: `tests/architecture/query-api.architecture.test.ts` ("synthesizes the Guardrail GROUNDING filter with Action BLOCK").
- **FR-ANS-04** (`Implemented`) The system must turn a grounded non-answer ("I couldn't find this in the docs") into a refusal with the Non-answer check.
    - How: the check runs on every grounded answer. When the check is unavailable, the grounded answer ships unchecked.
    - Evidence: `bedrock-non-answer-check.test.ts`, `answer-policy.test.ts`; ADR-0008 amendment (live-verified 3 of 3).
- **FR-ANS-05** (`Implemented`) The system must return only citations that resolve to a retrieved passage, show 1 number per source, and refuse when no citation resolves (invariant C1).
    - How: `resolveCitations` in `answer-policy.ts` drops a citation whose `passageRef` has no passage. Citations with the same `sourceUri` (or the same title and text when there is no URI) share 1 number. `addMarkers` writes ` [n]` into the answer text (D-264).
    - Evidence: `answer-policy.test.ts`, `src/modules/serving/handler.test.ts`; [domain model](../04_domain_model.md) (C1).
- **FR-ANS-06** (`Implemented`) The system must return a response v2 envelope on every `/query` response: `latencyMs` and `traceId`, plus `contextUsagePercent` and `index: { updatedAt, stale, partial }` on answers.
    - How: `src/modules/serving/handler.ts`. The always-false `degraded` field was removed (D-203).
    - Evidence: `handler.test.ts`, `scripts/quick-check.mjs`.
- **FR-ANS-07** (`Implemented`) The system must map every typed domain error to an HTTP status and never throw across a module boundary.
    - How: 429 cost, 503 Content pause, 502 backend, 504 timeout; the API entry returns 400 for invalid input (`statusForError` and `assertNever`, `handler.ts`).
    - Evidence: `tests/architecture/no-aws-in-core.architecture.test.ts`; `src/core/result/result.ts`.
- **FR-ANS-08** (`Implemented`) The system must validate and bound the request at the API entry: a JSON object with non-empty `text` of at most 4000 characters.
    - How: `src/implementations/serving/lambda-handler.ts`. The grounding check sees at most the first 1,000 characters (`QUERY_MAX_CHARS`, `guardrails-grounding.ts`).
    - Evidence: `src/implementations/serving/lambda-handler.test.ts`.
- **FR-ANS-09** (`Partial`) The system must answer multi-turn follow-ups with the earlier turns as context.
    - How: a follow-up sends `x-rag-session-id`. `ConverseGeneration` reads the last 6 turns (setting `conversationWindowTurns`) from `ConversationTable` and rewrites the question into a standalone one for retrieval. Detail below the list.
    - Evidence: live in dev on 2026-11-19 (stale id) and 2026-11-27 (follow-up, D-205); `conversation-expiry.test.ts` and live in dev on 2026-12-03 (expired id, D-268). Open: mode `secret-header`.
- **FR-ANS-10** (`Not built (owner decision)`) The system must stream answers to the chat UI.
    - How: not built. The API Gateway REST API precludes streaming (ADR-0019).
    - Evidence: none; no code.
- **FR-ANS-11** (`Implemented`) The system must answer from a stale, never-synced or unreadable index and say so. Only the Content pause blocks (503 `content/paused`).
    - How: every answer and refusal carries `index: { updatedAt, stale, partial }`. `stale` is true when `updatedAt` is `null` or older than `indexWarnAfterHours` (default 48).
    - Evidence: `handler.test.ts`, `tests/architecture/query-response-contract.architecture.test.ts`, `frontend/packages/backstage-plugin-rag/test/chat/answer-view.test.ts`. A completed real sync followed by 48 hours without one is not proven.
- **FR-ANS-12** (`Implemented`) The system must refuse a question that looks like a prompt attack, and must mask 6 types of personal data in an answer.
    - How: the input-output guardrail runs in the `Converse` call (`InputOutputGuardrail`, `OUTPUT_PII_ENTITIES`; ADR-0008). A refusal is a 200 `refused: true` with `GUARDRAIL_BLOCK_TEXT`. Names, emails, phones and usernames are not masked. See NFR-SEC-15 and NFR-SEC-17.
    - Evidence: `handler.test.ts`, `tests/architecture/guardrail-version.architecture.test.ts`, `converse-generation.test.ts`. Output masking in an answer is not proven live.

**FR-ANS-09 detail**

- **Mode `secret-header`:** the session id is signed for 1 signed-in User.
- **Code:** `src/implementations/serving/lambda-handler.ts` (`SESSION_HEADER`, `contracts/http-headers.ts`), `src/modules/serving/session-binding.ts`, `converse-generation.ts`, `dynamo-conversation-store.ts`, `frontend/packages/backstage-plugin-rag/src/chat/conversation.ts`.
- **Tests:** `src/modules/router/router.test.ts` ("hands the caller session to generation and returns the session the turn ended in"; "another user's token starts a new session: 200, never a 4xx, and the mismatch is in the audit record"); `frontend/packages/backstage-plugin-rag/test/chat/useRagConversation.test.tsx`.
- **Live, 2026-11-19 (deploy 11):** a made-up id in `x-rag-session-id` answered 200 with a new session and `sessionRestarted: true` ([owner checklist](../owner-checklist.md) row 7.1, D-122).
- **Live, 2026-11-27:** "What is its escalation path?" after a question on the incident process answered in context with 1 citation. `ConversationTable` held 2 turns and the audit record said `sessionRestarted: false` (D-205).
- **Expiry (D-268):** a session expires logically 24 h after its last saved turn. A read returns no history when `ttl` is expired (`ttl <= now`), missing or invalid. The turn then starts a new session id, and its save sets a fresh 24 h `ttl` (`dynamo-conversation-store.ts`, `conversation-expiry.test.ts`). Live in dev on 2026-12-03: an expired session started a new session with `sessionRestarted` (D-268).
- **Open:** the user binding in mode `secret-header` (dev runs mode `none`).
- **Limit:** 2 requests at the same moment in 1 session do not lose a turn. The save is conditional on the last turn number. On a conflict it reads again, adds the turn after the stored turns and retries once. A second conflict loses that turn, still returns the answer and sets `sessionSaveFailed` on the audit record (D-234, `dynamo-conversation-store.ts`; [failure-modes](failure-modes.md) Q7.18).

---

## 5. Evaluation and feedback (`FR-EVAL`)

- **FR-EVAL-01** (`Partial`) The system must keep a categorized Evaluation set (factual, exact-identifier, multi-hop, refusal) of real questions with expected sources.
    - How: `eval/evaluation_set.json` holds 28 starter cases (15 factual, 8 exact-identifier, 3 refusal, 2 multi-hop) over `sample-corpus/` and `sample-confluence/`.
    - Evidence: the Deployer drafts the real set and the Owner approves each case (`DEPLOYER.md` section 5, check 8; D-226).
- **FR-EVAL-02** (`Implemented`) The system must score retrieval accuracy deterministically: the expected source document must appear among the cited sources.
    - How: `citation_hit` in `eval/scoring.py`, through `/query` only (`eval/live-runner.mjs`).
    - Evidence: `eval/tests/test_scoring.py`.
- **FR-EVAL-03** (`Implemented`) The system must score refusal correctness, and report a refusal case that was not exercised as a failure.
    - How: an out-of-corpus Question must refuse. `Observation.refused is None` fails (`score_case`, `eval/scoring.py`; `eval/score.py`).
    - Evidence: `eval/tests/test_scoring.py`.
- **FR-EVAL-04** (`Implemented`) The system must compare per-category accuracy with the pass marks and exit non-zero when a category with a pass mark falls below it.
    - How: `aggregate` in `eval/scoring.py`, `eval/pass_marks.json`, `return 0 if report['passed'] else 1` in `eval/score.py`. This is the CI regression check.
    - Evidence: `eval/tests/test_scoring.py`.
- **FR-EVAL-05** (`Partial`) The system must run the Evaluation set end to end against a deployed `/query` and score citation source and refusal per category. It checks no keyword.
    - How: `eval/run_live_eval.mjs`, `eval/live-runner.mjs`, `pnpm run eval:live`.
    - Evidence: the pass marks are placeholders (FR-EVAL-10).
- **FR-EVAL-06** (`Partial`) The system must score answer quality (faithfulness, answer relevancy, context precision and recall) with an Eval judge.
    - How: `eval/builtin_judges.py` calls the AgentCore built-in Eval judges, opt-in with `score.py --judge agentcore`. Faithfulness gates a case at 0.75 or lower. Correctness, relevance and the Refusal label are reported.
    - Evidence: `eval/tests/test_builtin_judges.py`. Not calibrated against human labels. No context precision or recall scorer ([RAG quality roadmap](../14_rag_quality_roadmap.md) R5).
- **FR-EVAL-07** (`Partial`) The system must run the Evaluation scorer as a CI job on every change.
    - How: the `eval-gate` job (validate stage) in `.gitlab-ci.yml` proves the scorer fails on a fixture below the pass mark, and scores `$EVAL_OBSERVATIONS` when set.
    - Evidence: no pipeline runs the live Evaluation set per change.
- **FR-EVAL-08** (`Implemented`) The system must capture per-answer user feedback as a source of new Evaluation set cases, without affecting the answer path.
    - How: `POST /feedback` takes `traceId`, `up` or `down`, an optional comment, and on `down` an optional category of 4 keys. It writes to `FeedbackTable` with `PutItem` only, and stores no source IP (`src/modules/serving/feedback-handler.ts`, `dynamo-feedback.ts`, D-268).
    - Evidence: `feedback-handler.test.ts`; Bruno step 9.
- **FR-EVAL-09** (`Implemented`) The system must provide a deploy Quick check of the live contract.
    - How: `scripts/quick-check.mjs` (`pnpm run quick-check`) asserts that a grounded question gives a cited, unrefused answer with the v2 envelope, an out-of-corpus question refuses, and empty text is rejected.
    - Evidence: `tests/quick-check-script.test.ts`.
- **FR-EVAL-10** (`Partial`) The system must report each Evaluation set category against its pass mark in `eval/pass_marks.json`. A score below a pass mark blocks no release (D-213).
    - How: `eval/scoring.py` (`aggregate`), `eval/live-runner.mjs`, D-213. The marks are in the table below.
    - Evidence: open. The Owner calibrates the pass marks on the real-corpus Evaluation set (D-226).

**Answer-quality pass marks** (FR-EVAL-10; source: `eval/pass_marks.json`)

| Category | Pass mark |
|---|---|
| `factual` | 0.8 |
| `exact-identifier` | 0.9 |
| `multi-hop` | 0.6 |
| `refusal` | 1.0 |

- **CI check:** the pass marks are the CI regression check (FR-EVAL-04).
- **Live Evaluation:** FR-EVAL-05 checks each category against the same file and exits 2 on an inconclusive run. It has no overall floor.
- **Placeholders:** the pass marks must be calibrated against the owner-curated Evaluation set (FR-EVAL-01).
- **Eval judges:** faithfulness and relevance scoring is `Partial` (FR-EVAL-06) and opt-in.

---

## 6. Frontend and UX (`FR-UX`)

- **FR-UX-02** (`Implemented`) The system must provide a framework-agnostic client for `/query` and `/feedback` that never throws and returns a discriminated result.
    - How: `frontend/packages/backstage-plugin-rag/src/chat/client.ts`.
    - Evidence: `frontend/packages/backstage-plugin-rag/test/chat/client.test.ts`.
- **FR-UX-03** (`Retired`) A standalone chat UI (Vite SPA) as a local dev harness.
    - How: retired. The chat runs only inside Backstage ([D-242](../decision-log.md#d-242)).
    - Evidence: none.
- **FR-UX-04** (`Partial`) The system must ship the same experience as a Backstage plugin.
    - How: `frontend/packages/backstage-plugin-rag/`.
    - Evidence: `frontend/packages/backstage-plugin-rag/test/plugin.test.ts`. It is not installed in a real Backstage host.
- **FR-UX-05** (`Implemented`) The system must render each citation with its number and its title as a link to the source.
    - How: each source is a small chip under the answer. A `[n]` marker in the answer text links to source n (remark plugin `citationLinker`, [D-271](../decision-log.md#d-271)). The chip shows no snippet and no freshness date. `modifiedAt` and `snippet` stay in the wire type (`CitationCard.tsx`, `toCitationView` in `answer-view.ts`).
    - Evidence: `test/chat/answer-view.test.ts`, `test/chat/RagChat.test.tsx` in the plugin.
- **FR-UX-06** (`Implemented`) The system must let a user report a problem with an answer: thumbs up or down, an optional category and a comment.
    - How: `FeedbackControl.tsx`.
    - Evidence: `test/chat/RagChat.test.tsx` in the plugin.
- **FR-UX-07** (`Retired`) A "Related pages" list of `related` links after the citations.
    - How: retired ([D-268](../decision-log.md#d-268)). The client and the answer view have no `related` field.
    - Evidence: none.
- **FR-UX-08** (`Implemented`) The system must show the Spend stop under its own error title, "Paused: spending limit", not "Daily limit reached".
    - How: `errorTitle` and `errorTone` in `src/chat/types.ts` of the plugin.
    - Evidence: `test/chat/contract.test.ts`, `test/chat/answer-view.test.ts` in the plugin.
- **FR-UX-09** (`Implemented`) The Backstage backend plugin must check sign-in before a question goes to the API, and must limit `/query`.
    - How: per user, 1 question in flight and 10 a minute (burst 5); in total, 18 in flight. It retries a gateway 500 once, then returns 503 (`frontend/packages/backstage-plugin-rag-backend/src/router.ts`).
    - Evidence: `frontend/packages/backstage-plugin-rag-backend/test/router.test.ts`. Not installed in a real Backstage host.

---

## 7. Cost control, access and operations (`FR-OPS`)

Why the cap exists: [alternatives and cost](alternatives-and-cost.md). Values: `DEPLOYER.md`. Actions: [RUNBOOK](../RUNBOOK.md).

- **FR-OPS-01** (`Implemented`) The system must enforce an org-wide daily question cap, with no per-team logic (D-138).
    - How: a strongly consistent read of the Spend stop, then 1 atomic conditional counter update (`dynamo-cost-guard.ts`). Cap values: NFR-SCALE-03.
    - Evidence: `dynamo-cost-guard.test.ts` (dev cap 10); ADR-0005, ADR-0007.
- **FR-OPS-02** (`Implemented`) The system must block every Question that costs money, with HTTP 429, as soon as the Spend stop is set.
    - How: `dynamo-cost-guard.ts`. The Spend stop does not stop ingestion spend (NFR-OPS-07).
    - Evidence: [RUNBOOK](../RUNBOOK.md) "Spend stop"; proven live in dev.
- **FR-OPS-03** (`Implemented`) The system must count every fresh guarded retrieval and generation attempt, also when the caller repeats a request key.
    - How: the request key links audit records only. There is no transaction (D-138).
    - Evidence: `src/modules/serving/handler.test.ts`, `src/modules/router/router.test.ts`; ADR-0007 amendment.
- **FR-OPS-04** (`Implemented`) The system must set the Spend stop automatically when the monthly AWS Budgets threshold is breached.
    - How: Budgets, then SNS, then the Budget watcher Lambda (`infra/constructs/cost-control-construct.ts`). The daily budget only alerts OpsAlerts.
    - Evidence: `tests/budget-watcher.test.ts`, `tests/architecture/cost-controls.architecture.test.ts` (D-84).
- **FR-OPS-05** (`Implemented`) The system must audit every `/query` request, including requests the API entry rejects.
    - How: a record with timestamp, source IP, Question text, outcome, status, error kind, `traceId`, `latencyMs`, `retrievedSources` and cited URIs goes to a log group with fixed retention ([data-flow inventory](data-flow-inventory.md)). An answered request is refused when its audit write fails. A rejected request logs best effort (ADR-0019).
    - Evidence: `handler.test.ts`, `lambda-handler.test.ts`; `cloudwatch-audit-log.ts`.
- **FR-OPS-06** (`Implemented`) The system must keep `/query` and `/feedback` on a public REST API with no resource policy and no IP allowlist, bounded only by throttling, reserved concurrency and the daily cap.
    - How: `infra/constructs/query-api-construct.ts`. The owner accepted this risk (ADR-0019). The 2 modes are in [architecture](architecture.md).
    - Evidence: `tests/architecture/query-api.architecture.test.ts`.
- **FR-OPS-07** (`Implemented`) The system must raise alarms to a shared SNS topic for API 5xx, query-Lambda errors, throttles and p95 duration, the sync schedule DLQ, sync failures, per-document Knowledge Base failures and Budget watcher errors.
    - How: `infra/constructs/ops-alarm.ts` and the constructs that call it. The topic gets an email subscription only when context `opsAlertEmail` is set, and AWS must confirm it. Alarm names and first actions: [RUNBOOK](../RUNBOOK.md).
    - Evidence: `tests/architecture/observability.architecture.test.ts`.
- **FR-OPS-08** (`Implemented`) The system must let an Owner force a corpus re-ingest and roll back a deployment through documented procedures.
    - How: [RUNBOOK](../RUNBOOK.md) "Re-ingest / refresh the corpus" and "Rollback".
    - Evidence: the RUNBOOK sections.
- **FR-OPS-09** (`Partial`) The system must deploy production only through CI behind a manual approval gate that shows `cdk diff`. Laptops deploy dev only.
    - How: `deployment:review` and `deployment:production` in `.gitlab-ci.yml`, both manual; `scripts/deploy-production.ts`, `infra/production-deploy-guard.ts`.
    - Evidence: `tests/production-deploy-guard.test.ts`. The pipeline has not run yet.
- **FR-OPS-10** (`Implemented`) The system must let an Owner pause all answers with the Content pause while a page must disappear at once (HTTP 503 `content/paused`). Resume works only after the Owner records that the withdrawn content is gone.
    - How: `scripts/content-pause.ts` (`controlCommand`); the query Lambda reads the pause in `dynamo-freshness-check.ts`.
    - Evidence: `tests/content-pause.test.ts`, `handler.test.ts`; [RUNBOOK](../RUNBOOK.md) "Content pause".
- **FR-OPS-11** (`Implemented`) The system must ship a Bruno collection of 8 requests, so a person can call the deployed API by hand (`bruno/README.md`).
    - How: `bruno/rag-system/`.
    - Evidence: `tests/bruno-collection.test.ts`; 7 of 8 requests run live ([live 11-26](../archive/live-proof-2026-11-26.md)). Not proven live: the wrong-shared-secret request (mode `secret-header`) and the thumbs-down request.

---

## 8. Acceptance criteria (top requirements)

These are the requirements whose failure would most directly break the product charter:
grounded, cited answers, given safely and at a bounded cost.

### FR-ING-02 — SHA-gated idempotent writes
- Given a document whose bytes are unchanged since the last run, the sync reports it as `unchanged` and issues **no** S3 `PutObject` for body or metadata file.
- Given a cosmetic-only change (CRLF, trailing whitespace, front-matter-only edit), the body object is **not** rewritten.
- Given a genuine content change, exactly one body write and one metadata file write occur, and the sync state records the new content SHA.
- *Verified by:* `ingestion/tests/plan.test.ts`, `ingestion/tests/scope-run.test.ts`.

### FR-ING-03 — Removal markers
- Given a document present in the previous sync state and absent from the current listing, its S3 object and its metadata file are deleted.
- Given a document that exists but failed to fetch this run, it is **preserved**, not marked removed.
- *Verified by:* `ingestion/tests/scope-run.test.ts`, `ingestion/tests/plan.test.ts`, `ingestion/tests/gitlab-scope-adapter.test.ts`.

### FR-IDX-01 — Pinned chunking & embedding parameters
- The synthesized KB declares `amazon.titan-embed-text-v2:0`, dimension 1024, float32.
- The data source declares `SEMANTIC` chunking with `maxTokens: 512`, `bufferSize: 1`, `breakpointPercentileThreshold: 95`.
- A change to these parameters is caught by the architecture test rather than changing unnoticed.
- *Verified by:* `tests/architecture/stack-ownership.architecture.test.ts`.

### FR-RET-05 — Answer generation sits behind 1 interface
- `ConverseGeneration` and `FakeAnswerGeneration` implement `AnswerGeneration` and pass 1 shared test suite. Since D-203 the interface has 1 production implementation, so it marks a boundary only; no second implementation swaps in (ADR-0012).
- No module outside `src/implementations/**` imports an AWS SDK package.
- *Verified by:* `tests/architecture/interface-fake-coverage.architecture.test.ts`, `tests/architecture/no-aws-in-core.architecture.test.ts`, `src/compose.test.ts`.

### FR-RET-07 — Deprecation suppression
- The hybrid `QueryVectors` (`$ne`) drops `deprecated: true` unless `SUPPRESS_DEPRECATED=false`.
- Every indexed document carries a `deprecated` attribute, so the `$ne` filter cannot drop live documents for a missing key.
- *Verified by:* `src/implementations/s3vectors/hybrid-retrieval.test.ts`, `ingestion/core/metadata.ts` + `ingestion/tests/common.test.ts`.

### FR-ANS-01 / FR-ANS-02 — One grounding gate, refusal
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
- On NO_ANSWER the response is `refused: true` with no citations, and the text is the model's own reply, not `REFUSAL_TEXT` (D-294).
- If the check's backend fails, the already-grounded answer ships unchecked.
- The check runs on every grounded answer when it is wired, because every answer is generated.
- The out-of-corpus revenue case refuses on repeated runs (measured 3/3; `eval:live` refusal 2/2 across runs).
- *Verified by:* `src/implementations/bedrock/bedrock-non-answer-check.test.ts`, `src/modules/answering/answer-policy.test.ts`, ADR-0008 amendment.

### FR-ANS-05 — Citation integrity (C1)
- A citation whose `passageRef` does not resolve to a passage is dropped and never returned.
- Citations with the same `sourceUri` share 1 number and appear once. A passage with no `sourceUri` is keyed by its title and text.
- The answer text carries ` [n]` markers that match the numbers in the returned citation list (D-264).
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
3. **Capabilities that are switched off by default.** Confluence import and the 2 Step Functions sync machines are built. They stay inert until `confluenceSpaces` or `gitlabProjects` is set and `syncSchedulesEnabled` is `true` (`infra/ingestion-stack.ts`).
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
- **Attachments.** Attachments are not imported. Source: D-71; `tests/removed-features.test.ts`.

### Future work, not MVP

The owner wants these after the MVP (owner, 2026-11-26). Each one starts with a new decision.

- **Attachments.** Index the text attachments of a page (PDF, Word, Excel) and diagram source files
  (draw.io), not only the page text. The Bedrock default parser already reads PDF, Word and Excel
  text. The importer accepts only UTF-8 text (a body that is not UTF-8 is held back, `ingestion/sources/gitlab-client.ts`),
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
| Reranker | None by default. The answer path reranks only when `rerankerModelArn` is set. | A reranker re-orders passages by relevance (Anthropic, Contextual Retrieval, 2024). | Ticket 21 |
| Follow-up questions | The last 6 turns are kept, a setting ([retention](data-flow-inventory.md)), and a follow-up is rewritten into a standalone question for retrieval. | n/a | none |
| Answering | Deprecated documents are filtered out. A cite-or-refuse gate runs 1 grounding check and the Non-answer check. | "Naive RAG" answers from whatever it retrieved. | none |
| Visibility and brakes | Every answer shows the index age. An audit record keeps the steps. Hard cost brakes stop a runaway bill. | Often absent `[VERIFY: needs a cited survey of RAG systems]`. | none |
| Evaluation | Not yet measured against an Evaluation set. | A measured Evaluation set (D-213). | The real-corpus Evaluation set (D-226); ticket 42 |

The AWS best-practices check (deleted 2026-12-02; outcomes are in the decision log)
covers the deployed system.
