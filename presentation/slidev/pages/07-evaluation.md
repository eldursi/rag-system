---
layout: default
---

<div class="sec">07 · Evaluation and demonstration</div>

# Evaluation Approach

<p class="sub">A wrong answer can come from one stage or several; evaluation must show where.</p>

<div class="diag">
  <div class="dg"><span class="dn">1</span><b>Source coverage</b><span>Is the page in an approved scope?</span><em class="st-not stat">not measured</em></div>
  <div class="dg"><span class="dn">2</span><b>Indexing</b><span>Was it indexed successfully?</span><em class="st-dev stat">21 of 21 sample pages</em></div>
  <div class="dg"><span class="dn">3</span><b>Retrieval</b><span>Did the right passage reach the model?</span><em class="st-not stat">one comparison; no scorer</em></div>
  <div class="dg"><span class="dn">4</span><b>Generation</b><span>Is the answer correct and complete?</span><em class="st-not stat">judge, report-only</em></div>
  <div class="dg"><span class="dn">5</span><b>Citation support</b><span>Does each cited page support its claim?</span><em class="st-not stat">only: expected page cited</em></div>
  <div class="dg"><span class="dn">6</span><b>Refusal</b><span>Refuses when it should, and only then?</span><em class="st-dev stat">3 refusal cases</em></div>
</div>

<div class="cols c2 mt-m diagn">
  <div class="warn">Today a failed case cannot tell a retrieval miss (3) from a generation miss (4). A better model cannot fix a passage that never arrived.</div>
  <div class="panel"><b>Separately:</b> does the architecture work? Security and operational behaviour are tested by local automated and architecture tests, and by live checks in development.</div>
</div>

<style>
.diag { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px 22px; }
.dg { border: 2px solid var(--blue); border-radius: 10px; padding: 6px 10px; display: grid; grid-template-columns: auto 1fr; align-items: center; column-gap: 8px; row-gap: 2px; position: relative; }
.dg span:not(.dn), .dg .stat { grid-column: 1 / span 2; }
.dg + .dg::before { content: "→"; position: absolute; left: -18px; top: 26px; font-weight: 800; color: var(--blue); font-size: 16px; }
.dg:nth-child(4)::before { content: none; }
.dg b { font-size: 18px; } .dg span:not(.dn) { font-size: 15.5px; line-height: 1.3; }
.dg .stat { font-style: normal; font-size: 13px; justify-self: start; margin-top: 4px; }
.dn { width: 24px; height: 24px; border-radius: 50%; background: var(--blue); color: #fff; font-weight: 800; font-size: 14px; display: flex; align-items: center; justify-content: center; }
html.dark .dn { color: #0b1520; }
.diagn .warn, .diagn .panel { font-size: 18px; }
</style>

<!--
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
-->

---
layout: default
---

<div class="sec">07 · Evaluation and demonstration</div>

# Evaluation Method and Pass Marks

<p class="sub">Each case defines a question with its expected source and answer; the current pass marks are placeholders.</p>

<div class="cols evm">
  <div>
    <div class="k">One evaluation case</div>
<pre class="codebox mono">id: "ce2"
category: "exact-identifier"
query: "what does IDN-388 change?"
expectSource: "…/Auth+token+lifetimes"
expectAnswerContains: "revokes"</pre>
    <table class="t tight mt-s enf"><tbody>
<tr><td><span class="ok">decides pass</span></td><td><span class="mono">expectSource</span> cited, or <span class="mono">shouldRefuse</span> refused; with judges, faithfulness above 0.75</td></tr>
<tr><td>report-only</td><td><span class="mono">expectAnswerContains</span> as the judge's reference; correctness and relevance scores</td></tr>
</tbody></table>
  </div>
  <div>
    <div class="k">Acceptance rule, per category</div>
    <table class="t tight">
    <thead><tr><th>Category</th><th class="num">Cases</th><th class="num">Pass mark</th></tr></thead>
    <tbody>
    <tr><td>Factual</td><td class="num">15</td><td class="num">0.8</td></tr>
    <tr><td>Exact identifier</td><td class="num">8</td><td class="num">0.9</td></tr>
    <tr><td>Refusal</td><td class="num">3</td><td class="num">1.0</td></tr>
    <tr><td>Multi-hop<br><span class="note">facts from more than one page</span></td><td class="num">2</td><td class="num">0.6</td></tr>
    </tbody>
    </table>
    <p class="note mt-s">Share of passing cases. <b>Placeholders: they block no release.</b></p>
  </div>
</div>

<style>
.evm { grid-template-columns: 1fr 1fr; gap: 30px; }
.evm td { font-size: 19px; }
.evm .enf td { font-size: 15.5px; padding: 3px 6px; }
</style>

<!--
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
-->

---
layout: default
---

<div class="sec">07 · Evaluation and demonstration</div>

# Development Results

<p class="sub">Shown on invented sample pages; company-document quality unmeasured.</p>

<table class="t tight dev">
<thead><tr><th style="width:21%">Area</th><th>Current evidence</th><th style="width:19%">Status</th></tr></thead>
<tbody>
<tr><td>Automated tests</td><td>Local run for this review: 1,758 passed, 2 skipped, 0 failed (4 suites)</td><td><span class="badge a">all suites pass</span></td></tr>
<tr><td>Live checks</td><td>Earlier run against the deployed development system: 57 of 63 passed; 6 below</td><td><span class="badge a">shown in dev</span></td></tr>
<tr><td>Indexing</td><td>21 of 21 sample pages, loaded by hand, not synced from sources</td><td><span class="badge a">shown in dev</span></td></tr>
<tr><td>Retrieval quality</td><td>Ranking comparison on 25 sample cases</td><td><span class="badge a">shown in dev</span></td></tr>
<tr><td>Answer quality</td><td>Judges on sample cases; 1 company reference answer</td><td><span class="badge r">not yet validated</span></td></tr>
</tbody>
</table>

<div class="k mt-s">The 6 live checks that did not pass, and their disposition</div>
<div class="six">
  <p><span class="ok">fixed</span> citations had no usable links (D-163)</p>
  <p><span class="ok">setup</span> placeholder URL in the test environment</p>
  <p><span class="ok">setup</span> test harness without a trusted origin</p>
  <p><span class="ok">docs corrected</span> claimed alarm for oversized metadata</p>
  <p><b>known limit</b> restore by S3 version delete not re-indexed</p>
  <p><span class="no">open</span> masking test refused by grounding (0.47)</p>
</div>

<style>.dev td { font-size: 17px; padding: 3px 8px; } .six { display: grid; grid-template-columns: 1fr 1fr; gap: 2px 24px; } .six p { font-size: 16px; margin: 0; }</style>

<!--
This is what has actually been demonstrated, and the subtitle sets its boundary: invented sample pages, in the development account. Answer quality on company documents is unmeasured.

There are two kinds of software evidence here, from two different runs. The automated tests are a local run I did for this review: 1,758 passed across the four suites, 2 skipped, none failed. That runs on a laptop, against code, not against AWS. The live checks are an earlier run against the deployed development system: 57 of 63 passed.

*(Point to the lower list.)* The six that did not pass each have a disposition. One was a real defect, citations without usable links, and it is fixed. Two were setup problems in the test tooling. One was a documentation error: the docs claimed an alarm for oversized metadata files that does not exist; the docs are corrected and the silent skip stays a known limit. One is operational: restoring a page by deleting an S3 object version is not re-indexed, which needs a runbook step. And one is open: the masking test was refused by the grounding check with a score of 0.47, so masking of sensitive data in a live answer is configured but not yet shown.

On indexing, all 21 sample pages are indexed, but I want to be exact about how they got there. They were loaded into the bucket by the deployment and by hand, and indexed by an ingestion job started by hand. The development account has no source configured, so no scheduled sync from GitLab or Confluence has run there. Simulated workflow tests, indexing the sample corpus, and a real synchronisation are three different things, and only the first two have happened.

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
-->

---
layout: default
---

<div class="sec">07 · Evaluation and demonstration</div>

# Evaluation Priorities

<p class="sub">Evaluation work ordered by the risk or decision it informs; most needs new cases, a scorer or a redeploy.</p>

<table class="t tight eg">
<thead><tr><th class="num" style="width:5%">#</th><th style="width:27%">Activity</th><th style="width:36%">Why, and the decision it informs</th><th>Needs beyond today’s runner</th></tr></thead>
<tbody>
<tr><td class="num">1</td><td>Company reference set</td><td>Real problem solved? Real pass marks</td><td>new cases from company pages</td></tr>
<tr><td class="num">2</td><td>Real-source sync, deletion</td><td>Corpus reliability; vectors removed</td><td>a pilot test, not the runner</td></tr>
<tr><td class="num">3</td><td>Retrieval vs generation</td><td>Which component causes misses</td><td>a scorer over audit records</td></tr>
<tr><td class="num">4</td><td>Adversarial injection</td><td>Known gap; 20 planned, none written</td><td>new cases, planted pages</td></tr>
<tr><td class="num">5</td><td>Grounding threshold sweep</td><td>False refusals vs unsupported answers</td><td>a deploy per threshold</td></tr>
<tr><td class="num">6</td><td>Retrieval depth, reranking</td><td>Evidence selection; 12 not tuned</td><td>a deploy per setting</td></tr>
<tr><td class="num">7</td><td>Chunking, embedding</td><td>Foundational; rest on guidance</td><td>new data source or index</td></tr>
<tr><td class="num">8</td><td>Generation model</td><td>Quality, latency, cost; not compared</td><td>a deploy per model</td></tr>
</tbody>
</table>
<p class="cap mt-s">Proposed order; none has run. The runner has no repeat option; results so far are one or two runs.</p>

<style>.eg td { font-size: 16.5px; padding: 3px 8px; }</style>

<!--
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
-->

---
layout: default
---

<div class="sec">07 · Evaluation and demonstration</div>

# Live Demonstration

<p class="sub">A cited answer, a follow-up and a refusal, through the development API.</p>

<div class="demo">
  <div class="dq"><span class="dn">1</span>What is the on-call escalation process?<span class="badge a">cited answer</span></div>
  <div class="dq"><span class="dn">2</span>Who owns the communications?<span class="badge a">follow-up</span></div>
  <div class="dq"><span class="dn">3</span>What is the office Wi-Fi password policy for guests at the Lisbon site?<span class="badge r">refusal</span></div>
</div>

<p class="note mt-l">Development API, called through Bruno. No Backstage host yet. Invented sample pages.</p>

<style>
.demo { display: grid; gap: 14px; margin-top: 10px; }
.dq { display: flex; align-items: center; gap: 14px; border: 2px solid var(--blue); border-radius: 10px; padding: 12px 16px; font-size: 22px; font-weight: 600; }
.dq .badge { margin-left: auto; flex: none; }
.dn { flex: none; width: 32px; height: 32px; border-radius: 50%; background: var(--blue); color: #fff; display: flex; align-items: center; justify-content: center; font-weight: 800; font-size: 18px; }
html.dark .dn { color: #0b1520; }
</style>

<!--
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
-->

---
layout: default
---

<div class="sec">07 · Evaluation and demonstration</div>

# Recorded Demonstration: Cited Answer

<p class="sub">The escalation question, from a recorded development test.</p>

<div class="rec">
  <div class="rq">What is the on-call escalation process?</div>
  <div class="ra">
    <p>The on-call escalation process depends on the context:</p>
    <p><b>For the Payments team specifically:</b> If neither the primary nor the secondary on-call engineer answers within 20 minutes, page the Payments engineering manager, Helen Byrne.</p>
    <p><b>For general incidents:</b> The escalation path is: On-call engineer → team lead → incident commander (IC) → VP Engineering (SEV1 only). The IC owns communications while engineers own the fix.</p>
    <p><b>For SEV1 incidents with external vendors:</b> If Northwind Payments does not answer within 30 minutes during a SEV1, call their duty manager on the number in the shared vault entry.</p>
  </div>
  <div class="rs"><b>Sources</b> <span>Payments on-call rota · Confluence</span><span>Incident Response Runbook · GitLab</span><span>Payment vendor contacts · Confluence</span></div>
</div>

<style>
.rec { border: 2px solid var(--blue); border-radius: 12px; padding: 12px 18px; }
.rq { font-size: 20px; font-weight: 700; border-bottom: 1px solid var(--line); padding-bottom: 6px; margin-bottom: 8px; }
.ra p { font-size: 19px; line-height: 1.38; margin-bottom: 6px; }
.rs { display: flex; flex-wrap: wrap; gap: 6px 16px; font-size: 16px; margin-top: 6px; }
.rs span { color: var(--blue); text-decoration: underline; }
</style>

<div class="src">Trace ee667d28 · 3.2 s · sample corpus</div>

<!--
This is the recorded fallback for the first question, from a development test. The answer draws on three pages from both sources: the Payments on-call rota and the payment vendor contacts in Confluence, and the Incident Response Runbook in GitLab. Each statement traces to one of them. The names and numbers come from the invented sample corpus.

The thing to notice is that it combined several documents into one structured answer, which is the behaviour the payment question needs, on a smaller scale.

*(If the live demonstration worked, you should not be on this slide: press g, 59, Enter.)*

**If useful:**
- The general escalation path was checked line by line against the runbook; the Payments lines against the sample Confluence pages (20 minutes, the named manager; the vendor's 30 minutes and the vault entry).
- 3.2 seconds end to end in development.

**Reference (not spoken):**
- Trace ee667d28, 3 citations, 21-page corpus. The vault path is shortened on the slide.
Sources: .claude/reports/dev-answers-2026-11-30/q-escalation-21.json (trace ee667d28); .claude/reports/dev-answers-2026-11-30/README.md.
-->

---
layout: default
---

<div class="sec">07 · Evaluation and demonstration</div>

# Recorded Demonstration: Follow-up and Refusal

<p class="sub">The follow-up and the refusal, from recorded development tests.</p>

<div class="cols c2 rec2">
  <div class="rec">
    <div class="rq">Who owns the communications? <span class="badge a">follow-up</span></div>
    <p class="ra2">According to the Incident Response Runbook, the <b>incident commander (IC) owns communications</b> during an incident. The engineers own the fix.</p>
    <div class="rs"><b>Source</b> <span>Incident Response Runbook · GitLab</span></div>
  </div>
  <div class="rec refu">
    <div class="rq">What is the office Wi-Fi password policy for guests at the Lisbon site?</div>
    <p class="ra2">I couldn't find an answer to this in the docs.</p>
    <div class="rs"><b class="no">no sources</b></div>
  </div>
</div>

<style>
.rec2 { gap: 22px; }
.rec { border: 2px solid var(--blue); border-radius: 12px; padding: 12px 16px; }
.rec.refu { border: 2px dashed var(--amber); }
.rq { font-size: 19px; font-weight: 700; border-bottom: 1px solid var(--line); padding-bottom: 6px; margin-bottom: 10px; }
.ra2 { font-size: 22px; line-height: 1.4; }
.rs { display: flex; flex-wrap: wrap; gap: 6px 14px; font-size: 16px; margin-top: 12px; }
.rs span { color: var(--blue); text-decoration: underline; }
</style>

<div class="src">Traces 9ff10618 (2.6 s) and 9c68d541 (1.8 s) · sample corpus</div>

<!--
On the left, the follow-up. The system rewrote "Who owns the communications?" using the earlier question, retrieved the escalation passage with hybrid search, and answered with one source: the incident commander owns communications, the engineers own the fix. The page says "comms", the question says "communications"; this recording used hybrid search, so it shows the combined search finding the passage, not semantic search on its own.

On the right, the refusal: nothing supports an answer, so the fixed sentence comes back with no sources.

Together these are the three behaviours the design promises: an answer drawn from several cited documents, a follow-up understood in context, and a refusal instead of a guess. What they cannot show is quality on company documents. That is the subject of the last section.

*(Press the right arrow to slide 59.)*

**If useful:**
- Both were single recorded runs: 2.6 seconds for the follow-up, 1.8 seconds for the refusal.

**Reference (not spoken):**
- Follow-up trace 9ff10618; refusal trace 9c68d541, audit step no-evidence, 12 passages retrieved and none cited.
Sources: .claude/reports/dev-answers-2026-11-30/q-comms-21.json (trace 9ff10618); q-lisbon.json and audit-lisbon.json (trace 9c68d541).
-->
