# Grounding: graceful refusal, moderate-high threshold, calibrated later

Contextual grounding is enforced through one `AnswerPolicy` for every answer-producing path. In the current `MANAGED` baseline this is post-retrieval via `ApplyGuardrail`; in-call `policyConfiguration.bedrockGuardrailConfiguration` is attached only for a verified `CUSTOM` path. For contextual grounding, the decision is block/allow; do not generalize this to every Guardrails policy.

**Decision (MVP stance):**
- Start the contextual-grounding filter at a **moderate-high** threshold.
- On failure, return a **graceful refusal** ("I couldn't find a grounded answer in the docs"), **not** a hard block-page.
- **Log every block with its `traceEvent`** for later tuning.
- Treat the **precise threshold as provisional** - calibrate it against measured accuracy / judge-validation when the eval harness arrives (ADR-0002). The ratify-list "grounding threshold + judge-validation method" (#3) is therefore *started* now, *finalised* with the harness.
- Guiding principle: **honest refusal over confident guessing.**

**Why:** the high-accuracy bar means a wrong-but-confident answer is worse than an honest "I don't know." A graceful refusal preserves trust and is a better UX than a block-page. Logging blocks turns every refusal into tuning data. Supports invariants **G1** (grounding) and **R1** (refusal).

**Reversible:** the threshold is a tunable knob; this records the *starting* posture and the *calibration plan*, not a fixed value.

**Update (2026-06-23 - live finding): contextual grounding requires the QUERY.** A live deploy test
(invoking the deployed query Lambda) showed that on the **non-agentic** path, `ApplyGuardrail` with a
contextual-grounding policy **rejects** a call that omits the query: *"Grounding source, query and
content to guard are required for Guardrails contextual grounding policy evaluation."* All three
inputs are mandatory - `grounding_source` (evidence), `query`, and `guard_content` (answer) - not
just evidence+answer. `GroundingPort.check(query, answer, evidence)` and the `GuardrailsGrounding`
adapter now thread the query (with the `query` qualifier); without it every grounded answer 502'd.
After the fix, a live exact-tier query returned a 200 grounded, cited answer.

**Update (2026-06-23 - live finding): in-call agentic guardrail works only on CUSTOM.**
`AgenticRetrieveStream` **rejects** an in-call guardrail (`policyConfiguration.bedrockGuardrailConfiguration`)
when `foundationModelType` is **MANAGED**: *"Guardrail is only supported when foundationModelType is
CUSTOM."* So the original "agentic supplies grounding in-call" stance holds **only on the CUSTOM
path**. On **MANAGED** (the default), grounding is enforced **post-retrieval** by the same
`AnswerPolicy` → `ApplyGuardrail` step the non-agentic paths use - the Router runs every agentic
answer through `AnswerPolicy`, so no path ships ungrounded either way. `BedrockRetrieval` now attaches
the in-call guardrail only when the FM is CUSTOM. (Also confirmed live: MANAGED agentic needs **no
customer model access** - AWS manages the planning LLM - and the IAM action is `bedrock:AgenticRetrieveStream`,
which has no resource-level support so it's granted on `*`.) A live MANAGED agentic query returned a
200 synthesized multi-hop answer.

**Amendment (2026-07-28 - roadmap R1): add an answerability gate to the refusal contract.**
Grounding checks **faithfulness** (is the answer supported by the evidence). It does NOT catch a
*faithful non-answer*: measured live, out-of-corpus questions produced a grounded "I couldn't find
this in the docs" that passed grounding and shipped as `refused:false` with a weak citation - so
refusal was **non-deterministic** for near-corpus questions. A pre-generation **top-1 retrieval-score
gate cannot fix this** on this corpus: in-corpus vs out-of-corpus top scores **overlap** (measured:
in-corpus 0.588-0.882, out-of-corpus 0.516-0.631; "Q3 revenue" scored 0.631, above a real in-corpus
query at 0.588), so no floor separates them without false-refusing good queries. The fix is a narrow
**answerability judge** (`AnswerabilityPort` → `BedrockAnswerability`, a one-word ANSWERED/NO_ANSWER
Converse classification): `AnswerPolicy`, after grounding passes, refuses **only** on an explicit
non-answer verdict. It **fails open** (a judge outage ships the already-grounded answer - availability
over catching soft-refusals), and defaults toward ANSWERED on ambiguity (never over-refuses).
Env-toggle `ANSWERABILITY_CHECK=off`; uses `MODEL_ARN` (a cheaper model like Haiku is ideal once
enabled). **Live-verified:** the revenue case now refuses deterministically (3/3), in-corpus still
answers, and the golden-set `eval:live` is 9/9 = 100% including refusal 2/2 across repeated runs (was
non-deterministic). The provisional grounding threshold (0.7) is still uncalibrated; calibrate it +
the answerability judge together with the eval harness (roadmap R5, ADR-0002).

**Amendment (2026-11-18 - ticket 15, [D-99](../decision-log.md#d-99)): safeguard tier and a separate input-output guardrail.**
Context `guardrailTier` selects the safeguard tier: `classic` (default) or `standard`. On `standard`,
both guardrails use the EU cross-Region guardrail profile `eu.guardrail.v1:0`, and the input-output
guardrail's content filters use the Standard tier. CloudFormation has no `TierConfig` on
`ContextualGroundingPolicyConfig` yet, so the grounding filter itself stays on the Classic tier until it
does `[VERIFY]`. A second guardrail, applied in-call by RetrieveAndGenerate, blocks prompt attacks and
harmful content in the question and masks PII (ANONYMIZE) in the answer. It has no grounding filter:
`AnswerPolicy` stays the only grounding check (D-49). A blocked question ends in the standard graceful
refusal, with the trace event `guardrail-intervened` in the audit record. The grounding limits in
eu-west-1 are query 1,000, source 50,000 (service quota) and response 5,000 characters; the
ApplyGuardrail call clamps them. The thresholds are still provisional: the calibration of 0.7 on the
Standard tier is ticket 13/14 work, so `classic` stays the default until the owner calibrates.
