# Languages and dependencies

**Languages here, packages there.** Every package, with its range, resolved version, purpose and risk
notes, is listed once: in [Dependencies](dependencies.md) (D-173).

This page says which languages the repository uses, why, and which rule decides each dependency.

- Facts were first checked at commit `03bb0f5` on 2026-11-18.
- Later changes (to 2026-11-26) are included. Their rows carry no separate stamp.
- For the path a question takes through the code, read the [code tour](code-tour.md).

## 2 languages

| Language | Where | Runtime |
|---|---|---|
| TypeScript | The query Lambda (`src/`), the CDK stacks (`infra/`), the scripts (`scripts/`), the chat UIs and the 2 Backstage plugins (`frontend/`) | Node.js 24 (`engines` in `package.json`; `Runtime.NODEJS_24_X` in `infra/constructs/query-api-construct.ts`) |
| Python | The 2 exporter Lambdas that copy GitLab and Confluence pages into S3 (`ingestion/`), and the offline evaluation suite (`eval/`) | Python 3.14 (`.python-version`; `Runtime.PYTHON_3_14` in `infra/constructs/python-export-lambda.ts`) |

### Why these 2 languages

| Language | Reason | Evidence |
|---|---|---|
| TypeScript | **Typed contracts.** The API reply, the errors and the ports are TypeScript types. An error is a value of a closed union (AGENTS.md rule 4). So the compiler finds every place that must handle a new error kind. | `src/core/errors/errors.ts`; `statusForError` ends with `assertNever` (`src/modules/serving/handler.ts`) |
| TypeScript | **1 env contract.** The infrastructure and the Lambda share 1 language, so both read 1 file. CDK writes the variables; the Lambda reads them (D-104). | `contracts/query-lambda-env.contract.json`; `queryLambdaEnvironment`; `readConfig` |
| TypeScript | **Layering is enforced.** A lint rule blocks AWS SDK imports in `src/core` and `src/modules`. A fitness test blocks the modules from importing adapters (AGENTS.md rule 3). Both checks need the code and the rule in 1 language. | `no-restricted-imports` in `eslint.config.mjs`; `tests/fitness/no-aws-in-core.fitness.test.ts` |
| TypeScript | **CDK is TypeScript first.** Other languages reach CDK through a translation layer (jsii). The CDK tests synthesize the stacks in the same run as the Lambda tests. | `tests/fitness/` |
| TypeScript | **Backstage plugins are TypeScript.** Backstage is a TypeScript and React platform, so its plugins must be too. | `frontend/packages/backstage-plugin-rag*` |
| Python | **No packaging step.** The exporters only read web APIs and write to S3 and DynamoDB. They need only the standard library (`urllib` for HTTP) and `boto3`, which the Lambda runtime includes. The source is zipped as it is, with no pip and no Docker. | `Code.fromAsset` in `infra/constructs/python-export-lambda.ts`; `ingestion/requirements.txt` (quote below) |
| Python | **Only standard imports.** A scan of every `import` in `ingestion/` on 2026-11-18 found only standard-library modules, the repo's own packages and `boto3`. `boto3` is imported lazily, so the unit tests run without it. | `ingestion/common/handler.py` |

`ingestion/requirements.txt` says:

> The Lambda itself needs NO third-party packages: it uses the Python stdlib (urllib) for GitLab
> and the Lambda runtime's bundled boto3 for AWS. So the deploy asset ships with no bundling step
> (no Docker)

### The cost of 2 languages

| Cost | What handles it |
|---|---|
| 2 toolchains: Node.js with pnpm, and Python | `./scripts/doctor.sh` checks both and prints the fix for each failure. It reads `.nvmrc`, `packageManager` in `package.json`, `.python-version` and `requirements-docs.txt`. |
| 2 test runners: vitest for TypeScript, `unittest` for Python | The green checkpoint in `AGENTS.md` runs both, 1 at a time. |
| 1 contract crosses the language line: the source record | The Python engine writes it; the TypeScript freshness gate reads it. `contracts/source-record.contract.json` pins it for both sides (D-70). |

## Dependencies

The rule for every dependency is AGENTS.md rule 11 (ADR-0014):

- A library or framework earns its place when it removes more code than it adds.
- No framework is banned by name (D-151).
- A new dependency needs the owner's approval.

### Where each dependency is listed

| Dependency group | Section of [Dependencies](dependencies.md) |
|---|---|
| Runtime packages of the backend and CDK (`package.json`, `dependencies`): 6 AWS SDK v3 packages | "Backend / infra — runtime dependencies" |
| Development packages of the backend and CDK (`devDependencies`) | "Backend / infra — dev dependencies" |
| Frontend workspace and the 2 Backstage plugins | "Frontend workspace (`frontend/`)" and the plugin sections after it |
| Python: the docs toolchain and the ingestion Lambdas | "Python — docs toolchain" and "Python — ingestion Lambdas" |

AGENTS.md rule 3 keeps every `@aws-sdk` import in `src/adapters/**` and `infra/**`. `mkdocs build --strict`
is the only check of documentation links (`requirements-docs.txt`).
