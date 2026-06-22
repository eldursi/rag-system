# GitLab export ingestion (`ingestion/`)

The one **custom-runtime ingestion source** we keep (ADR-0012, docs/01 §9): there is no native
GitLab connector, so we export employee-readable Markdown into the S3 spine and let the managed
KB's S3 connector index it. **No chunking/embedding/vector store here — that is managed.**

> **Status: pre-gate.** Pure logic + adapters + tests are implemented and green with **zero AWS
> calls** (ADR-0013). Live runs are blocked until the console gate / bake-off (ADR-0011): a real
> KB id + data-source id, the verified managed-KB `StartIngest` operation, and a GitLab token.

## What it does (ticket #11 / slice 3)
- Lists **only allowlisted, employee-readable, org-wide-approved** repos/paths (ADR-0010,
  invariant #13) — no "discover all projects" path. **Fails closed:** if an allowlisted repo can't
  be enumerated, the whole sync aborts rather than mistaking the missing docs for deletions.
- **SHA-gated idempotent writes (invariant I1):** writes a `.md` / `.metadata.json` object **only
  when its bytes actually changed** (content SHA of the cleaned body, recorded in an S3 manifest
  keyed by `repo+path`), so the connector never re-embeds an unchanged doc. Cosmetic edits (CRLF,
  trailing whitespace, front-matter-only changes) do not rewrite the body.
- **Tombstones (F1):** a doc present last run but gone now → its S3 objects + exact-index rows are
  deleted, so a removed doc is never cited. A doc that *exists but failed to fetch* this run is
  **preserved**, not tombstoned.
- Writes **exact-lookup** rows to DynamoDB for author-declared identifiers (front-matter
  `identifiers:`), keyed `kind#value` to match `DynamoExactLookup` (no invented heuristic
  detection — that is the classifier's job, ticket #9). An identifier claimed by **more than one
  doc is ambiguous → indexed for neither** (and counted as a conflict).
- Triggers the managed KB's incremental sync (`StartIngest` [VERIFY]) **unconditionally each run**:
  the managed sync no-ops on unchanged S3, so an asynchronously-FAILED ingestion job self-heals on
  the next nightly run rather than leaving the KB stale.
- Nightly via EventBridge Scheduler (the MVP deliverable; on-merge webhook is a post-MVP follow).

## Layout
```
gitlab_export/
  models.py        # frozen dataclasses (SourceDoc, ManifestEntry, SyncPlan, ...)
  content.py       # normalize, SHA, constrained front-matter parser, S3 keys, metadata sidecar
  manifest.py      # PURE plan_sync (I1/tombstone decision) + manifest (de)serialization
  ports.py         # injected Protocols (GitLabSource, ObjectStore, ExactIndex, KbSync)
  sync.py          # orchestrator (depends only on ports — AWS-free)
  aws_adapters.py  # boto3 S3 / DynamoDB / Bedrock impls (imported only on live runs)
  gitlab_client.py # python-gitlab impl (imported only on live runs)
  handler.py       # Lambda entry — the ingestion composition root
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
`GITLAB_TOKEN_SECRET_ARN`, `ALLOWED_PROJECTS` (CSV, **required** — closed by default),
`ALLOWED_PATH_PREFIXES` (CSV, optional), `GITLAB_BASE_URL` (default gitlab.com),
`AWS_REGION` (default eu-west-1, invariant #1).

## Open `[VERIFY]` (ADR-0011, resolve at the gate)
- The managed-KB ingestion-trigger operation name/shape (`StartIngestionJob` vs launch-week
  `StartIngest`) and its `bedrock-agent` client method.
- The S3 connector's metadata sidecar schema (flat `metadataAttributes` vs typed form).
- IAM least-privilege for the export Lambda: `s3:GetObject` (read the manifest), `s3:PutObject` +
  `s3:DeleteObject` on the bucket prefix, DynamoDB `PutItem`/`DeleteItem` on the exact table,
  `bedrock:StartIngestionJob` on the KB, `secretsmanager:GetSecretValue` on the GitLab token, and
  `kms:Decrypt`/`kms:GenerateDataKey` if the bucket or secret uses a customer-managed CMK.
- The S3 data source's `inclusionPrefixes` must be scoped to `gitlab/` so the connector never
  crawls the `ingestion-state/` manifest prefix.
- CDK construct to provision the Lambda + EventBridge schedule + DLQ (not yet built — gated).
