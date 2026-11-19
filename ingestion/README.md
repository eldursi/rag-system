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
1. `common/handler.py` `run_export` takes the source lease before the first write (D-28, D-70).
2. The adapter lists only what changed since the sync state (D-77). A project or space that cannot
   be listed is stale and keeps its documents (D-74). If no scope can be listed, the run aborts.
3. The engine writes a body or sidecar only when its bytes changed (I1), Tombstones documents that
   left the listing (F1), and keeps an unread document and marks the run incomplete (F3, D-61).
4. GitLab only: exact-lookup rows go to DynamoDB for author-declared identifiers. An identifier
   that more than one document claims is indexed for neither.
5. The engine calls the KB trigger on every run. With the sync workflow on, infra sets
   `TRIGGER_INGESTION=false`: the workflow starts the job and the summary reports
   `ingest_triggered: false`.
6. The summary goes back to Step Functions, which commits or releases the source record.

Run budget (D-96). The engine saves the sync state after each project or space, so a run that
stops keeps the completed ones and the next run resumes. The handler passes the Lambda's remaining
time (`context.get_remaining_time_in_millis()`); the engine starts no new project or space with
less than 90 s left (`EXPORT_RESERVE_SECONDS` overrides it). It then logs one
`RAG_INGEST_BUDGET_STOP` line with the scopes left, and the summary reports `exportComplete: false`,
`incompleteReason: "time budget"` and `scopesNotReached`. The workflow withholds the watermark and
releases the lease. The Lambda timeout is 15 minutes. Sizing: `docs/13_connecting_data_sources.md`.

Known limit (ticket 69, not built). The time check runs only between scopes. Before the first scope,
`run_sync` calls `adapter.list_changes(prior)` over every allowlisted project or space, and that listing
has no time check and saves nothing. At company scale (about 960 GitLab projects, about 5 GitLab calls
each on a first run) the listing alone takes longer than 1 run, so the Lambda times out, nothing is
saved, and the next run repeats the same listing. Design 69 v4 cures it with batch-scoped invocations
(`.scratch/architecture-review-2026-11/design-69-sync-shape-c-v4.md`, section 2.1).

The workflow runs at 03:00 and 15:00 UTC (`SYNC_SCHEDULE_HOURS_UTC` in
`infra/constructs/sync-workflow-construct.ts`). There is no webhook (D-77).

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
