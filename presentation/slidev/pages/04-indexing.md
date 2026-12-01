---
layout: default
---

<div class="sec i">04 · Document indexing</div>

# Document Indexing Architecture

<p class="sub">A Bedrock ingestion job chunks and embeds documents into the index.</p>

<div class="awsw"><AwsArch focus="index" /></div>

<!--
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
-->

---
layout: default
---

<div class="sec i">04 · Document indexing</div>

# Document Chunking Strategy

<p class="sub">Semantic chunking cuts at changes in topic, not at fixed lengths.</p>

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

<p class="cap center mt-s">Illustrative boundaries · at most 512 tokens a passage · not benchmarked on company documents</p>

<table class="t tight mt-s chk">
<thead><tr><th style="width:18%">Strategy</th><th style="width:38%">Benefit</th><th>Trade-off</th></tr></thead>
<tbody>
<tr><td>Fixed-size</td><td>Simple, predictable passage lengths</td><td>Can split related content; rejected by the owner</td></tr>
<tr class="chosen"><td>Semantic</td><td>Boundaries follow changes in meaning</td><td>More processing; quality depends on its settings</td></tr>
<tr><td>Hierarchical</td><td>Links passages to wider context</td><td>More complex; AWS advises against on S3 Vectors</td></tr>
</tbody>
</table>


<style>
.chunks { gap: 30px; }
.doc { display: grid; gap: 8px; }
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
- Evidence type: external guidance, not compared. Evaluation priority 7 on slide 55 proposes the comparison on the company set.
- Sources: infra/constructs/s3-vectors-kb-construct.ts:222-223; ADR-0021:24-30; D-128 (docs/decision-log.md:1655-1659); D-22.
-->

---
layout: default
---

<div class="sec i">04 · Document indexing</div>

# Text Embeddings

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
- Evidence type: default plus constraint (EU availability); no alternatives on record. Revisit: "if measurements show a failure"; slide 55 priority 7 proposes a comparison.
- Likely question: "Why 1,024 and not a smaller dimension?" No comparison is recorded; it is the default. A change needs a new index and a full re-embed.
- Sources: infra/constructs/s3-vectors-kb-construct.ts:29, 80-90; ADR-0017:35-36; docs/archive/adr/0015:38; D-22. The displayed values are illustrative: their only provenance is a commit message.
-->

---
layout: default
---

<div class="sec i">04 · Document indexing</div>

# Vector Index and Similarity Search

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

# Vector Store Selection

<p class="sub">Ownership ruled out a Managed KB; running cost chose S3 Vectors.</p>

<table class="t i tight vs">
<thead><tr><th style="width:15%">Criterion</th><th style="width:29%">S3 Vectors <span class="ok">selected</span></th><th style="width:28%">OpenSearch Serverless</th><th>Aurora pgvector</th></tr></thead>
<tbody>
<tr><td>Ownership</td><td>Vector bucket in our account</td><td>Collection in our account</td><td>Database in our account</td></tr>
<tr><td>Residency</td><td>eu-west-1</td><td>eu-west-1</td><td>eu-west-1</td></tr>
<tr><td>Retrieval</td><td>Vector + keyword (added later)</td><td>Vector and keyword</td><td>Vector; keyword by SQL</td></tr>
<tr><td>Operations</td><td>No cluster to run</td><td>Managed capacity units</td><td>A database to operate</td></tr>
<tr><td>Cost</td><td>Per use; no idle floor</td><td>Standing cost while idle</td><td>A cost floor</td></tr>
<tr><td>Constraints</td><td>Via Bedrock KB: 1 KB, 35 custom keys a vector</td><td colspan="2">Not assessed in the same detail</td></tr>
<tr><td>Migration</td><td>Dimension, metric and non-filterable keys fixed at creation: change = new index</td><td colspan="2">Not assessed in the same detail. In any store, a new embedding model or dimension means re-embedding</td></tr>
</tbody>
</table>

<p class="note mt-s"><b>Not a store but an approach:</b> a Managed Knowledge Base, where Bedrock runs the store too. Closed: the index would not be ours (D-149).</p>

<style>.vs td { font-size: 17px; padding: 3px 8px; } .vs th { font-size: 15px; }</style>

<!--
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
-->

---
layout: default
---

<div class="sec i">04 · Document indexing</div>

# Synchronising Changed Documents

<p class="sub">On each scheduled run, only changed documents are rewritten and re-indexed; deleted documents are designed to leave the index.</p>

<p class="body">Example: a content owner edits the escalation section of a document.</p>

<div class="flow i mt-m syncf">
  <div class="st i" v-click="1"><b>1 · Detect changes</b>GitLab: compare commit SHAs. Confluence: list pages, compare versions.</div>
  <div class="ar" v-click="2"></div>
  <div class="st i" v-click="2"><b>2 · Write changed documents</b>Unchanged bytes are never rewritten.</div>
  <div class="ar" v-click="3"></div>
  <div class="st i" v-click="3"><b>3 · Remove deleted documents</b>From S3 <span class="ok">tested</span>; from the index by the next job <span class="no">untested</span></div>
  <div class="ar" v-click="4"></div>
  <div class="st i" v-click="4"><b>4 · Index, then record</b>IngestAll runs the job, then records the last complete sync.</div>
</div>

<p class="note mt-l">Per-source locks in DynamoDB stop two exports, or an export and an indexing job, running on the same source at once.</p>

<style>.syncf .st { font-size: 18px; } .syncf .st b { font-size: 19px; }</style>

<!--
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
-->

---
layout: default
---

<div class="sec i">04 · Document indexing</div>

# IngestAll Workflow

<p class="sub">The last-complete-sync marker advances only after a complete export and a complete ingestion job.</p>

<div class="flow i iaf">
  <div class="st i"><b>Start the ingestion job</b>Knowledge Base busy: retry, then skip the source</div>
  <div class="ar"></div>
  <div class="st i"><b>Poll every 60 s</b>until the job ends</div>
  <div class="ar"></div>
  <div class="st"><b>Next source</b>GitLab, then Confluence</div>
</div>

<table class="t tight mt-m iat">
<thead><tr><th style="width:38%">Job outcome</th><th>Then</th></tr></thead>
<tbody>
<tr><td><span class="ok">Complete, export complete</span></td><td>Record the last complete sync; release the lock</td></tr>
<tr><td>Complete, export incomplete</td><td>Keep the previous marker; release the lock</td></tr>
<tr><td><span class="no">Failed, stopped or documents failed</span></td><td>Alert email; release the lock</td></tr>
<tr><td><span class="no">Outcome unknown</span></td><td>Alert email; keep the lock until it expires (24 h 30 min)</td></tr>
</tbody>
</table>

<style>.iaf .st { font-size: 18px; } .iat td { font-size: 19px; }</style>

<!--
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
-->

---
layout: default
---

<div class="sec i">04 · Document indexing</div>

# Synchronisation Over Time

<p class="sub">Two scheduled runs a day do not guarantee a fresh index twice a day: a held lock makes later runs skip the source.</p>

<div class="tlw"><SyncTimeline /></div>

<p class="cap center mt-s">Illustrative scenario from the configured timings. These are configuration values; none of them measures freshness on its own.</p>

<style>.tlw { width: 900px; margin: 4px auto 0; }</style>

<!--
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
-->

---
layout: default
---

<div class="sec i">04 · Document indexing</div>

# Synchronisation Failure Handling

<p class="sub">Only a complete export and a complete job advance the marker.</p>

<table class="t tight fail">
<thead><tr><th style="width:20%">Path</th><th style="width:44%">What happens to the documents and the index</th><th style="width:12%">Marker</th><th>Evidence</th></tr></thead>
<tbody>
<tr><td><span class="ok">Normal</span></td><td>Changed documents written; job completes with no failed documents</td><td>advances</td><td>job: dev · marker: simulator</td></tr>
<tr><td>Partial export</td><td>Unlisted scopes keep their documents; written changes are indexed; the rest stay at their previous version</td><td>kept</td><td>unit and simulator tests</td></tr>
<tr><td>Source fails</td><td>Expired token, lost lock or corrupt state: the source stops, the lock is released, an alarm fires</td><td>kept</td><td>unit and simulator tests</td></tr>
<tr><td><span class="no">Indexing job fails</span></td><td>S3 already holds the new export; what the index keeps from a failed job is <b>not known</b></td><td>kept</td><td><span class="badge r">not tested live</span></td></tr>
<tr><td>Outcome unknown</td><td>Alert email; lock kept until it expires</td><td>kept</td><td>simulator test</td></tr>
</tbody>
</table>

<div class="cols c2 mt-s fresh">
  <div class="panel r"><b>22 h</b> without a complete sync → freshness alarm</div>
  <div class="panel r"><b>48 h</b> after the oldest snapshot → every answer says “These docs may be out of date.”</div>
</div>

<style>.fail td { font-size: 16.5px; padding: 3px 8px; } .fail th { font-size: 14px; } .fresh .panel { font-size: 18px; }</style>

<!--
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
-->
