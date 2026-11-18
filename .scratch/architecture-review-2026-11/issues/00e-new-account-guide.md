# 00e — New-account guide an agent can run top to bottom

Status: done
Blocked by: 00c, 00d
Plan row: R27 (agent ready)
Spec: ../spec.md

## What to build
State the two roles in AGENTS.md (first section): the builder implements tickets; the deployer only configures and deploys, starts at the deploy guide, edits only the deployer-editable files, and stops and reports when code would need to change. Rewrite `docs/deploy-to-a-new-aws-account.md` (and the pointers in `DEPLOY.md`, `docs/17_secrets_and_tokens.md`, README) so a fresh-clone agent can follow it without guessing: clone the default branch; `./scripts/doctor.sh`; configure AWS credentials for the new account; fill the dev config (every input named, with where to get it); `--preflight`; the human-only steps marked as such (Anthropic use-case form, cost-tag activation, alert-email confirmation, tokens via the file method); `--deploy`; the smoke test with one exact expected result for a deploy with no sources synced (resolve today's "502" vs "well-formed refusal" contradiction against the code). List the deployer-editable files and settings (dev deployment config, CDK context values such as `expectedAccountId`, `opsAlertEmail`, the model profile id (env `MODEL_PROFILE_ID` for `deploy-dev.sh`) and the daily question cap `dailyCap`, tokens through the file method) and say that nothing else is edited. Use one model name everywhere. Remove the dev account id and live endpoint URLs from README and current docs (history docs may keep them).

## Done when
- [ ] Each step has an exact command or a named human action, and a "Worked when" a command can check.
- [ ] `grep -rn "Model access → Manage\|284455008985" README.md DEPLOY.md docs/deploy-to-a-new-aws-account.md docs/17_secrets_and_tokens.md` returns nothing.
- [ ] The expected smoke result for a no-source deploy matches a test in the repo.
- [ ] AGENTS.md opens with the builder and deployer roles; the guide lists the deployer-editable files.
- [ ] `mkdocs build --strict` exits 0.
- [ ] Green checkpoint: `pnpm run check` (`npm run check` until ticket 00c is done), both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Docs build + the smoke test.

## Notes
Research: `../reports/agent-ready-repo.md` (2026-11-18).

## Comments

2026-11-18 (implementer, D-72): guide rewritten (15 steps, roles, deployer-editable settings, `DEPLOYER-FILL` placeholders, exact smoke result). `tests/deploy-guide.test.ts` added (14 tests). README, DEPLOY.md and docs/17 cleaned of the dev account id, live URLs and the old console path. Deviations: AGENTS.md roles section not written (outside the implementer scope, proposed text in the report); no dev config file exists, so "deployer-editable files" is a list of env vars and `--context` values; the no-source smoke result is 6 failed checks (502), not a refusal. Counts are in the report.
