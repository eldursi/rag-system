# Speaker notes

Generated from the slide comments in `slides.md` and `pages/`. Do not edit here; edit the slide, then run `python3 scripts/speaker-notes.py`.

## 1. Ask the Docs


Someone asks a simple question: what payment types do we offer on the website? Most of us could find the answer. But it would take a while, because the answer is spread across several documents in GitLab and Confluence, and nobody tells you which of them are current.

That is the problem this application addresses: engineering knowledge that exists, but is slow to find and slow to put together. Ask the Docs answers questions like that one from our approved internal documentation, and shows the pages each answer came from.

I am going to follow two lifecycles through the architecture. The first is a document: how a page gets from GitLab or Confluence into a searchable index, and how that index keeps up as pages change. The second is a question: how an engineer's question becomes a cited answer, or a refusal. At each point I explain the decision we made there, the alternatives, and the evidence behind it, including where the evidence is still thin. Some of you build with retrieval-augmented generation every day and some of you have never touched it, so I introduce each AI concept at the point where the design needs it.

After the two lifecycles come security and operations, the evaluation and a live demonstration, and then what is still open. I finish with four decisions I would like from this group, and one request for the infrastructure a pilot needs.

**If useful:**
- Retrieval-augmented generation, RAG for short, means: find the relevant passages first, then ask a language model to answer from them. The full definition comes on slide 6.
- The deck has eight sections plus an appendix that I show only when asked.

**Reference (not spoken):**
- Presenter view: `p`. Light theme on stage: `d`. Go to a slide: `g`, then the number.
- The payment question returns on slides 2, 3, 65 and 67. Its reference answer is the one agreed for this question; the system never generated it.
Sources: presentation/slidev/README.md; .claude/reports/dev-answers-2026-11-30/README.md (reference answer).

## 2. Discovering Internal Engineering Knowledge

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

## 3. Proposed Experience in Backstage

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

## 4. Requirements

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

## 5. Scope and Non-Goals

*01 · Problem and application*

Just as important is what this first version leaves out, and there are three different kinds of limit here.

On the left, things outside the functional scope. There is no Jira source. Images and attachments are not indexed: this version is text only. And there are no per-user document permissions. We index only content every employee may read, so every indexed page is meant for every employee. That is why source approval carries so much weight later on.

In the middle, an architectural choice: each question gets one retrieval pass, not an iterative agent loop. The reasons come when we reach that point in the question path.

On the right, operational targets I have not set: no service-level target and no promised recovery time. Recovery is a manual restore or rebuild. That defers the decision; it does not claim the system needs no availability target. The pilot is the place to measure what a target should be.

And the maturity line at the bottom. This is a working implementation, deployed in a development account and evaluated on 21 invented sample pages. It has not yet run against company documentation. Built, deployed and validated are three different statements, and I keep them apart throughout.

**If useful:**
- The appendix (A11) lists each part on those three dimensions.

**Reference (not spoken):**
- Likely question: "Why no SLO?" Recorded decision D-26; the pilot indicators on slide 66 are how a target would be set (OPS-05).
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

## 7. System Context and Logical Architecture

*02 · Solution architecture*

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

## 8. Application Architecture

*02 · Solution architecture*

These responsibilities make up an application, and its boundary matters more than any single AWS service.

On the left are the consumers. Engineers use a chat widget in Backstage, the frontend plugin. It calls the Backstage backend plugin, which knows the signed-in user. The backend plugin applies per-user limits, adds a hash of the user's identity and, in the protected mode, a shared secret. Then it calls our API.

In the middle is the knowledge-query API: one API, with one route for questions, and it owns everything that makes an answer trustworthy. It checks the request at the edge. It enforces the content pause, the daily limit and the spend stop. It keeps conversation sessions and rewrites follow-up questions. It retrieves passages, builds the prompt and generates the draft. It runs the answer policy, and it writes an audit record for every answer.

[click] On the right are its dependencies. It reads the searchable index, and it keeps limits and sessions in a state store. A separate scheduled service prepares the documents: it reads the approved scopes in GitLab and Confluence, writes the index, and keeps its locks and freshness markers in the same state store.

[click] This boundary is what makes a second consumer possible. An MCP gateway for coding tools could call the same API and reuse the server-side path: retrieval, validation, the configured masking, the daily limit and the audit record. It would not inherit what the Backstage backend adds: the signed-in user, per-user limits and session identity. A second consumer would need its own. That consumer is proposed, not deployed, and I come back to it near the end.

**If useful:**
- The backend plugin is the only intended caller in the protected mode, because only it holds the shared secret.
- The answer policy holds three checks: citations, grounding and a non-answer check. They come in the question path.

**Reference (not spoken):**
- MCP status: a test gateway ran in development without sign-in; only Claude Code was tested, once (DX-02). The gateway is not deployed now.
Sources: frontend/packages/backstage-plugin-rag-backend/src/router.ts:63-66, 172-183; src/modules/serving/handler.ts:43-70; src/modules/router/router.ts:95-130; infra/constructs/query-api-construct.ts:272-297; docs/system/system-map.md:188; D-162; D-207.

## 9. AWS Solution Architecture

*02 · Solution architecture*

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

## 10. Document Ingestion Architecture

*03 · Document ingestion*

The architecture has two background stages before anyone asks a question. The first is ingestion, and its job is narrow: get the approved pages out of GitLab and Confluence and into storage we control.

*(Point to the highlighted bottom-left of the map.)* EventBridge Scheduler starts the ExportAll workflow at 03:00 and 12:00 UTC. ExportAll is a Step Functions state machine that runs one exporter Lambda per source. Each exporter reads its token from Secrets Manager, reads the approved scopes through the source's API, and writes each page into an ordinary, versioned S3 bucket, with a small metadata file next to it. DynamoDB holds a lock per source and the progress records.

The S3 bucket is where ingestion ends. Everything after it is indexing.

Those times are when a run starts. A run can finish hours later, skip a source or fail, so two scheduled runs a day are not the same as two fresh copies a day. I come back to that on the synchronisation timeline.

I follow one document through this stage: the sample Incident Response Runbook.

**If useful:**
AWS also uses the word "ingestion": a Bedrock "ingestion job" builds the index. In this review that job belongs to indexing. Our ingestion is our own export into S3. The exporters are Python, one per source, on one shared engine.

**Reference (not spoken):**
- Schedule: 03:00 and 12:00 UTC; runs are spaced 9 h and 15 h apart.
- Likely question: "Why not on every change?" Answer on the next slide: webhooks need a public endpoint, a paid GitLab tier and a Confluence app, and Confluence has no feed that reports deletions.
- Sources: infra/ingestion-stack.ts:90-95, 122-188; infra/constructs/export-all-construct.ts:46-117; infra/constructs/sync-timing.ts:43-45; ingestion/common/engine.py; ingestion/common/lock.py.

## 11. Source Integration

*03 · Document ingestion*

Getting documents into a searchable index means three separate decisions. I keep them apart because choosing our own code for one of them does not mean rejecting the managed service for the others.

The first is how we obtain the documents. We use scheduled custom exporters. They read the approved GitLab projects and Confluence spaces and write documents into an S3 bucket, and that is all they do.

The second is who parses, chunks, embeds and indexes those documents. That is a Bedrock Knowledge Base. We kept the managed capability there.

The third is where the vectors live: an S3 Vectors index in our own account. That is my ownership decision, and I cover it in the indexing section.

*(Point to the two panels at the bottom.)* So why custom code for the first decision? The requirement is both sources, feeding an index we own. AWS has no managed GitLab connector at all. For Confluence, AWS no longer supports new Confluence connectors on a customer-managed knowledge base; existing ones keep working, and AWS points new users to a Managed Knowledge Base, which would not use our own index. That is a restriction on one configuration, not a rejection of managed connectors in general.

The other alternative was event-driven: GitLab and Confluence call us when a page changes. That needs a public endpoint into the system, a paid GitLab tier and a Confluence app, and Confluence has no public change feed that reports deletions. With a twice-daily schedule, push delivery gains little.

The trade-off is real. We own extraction, change detection, removals and freshness, and we maintain that code as the source APIs change. If a managed integration later covers both sources for an index we own, or the upkeep becomes excessive, I would reopen this. That revisit condition is my suggestion; it is not yet recorded.

To keep that cost down, both sources share one engine.

**If useful:**
The basis labels on the table are the review's evidence types: "constraint" means the platform left one option; "owner decision" means a recorded decision with its rationale in an ADR or the decision log.

**Reference (not spoken):**
- Evidence type: constraint (connector coverage), owner decision (Knowledge Base for indexing, D-109; vector ownership, ADR-0017). Managed KB is closed (D-149).
- Likely question: "Why not a Managed Knowledge Base, which has the connectors?" The index would not be ours; closed by D-149.
- Sources: ADR-0017:26-27; D-149; D-211 (docs/decision-log.md:2410-2415); D-50; D-109; docs/system/functional-requirements.md:321-323; docs/system/alternatives-and-cost.md:35, 66, 285; AWS, bedrock/latest/userguide/confluence-data-source-connector.html (the date AWS gives for the change is on that page).

## 12. Source Formats and Change Detection

*03 · Document ingestion*

The two sources are different, but they are not two systems. Each has a small source-specific adapter, and both feed one shared engine and one output contract.

*(Left column.)* The GitLab adapter reads only the approved projects, and only Markdown files, with a read-only token. It detects a change by the commit SHA, so a project whose newest commit has not moved needs few API calls. It stores the Markdown as it is. The Confluence adapter reads every current page in the approved spaces with a service account, detects a change by the page version number, and stores the page as Confluence renders it, in HTML.

That HTML is the result of a replacement. Our first design converted Confluence pages to Markdown with our own converter. In use, it could not render Confluence macros, so content was lost. We replaced the converter: the exporter now asks Confluence for its rendered export view, and the Knowledge Base parses that HTML directly. That decision rests on an observed functional failure, not on a measured comparison of formats.

*(Middle.)* The shared engine runs the sync loop for both. It plans the work, writes a file only when its content hash changes, removes pages that disappeared from the source, holds back files that are too large, saves checkpoints, and owns the lock and the retries.

*(Right.)* Both adapters write the same contract: a document under a source prefix, and a metadata file next to it with the URL, title, deprecated flag and modification time.

A new source means a new adapter on this engine. The engine removes the shared work, but each source still brings its own API, authentication, rate limits, change detection and format.

What an adapter can see in the first place is decided by approval.

**If useful:**
Each adapter runs in its own exporter Lambda function with its own permissions; both import the same engine. Rate limits: GitLab up to 80 calls a minute, Confluence up to 300. A withdrawn page is marked by GitLab front matter or a Confluence label, which sets `deprecated`.

**Reference (not spoken):**
- Alternatives on record for Confluence format: own Markdown converter (D-62, replaced), `atlas_doc_format`, `view`. Selected: `export_view` HTML (D-126).
- DOC-01 drift: D-77 in the decision log still says `body-format=storage`; the code uses `export_view`.
- Sources: ingestion/common/engine.py:1-59, 75, 416-418, 468-478; ingestion/gitlab_export/adapter.py:73, 137; ingestion/confluence_export/adapter.py:41, 62; ingestion/gitlab_export/gitlab_client.py:79; ingestion/confluence_export/confluence_client.py:7-14; ingestion/gitlab_export/content.py:13, 103-108; ingestion/confluence_export/content.py:17, 35-36; infra/constructs/source-export-construct.ts:29-44; contracts/document-metadata.contract.json; D-126 (docs/decision-log.md:1631-1637), replacing D-62.

## 13. Source Approval and Scope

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

## 14. ExportAll Workflow

*03 · Document ingestion*

ExportAll is where most of the platform engineering in ingestion sits. It runs one branch per source, GitLab and Confluence, in parallel, and each branch does four things.

*(Follow the boxes left to right.)* First, it takes a lock for its source in DynamoDB. If the lock is already held, for example by a run that has not finished, this run skips the source and logs it; it sends no email.

Second, it plans batches, each sized to the source's API limit.

Third, it runs the batches one at a time, saving a checkpoint every 200 documents.

Fourth, it summarises the source as complete or incomplete, and releases its lock.

If at least one source is usable, ExportAll starts IngestAll as a separate execution and does not wait for it. So ExportAll succeeding means indexing was launched, not that it finished.

*(Bottom panels.)* Failures differ by kind. A batch that times out is marked incomplete, later batches still run, and the next run resumes from the checkpoint. Any other error stops that source, releases its lock and sends an alert email. If IngestAll fails to start, the start is retried, one alert email goes out, and the exported changes wait in S3, unindexed, until a later run.

*(Point to the lock line.)* One property matters for consistency. ExportAll releases its lock at the end of its branch; IngestAll takes a new lock later, before indexing. Between the two, the source is unlocked. I treat that as an unvalidated architectural risk, not a confirmed fault. IngestAll records the first export's capture time and completeness, but the Bedrock job indexes the bucket as it is when the job runs. If a second export wrote in that gap, the marker could describe content it did not cover, for example a partial second export recorded as complete. With runs nine and fifteen hours apart, this is unlikely, but nothing prevents it. The decision is whether to close the gap, by holding or transferring the lock, or to accept it; either way it needs a simulator test of overlapping runs.

What each exporter writes is a document and a small metadata file.

**If useful:**
- Batches are sized to finish within about seven and a half minutes at the source's rate: 80 calls a minute for GitLab, 300 for Confluence. A listing is never saved half-way: a scope is either listed completely or treated as unreadable. Transient API errors are retried up to four times.
- If the Scheduler cannot start the workflow, it retries twice within an hour, then sends the event to a dead-letter queue with an alarm.
- Limits: the workflow may run for 24 hours, each exporter Lambda for 15 minutes, one exporter at a time per source. A first import of every candidate project is estimated at about six hours; that is an assumption, not a measurement.

**Reference (not spoken):**
- SYNC-02 (Medium, open: verify): handoff consistency, potential scenario only. Proposed treatment: decide close or accept; add a simulator test.
- SYNC-03, verified in code: acquire is one conditional `PutItem` (atomic); its "or own" clause is safe only because each exporter has reserved concurrency 1; expiry (24 h 30 min) is set at acquisition; commit and release are one transaction conditional on ownership; an exporter checks ownership before writing; a duplicate IngestAll name is caught. While IngestAll holds its lock, an exporter cannot write that source.
- SYNC-05: IngestAll start failure: retried, one email, ExportAll fails; changes stay in S3 until a later run; the freshness alarm eventually fires.
- Full state machine: appendix A2.
- Sources: infra/constructs/export-all-construct.ts:40-117 (StartExecution, no .sync); infra/constructs/sync-steps.ts:116-211; contracts/sync-protocol.contract.json:24-27; ingestion/common/protocol.py:47-63, 128-140; ingestion/common/retry.py:11-31; ingestion/common/engine.py:52-59, 84; infra/constructs/sync-timing.ts:12-18, 32-35; ingestion/common/lock.py:4-10, 46-50, 100-136, 138-184; infra/constructs/ingest-all-construct.ts:151, 271-272.

## 15. Document Staging and Metadata

*03 · Document ingestion*

Here is the running example arriving in S3. On the left is the start of the Incident Response Runbook as the exporter writes it; on the right, the metadata file it writes next to it. The field names are real; I have shortened some values to fit.

Two fields matter later. *(Point to title and url.)* The title and URL become the source links in every answer that cites this page. *(Point to deprecated.)* The deprecated flag drives the filter that keeps withdrawn pages out of search. It comes from the document itself: GitLab front matter, or a Confluence label.

There is one limit worth knowing. For a Bedrock Knowledge Base on S3 Vectors, which is our integration, metadata is capped at 1 KB and 35 keys per vector. Above 1 KB, Bedrock skips the file without raising an alarm, so the exporter holds a document back before it reaches the limit.

That bucket is where ingestion ends. Indexing turns these files into a searchable index.

**If useful:**
There are two buckets, and they are easy to confuse. The corpus bucket holds documents, in ordinary versioned S3. The vector bucket holds vectors, in S3 Vectors. They are different services.

**Reference (not spoken):**
- Exporter hold-back thresholds: 921 bytes and 30 keys (AGENTS.md). Over 35 keys fails the document with a `KbIngestionFailure` alarm; over 1 KB is skipped silently (D-163). An oversized file being skipped without an alarm is listed under current limitations.
- The 1 KB / 35-key limit is for S3 Vectors behind a Bedrock Knowledge Base; S3 Vectors on its own has different limits.
- Sources: ingestion/gitlab_export/content.py:111-171; ingestion/confluence_export/content.py:38-56; ingestion/common/metadata.py:10-16; sample-corpus/runbooks/incident-response.md and its metadata file; D-163; AWS, s3/latest/userguide/s3-vectors-bedrock-kb.html.

## 16. Document Indexing Architecture

*04 · Document indexing*

Indexing starts where ingestion stopped: documents and metadata files in the S3 bucket.

*(Point to the highlighted part of the map.)* ExportAll starts the second workflow, IngestAll. IngestAll starts a Bedrock Knowledge Base ingestion job for each source. The Knowledge Base reads the documents from the bucket, splits them into passages, embeds each passage with Titan Text Embeddings V2, and writes the vectors into the S3 Vectors index. IngestAll then records, in DynamoDB, whether the source completed.

Why a managed Knowledge Base here, when the question path calls the model and the index directly? Because indexing is where the managed service does real work for us: parsing Markdown and HTML, chunking, embedding and writing vectors, declared as one native CloudFormation resource. At query time the needs are different. We need hybrid search, our own prompt and our own conversation store, and the managed query APIs do not give us hybrid search on S3 Vectors. So the managed service builds the index, and the application owns the path that reads it.

Four concepts sit inside this one job: chunking, embedding, similarity and the vector store. Chunking comes first.

**If useful:**
This is the "ingestion job" in AWS terms. In our terms, it is indexing.

**Reference (not spoken):**
- Evidence type: owner decision (Bedrock KB for indexing, native CloudFormation, D-109); constraint (no hybrid search type on an S3 Vectors KB, D-180).
- Likely question: "Do you depend on the KB for anything at query time?" No. The query Lambda embeds with the KB's model and calls `QueryVectors` itself (D-235).
- Sources: infra/constructs/ingest-all-construct.ts:196-264; infra/constructs/s3-vectors-kb-construct.ts; D-109 (native CloudFormation KB); ADR-0017:29-38; D-180; D-203; D-235.

## 17. Document Chunking Strategy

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
- Evidence type: external guidance, not compared. Evaluation priority 7 on slide 55 proposes the comparison on the company set.
- Sources: infra/constructs/s3-vectors-kb-construct.ts:222-223; ADR-0021:24-30; D-128 (docs/decision-log.md:1655-1659); D-22.

## 18. Text Embeddings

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
- Evidence type: default plus constraint (EU availability); no alternatives on record. Revisit: "if measurements show a failure"; slide 55 priority 7 proposes a comparison.
- Likely question: "Why 1,024 and not a smaller dimension?" No comparison is recorded; it is the default. A change needs a new index and a full re-embed.
- Sources: infra/constructs/s3-vectors-kb-construct.ts:29, 80-90; ADR-0017:35-36; docs/archive/adr/0015:38; D-22. The displayed values are illustrative: their only provenance is a commit message.

## 19. Vector Index and Similarity Search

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

## 20. Vector Store Selection

*04 · Document indexing*

Two decisions sit on this slide, and they rest on different things. The first is that we own and control the vector store. That was my decision as project owner, recorded in ADR-0017: it gives us a visible index, hybrid search and chunking on our terms, embeddings that run in eu-west-1, and our own conversation store and prompt. Ownership is what rules out a Managed Knowledge Base, at the bottom of the slide.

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

## 21. Synchronising Changed Documents

*04 · Document indexing*

Documents change every day, so the index has to follow them. Take the running example: a content owner edits the escalation section of a document. Each scheduled run takes four steps.

[click] First, the exporter detects what changed. For GitLab it compares commit SHAs. For Confluence it lists the pages in each space and compares their version numbers.

[click] Second, it writes only the documents that changed. A document whose bytes match what is stored is never rewritten, so the ingestion job should not need to re-embed it. We have not measured the job's cost per run.

[click] Third, it removes documents deleted at the source. Their files and metadata files leave S3, and unit tests prove that part. The vectors are designed to leave the index at the next ingestion job that completes, but no automated or live test has shown them disappear. *(Point to "untested".)* For a page withdrawn because it was sensitive, that gap matters.

[click] Fourth, IngestAll runs the ingestion job and, only when the export and the job are both complete, records the last complete sync for that source. That record is what the question path reads as freshness.

**If useful:**
- The record is written by IngestAll's commit step, which calls the exporter function's commit action; the commit and the lock release are one DynamoDB transaction.
- Per-source locks stop two exports, or an export and an indexing job, working on the same source at once. The short unlocked gap between the two workflows is the one on the ExportAll slide.

**Reference (not spoken):**
- DATA-02 (to assess, open): proposed withdrawal test in dev: index a test page, retrieve it, delete it, run IngestAll, confirm it is no longer retrieved, check session follow-ups. The runbook says a missing S3 object does not prove the vectors are gone.
- DOC-01 drift: a comment in s3-vectors-kb-construct.ts:210-211 says the DELETE policy removes removed documents on the next sync; ADR-0021:35 says it applies when a data source is deleted.
- Sources: ingestion/gitlab_export/adapter.py:1-30; ingestion/confluence_export/adapter.py:1-59; ingestion/common/engine.py:13-41, 433, 769-773; infra/constructs/s3-vectors-kb-construct.ts:210-212; infra/constructs/ingest-all-construct.ts:196-209 (CommitSource); ingestion/common/lock.py:145-184; docs/RUNBOOK.md:264-266, 287-288.

## 22. IngestAll Workflow

*04 · Document indexing*

IngestAll turns the changed documents into vectors, one source at a time: GitLab, then Confluence.

*(Top row.)* For each source, it starts the ingestion job. If the Knowledge Base is busy, it retries, then skips that source for this run. It then polls the job every 60 seconds until it ends.

*(Table.)* The outcome decides what happens, and the important word is "complete". The last-complete-sync marker advances only when the job completes with no failed documents, after an export that was itself complete. If the export was incomplete, the job still indexes what changed, but the old marker stays. A failed or stopped job, or one where any document failed, sends an alert email and releases the lock. And if the outcome cannot be read at all, IngestAll sends an email and keeps the lock until it expires, so that nothing touches that source while its state is unknown.

Two things here are not proven. The state machine's paths are tested in a simulator, not against a real failed Bedrock job. And we assume, without a test, that the previous vectors keep serving after a failed job; the code does not settle whether a failed job leaves the index partly updated.

The marker is what makes freshness visible, and a clock shows how it moves.

**If useful:**
The marker is recorded by IngestAll's commit step, which calls the exporter function's commit action; the commit and the lock release happen in one DynamoDB transaction conditional on lock ownership. A metric is published after the commit only, which feeds the freshness alarm.

**Reference (not spoken):**
- SYNC-04 (Medium, open): index state after a FAILED or STOPPED job is unknown. Proposed treatment: a forced-failure test in dev.
- Lock lifetime: 24 h 30 min from acquisition, longer than the 24 h workflow timeout.
- Full branches: appendix A3.
- Sources: infra/constructs/ingest-all-construct.ts:161-264 (CommitSource at 196-209); ingestion/common/lock.py:145-184; infra/constructs/sync-timing.ts:22, 32-35; tests/ingest-all-construct.test.ts:127, 139; docs/RUNBOOK.md:219-228.

## 23. Synchronisation Over Time

*04 · Document indexing*

*(Let the audience read the two rows first.)* This is one source on a clock, over about two days. Hour zero is a complete sync. The times along the bottom are scheduled starts; the ticks sit a little later, because the marker advances when a run's indexing completes, not when the run starts.

The top row is the normal case: every scheduled run completes, and the marker advances after each one.

The bottom row is the case a platform engineer should ask about. The 12:00 run ends with an unknown job outcome. IngestAll took its lock when indexing started, and the lock expires 24 hours and 30 minutes after it was taken, not after the failure. Until then, the next two scheduled runs find the lock held and skip the source without sending an email. The first run after expiry can index again, and the index is current only when that run records a complete sync.

So the schedule says twice a day, but freshness depends on runs completing. A held lock, a workflow that hits its 24-hour timeout, a busy Knowledge Base or an incomplete export each hold the marker back.

The design makes that visible in two ways. After 22 hours without a complete sync, a freshness alarm fires for that source. And 48 hours after the oldest captured snapshot, every answer warns that the documents may be out of date.

This is an illustrative scenario built from the configured timings, not a recorded incident.

**If useful:**
- An architecture test checks that the schedule tolerates one missed run before the alarm fires.
- A gap: if a single scope cannot be listed, answers do not show it as stale; only a "partial" flag and an alarm do.
- A silent skip is also why I propose an alarm or email on a skipped run, and freshness measured per source in the pilot.

**Reference (not spoken):**
- SYNC-01 (Medium, open): proposed treatment: alarm on a skipped run; measure freshness per source in the pilot.
- The one-hour gap between run start and lock acquisition in the drawing is illustrative.
- Sources: infra/constructs/sync-timing.ts:32-35, 43-65; infra/constructs/ingest-all-construct.ts:124-140, 169-173, 261-262; ingestion/common/protocol.py:128-140; contracts/query-settings.ts:167-169; src/implementations/dynamo/dynamo-freshness-check.ts:79-104; tests/architecture/sync-cadence; docs/RUNBOOK.md:209-212.

## 24. Synchronisation Failure Handling

*04 · Document indexing*

The principle for failure on the document side is that a failure should never empty the index, and only a fully successful run should claim freshness. The table separates the paths, and for each one, what is designed and what is demonstrated.

*(Row by row.)* The normal path: changed documents are written, the job completes with no failed documents, and the marker advances. Three kinds of evidence sit behind this row, and they are different. The ingestion job itself ran in development, on the 21 sample pages, loaded by hand. The marker advancing is shown only in the workflow simulator, because development has no configured source and so no sync workflow. And no sync from a real source has completed yet.

A partial export: if one scope cannot be listed, its documents stay and nothing is deleted. If a run stops part-way, what was written is indexed and the rest stays at its previous version. So the index can hold a mix of newer and older documents. That is by design: stale content is better than missing content. The marker does not advance.

A source failure: an expired token, a lost lock or corrupt state stops the source, releases the lock and raises an alarm.

A failed indexing job is the path whose outcome we do not know. The bucket already holds the new export, and the design assumes the previous vectors keep serving, but we have not run a real failed Bedrock job. So the slide says "not known".

An unknown outcome keeps the lock until it expires, as on the timeline.

*(Amber panels.)* The marker makes all of this visible: a freshness alarm after 22 hours, and a warning in every answer once the oldest snapshot is 48 hours old.

That is how documents enter the index and how it follows the sources. The other half of the architecture starts when an engineer asks a question.

**If useful:**
Alarms reach people only once an alert address is configured; today it is a placeholder (operations section).

**Reference (not spoken):**
- Evidence: normal path, ingestion job in dev (job GLYWCG5RXQ, 10 indexed, 0 failed; earlier BOTD9LSZ0L, 11 indexed); marker, simulator tests; partial export and source failure, unit and simulator tests; failed job, not tested live (SYNC-04).
- In dev every answer reports `updatedAt: null, stale: true`, because no source is configured (D-206).
- Sources: ingestion/common/engine.py:9-11, 30-58, 308-311; infra/constructs/ingest-all-construct.ts:161-229; docs/RUNBOOK.md:225-229, 264-266; docs/system/failure-modes.md:262, 303, 339, 357; ingestion/common/lock.py:99-103; contracts/query-settings.ts:169 (48 h); infra/constructs/sync-timing.ts:56-65 (22 h); src/implementations/dynamo/dynamo-freshness-check.ts:82-104; D-206; .claude/reports/dev-answers-2026-11-30/README.md. Detail: appendix A2 and A3.

## 25. Query Processing Architecture

*05 · Retrieval and answer generation*

The other half of the system runs for every question. Everything in section four happened in the background, on a schedule; from here on, an engineer is waiting for an answer.

*(Point to the highlighted top row.)* The question arrives from the Backstage backend plugin, through API Gateway, at one query Lambda function. That function is the orchestrator. Every step that follows is a call it makes, not a separate service, which keeps the whole question path in one place we can test and trace.

It keeps its state in DynamoDB: the content pause, the freshness marker, the spend stop, the daily count and the conversation session. It queries the S3 Vectors index directly, with a hybrid query; it does not go through the Knowledge Base at query time. And it writes an audit record to CloudWatch before it answers.

Count the model operations, because a single question makes more of them than the diagram's one arrow suggests. In the normal case there are four. Titan V2 embeds the question. Claude Haiku 4.5 writes the draft through the Converse API, with a guardrail attached. A second guardrail checks grounding through ApplyGuardrail. And a separate Converse call checks whether the draft is a real answer or only says it found nothing. A follow-up adds a fifth: a Converse call that rewrites the question before the search.

**If useful:** Two parts are not drawn. An exact-identifier lookup in DynamoDB fills a "related pages" list and never changes the answer. And a reranker is supported but switched off by default. The order of these calls matters, which is why the next slide is a sequence.

**Reference (not spoken):**
- The follow-up rewrite runs on the non-answer check model setting (`nonAnswerCheckModelArn`), falling back to `modelArn`. Both are EU inference profiles.
- Per-question counts by case: appendix A9. The daily question limit counts one unit per question, however many calls it makes.
- Likely question: "Why not the Knowledge Base Retrieve API at query time?" Bedrock Knowledge Bases offer no hybrid search type on an S3 Vectors store, so the Lambda calls `QueryVectors` itself (D-180, D-235).
- Sources: src/modules/router/router.ts:92-142; src/compose.ts:69-130; src/implementations/s3vectors/hybrid-retrieval.ts:31, 52-58; src/implementations/bedrock/converse-generation.ts:163-207; contracts/query-settings.ts:200.

## 26. Runtime Sequence of a Question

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

## 27. Follow-up Rewriting and Query Embedding

*05 · Retrieval and answer generation*

Our running question is a follow-up. The engineer first asked "What is the on-call escalation process?", then "Who owns the communications?". On its own, the second question is ambiguous: the communications of what?

So for a follow-up, and only for a follow-up, the system first rewrites the question into one that stands alone, with one model call at temperature zero. The rewritten text drives retrieval only; it never becomes part of the answer, and the guardrail and the answer prompt still see the engineer's own words. If the rewrite fails, the system simply searches with the original question.

Then the question is embedded with the same Titan model as the passages. That is what puts it in the same space as the documents: the star lands in the incident cluster on the map.

With the question in the same space, finding the nearest passages is a geometry problem.

**If useful:** The conversation keeps the last three turns for 24 hours after the last turn. The rewrite uses those earlier turns as context.

**Reference (not spoken):**
- The rewritten text is not logged, so the standalone question on the slide is illustrative.
- The rewrite call has no guardrail (SEC-03); it uses the same EU profile and eu-west-1 client as generation.
- Sources: src/implementations/bedrock/converse-generation.ts:66-69, 121-147; src/implementations/dynamo/dynamo-conversation-store.ts.

## 28. Semantic Retrieval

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

## 29. Filtering Withdrawn Documents

*05 · Retrieval and answer generation*

The sample corpus contains two incident runbooks. The current one, owned by SRE. And a legacy one, which says Platform Operations owned incident response and that you page the Operations Duty Manager by phone. Both are close in meaning to our question.

The legacy page is marked deprecated in its front matter, so its metadata carries deprecated equals true, and every search filters it out. In the recorded run, none of the retrieved passages came from it.

The amber line is the important part. The legacy page was edited more recently, after it was superseded, so preferring the newest page would pick the wrong one. The filter works only because someone marked the page. An outdated page that nobody marks remains eligible for retrieval, and the system has no other way to detect conflicting documents.

Matching by meaning handles different words for the same idea well. It is weaker when the question hinges on one exact string.

**If useful:**
- The flag comes from GitLab front matter or a Confluence label (slide 15). Marking a page takes effect only after the next sync and indexing complete.

**Reference (not spoken):**
- Likely question: "What happens when two current pages disagree?" Both can be retrieved and cited; nothing detects the conflict. It is listed under limitations as a gap.
- Sources: src/implementations/s3vectors/hybrid-retrieval.ts:57; sample-corpus/runbooks/incident-response-legacy.md; recorded run q-escalation-21 (no passage from the legacy page).

## 30. Limitations of Semantic Retrieval

*05 · Retrieval and answer generation*

Engineering documentation is full of exact identifiers: ticket keys like IDN-388, error codes, port numbers, script names. When someone asks about one, they want the page that contains exactly that string.

Search by meaning is not designed to guarantee exact matches. An embedding model can represent an identifier, but the identifier carries little meaning of its own, so its vector need not sit close to the page that mentions it.

We measured this. For "What does IDN-388 change?", semantic-only search returned the page that contains IDN-388 at position 10 of 12. It was retrieved, but well below less relevant passages.

That is a measured ranking from the comparison we ran before semantic-only search was removed. It tells us where the page landed, not why the model placed it there.

Keyword search is built for exact strings, and S3 Vectors can now run both kinds of search in one query.

**If useful:**
- Across all 8 identifier questions, semantic-only search ranked the expected page first for 4; hybrid did so for 5 (slide 32).

**Reference (not spoken):**
- Case ce2 in the evaluation set. One deterministic retrieval run, no answer generated.
- Sources: eval/evaluation_set.json:28 (case ce2); .claude/reports/retrieval-ab-2026-11-26.md; D-180.

## 31. Hybrid Retrieval

*05 · Retrieval and answer generation*

Hybrid retrieval runs both kinds of search in one query and fuses the results.

It produces two rankings. One ranks passages by meaning, as we have seen. The other uses BM25, a standard formula that ranks documents by the words they contain, weighting rare words more; a page that contains "IDN-388" ranks high for a question about IDN-388.

S3 Vectors combines the two with reciprocal rank fusion. *(Point to page B.)* Follow page B: it is only third by meaning, but first by keyword, because it contains the exact identifier. Each list gives a page one divided by a constant plus its rank, and the scores add up. So page B rises to second, while page A, high in both lists, stays first. These rankings are illustrative, not experiment output.

The fusion happens inside S3 Vectors. We set no weights; our code reads the fused score. That is a deliberate simplicity choice, and also a limit: we cannot tune the balance between the two halves.

Before we measured anything, I set the decision rule on the slide: adopt hybrid retrieval unless the automated judges rank it lower.

**If useful:** Twelve passages is a configured depth, not a tuned one, and the reranker is supported but switched off by default. While the keyword index is still being built after an ingestion, the query falls back to meaning only, and the audit record marks that as `hybridFallback`.

**Reference (not spoken):**
- Keyword search runs on the Knowledge Base's chunk text field with the default analyser; no re-embedding was needed (D-180).
- Likely question: "Why not tune the weights?" The S3 Vectors hybrid query exposes no weights; a reranker is the supported lever, and it is off until the company set can measure it.
- Sources: src/implementations/s3vectors/hybrid-retrieval.ts:1-8, 53-71, 125; D-180 (AWS hybrid search announcement and user guide cited there).

## 32. Hybrid Retrieval Evaluation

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

## 33. Retrieval Strategy: Single Pass

*05 · Retrieval and answer generation*

The next decision is whether to answer from the passages we have, or let the model reason about them and search again, possibly several times. That second approach is an agent loop.

We chose at most one retrieval pass per question. That does not mean every question runs the same steps: a follow-up adds a rewrite, a refusal can end the request early, and the checks run only on a draft. It means we never search a second time.

The reasons fall into two groups. Two are specific to Bedrock's managed agentic retrieval: it needs a Managed Knowledge Base, which is closed because we own the store, and its guardrails can only block a response, not mask personal data, which our design depends on. Those would not apply to a loop we built ourselves. The general reasons apply to any loop: cost per question becomes variable, because the number of steps depends on the question, and keeping one answer gate is harder when the model can search again. And we have no evidence yet that our users' questions need it.

The reopen condition is on the slide. If multi-part or multi-hop questions fail in the evaluation set, we write a new ADR, and whatever it proposes must keep the single answer gate, the question limit, masking and EU residency.

With one pass, the retrieved passages go straight into the prompt.

**If useful:** A single retrieval pass is not a single model call. A first question that is answered makes an embedding call, two Converse calls and one grounding check; a follow-up adds the rewrite.

**Reference (not spoken):**
- Likely question: "Isn't the payment question multi-hop?" It needs facts from several pages. One pass can retrieve several pages at once, as the escalation demo does. Whether it does so reliably on company documents is exactly what the evaluation set has to show; 2 multi-hop cases exist today.
- Sources: D-142 (docs/decision-log.md:1843-1847); D-148. Requests per question: appendix A9.

## 34. Context Augmentation and Prompt Construction

*05 · Retrieval and answer generation*

Augmentation is the least glamorous step and one of the most important. It is where retrieval meets the model.

The system instruction is short, and I have quoted it. It tells the model to use only the numbered passages, to cite the passage after each statement, and, if the passages do not answer the question, to say so and cite nothing.

The user message lists the retrieved passages, each with a number and its page title, then the question. Our escalation passage is passage 1. Those numbers are how a citation in the answer maps back to a page, and from there to a link.

Two consequences. First, the model is never retrained on our documentation. When a page changes, the next successful sync and indexing make the new content available, and answers can use it from then on.

Second, the instruction states an intent; it does not guarantee behaviour. A model can still go beyond the passages, which is why validation follows. *(Point to the amber note.)* And the passages enter the prompt as context without any screening. Whatever a page says, the model reads, which matters under security.

The prompt goes to one model, through one API, and both were decisions.

**If useful:**
- Passage numbers run from 1 to the number retrieved; a marker outside that range refuses the whole draft (slide 38).
- Generation runs at temperature 0.2 with at most 800 output tokens (slide 35).

**Reference (not spoken):**
- Likely question: "Why not mark retrieved text as untrusted in the prompt?" It is one of the injection options on slide 43; none is evaluated yet (SEC-02).
- Sources: src/implementations/bedrock/converse-generation.ts:59-63, 272-284.

## 35. Generation: Converse API and Claude Haiku 4.5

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

## 36. Safeguard Placement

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
- Settings: appendix A4.
- Sources: src/implementations/serving/lambda-handler.ts:114-132; src/implementations/s3vectors/hybrid-retrieval.ts:57; infra/constructs/query-guardrails.ts:17-28, 108-120; src/implementations/bedrock/converse-generation.ts:173, 279-283; D-118; D-125; docs/archive/live-proof-2026-11-26.md (masking check, 0.47).

## 37. Guardrail Selection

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

## 38. Answer Validation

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

## 39. Validation Outcomes: Answer or Refusal

*05 · Retrieval and answer generation*

Both outcomes come from recorded development tests on the sample corpus.

On the left is our running question, and the first generated answer in this review. It was returned with its source: the incident commander owns communications, the engineers own the fix, citing the Incident Response Runbook. The passage we followed through chunking, embedding and retrieval ends here, as the cited source. Because it was returned, it passed the citation and grounding checks.

On the right is the refusal exit. The question asks about the guest Wi-Fi password policy at an office site, which nothing in the sample corpus covers. The system still retrieved 12 passages, because search always returns the nearest ones, even when none is relevant. The model followed its instruction and wrote a draft that cited nothing. The citation check refused it, so grounding never ran, and the audit record logged the reason as no evidence.

These are single recorded runs. They show the mechanism working; they do not show that every answer will be right, or that every unsupported question will be refused.

The refusal is the clear case. The harder question is what a returned answer actually establishes.

**If useful:**
- The refusal still retrieved 12 passages; its audit record shows fused scores between about 0.015 and 0.033.
- A citation refusal costs the generation call but no grounding call (appendix A9).

**Reference (not spoken):**
- The response record for trace 9ff10618 does not show whether the non-answer check ran or was unavailable; its audit record was not kept. Say "returned", not "passed every check".
- Sources: .claude/reports/dev-answers-2026-11-30/q-comms-21.json (trace 9ff10618); q-lisbon.json and audit-lisbon.json (trace 9c68d541); src/modules/answering/answer-policy.ts:10, 59-61.

## 40. Dimensions of Answer Quality

*05 · Retrieval and answer generation*

It is tempting to read a returned answer as a correct answer. These are three different properties, and none contains the others.

Grounding asks whether the answer is supported by the evidence it retrieved. Correctness asks whether the information is accurate. Completeness asks whether it covers everything the question needs.

The runtime checks cover citations, grounding and whether the reply answers at all. None of them establishes correctness or completeness. For those you need a reference answer to compare against.

*(Let the audience compare the two lists before you name the difference.)* In a recorded development test, on the smaller set of 11 sample pages, we asked "What is the incident response process and who owns it?". The answer cited the right runbook and was returned. On the left is the order in the runbook; on the right, the order in the answer. Steps 2 and 3 were swapped, and it never named SRE as the owner. The passages supported each statement; the sequence and the coverage were wrong.

A wrong answer like this need not have one cause. Retrieval may have returned only part of the page, the model may have reordered the steps, and in this example the grounding check did not flag the wrong order or the missing owner. Several small failures can combine into one wrong answer.

So a source link lets an engineer check an answer; it does not check it for them. And this is exactly the risk for the payment question: an answer can cite the right pages, be grounded, and still miss a method.

That completes the answering pipeline. The next question is who can reach it, and what can go wrong.

**If useful:**
- The proposed treatment is register item EVAL-01: make correctness and completeness acceptance criteria, with thresholds from the company set. It is the fourth decision on slide 67.

**Reference (not spoken):**
- The answer text was not kept; the comparison is from the test record. Same caveat as slide 39 on the non-answer check.
- Sources: .claude/reports/dev-answers-2026-11-30/README.md (trace 79b28d9b, 11 sample pages).

## 41. Authentication and Trust Boundaries

*06 · Security and platform operations*

Everything so far assumed the right people are asking. This slide is about who can actually reach the API, and it is the largest open risk in the design.

The API has two modes. In the default, "none", there is no authentication at all. I kept that default, for production too, on the reasoning that the corpus holds only content approved for every employee. The other mode, "secret-header", is built: the API accepts only requests that carry a shared secret held by the Backstage backend plugin, and a follow-up session is bound to the signed-in user. That mode has not been validated in a deployed account.

The subtitle is the point I want you to take away. Approved for every employee is not the same as approved for anyone who has the URL. In mode none, anyone who finds the endpoint can read answers from the whole corpus, continue someone else's conversation if they hold its session id, and spend the shared daily question limit so that employees cannot. Even the protected mode proves possession of one shared secret, not the identity of a person.

So I am asking for a decision here. I propose that verified employee-only access, or an approved service-to-service route, is in place before any company page is indexed, at every stage of the pilot, not only before users arrive. My recorded acceptance of mode none is a project decision. It is not an organisational security approval, and I am asking company security to review it.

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
- Pilot stage 1 on slide 64 now requires the access boundary before any company page is indexed.
- Likely question: "Why not just turn on secret-header?" It is implemented and unit tested, but never validated deployed, and it still proves possession of a secret, not a person. The access decision belongs with company security.
- Likely question: "Is there an IP allow list or WAF?" No IP allow list exists (AGENTS.md rule 8). API Gateway throttles at 3 requests a second.
- Sources: infra/api-protection.ts:5-7, 23-33; contracts/query-settings.ts:203-204; deployment/production.json (no apiProtection key); ADR-0019:3-11, 28; ADR-0020:11-47; D-174 (docs/decision-log.md:2143); D-198; src/modules/serving/session-binding.ts:3-9, 28-31.

## 42. Risk Review of the Data Flow

*06 · Security and platform operations*

Access is one boundary. The same question applies to the whole data flow: from the sources, through the index, to the answer and the audit record. No formal threat model exists for this system. For this review I ran a lightweight pass using STRIDE: spoofing, tampering, repudiation, information disclosure, denial of service and elevation of privilege. The letter after each risk is its category, and the last column is the treatment I propose. These are proposed priorities, not formally assessed severities.

Four risks, marked in amber, need treatment before company documents are used, at different stages of the pilot. Access, with session binding, and recorded approvals come before any company page is indexed; a tested withdrawal and the injection safeguards come before authorised reviewers read answers.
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
- Register: SEC-01 (access), SEC-04 (approval per scope; none recorded yet), SEC-02 (injection), SEC-05 (no formal threat model; proposed proportionate review before pilot stage 2), DATA-02 (withdrawal not demonstrated), DATA-03 (audit requirement), SEC-06 (cdk-nag and Access Analyzer not used).
- Live masking: the one live masking check was refused by grounding (score 0.47), so masking in an answer is configured, not demonstrated (slide 54).
- Likely question: "Is this a threat model?" No. It is a lightweight STRIDE pass over the data flow; a review proportionate to company exposure is proposed under SEC-05.
- Sources: ADR-0019:28; ADR-0020:11-36; src/modules/serving/session-binding.ts:7, 29-31; docs/system/failure-modes.md S1-S11 (S4 at :575, 586; S8; S10); ADR-0010:7-32; infra/constructs/query-api-construct.ts:35-36, 140-205; tests/architecture/query-api-iam; docs/owner-checklist.md:27; src/modules/serving/handler.ts:245-276.

## 43. Prompt Injection Through Indexed Documents

*06 · Security and platform operations*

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

## 44. Audit Records and Personal Data

*06 · Security and platform operations*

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

## 45. Deployment Model and Environments

*06 · Security and platform operations*

All of this runs in AWS accounts, so here is where it is deployed and what guards it.

Everything is defined in AWS CDK, in TypeScript, in eu-west-1. The diagram shows the boundaries. On the left, the company sources, reached over their APIs with read-only tokens. In the middle, two environments, each a separate AWS account. On the right, the two things outside our accounts: the Backstage host, which is not yet installed, and Bedrock inference, which uses EU profiles while everything we store stays in eu-west-1.

Development is deployed, from a laptop, by a script, with the sample pages. Production is designed to deploy only from a CI pipeline after a reviewed diff, with a settings file that is validated before deploy. That settings file still holds placeholders, the pipeline has never run, and production has never been deployed. So the first company deployment is itself an infrastructure validation, and I treat it as the first pilot stage, not as a release.

The design is guarded by tests rather than convention. Eighteen architecture tests check, among other things, that every stack is in eu-west-1, that the query role has only its intended grants, that every alarm exists and that the sync workflows take the right paths. I want to separate two kinds of evidence. Those tests run locally, against the synthesised templates. The checks against a deployed system have only ever run in development.

**If useful:** there are three stacks. The ingestion stack holds the corpus bucket, the Knowledge Base and its S3 Vectors index, the exporters, both workflows and the alert topic. The retrieval stack holds the API and query Lambda, the guardrails, the DynamoDB tables, the audit log, the alarms, the budgets and the feedback notifier. A third, optional stack hosts the documentation site. Two review tools are not in use: cdk-nag and IAM Access Analyzer.

**Reference (not spoken):**
- Register: OPS-02 (H: production never deployed, CI never run, placeholders), SEC-06 (cdk-nag and Access Analyzer), DX-01 (no Backstage host).
- Placeholders in deployment/production.json include the account number, the model and the alert email.
- Likely question: "Who can deploy production?" Only the CI pipeline behind a reviewed diff, by design; it has never run.
- Sources: docs/system/system-map.md:38, 48, 119-121; deployment/production.json; .gitlab-ci.yml:1-5; infra/deployment-config.ts; infra/config.ts:80-92; tests/architecture/ (18 files); docs/owner-checklist.md:27.

## 46. Failure Scenarios on the Question Path

*06 · Security and platform operations*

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

## 47. Observability and Operational Controls

*06 · Security and platform operations*

Those failures only matter if someone hears about them. Monitoring follows the two pipelines and the controls around them: synchronisation, answering, audit delivery and cost. There are 31 alarms in total, and every answer carries a trace id that links it to its audit record and its X-Ray trace.

Operators have two switches. The content pause returns 503 to every question, for example while a wrong page is being corrected. The spend stop returns 429 to every question until someone resets it.

The amber line is the gap that matters. The alert email address is still a placeholder, so today alarms would fire and notify no one. The production configuration check refuses to deploy with the placeholder, so this cannot slip into production silently, but someone has to own that inbox and we need to see a test notification arrive.

**If useful:** synchronisation alarms cover exporter errors, failed or timed-out runs, documents that fail to index and sources without a complete sync for 22 hours. Answering alarms cover errors, latency, Bedrock throttling and the refusal rate. A skipped run because a lock is held is logged but sends no email (SYNC-01).

**Reference (not spoken):**
- Register: OPS-01 (H: alert email placeholder; closure is a recorded test notification), SYNC-01 (skip alarm proposed).
- Alarm list and thresholds: appendix A10.
- Sources: docs/RUNBOOK.md:57-81, 179-186, 411-450; deployment/production.json:19; infra/deployment-config.ts:260-261. Alarm list: appendix A10.

## 48. Cost Management and Usage Controls

*06 · Security and platform operations*

The spend stop is the last of the cost controls, and the two controls work on very different timescales.

The daily question limit acts immediately. Once it is reached, further questions get HTTP 429 until midnight UTC. Development allows 40 a day; the proposed production limit is 125. The monthly budget is the backstop: when actual spend reaches 100 % of it, it sets the spend stop. But billing data arrives hours late, so the budget reacts hours after the spend.

Both controls stop questions. Neither stops scheduled ingestion, storage or the rest of the infrastructure, which keep running and keep costing.

On actual cost, measured development spend over one month was 1.17 US dollars, on a sample corpus with a few questions a day. That is not a production cost and I would not extrapolate from it. Storage and ingestion depend on the size and change rate of the real corpus, which we have not measured, so production cost modelling is outstanding. The pilot is where we get those numbers.

**If useful:** there are also email alerts on a daily budget and on cost anomalies. Earlier production estimates described an answer path that has since been removed, so they are no longer used. Requests per question, by type, are in appendix A9.

**Reference (not spoken):**
- Register: OPS-04 (M: production cost model outstanding; question limit does not stop ingestion or storage). alternatives-and-cost.md still has 9 `[VERIFY]` inputs.
- Figures: dev 40 questions a day, budget 84 USD; proposed production 125 a day, 263 USD.
- Sources: contracts/query-settings.ts:141; infra/config.ts:41-43; deployment/production.json; infra/constructs/cost-control-construct.ts:1-6, 168-240; docs/RUNBOOK.md:429; docs/system/alternatives-and-cost.md:198 and the Converse cost section; .claude/reports/dev-answers-2026-11-30/cost-explorer-nov.json. Appendix A6, A9.

## 49. Assembled AWS Architecture

*06 · Security and platform operations*

This is the map we started with, and now every part of it has been explained. Nothing on it is new.

The question path, on top: API Gateway and the query Lambda, which keeps its state in DynamoDB. For a first question it makes three model calls to the Bedrock runtime: one to embed the question, one Converse call for the answer with the guardrail attached, and one Converse call for the non-answer check. A follow-up adds a fourth, the rewrite. Beside those, it runs one S3 Vectors query, one ApplyGuardrail grounding check and one audit write.

Document preparation, below: the Scheduler starts ExportAll, the exporters read the sources with tokens from Secrets Manager and write the S3 bucket, and IngestAll has the Knowledge Base index it into S3 Vectors.

The index is the main data connection between the two pipelines: document preparation writes it, and the question path reads it. DynamoDB is shared too, but each pipeline keeps its own records there. The same diagram now carries the trust boundaries, the failure responses and the controls from this section.

Before the evidence, the decisions behind this architecture, in one place.

**If useful:** the diagram's arrow from the Lambda to the Bedrock runtime is labelled with two to three Converse calls for that reason. A reranker is supported but switched off, so it is not drawn.

**Reference (not spoken):**
- Calls per question by case: appendix A9.
- Sources: docs/system/system-map.md; infra/ingestion-stack.ts; infra/retrieval-stack.ts; src/compose.ts:94-96, 129-130; src/modules/answering/answer-policy.ts:53-90.

## 50. Decision Summary: Document Preparation

*06 · Security and platform operations*

We have seen each decision at the point where it applies. Here they are together, with what each one rests on, starting with document preparation.

The labels matter more than the choices. "Measured" means we ran a comparison of alternatives. "Constraint" means the platform left one workable option. "Owner decision" means a recorded decision with its rationale. "Observed failure" means an option failed in use, which is evidence, but not a comparison. "Guidance" and "default" mean we followed AWS guidance or a sensible default without comparing alternatives.

On this side, nothing was measured. Source integration follows a constraint: no managed connector covers both sources for an index we own. The source format follows an observed failure: our own Markdown converter lost Confluence macros, so we now store Confluence's rendered HTML. Corpus control and the vector store are my decisions, recorded in ADR-0010 and ADR-0017. Chunking follows AWS guidance, and the embedding model is the default that runs in eu-west-1.

No quantitative comparison was run on this side. Each of these choices has a proposed test in the evaluation section.

**If useful:** the converter failure is a functional observation: macros rendered to nothing. We did not score the HTML path against alternatives such as `atlas_doc_format` or `view`.

**Reference (not spoken):**
- Register: EVAL-03 (most choices rest on guidance, defaults, availability or judgement; only 2 have a quantitative comparison). Decision inventory, section 3 of the register.
- Likely question: "Why semantic chunking at 512?" AWS guidance (ADR-0021, D-128); not benchmarked; a change replaces the data source.
- Sources: docs/adr/0010, 0017, 0021; docs/decision-log.md D-126, D-149, D-211; docs/archive/adr/0015:38 (Titan V2 as the default).

## 51. Decision Summary: Question Answering

*06 · Security and platform operations*

The question path has more evidence behind it, but still not much.

Two decisions were measured, both on development data. Hybrid retrieval was compared with semantic-only search on 25 sample cases from invented pages. And denied topics were removed after a trial in which they blocked 4 of 18 legitimate questions; that trial measured false blocks, not what the topics would have prevented.

The single retrieval pass is my decision, recorded with its reasons and an explicit condition to reopen it. The Converse API follows from a constraint: the managed retrieve-and-generate call cannot use hybrid search on S3 Vectors. The model, Claude Haiku 4.5, was chosen for availability in the EU, not by comparison.

Two items are open. The grounding threshold of 0.7 is provisional and uncalibrated. And the API protection mode: I kept mode none as the default, and as we saw, I am asking for that to be reviewed before company data.

That is the design and the basis for each part of it. Whether it actually produces useful answers is a separate question.

**If useful:** both measurements are small and on invented pages; they guide defaults, they do not prove production quality. The validation chain itself is configured, not calibrated.

**Reference (not spoken):**
- Register: AI-01 (hybrid kept despite faithfulness 0.983), EVAL-04 (hit rate at 12 on 25 cases, not recall), SEC-01 (API mode).
- Sources: docs/decision-log.md D-45, D-142, D-148, D-155, D-180, D-203; ADR-0008; ADR-0019; ADR-0020.

## 52. Evaluation Approach

*07 · Evaluation and demonstration*

We have a complete design. The obvious next question is whether it works, and that is really two questions.

The first is whether the software behaves as designed: the security controls, the failure paths, the layering. That is the panel at the bottom right. Local automated and architecture tests answer it, together with live checks against the deployed development system. All of that can pass, and the system can still give answers that are not useful. Passing software tests tells you nothing about whether an engineer gets the right list of payment methods.

The second question, whether the answers are useful, I evaluate as a chain. *(Point along the six boxes.)* Source coverage: is the page in an approved scope at all? Indexing: was it indexed successfully? Retrieval: did the right passage reach the model? Generation: is the answer correct and complete? Citation support: does each cited page support the claim attached to it? And refusal: does the system refuse when it should, and only then?

A wrong answer can come from any one of these stages, or from several interacting. A passage that arrives cut in half by chunking, ranked eleventh, and then summarised loosely by the model is three partial failures, not one. So the point of the chain is diagnosis: find where the answer went wrong before deciding what to change.

The labels show how much of this is measured today, and most of it is not. *(Let the audience read the status labels.)* Indexing is shown on the 21 sample pages. Retrieval was measured once, in the comparison you saw, with no routine scorer. Correctness has an automated judge whose score is reported and never fails a case. Citation support is measured only as "was the expected page cited". Refusal has three cases.

The amber box is the limitation I care most about. If the right passage never reached the model, a better model will not help; if it arrived and was ignored, better retrieval will not help. Today a failed case cannot tell me which happened.

**If useful:**
- The audit record already keeps the retrieved pages with their scores, and the evaluation runner can read audit records. A retrieval scorer is therefore a small step: the data is captured, it is just not scored.
- This chain is a diagnostic framework I propose for the pilot. Not all of its stages are automated.

**Reference (not spoken):**
- Register: EVAL-02 (no retrieval metric, cannot separate retrieval from generation misses), EVAL-03 (most choices rest on guidance or judgement).
- Software evidence is in slide 54: 1,758 tests passed in a local run; 57 of 63 live checks in an earlier run against deployed development.
- Likely question: "Why not just use an end-to-end score?" An end-to-end score tells you that something failed, not what to change. The chain is cheap to add because each stage has an observable output (approval list, ingestion job report, audit retrieved pages, judge scores, citations, refusal flag).
- Likely question: "Is source coverage measurable?" Only against an agreed list of approved scopes, which does not exist yet (SEC-04).
Sources: eval/AGENTS.md:8-19; eval/scoring.py:44-128; eval/evaluation_set.json; eval/live-runner.mjs:4, 175; tests/architecture/; docs/archive/live-proof-2026-11-26.md:11.

## 53. Evaluation Method and Pass Marks

*07 · Evaluation and demonstration*

To diagnose anything, you need cases. On the left is one real case from the evaluation set: the IDN-388 question from the retrieval section. A case names a question, the page the answer should cite, and a phrase the answer should contain; a refusal case says instead that the system should refuse.

The small table underneath is the part I want you to look at. *(Point to the two rows.)* What actually decides a pass is narrow. The answer must cite the expected page, or, for a refusal case, the system must refuse. When the automated judges run, a faithfulness score of 0.75 or below also fails the case. Everything else is report-only. The expected phrase is not checked by itself; it is the reference the judge uses for its correctness score, and that correctness score is reported, not enforced.

So the correctness numbers you saw on the hybrid comparison are reported judge scores. They are not an acceptance criterion, and today nothing in the harness makes correctness or completeness decide a pass. That is a design choice I am bringing to this review as a decision, because it means a grounded, cited, but incomplete answer can pass.

On the right is the acceptance rule. Twenty-eight cases in four categories, each with a pass mark: the share of its cases that must pass. Multi-hop means the answer needs facts from more than one page. The retrieval comparison used the 25 cases that expect a source page.

These pass marks are placeholders. They block no release, although the evaluation command does exit with a failure code when a category misses its mark. Real marks come from the company evaluation set, not from invented pages.

**If useful:**
- Judge scores are another model's opinion. They are useful for spotting change between runs; they are not human-approved answers.
- The company evaluation set lives in the company's copy of the repository, written from real documents, with a target of roughly 100 to 150 cases.

**Reference (not spoken):**
- Pass logic: expectSource cited, or shouldRefuse refused; with judges, faithfulness > 0.75 (eval/scoring.py:24, 67-68, 86-91). Runner exits 1 when a category misses its mark (eval/live-runner.mjs:176-184). Pass marks: factual 0.8, exact identifier 0.9, refusal 1.0, multi-hop 0.6 (eval/pass_marks.json).
- Register: EVAL-01 (decision needed; proposal in the register section 4 makes correctness, completeness, citation support, faithfulness and appropriate refusal acceptance criteria, with thresholds set from the company set).
- Likely question: "Why ship report-only correctness at all?" On invented pages, thresholds would be invented too (D-213, D-226). The proposal is to set them from the company set.
Sources: eval/evaluation_set.json:28; eval/pass_marks.json; eval/scoring.py:24, 67-68, 86-91; eval/live-runner.mjs:176-184; eval/AGENTS.md:13-15; D-213; D-226.

## 54. Development Results

*07 · Evaluation and demonstration*

This is what has actually been demonstrated, and the subtitle sets its boundary: invented sample pages, in the development account. Answer quality on company documents is unmeasured.

There are two kinds of software evidence here, from two different runs. The automated tests are a local run I did for this review: 1,758 passed across the four suites, 2 skipped, none failed. That runs on a laptop, against code, not against AWS. The live checks are an earlier run against the deployed development system: 57 of 63 passed.

*(Point to the lower list.)* The six that did not pass each have a disposition. One was a real defect, citations without usable links, and it is fixed. Two were setup problems in the test tooling. One was a documentation error: the docs claimed an alarm for oversized metadata files that does not exist; the docs are corrected and the silent skip stays a known limit. One is operational: restoring a page by deleting an S3 object version is not re-indexed, which needs a runbook step. And one is open: the masking test was refused by the grounding check with a score of 0.47, so masking of sensitive data in a live answer is configured but not yet shown.

On indexing, all 21 sample pages are indexed. They were loaded into the bucket by the deployment and by hand, and indexed by an ingestion job started by hand. The development account has no source configured, so no scheduled sync from GitLab or Confluence has run there. Simulated workflow tests, indexing the sample corpus, and a real synchronisation are three different things, and only the first two have happened.

Retrieval quality has the ranking comparison. Answer quality is the gap: judges on invented pages, and one agreed company reference answer, for the payment question.

**If useful:**
- The ExportAll and IngestAll paths are tested in the Step Functions simulator and by unit tests; none has run against a real source.
- Every development answer reports the index as stale, because there is no configured source whose sync could be recorded.

**Reference (not spoken):**
- Local green checkpoint for this review: vitest 1,186 passed, 2 skipped; ingestion 312; eval 77; frontend 183; total 1,758.
- Live checks: docs/archive/live-proof-2026-11-26.md:11, 141-150. Open item: masking refused by grounding (0.47).
- Sample loading: D-206 (dev deploys with no source; Step 13 of the laptop guide starts one KB ingestion job by hand); job BOTD9LSZ0L (11 GitLab pages), job GLYWCG5RXQ (10 Confluence pages), 0 failed.
- Register: OPS-02 (production never deployed), DATA-02 and SYNC-04 (untested index behaviour).
Sources: green checkpoint run for this review (vitest 1,186 passed and 2 skipped; ingestion 312; eval 77; frontend 183); docs/archive/live-proof-2026-11-26.md:11, 141-150; .claude/reports/deck-review-codex-2026-11-28.md:12; .claude/reports/dev-answers-2026-11-30/README.md; sample-confluence/README.md:6-7, 30-42; D-206.

## 55. Evaluation Priorities

*07 · Evaluation and demonstration*

So what would close the gap? This is the order I would run the evaluation work in, ordered by the risk or the decision each item informs. None of it has run yet, and the order should move with the pilot's real risks.

First, a company reference set, with answers approved by content owners. Without it I cannot say the system solves the problem we started with, and I cannot set real pass marks. Second, synchronisation from the real sources, including deletion, which is where we prove that a deleted page actually leaves the index. Third, separating retrieval misses from generation misses, so we fix the right component. Fourth, adversarial prompt-injection cases, the known security gap. Fifth, a sweep of the grounding threshold, to see how many correct answers each setting refuses and how many unsupported ones it lets through. Then the tuning work: retrieval depth and the reranker, chunking and embedding comparisons, and the generation model.

*(Point to the last column.)* The last column matters for planning. Very little of this runs on today's harness unchanged. The reference set and the injection cases need new cases, and the injection cases need planted test pages. Separating misses needs a scorer, though its data is already in the audit records. The threshold, the retrieval settings and the model are deployment settings, so each value is a deploy. Chunking and embedding comparisons need a new data source or index for each option. And real-source sync is a pilot test, not an evaluation run.

One more limit: the runner has no repeat option, and results so far come from one or two runs. The hybrid answer comparison ran twice per case; the retrieval comparison ran once. Model answers vary between runs, so stability needs repeated runs.

**If useful:**
- Chunking changes replace the data source and re-index; the data source name suffix must change too, or the replacement collides with the old name.
- A grounding sweep could also be approximated offline if per-answer grounding scores were recorded; today the threshold lives in the guardrail version, cut per threshold.

**Reference (not spoken):**
- Grounding threshold: CDK context groundingThreshold, a new guardrail version per change (infra/constructs/query-guardrails.ts:58-96). Retrieval depth: numberOfResults in deployment config; reranker: rerankerModelArn context. Model: modelArn context.
- Repeat runs: none in eval/live-runner.mjs; D-180 records "2 runs each" for the live answer comparison; the retrieval comparison (scripts/retrieval-ab.ts) was one deterministic run.
- Register: EVAL-01 to EVAL-04, SEC-02, DATA-02, AI-01; outstanding work in the register section 6.
Sources: .claude/reports/retrieval-ab-2026-11-26.md; D-180; ADR-0021 and D-128 (no measurement); docs/archive/adr/0015:38; D-45; ADR-0008 (provisional threshold); docs/system/failure-modes.md:575; docs/RUNBOOK.md:264-266, 287-288; eval/live-runner.mjs:78-94; infra/constructs/query-guardrails.ts:58-96.

## 56. Live Demonstration

*07 · Evaluation and demonstration*

With all of that in mind, here is the system answering live. The intended experience is the Backstage widget you saw at the start. Backstage is not deployed yet, so what you see now is the development API itself, called from Bruno, an API client, on the invented sample pages.

Three questions. The first asks about the on-call escalation process; watch the citations. The second is the follow-up, "Who owns the communications?", the question we followed through the pipeline. The third asks about guest Wi-Fi at the Lisbon office, which nothing in the corpus covers; watch it refuse.

*(Cmd+Tab to Bruno.)*

*(Send "Query - grounded question".)* Point to the citations array and the page titles in it: the answer draws on several pages from both sources. The index field says stale: true. That is expected: development has no configured source, so no sync is ever recorded there.

*(Send "Query - identifier", which now carries the follow-up.)* This request sends the session id from the first answer, so the system treats it as a follow-up and rewrites it before searching. Point to the single citation: the Incident Response Runbook.

*(Send "Query - out of corpus".)* Point to refused: true and the empty citations list. The fixed sentence comes back instead of a guess.

*(Cmd+Tab back to the browser.)* If all three worked, press g, type 59 and Enter, which skips the two recorded slides. If anything failed, press the right arrow: the next two slides are the same three questions, recorded.

**If useful:**
- Answers vary between runs. The escalation path itself must match the recording; the wording and the extra service lines can differ.
- Each question spends one of the 40 daily questions in development.

**Reference (not spoken):**
- Before the talk, in the local Bruno app (do not commit): set the body text of "Query - grounded question" to "What is the on-call escalation process?"; of "Query - identifier" to "Who owns the communications?" (it sends the captured sessionId as x-rag-session-id, so it is the follow-up and must run second); of "Query - out of corpus" to "What is the office Wi-Fi password policy for guests at the Lisbon site?". Set baseUrl to the QueryApiEndpoint output, with the trailing slash. Large response font.
- The collection's assertions were written for the original texts; a failed assertion on changed text does not mean the answer failed. Read the response body.
- Checklist (README, "The live demo"): dev deployed, 21 sample pages indexed, daily limit not spent, spend stop off, one rehearsal run.
- Presenter mode: g opens "go to slide"; the down arrow skips any remaining click steps and then moves to the next slide; slides 56 to 58 have no click steps, so three presses from slide 56 reach 59.
Sources: presentation/slidev/README.md, "The live demo"; bruno/README.md (requests 1, 2, 3 and the session header); bruno/rag-system/Query - identifier.bru.

## 57. Recorded Demonstration: Cited Answer

*07 · Evaluation and demonstration*

This is the recorded fallback for the first question, from a development test. The answer draws on three pages from both sources: the Payments on-call rota and the payment vendor contacts in Confluence, and the Incident Response Runbook in GitLab. Each statement traces to one of them. The names and numbers come from the invented sample corpus.

The thing to notice is that it combined several documents into one structured answer, which is the behaviour the payment question needs, on a smaller scale.

*(If the live demonstration worked, you should not be on this slide: press g, 59, Enter.)*

**If useful:**
- The general escalation path was checked line by line against the runbook; the Payments lines against the sample Confluence pages (20 minutes, the named manager; the vendor's 30 minutes and the vault entry).
- 3.2 seconds end to end in development.

**Reference (not spoken):**
- Trace ee667d28, 3 citations, 21-page corpus. The vault path is shortened on the slide.
Sources: .claude/reports/dev-answers-2026-11-30/q-escalation-21.json (trace ee667d28); .claude/reports/dev-answers-2026-11-30/README.md.

## 58. Recorded Demonstration: Follow-up and Refusal

*07 · Evaluation and demonstration*

On the left, the follow-up. The system rewrote "Who owns the communications?" using the earlier question, retrieved the escalation passage with hybrid search, and answered with one source: the incident commander owns communications, the engineers own the fix. The page says "comms", the question says "communications"; this recording used hybrid search, so it shows the combined search finding the passage, not semantic search on its own.

On the right, the refusal: nothing supports an answer, so the fixed sentence comes back with no sources.

Together these are the three behaviours the design promises: an answer drawn from several cited documents, a follow-up understood in context, and a refusal when the corpus had no answer. What they cannot show is quality on company documents. That is the subject of the last section.

*(Press the right arrow to slide 59.)*

**If useful:**
- Both were single recorded runs: 2.6 seconds for the follow-up, 1.8 seconds for the refusal.

**Reference (not spoken):**
- Follow-up trace 9ff10618; refusal trace 9c68d541, audit step no-evidence, 12 passages retrieved and none cited.
Sources: .claude/reports/dev-answers-2026-11-30/q-comms-21.json (trace 9ff10618); q-lisbon.json and audit-lisbon.json (trace 9c68d541).

## 59. Engineering Knowledge Beyond Backstage

*08 · Evolution, limitations and pilot*

The last section is about where this goes, what limits it today, and what I am asking for. The first direction follows from the application boundary we drew early on: the knowledge-query API is not tied to Backstage.

Engineers increasingly work inside AI coding tools. MCP, the Model Context Protocol, is an open protocol that lets an AI agent call tools. A gateway can expose our API as one tool, ask_the_docs, so a coding tool such as Claude Code asks the same question an engineer would ask in Backstage, through the same POST /query.

Because it is the same API, the server-side path comes with it: hybrid retrieval, the answer validation, the configured masking, the shared daily limit and the audit record. Masking is configured, not yet shown in a live answer. What does not come with it is everything Backstage adds on the client side: the signed-in user, the per-user limits and the session identity. A coding-tool client needs its own authentication, authorisation, limits and governance before company use.

*(Point to the three status panels.)* What is proven is small. In development I deployed a test gateway on Amazon Bedrock AgentCore, with no sign-in, and Claude Code connected and got a cited answer. That is one client, once. Cursor and Kiro are untested. The test gateway is not deployed now, and a production build refuses it. The direction I have decided is to move to the company's own gateway when it exists and remove ours.

Exposing an API to agents raises a design question of its own: what exactly should the tool return?

**If useful:**
- The test gateway had no sign-in and the API underneath ran in the unauthenticated default, so the MCP path had no client identity at all.
- Each MCP answer counts against the same daily question limit as Backstage questions.

**Reference (not spoken):**
- Register: DX-02 (Backstage-side controls do not transfer; gateway without sign-in; one client tested), DATA-04 (client-side residency).
- Whether a gateway-hosted MCP server counts as "our own" under company policy (D-152) is an open question for me as owner (register section 7, item 7).
Sources: D-152; D-162; D-207 (docs/decision-log.md:2375-2382); infra/constructs/mcp-gateway-construct.ts; docs/connect-ai-coding-tool.md:22-36; .scratch/mcp-gateway/issues/03-hand-over-to-company-gateway.md:17.

## 60. MCP Integration Boundaries

*08 · Evolution, limitations and pilot*

The design question is which boundary to expose.

The option we built returns a validated answer. The agent gets the server-side path: retrieval, the citation and grounding checks, the configured masking, the limit and the audit record. None of these is a guarantee: masking, for example, is configured but not yet shown live. The cost is that the agent receives prose and then writes again itself, so there are two generation steps, and the second one is outside our checks.

The alternative returns the retrieved passages and lets the agent reason over the evidence. Coding agents would like that, but it skips the grounding check, so it would need its own controls. The MCP specification for this project considered a raw search tool and rejected it for that reason.

*(Point to the four amber items.)* Before company use, four things need answers. Agent identity: which clients are approved, and how limits and audit apply per client. Residency: our model calls stay in the EU, but once an answer reaches a coding tool, it may be processed outside that boundary, depending on the client, its model provider and its configuration. Injection: documentation returned to an agent that can change code is a new form of the injection risk from the security section. And testing: MCP Inspector and a test per client, which I propose and have not run.

**If useful:**
- Giving an agent the index itself was never evaluated, and I do not propose it: it would bypass the deprecated filter, the answer policy, the limits and the audit.
- An EU deployment does not by itself make the whole client path EU-only.

**Reference (not spoken):**
- Register: DX-02, DATA-04 (proposed treatment: approved-client list with residency terms before company use).
- Likely question: "Why not both tools?" A passages tool needs its own grounding, limits and audit design; none exists, and the spec rejected it.
Sources: D-162 (docs/decision-log.md:2029-2031); D-152 (1940-1946); .scratch/mcp-gateway/spec.md:58; docs/connect-ai-coding-tool.md; MCP specification, modelcontextprotocol.io (authorisation guidance).

## 61. Architectural Evolution

*08 · Evolution, limitations and pilot*

MCP is one direction. Four others are on record, and none is a promise: each reuses the existing pipelines, and each depends on evidence or a decision first.

The company MCP gateway is the one we just covered. Feedback is built: a thumbs-down goes to a feedback endpoint, and a notifier batches comments into an email. The notifier is deployed in development, but the email delivery is not proven, and nobody owns reviewing the feedback yet.

Further sources need more care than the table suggests. A new source is one more adapter on the shared engine, and the engine already handles planning, the hash check, removals, checkpoints, locks and retries. But each source brings its own API, authentication, rate limits, change detection, document format and approvals. The engine makes a new source smaller; it does not make it free.

Attachments, PDF, Word and Excel files on a page, need a path for binary files; images stay out by my earlier decision. The evaluation set should show that missing attachments hurt answers before we build it.

And question handling: splitting compound questions into parts, still inside a single retrieval pass. The agent loop stays closed until the evaluation set shows multi-hop questions failing.

**If useful:**
- Feedback emails hold the trace id, category and comment, never the IP address or the question; at most 25 a day. Flow in appendix A8.

**Reference (not spoken):**
- Register: feedback row in the decision inventory (email delivery unproven); register section 7, item 5 (one email per thumbs-down, needs a live test).
- Likely question: "How long would a third source take?" Not estimated. The GitLab and Confluence adapters show the variety: SHA-based versus version-based change detection, Markdown versus rendered HTML, 80 versus 300 calls a minute.
Sources: D-162; D-207; D-210; D-142 (reopen condition, docs/decision-log.md:1843); D-50; docs/system/system-map.md:59-62, 199-200; infra/retrieval-stack.ts:149; ingestion/common/engine.py.

## 62. Current Limitations

*08 · Evolution, limitations and pilot*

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
- Register: SEC-01, SEC-02, SEC-04, EVAL-01, OPS-01, OPS-02, OPS-04, DX-01 (high or decision); SYNC-01, SYNC-02 (handoff gap, a potential scenario, not a confirmed fault), SYNC-04, DATA-02.
Sources: docs/system/non-functional-requirements.md:261-270; docs/system/failure-modes.md S1-S11; docs/system/functional-requirements.md section 9; .claude/reports/architecture-review-2026-12-01.md.

## 63. Pilot Dependencies

*08 · Evolution, limitations and pilot*

Each of these needs comes from a different owner, which is why I list them by who provides them.

The platform team can provide a company AWS account, so the pilot runs in the company's account, and service accounts for GitLab and Confluence, so the system can synchronise from the real sources.

Content owners approve which projects and spaces may be indexed; without that there is nothing to synchronise. They also write approved reference answers to real questions, which is the only way to measure answer quality.

The Backstage owner provides a host with the plugin installed, which is the intended way in.

And I decide the access mode and the address that receives alarms, with company security reviewing the access decision.

Not every limitation closes by access. The prompt-injection mitigations and the access boundary need engineering work and decisions, and I would rather not meet all of these needs at once.

**If useful:**
- Service accounts should have an ordinary employee's read rights, so that restricted pages stay out; that is a configuration intention, not a verified control.

**Reference (not spoken):**
- Register: SEC-04 (approval record), EVAL-01 (reference answers), DX-01 (Backstage host), SEC-01 and OPS-01 (access mode and alert address).
Sources: DEPLOYER.md:43-75 ("Questions for the owner") and section 5; eval/AGENTS.md.

## 64. Pilot Stages and Entry Criteria

*08 · Evolution, limitations and pilot*

Provisioning infrastructure, putting company documents in, and exposing the service to people are different steps with different risks, so I propose four stages, each with a gate.

The controls fall at three points. Before any company document is ingested: the access boundary and the recorded approvals. Before authorised reviewers read answers: a tested withdrawal, injection safeguards, a security review and the evaluation set. Before the employee pilot: Backstage, alerting and an operational owner.

Stage one is integration validation. Provision the company account, then, before any company page is indexed, put the access boundary in place and record the approval of every listed scope. The order matters: from the moment a company page is in the index, nobody can reach it through an unprotected API, and nothing unapproved is in it. Then configure source access and test the ingestion lifecycle end to end. The gate out of stage one: document processing, withdrawal and residency verified on real sources.

Stage two is restricted evaluation: company documents with a small, authorised test group. Its gate: access tested for that group, a security review proportionate to the exposure, injection safeguards and adversarial tests in place, and reference answers and real pass marks written.

Stage three is the controlled user pilot: an agreed audience in Backstage, measuring usefulness and operational behaviour. Its gate: entry criteria agreed, monitoring with a real alert address, and a named operational owner.

Stage four is the decision about wider adoption, on measured quality, reliability, security and cost.

This is my proposal, not an agreed plan. Its value is that the platform team can approve what stage one needs without accepting, at the same time, every open risk that belongs to the later stages.

**If useful:**
- "Access boundary" here means verified employee-only access or an approved service-to-service route, the recommendation from the security section. The protected mode that exists today proves possession of a shared secret, not identity.

**Reference (not spoken):**
- Register: SEC-01 (access boundary before company data), SEC-05 (security review proportionate to exposure, before stage two), OPS-02 (first company deploy is infrastructure validation, not a release), DATA-02 (withdrawal test).
- Likely question: "Why not run stage one in mode none, since no users are invited?" The URL is reachable by anyone who learns it, and the index would hold company pages. The protection must precede the data, not the users.
Sources: .claude/reports/architecture-review-2026-12-01.md (SEC-01, SEC-05, OPS-02); DEPLOYER.md section 5; docs/owner-checklist.md.

## 65. Pilot Proposal and Success Criteria

*08 · Evolution, limitations and pilot*

We started with this question, and it is the measure I would hold the pilot to.

For the payment question, a pass is concrete. Correct: the answer names no payment method we do not offer. Complete: it names all seven methods in the agreed reference answer. Attributable: it cites approved pages that support the whole list. Completeness is the hard part. The swapped incident steps showed that a grounded, cited answer can still be wrong or incomplete, and today's harness would pass it.

This is one representative acceptance case, not the whole criterion. The pilot also evaluates retrieval and answer quality across the company evaluation set, the security controls, synchronisation from the real sources, and the operational behaviour.

At the end of the pilot we report back: documents synchronised and failed, scores per category, cost per day, and measured latency. There is no latency target yet; the pilot gives us the numbers to set one.

Alongside answer quality, the pilot measures the service itself.

**If useful:**
- The reference answer: card, gift card, PayPal, Google Pay, Apple Pay, Klarna and long-term credit.

**Reference (not spoken):**
- Register: EVAL-01 (correctness and completeness are report-only today; proposal makes them acceptance criteria with thresholds from the company set).
Sources: .claude/reports/dev-answers-2026-11-30/README.md (reference answer); DEPLOYER.md section 5; .claude/reports/architecture-review-2026-12-01.md section 4.

## 66. Service Indicators for the Pilot

*08 · Evolution, limitations and pilot*

An indicator is what we measure; an objective is the level we commit to. I decided not to set service-level objectives for this first version. That is a deferral, not a claim that none is needed, so the pilot measures the indicators that would define them.

The table separates two things that are easy to confuse. *(Point to the middle and right columns.)* The middle column is what the pilot should measure. The right column is the alarm we have today: a trigger for a person to look, not a statement of what is acceptable.

Freshness: hours since the last complete sync, per source, and the age of the oldest indexed snapshot. Today an alarm fires after 22 hours without a complete sync, and answers warn at 48.

Latency: the 50th and 95th percentiles per day, from the audit records. An alarm at a 95th percentile of 20 seconds does not mean 20 seconds is acceptable.

Success: the share of eligible requests answered or correctly refused rather than failed. Today's alarm is a count, five server errors in five minutes, not a rate.

Refusals: a rate cannot tell a correct refusal from a wrong one, so the pilot needs a reviewed sample. Quality: retrieval hit rate and answer scores on the company set; there is no signal today. And cost per day, and per successful answer where we can measure it.

At the end of the pilot, these numbers are the basis for setting objectives, or for deciding we do not need them.

**If useful:**
- False refusals have no indicator at all today; the refusal-rate alarm catches only a collapse, at 50 % in an hour.

**Reference (not spoken):**
- Register: OPS-05 (no SLOs by decision D-26; false refusals have no indicator), SYNC-01 (freshness per source).
- Alarm values: docs/RUNBOOK.md:411-450; freshness 22 h (sync-timing.ts:52-65); answer warning 48 h (query-settings.ts:167-169).
Sources: D-26 (docs/decision-log.md:305); docs/RUNBOOK.md:411-450; infra/constructs/sync-timing.ts:52-65; contracts/query-settings.ts:167-169; Google SRE Workbook, "Implementing SLOs".

## 67. Review Decisions and Request

*08 · Evolution, limitations and pilot*

Let me bring it together.

What exists: a complete design, built and deployed in a development account. The export, staging and indexing workflows are implemented and tested in unit tests and a simulator; a sync from the real sources has not run yet. What we have seen work, on invented sample pages loaded by hand: indexing, and answers from one retrieval pass with hybrid search, numbered citations and checks before the answer returns. When the citation or grounding check fails, the system refuses; the recorded refusal shows that, though no check catches every unsupported answer. Every decision behind it is recorded, with what it rests on.

What remains outstanding: a real synchronisation, answer quality on company documents, an access boundary for company data, defences against injected instructions, and the operational basics of an alert address and a Backstage host.

*(Point to the left panel.)* So there are four decisions I need from this review. Access protection: verified employee-only access, or an approved service route, before company data. Corpus approval: whether approval per project or space is enough, and how it is recorded. Security mitigations: which injection safeguards and adversarial tests are required. And answer acceptance: how correctness, completeness and citation support should decide whether a case passes, with thresholds set from the company set. Accurate answers are the goal in every case; the decision is how the evaluation tests it. Today an answer to our payment question could cite the right page, be faithful to it, miss Klarna, and still pass.

*(Point to the right panel.)* And four things to proceed: a company AWS account, GitLab and Confluence service accounts, time from content owners for approvals and reference answers, and support from the Backstage owner to install the plugin. With those, the staged pilot starts at stage one, with the access boundary in place before the first company page is indexed.

I would also welcome your view on two defaults: hybrid retrieval with a single pass, and 12 passages with no reranker.

We started with one question: what payment types do we offer on the website? Today the answer is spread across several documents in two systems. The pilot tells us whether this system can give that answer correctly, completely, with its sources, and safely. That is the measure I propose we hold it to.

I will leave this slide up for questions.

**If useful:**
- If asked which decision comes first: access protection, because the stage 1 entry needs the access boundary before any company page is indexed (slide 64).

**Reference (not spoken):**
- Decisions map to register SEC-01, SEC-04, SEC-02 and SEC-03, EVAL-01; the stage gates are on slide 64. Feedback defaults: AI-01 and the retrieval-depth row of the decision inventory.
- Appendix index for questions: slide 68; press g and the slide number.
Sources: .claude/reports/architecture-review-2026-12-01.md sections 2, 3 and 6; DEPLOYER.md section 5.

## 68. Detail for questions

*Appendix*

I keep these slides back for questions. Each one gives the detail behind a point in the main deck, so I only open one when someone asks for it.

**Reference (not spoken):**
- Navigation: press g, type the slide number, press Enter. Before you jump, note the slide you came from; return with g and that number. ↓ and ↑ move a whole slide, skipping the click steps.
- Map: A1 traceability (69), A2 ExportAll (70), A3 IngestAll (71), A4 guardrail settings (72), A5 options ruled out (73), A6 question limit and budget (74), A7 MCP test gateway (75), A8 feedback flow (76), A9 requests per question (77), A10 alarms (78), A11 status by dimension (79).
- Close the review on slide 67, not here.

## 69. Requirements Traceability

*A1 · Appendix*

This is the check I used to make sure nothing in the requirements was left without a design response. Every requirement has one. The right-hand column is what still needs evidence or a decision, and most rows have something there: that is the current state of a system validated only on sample pages.

**Reference (not spoken):**
- Register IDs per row: real-source sync (no ID; requirements traceability, register section 5); approval (SEC-04); freshness (SYNC-01, SYNC-02); cited answer or refusal (EVAL-01); EU residency (DATA-04); cost (OPS-04); Backstage (DX-01); coding tools (DX-02, DATA-04).
- Likely question: "Is anything built that no requirement asked for?" Two features: the reranker (supported, off) and the exact-identifier "related pages" list. Both are low-risk and documented.
- Likely question: "Are these requirements signed off?" They were drafted from the code and the decision log and reviewed by me; no formal sign-off is recorded.

Sources: docs/system/functional-requirements.md; docs/system/non-functional-requirements.md; the slides of sections 03 to 08.

## 70. ExportAll: Every Branch

*A2 · Appendix*

This is ExportAll with every branch drawn. The Scheduler starts it at 03:00 and 12:00 UTC, with GitLab and Confluence in two parallel branches.

[click] Each branch takes its own per-source lock in DynamoDB and plans batches sized to that source's API limit. If the lock is already held, the branch skips the source and logs it; it sends no email.
[click] The batches run one at a time, with a checkpoint every 200 documents. A batch that times out counts as incomplete, and the later batches still run. Any other error stops that source, releases its lock and sends an alert email.
[click] If at least one source is usable, ExportAll starts IngestAll and does not wait for it. Its lock is released at the end of the branch, and IngestAll takes a new one later, so the source is briefly unlocked between the two.
[click] A first import of every candidate project is estimated at about six hours. That is an assumption, not a measurement.

**Reference (not spoken):**
- Limits: workflow 24 h; exporter Lambda 15 min; reserved concurrency 1 per exporter; lock expiry 24 h 30 min from acquisition; Scheduler retries twice within an hour, then a dead-letter queue with an alarm.
- Handoff consistency (SYNC-02), a potential scenario, not a confirmed fault: in the unlocked gap a second export could write to the bucket. IngestAll commits the first export's `snapshotCapturedAt` and completeness flag, but the Bedrock job indexes the bucket as it is when the job runs, so the marker could describe different content, for example a partial second export under a "complete" marker. Runs nine and fifteen hours apart make it unlikely; nothing prevents it. Open: close the gap (hold or transfer the lock) or accept it, and add a simulator test of overlapping runs either way.
- Verified in code (SYNC-03): acquiring the lock is one conditional `PutItem`; the "or own" clause is safe because each exporter has reserved concurrency 1; an exporter checks ownership before writing.
- IngestAll start failure (SYNC-05): retried, one email, ExportAll ends as failed; exported changes stay in S3 unindexed until a later run.

Sources: infra/constructs/export-all-construct.ts; infra/constructs/sync-timing.ts; ingestion/common/lock.py:4-10, 46-50, 100-104; infra/constructs/ingest-all-construct.ts:151, 271-272; register SYNC-02, SYNC-03, SYNC-05.

## 71. IngestAll: Every Branch

*A3 · Appendix*

IngestAll indexes one source at a time, GitLab and then Confluence, and it is the workflow that decides whether freshness can be claimed.

[click] For each source it takes a lock, starts the Bedrock ingestion job and polls it every 60 seconds until the job ends. If the Knowledge Base is busy, it retries and then skips the source for this run.
[click] A complete job after a complete export is the only path that records the last complete sync. IngestAll's commit step does that: it calls the exporter function's commit action, which writes the marker and releases the lock in one DynamoDB transaction. After an incomplete export, the old marker stays. A failed job sends an email; so does an unknown outcome, which keeps the lock until it expires.
[click] The job reads GitLab documents as Markdown and Confluence documents as rendered HTML.
[click] The lock lasts 24 hours 30 minutes from when it was taken, longer than the 24-hour workflow timeout, so it cannot expire under a run that is still going.

**Reference (not spoken):**
- Tested: these paths run in the Step Functions simulator tests. Not tested: a real FAILED or STOPPED Bedrock job. What the index keeps after a failed job is unknown (SYNC-04); a forced-failure test in dev would settle it.
- Not demonstrated: vectors leaving the index after a document is deleted from the bucket (DATA-02).
- In development no source is configured (D-206), so this workflow does not exist there; the sample pages were indexed by an ingestion job started by hand, and the marker has advanced only in the simulator.
- After the commit, a heartbeat metric feeds the 22 h freshness alarm.

Sources: infra/constructs/ingest-all-construct.ts:33-34, 196-209; SOURCE_LOCK in infra/constructs/sync-timing.ts; ingestion/common/lock.py:138-184; tests/ingest-all-construct.test.ts; D-206; register SYNC-04, DATA-02.

## 72. Guardrail Settings

*A4 · Appendix*

These are the exact guardrail settings. One guardrail sits on the answer-generation call: it screens the question with the content and prompt-attack filters, and it masks six sensitive-data types in the draft. A second guardrail runs the grounding check on its own, at 0.7. The masking is configured; we have not yet seen it mask a value in a live answer.

**Reference (not spoken):**
- Masked types: addresses, passwords, AWS access keys, AWS secret keys, card numbers, UK National Insurance numbers. Names, emails and phone numbers are deliberately not masked: contact details are a legitimate answer from a runbook.
- Live masking: the one live test was refused by the grounding check (score 0.47), so masking is configured, not demonstrated (slide 54).
- The guard content is the question only, not the retrieved passages.
- No guardrail on the follow-up rewrite or the non-answer check (SEC-03): same EU profile and Region, not the same protection.
- Denied topics: the trial measured false blocks (4 of 18 fair questions, 1 of 4 held out); it did not measure what they would have prevented.
- 0.7 is a provisional configured threshold, not calibrated (ADR-0008); a change cuts a new guardrail version and needs a deploy.

Sources: infra/constructs/query-guardrails.ts:17-28, 83, 111-120 (INPUT_CONTENT_FILTERS, OUTPUT_PII_ENTITIES); GUARDRAIL_BLOCK_TEXT and REFUSAL_TEXT in src/modules/answering/answer-policy.ts; ADR-0008; D-155; NFR-SEC-17.

## 73. Options Ruled Out

*A5 · Appendix*

These are the options we tried or weighed and then set aside, with the decision record for each. They rest on different kinds of evidence: denied topics were measured in a trial; the Confluence converter failed in use; RetrieveAndGenerate and the Managed Knowledge Base fell to platform constraints; the others are judgements.

**Reference (not spoken):**
- Evidence type per row: Managed KB (owner decision, ownership of the index); denied topics (small quantitative trial, false blocks only); own LLM judge (caught no fault the AWS judges missed); fine-tuning (engineering judgement, no ADR); fixed-size chunks (rejected in favour of AWS guidance, not benchmarked); Sonnet 4.5 (availability: Legacy in the EU); our converter (observed functional failure, macros lost; the converter was replaced, Confluence now renders the HTML export view); Confluence change feed (constraint: no deletions reported); RetrieveAndGenerate (constraint: no hybrid search on S3 Vectors).
- Likely question: "Was the Managed KB ruled out on cost or quality?" Neither; on ownership of the index (D-149). Treat it as closed unless the ownership requirement changes.

Sources: docs/decision-log.md (each entry named on the slide); docs/archive/research/denied-topics-trial-2026-11-25.md.

## 74. Question Limit, Budget and Alerts

*A6 · Appendix*

The two cost controls act on different clocks. The daily limit counts questions and returns 429 from the first question over the limit, until midnight UTC. The budget depends on billing data, which arrives hours late, so spend continues until that data lands; then it sets the spend stop. Neither control stops ingestion or storage.

**Reference (not spoken):**
- Values: dev 40 questions a day and 84 USD a month; proposed production 125 a day and 263 USD a month. The spend stop stays set until an operator resets it.
- The cost-allocation tag `project=rag-system` scopes both budgets to this project; the cost cap is org-wide, with no per-team cost logic (ADR-0005).
- In mode `none`, any caller who finds the URL can spend the shared daily limit (SEC-01).
- Production cost modelling is outstanding (OPS-04); 1.17 USD is one month of development spend, not a production figure.

Sources: DEFAULT_DAILY_CAP in contracts/query-settings.ts; DEFAULT_MONTHLY_BUDGET_USD in infra/config.ts; deployment/production.json; ADR-0007.

## 75. MCP Test Gateway

*A7 · Appendix*

This is the test gateway I used to try the MCP route. It runs on Amazon Bedrock AgentCore and exposes one tool, ask_the_docs, which calls the same POST /query. So every answer keeps the server-side path: retrieval, the answer checks, the configured masking (not yet shown live), the daily limit and the audit record. What it does not get is anything Backstage adds: the signed-in user, per-user limits and session identity. The gateway had no sign-in, and it is not deployed at present.

**Reference (not spoken):**
- Proven: Claude Code connected once and received a cited answer. Cursor and Kiro not tested.
- A production build refuses the test gateway. The direction is the company gateway when it exists, then remove ours (D-207).
- To show it live: redeploy development with the MCP gateway context first.
- Open before company use (DX-02, DATA-04): client identity, approved clients, per-client limits and audit; returned content may be processed outside our EU boundary depending on the client and its model provider; whether a gateway-hosted server counts as "our own" under D-152 is for me to confirm.

Sources: D-162; D-207; infra/constructs/mcp-gateway-construct.ts; docs/connect-ai-coding-tool.md.

## 76. Feedback Flow

*A8 · Appendix*

Feedback is built and deployed in development; email delivery is not yet proven.

[click] A thumbs-down goes to POST /feedback, and the query Lambda writes one feedback item to the feedback table. Feedback items and emails are different things: every thumbs-down is kept as an item, whether or not it is emailed.
[click] The table stream starts a notifier. It gathers up to 25 changes, waiting at most five minutes, into one batch, and sends at most one email per batch. A repeat thumbs-down on the same answer is not reported again.
[click] A counter allows 25 emails a day. The first email over the limit is replaced by one closing notice; after that, no email that day. The items stay in the table.
[click] Each email lists at most five reports and counts them all. A report holds the trace id, the category and the comment, never the IP address or the question text.
[click] Put together, a thumbs-down becomes one item in the table, and usually one line in a batched email to the alarm inbox.

**Reference (not spoken):**
- Unverified: one email per thumbs-down, end to end; a live thumbs-down in dev would confirm it (register section 7, item 5).
- The alarm inbox address is still a placeholder (OPS-01), so in production nothing would arrive until it is set.
- Nobody owns reviewing feedback yet.
- Feedback items become eligible for deletion after 30 days (DynamoDB TTL).
- Limits: event source mapping `batchSize: 25`, `maxBatchingWindow: 300 s`; `MAX_LISTED_REPORTS = 5`; daily cap `DEFAULT_FEEDBACK_NOTIFY_DAILY_MAX` 25 (0 turns emails off); 1 conditional counter write per email (src/modules/serving/feedback-notify.ts:5-13; infra/constructs/feedback-notify-construct.ts:25-40).

Sources: infra/constructs/feedback-notify-construct.ts; docs/RUNBOOK.md, "Feedback emails".

## 77. Requests per Question

*A9 · Appendix*

A single retrieval pass is not a single model call. A first question that is answered makes four Bedrock requests: one embedding with Titan V2, two Converse calls to Haiku (the answer and the non-answer check) and one ApplyGuardrail grounding check. A follow-up adds one more Converse call, the rewrite. Refusals stop early: a draft that cites nothing, or a question the guardrail blocks, never reaches grounding or the non-answer check.

**Reference (not spoken):**
- Plus one S3 Vectors `QueryVectors` per question. The question limit counts one unit per question, whatever the number of calls.
- The rewrite and the non-answer check run on the non-answer check model when one is configured, otherwise the main model; neither has a guardrail (SEC-03).
- The reranker, when switched on, adds one Rerank call in eu-central-1, because eu-west-1 has none; it is off by default.
- The non-answer check fails open: if it is unavailable, the answer returns and the audit record notes the outage.

Sources: src/modules/answering/answer-policy.ts:59-90; src/implementations/bedrock/converse-generation.ts:121, 152, 159, 166; src/implementations/s3vectors/hybrid-retrieval.ts:80; src/compose.ts:94-96, 129-130.

## 78. Alarms

*A10 · Appendix*

There are 31 alarms, and most of them sit on synchronisation, because that is where silent failure is most likely. They all notify one email topic, and its address is still a placeholder, so until it is set they fire and nobody hears.

**Reference (not spoken):**
- Counts from the RUNBOOK alarm table: 5 observability (question limit reached, permanent retrieval errors, audit delivery, refusal rate, Bedrock throttles), 4 query API, 3 cost control, 1 feedback, 8 exporter, 1 Knowledge Base ingestion failure, 4 ExportAll and 5 IngestAll, including 2 source-freshness alarms.
- These thresholds are triggers for a person to look, not service-level objectives (D-26; slide 66).
- Gaps: a skipped run because the lock is held sends no email (SYNC-01); an oversized metadata file is skipped with no alarm; whether the throttle alarm counts our Converse throttles is unverified (OPS-03).

Source: docs/RUNBOOK.md:411-450.

## 79. Status by Dimension

*A11 · Appendix*

Built, deployed and validated are three separate questions, and this table answers them for each part. The pattern is that almost everything is built, much of it is deployed in development, and validation stops at the sample pages. Two rows are assumptions rather than tests: the old index serving after a failed job, and vectors leaving the index after a deletion.

**Reference (not spoken):**
- Indexing of the sample pages: the 21 pages were loaded by hand and indexed by an ingestion job started by hand. No sync from a real source has run, and the last-complete-sync marker has advanced only in the simulator tests (dev has no source configured, D-206).
- Software tests (run locally) and live checks against the deployed development system are separate evidence; neither validates answer quality on company pages.
- Masking is configured but not shown in a live answer (the one test was refused by grounding at 0.47).
- `secret-header` is implemented and unit-tested, not validated in a deployed account (SEC-01).
- Production has never been deployed and the CI pipeline has never run (OPS-02).

Sources: docs/system/system-map.md:38, 48, 55-63; docs/system/functional-requirements.md:161, 166; .claude/reports/dev-answers-2026-11-30/README.md; docs/RUNBOOK.md:264-266, 287-288; infra/retrieval-stack.ts:149, 157-159; ADR-0020; D-162; D-207; D-206.
