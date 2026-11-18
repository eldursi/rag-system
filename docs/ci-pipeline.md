# GitLab CI pipeline

The pipeline is defined in `.gitlab-ci.yml` at the repo root. It has **not run yet**: the repo remote is
GitHub, and the destination GitLab project does not exist. This page states what the file defines.
Only a real run proves it works.

## Job graph

Stages run in order: `validate`, `review`, `deploy`. The `validate` jobs need no AWS credentials and run in parallel.

| Job | Stage | Image | Runs | When |
|-----|-------|-------|------|------|
| `backend` | validate | `node:24` | `pnpm install --frozen-lockfile`, then `pnpm run check` (typecheck, lint, mermaid lint, vitest, general-use gate tests, `cdk synth`) | every branch pipeline |
| `ingestion` | validate | `python:3.14` | `python -m unittest discover -s tests -t .` in `ingestion/` | every branch pipeline |
| `eval-harness` | validate | `python:3.14` | the same unittest command in `eval/` | every branch pipeline |
| `eval-gate` | validate | `python:3.14` | `score.py` must exit 1 on the below-bar fixture; if `EVAL_OBSERVATIONS` is set, `score.py` scores that file and fails below bar (D-83) | every branch pipeline |
| `documentation` | validate | `python:3.14` | `pip install -r requirements-docs.txt`, then `mkdocs build --clean --strict` | every branch pipeline |
| `frontend` | validate | `node:24` | in `frontend/`: install, `build`, `lint`, `typecheck`, `test` (build first: `dist/` is gitignored) | every branch pipeline |
| `backstage-plugin` | validate | `node:24` | in `frontend/`: install, `backstage:install`, `backstage:check` (own lockfiles, pack and portability check) | every branch pipeline |
| `deployment:review` | review | `node:24-bookworm` | installs AWS CLI v2 and pnpm, then `pnpm run deploy:review`; writes `deployment-review.json` | manual, gated (below) |
| `deployment:production` | deploy | `node:24-bookworm` | installs AWS CLI v2 and pnpm, then `pnpm run deploy:production` with the review artifact | manual, gated (below), needs `deployment:review` |

Shared snippets, used with `!reference`:

- `.pnpm-setup` installs the pnpm version named in `packageManager` in `package.json`, with the standalone installer. It does not use Corepack.
- `.awscli-v2-setup` installs AWS CLI v2 from the official zip (D-97). It then checks offline that the `bedrock` and `s3vectors` commands exist.

Image tags follow the pins: `.nvmrc` (24) for Node and `.python-version` (3.14) for Python. `tests/toolchain-pnpm.test.ts` and `tests/toolchain-version.test.ts` enforce this.
`tests/doc-drift.test.ts` requires `docs/RUNBOOK.md` to name every `validate` job.

## Gates on the production jobs

1. **`DEPLOYMENT_ENABLED`.** Both jobs exist only when `$DEPLOYMENT_ENABLED == "true"`. Otherwise the rule is `when: never`.
2. **Not on merge requests.** Both rules also require `$CI_PIPELINE_SOURCE != "merge_request_event"` (D-103).
3. **Manual approval.** Each job is `when: manual` with `allow_failure: false`. A person must click it, and the pipeline waits.
4. **Protected variable.** `DEPLOYMENT_ENABLED` must be a **protected** CI/CD variable, so only protected branches see it. This is a GitLab setting. The YAML cannot enforce it.
5. **Protected environment.** `deployment:production` uses `environment: production`. Protect that environment in GitLab.
6. **Review artifact.** `deploy-production.ts` accepts only the revision, config hash, account and stacks that `deployment:review` recorded. It also refuses outside GitLab CI.

Open (D-87): `deploy-production.ts` does not yet check `CI_COMMIT_REF_PROTECTED == "true"`. Gate 4 stands in for it.

## What the deployer must set

| Item | Where | Notes |
|------|-------|-------|
| `DEPLOYMENT_ENABLED=true` | Settings > CI/CD > Variables, **protected** | Without it, no production job exists. |
| AWS identity | Protected variables or a role the job can assume | The YAML defines no `id_tokens` block and no role variable. The deployer must supply a short-lived identity, for example OIDC with a role scoped to the target account. A block in the YAML needs a code change: stop and report. |
| `EVAL_OBSERVATIONS` | Variable (optional) | Path of an observations file from a live run. Unset: `eval-gate` checks only that the gate can fail. |
| `deployment/production.json` | In the repo | Must hold reviewed, non-placeholder facts. See `deployment/README.md`. |
| Runner | GitLab project | Docker executor with network access to `docker.io`, `get.pnpm.io`, `awscli.amazonaws.com` and the package registry. |

Also set the checked-in project URL placeholder aside: it is non-routable and must be replaced before anyone claims a CI run.

## Run the same checks locally

Run `./scripts/doctor.sh` first. Then, one command at a time:

```bash
pnpm install --frozen-lockfile
pnpm run check                                        # job: backend
(cd ingestion && python3 -m unittest discover -s tests -t .)   # job: ingestion
(cd eval && python3 -m unittest discover -s tests -t .)        # job: eval-harness
python3 -m pip install -r requirements-docs.txt
mkdocs build --strict                                 # job: documentation
```

The `eval-gate` job runs `python3 score.py` from `eval/` against `fixtures/golden.json`, `fixtures/bars.json` and `fixtures/observations-below-bar.json`, and expects exit 1.
For the frontend jobs: `cd frontend && pnpm install --frozen-lockfile && pnpm run build && pnpm run lint && pnpm run typecheck && pnpm run test`, then `pnpm run backstage:install && pnpm run backstage:check`.

Do not run `deploy:production` locally. Do not set `GITLAB_CI` yourself.

## What only a real run proves

- The `get.pnpm.io` installer works for the pinned pnpm on `node:24`, and `PNPM_HOME` stays on `PATH` across script lines.
- AWS CLI v2 installs on `node:24-bookworm` and the offline command check passes.
- `pnpm run check` and `cdk synth` pass on a clean runner, and the `frontend` build order holds.
- The protected variable, protected environment and manual approval behave as described.
- The AWS identity assumes the intended role and `deploy:review` sees the right account.
