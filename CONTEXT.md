# RAG System

This system answers employees' questions from internal documents in GitLab and Confluence. It finds the relevant passages first, and then it writes an answer from them. This method is called retrieval-augmented generation (RAG). The system is internal, it serves the whole organisation, and it aims for high accuracy. It is built on an Amazon Bedrock Knowledge Base that stores its data in S3 Vectors. This page is the glossary of the project: it fixes the meaning of each term. It records no decisions. Decisions live in [`docs/adr/`](docs/adr/). The domain model, with owners and invariants, lives in [`docs/04_domain_model.md`](docs/04_domain_model.md).

## Language

### Architecture model

**Legacy stack**:
The single `RagStack` in `infra/app.ts`. It uses the Bedrock Managed Knowledge Base path. It is built only when a deploy passes `--context legacyStack=true` (D-105). Ticket 25 deletes it. Do not build new work on it. (A stack is one group of AWS resources that is deployed together.)
_Avoid_: current deployed proof, final architecture

**Target stacks**:
`RagIngestionStack` and `RagRetrievalStack`. They split the system into 2 stacks (ADR-0016) and use the S3 Vectors Knowledge Base (ADR-0017). New work goes here.
_Avoid_: proposed target, challenger

**Historic / superseded**:
Older plans from before the launch gate, earlier drafts of the architecture, and out-of-date implementation notes. We keep them only for context. Do not use them as build instructions, unless someone has checked them against the current docs, the active ADRs (architecture decision records) and `AGENTS.md` (which `CLAUDE.md` imports).
_Avoid_: current plan, implementation source of truth

**Four planes**:
The main architecture model. It has 4 parts: source sync, document processing and indexing, retrieval strategy, and serving and interaction.
_Avoid_: layers, arms, lanes

**S3 evidence spine**:
The S3 record of raw source files, cleaned-up evidence, metadata sidecars and sync states. We can replay it to rebuild the index. A sidecar is a small JSON file stored next to each document that holds its metadata.
_Avoid_: bucket dump, vector store

**Source sync plane**:
The part that fetches approved content from GitLab and from our own Confluence-to-S3 exports. There is no Jira source (D-47).
_Avoid_: ingestion plane when talking only about source fetch

### Retrieval core

**Knowledge Base**:
The retrieval core that Bedrock manages. It reads the documents, cuts them into chunks and turns the chunks into embeddings. (An embedding is a list of numbers that stands for the meaning of a text.) On S3 Vectors it has no hybrid search (which mixes keyword search and meaning search) and no reranker (which re-sorts the results) (ADR-0017, D-52). An experiment, off by default, can re-sort the results with Bedrock Rerank in eu-central-1 (D-100). We treat it as one managed unit behind a port. (A port is the interface through which our code calls it.)
_Avoid_: vector store, index, KB (in prose)

**Agentic Retrieval**:
Retrieval in several steps. It splits a query into smaller sub-queries and retrieves passages for them. Then it judges whether the evidence is enough, and it repeats up to a set limit. This is the `AgenticRetrieveStream` path. Only the legacy Managed Knowledge Base engine uses it. By default the S3 Vectors engine makes a single `RetrieveAndGenerate` pass. The Converse experiment (`generationPath=converse`, off by default, D-100) makes a fixed sequence instead: `Retrieve`, an optional Rerank, then `Converse`. Neither repeats.
_Avoid_: multi-hop search, agent loop

**Simple Retrieval**:
One retrieval pass, with no splitting into sub-queries. This is the `Retrieve` path. No route has selected it since D-68. Every question takes the one answer lane.
_Avoid_: vanilla RAG, basic search

**Managed mode / Custom mode**:
The 2 choices of foundation model (the large AI model) inside the agentic retrieval path. **Managed** uses the planning model that AWS selects. **Custom** uses our own model, and AWS bills it per token. This is a choice about price and runtime inside one retrieval option. It is not the whole architecture decision.
_Avoid_: architecture winner, BYO model

**Smart Parsing**:
The older Bedrock Managed Knowledge Base name for managed multimodal parsing (reading images and other content that is not text). The system does not do multimodal parsing. We deleted attachment capture and Bedrock Data Automation extraction (D-71). Ingestion indexes page text and Markdown text only.

**Evidence**:
The retrieved passages that support an answer, together with the Citations that point into them. Evidence holds no generated text (D-68).
_Avoid_: context, chunks, results, sources

**Draft**:
What answer generation hands to the Answer policy. It holds 3 things: the generated text, its Evidence, and the retrieval trace. The retrieval trace lists each retrieved source's key, its score (where the engine returns one), and whether the answer cited it. The system can refuse an empty text.
_Avoid_: candidate answer, raw answer

**Sufficiency**:
The judgement of the agentic loop that the Evidence is enough to answer. The managed loop makes this judgement, not our code.

**TraceEvent**:
A record of one step that the agentic loop emits (planning, retrieval, expansion or status). We use these records to find faults.

### Query routing

**Query**:
A colleague's raw request. It holds the question text and optional filters. The MVP (minimum viable product, the first version) has no identity per user. The owner accepted this risk (ADR-0009/0019).

**QueryClassification**:
The decision about which Tier a Query takes, plus any Identifiers that the system extracted.
_Avoid_: routing decision, intent

**Tier**:
A retrieval path that the system sends a Query to. Every Query takes the one Agentic (answer) lane (D-53). The `Tier` type still names Simple, Exact and Live, but nothing reaches them.
_Avoid_: lane, route, mode

**Exact Match**:
A hit that links an Identifier directly to a document, found in the exact index. The same Identifier always gives the same hit. An Exact Match never answers a Query. If the answer does not cite an Exact Match, the system returns it as a `related` link (D-53).
_Avoid_: keyword hit, lookup result

**Identifier**:
An exact string that names a thing. Examples are a Jira-style key, an error code, a feature-flag name, a route, and a service or repo name. The classifier matches loosely, so a false match costs one lookup that finds nothing.

### Answering

**Answer**:
A generated response grounded in Evidence.

**Citation**:
A small INTERNAL pointer from a span of the answer to the Evidence passage that supports it. It is an index into the returned passages. The system turns it into a **ResponseCitation** before the answer leaves the system.
_Avoid_: reference, source link, footnote

**ResponseCitation**:
The citation that the caller sees. It holds the supporting passage (a snippet, a title and a URL). This is what the API returns. So the caller can verify C1 ("every citation references a real passage") at the boundary of the system.

**Grounding**:
The check that Evidence supports an Answer. An Answer either passes or is refused. The check only blocks; it never changes the Answer.
_Avoid_: hallucination check, fact-check

**Refusal**:
An honest reply of the form "I couldn't find a grounded answer in the docs". The system returns it when the Evidence is not enough. We prefer it to a confident guess.
_Avoid_: fallback, error, no-answer

**Surface**:
A frontend that shows the answer. It builds the screen from the answer view-model (the data shaped for display) in `rag-chat-core` (D-60). The Backstage plugin and the standalone page are Surfaces. A Surface only draws. It decides no wording.
_Avoid_: leg

### Ingestion & freshness

**Spine**:
The short form of **S3 evidence spine**. It is the S3 store of GitLab content, custom Confluence-to-S3 exports, cleaned-up evidence, metadata sidecars and sync states. We can replay it to rebuild the index. We may test the native connector for text-heavy Confluence as a shortcut, but only as a proof. It is not the default target path, because its documented connector path depends on OpenSearch Serverless.
_Avoid_: data lake, raw store

**Tombstone**:
A marker for a removed or changed document. It keeps the document out of the index, so the system never cites it.
_Avoid_: soft delete, deletion flag

**Incremental Sync**:
A sync that reprocesses only the documents that really changed, are new or were deleted. It never embeds an unchanged document again.

**Sync State**:
The record that ingestion keeps of what each source looked like at its last sync. For each GitLab project, it holds the default branch and the HEAD SHA (the id of the newest commit). For each Confluence page, it holds the version, space, parent and title. For each document, it holds the change token, the content fingerprints and the indexed identifiers. The next run asks the source only for what changed since then ([[D-77]]). The fingerprints stop unchanged documents from being rewritten. The system Tombstones stored documents that the source no longer lists. The Sync State is kept apart from the indexed corpus. The GitLab file keeps its old name, `manifest.json`.
_Avoid_: manifest (the pre-D-77 per-file hash comparison), index, catalogue, database

**Source Eligibility**:
The rule that the system may index a source only if its owner approves it for retrieval by all employees. A restricted source is either made readable by employees at its origin, or it is left out.

**Source Watermark**:
The record that the system captured one source's snapshot and indexed it fully. The system writes it only when 2 things are true. First, the ingestion job that this run started ended in a final success with no document failures. Second, the run achieved Export Completeness. Answering reads the watermark before every lane. Every answer and every Refusal reports the oldest watermark as `index.updatedAt`. A watermark that is unknown, unreadable or old never pauses answering. Instead, the response says `stale` when the watermark is missing or older than `indexWarnAfterHours` (default 48). It says `partial` when a source could not update some content ([[D-75]]). Only the operator pause stops answering. The watermark is evidence of a verified capture. It is not the time of the last attempt.
_Avoid_: last sync time, last run timestamp

**Export Completeness**:
Whether a run really read every document that the source listing proved to exist. If a file was listed but could not be fetched, the system keeps it and does not Tombstone it. That file makes the run incomplete. An incomplete run may index what it did read. But it must not advance the Source Watermark. If it did, old content that we kept would keep looking freshly verified ([[D-27]]).
_Avoid_: partial sync, successful export

**Source Lease**:
Exclusive ownership of one source for the length of a sync. The exporter (the code that copies documents from the source into S3) takes the lease before its first write and holds it through indexing. A run that cannot take the lease exports nothing. Expiry of the lease is safe by design. The lease lasts longer than the exporter's own runtime. So a lapsed lease means that the writer is gone, not only slow ([[D-28]]).
_Avoid_: lock, mutex, single-flight

### Cost & evaluation

**Experimental trial**:
Optional use of this RAG service by employees. It gathers evidence about operation and answer quality before we endorse the service for general use. The trial is open to all employees. Access does not mean that a calibrated evaluation has passed.
_Avoid_: limited pilot, evaluated release, completed rollout

**Reservation**:
One unit of the daily query budget of the whole organisation. A new, guarded attempt to produce an answer uses 1 unit. A retry that makes a new attempt uses another unit, even if the previous attempt delivered no answer.
_Avoid_: quota, per-team reserve, credit

**Measured comparison** _(historical - superseded by ADR-0017, 2026-07-16)_:
The side-by-side test of the Managed Knowledge Base baseline against the S3 Vectors challenger. Both used the same corpus, metadata, answer policy, questions and scoring. The `CUSTOM` model mode can be 1 data point in that comparison. It is not the main architecture split. **ADR-0017 replaced this measured gate with a choice by the owner. S3 Vectors is the target. A _cutover spot check_ of about 30 questions (see below) validates it. A measured bake-off of accuracy and cost does not.**
_Avoid_: presenting it as the live architecture decision - the decision is made (ADR-0017)

**Cutover spot check** _(ADR-0017)_:
A side-by-side pass of about 30 questions through both `/query` endpoints (the legacy Managed Knowledge Base and the S3 Vectors engine). Both use the same frozen corpus. The owner judges the answers, citations and refusals, and gives a written go or no-go. On a go, the client endpoint switches to S3 Vectors. After a soak period (a time of running in parallel), the team deletes the legacy `RagStack`. This check, and not a measured bake-off, decides the cutover.
_Avoid_: measured comparison, bake-off

**Smoke Test**:
The cheap, manual check of accuracy and cost with real questions. It is useful early evidence. But it does not replace the cutover spot check (ADR-0017) or the formal Eval Harness.
_Avoid_: eval (bare), sanity check

**Eval Harness**:
The formal system that measures accuracy. It has 4 parts: a curated golden set (questions with known good answers), scoring by a judge, a minimum score for each category, and a CI regression gate (an automatic check that fails when quality drops). The code exists and calls only `/query` (D-83). The owner golden set and calibrated bars do not exist yet (ticket 13), so the harness gates nothing today.
_Avoid_: eval (bare), test suite

**Launch Gate**:
The accuracy bar that must pass before launch.
_Avoid_: go-live check, acceptance
