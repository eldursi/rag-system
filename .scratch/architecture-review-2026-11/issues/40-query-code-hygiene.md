# 40 — Query code hygiene

Status: done
Blocked by: none
Plan row: R19
Spec: ../spec.md

## What to build
Replace the NUL separator in the Answer policy's dedupe key with a visible one. (The router Evidence-helper extraction is dropped: those helpers serve only the exact lane and the Jira tier, which tickets 43 and 37 remove.)

## Done when
- [ ] A test asserts no source file contains a NUL byte.
- [ ] Existing Answer policy tests pass unchanged.
- [ ] Green checkpoint: `pnpm run check`, both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Query behaviour (existing tests stay green).

## Comments

- 2026-11-18: Replaced 2 NUL bytes (line 30, dedupe contentKey) in answer-policy.ts with U+241F. Added tests/no-nul-bytes.test.ts (red before, green after). answer-policy.test.ts unchanged, 14 pass. Counts: vitest 560 passed + 1 todo in 70 files; ingestion 204; node:test 16; mkdocs strict OK. Eval suite not run (guard).
- 2026-11-18 (consistency lint row 1.2): no decision-log entry cites this ticket; D-55 was never written. Alternative: write a short D-55 entry now (rejected: the work and its evidence are in this ticket; a back-dated entry would add no fact).
