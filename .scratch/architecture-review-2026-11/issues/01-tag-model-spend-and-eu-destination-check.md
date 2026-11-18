# 01 — Tagged model profile and EU destination check (code)

Status: ready-for-agent
Blocked by: none
Plan row: R1
Spec: ../spec.md

## What to build
Accept an application inference profile as `modelArn` / `answerabilityModelArn`, and add a deploy-time residency check: the deploy tooling resolves every model ARN through a resolver port (production adapter calls `GetInferenceProfile`; a fake in tests) and refuses any destination region outside the allowed set. Resolver contract: `GetInferenceProfile` returns `type` and `models[].modelArn`; the destination regions are the region segments of those model ARNs. Rule: every destination region must be in `ALLOWED_MODEL_REGIONS`, a constant defaulting to the AWS European regions that `eu.` profiles may route to (eu-west-1, eu-west-2, eu-west-3, eu-central-1, eu-central-2, eu-north-1, eu-south-1, eu-south-2), so every `eu.` profile the owner approved passes. A foundation-model ARN must be in eu-west-1 (plan R1; in-region with the data), except a reranker ARN, which must be in an allowed EU Region (in the EU, Rerank exists only in eu-central-1: https://docs.aws.amazon.com/bedrock/latest/userguide/rerank-supported.html). The guardrail profile (`eu.guardrail.v1:0`) cannot be resolved with `GetInferenceProfile`; it is checked against a constant of its documented destination Regions, citing https://docs.aws.amazon.com/bedrock/latest/userguide/guardrails-cross-region-support.html . Application profiles pass when their resolved destinations pass (no separate source proof). CDK synth stays AWS-free. Document how to create the tagged profile (tag `project=rag-system`).

## Done when
- [ ] `parseDeploymentConfig` accepts an `application-inference-profile` ARN (test).
- [ ] Tests (with a fake resolver) refuse: a profile with any destination outside `ALLOWED_MODEL_REGIONS`; a foundation-model ARN outside eu-west-1 (a reranker ARN in eu-central-1 passes); an application profile whose destinations include a non-allowed region. A profile whose destinations are all allowed passes.
- [ ] `deploy:review` and `scripts/deploy-dev.sh` run the check and print each model's destination regions.
- [ ] The creation steps for the tagged profile are in `docs/17_secrets_and_tokens.md`.
- [ ] Green checkpoint: `pnpm run check` (`npm run check` until ticket 00c is done), both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Infrastructure: `tests/deployment-config.test.ts`, `tests/model-config.test.ts`, plus a unit test of the resolver check with a fake.

## Notes
London (eu-west-2) and Zurich (eu-central-2) are in Europe but outside the EU. They are in the default set because the owner accepted `eu.` profiles; the owner can tighten the set to EU member states. Record the real destination list of the chosen `eu.` profile from `GetInferenceProfile`.

## Comments
