# 92 — Rename the non-answer check, the evaluation names and the operations names

Status: ready-for-agent
Blocked by: 88
Plan row: none (owner decision D-215, 2026-11-30)
Spec: ../spec.md

## Problem
D-215 renames: answerability → Non-answer check; golden set → Evaluation set; Eval Harness → Evaluation;
bar → Pass mark; judge → Eval judge; smoke test → Quick check; edge → API entry; preflight → pre-deploy checks;
model residency → model Region check; doctor → toolchain check; sealed token → encrypted session id.
Blocked by 88, which changes the same eval files.

## Where
- Non-answer check: `BedrockAnswerability`, env `ANSWERABILITY_CHECK`, context `answerabilityModelArn`
  (`deployment/production.json`, `infra/deployment-config.ts`, `contracts/query-lambda-env.contract.json`, `DEPLOYER.md`).
  A context key rename needs the deployer's `production.json` to change in the same release.
- Evaluation: `eval/golden_set.json`, `eval/bars.json`, the company set from ticket 88, `eval/AGENTS.md`, `scripts/smoke.mjs`.
- Operations: `scripts/doctor.sh`, `--preflight` in `scripts/deploy-dev.sh`, `infra/model-residency.ts`,
  `edgeGate` in `src/adapters/serving/lambda-handler.ts`, "sealed" in `src/modules/serving/session-binding.ts`.

## Done when
- [ ] `grep -rniwE "answerability|golden[_ ]set|bars|smoke|preflight|residency|doctor|edgeGate|sealed"` over code, scripts and live docs finds only history notes.
- [ ] Green checkpoint passes; test counts recorded; a decision-log entry.

## Comments
