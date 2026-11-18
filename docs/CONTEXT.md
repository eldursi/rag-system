# RAG System Glossary

This is the MkDocs-visible glossary summary for the RAG system. The root `CONTEXT.md` is the canonical glossary for agent sessions; this page exists so the same terms are navigable inside MkDocs. ADRs remain the source of truth for decisions.

## Architecture Terms

**Four planes:** the main mental model for the system: source sync, document processing and indexing, retrieval strategy, and serving/interaction.

**Source sync plane:** the part of the system that gets approved content from GitLab and custom Confluence-to-S3 exports. Jira changing tickets stay live and are fetched at query time.

**Document processing and indexing plane:** the part that turns source files into retrieval-ready evidence: raw S3 objects, normalized text, metadata sidecars, multimodal extraction, exact identifiers, and Knowledge Base sync.

**Retrieval strategy plane:** the part that chooses evidence for a query. It owns exact-match priority, semantic or hybrid retrieval, freshness, deprecation, reranking, grounding, citations, and refusal.

**Serving and interaction plane:** the frontend and API path. The browser calls one controlled `/query` API; it does not call Bedrock or vector storage directly.

**IngestionStack:** the CDK stack that owns source sync, S3 evidence, metadata, exact index, document processing, Bedrock Data Automation, the S3 Vectors engine (target), the legacy Managed Knowledge Base, and Step Functions sync.

**RetrievalStack:** the CDK stack that owns `/query`, retrieval strategy, answer policy, audit, cost guard, Jira live lookup, and frontend/API serving.

**Current deployed proof:** the single deployed `RagStack` verified on 2026-06-23. It proves the Bedrock path works, but it is not the final architecture.

**Proposed target:** the ADR-0015/0016 two-stack architecture across the four planes. _(Updated 2026-07-16: **ADR-0017** made the **S3 Vectors path** the chosen production target - no measured bake-off - and the two-stack split is now **built in code** and **deployed to dev (2026-07-28, live-verified)**, no longer only "decided architecture.")_

**Historic / superseded:** older pre-gate plans, earlier architecture drafts, and stale implementation notes. Keep for context only; do not implement from them unless reconciled with current docs and active ADRs.

## Retrieval Terms

**Managed Knowledge Base path:** the live baseline retrieval path using Amazon Bedrock Managed Knowledge Base and agentic retrieval.

**S3 Vectors engine** _(was "S3 Vectors challenger"; ADR-0017, 2026-07-16)_: a classic Bedrock `VECTOR` Knowledge Base backed by S3 Vectors (Titan V2, `RetrieveAndGenerate` + `eu.` Haiku). **ADR-0017 made this the chosen production target**, not a measured challenger - the legacy Managed Knowledge Base path runs in parallel only until a ~30-question **cutover spot check** passes, then it is deleted.

**RetrievalPort:** the application interface that hides retrieval backends from core logic. **Now a real seam (2026-07-16):** two production adapters - `BedrockRetrieval` (legacy Managed KB) and `S3VectorsRetrieval` (target engine) - both sit behind it, selected by `RETRIEVAL_BACKEND`, which is **required** - it has no default, because defaulting chose the weaker adapter and silently dropped the deprecated-document filter and the answerability judge ([[D-33]]).

**Simple retrieval:** a single-pass retrieval path for straightforward factual questions.

**Agentic retrieval:** multi-step retrieval that can decompose a query, retrieve multiple times, and judge sufficiency. The live Bedrock runtime operation is `AgenticRetrieveStream`.

**Exact lookup:** deterministic lookup for identifiers such as Jira keys, error codes, service names, routes, and feature flags.

**Jira live lookup:** read-only, time-boxed lookup for changing Jira tickets at query time. Jira is secondary; only stable curated snapshots should enter S3.

**Reranking:** a second ordering step after retrieval. It should account for exact matches, freshness, deprecation, source quality, and citation quality.

## Evidence And Metadata

**Evidence:** retrieved passages or records used to answer a query.

**S3 evidence spine:** the replayable S3 record of raw source files, normalized evidence, attachments, metadata sidecars, manifests, and extracted multimodal content.

**Metadata sidecar:** a structured metadata file beside normalized evidence. It should include source URL, title, owner, source type, modified time, access class, deprecation state, canonical document ID, content hash, sidecar hash, tombstone state, and sync run.

**Tombstone:** a delete marker that prevents removed or renamed source content from being cited.

**Freshness:** two related things, and conflating them has caused real confusion. (1) *Ranking*: newer, non-deprecated, non-tombstoned evidence should win when evidence conflicts. (2) *Admission* (D-26/D-27): a safety control - every answer lane is paused when a source's Source Watermark is unknown, unreadable, or older than 28 hours. The second is not a tiebreak; it stops answering.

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

**Cutover spot check** _(ADR-0017)_: the ~30-question side-by-side pass of both `/query` endpoints on identical frozen corpus; the owner judges answers/citations/refusals and gives a written go/no-go. This decides cutover - then the legacy `RagStack` is deleted.

**Eval harness:** the formal quality gate for answer quality, citation quality, refusal behavior, freshness, latency, and cost.

**Reservation:** one unit of the daily query budget consumed by a fresh guarded answer-producing attempt, including a retry that performs new work.

**Org-wide cost cap:** a DynamoDB-backed query-count guard for the whole organization. MVP has no per-team cost breakdown.

**Kill switch:** a fast way to disable expensive answer-producing calls when cost or behavior is unsafe.

## Access Terms

**Employee-readable corpus:** the MVP rule that only content approved for org-wide employee retrieval is indexed.

**Source eligibility:** the approval and filtering rule that decides whether a repo, path, space, or prefix can enter the corpus.

**MVP access model:** public API Gateway REST, no IP allowlist (ADR-0019). Backstage is the intended route, not an enforced boundary. No SSO or per-user document ACLs in MVP.

**Self-managed search platform:** a high-ownership search backend with a standing cost floor. It is not part of the proposed architecture.
