# Grounding: graceful refusal, moderate-high threshold, calibrated later

Grounding means that an answer rests on the sources we retrieved. One `AnswerPolicy` enforces contextual grounding for every path that produces an answer. In the current `MANAGED` baseline, the check runs after retrieval through `ApplyGuardrail` (the Bedrock call that checks text against a guardrail, a set of safety filters). We attach the in-call setting `policyConfiguration.bedrockGuardrailConfiguration` only for a verified `CUSTOM` path. For contextual grounding, the decision is block or allow. Do not apply this to every Guardrails policy.

**Decision (MVP stance):**
- We start the contextual-grounding filter at a **moderate-high** threshold.
- When a check fails, we return a **graceful refusal** ("I couldn't find a grounded answer in the docs"). We do **not** show a hard block page.
- We **log every block with its `traceEvent`**, so that we can tune the threshold later.
- We treat the **exact threshold as provisional**. We calibrate it against measured accuracy and judge validation when the eval harness arrives (ADR-0002). The item "grounding threshold + judge-validation method" (#3) on the ratify list is therefore *started* now and *finished* with the harness.
- Guiding principle: **an honest refusal is better than a confident guess.**

**Why:** the accuracy bar is high. So a wrong but confident answer is worse than an honest "I don't know." A graceful refusal keeps trust, and it is a better experience than a block page. Logging blocks turns every refusal into data for tuning. This supports invariants **G1** (grounding) and **R1** (refusal).

**Reversible:** the threshold is a setting that we can tune. This ADR records the *starting* position and the *plan for calibration*. It does not record a fixed value.

**Update (2026-06-23 - live finding): contextual grounding requires the QUERY.** We ran a live deploy test that invoked the deployed query Lambda function. On the **non-agentic** path, `ApplyGuardrail` with a contextual-grounding policy **rejects** a call that leaves out the query. The error was: *"Grounding source, query and content to guard are required for Guardrails contextual grounding policy evaluation."* All three inputs are mandatory:

- `grounding_source` (the evidence);
- `query`;
- `guard_content` (the answer).

It is not enough to send only the evidence and the answer. `GroundingPort.check(query, answer, evidence)` and the `GuardrailsGrounding` adapter now pass the query (with the `query` qualifier). Without it, every grounded answer failed with a 502. After the fix, a live query for an exact identifier returned a 200 with a grounded, cited answer.

**Update (2026-06-23 - live finding): the in-call agentic guardrail works only on CUSTOM.**
`AgenticRetrieveStream` **rejects** an in-call guardrail (`policyConfiguration.bedrockGuardrailConfiguration`) when `foundationModelType` is **MANAGED**. The error was: *"Guardrail is only supported when foundationModelType is CUSTOM."* So the first plan, "the agentic call supplies grounding in-call", holds **only on the CUSTOM path**. On **MANAGED** (the default), grounding runs **after retrieval**. It uses the same `AnswerPolicy` → `ApplyGuardrail` step as the non-agentic paths. The Router sends every agentic answer through `AnswerPolicy`. So no path ships an answer without a grounding check. `BedrockRetrieval` now attaches the in-call guardrail only when the foundation model is CUSTOM. We also confirmed live two more facts:

- MANAGED agentic needs **no model access from the customer**, because AWS manages the planning model.
- The IAM action is `bedrock:AgenticRetrieveStream`. It has no support for limits on a single resource, so we grant it on `*`.

A live MANAGED agentic query returned a 200 with a synthesized answer that joined several sources.

**Amendment (2026-07-28 - roadmap R1): add an answerability gate to the refusal contract.**
Grounding checks **faithfulness**: is the answer supported by the evidence? It does NOT catch a *faithful non-answer*. In live measurements, questions outside the corpus produced a grounded "I couldn't find this in the docs". That text passed the grounding check and shipped as `refused:false` with a weak citation. So refusal was **not deterministic** for questions close to the corpus.

A **top-1 retrieval-score gate** (a minimum score for the best search hit, checked before generation) **cannot fix this** on our corpus. The top scores for questions inside the corpus and outside it **overlap**:

- in-corpus: 0.588-0.882;
- out-of-corpus: 0.516-0.631;
- "Q3 revenue" scored 0.631, which is above a real in-corpus query at 0.588.

So no minimum score separates the two groups without wrongly refusing good queries.

The fix is a narrow **answerability judge** (`AnswerabilityPort` → `BedrockAnswerability`). It is a one-word ANSWERED/NO_ANSWER classification through the Bedrock Converse API. After grounding passes, `AnswerPolicy` refuses **only** when the judge gives an explicit non-answer verdict. The judge **fails open**: if the judge is down, the already-grounded answer ships. We chose availability over catching soft refusals. When the judge is unsure, it defaults toward ANSWERED, so it never over-refuses. The environment variable `ANSWERABILITY_CHECK=off` turns it off. It uses `MODEL_ARN`. A cheaper model such as Haiku is ideal once the judge is on.

**Live-verified:**
- The revenue case now refuses every time (3 of 3).
- Questions in the corpus still get answers.
- The golden-set `eval:live` run scored 9/9 = 100%. This includes refusal 2/2 across repeated runs. Before the fix, refusal was not deterministic.

The provisional grounding threshold (0.7) is still uncalibrated. We calibrate it together with the answerability judge, using the eval harness (roadmap R5, ADR-0002).

**Amendment (2026-11-18 - ticket 15, [D-99](../decision-log.md#d-99)): safeguard tier and a separate input-output guardrail.**
The context `guardrailTier` selects the safeguard tier: `classic` (default) or `standard`. On `standard`, both guardrails use the EU cross-Region guardrail profile `eu.guardrail.v1:0`. The content filters of the input-output guardrail use the Standard tier. CloudFormation does not yet have `TierConfig` on `ContextualGroundingPolicyConfig`. So the grounding filter itself stays on the Classic tier until it does `[VERIFY]`.

We add a second guardrail. RetrieveAndGenerate applies it in-call. It blocks prompt attacks and harmful content in the question, and it masks personal data (ANONYMIZE) in the answer. It has no grounding filter, so `AnswerPolicy` stays the only grounding check (D-49). When the guardrail blocks a question, the result is the standard graceful refusal. The audit record holds the trace event `guardrail-intervened/input` (renamed by D-108).

The limits for grounding in eu-west-1 are:
- query: 1,000 characters;
- source: 50,000 characters (a service quota);
- response: 5,000 characters.

The ApplyGuardrail call clamps the inputs to these limits. The thresholds are still provisional. We must still calibrate the value 0.7 on the Standard tier (ticket 13/14 work). So `classic` stays the default until the owner calibrates.

**Amendment (2026-11-18, [D-106](../decision-log.md#d-106)): the `[VERIFY]` above is now a fact.**
CloudFormation's `ContextualGroundingPolicyConfig` has only `FiltersConfig`. It has no tier setting. The Bedrock API has `tierConfig`, but CloudFormation does not. So on `guardrailTier=standard` the grounding filter stays on the Classic tier. Source: `docs/research/bedrock-guardrail-rerank-s3vectors-2026-11-18.md`, section 1.1.

**Update (2026-11-25, D-118, D-125, D-127): 3 statements above changed.**
- The in-call input-output guardrail now masks 6 PII types: `ADDRESS`, `PASSWORD`, `AWS_ACCESS_KEY`, `AWS_SECRET_KEY`, `CREDIT_DEBIT_CARD_NUMBER` and `UK_NATIONAL_INSURANCE_NUMBER`. `NAME`, `EMAIL`, `PHONE` and `USERNAME` stay visible. Content filters: `SEXUAL` and `HATE` HIGH, `VIOLENCE`, `INSULTS` and `MISCONDUCT` MEDIUM, prompt attack HIGH (`infra/constructs/query-api-construct.ts`).
- The grounding threshold is still `0.7` (`DEFAULT_GROUNDING_THRESHOLD`) and still uncalibrated. `guardrailTier` still defaults to `classic`.
- The `AgenticRetrieveStream` and `BedrockRetrieval` paragraphs above are history. The managed-KB engine is deleted (D-127). Every answer path ends in `AnswerPolicy.finalise` (AGENTS.md rule 5).

**Amendment (2026-11-25, [D-155](../decision-log.md#d-155), ticket 72): denied topics, 1 block text, and the version fingerprint.**
- The input-output guardrail has 3 denied topics (`DENIED_TOPICS`, `infra/constructs/query-api-construct.ts`): `Legal Advice` blocks the question and the answer; `Financial Projections` and `Personnel Decisions` block the question only. The topic tier follows `guardrailTier`.
- A block of the question or of the answer is still a graceful refusal (`refused: true`). It shows `GUARDRAIL_BLOCK_TEXT` ("I can't help with this request. For legal, financial or personnel questions, ask the legal, finance or HR team."), not `REFUSAL_TEXT`. This replaces "the standard graceful refusal" in the D-99 amendment above. The adapter tells a block by the guardrail's exact block-input or block-output text, because `RetrieveAndGenerate` returns only `guardrailAction`. An output block now gives the trace event `guardrail-intervened/output` without `no-evidence`.
- The version fingerprint of the input-output guardrail covers the PII list, each content filter strength (D-125) and each denied topic (`deniedTopicPolicyItems`: name, definition, examples, both directions). So an edit to any of them cuts a new `GuardrailVersion`. `tests/fitness/guardrail-version.fitness.test.ts` pins this; the owner approved the fitness-test change on 2026-11-25.

**Update (2026-11-25, [D-155](../decision-log.md#d-155)): the denied topics are removed.** Live tests and 2 wording and tier trials showed that the 3 topics blocked about 1 in 4 fair HR, legal and finance process questions ([denied-topics-trial-2026-11-25.md](../research/denied-topics-trial-2026-11-25.md)). The owner removed all 3. So the amendment above changes in 3 points:
- The input-output guardrail has no topic policy. Its version fingerprint covers the PII list and the filter strengths again (D-125); `tests/fitness/guardrail-version.fitness.test.ts` pins that.
- The guardrail can block only the question (prompt attack, harmful content; the content filters check the input only). A blocked question is a refusal with `GUARDRAIL_BLOCK_TEXT`, now "I can't help with this request.". The output-block detection is removed, because nothing can block an answer.
- Everything else in the amendment above stays.
