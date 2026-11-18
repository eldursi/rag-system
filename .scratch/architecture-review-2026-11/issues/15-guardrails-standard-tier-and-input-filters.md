# 15 — Guardrails: Standard grounding tier and input filters

Status: ready-for-agent
Blocked by: 12, 13, 45
Plan row: R15
Spec: ../spec.md

## What to build
Move contextual grounding to the Standard tier, set the grounding threshold from evaluation data, add the relevance threshold if evaluation shows it helps, add a separate non-grounding guardrail attached in-call to RetrieveAndGenerate, which AWS applies to "the input and the generated response" (https://docs.aws.amazon.com/bedrock/latest/userguide/kb-test-retrieve-generate.html): prompt-attack and content filters on the question and PII masking on the answer; the grounding guardrail stays in the Answer policy, so each answer gets one grounding check. The Standard tier needs a cross-Region guardrail profile: use the EU one and add it to the EU destination check (ticket 01). Grounding limits in eu-west-1 are query 1,000, source 50,000 (50 text units, service quota, not adjustable; the 100,000 on the prose page applies to us-east-1 and us-west-2) and response 5,000 characters. The ApplyGuardrail call already clamps all 3 inputs and has a test (`src/adapters/bedrock/guardrails-grounding.ts:77-78, 116-118`); the new rule covers only the in-call input-filter guardrail. Amend ADR-0008.

## Done when
- [ ] `guardrail-version.fitness` covers the tier, the EU guardrail profile and the new filters.
- [ ] About 20 prompt-injection cases in the golden set pass.
- [ ] A Query over 1,000 characters is handled by a tested rule in the in-call guardrail path (the ApplyGuardrail path is already covered).
- [ ] ADR-0008 amended with the calibrated thresholds.
- [ ] Green checkpoint: `pnpm run check` (`npm run check` until ticket 00c is done), both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Infrastructure (guardrail fitness) + quality (eval).

## Notes
Source: https://docs.aws.amazon.com/bedrock/latest/userguide/guardrails-contextual-grounding-check.html

## Comments
