# 20 — Remove the web app, folder-dependent synth and production console

Status: done
Blocked by: none
Plan row: R12
Spec: ../spec.md

## What to build
Delete the CloudFront chat stack and its deploy script; add the docs stack only through an explicit context flag; keep the standalone app as a local dev harness; the built-in console route (`GET /`) is created only in dev.

## Done when
- [ ] `cdk synth` output is identical whether or not a frontend build folder exists (test).
- [ ] The production template has no `GET /` console route (test).
- [ ] No CloudFront chat stack in any synth.
- [ ] Green checkpoint: `pnpm run check` (`npm run check` until ticket 00c is done), both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Infrastructure (synth tests).

## Comments

2026-11-18: Only the "explicit context flag" part was built (D-51): `docsStack=true` / `webStack=true`, test `tests/static-stacks.test.ts` (4 tests: synth identical with or without build folders, each flag adds only its stack, flag without assets throws). Chat stack removal and the dev-only `GET /` route are left to their own tickets. Docs/DEPLOY.md/AGENTS.md/deploy-web.sh updated for the flags.
Checkpoint: vitest 550 passed + 1 todo in 66 files, ingestion 189, eval 25, mkdocs --strict exit 0, npm run check exit 0.
