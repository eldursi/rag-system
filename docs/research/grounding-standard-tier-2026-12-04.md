# Grounding check: Classic or Standard tier (2026-12-04)

The grounding check is the Bedrock Guardrails contextual grounding filter that `AnswerPolicy.finalise` runs on every answer.
A tier is the quality level of a guardrail filter. On 2026-12-04, ours ran on Classic with threshold 0.7 (`infra/constructs/query-guardrails.ts`). Since D-291 (2026-12-09), the grounding guardrail runs on Standard.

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

A, B and I were run 3 times; the scores were the same each time. This held only for answers with `[n]` markers. Production removes the markers; see the section "Rerun on the deployed guardrail" below for the marker-free result.

What this shows:
- Standard passes the 2 reasoning-step answers that Classic refuses (A, B).
- Standard still blocks every wrong or invented claim (D, F, G, H, K). It is not simply more lenient.
- Standard scores are close to 0 or 1 here, so threshold 0.7 matters less. It can still block an inference that Classic passes (I).
- Case C passed on both tiers with this wording. The live refusal (0.27) came from an answer text that the audit does not keep. [VERIFY] what the live answer said.
- 11 hand-written cases on a 4-page mock corpus. This is evidence for a direction, not a calibration.

## Reviews of the experiment (2026-12-09)
- Research by a subagent (2026-12-09; its local report was deleted, this is the summary): CloudFormation and CDK still have no grounding tier
  (`describe-type` re-run 2026-12-09); no roadmap item or date. AWS: 0.7 is "a reasonable starting point" for Standard, but test
  thresholds on your own data and roll out in phases. Same size limits and price on both tiers. Standard supports about 70
  languages, Classic 3. With `eu.guardrail.v1:0` the check can run in 4 EU Regions.
- Codex: the experiment supports more testing, not yet a production switch. Gaps: hand-written answers, markers kept, a mock corpus,
  case C not reproduced, and no agreed verdict for case I. Next evidence: real generated answers with production inputs and
  agreed labels. Production preference: wait for CloudFormation; if earlier use is worth it, option 2b for the grounding
  guardrail only. Today `guardrailTier=standard` also changes the input-output guardrail (`infra/constructs/query-guardrails.ts`),
  and a 2b build needs the new control-plane package `@aws-sdk/client-bedrock` (owner approval, rule 11).

## The RELEVANCE filter: what it would add (2026-12-09)
The owner asked what a RELEVANCE filter would give us. The contextual grounding policy has 2 filters, GROUNDING and RELEVANCE.
Ours configures GROUNDING only.

What AWS says ([contextual grounding check](https://docs.aws.amazon.com/bedrock/latest/userguide/guardrails-contextual-grounding-check.html)):
- "Relevance - This checks if the model response is relevant to the user query."
- Example: source "London is the capital of UK. Tokyo is the capital of Japan", question "What is the capital of Japan?".
  The answer "The capital of UK is London" "will be considered irrelevant, even if it's correct and grounded in the source."
- "If any one chunk is deemed relevant, the whole response is considered relevant."
- "A model response will be blocked if the grounding score or the relevance score ... falls below the configured thresholds."
- AWS gives no tier-specific guidance for RELEVANCE, and no price difference: the price is per text unit of the
  contextual grounding policy. [VERIFY] whether a second filter bills extra units.

What it would catch here: an answer that is true to the passages but answers a different question. Example: retrieval
finds the wrong page, and the model summarises that page instead of the question. GROUNDING passes such an answer.

History in this repo: RELEVANCE was never on. The first code (2026-06-22) left it out because the grounding call had no
question then; the question is passed since `ea9fbde9` (2026-06-23). No decision rejected it. The check refuses the
request when a GROUNDING filter does not run (`src/implementations/bedrock/guardrails-grounding.ts`); a RELEVANCE filter
needs no code change there, because any intervention already refuses.

Overlap with the non-answer judge (`src/implementations/bedrock/bedrock-non-answer-check.ts`, ticket 42):
- The judge asks "does the reply answer the question, or say it could not find it?". It catches "the documents do not
  say". It costs 1 extra model call per answer.
- RELEVANCE asks "is the reply about the question?". It runs in the same `ApplyGuardrail` call, so no extra call.
- Neither replaces the other on the evidence we have. [VERIFY] how RELEVANCE scores a polite "the documents do not say X".
  If it scores such a reply low, RELEVANCE could replace the judge (ticket 42). Nobody has measured it.

Risk: follow-ups. The grounding call gets the follow-up as typed (`src/modules/router/router.ts`, `finalise(question.text, ...)`), for example "Tell me more" or
"What about onboarding?". A relevance check of an answer against "Tell me more" may score low and refuse more
follow-ups, which is the problem D-290 and the Standard tier try to fix. [VERIFY] on dev before turning it on.

## Rerun on the deployed guardrail (dev, 2026-12-09)
Guardrail `f5ngqqjn817k` version 3 (name `rag-grounding-guardrail`, Standard, GROUNDING 0.7 BLOCK, profile `eu.guardrail.v1:0`).
This is the version the dev query Lambda uses after the D-291 deploy.

The test used the same 11 cases and the same source, question and answer texts as the experiment above, in 2 forms:
- (a) with `[n]` markers.
- (b) with markers removed (the production form). In form (b), cases I and J keep a space before a comma ("4 teams , so", "Tuesday , but").

Results:
- A, B, C, E and J scored 1 (passed) in both forms.
- D, F, G, H and K scored 0 (blocked) in both forms.
- Case I, form (a): 0.6, blocked.
- Case I, form (b): 4 runs gave 1, 1, 0.6, 0.6 (2 passed, 2 blocked).
- Stability runs in form (b): A gave 1, 1, 1. B gave 1, 1, 1.
- Total: 31 calls, 1 text unit each.

Meaning:
- Every expected verdict holds on version 3.
- Case I is not stable on identical input.
- Codex review: case I does not justify a threshold change. Its scores are 1 and 0.6, so no threshold blocks all its runs and passes the others.
  First agree whether that inference is a valid answer. Until then, report case I apart from release acceptance.
  In an eval, keep every repetition. Never retry until a case passes.

Live follow-up test after the deploy: 5 three-turn conversations from D-290, 15 calls, 2026-12-09 23:36-23:37 UTC. Refusals went from 4 to 2.
- Now answered: "How many days is that?" (answer "1 week, which is 7 days", 1 citation) and "What about onboarding?" (1 citation).
- Still refused, both by the non-answer judge (audit step `non-answer-check` NO_ANSWER):
  - "Why that day?" This refusal is correct: the docs give no reason.
  - "Tell me more". Before D-291, grounding scored 0.14. Now grounding passed and all 4 retrieved passages were cited, but the judge said NO_ANSWER.
    The judge gets only the typed question and the reply, with no history. Ticket 42 owns the judge.
    Nobody has yet read the reply to decide if the refusal is wrong.
