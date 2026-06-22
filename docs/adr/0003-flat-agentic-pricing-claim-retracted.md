# Flat-pricing claim retracted: agentic retrieval is a token-metered FM loop

> **STATUS: SUPERSEDED by ADR-0006.** This ADR over-corrected. The actual Bedrock pricing page shows agentic pricing is **mode-dependent**: `foundationModelType: MANAGED` *is* flat per-query (~$0.006) on AWS's managed planning LLM — the original docs were right about that — while only the `CUSTOM` (bring-your-own-model) path is the token-metered loop described below. Read ADR-0006 for the correct, numbers-backed picture. The "token-metered FM loop" framing here is true **only for the CUSTOM path**.

The v3.1 docs assert, marked "✓ verified against the launch blog," that agentic retrieval is **"flat per-query on AWS's proprietary retrieval model, not token-amplified (~2 underlying retrieves)."** On checking the cited sources, **that claim is unsupported and contradicted**:

- The launch blog states pricing only as: *"based on two dimensions: the size of indexed data stored and the number of retrievals performed (on-demand)."* No "flat per-query," no "proprietary retrieval model," no "no token amplification."
- The `AgenticRetrieveStream` user-guide page states: *"the customer provides and owns the foundation model... your IAM credentials are used to invoke these models,"* requires `bedrock:InvokeModelWithResponseStream`, and describes an iterative loop — plan → retrieve → (optional) full-document expansion via `GetDocumentContent` → evaluate sufficiency → iterate up to `maxAgentIteration` → synthesize. That is a token-metered foundation-model loop on the customer's bill, i.e. exactly the "token amplification" the docs claimed was avoided.

**Consequences:**
1. The cost argument the docs retired is **reinstated**. Agentic-by-default at org-wide scale is a real, variable cost.
2. The **simple lane** (one cheap `Retrieve` + cheap model) is a genuine **cost lever** again — not merely a latency tweak.
3. `maxAgentIteration` is a **cost knob**, not only latency/quality. Cost Guard (reserve/reconcile) is re-elevated from "attribution/quotas only" to a real per-query cost control.
4. **Router scope is provisionally 2-lane** (agentic-by-default + exact-identifier lookup) for MVP simplicity, but **blocked on a real cost measurement** (see ADR-0002): measure per-query token cost at `maxAgentIteration=2`; if cost × expected org volume is meaningful, add the simple lane before launch.
5. Whether to use a managed default foundation model or bring our own (`foundationModelType`) is now a **cost decision**, not just a quality one, and the FM's invocation cost lands on us.

Meta-note: the docs' "✓ fact-checked" stamp proved unreliable on this point. Pricing-related claims must be re-verified against the console/bill before being treated as fact (this was already tagged `[VERIFY] D` — it failed verification).
