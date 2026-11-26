# ADR-0021 - Semantic chunking on both Knowledge Base data sources

- **Status:** accepted; deployed to dev 2026-11-25 (D-128).
- **Supersedes:** the fixed-size chunking choice (`FIXED_SIZE`, 512 tokens, 20 % overlap) of the
  S3 Vectors build design (D-22).
- **Amends:** [ADR-0017](0017-owner-selects-s3-vectors-two-stack-target.md) (the data sources of the
  Knowledge Base). The index, the Knowledge Base and the embedding model do not change.
- **Decision log:** [D-128](../decision-log.md#d-128).
- **Evidence:** `docs/research/kb-chunking-hierarchical-semantic-2026-11-19.md`.

## Context

Fixed-size chunking cuts every 512 tokens, also in the middle of a sentence, a list or a code block.
The owner asked for hierarchical and semantic chunking, with an overlap "if needed".
`chunkingStrategy` takes exactly 1 value (`FIXED_SIZE | NONE | HIERARCHICAL | SEMANTIC`), so 1 data
source cannot use both. Chunking is a one-way door: in CloudFormation, `ChunkingConfiguration` is
"Update requires: Replacement".

## Decision

Both data sources (`gitlab/`, `confluence/`) use `SEMANTIC` chunking:

- `maxTokens: 512`: the same ceiling as before, so the prompt size stays comparable.
- `bufferSize: 1`: Bedrock embeds a window of 3 sentences to find a breakpoint.
- `breakpointPercentileThreshold: 95`: Bedrock splits only at the 5 % least similar sentence pairs.

No overlap and no post-chunking Lambda. Semantic chunking has no overlap setting; `bufferSize` changes
only how Bedrock finds breakpoints.

Each data source name gets the suffix `-sem` (`rag-s3v-kb-s3-gitlab-sem`,
`rag-s3v-kb-s3-confluence-sem`). CloudFormation creates the replacement before it deletes the old
resource. With the old name, the create can conflict with the old data source (the D-22 class of
409). A later chunking change must change the suffix again.

Pinned by `tests/fitness/stack-ownership.fitness.test.ts` ("IngestionStack has one single-prefix data
source per indexed prefix"): strategy, the 3 values and the names.

## Alternatives

1. **Keep fixed size (512, 20 %).** Rejected by the owner: "We shouldn't have fixed size now."
2. **Hierarchical.** Rejected. AWS: "Hierarchical chunking is not recommended when using S3 vector
   bucket as your vector store." Retrieval returns the parent, so fewer than 12 results and about 3
   times the input tokens `[VERIFY]`. It also splits at fixed token counts, not by meaning.
3. **Semantic plus a post-chunking Lambda that adds overlap.** Rejected for now. It adds a Lambda, a
   second S3 bucket, IAM and tests. Adding it later replaces the data sources again. The owner said
   to start without it.

## Consequences

- `cdk synth` before and after differs only in the 2 `AWS::Bedrock::DataSource` resources (name and
  `VectorIngestionConfiguration`). The vector index (1024, cosine, float32, the 5
  `nonFilterableMetadataKeys`) and the Knowledge Base do not change.
- Old vectors: `dataDeletionPolicy` stays `DELETE`. AWS: `DELETE` "deletes all data when you delete
  your data source, but doesn't delete the vector store itself". In dev (`UpdateReplacePolicy:
  Delete`) CloudFormation deletes the old data sources at the end of the update, so their vectors
  leave the index. The new data sources are empty until the next ingestion job. If a delete fails,
  the old data source shows `DELETE_UNSUCCESSFUL` with `failureReasons`.
- In production the data sources have `UpdateReplacePolicy: Retain`. A replacement there would keep
  the old data source and its vectors in the same index. Production has never deployed, so its first
  deploy creates the semantic data sources directly. If a production stack exists before this
  change ships, delete each old data source by hand (`DeleteDataSource`) after the deploy.
- Cost: semantic chunking calls a model to find breakpoints. A first full ingestion costs about 10 USD
  in embeddings for the estimated corpus `[VERIFY]` (research section 6). Dev is near 0 USD: its
  corpus bucket held 0 objects on 2026-11-19 (D-127).
- Open checks at the first dev ingestion: the job reports 0 failed documents, and 2 adjacent chunks
  of 1 document show no repeated text (research section 2).

## Update - 2026-11-25 - dev deployed

Dev deployed on 2026-11-25 with the `-sem` data sources (`infra/constructs/s3-vectors-kb-construct.ts`). The dev corpus is still empty (the GitLab token returns 401), so the open checks above have not run. The cost figure stays `[VERIFY]`.

## Update 2026-11-26

The dev Knowledge Base now holds the 11 sample pages (ingestion job `KQTPTW08QN`: 11 indexed, 0 failed), chunked with semantic chunking. The 2 open checks above (0 failed documents, no repeated text between adjacent chunks): status unrecorded. The real GitLab source still gets HTTP 401.
