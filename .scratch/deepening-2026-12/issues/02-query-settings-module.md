# 02 — 1 query-settings module ends the prop drilling

Status: ready-for-agent
Blocked by: 01
Spec: ../spec.md (Rules, Verification)

## What to build
- Replace `contracts/query-lambda-env.contract.json` with `contracts/query-settings.ts`, a pure TypeScript module with no AWS imports. It has 1 row per setting: env name, context key, presence, type (`int`, `unit`, `csv`, `on-off`, `bool`, `arn`, `string`), range and default. It exports 3 functions:
  - `parseQueryContext(node)`: CDK context to a typed `QuerySettings`
  - `toQueryLambdaEnv(settings, resources)`: typed settings to the env map
  - `readQuerySettings(env)`: the env map to typed settings, used at cold start
- `retrieval-stack.ts` parses once and passes `settings` plus resource ARNs to `QueryApiConstruct`. The roughly 15 separate setting props go away (`query-api-construct.ts:103-151`, `279-307`).
- `compose.ts` `readConfig` uses `readQuerySettings`. This fixes the max-tokens drift: the Lambda then enforces 64-4096, the same as synth.
- `TRUSTED_ORIGINS` moves into the settings, and `entry.ts` stops reading `process.env`.
- `deployment-config.ts` `CONTEXT_KEYS` reuses the parsers from the settings rows for the query keys, so each key has 1 parser.
- Remove the duplicated parsers from `infra/config.ts`: `parseGenerationTemperature`, `parseGenerationMaxTokens`, `parseIndexWarnAfterHours` and the default that is applied twice.
- Update every doc that names the JSON contract (D-104, `AGENTS.md`, `src/AGENTS.md`, `infra/AGENTS.md`).
- **Tests:**
  - New `contracts/query-settings.test.ts`: for every row, context to env to settings gives the same value; each out-of-range value throws at both synth and cold start with 1 message.
  - New: no `process.env` read in `src/` outside `readQuerySettings` and the AWS client config.
  - `env-contract.architecture.test.ts` passes unchanged.

## Done when
- The new tests above fail first for the intended reason, then pass.
- The 4 green-checkpoint commands exit 0; counts only rise, except tests replaced at the new interface.
- Infra tickets: the template-equality diff (spec Verification 3) shows no resource or logical-ID change beyond the ones named here.
- A `docs/decision-log.md` entry records the change.

## Comments
