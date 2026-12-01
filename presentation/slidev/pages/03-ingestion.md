---
layout: default
---

<div class="sec i">03 · Document ingestion</div>

# Document Ingestion Architecture

<p class="sub">Two scheduled runs a day copy approved pages into an S3 bucket.</p>

<div class="awsw"><AwsArch focus="ingest" /></div>

<!--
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
-->

---
layout: default
---

<div class="sec i">03 · Document ingestion</div>

# Source Integration

<p class="sub">Three decisions: how documents are obtained, indexed and stored.</p>

<table class="t i tight si3">
<thead><tr><th style="width:27%">Decision</th><th style="width:26%">Selected</th><th>Responsibility and reason</th></tr></thead>
<tbody>
<tr><td><b>Obtain the documents</b></td><td>Scheduled custom exporters</td><td>Write documents to S3; no connector covers both <span class="basis c">constraint</span></td></tr>
<tr><td><b>Index them</b></td><td>Bedrock Knowledge Base</td><td>Parse, chunk, embed, write vectors <span class="basis c">owner decision</span></td></tr>
<tr><td><b>Store the vectors</b></td><td>S3 Vectors, our account</td><td>Ownership, ADR-0017; see indexing <span class="basis c">owner decision</span></td></tr>
</tbody>
</table>

<div class="cols c2 mt-m sialt">
  <div class="panel"><div class="k">Managed connectors</div><p>None for GitLab; no new Confluence ones on a customer-managed KB.</p></div>
  <div class="panel"><div class="k">Webhooks</div><p>Public endpoint, paid GitLab tier, Confluence app; little gain.</p></div>
</div>

<p class="note mt-s">Trade-off: we own extraction, change detection and removals.</p>

<style>.si3 td { font-size: 19px; } .si3 .basis { margin-left: 4px; } .sialt p { font-size: 19px; }</style>

<!--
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
-->

---
layout: default
---

<div class="sec i">03 · Document ingestion</div>

# Source Formats and Change Detection

<p class="sub">Source adapters feed one shared engine and one output contract.</p>

<div class="conv">
  <div class="cv-src">
    <div class="cv-ad"><b>GitLab adapter</b><span>approved projects, <span class="mono">.md</span> only</span><span>read-only token · 80 calls/min</span><span>change: commit SHA</span><span>stores Markdown</span></div>
    <div class="cv-ad"><b>Confluence adapter</b><span>approved spaces, all current pages</span><span>service account · 300 calls/min</span><span>change: page version</span><span>stores rendered HTML</span></div>
  </div>
  <div class="cv-ar">→</div>
  <div class="cv-eng"><b>Shared engine</b><span>list, plan, fetch</span><span>write only on a hash change</span><span>remove deleted pages</span><span>hold back oversized files</span><span>checkpoint, lock, retry</span></div>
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
-->

---
layout: default
---

<div class="sec i">03 · Document ingestion</div>

# Source Approval and Scope

<p class="sub">Approval covers a whole project or space; no individual page is approved.</p>

<div class="flow i">
  <div class="st"><b>Content owner</b>approves a project or space in writing <span class="note">process</span></div>
  <div class="ar"></div>
  <div class="st"><b>Owner</b>adds it to the allow list <span class="note">manual step</span></div>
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

# ExportAll Workflow

<p class="sub">Each source runs in its own branch, in batches sized to its API limit.</p>

<div class="flow i exf">
  <div class="st"><b>Scheduler</b>03:00 and 12:00 UTC</div>
  <div class="ar"></div>
  <div class="st i"><b>1 · Take the lock</b>Already held: skip this source</div>
  <div class="ar"></div>
  <div class="st i"><b>2 · Plan batches</b>Sized to the source's calls a minute</div>
  <div class="ar"></div>
  <div class="st i"><b>3 · Run batches</b>One at a time; checkpoint every 200 documents</div>
  <div class="ar"></div>
  <div class="st i"><b>4 · Summarise</b>Complete or incomplete; release the lock</div>
  <div class="ar"></div>
  <div class="st"><b>Start IngestAll</b>If any source is usable; does not wait</div>
</div>
<p class="cap mt-s center">Steps 1 to 4 run once per source, GitLab and Confluence in parallel.</p>
<div class="lockl mt-s"><b>Lock ownership.</b> Each workflow takes its own per-source lock: ExportAll releases its lock at step 4; IngestAll takes a new one before indexing. Between the two, the source is unlocked.</div>

<div class="cols c3 mt-m exn">
  <div class="panel i"><div class="k i">Timeout</div><p>A batch that times out is marked incomplete; later batches still run, and the next run resumes from the checkpoint.</p></div>
  <div class="panel r"><div class="k r">Other errors</div><p>Stop that source, release its lock and send an alert email.</p></div>
  <div class="panel r"><div class="k r">IngestAll fails to start</div><p>Retried, then one alert email; exported changes stay in S3, unindexed, until a later run.</p></div>
</div>

<style>
.exf .st { font-size: 16.5px; padding: 8px 9px; } .exf .st b { font-size: 17.5px; } .exf .ar { flex-basis: 22px; font-size: 20px; }
.exn p { font-size: 18px; }
.lockl { font-size: 18px; border-left: 4px solid var(--green); padding: 4px 0 4px 12px; }
</style>

<!--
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
-->

---
layout: default
---

<div class="sec i">03 · Document ingestion</div>

# Document Staging and Metadata

<p class="sub">Document metadata supports source links in answers and the filtering of withdrawn pages.</p>

<div class="cols c2 stage">
  <div>
    <div class="k i">incident-response.md</div>
<pre class="codebox mono">&#45;&#45;&#45;
title: Incident Response Runbook
identifiers: jira-key:SRE-204
&#45;&#45;&#45;
# Incident Response Runbook
## Severity levels
…
## Escalation path
…</pre>
  </div>
  <div>
    <div class="k i">incident-response.md.metadata.json</div>
<pre class="codebox mono"><span class="hlb">title</span>: "Incident Response Runbook"
<span class="hlb">url</span>: "https://gitlab…/incident-response.md"
source: "gitlab"
<span class="hl">deprecated</span>: false
modified_at: 1723161600
identifiers: ["jira-key#SRE-204"]</pre>
    <div class="uses">
      <p><span class="hlb">title</span>, <span class="hlb">url</span> → the source links in each answer</p>
      <p><span class="hl">deprecated</span> → the filter that excludes withdrawn pages</p>
    </div>
  </div>
</div>

<style>
.stage { gap: 26px; }
.uses { margin-top: 14px; display: grid; gap: 8px; font-size: 21px; }
</style>

<!--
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
-->
