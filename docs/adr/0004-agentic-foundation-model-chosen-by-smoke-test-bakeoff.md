# The agentic-loop foundation model is chosen by measured comparison, not picked up front

> **2026-07-12 amendment:** this ADR now sits inside ADR-0015. The main comparison is no longer only "which foundation model?" It is the **Managed Knowledge Base path** against the **S3 Vectors challenger**. Both use the same corpus, metadata, answer policy, citations and real queries. The foundation-model choice is still an important part of that measured comparison.

A foundation model (FM) is the large language model that does the reasoning. One FM drives the agentic retrieval loop (`AgenticRetrieveStream`). The SDK and API shape are verified, but the live behaviour is still pending. At our scale this model is the biggest lever on cost (see ADR-0003 and ADR-0006). The build-plan cost target is about 11,000 queries a month on a £600 budget. That gives a ceiling of about $0.069 for each query. The model is also a big lever on *accuracy*, because the loop is only as good as the model's reasoning. The two goals pull in opposite directions. Only the cheap (Haiku-class) model fits the budget for agentic retrieval by default. But only a capable (Sonnet-class) model may clear the high accuracy bar for launch.

**Decision:** we do not fix the model in advance. The measured comparison (ADR-0002 and ADR-0015) runs the same representative questions through each retrieval candidate and each model mode. We record **accuracy and cost** for each. Then we choose by one rule: **pick the cheapest model or path that clears the accuracy bar.**

**Consequences:**
- *The cheap model clears the bar.* We use it. We ship the 2-lane router (agentic by default, plus exact lookup), and the budget holds. This is the best case.
- *Only the capable model clears the bar.* The conflict between accuracy and cost is real, so we must choose on purpose. We can raise the budget, accept the cost on 2 lanes, or **go to 4 lanes**. With 4 lanes, most traffic goes to the cheap simple lane, and the expensive capable-agentic path is kept for truly complex queries. In that case the real query classifier is worth its cost. This links back to router scope in ADR-0003.
- Model selection is therefore **empirical**. We decide it from measured accuracy and cost, not from a choice made up front.

## Amendment - 2026-11-18 - the loop is gone; the measured rule stays

The rule "pick the cheapest model that clears the accuracy bar" still stands. The text above stays as it was written. Its description of an agentic loop no longer matches the system.

- **No agentic loop in the target.** The production engine is S3 Vectors with `RetrieveAndGenerate`, which runs in a single pass (ADR-0017). The foundation model now writes the answer. It does not drive a retrieval loop. The 2-lane and 4-lane router options above no longer apply. The Router runs one lane for every question (D-53, D-69).
- **The model is configuration.** `modelArn` selects the model that writes the answer. `answerabilityModelArn` selects the model that gives the yes/no judgement. Both must be `eu.` profiles, or application profiles that resolve to EU regions (D-45, D-56).
- **The measurement runs through `/query`.** Evaluation calls the deployed API only (D-83). A model comparison therefore measures the same path that a user takes. The cost side of the comparison uses token rates (ADR-0006 amendment of 2026-11-18).
