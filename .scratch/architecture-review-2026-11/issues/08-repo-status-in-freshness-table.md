# 08 — Per-repo status in the freshness table (superseded)

Status: wontfix
Blocked by: none
Plan row: R5/R6 data path
Spec: ../spec.md

## What to build
Superseded by the simplified freshness design (spec, 2026-11-18 revision): users see one index age (ticket 09) and operators get per-project alarms (ticket 07). Per-repo status items and the per-Citation batch lookup are no longer built.

## Done when
- [ ] Nothing to build.
- [ ] Green checkpoint: `pnpm run check` (`npm run check` until ticket 00c is done), both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
None.

## Comments
