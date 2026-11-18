# 35 — Fan out sync per project (dropped)

Status: wontfix
Blocked by: none
Plan row: R9
Spec: ../spec.md

## What to build
Dropped: change-only sync (ticket 18) touches only projects that changed, so one nightly run no longer walks every repo. Reopen only if exporter Duration (ticket 22) approaches its timeout.

## Done when
- [ ] Nothing to build.
- [ ] Green checkpoint: `pnpm run check` (`npm run check` until ticket 00c is done), both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
None.

## Comments
