# ADR-0017 - The engine is a Knowledge Base on our own S3 vector bucket, in 2 stacks

- **Status:** accepted (owner decision, 2026-07-14). Rewritten 2026-11-27 to state the current rule.
- **Supersedes:** the bake-off gate of ADR-0015 (archived:
  [ADR-0015](../archive/adr/0015-challenger-classic-kb-s3-vectors-bakeoff-decides.md)).

## Rule today

**The engine.** A classic `VECTOR` Bedrock Knowledge Base with `S3_VECTORS` storage and Titan Text Embeddings V2.
We own the S3 vector bucket and index. It is built in 2 stacks (ADR-0016), declared as native CloudFormation.

**The 1 answer path: Converse with hybrid search.** The query Lambda calls S3 Vectors `QueryVectors` itself
for hybrid (full-text plus semantic) retrieval, then 1 Bedrock `Converse` call with the input-output guardrail, then
`AnswerPolicy` (ADR-0008). Follow-up questions keep their context in the `ConversationTable`
([D-180](../decision-log.md#d-180)).

- The Knowledge Base APIs (`Retrieve`, `RetrieveAndGenerate`) offer no hybrid search on S3 Vectors. That is why the
  Lambda calls `QueryVectors` directly. D-235 removed the separate semantic retrieval option.
- **No rollback path.** The `RetrieveAndGenerate` rollback was deleted ([D-203](../decision-log.md#d-203)). To undo
  a change, deploy an earlier commit.
- **Rerank (amended 2026-12-04, [D-289](../decision-log.md#d-289)):** the reranker is on in a deploy that sets context
  `rerankerModelArn` (Amazon Rerank 1.0 in eu-central-1, D-100). Retrieval then fetches `rerankCandidates` passages
  (default 100), Rerank keeps `passagesToModel` (default 20), and Converse gets those 20, most relevant first. This is the
  Anthropic contextual retrieval setup, adopted without our own measurement (owner decision). Without
  `rerankerModelArn`, retrieval returns `numberOfResults` passages (default 12) and no Rerank step runs.
  No reranker model exists in eu-west-1.

**No self-managed fallback.** Bedrock Knowledge Bases chunk, embed and index the corpus. We do not build or keep a
second, self-managed pipeline (chunking, embeddings, vector store) as a contingency. That work is a second product.
This rule moved here from ADR-0001 (retired 2026-12-02; [archive](../archive/adr/0001-early-eval-is-the-risk-control-not-a-self-managed-fallback.md)).

**The exact tier is retired** (amended 2026-12-02, [ADR-0024](0024-three-dynamodb-tables.md)). Hybrid search alone finds Identifiers; there are no "Related pages" links.

**A Managed Knowledge Base is closed** ([D-149](../decision-log.md#d-149)). It keeps its data store "managed
completely by Bedrock", so we could not own the vector store. It reopens only if the owner drops that requirement.

## Why

The reason is owning the vector store, not cost ([D-148](../decision-log.md#d-148)). At about 25 daily users, a
Managed Knowledge Base costs only about 3 to 8 USD a month more. Owning the bucket gives:

1. control: a visible index, hybrid search on our terms and semantic chunking (ADR-0021);
2. EU certainty: Titan Text Embeddings V2 runs in eu-west-1. The AWS page
   [Create a managed knowledge base](https://docs.aws.amazon.com/bedrock/latest/userguide/kb-managed-create.html)
   does not state where its managed embedding model and reranker run (read 2026-12-03);
3. our own conversation store and answer prompt: the Converse path calls the models directly, so nothing
   depends on a Bedrock-managed session.

## Accepted risks

1. **The reranker is in eu-central-1.** The Rerank call leaves eu-west-1 (EU only). A deploy without `rerankerModelArn` gets results in hybrid-score order.
2. **No agentic multi-hop retrieval.** Every path is single pass. Why, and the condition to reopen:
   [D-142](../decision-log.md#d-142).
3. **Metadata cap: 1 KB and 35 keys per vector.** The importer excludes a document at 921 bytes or 30 keys
   (AGENTS.md, "Cannot change in place").
4. **`eu.` inference profiles route across EU Regions.** The data stays in the EU, not strictly in eu-west-1.
5. **No measured comparison happened.** The owner spot check of about 30 real questions has not run: the real
   GitLab source still returned HTTP 401 on 2026-11-26. Dev holds the 11 sample pages.

## History

- 2026-07-14: the owner chose S3 Vectors over a measured bake-off (D-01, D-03).
- 2026-11-18: AWS facts refreshed; the owner confirmed S3 Vectors again. The IP allowlist was deleted (ADR-0019).
- 2026-11-25: the legacy `RagStack` and the Managed Knowledge Base code were deleted (D-109, D-127). The reason
  became owning the vector store (D-148). Managed Knowledge Base closed (D-149). No framework banned by name (D-151).
- 2026-11-26: hybrid search on S3 Vectors closed the old risk "semantic-only retrieval"; the Converse path became
  the default (D-180).
- 2026-11-27: ADR-0015 was archived.
- 2026-11-27: the `RetrieveAndGenerate` rollback was deleted; Converse is the 1 answer path (D-203).
- 2026-12-02: ADR-0001 merged into this page and archived.
