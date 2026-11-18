# 03 — Generation temperature and max output tokens

Status: ready-for-agent
Blocked by: none
Plan row: R3
Spec: ../spec.md

## What to build
The S3 Vectors retrieval adapter sends an inference configuration on `RetrieveAndGenerate`: temperature from context `generationTemperature` (allowed 0–1 inclusive so models stay configurable; default 0.2; recommended 0–0.2 for grounded answers) and max output tokens from `generationMaxTokens` (integer 64–4096, default 800). Temperature is sent without top_p. Use a dedicated parser: the existing `parseOptionalUnitInterval` rejects 0 on purpose.

## Done when
- [ ] The adapter test asserts both values in the outgoing request.
- [ ] Both are CDK context toggles written to the query Lambda; env-contract fitness passes.
- [ ] Out-of-range values fail at synth with a clear message; 0 is accepted.
- [ ] Green checkpoint: `pnpm run check` (`npm run check` until ticket 00c is done), both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Query behaviour (adapter request assertion, like `retrieval-parameters.contract.test.ts`) + env-contract fitness.

## Notes
Claude's documented default temperature is 1; whether `RetrieveAndGenerate` applies its own default is unverified.

## Comments
