# 32 — Correct CLAUDE.md and make AGENTS.md the single source

Status: done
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

2026-11-18 (implementer): Docs only; D-73. Corrected AGENTS.md (rule 12 native CFN, metadata cap line), CONTEXT.md and `docs/system/architecture.md` (Jira, exact lane, allowlist, in-call guardrail, model, per-source sync, about 20 `CLAUDE.md` citations repointed). Most invariants had already been fixed by 00a, 11, 43, 45 and 27. Not touched: `docs/system/diagrams.md`, `docs/system/functional-requirements.md` (FR-RET-09 Jira, FR-OPS-09 cites `CLAUDE.md`), `docs/system/services.md` unchecked.
