# 20 — Remove the web app, folder-dependent synth and production console

Status: done
Blocked by: none
Plan row: R12
Spec: ../spec.md

## What to build
Delete the CloudFront chat stack and its deploy script; add the docs stack only through an explicit context flag; keep the standalone app as a local dev harness; the built-in console route (`GET /`) is created only in dev.

## Done when
- [x] `cdk synth` output is identical whether or not a frontend build folder exists (test).
- [x] The production template has no `GET /` console route (test).
- [x] No CloudFront chat stack in any synth.
- [ ] Green checkpoint: `pnpm run check` (`npm run check` until ticket 00c is done), both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Infrastructure (synth tests).

## Comments

2026-11-18: Only the "explicit context flag" part was built (D-51): `docsStack=true` / `webStack=true`, test `tests/static-stacks.test.ts` (4 tests: synth identical with or without build folders, each flag adds only its stack, flag without assets throws). Chat stack removal and the dev-only `GET /` route are left to their own tickets. Docs/DEPLOY.md/AGENTS.md/deploy-web.sh updated for the flags.
Checkpoint: vitest 550 passed + 1 todo in 66 files, ingestion 189, eval 25, mkdocs --strict exit 0, npm run check exit 0.

2026-11-18 (second implementer, owner request: every service that is not needed is removed): the rest is done (D-51 amended). Deleted `scripts/deploy-web.sh`, `buildWebStack`, `APP_DIST_PATH`, the `webStack` flag and the now-unused SPA-rewrite option of `StaticSiteConstruct`; `frontend/apps/standalone` stays as the local dev harness (no stack, no deploy script). `QueryApiConstruct` takes `queryConsole`, set to `!isProd` for `RagStack` and `RagRetrievalStack`: the production template has no `GET` method and no `QueryApi/UiFn`, the dev template has both (`tests/query-console.test.ts`, 2 tests). `tests/static-stacks.test.ts` now asserts that no synth (even with `webStack=true`) contains `RagWebStack`. `scripts/smoke.mjs` no longer probes `GET /`; the expected smoke block in `docs/deploy-to-a-new-aws-account.md` drops that line (still 6 FAIL, 1 SKIP). Docs updated: DEPLOY.md, AGENTS.md, README.md, docs/system/{architecture,services,diagrams,dependencies,functional-requirements}.md, docs/02_architecture_diagrams.md, docs/01_architecture.md, docs/00_README.md, docs/index.md, docs/RUNBOOK.md, docs/overview.html, presentation/README.md.
Checkpoint: `pnpm run check` exit 0, vitest 701 passed + 1 todo in 82 files, synth lists exactly RagStack, RagIngestionStack, RagRetrievalStack. `mkdocs build --strict` exit 0. Frontend `pnpm run build && pnpm run test` exit 0 (81 + 26 tests; only the standalone package description changed). Python suites not run (no Python touched).
