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
