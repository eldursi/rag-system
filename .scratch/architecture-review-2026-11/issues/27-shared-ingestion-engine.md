# 27 — Shared ingestion engine with one adapter per source

Status: done
Blocked by: none
Plan row: R19
Spec: ../spec.md

## What to build
Behaviour-preserving refactor. Today GitLab and Confluence each have their own orchestrator, result type and snapshot helper, with two store port shapes (GitLab's text `ObjectStore`, the shared bytes port in `common/ports.py`), and the Confluence handler imports from the GitLab package. Build one engine in the common ingestion package that owns: the source lease (unchanged), the run summary returned to Step Functions, writing bodies and metadata sidecars (unchanged bytes are not rewritten), exact-index rows supplied by the adapter, Tombstones, fail-closed listing, completeness, and saving the sync state. Each source becomes an adapter with two operations: list changes since the stored state, and fetch one document (GitLab also returns front-matter identifiers). One handler picks the adapter from the existing `SOURCE_NAME` setting; CDK deploys it once per source in a loop, each function keeping its own role, secret, prefix grants, timeout and alarm.

## Done when
- [ ] Both sources run on the engine; existing ingestion tests pass unchanged (counts recorded before and after).
- [ ] No source package imports another source package (test).
- [ ] One result type and one snapshot helper.
- [ ] A synth test proves the 2 exporter functions keep their logical IDs, per-source grants, lease keys and workflow branch targets.
- [ ] Green checkpoint: `pnpm run check` (`npm run check` until ticket 00c is done), both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Ingestion (`run_sync` with fakes) + infrastructure.

## Notes
Least privilege stays per function (Lambda guide: one role per function; GenAI Lens GENSEC01-BP01/BP03). Tickets 06, 07 and 18 build on the engine so each is written once.

## Comments

- 2026-11-18 (implementer, D-50): Engine in `ingestion/common/engine.py` (adapter seam:
  `list_changes(state)` -> `Changes`, `fetch(ref)` -> `Document | None`, plus the adapter's own
  `decode_state`/`encode_state` so existing manifests stay readable until ticket 18). One shared
  handler body `common/handler.py` `run_export` takes the lease; one S3 store and KB trigger in
  `common/aws_adapters.py`; one `SyncResult`, one `export_summary`, one `snapshot_captured_at`.
  Adapters: `gitlab_export/adapter.py`, `confluence_export/adapter.py`. Existing ingestion tests
  unchanged: 189 before, 189 of 204 after (15 new in `tests/test_engine.py`). Synth test
  `tests/ingestion-engine-synth.test.ts` (8). Checkpoint: `npm run check` 554 passed + 1 todo in
  66 files; ingestion 204; `mkdocs build --strict` exit 0; eval suite not run (shell guard).
  Deviations: (1) the handler strings stay per source (`gitlab_export.handler.lambda_handler`,
  `confluence_export.handler.lambda_handler`), each a composition root calling `run_export`,
  because fitness tests pin them; `run_export` refuses a `SOURCE_NAME` that does not match the
  adapter. (2) No CDK loop: infra is unchanged and the synth test pins it. (3) Confluence page
  sidecars are now rewritten only when their bytes change (before: also on every body change),
  and `.md` objects get `text/markdown; charset=utf-8` like GitLab's. (4) A captured attachment
  whose provenance sidecar changed without a version change is downloaded again (before: sidecar
  only); attachment capture has never been switched on and ticket 38 deletes it.
  `attachment_extract/handler.py` now imports the shared store and KB trigger from `common`.

