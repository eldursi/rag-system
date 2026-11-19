# Source export (`ingestion/`)

GitLab Markdown and Confluence page text are exported into the S3 spine, and the Knowledge Base's
S3 connector indexes them. There is no chunking, embedding or vector store here: that is managed.
One shared engine runs every source; each source is an adapter (D-50).

- Start with `AGENTS.md` in this folder: what lives here, entry points, seams, rules and the tests
  that pin them.
- The seam is the docstring at the top of `common/engine.py`.
- One adapter per source: `gitlab_export/adapter.py`, `confluence_export/adapter.py` (D-77).
- The architecture map is `docs/system/architecture.md` §3.2.

## What a run does
The 2 sync machines (design 69 v5.3, D-133) invoke the exporter Lambda with 1 action at a time
(`common/protocol.py`; shapes in `contracts/sync-protocol.contract.json`). Each action checks the
event `source` against `SOURCE_NAME`.

1. ExportAll sends `acquire` with `plan: true`: the exporter adds the `export#<run>` hold on
   `lock#<source>` and returns the batch plan (new scopes first, no cap). Held by another run: it
   returns `acquired: false` and logs `RAG_SYNC_SOURCE_SKIPPED`; the source is skipped.
2. ExportAll sends `exportBatch` once per batch, 1 after the other. For each scope of the batch,
   the adapter lists only what changed since the sync state (D-77). A project or space that cannot
   be listed is stale and keeps its documents (D-74). The engine writes a body or sidecar only when
   its bytes changed (I1), Tombstones documents that left the listing, keeps an unread document and
   marks the batch incomplete (F3, D-61). It saves the sync state every 200 documents and re-reads
   the lock before each save (`LockLost` when another run took it). GitLab only: exact-lookup rows
   go to DynamoDB for author-declared identifiers. 1 `RAG_INGEST_SCOPE_DONE` line per scope gives
   its calls, HTTP 429s and time.
3. ExportAll sends `summarise` (1 outcome) and `release` (removes its hold), then starts IngestAll.
4. IngestAll sends `acquire` (`ingest#<run>`), starts the Knowledge Base job itself, and then
   `commit` (watermark plus lock removal in 1 transaction) or `release`.

No clock decides anything (design 69 D5): there is no in-Lambda time budget. A batch is planned to
use half of the 15-minute Lambda timeout; a call that times out fails its source for that run, and
the next run goes on from the last save. Sizing: `docs/13_connecting_data_sources.md`.

ExportAll runs at 03:00 and 15:00 UTC (`SYNC_SCHEDULE_HOURS_UTC` in
`infra/constructs/sync-timing.ts`). There is no webhook (D-77).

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
- GitLab: `S3_BUCKET`, `EXACT_TABLE_NAME`, `KNOWLEDGE_BASE_ID`, `DATA_SOURCE_ID`,
  `GITLAB_TOKEN_SECRET_ARN`,
  `ALLOWED_PATH_PREFIXES` (CSV, optional), `GITLAB_BASE_URL` (default gitlab.com).
- Confluence: `S3_BUCKET`, `KNOWLEDGE_BASE_ID`, `DATA_SOURCE_ID`, `CONFLUENCE_BASE_URL`,
  `CONFLUENCE_SECRET_ARN`.
- The allowlists are **files, not env vars** (D-121; Lambda env vars are capped at 4 KB in total):
  `allowed-projects.json` (GitLab) and `allowed-spaces.json` (Confluence), each a JSON array of strings in
  the package root, written at synth time from the CDK context `gitlabProjects` and `confluenceSpaces`.
  `common/allowlist.py` `load_allowlist` reads one; a missing, empty or malformed file raises at cold
  start (ADR-0010: closed by default).
- Both: `SOURCE_NAME`, `CONTROL_TABLE_NAME`, `SOURCE_LEASE_SECONDS`, `TRIGGER_INGESTION`,
  `AWS_REGION` (default eu-west-1, AGENTS.md rule 1).

## Remaining live checks
- Run the export against the selected real GitLab projects and Confluence spaces.
- Keep `StartIngestionJob` permissions verified in the target account when changing IAM or KB wiring.
- The S3 connector's typed metadata sidecar form is live-proven for the seed corpus; re-check it if
  the connector configuration changes.
- Each S3 data source's `inclusionPrefixes` must stay scoped to its source prefix (`gitlab/`,
  `confluence/`), so the connector never crawls the `ingestion-state/` prefix.
