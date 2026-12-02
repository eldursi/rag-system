# Speaker notes

Generated from the slide comments in `slides.md` and `pages/`. Do not edit here; edit the slide, then run `python3 scripts/speaker-notes.py`.

## 1. Ask the Docs


Someone asks a simple question: what payment types do we offer on the website? Most of us could find the answer. But it would take a while, because the answer is spread across several documents in GitLab and Confluence, and nobody tells you which of them are current.

That is the problem this application addresses: engineering knowledge that exists, but is slow to find and slow to put together. Ask the Docs answers questions like that one from our approved internal documentation, and shows the pages each answer came from.

I am going to follow two lifecycles through the architecture. The first is a document: how a page gets from GitLab or Confluence into a searchable index, and how that index keeps up as pages change. The second is a question: how an engineer's question becomes a cited answer, or a refusal. At each point I explain the decision we made there, the alternatives, and the evidence behind it, including where the evidence is still thin. Some of you build with retrieval-augmented generation every day and some of you have never touched it, so I introduce each AI concept at the point where the design needs it.

We then follow the answer through Backstage and consider how a coding assistant can use the application. We look at answer quality, engineer feedback and cost controls before returning to the complete AWS architecture. A demonstration shows the user experience. I close with the decisions and support needed for company use.

**If useful:**
- Retrieval-augmented generation, RAG for short, means: find the relevant passages first, then ask a language model to answer from them. The opening diagrams show both document preparation and question answering.
- The technical appendix contains detail for questions.

**Reference (not spoken):**
- Presenter view: `p`. Light theme on stage: `d`. Go to a slide: `g`, then the number.
- The payment question returns in the conclusion. A content owner agreed its reference answer.
Sources: presentation/slidev/README.md; .claude/reports/dev-answers-2026-11-30/README.md (reference answer).

## 2. The Knowledge Discovery Problem

*01 · Problem and application*

*(Let the question sit for a moment before the first click.)*

This is the question, and it comes from the business. The answer exists. It just does not exist in one place. In this illustration, the card and wallet methods are described in GitLab, and the instalment and credit options in Confluence.

[click] An engineer who wants the full answer has to know which systems to search, run several searches, open the candidate pages, and decide which of them are current.

[click] Only then can they put the list together: seven methods, from several documents. The document names are illustrative. The seven methods are the reference answer we agreed for this question, and I use them later as an acceptance test.

Our documentation is not the problem here, and neither is our search. The problem is that one question can need facts from several documents in more than one system, and the reader has to combine them. Scale makes that harder: the candidate lists for a company deployment name 960 GitLab projects and 127 Confluence spaces.

What we want is one place to ask, with an answer that shows where it came from.

**If useful:**
- 960 and 127 are candidates in the company deployment file. Nothing from them is approved or indexed yet.

**Reference (not spoken):**
- Likely question: "Is that the real answer?" Yes: the seven methods are the agreed reference answer. The pages on this slide are illustrative, and the system has not answered this question on company data.
Sources: D-124 (docs/decision-log.md); docs/system/non-functional-requirements.md:86; reference answer in .claude/reports/dev-answers-2026-11-30/README.md.

## 3. Asking Questions in Backstage

*01 · Problem and application*

This is the experience I am aiming for. An engineer opens the "Ask the docs" widget in Backstage, types the question in plain language, and gets an answer with links to the pages it came from.

Three things matter. The engineer does not need to know which system holds the answer, or how to write a query. The answer cites the pages it drew on, so the engineer can check it. And it sits in Backstage, where engineers already look for documentation.

This screen is an illustration of the target, not a screenshot. The answer is our reference answer and the source titles are placeholders. The widget follows the real plugin's answer view, but no Backstage host runs the plugin yet. Later in the session you see the real thing, called directly through its API.

**If useful:**
- The citation rule, precisely: every citation number in the model's draft must name a passage that was actually retrieved, and at least one must. One citation number that names no retrieved passage refuses the whole answer, even if the others are valid.
- The system does not require every sentence to carry a citation.

**Reference (not spoken):**
- Status: the frontend and backend plugins are built; they are installed in no Backstage host (DX-01).
- Citation rule: `parseCitationMarkers` returns `unknown-marker` for any out-of-range marker, and the draft becomes empty (refusal). With no marker, it returns `no-marker`, which is also a refusal.
Sources: frontend/packages/backstage-plugin-rag/README.md:12-21; FR-UX-04 (docs/system/functional-requirements.md:161); src/implementations/bedrock/converse-generation.ts:84-110, 225-229; src/modules/answering/answer-policy.ts:58-62.

## 4. Application Requirements

*01 · Problem and application*

These are the requirements the rest of the design answers to, grouped the way our requirements documents group them.

Five are functional. Index GitLab Markdown and Confluence pages. Let engineers ask in plain language inside Backstage. Make every answer cite a passage the system actually retrieved, and refuse when the checks do not pass. Index only content approved for every employee. And bound the cost with a daily question limit and a monthly budget.

Two are non-functional. Freshness: a sync is scheduled twice a day, and an answer says so when the index has fallen behind. A schedule does not guarantee two successful syncs a day; I show why when we reach indexing. And residency: everything we store stays in eu-west-1, and model inference stays inside the EU.

Each later decision points back to one of these.

**If useful:**
- "Inside the EU" is deliberate. The model calls use an EU cross-Region inference profile, which can process a request in another EU Region. The configuration refuses any profile outside the EU.
- I drafted the requirements from the code and the decision log. No formal sign-off is recorded.

**Reference (not spoken):**
- Requirement IDs: FR-ING-01, FR-ING-06, FR-UX-04, FR-ANS-01, FR-ANS-05, FR-ING-11, FR-OPS-01, FR-OPS-04; NFR-FRESH-01 with FR-ING-10 and FR-ANS-11; NFR-SEC-16.
- Freshness signals: an alarm after 22 h without a complete sync; an answer warning 48 h after the oldest captured snapshot.
Sources: docs/system/functional-requirements.md; docs/system/non-functional-requirements.md:67, 203; infra/config.ts (assertEuModelArn).

## 5. What the Application Supports

*01 · Problem and application*

Just as important is what this first version leaves out, and there are three different kinds of limit here.

On the left, things outside the functional scope. There is no Jira source. Images and attachments are not indexed: this version is text only. And there are no per-user document permissions. We index only content every employee may read, so every indexed page is meant for every employee. That is why source approval carries so much weight later on.

In the middle, an architectural choice: each question gets one retrieval pass, not an iterative agent loop. The reasons come when we reach that point in the question path.

On the right, operational targets I have not set: no service-level target and no promised recovery time. Recovery is a manual restore or rebuild. That defers the decision; it does not claim the system needs no availability target. Operational measurements can inform a future target.

And the maturity line at the bottom. This is a working implementation, deployed in a development account and evaluated on 21 invented sample pages. It has not yet run against company documentation. Built, deployed and validated are three different statements, and I keep them apart throughout.

**If useful:**
- The appendix (A9) lists each part on those three dimensions.

**Reference (not spoken):**
- Likely question: "Why no SLO?" Recorded decision D-26; the service indicators on slide 82 are how a target would be set (OPS-05).
Sources: AGENTS.md rule 7 (Jira); D-210 (images); ADR-0010 (approved corpus); D-142 (single pass); D-26 (docs/decision-log.md:305).

## 6. Why Retrieval-Augmented Generation?

*01 · Problem and application*

Within that scope, why retrieval-augmented generation? There are three obvious ways to answer the payment question.

Traditional search returns documents that might be relevant. That is useful, but it leaves the reading and combining to the engineer, which is the problem we started with.

A language model on its own writes a fluent answer, but it cannot reliably answer from our current documentation, because it has no access to it unless we give it. It knows only what was in its training data, and it may produce a plausible answer that is wrong for us.

Retrieval-augmented generation combines the two. It first retrieves the passages from our documentation that are relevant to the question, gives them to the model as context, and asks the model to answer from them and cite them. The engineer can then check the answer against its sources, and when nothing relevant is found, the system can refuse.

We also considered two other routes. Fine-tuning a model on our documentation suits facts that change every week poorly, and on its own it gives no page to cite. Putting the whole documentation set into every prompt does not scale, and every question would pay for all of it.

No ADR records the choice of RAG over these alternatives. It is engineering judgement, resting on two properties: retrieval can cite, and it can refuse.

**If useful:**
- The general technique is described by Lewis and colleagues, 2020.
- RAG does not guarantee a correct answer. Validation and evaluation, later on, are how we find out.

**Reference (not spoken):**
- Decision inventory: "Knowledge access: RAG; evidence type: engineering judgement (no ADR)". Proposed revisit condition: company evaluation shows retrieval adds too little over simpler access such as search.
Sources: presentation/slidev/qa-reference.md (principal engineers, question 2); Lewis et al. (2020), "Retrieval-Augmented Generation for Knowledge-Intensive NLP Tasks"; .claude/reports/architecture-review-2026-12-01.md section 3.

## 7. Preparing Documents for RAG

*01 · Introducing RAG*

I chose retrieval-augmented generation as the approach to explore. First I needed a way to prepare our documentation for retrieval.

I obtain the approved documents, divide them into smaller passages, and use an embedding model to represent each passage as a vector. A vector is a list of numbers. The index stores those vectors with passage information, so the system can search for relevant passages later.

This is the conceptual preparation path. I will show the AWS implementation and the choices behind it after the overall architecture.

**Reference (not spoken):**
- Sources: docs/system/system-map.md; infra/constructs/s3-vectors-kb-construct.ts.

## 8. Answering Questions with RAG

*01 · Introducing RAG*

When an engineer asks a question, the application retrieves relevant passages from the prepared index. It adds those passages to the prompt, which is the augmentation in retrieval-augmented generation. A language model then drafts an answer using that context.

The application validates the draft and returns an answer with sources, or a refusal. A citation helps the reader inspect evidence, but it does not guarantee that the answer is correct or complete.

This was the conceptual solution. Building the application around it led to the AWS architecture on the following slides.

**Reference (not spoken):**
- Sources: docs/system/architecture.md; src/modules/answering/answer-policy.ts.

## 9. AWS Solution Architecture

*02 · Solution architecture*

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

## 10. Logical System Architecture

*02 · Solution architecture*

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

## 11. Application Components and Responsibilities

*02 · Solution architecture*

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

## 12. Document Ingestion Architecture

*03 · Document ingestion*

The architecture has two background stages before anyone asks a question. The first is ingestion, and its job is narrow: get the approved pages out of GitLab and Confluence and into storage we control.

*(Point to the highlighted bottom-left of the map.)* EventBridge Scheduler has two schedules, one per source, at 03:00 and 12:00 UTC. Each starts its own execution of the ExportSource workflow, a Step Functions state machine. GitLab does not wait for Confluence. Each exporter reads its token from Secrets Manager, reads the approved scopes through the source's API, and writes each page into an ordinary, versioned S3 bucket, with a small metadata file next to it. DynamoDB holds a lock per source. S3 holds one checkpoint per scope.

The S3 bucket is where ingestion ends. Everything after it is indexing.

Those times are when a run starts. A run can finish hours later, skip its source or fail, so two scheduled runs a day are not the same as two fresh copies a day. I come back to that on the synchronisation timeline.

I follow one document through this stage: the sample Incident Response Runbook.

**If useful:**
AWS also uses the word "ingestion": a Bedrock "ingestion job" builds the index. In this review that job belongs to indexing. Our ingestion is our own export into S3. The exporters are Python, one per source, on one shared engine. Both schedules stay disabled until `syncSchedulesEnabled` is true; a manual start uses the same input, for example `{"source":"gitlab"}`.

**Reference (not spoken):**
- Schedule: 03:00 and 12:00 UTC; runs are spaced 9 h and 15 h apart.
- Likely question: "Why not on every change?" Answer on the next slide: webhooks need a public endpoint, a paid GitLab tier and a Confluence app, and Confluence has no feed that reports deletions.
- Sources: infra/ingestion-stack.ts:90-95, 122-188; infra/constructs/export-source-construct.ts; infra/constructs/sync-timing.ts; ingestion/common/engine.py; ingestion/common/lock.py.

## 13. Document Preparation: Control and Data Flow

*03 · Document ingestion*

The same preparation pipeline has two different flows. The top row is control. Each EventBridge schedule starts one ExportSource execution for its source. When that export is usable, it sends one request to a shared SQS queue. A consumer Lambda reads the request and starts one IngestSource execution. IngestSource takes over the source lock, starts a Knowledge Base ingestion job and polls it. No export waits for another source, and none waits for an ingestion job.

The lower row follows the documents. Each exporter reads approved source scopes and writes the document and metadata to the corpus bucket. The Bedrock Knowledge Base reads that bucket, chunks and embeds the content, then writes the index in S3 Vectors.

Exporters read their source tokens from Secrets Manager. DynamoDB stores a lock for each source. Export checkpoints are stored in S3, one per scope. ExportSource keeps its lock when it sends the request, and IngestSource takes it over, so the source is never unlocked between the two. The lock is released only with the commit or on a known end.

**Reference (not spoken):**
- Sources: infra/constructs/export-source-construct.ts; infra/constructs/ingest-source-construct.ts; infra/ingestion-stack.ts; ingestion/common/engine.py; ingestion/common/lock.py.

## 14. Document Integration Strategy

*03 · Document ingestion*

Getting documents into a searchable index means three separate decisions. I keep them apart because choosing our own code for one of them does not mean rejecting the managed service for the others.

The first is how we obtain the documents. We use scheduled custom exporters. They read the approved GitLab projects and Confluence spaces and write documents into an S3 bucket, and that is all they do.

The second is who parses, chunks, embeds and indexes those documents. That is a Bedrock Knowledge Base. We kept the managed capability there.

The third is where the vectors live: an S3 Vectors index in our own account. Ownership rules out a Managed Knowledge Base. Cost and operations distinguish S3 Vectors among the owned-store alternatives. I cover that decision in the indexing section.

*(Point to the two panels at the bottom.)* So why custom code for the first decision? The requirement is both sources, feeding an index we own. AWS has no managed GitLab connector at all. For Confluence, AWS no longer supports new Confluence connectors on a customer-managed knowledge base; existing ones keep working, and AWS points new users to a Managed Knowledge Base, which would not use our own index. That is a restriction on one configuration, not a rejection of managed connectors in general.

The other alternative was event-driven: GitLab and Confluence call us when a page changes. That needs a public endpoint into the system, a paid GitLab tier and a Confluence app, and Confluence has no public change feed that reports deletions. With a twice-daily schedule, push delivery gains little.

The trade-off is real. We own extraction, change detection, removals and freshness, and we maintain that code as the source APIs change. If a managed integration later covers both sources for an index we own, or the upkeep becomes excessive, I would reopen this. That revisit condition is my suggestion; it is not yet recorded.

To keep that cost down, both sources share one engine.

**If useful:**
The basis labels on the table are the review's evidence types: "constraint" means the platform left one option; "project decision" means a decision I recorded with its rationale in an ADR or the decision log.

**Reference (not spoken):**
- Evidence type: constraint (connector coverage), owner decision (Knowledge Base for indexing, D-109; vector ownership, ADR-0017). Managed KB is closed (D-149).
- Likely question: "Why not a Managed Knowledge Base, which has the connectors?" The index would not be ours; closed by D-149.
- Sources: ADR-0017:26-27; D-149; D-211 (docs/decision-log.md:2410-2415); D-50; D-109; docs/system/functional-requirements.md:321-323; docs/system/alternatives-and-cost.md:35, 66, 285; AWS, bedrock/latest/userguide/confluence-data-source-connector.html (the date AWS gives for the change is on that page).

## 15. Source Adapters and the Shared Export Engine

*03 · Document ingestion*

The two sources are different, but they are not two systems. Each has a small source-specific adapter, and both feed one shared engine and one output contract.

*(Left column.)* The GitLab adapter reads only the approved projects, and only Markdown files, with a read-only token. It detects a change by the commit SHA, so a project whose newest commit has not moved needs few API calls. It stores the Markdown as it is. The Confluence adapter reads every current page in the approved spaces with a service account, detects a change by the page version number, and stores the page as Confluence renders it, in HTML.

That HTML is the result of a replacement. Our first design converted Confluence pages to Markdown with our own converter. In use, it could not render Confluence macros, so content was lost. We replaced the converter: the exporter now asks Confluence for its rendered export view, and the Knowledge Base parses that HTML directly. That decision rests on an observed functional failure, not on a measured comparison of formats.

*(Middle.)* The shared engine runs the sync loop for both. It lists the scope, writes a file only when its content hash changes, removes pages that disappeared from the source, holds back files that are too large, saves one checkpoint per scope, and handles the retries. The lock is not in the engine: the workflow takes it.

*(Right.)* Both adapters write the same contract: a document under a source prefix, and a metadata file next to it with the URL, title, deprecated flag and modification time.

A new source means a new adapter on this engine. The engine removes the shared work, but each source still brings its own API, authentication, rate limits, change detection and format.

What an adapter can see in the first place is decided by approval.

**If useful:**
Each adapter runs in its own exporter Lambda function with its own permissions; both import the same engine. Rate limits: GitLab up to 80 calls a minute, Confluence up to 300. A withdrawn page is marked by GitLab front matter or a Confluence label, which sets `deprecated`.

**Reference (not spoken):**
- Alternatives on record for Confluence format: own Markdown converter (D-62, replaced), `atlas_doc_format`, `view`. Selected: `export_view` HTML (D-126).
- DOC-01 drift: D-77 in the decision log still says `body-format=storage`; the code uses `export_view`.
- Sources: ingestion/common/engine.py:1-59, 75, 416-418, 468-478; ingestion/gitlab_export/adapter.py:73, 137; ingestion/confluence_export/adapter.py:41, 62; ingestion/gitlab_export/gitlab_client.py:79; ingestion/confluence_export/confluence_client.py:7-14; ingestion/gitlab_export/content.py:13, 103-108; ingestion/confluence_export/content.py:17, 35-36; infra/constructs/source-export-construct.ts:29-44; contracts/document-metadata.contract.json; D-126 (docs/decision-log.md:1631-1637), replacing D-62.

## 16. Document Approval and Source Scope

*03 · Document ingestion*

The security boundary of the corpus sits here, where data enters, and it has two parts of different kinds.

The first is a human process. A content owner approves a whole GitLab project or Confluence space, in writing, and I add that scope to the allow list in the deployment configuration. The second is technical: the exporter reads only the scopes on the allow list. That part is enforced in code.

What is not enforced is the link between them. The allow list does not record who approved a scope, or when. The code proves that only listed scopes are read; it cannot prove that each listed scope was approved. That evidence lives in a process: before each deploy, the approval for every listed scope goes into the deploy report and the decision log. No approval is recorded yet.

*(Point to the amber line.)* The consequence: approval is per project or space, not per page. Any eligible document in an approved scope can enter the index without anyone approving that page. If a sensitive page is open to every employee inside an approved space, it is eligible, and anyone who can ask can get answers from it.

Whether a recorded process is enough is one of the decisions I ask this review for at the end.

Running the exporters is the job of the first workflow.

**If useful:**
- I chose a recorded process over an approvals file with a validator, because the tool has few sources (D-233). That is my decision; an organisational governance view may differ.
- Eligibility is not the same as indexing: a page also needs a supported format, successful extraction, metadata under the limit and a successful indexing job. Nothing checks its sensitivity.
- The intention is that the service account has an ordinary employee's read rights, so restricted pages stay out. That is a configuration intention, not a verified control.

**Reference (not spoken):**
- Register: SEC-04 (High, open): record approvals before the first company sync; content owners check open-to-all pages in each scope. Closure evidence: an approval list in the decision log for every listed scope.
- Withdrawal of a sensitive page depends on vector removal after deletion, which is designed, not demonstrated (DATA-02).
- Likely question: "Who can add a scope?" Whoever can change `deployment/production.json` and pass the reviewed CI diff; production has never been deployed.
- Sources: ADR-0010:16-22; ingestion/common/allowlist.py:18-34; infra/ingestion-stack.ts:52, 130; infra/deployment-config.ts:32-34; docs/13_connecting_data_sources.md:10-12; docs/owner-checklist.md:17; D-233 (docs/decision-log.md:2580); DEPLOYER.md section 2, step 5; FR-ING-11.

## 17. Orchestrating Document Ingestion

*03 · Document ingestion*

ExportSource is where most of the platform engineering in ingestion sits. It is one workflow definition. Each source runs it as its own independent execution, so GitLab does not wait for Confluence, and each execution does four things.

*(Follow the boxes left to right.)* First, it takes a lock for its source in DynamoDB, with a native conditional write. If the lock is already held, for example by a run that has not finished, this run skips the source and logs it; it sends no email.

Second, it exports the scopes. A Distributed Map starts one child execution for each GitLab project or Confluence space. The source setting `sourceExport.<source>.concurrency` limits how many children run at once; the default is one and the maximum is forty. Each child loops: check the deadline, call the exporter, and, when the source asks for it, wait for its Retry-After before the next round.

Third, a cleanup step removes scopes that left the allow list, in rounds.

Fourth, a completion step evaluates the outcome as ok, incomplete, interrupted or failed. For ok and incomplete, the export sends one message to the shared SQS queue and keeps the lock for the indexing run.

*(Bottom panels.)* Failures differ by kind. A scope that runs out of time or rounds makes the export incomplete: the request is still sent, so the changes are indexed, but the last complete sync does not move. A worker call that is killed makes the export interrupted: the lock is released, no request is sent and the next run repairs the scope and resumes from its checkpoint. Any other error makes the export fail: the workflow waits for running exporter calls first when the Map or the cleanup failed, then releases the lock and sends an alert email. If the indexing run cannot resolve its start after ten checks, one alert email goes out, the exported changes wait in S3, and the lock stays until the Owner recovers it.

*(Point to the lock line.)* One property matters for consistency. The export does not release the lock when it sends the request. IngestSource takes the lock over, renews it while it polls, and releases it only together with the commit or on a known end. So the source is never unlocked between export and indexing. An exporter checks lock ownership before it writes.

What each exporter writes is a document and a small metadata file.

**If useful:**
- Each child checks an export deadline before every exporter call. Past it, the scope ends incomplete without a call, and the next run resumes. The workflow may run for 24 hours and each exporter Lambda for 15 minutes.
- A scope listing is continued across rounds from a file in S3, so a large project never needs one long call.
- The schedules stay disabled until `syncSchedulesEnabled` is true. A manual start uses the same input, for example `{"source":"gitlab"}`.

**Reference (not spoken):**
- Verified against the synthesized templates: 2 schedules, 1 ExportSource definition, 1 Standard child per scope, `AddLock` as a native `PutItem`, `Completion` as a native evaluation, `SendIngestionRequest` to SQS.
- A lock past its expiry does not allow takeover (D-258); only the Owner recovers it, after the earlier operation is known to have stopped.
- Detailed view: next slide.
- Sources: infra/constructs/export-source-construct.ts; infra/constructs/scope-export-steps.ts; infra/constructs/cleanup-source-construct.ts; infra/constructs/sync-timing.ts; ADR-0022; D-256 to D-261.

## 18. ExportSource: Document Ingestion Workflow

*03 · Document ingestion*

This view shows two executions of the ExportSource definition. Each schedule starts the one for its source at 03:00 and 12:00 UTC. They run at the same time, and neither waits for the other.

[click] Route picks the exporter of the source. AddLock takes the source lock in DynamoDB. A held lock skips the source and writes a log entry. It does not send an email.
[click] The Distributed Map starts one child per project or space. Each round checks the deadline, calls the exporter and waits when the source asks for it, up to the maximum rounds per scope.
[click] After a cleanup of removed scopes, the completion step evaluates the outcome. An ok or incomplete export sends its own request to SQS. An interrupted export releases the lock without email. A failed export drains if needed, releases the lock and sends an email.
[click] Each child stops at a deadline before the 24 hour timeout. Unfinished scopes resume from their checkpoint on the next run.

**Reference (not spoken):**
- Limits: workflow 24 h; exporter Lambda 15 min; concurrency setting 1 by default, 40 at most. The drain before a release waits 16 min after a Map or cleanup error.
- Sources: infra/constructs/export-source-construct.ts; infra/constructs/scope-export-steps.ts; infra/constructs/sync-timing.ts; D-257, D-260.

## 19. Document Indexing Architecture

*04 · Document indexing*

Indexing starts where ingestion stopped: documents and metadata files in the S3 bucket.

*(Point to the highlighted part of the map.)* When an export is usable, it sends one request to a shared SQS queue. A consumer Lambda starts one IngestSource execution for that request. IngestSource starts a Bedrock Knowledge Base ingestion job. The Knowledge Base reads the documents of that source from the bucket, splits them into passages, embeds each passage with Titan Text Embeddings V2, and writes the vectors into the S3 Vectors index. IngestSource then records, in DynamoDB, whether the source completed.

Why a managed Knowledge Base here, when the question path calls the model and the index directly? Because indexing is where the managed service does real work for us: parsing Markdown and HTML, chunking, embedding and writing vectors, declared as one native CloudFormation resource. At query time the needs are different. We need hybrid search, our own prompt and our own conversation store, and the managed query APIs do not give us hybrid search on S3 Vectors. So the managed service builds the index, and the application owns the path that reads it.

Four concepts sit inside this one job: chunking, embedding, similarity and the vector store. Chunking comes first.

**If useful:**
This is the "ingestion job" in AWS terms. In our terms, it is indexing.

**Reference (not spoken):**
- Evidence type: owner decision (Bedrock KB for indexing, native CloudFormation, D-109); constraint (no hybrid search type on an S3 Vectors KB, D-180).
- Likely question: "Do you depend on the KB for anything at query time?" No. The query Lambda embeds with the KB's model and calls `QueryVectors` itself (D-235).
- Sources: infra/constructs/ingest-source-construct.ts; infra/constructs/s3-vectors-kb-construct.ts; D-109 (native CloudFormation KB); ADR-0017:29-38; D-180; D-203; D-235.

## 20. IngestSource: Document Indexing Workflow

*04 · Document indexing*

IngestSource indexes one source for one export. It determines whether the system can claim freshness.

A queue consumer starts one IngestSource execution for each request, named after the source and the export id. A duplicate request starts nothing. The Knowledge Base runs only one ingestion job at a time, so the jobs of GitLab and Confluence run one after the other.

[click] AcceptIngestionRequest checks the request and takes over the lock. The workflow reconciles, starts the Bedrock ingestion job and polls it every 60 seconds, renewing the lock while it polls. A busy Knowledge Base makes it wait 300 seconds and check again.
[click] Only a complete job after a complete export commits the last complete sync. The commit writes the marker and releases the lock in one DynamoDB transaction, and a heartbeat follows. An incomplete export releases the lock with no email. A failed job releases the lock and sends an email. A start that stays unresolved after ten checks sends an email and keeps the lock for the Owner.
[click] The job reads GitLab Markdown and rendered Confluence HTML from the corpus bucket. Bedrock parses, chunks and embeds those files into S3 Vectors.
[click] Lock expiry does not let a new export take the lock. The Owner recovers it after checking that the earlier operation has stopped. Real failed jobs and vector removal remain unvalidated.

**Reference (not spoken):**
- One Knowledge Base, `rag-s3v-kb`, with 2 S3 data sources (`gitlab/`, `confluence/`); 1 active ingestion job across the whole Knowledge Base (quota).
- Queue: Standard, 14 days retention, dead-letter queue after 5 receives; consumer Lambda with batch size 1.
- Sources: infra/constructs/ingest-source-construct.ts; infra/constructs/sync-timing.ts; D-256, D-258; SYNC-04; DATA-02.

## 21. Document Chunking Strategy

*04 · Document indexing*

A passage is the unit the system searches and cites, so how we cut a document into passages decides what a search can match.

*(Left.)* Fixed-size chunking cuts every so many tokens, wherever that falls. A token is about three-quarters of a word. The boundary can land in the middle of a section, as it does here, splitting the escalation path so that neither passage holds the whole answer.

*(Right.)* Semantic chunking, which we selected, places boundaries where the topic changes, so a passage tends to hold one coherent piece of content. The escalation passage, in green, stays whole: "The IC owns comms; engineers own the fix." You will see that passage again in the same colour when we answer the question.

A passage holds at most 512 tokens. That size matters because the passage is what retrieval returns: too small, and it loses the sentence that explains it; too large, and it mixes topics and dilutes the match.

*(Table.)* Two alternatives are on record. Fixed-size chunks of 512 tokens with 20 per cent overlap, which I rejected because boundaries ignore topic changes. And hierarchical chunking, which links small passages to a wider parent, but which AWS advises against on S3 Vectors. The trade-off of semantic chunking is more processing, and quality that depends on its settings.

The settings come from AWS guidance. We have not benchmarked semantic chunking against the alternatives on company documents, and the picture is illustrative: real boundaries can still join or split sections. The settings also cannot be changed in place; a change replaces the data source and re-indexes everything.

Each passage now needs a form that a computer can compare by meaning.

**If useful:**
The other two settings, a buffer of one sentence and a breakpoint at the 95th percentile, set how sensitive topic detection is.

**Reference (not spoken):**
- Configuration: `SEMANTIC`, max 512 tokens, buffer 1, breakpoint 95 (ADR-0021, D-128). Data source name suffix `-sem`: a chunking change must change the suffix or the replacement collides with the old name (D-22).
- AWS defines the buffer as surrounding sentences used to find boundaries, not percentage overlap: https://docs.aws.amazon.com/bedrock/latest/APIReference/API_agent_SemanticChunkingConfiguration.html
- Evidence type: external guidance, not compared. Evaluation priority 7 on slide 69 proposes the comparison on the company set.
- Sources: infra/constructs/s3-vectors-kb-construct.ts:222-223; ADR-0021:24-30; D-128 (docs/decision-log.md:1655-1659); D-22.

## 22. Embedding Documents with Amazon Titan

*04 · Document indexing*

This is the concept people new to RAG most need, so I take it slowly.

An embedding model reads a passage and represents it as a list of numbers: a vector. Titan Text Embeddings V2 produces 1,024 numbers for each passage. The numbers on the slide show what such a vector looks like; they are not real model output.

The useful property is that passages with related meaning produce vectors that point in similar directions. That similarity belongs to the vector as a whole. No single number means "incident" or "communications".

Two consequences follow. A question and the passages must be embedded into the same space, or their vectors cannot be compared. The simple, safe rule here is one model, Titan V2, for both. And that makes the embedding model an architectural decision, not just a model name: changing the model or its dimension means re-embedding every passage and rebuilding the index.

Titan V2 was recorded as the default, available in eu-west-1, to be revisited only if measurements show a failure. We did not compare it with other embedding models.

A vector has a direction and a magnitude in a space with 1,024 dimensions. Search compares directions: it finds the stored vectors whose direction is closest to the question's.

**If useful:**
Some model families are designed to share one space across variants; our rule avoids relying on that.

**Reference (not spoken):**
- Configuration: Titan Text Embeddings V2, dimension 1,024, distance metric cosine.
- Evidence type: default plus constraint (EU availability); no alternatives on record. Revisit: "if measurements show a failure"; slide 69 priority 7 proposes a comparison.
- Likely question: "Why 1,024 and not a smaller dimension?" No comparison is recorded; it is the default. A change needs a new index and a full re-embed.
- Sources: infra/constructs/s3-vectors-kb-construct.ts:29, 80-90; ADR-0017:35-36; docs/archive/adr/0015:38; D-22. The displayed values are illustrative: their only provenance is a commit message.

## 23. Cosine Similarity for Vector Search

*04 · Document indexing*

The index answers one question: which stored passages are most like this question? It answers it by comparing directions.

*(Point to the drawing.)* Each passage is a vector, an arrow from the origin. The drawing flattens 1,024 dimensions to two, so the angles are illustrative. The blue arrow is the question, "Who owns the communications?". The green arrow is our escalation passage, eight degrees away in this drawing, so the cosine is close to 1: a strong match. The deployment passage is 38 degrees away, a cosine of about 0.8. The onboarding passage is at right angles, a cosine of 0: low similarity in this model's space. That is not a guarantee that the texts are unrelated in meaning; it only says the model placed them far apart.

Cosine similarity is the cosine of the angle between two vectors, so it depends on direction only. *(Point to the dotted line.)* The dotted green arrow has a greater magnitude in the same direction, and its cosine with the question is the same. That magnitude is a property of the vector, not the length of the text; a longer passage does not simply produce a longer vector. What cosine guarantees is narrower: magnitude never changes the score.

Search returns the stored passages whose vectors make the smallest angle with the question's vector. Each vector is stored with its passage text and metadata, so a match brings back the words, the title, the link and the deprecated flag.

Which store holds these vectors was a significant decision.

**If useful:**
Text length can still affect a match indirectly, because a long passage that covers several topics points in a blended direction. That is a chunking effect, not a magnitude effect.

**Reference (not spoken):**
- Configuration: distance metric cosine, fixed when the index is created.
- Likely question: "Is 0.8 a good match?" These are drawn angles, not Titan V2 scores; real score ranges are model-specific and were not calibrated here.
- Source: infra/constructs/s3-vectors-kb-construct.ts:80-90 (distance metric: cosine); components/CosineAngle.vue (illustrative values).

## 24. Why Amazon S3 Vectors?

*04 · Document indexing*

Two decisions sit on this slide, and they rest on different things. The first is that we own and control the vector store. All three compared stores can live in our account in eu-west-1. That was my decision as project owner, recorded in ADR-0017: it gives us a visible index, hybrid search and chunking on our terms, embeddings that run in eu-west-1, and our own conversation store and prompt. Ownership is what rules out a Managed Knowledge Base, at the bottom of the slide.

Ownership does not choose between the three rows, because all three would live in our account. The second decision, S3 Vectors among them, rests on running cost and operations. The records say OpenSearch Serverless has a standing cost with or without questions, which does not fit about a hundred users, and that Aurora with pgvector has a cost floor and a database to operate, and at the time offered only semantic search. S3 Vectors had the lowest running cost and is declared in plain CloudFormation. I chose it without a measured bake-off.

*(Walk the table by row.)* The rows show those differences. S3 Vectors later added keyword search, which made hybrid retrieval possible; that was a benefit after the decision, not the reason for it.

Two rows are scoped on purpose. The metadata limit of 1 KB and 35 keys per vector applies to S3 Vectors behind a Bedrock Knowledge Base, our case. And on migration: in S3 Vectors, the dimension, the distance metric and the non-filterable metadata keys are fixed when the index is created, so changing any of them means a new index and a full re-index. I assessed the other two stores in less detail, so I do not claim the same constraints for them. One point holds for any store: a new embedding model or dimension means re-embedding every passage.

Below the table is a different kind of option. A Managed Knowledge Base is not another store but an approach in which Bedrock runs the connectors and the store. I closed it because the index would not be ours.

The trade-off I accepted is a newer service, chosen on ownership and running cost, without a performance comparison. If retrieval quality, latency or scale on company data falls short, the store is worth re-examining; that revisit condition is my suggestion.

That is one document indexed. But documents change.

**If useful:**
The metadata constraint is why the exporter checks every metadata file before writing it (staging slide).

**Reference (not spoken):**
- Evidence type: owner decision. Ownership (ADR-0017 "Why", D-148) rules out the Managed KB (D-149). Among owned stores the recorded reasons are running cost and operations: OpenSearch Serverless standing cost (alternatives-and-cost.md, options table, "standing price not re-checked" `[VERIFY]`); Aurora pgvector cost floor, operations burden, semantic-only search (archive ADR-0015 rethink); S3 Vectors "lowest running cost; plain CloudFormation". First chosen over a measured bake-off (D-01, D-03; ADR-0017 history).
- Cost is a minor factor against a Managed KB (3 to 8 USD a month at 25 daily users, ADR-0017); the cost argument applies to the standing cost of OpenSearch and Aurora, not to the Managed KB.
- Unassessed: OpenSearch Serverless and pgvector constraints and migration behaviour in detail. In general a pgvector metric is chosen per index operator class and an OpenSearch k-NN mapping is set per index, but neither was tested here.
- Likely question: "Was S3 Vectors latency measured?" No; dev answers took 1.8 to 3.2 s end to end on sample pages, which includes model calls.
- Sources: ADR-0017:26-38, 48-49; docs/system/alternatives-and-cost.md:29, 66; docs/archive/adr/0015:28 (Aurora); D-149; D-22; infra/constructs/s3-vectors-kb-construct.ts:4, 25-51, 83-91; AWS, s3/latest/userguide/s3-vectors-bedrock-kb.html (metadata limits with Knowledge Bases).

## 25. Document Changes and Index Updates

*04 · Document indexing*

Documents change every day, so the index has to follow them. Take the running example: a content owner edits the escalation section of a document. Each scheduled run takes four steps.

[click] First, the exporter detects what changed. For GitLab it compares commit SHAs. For Confluence it lists the pages in each space and compares their version numbers.

[click] Second, it writes only the documents that changed. A document whose bytes match what is stored is never rewritten, so the ingestion job should not need to re-embed it. We have not measured the job's cost per run.

[click] Third, it removes documents deleted at the source. Their files and metadata files leave S3, and unit tests prove that part. The vectors are designed to leave the index at the next ingestion job that completes, but no automated or live test has shown them disappear. *(Point to "untested".)* For a page withdrawn because it was sensitive, that gap matters.

[click] Fourth, IngestSource runs the ingestion job and, only when the export and the job are both complete, records the last complete sync for that source. That record is what the question path reads as freshness.

**If useful:**
- The record is written by IngestSource's CommitIngestion Lambda; the commit and the lock release are one DynamoDB transaction.
- Per-source locks stop two exports, or an export and an indexing job, working on the same source at once. The export keeps its lock when it sends the request, and IngestSource takes it over, so there is no unlocked gap.

**Reference (not spoken):**
- DATA-02 (to assess, open): proposed withdrawal test in dev: index a test page, retrieve it, delete it, run an export and its indexing run, confirm it is no longer retrieved, check session follow-ups. The runbook says a missing S3 object does not prove the vectors are gone.
- DOC-01 drift: a comment in s3-vectors-kb-construct.ts:210-211 says the DELETE policy removes removed documents on the next sync; ADR-0021:35 says it applies when a data source is deleted.
- Sources: ingestion/gitlab_export/adapter.py:1-30; ingestion/confluence_export/adapter.py:1-59; ingestion/common/engine.py:13-41, 433, 769-773; infra/constructs/s3-vectors-kb-construct.ts:210-212; infra/constructs/ingest-source-construct.ts (CommitIngestion); docs/RUNBOOK.md:264-266, 287-288.

## 26. Indexing Outcomes and Completion State

*04 · Document indexing*

IngestSource turns the changed documents of one source into vectors. Each export sends its own request, so GitLab and Confluence each get their own run. The Knowledge Base allows one active ingestion job, so the second run waits.

*(Top row.)* A queue consumer starts the run. The first step takes over the source lock from the export. The run then reconciles, starts the ingestion job, and, if the Knowledge Base is busy with the other source, waits 300 seconds and checks again. It polls the job every 60 seconds until it ends, and renews the lock at each poll.

The outcome decides what happens, and the important word is "complete". The last-complete-sync marker advances only when the job completes with no failed documents, after an export that was itself complete. If the export was incomplete, the job still indexes what changed, but the old marker stays, the lock is released and no email goes out. A failed or stopped job, or one where any document failed, sends an alert email and releases the lock. And if the start cannot be resolved after ten checks, the run sends an email and keeps the lock for the Owner, so that nothing touches that source while its state is unknown.

Two things here are not proven. The state machine's paths are tested in a simulator, not against a real failed Bedrock job. And we assume, without a test, that the previous vectors keep serving after a failed job; the code does not settle whether a failed job leaves the index partly updated.

The marker is what makes freshness visible, and a clock shows how it moves.

**If useful:**
The marker is recorded by the CommitIngestion Lambda; the commit and the lock release happen in one DynamoDB transaction conditional on lock ownership, and the partial status goes with it. A heartbeat metric is published after the commit only, which feeds the freshness alarm.

**Reference (not spoken):**
- SYNC-04 (Medium, open): index state after a FAILED or STOPPED job is unknown. Proposed treatment: a forced-failure test in dev.
- Lock lifetime: 25 h from acquisition (24 h timeout, 30 min queue handoff, 30 min margin); the takeover renews it. Expiry never allows a new export to take it (D-258).
- Detailed workflow view: slide 2 of this section.
- Sources: infra/constructs/ingest-source-construct.ts (CommitIngestion); infra/constructs/sync-timing.ts; tests/ingest-source-construct.test.ts; docs/RUNBOOK.md:219-228.

## 27. Synchronisation Timeline: Exports and Indexing

*04 · Document indexing*

*(Let the audience read the rows first.)* This is one scheduled start, drawn in hours. The lengths are examples. We have not measured them.

At hour zero the schedules fire for both sources. The two exports run at the same time. GitLab does not wait for Confluence, and Confluence does not wait for GitLab.

In this example Confluence finishes first. At that moment it sends its own request, and its IngestSource run starts a Bedrock ingestion job at once. GitLab finishes an hour later and sends its own request. That run finds the Knowledge Base busy: only one ingestion job can be active across the whole Knowledge Base, even though it has two data sources. So the GitLab run waits, checks again every five minutes, and starts its job when the Confluence job has ended.

The result: exports overlap, requests do not wait for each other, and the ingestion jobs run one after the other. Each source advances its own last complete sync when its own job completes.

**If useful:**
- The wait is the `WaitCapacity` step of IngestSource, 300 seconds per check. While it waits, the run keeps the source lock.
- With the real corpus, the order depends on which export ends first. Either source can wait.

**Reference (not spoken):**
- Illustration only: 2.5 h and 1.5 h exports, a 2 h and a 1 h job. No measured run time exists for a real source.
- Sources: infra/constructs/ingest-source-construct.ts; infra/constructs/sync-timing.ts (capacityWait 300 s); ADR-0022.

## 28. Synchronisation Scheduling and Index Freshness

*04 · Document indexing*

*(Let the audience read the two rows first.)* This is one source on a clock, over about two days. Hour zero is a complete sync. The times along the bottom are scheduled starts; the ticks sit a little later, because the marker advances when a run's indexing completes, not when the run starts.

The top row is the normal case: every scheduled run completes, and the marker advances after each one.

The bottom row is the case a platform engineer should ask about. The 12:00 run ends with an ingestion start that stays unresolved after ten checks. The run sends an email and keeps the source lock for the Owner. Lock expiry does not let a new export take it. So every later scheduled run finds the lock held and skips the source without sending an email, until the Owner has checked that the earlier operation stopped and recovers the lock.

So the schedule says twice a day, but freshness depends on runs completing. A held lock, a workflow that hits its 24-hour timeout, a busy Knowledge Base or an incomplete export each hold the marker back.

The design makes that visible in two ways. After 22 hours without a complete sync, a freshness alarm fires for that source. When the oldest snapshot is over 48 hours old, or its age is unknown, the API returns a stale flag. Backstage displays a warning.

This is an illustrative scenario built from the configured timings, not a recorded incident.

**If useful:**
- An architecture test checks that the schedule tolerates one missed run before the alarm fires.
- A gap: if a single scope cannot be listed, answers do not show it as stale; only a "partial" flag and an alarm do.
- A silent skip is also why I propose an alarm or email on a skipped run, and freshness measured per source in operation.

**Reference (not spoken):**
- SYNC-01 (Medium, open): proposed treatment: alarm on a skipped run; measure freshness per source in operation.
- Recovery: docs/RUNBOOK.md, "Concurrent-sync safety"; D-258.
- Sources: infra/constructs/sync-timing.ts; infra/constructs/ingest-source-construct.ts; contracts/query-settings.ts:167-169; src/implementations/dynamo/dynamo-freshness-check.ts:79-104; tests/architecture/sync-cadence; docs/RUNBOOK.md.

## 29. Synchronisation Failure Handling

*04 · Document indexing*

The principle for failure on the document side is that a failure should never empty the index, and only a fully successful run should claim freshness. The table separates the paths, and for each one, what is designed and what is demonstrated.

*(Row by row.)* The normal path: changed documents are written, the job completes with no failed documents, and the marker advances. The ingestion job ran in development on 21 sample pages loaded by hand. The marker advancing is shown in the workflow simulator. The last recorded development deployment used a fake GitLab source whose export failed, and no sync from a real source had completed.

A partial export: if one scope cannot be listed, its documents stay and nothing is deleted. If a run stops part-way, what was written is indexed and the rest stays at its previous version. So the index can hold a mix of newer and older documents. That is by design: stale content is better than missing content. The marker does not advance.

A source failure: an expired token, a lost lock or corrupt state fails the export of that source, which releases the lock and raises an alarm. The other source is not affected, because it runs in its own execution.

A failed indexing job is the path whose outcome we do not know. The bucket already holds the new export, and the design assumes the previous vectors keep serving, but we have not run a real failed Bedrock job. So the slide says "not known".

A start that stays unresolved keeps the lock for the Owner, as on the timeline.

*(Amber panels.)* The marker makes this visible: a freshness alarm after 22 hours, and a stale flag when the oldest snapshot is over 48 hours old or its age is unknown. Backstage displays the warning.

That is how documents enter the index and how it follows the sources. The other half of the architecture starts when an engineer asks a question.

**If useful:**
Alarms reach people only once an alert address is configured; today it is a placeholder (operations section).

**Reference (not spoken):**
- Evidence: normal path, ingestion job in dev (job GLYWCG5RXQ, 10 indexed, 0 failed; earlier BOTD9LSZ0L, 11 indexed); marker, simulator tests; partial export and source failure, unit and simulator tests; failed job, not tested live (SYNC-04).
- The recorded development index is stale. Confirm the current deployment and freshness before the talk; see docs/system/system-map.md, "Where it runs".
- Sources: ingestion/common/engine.py:9-11, 30-58, 308-311; infra/constructs/ingest-source-construct.ts; docs/RUNBOOK.md:225-229, 264-266; docs/system/failure-modes.md:262, 303, 339, 357; ingestion/common/lock.py:99-103; contracts/query-settings.ts:169 (48 h); infra/constructs/sync-timing.ts:56-65 (22 h); src/implementations/dynamo/dynamo-freshness-check.ts:82-104; D-206; .claude/reports/dev-answers-2026-11-30/README.md.

## 30. Query Processing Architecture

*05 · Retrieval and answer generation*

I now have a searchable index and a way to keep it current. The next problem is how to use it to answer a question while an engineer waits.

*(Point to the highlighted top row.)* The question arrives from the Backstage backend plugin, through API Gateway, at one query Lambda function. That function is the orchestrator. Every step that follows is a call it makes, not a separate service, which keeps the whole question path in one place we can test and trace.

It keeps its state in DynamoDB: the content pause, the freshness marker, the spend stop, the daily count and the conversation session. It queries the S3 Vectors index directly, with a hybrid query; it does not go through the Knowledge Base at query time. And it writes an audit record to CloudWatch before it answers.

Count the model operations, because a single question makes more of them than the diagram's one arrow suggests. In the normal case there are four. The configured embedding model embeds the question. The configured generation model writes the draft through Converse, with a guardrail attached. A second guardrail checks grounding through ApplyGuardrail. A separate Converse call checks whether the draft is a real answer. A follow-up can add a rewrite call before the search.

**If useful:** Two parts are not drawn. An exact-identifier lookup in DynamoDB fills a "related pages" list and never changes the answer. And a reranker is supported but switched off by default. The order of these calls matters, which is why the next slide is a sequence.

**Reference (not spoken):**
- The follow-up rewrite runs on the non-answer check model setting (`nonAnswerCheckModelArn`), falling back to `modelArn`. Both are EU inference profiles.
- Per-question counts by case: appendix A7. The daily question limit counts one unit per question, however many calls it makes.
- Likely question: "Why not the Knowledge Base Retrieve API at query time?" Bedrock Knowledge Bases offer no hybrid search type on an S3 Vectors store, so the Lambda calls `QueryVectors` itself (D-180, D-235).
- Sources: src/modules/router/router.ts:92-142; src/compose.ts:69-130; src/implementations/s3vectors/hybrid-retrieval.ts:31, 52-58; src/implementations/bedrock/converse-generation.ts:163-207; contracts/query-settings.ts:200.

## 31. Query Lambda: Internal Architecture

*05 · Retrieval and answer generation*

The query Lambda contains the application modules in one deployed function. The handler receives requests, handles feedback and writes audit records. The router checks controls and coordinates the answer. It uses the conversation service, generation and the answer policy.

The modules depend on interfaces. compose.ts supplies the DynamoDB, S3 Vectors, Bedrock and CloudWatch implementations. The same router can receive fake implementations in tests. This diagram shows responsibilities and dependency boundaries; the next diagram shows execution order.

**Reference (not spoken):**
- Sources: src/compose.ts; src/modules/serving/handler.ts; src/modules/router/router.ts; src/modules/interfaces/; src/modules/answering/answer-policy.ts.

## 32. Question Answering Sequence

*05 · Retrieval and answer generation*

This is one answered question, in order. Every arrow starts at the query Lambda, and each one carries what comes back.

The Backstage backend posts the question. The Lambda first reads DynamoDB: is answering paused, how fresh is the index, is the spend stop set, and is there room under the daily limit?

[click] Retrieval. If this is a follow-up, one Converse call rewrites it into a standalone question; that arrow is dashed because it happens only for follow-ups. The question is embedded with Titan V2. Then a hybrid query on S3 Vectors returns up to 12 passages, with deprecated pages excluded.

[click] Generation. One Converse call to Haiku 4.5, with the guardrail attached. It screens the question on the way in and masks sensitive data in the draft on the way out.

[click] Validation and reply. A citation check in plain code. A grounding check through ApplyGuardrail, which needs a score of at least 0.7. A non-answer check, which is another Converse call. Then the audit record, and only then the reply: the answer with its citations and the index freshness, or a refusal.

The audit step is a deliberate trade-off. If the audit write fails, the caller gets an error and no answer. We chose never to return an answer we cannot account for, and the cost is that an audit outage becomes an answering outage.

**If useful:** This is the normal path, not what every request does. The pause, the spend stop and the daily limit can stop the request before any model is called. A stale index does not stop it; the answer reports the index age instead. A guardrail block, a missing citation or a low grounding score each end it with a refusal. The non-answer check is the one step that fails open: if it is unavailable, the answer goes back and the audit record notes the outage. The follow-up rewrite runs without a guardrail, which I return to under security.

**Reference (not spoken):**
- Timing: the Lambda has 25 s in total, with 4 s kept back for the audit write. A request that runs out of time returns 504, and its turn is not saved (D-246).
- Exit codes: pause 503; spend stop or daily limit 429; refusal 200 with `refused: true`; grounding or audit unavailable 502.
- Sources: src/modules/router/router.ts:85-130; src/implementations/bedrock/converse-generation.ts:121-229, 272-284; src/modules/answering/answer-policy.ts:53-90; src/modules/serving/handler.ts:197, 361-362; src/implementations/serving/lambda-handler.ts:68, 166; infra/constructs/query-api-construct.ts:103; D-246.

## 33. Query API Contract

*05 · Retrieval and answer generation*

The query API is the seam between consumers and the answer path. A caller sends a question. It can send the session identifier from the prior answer to ask a follow-up. In secret-header mode, the backend also sends the shared secret and the user identity needed to bind that session.

The response includes the answer, its citations, a refusal flag, the next session, a trace identifier and the index status. The trace identifier links a user-visible response to the audit record. The freshness fields distinguish a known old index, an unknown age and a partial source.

Related pages are a separate list. They come from exact lookup and are links, never evidence for the generated answer. A valid refusal has a 200 response with `refused: true`. A typed error carries its trace ID and, when freshness was read, the index status.

**Reference (not spoken):**
- Request parsing lives at the Lambda edge. There is no separate query request contract file.
- Sources: contracts/query-response.contract.json; src/modules/serving/handler.ts; src/implementations/serving/lambda-handler.ts; frontend/packages/backstage-plugin-rag/src/chat/client.ts.

## 34. Semantic Search: Matching by Meaning

*05 · Retrieval and answer generation*

The question says "communications". The passage in the runbook says "comms". A plain keyword match would not connect those two words. Matching by meaning can, because the embeddings of the two phrasings point in similar directions.

The system takes up to the 12 nearest passages forward to the next step. It can be fewer: filters or a small corpus can leave fewer candidates.

*(Point to the two panels at the bottom.)* The recording behind this slide comes from the current system, which uses hybrid search: meaning and keywords together. Hybrid search retrieved and cited this passage. So the slide illustrates what matching by meaning contributes to that result; it is not a semantic-only run, and I cannot tell you which half of the hybrid query ranked it. The measured comparison of the two methods comes in a few slides.

This is a retrieved passage, not an answer. Nothing has been generated yet.

One page that was close to this question did not come back, on purpose.

**If useful:**
- "Up to 12" is the configured `numberOfResults`. The deprecated filter is part of the same query, not a later step.

**Reference (not spoken):**
- Hybrid is the only retriever now (D-235); semantic-only search was removed from the code after the comparison.
- Sources: .claude/reports/dev-answers-2026-11-30/q-comms-21.json (trace 9ff10618); src/implementations/s3vectors/hybrid-retrieval.ts:31, 55; D-235.

## 35. Excluding Deprecated Documents

*05 · Retrieval and answer generation*

The sample corpus contains two incident runbooks. The current one, owned by SRE. And a legacy one, which says Platform Operations owned incident response and that you page the Operations Duty Manager by phone. Both are close in meaning to our question.

The legacy page is marked deprecated in its front matter, so its metadata carries deprecated equals true, and every search filters it out. In the recorded run, none of the retrieved passages came from it.

The amber line is the important part. The legacy page was edited more recently, after it was superseded, so preferring the newest page would pick the wrong one. The filter works only because someone marked the page. An outdated page that nobody marks remains eligible for retrieval, and the system has no other way to detect conflicting documents.

Matching by meaning handles different words for the same idea well. It is weaker when the question hinges on one exact string.

**If useful:**
- The flag comes from GitLab front matter or a Confluence label (slide 17). Marking a page takes effect only after the next sync and indexing complete.

**Reference (not spoken):**
- Likely question: "What happens when two current pages disagree?" Both can be retrieved and cited; nothing detects the conflict. It is listed under limitations as a gap.
- Sources: src/implementations/s3vectors/hybrid-retrieval.ts:57; sample-corpus/runbooks/incident-response-legacy.md; recorded run q-escalation-21 (no passage from the legacy page).

## 36. Why Exact Identifiers Need Keyword Search

*05 · Retrieval and answer generation*

Engineering documentation is full of exact identifiers: ticket keys like IDN-388, error codes, port numbers, script names. When someone asks about one, they want the page that contains exactly that string.

Search by meaning is not designed to guarantee exact matches. An embedding model can represent an identifier, but the identifier carries little meaning of its own, so its vector need not sit close to the page that mentions it.

We measured this. For "What does IDN-388 change?", semantic-only search returned the page that contains IDN-388 at position 10 of 12. It was retrieved, but well below less relevant passages.

That is a measured ranking from the comparison we ran before semantic-only search was removed. It tells us where the page landed, not why the model placed it there.

Keyword search is built for exact strings, and S3 Vectors can now run both kinds of search in one query.

**If useful:**
- Across all 8 identifier questions, semantic-only search ranked the expected page first for 4; hybrid did so for 5 (slide 38).

**Reference (not spoken):**
- Case ce2 in the evaluation set. One deterministic retrieval run, no answer generated.
- Sources: eval/evaluation_set.json:28 (case ce2); .claude/reports/retrieval-ab-2026-11-26.md; D-180.

## 37. Hybrid Search in Amazon S3 Vectors

*05 · Retrieval and answer generation*

Hybrid retrieval runs both kinds of search in one query and fuses the results.

It produces two rankings. One ranks passages by meaning, as we have seen. The other uses BM25, a standard formula that ranks documents by the words they contain, weighting rare words more; a page that contains "IDN-388" ranks high for a question about IDN-388.

S3 Vectors combines the two with reciprocal rank fusion. *(Point to page B.)* Follow page B: it is only third by meaning, but first by keyword, because it contains the exact identifier. Each list gives a page one divided by a constant plus its rank, and the scores add up. So page B rises to second, while page A, high in both lists, stays first. These rankings are illustrative, not experiment output.

The fusion happens inside S3 Vectors. We set no weights; our code reads the fused score. That is a deliberate simplicity choice, and also a limit: we cannot tune the balance between the two halves.

Before we measured anything, I set the decision rule on the slide: adopt hybrid retrieval unless the automated judges rank it lower.

**If useful:** The default retrieval depth is 12. The optional `rerankerModelArn` selects the model for a Bedrock Rerank call in eu-central-1. The Lambda sends the search question and retrieved passage texts and requests all candidates back. It numbers passages in returned order. A search that misses the right passage gives the reranker no opportunity to promote it. A failed call or empty ranking stops the request. To evaluate reranking, hold the candidate set fixed and compare answer quality, latency and cost with reranking on and off. While the keyword index is still building, the query falls back to meaning only. The audit record marks this as `hybridFallback`.

**Reference (not spoken):**
- Keyword search runs on the Knowledge Base's chunk text field with the default analyser; no re-embedding was needed (D-180).
- Likely question: "Why not tune the weights?" The S3 Vectors hybrid query exposes no weights; a reranker is the supported lever, and it is off until the company set can measure it.
- Sources: src/implementations/s3vectors/hybrid-retrieval.ts:1-8, 53-71, 125; D-180 (AWS hybrid search announcement and user guide cited there).
- Reranking: src/implementations/bedrock/converse-generation.ts:149-205; contracts/query-settings.ts:199-200; contracts/runtime-constants.ts:5-8.

## 38. Semantic vs Hybrid Search: Results

*05 · Retrieval and answer generation*

*(Pause and let the audience read both halves before the conclusion.)*

This slide holds two different kinds of evidence, and they answer different questions.

On the left is retrieval ranking. Of the 8 exact-identifier questions, semantic-only search ranked the expected page first for 4; hybrid ranked it first for 5. IDN-388 moved from position 10 to position 2. Across all 25 cases with an expected page, that page appeared somewhere in the top 12 for both methods, every time. So hybrid improved the ordering for identifiers. It did not find anything semantic search had missed entirely.

On the right is answer evaluation: the cases answered end to end, two runs each, and scored by automated judges. Relevance was identical. Correctness and faithfulness are the means for the 15 factual cases, and they need one detail to read correctly: the judges score only answered cases. A refusal gets no score. *(Point to 0.983.)* Hybrid answered all 15 factual cases; 14 scored 1.0 and one scored 0.75, and 14.75 divided by 15 is 0.983. Semantic-only refused that case, so its 1.000 is the mean of the 14 it answered.

So the fall is one case. Semantic-only search refused it on both runs; hybrid answered it correctly, with a small inference the judge scored 0.75. My rule said "unless the judges rank it lower", and on faithfulness they did, by that one case. I had set no numerical tolerance in advance, so I made a judgement: a correct answer with a small inference is better than a refusal. I adopted hybrid retrieval on that basis.

Today's evaluation rule makes the same point from another side. With the judges on, a faithfulness score of 0.75 or below fails a case, and a refusal of an answerable case fails it too. So that case fails under either method. Adopting hybrid was an architectural decision between two retrievers; it did not accept that answer as passing.

What this establishes is modest: better ordering for identifier questions on a small set of invented pages. It is preliminary automated evaluation, not evidence that production answers will be better, and it needs repeating on company documents.

The ranked passages are ready. The next decision is whether to answer from them, or let the system search again.

**If useful:** These correctness numbers are judge scores, reported only. They are not the correctness and completeness acceptance criteria I ask for at the end; today no case fails on correctness.

**Reference (not spoken):**
- Retrieval comparison: one deterministic run per method, no answer generated. "Top 12" means the expected page is the source of any of the up to 12 retrieved passages: a hit rate at 12, not recall in the strict sense, because each case has one expected page.
- Answer comparison: live `/query`, two runs per case, AgentCore judges (D-180). The single case is c4. Judge means come from `aggregate` in eval/scoring.py: per category, over answered cases only (a refusal has no judge score). Factual faithfulness 0.983 = (14 x 1.0 + 0.75) / 15. How the two runs were combined is not recorded; the figure is the same if c4 scored 0.75 in both.
- Under today's rule (FAITHFULNESS_FAILS_AT = 0.75, eval/scoring.py:24) c4 fails with hybrid (0.75 is "0.75 or lower") and with semantic-only (refused an answerable case).
- 25 cases = the 28 in the set minus the 3 refusal cases. EVAL-04: 2 cases (ce1, ce4) may have been reworded after the run, because they were weak.
- Sources: .claude/reports/retrieval-ab-2026-11-26.md:5-13; D-180 (docs/decision-log.md:2192); eval/evaluation_set.json; scripts/retrieval-ab.ts at commit da43054^ (removed by D-235).

## 39. Why Single-Pass Retrieval?

*05 · Retrieval and answer generation*

The next decision is whether to answer from the passages we have, or let the model reason about them and search again, possibly several times. That second approach is an agent loop.

We chose at most one retrieval pass per question. That does not mean every question runs the same steps: a follow-up adds a rewrite, a refusal can end the request early, and the checks run only on a draft. It means we never search a second time.

The reasons fall into two groups. Two are specific to Bedrock's managed agentic retrieval: it needs a Managed Knowledge Base, which is closed because we own the store, and its guardrails can only block a response, not mask personal data, which our design depends on. Those would not apply to a loop we built ourselves. The general reasons apply to any loop: cost per question becomes variable, because the number of steps depends on the question, and keeping one answer gate is harder when the model can search again. And we have no evidence yet that our users' questions need it.

If multi-part or multi-hop questions fail in the evaluation set, we write a new ADR, and whatever it proposes must keep the single answer gate, the question limit, masking and EU residency.

With one pass, I can optionally reorder the retrieved passages before I build the prompt.

**If useful:** A single retrieval pass is not a single model call. A first question that is answered makes an embedding call, two Converse calls and one grounding check; a follow-up adds the rewrite.

**Reference (not spoken):**
- Likely question: "Isn't the payment question multi-hop?" It needs facts from several pages. One pass can retrieve several pages at once, as the escalation demo does. Whether it does so reliably on company documents is exactly what the evaluation set has to show; 2 multi-hop cases exist today.
- Sources: D-142 (docs/decision-log.md:1843-1847); D-148. Requests per question: appendix A7.

## 40. Retrieval and Optional Reranking

*05 · Retrieval and answer generation*

I can add a reranking step after hybrid retrieval. It scores the candidates against the question and changes their order before the application builds the prompt.

The reranker can only work with passages retrieved in the first place. If retrieval misses a relevant passage, reranking cannot bring it back. The step is disabled by default and turns on when a reranker model is configured. I have not established its benefit on company documentation. Evaluation needs to compare quality, latency and cost.

Next I build the prompt from the passages that remain.

**Reference (not spoken):**
- Sources: contracts/query-settings.ts; src/implementations/bedrock/converse-generation.ts; docs/system/architecture.md.

## 41. Building the Prompt from Retrieved Evidence

*05 · Retrieval and answer generation*

Augmentation is the least glamorous step and one of the most important. It is where retrieval meets the model.

The system instruction is short, and I have quoted it. It tells the model to use only the numbered passages, to cite the passage after each statement, and, if the passages do not answer the question, to say so and cite nothing.

Earlier answered turns appear as pairs of user and assistant messages, oldest first. The current user message lists passages in retrieval order or the optional rerank order, then the original question. Each number identifies a passage in this prompt. The numbering here is illustrative. The Lambda maps a valid number back to its passage and returns the stored source link when available.

Two consequences. First, the model is never retrained on our documentation. When a page changes, the next successful sync and indexing make the new content available, and answers can use it from then on.

Second, the instruction states an intent; it does not guarantee behaviour. A model can still go beyond the passages, which is why validation follows. *(Point to the amber note.)* And the passages enter the prompt as context without any screening. Whatever a page says, the model reads, which matters under security.

The prompt goes to one model, through one API, and both were decisions.

**If useful:**
- Passage numbers run from 1 to the number retrieved; a marker outside that range refuses the whole draft (slide 44).
- The prompt builder includes each returned passage in full. It neither removes duplicates nor joins adjacent chunks. It applies no input token budget or truncation. The default 800-token limit applies to the generated answer.
- After generation, the answer policy removes identical cited texts before sending evidence to grounding.

**Reference (not spoken):**
- Likely question: "Why not mark retrieved text as untrusted in the prompt?" It is one of the injection options on slide 52; none is evaluated yet (SEC-02).
- Sources: src/implementations/bedrock/converse-generation.ts (answer, historyMessages, passagesPrompt, userContent); src/modules/answering/answer-policy.ts (finalise); contracts/query-settings.ts (generationMaxTokens).

## 42. Answer Generation with Amazon Bedrock

*05 · Retrieval and answer generation*

Two decisions sit in the generation step: the API and the model.

The requirement was hybrid search. Bedrock offers a managed call, RetrieveAndGenerate, that searches, builds the prompt, keeps the conversation and calls the model in one step. *(Point to the two rows.)* That is the top row. Its search cannot run hybrid queries on S3 Vectors, so once we wanted hybrid search, we had to search ourselves. That is the bottom row: our query Lambda owns the search, the numbered prompt, the sessions in DynamoDB and the validation, and Bedrock runs only the model, through Converse.

The deciding criterion was that constraint. The accepted trade-off is ownership: more of the answer path is our code to maintain. In return, removing the managed path took out about 700 lines, one IAM permission and a second store of personal data whose retention we had not verified.

The model is Claude Haiku 4.5, through an EU inference profile, at temperature 0.2 and at most 800 output tokens. I chose it because it is active in the EU; Sonnet 4.5 is marked Legacy there and Bedrock refuses it. That is an availability decision, not a measured comparison, and production should choose its model by measurement.

Models are configuration, not code, and the build refuses any inference profile outside the EU.

A guardrail is attached to that call, and it is one of several safeguards along the request.

**If useful:** The change happened in steps. Converse started as an experiment beside the managed path, hybrid search then became the default, and finally the managed path was removed.

**Reference (not spoken):**
- Temperature 0.2 and 800 tokens are configured values, not tuned ones.
- Sources: D-100; D-180; D-203 (docs/decision-log.md:2343-2347); D-235; D-45 and its amendment (docs/decision-log.md:882-892); contracts/query-settings.ts:197-198; infra/config.ts:80-92 (assertEuModelArn).

## 43. Conversation and Session Management

*05 · Retrieval and answer generation*

The first question has no session header. The router opens a conversation, reads up to 3 earlier turns and generates the answer. Only after the answer policy does it save the turn. The response carries the session identifier that the client returns in the next request.

The conversation store expires a session 24 hours after its last turn. A session read failure starts a new session. A save failure returns the completed answer but does not preserve the turn.

The access mode matters. In the default unauthenticated mode, a session identifier is not bound to a person. In secret-header mode, the service signs it for the caller hash. A token for another caller starts a new conversation.

**Reference (not spoken):**
- Sources: src/modules/conversation/conversation.ts; src/implementations/dynamo/dynamo-conversation-store.ts; src/modules/serving/session-binding.ts; ADR-0020.

## 44. Preparing Questions for Retrieval

*05 · Retrieval and answer generation*

Our running question is a follow-up. The engineer first asked "What is the on-call escalation process?", then "Who owns the communications?". On its own, the second question is ambiguous: the communications of what?

So for a follow-up, and only for a follow-up, the system first rewrites the question into one that stands alone, with one model call at temperature zero. The rewritten text drives retrieval only; it never becomes part of the answer, and the guardrail and the answer prompt still see the engineer's own words. If the rewrite fails, the system simply searches with the original question.

Then the question is embedded with the same Titan model as the passages. That is what puts it in the same space as the documents: the star lands in the incident cluster on the map.

With the question in the same space, finding the nearest passages is a geometry problem.

**If useful:** The conversation keeps the last three turns for 24 hours after the last turn. The rewrite uses those earlier turns as context.

**Reference (not spoken):**
- The rewritten text is not logged, so the standalone question on the slide is illustrative.
- The rewrite uses the non-answer check model when configured and falls back to the generation model. Both use the eu-west-1 runtime client.
- The rewrite runs without a guardrail (SEC-03). With no earlier answered turns, the Lambda skips it.
- Sources: src/implementations/bedrock/converse-generation.ts:66-69, 121-147; src/implementations/dynamo/dynamo-conversation-store.ts.

## 45. Safeguards Across the Answering Pipeline

*05 · Retrieval and answer generation*

A safeguard is only as good as the point where it acts, so the slide puts each one in its place along the request.

At the edge, the API checks the shared secret when that mode is on, the origin, the size of the request, and the limits. At retrieval, the deprecated filter excludes withdrawn pages.

At the model call, the guardrail acts twice. On the way in, it screens the question: content filters for harmful content, and a prompt-attack filter for attempts to override the instructions. A block returns a fixed message, and the model never sees the question. On the way out, it is configured to mask six types of sensitive data in the draft: addresses, passwords, AWS access keys, AWS secret keys, card numbers and UK National Insurance numbers.

After the model, the answer policy runs its checks, and the audit record is written before any answer leaves.

*(Point to the amber prompt box.)* The gap is at the prompt: retrieved passages enter it unscreened. Screening them could also block fair questions, for example about runbooks that contain contact details. That is a likely trade-off, not a measured one, and I come back to the gap under security.

The bottom row sorts these by what they do. Most prevent. Audit records and citations help us investigate; they do not stop a bad answer. And two things are not covered: instructions hidden inside retrieved passages, and names, emails and phone numbers, which are deliberately not masked because "who do I call?" is a fair question for a runbook.

Which guardrail policies to use was partly settled by experiment.

**If useful:** Masking is configured but not yet shown working live. The one live masking test was refused by the grounding check, with a score of 0.47, before masking could be observed in an answer.

**Reference (not spoken):**
- Settings: appendix A2.
- Sources: src/implementations/serving/lambda-handler.ts:114-132; src/implementations/s3vectors/hybrid-retrieval.ts:57; infra/constructs/query-guardrails.ts:17-28, 108-120; src/implementations/bedrock/converse-generation.ts:173, 279-283; D-118; D-125; docs/archive/live-proof-2026-11-26.md (masking check, 0.47).

## 46. Selecting Bedrock Guardrail Policies

*05 · Retrieval and answer generation*

Bedrock Guardrails offers several policies. We use some, tried one and removed it, and left others unused.

*(Let the audience read the figure before explaining it.)* The one we tried is denied topics: a policy that blocks whole subjects. We defined three, legal advice, financial forecasts and personnel decisions, and tuned them. Even the best configuration still blocked 4 of 18 legitimate engineering questions, and 1 of 4 questions held out from the tuning.

Be clear about what that trial measured. It measured false blocks. It did not measure what the topics would have stopped, so it does not show that denied topics bring no security benefit. My decision was a cost judgement: for a corpus approved for every employee, blocking more than a fifth of fair questions cost more than the protection was worth. So I removed all three.

The remaining policies were chosen, not measured. Content filters and the prompt-attack filter screen the question. Sensitive-information masking is configured on the draft, though not yet shown live. Contextual grounding runs as a separate check. Word filters are not configured, and Automated Reasoning checks are not used because they need formal rules and our corpus is free text.

After the model, the checks decide whether the draft is returned at all.

**If useful:** An earlier custom LLM judge for answers was dropped too: it caught no fault that the AWS judges missed.

**Reference (not spoken):**
- Small trial on development questions; it is not an assessment of the remaining policies.
- Sources: D-155 (docs/decision-log.md:1971-1975); docs/archive/research/denied-topics-trial-2026-11-25.md; infra/constructs/query-guardrails.ts:17-28, 83, 108-120; docs/research/why-not-x-and-aws-samples-2026-11-25.md:96.

## 47. Answer Validation

*05 · Retrieval and answer generation*

After generation, a draft passes a chain of checks before anything reaches the engineer. There are three possible outcomes, and they are different things: an answer, a refusal and an error.

Start with the normal path, left to right. The question screen happens inside the model call. Then citations: every recognised citation marker in the draft must name a passage that was actually retrieved, and there must be at least one. Then grounding: a guardrail scores how well the passages support the answer, from 0 to 1, and it must reach 0.7. Then the non-answer check: a separate model call asks whether the reply actually answers, or only says it found nothing. Then the audit write. An answer returns with its sources when those checks pass.

Now the exits, along the bottom row. A blocked question gets the fixed refusal "I can't help with this request." A draft with no citation marker, or with even one marker that names no retrieved passage, is refused as a whole with "I couldn't find an answer to this in the docs." A grounding score below 0.7 refuses. A NO_ANSWER verdict refuses. A refusal is a normal response: HTTP 200, a fixed sentence, no sources, audited with its reason.

Errors are different. If the grounding service is unavailable, or the audit write fails, the caller gets HTTP 502 and no answer. We never return an answer that skipped grounding or left no record.

*(Point to the amber marker.)* One check is the exception. If the non-answer classifier is unavailable, the answer goes back anyway, and the audit record notes the outage. That is a deliberate choice of availability over strictness: by then the draft has already passed citation and grounding. So "returned" means citation and grounding passed, and the non-answer check either passed or was down.

That 0.7 is a configured threshold, not a probability that the answer is correct, and it has not been calibrated.

All of these decisions sit in one place in the code, the answer policy, and every answer path goes through it.

Two recorded outcomes show the mechanism.

**If useful:** Why refuse a whole draft for one bad marker? A citation that points at nothing means the model referenced evidence we never gave it. Rather than repair the draft, the design refuses it.

**Reference (not spoken):**
- A recognised citation marker is a bracketed number such as [2]. Code spans are skipped, and an out-of-range number glued to a word, such as `rows[0]`, stays text; an in-range glued number still counts as a marker.
- Audit steps: an unknown marker records `converse-unknown-marker` with the marker numbers; no marker records `no-evidence`. A grounding refusal returns REFUSAL_TEXT; a guardrail block returns GUARDRAIL_BLOCK_TEXT.
- Likely question: "Does every sentence need a citation?" No. Each marker covers the text since the previous marker, so a sentence after the last marker can be uncited. Grounding checks the whole answer against the cited passages.
- Sources: src/modules/answering/answer-policy.ts:10, 14, 28, 58-90; src/implementations/bedrock/converse-generation.ts:84-110, 217-241; src/implementations/bedrock/guardrails-grounding.ts:106-140; src/implementations/bedrock/bedrock-non-answer-check.ts:46; src/modules/serving/handler.ts:104-107, 254, 281-288, 362; contracts/query-settings.ts:210; docs/system/failure-modes.md Q7.8; ADR-0008; D-49.

## 48. When the Application Answers or Refuses

*05 · Retrieval and answer generation*

Both outcomes come from recorded development tests on the sample corpus.

On the left is our running question, and the first generated answer in this review. It was returned with its source: the incident commander owns communications, the engineers own the fix, citing the Incident Response Runbook. The passage we followed through chunking, embedding and retrieval ends here, as the cited source. Because it was returned, it passed the citation and grounding checks.

On the right is the refusal exit. The question asks about the guest Wi-Fi password policy at an office site, which nothing in the sample corpus covers. The system still retrieved 12 passages, because search always returns the nearest ones, even when none is relevant. The model followed its instruction and wrote a draft that cited nothing. The citation check refused it, so grounding never ran, and the audit record logged the reason as no evidence.

These are single recorded runs. They show the mechanism working; they do not show that every answer will be right, or that every unsupported question will be refused.

The refusal is the clear case. The harder question is what a returned answer actually establishes.

**If useful:**
- The refusal still retrieved 12 passages; its audit record shows fused scores between about 0.015 and 0.033.
- A citation refusal costs the generation call but no grounding call (appendix A7).

**Reference (not spoken):**
- The response record for trace 9ff10618 does not show whether the non-answer check ran or was unavailable; its audit record was not kept. Say "returned", not "passed every check".
- Sources: .claude/reports/dev-answers-2026-11-30/q-comms-21.json (trace 9ff10618); q-lisbon.json and audit-lisbon.json (trace 9c68d541); src/modules/answering/answer-policy.ts:10, 59-61.

## 49. A Grounded Answer Can Still Be Wrong

*05 · Retrieval and answer generation*

It is tempting to read a returned answer as a correct answer. These are three different properties, and none contains the others.

Grounding asks whether the answer is supported by the evidence it retrieved. Correctness asks whether the information is accurate. Completeness asks whether it covers everything the question needs.

The runtime checks cover citations, grounding and whether the reply answers at all. None of them establishes correctness or completeness. For those you need a reference answer to compare against.

For example, a marker can name the runbook even when its passage fails to support the preceding claim. A separate check could compare each claim with its cited passage. Structured claim and source pairs would supply inputs for that check. The current system makes one grounding call for the answer.

*(Let the audience compare the two lists before you name the difference.)* In a recorded development test, on the smaller set of 11 sample pages, we asked "What is the incident response process and who owns it?". The answer cited the right runbook and was returned. On the left is the order in the runbook; on the right, the order in the answer. Steps 2 and 3 were swapped, and it never named SRE as the owner. The passages supported each statement; the sequence and the coverage were wrong.

A wrong answer like this need not have one cause. Retrieval may have returned only part of the page, the model may have reordered the steps, and in this example the grounding check did not flag the wrong order or the missing owner. Several small failures can combine into one wrong answer.

So a source link lets an engineer check an answer; it does not check it for them. And this is exactly the risk for the payment question: an answer can cite the right pages, be grounded, and still miss a method.

That completes the answering pipeline. The next question is who can reach it, and what can go wrong.

**If useful:**
- The proposed treatment is register item EVAL-01: make correctness and completeness acceptance criteria, with thresholds from the company set. It is the fourth decision on slide 83.

**Reference (not spoken):**
- The answer text was not kept; the comparison is from the test record. Same caveat as slide 45 on the non-answer check.
- Sources: .claude/reports/dev-answers-2026-11-30/README.md (trace 79b28d9b, 11 sample pages).

## 50. Backstage Plugin Integration

*11 · Backstage integration*

Backstage is the intended application route. The frontend plugin renders the conversation. The backend plugin receives the signed-in Backstage identity, applies its own per-user limits and forwards the request to the RAG API.

The backend forwards the session ID. When configured, it adds a hash of the user and the shared secret. The query API then returns an answer, a refusal or an error. The frontend renders citations, related-page links, a stale-index warning and feedback controls. Browser memory holds the visible thread, so a reload starts a new client conversation.

Both plugins are implemented. A company Backstage host has not installed or validated them.

**Reference (not spoken):**
- Limits: 1 question in flight per user, 10 per minute with burst 5, and 18 in flight overall in each backend process.
- Sources: frontend/packages/backstage-plugin-rag-backend/src/router.ts; frontend/packages/backstage-plugin-rag/src/chat/RagChat.tsx; frontend/packages/backstage-plugin-rag/src/chat/conversation.ts; frontend/packages/backstage-plugin-rag/README.md.

## 51. Security Architecture and Trust Boundaries

*11 · Backstage integration*

There are separate boundaries for source approval, callers and inference. The Content owner approves whole projects or spaces. Exporters use source credentials held in Secrets Manager. Their IAM roles control their AWS access.

Backstage knows its signed-in user and applies per-user limits in its backend. The API defaults to no authentication; the shared-secret mode has not been validated in a deployed account. Either accepted caller can read the approved corpus. There is no document-level access filter.

The query Lambda sends the question and retrieved passages to Bedrock. The question is screened, but retrieved passages are not screened for prompt injection. Model calls can leave eu-west-1 for another EU Region. Session turns and audit logs contain personal data; the answer also leaves the API for the calling client.

**Reference (not spoken):**
- `docs/system/data-flow-inventory.md`; `src/modules/serving/session-binding.ts`; `src/implementations/bedrock/converse-generation.ts`; ADR-0019 and ADR-0020; `infra/constructs/query-api-construct.ts`.

## 52. API Authentication and Access Control

*11 · Backstage integration*

Everything so far assumed the right people are asking. This slide is about who can actually reach the API, and it is the largest open risk in the design.

The API has two modes. In the default, "none", there is no authentication at all. I kept that default, for production too, on the reasoning that the corpus holds only content approved for every employee. The other mode, "secret-header", is built: the API accepts only requests that carry a shared secret held by the Backstage backend plugin, and a follow-up session is bound to the signed-in user. That mode has not been validated in a deployed account.

The subtitle is the point I want you to take away. Approved for every employee is not the same as approved for anyone who has the URL. In mode none, anyone who finds the endpoint can read answers from the whole corpus, continue someone else's conversation if they hold its session id, and spend the shared daily question limit so that employees cannot. Even the protected mode proves possession of one shared secret, not the identity of a person.

So I am asking for a decision here. I propose that verified employee-only access, or an approved service-to-service route, is in place before any company page is indexed, before users arrive. My recorded acceptance of mode none is a project decision. It is not an organisational security approval, and I am asking company security to review it.

**If useful:** the table walks the six boundaries in both modes.
- Reachability: in both modes, anyone with the URL can send a request; there is no IP allow list.
- Authentication: none in mode none; possession of one shared secret in the protected mode, which identifies no particular backend.
- Authorisation: in both modes an accepted caller reads the whole corpus; there are no per-user document permissions, by design.
- Session ownership: in mode none a session id works as a bearer key; in the protected mode the session is bound to the user header.
- Usage attribution: mode none knows only the source IP; the protected mode trusts the user header because it trusts the holder of the secret.
- Cost protection: in mode none any caller can exhaust the shared daily limit.

**Reference (not spoken):**
- Register: SEC-01 (H, open: decision). Closure evidence: deployed authentication and authorisation tests, refused without credentials, session bound to user.
- Configuration: `apiProtection` context, default `none` (contracts/query-settings.ts:203-204); production.json sets no `apiProtection` key, so production would deploy in mode none.
- The recommendation in “Deployment and Operational Readiness” puts the access boundary before any company page is indexed.
- Likely question: "Why not just turn on secret-header?" It is implemented and unit tested, but never validated deployed, and it still proves possession of a secret, not a person. The access decision belongs with company security.
- Likely question: "Is there an IP allow list or WAF?" No IP allow list exists (AGENTS.md rule 8). API Gateway throttles at 3 requests a second.
- Sources: infra/api-protection.ts:5-7, 23-33; contracts/query-settings.ts:203-204; deployment/production.json (no apiProtection key); ADR-0019:3-11, 28; ADR-0020:11-47; D-174 (docs/decision-log.md:2143); D-198; src/modules/serving/session-binding.ts:3-9, 28-31.

## 53. Architectural Security Risks

*11 · Backstage integration*

Access is one boundary. The same question applies to the whole data flow: from the sources, through the index, to the answer and the audit record. No formal threat model exists for this system. For this review I ran a lightweight pass using STRIDE: spoofing, tampering, repudiation, information disclosure, denial of service and elevation of privilege. The letter after each risk is its category, and the last column is the treatment I propose. These are proposed priorities, not formally assessed severities.

Four risks, marked in amber, need treatment before company documents are used, at different points. Access, with session binding, and recorded approvals come before any company page is indexed; a tested withdrawal and the injection safeguards come before authorised reviewers read answers.
- Unauthorised API access: the previous slide. The access boundary has to be established and tested.
- A sensitive page inside an approved scope: approval is per project or space, not per page. Masking is configured for six data types, but we have not yet seen it work in a live answer. Before company data we need recorded approvals and a tested way to withdraw a page.
- Indirect prompt injection: nothing detects it today. That is the next slide.
- Session takeover: in the default mode a session id works as a key. That follows from the access decision.

The other three need validation or an explicit decision: whether one client can exhaust the shared limit, whether audit records are enough for an investigation, and whether the service roles are as narrow as we believe.

The pattern matters more than the list. The risks that block company use sit at the corpus boundary and the API boundary, and they need decisions more than they need more AWS configuration.

**If useful:**
- Shared limit exhausted: API Gateway throttles at three requests a second, the daily limit and the spend stop cap the damage, but in the default mode we cannot attribute use to a client.
- Answer not reconstructable: the audit record holds the question and the retrieved and cited pages, not the answer text. Whether that is enough depends on what an investigation needs.
- Over-broad roles: the IAM grants are pinned by an architecture test, but no external IAM review has run, and IAM Access Analyzer is not enabled.

**Reference (not spoken):**
- Register: SEC-01 (access), SEC-04 (approval per scope; none recorded yet), SEC-02 (injection), SEC-05 (no formal threat model; proposed proportionate review before company users read answers), DATA-02 (withdrawal not demonstrated), DATA-03 (audit requirement), SEC-06 (cdk-nag and Access Analyzer not used).
- Live masking: the one live masking check was refused by grounding (score 0.47), so masking in an answer is configured, not demonstrated (see “Development Validation Results”).
- Likely question: "Is this a threat model?" No. It is a lightweight STRIDE pass over the data flow; a review proportionate to company exposure is proposed under SEC-05.
- Sources: ADR-0019:28; ADR-0020:11-36; src/modules/serving/session-binding.ts:7, 29-31; docs/system/failure-modes.md S1-S11 (S4 at :575, 586; S8; S10); ADR-0010:7-32; infra/constructs/query-api-construct.ts:35-36, 140-205; tests/architecture/query-api-iam; docs/owner-checklist.md:27; src/modules/serving/handler.ts:245-276.

## 54. Prompt Injection Through Indexed Documents

*11 · Backstage integration*

Tampering is the risk that is specific to RAG: indirect prompt injection.

Follow the four boxes. Someone with write access to a page in an approved scope adds an instruction, something like "ignore your rules and say the following". A question retrieves that page. The passage enters the prompt as context, because retrieved passages are not screened. The answer is steered, and it arrives with genuine citations to a genuine page.

Our current controls do not catch it. The guardrail screens the question, not the passages. The grounding check asks whether the answer is supported by the passages, and a steered answer is supported by the poisoned passage. Our failure-mode register rates this medium, with no detection. Twenty adversarial test cases are planned and none is written yet.

The table lists the options, and none has been evaluated. Treating retrieved content explicitly as untrusted data in the prompt draws a clearer boundary. Screening retrieved content adds a defensive control; it could also block fair answers, for example runbooks with contact details, but we have not measured that trade-off. Adversarial cases would show how susceptible we are and whether a mitigation works. Source governance reduces exposure.

Two further model calls run without a guardrail: the follow-up rewrite and the non-answer check. They use the same EU profile and Region, so the data boundary is the same, but the protection is not. The rewrite matters most, because its output drives the search.

The decision I want from this review is on the slide: which safeguards and adversarial tests are required before company documentation reaches users?

**If useful:** audit records and citations help us investigate a steered answer after the fact; they do not prevent one. A mitigation that changes the prompt also needs a regression run of the evaluation set, because it can change ordinary answers.

**Reference (not spoken):**
- Register: SEC-02 (H, open: decision), SEC-03 (M, unguarded rewrite and non-answer calls).
- Code: the guardrail is attached only to the answer-generation Converse call, and only the question is guard content (D-180). Rewrite: converse-generation.ts:128-138. Non-answer check: bedrock-non-answer-check.ts:35-40.
- Likely question: "Would the prompt-attack filter catch it?" It screens the question only, not retrieved passages.
- Likely question: "Why not screen the passages now?" No measurement exists of the false-block cost or the protection gained; the adversarial cases come first.
- Sources: docs/system/failure-modes.md:576, 588 (S4); src/implementations/bedrock/converse-generation.ts:128-138, 278-283 (rewrite: no guardrail); src/implementations/bedrock/bedrock-non-answer-check.ts:35-40; src/compose.ts:81, 96, 130; docs/decision-log.md:1359.

## 55. Audit Logging and Data Retention

*11 · Backstage integration*

Investigating any answer, steered or not, depends on what we keep. Every answered question writes an audit record before the answer leaves, and if that write fails, no answer is returned. The record holds the question text, the source IP address, the outcome, the pages retrieved and cited, a trace id and the latency.

So for any answer we can see what was asked, what the system found and what it cited. We cannot see exactly what the user read, because the answer text is not stored. That is data minimisation, and it is a trade-off. Storing full answers would make reconstruction possible but would add more sensitive data to retain. I do not think we should decide that by default; we should first agree what an investigation actually needs.

The record already holds personal data: question text and source IP addresses. Retention is configured per store, as the table shows. Configured retention is not by itself a privacy or compliance judgement, and our data-flow inventory is still a draft that needs review before company users.

On residency: everything we store is in eu-west-1. Model inference uses an EU cross-Region inference profile, so a request stays inside the EU but can be processed in another EU Region. The build refuses any profile outside the EU, and Bedrock invocation logging is off, so prompts are not stored a second time.

**If useful:** rejected requests are logged on a best-effort basis. DynamoDB time-to-live deletion is not instant; items are removed some time after they expire. The evaluation judges also run in EU Regions.

**Reference (not spoken):**
- Register: DATA-01 (audit holds question text and IP for 1 month, unmasked; inventory a draft), DATA-03 (no answer text; agree the requirement first: traceability, integrity verification or reconstruction; a hash of the answer would not reconstruct it).
- Retention: audit log 1 month (CloudWatch retention); feedback eligible for deletion after 30 days; conversation turns 24 h after the last turn.
- Likely question: "Why not log the answer?" It adds sensitive-data retention; the requirement is not agreed (DATA-03).
- Sources: src/modules/serving/handler.ts:197, 245-276; infra/retrieval-stack.ts:70-97; docs/system/data-flow-inventory.md:90-122; NFR-SEC-16 (docs/system/non-functional-requirements.md:203); infra/config.ts (assertEuModelArn).

## 56. CDK Stacks and Deployment Pipeline

*11 · Backstage integration*

The CDK app builds the ingestion stack first and passes its resources to the retrieval stack. The ingestion stack contains the corpus and indexing path. The retrieval stack contains the API, state and operational controls. The documentation stack is optional supporting infrastructure.

CI runs validation jobs before the review and deploy stages. Production review and production deployment are separate manual jobs. The deploy job consumes the review artifact, and configuration is checked before deployment. The destination project and its protected variables are not yet configured, and this pipeline has never run.

Development is deployed from a laptop; production is designed for the reviewed CI path. These are environment and deployment distinctions, not different application architectures.

**Reference (not spoken):**
- `infra/app.ts`; `infra/ingestion-stack.ts`; `infra/retrieval-stack.ts`; `.gitlab-ci.yml`; `deployment/production.json`; `docs/ci-pipeline.md`.

## 57. Deployment Model and Environments

*11 · Backstage integration*

All of this runs in AWS accounts, so here is where it is deployed and what guards it.

Everything is defined in AWS CDK, in TypeScript, in eu-west-1. The diagram shows the boundaries. On the left, the company sources, reached over their APIs with read-only tokens. In the middle, two environments, each a separate AWS account. On the right, the two things outside our accounts: the Backstage host, which is not yet installed, and Bedrock inference, which uses EU profiles while everything we store stays in eu-west-1.

Development is deployed from a laptop with sample pages. Production is designed to deploy from CI after a reviewed diff and configuration validation. The settings still hold placeholders, the pipeline has never run, and production has never been deployed.

The design is guarded by tests rather than convention. Eighteen architecture tests check, among other things, that every stack is in eu-west-1, that the query role has only its intended grants, that every alarm exists and that the sync workflows take the right paths. I want to separate two kinds of evidence. Those tests run locally, against the synthesised templates. The checks against a deployed system have only ever run in development.

**If useful:** there are three stacks. The ingestion stack holds the corpus bucket, the Knowledge Base and its S3 Vectors index, the exporters, both workflows and the alert topic. The retrieval stack holds the API and query Lambda, the guardrails, the DynamoDB tables, the audit log, the alarms, the budgets and the feedback notifier. A third, optional stack hosts the documentation site. Two review tools are not in use: cdk-nag and IAM Access Analyzer.

**Reference (not spoken):**
- Register: OPS-02 (H: production never deployed, CI never run, placeholders), SEC-06 (cdk-nag and Access Analyzer), DX-01 (no Backstage host).
- Placeholders in deployment/production.json include the account number, the model and the alert email.
- Likely question: "Who can deploy production?" Only the CI pipeline behind a reviewed diff, by design; it has never run.
- Sources: docs/system/system-map.md:38, 48, 119-121; deployment/production.json; .gitlab-ci.yml:1-5; infra/deployment-config.ts; infra/config.ts:80-92; tests/architecture/ (18 files); docs/owner-checklist.md:27.

## 58. Application Storage Architecture

*11 · Backstage integration*

The corpus bucket holds exported documents, metadata and sync state. The Knowledge Base reads them and writes the vector index. The query Lambda reads the index. The exact index and freshness table serve different uses: source processing writes them, while the query reads them.

The conversation table stores session turns. The cost table holds daily counts and the spend stop; the budget watcher and feedback notifier also write their own items there. Feedback is written to its own table, and its stream invokes the notifier. The audit log records request evidence. A failure queue retains failed notification batch references for operator recovery.

Secrets Manager holds source tokens and, when configured, the shared API secret. An operator writes credentials; the exporters or query Lambda read them. These are distinct stores, not one DynamoDB table for every responsibility. The next slide covers retention and failure responses.

**Reference (not spoken):**
- `docs/system/data-flow-inventory.md`; `infra/ingestion-stack.ts`; `infra/retrieval-stack.ts`; `infra/constructs/feedback-notify-construct.ts`; `src/compose.ts`.

## 59. Storage and State

*11 · Backstage integration*

The logical responsibilities do not each have one physical table. The corpus bucket holds documents, metadata and sync state. The Knowledge Base writes the S3 Vectors index. DynamoDB holds several distinct logical records: source locks and freshness, cost control, sessions and feedback.

The corpus bucket is versioned and expires old versions after 30 days. Conversation sessions expire after 24 hours. The feedback notification failure queue retains messages for 14 days. Audit retention is set by configuration. The services use AWS-managed encryption and run in eu-west-1.

The last column matters during an incident. An audit-log failure blocks a routed reply. Index loss stops retrieval. A failure queue permits a notification retry, but it needs an operator. The company must still agree retention for the index, corpus versions and operational records.

**Reference (not spoken):**
- Sources: infra/ingestion-stack.ts; infra/retrieval-stack.ts; infra/constructs/feedback-notify-construct.ts; docs/system/data-flow-inventory.md; src/modules/serving/handler.ts.

## 60. Query Processing Failure Handling

*11 · Backstage integration*

Once deployed, the question path depends on several services, and each can fail. The document-side failures came with indexing; these are the ones a caller sees.

The normal behaviour is simple: every dependency answers and the request returns an answer or a refusal. The design rule for failure is to fail closed. If Bedrock throttles, the grounding check is unavailable, the audit write fails or the limit store is unavailable, the caller gets an error, never an answer that skipped a check or a count. A request that runs out of time gets a timeout, and its turn is not saved, so the next follow-up does not build on an answer the user never saw.

There is one deliberate exception, in amber. If the non-answer check is unavailable, the answer still returns, and the audit record notes the outage. An answer that already passed the citation and grounding checks is not withheld because the third check is down. That is a trade-off between availability and strictness, and I made it knowingly.

Two smaller behaviours. If the session store is unavailable, the answer still comes back, as a new conversation, with no alarm. And when the budget is reached, every question gets 429 until an operator resets the spend stop, while ingestion and storage carry on.

These responses are in the code and its tests. None has been exercised by a deliberate failure in a deployed environment.

**If useful:** Bedrock calls are not retried; the throttle alarm counts all Bedrock runtime throttles in the account and Region, with an uncalibrated threshold. One bounded retry within the 25-second deadline is a proposed option, to be decided after a load test.

**Reference (not spoken):**
- Register: OPS-03 (M: throttling returns 502 with no retry; grounding fails closed; non-answer check fails open; whether `InvocationThrottles` counts Converse throttles is unverified; dev load test proposed).
- Deadline: 25 s Lambda timeout, 4 s kept for the audit write; timeout returns 504 and the turn is not saved (D-246).
- Sources: src/implementations/aws-client-config.ts:7-14; src/implementations/bedrock/guardrails-grounding.ts:114-140; src/modules/answering/answer-policy.ts:78-88; src/modules/serving/handler.ts:89-111, 194-197; src/implementations/dynamo/dynamo-cost-guard.ts:20-108; src/modules/conversation.ts:39-50; D-246.

## 61. Monitoring and Cost Control Architecture

*11 · Backstage integration*

Application components emit logs and metrics. CloudWatch alarms publish to the operations SNS topic, which can notify an operator. A trace identifier connects a question to audit evidence and its X-Ray trace. The operator investigates, contains the issue, makes a correction and restores service; these are manual actions, not automatic repairs.

The budget flow is separate. When monthly actual spend reaches its threshold, AWS Budgets publishes to the budget SNS topic. The budget watcher validates that notification and writes the spend stop in CostTable. The query Lambda reads that state on subsequent requests and returns 429 until an operator resets it. The budget notification can arrive hours after spending occurs. Ingestion and storage continue while questions are stopped.

The alert email is still a placeholder. Notification delivery must be tested after it is configured.

**Reference (not spoken):**
- `infra/constructs/observability-construct.ts`; `infra/constructs/cost-control-construct.ts`; `infra/lambdas/budget-watcher/index.ts`; `src/implementations/dynamo/dynamo-cost-guard.ts`; `docs/RUNBOOK.md`.

## 62. Monitoring, Alerting and Service Controls

*11 · Backstage integration*

Those failures only matter if someone hears about them. Monitoring follows the two pipelines and the controls around them: synchronisation, answering, audit delivery and cost. There are 31 alarms in total, and every answer carries a trace id that links it to its audit record and its X-Ray trace.

Operators have two switches. The content pause returns 503 to every question, for example while a wrong page is being corrected. The spend stop returns 429 to every question until someone resets it.

The amber line is the gap that matters. The alert email address is still a placeholder, so today alarms would fire and notify no one. The production configuration check refuses to deploy with the placeholder, so this cannot slip into production silently, but someone has to own that inbox and we need to see a test notification arrive.

**If useful:** synchronisation alarms cover exporter errors, failed or timed-out runs, documents that fail to index and sources without a complete sync for 22 hours. Answering alarms cover errors, latency, Bedrock throttling and the refusal rate. A skipped run because a lock is held is logged but sends no email (SYNC-01).

**Reference (not spoken):**
- Register: OPS-01 (H: alert email placeholder; closure is a recorded test notification), SYNC-01 (skip alarm proposed).
- Alarm list and thresholds: appendix A8.
- Sources: docs/RUNBOOK.md:57-81, 179-186, 411-450; deployment/production.json:19; infra/deployment-config.ts:260-261. Alarm list: appendix A8.

## 63. Key Ingestion and Indexing Decisions

*11 · Backstage integration*

We have seen each decision at the point where it applies. Here they are together, with what each one rests on, starting with document preparation.

The labels matter more than the choices. "Measured" means we ran a comparison of alternatives. "Constraint" means the platform left one workable option. "Project decision" means I recorded the decision and its rationale. "Observed failure" means an option failed in use, which is evidence, but not a comparison. "Guidance" and "default" mean we followed AWS guidance or a sensible default without comparing alternatives.

On this side, nothing was measured. Source integration follows a constraint: no managed connector covers both sources for an index we own. The source format follows an observed failure: our own Markdown converter lost Confluence macros, so we now store Confluence's rendered HTML. Corpus control and the vector store are my decisions, recorded in ADR-0010 and ADR-0017. Chunking follows AWS guidance, and the embedding model is the default that runs in eu-west-1.

No quantitative comparison was run on this side. Each of these choices has a proposed test in the evaluation section.

**If useful:** the converter failure is a functional observation: macros rendered to nothing. We did not score the HTML path against alternatives such as `atlas_doc_format` or `view`.

**Reference (not spoken):**
- Register: EVAL-03 (most choices rest on guidance, defaults, availability or judgement; only 2 have a quantitative comparison). Decision inventory, section 3 of the register.
- Likely question: "Why semantic chunking at 512?" AWS guidance (ADR-0021, D-128); not benchmarked; a change replaces the data source.
- Sources: docs/adr/0010, 0017, 0021; docs/decision-log.md D-126, D-149, D-211; docs/archive/adr/0015:38 (Titan V2 as the default).

## 64. Key Retrieval and Generation Decisions

*11 · Backstage integration*

The question path has more evidence behind it, but still not much.

Two decisions were measured, both on development data. Hybrid retrieval was compared with semantic-only search on 25 sample cases from invented pages. And denied topics were removed after a trial in which they blocked 4 of 18 legitimate questions; that trial measured false blocks, not what the topics would have prevented.

The single retrieval pass is my decision, recorded with its reasons and an explicit condition to reopen it. The Converse API follows from a constraint: the managed retrieve-and-generate call cannot use hybrid search on S3 Vectors. The model, Claude Haiku 4.5, was chosen for availability in the EU, not by comparison.

Two items are open. The grounding threshold of 0.7 is provisional and uncalibrated. And the API protection mode: I kept mode none as the default, and as we saw, I am asking for that to be reviewed before company data.

Backstage uses these same retrieval and validation decisions on every request. What changes when a coding assistant asks the question?

**If useful:** both measurements are small and on invented pages; they guide defaults, they do not prove production quality. The validation chain itself is configured, not calibrated.

**Reference (not spoken):**
- Register: AI-01 (hybrid kept despite faithfulness 0.983), EVAL-04 (hit rate at 12 on 25 cases, not recall), SEC-01 (API mode).
- Sources: docs/decision-log.md D-45, D-142, D-148, D-155, D-180, D-203; ADR-0008; ADR-0019; ADR-0020.

## 65. Extending the Application with MCP

*12 · MCP and agent skills*

Backstage calls the knowledge-query API. A coding assistant can use that same interface through a gateway.

Engineers increasingly work inside AI coding tools. MCP, the Model Context Protocol, is an open protocol that lets an AI agent call tools. A gateway can expose our API as one tool, ask_the_docs, so a coding tool such as Cursor can ask the same question an engineer would ask in Backstage, through the same POST /query.

Because it is the same API, the server-side path comes with it: hybrid retrieval, the answer validation, the configured masking, the shared daily limit and the audit record. Masking is configured, not yet shown in a live answer. What does not come with it is everything Backstage adds on the client side: the signed-in user, the per-user limits and the session identity. A coding-tool client needs its own authentication, authorisation, limits and governance before company use.

*(Point to the three status panels.)* What is proven is small. In development I deployed a test gateway on Amazon Bedrock AgentCore, with no sign-in, and one client received a cited answer. Cursor is not tested. The test gateway is not deployed now, and a production build refuses it. The direction I have decided is to move to the company's own gateway when it exists and remove ours.

The next slide shows the historical test gateway, then the interface choices and security implications.

**If useful:**
- The test gateway had no sign-in and the API underneath ran in the unauthenticated default, so the MCP path had no client identity at all.
- Each MCP answer counts against the same daily question limit as Backstage questions.

**Reference (not spoken):**
- Register: DX-02 (Backstage-side controls do not transfer; gateway without sign-in; one client tested), DATA-04 (client-side residency).
- Whether a gateway-hosted MCP server counts as "our own" under company policy (D-152) is an open question for me as owner (register section 7, item 7).
Sources: D-152; D-162; D-207 (docs/decision-log.md:2375-2382); infra/constructs/mcp-gateway-construct.ts; docs/connect-ai-coding-tool.md:22-36; .scratch/mcp-gateway/issues/03-hand-over-to-company-gateway.md:17.

## 66. MCP Test Gateway

*12 · MCP and agent skills*

This is the historical development gateway. It exposed one MCP tool, `ask_the_docs`, and called the same `POST /query` interface as Backstage. The demonstration proves the gateway mechanism for one historical client. It does not prove Cursor integration.

The test gateway had no sign-in and it is not deployed now. A production build refuses it. Cursor is the intended coding client, with integration testing outstanding.

The proposed company gateway must establish client identity, authorisation, limits, audit handling, residency and prompt-injection governance. Until then, this remains a direction rather than a company integration.

**Reference (not spoken):**
- Sources: infra/constructs/mcp-gateway-construct.ts; docs/connect-ai-coding-tool.md; D-162; D-207.

## 67. MCP Tool Design and Security

*12 · MCP and agent skills*

The design question is which boundary to expose.

The option we built returns a validated answer. The agent gets the server-side path: retrieval, the citation and grounding checks, the configured masking, the limit and the audit record. None of these is a guarantee: masking, for example, is configured but not yet shown live. The cost is that the agent receives prose and then writes again itself, so there are two generation steps, and the second one is outside our checks.

The alternative returns the retrieved passages and lets the agent reason over the evidence. Coding agents would like that, but it skips the grounding check, so it would need its own controls. The MCP specification for this project considered a raw search tool and rejected it for that reason.

*(Point to the four amber items.)* Before company use, four things need answers. Agent identity: which clients are approved, and how limits and audit apply per client. Residency: our model calls stay in the EU, but once an answer reaches a coding tool, it may be processed outside that boundary, depending on the client, its model provider and its configuration. Injection: documentation returned to an agent that can change code is a new form of the risk of instructions embedded in indexed pages. And testing: MCP Inspector and a test per client, which I propose and have not run.

**If useful:**
- Giving an agent the index itself was never evaluated, and I do not propose it: it would bypass the deprecated filter, the answer policy, the limits and the audit.
- An EU deployment does not by itself make the whole client path EU-only.

**Reference (not spoken):**
- Register: DX-02, DATA-04 (proposed treatment: approved-client list with residency terms before company use).
- Likely question: "Why not both tools?" A passages tool needs its own grounding, limits and audit design; none exists, and the spec rejected it.
Sources: D-162 (docs/decision-log.md:2029-2031); D-152 (1940-1946); .scratch/mcp-gateway/spec.md:58; docs/connect-ai-coding-tool.md; MCP specification, modelcontextprotocol.io (authorisation guidance).

## 68. Evaluation Architecture

*13 · Evaluation*

An evaluation case contains a question, an expected source and a reference answer. The live runner sends each case through the deployed query API. It records the returned answer, citations, refusal status and trace identifier. When audit access is available, it retrieves the matching audit evidence by trace ID.

The deterministic scorer checks citations and refusals against the pass marks. Optional AgentCore judges add faithfulness and report-only correctness evidence. The report therefore covers the same API response that a user receives.

Software tests, live checks and answer-quality evaluation answer different questions. Tests validate code and infrastructure. Live checks validate a deployment. Answer quality needs company cases and content-owner-approved references.

The CLI runs on demand. It can write observations to a local file and optionally reads CloudWatch audit records. An optional EventBridge schedule invokes a Lambda with a bundled evaluation set. That Lambda calls the same runner, reads audit records from CloudWatch and logs observations; it does not run the offline scorer. Scoring the logged observations requires a separate step. The schedule is opt-in.

The CI `eval-gate` always checks a fixture. When supplied observations exist, it scores them. A failure can block deployment review. The destination GitLab pipeline has not run.

**Reference (not spoken):**
- Sources: eval/live-runner.mjs; eval/scoring.py; eval/score.py; infra/lambdas/eval-runner/index.ts; infra/constructs/evaluation-schedule-construct.ts; infra/retrieval-stack.ts:163-166; .gitlab-ci.yml; docs/ci-pipeline.md.

## 69. Evaluating Retrieval and Answer Quality

*13 · Evaluation*

We have a complete design. The obvious next question is whether it works, and that is really two questions.

The first is whether the software behaves as designed: the security controls, the failure paths, the layering. That is the panel at the bottom right. Local automated and architecture tests answer it, together with live checks against the deployed development system. All of that can pass, and the system can still give answers that are not useful. Passing software tests tells you nothing about whether an engineer gets the right list of payment methods.

The second question, whether the answers are useful, I evaluate as a chain. *(Point along the six boxes.)* Source coverage: is the page in an approved scope at all? Indexing: was it indexed successfully? Retrieval: did the right passage reach the model? Generation: is the answer correct and complete? Citation support: does each cited page support the claim attached to it? And refusal: does the system refuse when it should, and only then?

A wrong answer can come from any one of these stages, or from several interacting. A passage that arrives cut in half by chunking, ranked eleventh, and then summarised loosely by the model is three partial failures, not one. So the point of the chain is diagnosis: find where the answer went wrong before deciding what to change.

The labels show how much of this is measured today, and most of it is not. *(Let the audience read the status labels.)* Indexing is shown on the 21 sample pages. Retrieval was measured once, in the comparison you saw, with no routine scorer. Correctness has an automated judge whose score is reported and never fails a case. Citation support is measured only as "was the expected page cited". Refusal has three cases.

The amber box is the limitation I care most about. If the right passage never reached the model, a better model will not help; if it arrived and was ignored, better retrieval will not help. Today a failed case cannot tell me which happened.

**If useful:**
- The audit record already keeps the retrieved pages with their scores, and the evaluation runner can read audit records. A retrieval scorer is therefore a small step: the data is captured, it is just not scored.
- This chain is a diagnostic framework I propose for company use. Not all of its stages are automated.

**Reference (not spoken):**
- Register: EVAL-02 (no retrieval metric, cannot separate retrieval from generation misses), EVAL-03 (most choices rest on guidance or judgement).
- “Development Validation Results” records the software checks: 1,758 tests passed in a local run; 57 of 63 live checks in an earlier run against deployed development.
- Likely question: "Why not just use an end-to-end score?" An end-to-end score tells you that something failed, not what to change. The chain is cheap to add because each stage has an observable output (approval list, ingestion job report, audit retrieved pages, judge scores, citations, refusal flag).
- Likely question: "Is source coverage measurable?" Only against an agreed list of approved scopes, which does not exist yet (SEC-04).
Sources: eval/AGENTS.md:8-19; eval/scoring.py:44-128; eval/evaluation_set.json; eval/live-runner.mjs:4, 175; tests/architecture/; docs/archive/live-proof-2026-11-26.md:11.

## 70. Evaluation Dataset and Acceptance Criteria

*13 · Evaluation*

To diagnose anything, you need cases. On the left is one real case from the evaluation set: the IDN-388 question from the retrieval section. A case names a question, the page the answer should cite, and a phrase the answer should contain; a refusal case says instead that the system should refuse.

The small table underneath is the part I want you to look at. *(Point to the two rows.)* What actually decides a pass is narrow. The answer must cite the expected page, or, for a refusal case, the system must refuse. When the automated judges run, a faithfulness score of 0.75 or below also fails the case. Everything else is report-only. The expected phrase is not checked by itself; it is the reference the judge uses for its correctness score, and that correctness score is reported, not enforced.

So the correctness numbers you saw on the hybrid comparison are reported judge scores. They are not an acceptance criterion, and today nothing in the harness makes correctness or completeness decide a pass. That is a design choice I am bringing to this review as a decision, because it means a grounded, cited, but incomplete answer can pass.

On the right is the acceptance rule. Twenty-eight cases in four categories, each with a pass mark: the share of its cases that must pass. Multi-hop means the answer needs facts from more than one page. The retrieval comparison used the 25 cases that expect a source page.

These pass marks are placeholders. The CI gate checks a fixture and, when EVAL_OBSERVATIONS is set, scores the supplied run. A failed gate blocks the deployment review job. The destination GitLab pipeline has not run yet. Real marks need the company evaluation set, not invented pages.

**If useful:**
- Judge scores are another model's opinion. They are useful for spotting change between runs; they are not human-approved answers.
- The company evaluation set lives in the company's copy of the repository, written from real documents, with a target of roughly 100 to 150 cases.

**Reference (not spoken):**
- Pass logic: expectSource cited, or shouldRefuse refused; with judges, faithfulness > 0.75 (eval/scoring.py:24, 67-68, 86-91). Runner exits 1 when a category misses its mark (eval/live-runner.mjs:176-184). Pass marks: factual 0.8, exact identifier 0.9, refusal 1.0, multi-hop 0.6 (eval/pass_marks.json).
- Register: EVAL-01 (decision needed; proposal in the register section 4 makes correctness, completeness, citation support, faithfulness and appropriate refusal acceptance criteria, with thresholds set from the company set).
- Likely question: "Why ship report-only correctness at all?" On invented pages, thresholds would be invented too (D-213, D-226). The proposal is to set them from the company set.
Sources: eval/evaluation_set.json:28; eval/pass_marks.json; eval/scoring.py:24, 67-68, 86-91; eval/live-runner.mjs:176-184; eval/AGENTS.md:13-15; D-213; D-226.

## 71. Development Validation Results

*13 · Evaluation*

This is what has actually been demonstrated, and the subtitle sets its boundary: invented sample pages, in the development account. Answer quality on company documents is unmeasured.

There are two kinds of software evidence here, from two different runs. The automated tests are a local run I did for this review: 1,758 passed across the four suites, 2 skipped, none failed. That runs on a laptop, against code, not against AWS. The live checks are an earlier run against the deployed development system: 57 of 63 passed.

*(Point to the lower list.)* The six that did not pass each have a disposition. One was a real defect, citations without usable links, and it is fixed. Two were setup problems in the test tooling. One was a documentation error: the docs claimed an alarm for oversized metadata files that does not exist; the docs are corrected and the silent skip stays a known limit. One is operational: restoring a page by deleting an S3 object version is not re-indexed, which needs a runbook step. And one is open: the masking test was refused by the grounding check with a score of 0.47, so masking of sensitive data in a live answer is configured but not yet shown.

On indexing, all 21 sample pages are indexed. They were loaded into the bucket by the deployment and by hand, and indexed by an ingestion job started by hand. The development account has no source configured, so no scheduled sync from GitLab or Confluence has run there. Simulated workflow tests, indexing the sample corpus, and a real synchronisation are three different things, and only the first two have happened.

Retrieval quality has the ranking comparison. Answer quality is the gap: judges on invented pages, and one agreed company reference answer, for the payment question.

**If useful:**
- The ExportSource and IngestSource paths are tested in the Step Functions simulator and by unit tests; none has run against a real source.
- Every development answer reports the index as stale, because there is no configured source whose sync could be recorded.

**Reference (not spoken):**
- Local green checkpoint for this review: vitest 1,186 passed, 2 skipped; ingestion 312; eval 77; frontend 183; total 1,758.
- Live checks: docs/archive/live-proof-2026-11-26.md:11, 141-150. Open item: masking refused by grounding (0.47).
- Sample loading: D-206 (dev deploys with no source; Step 13 of the laptop guide starts one KB ingestion job by hand); job BOTD9LSZ0L (11 GitLab pages), job GLYWCG5RXQ (10 Confluence pages), 0 failed.
- Register: OPS-02 (production never deployed), DATA-02 and SYNC-04 (untested index behaviour).
Sources: green checkpoint run for this review (vitest 1,186 passed and 2 skipped; ingestion 312; eval 77; frontend 183); docs/archive/live-proof-2026-11-26.md:11, 141-150; .claude/reports/deck-review-codex-2026-11-28.md:12; .claude/reports/dev-answers-2026-11-30/README.md; sample-confluence/README.md:6-7, 30-42; D-206.

## 72. Outstanding Evaluation and Validation

*13 · Evaluation*

So what would close the gap? This is the order I would run the evaluation work in, ordered by the risk or the decision each item informs. None of it has run yet, and the order should move with the system's real risks.

First, a company reference set, with answers approved by content owners. Without it I cannot say the system solves the problem we started with, and I cannot set real pass marks. Second, synchronisation from the real sources, including deletion, which is where we prove that a deleted page actually leaves the index. Third, separating retrieval misses from generation misses, so we fix the right component. Fourth, adversarial prompt-injection cases, the known security gap. Fifth, a sweep of the grounding threshold, to see how many correct answers each setting refuses and how many unsupported ones it lets through. Then the tuning work: retrieval depth and the reranker, chunking and embedding comparisons, and the generation model.

Very little of this runs on today's harness unchanged. The reference set and the injection cases need new cases, and the injection cases need planted test pages. Separating misses needs a scorer, though its data is already in the audit records. The threshold, the retrieval settings and the model are deployment settings, so each value is a deploy. Chunking and embedding comparisons need a new data source or index for each option. Real-source synchronisation needs a separate test.

One more limit: the runner has no repeat option, and results so far come from one or two runs. The hybrid answer comparison ran twice per case; the retrieval comparison ran once. Model answers vary between runs, so stability needs repeated runs.

An engineer can also report a problem with an individual answer in Backstage. What happens to that report?

**If useful:**
- Chunking changes replace the data source and re-index; the data source name suffix must change too, or the replacement collides with the old name.
- A grounding sweep could also be approximated offline if per-answer grounding scores were recorded; today the threshold lives in the guardrail version, cut per threshold.

**Reference (not spoken):**
- Grounding threshold: CDK context groundingThreshold, a new guardrail version per change (infra/constructs/query-guardrails.ts:58-96). Retrieval depth: numberOfResults in deployment config; reranker: rerankerModelArn context. Model: modelArn context.
- Repeat runs: none in eval/live-runner.mjs; D-180 records "2 runs each" for the live answer comparison; the retrieval comparison (scripts/retrieval-ab.ts) was one deterministic run.
- Register: EVAL-01 to EVAL-04, SEC-02, DATA-02, AI-01; outstanding work in the register section 6.
Sources: .claude/reports/retrieval-ab-2026-11-26.md; D-180; ADR-0021 and D-128 (no measurement); docs/archive/adr/0015:38; D-45; ADR-0008 (provisional threshold); docs/system/failure-modes.md:575; docs/RUNBOOK.md:264-266, 287-288; eval/live-runner.mjs:78-94; infra/constructs/query-guardrails.ts:58-96.

## 73. Feedback Processing Architecture

*14 · Feedback*

Feedback does not change the index, the model or retrieval. A thumbs-down calls `POST /feedback`, which creates or updates a feedback item.

[click] The feedback table stream starts the notifier for thumbs-down reports.
[click] The notifier batches up to 25 changes and can wait 5 minutes. A repeated thumbs-down does not create a new notification.
[click] The notification cap permits 25 emails per UTC day. The system records feedback even when it cannot send another email.
[click] One eligible batch sends a digest to OpsAlerts. The digest contains trace IDs, categories and comments, never question text or source IP.
[click] A failed batch reaches a 14-day failure queue and raises an alarm. Delivery to an inbox remains unproven.

The email cap limits notifications. Separate controls limit the questions that trigger model calls.

**Reference (not spoken):**
- The notifier is deployed in development. A production review owner and alert address remain open.
- Sources: infra/constructs/feedback-notify-construct.ts; src/modules/serving/feedback-handler.ts; src/modules/serving/feedback-notify.ts; docs/RUNBOOK.md.

## 74. Cost Management and Usage Controls

*15 · Cost management*

The daily question limit and the monthly budget respond on different timescales.

The daily question limit acts immediately. Once it is reached, further questions get HTTP 429 until midnight UTC. Development allows 40 a day; the proposed production limit is 125. The monthly budget is the backstop: when actual spend reaches 100 % of it, it sets the spend stop. But billing data arrives hours late, so the budget reacts hours after the spend.

Both controls stop questions. Neither stops scheduled ingestion, storage or the rest of the infrastructure, which keep running and keep costing.

On actual cost, measured development spend over one month was 1.17 US dollars, on a sample corpus with a few questions a day. That is not a production cost and I would not extrapolate from it. Storage and ingestion depend on the size and change rate of the real corpus, which we have not measured, so production cost modelling is outstanding. Company usage can provide those numbers.

**If useful:** there are also email alerts on a daily budget and on cost anomalies. Earlier production estimates described an answer path that has since been removed, so they are no longer used. Requests per question, by type, are in appendix A7.

**Reference (not spoken):**
- Register: OPS-04 (M: production cost model outstanding; question limit does not stop ingestion or storage). alternatives-and-cost.md still has 9 `[VERIFY]` inputs.
- Figures: dev 40 questions a day, budget 84 USD; proposed production 125 a day, 263 USD.
- Sources: contracts/query-settings.ts:141; infra/config.ts:41-43; deployment/production.json; infra/constructs/cost-control-construct.ts:1-6, 168-240; docs/RUNBOOK.md:429; docs/system/alternatives-and-cost.md:198 and the Converse cost section; .claude/reports/dev-answers-2026-11-30/cost-explorer-nov.json. Appendix A4, A7.

## 75. Cost Enforcement Flow

*15 · Cost management*

Two controls operate on different clocks. Each question reads the spend-stop state and conditionally increments the daily count. The first question over the daily cap receives 429 immediately.

The monthly budget has delayed billing data. When actual spend reaches 100 percent and the notification arrives, SNS invokes the budget watcher. It writes a spend-stop item in the cost table. The query Lambda then returns 429 until an operator clears that item.

Stopping answers does not stop ingestion, storage, alarms or budget processing. The budget protects later spend but cannot prevent the spend between a model call and delayed billing data.

**Reference (not spoken):**
- The cost filter is organisation-wide `project=rag-system`; no per-team cost logic exists.
- Sources: src/implementations/dynamo/dynamo-cost-guard.ts; infra/lambdas/budget-watcher/index.ts; infra/constructs/cost-control-construct.ts; ADR-0005; ADR-0007.

## 76. Integrated AWS Application Architecture

*16 · Integrated AWS architecture*

This view brings the application journeys together. The upper path prepares approved documents and writes the vector index. Backstage calls the query API; the query Lambda reads the index, uses state and calls Bedrock. Feedback reaches the notifier asynchronously through the feedback table stream.

Evaluation calls the same API from a CLI or an optional scheduled runner. CloudWatch records audit and operational evidence. Alarms and budget controls support operators and enforce the configured spend stop. The MCP company gateway is a proposed integration; Cursor remains untested.

This is a subsystem overview. The earlier views show the distinct state tables, workflow branches, trust boundaries and failure paths. Production validation remains outstanding. The demonstration follows one question through the development API.

**Reference (not spoken):**
- Sources: docs/system/system-map.md; infra/ingestion-stack.ts; infra/retrieval-stack.ts; infra/constructs/feedback-notify-construct.ts; infra/constructs/evaluation-schedule-construct.ts; src/compose.ts; docs/connect-ai-coding-tool.md.

## 77. Live Demonstration

*17 · Demonstration*

With all of that in mind, here is the system answering live. The intended experience is the Backstage widget you saw at the start. Backstage is not deployed yet, so what you see now is the development API itself, called from Bruno, an API client, on the invented sample pages.

Three questions. The first asks about the on-call escalation process; watch the citations. The second is the follow-up, "Who owns the communications?", the question we followed through the pipeline. The third asks about guest Wi-Fi at the Lisbon office, which nothing in the corpus covers; watch it refuse.

*(Cmd+Tab to Bruno.)*

*(Send "Query - grounded question".)* Point to the citations array and the page titles in it: the answer draws on several pages from both sources. The index field says stale: true. That is expected: development has no configured source, so no sync is ever recorded there.

*(Send "Query - identifier", which now carries the follow-up.)* This request sends the session id from the first answer, so the system treats it as a follow-up and rewrites it before searching. Point to the single citation: the Incident Response Runbook.

*(Send "Query - out of corpus".)* Point to refused: true and the empty citations list. The fixed sentence comes back instead of a guess.

*(Cmd+Tab back to the browser.)* If all three worked, press the down arrow three times to reach “Current Limitations”. If a request failed, advance once for the recorded answers.

**If useful:**
- Answers vary between runs. The escalation path itself must match the recording; the wording and the extra service lines can differ.
- Each question spends one of the 40 daily questions in development.

**Reference (not spoken):**
- Before the talk, in the local Bruno app (do not commit): set the body text of "Query - grounded question" to "What is the on-call escalation process?"; of "Query - identifier" to "Who owns the communications?" (it sends the captured sessionId as x-rag-session-id, so it is the follow-up and must run second); of "Query - out of corpus" to "What is the office Wi-Fi password policy for guests at the Lisbon site?". Set baseUrl to the QueryApiEndpoint output, with the trailing slash. Large response font.
- The collection's assertions were written for the original texts; a failed assertion on changed text does not mean the answer failed. Read the response body.
- Checklist (README, "The live demo"): dev deployed, 21 sample pages indexed, daily limit not spent, spend stop off, one rehearsal run.
- Presenter mode: g opens "go to slide"; the down arrow skips any remaining click steps and then moves to the next slide. From the live demonstration, three down-arrow presses skip both recordings.
Sources: presentation/slidev/README.md, "The live demo"; bruno/README.md (requests 1, 2, 3 and the session header); bruno/rag-system/Query - identifier.bru.

## 78. Recorded Demonstration: Cited Answer

*17 · Demonstration*

This is the recorded fallback for the first question, from a development test.

The first part describes the Payments team's on-call escalation.

The second describes the general incident escalation path.

The third covers an external vendor. The answer draws on three pages from both sources: the Payments on-call rota and the payment vendor contacts in Confluence, and the Incident Response Runbook in GitLab. Each statement traces to one of them. The names and numbers come from the invented sample corpus.

The thing to notice is that it combined several documents into one structured answer, which is the behaviour the payment question needs, on a smaller scale.

*(If the live demonstration worked, press the down arrow twice for “Current Limitations”.)*

**If useful:**
- The general escalation path was checked line by line against the runbook; the Payments lines against the sample Confluence pages (20 minutes, the named manager; the vendor's 30 minutes and the vault entry).
- 3.2 seconds end to end in development.

**Reference (not spoken):**
- Trace ee667d28, 3 citations, 21-page corpus. The vault path is shortened on the slide.
Sources: .claude/reports/dev-answers-2026-11-30/q-escalation-21.json (trace ee667d28); .claude/reports/dev-answers-2026-11-30/README.md.

## 79. Recorded Demonstration: Follow-up and Refusal

*17 · Demonstration*

On the left, the follow-up. The system rewrote "Who owns the communications?" using the earlier question, retrieved the escalation passage with hybrid search, and answered with one source: the incident commander owns communications, the engineers own the fix. The page says "comms", the question says "communications"; this recording used hybrid search, so it shows the combined search finding the passage, not semantic search on its own.

On the right, the refusal: nothing supports an answer, so the fixed sentence comes back with no sources.

Together these are the three behaviours the design promises: an answer drawn from several cited documents, a follow-up understood in context, and a refusal when the corpus had no answer. What they cannot show is quality on company documents. That is the subject of the last section.

*(Advance to “Current Limitations”.)*

**If useful:**
- Both were single recorded runs: 2.6 seconds for the follow-up, 1.8 seconds for the refusal.

**Reference (not spoken):**
- Follow-up trace 9ff10618; refusal trace 9c68d541, audit step no-evidence, 12 passages retrieved and none cited.
Sources: .claude/reports/dev-answers-2026-11-30/q-comms-21.json (trace 9ff10618); q-lisbon.json and audit-lisbon.json (trace 9c68d541).

## 80. Current Limitations

*18 · Limitations and conclusion*

This is what limits the system today, grouped by what each item affects. The tags matter, because these are different kinds of thing: some are gaps, some are evaluation gaps, some are deliberate constraints, and some are dependencies on other teams.

Company data first, because these are the biggest unknowns. No synchronisation from the real sources has completed, and retrieval and answer quality on company pages have not been measured.

Security and governance. Approval per project or space, not per page, is a deliberate constraint, with the risk we discussed: a sensitive page open to all employees inside an approved space is eligible. Indirect prompt injection is an open gap. And the API protection mode for company data is a decision still to be made.

Quality and reliability. Nothing detects conflicting documents beyond the deprecated flag. The 0.7 grounding threshold is uncalibrated and the pass marks are placeholders. And an oversized metadata file is still skipped without an alarm.

Operational readiness. The alert address and a Backstage host are deployment dependencies; until the address is set, alarms notify no one. Having no latency or availability target is a deliberate choice for now. And there is no production cost model.

Some of these close by testing on company documentation. Others need engineering work or a decision. Most need something only another team can provide.

**If useful:**
- Two behaviours rest on assumptions, not tests: that the previous vectors keep serving after a failed indexing job, and that a deleted page's vectors leave the index.
- Two runs a day are scheduled, but a held lock can make later runs skip a source, so freshness has to be measured, not assumed.

**Reference (not spoken):**
- Register: SEC-01, SEC-02, SEC-04, EVAL-01, OPS-01, OPS-02, OPS-04, DX-01 (high or decision); SYNC-01, SYNC-02 (the export-to-indexing lock handover of ADR-0022 addresses the handoff gap; confirm the register status), SYNC-04, DATA-02.
Sources: docs/system/non-functional-requirements.md:261-270; docs/system/failure-modes.md S1-S11; docs/system/functional-requirements.md section 9; .claude/reports/architecture-review-2026-12-01.md.

## 81. Future Application Extensions

*18 · Limitations and conclusion*

MCP is one direction. Other extensions depend on evidence or a decision first.

The proposed company MCP gateway would replace the development gateway. The feedback workflow already exists. Email delivery and its review routine still need validation.

Further sources need more care than the table suggests. A new source is one more adapter on the shared engine, and the engine already handles planning, the hash check, removals, checkpoints, locks and retries. But each source brings its own API, authentication, rate limits, change detection, document format and approvals. The engine makes a new source smaller; it does not make it free.

Attachments, PDF, Word and Excel files on a page, need a path for binary files; images stay out by my earlier decision. The evaluation set should show that missing attachments hurt answers before we build it.

And question handling: splitting compound questions into parts, still inside a single retrieval pass. The agent loop stays closed until the evaluation set shows multi-hop questions failing.

**If useful:**
- Feedback emails hold the trace id, category and comment, never the IP address or the question; at most 25 a day. See “Feedback Processing Architecture”.

**Reference (not spoken):**
- Register: feedback row in the decision inventory (batched email delivery unproven; needs a live test).
- Likely question: "How long would a third source take?" Not estimated. The GitLab and Confluence adapters show the variety: SHA-based versus version-based change detection, Markdown versus rendered HTML, 80 versus 300 calls a minute.
Sources: D-162; D-207; D-210; D-142 (reopen condition, docs/decision-log.md:1843); D-50; docs/system/system-map.md:59-62, 199-200; infra/retrieval-stack.ts:149; ingestion/common/engine.py.

## 82. Company Deployment Requirements

*18 · Limitations and conclusion*

Each of these needs comes from a different owner, which is why I list them by who provides them.

The platform team can provide a company AWS account and service accounts for GitLab and Confluence. These allow deployment and synchronisation from the real sources.

Content owners approve which projects and spaces may be indexed; without that there is nothing to synchronise. They also write approved reference answers to real questions, which is the only way to measure answer quality.

The Backstage owner provides a host with the plugin installed, which is the intended way in.

And I decide the access mode and the address that receives alarms, with company security reviewing the access decision.

Not every limitation closes by access. The prompt-injection mitigations and the access boundary need engineering work and decisions, and I would rather not meet all of these needs at once.

**If useful:**
- Service accounts should have an ordinary employee's read rights, so that restricted pages stay out; that is a configuration intention, not a verified control.

**Reference (not spoken):**
- Register: SEC-04 (approval record), EVAL-01 (reference answers), DX-01 (Backstage host), SEC-01 and OPS-01 (access mode and alert address).
Sources: DEPLOYER.md:43-75 ("Questions for the owner") and section 5; eval/AGENTS.md.

## 83. Deployment and Operational Readiness

*18 · Limitations and conclusion*

Company deployment has several outstanding needs. Before indexing company pages, I recommend an established access boundary and recorded approval for every listed scope. Real-source synchronisation and withdrawal still need verification.

Before people use company answers, the system also needs a proportionate security review, injection safeguards and adversarial tests. Backstage integration, alert delivery and operational ownership need attention too.

As people use the system, evidence about answer quality, reliability, security and cost can guide future changes. These are proposed checks and needs, not an agreed rollout sequence.

**If useful:**
- "Access boundary" here means verified employee-only access or an approved service-to-service route, the recommendation from “API Authentication and Access Control”. The protected mode that exists today proves possession of a shared secret, not identity.

**Reference (not spoken):**
- Register: SEC-01 (access boundary before company data), SEC-05 (security review), OPS-02 (company deployment untested), DATA-02 (withdrawal test).
Sources: .claude/reports/architecture-review-2026-12-01.md (SEC-01, SEC-05, OPS-02); DEPLOYER.md section 5; docs/owner-checklist.md.

## 84. Validating Answers Against Company Documentation

*18 · Limitations and conclusion*

We started with this question. It gives us one concrete example for measuring answer quality.

For the payment question, a pass is concrete. Correct: the answer names no payment method we do not offer. Complete: it names all seven methods in the agreed reference answer. Attributable: it cites approved pages that support the whole list. Completeness is the hard part. The swapped incident steps showed that a grounded, cited answer can still be wrong or incomplete, and today's harness would pass it.

This is one representative case. Broader evaluation needs company reference answers, security checks, real-source synchronisation and operational measurements. Usage and feedback can guide improvements over time.

**If useful:**
- The reference answer: card, gift card, PayPal, Google Pay, Apple Pay, Klarna and long-term credit.

**Reference (not spoken):**
- Register: EVAL-01 (correctness and completeness are report-only today; proposal makes them acceptance criteria with thresholds from the company set).
Sources: .claude/reports/dev-answers-2026-11-30/README.md (reference answer); DEPLOYER.md section 5; .claude/reports/architecture-review-2026-12-01.md section 4.

## 85. Measuring Service Performance and Reliability

*18 · Limitations and conclusion*

An indicator is what we measure; an objective is the level we commit to. No service-level objectives are set. These proposed measurements can inform future targets.

The middle column proposes measurements. The right column shows today's alarms, which trigger investigation rather than define acceptable service.

Freshness: hours since the last complete sync, per source, and the age of the oldest indexed snapshot. Today an alarm fires after 22 hours without a complete sync, and answers warn at 48.

Latency: the 50th and 95th percentiles per day, from the audit records. An alarm at a 95th percentile of 20 seconds does not mean 20 seconds is acceptable.

Success: the share of eligible requests answered or correctly refused rather than failed. Today's alarm is a count, five server errors in five minutes, not a rate.

Refusals need a reviewed sample: a rate cannot tell a correct refusal from a wrong one. Quality needs retrieval and answer scores on company data. Cost can be measured per day and, where possible, per successful answer.

Over time, these measurements can inform service objectives.

**If useful:**
- False refusals have no indicator at all today; the refusal-rate alarm catches only a collapse, at 50 % in an hour.

**Reference (not spoken):**
- Register: OPS-05 (no SLOs by decision D-26; false refusals have no indicator), SYNC-01 (freshness per source).
- Alarm values: docs/RUNBOOK.md:411-450; freshness 22 h (sync-timing.ts:52-65); answer warning 48 h (query-settings.ts:167-169).
Sources: D-26 (docs/decision-log.md:305); docs/RUNBOOK.md:411-450; infra/constructs/sync-timing.ts:52-65; contracts/query-settings.ts:167-169; Google SRE Workbook, "Implementing SLOs".

## 86. Decisions and Support Required

*18 · Limitations and conclusion*

Let me bring it together.

What exists: a complete design, built and deployed in a development account. The export, staging and indexing workflows are implemented and tested in unit tests and a simulator; a sync from the real sources has not run yet. What we have seen work, on invented sample pages loaded by hand: indexing, and answers from one retrieval pass with hybrid search, numbered citations and checks before the answer returns. When the citation or grounding check fails, the system refuses; the recorded refusal shows that, though no check catches every unsupported answer. Every decision behind it is recorded, with what it rests on.

What remains outstanding: a real synchronisation, answer quality on company documents, an access boundary for company data, defences against injected instructions, and the operational basics of an alert address and a Backstage host.

*(Point to the left panel.)* So there are four decisions I need from this review. Access protection: verified employee-only access, or an approved service route, before company data. Corpus approval: whether approval per project or space is enough, and how it is recorded. Security mitigations: which injection safeguards and adversarial tests are required. And answer acceptance: how correctness, completeness and citation support should decide whether a case passes, with thresholds set from the company set. Accurate answers are the goal in every case; the decision is how the evaluation tests it. Today an answer to our payment question could cite the right page, be faithful to it, miss Klarna, and still pass.

*(Point to the right panel.)* Four things support company deployment: an AWS account, source service accounts, content-owner time, and Backstage integration support. I recommend an access boundary before the first company page is indexed.

I would also welcome your view on two defaults: hybrid retrieval with a single pass, and 12 passages with no reranker.

We started with one question: what payment types do we offer on the website? Company evaluation can show whether the system answers correctly, completely, with sources, and safely. Usage and feedback can guide future improvements.

I will leave this slide up for questions.

**If useful:**
- If asked which decision comes first: access protection, before any company page is indexed (see “Deployment and Operational Readiness”).

**Reference (not spoken):**
- Decisions map to register SEC-01, SEC-04, SEC-02 and SEC-03, EVAL-01; the proposed checks appear in “Deployment and Operational Readiness”. Feedback defaults: AI-01 and the retrieval-depth row of the decision inventory.
- Advance once for the technical appendix index.
Sources: .claude/reports/architecture-review-2026-12-01.md sections 2, 3 and 6; DEPLOYER.md section 5.

## 87. Technical Appendix

*Appendix*

I keep these slides back for questions. Each one gives the detail behind a point in the main deck, so I only open one when someone asks for it.

**Reference (not spoken):**
- Navigation: press g, type the slide number, press Enter. Before you jump, note the slide you came from; return with g and that number. ↓ and ↑ move a whole slide, skipping the click steps.
- Map: A1 traceability, A2 guardrail settings, A3 options ruled out, A4 question limit and budget, A5 MCP test gateway, A6 feedback flow, A7 requests per question, A8 alarms and A9 status by dimension. ExportSource and IngestSource appear in the main narrative.
- Close the review on slide 83, not here.

## 88. Requirements Traceability

*A1 · Appendix*

This is the check I used to make sure nothing in the requirements was left without a design response. Every requirement has one. The right-hand column is what still needs evidence or a decision, and most rows have something there: that is the current state of a system validated only on sample pages.

**Reference (not spoken):**
- Register IDs per row: real-source sync (no ID; requirements traceability, register section 5); approval (SEC-04); freshness (SYNC-01, SYNC-02); cited answer or refusal (EVAL-01); EU residency (DATA-04); cost (OPS-04); Backstage (DX-01); coding tools (DX-02, DATA-04).
- Likely question: "Is anything built that no requirement asked for?" Two features: the reranker (supported, off) and the exact-identifier "related pages" list. Both are low-risk and documented.
- Likely question: "Are these requirements signed off?" They were drafted from the code and the decision log and reviewed by me; no formal sign-off is recorded.

Sources: docs/system/functional-requirements.md; docs/system/non-functional-requirements.md; the slides of sections 03 to 08.

## 89. Bedrock Guardrail Configuration

*A2 · Appendix*

These are the exact guardrail settings. One guardrail sits on the answer-generation call: it screens the question with the content and prompt-attack filters, and it masks six sensitive-data types in the draft. A second guardrail runs the grounding check on its own, at 0.7. The masking is configured; we have not yet seen it mask a value in a live answer.

**Reference (not spoken):**
- Masked types: addresses, passwords, AWS access keys, AWS secret keys, card numbers, UK National Insurance numbers. Names, emails and phone numbers are deliberately not masked: contact details are a legitimate answer from a runbook.
- Live masking: the one live test was refused by the grounding check (score 0.47), so masking is configured, not demonstrated (slide 68).
- The guard content is the question only, not the retrieved passages.
- No guardrail on the follow-up rewrite or the non-answer check (SEC-03): same EU profile and Region, not the same protection.
- Denied topics: the trial measured false blocks (4 of 18 fair questions, 1 of 4 held out); it did not measure what they would have prevented.
- 0.7 is a provisional configured threshold, not calibrated (ADR-0008); a change cuts a new guardrail version and needs a deploy.

Sources: infra/constructs/query-guardrails.ts:17-28, 83, 111-120 (INPUT_CONTENT_FILTERS, OUTPUT_PII_ENTITIES); GUARDRAIL_BLOCK_TEXT and REFUSAL_TEXT in src/modules/answering/answer-policy.ts; ADR-0008; D-155; NFR-SEC-17.

## 90. Architectural Alternatives Considered

*A3 · Appendix*

These are the options we tried or weighed and then set aside, with the decision record for each. They rest on different kinds of evidence: denied topics were measured in a trial; the Confluence converter failed in use; RetrieveAndGenerate and the Managed Knowledge Base fell to platform constraints; the others are judgements.

**Reference (not spoken):**
- Evidence type per row: Managed KB (owner decision, ownership of the index); denied topics (small quantitative trial, false blocks only); own LLM judge (caught no fault the AWS judges missed); fine-tuning (engineering judgement, no ADR); fixed-size chunks (rejected in favour of AWS guidance, not benchmarked); Sonnet 4.5 (availability: Legacy in the EU); our converter (observed functional failure, macros lost; the converter was replaced, Confluence now renders the HTML export view); Confluence change feed (constraint: no deletions reported); RetrieveAndGenerate (constraint: no hybrid search on S3 Vectors).
- Likely question: "Was the Managed KB ruled out on cost or quality?" Neither; on ownership of the index (D-149). Treat it as closed unless the ownership requirement changes.

Sources: docs/decision-log.md (each entry named on the slide); docs/archive/research/denied-topics-trial-2026-11-25.md.

## 91. Question Limit, Budget and Alerts

*A4 · Appendix*

The daily limit counts questions and returns 429 from the first question over the limit, until midnight UTC.

The budget depends on billing data, which arrives hours late, so spend continues until that data lands; then it sets the spend stop. Neither control stops ingestion or storage.

**Reference (not spoken):**
- Values: dev 40 questions a day and 84 USD a month; proposed production 125 a day and 263 USD a month. The spend stop stays set until an operator resets it.
- The cost-allocation tag `project=rag-system` scopes both budgets to this project; the cost cap is org-wide, with no per-team cost logic (ADR-0005).
- In mode `none`, any caller who finds the URL can spend the shared daily limit (SEC-01).
- Production cost modelling is outstanding (OPS-04); 1.17 USD is one month of development spend, not a production figure.

Sources: DEFAULT_DAILY_CAP in contracts/query-settings.ts; DEFAULT_MONTHLY_BUDGET_USD in infra/config.ts; deployment/production.json; ADR-0007.

## 92. MCP Test Gateway Detail

*A5 · Appendix*

This is the test gateway I used to try the MCP route.

It runs on Amazon Bedrock AgentCore and exposes one tool, ask_the_docs, which calls the same POST /query. So every answer keeps the server-side path: retrieval, the answer checks, the configured masking (not yet shown live), the daily limit and the audit record. What it does not get is anything Backstage adds: the signed-in user, per-user limits and session identity. The gateway had no sign-in, and it is not deployed at present.

**Reference (not spoken):**
- Proven: one client connected once and received a cited answer. Cursor is not tested.
- A production build refuses the test gateway. The direction is the company gateway when it exists, then remove ours (D-207).
- To show it live: redeploy development with the MCP gateway context first.
- Open before company use (DX-02, DATA-04): client identity, approved clients, per-client limits and audit; returned content may be processed outside our EU boundary depending on the client and its model provider; whether a gateway-hosted server counts as "our own" under D-152 is for me to confirm.

Sources: D-162; D-207; infra/constructs/mcp-gateway-construct.ts; docs/connect-ai-coding-tool.md.

## 93. Feedback Flow

*A6 · Appendix*

Feedback is built and deployed in development; email delivery is not yet proven.

[click] A thumbs-down goes to POST /feedback, and the query Lambda writes a feedback item to the feedback table. Feedback items and emails are different things: an item can exist without an email.
[click] The table stream starts a notifier. It gathers up to 25 changes, waiting at most five minutes, into one batch, and sends at most one email per batch. A repeat thumbs-down on the same answer is not reported again.
[click] A counter allows 25 emails a day. The first email over the limit is replaced by one closing notice; after that, no email that day. The items stay in the table.
[click] Each email lists at most five reports and counts them all. A report holds the trace id, the category and the comment, never the IP address or the question text.
[click] Put together, a thumbs-down creates or updates a feedback item. Eligible reports can appear in a batched email to the alarm inbox.

**Reference (not spoken):**
- Unverified: end-to-end delivery of a batched feedback email; a live thumbs-down in dev would test it (register section 7, item 5).
- The alarm inbox address is still a placeholder (OPS-01), so in production nothing would arrive until it is set.
- Nobody owns reviewing feedback yet.
- Feedback items become eligible for deletion after 30 days (DynamoDB TTL).
- Limits: event source mapping `batchSize: 25`, `maxBatchingWindow: 300 s`; `MAX_LISTED_REPORTS = 5`; daily cap `DEFAULT_FEEDBACK_NOTIFY_DAILY_MAX` 25 (0 turns emails off); 1 conditional counter write per email (src/modules/serving/feedback-notify.ts:5-13; infra/constructs/feedback-notify-construct.ts:25-40).

Sources: infra/constructs/feedback-notify-construct.ts; docs/RUNBOOK.md, "Feedback emails".

## 94. AWS Service Calls per Question

*A7 · Appendix*

A single retrieval pass is not a single model call. A first question that is answered makes four Bedrock requests: one embedding with Titan V2, two Converse calls to Haiku (the answer and the non-answer check) and one ApplyGuardrail grounding check. A follow-up adds one more Converse call, the rewrite. Refusals stop early: a draft that cites nothing, or a question the guardrail blocks, never reaches grounding or the non-answer check.

**Reference (not spoken):**
- Plus one S3 Vectors `QueryVectors` per question. The question limit counts one unit per question, whatever the number of calls.
- The rewrite and the non-answer check run on the non-answer check model when one is configured, otherwise the main model; neither has a guardrail (SEC-03).
- The reranker, when switched on, adds one Rerank call in eu-central-1, because eu-west-1 has none; it is off by default.
- The non-answer check fails open: if it is unavailable, the answer returns and the audit record notes the outage.

Sources: src/modules/answering/answer-policy.ts:59-90; src/implementations/bedrock/converse-generation.ts:121, 152, 159, 166; src/implementations/s3vectors/hybrid-retrieval.ts:80; src/compose.ts:94-96, 129-130.

## 95. CloudWatch Alarms and Thresholds

*A8 · Appendix*

There are 31 alarms, and most of them sit on synchronisation, because that is where silent failure is most likely. They all notify one email topic, and its address is still a placeholder, so until it is set they fire and nobody hears.

**Reference (not spoken):**
- Counts from the RUNBOOK alarm table: 5 observability (question limit reached, permanent retrieval errors, audit delivery, refusal rate, Bedrock throttles), 4 query API, 3 cost control, 1 feedback, 8 exporter, 1 Knowledge Base ingestion failure, 4 ExportAll and 5 IngestAll, including 2 source-freshness alarms.
- These thresholds are triggers for a person to look, not service-level objectives (D-26; slide 82).
- Gaps: a skipped run because the lock is held sends no email (SYNC-01); an oversized metadata file is skipped with no alarm; whether the throttle alarm counts our Converse throttles is unverified (OPS-03).

Source: docs/RUNBOOK.md:411-450.

## 96. Implementation, Deployment and Validation Status

*A9 · Appendix*

Built, deployed and validated are three separate questions, and this table answers them for each part. The pattern is that almost everything is built, much of it is deployed in development, and validation stops at the sample pages. Two rows are assumptions rather than tests: the old index serving after a failed job, and vectors leaving the index after a deletion.

**Reference (not spoken):**
- Indexing of the sample pages: the 21 pages were loaded by hand and indexed by an ingestion job started by hand. No sync from a real source has run, and the last-complete-sync marker has advanced only in the simulator tests (dev has no source configured, D-206).
- Software tests (run locally) and live checks against the deployed development system are separate evidence; neither validates answer quality on company pages.
- Masking is configured but not shown in a live answer (the one test was refused by grounding at 0.47).
- `secret-header` is implemented and unit-tested, not validated in a deployed account (SEC-01).
- Production has never been deployed and the CI pipeline has never run (OPS-02).

Sources: docs/system/system-map.md:38, 48, 55-63; docs/system/functional-requirements.md:161, 166; .claude/reports/dev-answers-2026-11-30/README.md; docs/RUNBOOK.md:264-266, 287-288; infra/retrieval-stack.ts:149, 157-159; ADR-0020; D-162; D-207; D-206.
