# RAG System

Internal, org-wide, high-accuracy retrieval-augmented question answering over internal docs (GitLab, Confluence, Jira), built on Amazon Bedrock Managed Knowledge Base. This is the ubiquitous language for the project — a glossary only. Decisions live in [`docs/adr/`](./docs/adr/); the domain model with owners and invariants lives in [`docs/04_domain_model.md`](./docs/04_domain_model.md).

## Language

### Retrieval core

**Knowledge Base**:
The Bedrock-managed retrieval core that owns parsing, chunking, embedding, hybrid search, and reranking. We treat it as one managed unit behind a port.
_Avoid_: vector store, index, KB (in prose)

**Agentic Retrieval**:
Multi-hop retrieval that decomposes a query into sub-queries, retrieves, judges sufficiency, and iterates up to a bound. The `AgenticRetrieveStream` path.
_Avoid_: multi-hop search, agent loop

**Simple Retrieval**:
A single-pass hybrid retrieve, no decomposition. The `Retrieve` path.
_Avoid_: vanilla RAG, basic search

**Managed mode / Custom mode**:
The two foundation-model choices for the agentic loop. **Managed** uses AWS's selected planning model (flat-priced); **Custom** uses our own model (billed per token). The choice is settled by the bake-off.
_Avoid_: BYO model, proprietary model

**Smart Parsing**:
The managed multimodal document parsing applied at ingestion (images, tables, diagrams). Only S3/Custom sources get it — connectors like Confluence skip it.

**Evidence**:
The retrieved passages that back an answer. On the agentic path (`generateResponse=true`) it also carries the managed **generatedAnswer** synthesised over those passages; the simple/exact paths leave it unset and the answer is taken from the top passage.
_Avoid_: context, chunks, results, sources

**Sufficiency**:
The agentic loop's judgement that the Evidence is enough to answer. Owned by the managed loop, not us.

**TraceEvent**:
A per-step record emitted by the agentic loop (planning, retrieval, expansion, status) used for diagnosis.

### Query routing

**Query**:
A colleague's raw request: question text plus source network metadata and optional filters. MVP has no per-user identity (ADR-0009 accepted risk).

**QueryClassification**:
The decision of which Tier a Query takes, plus any extracted Identifiers.
_Avoid_: routing decision, intent

**Tier**:
A retrieval path a Query is routed to: Simple, Exact, Agentic, or Live.
_Avoid_: lane, route, mode

**Exact Match**:
A deterministic Identifier-to-document hit, used where semantic search is weak on exact strings.
_Avoid_: keyword hit, lookup result

**Identifier**:
An exact string that names a thing: a Jira key, error code, feature-flag name, route, or service/repo name.

**Live Context**:
Live Jira issue detail fetched at query time rather than indexed, because it changes too fast to index.
_Avoid_: real-time data, fresh ticket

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
An honest "I couldn't find a grounded answer in the docs" returned when Evidence is insufficient — preferred over a confident guess.
_Avoid_: fallback, error, no-answer

### Ingestion & freshness

**Spine**:
The S3 store of re-indexable source documents (GitLab Markdown). Confluence bypasses the Spine by going straight into the managed index.
_Avoid_: data lake, raw store

**Tombstone**:
A marker for a removed or changed document so it is excluded from the index and never cited.
_Avoid_: soft delete, deletion flag

**Incremental Sync**:
A sync that reprocesses only genuinely changed, new, or deleted documents — never re-embedding unchanged ones.

**Manifest**:
The ingestion's record of prior per-document state (a content fingerprint per source document) used to decide what actually changed since the last run, so unchanged documents are not rewritten and removed ones are Tombstoned. Kept apart from the indexed corpus.
_Avoid_: index, catalogue, database

**Source Eligibility**:
The rule that a source may be indexed only if its owner approves it for org-wide employee retrieval. Restricted sources are made employee-readable upstream or excluded.

### Cost & evaluation

**Reservation**:
A single unit of the org-wide daily query budget, claimed before an Agentic call. Org-wide only — there is no per-team breakdown.
_Avoid_: quota, per-team reserve, credit

**Bake-off**:
The week-one comparison of Managed vs Custom mode on measured accuracy and cost, which decides the foundation model.
_Avoid_: POC, spike

**Smoke Test**:
The cheap, manual week-one accuracy-and-cost check (~20 real questions, judged by eye) that gates the MVP. Distinct from the Eval Harness.
_Avoid_: eval (bare), sanity check

**Eval Harness**:
The deferred, formal accuracy system: a curated golden set, judge-based scoring, per-category bars, and a CI regression gate.
_Avoid_: eval (bare), test suite

**Launch Gate**:
The accuracy bar that must be green before launch.
_Avoid_: go-live check, acceptance
