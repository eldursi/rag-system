# ingestion/ - source export (Python stdlib, plus the boto3 in the Lambda runtime)

Rules: see the root AGENTS.md.

## What lives here
- `common/engine.py` - the one sync loop for every source (D-50). Read its top docstring first.
  `engine.export_scope` exports a bounded part of 1 scope under its checkpoint claim; it stops at the time margin
  (`more`) or on a long `Retry-After` (`wait`). It also encodes the sync state in 1 format (`encode_state`, `decode_state`).
- `common/handler.py` - `run_export`, the one Lambda body: 1 scope call `{source, scope, owner}`.
- `common/scope_worker.py` - the scope call: owner check, claim (`common/scope_claim.py`), repair, bounded export.
  Per-scope checkpoints: `common/scope_checkpoint_store.py` (`ingestion-state/<source>/scopes/<scope>.json`, conditional writes).
- `cleanup_removed_scopes/` - removes scopes that left the allowlist (spec 3.2, 9.5).
- `common/lock.py` - IngestSource's writer of the source record: lock takeover, release and Last complete sync (D-70).
  ExportSource writes the lock natively with the conditions in `../contracts/source-record.contract.json`.
- `common/retry.py` - transient-error retries and the request rate limit for every source request (D-61).
- `common/http.py` - the shared HTTPS client: `validated_https_base`, `get_json`, `TIMEOUT_SECONDS`, `READ_ERRORS`.
- `common/config.py` - `required` and `csv`, the shared environment readers.
- `common/allowlist.py` - `load_allowlist`: reads `allowed-projects.json` or `allowed-spaces.json` from the package
  root and returns the list. It raises on a missing, empty or malformed file (D-121, ADR-0010).
- `common/aws_adapters.py` - the S3 store.
- `common/metadata.py` - the metadata file: its budget (`check_budget`, 921 bytes and 30 keys), its bytes
  (`serialize_metadata`), `fit` (drops list items until the file fits) and `mark_deprecated`. The engine holds back
  a document whose metadata file is over the budget or malformed, or whose body is over 1 MB, for every source.
- `<source>_export/adapter.py` - 1 implementation per source: `list_scope_resumable` and `fetch` (D-77).
  A scope it cannot list raises `ScopeUnreadable`; the engine keeps that scope and marks it stale.
- `<source>_export/*_client.py` - the urllib REST client. `<source>_export/handler.py` - wiring file only.
- `<source>_export/content.py` - object keys, the sync state key and the metadata file of that source.
- `confluence_export/content.py` - stores each page's rendered HTML (`body-format=export_view`) as
  `confluence/<SPACE>/<page id>.html`; the Bedrock default parser reads it. No converter of our own (D-126).

## Entry points
- Lambda: `gitlab_export.handler.lambda_handler`, `confluence_export.handler.lambda_handler` (pinned by `../tests/ingestion-engine-synth.test.ts`).

## Replaceable parts
- `SourceAdapter` (`common/engine.py`): a new source is a new implementation; the engine stays unchanged.
- `GitLabSource`, `ConfluenceSource` (`ports.py` in each source package): fakes replace the network.

## Adding a source
A third source needs all of these, in 1 change:
1. An implementation in `<source>_export/adapter.py`.
2. Its name in `SYNC_SOURCES` and its defaults in `SOURCE_EXPORT_DEFAULTS` (`../infra/constructs/sync-timing.ts`), which
   `SOURCE_EXPORTS` and `grantSourceLock` use.
3. A `SOURCE_EXPORTS` entry (handler, allowlist file, S3 keys) in `../infra/constructs/source-export-construct.ts`.
4. In `../infra/ingestion-stack.ts`: a `SourceExportConstruct`, a `branches` entry (`SyncBranch[]`, from
   `sync-steps.ts`) and a data source id.
5. Its prefix in `INDEXED_PREFIXES` (`../infra/config.ts`).
6. Extended tests: `../tests/architecture/sync-alarms`, `sync-cadence`, `sync-machines` and `alarm-names`
   (`*.architecture.test.ts`; +5 alarms per source: ExportErrors, ExportDuration, HeldBack, StaleProject and
   `IngestSourceSourceFreshnessAlarm<source>`), `../tests/ingest-source-construct.test.ts`,
   `../tests/ingestion-engine-synth.test.ts`, `tests/test_engine.py`.

## Rules for this area
- An incomplete listing must raise. A key missing from `seen_keys` is marked removed.
- `fetch` returns `None` for unread (kept, run incomplete) and raises `PermanentDocumentError` to hold the document back (D-61).
- A held-back document that is already stored gets `deprecated: true` in its stored metadata file, and its
  exact rows are deleted, so retrieval drops it (D-101). A deletion the source confirmed is marked removed
  even when the run is incomplete.
- The Confluence listing also reads each space's labels, then the pages labelled `deprecated` (D-101):
  a label change does not change the page version.
- Write only changed bytes (I1). The state object is written only when its bytes change.
- No source package imports another; `common/` names no source.
- No third-party package at runtime: the asset ships without a bundling step (`requirements.txt`).

## Tests
- Run: `cd ingestion && python3 -m unittest discover -s tests -t .`
- Test doubles live only in `tests/support/` (stores, source fakes, the fake GitLab API, HTTP replies,
  control tables, run helpers). A test module never imports another test module (`test_engine.py` checks it).
- Engine and state: `test_engine.py` (adapter contract, package isolation), `test_plan_sync.py` (`plan_checkpoint` and
  `finish_state`: write gate, removal markers, seen rules, cursor rule, exact-row ownership), `test_checkpoint_golden.py`
  (the exact state bytes of a run sequence, `tests/fixtures/checkpoint_golden.json`), `test_sync_state.py` (the 1 state format, refuse the request), `test_sync.py` (GitLab end to end),
  `test_common.py` (SHA, metadata bytes, timestamps).
- Behaviour by rule: `test_error_policy.py` and `test_retry.py` (D-61), `test_project_isolation.py` (D-74),
  `test_change_only_sync.py` (D-77), `test_withdrawn_content.py` (D-101), `test_export_completeness.py` (F3),
  `test_source_record.py` and `test_source_lock.py` (D-70, F4).
- Scope path: `test_scope_worker.py`, `test_scope_export.py`, `test_scope_claim.py`, `test_checkpoint.py` (F2, F4, F5),
  `test_scope_concurrency.py` (concurrency 1/3/5, spec 9.7), `test_cleanup_removed_scopes.py`, `test_contract.py`.
  Behaviour tests run every scope through `tests/support/runs.export_all`.
- Sources: `test_gitlab_client.py`, `test_content.py`, `test_confluence_content.py`; config:
  `test_allowlist.py` (D-121), `test_gitlab_config.py`, `test_confluence_config.py`.
- Metadata: `test_metadata_module.py` (`common/metadata.py`), `test_metadata_size_budget.py` (every metadata file fits the budget), `test_metadata_identifiers.py`
  (the `identifiers` list attribute), `test_document_metadata_contract.py` (`../contracts/document-metadata.contract.json`),
  `test_exact_index_contract.py` (the exact-index row, `tests/fixtures/`).
- Samples: `test_seed_metadata.py` and `test_confluence_samples.py` (the committed samples equal the exporter output;
  regenerate with `python3 scripts/gen_seed_metadata.py` and `python3 scripts/gen_confluence_samples.py`).

## Gotchas
- Labels in comments: I1 = write only on real change; F3 = an incomplete run withholds the last complete sync;
  F4 = lock before the first write.
- The sync state of a source is `ingestion-state/<source>/state.json`, outside every indexed prefix. Any other
  format version refuses the request: delete the object once and the next run rebuilds it.
- The project and space lists are bundled JSON files, not env vars: Lambda env vars hold 4 KB in total (D-121).
  A list change needs a redeploy.
- The exporters start no KB ingestion job: IngestSource does, started by the ingestion request on SQS (ADR-0022).
- `sync_consumer/handler.py` - the SQS consumer: 1 ingestion request starts 1 IngestSource run named
  `<source>-<export id>` (ADR-0022). Tests: `tests/test_sync_consumer.py`.
- `accept_ingestion_request/` checks the request and takes the lock over; `commit_ingestion/` commits and releases in 1
  transaction. IngestSource does the rest in native states (spec 2.3).
- `RAG_INGEST_SCOPE_DONE` gives the real calls, HTTP 429s and time per scope of a batch.
- ExportSource's native acquire takes a lock that is free, expired, without `lockOwner` (an old-format item), or already
  held by the same execution (a retry). The owner is the execution name, which only 1 execution has, so a retry is safe.
