# Challenger architecture: classic vector KB + S3 Vectors measured against the Managed Knowledge Base path

> **STATUS: the DECIDER below is SUPERSEDED by [ADR-0017](0017-owner-selects-s3-vectors-two-stack-target.md); the technical shape of the S3 Vectors arm is KEPT.** ADR-0017 records that the
> owner *chose* S3 Vectors rather than letting a measured two-arm comparison decide, and lists "no
> measured comparison happened" as accepted risk 6. So the decision below — *"do not bet - measure"*
> — is no longer how the architecture gets settled; the remaining gate is a ~30-question cutover
> spot check. **"Pre-implementation" is also stale:** the S3 Vectors arm was built, deployed to dev
> and live-verified on 2026-07-28 (`STEP0_CONSOLE_GATE.md`). ADR-0017 declared this supersession,
> but this file never recorded it, so read directly it looked like a live undecided bake-off.
> Everything else here — the rejected candidates, the technical shape of the arm, and the accepted
> handicaps in the 2026-07-13 amendment — still stands.

**Status: accepted 2026-07-12 (architecture rethink session). ~~Pre-implementation.~~ Built and
dev-deployed 2026-07-28; decider superseded by ADR-0017 — see the banner above.**

A rethink driven by three concerns - cost fear (a `CUSTOM`-mode result breaks the £600 budget), accuracy doubt (unproven on a real corpus), and simplification (the Lambda-backed custom resource, the port surface) - examined replacing the retrieval core. Candidates considered and **rejected**: edge/Outposts self-hosting (no residency need beyond eu-west-1, which stays the invariant; ~20× budget), Aurora pgvector (cost floor + ops burden for semantic-only search), whole-corpus-in-context (viable only while the corpus is tiny; unproven at real-corpus scale), fully custom Step-Functions-to-S3-Vectors pipeline (maximum owned code, re-opens every solved problem), App Runner/Fargate serving (Lambda-sufficient volume), HTTP API Gateway (no resource-policy support - breaks the ADR-0009 IP-allowlist access model).

**Decision:** do not bet - measure. Keep the live **Managed Knowledge Base path** and stand up a **S3 Vectors challenger**: a classic `VECTOR`-type Bedrock Knowledge Base backed by **Amazon S3 Vectors**. AWS documentation confirms S3 Vectors integration with Bedrock Knowledge Bases; release timing and target-region availability must be checked in the target account before implementation. The side-by-side comparison (ADR-0004's principle, now with two architectures rather than two FMs) compares measured accuracy and **real bills** on the same corpus and the same real queries. The losing retrieval path's constructs get deleted.

**S3 Vectors challenger shape:**
- Provisioned **natively in CloudFormation/CDK** - `CfnKnowledgeBase` with `S3VectorsConfiguration` + `AWS::S3Vectors` bucket/index L1s. No custom resource: if the challenger wins, `ManagedKbConstruct` and the Lambda custom resource are deleted (amends invariant #9's scope - the custom-resource rule applies to the *managed*-type KB only).
- Embeddings: **Titan Text Embeddings V2** (the boring default; revisit only on measured failure).
- Answering: **`RetrieveAndGenerate`** with a cheap `eu.` Haiku-class inference profile - one call returns answer + native citations, mirroring the Managed Knowledge Base path's `generateResponse=true` shape, so **no `GenerationPort` resurrection** (ADR-0012 holds) and the challenger adapter stays thin. A Sonnet-class variant may run as a third data point.
- Grounding: **the same `AnswerPolicy`/`ApplyGuardrail` gate as the Managed Knowledge Base path** - the comparison must measure retrieval backends, not policy differences.
- Both adapters log full request/response + token counts from day one.

**Known risk, stated up front:** S3 Vectors is **semantic-only** - no hybrid/keyword search, the exact gap that originally justified going managed (`01_architecture §1`). The challenger is expected to be weaker on exact-identifier and rare-term queries; the DynamoDB exact-lookup tier partially compensates. This is precisely what the side-by-side test measures rather than assumes.

**Consequences:**
- `RetrievalPort` gains its **second production adapter**, making it an honest "real seam" under ADR-0012 for the first time.
- Cost triangle to be settled by measurement: A ≈ `$0.006/query` only if `MANAGED` averages about two underlying retrieves; B ≈ `$0.001` retrieve + Haiku tokens (`~$0.005–0.01/query`) + storage; either is expected to beat the Sonnet-class `CUSTOM` estimate (`~$0.068/query`) that motivated the cost fear, but real bills decide.
- The side-by-side test needs an instrument before it can bind - see the ADR-0002 amendment (judge over real queries; hybrid manual and judge sequencing).
- The stack restructuring that hosts both retrieval candidates is ADR-0016.

## Amendment - 2026-07-13 fact-check against current AWS documentation

Verified before implementation (AWS docs / What's New, checked 2026-07-13; sources recorded in `docs/01_architecture.md` §12):

- **Region caveat resolved:** S3 Vectors is **GA in eu-west-1** (the 2025-12 GA launch included Ireland; 17 further regions were added 2026-03). The remaining proof is the live create/update/delete lifecycle in the target account, not availability.
- **Native provisioning confirmed on the docs side:** CloudFormation `AWS::Bedrock::KnowledgeBase` accepts `Type: S3_VECTORS` + `S3VectorsConfiguration`, and the `AWS::S3Vectors` L1s ship in aws-cdk-lib ≥ 2.260.0 (already installed in this repo). The no-custom-resource shape stands.
- **Challenger constraints (Bedrock KB on S3 Vectors), now documented facts:** semantic-only search confirmed (hybrid search is available only with OpenSearch Serverless); **1 KB custom metadata + 35 metadata keys per vector** (tighter than raw S3 Vectors' 2 KB/50 - Bedrock stores chunk text and hierarchical-chunking context as non-filterable metadata); no `startsWith`/`stringContains` retrieval filters; float32 embeddings only (Titan V2 binary mode unavailable).
- **Accepted handicap - no reranking in eu-west-1:** Bedrock reranker models (Amazon Rerank 1.0, Cohere Rerank 3.5) are **not available in eu-west-1**, while the Managed Knowledge Base includes a built-in managed reranker at no extra cost. The challenger therefore competes as raw semantic retrieval + the DynamoDB exact-lookup tier. Reranking via eu-central-1 would breach invariant #1 (eu-west-1 only) and is **not** the default; revisit only as an explicit decision if the challenger loses narrowly on ranking quality.
- **Residency note on the `eu.` Haiku profile:** cross-region inference profiles route requests (and abuse-detection storage) across EU destination regions - data leaves eu-west-1 while staying in the EU geography. Before implementation, decide whether that satisfies invariant #1's intent, or verify in-region Haiku 4.5 invocation in eu-west-1 instead (Phase 0 item, `docs/09`).
- **Managed-KB Confluence connector (affects ticket #12, not this comparison):** AWS now documents **7 native Managed KB connectors including Confluence with a built-in multimodal parser**. This does not change this ADR - the challenger ingests via S3, so the shared S3 evidence spine remains required for a fair comparison - but the managed Confluence connector's multimodal behavior must be verified before anyone builds a custom Confluence exporter.

## Amendment - 2026-11-18 - hybrid-search stores and connector count

Two statements in the 2026-07-13 amendment are out of date. The text above stays as written.

- **Hybrid search.** "Hybrid search is available only with OpenSearch Serverless" is wrong. AWS
  documents hybrid search for Knowledge Bases on Amazon RDS, OpenSearch Serverless and MongoDB
  vector stores that contain a filterable text field. S3 Vectors is not on the list, so a
  Knowledge Base on S3 Vectors is still semantic-only. Source:
  [Knowledge Base search configuration](https://docs.aws.amazon.com/bedrock/latest/userguide/kb-test-config.html),
  fetched 2026-11-18. Raw S3 Vectors also has native full-text and hybrid search on `ENHANCED`
  indexes, but the Knowledge Base does not use it. Source:
  [S3 Vectors hybrid search](https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors-hybrid-search.html),
  fetched 2026-11-18.
- **Managed Knowledge Base connectors.** "7 native Managed KB connectors" is now 12: S3, Box,
  Confluence Cloud, Confluence Data Center, SharePoint Online, Google Drive, OneDrive, Salesforce,
  ServiceNow, Zendesk, Web Crawler and Custom. Source:
  [Create a Managed Knowledge Base](https://docs.aws.amazon.com/bedrock/latest/userguide/kb-managed-create.html),
  fetched 2026-11-18.
