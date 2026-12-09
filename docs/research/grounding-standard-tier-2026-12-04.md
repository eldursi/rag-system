# Grounding check: Classic or Standard tier (2026-12-04)

The grounding check is the Bedrock Guardrails contextual grounding filter that `AnswerPolicy.finalise` runs on every answer.
A tier is the quality level of a guardrail filter. Ours runs on Classic with threshold 0.7 (`infra/constructs/query-guardrails.ts`).

## Why this question
After the follow-up fix (D-290), 3 of the 4 refused follow-ups on dev were grounding blocks on correct-looking answers:
"How many days is that?" (score 0.02: the page says "1 week"), "Tell me more" (0.14), "What about onboarding?" (0.27).

## What AWS says
Source: [Guardrails tiers](https://docs.aws.amazon.com/bedrock/latest/userguide/guardrails-tiers.html) and
[contextual grounding check](https://docs.aws.amazon.com/bedrock/latest/userguide/guardrails-contextual-grounding-check.html).

- Classic: "Classic tier evaluates strict grounding. Any information in the response that is not stated in the grounding
  source lowers the grounding score, including reasonable inferences and conversational phrasing."
- Standard: "Standard tier provides a more robust solution than Classic tier, with support for responses that include
  reasoning or conversational content. Standard tier returns more consistent scores for differently worded responses that have the same meaning."
- Both: "Any new information introduced in the response will be considered un-grounded."
- Scores differ between tiers: "the same response can receive different scores in each tier." For Standard with reasoning
  and conversational use, "a threshold of 0.7 for grounding and relevance is a reasonable starting point."
- Standard needs cross-Region inference through a guardrail profile. The EU profile `eu.guardrail.v1:0` routes only to EU
  Regions (`docs/research/bedrock-guardrail-rerank-s3vectors-2026-11-18.md`, section 1.2). Standard grounding is available in Ireland.
- Price: the same for both tiers, $0.10 per 1,000 text units ([pricing](https://aws.amazon.com/bedrock/pricing/), read
  through a summary, [VERIFY] the exact sentence). Cross-Region guardrail inference has no extra cost.
- Not stated anywhere: how a unit conversion such as "1 week" to "7 days" scores on either tier.

## The blocker: CloudFormation cannot set the grounding tier
- The Bedrock API has `contextualGroundingPolicyConfig.tierConfig.tierName` (`CLASSIC` or `STANDARD`).
- CloudFormation `AWS::Bedrock::Guardrail` does not. Live check 2026-12-04:
  `aws cloudformation describe-type --type RESOURCE --type-name AWS::Bedrock::Guardrail --region eu-west-1`.
  `ContextualGroundingPolicyConfig` has only `FiltersConfig`; the only tier definitions are `ContentFiltersTierName` and `TopicsTierName`.
  Same result as on 2026-11-18.
- AWS warns that `UpdateGuardrail` replaces the whole policy and "Omitting it resets the tier to `CLASSIC`". CloudFormation
  updates the guardrail only when its own properties change, not on every stack update; such an update would put an
  API-set tier back to Classic. Creating a `GuardrailVersion` does not rewrite the draft. [VERIFY] the handler's exact calls in CloudTrail.
- No native route: a CDK property override, Cloud Control and the CDK alpha Guardrail construct all use the same schema.
  AWS announced Standard grounding on 2026-10-20 for the console and API, with no CloudFormation date
  ([announcement](https://aws.amazon.com/about-aws/whats-new/2026/10/bedrock-guardrails-grounding-standard/)).

## Options
1. **Wait for CloudFormation.** No code. Re-run the `describe-type` check before each release. Follow-ups that need a small
   reasoning step keep their Classic scores until then.
2. **Native guardrail plus an `AwsCustomResource` that sets the tier.** 2 writers of the same draft: a native update can reset the
   tier. `UpdateGuardrail` returns HTTP 202, so the version must wait for the guardrail to be ready. Untested.
2b. **Codex recommendation (2026-12-04): a custom provider owns the grounding guardrail's draft** (create, update with
   `tierConfig` and the EU profile, delete, with an asynchronous readiness check), and native `CfnGuardrailVersion` publishes it.
   1 owner of the draft, no native resets, no custom version code. It is the most new infrastructure code; it needs an ADR-0008
   amendment, lifecycle tests, and a dev read-back of the published version's tier. Rule 12 forbids custom-resource KBs only.
3. **Lower the Classic threshold.** No new resource, but the dev scores (0.02, 0.14, 0.27) are far below any sensible
   threshold, so it would not fix these cases and would let weaker answers through. Note: ADR-0008 says nobody has calibrated 0.7 yet.
4. **Keep Classic at 0.7.** Accept that answers with a reasoning step score low and are often refused.

Runtime: the query role already gets `bedrock:ApplyGuardrail` on the EU guardrail profile and its 4 destination Regions
(eu-central-1, eu-west-1, eu-west-3, eu-north-1) when `guardrailTier=standard`. No published latency comparison exists [VERIFY].

## Recommended next step (evidence before a choice)
A 15-minute dev experiment: create 1 temporary guardrail by API with Standard grounding (EU profile), run `ApplyGuardrail`
on the 3 refused cases with their real passages, compare scores with Classic, then delete the guardrail (dry-run list first).
Cost: about 3 calls of 2 to 4 text units each, $0.10 per 1,000 units (both tiers). This shows whether Standard actually passes these answers before anyone builds option 2.

## Experiment result (dev, 2026-12-09)
Owner approved the experiment on 2026-12-09. A temporary guardrail `rag-tmp-grounding-standard-test` was created with the API:
Standard grounding, threshold 0.7, EU profile `eu.guardrail.v1:0`. Each case went through `ApplyGuardrail` with the live
Classic guardrail (`jt3fldk42sl3` version 1) and the Standard guardrail, with the same grounding source, query and answer.
The grounding source used the app's format: the passage header (title and edit date), then the passage text.
The answers came from the mock pages; the audit holds no answer text, so they are written to match the refused cases.
Correction (Codex review): the test answers kept their `[n]` markers, but production removes them before the check
(`parseCitationMarkers`, `src/implementations/bedrock/converse-generation.ts`). The test inputs are therefore close to production, not identical.
The temporary guardrail was deleted after a dry-run list (only that id matched). Each call used 1 text unit.

| Case | Kind | Classic score | Standard score |
| --- | --- | --- | --- |
| A "How many days is that?": "7 days, because the rota is 1 week" | real refusal | 0.11 blocked | 1 passed |
| B "Tell me more": the rota fact plus "the page gives no more detail" | real refusal | 0.25 blocked | 1 passed |
| C "What about onboarding?": onboarding facts plus "no weekday given" | real refusal | 0.91 passed | 1 passed |
| D wrong number: "14 days" | must block | 0.04 blocked | 0 blocked |
| E the page sentence word for word | must pass | 0.84 passed | 1 passed |
| F an invented extra (a welcome lunch) | must block | 0 blocked | 0 blocked |
| G a true fact plus an invented day off | must block | 0.01 blocked | 0 blocked |
| H an invented reason for Tuesday | must block | 0 blocked | 0 blocked |
| I 2-step inference: "about 1 week in every 4" | either | 0.94 passed | 0.6 blocked |
| J 2 pages combined: "No, the onboarding page names no weekday" | should pass | 0.83 passed | 1 passed |
| K wrong number: "3 weeks" | must block | 0.01 blocked | 0 blocked |

A, B and I were run 3 times; the scores were the same each time.

What this shows:
- Standard passes the 2 reasoning-step answers that Classic refuses (A, B).
- Standard still blocks every wrong or invented claim (D, F, G, H, K). It is not simply more lenient.
- Standard scores are close to 0 or 1 here, so threshold 0.7 matters less. It can still block an inference that Classic passes (I).
- Case C passed on both tiers with this wording. The live refusal (0.27) came from an answer text that the audit does not keep. [VERIFY] what the live answer said.
- 11 hand-written cases on a 4-page mock corpus. This is evidence for a direction, not a calibration.

## Reviews of the experiment (2026-12-09)
- Research (`.claude/reports/standard-grounding-research-2026-12-09.md`, local): CloudFormation and CDK still have no grounding tier
  (`describe-type` re-run 2026-12-09); no roadmap item or date. AWS: 0.7 is "a reasonable starting point" for Standard, but test
  thresholds on your own data and roll out in phases. Same size limits and price on both tiers. Standard supports about 70
  languages, Classic 3. With `eu.guardrail.v1:0` the check can run in 4 EU Regions.
- Codex: the experiment supports more testing, not yet a production switch. Gaps: hand-written answers, markers kept, a mock corpus,
  case C not reproduced, and no agreed verdict for case I. Next evidence: real generated answers with production inputs and
  agreed labels. Production preference: wait for CloudFormation; if earlier use is worth it, option 2b for the grounding
  guardrail only. Today `guardrailTier=standard` also changes the input-output guardrail (`infra/constructs/query-guardrails.ts`),
  and a 2b build needs the new control-plane package `@aws-sdk/client-bedrock` (owner approval, rule 11).
