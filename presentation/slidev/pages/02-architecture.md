---
layout: default
clicks: 3
---

<div class="sec">02 · Solution architecture</div>

# System Context and Logical Architecture

<p class="sub">Ingestion and indexing prepare the documents on a schedule; answering reads the index for each question.</p>

<Arch :step="$clicks" />

<!--
Before any AWS service, here is what the system does. There are three responsibilities, and each row reads from left to right. *(Point to the two external boxes.)* On the left are the two things outside the system: our sources, GitLab and Confluence, at the top, and engineers asking from Backstage at the bottom.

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

# Application Architecture

<p class="sub">Ask the Docs is a knowledge-query API with its own responsibilities; Backstage is its first consumer.</p>

<div class="appw"><AppArch :step="$clicks" /></div>

<style>.appw { width: 880px; margin: 0 auto; }</style>

<!--
These responsibilities make up an application, and its boundary matters more than any single AWS service.

On the left are the consumers. Engineers use a chat widget in Backstage, the frontend plugin. It calls the Backstage backend plugin, which knows the signed-in user. The backend plugin applies per-user limits, adds a hash of the user's identity and, in the protected mode, a shared secret. Then it calls our API.

In the middle is the knowledge-query API: one API, with one route for questions, and it owns everything that makes an answer trustworthy. It checks the request at the edge. It enforces the content pause, the daily limit and the spend stop. It keeps conversation sessions and rewrites follow-up questions. It retrieves passages, builds the prompt and generates the draft. It runs the answer policy, and it writes an audit record for every answer.

[click] On the right are its dependencies. It reads the searchable index, and it keeps limits and sessions in a state store. A separate scheduled service prepares the documents: it reads the approved scopes in GitLab and Confluence, writes the index, and keeps its locks and freshness markers in the same state store.

[click] This boundary is what makes a second consumer possible. An MCP gateway for coding tools could call the same API and reuse every server-side check: retrieval, validation, masking, the daily limit and the audit record. It would not inherit what the Backstage backend adds: the signed-in user, per-user limits and session identity. A second consumer would need its own. That consumer is proposed, not deployed, and I come back to it near the end.

The application is the subject; AWS is where it runs.

**If useful:**
- The backend plugin is the only intended caller in the protected mode, because only it holds the shared secret.
- The answer policy holds three checks: citations, grounding and a non-answer check. They come in the question path.

**Reference (not spoken):**
- MCP status: a test gateway ran in development without sign-in; only Claude Code was tested, once (DX-02). The gateway is not deployed now.
Sources: frontend/packages/backstage-plugin-rag-backend/src/router.ts:63-66, 172-183; src/modules/serving/handler.ts:43-70; src/modules/router/router.ts:95-130; infra/constructs/query-api-construct.ts:272-297; docs/system/system-map.md:188; D-162; D-207.
-->

---
layout: default
clicks: 2
---

<div class="sec">02 · Solution architecture</div>

# AWS Solution Architecture

<p class="sub">Storage and compute in eu-west-1; model inference within the EU.</p>

<div class="awsw"><AwsArch focus="all" :step="$clicks" /></div>

<!--
This is the AWS architecture, and it is the map for the rest of the session. Each section returns to it and highlights its own part, so for now I name the parts and leave the detail for later.

*(Trace the top row left to right.)* The top row is the question path, in blue, and it runs once for each question. The Backstage plugin calls API Gateway, which calls one query Lambda function. The Lambda keeps limits and sessions in DynamoDB. It calls the Bedrock runtime more than once per question: once to turn the question into a vector with Titan, once to generate the draft with Claude Haiku 4.5 through the Converse API, and once more for a check on the draft. A follow-up question adds a fourth call. It queries the S3 Vectors index directly, runs a separate grounding check through Bedrock Guardrails, and writes an audit record to CloudWatch.

[click] The bottom row is document preparation, in dashed green, and it runs on a schedule. EventBridge Scheduler starts the ExportAll workflow at 03:00 and 12:00 UTC. Its exporter Lambdas read the approved GitLab projects and Confluence spaces, with tokens from Secrets Manager, and write the documents into an ordinary S3 bucket. ExportAll then starts a second workflow, IngestAll, which runs a Bedrock Knowledge Base job that turns the documents into vectors in S3 Vectors.

[click] Around both are the operational parts: CloudWatch alarms and AWS Budgets, which notify by email through SNS.

The two pipelines share two things: the S3 Vectors index, which is the main data connection, and DynamoDB, where each keeps its own records. Everything is defined in AWS CDK, in eu-west-1, and model inference uses EU inference profiles.

The document's journey starts at the bottom left.

**If useful:**
- Per answered first question: 1 Titan embedding, 1 Converse answer call with a guardrail attached, 1 ApplyGuardrail grounding call and 1 Converse non-answer check. A follow-up adds 1 Converse rewrite. The edge label "embed · 2-3 Converse calls" means exactly that.
- The question path does not use the Knowledge Base retrieval API; I explain why in the indexing section.

**Reference (not spoken):**
- Full count per case: appendix A9.
- Schedule start times are not completion times; a run finishes later, and only a complete run advances the freshness marker.
Sources: docs/system/system-map.md:119-121; infra/ingestion-stack.ts; infra/retrieval-stack.ts; src/implementations/s3vectors/hybrid-retrieval.ts:31, 52-58; src/implementations/bedrock/converse-generation.ts; src/compose.ts:94-96, 129-130; infra/constructs/sync-timing.ts:43-45; infra/constructs/export-all-construct.ts:46-63.
-->
