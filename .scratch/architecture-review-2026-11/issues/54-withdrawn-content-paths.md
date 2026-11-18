# 54 — Withdrawn content: record the policy for 4 paths that keep old text in the index

Status: done
Blocked by: 07, 18
Plan row: adversarial review 2026-11-18, High 3 (H2)
Spec: ../spec.md (change-only nightly sync, one unreadable project or space; D-74, D-61, D-77)

## What to build
4 paths keep withdrawn text in the index while `/query` answers normally and `index.stale` stays false. 3 of them are by design (D-74, D-61, D-77). This ticket records each policy, adds the operator step, and adds the 1 cheap code fix. It does not add automatic deletion.

1. **A 404 project keeps its docs while the watermark advances (D-74, by design).** Probe: configure a project, run a sync, make the project private (or revoke the token), run again. `head` raises `ProjectUnreadable` (`ingestion/gitlab_export/gitlab_client.py:103-115`), the adapter keeps every stored key (`adapter.py:66-72`), the run stays complete (`ingestion/common/engine.py:494-501`), and the answer still cites the old text. Confluence is the same (`confluence_export/adapter.py:122-128`). Policy: a transient failure must not delete a corpus, so the stale scope is kept. Add the operator step to `docs/RUNBOOK.md` ("Urgent withdrawal"): 1. set the pause; 2. remove the project from `gitlabProjects` (or the space from the Confluence list) and delete that project's objects under the corpus bucket prefix; 3. run a sync and confirm the ingestion job is `COMPLETE`; 4. clear the pause. Link `StaleProjects-<source>` from the runbook step.
2. **A quarantined edit keeps the old version (D-61).** Probe: edit an indexed file to over 1 MB or to non-UTF-8 bytes (`engine.py:72-77`); the old object stays indexed (`engine.py:454-456`, `462-466`), and `test_error_policy` pins this. Policy: record it in D-61 or a new D-entry and in the runbook (same pause-then-delete step for 1 file). Code option for the owner: delete the old object when a document enters quarantine.
3. **A label-only deprecation in Confluence is not fetched until the next version (D-77).** Probe: add the `deprecated` label to a page without editing it; the page version does not change, so it is not fetched (`confluence_export/adapter.py:135-138`) and the `deprecated` filter never sees it. Either add 1 label call per space (`include-labels` on the listing, so the adapter fetches pages whose labels changed) with a test, or document in the runbook that a label-only deprecation needs a page edit. Choose by the number of calls the listing adds.
4. **A failed ingestion job after a delete.** Probe: Tombstone a document (the S3 object is deleted, `engine.py:490-492`), then make the KB ingestion job end `FAILED` or `STOPPED`; the workflow goes to `notifyFail` (`infra/constructs/sync-workflow-construct.ts`) and the vectors stay until a later job succeeds. Policy: record it; the runbook must say "after a withdrawal, confirm the ingestion job ended `COMPLETE`, not only that the S3 object is gone".

## Done when
- [ ] `docs/RUNBOOK.md` "Urgent withdrawal" lists the pause, delete-objects, sync, confirm-`COMPLETE`, unpause steps, and the sentence in the same section that says unreadable content "ages past `indexWarnAfterHours`" is corrected (see ticket 56, M5).
- [ ] A decision-log entry records the policy of each of the 4 paths with its probe.
- [ ] Path 3: either a failing-then-passing adapter test (labels change, page re-fetched) or the runbook sentence. Not both.
- [ ] `docs/system/failure-modes.md` rows D3.1 and the quarantine and label rows point at this ticket.
- [ ] `mkdocs build --strict` exits 0.

## Test seam
Ingestion adapter fakes (`ingestion/tests/test_project_isolation.py`, `test_error_policy.py`) for path 3. The rest is documentation.

## Notes
Review text: `.claude/reports/adversarial-system-review-2026-11-18.md`, H2 paths 1 to 4 (path 5 is the 4th item here; path 6, the truncated compare, is M4 in ticket 56). The review's "smallest fix" (tombstone after N 404 runs) is an owner decision: it deletes a corpus on a signal that cannot tell "withdrawn" from "token revoked by mistake".

## Comments

2026-11-18 (implementer, D-101). Done, with engine fixes beyond this ticket's documentation scope, as the chief of staff asked:
- Path 3: a label call per space, not the runbook sentence. The v2 page listing has no `include-labels` (v2 OpenAPI spec), so the client reads `spaces/<id>/content/labels` (1 call) and, only when `deprecated` is in use, `labels/<id>/pages?space-id=` (1 more). The space cursor keeps the labelled ids; a page whose label flipped is fetched.
- Path 2: a stored document whose newer version is quarantined keeps its object, but its sidecar turns `deprecated: true` and its exact rows are deleted (no filter reads `superseded`, so it was not used).
- Confirmed deletions are Tombstoned even when the run is incomplete for that scope. The engine already did this; the tests pin it and the engine docstring states the rule.
- Path 4: runbook step 3, and a test that a Tombstoned key is not written again.
- Runbook: the "ages past `indexWarnAfterHours`" sentence now separates unread files (stale) from an unlistable scope (`partial`, D-74). A "Withdrawn content" subsection holds the 4 steps. The base had no earlier "Withdrawn content" section.
- Test changes under D-101: `test_change_only_sync.py` pins the 2 new label URLs; `test_error_policy.py` (sidecar over the cap) expects the old sidecar with `deprecated: true`.
- Checks: ingestion 299 OK (13 new). `pnpm run check`: typecheck and lint pass; vitest 760 passed + 1 todo in 84 files, with 1 failure in `static-stacks.test.ts` that passed alone (4/4), a flake under load. `pnpm run synth` exit 0. The eval-gate step did not run. `mkdocs build --strict` exit 0.
