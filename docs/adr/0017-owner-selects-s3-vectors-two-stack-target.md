# ADR-0017 - Owner selects the S3 Vectors engine as the production target, built as two stacks

- **Status:** accepted (owner decision, 2026-07-14)
- **Supersedes:** the ADR-0015 bake-off *gate* (the measured two-arm comparison as the decider).
  ADR-0015's technical shape of the S3 Vectors arm is kept. ADR-0016 (two-stack split) is kept
  and is now the build vehicle, not a post-comparison step.

## Decision

Build the S3 Vectors retrieval path as the production engine, in two CDK stacks:

- **IngestionStack** - corpus S3 bucket, GitLab export, exact-lookup DynamoDB table, source
  manifests, the S3 Vectors vector bucket + index, a classic `VECTOR` Bedrock Knowledge Base
  (`S3_VECTORS` storage, Titan Text Embeddings V2), its S3 data source, and the ingestion sync
  workflow (Standard Step Functions polling `StartIngestionJob`, per the ADR-0016 amendment).
- **RetrievalStack** - `/query` REST API + resource-policy IP allowlist, Query Lambda, the new
  S3 Vectors retrieval adapter (`RetrieveAndGenerate` with an `eu.` Haiku-class model),
  AnswerPolicy/`ApplyGuardrail` grounding, cost guard, kill-switch, audit log. One-way
  dependency on IngestionStack via exported identifiers (KB ID, data source ID, table/bucket
  names).

The live Managed Knowledge Base path (the current `RagStack`) **stays deployed and serving
until the cutover check passes**, then its constructs (including the Lambda-backed custom
resource) are deleted.

## Cutover check (replaces the measured bake-off)

Before deleting the Managed Knowledge Base path: run the same ~30 real questions through both
engines side by side and have the owner judge the S3 Vectors answers acceptable on answer
quality, citations, and refusal behavior. This is a manual spot check (ADR-0002's pilot-level
instrument), not the full eval harness - which remains parked and still gates org-wide rollout.

## Why

Owner priority (2026-07-14): a working system at minimum running cost, with full control of
the engine, over maximum retrieval accuracy. Cost at ~100 users favors S3 Vectors strongly
(cents to a few dollars per month vs a flat ~$0.006/query plus $5/GB-month storage). The
two-stack split matches deployment lifecycles (corpus/index churn vs serving stability) and
removes the Managed KB's Lambda-backed custom resource - the whole system becomes plain
CloudFormation/CDK.

## Accepted risks (stated at decision time, from the 2026-07-13 fact-check)

1. **Semantic-only retrieval** in eu-west-1: Bedrock KB on S3 Vectors has no hybrid/keyword
   search. Compensating control: the DynamoDB exact-identifier tier stays mandatory.
2. **No reranker in eu-west-1** (Amazon Rerank / Cohere Rerank absent): results ship in raw
   similarity order; a larger top-k plus prompt-side ordering is the only in-region lever.
3. **No managed agentic multi-hop retrieval**: `RetrieveAndGenerate` is single-pass. Multi-hop
   questions may degrade vs the current engine; if the cutover check shows this matters,
   options are a custom loop (Strands pre-sanctioned, ADR-0014 amendment) or retaining the
   Managed KB for an agentic lane - either would need a new ADR.
4. **1 KB / 35-key custom-metadata cap per vector**: the sidecar contract must be budgeted to
   fit (long URLs/titles count). Verified in the pre-build spike (slice 0).
5. **`eu.` Haiku inference profile routes across EU regions** - data stays in the EU geography
   but not strictly in eu-west-1. If strict in-region residency is required, an in-region
   model invocation must be proven instead.
6. **No measured comparison happened.** If answer quality disappoints in production, the
   fallback evidence is the cutover spot check only. The Managed KB path is recoverable from
   git history but would need redeploying.

## What stays true from earlier ADRs

Unchanged: eu-west-1 only; ports/adapters with no AWS types in core; errors as `Result`
unions; org-wide cost cap + kill-switch (the cap now guards `RetrieveAndGenerate` spend
instead of agentic calls - the CostGuard port survives, its trigger widens); one AnswerPolicy
grounding gate on every path; SHA-gated idempotent ingestion + tombstones; REST API + IP
allowlist; employee-readable corpus only; no LangChain/LangGraph.

## Amendment - 2026-11-18 - AWS facts refreshed; S3 Vectors reconfirmed for cost

The decision stands. The text above stays as written. Some facts it rests on changed. AWS sources
were fetched 2026-11-18.

- **Sonnet 4.5 is Legacy.** Claude Sonnet 4.5 (`anthropic.claude-sonnet-4-5-20250929-v1:0`) became
  Legacy on 2026-10-08. Extended access at a higher price starts 2027-01-08. End of life is
  2027-04-08. New customers cannot use Legacy models, and existing customers can lose access after
  15 days of inactivity. Source:
  [Model lifecycle](https://docs.aws.amazon.com/bedrock/latest/userguide/model-lifecycle-legacy.html).
  Claude Haiku 4.5 is Active. Source:
  [Claude Haiku 4.5 model card](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-anthropic-claude-haiku-4-5.html).
  The model is configuration (see D-45 in the decision log).
- **The Managed Knowledge Base changed.** It now has native CloudFormation (`Type: MANAGED`, see the
  ADR-0011 amendment), hybrid search that is always on, and a managed reranker, and AWS pricing
  lists the managed parser, embeddings and reranker at 0 USD. Sources:
  [Retrieve and test](https://docs.aws.amazon.com/bedrock/latest/userguide/kb-test-retrieve.html),
  [Bedrock pricing](https://aws.amazon.com/bedrock/pricing/).
- **Two items in this ADR no longer hold.** "The whole system becomes plain CloudFormation/CDK" is
  no longer an advantage over the Managed Knowledge Base. Accepted risks 1 and 2 (semantic-only
  retrieval, no reranker) are now gaps that the Managed Knowledge Base does not have. In eu-west-1
  they remain true for S3 Vectors.
- **Owner decision, 2026-11-18.** The owner reconfirmed S3 Vectors because it costs less. This is a
  known trade-off: lower cost, against hybrid search and a reranker.
  R14 of the architecture review measures query rewriting and reranking instead of switching
  engine.
