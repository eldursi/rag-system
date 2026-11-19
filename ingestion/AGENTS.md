# ingestion/ - source export (Python stdlib, plus the boto3 in the Lambda runtime)

Rules: see the root AGENTS.md.

## What lives here
- `common/engine.py` - the one sync loop for every source (D-50). Read its top docstring first.
  `run_sync` saves the state after each scope (project or space) and starts no new scope with less than
  `BUDGET_RESERVE_MS` (90 s) left; the next run resumes from the saved scopes (D-96).
- `common/handler.py` - `run_export`, the one Lambda body: lease, then engine, then summary; also commit and release.
- `common/protocol.py` - design 69 actions (`acquire`, `exportBatch`, `summarise`), the batch plan, and the reader of
  `sync-protocol.contract.json` (bundled in the package root; in tests, `../contracts/`). `engine.export_batch` exports 1
  batch. Not used by today's machine until slice 69e (D-131).
- `common/lease.py` - the only writer of the source record: lease and Source Watermark (D-70).
- `common/retry.py` - transient-error retries for every source request (D-61).
- `common/http.py` - the shared HTTPS client: `validated_https_base`, `get_json`, `TIMEOUT_SECONDS`, `READ_ERRORS` (D-88).
- `common/config.py` - `required` and `csv`, the shared environment readers (D-88).
- `common/allowlist.py` - `load_allowlist`: reads `allowed-projects.json` or `allowed-spaces.json` from the package
  root and returns the list. It raises on a missing, empty or malformed file (D-121, ADR-0010).
- `common/aws_adapters.py` - the S3 store and the KB trigger.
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
- A quarantined document that is already stored gets `deprecated: true` in its stored sidecar, and its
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
  `tests/test_source_record.py` (D-70), `tests/test_sidecar_size_budget.py` (D-44),
  `tests/test_run_budget.py` (D-96).
  `tests/test_withdrawn_content.py` (D-101), `tests/test_allowlist.py` (D-121).
  Design 69 (D-131): `tests/test_batch_plan.py`, `test_export_batch.py`, `test_checkpoint.py`, `test_contract.py`.
- Run: `cd ingestion && python3 -m unittest discover -s tests -t .`

## Gotchas
- Labels in comments: I1 = write only on real change; F3 = an incomplete run withholds the watermark;
  F4 = lease before the first write. The F5 exact-row rewrite window was removed with the
  pre-D-77 state readers (D-127): an older sync-state format fails closed.
- The GitLab state file keeps the name `manifest.json`; in prose call it the Sync State.
- The project and space lists are bundled JSON files, not env vars: Lambda env vars hold 4 KB in total (D-121).
  A list change needs a redeploy.
- With the sync workflow on, `TRIGGER_INGESTION=false`: the workflow starts the KB ingestion job.
- A `RAG_INGEST_BUDGET_STOP` log line means the run ran out of time; repeated stops mean the corpus is too large for 1 run (ticket 35).
- Known limit: `run_sync` calls `adapter.list_changes(prior)` over every allowlisted scope before the first
  time check, and the listing saves nothing. About 960 GitLab projects do not list inside 1 run, so a first
  GitLab sync at that size never finishes. Ticket 69 (design v4, batches through a Map, not built) fixes it.
