# ADR-0021 - Semantic chunking on both Knowledge Base data sources

- **Status:** accepted; deployed to dev 2026-11-25 ([D-128](../decision-log.md#d-128)).
- **Supersedes:** fixed-size chunking (`FIXED_SIZE`, 512 tokens, 20 % overlap) from the S3 Vectors build (D-22).
- **Evidence:** `docs/archive/research/kb-chunking-hierarchical-semantic-2026-11-19.md`.

## Rule today

Both data sources (`gitlab/`, `confluence/`) use `SEMANTIC` chunking (`infra/constructs/s3-vectors-kb-construct.ts`):

- `maxTokens: 512`: the same ceiling as before, so the prompt size stays comparable.
- `bufferSize: 1`: Bedrock embeds a window of 3 sentences to find a breakpoint.
- `breakpointPercentileThreshold: 95`: Bedrock splits only at the 5 % least similar sentence pairs.

There is no overlap setting and no post-chunking Lambda. Adjacent chunks can still repeat a sentence (see Live checks).

**A one-way door.** In CloudFormation, `ChunkingConfiguration` is "Update requires: Replacement". So each data source
name carries the suffix `-sem` (`rag-s3v-kb-s3-gitlab-sem`, `rag-s3v-kb-s3-confluence-sem`). A later chunking
change must change the suffix again, or the replacement collides with the old name (the D-22 class of 409).

`tests/architecture/stack-ownership.architecture.test.ts` ("IngestionStack has one single-prefix data source per indexed
prefix") pins the strategy, the 3 values and the names.

## Alternatives

1. **Keep fixed size.** Rejected by the owner: "We shouldn't have fixed size now."
2. **Hierarchical.** Rejected. AWS: "Hierarchical chunking is not recommended when using S3 vector bucket as your
   vector store." It also splits at fixed token counts, not by meaning.
3. **Semantic plus an overlap Lambda.** Rejected for now. It adds a Lambda, a second bucket, IAM and tests, and adding
   it later replaces the data sources again.

## Consequences

- The vector index (1024, cosine, float32, the 5 `nonFilterableMetadataKeys`) and the Knowledge Base do not change.
- `dataDeletionPolicy` stays `DELETE`: deleting a data source deletes its vectors, not the vector store.
- In production the data sources have `UpdateReplacePolicy: Retain`. A replacement there keeps the old data source
  and its vectors in the index; delete each old data source by hand (`DeleteDataSource`) after the deploy.
- Cost: semantic chunking calls a model to find breakpoints. A first full ingestion of the estimated corpus costs
  about 10 USD in embeddings `[VERIFY: needs the bill after the first full ingestion]`.
- Live checks: the dev Knowledge Base holds 14 pages as 31 vectors (live dev, 2026-12-03, `ListVectors`). 2 adjacent
  chunks of 1 document can repeat text (live dev, 2026-12-03, `ListVectors` on the dev index, 31 vectors from 14 pages):
  in page 98004 "Auth token lifetimes", 2 chunks both hold "Refresh tokens live for 30 days and rotate on every use."
  and the heading "Token types", and 2 other chunks both hold the title and owner row. 8 of 33 same-page chunk pairs
  share a 60-character run. The real GitLab source still returns HTTP 401.

## History

- 2026-11-19: decided; replaced fixed-size chunking (D-128).
- 2026-11-25: deployed to dev with the `-sem` data sources.
- 2026-11-26: the 11 sample pages were indexed with semantic chunking.
