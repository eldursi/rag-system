# Agentic pricing clarified: MANAGED is flat & cheap, CUSTOM is token-metered

This ADR replaces **ADR-0003**. ADR-0003 went too far when it declared that all agentic retrieval is a foundation-model loop that bills by token. The actual Amazon Bedrock pricing page settles the question: agentic pricing **depends on the mode**. Agentic retrieval means the model plans, searches and checks in a loop. A token is a small piece of text that a model bills by.

**Implementation warning (ADR-0011):** this ADR is still the design baseline. But we must re-check AWS pricing and service behaviour before we approve the budget or decide on a `CUSTOM` model. Current pricing evidence is no longer a blocker for Step 0. Before we rely on the monthly cost conclusions, we must compare the measured results with the first bill or Cost Explorer data that we can get.

## Source quote (verbatim) - Amazon Bedrock pricing page

> *"Agentic Retrieval - Managed LLM planning: **$4.00 per 1,000 Agentic Retrieve API calls + $1.00 per 1,000 underlying Retrieve API calls**."*
>
> *"For Agentic Retrieval with an LLM of your choice, you pay **$1.00 per 1,000 underlying Retrieve API calls plus model provider pricing for the LLM used for query planning**."*

Worked example (verbatim line items): 50 GB indexed, 100,000 agentic calls a month *"averaging 2 underlying retrieval calls each"*. The cost is Index Storage **$250.00** + Agentic Retrieve **$400.00** + Underlying Retrieve **$200.00** = **$850.00/month**.

Other prices (verbatim): index storage is **"$5.00 per GB of raw data / month"**. Standard retrieval is **"$1.00 per 1,000 API calls"**. These items cost nothing extra: *"Multimodal document parsing with the managed parser, Embeddings generation with the managed model, Re-ranking with the managed reranker."*

**Reference:** Amazon Bedrock pricing page - https://aws.amazon.com/bedrock/pricing/ (verified 2026-06-21). The page shows the same rates for every region and has no separate eu-west-1 table. The minimum value of `maxAgentIteration` comes from the launch week of the agentic runtime. We must prove it with the target SDK or API before we implement it. On 2026-06-22 the local AWS CLI `2.35.9` did not offer `agentic-retrieve-stream`. We must re-check pricing before we approve the budget or decide on a `CUSTOM` model.

## The two modes

| Mode | Billing | ~per query (2 underlying retrieves) |
|---|---|---|
| **`foundationModelType: MANAGED`** | $4/1k agentic calls + $1/1k underlying - **no separate token charge** | **~$0.006 only if the call averages about two underlying retrieves** |
| **`foundationModelType: CUSTOM`** (your `modelArn`) | $1/1k underlying **+ your FM's standard Bedrock token rates** | Sonnet-class ~$0.068 · Haiku-class ~$0.011 |

The original docs said "flat per-query, ~2 underlying retrieves". That claim was **correct for the MANAGED path**. The blanket retraction in ADR-0003 ("token-metered loop") was correct **only for the CUSTOM path**. The original mistake was to mix up the two modes. The retrieve count was not the mistake.

## Consequences (correcting ADR-0003)

1. **At our scale (11,000 queries a month, a £600 budget, about $760):**
    - `MANAGED` costs about **$66/month** plus storage. This is a working estimate that assumes about two underlying retrieves for each query.
    - `CUSTOM` with Sonnet costs about **$748/month**. `CUSTOM` with Haiku costs about **$121/month**. These are also estimates. They depend on token use and on current model prices.
2. **If we use `MANAGED`, cost is not a problem, and the router is NOT a cost lever.** This was the original instinct. The cheap "simple lane" then only cuts *latency*. It is not needed for cost.
3. **Cost only matters on the `CUSTOM`-capable path.** On that path, `maxAgentIteration`, the simple lane and Cost Guard become real cost levers. The reasoning of ADR-0003 applies *to that branch only*.
4. **The measured comparison (ADR-0004/0015) gets sharper.** It now compares **`MANAGED` (flat and cheap, AWS picks the model) with `CUSTOM`-capable (expensive, our control)**. This sits inside the wider choice between the Managed Knowledge Base path and the S3 Vectors challenger. The deciding question is simple: *does the cheaper path clear the accuracy bar?* If yes, we get flat cheap pricing and the simplest router. If no, we go `CUSTOM`, and the cost levers matter again.
5. **Cost Guard and the kill-switch stay.** Cost Guard is the component that limits spend. They are sensible protection against a runaway loop, a wrong `CUSTOM` setting and abuse. But on the `MANAGED` path they no longer defuse a major cost risk.

Caveats that are still open:

- The eu-Ireland **per-token rates for Haiku and Nova** were not on the pricing page that we fetched. The page showed only Claude 3.5 Sonnet at $6/$30 per 1M tokens.
- The **`eu.` inference-profile** rule for `CUSTOM` overrides and the **exact eu-west-1 managed model names** are visible only in the console. We must confirm them before we rely on them.

## Amendment - 2026-11-18 - prices and caveats superseded

The decision and the text above stay as written. The prices, the budget figures and the open caveats no longer describe the system. The facts come from [ADR-0017](0017-owner-selects-s3-vectors-two-stack-target.md) (amended 2026-11-18), and from D-45, D-52, D-53 and D-84 in the decision log.

- **The production path is not agentic.** The owner selected S3 Vectors (ADR-0017). It calls `RetrieveAndGenerate`, which runs in a single pass and takes one model. So the `MANAGED` and `CUSTOM` agentic modes priced above do not apply to it. The Managed Knowledge Base path stays only as the legacy engine until the cutover soak ends. (A soak is a period of watching the new system before we remove the old one.)
- **The cost of a query is the model's token price.** It is the token rates of the model that writes the answer, plus the retrieval price of the Knowledge Base. The estimates "$66 / $748 / $121 per month" came from agentic call counts and Sonnet 4.5. We no longer use them as a basis for the budget.
- **Sonnet 4.5 is Legacy.** It became Legacy on 2026-10-08. Bedrock refuses it for this account (D-45 amendment). The model is configuration (`modelArn`, `answerabilityModelArn`). The dev default is the `eu.` Haiku 4.5 profile. For production, we pick a model by measurement.
- **Managed components cost 0 USD.** AWS pricing lists the managed parser, the embeddings and the reranker at 0 USD (checked 2026-11-18, see the ADR-0017 amendment). The line "included at no extra charge" above is current for the Managed Knowledge Base only.
- **The caveats are closed or moved.** The `eu.` inference-profile rule is now enforced when the infrastructure code is built (`assertEuModelArn`, D-45). The deploy check resolves the destination regions of each model (D-56). We read the Haiku per-token rates from the AWS pricing page when we set a budget. We do not take them from this ADR.
- **The cost limits changed.** The monthly budget, scoped by tag, owns the automatic stop (`monthlyBudgetUsd`, default 50 USD). The daily budget (default 20 USD) only sends alerts (D-84, ADR-0018).
