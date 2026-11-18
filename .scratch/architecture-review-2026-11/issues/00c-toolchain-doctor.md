# 00c — pnpm, a pinned toolchain and a doctor check

Status: ready-for-agent
Blocked by: none
Plan row: R27 (agent ready)
Spec: ../spec.md

## What to build
Owner decision: pnpm instead of npm. Replace npm everywhere: `package-lock.json` (root and `frontend/`) becomes `pnpm-lock.yaml`; `frontend`'s `workspaces` field becomes `pnpm-workspace.yaml` (decide whether the Backstage plugin joins it); a `packageManager: "pnpm@<exact current version>"` field in both `package.json` files (pnpm switches itself to the pinned version, so no Corepack is needed; install pnpm once with the standalone installer `curl -fsSL https://get.pnpm.io | sh -`); pnpm settings live in `pnpm-workspace.yaml`, including `allowBuilds` with an explicit decision for every dependency that has a build script, at least `esbuild` (under the default `strictDepBuilds`, an install fails with `ERR_PNPM_IGNORED_BUILDS` on any build nobody has ruled on); `NodejsFunction` finds `pnpm-lock.yaml` by itself and, with local esbuild and no `nodeModules`, never runs pnpm while bundling; `cdk.json` uses `pnpm exec tsx`; `.gitlab-ci.yml`, `scripts/*`, the plugin's `vendor-chat-core.mjs` and `pack:check`, and every doc command use pnpm; tests that pin npm commands (`tests/doc-unsafe-commands.test.ts`, `tests/deploy-script-cli.test.ts`) change with a decision-log entry. Docs and scripts call scripts as `pnpm run <name>`, because some names collide with pnpm built-ins (for example `pnpm deploy`). pnpm's strict `node_modules` exposes undeclared dependencies: declare them, do not hoist them away. Node is pinned (`.nvmrc` = 24); Python is not (CI uses 3.14); `requirements-docs.txt` exists with version ranges and CI uses it, but the local install is not written down. Add `.python-version`, pin exact versions in `requirements-docs.txt` and document the local install, and `scripts/doctor.sh`: one PASS/FAIL line per tool (node, pnpm at the `packageManager` version with the installer command as the fix, python, pip packages for docs, AWS CLI version that has `s3vectors` and `bedrock` commands, CDK CLI, git) with the exact fix command on each FAIL, exit 1 on any FAIL. AGENTS.md's Commands section starts with `./scripts/doctor.sh`.

## Done when
- [ ] No `package-lock.json` remains; `pnpm install --frozen-lockfile` succeeds in a clean clone; `git grep -nE "\bnpm (ci|run|install|test|pack)\b|\bnpx\b"` returns only history docs (ADRs, decision log, review logs).
- [ ] `pnpm run check` passes with the same test count as before the switch, and `cdk synth` bundles the query Lambda (esbuild works).
- [ ] `./scripts/doctor.sh` exits 0 on this machine and prints a fix line for each tool it cannot find (test with a PATH that hides one tool).
- [ ] `.python-version` and the docs requirements file exist; CI uses the same versions.
- [ ] AGENTS.md lists the doctor as the first command.
- [ ] Green checkpoint: `pnpm run check` (`npm run check` until ticket 00c is done), both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Script test (bats or a Python test) + docs build + `pnpm install --frozen-lockfile` in a clean clone.

## Notes
Research: `../reports/agent-ready-repo.md` (2026-11-18).


Sources (checked 2026-11-18, pnpm 12 current): build approvals `allowBuilds`, `strictDepBuilds`, `ERR_PNPM_IGNORED_BUILDS` https://pnpm.io/settings/build ; `packageManager` pinning and self-switching https://pnpm.io/package_json ; installation and Node.js 24 support https://pnpm.io/installation ; built-in commands win over same-named scripts https://pnpm.io/cli/run ; `--frozen-lockfile` https://pnpm.io/cli/install ; NodejsFunction lock-file detection https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_lambda_nodejs-readme.html

## Comments
