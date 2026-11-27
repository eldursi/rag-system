# Glossary

This page is the glossary of the project: it fixes the meaning of each term.

- **The system** answers employees' questions from internal documents in GitLab and Confluence.
- **The method** is retrieval-augmented generation (RAG): the system finds the relevant passages first, and then writes an answer from them.
- **Scope:** internal, for the whole organisation, and it aims for high accuracy.
- **Engine:** an Amazon Bedrock Knowledge Base that stores its data in S3 Vectors.
- **Not here:** this page records no decisions. Decisions live in [`docs/adr/`][adr-folder] and the [decision log][decision-log]. The domain model, with owners and invariants, lives in [`docs/04_domain_model.md`][domain-model].

## Language

### Architecture model

**Target stacks**:
`RagIngestionStack` and `RagRetrievalStack`. They split the system into 2 stacks (ADR-0016) and use the S3 Vectors Knowledge Base (ADR-0017). (A stack is one group of AWS resources that is deployed together.)
_Avoid_: proposed target, challenger

**Four planes**:
The main architecture model. It has 4 parts: source sync, document processing and indexing, query pipeline, and serving and interaction.
_Avoid_: layers, arms, lanes (a lane is a retrieval path, see Answer lane), retrieval strategy (the old name of the query pipeline plane)

**S3 evidence spine**:
The S3 record of raw source files, cleaned-up evidence, metadata files and sync states. We can replay it to rebuild the index. A metadata file (`<file>.metadata.json`, the AWS term) is a small JSON file stored next to each document that holds its metadata.
_Avoid_: bucket dump, vector store, sidecar

### Retrieval core

**Knowledge Base**:
The retrieval core that Bedrock manages. It reads the documents, cuts them into chunks and turns the chunks into embeddings. (An embedding is a list of numbers that stands for the meaning of a text.) On S3 Vectors the Knowledge Base itself has no hybrid search and no reranker (which re-sorts the results) (ADR-0017). So the default path queries the vector index directly with Hybrid search. An option, off by default, re-sorts the results with Bedrock Rerank in eu-central-1, because eu-west-1 has no Rerank. We treat it as one managed unit behind a port. (A port is the interface through which our code calls it.)
_Avoid_: vector store, index, KB (in prose)

**Answer lane**:
The one retrieval path that every Query takes. The code names it `answer`, because no answer path runs a multi-step loop (an owner decision on cost and control, AGENTS.md rule 5). It makes a fixed sequence: 1 retrieval (Hybrid search, or the Knowledge Base `Retrieve` with `retrievalMode=semantic`), an optional Rerank, then `Converse`. It does not repeat. There is no second answer path ([D-203][d-203]).
_Avoid_: agentic retrieval, multi-hop search, agent loop

**Hybrid search**:
A search that combines a keyword search (BM25) and a meaning search (vectors) in 1 S3 Vectors `QueryVectors` call. S3 Vectors merges the 2 rankings with reciprocal rank fusion (RRF). The keyword part searches the chunk text field `AMAZON_BEDROCK_TEXT`. While that field is still building, the query runs on vectors only and the audit record says `hybridFallback`.
_Avoid_: keyword mode, BM25 mode

**Evidence**:
The retrieved passages that support an answer, together with the Citations that point into them. Evidence holds no generated text.
_Avoid_: context, chunks, results, sources

**Draft**:
What answer generation hands to the Answer policy. It holds 3 things: the generated text, its Evidence, and the retrieval trace. The retrieval trace lists each retrieved source's key, its score (where the engine returns one), and whether the answer cited it. The system can refuse an empty text.
_Avoid_: candidate answer, raw answer

**TraceEvent**:
A record of one step in answering a question, for example a `no-evidence` event or a grounding result. It goes to the audit record. We use these records to find faults.

### Query routing

**Query**:
A colleague's raw request. It holds the question text and optional filters. The MVP (minimum viable product, the first version) has no identity per user. The owner accepted this risk (ADR-0019).

**QueryClassification**:
The decision about which Tier a Query takes, plus any Identifiers that the system extracted.
_Avoid_: routing decision, intent

**Tier**:
The retrieval path that a Query takes. The `Tier` type has 1 value, `answer`: every Query takes the one Answer lane.
_Avoid_: route, mode. Use "lane" only in the term Answer lane.

**Exact Match**:
A hit that links an Identifier directly to a document, found in the exact index. The same Identifier always gives the same hit. An Exact Match never answers a Query. If the answer does not cite an Exact Match, the system returns it as a `related` link.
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

**Conversation**:
The questions and answers in one chat thread. The `ConversationTable` keeps the last 3 turns of a session for 24 hours; a follow-up is rewritten into a standalone question for retrieval. The API returns the session as `sessionId`, and the client sends it back in the header `x-rag-session-id` with the next question. In mode `secret-header` the `sessionId` is a sealed token that only the same signed-in user can use; in mode `none` it is the raw id ([D-122][d-122]). The audit record keeps only a SHA-256 of the id (`sessionHash`). "New conversation" in the chat forgets the session.
_Avoid_: chat history, memory, thread store

**Surface**:
A frontend that shows the answer. It builds the screen from the answer view-model (the data shaped for display) in `rag-chat-core`. The Backstage plugin and the standalone page are Surfaces. A Surface only draws. It decides no wording.
_Avoid_: leg

**Test MCP gateway**:
A dev-only Amazon Bedrock AgentCore Gateway in front of `POST /query`. It offers the MCP tool `ask_the_docs` to AI coding tools (MCP: a standard way for AI tools to call outside tools). It has no sign-in and is temporary until the company gateway exists (D-207). How to connect: `docs/connect-ai-coding-tool.md`.
_Avoid_: MCP server (it is a gateway, not our own server code)

### Ingestion & freshness

**Spine**:
The short form of **S3 evidence spine**. It is the S3 store of GitLab content, custom Confluence-to-S3 exports, cleaned-up evidence, metadata files and sync states. We can replay it to rebuild the index. We may test the native connector for text-heavy Confluence as a shortcut, but only as a proof. It is not the default target path, because its documented connector path depends on OpenSearch Serverless.
_Avoid_: data lake, raw store

**Tombstone**:
A marker for a removed or changed document. It keeps the document out of the index, so the system never cites it.
_Avoid_: soft delete, deletion flag

**Incremental Sync**:
A sync that reprocesses only the documents that really changed, are new or were deleted. It never embeds an unchanged document again.

**Sync State**:
The record that ingestion keeps of what each source looked like at its last sync. For each GitLab project, it holds the default branch and the HEAD SHA (the id of the newest commit). For each Confluence page, it holds the version, space, parent and title. For each document, it holds the change token, the content fingerprints and the indexed identifiers. The next run asks the source only for what changed since then. The fingerprints stop unchanged documents from being rewritten. The system Tombstones stored documents that the source no longer lists. The Sync State is kept apart from the indexed corpus, in 1 file per source: `ingestion-state/<source>/state.json` (`STATE_KEY` in `ingestion/<source>_export/content.py`). Each exporter can read and write only its own file.
_Avoid_: manifest, index, catalogue, database

**Allowlist**:
The approved GitLab project paths and Confluence space keys, set in CDK context `gitlabProjects` and `confluenceSpaces`. They ship as the files `allowed-projects.json` and `allowed-spaces.json` inside the exporter's deployment package, not as environment variables. A change needs a redeploy. A missing, empty or malformed file stops the exporter at start.
_Avoid_: whitelist, scope list

**Source Eligibility**:
The rule that the system may index a source only if its owner approves it for retrieval by all employees. A restricted source is either made readable by employees at its origin, or it is left out.

**Source Watermark**:
The record that the system captured one source's snapshot and indexed it fully. The system writes it only when 2 things are true. First, the ingestion job that this run started ended in a final success with no document failures. Second, the run achieved Export Completeness. Answering reads the watermark before every lane. Every answer and every Refusal reports the oldest watermark as `index.updatedAt`. A watermark that is unknown, unreadable or old never pauses answering. Instead, the response says `stale` when the watermark is missing or older than `indexWarnAfterHours` (default 48). It says `partial` when a source could not update some content ([D-75][d-75]). Only the operator pause stops answering. The watermark is evidence of a verified capture. It is not the time of the last attempt.
_Avoid_: last sync time, last run timestamp

**Export Completeness**:
Whether a run really read every document that the source listing proved to exist. If a file was listed but could not be fetched, the system keeps it and does not Tombstone it. That file makes the run incomplete. An incomplete run may index what it did read. But it must not advance the Source Watermark. If it did, old content that we kept would keep looking freshly verified.
_Avoid_: partial sync, successful export

**Source Lock**:
The 1 item per source (`lock#<source>`) that keeps 2 runs from working on one source at the same time. Each sync machine takes its own Hold on it: ExportAll while it exports the source, IngestAll while the Knowledge Base job reads it ([D-133][d-133]). Expiry of the lock is safe by design. The lock (24 h 30 min) lasts longer than each machine's 24 h timeout plus 1 exporter call. So a lapsed lock means that the holder has stopped, not only slowed down ([D-28][d-28]).
The code uses the name "lease": `DynamoSourceLease`, `ingestion/common/lease.py`, the `leaseOwner` field and the `LeaseLost` error. Use those names only when you cite the code.
_Avoid_: lease (except in code names), mutex, single-flight

**Hold**:
One run's possession of the Source Lock, from "add the lock" to "remove the lock". The owner names the machine and the run: `export#<run>` or `ingest#<run>`. A run removes only its own Hold; IngestAll's commit removes it in the same transaction as the Source Watermark.
_Avoid_: lease, claim

**Skip**:
A run leaves 1 source alone because another run holds its Source Lock (or the Knowledge Base is busy with a job). It writes nothing for that source and sends no email. A Skip is not a failure: the holder does the work. The exporter logs `RAG_SYNC_SOURCE_SKIPPED`.
_Avoid_: conflict, locked failure

**Batch plan**:
The list of batches that 1 run exports for 1 source, 1 after the other. A batch is a list of scopes (GitLab projects or Confluence spaces) whose estimated calls fit half of 1 exporter call. New scopes come first. The plan has no cap: the first import of a large list ends in 1 run.
_Avoid_: page, chunk (a chunk is a piece of a document in the Knowledge Base)

### Cost & evaluation

**Experimental trial**:
Optional use of this RAG service by employees. It gathers evidence about operation and answer quality before we endorse the service for general use. The trial is open to all employees. Access does not mean that a calibrated evaluation has passed.
_Avoid_: limited pilot, evaluated release, completed rollout

**Reservation**:
One unit of the daily query budget of the whole organisation. A new, guarded attempt to produce an answer uses 1 unit. A retry that makes a new attempt uses another unit, even if the previous attempt delivered no answer.
_Avoid_: quota, per-team reserve, credit

**Smoke Test**:
The cheap, manual check of accuracy and cost with real questions. It is useful early evidence. But it does not replace the formal Eval Harness.
_Avoid_: eval (bare), sanity check

**Eval Harness**:
The formal system that measures accuracy. It has 4 parts: a curated golden set (questions with known good answers), scoring by a judge, a minimum score for each category, and a CI regression gate (an automatic check that fails when quality drops). The code exists and calls only `/query`. The golden set holds 28 starter cases over the sample corpus (`eval/golden_set.json`). The owner golden set over the real corpus and calibrated bars do not exist yet, so the harness gates nothing today.
_Avoid_: eval (bare), test suite

**Launch Gate**:
The accuracy bar that must pass before launch.
_Avoid_: go-live check, acceptance

[adr-folder]: docs/adr/
[decision-log]: docs/decision-log.md
[d-28]: docs/decision-log.md#d-28
[d-75]: docs/decision-log.md#d-75
[d-122]: docs/decision-log.md#d-122
[d-203]: docs/decision-log.md#d-203
[d-133]: docs/decision-log.md#d-133
[domain-model]: docs/04_domain_model.md
