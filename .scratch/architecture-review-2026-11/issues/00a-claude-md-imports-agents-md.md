# 00a — CLAUDE.md imports AGENTS.md now

Status: done
Blocked by: 00c
Plan row: R27 (agent ready)
Spec: ../spec.md

## What to build
Claude Code reads CLAUDE.md instead of AGENTS.md whenever a CLAUDE.md exists; today's CLAUDE.md is 29.9 KB and stale (old account, IP allowlist, Haiku, Managed KB as the target), so a fresh-clone Claude agent starts from wrong facts. Replace CLAUDE.md with `@AGENTS.md` plus only the notes that are specific to Claude Code (if any). Move any still-true, still-needed fact from CLAUDE.md into AGENTS.md or the doc it belongs to (ADR, `docs/system/`), and delete the rest. Commit `.scratch/architecture-review-2026-11/` (spec, issues, reports, deployer questions) and the plan doc in the same change if they are not committed yet. Delete the `docs/05_agents_md.md` mirror and its nav entry; link AGENTS.md from the docs site instead if needed.

## Done when
- [ ] CLAUDE.md is at most 20 lines and starts with `@AGENTS.md`.
- [ ] No fact removed from CLAUDE.md is lost: each is either moved (with its new location listed in the decision log) or recorded as obsolete.
- [ ] `docs/05_agents_md.md` and its nav entry are gone, and `grep -rn "05_agents_md" docs README.md mkdocs.yml` returns nothing (references in `docs/00_README.md`, `docs/HANDOFF.md`, `docs/CLAUDE_CRITICAL_REVIEW_PROMPT.md`, `docs/system/architecture.md`, ADR-0012 and `docs/plans/post-review-remediation-plan.md` point to `AGENTS.md`); `mkdocs build --strict` exits 0.
- [ ] Green checkpoint: `pnpm run check` (`npm run check` until ticket 00c is done), both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Docs build + a reviewer reading CLAUDE.md and AGENTS.md side by side.

## Notes
Claude Code "reads AGENTS.md only when you have no CLAUDE.md in your working directory or above it", so a CLAUDE.md in a parent folder also hides AGENTS.md; an `@AGENTS.md` import is safe either way ("Keeping the import never makes Claude read AGENTS.md twice"): https://code.claude.com/docs/en/memory . Split out of ticket 32 so it does not wait for ticket 11. Research: `../reports/agent-ready-repo.md` (2026-11-18).

## Comments

2026-11-18 (implementer): CLAUDE.md is 4 lines and starts with `@AGENTS.md`. Plan, spec and tickets already committed (caaf612), so that item is met. `docs/05_agents_md.md` and its nav entry deleted; references retargeted to AGENTS.md. Fact mapping in D-64. Deviation: a few architecture.md and source comments still cite CLAUDE.md (listed in D-64). Test counts: vitest 574 passed + 1 todo in 71 files (pnpm run check exit 0); ingestion 204; mkdocs build --strict exit 0; eval suite not run (chief of staff).
