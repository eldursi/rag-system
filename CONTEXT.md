# RAG System

Internal, org-wide, high-accuracy retrieval-augmented question answering over internal docs (GitLab, Confluence), built on an Amazon Bedrock Knowledge Base on S3 Vectors. This is the ubiquitous language for the project - a glossary only. Decisions live in [`docs/adr/`](docs/adr/); the domain model with owners and invariants lives in [`docs/04_domain_model.md`](docs/04_domain_model.md).

## Language

### Architecture model

**Current deployed proof**:
The single deployed `RagStack` verified live on 2026-06-23. It proves the Bedrock Managed Knowledge Base path, `/query`, exact lookup, cost controls, audit, and GitLab ingestion plumbing. It is not the ADR-0016 target split.
_Avoid_: final architecture, target stack

**Proposed target**:
The ADR-0015/0016 architecture that splits the system into `IngestionStack` and `RetrievalStack`, keeps the Managed Knowledge Base path as the baseline, and measures the S3 Vectors challenger. It is decided architecture, not current implementation. _(Updated 2026-07-16: **ADR-0017** superseded the "measure the challenger" framing - the S3 Vectors path is the chosen target, decided by a cutover spot check, and the two-stack split is now **deployed & live-verified in dev** (2026-07-28) as `RagIngestionStack` + `RagRetrievalStack`. Production cutover is still open.)_
_Avoid_: current deployment, deployed split

**Historic / superseded**:
Older pre-gate plans, earlier architecture drafts, and stale implementation notes kept for context only. They are not build instructions unless reconciled with the current docs, active ADRs and `AGENTS.md` (which `CLAUDE.md` imports).
_Avoid_: current plan, implementation source of truth

**Four planes**:
The main architecture model: source sync, document processing and indexing, retrieval strategy, and serving/interaction.
_Avoid_: layers, arms, lanes

**S3 evidence spine**:
The replayable S3 record of raw source files, normalized evidence, metadata sidecars, and sync states.
_Avoid_: bucket dump, vector store

**Source sync plane**:
The part that gets approved content from GitLab and custom Confluence-to-S3 exports. There is no Jira source (D-47).
_Avoid_: ingestion plane when talking only about source fetch

### Retrieval core

**Knowledge Base**:
The Bedrock-managed retrieval core that owns parsing, chunking and embedding; on S3 Vectors it has no hybrid search or reranker (ADR-0017, D-52). We treat it as one managed unit behind a port.
_Avoid_: vector store, index, KB (in prose)

**Agentic Retrieval**:
Multi-hop retrieval that decomposes a query into sub-queries, retrieves, judges sufficiency, and iterates up to a bound. The `AgenticRetrieveStream` path, used by the legacy Managed KB engine only; the S3 Vectors engine makes a single `RetrieveAndGenerate` pass.
_Avoid_: multi-hop search, agent loop

**Simple Retrieval**:
A single-pass retrieve, no decomposition. The `Retrieve` path. No route selects it since D-68; every question takes the one answer lane.
_Avoid_: vanilla RAG, basic search

**Managed mode / Custom mode**:
The two foundation-model choices inside the agentic retrieval path. **Managed** uses AWS's selected planning model; **Custom** uses our own model and is billed per token. This is a pricing/runtime choice inside a retrieval candidate, not the whole architecture decision.
_Avoid_: architecture winner, BYO model

**Smart Parsing**:
Older Bedrock Managed Knowledge Base wording for managed multimodal parsing. The system does not do multimodal parsing: attachment capture and Bedrock Data Automation extraction were deleted (D-71). Ingestion indexes page and Markdown text only.

**Evidence**:
The retrieved passages that back an answer, with the Citations that point into them. Evidence carries no generated text (D-68).
_Avoid_: context, chunks, results, sources

**Draft**:
What answer generation hands the Answer policy: the generated text, its Evidence and the retrieval trace (each retrieved source's key, its score where the engine returns one, and whether the answer cited it). An empty text is refusal-eligible.
_Avoid_: candidate answer, raw answer

**Sufficiency**:
The agentic loop's judgement that the Evidence is enough to answer. Owned by the managed loop, not us.

**TraceEvent**:
A per-step record emitted by the agentic loop (planning, retrieval, expansion, status) used for diagnosis.

### Query routing

**Query**:
A colleague's raw request: question text plus optional filters. MVP has no per-user identity (ADR-0009/0019 accepted risk).

**QueryClassification**:
The decision of which Tier a Query takes, plus any extracted Identifiers.
_Avoid_: routing decision, intent

**Tier**:
A retrieval path a Query is routed to. Every Query takes the one Agentic (answer) lane (D-53); the `Tier` union still names Simple, Exact and Live, but nothing reaches them.
_Avoid_: lane, route, mode

**Exact Match**:
A deterministic Identifier-to-document hit from the exact index. It never answers a Query: an Exact Match the answer does not cite is returned as a `related` link (D-53).
_Avoid_: keyword hit, lookup result

**Identifier**:
An exact string that names a thing: a Jira-style key, error code, feature-flag name, route, or service/repo name. The classifier matches loosely, so a false match costs one lookup that misses.

### Answering

**Answer**:
A generated response grounded in Evidence.

**Citation**:
A thin INTERNAL pointer from a span to the Evidence passage that supports it (an index into the returned passages). Resolved into a **ResponseCitation** before leaving the system.
_Avoid_: reference, source link, footnote

**ResponseCitation**:
The caller-facing citation: the resolved supporting passage (snippet + title/URL). What the API returns, so C1 ("every citation references a real passage") is verifiable at the boundary.

**Grounding**:
The check that an Answer is supported by its Evidence; an Answer either passes or is refused (block-only).
_Avoid_: hallucination check, fact-check

**Refusal**:
An honest "I couldn't find a grounded answer in the docs" returned when Evidence is insufficient - preferred over a confident guess.
_Avoid_: fallback, error, no-answer

### Ingestion & freshness

**Spine**:
Short form of **S3 evidence spine**: the replayable S3 store of GitLab content, custom Confluence-to-S3 exports, normalized evidence, metadata sidecars, and sync states. Native text-heavy Confluence may be tested as a proof-only shortcut, but it is not the default target path while its documented connector path depends on OpenSearch Serverless.
_Avoid_: data lake, raw store

**Tombstone**:
A marker for a removed or changed document so it is excluded from the index and never cited.
_Avoid_: soft delete, deletion flag

**Incremental Sync**:
A sync that reprocesses only genuinely changed, new, or deleted documents - never re-embedding unchanged ones.

**Sync State**:
The ingestion's record of what each source looked like at its last sync: per GitLab project the default branch and HEAD SHA, per Confluence page its version, space, parent and title, plus per document its change token, content fingerprints and indexed identifiers. The next run asks the source only for what changed since then ([[D-77]]); the fingerprints keep unchanged documents from being rewritten, and stored documents the source no longer lists are Tombstoned. Kept apart from the indexed corpus. The GitLab file keeps its old name, `manifest.json`.
_Avoid_: manifest (the pre-D-77 per-file hash comparison), index, catalogue, database

**Source Eligibility**:
The rule that a source may be indexed only if its owner approves it for org-wide employee retrieval. Restricted sources are made employee-readable upstream or excluded.

**Source Watermark**:
The record that one source's snapshot was captured and fully indexed: written only when the ingestion job that this run started reached a terminal success with no document failures AND that run achieved Export Completeness. Answering reads it before every lane, and every answer and Refusal reports the oldest one as `index.updatedAt`. An unknown, unreadable or old watermark never pauses answering: the response says `stale` when it is missing or older than `indexWarnAfterHours` (default 48), and `partial` when a source could not update some content ([[D-75]]). Only the operator pause stops answering. It is evidence of verified capture, not a timestamp of the last attempt.
_Avoid_: last sync time, last run timestamp

**Export Completeness**:
Whether a run actually read every document its source listing proved exists. A file that was listed but could not be fetched is preserved rather than Tombstoned, and makes the run incomplete. An incomplete run may index what it did read, but must not advance the Source Watermark - otherwise retained old content would keep looking freshly verified ([[D-27]]).
_Avoid_: partial sync, successful export

**Source Lease**:
Exclusive ownership of one source for the duration of a sync, taken by the exporter before its first write and held through indexing. A run that cannot take the lease exports nothing. Ownership expiry is safe by construction: the lease outlives the exporter's own runtime, so a lapsed lease means the writer is gone, not merely slow ([[D-28]]).
_Avoid_: lock, mutex, single-flight

### Cost & evaluation

**Experimental trial**:
Optional employee use of this RAG service to gather operational and answer-quality evidence before it is endorsed for general use. The trial is open to all employees; access does not imply that calibrated evaluation has passed.
_Avoid_: limited pilot, evaluated release, completed rollout

**Reservation**:
A single unit of the org-wide daily query budget consumed by a fresh guarded answer-producing attempt. A retry that performs a new attempt consumes another unit even if the previous attempt delivered no answer.
_Avoid_: quota, per-team reserve, credit

**Measured comparison** _(historical - superseded by ADR-0017, 2026-07-16)_:
The side-by-side test between the Managed Knowledge Base baseline and the S3 Vectors challenger using the same corpus, metadata, answer policy, questions, and scoring. `CUSTOM` model mode can be a data point inside that comparison; it is not the primary architecture split. **ADR-0017 replaced this measured gate with an owner choice: S3 Vectors is the target, validated by a ~30-question _cutover spot check_ (see below), not a measured accuracy/cost bake-off.**
_Avoid_: presenting it as the live architecture decision - the decision is made (ADR-0017)

**Cutover spot check** _(ADR-0017)_:
The ~30-question side-by-side pass of both `/query` endpoints (legacy Managed KB vs the S3 Vectors engine) on identical frozen corpus; the owner judges answers, citations, and refusals and gives a written go/no-go. On go, the client endpoint flips to S3 Vectors and the legacy `RagStack` is deleted after a soak. This - not a measured bake-off - is what decides cutover.
_Avoid_: measured comparison, bake-off

**Smoke Test**:
The cheap, manual accuracy-and-cost check with real questions. It is useful early evidence, but it does not replace the cutover spot check (ADR-0017) or the formal Eval Harness.
_Avoid_: eval (bare), sanity check

**Eval Harness**:
The deferred, formal accuracy system: a curated golden set, judge-based scoring, per-category bars, and a CI regression gate.
_Avoid_: eval (bare), test suite

**Launch Gate**:
The accuracy bar that must be green before launch.
_Avoid_: go-live check, acceptance
