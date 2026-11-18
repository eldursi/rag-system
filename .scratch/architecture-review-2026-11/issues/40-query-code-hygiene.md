# 40 — Query code hygiene

Status: ready-for-agent
Blocked by: none
Plan row: R19
Spec: ../spec.md

## What to build
Replace the NUL separator in the Answer policy's dedupe key with a visible one. (The router Evidence-helper extraction is dropped: those helpers serve only the exact lane and the Jira tier, which tickets 43 and 37 remove.)

## Done when
- [ ] A test asserts no source file contains a NUL byte.
- [ ] Existing Answer policy tests pass unchanged.
- [ ] Green checkpoint: `pnpm run check` (`npm run check` until ticket 00c is done), both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Query behaviour (existing tests stay green).

## Comments
