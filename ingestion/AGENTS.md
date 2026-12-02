# ingestion/ - source import (Python stdlib, plus the boto3 in the Lambda runtime)

Rules: see the root AGENTS.md.

## What lives here
- `common/engine.py` - the one sync loop for every source (D-50). Read its top docstring first.
  `engine.import_batch` imports a bounded part of 1 project or space under its checkpoint claim; it stops at the time
  margin (`more`) or on a long `Retry-After` (`retry`). It also encodes the sync state in 1 format (`encode_checkpoint`, `decode_checkpoint`).
- `common/handler.py` - `run_import`, the one importer Lambda body: 1 call `{source, projectOrSpace, owner}`.
- `common/import_worker.py` - the call: owner check, claim (`common/checkpoint_claim.py`), repair, bounded import. It
  returns `more`, `retry`, `complete` or `failed`. Per-project-or-space checkpoints: `common/checkpoint_store.py`
  (`ingestion-state/<source>/scopes/<project or space>.json`, conditional writes).
- `cleanup_removed_content/` and `common/cleanup_removed_content.py` - remove projects and spaces that left the allowlist.
  It returns `done` or `more` and an `unrepaired` count; there is no round cap.
- `common/lock.py` - the source lock `lock#<source>` (D-265): `acquire_import`, `take_over`, `commit`, `release`.
  `common/inspection.py` holds the inspections (DescribeExecution; GetIngestionJob of the recorded `indexJobId`, else ListIngestionJobs of the active jobs). ImportSource releases and marks
  draining in native states with the conditions in `../contracts/source-record.contract.json`.
- `accept_index_request/` - the acceptance Lambda, 2 actions: `acquireImport` (ImportSource) and `acceptIndexRequest`
  (IndexSource). `finalise_index/` - `FinaliseResult`: every final index outcome, and the freshness metric.
  `index_consumer/` - the SQS consumer. `common/index_request.py` - the 5-key request check.
- `common/retry.py` - transient-error retries and the request rate limit for every source request (D-61).
- `common/http.py` - the shared HTTPS client: `validated_https_base`, `get_json`, `TIMEOUT_SECONDS`, `READ_ERRORS`.
- `common/config.py` - `required` and `csv`, the shared environment readers.
- `common/allowlist.py` - `load_allowlist`: reads `allowed-projects.json` or `allowed-spaces.json` from the package
  root and returns the list. It raises on a missing, empty or malformed file (D-121, ADR-0010).
- `common/aws_adapters.py` - the S3 store.
- `common/metadata.py` - the metadata file: its budget (`check_budget`, 921 bytes and 30 keys), its bytes
  (`serialize_metadata`), `fit` (drops list items until the file fits) and `mark_deprecated`. The engine excludes
  a document whose metadata file is over the budget or malformed, or whose body is over 1 MB, for every source.
- `<source>_import/adapter.py` - 1 implementation per source: `list_documents` and `fetch` (D-77).
  A project or space it cannot list ends the call `failed` with `ListingUnavailable`; the engine keeps its documents and
  marks it unreadable (D-74).
- `<source>_import/*_client.py` - the urllib REST client. `<source>_import/handler.py` - wiring file only.
- `<source>_import/content.py` - object keys, the sync state key and the metadata file of that source.
- `confluence_import/content.py` - stores each page's rendered HTML (`body-format=export_view`) as
  `confluence/<SPACE>/<page id>.html`; the Bedrock default parser reads it. No converter of our own (D-126).

## Entry points
- Lambda: `gitlab_import.handler.lambda_handler`, `confluence_import.handler.lambda_handler`,
  `cleanup_removed_content.handler.lambda_handler`, `accept_index_request.handler.lambda_handler`,
  `finalise_index.handler.lambda_handler`, `index_consumer.handler.lambda_handler` (pinned by `../tests/ingestion-engine-synth.test.ts`).

## Replaceable parts
- `SourceAdapter` (`common/engine.py`): a new source is a new implementation; the engine stays unchanged.
- `GitLabSource`, `ConfluenceSource` (`ports.py` in each source package): fakes replace the network.

## Adding a source
A third source needs all of these, in 1 change:
1. An implementation in `<source>_import/adapter.py`.
2. Its name in `SYNC_SOURCES` and its defaults in `SOURCE_IMPORT_DEFAULTS` (`../infra/constructs/sync-timing.ts`), which
   `SOURCE_IMPORTS` and `grantSourceLock` use.
3. A `SOURCE_IMPORTS` entry (handler, allowlist file, S3 keys) in `../infra/constructs/source-import-construct.ts`.
4. In `../infra/ingestion-stack.ts`: a `SourceImportConstruct`, a `branches` entry (`SyncBranch[]`, from
   `sync-steps.ts`) and a data source id.
5. Its prefix in `INDEXED_PREFIXES` (`../infra/config.ts`).
   The sources are also hard-coded in 3 places outside `SYNC_SOURCES`: the allowlist file name in
   `../infra/constructs/cleanup-source-construct.ts`, the `cursor_fields`, source check and allowlist file in
   `cleanup_removed_content/handler.py`, and the source packages that `../infra/constructs/index-source-construct.ts`
   leaves out of the index Lambda assets.
6. Extended tests: `../tests/architecture/sync-alarms`, `sync-cadence`, `sync-machines` and `alarm-names`
   (`*.architecture.test.ts`; +5 alarms per source: `<Source>ImportErrorsAlarm`, `DurationAlarm`, `HeldBackAlarm`, `StaleProjectAlarm` and
   `IndexSourceSourceFreshnessAlarm<source>`), `../tests/index-source-construct.test.ts`,
   `../tests/ingestion-engine-synth.test.ts`, `tests/test_engine.py`.

## Rules for this area
- An incomplete listing must raise. A key missing from `seen_keys` is marked removed.
- `fetch` returns `None` for unread (kept, import incomplete) and raises `PermanentDocumentError` to exclude the document (D-61).
- An excluded document that is already stored gets `deprecated: true` in its stored metadata file, so
  retrieval drops it (D-101). A deletion the source confirmed is marked removed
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
  `finish_state`: write gate, removal markers, seen rules, cursor rule), `test_checkpoint_golden.py`
  (the exact state bytes of a run sequence, `tests/fixtures/checkpoint_golden.json`), `test_sync_state.py` (the 1 state format), `test_sync.py` (GitLab end to end),
  `test_common.py` (SHA, metadata bytes, timestamps).
- Behaviour by rule: `test_error_policy.py` and `test_retry.py` (D-61), `test_project_isolation.py` (D-74),
  `test_change_only_sync.py` (D-77), `test_withdrawn_content.py` (D-101), `test_import_completeness.py` (F3),
  `test_source_record.py` and `test_source_lock.py` (D-70, F4).
- Ownership and index path (D-265): `test_scheduled_ownership.py` (`acquireImport`, recovery), `test_accept_index_request.py`,
  `test_finalise_index.py` (every outcome, the metric), `test_index_consumer.py`. Every `lambda_handler` the workflows call:
  `test_lambda_entry_points.py` (boto3 replaced by `tests/support/aws.py`).
- Import path: `test_import_worker.py`, `test_import_export.py`, `test_checkpoint_claim.py`, `test_checkpoint.py` (F2, F4, F5),
  `test_import_concurrency.py` (concurrency 1/3/5), `test_cleanup_removed_content.py`, `test_cleanup_handler.py`,
  `test_contract.py`. Behaviour tests run every project or space through `tests/support/runs.py`.
- Sources: `test_gitlab_client.py`, `test_content.py`, `test_confluence_content.py`; config:
  `test_allowlist.py` (D-121), `test_gitlab_config.py`, `test_confluence_config.py`.
- Metadata: `test_metadata_module.py` (`common/metadata.py`), `test_metadata_size_budget.py` (every metadata file fits the budget), `test_metadata_identifiers.py`
  (the `identifiers` list attribute, kept for Evaluation set drafting, ADR-0024), `test_document_metadata_contract.py`
  (`../contracts/document-metadata.contract.json`).
- Samples: `test_seed_metadata.py` and `test_confluence_samples.py` (the committed samples equal the importer output;
  regenerate with `python3 scripts/gen_seed_metadata.py` and `python3 scripts/gen_confluence_samples.py`).

## Gotchas
- Labels in comments: I1 = write only on real change; F3 = an incomplete run withholds the last complete sync;
  F4 = lock before the first write.
- The checkpoints of a source live under `ingestion-state/<source>/`, outside every indexed prefix. A checkpoint in
  another format version fails the call: delete the object once and the next run rebuilds it.
- The project and space lists are bundled JSON files, not env vars: Lambda env vars hold 4 KB in total (D-121).
  A list change needs a redeploy.
- The importers start no KB ingestion job: IndexSource does, started by the index request on SQS (ADR-0022).
- `index_consumer/handler.py` - the SQS consumer: 1 index request starts 1 IndexSource run named
  `<source>-<importId>` (ADR-0022). Tests: `tests/test_index_consumer.py`.
- `accept_index_request/` also moves the source lock to the IndexSource run; `finalise_index/` commits and releases
  in 1 transaction. IndexSource does the rest in native states.
- `RAG_INGEST_SCOPE_DONE` gives the real calls, `http429` and `rateRemaining` per project or space of a batch.
- `acquireImport` takes a free record, or the same execution's own live record (a retry). It recovers a held record only
  when the holder execution ended and the recovery is safe (ADR-0022). The Python reads no `SOURCE_LOCK_SECONDS`.
