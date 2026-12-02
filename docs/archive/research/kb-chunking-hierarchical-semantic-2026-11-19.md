# Knowledge Base chunking: hierarchical, semantic or both

> **Closed: D-128 and ADR-0021. Chunking is `SEMANTIC`.** This page is an archived record.

We read every source below on 2026-11-19. Repo files: `AGENTS.md` ("One-way doors"),
`infra/constructs/s3-vectors-kb-construct.ts`, D-22, D-25, D-44 and D-126 in `docs/decision-log.md`,
(deleted 2026-12-02: `confluence-rendered-html-vs-markdown-2026-11-19.md`). AWS skill: `amazon-bedrock`
(AWS docs MCP). We changed no code and no AWS state.

Owner, 2026-11-19 (1): "I think we need hierarchical and semantic chunking. Can we do both? Including
parts of the parent, but also semantic chunking. We shouldn't have fixed size now."

Owner, 2026-11-19 (2): "Research semantic chunking. I think that might be good, as long as we can
have an overlap if needed."

## Verdict

**Use `SEMANTIC` chunking on both data sources. Keep the vector index. Do not use hierarchical.**

Settings: `maxTokens: 512`, `bufferSize: 1`, `breakpointPercentileThreshold: 95`.

1. **We cannot have both on 1 data source.** `chunkingStrategy` takes exactly 1 value:
   `FIXED_SIZE | NONE | HIERARCHICAL | SEMANTIC`. No combined value exists.
2. **AWS advises against hierarchical on S3 Vectors.** The chunking page says so in plain words
   (quote in section 3). The parent text goes into vector metadata.
3. **Semantic chunking has no overlap setting.** `bufferSize` only changes how Bedrock finds
   boundaries. The chunk text does not repeat across chunks (section 2).
4. **If we need true overlap, add a post-chunking Lambda.** It can prepend the end of the previous
   chunk, or the heading path, to each chunk. Decide this now: adding it later replaces the data
   source again. Our recommendation is to start without it and measure with the eval set.
5. **The index stays.** Semantic chunking adds no metadata key. `AMAZON_BEDROCK_TEXT` and
   `AMAZON_BEDROCK_METADATA` are already non-filterable (D-22). Only the 2 data sources are replaced.
6. **Cost is small.** The first full ingestion costs about 10 USD in embeddings `[VERIFY]` (section 6).

Terms used on this page:

- **Data source** is the `AWS::Bedrock::DataSource` that reads 1 S3 prefix. We have 2: `gitlab/` and `confluence/`.
- **Buffer** is the window of sentences that Bedrock embeds to compare 1 sentence with the next.
- **Breakpoint** is a place between 2 sentences where Bedrock starts a new chunk.
- **Post-chunking Lambda** is a Lambda that Bedrock calls after it chunks a file and before it embeds the chunks.

## 1. Comparison

| | Fixed size (today) | Semantic (recommended) | Hierarchical | Custom Lambda (`NONE` + Lambda) |
|---|---|---|---|---|
| Where it splits | Every 512 tokens | Between sentences that differ most in meaning | Parent every N tokens, child every M tokens | Where our code says (for example, at Markdown headings) |
| Overlap | `overlapPercentage` (20 % today) | **None.** `bufferSize` is not overlap | `overlapTokens`, absolute, in both layers | Our code |
| What retrieval returns | The chunk | The chunk | The **parent** in place of the child; fewer results | The chunk |
| S3 Vectors fit | Proven live (D-22) | No AWS warning; no new key | "Not recommended" by AWS | Chunk metadata counts toward the 1 KB cap |
| Extra ingestion cost | None | Embedding calls on sentence buffers | None | Lambda time; intermediate S3 bucket |
| Code we own | 5 lines of config | 5 lines of config | 5 lines of config | A Lambda, its tests, a second bucket, IAM |
| Fit with owner ask | No | Semantic: yes. Overlap: only with a Lambda | Parent context: yes. Semantic: no | Both, but we write and maintain the chunker |

API ranges, from the Bedrock API reference:

- `SemanticChunkingConfiguration`: `maxTokens` 1 to 8,192; `bufferSize` 0 to 1; `breakpointPercentileThreshold` 50 to 99. All 3 are required.
- `HierarchicalChunkingConfiguration`: `levelConfigurations` "Fixed number of 2 items", each `maxTokens` 1 to 8,192; `overlapTokens` minimum 1.

### Documented ways to get "semantic boundaries plus parent context"

1. **Semantic only.** Config change. No parent context.
2. **Semantic plus a post-chunking Lambda.** Bedrock chunks by meaning, then our Lambda edits each chunk
   before embedding. The Lambda can prepend the document title, the heading path, or the last
   sentences of the previous chunk. This is the closest documented way to "semantic plus parent".
3. **Hierarchical only.** Parent context, but fixed token boundaries. AWS advises against it on S3 Vectors.
4. **`NONE` plus our own chunker in a Lambda.** We split at Markdown headings and keep a parent
   section in metadata. This is a heading-based hierarchy that we build and maintain.
5. **Advanced parsing** (foundation-model or Data Automation parser). It changes parsing, not chunking.
   It costs per token or per page. The confluence research (section 3) rejected it for `.html`.
   It does not give parent context.

Option 2 is the only way to get semantic boundaries and some parent text from Bedrock features alone.

## 2. Semantic chunking and overlap

What Bedrock offers, quoted from the API reference (`SemanticChunkingConfiguration`):

> "With semantic chunking, each sentence is compared to the next to determine how similar they are.
> You specify a threshold in the form of a percentile, where adjacent sentences that are less similar
> than that percentage of sentence pairs are divided into separate chunks. For example, if you set
> the threshold to 90, then the 10 percent of sentence pairs that are least similar are split. [...]
> These chunks are further split if they exceed the max token size."

> "You must also specify a buffer size, which determines whether sentences are compared in isolation,
> or within a moving context window that includes the previous and following sentence. For example,
> if you set the buffer size to `1`, the embedding for sentence 10 is derived from sentences 9, 10,
> and 11 combined."

From the chunking guide (`kb-chunking.html`):

> "Buffer size: For a given sentence, the buffer size defines the number of surrounding sentences to
> be added for embeddings creation. [...] This parameter can influence how much text is examined
> together to determine the boundaries of each chunk"

**Is there true overlap?** No. The 3 parameters are `maxTokens`, `bufferSize` and
`breakpointPercentileThreshold`. None of them repeats text across chunks. The buffer only affects the
embeddings that Bedrock uses to find breakpoints. No AWS page says that the stored chunk includes the
buffer sentences. We found no overlap field in the API, CloudFormation or the guide `[VERIFY]` (check
2 adjacent chunks of 1 dev document after the first ingestion).

**Do we need overlap with semantic chunking?** Less than with fixed size. Fixed size cuts in the middle
of a sentence or a list, so overlap repairs the cut. Semantic chunking cuts between sentences, at the
places where the topic changes most. Our assumption: the loss at a semantic breakpoint is smaller.
The eval set must confirm it `[VERIFY]`.

**The closest documented way to get overlap: a post-chunking Lambda.** Quotes from
`kb-custom-transformation.html`:

> "Alternatively, you may want to specify chunk-level metadata, while having the knowledge base apply
> one of the natively supported chunking strategies. In this case, select one of the pre-defined
> chunking strategies [...] while providing a reference to your Lambda function and S3 bucket. In this
> case, the knowledge base will store parsed and pre-chunked files in the pre-defined S3 bucket, before
> calling your Lambda function"

The file contract has `"fileContents": [{ "contentBody": "...", "contentType": "string", "contentMetadata": {...} }]`.
The CDK reference says: "You can use the Lambda function to customize how chunks are split, and the
metadata for each chunk." So the Lambda can rewrite `contentBody`. An AWS blog (Taxbit, AWS ML blog)
used `SEMANTIC` plus a `POST_CHUNKING` Lambda to prepend the H1 title and lead paragraph to each chunk.

What the Lambda would do:

1. Read each `contentBatches` object from the intermediate bucket.
2. For chunk N, prepend the last 1 or 2 sentences (about 50 to 100 tokens) of chunk N-1.
3. Write the batch back and return the same keys.

Limits and risks:

- The chunk order inside a batch, and whether 1 file can span 2 batches, are not documented `[VERIFY]`.
- `maxTokens` caps the chunk before the Lambda. The prepended text makes the chunk larger. Titan V2
  takes up to 8,192 tokens, so 512 + 100 fits.
- Any `contentMetadata` we add counts toward the 1 KB custom metadata cap (D-25, D-44). Text in
  `contentBody` does not.
- The blog says: "Amazon Bedrock requires the transformation's intermediate storage to be a separate
  bucket from the data source bucket" and "enabling a custom transformation on an existing data source
  forces a replacement". Those are blog statements, not doc statements `[VERIFY]`.
- Cost: about 1 Lambda invocation per batch, plus a second S3 bucket. Small. Code: about 60 lines
  plus tests, and IAM for `lambda:InvokeFunction` and the bucket.

## 3. S3 Vectors constraints (quotes)

**Hierarchical**, chunking guide (`kb-chunking.html`):

> "Hierarchical chunking is not recommended when using S3 vector bucket as your vector store. When
> using high number of tokens for chunking (over 8000 tokens combined), you may run into metadata size
> limitations."

**Hierarchical**, KB setup page (`knowledge-base-setup.html`, "Using Amazon S3 Vectors"):

> "When using very high token counts with hierarchical chunking in Amazon Bedrock Knowledge Bases, you
> can exceed the maximum metadata size limits as parent-child chunk relationships and hierarchical
> context are stored as non-filterable metadata in Amazon S3 Vectors. The broader context that Amazon
> Bedrock Knowledge Bases attaches for tables and figures in parsed markdown content is stored the same
> way, and can reach the same limit under any chunking strategy that sets a maximum token limit."

**Custom metadata cap**, same page:

> "When using Amazon S3 Vectors with Amazon Bedrock Knowledge Bases, you can attach up to 1 KB of custom
> metadata (including both filterable and non-filterable metadata) and 35 metadata keys per vector."

> "If the metadata exceeds these limits, the ingestion job will throw an exception when populating the
> vector index."

**Raw S3 Vectors limits** (`s3-vectors-limitations.html`):

> "Total metadata per vector: Up to 100 KB on `ENHANCED` indexes, 40 KB on `CLASSIC` indexes"
> "Total metadata keys per vector: Up to 50"
> "Filterable metadata per vector: Up to 2 KB"
> "Non-filterable metadata keys per vector index: Up to 10"

**Non-filterable keys for parsed tables and figures** (`kb-chunking.html`):

> "When you use S3 vector bucket as your vector store, this context counts toward the metadata size
> limit for each vector. When you create the vector index, add `AMAZON_BEDROCK_TEXT` and
> `AMAZON_BEDROCK_METADATA` as non-filterable metadata keys."

What this means for us:

- Our index already lists `AMAZON_BEDROCK_TEXT`, `AMAZON_BEDROCK_METADATA`, `url`, `title`, `commit`
  as non-filterable (5 of 10). Semantic chunking needs no new key. **The index is not replaced.**
- The dev index is `ENHANCED` (100 KB per vector), read live 2026-11-18
  (`docs/research/bedrock-guardrail-rerank-s3vectors-2026-11-18.md` section 3). A production bucket made
  after 2026-09-30 is `ENHANCED` by default `[VERIFY at the production deploy]`.
- A 512-token chunk is about 2 KB of text. Table context is capped at 10,000 characters by Bedrock.
  Both fit well under 40 KB.
- The 1 KB / 35-key cap is for **custom** metadata (our metadata file). Chunk text and Bedrock's own keys are
  not custom metadata `[VERIFY]`. Semantic chunking does not change our metadata file.
- Hierarchical stores parent text as non-filterable metadata. A 1,500-token parent is about 6 KB. It
  would fit, but AWS still says "not recommended". Which key holds it is not documented `[VERIFY]`.

## 4. Query time

**Hierarchical** (`kb-chunking.html`):

> "During retrieval, the system initially retrieves child chunks, but replaces them with broader
> parent chunks so as to provide the model with more comprehensive context."

> "Since child chunks get replaced by parent chunks during retrieval, the returned number of results
> might be less than the requested amount."

- Our `numberOfResults` is 12 (`deployment/production.json`). With hierarchical, children of 1 parent
  collapse into 1 result, so we would get fewer than 12.
- Each result is a whole parent (for example, 1,500 tokens). 12 parents is about 18,000 input tokens,
  versus about 6,000 today. Generation cost rises about 3 times `[VERIFY]`.
- Citations in `RetrieveAndGenerate` and in our Converse path would quote the parent text, not the
  matching child. Not documented in detail `[VERIFY]`.

**Semantic.** Retrieval returns the matching chunk. `numberOfResults` behaves as today. One exception
applies to every strategy with a token limit: for tables and figures, "a matching chunk is replaced with
this broader context, and chunks that share the same context are returned as a single result"
(`kb-chunking.html`). That already applies to our HTML today.

## 5. Fit with our inputs (default parser)

- GitLab: `.md` files only (`ingestion/gitlab_export/gitlab_client.py`, `MARKDOWN_EXTENSIONS = (".md",)`).
- Confluence: rendered HTML, `.html` (D-126).
- We set no `parsingConfiguration`, so the default parser runs. AWS: the default parser "doesn't incur
  any usage charges" (SageMaker Unified Studio KB page; Bedrock FAQ: "available at no additional cost").

What the docs say about structure:

- `kb-chunking.html` treats ".md" files and "content converted from HTML" as Markdown.
- Same page, fixed size: "The chunker respects logical document boundaries (such as pages or sections)
  and does not merge content across these boundaries". This note is on fixed size. Whether semantic
  chunking also respects sections is not documented `[VERIFY]`.
- So the parser keeps headings as Markdown text in the chunk (for example `## Install`) `[VERIFY]`.
  Semantic chunking does not use headings as rules. It compares sentence meaning. A heading usually
  starts a new topic, so it often lands at a breakpoint, but there is no guarantee.
- Code blocks and lists have few sentence ends. Semantic chunking may treat a long code block as 1
  "sentence" and split it only at `maxTokens` `[VERIFY]`.

Why these settings:

- **`maxTokens: 512`.** Same ceiling as today, so the answer prompt size and the eval baseline stay
  comparable. Our docs are technical how-to pages with short sections. Titan V2 takes 8,192 tokens,
  so there is room to raise it later.
- **`bufferSize: 1`.** Markdown and HTML pages have many short lines: list items, table cells, headings.
  1 short line alone gives a weak embedding and random breakpoints. A window of 3 sentences is more
  stable. This is the API example value. It costs about 3 times the tokens of `bufferSize: 0` (section 6).
- **`breakpointPercentileThreshold: 95`.** A higher value splits only at the strongest topic changes,
  so chunks are fewer and larger ("A higher threshold results in fewer chunks and typically larger
  average chunk size"). With a 512 cap, large is good: it keeps a section together. 95 is the value in
  AWS examples `[VERIFY]`. Tune it with the eval set: 90 if chunks mix topics, 99 if they are too small.

## 6. Cost

Corpus estimate (no measurement exists; NFR-SCALE-06 has "No stated target"):

| Source | Count | Assumption | Tokens |
|---|---|---|---|
| GitLab | about 960 projects | 20 `.md` files of 1,500 tokens each `[VERIFY]` | about 29 M |
| Confluence | 127 spaces | 500 pages of 1,500 tokens each `[VERIFY]` | about 95 M |
| Total | | | about 125 M |

Titan Text Embeddings V2: "$0.02" per million tokens (AWS ML blog, Titan V2 launch; US price;
eu-west-1 `[VERIFY]` on the Bedrock pricing page).

| Strategy | Tokens embedded (first full ingestion) | Cost |
|---|---|---|
| Fixed 512 / 20 % (today) | about 125 M x 1.2 = 150 M | about 3 USD |
| Semantic, `bufferSize: 0` | about 125 M (sentences) + 125 M (chunks) = 250 M | about 5 USD |
| Semantic, `bufferSize: 1` | about 375 M (3-sentence windows) + 125 M (chunks) = 500 M | about 10 USD |
| Hierarchical 1,500 / 300 | about 125 M (children only; parents are not embedded) | about 3 USD |

- AWS: "There are additional costs to using semantic chunking due to its use of a foundation model."
  The page does not name the model. We assume it is the KB embedding model `[VERIFY]`.
- Daily syncs embed only changed documents, so the steady cost is a small part of this.
- Throttling: semantic chunking makes about 3 to 4 times more embedding calls. A first sync can take
  longer `[VERIFY]` against the Titan V2 quota in eu-west-1.

## 7. Migration

What changes:

- `ChunkingConfiguration` has "Update requires: Replacement" (CloudFormation `AWS::Bedrock::DataSource`).
  Both data sources are replaced. The KB and the index are not.
- CloudFormation creates the new resource first, then deletes the old one. Both have the name
  `${knowledgeBaseName}-s3-${suffix}` today. A data source name is unique in its KB `[VERIFY]`, so the
  create can fail with a conflict, the same class as the D-22 409. Fix: change the name, for example
  `${knowledgeBaseName}-s3-${suffix}-sem`.
- `dataDeletionPolicy: 'DELETE'` on the old data source removes its vectors when it is deleted `[VERIFY]`.
- The exporters get the new IDs through `kb.dataSourceIds` (`infra/ingestion-stack.ts`), so the IDs
  update with the deploy.

Steps:

1. Test first. Change the pin in `tests/fitness/stack-ownership.fitness.test.ts` (test "IngestionStack
   has one single-prefix data source per indexed prefix") to `ChunkingStrategy: 'SEMANTIC'` and
   `SemanticChunkingConfiguration: { MaxTokens: 512, BufferSize: 1, BreakpointPercentileThreshold: 95 }`.
   Add a check for the new data source name. Run it: it must fail.
   A fitness test changes only with an ADR (AGENTS.md rule 9), so record the ADR or amendment too.
2. In `infra/constructs/s3-vectors-kb-construct.ts`, set `chunkingStrategy: 'SEMANTIC'` and
   `semanticChunkingConfiguration`, and add the `-sem` name suffix. Update the comments that say
   "Fixed 512 tokens / 20% overlap". The test passes.
3. Run the green checkpoint (tests, lint, typecheck, `mkdocs build --strict`).
4. Dev: run `cdk diff`. Expect 2 data-source replacements and no KB or index replacement. If the diff
   shows a KB or index replacement, stop. Then deploy. If the deploy fails with a 409, use the D-22 path
   (`cdk destroy` and deploy again). Dev has almost no data.
5. Dev: start 1 ingestion per data source. Check the `KbDocumentIngestionFailures` metric is 0.
6. Dev: read 2 adjacent chunks of 1 document (`[VERIFY]` in section 2: no overlap, headings kept).
7. Run the eval set. Compare with the fixed-size baseline.
8. Production has never synced. Deploy the new config before the first sync. No migration of data.
9. Add a decision-log entry (one-way door changed, D-22). Update the docs that say "512 tokens / 20 %":
   `docs/system/architecture.md`, `docs/system/services.md`, `docs/system/diagrams.md`,
   `docs/system/functional-requirements.md`, `docs/requirements.md`, `docs/14_rag_quality_roadmap.md`.

If the owner also wants the overlap Lambda, add it in the same change (one replacement, not two).
That adds a Lambda, a second S3 bucket, IAM and tests.

## 8. Sources

- How content chunking works for knowledge bases: https://docs.aws.amazon.com/bedrock/latest/userguide/kb-chunking.html
- `ChunkingConfiguration`: https://docs.aws.amazon.com/bedrock/latest/APIReference/API_agent_ChunkingConfiguration.html
- `SemanticChunkingConfiguration`: https://docs.aws.amazon.com/bedrock/latest/APIReference/API_agent_SemanticChunkingConfiguration.html
- `HierarchicalChunkingConfiguration`: https://docs.aws.amazon.com/bedrock/latest/APIReference/API_agent_HierarchicalChunkingConfiguration.html
- `HierarchicalChunkingLevelConfiguration`: https://docs.aws.amazon.com/bedrock/latest/APIReference/API_agent_HierarchicalChunkingLevelConfiguration.html
- Custom transformation: https://docs.aws.amazon.com/bedrock/latest/userguide/kb-custom-transformation.html
- KB vector store prerequisites (S3 Vectors): https://docs.aws.amazon.com/bedrock/latest/userguide/knowledge-base-setup.html
- S3 Vectors limitations: https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors-limitations.html
- CloudFormation `VectorIngestionConfiguration`: https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-properties-bedrock-datasource-vectoringestionconfiguration.html
- CloudFormation `ChunkingConfiguration`: https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-properties-bedrock-datasource-chunkingconfiguration.html
- Default parser cost: https://docs.aws.amazon.com/sagemaker-unified-studio/latest/userguide/kb-chunking-parsing.html and https://aws.amazon.com/bedrock/faqs/
- Advanced parsing and chunking launch (hierarchical recommended values 1,500 / 300): https://aws.amazon.com/blogs/machine-learning/amazon-bedrock-knowledge-bases-now-supports-advanced-parsing-chunking-and-query-reformulation-giving-greater-control-of-accuracy-in-rag-based-applications/
- Taxbit (semantic plus post-chunking Lambda): https://aws.amazon.com/blogs/machine-learning/taxbit-assist-a-grounded-role-aware-ai-agent-on-amazon-bedrock-agentcore/
- Titan V2 price: https://aws.amazon.com/blogs/machine-learning/get-started-with-amazon-titan-text-embeddings-v2-a-new-state-of-the-art-embeddings-model-on-amazon-bedrock/
