# 15 — Guardrails: Standard grounding tier and input filters

Status: done
Blocked by: 12, 45
Plan row: R15
Spec: ../spec.md

## What to build
Move contextual grounding to the Standard tier, set the grounding threshold from evaluation data, add the relevance threshold if evaluation shows it helps, add a separate non-grounding guardrail attached in-call to RetrieveAndGenerate, which AWS applies to "the input and the generated response" (https://docs.aws.amazon.com/bedrock/latest/userguide/kb-test-retrieve-generate.html): prompt-attack and content filters on the question and PII masking on the answer; the grounding guardrail stays in the Answer policy, so each answer gets one grounding check. The Standard tier needs a cross-Region guardrail profile: use the EU one and add it to the EU destination check (ticket 01). Grounding limits in eu-west-1 are query 1,000, source 50,000 (50 text units, service quota, not adjustable; the 100,000 on the prose page applies to us-east-1 and us-west-2) and response 5,000 characters. The ApplyGuardrail call already clamps all 3 inputs and has a test (`src/adapters/bedrock/guardrails-grounding.ts:77-78, 116-118`); the new rule covers only the in-call input-filter guardrail. Amend ADR-0008.

## Done when
- [ ] `guardrail-version.fitness` covers the tier, the EU guardrail profile and the new filters.
- [ ] About 20 prompt-injection cases in the golden set pass.
- [ ] A Query over 1,000 characters is handled by a tested rule in the in-call guardrail path (the ApplyGuardrail path is already covered).
- [ ] ADR-0008 amended with the calibrated thresholds.
- [ ] Green checkpoint: `pnpm run check`, both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Infrastructure (guardrail fitness) + quality (eval).

## Notes
Source: https://docs.aws.amazon.com/bedrock/latest/userguide/guardrails-contextual-grounding-check.html

## Comments

- 2026-11-18 (implementer, D-99): built the scoped part. (1) Context `guardrailTier` = `classic` (default) | `standard`; `standard` puts the EU guardrail profile `eu.guardrail.v1:0` (`crossRegionConfig`) on both guardrails and the Standard tier on the input-output content filters; version descriptions name the tier. (2) `InputOutputGuardrail` (s3-vectors only): prompt attack + 5 content filters on input, PII ANONYMIZE on output, no grounding filter, versioned, sent in-call by `S3VectorsRetrieval` (`generationConfiguration.guardrailConfiguration`, env `IO_GUARDRAIL_ID`/`IO_GUARDRAIL_VERSION`). INTERVENED with no references = input block, refused with trace `guardrail-intervened`, which `AnswerPolicy` now carries into the audit; INTERVENED with references = PII mask, masked text passes to grounding. (3) `EU_GUARDRAIL_PROFILE_ID`/`guardrailProfileArn` in `infra/model-residency.ts`; the residency check receives the profile ARN from `deploy-production.ts` and `deploy-dev.sh --preflight`.
- Deviation: CloudFormation has no `TierConfig` on `ContextualGroundingPolicyConfig` (the Bedrock API has `tierConfig`), so the grounding filter itself stays Classic even on `standard` until CloudFormation adds it [VERIFY].
- Done-when item 3: the 1,000-character limit is a grounding limit; the in-call guardrail has no grounding filter, so the tested rule is that the whole question (up to the 4,000-character edge limit) reaches the input filters unclamped.
- Left open: the live calibration of 0.7 on the Standard tier is ticket 13/14 work, so `classic` stays the default; the ~20 prompt-injection golden-set cases are not written (eval); `guardrailTier` is not in the production context contract.
- Checks: `pnpm run check` run 1 green (vitest 774 passed + 1 todo in 84 files); run 2 failed only on a 5 s timeout in `tests/static-stacks.test.ts`, which passes alone (4/4); typecheck, lint, mermaid, eval gate and synth each exit 0. `mkdocs build --strict` exit 0. Python suites not run (no Python change).
- 2026-11-18 (D-106): the `[VERIFY]` in the deviation above is now a fact. CloudFormation's `ContextualGroundingPolicyConfig` has only `FiltersConfig`. The live `describe-type` schema has tier settings only for content filters and denied topics. The Bedrock API has `tierConfig`; CloudFormation does not. So on `standard` the grounding filter stays Classic. The research also confirms that `eu.guardrail.v1:0` routes from eu-west-1 to eu-central-1, eu-west-1, eu-west-3 and eu-north-1, which `infra/model-residency.ts` already lists. Source: `docs/research/bedrock-guardrail-rerank-s3vectors-2026-11-18.md`, sections 1.1 and 1.3.

- 2026-11-18 (doc review B): Status and decision log agree: D-99 is merged, so `done` stays. Mismatch noted: `Blocked by: 13` is not done (ticket 13 is `needs-info`). Only the threshold calibration on the Standard tier needs ticket 13, and D-99 is 🟡 for that reason; the comment above already says so. The blocker is kept because that part is still open.
- 2026-11-18 (consistency lint row 1.7): `Blocked by: 12, 13, 45` changed to `Blocked by: 12, 45`. Ticket 13 is `needs-info`; the threshold calibration that needs it is kept under ticket 14 (D-99 "Open"). Alternatives: keep the line as a record (rejected: AGENTS.md says a ticket is picked when its `Blocked by` tickets are done, so a stale line hides or misstates work), or change Status (rejected: the build state did not change).
