# The agentic-loop foundation model is chosen by a smoke-test bake-off, not picked up front

The foundation model that drives the agentic retrieval loop (`AgenticRetrieveStream`; SDK/API shape verified, live behavior pending) is the dominant cost lever at our scale (see ADR-0003/0006 and the build-plan cost target: ~11,000 queries/month, £600 budget ⇒ ~$0.069/query ceiling). It is also a dominant *accuracy* lever, because the loop's quality depends on the model's reasoning. These collide: the cheap (Haiku-class) model is the only tier that fits the budget for agentic-by-default, but only a capable (Sonnet-class) model may clear the high-accuracy launch bar.

**Decision:** do not pre-commit the model. The week-one smoke test (ADR-0002) runs the same ~20 representative questions through the agentic loop on **both** a cheap and a capable FM, recording **accuracy and cost** for each. Then select by rule: **pick the cheapest model that clears the accuracy bar.**

**Consequences:**
- *Cheap model clears the bar* → use it; ship the 2-lane router (agentic-by-default + exact lookup); budget holds. (Best case.)
- *Only the capable model clears the bar* → the accuracy-vs-cost conflict is real, and the resolution is a deliberate choice: raise the budget, accept the cost on 2-lane, or **go 4-lane** — route most traffic to the cheap simple lane and reserve the expensive capable-agentic path for genuinely complex queries. In that branch the real query classifier finally earns its keep (this is the link back to router scope in ADR-0003).
- Model selection is therefore **empirical, decided against measured accuracy-and-cost** — not an up-front pick.
