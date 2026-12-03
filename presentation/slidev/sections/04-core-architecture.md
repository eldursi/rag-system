---
layout: default
clicks: 4
---

<div class="sec">4 · Core architecture</div>

# Applying RAG at Dunelm

<div class="w-core"><CoreMap focus="all" :step="$clicks" /></div>

<style>
/* Full-height map: less page padding so the caption fits, with no text shrunk. */
.slidev-layout { padding-top: 12px; padding-bottom: 2px; }
.slidev-layout .sec { margin-bottom: 2px; }
.w-core { width: 800px; margin: 0 auto; }
</style>

<!--
So this is what I've put together. It's the whole system on 1 slide, and everything inside the big box runs in our AWS account, in eu-west-1. Outside it, on the left, are the things it talks to: Backstage and coding agents ask the questions, and GitLab and Confluence hold the docs.

*(Point to the legend.)* A solid arrow carries data. A dashed arrow is control: one part starting or steering another. Each icon is the AWS service, with the name we gave it underneath.

[click] It works in 3 phases. First, importing the docs. Twice a day, at 03:00 and 12:00 UTC, EventBridge Scheduler starts ImportSource, a Step Functions workflow, once for each source. ImportSource takes the Source lock in DynamoDB. Then the importer Lambdas use their tokens from Secrets Manager and copy only the pages that changed, from the GitLab projects and Confluence spaces configured for import, into the corpus bucket in S3. Each page gets a metadata file next to it.

[click] Second, indexing the docs. When an import is done, ImportSource puts a small index request on an SQS queue. A consumer Lambda picks it up and starts IndexSource, a second Step Functions workflow. IndexSource runs a Bedrock Knowledge Bases ingestion job, which reads the documents, splits them into chunks, embeds them with Titan Text Embeddings V2 and writes the vectors into S3 Vectors.

[click] Third, generating from the docs, once per question. Backstage, or a coding agent, calls API Gateway, and API Gateway calls 1 Query Lambda. The Lambda checks the pause switch and today's question count in the SystemStateTable, and it keeps the conversation in the ConversationTable. It embeds the question, runs a hybrid query on S3 Vectors, and passes the question and up to 12 chunks to Claude Haiku 4.5 on Bedrock. Before the answer goes back, Bedrock Guardrails checks that it's grounded in those chunks. So: retrieval, augmentation, generation.

[click] And underneath all 3 sits operations. A thumbs-down lands in the FeedbackTable, and an EventBridge Pipe on its stream sends an email through SNS. CloudWatch holds the logs, the audit records, the dashboard and the alarms, and the alarms email the same topic. So does a failed import or indexing run.

That's the map for the rest of the talk. S3 Vectors is where the 2 halves meet: indexing writes it and generating reads it. All of it is defined in AWS CDK.

So let's start where the docs start: importing.

**If useful:**
- Per answered first question: 1 Titan embedding, 1 Converse answer call with a guardrail attached, 1 ApplyGuardrail grounding call and 1 Converse non-answer check. A follow-up adds 1 Converse rewrite.
- The question path doesn't use the Knowledge Bases retrieval API; I explain why in the answering section.
- Schedule start times are not completion times. A run finishes later, and only a complete run moves the freshness marker.

**Reference (not spoken):**
- Every icon on the map is a resource in the synthesized templates (`cdk synth` with 1 GitLab project and 1 Confluence space): RagIngestionStack holds the Scheduler schedules, ImportSource, the importer and cleanup Lambdas, the 2 Secrets Manager secrets, the corpus bucket, SystemStateTable (construct id `FreshnessTable`), the SQS queue, the consumer Lambda, IndexSource, the Knowledge Base `rag-s3v-kb` with 2 S3 data sources, the S3 Vectors index and the `OpsAlerts` topic. RagRetrievalStack holds API Gateway (`POST /query`, `POST /feedback`), the Query Lambda, 2 guardrails (input and output, grounding), ConversationTable, FeedbackTable, the feedback EventBridge Pipe with its dead-letter queue, the audit log group, the dashboard and the alarms.
- Not drawn: the cleanup Lambdas (they write the removal markers), the dead-letter queues, and the Budget watcher and AWS Budgets (they set the Spend stop, D-84). Drawn in the operations band: the failure emails from ImportSource and IndexSource to `OpsAlerts` (sns:Publish in both state machine roles).
- "2 importers": GitLabImportFn and ConfluenceImportFn, 1 per configured source. Neither exists when no source is configured.
- Icons: official AWS Architecture Icons (package 07312026, in `public/aws-icons/`). The Knowledge Bases node uses the Amazon Bedrock icon. The feedback Pipe uses the Amazon EventBridge icon: the repo has no EventBridge Pipes icon.
- "Ingestion job" is the AWS name (StartIngestionJob); in our terms it is indexing.
- Sources: components/anim/CoreMap.vue; infra/ingestion-stack.ts; infra/retrieval-stack.ts; infra/constructs/sync-timing.ts (cron 0 3,12); infra/constructs/import-source-construct.ts; infra/constructs/index-source-construct.ts; infra/constructs/query-api-construct.ts; infra/constructs/feedback-notify-construct.ts (the EventBridge Pipe, filter verdict = down; D-270, not deployed); src/implementations/s3vectors/hybrid-retrieval.ts:31, 52; infra/config.ts (assertEuModelArn); docs/system/system-map.md; D-265.
-->
