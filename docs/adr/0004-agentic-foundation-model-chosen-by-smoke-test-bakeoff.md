# The agentic-loop foundation model is chosen by measured comparison, not picked up front

> **2026-07-12 amendment:** this ADR now sits inside ADR-0015. The primary comparison is no longer just “which foundation model?” It is the **Managed Knowledge Base path** versus the **S3 Vectors challenger**, using the same corpus, metadata, answer policy, citations, and real queries. The FM choice remains an important dimension inside that measured comparison.

The foundation model that drives the agentic retrieval loop (`AgenticRetrieveStream`; SDK/API shape verified, live behavior pending) is the dominant cost lever at our scale (see ADR-0003/0006 and the build-plan cost target: ~11,000 queries/month, £600 budget ⇒ ~$0.069/query ceiling). It is also a dominant *accuracy* lever, because the loop's quality depends on the model's reasoning. These collide: the cheap (Haiku-class) model is the only tier that fits the budget for agentic-by-default, but only a capable (Sonnet-class) model may clear the high-accuracy launch bar.

**Decision:** do not pre-commit the model. The measured comparison (ADR-0002/0015) runs the same representative questions through the relevant retrieval candidates and model modes, recording **accuracy and cost** for each. Then select by rule: **pick the cheapest model/path that clears the accuracy bar.**

**Consequences:**
- *Cheap model clears the bar* → use it; ship the 2-lane router (agentic-by-default + exact lookup); budget holds. (Best case.)
- *Only the capable model clears the bar* → the accuracy-vs-cost conflict is real, and the resolution is a deliberate choice: raise the budget, accept the cost on 2-lane, or **go 4-lane** - route most traffic to the cheap simple lane and reserve the expensive capable-agentic path for genuinely complex queries. In that branch the real query classifier finally earns its keep (this is the link back to router scope in ADR-0003).
- Model selection is therefore **empirical, decided against measured accuracy-and-cost** - not an up-front pick.
