# tests/ - repo-level tests (vitest)

Rules: see the root AGENTS.md.

## What lives here
- `fitness/*.fitness.test.ts` - architecture rules. They change only with an ADR or a decision-log entry (rule 9).
- `*.test.ts` - repo guards: CDK synth checks, deploy scripts, documentation drift, toolchain, contracts.
- `support/live-docs.ts` - `LIVE_DOCS`, the set of Markdown files that describe the system now.
  Dated records (decision log, ADRs, plans, research notes, `../docs/archive/plans/`) are excluded by path in `HISTORICAL`.
- `support/asl-simulator.ts` - `simulate` runs a synthesized Step Functions definition with mocked Task
  results (Choice, Retry, Catch, inline Map, Parallel); `definitions` reads it from a template (D-98, D-130).
  Its own tests: `asl-simulator.test.ts`. An unsupported ASL field throws: extend the simulator and its test.
- Unit tests do not live here: they sit next to their code in `../src/` (`../vitest.config.ts` includes both).
  The ingestion tests are in `../ingestion/tests/`; the frontend tests are in `../frontend/packages/*/test/`.

## Entry points
- All: `pnpm run test` (part of `pnpm run check`). One file: `pnpm exec vitest run tests/<file>`.

## Seams
- `support/live-docs.ts` is shared by `doc-drift.test.ts` (documents state the numbers the code defines)
  and `doc-unsafe-commands.test.ts` (documents give no dangerous command). A new doc check reads `LIVE_DOCS`.

## Tests that pin the rules
- Layering (rule 3): `fitness/no-aws-in-core`, `fitness/adapters`, `port-fake-coverage.test.ts`.
- EU only (rule 1): `fitness/region`; model residency: `model-residency.test.ts`.
- Answer gate (rule 5): `fitness/guardrail-version` (also the `guardrailTier` versions, D-99, and the output PII list without NAME
  plus its version-description fingerprint, D-118; the per-filter strengths and a fingerprint over PII list and filters, D-125; D-155 removed the denied topics again).
- Query Lambda env (D-104): `fitness/env-contract` - the synthesised env equals `../contracts/query-lambda-env.contract.json`;
  it also pins the Converse + hybrid default (D-180). Hybrid wiring and grants: `hybrid-retrieval-wiring.test.ts`; the full-text
  index setting: `hybrid-search-index.test.ts`; the D-169 2-deploy migration: `query-api-transport-migration.test.ts`.
- Cost (rule 6): `fitness/cost-controls`; `silent-limits.test.ts` (stage throttle and its `THROTTLED` body, D-139, D-141). Access (rule 8): `fitness/query-api`, `fitness/query-api-iam`,
  `api-protection.test.ts` (modes `none` and `secret-header`, ADR-0020).
- Ingestion: `fitness/sync-alarms`, `fitness/sync-cadence`, `fitness/sync-machines` (ExportAll, its schedule and wiring),
  `fitness/source-record`, `ingest-all-construct.test.ts`, `ingestion-engine-synth.test.ts`;
  `export-allowlist-synth.test.ts` (the allowlists ship as bundled files, not env vars, D-121; the staged temp
  folder is removed, D-123).
- Alarms: `fitness/alarm-names` pins the 31 alarm logical ids across both stacks, and each id has a row in the runbook alarm table (D-114, D-115, D-133).
- Toolchain: `toolchain-pnpm.test.ts`, `toolchain-version.test.ts`, `doctor-script.test.ts`.
- Deployer docs: `deploy-guide.test.ts`, `doc-drift.test.ts`, `doc-unsafe-commands.test.ts`; the Bruno
  collection under `../bruno/`: `bruno-collection.test.ts`.

## Gotchas
- A new architecture rule goes in `fitness/` and its first line names the rule, ADR or D-entry it pins.
- `fitness/wiring` builds the 2 target stacks. It pins the corpus-to-KB wiring, the native KB (no custom
  resource) and the monthly budget → SNS → breaker path (D-84, D-109).
- A live Markdown file is checked by the doc tests. Write `pnpm`, never the old package manager command (D-46).
