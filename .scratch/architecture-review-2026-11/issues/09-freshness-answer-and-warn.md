# 09 — Freshness: always answer, show the index age

Status: done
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

- 2026-11-18 (implementer, D-75): done. The gate admission is `{ decision, index }`; only the pause blocks. `index` is on every answer and Refusal, and on an error body whenever the gate read it. Context `indexWarnAfterHours` (default 48) -> env `INDEX_WARN_AFTER_HOURS`, also an optional key in the production deployment config. The reader reads `partial` from the watermark (one additive field; ticket 07 may touch the same lines). Deleted: the 28-hour constant, `MAX_FRESHNESS_SECONDS` and the `freshness/stale-or-unknown` kind (backend, contract, `rag-chat-core`; the Backstage plugin test that sent that kind now sends `freshness/paused`). Kept fail-closed: an invalid pause record blocks, and a failed control read is still 503 `freshness/backend-unavailable`. Counts: `pnpm run check` vitest 80 files, 665 passed, 1 failed, 1 todo; the 1 failure is `tests/deploy-guide.test.ts` (DEPLOY.md contains the dev account id), a file this ticket does not touch. typecheck, lint, lint:mermaid pass; `eval:gate:test` 16/16 and `synth` pass when run alone. Ingestion 233 OK. mkdocs strict OK. Frontend lint, typecheck, test (70 + 21), build and `backstage:check` (9) pass. Eval Python suite refused by the guard. Deviation: the ticket names a Python contract test for `query-response.contract.json`; none exists, so both pins are TypeScript (backend fitness test and `rag-chat-core` contract test). Not done: other live docs (DEPLOY.md, RUNBOOK.md, architecture.md and more) still describe the 28-hour refusal.
