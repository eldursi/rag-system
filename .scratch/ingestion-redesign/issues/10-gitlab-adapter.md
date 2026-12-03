# 10 - GitLab adapter

Status: ready-for-agent
Blocked by: 03, 06, 08
Spec: ../spec.md (section 2.4; DR-4, DR-13, DR-14; RD-14)
(Blocked by 08 because the integration tests run the real scope run. The scope run's tests use a fake adapter, so this ticket is the first to join the two.)

## What to build
A new `ingestion/core/gitlab-scope-adapter.ts` that implements the `ScopeAdapter` port of ticket 06. The old `gitlab-adapter.ts` stays until ticket 17. Move the listing logic over.
- Head: 2 calls (project, branch). Equal to `cursor`: an empty delta and `target = cursor`.
- Changed head on the same branch: `compare` (`straight=true`). The result is a **delta**. Judge each diff on its paths (RQ-14): `deleted_file` and the old path of a rename are removals if in scope; the new path is a ref if in scope; non-`.md` paths fetch nothing. A compare ref has `v: null` and is always read (DR-13).
- Tree walk when: no cursor, the branch changed, compare failed or answered 404, `compare_timeout`, or more than 500 paths (RQ-15, `COMPARE_MAX_PATHS`). The walk is a **complete inventory**: paged (100), at the fixed head SHA, and it can pause (`stage: "listing"`, `next`, `found`). Refs are entries whose blob id differs from `docs[key].v`, that are new, or in `refetch`. Removals are stored keys missing from the finished tree.
- A paused compare resumes as a compare (refs saved in the `fetching` stage, `kind: "delta"`). Remove the old "compare becomes a tree walk" rule in the new adapter.
- An `unread-3-runs` record is a ref once per import (built from the head and the path).
- `read(ref)` returns the discriminated result of ticket 06: `{kind: "read", doc, v: blob id}`; `{kind: "unread", v, reason}` when the read fails after retries, with `v` = the ref's blob id if the tree gave one, else `commit:<head sha>` (DR-13); `{kind: "permanent", v, reason: "not-utf8"}` for a non-UTF-8 body (`v` = the blob id).
- `WaitRequired` pauses the listing; any other listing error after retries throws `ListingUnavailable`.
- Drop the 1 MB cap in `sources/gitlab-client.ts` (RD-8) and update the client tests that pin it. A body of any size is read; only non-UTF-8 throws.

Failing tests first (RQ-5, RQ-7, RQ-13, RQ-14, RQ-15, RQ-25, RQ-35, RQ-36, RQ-60, RQ-62), with `fake-http.ts` and `gitlab-api.ts`:
- unchanged project costs exactly 2 calls and fetches nothing;
- a changed head lists changed paths; a rename removes the old key and fetches the new one; a deleted file is a removal; non-`.md` fetches nothing;
- each walk trigger (no cursor, branch change, compare 404, `compare_timeout`, 501 paths) walks the tree;
- a paused tree walk resumes at the saved page and gives the same listing; a long `Retry-After` pauses with the wait; a paused compare resumes as a compare;
- a failed tree page throws `ListingUnavailable`, never a partial set;
- the same path in 2 projects never collides;
- **integration with the real scope run (ticket 08), fakes only:** failure in 3 runs, hold back, fix by a new commit through compare, released (the compare ref is read although a held-back record exists); a delta that does not name a failing document keeps its record; an inventory (tree walk) after the file is deleted drops it;
- **identity through the real engine:** a compare-named file whose read fails 3 runs in a row is held back with `v` = `commit:<sha of the head that named it>` (read the state file); a tree-listed file whose read fails keeps its blob id as `v`; a non-UTF-8 file is held back with its blob id;
- a key that the compare names while it is also due for retry is read once (combined test (a) of ticket 06, here with the real engine and the fake GitLab API), and a compare `deleted_file` for a due-retry key removes it (combined test (b));
- a 2 MB body is read and written (no cap).

## Done when
- [ ] The failing tests exist, failed for the right reason, and pass.
- [ ] A 3-project, 2-run test with the real scope run, fake GitLab API, fake stores: run 1 writes, run 2 writes 0 objects.
- [ ] Hand mutation check: return a partial tree on a failed page; a test fails. Treat a compare ref as skippable by a held-back record; a test fails.
- [ ] Coverage at least 90 % lines and branches.
- [ ] Old tests and old files that still use the removed 1 MB cap in the client are updated; nothing else old is deleted here.
- [ ] Green checkpoint with test counts.

## Test seam
Fake GitLab API over fake `fetch`. Fake state and corpus stores. The real scope run.

## Comments
- Added 2026-12-03 (owner request: a last-updated date on every GitLab document). Research in
  `../research-gitlab-file-date.md`. The file read (`GET .../repository/files/:path`) already returns
  `last_commit_id` but no date. For each distinct `last_commit_id` in a run, read the commit once
  (`GET .../repository/commits/:sha`, field `committed_date`) and cache it for the run. Write it as
  `modified_at` (epoch seconds) on every GitLab metadata file. The commit date replaces the front-matter
  date (the lead's default; the owner can reverse it). If the commit read fails, the document is `unread`
  (it is retried like any read failure); the date is never invented.
  Tests: 2 files with the same last commit make 1 commit call; a failed commit read is `unread`;
  `modified_at` equals the epoch of `committed_date`; the metadata budget still holds (1 more NUMBER key).

- From ticket 07 (2026-12-03): `list` returns `{wait, saved}` and never throws `WaitRequired`, also on the first request. An unchanged head returns an empty delta at the cursor, so the 0-write path is taken.
