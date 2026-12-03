---
layout: default
---

<div class="sec i">6 · Indexing</div>

# Phase 2: indexing documents for search

<div class="w-map"><CoreMap focus="index" :step="0" /></div>

<style>.w-map { width: 800px; margin: 0 auto; }</style>

<!--
Now that the documents are in S3, they need to become something we can search by meaning. That is indexing, the bottom right of the map.

In order: the indexing request arrives on SQS, a consumer Lambda starts IndexSource, IndexSource takes over the Source lock and starts a Bedrock Knowledge Base ingestion job. The job reads the documents, splits them into chunks, embeds them with Titan Text Embeddings V2 and writes the vectors into S3 Vectors. IndexSource polls until the job ends, then records the result and releases the lock.

Why a managed Knowledge Base here, when the question path calls the model and the index directly? Because indexing is where the managed service does real work for us: parsing Markdown and HTML, splitting, embedding and writing vectors, all declared as native CloudFormation. At question time the needs are different: hybrid search, our own prompt and our own conversation state, and the Knowledge Base query APIs don't offer hybrid search on S3 Vectors. So Bedrock builds the index, and our code owns the path that reads it.

**If useful:**
- This is what AWS calls an ingestion job. In our terms it is indexing.
- At question time we use the Knowledge Base's embedding model and call `QueryVectors` ourselves; nothing at question time goes through the Knowledge Base.

**Reference (not spoken):**
- Evidence type: project decision (Knowledge Base for indexing, native CloudFormation, D-109); constraint (no HYBRID search type on a Knowledge Base on S3 Vectors, D-180).
- Sources: components/anim/CoreMap.vue (TRACE.index); infra/constructs/index-source-construct.ts; infra/constructs/s3-vectors-kb-construct.ts; ADR-0017; D-109; D-180; D-203; D-235.
-->

---
layout: default
clicks: 9
---

<div class="sec i">6 · Indexing</div>

# We run the job; Bedrock does the indexing

<div style="width: 900px; margin: 18px auto 0"><IndexWalk :step="$clicks" /></div>

<!--
The point of this slide is the split of work. The blue box is ours: a Step Functions state machine called IndexSource. The green box is AWS: a Bedrock Knowledge Base ingestion job. Our code never splits or embeds a document. It starts 1 job, watches it, and records the result. The payment page from the import is waiting in S3, and its import has queued 1 indexing request.

[click] A consumer Lambda reads the request from SQS and starts 1 IndexSource run, named after the source and the import, so a duplicate request starts nothing. AcceptIndexRequest checks the request and takes over the Source lock from the import. The lock is a record in DynamoDB.

[click] StartIngestionJob asks Bedrock to index this source's data source. That's 1 job per run. If the Knowledge Base already has a job running, the start is retried 3 times, 300 seconds apart.

[click] RecordIndexJob writes the job id onto the lock record. If the run dies, a later scheduled import uses that id to check whether the job is still active.

[click] Then we poll: wait 60 seconds, GetJob, check the status, and around again until the job ends.

[click] Meanwhile Bedrock does the actual work. It reads the documents from the corpus bucket, including our edited payment page, and splits each one into chunks. I come back to how it splits on the next slide.

[click] Each chunk goes through Titan Text Embeddings V2, which turns it into a vector of 1,024 numbers. Bedrock writes the vectors into the S3 Vectors index, together with the chunk text and the metadata.

[click] When the job reaches COMPLETE, FAILED or STOPPED, FinaliseResult decides the outcome and hands it back to the Finished? choice.

[click] Only a clean job after a complete import counts: COMPLETE, 0 failed documents, and an import that read everything. Then FinaliseResult records the last complete sync and releases the lock in 1 DynamoDB transaction. The question path reads that record as the index age. Only now is the edited payment page searchable.

[click] Anything else ends in 1 email through Amazon SNS, and the run ends Failed. A failed job releases the lock and sends an email. An uncertain start keeps the lock, and the next scheduled import checks Bedrock and recovers the lock when no job is running.

**If useful:**
- 1 Knowledge Base, `rag-s3v-kb`, with 2 S3 data sources, `gitlab/` and `confluence/`. AWS allows 1 active ingestion job per Knowledge Base [VERIFY].
- Done also covers 2 quiet cases without an email: a newer import already recorded (superseded), and an incomplete import, which releases the lock and keeps the old last complete sync.
- The data sources use `dataDeletionPolicy: DELETE`, so vectors of removed documents should leave the index at the next complete job. The S3 side is unit-tested; the vector removal has not been shown live (DATA-02).
- The queue keeps a request for 14 days; after 5 receives it goes to a dead-letter queue. IndexSource times out after 24 hours.
- A transient GetJob error (throttling, timeout, service unavailable) goes back to WaitJob; any other GetJob error goes to FinaliseResult.

**Reference (not spoken):**
- Checked against `pnpm exec cdk synth -c gitlabProjects=… -c confluenceSpaces=…` on 2026-12-03 (`IndexSourceMachine`): 10 states, StartAt AcceptIndexRequest, TimeoutSeconds 86400. AcceptIndexRequest (Lambda) → StartIngestionJob (`bedrockagent:startIngestionJob`, retry Conflict, ServiceQuotaExceeded, Throttling 3 × 300 s; catch → FinaliseResult) → RecordIndexJob (`dynamodb:updateItem`; catch → Notify) → WaitJob (60 s) → GetJob (`bedrockagent:getIngestionJob`) → Finished? (Choice: finalised and indexed, superseded or importIncomplete → Done; finalised otherwise → Notify; job COMPLETE, FAILED or STOPPED → FinaliseResult; default → WaitJob). FinaliseResult (Lambda) → Finished?. Notify (`sns:publish` to OpsAlerts) → Failed. Accept and FinaliseResult Lambda errors → Notify.
- The SQS consumer is a Lambda with an SQS event source (`index_consumer.handler`); the queue has visibility 180 s, retention 14 days, maxReceiveCount 5.
- The email goes to the address subscribed to the OpsAlerts topic (context `opsAlertEmail`).
- DOC-01 drift: a comment in s3-vectors-kb-construct.ts says DELETE removes removed documents on the next sync; ADR-0021 says it applies when a data source is deleted.
- Sources: components/anim/IndexWalk.vue; infra/constructs/index-source-construct.ts; infra/constructs/sync-timing.ts; ingestion/finalise_index/handler.py; ingestion/common/lock.py; contracts/runtime-constants.ts (EMBEDDING_DIMENSIONS = 1024); ADR-0022; D-265; DATA-02. Reference diagram: docs/assets/diagrams/sync-index.svg.
-->

---
layout: default
clicks: 6
---

<div class="sec i">6 · Indexing</div>

# Chunking

<div style="width: 900px; margin: 10px auto 0"><ChunkCompare :step="$clicks" /></div>

<!--
Before Bedrock can embed a document, it cuts it into chunks. A chunk is the unit the system searches and cites. So how a document gets cut decides what a search can match. Too small, and a chunk loses the sentence that explains it. Too large, and it mixes topics and the match gets diluted. Here is a short payment page, cut 3 ways.

A Bedrock Knowledge Base gives us 4 chunking strategies on the data source. Fixed size, with an overlap percentage. Hierarchical, with overlap tokens. Semantic, which has no overlap setting. And none, where each file is 1 chunk. You'll also see recursive, document-structure, sentence-window, LLM-based and agentic chunking in articles. Bedrock doesn't offer those.

[click] Fixed-size chunking cuts every so many tokens, wherever that lands. A token is roughly three-quarters of a word. Here a cut separates "They cannot buy gift cards" from the sentence that says who "they" are.

[click] And a sentence about refunds ends up split. Ask "How long do refunds take?": the first half says refunds go back to the card but not when, and the second half says 5 working days but not of what. Neither half matches the question well.

[click] The usual fix is overlap: each chunk repeats the end of the one before, so a sentence cut at the edge appears whole in at least 1 chunk. Overlap repairs a cut that ignores meaning; it does not stop the cut. And the studies that measured overlap found little or no gain from it, even for fixed-size chunks.

[click] Semantic chunking groups related sentences into chunks. Bedrock embeds a small window of sentences and cuts where the meaning changes most, so each chunk tends to hold 1 topic. Because it cuts between topics, not in the middle of one, it needs overlap much less, and Bedrock offers no overlap setting for it.

[click] Hierarchical chunking keeps a large parent section for context and small child chunks for search: you search the child and get the parent back. It sounds attractive, but we didn't use it, for 2 reasons. First, AWS says so directly. The Bedrock chunking guide says: "Hierarchical chunking is not recommended when using S3 vector bucket as your vector store." The parent text and the parent-child links are stored as metadata on each vector, and with large chunks that can hit the S3 Vectors metadata limit. Second, it still cuts at fixed token counts, so it has the same problem as fixed size, just at 2 levels. And because it returns parents, the prompt gets fewer, bigger blocks of text.

[click] So we chose semantic chunking. Our pages are written by people, in sections and paragraphs, so the meaning already has natural boundaries, and semantic chunking cuts along them. That gives chunks about 1 thing each, which match a question better and make cleaner citations.

There is 1 gap I want to be honest about. A chunk holds at most 512 tokens. If a long section has no change in meaning, Bedrock still has to cut it at the limit, and that cut has no overlap. We haven't compared the methods on company documents, and the picture is illustrative.

**If useful:**
- Buffer 1 is not overlap. It only widens the text Bedrock embeds when it looks for a breakpoint: sentence 10 is compared as sentences 9, 10 and 11 together. The stored chunks don't repeat text [VERIFY: inferred from the AWS wording; Bedrock's code is not public].
- The console also offers "default chunking", about 300 tokens per chunk on sentence boundaries.
- Before this we used fixed-size chunks of 512 tokens with 20% overlap. I dropped them because the boundaries ignore topic changes.
- The next check is to count how many chunks hit the 512-token limit in dev; only those cuts can split a fact [VERIFY].
- Semantic chunking calls a model to find breakpoints, so indexing costs a bit more. A first full indexing run of the estimated corpus is about 10 USD in embeddings [VERIFY].

**Reference (not spoken):**
- AWS quote, checked 2026-12-03: Bedrock user guide, "How content chunking works for knowledge bases" (kb-chunking.html), Hierarchical chunking note: "Hierarchical chunking is not recommended when using S3 vector bucket as your vector store. When using high number of tokens for chunking (over 8000 tokens combined), you may run into metadata size limitations." Also the KB setup page, "Using Amazon S3 Vectors": parent-child relationships and hierarchical context "are stored as non-filterable metadata in Amazon S3 Vectors". Cited in ADR-0021, Alternatives 2.
- Overlap evidence: Chroma, "Evaluating Chunking Strategies for Retrieval" (2024): 400-token chunks with 0 overlap had slightly higher recall than with 200 overlap; Bennani and Moslonka, arXiv:2601.14123 (2026): "overlap provides no measurable benefit". No study measured overlap added to semantic chunks. Summary in .claude/research/semantic-chunking-overlap.md.
- API reference ChunkingConfiguration: FIXED_SIZE, HIERARCHICAL, SEMANTIC, NONE. Evidence type: external guidance, not compared on our documents.
- Sources: components/anim/ChunkCompare.vue (invented page); ADR-0021; D-128; docs/archive/research/kb-chunking-hierarchical-semantic-2026-11-19.md.
-->

---
layout: default
---

<div class="sec i">6 · Indexing</div>

# The chunking settings live in the data source

<p class="sub"><span class="mono">infra/constructs/s3-vectors-kb-construct.ts</span>, 1 data source per prefix</p>

```ts {2,8,10}
const dataSource = new CfnDataSource(this, `CorpusDataSource-${suffix}`, {
  name: `${props.knowledgeBaseName}-s3-${suffix}-sem`,
  knowledgeBaseId: kb.attrKnowledgeBaseId,
  dataDeletionPolicy: 'DELETE',
  // … dataSourceConfiguration: the corpus bucket and 1 prefix
  vectorIngestionConfiguration: {
    chunkingConfiguration: {
      chunkingStrategy: 'SEMANTIC',
      semanticChunkingConfiguration: {
        maxTokens: 512, bufferSize: 1, breakpointPercentileThreshold: 95,
      },
    },
```

<style>
.slidev-code { font-size: 18px !important; line-height: 1.5 !important; background: var(--card) !important; border: 2px solid var(--line); }
.slidev-code .line.dishonored { opacity: 0.6 !important; }
.slidev-code .line.highlighted { font-weight: 700; }
</style>

<!--
This is the whole of our chunking code, and it shows how much Bedrock does for us. We write a few lines of configuration: which bucket and prefix to read, and how to chunk. Bedrock does the rest. It reads each file, parses the Markdown or HTML, splits it, calls the embedding model for every chunk, and writes the vectors with their text and metadata into S3 Vectors. There is no chunking code of ours to test or run, and it's all declared as native CloudFormation.

3 values define the chunking. A chunk holds at most 512 tokens. A buffer of 1 means Bedrock looks at a window of 3 sentences to find a breakpoint. And a breakpoint of 95 means it cuts only at the 5% least similar sentence pairs.

Why 512? It's the same ceiling we had with fixed-size chunks, so the size of the prompt stays comparable and so does the evaluation baseline. Our pages are mostly how-to pages with short sections, so 512 tokens usually holds a whole section. Titan V2 accepts up to 8,192 tokens, so there is room to raise it later if the evaluation shows chunks are too small.

None of these values is an optimum we measured. They are starting points from AWS guidance. The one thing to remember is the name line. Chunking can't change in place: a change replaces the data source and re-indexes everything under that prefix. CloudFormation creates the replacement before it deletes the old one, so the name has to change too. That's why it ends in `-sem`, and a future chunking change must change that suffix again.

**If useful:**
- Semantic chunking has no overlap setting.
- `breakpointPercentileThreshold` 95: a higher value gives fewer and larger chunks; 95 is the value in the AWS examples [VERIFY]. Tune it with the evaluation set: 90 if chunks mix topics, 99 if they are too small.
- In production the data sources are retained on replacement, so the old data source and its vectors stay in the index until someone deletes them by hand.

**Reference (not spoken):**
- Shown lines are copied from the `CfnDataSource` block. Line 5 stands for the omitted `dataSourceConfiguration` block, and `semanticChunkingConfiguration` is wrapped onto 3 lines to fit at 18 px. The source has it on 1 line. The synthesized template (2026-12-03) has the same 3 values on both data sources, `rag-s3v-kb-s3-gitlab-sem` and `rag-s3v-kb-s3-confluence-sem`.
- 512: ADR-0021 line 11 ("the same ceiling as before, so the prompt size stays comparable"); docs/archive/research/kb-chunking-hierarchical-semantic-2026-11-19.md, "Why these settings" (also keeps the eval baseline comparable; Titan V2 takes 8,192 tokens; SemanticChunkingConfiguration maxTokens range 1 to 8,192).
- Sources: infra/constructs/s3-vectors-kb-construct.ts (CfnDataSource, lines about 207-224); ADR-0021; D-22; D-128; AGENTS.md "Cannot change in place".
-->

---
layout: default
clicks: 4
---

<div class="sec i">6 · Indexing</div>

# Vector store considerations

<div class="vs" :class="{ done: $clicks >= 4 }">
  <div class="vc" :class="{ on: $clicks === 1 }">
    <div class="vh">Managed Knowledge Base<span>AWS's managed offering</span></div>
    <ul v-click="1">
      <li>Hybrid search and a managed reranker</li>
      <li>Connectors and scheduled sync</li>
      <li>About 4 USD per 1,000 agentic calls + 5 USD per GB-month</li>
      <li class="why">Bedrock runs the store: few options, little to change</li>
    </ul>
  </div>
  <div class="vc" :class="{ on: $clicks === 2, pick: $clicks >= 4 }">
    <div class="vh">Amazon S3 Vectors<span>an index in our own vector bucket</span></div>
    <ul v-click="2">
      <li>Pay per use: 0.06 USD per GB-month, 0.0025 USD per 1,000 queries</li>
      <li>No cluster to run; plain CloudFormation</li>
      <li>Keyword plus vector search in 1 <code>QueryVectors</code> call</li>
      <li>Index fixed at creation; 1 KB of our metadata per vector</li>
    </ul>
  </div>
  <div class="vc" :class="{ on: $clicks === 3 }">
    <div class="vh">Amazon OpenSearch Serverless<span>a search engine as the store</span></div>
    <ul v-click="3">
      <li>Vector, keyword and hybrid search through the Knowledge Base</li>
      <li>Priced per compute unit (OCU) hour, plus storage</li>
      <li>Capacity limits to set and watch</li>
    </ul>
  </div>
</div>

<p v-click="4" class="vchoice"><b>We chose S3 Vectors.</b> By cost and pricing model it fits best: we pay per question and per GB, not per hour of capacity. The managed Knowledge Base gives few options and little we can change.</p>

<style>
.vs { display: grid; grid-template-columns: repeat(3, 1fr); gap: 14px; margin-top: 18px; }
.vc { border: 2px solid var(--slate); border-radius: 12px; padding: 10px 14px; min-height: 250px; transition: border-color 250ms ease, background-color 250ms ease, opacity 350ms cubic-bezier(0.23, 1, 0.32, 1); }
.vc.on { border: 3px solid var(--blue); background: var(--tint-blue); }
.vs.done .vc { opacity: 0.55; }
.vs.done .vc.pick { opacity: 1; border: 3px solid var(--green); background: var(--tint-green); }
.vh { font-size: 19px; font-weight: 750; line-height: 1.2; }
.vh span { display: block; font-size: 16px; font-weight: 500; color: var(--muted); margin-top: 3px; }
.vc ul { margin: 8px 0 0 !important; padding-left: 20px !important; }
.vc li { font-size: 17px; line-height: 1.28; margin: 0 0 6px !important; }
.vc li.why { color: var(--amber); font-weight: 650; }
.vc code { font-size: 16px; background: none !important; padding: 0; }
.vchoice { font-size: 19px; line-height: 1.35; margin-top: 12px !important; padding: 8px 16px; border-left: 5px solid var(--green); }
</style>

<!--
Bedrock builds the vectors, but they have to live somewhere. There were 3 realistic options, and I'll take them one at a time.

[click] First, AWS's own managed offering: a Managed Knowledge Base. Bedrock runs the whole thing, including a vector store it picks and operates for you. It does give a lot: hybrid search is always on, there's a managed reranker, there are connectors including Confluence, and sync runs on a schedule. The price is about 4 USD per 1,000 agentic calls plus 5 USD per GB-month. Why not? Because it takes the store away from us. Bedrock picks and runs it, so we can't use our S3 vector bucket, and there are few options and little we can change. Its reranker only works with its own embedding model, and AWS doesn't say where its managed models run, so the EU rule would be unconfirmed. The owner closed it as an option.

[click] Second, S3 Vectors. It's a vector index inside an S3 vector bucket in our account. You pay per use: storage per GB-month, and a small charge per 1,000 queries, with nothing to pay when nobody asks. There's no cluster and no capacity to size, and it's plain CloudFormation. Since November, S3 Vectors also does keyword search, so 1 `QueryVectors` call gives us hybrid search. The limits we live with: a Knowledge Base on S3 Vectors allows 1 KB of our metadata per vector, and the index settings are fixed when the index is created. The vector size, 1,024 numbers, and the distance metric, cosine, can't change in place; a different embedding model means a new index and re-embedding everything.

[click] Third, OpenSearch Serverless. It's a full search engine, and the Knowledge Base supports hybrid search on it directly, which it doesn't on S3 Vectors. But it's priced per compute unit hour, an OCU, plus storage, and you set and watch capacity limits.

[click] So we chose S3 Vectors. By cost and pricing model it fits best. We have about 100 people asking questions now and then, so paying per query and per GB suits us better than paying for hours of capacity. And the managed Knowledge Base, while easy, gives few options and little we can change.

I didn't run a cost or performance bake-off between the 3. If retrieval quality, latency or scale on company data falls short, the store is worth looking at again.

**If useful:**
- At our load the Managed Knowledge Base price is a few USD a month, so cost is a minor factor against it; the reason is owning the store (D-149).
- The Knowledge Base still offers no hybrid search type on S3 Vectors, which is 1 reason the question path calls `QueryVectors` itself.
- Why Titan Text Embeddings V2: available in eu-west-1, the documented default for Bedrock Knowledge Bases, and 1,024 is its default output size. Not benchmarked against other embedding models.
- Aurora with pgvector was also considered early: a cost floor, a database to operate and, at the time, semantic search only.

**Reference (not spoken):**
- Managed Knowledge Base facts (hybrid always on, managed reranker with the managed embedding model only, connectors, sync scheduling, price): docs/system/alternatives-and-cost.md:65, marked VERIFIED 2026-11-18; "Bedrock picks and runs its vector store": :23-24 and D-149 (data store "managed completely by Bedrock", kb-build-managed.html, read 2026-11-25). Closed by the owner: D-149.
- S3 Vectors prices: docs/system/alternatives-and-cost.md:144-145 (QueryVectors 0.0025 USD per 1,000 requests, storage 0.06 USD per GB-month, AWS Price List, eu-west-1). Hybrid search: D-180 (S3 Vectors full-text and hybrid search, 16 Nov 2026). Index fixed at creation: synthesized `AWS::S3Vectors::Index` (Dimension 1024, DistanceMetric cosine, DataType float32); D-22; AGENTS.md "Cannot change in place".
- OpenSearch Serverless: the repo rationale says "standing cost, with or without questions" (alternatives-and-cost.md:66, price not re-checked [VERIFY]). AWS docs checked 2026-12-03 ("Managing capacity limits for Amazon OpenSearch Serverless") now say a collection group can set its minimum OCUs to 0, so no OCUs are needed when idle. The idle-cost argument is therefore [VERIFY] for current OpenSearch Serverless; the slide says only how it is priced.
- "About 100 people": alternatives-and-cost.md:66; production cap 125 questions a day (deployment/production.json).
- Sources: ADR-0017; D-148; D-149; D-180; D-22; D-25; archived ADR-0015 (Aurora); contracts/runtime-constants.ts (EMBEDDING_DIMENSIONS); infra/constructs/s3-vectors-kb-construct.ts (CfnIndex, DEFAULT_EMBEDDING_MODEL_ID).
-->

---
layout: default
---

<div class="sec i">6 · Indexing</div>

# What is stored with each vector

<div class="vm">
  <img class="vec-shot" src="/screenshots/s3-vectors-vector.png" alt="1 vector from Amazon S3 Vectors, read with GetVectors: its key, the first 6 of 1,024 embedding numbers, title, url, source and the start of its chunk of text" >
  <div>
    <div class="vml">
      <div class="vml-h">Stored with each vector</div>
      <div class="vml-r"><b>The embedding</b><span>1,024 numbers from Titan Text Embeddings V2. The search compares these.</span></div>
      <div class="vml-r"><b>The chunk of text</b><span>The original text the numbers came from. A match brings back words.</span></div>
      <div class="vml-r"><b>The metadata</b><span>The file's name and link, and a few details about the file: GitLab or Confluence, its date, and whether it is deprecated.</span></div>
    </div>
  </div>
</div>

<style>
.vm { display: grid; grid-template-columns: 560px 1fr; gap: 24px; margin-top: 8px; align-items: start; }
.vec-shot { width: 100%; border: 1px solid #8886; border-radius: 8px; background: #fff; }
.vml-h { font-size: 16px; font-weight: 750; text-transform: uppercase; letter-spacing: 0.04em; color: var(--blue); padding-bottom: 6px; border-bottom: 2px solid var(--line); }
.vml-r { padding: 8px 0; border-bottom: 1px solid var(--line); font-size: 18px; line-height: 1.3; }
.vml-r b { display: block; font-weight: 750; }
.vml-r span { display: block; }
</style>

<!--
This is 1 real vector from our index. The console has no vector viewer, so this is the GetVectors result, read-only. A vector is stored together with 2 other things.

First, the embedding itself: 1,024 numbers from Titan Text Embeddings V2. That's what the search compares.

Second, the original chunk of text. Bedrock stores it next to the numbers, so a match brings back words we can put in the prompt, not just numbers.

Third, the metadata: the file's name and link, and a few details about the file. Our importer writes a small metadata file next to each document, and Bedrock copies it onto every vector of that document. The name and link become the citation under the answer. And every search skips chunks from pages marked deprecated.

**If useful:**
- Bedrock writes the chunk text as `AMAZON_BEDROCK_TEXT` and a pointer to the S3 file as `AMAZON_BEDROCK_METADATA`. Our metadata file adds `url`, `title`, `source`, `deprecated`, `modified_at`, and per source `commit` or `space`, `page_id` and `version`.
- A Knowledge Base on S3 Vectors allows at most 1 KB and 35 keys of our metadata per vector. The importer holds a document back earlier, at 921 bytes or 30 keys, because a file over 1 KB is skipped without an alarm (D-163).
- Only `source`, `deprecated` and `modified_at` can be filtered on. The text, the S3 pointer, `url`, `title` and `commit` are non-filterable: that is fixed when the index is created, and filterable metadata is capped at 2 KB per vector.

**Reference (not spoken):**
- Image: `/screenshots/s3-vectors-vector.png`, a labelled rendering of 1 read-only `GetVectors` result from the dev index (2026-12-03); other metadata keys omitted. The S3 console has no vector viewer.
- Synthesized index (2026-12-03): NonFilterableMetadataKeys AMAZON_BEDROCK_TEXT, AMAZON_BEDROCK_METADATA, url, title, commit.
- AWS docs checked 2026-12-02: Amazon S3 user guide, "Using S3 Vectors with Amazon Bedrock Knowledge Bases" (up to 1 KB of custom metadata and 35 metadata keys per vector); "Limitations and restrictions" (filterable metadata 2 KB per vector).
- Sources: contracts/document-metadata.contract.json; infra/constructs/s3-vectors-kb-construct.ts (NON_FILTERABLE_METADATA_KEYS); src/implementations/s3vectors/hybrid-retrieval.ts (deprecated filter); ingestion/gitlab_import/content.py (build_metadata); ingestion/confluence_import/content.py (build_page_metadata); ingestion/common/metadata.py; D-25; D-44; D-163.
-->
