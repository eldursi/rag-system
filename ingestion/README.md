# GitLab export ingestion (`ingestion/`)

The **custom-runtime ingestion** we keep (ADR-0012, docs/01 §9): there is no native GitLab connector,
so we export employee-readable Markdown into the S3 spine and let the KB's S3 connector index it.
Confluence page text takes the same path (`confluence_export/`, same engine, D-50). **No
chunking/embedding/vector store here - that is managed.** This README stays scoped to the GitLab
export; the engine docstring in `common/engine.py` is the seam for every source.

> **Status (2026-11-18): GitLab and Confluence sync through one shared engine** (`common/engine.py`,
> D-50). `RagIngestionStack` deploys the per-source Lambdas and the Step Functions sync (D-72, `DEPLOY.md`).
> Tests run with zero AWS calls. Real GitLab and Confluence tokens, projects, spaces and source-owner
> approvals are pre-launch configuration.

## What it does (ticket #11 / slice 3)
- Lists **only allowlisted, employee-readable, org-wide-approved** repos/paths (ADR-0010,
  AGENTS.md rule 7) - no "discover all projects" path. **Change-only (D-77):** per project it
  compares the default branch HEAD SHA with the sync state, and fetches only the files the compare
  names; Confluence compares page versions the same way. **Per-project isolation (D-74):** a repo that
  can't be enumerated after retries keeps all its docs (no Tombstones), is recorded `stale` with its
  last good sync, and logs `RAG_INGEST_PROJECT_STALE` (alarmed); the other repos sync and the
  watermark advances with `partial = true`. If **no** allowlisted repo can be enumerated, the whole
  sync aborts rather than mistaking the missing docs for deletions.
- **SHA-gated idempotent writes (invariant I1):** writes a `.md` / `.metadata.json` object **only
  when its bytes actually changed** (content SHA of the cleaned body, recorded in an S3 manifest
  keyed by `repo+path`), so the connector never re-embeds an unchanged doc. Cosmetic edits (CRLF,
  trailing whitespace, front-matter-only changes) do not rewrite the body.
- **Tombstones (F1):** a doc present last run but gone now → its S3 objects + exact-index rows are
  deleted, so a removed doc is never cited. A doc that *exists but failed to fetch* this run is
  **preserved**, not tombstoned.
- Writes **exact-lookup** rows to DynamoDB for author-declared identifiers (front-matter
  `identifiers:`), keyed `kind#value` to match `DynamoExactLookup` (no invented heuristic
  detection - that is the classifier's job, ticket #9). An identifier claimed by **more than one
  doc is ambiguous → indexed for neither** (and counted as a conflict).
- Exact rows contain a bounded, cleaned Markdown evidence excerpt, never just a document title.
  Deprecated or body-empty documents are ineligible for Exact Match; a live→deprecated transition
  removes its prior exact row. `tests/fixtures/exact_index_contract.json` is the Python-writer /
  TypeScript-reader contract fixture for the Dynamo item shape. Rows carry
  `exactEvidenceVersion: 1`; the reader rejects unversioned legacy title-only rows.
- **Upgrading an existing deployment migrates those rows automatically, once.** A Bedrock
  re-index does NOT do this: `StartIngestionJob` re-reads S3 and never touches the DynamoDB exact
  table, and identifier writes are diffed against the manifest, so a document nobody edited would
  keep its legacy row forever and answer every identifier query with a backend error. The manifest
  version is the migration signal: state written before the evidence contract (version 2) makes
  the next sync rewrite every eligible identifier, WITHOUT rewriting bodies - migrating the
  projection must never re-embed the corpus. The manifest is then persisted at the current
  version, so the run happens once and ordinary diffing resumes. A deployment that already wrote
  versioned rows simply re-writes them identically. A genuinely empty destination account has no
  manifest and is unaffected. Documents that could not be fetched during the migration run keep
  their legacy rows (their evidence was not read, so it must not be rewritten from stale state)
  and migrate on the first run that reads them successfully. **That deferral is why an incomplete
  run does not advance the manifest version:** the version is what closes the migration window, so
  closing it after a run that skipped some identifiers would strand those rows at the legacy schema
  permanently - ordinary diffing never emits a write for an unchanged document. A single transient
  fetch failure on the upgrade night would have been enough. While a source stays incomplete each
  run re-writes the identifiers it could read; those puts are idempotent and re-embed nothing.
- Triggers the KB's incremental sync (`StartIngestionJob`) **unconditionally each run**:
  the sync no-ops on unchanged S3, so an asynchronously-FAILED ingestion job self-heals on
  the next sync run (03:00 or 15:00 UTC) rather than leaving the KB stale.
- Runs twice a day, at 03:00 and 15:00 UTC (`SYNC_SCHEDULE_HOURS_UTC` in
  `infra/constructs/sync-workflow-construct.ts`), through the Step Functions sync workflow. One missed
  run leaves the index about 24 hours old, inside the 48-hour stale warning (D-75). There is no
  webhook: a push is picked up at the next run (D-77).

## Layout
```
common/            # the shared engine and what every source uses:
                    #   engine.py (SourceAdapter seam, SHA-gated writes, Tombstones, sync state,
                    #   StartIngestionJob trigger, run summary), handler.py (run_export: lease, engine,
                    #   commit or release), lease.py (source lease + Source Watermark, D-70),
                    #   retry.py (D-61), aws_adapters.py (S3 / KB sync), hashing.py, metadata.py, ports.py
gitlab_export/
  adapter.py       # GitLabAdapter: list_changes (HEAD SHA compare or tree walk) and fetch
  config.py        # Config.from_env() - fail-fast RuntimeError on missing required env vars
  models.py        # frozen dataclasses (SourceDoc, ManifestEntry, SyncPlan, ...)
  content.py       # normalize, constrained front-matter parser, S3 keys
  manifest.py      # GitLab sync state (the historical "manifest" file) + (de)serialization
  ports.py         # injected Protocols (GitLabSource, ObjectStore, ExactIndex)
  sync.py          # run_sync: the engine with the GitLab adapter (the tests drive it)
  aws_adapters.py  # boto3 DynamoDB exact index (imported only on live runs)
  gitlab_client.py # stdlib urllib GitLab REST v4 client (imported only on live runs)
  handler.py       # Lambda entry - the GitLab composition root
confluence_export/ # same shape: adapter.py, config.py, confluence_client.py, storage_markdown.py,
                    #   content.py, models.py, ports.py, sync.py, handler.py
tests/             # stdlib unittest + in-memory fakes (zero AWS)
```

## Front-matter contract (constrained subset, not general YAML)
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
cd ingestion && python3 -m unittest discover -s tests -t . -v
```

## Required env (live)
`S3_BUCKET`, `EXACT_TABLE_NAME`, `KNOWLEDGE_BASE_ID`, `DATA_SOURCE_ID`,
`GITLAB_TOKEN_SECRET_ARN`, `ALLOWED_PROJECTS` (CSV, **required** - closed by default),
`ALLOWED_PATH_PREFIXES` (CSV, optional), `GITLAB_BASE_URL` (default gitlab.com),
`AWS_REGION` (default eu-west-1, invariant #1).

## Remaining live checks
- Run the export against the selected real GitLab projects and target S3/DynamoDB resources.
- Keep `StartIngestionJob` permissions verified in the target account when changing IAM or KB wiring.
- The S3 connector's typed metadata sidecar form is live-proven for the seed corpus; re-check it if the connector configuration changes.
- IAM least-privilege for the export Lambda: `s3:GetObject` (read the sync state), `s3:PutObject` +
  `s3:DeleteObject` on the bucket prefix, DynamoDB `PutItem`/`DeleteItem` on the exact table,
  `bedrock:StartIngestionJob` on the KB, `secretsmanager:GetSecretValue` on the GitLab token, and
  `kms:Decrypt`/`kms:GenerateDataKey` if the bucket or secret uses a customer-managed CMK.
- The S3 data source's `inclusionPrefixes` must be scoped to `gitlab/` so the connector never
  crawls the `ingestion-state/` manifest prefix.
- The Step Functions sync workflow owns `StartIngestionJob` when it is active
  (`triggerIngestion` in `infra/ingestion-stack.ts` sets `TRIGGER_INGESTION=false` on the exporters); `infra/constructs/sync-workflow-construct.ts` is its source.
