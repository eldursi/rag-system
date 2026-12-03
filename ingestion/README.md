# Source import (`ingestion/`)

GitLab Markdown and Confluence page text are imported into the Corpus bucket, and the Knowledge Base's
S3 connector indexes them. There is no chunking, embedding or vector store here: that is managed.
One shared engine runs every source; each source adds only its source adapter (D-50).

- Start with `AGENTS.md` in this folder: what lives here, entry points, rules and the tests
  that pin them.
- The engine's entry point is the docstring at the top of `common/engine.py`.
- One source adapter per source: `gitlab_import/adapter.py`, `confluence_import/adapter.py` (D-77).
- The architecture map is `docs/system/architecture.md` §3.2.

## What a run does
The 2 sync machines coordinate import and indexing (ADR-0022, D-265). The importer checks the event
`source` against `SOURCE_NAME`.

1. ImportSource (1 execution per source) runs `AcquireImport`: the acceptance Lambda owns `lock#<source>` as
   `import#<run>`, or answers `acquired: false` and the execution skips. A running previous execution, or an active
   source indexing job, causes the skip (ADR-0022).
2. ImportSource starts 1 child execution per project or space, with bounded concurrency. Each child calls the
   importer until the project or space completes or fails. The adapter lists changes since the previous
   sync (D-77). An unreadable project or space keeps its documents (D-74). The engine writes changed bytes, removes
   documents absent from a finished listing, and keeps unread documents (D-61). It saves per-project-or-space
   checkpoints and checks ownership (owner, expiry, draining) before writes. Each call claims its project or space with
   a conditional checkpoint write before external writes. A later claimant repairs an expired claim's in-flight writes
   without the SHA gate. `RAG_INGEST_SCOPE_DONE` records each call's outcome and request counts.
3. ImportSource cleans up removed projects and spaces. A complete or safe import sends the 5-key index request to SQS
   and keeps ownership. An unsafe or failed import marks draining, drains 960 s, releases, emails and ends in
   `ImportFailed`.
4. IndexSource moves ownership to `index#<run>`, starts the Knowledge Base job, polls, and `FinaliseResult` commits a
   complete import or releases ownership when the outcome is known.

Each importer call stops at its time margin and saves progress. A timed-out call is an unsafe write; the next
claimant repairs its claim. Sizing: `docs/13_connecting_data_sources.md`.

ImportSource runs twice a day for each source ([times](../docs/system/architecture.md#the-ingestion-path-end-to-end)). There is no webhook (D-77).

## Front-matter contract (GitLab; a constrained subset, not general YAML)
```
---
title: Deploy Runbook
identifiers: service-repo:payments-api, route:/checkout
---
# body...
```
`identifiers` is a comma list of `kind:value`; kinds must be one of `jira-key | feature-flag |
route | service-repo` (matches `IDENTIFIER_KINDS` in `gitlab_import/models.py` and `identifierKinds` in
`contracts/document-metadata.contract.json`). Unknown
kinds are dropped.

## Run the tests
```
cd ingestion && python3 -m unittest discover -s tests -t .
```

## Required env (live)
- GitLab: `S3_BUCKET`,
  `GITLAB_TOKEN_SECRET_ARN`, `GITLAB_BASE_URL` (default gitlab.com).
- Confluence: `S3_BUCKET`, `CONFLUENCE_BASE_URL`,
  `CONFLUENCE_SECRET_ARN`.
- The allowlists are **files, not env vars** (D-121; Lambda env vars are capped at 4 KB in total):
  `allowed-projects.json` (GitLab) and `allowed-spaces.json` (Confluence), each a JSON array of strings in
  the package root, written at synth time from the CDK context `gitlabProjects` and `confluenceSpaces`.
  `common/allowlist.py` `load_allowlist` reads one; a missing, empty or malformed file raises at cold
  start (ADR-0010: closed by default).
- Both: `SOURCE_NAME`, `SYSTEM_STATE_TABLE_NAME`, `REQUESTS_PER_MINUTE`, `CONCURRENCY`,
  `AWS_REGION` (default eu-west-1, AGENTS.md rule 1).

## Remaining live checks
- Run the import against the selected real GitLab projects and Confluence spaces.
- The S3 connector's typed metadata file form is live-proven for the seed corpus; re-check it if
  the connector configuration changes.
- Each S3 data source's `inclusionPrefixes` must stay scoped to its source prefix (`gitlab/`,
  `confluence/`), so the connector never crawls the `ingestion-state/` prefix.
