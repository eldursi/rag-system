# Source import (`ingestion/`)

GitLab Markdown and Confluence page text are imported into the Corpus bucket, and the Knowledge Base's
S3 connector indexes them. There is no chunking, embedding or vector store here: that is managed.
One shared scope run serves every source; each source adds only its adapter (D-50). The code is TypeScript on Node.js (ADR-0025).

- Start with `AGENTS.md` in this folder: what lives here, entry points, rules and the tests
  that pin them.
- The sync rules are in `core/plan.ts` and `core/scope-run.ts`; the state design is ADR-0026.
- One adapter per source: `core/gitlab-scope-adapter.ts`, `core/confluence-scope-adapter.ts` (D-77).
- The architecture map is `docs/system/architecture.md` §3.2.

## What a run does
The 2 sync machines coordinate import and indexing (ADR-0022, D-265). The importer checks the event
`source` against `SOURCE_NAME`.

1. ImportSource (1 execution per source) runs `AcquireImport`: the acceptance Lambda owns `lock#<source>` as
   `import#<run>`, or answers `acquired: false` and the execution skips. A running previous execution, or an active
   source indexing job, causes the skip (ADR-0022).
2. ImportSource starts 1 child execution per project or space, with bounded concurrency. Each child calls the
   importer until the project or space completes or fails. The adapter lists the scope; for GitLab it compares the
   stored head with the current head (D-77). An unreadable project or space keeps its documents (D-74). The scope run
   writes changed bytes, removes documents that a finished inventory no longer lists, and keeps unread documents (D-61).
   It keeps 1 state file per scope and checks ownership (owner, expiry, draining) before each batch of writes. Each call
   takes an owner mark in the state file before its first write. A later call recovers the in-flight keys of a dead call by
   fetching them again. `RAG_INGEST_SCOPE_DONE` records each call's outcome and request counts.
3. ImportSource cleans up removed projects and spaces. A complete or safe import sends the 5-key index request to SQS
   and keeps ownership. An unsafe or failed import marks draining, drains 960 s, releases, emails and ends in
   `ImportFailed`.
4. IndexSource moves ownership to `index#<run>`, starts the Knowledge Base job, polls, and `FinaliseResult` commits a
   complete import or releases ownership when the outcome is known.

Each importer call stops at its time margin and saves progress. A call that dies leaves its owner mark until it expires;
the next call fetches its in-flight documents again. Sizing: `docs/13_connecting_data_sources.md`.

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
route | service-repo` (matches `IDENTIFIER_KINDS` in `core/gitlab-content.ts` and `identifierKinds` in
`contracts/document-metadata.contract.json`). Unknown
kinds are dropped.

## Run the tests
```
pnpm exec vitest run ingestion
```

## Required env (live)
- GitLab: `S3_BUCKET`,
  `GITLAB_TOKEN_SECRET_ARN`, `GITLAB_BASE_URL` (default gitlab.com).
- Confluence: `S3_BUCKET`, `CONFLUENCE_BASE_URL`,
  `CONFLUENCE_SECRET_ARN`.
- The allowlists are **files, not env vars** (D-121; Lambda env vars are capped at 4 KB in total):
  `allowed-projects.json` (GitLab) and `allowed-spaces.json` (Confluence), each a JSON array of strings in
  the package root, written at synth time from the CDK context `gitlabProjects` and `confluenceSpaces`.
  `loadAllowlist` in `aws/allowlist.ts` reads one; a missing, empty or malformed file raises at cold
  start (ADR-0010: closed by default).
- Both: `SOURCE_NAME`, `SYSTEM_STATE_TABLE_NAME`, `REQUESTS_PER_MINUTE`, `CONCURRENCY`,
  `AWS_REGION` (default eu-west-1, AGENTS.md rule 1).

## Remaining live checks
- Run the import against the selected real GitLab projects and Confluence spaces.
- The S3 connector's typed metadata file form is live-proven for the seed corpus; re-check it if
  the connector configuration changes.
- Each S3 data source's `inclusionPrefixes` must stay scoped to its source prefix (`gitlab/`,
  `confluence/`), so the connector never crawls the `ingestion-state/` prefix.
