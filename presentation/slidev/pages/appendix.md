---
layout: default
class: divider
---

<div class="sec">Appendix</div>

# Technical Appendix

<p class="sub">Shown only when asked.</p>

<div class="cols c2 aidx">
  <ol>
    <li>Requirements traceability</li>
    <li>Guardrail settings</li>
    <li>Options ruled out</li>
    <li>Question limit, budget and alerts</li>
    <li>MCP test gateway</li>
  </ol>
  <ol start="6">
    <li>Feedback flow</li>
    <li>Requests per question</li>
    <li>Alarms</li>
    <li>Status by dimension</li>
  </ol>
</div>

<style>.aidx li { font-size: 20px; margin: 4px 0; } .aidx ol { padding-left: 1.6em; }</style>

<!--
I keep these slides back for questions. Each one gives the detail behind a point in the main deck, so I only open one when someone asks for it.

**Reference (not spoken):**
- Navigation: press g, type the slide number, press Enter. Before you jump, note the slide you came from; return with g and that number. ↓ and ↑ move a whole slide, skipping the click steps.
- Map: A1 traceability, A2 guardrail settings, A3 options ruled out, A4 question limit and budget, A5 MCP test gateway, A6 feedback flow, A7 requests per question, A8 alarms and A9 status by dimension. ExportSource and IngestSource appear in the main narrative.
- Close the review on slide 83, not here.
-->


---
layout: default
---

<div class="sec">A1 · Appendix</div>

# Requirements Traceability

<p class="sub">Each requirement maps to a response; most carry an open question.</p>

<table class="t tight trc">
<thead><tr><th style="width:24%">Requirement</th><th style="width:40%">Architectural response</th><th>Open question</th></tr></thead>
<tbody>
<tr><td>GitLab and Confluence</td><td>Custom exporters on one engine</td><td>No real-source sync yet</td></tr>
<tr><td>Approved corpus only</td><td>Approval per scope; allow lists</td><td>No approval recorded</td></tr>
<tr><td>Sync scheduled twice a day</td><td>Schedule, markers, stale warning</td><td>A held lock skips runs</td></tr>
<tr><td>Cited answer or refusal</td><td>Numbered passages; three checks</td><td>0.7 uncalibrated; completeness</td></tr>
<tr><td>EU residency</td><td>eu-west-1 stacks; EU profiles only</td><td>External clients such as MCP</td></tr>
<tr><td>Bounded cost</td><td>Daily limit, spend stop, single pass</td><td>Production cost model</td></tr>
<tr><td>Ask inside Backstage</td><td>Frontend and backend plugins; one API</td><td>No Backstage host yet</td></tr>
<tr><td>Coding tools (future)</td><td>MCP over the same API</td><td>Identity and governance</td></tr>
</tbody>
</table>

<style>.trc td { font-size: 18px; padding: 4px 10px; }</style>

<!--
This is the check I used to make sure nothing in the requirements was left without a design response. Every requirement has one. The right-hand column is what still needs evidence or a decision, and most rows have something there: that is the current state of a system validated only on sample pages.

**Reference (not spoken):**
- Register IDs per row: real-source sync (no ID; requirements traceability, register section 5); approval (SEC-04); freshness (SYNC-01, SYNC-02); cited answer or refusal (EVAL-01); EU residency (DATA-04); cost (OPS-04); Backstage (DX-01); coding tools (DX-02, DATA-04).
- Likely question: "Is anything built that no requirement asked for?" Two features: the reranker (supported, off) and the exact-identifier "related pages" list. Both are low-risk and documented.
- Likely question: "Are these requirements signed off?" They were drafted from the code and the decision log and reviewed by me; no formal sign-off is recorded.

Sources: docs/system/functional-requirements.md; docs/system/non-functional-requirements.md; the slides of sections 03 to 08.
-->


---
layout: default
---

<div class="sec a">A2 · Appendix</div>

# Bedrock Guardrail Configuration

<p class="sub">One guardrail on the model call; a second one checks grounding.</p>

<table class="t tight gs">
<thead><tr><th style="width:32%">Policy</th><th>Setting</th><th style="width:18%">Applies to</th></tr></thead>
<tbody>
<tr><td>Content filters</td><td>Sexual, hate: HIGH · violence, insults, misconduct: MEDIUM · block</td><td>Question</td></tr>
<tr><td>Prompt attack</td><td>HIGH · block</td><td>Question</td></tr>
<tr><td>Sensitive information</td><td>6 types · mask</td><td>Draft</td></tr>
<tr><td>Contextual grounding</td><td>Threshold 0.7 · block (separate guardrail)</td><td>Draft and passages</td></tr>
<tr><td>Denied topics</td><td><span class="no">removed: blocked 4 of 18 fair questions</span></td><td></td></tr>
<tr><td>Word filters, Automated Reasoning</td><td>not used</td><td></td></tr>
</tbody>
</table>

<style>.gs td { font-size: 18px; padding: 2px 10px; }</style>

<p class="note mt-s">A blocked question returns “I can't help with this request.” A grounding refusal returns “I couldn't find an answer to this in the docs.”</p>

<!--
These are the exact guardrail settings. One guardrail sits on the answer-generation call: it screens the question with the content and prompt-attack filters, and it masks six sensitive-data types in the draft. A second guardrail runs the grounding check on its own, at 0.7. The masking is configured; we have not yet seen it mask a value in a live answer.

**Reference (not spoken):**
- Masked types: addresses, passwords, AWS access keys, AWS secret keys, card numbers, UK National Insurance numbers. Names, emails and phone numbers are deliberately not masked: contact details are a legitimate answer from a runbook.
- Live masking: the one live test was refused by the grounding check (score 0.47), so masking is configured, not demonstrated (slide 68).
- The guard content is the question only, not the retrieved passages.
- No guardrail on the follow-up rewrite or the non-answer check (SEC-03): same EU profile and Region, not the same protection.
- Denied topics: the trial measured false blocks (4 of 18 fair questions, 1 of 4 held out); it did not measure what they would have prevented.
- 0.7 is a provisional configured threshold, not calibrated (ADR-0008); a change cuts a new guardrail version and needs a deploy.

Sources: infra/constructs/query-guardrails.ts:17-28, 83, 111-120 (INPUT_CONTENT_FILTERS, OUTPUT_PII_ENTITIES); GUARDRAIL_BLOCK_TEXT and REFUSAL_TEXT in src/modules/answering/answer-policy.ts; ADR-0008; D-155; NFR-SEC-17.
-->


---
layout: default
---

<div class="sec">A3 · Appendix</div>

# Architectural Alternatives Considered

<table class="t tight">
<thead><tr><th style="width:28%">Tried or weighed</th><th>What happened</th><th style="width:24%">Decision</th></tr></thead>
<tbody>
<tr><td>Managed Knowledge Base</td><td>Cannot use our own vector bucket</td><td>Closed (D-149)</td></tr>
<tr><td>Denied topics</td><td>Still blocked 4 of 18 fair questions after tuning</td><td>Removed (D-155)</td></tr>
<tr><td>Our own LLM judge</td><td>Caught no fault the AWS judges missed</td><td>Dropped (D-155)</td></tr>
<tr><td>Fine-tuning</td><td>Poorly suited to changing facts; no page to cite</td><td>Retrieval instead</td></tr>
<tr><td>Fixed-size chunks</td><td>Boundaries ignore topic changes</td><td>Semantic (D-128)</td></tr>
<tr><td>Sonnet 4.5</td><td>Marked Legacy on Bedrock</td><td>Haiku 4.5 (D-45)</td></tr>
<tr><td>Our Confluence converter</td><td>Could not render macros</td><td>Rendered HTML (D-126)</td></tr>
<tr><td>A Confluence change feed</td><td>None reports deletions; webhooks need a Forge app</td><td>Full listing (D-211)</td></tr>
<tr><td>RetrieveAndGenerate</td><td>No hybrid search on S3 Vectors</td><td>Converse (D-203)</td></tr>
</tbody>
</table>

<style>.slidev-layout table.t td { font-size: 18px; }</style>

<!--
These are the options we tried or weighed and then set aside, with the decision record for each. They rest on different kinds of evidence: denied topics were measured in a trial; the Confluence converter failed in use; RetrieveAndGenerate and the Managed Knowledge Base fell to platform constraints; the others are judgements.

**Reference (not spoken):**
- Evidence type per row: Managed KB (owner decision, ownership of the index); denied topics (small quantitative trial, false blocks only); own LLM judge (caught no fault the AWS judges missed); fine-tuning (engineering judgement, no ADR); fixed-size chunks (rejected in favour of AWS guidance, not benchmarked); Sonnet 4.5 (availability: Legacy in the EU); our converter (observed functional failure, macros lost; the converter was replaced, Confluence now renders the HTML export view); Confluence change feed (constraint: no deletions reported); RetrieveAndGenerate (constraint: no hybrid search on S3 Vectors).
- Likely question: "Was the Managed KB ruled out on cost or quality?" Neither; on ownership of the index (D-149). Treat it as closed unless the ownership requirement changes.

Sources: docs/decision-log.md (each entry named on the slide); docs/archive/research/denied-topics-trial-2026-11-25.md.
-->


---
layout: default
---

<div class="sec">A4 · Appendix</div>

# Question Limit, Budget and Alerts

<p class="sub">The limit acts on the next question; the budget acts only when billing data arrives.</p>
<img class="slide-animation" src="/animations/cost-timeline.gif" alt="" aria-hidden="true">

<CapTimeline />

<!--
The daily limit counts questions and returns 429 from the first question over the limit, until midnight UTC.

The budget depends on billing data, which arrives hours late, so spend continues until that data lands; then it sets the spend stop. Neither control stops ingestion or storage.

**Reference (not spoken):**
- Values: dev 40 questions a day and 84 USD a month; proposed production 125 a day and 263 USD a month. The spend stop stays set until an operator resets it.
- The cost-allocation tag `project=rag-system` scopes both budgets to this project; the cost cap is org-wide, with no per-team cost logic (ADR-0005).
- In mode `none`, any caller who finds the URL can spend the shared daily limit (SEC-01).
- Production cost modelling is outstanding (OPS-04); 1.17 USD is one month of development spend, not a production figure.

Sources: DEFAULT_DAILY_CAP in contracts/query-settings.ts; DEFAULT_MONTHLY_BUDGET_USD in infra/config.ts; deployment/production.json; ADR-0007.
-->


---
layout: default
---

<div class="sec">A5 · Appendix</div>

# MCP Test Gateway Detail

<p class="sub">A test gateway lets AI coding tools call the same API; it is not deployed at present.</p>
<img class="slide-animation" src="/animations/mcp-route-appendix.gif" alt="" aria-hidden="true">

<McpRoute />

<div class="cols c3 mt-m mcpn">
  <div class="panel"><b>Cursor</b><p>Not tested. One other client received a cited answer.</p></div>
  <div class="panel r"><b>Development only</b><p>No sign-in; each answer counts toward the question limit.</p></div>
  <div class="panel"><b>Later</b><p>Move to the company gateway; remove the test gateway.</p></div>
</div>

<style>.mcpn p { font-size: 18px; } .mcpn b { font-size: 20px; }</style>

<!--
This is the test gateway I used to try the MCP route.

It runs on Amazon Bedrock AgentCore and exposes one tool, ask_the_docs, which calls the same POST /query. So every answer keeps the server-side path: retrieval, the answer checks, the configured masking (not yet shown live), the daily limit and the audit record. What it does not get is anything Backstage adds: the signed-in user, per-user limits and session identity. The gateway had no sign-in, and it is not deployed at present.

**Reference (not spoken):**
- Proven: one client connected once and received a cited answer. Cursor is not tested.
- A production build refuses the test gateway. The direction is the company gateway when it exists, then remove ours (D-207).
- To show it live: redeploy development with the MCP gateway context first.
- Open before company use (DX-02, DATA-04): client identity, approved clients, per-client limits and audit; returned content may be processed outside our EU boundary depending on the client and its model provider; whether a gateway-hosted server counts as "our own" under D-152 is for me to confirm.

Sources: D-162; D-207; infra/constructs/mcp-gateway-construct.ts; docs/connect-ai-coding-tool.md.
-->


---
layout: default
clicks: 5
---

<div class="sec">A6 · Appendix</div>

# Feedback Flow

<p class="sub">Built; deployed in development; email delivery not yet proven.</p>

<FeedbackFlow :step="$clicks" />

<!--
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
-->


---
layout: default
---

<div class="sec a">A7 · Appendix</div>

# AWS Service Calls per Question

<p class="sub">A single retrieval pass still makes several requests, of three different kinds.</p>

<table class="t tight">
<thead><tr><th style="width:32%">Case</th><th class="num">Embedding<br><span class="note">Titan V2</span></th><th class="num">Generation<br><span class="note">Converse, Haiku</span></th><th class="num">Grounding<br><span class="note">guardrail</span></th></tr></thead>
<tbody>
<tr><td>First question, answered</td><td class="num">1</td><td class="num">2</td><td class="num">1</td></tr>
<tr><td>Follow-up, answered</td><td class="num">1</td><td class="num">3</td><td class="num">1</td></tr>
<tr><td>Refused at citation check</td><td class="num">1</td><td class="num">1 (+1)</td><td class="num">0</td></tr>
<tr><td>Blocked by the guardrail</td><td class="num">1</td><td class="num">1 (+1)</td><td class="num">0</td></tr>
<tr><td>No passages retrieved</td><td class="num">1</td><td class="num">0 (+1)</td><td class="num">0</td></tr>
</tbody>
</table>

<p class="note mt-m">Generation: answer and non-answer check; a follow-up adds the rewrite, shown as (+1). Plus one S3 Vectors query per question. The question limit counts one per question.</p>

<!--
A single retrieval pass is not a single model call. A first question that is answered makes four Bedrock requests: one embedding with Titan V2, two Converse calls to Haiku (the answer and the non-answer check) and one ApplyGuardrail grounding check. A follow-up adds one more Converse call, the rewrite. Refusals stop early: a draft that cites nothing, or a question the guardrail blocks, never reaches grounding or the non-answer check.

**Reference (not spoken):**
- Plus one S3 Vectors `QueryVectors` per question. The question limit counts one unit per question, whatever the number of calls.
- The rewrite and the non-answer check run on the non-answer check model when one is configured, otherwise the main model; neither has a guardrail (SEC-03).
- The reranker, when switched on, adds one Rerank call in eu-central-1, because eu-west-1 has none; it is off by default.
- The non-answer check fails open: if it is unavailable, the answer returns and the audit record notes the outage.

Sources: src/modules/answering/answer-policy.ts:59-90; src/implementations/bedrock/converse-generation.ts:121, 152, 159, 166; src/implementations/s3vectors/hybrid-retrieval.ts:80; src/compose.ts:94-96, 129-130.
-->


---
layout: default
---

<div class="sec">A8 · Appendix</div>

# CloudWatch Alarms and Thresholds

<p class="sub">31 alarms; most fire on the first event in five minutes.</p>

<table class="t tight alm">
<thead><tr><th style="width:24%">Area</th><th class="num" style="width:10%">Alarms</th><th>Examples and thresholds</th></tr></thead>
<tbody>
<tr><td>Answering</td><td class="num">7</td><td>5xx ≥ 5 in 5 min · p95 duration ≥ 20 s · refusal rate ≥ 50 % in an hour · Bedrock throttles ≥ 5 · retrieval errors</td></tr>
<tr><td>Audit</td><td class="num">1</td><td>Audit-record delivery failure</td></tr>
<tr><td>Cost</td><td class="num">4</td><td>Question limit reached · spend stop set · budget watcher errors</td></tr>
<tr><td>Feedback</td><td class="num">1</td><td>Notifier errors</td></tr>
<tr><td>Synchronisation</td><td class="num">18</td><td>Exporter errors and duration · unlisted scopes · held-back documents · ingestion failures · run failures, timeouts, aborts · freshness after 22 h</td></tr>
</tbody>
</table>

<style>.alm td { font-size: 17px; }</style>

<!--
There are 31 alarms, and most of them sit on synchronisation, because that is where silent failure is most likely. They all notify one email topic, and its address is still a placeholder, so until it is set they fire and nobody hears.

**Reference (not spoken):**
- Counts from the RUNBOOK alarm table: 5 observability (question limit reached, permanent retrieval errors, audit delivery, refusal rate, Bedrock throttles), 4 query API, 3 cost control, 1 feedback, 8 exporter, 1 Knowledge Base ingestion failure, 4 ExportAll and 5 IngestAll, including 2 source-freshness alarms.
- These thresholds are triggers for a person to look, not service-level objectives (D-26; slide 82).
- Gaps: a skipped run because the lock is held sends no email (SYNC-01); an oversized metadata file is skipped with no alarm; whether the throttle alarm counts our Converse throttles is unverified (OPS-03).

Source: docs/RUNBOOK.md:411-450.
-->


---
layout: default
---

<div class="sec">A9 · Appendix</div>

# Implementation, Deployment and Validation Status

<p class="sub">Implementation, deployment and validation have different status.</p>

<table class="t tight sd">
<thead><tr><th style="width:34%">Part</th><th style="width:16%">Implemented</th><th style="width:24%">Deployed</th><th>Validated</th></tr></thead>
<tbody>
<tr><td>Indexing of the sample pages</td><td><span class="ok">yes</span></td><td>development</td><td>21 of 21 sample pages</td></tr>
<tr><td>Cited answers and refusals</td><td><span class="ok">yes</span></td><td>development</td><td>sample pages only</td></tr>
<tr><td>Hybrid retrieval</td><td><span class="ok">yes</span></td><td>development</td><td>25 sample cases</td></tr>
<tr><td>Real-source synchronisation</td><td><span class="ok">yes</span></td><td>no real sources connected</td><td><span class="no">no</span></td></tr>
<tr><td>Vector removal after deletion</td><td>by design</td><td>development</td><td><span class="no">no</span></td></tr>
<tr><td>Old index after a failed job</td><td>assumed</td><td>development</td><td><span class="no">no</span></td></tr>
<tr><td>API mode <span class="mono">secret-header</span></td><td><span class="ok">yes</span></td><td>not in a deployed account</td><td><span class="no">no</span></td></tr>
<tr><td>Feedback endpoint and notifier</td><td><span class="ok">yes</span></td><td>development</td><td><span class="no">email not proven</span></td></tr>
<tr><td>Reranker</td><td><span class="ok">yes</span></td><td>switched off</td><td><span class="no">no</span></td></tr>
<tr><td>Backstage plugin</td><td><span class="ok">yes</span></td><td>no company host</td><td><span class="no">no</span></td></tr>
<tr><td>MCP gateway</td><td>test gateway</td><td>removed from development</td><td>one client; Cursor not tested</td></tr>
<tr><td>Production environment</td><td>settings file</td><td><span class="no">never deployed</span></td><td><span class="no">no</span></td></tr>
</tbody>
</table>

<style>.sd td { font-size: 15px; padding: 0 8px !important; line-height: 1.35; } .sd th { font-size: 13px; }</style>

<!--
Built, deployed and validated are three separate questions, and this table answers them for each part. The pattern is that almost everything is built, much of it is deployed in development, and validation stops at the sample pages. Two rows are assumptions rather than tests: the old index serving after a failed job, and vectors leaving the index after a deletion.

**Reference (not spoken):**
- Indexing of the sample pages: the 21 pages were loaded by hand and indexed by an ingestion job started by hand. No sync from a real source has run, and the last-complete-sync marker has advanced only in the simulator tests (dev has no source configured, D-206).
- Software tests (run locally) and live checks against the deployed development system are separate evidence; neither validates answer quality on company pages.
- Masking is configured but not shown in a live answer (the one test was refused by grounding at 0.47).
- `secret-header` is implemented and unit-tested, not validated in a deployed account (SEC-01).
- Production has never been deployed and the CI pipeline has never run (OPS-02).

Sources: docs/system/system-map.md:38, 48, 55-63; docs/system/functional-requirements.md:161, 166; .claude/reports/dev-answers-2026-11-30/README.md; docs/RUNBOOK.md:264-266, 287-288; infra/retrieval-stack.ts:149, 157-159; ADR-0020; D-162; D-207; D-206.
-->

