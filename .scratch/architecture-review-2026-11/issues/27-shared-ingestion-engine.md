# 27 — Shared ingestion engine with one adapter per source

Status: ready-for-agent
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
