# Source export (`ingestion/`)

GitLab Markdown and Confluence page text are exported into the Corpus bucket, and the Knowledge Base's
S3 connector indexes them. There is no chunking, embedding or vector store here: that is managed.
One shared engine runs every source; each source adds only its source adapter (D-50).

- Start with `AGENTS.md` in this folder: what lives here, entry points, rules and the tests
  that pin them.
- The engine's entry point is the docstring at the top of `common/engine.py`.
- One source adapter per source: `gitlab_export/adapter.py`, `confluence_export/adapter.py` (D-77).
- The architecture map is `docs/system/architecture.md` §3.2.

## What a run does
The 2 sync machines (D-133) invoke the exporter Lambda with 1 action at a time
(`common/protocol.py`; shapes in `contracts/sync-protocol.contract.json`). Each action checks the
event `source` against `SOURCE_NAME`.

1. ExportSource (1 execution per source) takes the Source lock (`export#<run>`) on `lock#<source>` in a
   native Step Functions state, with the acquire condition in `contracts/source-record.contract.json`.
   Held by another run: the condition fails and this execution exports nothing.
   ExportSource then sends `plan`: the exporter reads the sync state and returns the batch plan
   (new scopes first, no cap). `plan` writes nothing.
2. ExportSource sends `exportBatch` once per batch, 1 after the other. For each scope of the batch,
   the adapter lists only what changed since the sync state (D-77). A project or space that cannot
   be listed is stale and keeps its documents (D-74). The engine writes a body or metadata file only when
   its bytes changed (I1), marks documents that left the listing as removed, keeps an unread document and
   marks the batch incomplete (F3, D-61). It saves the sync state every 200 documents and re-reads
   the lock before each save (`LockLost` when another run took it). GitLab only: exact-lookup rows
   go to DynamoDB for author-declared identifiers. 1 `RAG_INGEST_SCOPE_DONE` line per scope gives
   its calls, HTTP 429s and time.
3. ExportSource's native `Completion` state turns the batch results into 1 outcome (the contract's
   `completion` block). `ok` or `incomplete` keeps the lock and sends the ingestion request on SQS
   (ADR-0022). Any other outcome releases the lock in a native state.
4. IngestSource (`sync_ingest`) takes the lock over (`ingest#<run>`), starts the Knowledge Base job, and then
   `commit` (last complete sync plus lock removal in 1 transaction) or `release`.

No clock decides anything: there is no in-Lambda time budget. A batch is planned to
use half of the 15-minute Lambda timeout. A call that times out marks only that batch incomplete (D-136):
the later batches run, the source gets no last complete sync, and the next run goes on from the last save. Sizing: `docs/13_connecting_data_sources.md`.

ExportSource runs twice a day for each source ([times](../docs/system/architecture.md#the-ingestion-path-end-to-end)). There is no webhook (D-77).

## Front-matter contract (GitLab; a constrained subset, not general YAML)
```
---
title: Deploy Runbook
identifiers: service-repo:payments-api, route:/checkout
---
# body...
```
`identifiers` is a comma list of `kind:value`; kinds must be one of `jira-key | feature-flag |
route | service-repo` (matches `IdentifierKind` in `src/core/entities/entities.ts`). Unknown
kinds are dropped.

## Run the tests
```
cd ingestion && python3 -m unittest discover -s tests -t .
```

## Required env (live)
- GitLab: `S3_BUCKET`, `EXACT_TABLE_NAME`,
  `GITLAB_TOKEN_SECRET_ARN`, `GITLAB_BASE_URL` (default gitlab.com).
- Confluence: `S3_BUCKET`, `CONFLUENCE_BASE_URL`,
  `CONFLUENCE_SECRET_ARN`.
- The allowlists are **files, not env vars** (D-121; Lambda env vars are capped at 4 KB in total):
  `allowed-projects.json` (GitLab) and `allowed-spaces.json` (Confluence), each a JSON array of strings in
  the package root, written at synth time from the CDK context `gitlabProjects` and `confluenceSpaces`.
  `common/allowlist.py` `load_allowlist` reads one; a missing, empty or malformed file raises at cold
  start (ADR-0010: closed by default).
- Both: `SOURCE_NAME`, `CONTROL_TABLE_NAME`, `SOURCE_LOCK_SECONDS`,
  `AWS_REGION` (default eu-west-1, AGENTS.md rule 1).

## Remaining live checks
- Run the export against the selected real GitLab projects and Confluence spaces.
- The S3 connector's typed metadata file form is live-proven for the seed corpus; re-check it if
  the connector configuration changes.
- Each S3 data source's `inclusionPrefixes` must stay scoped to its source prefix (`gitlab/`,
  `confluence/`), so the connector never crawls the `ingestion-state/` prefix.
