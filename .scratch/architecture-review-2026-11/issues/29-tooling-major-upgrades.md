# 29 — Upgrade vitest, TypeScript, ESLint; pin @types/node

Status: ready-for-agent
Blocked by: 28
Plan row: R20b
Spec: ../spec.md

## What to build
Upgrade vitest, TypeScript and ESLint majors; pin `@types/node` to the Lambda runtime major (24).

## Done when
- [ ] Green checkpoint; test count unchanged or higher.
- [ ] Green checkpoint: `pnpm run check` (`npm run check` until ticket 00c is done), both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
All existing suites.

## Comments
