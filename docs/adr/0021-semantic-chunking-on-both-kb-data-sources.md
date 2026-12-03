# ADR-0021 - Semantic chunking on both Knowledge Base data sources

- **Status:** accepted; deployed to dev 2026-11-25 ([D-128](../decision-log.md#d-128)).
- **Supersedes:** fixed-size chunking (`FIXED_SIZE`, 512 tokens, 20 % overlap) from the S3 Vectors build (D-22).
- **Evidence:** `docs/archive/research/kb-chunking-hierarchical-semantic-2026-11-19.md`.

## Rule today

Both data sources (`gitlab/`, `confluence/`) use `SEMANTIC` chunking (`infra/constructs/s3-vectors-kb-construct.ts`):

- `maxTokens: 512`: the same ceiling as before, so the prompt size stays comparable.
- `bufferSize: 1`: Bedrock embeds a window of 3 sentences to find a breakpoint.
- `breakpointPercentileThreshold: 95`: Bedrock splits only at the 5 % least similar sentence pairs.

There is no overlap and no post-chunking Lambda. Semantic chunking has no overlap setting.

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
  about 10 USD in embeddings `[VERIFY]`.
- Open checks: the dev Knowledge Base holds the 11 sample pages (job `KQTPTW08QN`: 11 indexed, 0 failed). Whether 2
  adjacent chunks of 1 document repeat text is not recorded `[VERIFY]`. The real GitLab source still returns HTTP 401.

## History

- 2026-11-19: decided; replaced fixed-size chunking (D-128).
- 2026-11-25: deployed to dev with the `-sem` data sources.
- 2026-11-26: the 11 sample pages were indexed with semantic chunking.
