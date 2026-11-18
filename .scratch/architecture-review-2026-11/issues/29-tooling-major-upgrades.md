# 29 — Upgrade vitest, TypeScript, ESLint; pin @types/node

Status: done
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
2026-11-18 (implementer): done, decision log D-66. Root workspace only; `frontend/` not touched. Upgraded one tool at a time: `@types/node` 22.20.0 to 24.19.2 (Node 24 runtime major), `esbuild` 0.28.1 to 0.28.2, `tsx` 4.22.4 to 4.23.15, `typescript-eslint` 8.61.1 to 8.73.0, `eslint` 9.39.4 to 10.15.0, `vitest` 2.1.9 to 5.1.1, `typescript` 5.9.3 to 6.0.3. No code, config or `allowBuilds` change. Deviation: TypeScript is on 6, not 7. `tsc` 7.0.2 passes, but `typescript-eslint` 8.73.0 supports `typescript <6.1.0`, and `eslint .` fails with `Error: typescript-eslint does not support TS 7.0.` Counts: vitest 574 passed + 1 todo in 71 files (baseline 559 + 1 todo in 69; the 71 files match the test files on disk, so the extra files and tests come from tickets merged after `d07498a`, not from vitest 5); eval gate node tests 16; ingestion 204; `pnpm run check` exit 0. One earlier full vitest run had 2 CDK-synth timeouts at 5 s under load average 92; both files passed alone and in `pnpm run check`.
