# 24 — Remove fail-open legacy defaults from the query construct

Status: done
Blocked by: none
Plan row: R17 (now)
Spec: ../spec.md

## What to build
The query construct requires an explicit retrieval engine and an explicit freshness table; the `managed-kb` default and the cost-table fallback are removed; the legacy stack passes its values explicitly.

## Done when
- [ ] Constructing without an engine or a freshness table fails at synth (test).
- [ ] Legacy and target stacks still synthesize.
- [ ] Green checkpoint: `pnpm run check` (`npm run check` until ticket 00c is done), both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Infrastructure (synth tests).

## Comments

- 2026-11-18 (implementer): `backend` and `freshnessTable` now required in `QueryApiConstruct` (type plus synth-time throw); `RagStack` passes `managed-kb` and `costTable` explicitly. New test `tests/query-api-construct-required.test.ts` (3 tests). Decision D-54. Test counts: see report.
