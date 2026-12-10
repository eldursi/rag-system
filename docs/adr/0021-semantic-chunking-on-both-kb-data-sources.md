# ADR-0021 - Semantic chunking on both Knowledge Base data sources

- **Status:** accepted
- **Date:** 2026-11-19
- **Decision:** Both Knowledge Base data sources (`gitlab/` and `confluence/`) use `SEMANTIC` chunking with 512 maximum tokens, buffer size 1 and breakpoint percentile threshold 95.
- **Decided by:** owner

## Context

Chunking is the step where the Knowledge Base splits each document into pieces and embeds each piece as one vector. The Knowledge Base has 2 data sources, one per indexed prefix: `gitlab/` and `confluence/`. Evidence: `docs/archive/research/kb-chunking-hierarchical-semantic-2026-11-19.md`.

Bedrock offers several chunking strategies. Fixed-size chunking (`FIXED_SIZE`) splits at a fixed token count (512 tokens, 20 % overlap), so a split can fall in the middle of a thought. Our documentation is split into sections by meaning, so chunks that follow those sections keep each answer's evidence together.

Chunking cannot change in place. In CloudFormation, `ChunkingConfiguration` is "Update requires: Replacement". The fixed Knowledge Base name then fails with a 409 if the replacement data source keeps the old name (the D-22 class of 409). The chunking choice must therefore be right before the first deploy, because each later change replaces the data sources.

## Decision

Both data sources use `SEMANTIC` chunking (`infra/constructs/s3-vectors-kb-construct.ts`):

- `maxTokens: 512`: the ceiling stays at the fixed-size value, so the prompt size stays comparable.
- `bufferSize: 1`: Bedrock embeds a window of 3 sentences to find a breakpoint.
- `breakpointPercentileThreshold: 95`: Bedrock splits only at the 5 % least similar sentence pairs.

Each data source name carries the suffix `-sem` (`rag-s3v-kb-s3-gitlab-sem`, `rag-s3v-kb-s3-confluence-sem`). A later chunking change must change the suffix again, or the replacement collides with the old name.

`tests/architecture/stack-ownership.architecture.test.ts` ("IngestionStack has one single-prefix data source per indexed prefix") pins the strategy, the 3 values and the names.

There is no overlap setting and no post-chunking Lambda. Adjacent chunks can still repeat a sentence (see Consequences).

We considered fixed-size chunking. We did not choose it because fixed-size chunks cut across the sections that our documentation is split into.

We considered hierarchical chunking. We did not choose it because AWS states "Hierarchical chunking is not recommended when using S3 vector bucket as your vector store", and because it splits at fixed token counts, not by meaning.

We considered semantic chunking plus an overlap Lambda. We did not choose it because it adds a Lambda, a second bucket, IAM and tests, and adding it later replaces the data sources again.

## Consequences

- The vector index (1024, cosine, float32, the 5 `nonFilterableMetadataKeys`) and the Knowledge Base do not change with the chunking strategy.
- `dataDeletionPolicy` is `DELETE`: deleting a data source deletes its vectors, not the vector store.
- In production the data sources have `UpdateReplacePolicy: Retain`. A replacement there keeps the old data source and its vectors in the index. Delete each old data source by hand (`DeleteDataSource`) after the deploy.
- Cost: semantic chunking calls a model to find breakpoints. A first full ingestion of the estimated corpus costs about 10 USD in embeddings `[VERIFY: needs the bill after the first full ingestion]`.
- Adjacent chunks of 1 document can repeat text. A live check on the dev index (`ListVectors`) found 14 pages as 31 vectors. In page 98004 "Auth token lifetimes", 2 chunks both hold "Refresh tokens live for 30 days and rotate on every use." and the heading "Token types", and 2 other chunks both hold the title and owner row. 8 of 33 same-page chunk pairs share a 60-character run. The real GitLab source still returns HTTP 401.
- Every later chunking change replaces the data sources and needs a new suffix.
- We revisit this decision if retrieval quality shows that repeated text between chunks hurts answers, which would make an overlap Lambda worth its cost.
