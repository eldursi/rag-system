# RAG best practices check against AWS guidance

> **Closed: dated review. Each outcome is in the decision log (for example D-22, D-76, D-83, D-100).** This page is an archived record.

Read-only research, 2026-11-18. No code changed. No AWS call was made.

**The owner's question (2026-11-18):** "AWS has a lot of blogs about RAG. Are we sure we're doing it properly?"

**Short answer.** Mostly yes, for the parts we can control today. Our answer gate (cite or refuse, 1 grounding
check, an audit record) is stricter than any AWS sample. Ingestion, freshness and deletion follow AWS guidance.
The gaps are in retrieval quality and in measurement. We have no measured retrieval score, no tuned chunk
size, no reranker on the default path and no hybrid search. The hybrid search gap is a recorded decision. The
other gaps wait on 1 owner input: the golden set (ticket 13).

Score over 43 practices: 14 we do, 15 we do partly, 10 we do not, 4 do not apply.

Some words used below:

- **RAG** (retrieval-augmented generation) finds passages in our documents and gives them to a model to answer from.
- A **chunk** is a piece of a document. The Knowledge Base (KB) turns each chunk into a vector and stores it.
- **Hybrid search** adds keyword search to vector search. A **reranker** is a second model that puts the found passages in a better order.
- **Query decomposition** splits 1 compound question into sub-questions before retrieval.
- **Recall@k** is the share of questions where the right document is in the first k results.
- A **golden set** is a fixed list of real questions with the expected source document for each.
- **Contextual grounding** is the Bedrock Guardrails check that scores whether an answer is supported by the passages.

Evidence labels: **Doc** is an AWS documentation page. **Blog** is an AWS blog post. **Lens** is a
Well-Architected lens page. **Repo** is a file in this repo, read on 2026-11-18. We read every AWS source on
2026-11-18. AWS documentation pages show no publication date; blog dates are given where the post shows one.

## Sources

| ID | Source | URL | Date |
|---|---|---|---|
| S1 | Doc: How content chunking works | https://docs.aws.amazon.com/bedrock/latest/userguide/kb-chunking.html | read 2026-11-18 |
| S2 | Doc: Configure and customize queries and response generation | https://docs.aws.amazon.com/bedrock/latest/userguide/kb-test-config.html | read 2026-11-18 |
| S3 | Doc: Query a knowledge base and retrieve data | https://docs.aws.amazon.com/bedrock/latest/userguide/kb-test-retrieve.html | read 2026-11-18 |
| S4 | Doc: API `KnowledgeBaseVectorSearchConfiguration` | https://docs.aws.amazon.com/bedrock/latest/APIReference/API_agent-runtime_KnowledgeBaseVectorSearchConfiguration.html | read 2026-11-18 |
| S5 | Doc: Supported Regions and models for reranking | https://docs.aws.amazon.com/bedrock/latest/userguide/rerank-supported.html | read 2026-11-18 |
| S6 | Doc: Custom transformation Lambda function | https://docs.aws.amazon.com/bedrock/latest/userguide/kb-custom-transformation.html | read 2026-11-18 |
| S7 | Doc: Sync your data with your knowledge base | https://docs.aws.amazon.com/bedrock/latest/userguide/kb-data-source-sync-ingest.html | read 2026-11-18 |
| S8 | Doc: Amazon Titan Text Embeddings models | https://docs.aws.amazon.com/bedrock/latest/userguide/titan-embedding-models.html | read 2026-11-18 |
| S9 | Doc: Contextual grounding check | https://docs.aws.amazon.com/bedrock/latest/userguide/guardrails-contextual-grounding-check.html | read 2026-11-18 |
| S10 | Doc: Evaluate RAG sources with Amazon Bedrock evaluations | https://docs.aws.amazon.com/bedrock/latest/userguide/evaluation-kb.html | read 2026-11-18 |
| S11 | Doc: Prompt caching | https://docs.aws.amazon.com/bedrock/latest/userguide/prompt-caching.html | read 2026-11-18 |
| S12 | Doc: Model invocation logging | https://docs.aws.amazon.com/bedrock/latest/userguide/model-invocation-logging.html | read 2026-11-18 |
| S13 | Doc: Encryption of knowledge base resources | https://docs.aws.amazon.com/bedrock/latest/userguide/encryption-kb.html | read 2026-11-18 |
| S14 | Doc: Interface VPC endpoints for Bedrock | https://docs.aws.amazon.com/bedrock/latest/userguide/vpc-interface-endpoints.html | read 2026-11-18 |
| S15 | Lens: AGENTPERF03-BP03 Optimize RAG retrieval pipelines (Agentic AI Lens) | https://docs.aws.amazon.com/wellarchitected/latest/agentic-ai-lens/agentperf03-bp03.html | read 2026-11-18 |
| S16 | Lens: GENPERF04-BP01 Test vector embeddings (Generative AI Lens) | https://docs.aws.amazon.com/wellarchitected/latest/generative-ai-lens/genperf04-bp01.html | read 2026-11-18 |
| S17 | Prescriptive Guidance: Grounding and RAG | https://docs.aws.amazon.com/prescriptive-guidance/latest/agentic-ai-serverless/grounding-and-rag.html | read 2026-11-18 |
| S18 | Prescriptive Guidance: Documentation best practices for RAG | https://docs.aws.amazon.com/prescriptive-guidance/latest/writing-best-practices-rag/best-practices.html | read 2026-11-18 |
| S19 | Blog: Evaluate and improve performance of Amazon Bedrock Knowledge Bases | https://aws.amazon.com/blogs/machine-learning/evaluate-and-improve-performance-of-amazon-bedrock-knowledge-bases/ | 2025-03-25 |
| S20 | Blog: Knowledge Bases supports metadata filtering | https://aws.amazon.com/blogs/machine-learning/amazon-bedrock-knowledge-bases-now-supports-metadata-filtering-to-improve-retrieval-accuracy/ | 2024-04-08 |
| S21 | Blog (AWS News): Guardrails can now detect hallucinations | https://aws.amazon.com/blogs/aws/guardrails-for-amazon-bedrock-can-now-detect-hallucinations-and-safeguard-apps-built-using-custom-or-third-party-fms/ | 2024-07-10 |
| S22 | Samples: `amazon-bedrock-samples`, `rag/knowledge-bases/features-examples` | https://github.com/aws-samples/amazon-bedrock-samples/tree/main/rag/knowledge-bases/features-examples | read 2026-11-18 |

Earlier checks in this repo already scored the Well-Architected pillars and the Generative AI Lens
(`docs/aws-best-practices-2026-11-18.md`) and the managed-service choices
([managed-services review](managed-services-review-2026-11-18.md)). This note does not repeat them. It
scores the RAG pipeline itself.

## 1. Every practice, checked

Verdicts: **Do** = we do it. **Partly** = we do part of it. **Do not** = we do not do it.
**N/A** = it does not apply to us, for the reason given.

### Ingestion: chunking, embedding, metadata

| # | Practice | AWS source | What AWS says | What we do today | Verdict |
|---|---|---|---|---|---|
| 1 | Match the chunking strategy to the document structure | S15, S16, S1 | The anti-pattern is "a single fixed chunk size across all document types". Use semantic chunking for prose and hierarchical for nested documents. S1: "Hierarchical chunking is not recommended when using S3 vector bucket as your vector store." | `S3VectorsKbConstruct` (`infra/constructs/s3-vectors-kb-construct.ts`) sets `FIXED_SIZE` for every data source. Hierarchical is struck for S3 Vectors (`docs/14_rag_quality_roadmap.md` R4). | **Partly.** Fixed size is a documented strategy, and the best alternative for S3 Vectors is ticket 17. |
| 2 | Tune chunk size and overlap against retrieval precision | S15, S16 | "chunk size and boundaries tuned against retrieval precision rather than defaulted". S16: test retrieval "against each chunking strategy". | `maxTokens: 512, overlapPercentage: 20`, chosen once, never measured. It is a one-way door ([D-22](../../decision-log.md#d-22)). | **Do not.** No golden set yet (ticket 13); the A/B is ticket 17. |
| 3 | Split documents into logical sections before embedding; or chunk with a Lambda | S1, S6, S8 | S1: pre-split files and choose no chunking. S6: a custom transformation Lambda can chunk or add chunk-level metadata. S8: "segment documents into logical segments, such as paragraphs or sections". | The engine writes 1 object per document (`ingestion/common/engine.py`). Ticket 17 plans 1 object per heading section, with the heading path, under no chunking. | **Do not.** Ticket 17 (ready-for-agent, blocked by 13). |
| 4 | Declare the KB text and metadata keys non-filterable on S3 Vectors | S1 | "add `AMAZON_BEDROCK_TEXT` and `AMAZON_BEDROCK_METADATA` as non-filterable metadata keys." | `NON_FILTERABLE_METADATA_KEYS` in `s3-vectors-kb-construct.ts` holds both, plus `url`, `title`, `commit`. Found live ([D-22](../../decision-log.md#d-22)). | **Do.** |
| 5 | Choose the embedding model on purpose; revisit it when new models come out | S15 | "Choosing an embedding model once and never revisiting it" is an anti-pattern. | Titan Text Embeddings V2, from context `embeddingModelArn` ([D-104](../../decision-log.md#d-104)). It is configuration, but a change replaces the KB. No other model was compared. | **Partly.** A model change needs a measured reason (ticket 13 first). |
| 6 | Test the embedding dimension (index size against recall) | S15, S8, S16 | Titan V2 has "configurable output dimensions" (1,024, 512, 256) "so ... index size, recall, and query latency can be balanced". | `EMBEDDING_DIMENSION = 1024`, the default, never compared. A change replaces the index ([D-22](../../decision-log.md#d-22)). | **Partly.** Measure 512 before the next planned rebuild (as `docs/aws-best-practices-2026-11-18.md` GENPERF04 says). |
| 7 | Attach metadata to every document | S2, S17, S20 | S2: an S3 data source needs a `<file>.metadata.json`. S17: "Classify and tag content sources, to show where a grounded response came from." | The engine writes a typed metadata file for every document: `source`, `url`, `title`, `deprecated`, `modified_at`, and `commit` (GitLab) or `space`, `page_id`, `version` (Confluence) (`ingestion/gitlab_export/content.py`, `ingestion/confluence_export/content.py`). `check_metadata_cap` keeps it under the 1 KB / 35-key KB cap ([D-44](../../decision-log.md#d-44)). | **Do.** |
| 8 | Check data quality before indexing | S16, S17 | "Perform regular data quality checks, verifying that data is assessed for quality before being placed into a database." | Only owner-approved, employee-readable sources ([ADR-0010](../../adr/0010-index-only-employee-readable-corpus.md)). Non-UTF-8, over 1 MB and over-cap metadata files are quarantined ([D-61](../../decision-log.md#d-61)). Confluence converts to Markdown with 1 macro policy ([D-62](../../decision-log.md#d-62)). | **Do.** |
| 9 | Write source documents for RAG (headings, section summaries, defined abbreviations, no wide tables) | S18 | 10 authoring rules, for example "Add summarization to each section" and "Define abbreviations and set context". | No guidance for the people who write the GitLab and Confluence pages. | **Do not.** No ticket. Proposal in section 3, runner-up. |

### Retrieval

| # | Practice | AWS source | What AWS says | What we do today | Verdict |
|---|---|---|---|---|---|
| 10 | Filter on metadata at query time (freshness, source, scope) | S2, S15, S20 | "Apply metadata filters on the retrieve request to narrow the search space by document source, freshness, or scope". S2: S3 Vectors does not support `startsWith` or `stringContains`. | `vectorSearchConfiguration` (`src/adapters/bedrock/knowledge-base-retrieval.ts`) sends `notEquals deprecated true` on every call, for both paths. Withdrawn and quarantined versions carry `deprecated: true` ([D-101](../../decision-log.md#d-101)). | **Do.** We have 1 scope (the whole approved corpus), so 1 filter is enough. |
| 11 | Implicit (auto-generated) metadata filters | S2 | The KB "generates and applies a retrieval filter based on the user query and a metadata schema" (Claude models). | Not used. | **Do not.** Low value now: questions do not name a source or date range often, and it adds a model call. No ticket. |
| 12 | Hybrid search (keyword plus vector) where the corpus has exact identifiers | S15, S2, S4 | Anti-pattern: "pure dense similarity search when the corpus contains exact identifiers, code, or numeric values". S2: hybrid "is only supported for Amazon RDS, OpenSearch Serverless, and MongoDB"; on other stores "the query uses semantic search". | Semantic only. S3 Vectors cannot do hybrid through a KB. The DynamoDB exact-ID index returns matching documents as `related` links ([D-53](../../decision-log.md#d-53)). | **Do not**, on purpose (section 2, item 1). |
| 13 | Rerank a wide first-stage result before the prompt | S15, S3, S5 | "Run first-stage retrieval at a wider top-K ... then pass the results through Amazon Bedrock Rerank". "Configure the re-ranker on the Knowledge Base retrieve request rather than orchestrating it client-side". S5: Rerank models exist in eu-central-1, not in eu-west-1. | Default path (`S3VectorsRetrieval`, `RetrieveAndGenerate`): no reranker. Converse path (`ConverseGeneration.rerank`, `src/adapters/bedrock/converse-generation.ts`, off by default): client-side Rerank in eu-central-1 ([D-100](../../decision-log.md#d-100), [D-111](../../decision-log.md#d-111)). | **Partly.** Ticket 21 measures it and tests whether `RetrieveAndGenerate` accepts the eu-central-1 reranker ARN. |
| 14 | Reformulate or decompose the query before retrieval | S15, S2 | Desired outcome: "query reformulation ahead of every retrieval". Prefer the managed path. S2: `orchestrationConfiguration.queryTransformationConfiguration` type `QUERY_DECOMPOSITION`. | Built with the managed path, off: `queryDecomposition` in `S3VectorsRetrieval` (env `QUERY_DECOMPOSITION`). | **Partly.** Ticket 21 measures it. |
| 15 | Rewrite follow-up questions into stand-alone questions | `docs/14_rag_quality_roadmap.md` R8 (no AWS page read for this) | Not scored against AWS. | `/query` is single-turn. There is no `sessionId`. | **N/A.** No conversation exists; ticket 23 (needs-info) decides whether one will. |
| 16 | Set the number of results on purpose | S2, S4, S3 | Default 5; range 1 to 100. S3: to shorten the prompt, "Reduce the maximum number of retrieved results". | `DEFAULT_NUMBER_OF_RESULTS = 12` (`knowledge-base-retrieval.ts`, [D-43](../../decision-log.md#d-43)), env `NUMBER_OF_RESULTS`. Chosen, not measured. | **Partly.** A sweep is cheap (section 3, change 4). |
| 17 | Drop low-relevance passages (a score cutoff) before the prompt | S15 | Anti-pattern: "Passing raw top-K retrieval results to the LLM without re-ranking or relevance filtering". | `RetrieveAndGenerate` passes all top-12 to the model and returns no scores. The answer gate runs after generation, not before. | **Do not.** The grounding gate catches the result, not the cause. A reranker (row 13) is the AWS answer. |
| 18 | Keep the prompt inside a token budget | S17, S3 | "Token budget optimization ... balance RAG precision and prompt economy". | `ContextUsagePercent` metric (`infra/constructs/observability-construct.ts`, [D-76](../../decision-log.md#d-76)); question at most 4,000 characters; `maxTokens` 800. | **Do.** |

### Generation, citations, guardrails

| # | Practice | AWS source | What AWS says | What we do today | Verdict |
|---|---|---|---|---|---|
| 19 | Return citations with every answer | S2, S17 | `$output_format_instructions$` "is a required field for citations". S17: "Evidence-based responses – Output citations and justification". | `RetrieveAndGenerate` citations map to Evidence (`S3VectorsRetrieval.toDraft`). An answer with no resolvable citation refuses (`AnswerPolicy.finalise`, `resolveCitations`, `src/modules/answering/answer-policy.ts`). The Converse path enforces a `[n]` marker contract (`parseCitationMarkers`). | **Do.** Stricter than AWS: no citation, no answer. |
| 20 | Design the generation prompt (placeholders, XML tags, recency) | S2 | Custom templates use `$search_results$`, `$output_format_instructions$` and optionally `$current_time$`. The default prompt "includes generic example content (such as sample questions and answers about unrelated topics)". | Bedrock's default prompt. `resolveGenerationPromptTemplate` accepts a custom one only with both required placeholders ([D-58](../../decision-log.md#d-58)). A live test lost citations with a custom template. | **Partly**, on purpose (section 2, item 4). |
| 21 | Set inference parameters | S2 | `textInferenceConfig`: temperature, topP, maxTokens, stopSequences. "If a parameter is omitted ... a default value will be used." | Temperature 0.2 and `maxTokens` 800 from CDK context, topP not sent ([D-57](../../decision-log.md#d-57)). Same on the Converse path. | **Do.** |
| 22 | Guard the input (prompt attack, harmful content) | S2, S17, S21 | Attach a guardrail to `RetrieveAndGenerate` with `generationConfiguration.guardrailConfiguration`. S21: evaluate harmful inputs "prior to performing a search". | `InputOutputGuardrail` (`infra/constructs/query-api-construct.ts`): `PROMPT_ATTACK` and 5 content filters at HIGH on input, sent in-call ([D-99](../../decision-log.md#d-99), [D-108](../../decision-log.md#d-108)). | **Do.** |
| 23 | Guard the output (content filters, personal data) | S17 | Content filters "including masking personal identifiable information". | 10 PII types masked (`ANONYMIZE`) on output. Every content filter has `outputStrength: NONE`. | **Partly.** Ticket 68 turns output filters on at MEDIUM. |
| 24 | Check contextual grounding, and tune the threshold on your own data | S9, S21 | Grounding needs source, query and answer. "test your grounding and relevance thresholds with your own data before you deploy". S21: "over 75% hallucinated responses" filtered (AWS claim); examples use 0.85. | 1 `ApplyGuardrail` check per answer in `AnswerPolicy.finalise` through `GuardrailsGrounding` (`src/adapters/bedrock/guardrails-grounding.ts`), `BLOCK`, threshold 0.7 (`DEFAULT_GROUNDING_THRESHOLD`), Classic tier ([D-49](../../decision-log.md#d-49), [D-106](../../decision-log.md#d-106)). The 0.7 is a placeholder. | **Partly.** The check runs on every answer; the threshold is not calibrated (tickets 13, 14). |
| 25 | Turn on the relevance filter too | S9, S21 | "Relevance – This checks if the model response is relevant to the user query." A grounded but off-topic answer gets a low relevance score. | Only `GROUNDING` is configured. The adapter already sends the query, so `RELEVANCE` needs only a guardrail change. A separate answerability judge (`bedrock-answerability.ts`) catches faithful non-answers. | **Do not.** Proposed change 5 (section 3). |
| 26 | Treat retrieved text as untrusted (indirect prompt injection) | S3, S17 | S3: "Guardrails are applied only to the input and the generated response ... They are not applied to the references retrieved". | Only owner-approved, employee-readable pages are indexed ([ADR-0010](../../adr/0010-index-only-employee-readable-corpus.md)). No tools or actions. The grounding gate and PII masking run on the answer. | **Partly.** The risk is bounded by the corpus rule; no check scans ingested pages for injected instructions. |

### Evaluation

| # | Practice | AWS source | What AWS says | What we do today | Verdict |
|---|---|---|---|---|---|
| 27 | Measure retrieval on its own (recall@k, nDCG@k, context relevance and coverage) | S15, S19 | "Track Recall@k, nDCG@k, and RAG triad scores per change". S19: "We recommend initially evaluating the retrieval process independently". | The scorer (`eval/scoring.py`) checks whether the expected source is **cited**, not whether it was **retrieved**. On the default path the trace lists cited references only, without scores ([D-76](../../decision-log.md#d-76)). The Converse path traces every result with its score, but the runner does not read recall@k yet ([D-100](../../decision-log.md#d-100)). | **Do not.** Proposed change 2. |
| 28 | Use Bedrock RAG evaluation jobs | S10, S19 | 2 job types: retrieve only, and retrieve and generate. Both accept "your own inference response data from an external RAG source". Built-in metrics include context relevance, context coverage, faithfulness, citation precision and citation coverage. | Not used. Our own runner and judge ([D-83](../../decision-log.md#d-83)). Availability in eu-west-1 is `[VERIFY]` in D-83. | **Do not.** Our harness covers the same ground through `/query`; a job could add citation metrics. No ticket. |
| 29 | LLM-as-judge for answer quality | S10, S15 | The RAG triad: context relevance, answer relevance, groundedness. | `eval/judge.py`: faithfulness and relevance (0 to 1), Converse at temperature 0, `eu.` profile. No `judge` bar in `eval/bars.json`, so it does not gate. | **Partly.** Bars are owner input (ticket 13). |
| 30 | A representative, human-curated golden set, re-run on every change | S15, S19 | "Maintain a fixed evaluation set that spans the corpora and query shapes ... run it ... on every significant change". S19: "Human annotation remains the gold standard"; at most 1,000 prompts per job. | `eval/golden_set.json`: 9 starter cases over `sample-corpus/`. `eval/bars.json` says PLACEHOLDER. CI runs the offline gate (`eval-gate`). | **Partly.** The harness exists; the set and bars do not. Ticket 13 (needs-info, owner). |
| 31 | Collect user feedback and route it to improvement | S17 | "enabling users to flag bad grounding, incorrect answers, or irrelevant sources, and to route that feedback". | `/feedback` stores user verdicts. Ticket 13 seeds the golden set from `/feedback` harvests. | **Do.** |

### Freshness, deletion, cost, operations, security, future

| # | Practice | AWS source | What AWS says | What we do today | Verdict |
|---|---|---|---|---|---|
| 32 | Incremental sync; freshness policy | S7, S17 | "Syncing is incremental". S17: "versioning, freshness policies, and automated reindexing". | Change-only sync twice a day (03:00 and 15:00 UTC), SHA-gated writes ([D-77](../../decision-log.md#d-77)). Every answer carries the index age; past 48 hours it warns ([D-75](../../decision-log.md#d-75), [D-78](../../decision-log.md#d-78)). | **Do.** |
| 33 | Monitor ingestion per document | S7 | "The `statistics` object ... returns information about whether ingestion was successful". | KB application logs to CloudWatch; an alarm on `number_of_resources_failed > 0` (`KbIngestionFailureAlarm`, `s3-vectors-kb-construct.ts`). | **Do.** |
| 34 | Remove deleted documents from the index | S7 | "Document deleted: The document is removed from the vector store." | `dataDeletionPolicy: 'DELETE'`; the engine tombstones removed documents; withdrawn and quarantined versions are filtered ([D-101](../../decision-log.md#d-101)). | **Do.** |
| 35 | Control cost: right-size the model, bound tokens, cap spend | S17, S16 | "Token budget optimization"; GENCOST rows in the Generative AI Lens. | Daily question cap, kill switch, tag-scoped budgets ([D-84](../../decision-log.md#d-84)); small model; tagged inference profile ([D-107](../../decision-log.md#d-107)); `maxTokens` 800. The production model is chosen by measurement in ticket 14 (not done). | **Do.** Model choice by measurement is open (ticket 14). |
| 36 | Model invocation logging | S12, S17 | Off by default. S17: "Capture full prompt, context, and response chains for compliance." S12 lists Converse and InvokeModel; it does not list `RetrieveAndGenerate` `[VERIFY]` whether its model calls appear. | Off. The audit log keeps the question and the retrieval trace, not the passages or the answer text, on purpose (a second copy of document text). | **Do not.** Decision pending: proposed ticket 66 in `docs/aws-best-practices-2026-11-18.md`. |
| 37 | Trace each request; latency per retrieval stage | S15, S16 | "retrieval latency tracked per stage (embedding, search, and re-ranking)". | X-Ray on the Lambda and API stage, a `Latency` metric, the retrieval trace in the audit record ([D-76](../../decision-log.md#d-76)). `RetrieveAndGenerate` is 1 call, so its stages cannot be split. | **Partly.** Per-stage timing is possible only on the Converse path. |
| 38 | IAM least privilege | S17 | "Restrict access to specific documents or embeddings through IAM." | KB role: read on the indexed prefixes only, 7 `s3vectors` actions on 1 bucket and index, `InvokeModel` on the embedding model only, `aws:SourceAccount` condition. Query role: `foundation-model/*` in every Region. | **Partly.** Ticket 68 narrows the Region wildcard and adds `aws:SourceArn`. |
| 39 | Encrypt at rest | S13 | "By default, Amazon Bedrock encrypts this data using an AWS-owned key. Optionally ... a customer managed key." | Corpus bucket SSE-S3, vector bucket AES256, AWS-owned or AWS-managed keys elsewhere (`docs/aws-best-practices-2026-11-18.md`, SEC08). No customer managed key. | **Do.** A customer managed key is optional; the audit-log key is proposed ticket 66. |
| 40 | Encrypt in transit | S13 | TLS to connectors and stores. | All SDK and source calls use HTTPS; the corpus bucket denies non-TLS. The API allows TLS 1.0. | **Partly.** Ticket 64. |
| 41 | Private connectivity (VPC endpoints) | S14 | PrivateLink lets traffic from a VPC reach Bedrock "without the use of an internet gateway, NAT device". | No VPC. Every Lambda runs outside a VPC and calls AWS endpoints over TLS with signed requests. | **N/A.** PrivateLink is for VPC traffic; we have none. |
| 42 | Multimodal content (images, diagrams) | S1, S3, S15 | Nova multimodal embeddings or the BDA parser. S3: "RetrieveAndGenerate API is not supported for knowledge bases with multimodal embedding models and S3 content buckets". | Text only. Attachment and BDA extraction were deleted ([D-71](../../decision-log.md#d-71)). | **N/A** today. Future: ticket 62. Note the S3 limit: a multimodal KB on our S3 bucket would lose `RetrieveAndGenerate`. |
| 43 | Prompt caching | S11 | Supported on Converse, InvokeModel and Prompt management. It "can help when you have workloads with long and repeated contexts". Minimum prefix: 4,096 tokens for Claude Haiku 4.5, 512 for Claude Haiku 5.5. | Not used. | **N/A.** `RetrieveAndGenerate` is not in the supported list. On the Converse path the fixed prefix is the short `SYSTEM_PROMPT` (about 80 words), below every minimum; the passages change per question. |

## 2. Where we deviate on purpose

Each item is a recorded decision, not an oversight.

1. **No hybrid search.** AWS recommends it for corpora with exact identifiers (S15). A KB on S3 Vectors cannot
   do it (S2, S4). The owner chose S3 Vectors for cost and confirmed it on 2026-11-18
   ([ADR-0017](../../adr/0017-owner-selects-s3-vectors-two-stack-target.md),
   [D-52](../../decision-log.md#d-52), `docs/system/alternatives-and-cost.md`). The exact-ID index gives
   `related` links for known identifier formats ([D-53](../../decision-log.md#d-53)).
   **Reverses if:** the golden set shows an identifier recall gap that reranking and decomposition cannot close.
2. **No reranker on the default path.** AWS has no Rerank model in eu-west-1 (S5); the EU rule allows
   eu-central-1 only ([D-45](../../decision-log.md#d-45), [D-111](../../decision-log.md#d-111)). The Converse path
   has it behind a switch ([D-100](../../decision-log.md#d-100)). Ticket 21 decides on numbers.
3. **Fixed-size chunks, not hierarchical or semantic.** S1 advises against hierarchical chunking on S3
   Vectors. Semantic chunking adds a model cost at ingestion (S1). Chunking is a one-way door
   ([D-22](../../decision-log.md#d-22)); structure-aware pre-split sections are ticket 17.
4. **Bedrock's default generation prompt.** A custom prompt template lost citations in a live test, and an
   answer with no citation refuses ([D-58](../../decision-log.md#d-58)). Note: S2 says the default prompt holds
   generic example questions and answers. That is a reason to retry a custom prompt with both placeholders.
5. **Grounding outside `RetrieveAndGenerate`, once per answer.** AWS shows the guardrail in-call (S2). We
   run contextual grounding once in the Answer policy so every answer path is checked the same way, with 1
   guardrail charge ([D-49](../../decision-log.md#d-49)). The in-call guardrail holds only input and PII
   policies ([D-99](../../decision-log.md#d-99)).
6. **Grounding on the Classic tier.** S9 says Standard handles conversational answers better. CloudFormation
   has no `TierConfig` for contextual grounding, so it stays Classic ([D-106](../../decision-log.md#d-106)).
7. **The grounding source is clamped to 50,000 characters.** S9 says 100,000. The eu-west-1 quota table says
   50 text units, so we use the lower number ([D-105](../../decision-log.md#d-105)).
8. **Our own evaluation runner, not Bedrock evaluation jobs.** Evaluation runs through `/query`, so it
   measures what users get ([D-83](../../decision-log.md#d-83)).
9. **A stale index answers and warns.** S17 asks for freshness policies; ours warns instead of refusing
   ([D-75](../../decision-log.md#d-75)).
10. **No answer cache and no hidden retry.** Every answer passes the checks again; a hidden retry would be an
    unseen paid call ([ADR-0007](../../adr/0007-cost-control-mechanism-query-count-cap.md)).
11. **No document-level access control.** Only employee-readable pages are indexed
    ([ADR-0010](../../adr/0010-index-only-employee-readable-corpus.md)).
12. **Query decomposition is built but off.** It adds latency and is not always a win; it waits for a
    measurement (`docs/14_rag_quality_roadmap.md` R2, ticket 21).

## 3. The 5 changes with the best value for the cost

Ranked by value per hour. Effort: XS is under 1 hour, S under 1 day, M 1 to 3 days. Proposed ticket numbers
start at 71, because `docs/aws-best-practices-2026-11-18.md` already proposes 63 to 70.

1. **Write the golden set and set the bars (ticket 13, M, owner time).** Every other quality change below
   needs it. AWS calls a labelled query set the only way to detect drift (S15). Aim for real questions from
   `/feedback`, with an expected source per answerable case, and at least 20 refusal and prompt-injection cases.
2. **Score retrieval separately: recall@k (proposed ticket 71, S).** Run the golden set once on
   `generationPath=converse` with no reranker in dev. That path traces every retrieved result in order. Add a
   recall@k and MRR (mean reciprocal rank) report to `eval/scoring.py`. No serving code changes. It tells a
   retrieval miss from a generation miss (S19: "evaluating the retrieval process independently").
3. **Test the reranker on `RetrieveAndGenerate`, and measure decomposition (ticket 21, S to M).** 1 dev call
   tells whether `rerankingConfiguration` (S4) accepts the eu-central-1 Rerank ARN. If yes, reranking moves to
   the default path as configuration, with no custom code. Then compare baseline, decomposition and rerank on
   the golden set, with cost and p95 latency.
4. **Sweep the number of results: 6, 12, 20 (proposed ticket 72, XS to S).** It is configuration only
   (`NUMBER_OF_RESULTS`). `docs/system/alternatives-and-cost.md` says 6 roughly halves input tokens. With a
   reranker, retrieve wide and keep the best few (S15). Run it with change 3.
5. **Turn on the relevance filter and calibrate both thresholds (proposed ticket 73, S; threshold work in
   tickets 13 and 14).** The grounding adapter already sends the query. Add a `RELEVANCE` filter to the
   grounding guardrail, cut a new version (the D-87 rule), and pick both thresholds from the golden-set
   curve. If relevance catches the faithful non-answers, ticket 42 can delete the answerability judge and
   save 1 model call per question.

Runner-up: a 1-page authoring guide for corpus owners from S18 (XS), and ticket 17 (structure-aware chunking,
M), which is the largest retrieval change open but needs a re-index and the golden set first.

## 4. What only a measurement on real data can answer

No document can settle these. Each needs the golden set (ticket 13) run through `/query` in dev.

1. **Does the right document reach the model?** Recall@k and MRR at k = 6, 12 and 20, split by category
   (factual, exact identifier, multi-hop). An identifier gap here is the trigger to revisit hybrid search.
2. **Where should the grounding threshold sit?** The rate of good answers refused against the rate of
   unsupported answers passed, at thresholds from 0.5 to 0.9, on Classic. Today 0.7 is a placeholder
   (`DEFAULT_GROUNDING_THRESHOLD`). Add the relevance threshold to the same curve.
3. **Do the reranker or query decomposition earn their cost?** Citation recall, faithfulness, cost per
   question and p95 latency for baseline, decomposition and rerank (ticket 21). S15 warns that stacked
   stages give less than additive gains.
4. **Do section-sized chunks beat 512 tokens with 20% overlap?** And does a 512-dimension index keep recall?
   Both are one-way doors, so test them in the ticket 17 experimental KB, not in place.
5. **Which model and which checks are needed?** The cheapest generation model that meets the bars
   (ticket 14), and whether the answerability judge adds anything over grounding plus relevance (ticket 42).

## What this check could not read

- AWS Prescriptive Guidance, Security Reference Architecture, "Capability 2 ... RAG"
  (https://docs.aws.amazon.com/prescriptive-guidance/latest/security-reference-architecture/gen-ai-rag.html):
  the fetch returned no page body twice. The security rows use S12 to S14 and S17 instead.
- S19 is long; the fetch returned the evaluation and dataset sections only, not its tuning section.
- Whether `RetrieveAndGenerate` accepts a reranker ARN in another Region: not documented (ticket 21).
- Whether model calls made inside `RetrieveAndGenerate` appear in model invocation logs: S12 does not list
  the operation, while S2 says the default prompt "is visible in model invocation logs" `[VERIFY]`.
- Live state: this check made no AWS call. Live facts come from the dated records it cites.
