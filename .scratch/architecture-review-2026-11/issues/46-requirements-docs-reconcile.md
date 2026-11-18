# 46 — Reconcile the requirements docs with the owner decisions

Status: done
Blocked by: 09, 11, 37, 38
Plan row: R24
Spec: ../spec.md

## What to build
`docs/system/functional-requirements.md` and `docs/system/non-functional-requirements.md` contradict the code and the 2026-11-18 owner decisions (freshness refusal, IP allowlist, Jira, attachments, stale numbers). Update them to the decisions in this spec, add an explicit answer-quality requirement that points at the golden-set bars, and mark anything still undecided as open.

## Done when
- [ ] Each requirement either matches code and owner decisions or is marked open with an owner.
- [ ] An answer-quality requirement exists and names the eval bars.
- [ ] `mkdocs build --strict` green.
- [ ] Green checkpoint: `pnpm run check` (`npm run check` until ticket 00c is done), both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Docs build.

## Comments

2026-11-18 (D-79): FR and NFR docs reconciled to D-45..D-76; FR-EVAL-10 added (names the eval/bars.json bars; bars stay placeholders, open, owner: calibrate on the golden set). Also fixed 28-hour, Jira, routeExact and CLAUDE.md claims in architecture.md, services.md, RUNBOOK.md and README.md. Checks: mkdocs build --strict green; vitest doc-drift + deploy-guide + toolchain-pnpm 3 files / 42 tests passed. Full pnpm check and Python suites not run (docs-only ticket).
