# Agent-ready repo: fresh clone → new AWS account → verified dev deploy

Date: 2026-11-18. Scope: research on primary sources, plus an assessment of this repo on branch
`fix/final-review-findings` (working tree, with 18 uncommitted modified files). No deploys and no
AWS calls ran. `npm run check` did not run. The assessment reads files only.

## 1. Summary

The repo has good parts. AGENTS.md is short (71 lines). The deploy guide has a "Worked when" line
for each step. `deploy-dev.sh` fails fast with fix text. Production is fenced to CI. Tickets are files
with `Status`, `Blocked by` and `Done when` sections. Secrets come from CDK-generated Secrets Manager
entries.

A fresh clone on another machine still fails in 6 places. Items 1–3 block the work before the agent starts:

1. **The plan of record is not in git.** `.scratch/` (spec + 51 tickets) and
   `docs/plans/architecture-review-2026-11-plan.md` are untracked. The spec also cites
   `.claude/reports/system-evaluation.md`, which is git-excluded. AGENTS.md:8–11 points the agent at
   files that a clone does not contain.
2. **Claude Code reads the stale file, not AGENTS.md.** Claude Code reads AGENTS.md only when no
   CLAUDE.md exists. CLAUDE.md is 29.9 KB. It names the old account and the IP allowlist as the
   access model, and calls Haiku the generation model. Ticket 32 fixes this, but ticket 11 blocks it.
3. **Machine-local agent config is committed.** `.claude/settings.local.json` is tracked (commit
   `c7da632`), and `.git/info/exclude` does not untrack it. The file holds `/Users/hibaeldursi/...`
   paths, one-off command approvals and the account id. No `.claude/settings.json`, no hooks, no
   `.codex/` config and no project skills are committed. The global `~/.agents/AGENTS.md` and
   `~/.claude/skills/*` exist only on this machine.
4. **The model-access step is out of date.** The guide tells the reader to use "Bedrock → Model
   access". In commercial regions, AWS now enables models on first use. Anthropic models need a
   one-time use-case form. The `deploy-dev.sh` preflight (`list-inference-profiles`) does not prove
   access.
5. **No machine preflight exists, and toolchain pins are partial.** `.nvmrc` holds 24 and
   `engines` is `>=24`. No Python version file exists, but CI uses `python:3.14`. The repo does not
   state the AWS CLI version, and the docs build (`pip install -r requirements-docs.txt`) is not in
   the setup commands.
6. **The dev finish line is not machine-checkable, and the docs disagree.** DEPLOY.md says Haiku.
   The new-account guide says Sonnet 4.5. The guide expects both "a well-formed refusal" and "502 on
   every request" for the same no-source deploy.

## 2. Practices with sources (primary, quoted)

| # | Practice | Source and quote |
|---|---|---|
| P1 | 1 entry file for all agents; nested files override by proximity | agents.md: "The closest AGENTS.md to the edited file wins; explicit user chat prompts override everything." Codex: "Files closer to your current directory override earlier guidance because they appear later". Copilot: "the nearest `AGENTS.md` file in the directory tree will take precedence." |
| P2 | Claude Code: CLAUDE.md imports AGENTS.md | Claude Code memory: "By default, Claude reads `AGENTS.md` only when you have no `CLAUDE.md` in your working directory or above it"; "CLAUDE.md files can import additional files using `@path/to/import` syntax." |
| P3 | Keep the entry file short and point to deeper docs | Claude Code memory: "target under 200 lines per CLAUDE.md file. Longer files consume more context and reduce adherence." Codex: "`project_doc_max_bytes` (32 KiB by default)". Anthropic context engineering: "find the smallest set of high-signal tokens". OpenAI "Harness engineering" (search snippet only, not verified): AGENTS.md as "a map, with pointers to deeper sources of truth". Local skill `writing-for-agents`: context pointers, the information hierarchy, and the environment as source of truth ("a document that restates it is a cache"). |
| P4 | Exact, validated commands early in the file | agents.md: will the agent run test commands? "Yes—if you list them." GitHub blog (2,500 repos): "Put relevant executable commands in an early section … Include flags and options". Claude best practices: "the exact test, typecheck, and lint commands". Copilot: "Each command should be validated by running it". |
| P5 | Write down only what the repo cannot show; no tribal knowledge | Claude best practices: "Only write down what Claude can't find by reading the repo"; anti-example "A deploy process that lives in one person's head". |
| P6 | A deterministic environment bootstrap that verifies itself | Copilot `copilot-setup-steps.yml`: "deterministically install tools or dependencies before Copilot starts work". Codex cloud: setup script runs with internet; agent phase is offline by default. Anthropic long-running harnesses: "Write an `init.sh` script". |
| P7 | A pass/fail signal for every step | Claude best practices: "Give Claude something it can run that comes back pass or fail." Anthropic harnesses: feature list items start "failing" and agents only flip a `passes` field. |
| P8 | Error messages that state the fix | Anthropic tools post: "prompt-engineer your error responses to clearly communicate specific and actionable improvements" instead of "opaque error codes or tracebacks". |
| P9 | Commit shared agent settings; keep personal settings out of git | Claude settings: "Commit `.claude/settings.json` so everyone who clones the repository gets the same permissions, hooks, and plugin settings"; `settings.local.json` is personal. `deny`/`ask` rules "apply right away". |
| P10 | Guardrails as hooks, not as prose | Claude hooks: "deterministic control"; `exit 2` blocks, stderr "becomes Claude's feedback". Best practices: when emphasis fails, "the line belongs in a hook". Codex: `approval_policy`, `sandbox_mode`, network off by default. GitHub blog: "always do, ask first, never do"; "Never commit secrets". |
| P11 | Project skills committed in the repo | Claude skills: "`.claude/skills/<skill-name>/SKILL.md` … Commit it so your team gets it too"; "a skill's body loads only when it's used". |
| P12 | Task tracking and progress the agent can read | Anthropic harnesses: progress file + git log, "Read the git logs and progress files to get up to speed". Context engineering: notes kept outside the context window. |
| P13 | A primary-source fact for this deploy: Bedrock access | AWS Bedrock model access: "The **Model access** page … applies to AWS GovCloud (US). In commercial AWS Regions, access to most models is enabled on first use". "Anthropic requires first-time customers to submit use case details before invoking a model earlier than Claude Opus 4.7". Check with `get-foundation-model-availability` (status `AVAILABLE`/`PENDING`). The CLI must be ≥ 2.27.42. The IAM principal needs `aws-marketplace:Subscribe`. |

## 3. Repo assessment

| Practice | Status | Evidence |
|---|---|---|
| P1 single entry file | partial | `AGENTS.md` (71 lines, 4.7 KB) is good. `docs/05_agents_md.md` is a copy (diff = 2 header lines). No nested AGENTS.md in `frontend/`, `ingestion/` or `eval/`, which have their own toolchains. |
| P2 CLAUDE.md imports AGENTS.md | missing | `CLAUDE.md` has no `@AGENTS.md`. CLAUDE.md:13 calls AGENTS.md "ambient rules for non-Claude agents". Ticket 32 plans the fix, but `Blocked by: 11`. |
| P3 short entry, pointers | partial | AGENTS.md uses pointers well (lines 7–19). CLAUDE.md is 29.9 KB in 119 lines; line 5 alone is a ~3 KB status paragraph. CLAUDE.md is close to the Codex 32 KiB cap and adds no Claude-specific rules. |
| P4 exact commands | met (mostly) | AGENTS.md:55–65 has the green checkpoint and the frontend commands. Missing: how to install `mkdocs` (`requirements-docs.txt`; `.venv-docs/` is in `.gitignore` but no doc shows the command) and `npm ci` in `frontend/`. |
| P5 no tribal knowledge | partial | The spec cites `.claude/reports/system-evaluation.md` and the "RAG System Map" artifact. Ticket 34 cites "the artifact's Deploy & go-live tab". None of these is in git. D-21 (shared account with `project-agent`, `infra/app.ts:4`) is a fact about the old account only. |
| P6 bootstrap / preflight | missing | No `doctor`/setup script. `deploy-dev.sh:30–50` checks credentials and the profile lookup only. It does not check the account id, the CDK bootstrap, real model availability, Titan access, the cost tag or the toolchain. |
| P6 pinned toolchain | partial | `.nvmrc` = `24`, `engines.node` = `>=24`. No `.python-version`, but `.gitlab-ci.yml:36` uses `python:3.14`. No npm engine pin. No AWS CLI minimum (the `s3vectors` and model-agreement commands need a recent v2). `requirements-docs.txt` uses ranges. |
| P7 pass/fail signals | met for tests, partial for deploy | AGENTS.md:67 "Read the vitest test count"; README:58 states the expected 60 files / 477 tests (likely stale). Deploy guide "Worked when" lines exist. Step 8 (smoke) says "Expect the grounded answer checks to FAIL". Lines 85–87 say a no-source deploy 502s on every request, while lines 96–97 and 341–342 promise "a well-formed refusal". `deploy-dev.sh` passes no source by default, so the agent cannot tell pass from fail. |
| P8 errors state the fix | met (strong) | `deploy-dev.sh:31–33,47–48,57`; `infra/deployment-config.ts:172–201` lists every placeholder at once; `production-deploy-guard.ts:13`; `src/compose.ts:143`. Gap: `deploy-dev.sh:48` says "Enable Bedrock model access", which no longer matches how AWS works. |
| P9 settings committed correctly | inverted | `.claude/settings.local.json` is tracked (`git ls-files` shows it, commit `c7da632`); `.git/info/exclude:9` does not untrack it. It holds absolute `/Users/hibaeldursi/...` paths and the account id at line 45. `.claude/settings.json`: absent. `.codex/`: absent. |
| P10 guardrails | partial | Good: the prod CDK guard (`infra/production-deploy-guard.ts:7–15`, `GITLAB_CI`) and the preview-by-default deploy script. Missing: hooks or deny rules for `cdk deploy` without the script, `--all`, `cdk destroy`, `GITLAB_CI=true`, and `rm -rf node_modules` on iCloud. No CI runs on GitHub (README:88; no `.github/`), so "prod only from CI" has no CI behind it. |
| P11 skills committed | missing | No `.claude/skills/` in HEAD; the session snapshot showed a deleted set. AGENTS.md needs none, which is fine. Do not depend on `~/.claude/skills`. |
| P12 task tracking | partial | The ticket format is strong (`Status`, `Blocked by`, `Done when`, `## Comments`). But it is untracked, so it does not reach a clone. AGENTS.md:9 "lowest-numbered ready ticket" would put any new setup tickets last unless they are numbered first. |
| P13 Bedrock facts | stale | `docs/deploy-to-a-new-aws-account.md:158–186`, `DEPLOY.md:89–94` and `docs/17_secrets_and_tokens.md:35` describe the Model access page. Only the guide uses Sonnet 4.5; DEPLOY.md uses Haiku. |
| iCloud leakage | partial | CLAUDE.md:92–97 and `docs/NEXT_AGENT_HANDOFF.md:13–142` describe iCloud failure modes; `.gitignore:22–27` blocks `* [0-9].*` conflict copies. Harmless off iCloud, but always-loaded CLAUDE.md spends tokens on it. AGENTS.md:68 "The shell is zsh" is machine-specific; the new machine's shell may differ. |
| AGENTS.md vs CLAUDE.md agreement | conflicting | CLAUDE.md:24 and :51 make the IP allowlist the access rule. AGENTS.md:35–37 says it is being removed. CLAUDE.md:5 names account `284455008985` and Haiku-pending. AGENTS.md rule 2 says "write no model ID into code", but `infra/constructs/s3-vectors-kb-construct.ts:31` hard-codes `amazon.titan-embed-text-v2:0`. |
| Default branch | unclear | `origin/HEAD -> origin/main`; the session context said `master`. The work is on the uncommitted branch `fix/final-review-findings`. AGENTS.md does not say which branch is the base. |

## 4. Account-specific values found

| Value | Where | Portable? | Action |
|---|---|---|---|
| Account `284455008985` | README.md:9; CLAUDE.md:5; DEPLOY.md:26; infra/app.ts:4 and infra/ingestion-stack.ts:222 (comments); `.claude/settings.local.json:45`; docs/00_README, RUNBOOK, STEP0_CONSOLE_GATE, decision-log, review-log, PROJECT-PLAN; tests/stack-namespace.test.ts, src/modules/serving/handler.test.ts | Code: yes (comments and fixtures only). Docs: misleading | Move live facts out of always-loaded files. Keep history docs. |
| Live endpoints `zciuki7m21…`, `dmrk48kaxes01…`, `d2d74m9yuabw9c…` | README.md:13–15 | no | Replace with the "read from stack outputs" command. |
| Account id for a dev deploy | none: `deploy-dev.sh` never checks it | n/a | Add an `EXPECTED_ACCOUNT_ID` check (prod already has `assertExpectedAccount`, deployment-config.ts:203). |
| Generation model profile `eu.anthropic.claude-sonnet-4-5-20250929-v1:0` | scripts/deploy-dev.sh:40; guide :178 | id is portable; access is per account | Check availability, not listing. Reconcile with DEPLOY.md (Haiku). |
| Embedding model `amazon.titan-embed-text-v2:0` | infra/constructs/s3-vectors-kb-construct.ts:31 | portable; access per account | Include it in the preflight. |
| KB names `rag-s3v-kb`, `rag-managed-kb` | infra/ingestion-stack.ts:97; infra/app.ts:121 | yes (unique per account) | none |
| Secrets `GitlabToken`, `ConfluenceToken` | infra/ingestion-stack.ts:121,160 (CDK-generated names) | yes | Filled after deploy per docs/17; no names hard-coded. |
| SNS email | `opsAlertEmail` context, optional in dev (infra/ingestion-stack.ts:69) | yes | Preflight should warn when it is unset; the guide marks it as optional. |
| Cost tag `project=rag-system` | infra/config.ts:38–41 | needs a manual Billing activation in every new account | Preflight: `aws ce list-cost-allocation-tags --tag-keys project` must show `Active`. To verify: in an AWS Organization, activation may have to happen in the management account. |
| Budget 50 USD/day | infra/constructs/cost-control-construct.ts:156 | yes | none |
| CDK bootstrap | manual guide step 4 | per account | Preflight: the `CDKToolkit` stack exists in eu-west-1. |
| Region eu-west-1 | infra/config.ts:6; stacks pin it | yes | none |
| Prod config placeholders `000000000000` | deployment/production.json | intended | Ticket 34 owns this. |
| D-21 shared-account rationale (`project-agent`) | infra/app.ts:4; config.ts:29–31 | old account only | Note that it may not apply in the new account; the tag filter stays useful. |

## 5. Recommended tickets (priority order)

Number these `00a`–`00g` so AGENTS.md's "lowest-numbered ready ticket" rule picks them first. Also
add a user story to the spec: "As the owner, I want a coding agent on a fresh clone to deploy dev
into a new AWS account and prove it, without guessing." Then add an Implementation Decision
"Agent readiness" that lists these tickets.

**00a — Put the plan of record in git** (blocks everything; prerequisite for 32)
- Build: commit `.scratch/architecture-review-2026-11/` and `docs/plans/architecture-review-2026-11-plan.md`. Copy the reports the spec cites (`system-evaluation.md`, and the go-live checklist from the artifact that ticket 34 cites) into `docs/reviews/`, or delete the citations. Commit or stash the 18 modified files. Name the base branch (`main`) in AGENTS.md.
- Done when: in a fresh `git clone` of the base branch, `ls .scratch/architecture-review-2026-11/issues | wc -l` prints 51. `git grep -n "\.claude/reports\|RAG System Map\|artifact's"` across `.scratch` and `docs/plans` returns nothing. `mkdocs build --strict` exits 0.

**00b — Stop committing machine-local agent config; commit the shared config** (extends 32)
- Build: `git rm --cached .claude/settings.local.json` and add it to `.gitignore`. Add `.claude/settings.json` with these rules:
  - allow: `npm run check`, `npx vitest *`, the Python unittest commands, `mkdocs build --strict`, `./scripts/deploy-dev.sh` (preview), and read-only `aws sts|cloudformation describe-*|bedrock get-*|list-*`.
  - ask: `./scripts/deploy-dev.sh --deploy *`.
  - deny: `npx cdk deploy *`, `npx cdk destroy *`, `* --all*`, `Read(./.env*)`, `Read(./gl.json)`, `Read(./cf.json)`.

  Add a PreToolUse hook that blocks `GITLAB_CI=` and `--context env=prod`. Its stderr must name the CI path. Add `.codex/config.toml` with `approval_policy = "on-request"` and `sandbox_mode = "workspace-write"`. State in AGENTS.md that the agent must not rely on any global `~/.claude` or `~/.agents` file.
- Done when: `git ls-files .claude/settings.local.json` is empty. `git grep -n "/Users/"` returns nothing. A test hook call with `cdk deploy --context env=prod` exits 2 and prints the CI message.

**00c — Split ticket 32: CLAUDE.md imports AGENTS.md now** (unblocks the agent-facing half of 32 from 11)
- Build: replace CLAUDE.md with `@AGENTS.md` plus Claude-only notes, at most 30 lines. Move the decision ledger and status into `docs/` (they already live in ADRs and the decision log). Keep the 32 fact corrections that need 11 in 32.
- Done when: `head -1 CLAUDE.md` is `@AGENTS.md`. `wc -c CLAUDE.md` < 3000. `grep -c "284455008985\|IP allowlist" CLAUDE.md` = 0. The green checkpoint passes.

**00d — Machine doctor: pinned toolchain and one self-checking setup command** (new script; extends AGENTS.md "Commands")
- Build: add `.python-version` (3.14, the CI image). Set `engines` for npm. Add `scripts/doctor.sh` (idempotent, no AWS access). It checks:
  - the node major against `.nvmrc`;
  - Python ≥ 3.14;
  - `node_modules` installed (`npm ci` hint);
  - `frontend` installed;
  - `mkdocs` importable (hint: `python3 -m venv .venv-docs && .venv-docs/bin/pip install -r requirements-docs.txt`);
  - `aws --version` ≥ 2.27.42;
  - `curl`.

  Print one PASS or FAIL line per check, with the fix command. Add a "New machine" line to AGENTS.md: `./scripts/doctor.sh`. Done means exit 0. Move the iCloud notes into a disclosed doc.
- Done when: on a fresh clone with nothing installed, the doctor exits non-zero and lists every fix. After you run those fixes, it exits 0. A fitness test asserts that the `.nvmrc` major equals the `node:` image in `.gitlab-ci.yml`, and that `.python-version` equals the `python:` image.

**00e — Account preflight in `deploy-dev.sh`** (extends `deploy-dev.sh`; feeds 34)
- Build: a `--preflight` mode (read-only), which also runs before `--deploy`. It checks:
  - `EXPECTED_ACCOUNT_ID` is required and matches `sts get-caller-identity`;
  - region is eu-west-1;
  - the `CDKToolkit` stack exists;
  - `aws bedrock get-foundation-model-availability` returns `AVAILABLE` for the generation model (from the profile) and for Titan V2, with the fix text "submit the Anthropic use-case form / IAM needs aws-marketplace:Subscribe";
  - the `project` cost tag is `Active` (warning only on the first deploy);
  - `opsAlertEmail` is set (warning).
- Done when: each failed prerequisite prints the guide step that fixes it and exits non-zero. A shell test with a stubbed `aws` covers the account-mismatch and model-`PENDING` cases.

**00f — Fix the new-account guide and make its finish line checkable** (extends `docs/deploy-to-a-new-aws-account.md` and `DEPLOY.md`; relates to 34, 11)
- Build:
  - Rewrite Step 3 for first-use access, the Anthropic form and `get-foundation-model-availability`.
  - Use one generation model in all docs: either the default in `deploy-dev.sh` or one named context value.
  - Resolve the 502-versus-refusal contradiction. State the exact expected HTTP status and smoke output for a no-source dev deploy.
  - Add `EXPECTED_ACCOUNT_ID` and the doctor/preflight commands to the one-page summary.
  - Mark which steps need a human (console form, Billing tag, SNS confirmation) as `ready-for-human`.
  - Remove the live endpoint URLs from README.md:13–15.
- Done when: an agent can run the one-page summary top to bottom. Each step has an exact command or a named human action, and a "Worked when" that a command can check. `grep -n "Model access → Manage" docs DEPLOY.md` returns nothing. `mkdocs build --strict` exits 0.

**00g — Ticket: "Dev deploy in the new account, verified"** (`ready-for-human` for console steps; Blocked by 00a–00f; precedes 34)
- Build: an issue file whose Done-when list is the evidence:
  - doctor exits 0;
  - preflight exits 0;
  - both stacks `CREATE_COMPLETE`;
  - the `QueryApiEndpoint` output read;
  - smoke output equals the expected no-source result from 00f;
  - the SNS subscription confirmed;
  - the cost tag `Active` (may lag 24 h);
  - an entry in `docs/decision-log.md` and the board, with the new account id recorded only there.
- Done when: every box has pasted command output in `## Comments`.

**Lower priority**
- **Extend ticket 34 (CI host):** until CI runs on GitHub, "production only from CI" has no CI behind it. If the owner picks GitHub, add `.github/workflows/` and, only if Copilot is used, `copilot-setup-steps.yml` that runs `scripts/doctor.sh`.
- **Extend ticket 26 (env contract):** add the embedding model id to configuration, or document it as an AGENTS.md rule-2 exception.
- **Add nested `AGENTS.md`** in `frontend/` and `ingestion/` with their own commands, and remove those lines from the root.

## 6. Sources

- https://agents.md
- https://learn.chatgpt.com/docs/agent-configuration/agents-md (developers.openai.com/codex/guides/agents-md redirects here)
- https://learn.chatgpt.com/codex/agent-approvals-security
- https://learn.chatgpt.com/docs/environments/cloud-environment (labelled "Codex Cloud (Legacy)")
- https://code.claude.com/docs/en/memory
- https://code.claude.com/docs/en/settings
- https://code.claude.com/docs/en/hooks-guide
- https://code.claude.com/docs/en/skills
- https://code.claude.com/docs/en/best-practices (anthropic.com/engineering/claude-code-best-practices redirects here)
- https://docs.github.com/en/copilot/how-tos/configure-custom-instructions/add-repository-instructions
- https://docs.github.com/en/copilot/how-tos/use-copilot-agents/coding-agent/customize-the-agent-environment
- https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents
- https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents
- https://www.anthropic.com/engineering/writing-tools-for-agents
- https://github.blog/ai-and-ml/github-copilot/how-to-write-a-great-agents-md-lessons-from-over-2500-repositories/
- https://docs.aws.amazon.com/bedrock/latest/userguide/model-access.html
- Not fetched (HTTP 403): https://openai.com/index/harness-engineering/ ; its quote above comes from a search snippet only.
- Local: `/Users/hibaeldursi/.claude/skills/writing-for-agents/SKILL.md`
