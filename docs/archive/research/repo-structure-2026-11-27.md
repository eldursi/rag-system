# Repo structure: what the sources say and what to change (2026-11-27)

> **Closed: D-181. The repo layout rule is 1 top-level folder per deployable unit or shared input.** This page is an archived record.

Owner question (2026-11-27): the repo has `src/`, but also many other top-level folders. Is that
structure right? This page is a dated record. It changes no code, config or other page.

**Method.** I read the official docs of each tool this repo uses or could adopt (AWS CDK, pnpm, the
Python Packaging User Guide, pytest, Python `unittest`, Vitest, Turborepo, Nx, MkDocs). I quote each
claim with its URL. Then I counted the real coupling with `git ls-files` and `git grep` on commit
`2d136e1`. File counts are tracked files. "Files touched" counts the files that name the folder path
outside the folder itself, plus the files that move.

## Recommendation (the owner decides)

The structure is sound. The sources support it. The gap is that nobody wrote down the rule behind it,
so the folders look random. Do these 3 things, in this order. Each is small.

1. **Record the layout rule as 1 decision-log entry** (proposed D-181). It replaces the stale wording of
   [D-05](../../decision-log.md#d-05). The rule: "1 top-level folder per deployable unit or per shared input.
   Runtime code and its CDK construct stay in 1 package. Cross-folder tests stay in `tests/`. Unit tests
   sit next to their code." 2 files: `docs/decision-log.md` and the why-index line in `AGENTS.md`.
2. **Complete the README "Repository layout" table.** It lists 12 of the 15 top-level folders. It
   omits `tests/`, `sample-confluence/` and `.scratch/`. It calls `src/` the "Application layer", but
   `src/` holds the query Lambda and the feedback-notify Lambda only. 1 file: `README.md`. No risk.
3. **Move nothing now.** Each candidate move below costs 30 to 160 file edits for a cosmetic gain. Reopen
   a move only when a trigger in the gap table occurs.

Optional, low value: merge `sample-corpus/` and `sample-confluence/` into 1 `samples/` folder
(about 85 files touched, low risk). I do not recommend it now, because the 2 folders already sort
side by side and 4 different consumers read them.

## What the primary sources say

### AWS CDK: 1 package per app, runtime code beside the infrastructure

- "Every application starts with a single package in a single repository." Use more packages only "for
  constructs that you use in more than one application"
  ([CDK best practices](https://docs.aws.amazon.com/cdk/v2/guide/best-practices.html#best-practices-code-package)).
  This repo has 1 CDK app (`cdk.json`: `"app": "pnpm exec tsx infra/app.ts"`) and no shared construct
  library. So 1 root package for CDK and the TypeScript Lambdas is the AWS default.
- "Infrastructure and runtime code live in the same package. [...] It's a best practice to do this.
  These two kinds of code don't need to live in separate repositories or even in separate packages"
  ([same page](https://docs.aws.amazon.com/cdk/v2/guide/best-practices.html#best-practices-code-all)).
  This supports `src/` and `infra/` in 1 root `package.json`, and the Python `ingestion/` folder as a
  Lambda asset that `infra/constructs/python-export-lambda.ts` copies.
- AWS advises against "putting multiple applications in the same repository", because it "increases the
  'blast radius' of changes during deployment" ([same page](https://docs.aws.amazon.com/cdk/v2/guide/best-practices.html#best-practices-code-package)).
  The frontend plugins are not CDK apps: Backstage installs them, so this warning does not apply to them.
- "Start simple and add complexity only when you need it" ([same page](https://docs.aws.amazon.com/cdk/v2/guide/best-practices.html#best-practices-code-kiss)).
- Folder names are a default, not a rule: "You can customize and organize your CDK projects to fit your
  needs" ([CDK projects](https://docs.aws.amazon.com/cdk/v2/guide/projects.html)). `cdk init` makes
  `bin/`, `lib/` and `test/`. This repo uses `infra/app.ts` and `infra/constructs/` instead. That is
  allowed; `cdk.json` names the entry file.

### pnpm: a workspace is any list of folders

- "A workspace must have a `pnpm-workspace.yaml` file in its root." `packages/*` is only an example
  value, and the docs name no required folders ([pnpm workspaces](https://pnpm.io/workspaces)).
- "The root package is always included" ([pnpm-workspace.yaml](https://pnpm.io/pnpm-workspace_yaml)).
- 1 shared lock file is the default (`sharedWorkspaceLockfile: true`), not a requirement
  ([pnpm workspaces](https://pnpm.io/workspaces)).
- The docs do not say whether a sub-folder can be its own pnpm root with its own lock file. This repo has
  5 such roots: the repo root, `frontend/`, the 2 Backstage plugins and `presentation/slidev/`. They work
  in CI today. Support for nesting is undocumented `[VERIFY]`; the risk is a pnpm upgrade that changes
  root detection.

### Turborepo and Nx: `apps/` and `packages/` are conventions of those tools

- Turborepo: "We recommend starting with splitting your packages into `apps/` for applications and
  services" and `packages/` for libraries. Only the workspace declaration and a `package.json` per
  package are required
  ([Turborepo, structuring a repository](https://turborepo.dev/docs/crafting-your-repository/structuring-a-repository)).
  The page covers JavaScript workspaces only. It says nothing about Python.
- Nx: "Nx works with any folder structure you choose." Its 2 layouts are "conventions [...] not
  requirements". It advises: "Group libraries by the application or business domain they serve, not by
  their technical type", and "Don't be too anxious about choosing the exact right structure from the
  beginning" ([Nx folder structure](https://nx.dev/docs/kb/folder-structure)).
- So `apps/` and `packages/` are a JavaScript-tool convention, not a general rule. This repo already uses
  it where it fits: `frontend/apps/` and `frontend/packages/`.

### Python: no layout is required for a Lambda asset

- The Python Packaging User Guide compares the src layout and the flat layout. It does not recommend
  either. The src layout "requires installation of the project to be able to run its code, and the flat
  layout does not"
  ([src layout vs flat layout](https://packaging.python.org/en/latest/discussions/src-layout-vs-flat-layout/)).
- `ingestion/` is not an installable package. CDK copies it as a Lambda asset, and the Lambda runtime
  imports from `/var/task`. A src layout would add an install step and change the asset path for no gain.
  The flat layout is the right choice here. `eval/` is the same: scripts, not a package.
- pytest: "it is strongly suggested to use a src layout", especially with the default `prepend` import
  mode ([pytest good practices](https://docs.pytest.org/en/stable/explanation/goodpractices.html)). This
  repo uses stdlib `unittest`, not pytest, so this advice does not apply directly.

### Google and GitHub

- I found no first-party Google page on folder layout inside a monorepo. Abseil and the Google monorepo
  papers describe culture and tooling, not folders.
- GitHub's Well-Architected page "Repository architecture strategy"
  (`learn.github.com/well-architected/.../repository-architecture-strategy`) did not render for my fetch
  tool. A search summary says it covers CODEOWNERS and CI, and prescribes no folder layout `[VERIFY]`.

### Where the sources disagree

- CDK `cdk init` makes a root `test/` folder. Vitest's default include
  (`**/*.{test,spec}.?(c|m)[jt]s?(x)`) finds tests anywhere ([Vitest include](https://vitest.dev/config/include)).
  Both are defaults. Neither source calls the other wrong.
- Turborepo recommends `apps/` and `packages/`; Nx says any structure works. Both are JavaScript tools.
  Neither speaks to a CDK app with Python Lambdas.
- No source asks for 1 folder per language. CDK asks for 1 package per app, and Nx asks to group by
  domain. This repo groups by deployable unit, which matches both.

## Colocated tests or a root `tests/` folder

What the sources say:

- pytest presents both. "Putting tests into an extra directory outside your actual application code might
  be useful" when you have many functional tests or want them apart from the code. "Inlining test
  directories into your application package is useful" when tests map to modules
  ([pytest good practices](https://docs.pytest.org/en/stable/explanation/goodpractices.html)).
- Python `unittest`: test files "must be modules or packages importable from the top-level directory of
  the project" ([unittest discovery](https://docs.python.org/3/library/unittest.html#test-discovery)).
  It lists advantages of a separate test module, for example "The test code can more easily be separated
  from shipped code".
- CDK testing guide: "Create a directory for your tests", `mkdir test`. Its 2 test kinds are fine-grained
  assertions and snapshot tests over the synthesized template
  ([Testing CDK applications](https://docs.aws.amazon.com/cdk/v2/guide/testing.html)).
- Vitest does not prefer either place ([Vitest include](https://vitest.dev/config/include)).

What fits each part of this repo (already the case; `tests/AGENTS.md` states it):

| Test kind | Where now | Count | Verdict |
|---|---|---|---|
| Unit tests of the query Lambda | Next to the code in `src/` | 32 files | Keep. They map 1 to 1 to modules. |
| CDK synth tests (fine-grained assertions) | `tests/` | 30 files import `../infra` | Keep. Matches the CDK guide's root test folder. Many build both stacks. |
| Fitness tests (architecture rules) | `tests/fitness/` | 18 files | Keep. They read across `src/`, `infra/`, `contracts/`, `frontend/` and `docs/`. No single owner folder exists. |
| Repo guards (docs drift, toolchain, scripts, Bruno) | `tests/` | 22 files import no code | Keep. They test the repo, not a module. |
| Python exporter tests | `ingestion/tests/` | 30 files | Keep. `unittest` discovery needs them importable from `ingestion/`. The asset copy drops them (`ASSET_EXCLUDE` has `tests`). |
| Eval harness tests | `eval/tests/` | 7 files | Keep. Same reason. |
| Frontend tests | `frontend/packages/*/test/` | per package | Keep. Each package owns its tests. |

## Where the other folders belong

- **`contracts/`** (4 files): keep at the top level. TypeScript, Python, the frontend and Bruno read it.
  59 files name it. A shared input between languages belongs above all of them.
- **`deployment/`** (3 files): keep. It is the deployer's only editable file (`DEPLOYER.md`).
  `.gitlab-ci.yml` names `deployment/production.json`. 46 files name the folder.
- **`scripts/`** (14 files, 4 languages): keep. They are repo tools. No source asks for 1 scripts folder
  per language.
- **`eval/`** (27 files): keep. It is its own Python test root with its own CI job (`cd eval`), and it runs
  against the deployed API, not inside a Lambda.
- **`bruno/`** (14 files): keep. A Bruno collection is a self-contained folder. `tests/bruno-collection.test.ts`
  and `scripts/try-it.sh` name it.
- **`sample-corpus/`** (22 files): keep. It is a CDK asset, not a test fixture. `infra/ingestion-stack.ts`
  seeds it into the dev Knowledge Base (`Source.asset(SAMPLE_CORPUS_DIR)`). The golden set, `smoke.mjs`
  and 2 slide components also read it.
- **`sample-confluence/`** (32 files): keep beside `sample-corpus/`. `scripts/gen_confluence_samples.py`
  writes it, and `ingestion/tests/test_confluence_samples.py` and `tests/golden-set-corpus.test.ts` check it.
- **`presentation/`** (42 files): keep, outside `docs/`. It is its own pnpm root (Slidev), with PDFs. Inside
  `docs/`, MkDocs would try to build `slides.md` and the Vue components, and `exclude_docs` would need
  new rules.
- **`docs/`** (139 files): keep. MkDocs builds `docs_dir: docs` by default
  ([MkDocs configuration](https://www.mkdocs.org/user-guide/configuration/)).
- **`.scratch/`** (30 files): keep. `AGENTS.md` names it as the issue tracker.
- **`frontend/`** (93 files): keep as its own pnpm root. The Backstage plugins need Material UI v4 peer ranges
  and an isolated install (`frontend/pnpm-workspace.yaml` says why). Merging it into the root workspace
  would mix Backstage pins with the CDK toolchain.

## Gap table

| Folder | Verdict | Target | Files touched | Risk |
|---|---|---|---|---|
| `README.md` layout table | Fix (text only) | Add `tests/`, `sample-confluence/`, `.scratch/`; describe `src/` as "the query Lambda and the feedback-notify Lambda" | 1 | None |
| D-05 "No monorepo migration" | Amend by a new entry | D-181: the layout rule above; note 5 pnpm roots exist today | 2 (`docs/decision-log.md`, `AGENTS.md`) | None |
| `src/` | Keep | (rename to `query/` considered) | About 160: 94 moves, 58 non-Markdown files and about 60 Markdown files name `src/` | High. The eslint layering rule, 7 of 18 fitness tests (for example `no-aws-in-core`, `adapters`), `tsconfig.json`, `vitest.config.ts`, the 2 Lambda `ENTRY` paths (`query-api-construct.ts`, `feedback-notify-construct.ts`) and many docs. Gain: a clearer name only. Reopen if a second TypeScript Lambda service with its own core appears. |
| `infra/` | Keep | none | 0 | none. `infra/lambdas/` and `infra/ui/` are small runtime code next to their constructs, as CDK advises. |
| `tests/` (60 root + 18 fitness + 2 support) | Keep | (move 30 synth tests into `infra/test/` considered) | About 35: 30 moves, plus `vitest.config.ts`, `tsconfig.json`, `tests/AGENTS.md`, `infra/AGENTS.md`, `AGENTS.md` | Medium. Relative imports in 30 files change, and the "ingestion tests to extend" list in `AGENTS.md` changes. Gain: small; the CDK guide itself uses a root `test/`. |
| `ingestion/` | Keep (flat layout) | none | 0 | none. A src layout would change the CDK asset path and the `cd ingestion` CI job. |
| `eval/` | Keep | none | 0 | none |
| `contracts/` | Keep | none | 0 | none |
| `deployment/` | Keep | none | 0 | none. CI and `DEPLOYER.md` name it. |
| `scripts/` | Keep | none | 0 | none |
| `bruno/` | Keep | none | 0 | none |
| `sample-corpus/` + `sample-confluence/` | Keep (merge optional) | `samples/corpus/`, `samples/confluence/` | About 85: 54 moves, about 31 files name the paths (12 non-Markdown: `infra/ingestion-stack.ts`, `scripts/smoke.mjs`, `scripts/gen-seed-sidecars.mjs`, `scripts/gen_confluence_samples.py`, `eval/draft_golden_set.py`, `eval/golden_set.json`, 2 slide components, 3 tests, `sample-confluence/pages.json`) | Low. CDK hashes asset content, so the dev seed should not redeploy `[VERIFY]` with `cdk diff`. Gain: 1 fewer top-level folder. |
| `presentation/` | Keep | none | 0 | none |
| `frontend/` | Keep | none | 0 | none |
| `docs/`, `.scratch/` | Keep | none | 0 | none |

Unrelated small finding (not fixed): `cdk.json` `watch.exclude` lists `spikes`, a folder that does not exist.

## My own view on D-05

D-05 (2026-07-28) says "rag-system stays a single-package repo". The backend is still 1 package, and that
matches the CDK advice above. But the repo now has 5 pnpm roots and 2 Python roots. So D-05's wording is
out of date, not its intent. "Why not a monorepo tool (Nx, Turborepo)?" Both target JavaScript task graphs.
Our checks are 4 commands plus 2 frontend lines; a task runner would add a dependency and config to save
little. Rule 11 ("libraries earn their place") points the same way.

## Open questions for the owner

1. Do you accept the layout rule as D-181, with D-05 marked as amended?
2. Is the `src/` name a real problem for readers, or does a clear README row fix it? I recommend the README row.
3. Do you want the optional `samples/` merge, or leave the 2 sample folders as they are? I recommend leave.
