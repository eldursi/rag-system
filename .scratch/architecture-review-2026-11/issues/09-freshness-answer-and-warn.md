# 09 — Freshness: always answer, show the index age

Status: ready-for-agent
Blocked by: 48, 49
Plan row: R5
Spec: ../spec.md

## What to build
The freshness gate returns `available` or `blocked`. Only the operator pause gives `blocked` (503, unchanged). A stale, unknown or unreadable Source Watermark never blocks. Every answer and Refusal carries `index: { updatedAt, stale, partial }`: `updatedAt` is the oldest Source Watermark across configured sources (ISO 8601, or `null` if a source has never synced); `stale` is true when that age exceeds a configured threshold (context `indexWarnAfterHours`, default 48; with nightly sync, 2 missed nights); `partial` is true when any source recorded that some projects, spaces or documents could not be updated (ticket 07). A stale index keeps its existing alarm. Refusal and Grounding logic are unchanged. Amend ADR-0002 and the CONTEXT.md Source Watermark entry.

## Done when
- [ ] Handler test: a watermark older than the threshold yields 200 with `index.stale = true`.
- [ ] Handler test: a never-synced source yields 200 with `index.updatedAt = null` and `stale = true`.
- [ ] Handler test: a `partial` source yields `index.partial = true` while still answering.
- [ ] Handler test: the operator pause still yields 503.
- [ ] `query-response.contract.json` pins `index` (TS and Python contract tests).
- [ ] ADR-0002 and CONTEXT.md amended; the 28-hour refusal and its constant are gone.
- [ ] Green checkpoint: `pnpm run check` (`npm run check` until ticket 00c is done), both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Query behaviour (handler + router with fakes) + contract tests.

## Notes
The operator pause is a fixed hard stop (owner decision).

## Comments
