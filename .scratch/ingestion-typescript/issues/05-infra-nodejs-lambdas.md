# 05 — Infra: run the 6 ingestion Lambdas on Node.js

Status: ready-for-agent
Blocked by: 03, 04
Spec: ../spec.md (sections 2, 4, 5 R1 R6 R11, 7 level 3)

## What to build
Replace the Python Lambdas with `NodejsFunction` (Node.js 24, SDK bundled with
`externalModules: []`, `keepNames: true`) in `infra/constructs/python-import-lambda.ts` (rename it,
for example `import-lambda.ts`), `cleanup-source-construct.ts` and `index-source-construct.ts`.
Write the allowlist JSON into the bundle with `commandHooks.afterBundling`. Keep IAM, env,
timeouts, memory, reserved concurrency, log groups and alarms. Put the named transient error of
ticket 03 in `CONTROL_RETRY` in place of `ClientError` (R1).

Update the tests that pin Python: `ingestion-engine-synth`, `export-allowlist-synth`,
`cleanup-lambda`, `index-source-construct`, `import-step-time`, `lambda-handler-targets`,
`one-home-constants`, `sync-timing`, `import-batch-steps`, and the architecture tests
`runtime-upgrade`, `wiring`, `sync-alarms`, `sync-machines`, `sync-cadence`, `stack-ownership`
(ADR-0025 allows it).

## Done when
- [ ] `cdk diff` against the current templates is recorded in Comments. It shows only runtime,
      handler, code, bundling, logical ids from the rename and the `CONTROL_RETRY` list. Any other
      change has a reason.
- [ ] No synth test reads a `.py` file. `TIME_MARGIN_MS` and `CHECKPOINT_EVERY` come from the
      TypeScript module.
- [ ] The allowlist file is in the bundle; a missing or empty list fails at cold start.
- [ ] Green checkpoint, all 4, with test counts.

## Test seam
CDK synth and assertions.

## Comments
