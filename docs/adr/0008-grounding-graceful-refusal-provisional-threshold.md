# Grounding: graceful refusal, moderate-high threshold, calibrated later

Guardrails contextual grounding is attached inside the agentic call (`policyConfiguration.bedrockGuardrailConfiguration`). With agentic retrieval only the **`BLOCK`** action is supported — **`MASK` is not** — so grounding is binary: an answer clears the check or it doesn't.

**Decision (MVP stance):**
- Start the contextual-grounding filter at a **moderate-high** threshold.
- On failure, return a **graceful refusal** ("I couldn't find a grounded answer in the docs"), **not** a hard block-page.
- **Log every block with its `traceEvent`** for later tuning.
- Treat the **precise threshold as provisional** — calibrate it against measured accuracy / judge-validation when the eval harness arrives (ADR-0002). The ratify-list "grounding threshold + judge-validation method" (#3) is therefore *started* now, *finalised* with the harness.
- Guiding principle: **honest refusal over confident guessing.**

**Why:** the high-accuracy bar means a wrong-but-confident answer is worse than an honest "I don't know." A graceful refusal preserves trust and is a better UX than a block-page. Logging blocks turns every refusal into tuning data. Supports invariants **G1** (grounding) and **R1** (refusal).

**Reversible:** the threshold is a tunable knob; this records the *starting* posture and the *calibration plan*, not a fixed value.

**Update (2026-06-23 — live finding): contextual grounding requires the QUERY.** A live deploy test
(invoking the deployed query Lambda) showed that on the **non-agentic** path, `ApplyGuardrail` with a
contextual-grounding policy **rejects** a call that omits the query: *"Grounding source, query and
content to guard are required for Guardrails contextual grounding policy evaluation."* All three
inputs are mandatory — `grounding_source` (evidence), `query`, and `guard_content` (answer) — not
just evidence+answer. `GroundingPort.check(query, answer, evidence)` and the `GuardrailsGrounding`
adapter now thread the query (with the `query` qualifier); without it every grounded answer 502'd.
After the fix, a live exact-tier query returned a 200 grounded, cited answer. (The agentic path
supplies grounding in-call via `policyConfiguration`, so this specifically concerns the
`ApplyGuardrail` non-agentic path.)
