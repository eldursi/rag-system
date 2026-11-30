# tests/ - repo-level tests (vitest)

Rules: see the root AGENTS.md.

## What lives here
- `fitness/*.fitness.test.ts` - architecture rules. They change only with an ADR or a decision-log entry (rule 9).
- `*.test.ts` - repo guards: CDK synth checks, deploy scripts, documentation drift, toolchain, contracts.
- Unit tests do not live here: they sit next to their code in `../src/` (`../vitest.config.ts` includes both).
  The ingestion tests are in `../ingestion/tests/`; the frontend tests are in `../frontend/packages/*/test/`.

## Shared helpers (`support/`)
- `synth.ts` - `synthIngestion`, `synthRetrieval`, `synthStacks` build the target stacks; `queryLambda` and
  `queryLambdaEnv` find the 1 query Lambda (the function with `KNOWLEDGE_BASE_ID`); `policyStatements`,
  `asDeployedEnv`, `grantCovers`, `PRODUCTION_CONTEXT`. A new synth test uses these, not its own copy.
- `repo.ts` - `repoPath` and `walkFiles`, the 1 directory walk for tests that scan the repo.
- `live-docs.ts` - `LIVE_DOCS`, the Markdown files that describe the system now. Dated records (decision log,
  ADRs, plans, research notes, `../docs/archive/`) are excluded by path. A new doc check reads `LIVE_DOCS`.
- `spawn-timeout.ts` - `useSpawnTimeout()`, the 1 home for the timeout of tests that spawn a real process.
- `asl-simulator.ts` - `simulate` runs a synthesized Step Functions definition with mocked Task results;
  `definitions` reads it from a template. Its own tests: `asl-simulator.test.ts`. An unsupported ASL field
  throws: extend the simulator and its test.

## Entry points
- All: `pnpm run test` (part of `pnpm run check`). One file: `pnpm exec vitest run tests/<file>`.

## Where each rule is pinned
- Layering (rule 3): `fitness/no-aws-in-core`, `fitness/port-fake-coverage`.
- EU only (rule 1): `fitness/region`; model Region check: `model-region-check*.test.ts`, `model-config.test.ts`.
- Answer gate (rule 5): `fitness/guardrail-version`, `fitness/query-api-iam`.
- Query Lambda env (D-104): `fitness/env-contract`; hybrid search: `hybrid-retrieval-wiring`, `hybrid-search-index`.
- Wire contract: `fitness/query-response-contract` (backend half), `wire-contract-frontend`, `serving-route-contract`.
- Cost (rule 6): `fitness/cost-controls`, `budget-watcher`, `silent-limits` (stage throttle, concurrency).
- Access (rule 8): `fitness/query-api` (edge shape, modes list), `api-protection` (what each mode synthesizes).
- Stacks: `fitness/stack-ownership`, `fitness/wiring`, `stack-namespace`, `static-stacks`, `production-data-protection`.
- Sync machines, 1 home per fact: ExportAll paths and wiring in `fitness/sync-machines`; IngestAll paths in
  `ingest-all-construct`; the commit and release graph in `fitness/source-record`; timing numbers in
  `sync-timing`; deployed cadence and the schedule in `fitness/sync-cadence`; alarms in `fitness/sync-alarms`.
  Exporters: `ingestion-engine-synth`, `export-allowlist-synth`.
- Alarms: `fitness/alarm-names` pins the alarm logical ids and a runbook row per id (D-114, D-115);
  `fitness/observability` and `fitness/sync-alarms` check their properties.
- Deploy tooling: `deployment-config`, `deploy-production`, `deploy-script-cli`, `deploy-checks-cli`,
  `production-deploy-guard`, `block-non-dev-deploy-hook`, `quick-check-script`, `live-eval-script`, `company-eval-set`.
- Docs tied to code: `doc-drift` (sync hours, CI jobs), `deploy-guide`, `doc-unsafe-commands`, `bruno-collection`.
- Repo hygiene: `removed-features` (deleted features stay deleted), `no-committed-credentials`, `no-nul-bytes`,
  `one-home-constants`, `lambda-handler-targets`, `toolchain-pnpm`, `toolchain-version`, `toolchain-check-script`.

## Gotchas
- A new architecture rule goes in `fitness/` and its first line names the rule, ADR or D-entry it pins.
- Test behaviour or synthesized output. Read source text only where no runtime seam exists, and say so in the test.
- A live Markdown file is checked by the doc tests. Write `pnpm`, never the old package manager command (D-46).
