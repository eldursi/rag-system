# ADR-0017 - Owner selects the S3 Vectors engine as the production target, built as two stacks

- **Status:** accepted (owner decision, 2026-07-14)
- **Supersedes:** the ADR-0015 bake-off *gate* (the measured comparison of two arms as the decider).
  We keep the technical shape of the S3 Vectors arm from ADR-0015. We also keep ADR-0016 (the split
  into two stacks). It is now the way we build the system. It is no longer a step after a comparison.

## Decision

We build the S3 Vectors retrieval path as the production engine, in two CDK stacks:

- **IngestionStack** holds these parts:
    - the S3 bucket for the corpus;
    - the GitLab export;
    - the DynamoDB table for exact lookup;
    - the source manifests;
    - the S3 Vectors vector bucket and index;
    - a classic `VECTOR` Bedrock Knowledge Base (`S3_VECTORS` storage, Titan Text Embeddings V2);
    - the S3 data source of that Knowledge Base;
    - the workflow for the ingestion sync (Standard Step Functions that poll `StartIngestionJob`, as in the ADR-0016 amendment).
- **RetrievalStack** holds these parts:
    - the `/query` REST API, with an IP allowlist in a resource policy;
    - the Query Lambda;
    - the new retrieval adapter for S3 Vectors (`RetrieveAndGenerate` with an `eu.` model of Haiku class);
    - the grounding by AnswerPolicy and `ApplyGuardrail`;
    - the cost guard;
    - the kill-switch;
    - the audit log.

  It depends one way on IngestionStack, through exported identifiers (KB ID, data source ID, and the names of the table and the bucket).

The live Managed Knowledge Base path (the current `RagStack`) **stays deployed and keeps serving until the cutover check passes**. After that, we delete its constructs, including the custom resource that runs in a Lambda function.

## Cutover check (replaces the measured bake-off)

Before we delete the Managed Knowledge Base path, we run the same 30 or so real questions through both engines, side by side. The owner then judges whether the S3 Vectors answers are acceptable. The owner looks at the quality of the answers, the citations and the refusal behaviour. This is a manual spot check. It is the instrument at pilot level from ADR-0002. It is not the full eval harness. That harness stays parked, and it still gates the rollout across the whole organisation.

## Why

The owner's priority (2026-07-14) is a working system at the lowest running cost, with full control of the engine. This ranks above the highest retrieval accuracy. At about 100 users, S3 Vectors is much cheaper. It costs cents to a few dollars a month. The other path costs a flat rate of about $0.006 for each query, plus $5 for each GB each month for storage. The split into two stacks matches the two deployment life cycles: the corpus and index change often, and serving must stay stable. It also removes the custom resource of the Managed KB that runs in a Lambda function. The whole system becomes plain CloudFormation/CDK.

## Accepted risks (stated at the time of the decision, from the fact-check of 2026-07-13)

1. **Retrieval that is only semantic** in eu-west-1. A Bedrock KB on S3 Vectors has no hybrid or keyword search. Compensating control: the DynamoDB tier for exact identifiers stays mandatory.
2. **No reranker in eu-west-1** (Amazon Rerank and Cohere Rerank are absent). A reranker reorders search hits by relevance. Results come in the raw order of similarity. The only lever in the region is a larger top-k (the number of hits that we keep), together with ordering in the prompt.
3. **No managed agentic multi-hop retrieval.** `RetrieveAndGenerate` runs in a single pass. Questions that need several hops may do worse than on the current engine. If the cutover check shows that this matters, we have two options. One is a custom loop (Strands is approved in advance, ADR-0014 amendment). The other is to keep the Managed KB for an agentic lane. Either option needs a new ADR.
   *2026-11-25:* this risk is still accepted. [D-142](../decision-log.md#d-142) records the reasons, the reopen trigger and a check against Bedrock agentic retrieval: it needs a Managed Knowledge Base and supports guardrail `BLOCK` only, not the `MASK` that D-125 uses.
4. **A cap of 1 KB and 35 keys of custom metadata for each vector.** The sidecar contract (the small JSON metadata file next to each document) must be budgeted to fit. Long URLs and titles count. We verified this in the spike before the build (slice 0).
5. **The `eu.` Haiku inference profile routes across EU regions.** The data stays in the EU geography, but not strictly in eu-west-1. If strict residency in one region is required, we must prove that the model can run inside the region.
6. **No measured comparison happened.** If the quality of answers disappoints in production, the only fallback evidence is the cutover spot check. We can recover the Managed KB path from the git history, but we would have to deploy it again.

## What stays true from earlier ADRs

These points do not change:

- eu-west-1 only;
- ports and adapters, with no AWS types in the core;
- errors as `Result` unions;
- the org-wide cost cap and the kill-switch (the cap now guards the spend on `RetrieveAndGenerate` instead of agentic calls; the CostGuard port survives, and its trigger widens);
- one AnswerPolicy gate for grounding on every path;
- ingestion that is idempotent (a repeat run gives the same result) and gated by SHA, with tombstones;
- a REST API with an IP allowlist;
- a corpus that employees can read, and only that;
- no LangChain/LangGraph.

## Amendment - 2026-11-18 - AWS facts refreshed; S3 Vectors reconfirmed for cost

The decision stands. The text above stays as written. Some facts that it rests on changed. We fetched the AWS sources on 2026-11-18.

- **Sonnet 4.5 is Legacy.** Claude Sonnet 4.5 (`anthropic.claude-sonnet-4-5-20250929-v1:0`) became Legacy on 2026-10-08. Extended access at a higher price starts on 2027-01-08. End of life is 2027-04-08. New customers cannot use Legacy models. Existing customers can lose access after 15 days of inactivity. Source: [Model lifecycle](https://docs.aws.amazon.com/bedrock/latest/userguide/model-lifecycle-legacy.html). Claude Haiku 4.5 is Active. Source: [Claude Haiku 4.5 model card](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-anthropic-claude-haiku-4-5.html). The model is configuration (see D-45 in the decision log).
- **The Managed Knowledge Base changed.** It now has native CloudFormation (`Type: MANAGED`, see the ADR-0011 amendment). Its hybrid search is always on. It has a managed reranker. AWS pricing lists the managed parser, the embeddings and the reranker at 0 USD. Sources: [Retrieve and test](https://docs.aws.amazon.com/bedrock/latest/userguide/kb-test-retrieve.html), [Bedrock pricing](https://aws.amazon.com/bedrock/pricing/).
- **Two items in this ADR no longer hold.** "The whole system becomes plain CloudFormation/CDK" is no longer an advantage over the Managed Knowledge Base. Accepted risks 1 and 2 (semantic-only retrieval, no reranker) are now gaps that the Managed Knowledge Base does not have. In eu-west-1 they remain true for S3 Vectors.
- **Owner decision, 2026-11-18.** The owner confirmed S3 Vectors again because it costs less. This is a known trade-off: lower cost, against hybrid search and a reranker. R14 of the architecture review measures query rewriting and reranking. It does not measure a switch of engine.
- **Update (2026-11-18, doc review): 3 more statements above no longer hold.**
    - "With an IP allowlist in a resource policy" (RetrievalStack) and "a REST API with an IP allowlist" (what stays true): [ADR-0019](0019-public-unauthenticated-query-api-no-ip-allowlist.md) deleted the allowlist (D-48). The optional `secret-header` mode is a check in the Lambda ([ADR-0020](0020-api-protection-modes-none-and-secret-header.md)).
    - Accepted risk 2 (no reranker): an experiment can now rerank through Bedrock Rerank in eu-central-1 on the Converse path (D-100, off by default). The default `RetrieveAndGenerate` path still has no reranker. The A/B measurement is ticket 21.
    - "Stays deployed and keeps serving": the legacy `RagStack` now synthesizes only with `--context legacyStack=true` (D-105). Ticket 25 still deletes it after the cutover check.
- **Update (2026-11-25, D-109, D-127): the legacy path is deleted.** The legacy `RagStack` and the managed-KB custom resource no longer exist (D-109), and the managed-KB adapter code is gone (D-127). "Stays deployed and keeps serving" and the soak no longer apply: nothing runs the old engine. Dev was deployed on 2026-11-25 with the S3 Vectors engine. Its corpus is empty (the GitLab token returns 401), so the 30-question cutover check has not run.
- **Update 2026-11-26:** the 11 sample pages are indexed in dev. The real GitLab source still gets HTTP 401. The cutover check has not run.

## Amendment - 2026-11-25 - the reason is owning the vector store, not cost

The decision stands: the production engine is the Knowledge Base on S3 Vectors with `RetrieveAndGenerate`.
The owner accepted the independent review of 2026-11-25
([why-not-native-aws-2026-11-25.md](../research/why-not-native-aws-2026-11-25.md), [D-148](../decision-log.md#d-148)).
That review corrects the reason given under "Why".

- **Cost is no longer the reason.** At about 25 daily users, a Managed Knowledge Base costs about 3 to 8 USD
  a month more: `Retrieve` 0.001 USD a query and storage 5 USD a GB-month (AWS Price List API, eu-west-1,
  read 2026-11-25). The 0.006 USD a query used above was the agentic rate.
- **The reason is that we own the vector store.** A Managed Knowledge Base keeps its data store "managed
  completely by Bedrock"; the customer chooses no vector store
  (https://docs.aws.amazon.com/bedrock/latest/userguide/kb-build-managed.html, read 2026-11-25). Owning the
  S3 vector bucket gives:
    1. control: a visible index and semantic chunking ([ADR-0021](0021-semantic-chunking-on-both-kb-data-sources.md); a Managed KB offers default or fixed-size only);
    2. EU certainty: Titan Text Embeddings V2 runs in eu-west-1; no AWS page states where the Managed KB's own embedding model and reranker run `[VERIFY]`;
    3. `RetrieveAndGenerate` with Bedrock sessions ([D-120](../decision-log.md#d-120)). It "cannot be used with managed knowledge bases"
       (https://docs.aws.amazon.com/bedrock/latest/APIReference/API_agent-runtime_RetrieveAndGenerate.html, read 2026-11-25).
- **What we give up stays as stated.** Accepted risks 1 and 2 (semantic-only search, no reranker in the default
  path) are gaps that a Managed Knowledge Base does not have.
- **Closed (owner, 2026-11-25, [D-149](../decision-log.md#d-149)).** The vector store must be our own S3 vector
  bucket, so a Managed Knowledge Base is not an option and no spike runs. It reopens only if the owner drops
  that requirement.
- **Update (2026-11-25, D-151):** "no LangChain/LangGraph" under "What stays true" no longer holds. No framework is
  banned by name; AGENTS.md rule 11 applies its code test to every library.

## Amendment - 2026-11-26 - hybrid search replaces accepted risk 1 (D-180)

- **Accepted risk 1 is closed.** S3 Vectors has had full-text and hybrid search since 16 Nov 2026. The Knowledge Base still has no `HYBRID` search type on S3 Vectors, so the query Lambda calls `QueryVectors` itself, on the Converse path, which is now the default ([D-180](../decision-log.md#d-180)).
- **The DynamoDB exact tier stays,** but for a different reason: it gives deterministic "Related pages" links with the 1-owner rule (D-98, D-160). It is no longer a compensating control for semantic-only search.
- **The default path is no longer `RetrieveAndGenerate`.** It stays as the rollback (`generationPath=retrieve-and-generate`). Bedrock sessions on that path stay as they were; the Converse path keeps follow-ups in its own table (D-180).
