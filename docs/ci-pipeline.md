# GitLab CI pipeline

> **Start page for the company account: `DEPLOYER.md` (repo root).** This page is the reference for each CI job, the gates and the CI variables. The deploy steps are in `DEPLOYER.md` section 4.

This page describes the GitLab CI pipeline. CI (continuous integration) is a set of automatic checks
that run on every change. The pipeline is defined in `.gitlab-ci.yml` at the repo root. It has
**not run yet**. The repo remote is GitHub. The company GitLab project is named by the owner (`DEPLOYER.md`, owner answer 9). This
page states what the file defines. Only a real run can prove that the pipeline works.

## Job graph

The pipeline has 3 stages: `validate`, `review` and `deploy`. They run in this order. The `validate`
jobs need no AWS credentials, and they run at the same time.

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

The file also holds 2 shared snippets. Jobs reuse them with `!reference`:

- `.pnpm-setup` activates pnpm, the package manager that installs the project's dependencies, with Corepack
  (the tool that ships with Node 24 and downloads the pinned package manager). `packageManager` in
  `package.json` names the exact version and its sha512 hash. Corepack refuses a download that does not match
  the hash. No downloaded script runs in a shell (D-168).
- `.awscli-v2-setup` installs AWS CLI v2 (the AWS command-line tool) from the official zip (D-97). It then
  checks, without network access, that the `bedrock` and `s3vectors` commands exist.

The image tags follow the version pins. `.nvmrc` (24) pins Node, and `.python-version` (3.14) pins
Python. `tests/toolchain-pnpm.test.ts` and `tests/toolchain-version.test.ts` enforce this.
`tests/doc-drift.test.ts` requires `docs/RUNBOOK.md` to name every `validate` job.

## Gates on the production jobs

A gate is a rule that must pass before a job can run. These 6 gates protect the 2 production jobs.

1. **`DEPLOYMENT_ENABLED`.** Both jobs exist only when `$DEPLOYMENT_ENABLED == "true"`. Otherwise the rule is `when: never`.
2. **Not on merge requests.** A merge request is a proposed change that waits for review. Both rules
   also require `$CI_PIPELINE_SOURCE != "merge_request_event"` (D-103).
3. **Manual approval.** Each job is `when: manual` with `allow_failure: false`. A person must click it, and the pipeline waits.
4. **Protected variable.** `DEPLOYMENT_ENABLED` must be a **protected** CI/CD variable, so only protected branches see it. This is a GitLab setting. The YAML cannot enforce it.
5. **Protected environment.** `deployment:production` uses `environment: production`. Protect that environment in GitLab.
6. **Review artifact.** The review job saves its result in a file called the review artifact.
   `deploy-production.ts` accepts only the revision, configuration hash, account and stacks that
   `deployment:review` recorded. It also refuses to run outside GitLab CI. The artifact holds a SHA-256
   hash of the synthesized CloudFormation templates (the `*.template.json` files that `cdk synth` writes).
   The deploy job synthesizes again and stops with "the synthesized templates differ from the reviewed
   templates" if the hash differs. Then run the review job again (D-168).

Open item (D-87): `deploy-production.ts` does not yet check `CI_COMMIT_REF_PROTECTED == "true"`. For now, gate 4 does this job.

## What the deployer must set

| Item | Where | Notes |
|------|-------|-------|
| `DEPLOYMENT_ENABLED=true` | Settings > CI/CD > Variables, **protected** | Without it, no production job exists. |
| AWS identity | Protected variables or a role the job can assume | The YAML defines no `id_tokens` block and no role variable. The deployer must supply a short-lived identity: protected CI/CD variables, or a role the runner already has. OIDC needs an `id_tokens` block in the YAML, which is a code change: stop and report. The rights it needs are listed in `DEPLOYER.md`, section 2, item 7. |
| `EVAL_OBSERVATIONS` | Variable (optional) | Path of an observations file from a live run. Unset: `eval-gate` checks only that the gate can fail. |
| `deployment/production.json` | In the repo | Must hold reviewed, non-placeholder facts. See `deployment/README.md`. |
| Runner | GitLab project | Docker executor with network access to `docker.io`, `registry.npmjs.org`, `awscli.amazonaws.com` and the package registry. |

The project URL in the `.gitlab-ci.yml` header is a comment. It does not route anywhere, and GitLab ignores it. The deployer does not edit it. A CI run is proven by a pipeline in the real project, not by that comment.

## Run the same checks locally

First run `./scripts/doctor.sh`. Then run the commands below. Run them one at a time:

```bash
pnpm install --frozen-lockfile
pnpm run check                                        # job: backend
(cd ingestion && python3 -m unittest discover -s tests -t .)   # job: ingestion
(cd eval && python3 -m unittest discover -s tests -t .)        # job: eval-harness
python3 -m pip install -r requirements-docs.txt
mkdocs build --strict                                 # job: documentation
```

The `eval-gate` job runs `python3 score.py` from `eval/` against `fixtures/golden.json`, `fixtures/bars.json` and `fixtures/observations-below-bar.json`. It expects exit code 1.
For the frontend jobs, run `cd frontend && pnpm install --frozen-lockfile && pnpm run build && pnpm run lint && pnpm run typecheck && pnpm run test`. Then, in `frontend/`, run `pnpm run backstage:install && pnpm run backstage:check`.

Do not run `deploy:production` locally. Do not set `GITLAB_CI` yourself.

## What only a real run proves

A local check cannot prove these points. Each one needs a real pipeline run.

- `corepack enable` works on `node:24` and `node:24-bookworm`, and Corepack downloads the pinned pnpm and accepts its hash.
- AWS CLI v2 installs on `node:24-bookworm` and the offline command check passes.
- `pnpm run check` and `cdk synth` pass on a clean runner, and the `frontend` build order holds.
- The protected variable, protected environment and manual approval behave as described.
- The AWS identity assumes the intended role and `deploy:review` sees the right account.
