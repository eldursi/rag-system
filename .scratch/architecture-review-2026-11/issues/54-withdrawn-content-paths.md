# 54 — Withdrawn content: record the policy for 4 paths that keep old text in the index

Status: ready-for-agent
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
