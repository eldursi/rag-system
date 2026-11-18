# Flat-pricing claim retracted: agentic retrieval is a token-metered FM loop

> **STATUS: SUPERSEDED by ADR-0006.** This ADR went too far in its correction. The actual Bedrock pricing page shows that agentic pricing **depends on the mode**. With `foundationModelType: MANAGED`, the price *is* flat for each query (about $0.006), because AWS runs its own managed planning model. The original docs were right about that. Only the `CUSTOM` path (where we bring our own model) is the loop that bills by token, as described below. Read ADR-0006 for the correct picture, with numbers. The "token-metered foundation-model loop" description below is true **only for the CUSTOM path**.

The v3.1 docs say, marked "✓ verified against the launch blog", that agentic retrieval is **"flat per-query on AWS's proprietary retrieval model, not token-amplified (~2 underlying retrieves)."** Agentic retrieval means the model plans, searches and checks in a loop. A token is a small piece of text that a model bills by. We checked the cited sources. **The claim is unsupported, and the sources contradict it:**

- The launch blog gives pricing only as: *"based on two dimensions: the size of indexed data stored and the number of retrievals performed (on-demand)."* It does not say "flat per-query". It does not mention a "proprietary retrieval model". It does not say "no token amplification".
- The user-guide page for `AgenticRetrieveStream` says: *"the customer provides and owns the foundation model... your IAM credentials are used to invoke these models."* It requires `bedrock:InvokeModelWithResponseStream`. It describes an iterative loop with these steps:
    1. plan;
    2. retrieve;
    3. optionally expand to the full document with `GetDocumentContent`;
    4. evaluate whether the results are enough;
    5. repeat up to `maxAgentIteration` times;
    6. synthesize the answer.

    This is a foundation-model loop that bills by token on the customer's bill. It is exactly the "token amplification" that the docs said we avoided.

**Consequences:**
1. The cost argument that the docs dropped is **back**. Agentic retrieval by default, at the scale of the whole organisation, is a real cost that changes from month to month.
2. The **simple lane** (one cheap `Retrieve` call plus a cheap model) is again a real **cost lever**. It is not only a way to cut latency.
3. `maxAgentIteration` is a **cost knob**, not only a latency and quality knob. Cost Guard (the component that reserves a budget before a call and reconciles it after) moves back up from "attribution and quotas only" to a real cost control for each query.
4. **Router scope is provisionally 2 lanes** for MVP simplicity: agentic by default, plus a lookup by exact identifier. But this is **blocked on a real cost measurement** (see ADR-0002). We measure the token cost of each query at `maxAgentIteration=2`. If that cost times the expected volume across the organisation is significant, we add the simple lane before launch.
5. The choice between a managed default foundation model and our own model (`foundationModelType`) is now a **cost decision**, not only a quality decision. The cost of invoking the model falls on us.

Meta-note: the "✓ fact-checked" stamp in the docs proved unreliable on this point. We must re-verify pricing claims against the console or the bill before we treat them as fact. The docs had already tagged this claim `[VERIFY] D`, and it failed verification.
