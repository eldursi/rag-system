---
layout: default
clicks: 2
---

<div class="sec">02 · Solution architecture</div>

# AWS Solution Architecture

<p class="sub">Document preparation and answering share an index.</p>

<div class="awsw"><AwsArch focus="all" :step="$clicks" /></div>

<!--
This is the AWS architecture I designed around that conceptual approach. It is the map for the rest of the session. I will highlight each part and explain how it works, starting with how I obtain the documents.

*(Trace the top row left to right.)* The top row is the question path, in blue, and it runs once for each question. The Backstage plugin calls API Gateway, which calls one query Lambda function. The Lambda keeps limits and sessions in DynamoDB. It calls the Bedrock runtime more than once per question: once to turn the question into a vector with Titan, once to generate the draft with Claude Haiku 4.5 through the Converse API, and once more for a check on the draft. A follow-up question adds a fourth call. It queries the S3 Vectors index directly, runs a separate grounding check through Bedrock Guardrails, and writes an audit record to CloudWatch.

[click] The bottom row is document preparation, in dashed green, and it runs on a schedule. EventBridge Scheduler has one schedule per source, at 03:00 and 12:00 UTC. Each starts its own ExportSource execution. The exporter Lambdas read the approved GitLab projects and Confluence spaces, with tokens from Secrets Manager, and write the documents into an ordinary S3 bucket. When an export is usable, it sends one request to an SQS queue. A consumer Lambda starts an IngestSource execution, which runs a Bedrock Knowledge Base job that turns the documents into vectors in S3 Vectors.

[click] Around both are the operational parts: CloudWatch alarms and AWS Budgets, which notify by email through SNS.

The two pipelines share two things: the S3 Vectors index, which is the main data connection, and DynamoDB, where each keeps its own records. Everything is defined in AWS CDK, in eu-west-1, and model inference uses EU inference profiles.

The document's journey starts at the bottom left.

**If useful:**
- Per answered first question: 1 Titan embedding, 1 Converse answer call with a guardrail attached, 1 ApplyGuardrail grounding call and 1 Converse non-answer check. A follow-up adds 1 Converse rewrite. The edge label "embed · 2-3 Converse calls" means exactly that.
- The question path does not use the Knowledge Base retrieval API; I explain why in the indexing section.

**Reference (not spoken):**
- Full count per case: appendix A7.
- Schedule start times are not completion times; a run finishes later, and only a complete run advances the freshness marker.
Sources: docs/system/system-map.md:119-121; infra/ingestion-stack.ts; infra/retrieval-stack.ts; src/implementations/s3vectors/hybrid-retrieval.ts:31, 52-58; src/implementations/bedrock/converse-generation.ts; src/compose.ts:94-96, 129-130; infra/constructs/sync-timing.ts:43-45; infra/constructs/export-all-construct.ts:46-63.
-->

---
layout: default
clicks: 3
---

<div class="sec">02 · Solution architecture</div>

# Logical System Architecture

<p class="sub">Ingestion and indexing prepare the documents on a schedule; answering reads the index for each question.</p>

<Arch :step="$clicks" />

<!--
The AWS map has three main responsibilities. This view separates them before I follow the services in detail. *(Point to the two external boxes.)* On the left are the sources, GitLab and Confluence, and engineers asking from Backstage.

[click] The first responsibility is ingestion. On a schedule, the system exports the approved pages from the sources and stores them, each with a small metadata file, in storage we control. Ingestion ends there.

[click] The second is indexing, also on a schedule. It cuts the stored documents into passages, turns each passage into a vector, a list of numbers that captures its meaning, and writes the vectors into the index. Ingestion and indexing are separate because different components do them and they fail in different ways: our own exporters do ingestion, and a managed Bedrock service does indexing.

Those two together are the background pipeline. It runs on a timer, and nobody waits for it.

[click] The third is answering, the online pipeline, which runs for each question while an engineer waits. The system retrieves the most relevant passages from the index, augments the prompt with them, generates a draft answer, and validates the draft before it returns it with its sources, or refuses. Retrieve, augment, generate, validate: those four words carry the rest of the question path.

The index is what connects the two pipelines: indexing writes it, and answering reads it.

To keep this concrete, I follow one document and one question all the way through: the sample Incident Response Runbook, and the question "Who owns the communications?".

**If useful:**
- "Augment" just means putting the retrieved passages into the prompt next to the question.
- Every answer passes through usage limits before any model is called.

**Reference (not spoken):**
- Three builds on this slide; the click count must stay at 3.
- The Bedrock "ingestion job" is indexing in our terms; slide 10 makes that distinction explicit.
Source: docs/system/system-map.md.
-->

---
layout: default
clicks: 2
---

<div class="sec">02 · Solution architecture</div>

# Application Components and Responsibilities

<p class="sub">Ask the Docs provides a query API. Backstage is its first client.</p>

<div class="appw"><AppArch :step="$clicks" /></div>

<style>.appw { width: 880px; margin: 0 auto; }</style>

<!--
These responsibilities make up an application, and its boundary matters more than any single AWS service.

On the left are the consumers. Engineers use a chat widget in Backstage, the frontend plugin. It calls the Backstage backend plugin, which knows the signed-in user. The backend plugin applies per-user limits, adds a hash of the user's identity and, in the protected mode, a shared secret. Then it calls our API.

In the middle is the knowledge-query API. The handler checks requests and writes audit records. The router applies the content pause and cost controls. It opens a conversation, then calls generation. Generation rewrites follow-ups, retrieves passages, builds the prompt and calls Bedrock Converse. The answer policy validates the draft before the conversation is saved.

The modules depend on interfaces for their services. The composition file connects those interfaces to AWS implementations. The same router can use fake implementations in tests without AWS calls. This separation does not move the components into separate deployed services: they run in one query Lambda.

[click] On the right are its dependencies. It reads the searchable index, and it keeps limits and sessions in a state store. A separate scheduled service prepares the documents: it reads the approved scopes in GitLab and Confluence, writes the index, and keeps its locks and freshness markers in the same state store.

[click] This boundary makes a second consumer possible. A development MCP gateway calls the same API and reuses its retrieval, validation, configured masking, daily limit and audit record. It does not inherit the identity or per-user limits supplied by the Backstage backend. A company gateway would need its own access controls. I return to this route after Backstage.

**If useful:**
- The backend plugin is the only intended caller in the protected mode, because only it holds the shared secret.
- The answer policy holds three checks: citations, grounding and a non-answer check. They come in the question path.

**Reference (not spoken):**
- MCP status: the repository records a dev-only test gateway without sign-in and one Claude Code call. Cursor is not tested. Confirm current deployment status before the talk.
Sources: frontend/packages/backstage-plugin-rag-backend/src/router.ts:63-66, 172-183; src/modules/serving/handler.ts; src/modules/router/router.ts; src/modules/interfaces/; src/compose.ts; infra/constructs/query-api-construct.ts:272-297; docs/system/system-map.md:188; D-162; D-207.
-->
