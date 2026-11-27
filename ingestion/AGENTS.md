# ingestion/ - source export (Python stdlib, plus the boto3 in the Lambda runtime)

Rules: see the root AGENTS.md.

## What lives here
- `common/engine.py` - the one sync loop for every source (D-50). Read its top docstring first.
  `engine.export_batch` exports 1 batch of scopes and saves the state every 200 documents; no clock decides
  anything and there is no time budget (design 69 D5, D-133).
- `common/handler.py` - `run_export`, the one Lambda body: it runs 1 protocol action and refuses an event without one.
- `common/protocol.py` - design 69 actions (`acquire`, `exportBatch`, `summarise`, `release`, `commit`), the batch
  plan, and the reader of `sync-protocol.contract.json` (bundled in the package root; in tests, `../contracts/`).
  Every action checks the event `source` against `SOURCE_NAME` (D-131, D-133).
- `common/lease.py` - the only writer of the source record: lease and Source Watermark (D-70).
- `common/retry.py` - transient-error retries for every source request (D-61).
- `common/http.py` - the shared HTTPS client: `validated_https_base`, `get_json`, `TIMEOUT_SECONDS`, `READ_ERRORS` (D-88).
- `common/config.py` - `required` and `csv`, the shared environment readers (D-88).
- `common/allowlist.py` - `load_allowlist`: reads `allowed-projects.json` or `allowed-spaces.json` from the package
  root and returns the list. It raises on a missing, empty or malformed file (D-121, ADR-0010).
- `common/aws_adapters.py` - the S3 store.
- `<source>_export/adapter.py` - 1 adapter per source: `list_changes` and `fetch` (D-77).
- `<source>_export/*_client.py` - the urllib REST client. `<source>_export/handler.py` - composition root only.
- `confluence_export/content.py` - stores each page's rendered HTML (`body-format=export_view`) as
  `confluence/<SPACE>/<page id>.html`; the Bedrock default parser reads it. No converter of our own (D-126).

## Entry points
- Lambda: `gitlab_export.handler.lambda_handler`, `confluence_export.handler.lambda_handler` (pinned by `../tests/ingestion-engine-synth.test.ts`).

## Seams
- `SourceAdapter` (`common/engine.py`): a new source is a new adapter; the engine stays unchanged.
- `GitLabSource`, `ConfluenceSource` (`ports.py` in each source package): fakes replace the network.

## Rules for this area
- An incomplete listing must raise. A key missing from `seen_keys` is Tombstoned.
- `fetch` returns `None` for unread (kept, run incomplete) and raises `PermanentDocumentError` to quarantine (D-61).
- A quarantined document that is already stored gets `deprecated: true` in its stored metadata file, and its
  exact rows are deleted, so retrieval drops it (D-101). A deletion the source confirmed is Tombstoned
  even when the run is incomplete.
- The Confluence listing also reads each space's labels, then the pages labelled `deprecated` (D-101):
  a label change does not change the page version.
- Write only changed bytes (I1). The state object is written only when its bytes change.
- No source package imports another; `common/` names no source.
- No third-party package at runtime: the asset ships without a bundling step (`requirements.txt`).

## Tests that pin the rules
- `tests/test_engine.py` (seam, package isolation), `tests/test_error_policy.py` (D-61),
  `tests/test_project_isolation.py` (D-74), `tests/test_change_only_sync.py` (D-77),
  `tests/test_source_record.py` (D-70), `tests/test_metadata_size_budget.py` (D-44).
  `tests/test_withdrawn_content.py` (D-101), `tests/test_allowlist.py` (D-121),
  `tests/test_metadata_identifiers.py` (ticket 39: the `identifiers` list attribute and its budget).
  `tests/test_document_metadata_contract.py` (both exporters write the keys in `../contracts/document-metadata.contract.json`),
  `tests/test_seed_metadata.py` (the committed `sample-corpus/` metadata files equal the exporter output; regenerate with
  `python3 scripts/gen_seed_metadata.py`, check with `--check`).
  Design 69 (D-131): `tests/test_batch_plan.py`, `test_export_batch.py`, `test_checkpoint.py`, `test_contract.py`.
- Run: `cd ingestion && python3 -m unittest discover -s tests -t .`

## Gotchas
- Labels in comments: I1 = write only on real change; F3 = an incomplete run withholds the watermark;
  F4 = lease before the first write. An older sync-state format fails closed (D-127).
- The GitLab state file keeps the name `manifest.json`; in prose call it the Sync State.
- The project and space lists are bundled JSON files, not env vars: Lambda env vars hold 4 KB in total (D-121).
  A list change needs a redeploy.
- The exporters start no KB ingestion job: IngestAll does (D-133).
- `RAG_INGEST_SCOPE_DONE` gives the real calls, HTTP 429s and time per scope of a batch; `RAG_SYNC_SOURCE_SKIPPED`
  means another run holds the source's lock (design 69 D27: normal, no email).
- `acquire` takes a lock that is free, expired, or already held by the same owner (a retried call). This is safe
  only because each exporter runs with reserved concurrency 1 (design 69 D20).
