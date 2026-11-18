# Languages and dependencies

This page says which languages the repository uses, why, and what each dependency is for. Facts
were checked against the repository at commit `03bb0f5` on 2026-11-18. For the path a question takes
through the code, read the [code tour](code-tour.md).

## 2 languages

| Language | Where | Runtime |
|---|---|---|
| TypeScript | The query Lambda (`src/`), the CDK stacks (`infra/`), the scripts (`scripts/`), the chat UIs and the 2 Backstage plugins (`frontend/`) | Node.js 24 (`engines` in `package.json`; `Runtime.NODEJS_24_X` in `infra/constructs/query-api-construct.ts`) |
| Python | The 2 exporter Lambdas that copy GitLab and Confluence pages into S3 (`ingestion/`), and the offline evaluation suite (`eval/`) | Python 3.14 (`.python-version`; `Runtime.PYTHON_3_14` in `infra/constructs/python-export-lambda.ts`) |

### Why TypeScript for the query path, the stacks and the plugins

- **Typed contracts.** The API reply, the errors and the ports are TypeScript types. An error is a
  value of a closed union (`src/core/errors/errors.ts`, AGENTS.md rule 4), so the compiler finds
  every place that must handle a new error kind (`statusForError` in `src/modules/serving/handler.ts`
  ends with `assertNever`).
- **The env contract.** The infrastructure and the Lambda are in the same language, so both read 1
  file, `contracts/query-lambda-env.contract.json`. CDK writes the variables through
  `queryLambdaEnvironment`, and the Lambda reads them through `readConfig` (D-104).
- **Layering is enforced.** The lint rule `no-restricted-imports` in `eslint.config.mjs` blocks AWS
  SDK imports in `src/core` and `src/modules`. `tests/fitness/no-aws-in-core.fitness.test.ts` blocks
  the modules from importing adapters (AGENTS.md rule 3). Both checks need the code and the rule in
  1 language.
- **CDK is TypeScript first.** AWS CDK is written in TypeScript. Other languages reach it through a
  translation layer (jsii). The CDK tests (`tests/fitness/`) synthesize the stacks in the same test
  run as the Lambda tests.
- **Backstage plugins are TypeScript.** Backstage is a TypeScript and React platform, so its plugins
  must be too.

### Why Python for the 2 exporters

- **No packaging step.** The exporters only read web APIs and write to S3 and DynamoDB. They need
  the Python standard library (`urllib` for HTTP) plus `boto3`, which the Lambda runtime already
  includes. `infra/constructs/python-export-lambda.ts` zips the source as it is
  (`Code.fromAsset`), with no pip and no Docker. `ingestion/requirements.txt` says so:

  > The Lambda itself needs NO third-party packages: it uses the Python stdlib (urllib) for GitLab
  > and the Lambda runtime's bundled boto3 for AWS. So the deploy asset ships with no bundling step
  > (no Docker)

- **History.** The exporters began as the Python spike of the measured comparison (ADR-0014 lists
  `boto3` "for the spike of the measured comparison (Python)"). The spike folder is gone; the
  language stayed because the reason above still holds.
- **Imports.** A scan of every `import` in `ingestion/` on 2026-11-18 found only standard-library
  modules, the repo's own packages and `boto3`. `boto3` is imported lazily in
  `ingestion/common/handler.py`, so the unit tests run without it.

### The cost of 2 languages

- 2 toolchains to install: Node.js with pnpm, and Python. `./scripts/doctor.sh` checks both (it
  reads `.nvmrc`, `packageManager` in `package.json`, `.python-version` and `requirements-docs.txt`)
  and prints the fix for each failure.
- 2 test runners: vitest for TypeScript, `unittest` for Python. The green checkpoint in `AGENTS.md`
  runs both, one at a time.
- 1 contract crosses the language line: the source record that the Python engine writes and the
  TypeScript freshness gate reads. `contracts/source-record.contract.json` pins it for both sides (D-70).

## Dependencies

The rule for every dependency is AGENTS.md rule 11: no new frameworks; use a library only when it
removes more code than it adds; no `langchain` (ADR-0014). A new dependency needs the owner's
approval.

### Runtime dependencies (`package.json`, `dependencies`)

| Package | Range | What it is for | Where it is imported |
|---|---|---|---|
| `@aws-sdk/client-bedrock-agent-runtime` | `^3.1170.0` | `RetrieveAndGenerate` and `Retrieve` on the Knowledge Base; Rerank | `src/adapters/bedrock/` (`client.ts`, `s3-vectors-retrieval.ts`, `converse-generation.ts`, `knowledge-base-retrieval.ts`, `bedrock-retrieval.ts`) |
| `@aws-sdk/client-bedrock-runtime` | `^3.1170.0` | `Converse` and `ApplyGuardrail` (the grounding check and the answerability judge) | `src/adapters/bedrock/` (`client.ts`, `guardrails-grounding.ts`, `bedrock-answerability.ts`, `converse-generation.ts`) |
| `@aws-sdk/client-cloudwatch-logs` | `^3.1170.0` | Writing the audit record; reading it back in the evaluation runner | `src/adapters/cloudwatch/`; `infra/lambdas/eval-runner/index.ts`; `eval/run_live_eval.mjs` |
| `@aws-sdk/client-dynamodb` | `^3.1170.0` | The low-level DynamoDB client under the document client | `src/adapters/dynamo/client.ts`; `infra/lambdas/circuit-breaker/index.ts` |
| `@aws-sdk/lib-dynamodb` | `^3.1170.0` | The cost guard, freshness gate, exact lookup and feedback tables | `src/adapters/dynamo/`; `infra/lambdas/circuit-breaker/index.ts`; `scripts/freshness-control.ts` |
| `@aws-sdk/client-bedrock-agent` | `^3.1170.0` | **Unused since D-109.** It served the deleted Managed KB custom resource. No file imports it (`grep` on 2026-11-18). Ticket 61 decides its removal, because removing a dependency needs the owner. | none |

AGENTS.md rule 3 keeps every `@aws-sdk` import in `src/adapters/**` and `infra/**`.

### Development dependencies (`package.json`, `devDependencies`)

- `typescript` `^6.0.3`: the compiler (`pnpm run typecheck`). Version 6, not 7, because `typescript-eslint` does not support 7 yet (D-66).
- `typescript-eslint` `^8.73.0` and `eslint` `^10.15.0`: the lint, including the layering rule.
- `vitest` `^5.1.1`: the test runner for `src/`, `infra/` and `tests/`.
- `aws-cdk` `^2.1148.1`: the CDK command line (`cdk synth`, `cdk diff`, `cdk deploy`).
- `aws-cdk-lib` `^2.277.0` and `constructs` `^10.8.1`: the CDK library the stacks are written with.
- `esbuild` `^0.28.2`: bundles each Node.js Lambda (`NodejsFunction`) at synth time.
- `tsx` `^4.23.15`: runs TypeScript scripts directly (`deploy:production`, `freshness:control`, `cdk.json`).
- `@types/node` `^24.19.2`: Node.js types, pinned to the Lambda runtime's major version.

### Frontend (`frontend/`, its own pnpm workspace)

| Package | Version | What it is for |
|---|---|---|
| `react`, `react-dom` | `^18.3.1` | The chat UI (`@rag/chat-ui`) and the local harness (`frontend/apps/standalone`). `@rag/chat-core` needs only React as a peer. |
| `react-markdown` | `^10.1.0` (plugin: `10.1.0`) | Renders the answer text. |
| `@material-ui/core`, `@material-ui/icons`, `@material-ui/lab` | `^4.12.4`, `^4.11.3`, `4.0.0-alpha.61` | MUI v4, the component set the Backstage frontend plugin `@internal/plugin-rag` must match. |
| `@backstage/core-components`, `@backstage/core-plugin-api` | `^0.18.12`, `^1.12.8` | The frontend plugin `@internal/plugin-rag` (the chat widget and page). |
| `@backstage/backend-plugin-api`, `express` | `1.11.0`, `4.22.3` | The backend plugin `@internal/plugin-rag-backend` (the proxy route behind Backstage sign-in). |
| `vite`, `@vitejs/plugin-react` | `^8.1.5`, `^6.0.4` | Builds the local harness. |
| `vitest`, `@testing-library/*`, `jsdom` | `^2.1.9` and others | Frontend tests. |
| `eslint`, `typescript` | `^9.39.5`, `^5.5.4` | Lint and typecheck. They are older majors than the repo root: the frontend is a separate workspace with its own lock file. |

The 2 Backstage plugins are their own pnpm roots with their own lock files. Run
`pnpm run backstage:install` once before `pnpm run backstage:check`.

### Python

- **Tests:** the standard library `unittest` only, with in-memory fakes. No extra test packages and
  no AWS calls (`ingestion/requirements.txt`).
- **`boto3==1.44.5`** in `ingestion/requirements.txt`: only for local runs, so a developer's machine
  matches the Lambda runtime. The deployed Lambda uses the runtime's own `boto3`.

### Documentation

`requirements-docs.txt` pins the docs site packages: `mkdocs==1.6.1`, `mkdocs-material==9.7.7` (the
theme) and `pymdown-extensions==10.21.3` (Markdown extensions). `mkdocs build --strict` is the only
check of documentation links. Install them with `python3 -m pip install -r requirements-docs.txt`.
