# 32 — Correct CLAUDE.md and make AGENTS.md the single source

Status: ready-for-agent
Blocked by: 11, 00a
Plan row: R24c
Spec: ../spec.md

## What to build
After ticket 00a has moved CLAUDE.md content (invariants 9 and 12 and the 2048 B claim live in `CLAUDE.md:37,48,51,113` and `docs/system/architecture.md:295` today), correct the facts wherever they now live (AGENTS.md rule 8 is the access rule): the binding metadata cap is 1 KB / 35 keys (not 2048 B), CloudFormation supports Managed Knowledge Base natively (invariant 9), and there is no IP allowlist (invariant 12, per the ADR superseding ADR-0009).

## Done when
- [ ] AGENTS.md, the ADRs and `docs/system/` agree on these facts; `mkdocs build --strict` green.
- [ ] Green checkpoint: `pnpm run check` (`npm run check` until ticket 00c is done), both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Docs build.

## Comments
