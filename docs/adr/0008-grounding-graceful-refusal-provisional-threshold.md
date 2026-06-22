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
