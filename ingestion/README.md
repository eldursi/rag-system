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
The 2 sync machines coordinate export and ingestion (ADR-0022). The exporter checks the event
`source` against `SOURCE_NAME`.

1. ExportSource (1 execution per source) takes the Source lock (`export#<run>`) on `lock#<source>` in a
   native Step Functions state, with the acquire condition in `contracts/source-record.contract.json`.
   Held by another run: the condition fails and this execution exports nothing.
2. ExportSource starts 1 child execution per scope, with bounded concurrency. Each child calls the
   exporter until the scope finishes or reaches a limit. The adapter lists changes since the previous
   sync (D-77). A stale scope keeps its documents (D-74). The engine writes changed bytes, removes
   documents absent from a finished listing, and keeps unread documents (D-61). It saves per-scope
   checkpoints and checks lock ownership before writes. Each worker claims its scope with a conditional
   checkpoint write before external writes. A later claimant repairs an expired claim's in-flight writes
   without the SHA gate. GitLab writes exact-lookup rows for declared
   identifiers. `RAG_INGEST_SCOPE_DONE` records each call's outcome and request counts.
3. ExportSource cleans up removed scopes. Its native `Completion` state turns the scope results into 1 outcome (the contract's
   `completion` block). `ok` or `incomplete` keeps the lock and sends the ingestion request on SQS
   (ADR-0022). Any other outcome releases the lock in a native state.
4. IngestSource takes the lock over (`ingest#<run>`), reconciles and starts the Knowledge Base job, then
   commits a complete export or releases the lock when the outcome is known.

Each worker stops at its time margin and saves progress. A timed-out call makes the source interrupted;
the next run repairs its claim. Sizing: `docs/13_connecting_data_sources.md`.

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
- Both: `SOURCE_NAME`, `CONTROL_TABLE_NAME`, `SOURCE_LOCK_SECONDS`, `REQUESTS_PER_MINUTE`, `CONCURRENCY`,
  `AWS_REGION` (default eu-west-1, AGENTS.md rule 1).

## Remaining live checks
- Run the export against the selected real GitLab projects and Confluence spaces.
- The S3 connector's typed metadata file form is live-proven for the seed corpus; re-check it if
  the connector configuration changes.
- Each S3 data source's `inclusionPrefixes` must stay scoped to its source prefix (`gitlab/`,
  `confluence/`), so the connector never crawls the `ingestion-state/` prefix.
