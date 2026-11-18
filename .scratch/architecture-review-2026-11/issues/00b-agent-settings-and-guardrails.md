# 00b — Shared agent settings and guardrails

Status: done
Blocked by: 00c
Plan row: R27 (agent ready)
Spec: ../spec.md

## What to build
`.claude/settings.local.json` is tracked in git (it holds this machine's paths, a long list of one-off commands and the dev account id) and there is no shared project setting. Untrack it and add it to `.gitignore`. Add a committed `.claude/settings.json` with: a small allow list for the commands in AGENTS.md plus `cdk synth` and `cdk diff` (`pnpm run check`, tests, `pnpm exec cdk synth`, `pnpm exec cdk diff`), ask for `./scripts/deploy-dev.sh --deploy` (the only allowed deploy entry point), and deny every other deploy entry point (`cdk deploy`, `pnpm exec cdk deploy`, `pnpm run deploy` (note: bare `pnpm deploy` is a pnpm built-in, not this script), `pnpm run deploy:production`, `pnpm exec tsx scripts/deploy-production.ts deploy`) and reading secret files; plus a PreToolUse hook on Bash that blocks any command containing `cdk deploy`, `run deploy` or `deploy:production` unless it is `./scripts/deploy-dev.sh`. A hook sees only the command the agent typed, not what an npm script expands to, so the deny list and the hook are a convenience; the real production protection stays in CI and IAM (the builder and deployer credentials have no production deploy rights). Add the equivalent guidance for Codex (project instructions already come from AGENTS.md; add a project config only if Codex documents one). The owner reviews the rules before merge.

## Done when
- [ ] `git ls-files .claude/settings.local.json` returns nothing; `.gitignore` covers it.
- [ ] `.claude/settings.json` exists with allow, ask and deny rules and the hook; a test runs the hook script on `pnpm exec cdk deploy`, `pnpm run deploy`, `pnpm run deploy:production` (blocked) and `./scripts/deploy-dev.sh --deploy` (allowed).
- [ ] The owner's approval of the rules is recorded in the decision log.
- [ ] Green checkpoint: `pnpm run check` (`npm run check` until ticket 00c is done), both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Hook script test + review.

## Notes
Claude Code settings and hooks: https://code.claude.com/docs/en/settings , https://code.claude.com/docs/en/hooks . Research: `../reports/agent-ready-repo.md` (2026-11-18).

## Comments

- 2026-11-18 (implementer): added `.claude/settings.json`, `scripts/block-non-dev-deploy.sh`, `tests/block-non-dev-deploy-hook.test.ts` (23 tests), `.gitignore` entry, D-65. `git rm --cached .claude/settings.local.json` is left to the chief of staff (subagents run no git). Owner approval of the rules is pending (D-65 is 🟡). No Codex config added. The repo has no `env=dev` context; the hook does not exempt it.
