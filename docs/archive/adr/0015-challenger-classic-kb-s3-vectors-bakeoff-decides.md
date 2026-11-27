# Challenger architecture: classic vector KB + S3 Vectors measured against the Managed Knowledge Base path

> **Archived 2026-11-27:** the measured bake-off this ADR set up never ran; the owner chose S3 Vectors instead.
> Superseded by [ADR-0017](../../adr/0017-owner-selects-s3-vectors-two-stack-target.md), which keeps the technical shape below.

> **STATUS: the DECIDER below is SUPERSEDED by [ADR-0017](../../adr/0017-owner-selects-s3-vectors-two-stack-target.md). The technical shape of the S3 Vectors arm is KEPT.** ADR-0017 records that the
> owner *chose* S3 Vectors. A measured comparison of two arms did not decide it. ADR-0017 lists "no
> measured comparison happened" as accepted risk 6. So the decision below, *"do not bet - measure"*,
> is no longer how we settle the architecture. The remaining gate is a spot check of about 30 questions
> at cutover. **"Pre-implementation" is also out of date.** We built the S3 Vectors arm, deployed it to
> dev and verified it live on 2026-07-28 (`STEP0_CONSOLE_GATE.md`). ADR-0017 declared this supersession,
> but this file never recorded it. So a direct reader would think that the bake-off was still live and
> undecided. The rest of this page still stands. That covers the rejected candidates, the technical
> shape of the arm, and the handicaps that we accepted in the amendment of 2026-07-13.

**Status: accepted 2026-07-12 (architecture rethink session). ~~Pre-implementation.~~ Built and
deployed to dev on 2026-07-28. ADR-0017 superseded the decider. See the banner above.**

We started a rethink because of three concerns:

- fear of cost (a result in `CUSTOM` mode breaks the £600 budget);
- doubt about accuracy (it is unproven on a real corpus);
- the wish to simplify (the Lambda-backed custom resource and the number of ports).

The rethink examined a replacement of the retrieval core. We considered these candidates and **rejected** them:

- Self-hosting at the edge or on Outposts: we have no need for residency beyond eu-west-1, which stays the invariant. It also costs about 20 times the budget.
- Aurora pgvector: it has a cost floor and a burden of operations, for search that is only semantic.
- Putting the whole corpus into the model context: this works only while the corpus is tiny. It is unproven at the scale of a real corpus.
- A fully custom pipeline from Step Functions to S3 Vectors: it means the most code that we own, and it re-opens every problem that is already solved.
- Serving with App Runner or Fargate: Lambda is enough for our volume.
- HTTP API Gateway: it has no support for resource policies. That broke the IP-allowlist access model of the time.

**Decision:** do not bet - measure. We keep the live **Managed Knowledge Base path**. We also stand up an **S3 Vectors challenger**. It is a classic `VECTOR`-type Bedrock Knowledge Base on **Amazon S3 Vectors**, the AWS service that stores vectors in S3. A vector is a list of numbers that captures the meaning of a piece of text. AWS documentation confirms that S3 Vectors works with Bedrock Knowledge Bases. But we must check the release timing and the availability in the target region in the target account before we implement. The comparison is side by side. It follows the principle of ADR-0004, now with two architectures instead of two foundation models. It compares measured accuracy and **real bills** on the same corpus and the same real queries. We delete the constructs of the retrieval path that loses.

**Shape of the S3 Vectors challenger:**
- We provision it **natively in CloudFormation/CDK**. That means `CfnKnowledgeBase` with `S3VectorsConfiguration`, plus the `AWS::S3Vectors` bucket and index L1s. (L1 constructs map one to one onto CloudFormation resources.) There is no custom resource. If the challenger wins, we delete `ManagedKbConstruct` and the Lambda custom resource. This changes the scope of invariant #9: the rule for custom resources applies only to the *managed*-type KB.
- Embeddings: **Titan Text Embeddings V2**. It is the plain default. We revisit it only if measurements show a failure.
- Answering: **`RetrieveAndGenerate`** with a cheap `eu.` inference profile of Haiku class. One call returns the answer with native citations. This matches the `generateResponse=true` shape of the Managed Knowledge Base path. So we do **not** bring back a `GenerationPort` (ADR-0012 holds), and the challenger adapter stays thin. A variant of Sonnet class may run as a third data point.
- Grounding: **the same `AnswerPolicy`/`ApplyGuardrail` gate as the Managed Knowledge Base path.** The comparison must measure the retrieval backends. It must not measure differences in policy.
- Both adapters log the full request, the full response and the token counts from day one.

**Known risk, stated up front:** S3 Vectors is **semantic-only**. It has no hybrid or keyword search. That is the exact gap that first made us go managed (`01_architecture §1`). We expect the challenger to be weaker on queries with exact identifiers and rare terms. The DynamoDB exact-lookup tier makes up for part of this. The side-by-side test measures this. We do not assume it.

**Consequences:**
- `RetrievalPort` gets its **second production adapter**. For the first time it is an honest "real seam" under ADR-0012.
- Measurement settles the triangle of cost:
    - A is about `$0.006/query`. This holds only if `MANAGED` averages about two underlying retrieves.
    - B is about `$0.001` for retrieval, plus tokens for Haiku (`~$0.005–0.01/query`), plus storage.
    - We expect both to beat the estimate for `CUSTOM` of Sonnet class (`~$0.068/query`) that caused the fear of cost. But real bills decide.
- The side-by-side test needs an instrument before it can bind. See the ADR-0002 amendment (a judge over real queries, with a mix of manual review and judge in sequence).
- ADR-0016 covers the restructuring of the stacks that hosts both retrieval candidates.

## Amendment - 2026-07-13 fact-check against current AWS documentation

We verified these points before implementation. The sources are AWS docs and What's New, checked on 2026-07-13. They are recorded in `docs/01_architecture.md` §12.

- **The caveat about the region is resolved.** S3 Vectors is **generally available (GA) in eu-west-1**. The GA launch in 2025-12 included Ireland, and 17 more regions were added in 2026-03. What remains to prove is the full live cycle of create, update and delete in the target account. Availability is no longer in question.
- **Native provisioning is confirmed on the docs side.** CloudFormation `AWS::Bedrock::KnowledgeBase` accepts `Type: S3_VECTORS` and `S3VectorsConfiguration`. The `AWS::S3Vectors` L1s ship in aws-cdk-lib ≥ 2.260.0, which this repo already has installed. The shape with no custom resource stands.
- **Constraints of the challenger (a Bedrock KB on S3 Vectors) are now documented facts:**
    - Search is semantic-only. Hybrid search is available only with OpenSearch Serverless.
    - The limit is **1 KB of custom metadata and 35 metadata keys per vector**. This is tighter than the 2 KB and 50 keys of raw S3 Vectors. Bedrock stores the chunk text and the context of hierarchical chunking as metadata that we cannot filter on.
    - There are no `startsWith` or `stringContains` filters for retrieval.
    - Only float32 embeddings work. The binary mode of Titan V2 is not available.
- **Accepted handicap - no reranking in eu-west-1.** A reranker reorders search hits by relevance. The Bedrock reranker models (Amazon Rerank 1.0, Cohere Rerank 3.5) are **not available in eu-west-1**. The Managed Knowledge Base has a built-in managed reranker at no extra cost. So the challenger competes as raw semantic retrieval plus the DynamoDB exact-lookup tier. Reranking through eu-central-1 would breach invariant #1 (eu-west-1 only). It is **not** the default. We revisit it only as an explicit decision, if the challenger loses narrowly on the quality of its ranking.
- **Note on residency for the `eu.` Haiku profile.** Cross-region inference profiles send requests (and the storage for abuse detection) across several EU regions. The data leaves eu-west-1 but stays in the EU geography. Before implementation, we must decide whether this meets the intent of invariant #1. The other option is to verify that Haiku 4.5 runs inside eu-west-1 (Phase 0 item, `docs/09`).
- **The Confluence connector of the Managed KB (this affects ticket #12, not this comparison).** AWS now documents **7 native Managed KB connectors, including Confluence with a built-in multimodal parser**. This does not change this ADR. The challenger ingests through S3, so we still need the shared S3 evidence spine for a fair comparison. But before anyone builds a custom Confluence exporter, we must verify how the multimodal parser of the managed Confluence connector behaves.

## Amendment - 2026-11-18 - hybrid-search stores and connector count

Two statements in the amendment of 2026-07-13 are out of date. The text above stays as written.

- **Hybrid search.** The statement "Hybrid search is available only with OpenSearch Serverless" is wrong. AWS documents hybrid search for Knowledge Bases on these vector stores, when they hold a text field that we can filter on: Amazon RDS, OpenSearch Serverless and MongoDB. S3 Vectors is not on the list. So a Knowledge Base on S3 Vectors is still semantic-only. Source: [Knowledge Base search configuration](https://docs.aws.amazon.com/bedrock/latest/userguide/kb-test-config.html), fetched 2026-11-18. Raw S3 Vectors also has native full-text and hybrid search on `ENHANCED` indexes. But the Knowledge Base does not use it. Source: [S3 Vectors hybrid search](https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors-hybrid-search.html), fetched 2026-11-18.
- **Connectors of the Managed Knowledge Base.** "7 native Managed KB connectors" is now 12. They are S3, Box, Confluence Cloud, Confluence Data Center, SharePoint Online, Google Drive, OneDrive, Salesforce, ServiceNow, Zendesk, Web Crawler and Custom. Source: [Create a Managed Knowledge Base](https://docs.aws.amazon.com/bedrock/latest/userguide/kb-managed-create.html), fetched 2026-11-18.
- **Update (2026-11-18, doc review): reranking through eu-central-1 is now an explicit decision.** The 2026-07-13 text says that reranking through eu-central-1 "would breach invariant #1" and needs an explicit decision. The owner made it: Frankfurt (eu-central-1) counts as EU (plan owner decision OD1). The Converse experiment can call Bedrock Rerank there (D-100), and `infra/model-residency.ts` accepts a reranker ARN in eu-central-1. It is off by default (`generationPath` and `rerankerModelArn` unset). The A/B measurement is ticket 21, still open.
- **Update (2026-11-25, D-109, D-127): the Managed Knowledge Base arm is deleted.** `RetrievalPort` has been `AnswerGenerationPort` since D-68. It has 2 production adapters today: `S3VectorsRetrieval` and `ConverseGeneration`. The rerank A/B measurement is ticket 21, still `ready-for-agent`.

## Amendment - 2026-11-26 - S3 Vectors is no longer semantic-only (D-180)

The known risk "S3 Vectors is semantic-only" no longer holds for the index: full-text and hybrid search shipped on 16 Nov 2026, and the query path uses them ([D-180](../../decision-log.md#d-180)). It still holds for the Knowledge Base APIs (`Retrieve`, `RetrieveAndGenerate`), which offer no hybrid search on S3 Vectors.
