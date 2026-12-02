---
layout: default
---

<div class="sec i">04 · Document indexing</div>

# Document Indexing Architecture

<p class="sub">A Bedrock ingestion job chunks and embeds documents into the index.</p>

<div class="awsw"><AwsArch focus="index" /></div>

<!--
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
-->

---
layout: default
clicks: 4
---

<div class="sec i">04 · Document indexing</div>

# IngestSource: Document Indexing Workflow

<SyncDiagram part="ingest" :step="$clicks" />

<!--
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
-->

---
layout: default
---

<div class="sec i">04 · Document indexing</div>

# Document Chunking Strategy

<p class="sub">Chunk boundaries balance a precise match against the context needed to answer.</p>

<div class="cols c2 chunks">
  <div>
    <div class="k">Fixed-size chunking</div>
    <div class="doc">
      <div class="seg s1">Severity levels · SEV1 … ## Escalation path · On-call engineer → team lead →</div>
      <div class="cut">boundary splits the escalation section</div>
      <div class="seg s2">incident commander (IC) → … The IC owns comms; engineers own the fix. ## Declaring …</div>
    </div>
  </div>
  <div>
    <div class="k i">Semantic chunking <span class="ok">selected</span></div>
    <div class="doc">
      <div class="seg">Severity levels</div>
      <div class="seg esc">Escalation path · … → incident commander (IC) → … The IC owns comms; engineers own the fix.</div>
      <div class="seg">Declaring an incident · Common error codes · …</div>
    </div>
  </div>
</div>

<p class="cap center mt-s">Illustrative · max 512 tokens · buffer 1 · breakpoint 95 · not benchmarked on company documents</p>

<table class="t tight mt-s chk">
<thead><tr><th style="width:18%">Strategy</th><th style="width:38%">Benefit</th><th>Trade-off</th></tr></thead>
<tbody>
<tr><td>Fixed-size</td><td>Simple, predictable passage lengths</td><td>Can split related content; not chosen</td></tr>
<tr class="chosen"><td>Semantic</td><td>Boundaries follow changes in meaning</td><td>More processing; quality depends on its settings</td></tr>
<tr><td>Hierarchical</td><td>Links passages to wider context</td><td>More complex; AWS advises against on S3 Vectors</td></tr>
</tbody>
</table>


<style>
.chunks { gap: 30px; }
.doc { display: grid; gap: 4px; }
.seg { border: 2px solid var(--slate); border-radius: 8px; padding: 4px 10px; font-size: 16px; line-height: 1.3; background: var(--card); }
.chk td { font-size: 17px; padding: 3px 8px; } .chunks .note { font-size: 16px; }
.seg.esc { font-size: 17px; }
.cut { font-size: 16px; font-weight: 700; color: var(--amber); border-top: 3px dashed var(--amber); padding-top: 2px; }
.cut::before { content: "✗ "; }
</style>

<!--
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
-->

---
layout: default
---

<div class="sec i">04 · Document indexing</div>

# Embedding Documents with Amazon Titan

<p class="sub">An embedding model represents each passage as a numerical vector, so passages can be compared by meaning.</p>

<div class="emb mt-l">
  <div class="esc">The IC owns comms; engineers own the fix.</div>
  <div class="earr">→</div>
  <div class="model"><b>Titan Text<br>Embeddings V2</b></div>
  <div class="earr">→</div>
  <div class="vec"><span class="mono">[-0.021, 0.047, 0.030, 0.003, …]</span><b>1,024 dimensions</b></div>
</div>

<p class="cap center mt-m">Illustrative vector representation, not verified Titan V2 output.</p>

<div class="cols c2 mt-l embn">
  <div class="panel"><p>Similarity is a property of the <b>whole vector</b>, not of any single number.</p></div>
  <div class="panel"><p>Questions and passages must share <b>one embedding space</b>: here, Titan V2 for both.</p></div>
</div>

<p class="note mt-m center">Changing the embedding model or its dimension means re-embedding every passage and rebuilding the index.</p>

<style>
.emb { display: grid; grid-template-columns: 1.2fr 40px 0.9fr 40px 1.2fr; align-items: center; gap: 6px; }
.earr { font-size: 30px; text-align: center; color: var(--green); font-weight: 700; }
.model { border: 2.5px solid var(--slate); border-radius: 10px; padding: 14px; text-align: center; font-size: 21px; }
.vec { border: 2.5px dashed var(--green); border-radius: 10px; padding: 12px 14px; display: grid; gap: 6px; }
.vec .mono { font-size: 18px; }
.vec b { font-size: 21px; }
.embn p { font-size: 22px; }
</style>

<!--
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
-->

---
layout: default
---

<div class="sec i">04 · Document indexing</div>

# Cosine Similarity for Vector Search

<p class="sub">Cosine similarity compares directions; the closest directions match best.</p>

<div class="cols sim mid">
  <div class="cosw"><CosineAngle /></div>
  <div class="simtext">
    <div class="panel"><p><b>Same direction</b>: cosine near 1, a strong match. <b>At right angles</b>: near 0, low similarity.</p></div>
    <div class="panel"><p><b>Vector magnitude is ignored.</b> A longer vector pointing the same way scores the same.</p></div>
    <div class="panel"><p>Each vector is stored with its <b>passage text and metadata</b>.</p></div>
    <p class="cap">Two-dimensional illustration with illustrative values; the real vectors have 1,024 dimensions.</p>
  </div>
</div>

<style>
.sim { grid-template-columns: 1.25fr 1fr; gap: 24px; }
.cosw { width: 100%; }
.simtext { display: grid; gap: 12px; }
.simtext .panel p { font-size: 20px; }
</style>

<!--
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
-->

---
layout: default
---

<div class="sec i">04 · Document indexing</div>

# Why Amazon S3 Vectors?

<p class="sub">An owned index. S3 Vectors for cost and operations.</p>

<table class="t i tight vs">
<thead><tr><th style="width:15%">Criterion</th><th style="width:29%">S3 Vectors <span class="ok">selected</span></th><th style="width:28%">OpenSearch Serverless</th><th>Aurora pgvector</th></tr></thead>
<tbody>
<tr><td>Operations</td><td>No cluster to run</td><td>Managed capacity units</td><td>A database to operate</td></tr>
<tr><td>Cost</td><td>Per use; no idle floor</td><td>Standing cost while idle</td><td>A cost floor</td></tr>
<tr><td>Retrieval</td><td>Vector + keyword (added later)</td><td>Vector and keyword</td><td>Vector; keyword by SQL</td></tr>
<tr><td>Constraints</td><td>Metadata limits; some index settings fixed at creation</td><td colspan="2">Not assessed in the same detail</td></tr>
</tbody>
</table>

<p class="note mt-s">A Managed Knowledge Base would not use our own index (D-149). The three stores were not benchmarked.</p>

<style>.vs td { font-size: 20px; padding: 8px; } .vs th { font-size: 15px; }</style>

<!--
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
-->

---
layout: default
---

<div class="sec i">04 · Document indexing</div>

# Document Changes and Index Updates

<p class="sub">Only changed documents are rewritten. An ingestion job indexes the staged files.</p>

<p class="body">Example: a content owner edits the escalation section of a document.</p>

<div class="flow i mt-m syncf">
  <div class="st i" v-click="1"><b>1 · Detect changes</b>GitLab: compare commit SHAs. Confluence: list pages, compare versions.</div>
  <div class="ar" v-click="2"></div>
  <div class="st i" v-click="2"><b>2 · Write changed documents</b>Unchanged bytes are never rewritten.</div>
  <div class="ar" v-click="3"></div>
  <div class="st i" v-click="3"><b>3 · Remove deleted documents</b>From S3 <span class="ok">tested</span>; from the index by the next job <span class="no">untested</span></div>
  <div class="ar" v-click="4"></div>
  <div class="st i" v-click="4"><b>4 · Index, then record</b>IngestSource runs the job, then records the last complete sync.</div>
</div>

<p class="note mt-l">A per-source lock covers the export and the indexing run. The export hands the lock over; it is never free in between.</p>

<style>.syncf .st { font-size: 18px; } .syncf .st b { font-size: 19px; }</style>

<!--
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
-->

---
layout: default
---

<div class="sec i">04 · Document indexing</div>

# Indexing Outcomes and Completion State

<p class="sub">The last-complete-sync marker advances only after a complete export and a complete ingestion job.</p>
<img class="slide-animation" src="/animations/sync-path-2.gif" alt="" aria-hidden="true">

<div class="flow i iaf">
  <div class="st i"><b>Take over, start the job</b>Knowledge Base busy: wait 300 s, check again</div>
  <div class="ar"></div>
  <div class="st i"><b>Poll every 60 s</b>until the job ends; renew the lock</div>
  <div class="ar"></div>
  <div class="st"><b>One request, one run</b>Per source and export; jobs queue up</div>
</div>

<table class="t tight mt-m iat">
<thead><tr><th style="width:38%">Job outcome</th><th>Then</th></tr></thead>
<tbody>
<tr><td><span class="ok">Complete, export complete</span></td><td>Record the last complete sync; release the lock</td></tr>
<tr><td>Complete, export incomplete</td><td>Keep the previous marker; release the lock; no email</td></tr>
<tr><td><span class="no">Failed, stopped or documents failed</span></td><td>Alert email; release the lock</td></tr>
<tr><td><span class="no">Start unresolved after 10 checks</span></td><td>Alert email; the lock stays for the Owner</td></tr>
</tbody>
</table>

<style>.iaf .st { font-size: 18px; } .iat td { font-size: 19px; }</style>

<!--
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
-->

---
layout: default
---

<div class="sec i">04 · Document indexing</div>

# Synchronisation Timeline: Exports and Indexing

<p class="sub">Exports overlap, each source sends its own request, and Bedrock ingestion jobs run one after the other.</p>

<div class="tlw"><SyncTimeline view="overlap" /></div>

<p class="cap center mt-s">Illustrative durations, not measured. The Knowledge Base runs 1 ingestion job at a time, so a second run waits.</p>

<style>.tlw { width: 900px; margin: 4px auto 0; }</style>

<!--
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
-->

---
layout: default
---

<div class="sec i">04 · Document indexing</div>

# Synchronisation Scheduling and Index Freshness

<p class="sub">Two scheduled runs a day do not guarantee a fresh index twice a day: a held lock makes later runs skip the source.</p>

<div class="tlw"><SyncTimeline view="freshness" /></div>

<p class="cap center mt-s">Illustrative scenario from the configured timings. These are configuration values; none of them measures freshness on its own.</p>

<style>.tlw { width: 900px; margin: 4px auto 0; }</style>

<!--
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
-->

---
layout: default
---

<div class="sec i">04 · Document indexing</div>

# Synchronisation Failure Handling

<p class="sub">Only a complete export and a complete job advance the marker.</p>

<table class="t tight fail">
<thead><tr><th style="width:24%">Path</th><th>Outcome</th><th style="width:16%">Marker</th></tr></thead>
<tbody>
<tr><td><span class="ok">Complete</span></td><td>Export and indexing succeed <span class="note">(job: dev; marker: simulator)</span></td><td>advances</td></tr>
<tr><td>Partial export</td><td>New and previous document versions can coexist <span class="note">(simulator)</span></td><td>kept</td></tr>
<tr><td>Source fails</td><td>Source stops and an alarm fires <span class="note">(simulator)</span></td><td>kept</td></tr>
<tr><td><span class="no">Indexing job fails</span></td><td>What the index keeps is unknown <span class="badge r">not tested live</span></td><td>kept</td></tr>
<tr><td>Start unresolved</td><td>Alert sent; lock stays for the Owner <span class="note">(simulator)</span></td><td>kept</td></tr>
</tbody>
</table>

<div class="cols c2 mt-s fresh">
  <div class="panel r"><b>22 h</b> without a complete sync → freshness alarm</div>
  <div class="panel r"><b>Over 48 h or unknown age</b> → API marks the index stale; Backstage shows a warning</div>
</div>

<style>.fail td { font-size: 19px; padding: 5px 8px; } .fail th { font-size: 14px; } .fresh .panel { font-size: 18px; }</style>

<!--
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
-->
