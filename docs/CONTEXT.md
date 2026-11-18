# RAG System Glossary

This is the MkDocs-visible glossary summary for the RAG system. The root `CONTEXT.md` is the canonical glossary for agent sessions; this page exists so the same terms are navigable inside MkDocs. ADRs remain the source of truth for decisions.

## Architecture Terms

**Four planes:** the main mental model for the system: source sync, document processing and indexing, retrieval strategy, and serving/interaction.

**Source sync plane:** the part of the system that gets approved content from GitLab and custom Confluence-to-S3 exports.

**Document processing and indexing plane:** the part that turns source files into retrieval-ready evidence: raw S3 objects, normalized text, metadata sidecars, exact identifiers, and Knowledge Base sync.

**Retrieval strategy plane:** the part that chooses evidence for a query. It owns semantic or hybrid retrieval, exact-identifier hits (returned as `related` links, D-53), freshness, deprecation, reranking, grounding, citations, and refusal.

**Serving and interaction plane:** the frontend and API path. The browser calls one controlled `/query` API; it does not call Bedrock or vector storage directly.

**IngestionStack:** the CDK stack that owns source sync, S3 evidence, metadata, exact index, document processing, the S3 Vectors engine, and Step Functions sync. (The old Managed Knowledge Base was deleted, D-109.)

**RetrievalStack:** the CDK stack that owns `/query`, retrieval strategy, answer policy, audit, cost guard, and frontend/API serving.

**Current deployed proof:** the S3 Vectors engine (`RagIngestionStack` + `RagRetrievalStack`), proved live on 2026-11-18. The single `RagStack` proved on 2026-06-23 was deleted (D-109).

**Proposed target:** the ADR-0015/0016 two-stack architecture across the four planes. _(Updated 2026-07-16: **ADR-0017** made the **S3 Vectors path** the chosen production target - no measured bake-off - and the two-stack split is now **built in code** and **deployed to dev (2026-07-28, live-verified)**, no longer only "decided architecture.")_

**Historic / superseded:** older pre-gate plans, earlier architecture drafts, and stale implementation notes. Keep for context only; do not implement from them unless reconciled with current docs and active ADRs.

## Retrieval Terms

**Managed Knowledge Base path:** the live baseline retrieval path using Amazon Bedrock Managed Knowledge Base and agentic retrieval.

**S3 Vectors engine** _(was "S3 Vectors challenger"; ADR-0017, 2026-07-16)_: a classic Bedrock `VECTOR` Knowledge Base backed by S3 Vectors (Titan V2, `RetrieveAndGenerate` + `eu.` Haiku). **ADR-0017 made this the chosen production target**, not a measured challenger - the legacy Managed Knowledge Base stack was deleted on 2026-11-18 (D-109).

**AnswerGenerationPort** (was **RetrievalPort** until D-68)**:** the application interface that hides answer-generation backends from core logic; it returns a Draft (generated text, Evidence, retrieval trace). **A real seam (2026-07-16):** two production adapters - `BedrockRetrieval` (the `managed-kb` engine: code only, deployed by no stack) and `S3VectorsRetrieval` (the deployed engine) - both sit behind it, selected by `RETRIEVAL_BACKEND`, which is **required** - it has no default, because defaulting chose the weaker adapter and silently dropped the deprecated-document filter and the answerability judge ([[D-33]]).

**Simple retrieval:** a single-pass retrieval path for straightforward factual questions. No route selects it since D-68.

**Agentic retrieval:** multi-step retrieval that can decompose a query, retrieve multiple times, and judge sufficiency. The Bedrock runtime operation is `AgenticRetrieveStream`, used by the `managed-kb` engine only, which no stack deploys (D-68).

**Exact lookup:** deterministic lookup for author-declared identifiers (`jira-key`, `feature-flag`, `route`, `service-repo` front-matter kinds). A hit becomes a `related` link, never the answer (D-53). There is no Jira source (D-47).

**Reranking:** a second ordering step after retrieval. It should account for freshness, deprecation, source quality, and citation quality.

## Evidence And Metadata

**Evidence:** retrieved passages or records used to answer a query.

**S3 evidence spine:** the replayable S3 record of raw source files, normalized evidence, metadata sidecars, and manifests.

**Metadata sidecar:** a structured metadata file beside normalized evidence. It should include source URL, title, owner, source type, modified time, access class, deprecation state, canonical document ID, content hash, sidecar hash, tombstone state, and sync run.

**Tombstone:** a delete marker that prevents removed or renamed source content from being cited.

**Freshness:** two related things, and conflating them has caused real confusion. (1) *Ranking*: newer, non-deprecated, non-tombstoned evidence should win when evidence conflicts. (2) *Index age* (D-75): every answer and Refusal reports `index: { updatedAt, stale, partial }` from the Source Watermarks. A stale or unknown watermark answers and warns; only the operator pause stops answering.

**Source watermark:** the record that one source's snapshot was captured and fully indexed. Written only when this run's ingestion job succeeded with no document failures *and* the export was complete; read before every answer lane (D-27).

**Export completeness:** whether a run read every document its source listing proved exists. A listed-but-unfetchable file is preserved, not tombstoned, and makes the run incomplete - such a run may index what it read but must not advance the source watermark (D-27).

**Source lease:** exclusive ownership of one source for a sync, taken before the exporter's first write and held through indexing, so two runs cannot write the same source concurrently (D-28).

**Deprecated source:** a source that should not be used for normal answers unless the user asks about history.

## Answering Terms

**AnswerPolicy:** the module that applies grounding, citations, and graceful refusal consistently across retrieval paths.

**Grounding:** the check that an answer is supported by retrieved evidence.

**Refusal:** an honest response when there is not enough grounded evidence to answer.

**Citation:** a pointer from answer text to supporting evidence.

**ResponseCitation:** the user-facing citation returned by the API: snippet, title, URL, and metadata.

## Cost And Evaluation Terms

**Experimental trial**:
Optional employee use of this RAG service to gather operational and answer-quality evidence before it is endorsed for general use. The trial is open to all employees; access does not imply that calibrated evaluation has passed.
_Avoid_: limited pilot, evaluated release, completed rollout

**Measured comparison** _(historical - superseded by ADR-0017)_: the side-by-side accuracy/cost test between the Managed Knowledge Base path and the S3 Vectors challenger. **ADR-0017 replaced this gate with an owner choice + a ~30-question _cutover spot check_** (qualitative go/no-go), not a measured bake-off.

**Cutover spot check** _(ADR-0017)_: the ~30-question side-by-side pass of both `/query` endpoints on identical frozen corpus; the owner judges answers/citations/refusals and gives a written go/no-go. This decided cutover. The legacy `RagStack` was deleted on 2026-11-18 (D-109).

**Eval harness:** the formal quality gate for answer quality, citation quality, refusal behavior, freshness, latency, and cost.

**Reservation:** one unit of the daily query budget consumed by a fresh guarded answer-producing attempt, including a retry that performs new work.

**Org-wide cost cap:** a DynamoDB-backed query-count guard for the whole organization. MVP has no per-team cost breakdown.

**Kill switch:** a fast way to disable expensive answer-producing calls when cost or behavior is unsafe.

## Access Terms

**Employee-readable corpus:** the MVP rule that only content approved for org-wide employee retrieval is indexed.

**Source eligibility:** the approval and filtering rule that decides whether a repo, path, space, or prefix can enter the corpus.

**MVP access model:** public API Gateway REST, no IP allowlist (ADR-0019). Backstage is the intended route, not an enforced boundary. No SSO or per-user document ACLs in MVP.

**Self-managed search platform:** a high-ownership search backend with a standing cost floor. It is not part of the proposed architecture.
