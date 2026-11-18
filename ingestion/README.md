# GitLab export ingestion (`ingestion/`)

The one **custom-runtime ingestion source** we keep (ADR-0012, docs/01 §9): there is no native
GitLab connector, so we export employee-readable Markdown into the S3 spine and let the managed
KB's S3 connector index it. **No chunking/embedding/vector store here - that is managed.**

> **Status: deployed proof, real-source configuration still open.** The pure logic, boto3 adapters,
> Lambda handler, and `IngestionConstruct` are implemented; the current single `RagStack` deployed
> the construct. Tests still run with zero AWS calls. Real GitLab token/projects and source-owner
> approvals are pre-launch configuration. `StartIngestionJob` is the live-confirmed managed KB sync
> operation.

## What it does (ticket #11 / slice 3)
- Lists **only allowlisted, employee-readable, org-wide-approved** repos/paths (ADR-0010,
  invariant #13) - no "discover all projects" path. **Per-project isolation (D-74):** a repo that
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
- Triggers the managed KB's incremental sync (`StartIngestionJob`) **unconditionally each run**:
  the managed sync no-ops on unchanged S3, so an asynchronously-FAILED ingestion job self-heals on
  the next sync run (03:00 or 15:00 UTC) rather than leaving the KB stale.
- Twice daily (03:00 + 15:00 UTC) via EventBridge, so one missed run cannot close the 28-hour
  freshness gate (on-merge webhook is a post-MVP follow).

## Layout
```
common/            # shared across gitlab_export/confluence_export:
                    #   hashing.py (content_sha), ports.py (KbSync/ObjectStore/NoopKbSync),
                    #   metadata.py (typed_attributes + serialize_sidecar)
gitlab_export/
  config.py        # Config.from_env() - fail-fast RuntimeError on missing required env vars
  models.py        # frozen dataclasses (SourceDoc, ManifestEntry, SyncPlan, ...)
  content.py       # normalize, constrained front-matter parser, S3 keys - re-exports
                    #   content_sha/serialize_sidecar from common/ for back-compat
  manifest.py      # PURE plan_sync (I1/tombstone decision) + manifest (de)serialization
  ports.py         # injected Protocols (GitLabSource, ObjectStore, ExactIndex) - KbSync now
                    #   imports the shared Protocol from common/ports.py
  sync.py          # orchestrator (depends only on ports - AWS-free)
  aws_adapters.py  # boto3 S3 / DynamoDB / Bedrock impls (imported only on live runs)
  gitlab_client.py # python-gitlab impl (imported only on live runs)
  handler.py       # Lambda entry - the ingestion composition root
tests/             # stdlib unittest + in-memory fakes (zero AWS)
```
`confluence_export/` mirrors this same shape (`config.py`, `models.py`,
`ports.py`, `content.py`, `sync.py`, `handler.py`) as of 2026-07-17 - see their own modules for the
Confluence-page specifics; this README stays scoped to GitLab export.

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
- IAM least-privilege for the export Lambda: `s3:GetObject` (read the manifest), `s3:PutObject` +
  `s3:DeleteObject` on the bucket prefix, DynamoDB `PutItem`/`DeleteItem` on the exact table,
  `bedrock:StartIngestionJob` on the KB, `secretsmanager:GetSecretValue` on the GitLab token, and
  `kms:Decrypt`/`kms:GenerateDataKey` if the bucket or secret uses a customer-managed CMK.
- The S3 data source's `inclusionPrefixes` must be scoped to `gitlab/` so the connector never
  crawls the `ingestion-state/` manifest prefix.
- The target ADR-0016 split should move downstream sync orchestration out of the exporter and into
  `IngestionStack` Step Functions.
