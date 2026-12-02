---
layout: default
---

<div class="sec i">03 · Document ingestion</div>

# Document Ingestion Architecture

<p class="sub">Two per-source schedules start independent exports into S3.</p>

<div class="awsw"><AwsArch focus="ingest" /></div>

<!--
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
-->

---
layout: default
---

<div class="sec i">03 · Document ingestion</div>

# Document Preparation: Control and Data Flow

<p class="sub">Each source exports on its own; each finished export queues one request for indexing.</p>

<div class="prep">
  <div class="prep-label">Control flow</div>
  <div class="prep-row">
    <div class="prep-node"><img src="/icons/eventbridge.svg"><b>Scheduler</b><span>1 schedule per source</span></div><div class="prep-arrow">→</div>
    <div class="prep-node"><img src="/icons/stepfunctions.svg"><b>ExportSource</b><span>1 execution per source</span></div><div class="prep-arrow">→</div>
    <div class="prep-node"><img src="/icons/sqs.svg"><b>SQS queue</b><span>1 request per export</span></div><div class="prep-arrow">→</div>
    <div class="prep-node"><img src="/icons/stepfunctions.svg"><b>IngestSource</b><span>1 execution per request</span></div><div class="prep-arrow">→</div>
    <div class="prep-node"><img src="/icons/kb.svg"><b>Knowledge Base</b><span>start and poll job</span></div>
  </div>
  <div class="prep-label">Document and vector data</div>
  <div class="prep-row">
    <div class="prep-node"><b>GitLab · Confluence</b><span>approved source scopes</span></div><div class="prep-arrow">→</div>
    <div class="prep-node"><img src="/icons/lambda.svg"><b>Exporters</b><span>Markdown · rendered HTML</span></div><div class="prep-arrow">→</div>
    <div class="prep-node"><img src="/icons/s3.svg"><b>S3 corpus bucket</b><span>documents and metadata</span></div><div class="prep-arrow">→</div>
    <div class="prep-node"><img src="/icons/kb.svg"><b>Knowledge Base</b><span>chunk and embed</span></div><div class="prep-arrow">→</div>
    <div class="prep-node"><img src="/icons/s3vectors.svg"><b>S3 Vectors</b><span>passages and vectors</span></div>
  </div>
</div>
<p class="note mt-s">A DynamoDB lock per source passes from the export to the indexing run.</p>

<style>
.prep { display: grid; gap: 8px; margin-top: 10px; }
.prep-label { font-size: 17px; font-weight: 700; color: var(--green); text-transform: uppercase; }
.prep-row { display: flex; align-items: stretch; gap: 7px; }
.prep-node { flex: 1; min-width: 0; border: 2px solid var(--slate); border-radius: 8px; padding: 7px; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; font-size: 16px; line-height: 1.2; }
.prep-node img { width: 30px; height: 30px; margin-bottom: 3px; }
.prep-node span { font-size: 14px; margin-top: 3px; }
.prep-arrow { align-self: center; color: var(--green); font-size: 23px; font-weight: bold; }
</style>

<!--
The same preparation pipeline has two different flows. The top row is control. Each EventBridge schedule starts one ExportSource execution for its source. When that export is usable, it sends one request to a shared SQS queue. A consumer Lambda reads the request and starts one IngestSource execution. IngestSource takes over the source lock, starts a Knowledge Base ingestion job and polls it. No export waits for another source, and none waits for an ingestion job.

The lower row follows the documents. Each exporter reads approved source scopes and writes the document and metadata to the corpus bucket. The Bedrock Knowledge Base reads that bucket, chunks and embeds the content, then writes the index in S3 Vectors.

Exporters read their source tokens from Secrets Manager. DynamoDB stores a lock for each source. Export checkpoints are stored in S3, one per scope. ExportSource keeps its lock when it sends the request, and IngestSource takes it over, so the source is never unlocked between the two. The lock is released only with the commit or on a known end.

**Reference (not spoken):**
- Sources: infra/constructs/export-source-construct.ts; infra/constructs/ingest-source-construct.ts; infra/ingestion-stack.ts; ingestion/common/engine.py; ingestion/common/lock.py.
-->

---
layout: default
---

<div class="sec i">03 · Document ingestion</div>

# Document Integration Strategy

<p class="sub">Three decisions: how documents are obtained, indexed and stored.</p>

<table class="t i tight si3">
<thead><tr><th style="width:27%">Decision</th><th style="width:26%">Selected</th><th>Responsibility and reason</th></tr></thead>
<tbody>
<tr><td><b>Obtain the documents</b></td><td>Scheduled custom exporters</td><td>Write documents to S3; no connector covers both <span class="basis c">constraint</span></td></tr>
<tr><td><b>Index them</b></td><td>Bedrock Knowledge Base</td><td>Parse, chunk, embed, write vectors <span class="basis c">project decision</span></td></tr>
<tr><td><b>Store the vectors</b></td><td>S3 Vectors, our account</td><td>Owned index; store chosen for cost and operations <span class="basis c">project decision</span></td></tr>
</tbody>
</table>

<div class="cols c2 mt-m sialt">
  <div class="panel"><div class="k">Managed connectors</div><p>No GitLab connector; new Confluence connectors need a Managed KB. An owned index was chosen.</p></div>
  <div class="panel"><div class="k">Webhooks</div><p>Public endpoint, paid GitLab tier, Confluence app; little gain.</p></div>
</div>

<p class="note mt-s">Trade-off: we own extraction, change detection and removals.</p>

<style>.si3 td { font-size: 19px; } .si3 .basis { margin-left: 4px; } .sialt p { font-size: 19px; }</style>

<!--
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
-->

---
layout: default
---

<div class="sec i">03 · Document ingestion</div>

# Source Adapters and the Shared Export Engine

<p class="sub">Both source adapters use the same engine and output contract.</p>

<div class="conv">
  <div class="cv-src">
    <div class="cv-ad"><b>GitLab adapter</b><span>approved projects, <span class="mono">.md</span> only</span><span>read-only token · 80 calls/min</span><span>change: commit SHA</span><span>stores Markdown</span></div>
    <div class="cv-ad"><b>Confluence adapter</b><span>approved spaces, all current pages</span><span>service account · 300 calls/min</span><span>change: page version</span><span>stores rendered HTML</span></div>
  </div>
  <div class="cv-ar">→</div>
  <div class="cv-eng"><b>Shared engine</b><span>list, fetch, compare</span><span>write only on a hash change</span><span>remove deleted pages</span><span>hold back oversized files</span><span>checkpoint per scope, retry</span></div>
  <div class="cv-ar">→</div>
  <div class="cv-out"><b>Output contract</b><span class="mono">gitlab/&lt;repo&gt;/&lt;path&gt;</span><span class="mono">confluence/&lt;SPACE&gt;/&lt;id&gt;.html</span><span>+ <span class="mono">.metadata.json</span> each</span><span>url · title · deprecated · modified_at</span></div>
</div>

<p class="cap center mt-s">Each adapter runs in its own exporter Lambda function; both import the same engine.</p>

<p class="note mt-s"><b>Replaced:</b> our own Markdown converter, which lost Confluence macros; we now store Confluence’s rendered HTML (D-126). <b>Withdrawn:</b> front matter or a label sets <span class="mono">deprecated</span>.</p>

<style>
.conv { display: grid; grid-template-columns: 1.25fr 34px 1fr 34px 1.15fr; align-items: center; gap: 6px; }
.cv-src { display: grid; gap: 10px; }
.cv-ad, .cv-eng, .cv-out { border-radius: 10px; padding: 8px 12px; display: grid; gap: 1px; background: var(--card); }
.cv-ad { border: 2px dashed var(--green); }
.cv-eng { border: 2.5px solid var(--green); background: var(--tint-green); }
.cv-out { border: 2px solid var(--slate); }
.conv b { font-size: 19px; }
.conv span { font-size: 16px; line-height: 1.3; }
.cv-ar { font-size: 28px; font-weight: 700; color: var(--green); text-align: center; }
.fmtn .panel { font-size: 18px; }
</style>

<!--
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
-->

---
layout: default
---

<div class="sec i">03 · Document ingestion</div>

# Document Approval and Source Scope

<p class="sub">Approval covers a whole project or space; no individual page is approved.</p>

<div class="flow i">
  <div class="st"><b>Content owner</b>approves a project or space in writing <span class="note">process</span></div>
  <div class="ar"></div>
  <div class="st"><b>Project owner</b>adds it to the allow list <span class="note">manual step</span></div>
  <div class="ar"></div>
  <div class="st i"><b>Allow list</b><span class="mono">gitlabProjects<br>confluenceSpaces</span></div>
  <div class="ar"></div>
  <div class="st i"><b>Exporter</b>reads only listed scopes</div>
</div>

<div class="warn mt-l">Eligible documents in an approved project or space can enter the index without individual page approval. A sensitive page open to all employees there would be eligible too.</div>

<div class="cols c2 mt-m apv">
  <p><b>Enforced in code:</b> the exporter reads only the allow list.</p>
  <p><b>Recorded outside code:</b> each approval goes in the deploy report and the decision log (D-233) <span class="badge r">none recorded yet</span></p>
</div>

<style>.apv p { font-size: 19px; }</style>

<!--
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
-->

---
layout: default
---

<div class="sec i">03 · Document ingestion</div>

# Orchestrating Document Ingestion

<p class="sub">Each source runs as its own execution, with one child execution per project or space.</p>

<div class="flow i exf">
  <div class="st"><b>Scheduler</b>03:00, 12:00 UTC</div>
  <div class="ar"></div>
  <div class="st i"><b>1 · Take the lock</b>Held: skip source</div>
  <div class="ar"></div>
  <div class="st i"><b>2 · Export</b>1 child per scope</div>
  <div class="ar"></div>
  <div class="st i"><b>3 · Clean up</b>Removed scopes</div>
  <div class="ar"></div>
  <div class="st i"><b>4 · Complete</b>Evaluate the outcome</div>
  <div class="ar"></div>
  <div class="st"><b>Send request</b>1 SQS message</div>
</div>
<p class="cap mt-s center">GitLab and Confluence each run steps 1 to 4 in their own execution. Neither waits for the other.</p>
<div class="lockl mt-s"><b>Lock handover.</b> The export keeps the lock when it sends the request; indexing takes it over.</div>

<div class="cols c3 mt-m exn">
  <div class="panel i"><div class="k i">A worker call is killed</div><p>Interrupted: release the lock, send no request. The next run repairs and resumes.</p></div>
  <div class="panel r"><div class="k r">Other errors</div><p>Failed: release the lock and send an alert.</p></div>
  <div class="panel r"><div class="k r">Indexing does not start</div><p>Alert after 10 checks. The lock stays for the Owner.</p></div>
</div>

<style>
.exf .st { font-size: 16.5px; padding: 8px 9px; } .exf .st b { font-size: 17.5px; } .exf .ar { flex-basis: 22px; font-size: 20px; }
.exn p { font-size: 18px; }
.lockl { font-size: 18px; border-left: 4px solid var(--green); padding: 4px 0 4px 12px; }
</style>

<!--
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
-->

---
layout: default
clicks: 4
---

<div class="sec i">03 · Document ingestion</div>

# ExportSource: Document Ingestion Workflow

<SyncDiagram part="export" :step="$clicks" />

<!--
This view shows two executions of the ExportSource definition. Each schedule starts the one for its source at 03:00 and 12:00 UTC. They run at the same time, and neither waits for the other.

[click] Route picks the exporter of the source. AddLock takes the source lock in DynamoDB. A held lock skips the source and writes a log entry. It does not send an email.
[click] The Distributed Map starts one child per project or space. Each round checks the deadline, calls the exporter and waits when the source asks for it, up to the maximum rounds per scope.
[click] After a cleanup of removed scopes, the completion step evaluates the outcome. An ok or incomplete export sends its own request to SQS. An interrupted export releases the lock without email. A failed export drains if needed, releases the lock and sends an email.
[click] Each child stops at a deadline before the 24 hour timeout. Unfinished scopes resume from their checkpoint on the next run.

**Reference (not spoken):**
- Limits: workflow 24 h; exporter Lambda 15 min; concurrency setting 1 by default, 40 at most. The drain before a release waits 16 min after a Map or cleanup error.
- Sources: infra/constructs/export-source-construct.ts; infra/constructs/scope-export-steps.ts; infra/constructs/sync-timing.ts; D-257, D-260.
-->
