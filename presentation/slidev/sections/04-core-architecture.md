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
.w-core { width: 800px; margin: 14px auto 0; }
</style>

<!--
Alright.

This is what I've put together.

Everything in the big box runs on AWS.

On the left are the things it talks to.

Backstage and coding agents ask the questions, and GitLab and Confluence hold the docs.

A solid arrow carries data, and a dashed arrow is control.

[click] The first phase is importing.

Twice a day, a Step Functions workflow called ImportSource runs 2 importer Lambdas, and they copy the changed pages from each source into an S3 bucket.

[click] The second phase is indexing.

The import puts a small request on an SQS queue, and a small Lambda reads it and starts a second workflow, IndexSource.

IndexSource runs a Bedrock Knowledge Base ingestion job.

A Knowledge Base is the Bedrock service that does the chunking and embedding for us.

And that job chunks the documents, embeds them with Titan, and writes the vectors into S3 Vectors.

[click] The third phase is generating.

A question goes through API Gateway to one Query Lambda.

The Lambda searches S3 Vectors and sends the chunks to a Claude model on Bedrock.

And it checks the answer with Bedrock Guardrails.

[click] And underneath, there's gathering feedback.

Thumbs-downs and alarms end up as an email.

If you look on the right, S3 Vectors is where the 2 halves meet.

Indexing writes the vectors, and every question reads them.

And all of it is defined in AWS CDK.

So the first thing I needed to solve was getting the documentation into AWS.

So let's start there.

**Not spoken:**
- Schedules: 03:00 and 12:00 UTC (`infra/constructs/sync-timing.ts`, `SYNC_SCHEDULE_HOURS_UTC`). Both schedules stay disabled until `syncSchedulesEnabled` is true.
- "Ingestion job" is the AWS name (StartIngestionJob); in our terms it is indexing. Never say "ingestion" for import.
- The ops band shows the EventBridge Pipe of D-270 (deployed to dev, not to production): FeedbackTable stream to the Pipe, the Pipe to `OpsAlerts`.
- Component: `components/anim/CoreMap.vue`, focus `all`, steps 1 to 4 draw 1 dashed box per phase.

**Reference (not spoken):**
- Every icon on the map is a resource in the synthesized templates (`cdk synth` with 1 GitLab project and 1 Confluence space): RagIngestionStack holds the Scheduler schedules, ImportSource, the importer and cleanup Lambdas, the 2 Secrets Manager secrets, the corpus bucket, SystemStateTable (construct id `FreshnessTable`), the SQS queue, the consumer Lambda, IndexSource, the Knowledge Base `rag-s3v-kb` with 2 S3 data sources, the S3 Vectors index and the `OpsAlerts` topic. RagRetrievalStack holds API Gateway (`POST /query`, `POST /feedback`), the Query Lambda, 2 guardrails (input and output, grounding), ConversationTable, FeedbackTable, the feedback EventBridge Pipe with its dead-letter queue, the audit log group, the dashboard and the alarms.
- Not drawn: the cleanup Lambdas (they delete the content of projects or spaces no longer configured; the importers themselves delete removed pages), the acceptance and finalise Lambdas of the sync workflows (AcquireImport and AcceptIndexRequest use the acceptance Lambda; FinaliseResult commits freshness), the dead-letter queues, the Budget watcher and AWS Budgets (they set the Spend stop, D-84), and 3 opt-in extras: Bedrock invocation logging, the dev-only MCP test gateway and the evaluation schedule (`infra/retrieval-stack.ts`). Drawn in the operations band: the failure emails from ImportSource and IndexSource to `OpsAlerts` (sns:Publish in both state machine roles).
- "2 importers": GitLabImportFn and ConfluenceImportFn, 1 per configured source. Neither exists when no source is configured.
- Icons: official AWS Architecture Icons (package 07312026, in `public/aws-icons/`). The Knowledge Bases node uses the Amazon Bedrock icon. The feedback Pipe uses the Amazon EventBridge icon: the repo has no EventBridge Pipes icon.
- Sources: components/anim/CoreMap.vue; infra/ingestion-stack.ts; infra/retrieval-stack.ts; infra/constructs/sync-timing.ts (cron 0 3,12); infra/constructs/import-source-construct.ts; infra/constructs/index-source-construct.ts; infra/constructs/query-api-construct.ts; infra/constructs/feedback-notify-construct.ts (the EventBridge Pipe, filter verdict = down; D-270, deployed to dev, not to production); src/implementations/s3vectors/hybrid-retrieval.ts:31, 52; infra/config.ts (assertEuModelArn); docs/system/system-map.md; D-265.
-->
