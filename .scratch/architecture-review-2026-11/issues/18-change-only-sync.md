# 18 — Change-only nightly sync for GitLab and Confluence

Status: done
Blocked by: 27, 06, 07
Plan row: R8
Spec: ../spec.md

## What to build
Replace "download everything, then compare hashes" with "ask the source what changed".

GitLab (gitlab.com, REST v4, `read_api`), per configured project:
1. Read the project with `GET /projects/:id` (gives `default_branch`, `archived`, `visibility`), then the default-branch HEAD SHA with `GET /projects/:id/repository/branches/:branch` (branch name URL-encoded).
2. Same default branch and HEAD equals the stored SHA → skip the project (2 API calls).
3. Otherwise `GET /projects/:id/repository/compare?from=<stored>&to=<head>&straight=true`. From the diffs, keep `.md` paths under the allowed prefixes: `new_file` or changed → fetch with `GET /projects/:id/repository/files/:path?ref=<head>` (returns the content and its `blob_id`); `deleted_file` → Tombstone; `renamed_file` → judge `old_path` and `new_path` separately: Tombstone the old path if it was in scope, fetch the new path if it is in scope (a rename out of an allowed prefix removes the document; a rename into one adds it).
4. Full fallback (tree walk + diff against the objects already stored under the project's prefix; tree entries carry each file's blob `id`) when: no stored SHA, the default branch changed, compare returns 404 or 4xx other than 429, or `compare_timeout` is true (5xx and 429, including the 503 compare returns while computing, go through ticket 06's retries first).
5. Store the new SHA only when every changed document was written or quarantined; an unread document leaves the old SHA, so the next run retries.

Confluence Cloud (REST v2), per configured space:
1. List pages without bodies: `GET /wiki/api/v2/spaces/{id}/pages?status=current&limit=250`, following the cursor in the `Link` header. The space id is resolved once from its key and kept in the sync state.
2. The sync state keeps, per page id: version, space, parent id and title. A page whose version rose, or whose space, parent or title changed, is fetched with `GET /wiki/api/v2/pages/{id}?body-format=storage`.
3. A page that moved between two configured spaces: Tombstone its object under the old space key and write it under the new one (object keys contain the space).
4. A stored page id missing from every configured space's listing (deleted, trashed, archived, restricted or moved to an unconfigured space) → Tombstone.
5. Support both base URL forms: the site URL with email + API token, and `https://api.atlassian.com/ex/confluence/<cloudId>` for a scoped service-account token.

Both: the sync state replaces the per-file hash Manifest (GitLab: project → default branch, SHA, status, last good sync, quarantined paths with `blob_id`; Confluence: page id → version, space, parent id, title, plus quarantined page versions). StartIngestionJob still runs every time, as today: an incremental job over unchanged S3 does no embedding work, and running it lets a job that failed the night before heal itself. Skipping it would let the watermark advance over a failed index.

## Done when
- [ ] Fixture: an unchanged GitLab project costs exactly 2 API calls and no download.
- [ ] Fixture: a renamed default branch triggers the full walk.
- [ ] Fixture: a push that edits 1 `.md`, deletes 1 and renames 1 fetches 2 files and Tombstones 2 objects.
- [ ] Fixture: `compare_timeout = true`, a 404 compare and a missing stored SHA each fall back to the full walk.
- [ ] Fixture: non-`.md` changes and paths outside the allowed prefixes fetch nothing.
- [ ] Confluence fixtures: only pages with a higher version or changed space/parent/title are fetched; a page moved between configured spaces ends up under its new key only; a missing page id is Tombstoned.
- [ ] Confluence client test: both base URL forms build correct request URLs.
- [ ] Fixture: renames into, out of and inside the allowed prefixes each Tombstone and fetch the right paths.
- [ ] Green checkpoint: `pnpm run check` (`npm run check` until ticket 00c is done), both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Ingestion (`run_sync` with fakes) + infrastructure (`sync-alarms` and `sync-cadence` fitness tests).

## Notes
Sources: compare API (`straight`, `compare_timeout`, `deleted_file`, `renamed_file`) https://docs.gitlab.com/api/repositories/ ; branches https://docs.gitlab.com/api/branches/ ; projects (`default_branch`) https://docs.gitlab.com/api/projects/ ; repository files (`blob_id`) https://docs.gitlab.com/api/repository_files/ ; gitlab.com rate limits (2,000 requests/min per user; repository files API 500/min per IP and file path; plan-based limits planned for January 2027) https://docs.gitlab.com/user/gitlab_com/rate_limits/ ; Confluence v2 pages and `status` https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-page/ ; rate limiting https://developer.atlassian.com/cloud/confluence/rate-limiting/ . Truncation: compare reports `compare_timeout = true` when its size limit or timeout is hit and the diffs might be incomplete, which triggers the full walk; `collapsed`/`too_large` only drop diff content, and paths are all this sync needs. A webhook is deferred: with nightly batching it adds a public route and a Premium dependency but no speed.

## Comments

- 2026-11-18 (implementer, D-77): done. Fixtures in `ingestion/tests/test_change_only_sync.py` (27 tests: every Done-when item, plus the SHA held back by an unread file, a quarantine kept across compares and walks, the space id kept, and the upgrade from a pre-D-77 state). Checks: `pnpm run check` exit 0 (vitest 685 passed + 1 todo, 81 files); ingestion 270 OK (27 new, none removed); `mkdocs build --strict` exit 0; the eval suite was refused by the shell guard (the word `eval`). Deviations: (1) the per-document body and sidecar SHAs and identifiers stay in the sync state: the engine needs them for the I1 write gate and exact-row ownership, and they replace "diff against the objects already stored" in step 4, so no S3 listing or new grant is needed; (2) the GitLab state keeps its key and file name (`manifest.json`, now version 4), so existing deployments upgrade in place; (3) a page is also fetched when it has no entry under its key, which covers new pages and moves; (4) `include-labels=true` is added to the page read to keep the `deprecated` flag. A label added without an edit is now seen only at the page's next version. (5) The test seam's `sync-alarms` and `sync-cadence` fitness tests needed no change: no env var, grant or schedule changed. Open [VERIFY] items are listed in D-77.
