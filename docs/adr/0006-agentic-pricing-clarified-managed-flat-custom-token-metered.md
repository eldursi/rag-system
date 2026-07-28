# Agentic pricing clarified: MANAGED is flat & cheap, CUSTOM is token-metered

Supersedes **ADR-0003** (which over-corrected by declaring all agentic retrieval a token-metered FM loop). The actual Amazon Bedrock pricing page resolves it: agentic pricing is **mode-dependent**.

**Implementation warning (ADR-0011):** this ADR remains the design baseline, but AWS pricing and service behavior must be re-verified before budget approval or a `CUSTOM` model decision. Current pricing evidence is no longer a Step 0 blocker; reconcile the measured comparison against the first available bill/Cost Explorer data before relying on the monthly cost conclusions.

## Source quote (verbatim) - Amazon Bedrock pricing page

> *"Agentic Retrieval - Managed LLM planning: **$4.00 per 1,000 Agentic Retrieve API calls + $1.00 per 1,000 underlying Retrieve API calls**."*
>
> *"For Agentic Retrieval with an LLM of your choice, you pay **$1.00 per 1,000 underlying Retrieve API calls plus model provider pricing for the LLM used for query planning**."*

Worked example (verbatim line items): 50 GB indexed, 100,000 agentic calls/month *"averaging 2 underlying retrieval calls each"* → Index Storage **$250.00** + Agentic Retrieve **$400.00** + Underlying Retrieve **$200.00** = **$850.00/month**.

Other dimensions (verbatim): index storage **"$5.00 per GB of raw data / month"**; standard retrieval **"$1.00 per 1,000 API calls"**; included at no extra charge: *"Multimodal document parsing with the managed parser, Embeddings generation with the managed model, Re-ranking with the managed reranker."*

**Reference:** Amazon Bedrock pricing page - https://aws.amazon.com/bedrock/pricing/ (verified 2026-06-21; rates presented region-uniform, no separate eu-west-1 table). `maxAgentIteration` minimum value is a launch-week agentic-runtime claim and must be proven with the target SDK/API before implementation; local AWS CLI `2.35.9` did not expose `agentic-retrieve-stream` on 2026-06-22. Re-verify pricing before budget approval or a `CUSTOM` model decision.

## The two modes

| Mode | Billing | ~per query (2 underlying retrieves) |
|---|---|---|
| **`foundationModelType: MANAGED`** | $4/1k agentic calls + $1/1k underlying - **no separate token charge** | **~$0.006 only if the call averages about two underlying retrieves** |
| **`foundationModelType: CUSTOM`** (your `modelArn`) | $1/1k underlying **+ your FM's standard Bedrock token rates** | Sonnet-class ~$0.068 · Haiku-class ~$0.011 |

So the original docs' "flat per-query, ~2 underlying retrieves" claim was **correct for the MANAGED path**; ADR-0003's blanket "token-metered loop" retraction was correct **only for the CUSTOM path**. The original error was conflating the two modes, not the retrieve count.

## Consequences (correcting ADR-0003)

1. **At our scale (11,000 queries/month, £600≈$760 budget):** `MANAGED` ≈ **$66/month** + storage is a working estimate based on about two underlying retrieves per query. `CUSTOM`+Sonnet ≈ **$748/month** and `CUSTOM`+Haiku ≈ **$121/month** are also estimates that depend on token use and current model pricing.
2. **If we use `MANAGED`, cost is a non-issue and the router is NOT a cost lever** - the original instinct. The cheap "simple lane" becomes a *latency* optimisation only, not a cost necessity.
3. **Cost only bites on the `CUSTOM`-capable path.** There, `maxAgentIteration`, the simple lane, and Cost Guard become real cost levers (the ADR-0003 reasoning applies *to that branch only*).
4. **The measured comparison (ADR-0004/0015) sharpens** to: **`MANAGED` (flat, cheap, AWS selects the model) vs `CUSTOM`-capable (expensive, our control)** inside the wider Managed Knowledge Base path vs S3 Vectors challenger decision. The deciding question is purely *does the cheaper path clear the accuracy bar?* If yes → flat cheap pricing, simplest router. If no → go `CUSTOM` and the cost levers re-engage.
5. **Cost Guard / kill-switch stays** as prudent protection (guards a runaway loop, a `CUSTOM` misconfig, abuse) but is no longer defusing a headline cost risk on the `MANAGED` path.

Caveats still open: the eu-Ireland **Haiku/Nova per-token rates** weren't captured on the fetched pricing page (only Claude 3.5 Sonnet $6/$30 per 1M); the **`eu.` inference-profile** requirement for `CUSTOM` overrides and the **exact eu-west-1 managed model identities** are console-only - confirm before relying.
