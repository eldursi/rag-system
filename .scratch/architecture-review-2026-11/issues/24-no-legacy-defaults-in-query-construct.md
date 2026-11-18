# 24 — Remove fail-open legacy defaults from the query construct

Status: ready-for-agent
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
