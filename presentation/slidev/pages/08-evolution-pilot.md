---
layout: default
---

<div class="sec">08 · Evolution, limitations and operation</div>

# Engineering Knowledge Beyond Backstage

<p class="sub">An MCP gateway lets coding tools reuse the server-side retrieval and validation path; client identity and governance are still needed.</p>

<div class="mcpd">
  <div class="mc a"><b>Backstage plugin</b><span>engineers in the portal</span></div>
  <div class="ln a"></div>
  <div class="mapi"><b>POST /query</b><span>server side: retrieval · validation · masking · daily limit · audit</span></div>
  <div class="mc p"><b>Coding tools</b><span>Claude Code · Cursor · Kiro</span></div>
  <div class="gw"><b>MCP gateway</b><span>tool <span class="mono">ask_the_docs</span></span></div>
</div>

<div class="cols c3 mt-l mcps">
  <div class="panel i"><span class="stat st-dev">shown in development</span><p>Gateway without sign-in; Claude Code returned a cited answer</p></div>
  <div class="panel r"><span class="stat st-not">not tested</span><p>Cursor and Kiro</p></div>
  <div class="panel a"><span class="stat st-prop">proposed</span><p>The company gateway; the test gateway is not deployed now</p></div>
</div>

<style>
.mcpd { display: grid; grid-template-columns: 1fr 1fr 1.15fr; grid-template-rows: auto auto; gap: 14px 30px; align-items: center; }
.mc { border: 2px solid var(--blue); border-radius: 10px; padding: 10px 14px; position: relative; }
.mc.p { border-style: dotted; }
.mc b, .mapi b, .gw b { display: block; font-size: 21px; } .mc span, .mapi span, .gw span { font-size: 17px; color: var(--muted); }
.ln { height: 0; border-top: 2.5px solid var(--blue); position: relative; margin: 0 -30px; }
.ln::after, .gw::after, .mc.p::after { content: "▶"; position: absolute; color: var(--blue); font-size: 14px; }
.ln::after { right: -6px; top: -11px; }
.mc.p::after { right: -24px; top: 50%; transform: translateY(-50%); }
.gw { border: 2px dotted var(--blue); border-radius: 10px; padding: 10px 14px; position: relative; }
.gw::after { right: -24px; top: 50%; transform: translateY(-50%); }
.mapi { grid-column: 3; grid-row: 1 / span 2; border: 2.5px solid var(--blue); background: var(--tint-blue); border-radius: 10px; padding: 16px; }
.mcps p { font-size: 19px; margin-top: 6px; }
</style>

<!--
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
-->

---
layout: default
---

<div class="sec">08 · Evolution, limitations and operation</div>

# MCP Integration Boundaries

<p class="sub">Returning a validated answer keeps the server-side checks; returning raw passages would skip the grounding check.</p>

<table class="t tight mcpt">
<thead><tr><th style="width:22%">Tool returns</th><th style="width:28%">Benefit</th><th style="width:30%">Trade-off</th><th>Status</th></tr></thead>
<tbody>
<tr class="chosen"><td>A validated answer</td><td>Reuses retrieval, validation, daily limit, audit</td><td>The agent gets prose, then writes again</td><td>Built (D-162)</td></tr>
<tr><td>Retrieved passages</td><td>The agent reasons over evidence</td><td>Skips the grounding check</td><td>Rejected in the MCP spec</td></tr>
</tbody>
</table>

<div class="k mt-m">Before company use</div>
<div class="cols c2 mcpq">
  <p>Agent identity, approved clients, limits and audit per client</p>
  <p>Returned content may be processed outside our EU boundary, depending on the approved client's configuration</p>
  <p>Documentation could steer an agent that can change code</p>
  <p>Test with MCP Inspector and per-client tests <span class="note">(proposed)</span></p>
</div>

<style>
.mcpt td { font-size: 18px; padding: 5px 9px; }
.mcpq { gap: 6px 24px; } .mcpq p { font-size: 19px; border-left: 3px solid var(--amber); padding-left: 10px; }
</style>

<!--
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
-->

---
layout: default
---

<div class="sec">08 · Evolution, limitations and operation</div>

# Architectural Evolution

<p class="sub">Possible extensions need evidence or an owner decision before implementation.</p>

<table class="t tight evo">
<thead><tr><th style="width:24%">Extension</th><th style="width:44%">Reuses or adds</th><th>Depends on</th></tr></thead>
<tbody>
<tr><td>Company MCP gateway</td><td>Same API; company identity and policy</td><td>The company gateway</td></tr>
<tr><td>Feedback</td><td>Built; notifier deployed in development</td><td>Email delivery proven; a review routine</td></tr>
<tr><td>Further sources</td><td>One more exporter on the shared engine</td><td>Approved scopes; a source API</td></tr>
<tr><td>Attachments</td><td>PDF, Word and Excel; a path for binary files</td><td>Evaluation set; images stay out</td></tr>
<tr><td>Question handling</td><td>Split compound questions; still a single pass</td><td>Multi-hop failures in the evaluation set</td></tr>
</tbody>
</table>

<style>.evo td { font-size: 19px; padding: 6px 10px; }</style>

<!--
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
-->

---
layout: default
---

<div class="sec">08 · Evolution, limitations and operation</div>

# Current Limitations

<p class="sub">Company data, security, answer quality and operations have open questions and deliberate limits.</p>

<div class="cols c2 lim">
  <div class="panel">
    <div class="k">Company-data validation</div>
    <p>Real-source synchronisation <span class="tg gap">gap</span></p>
    <p>Retrieval and answer quality on company pages <span class="tg ev">evaluation gap</span></p>
  </div>
  <div class="panel">
    <div class="k">Security and governance</div>
    <p>Approval per scope, not per page <span class="tg dc">deliberate constraint</span></p>
    <p>Indirect prompt injection <span class="tg gap">gap</span></p>
    <p>API protection mode for company use <span class="tg dd">decision pending</span></p>
  </div>
  <div class="panel">
    <div class="k">Quality and reliability</div>
    <p>No conflict detection beyond <span class="mono">deprecated</span> <span class="tg gap">gap</span></p>
    <p>Uncalibrated 0.7 threshold; placeholder pass marks <span class="tg ev">evaluation gap</span></p>
    <p>Oversized metadata skipped silently <span class="tg gap">gap</span></p>
  </div>
  <div class="panel">
    <div class="k">Operational readiness</div>
    <p>Alert address; Backstage host <span class="tg dd">deployment dependency</span></p>
    <p>No latency or availability target <span class="tg dc">deliberate constraint</span></p>
    <p>Production cost model <span class="tg gap">gap</span></p>
  </div>
</div>

<style>
.lim { gap: 16px 34px; }
.lim p { font-size: 18px; margin: 4px 0; display: flex; justify-content: space-between; align-items: baseline; gap: 10px; }
.tg { flex: none; font-size: 13px; font-weight: 800; letter-spacing: 0.03em; border: 1.5px solid currentColor; border-radius: 999px; padding: 0 7px; white-space: nowrap; vertical-align: 2px; }
.tg.gap { color: var(--amber); }
.tg.ev { color: var(--amber); border-style: dashed; }
.tg.dc { color: var(--muted); }
.tg.dd { color: var(--blue); }
</style>

<!--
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
-->

---
layout: default
---

<div class="sec">08 · Evolution, limitations and operation</div>

# Company Deployment Dependencies

<p class="sub">Company deployment needs an AWS account, source access, content-owner approval and reference answers.</p>

<table class="t dep">
<thead><tr><th style="width:38%">Need</th><th style="width:24%">From</th><th>Unblocks</th></tr></thead>
<tbody>
<tr><td>A company AWS account</td><td>Platform team</td><td>Deployment in a company account</td></tr>
<tr><td>GitLab and Confluence service accounts</td><td>Platform team</td><td>Synchronisation from the real sources</td></tr>
<tr><td>Approval of each project and space</td><td>Content owners</td><td>What the system indexes</td></tr>
<tr><td>Approved reference answers</td><td>Content owners</td><td>Measured answer quality</td></tr>
<tr><td>A Backstage host with the plugin</td><td>Backstage owner</td><td>The intended experience</td></tr>
<tr><td>Access mode and alert address</td><td>Owner</td><td>Who can reach it; who is alerted</td></tr>
</tbody>
</table>

<style>.dep td { font-size: 20px; }</style>

<!--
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
-->

---
layout: default
---

<div class="sec">08 · Evolution, limitations and operation</div>

# Company Deployment and Operation

<p class="sub">Company deployment needs access protection, approved sources and operational ownership.</p>

<div class="stages">
  <div class="sgx"><span class="sn">1</span><b>Protect access</b><p>Establish and test the access boundary before indexing company pages.</p><div class="gt"><b>Open:</b> security review and access decision</div></div>
  <div class="sgx"><span class="sn">2</span><b>Approve sources</b><p>Record approval for each project or space before indexing.</p><div class="gt"><b>Verify:</b> synchronisation and withdrawal</div></div>
  <div class="sgx"><span class="sn">3</span><b>Operate the system</b><p>Install Backstage, configure alerting and name an operational owner.</p><div class="gt"><b>Open:</b> company deployment and integration</div></div>
  <div class="sgx"><span class="sn">4</span><b>Improve with use</b><p>Measure answer quality, reliability, security and cost.</p><div class="gt"><b>Use evidence:</b> prioritise future changes</div></div>
</div>

<p class="cap mt-m">These are outstanding needs and proposed checks, not an agreed sequence or rollout plan.</p>

<style>
.stages { display: grid; grid-template-columns: repeat(4, 1fr); gap: 14px; }
.sgx { border: 2px solid var(--blue); border-radius: 10px; padding: 10px 12px; display: flex; flex-direction: column; gap: 6px; position: relative; }
.sgx b { font-size: 19px; } .sgx p { font-size: 17px; line-height: 1.3; }
.sn { width: 26px; height: 26px; border-radius: 50%; background: var(--blue); color: #fff; font-weight: 800; font-size: 15px; display: flex; align-items: center; justify-content: center; }
html.dark .sn { color: #0b1520; }
.gt { margin-top: auto; border-top: 2px dashed var(--amber); padding-top: 6px; font-size: 15.5px; line-height: 1.3; }
.gt b { font-size: 15.5px; color: var(--amber); }
</style>

<!--
Company deployment has several outstanding needs. Before indexing company pages, I recommend an established access boundary and recorded approval for every listed scope. Real-source synchronisation and withdrawal still need verification.

Before people use company answers, the system also needs a proportionate security review, injection safeguards and adversarial tests. Backstage integration, alert delivery and operational ownership need attention too.

As people use the system, evidence about answer quality, reliability, security and cost can guide future changes. These are proposed checks and needs, not an agreed rollout sequence.

**If useful:**
- "Access boundary" here means verified employee-only access or an approved service-to-service route, the recommendation from the security section. The protected mode that exists today proves possession of a shared secret, not identity.

**Reference (not spoken):**
- Register: SEC-01 (access boundary before company data), SEC-05 (security review), OPS-02 (company deployment untested), DATA-02 (withdrawal test).
Sources: .claude/reports/architecture-review-2026-12-01.md (SEC-01, SEC-05, OPS-02); DEPLOYER.md section 5; docs/owner-checklist.md.
-->

---
layout: default
---

<div class="sec">08 · Evolution, limitations and operation</div>

# Answer Quality: A Company Example

<p class="sub">The opening question gives one concrete way to assess an answer.</p>

<div class="q center">“What payment types do we offer on the website?”</div>

<div class="cols c3 crit mt-m">
  <div class="panel a"><div class="k a">Correct</div><p>No payment method that we do not offer</p></div>
  <div class="panel a"><div class="k a">Complete</div><p>All seven expected methods</p></div>
  <div class="panel a"><div class="k a">Attributable</div><p>Cites approved pages that support the list</p></div>
</div>

<p class="note mt-m">One representative case. Broader evaluation also covers retrieval, security, synchronisation and operations.</p>

<div class="panel mt-m rep"><b>Measure over time:</b> documents synchronised and failed · scores per category · cost per day · latency</div>

<style>
.crit p { font-size: 21px; }
.rep { font-size: 20px; }
</style>

<!--
We started with this question. It gives us one concrete example for measuring answer quality.

For the payment question, a pass is concrete. Correct: the answer names no payment method we do not offer. Complete: it names all seven methods in the agreed reference answer. Attributable: it cites approved pages that support the whole list. Completeness is the hard part. The swapped incident steps showed that a grounded, cited answer can still be wrong or incomplete, and today's harness would pass it.

This is one representative case. Broader evaluation needs company reference answers, security checks, real-source synchronisation and operational measurements. Usage and feedback can guide improvements over time.

**If useful:**
- The reference answer: card, gift card, PayPal, Google Pay, Apple Pay, Klarna and long-term credit.

**Reference (not spoken):**
- Register: EVAL-01 (correctness and completeness are report-only today; proposal makes them acceptance criteria with thresholds from the company set).
Sources: .claude/reports/dev-answers-2026-11-30/README.md (reference answer); DEPLOYER.md section 5; .claude/reports/architecture-review-2026-12-01.md section 4.
-->

---
layout: default
---

<div class="sec">08 · Evolution, limitations and operation</div>

# Service Indicators

<p class="sub">No service-level objectives are set; measurements can inform future targets.</p>

<table class="t tight sli">
<thead><tr><th style="width:20%">Indicator</th><th style="width:44%">Proposed measurement</th><th>Alarm today (a trigger, not an objective)</th></tr></thead>
<tbody>
<tr><td>Freshness</td><td>Per source: hours since the last complete sync; age of the oldest indexed snapshot</td><td>22 h without a complete sync; answers warn at 48 h</td></tr>
<tr><td>Latency</td><td>p50 and p95 per day, from audit records</td><td>p95 ≥ 20 s</td></tr>
<tr><td>Success</td><td>Share of eligible requests answered or correctly refused, not failed</td><td>5 server errors in 5 min (a count, not a rate)</td></tr>
<tr><td>Refusals</td><td>Appropriate and inappropriate refusals, from a reviewed sample</td><td>Refusal rate ≥ 50 % in an hour</td></tr>
<tr><td>Quality</td><td>Retrieval hit rate and answer scores on the company set</td><td><span class="no">none</span></td></tr>
<tr><td>Cost</td><td>Cost per day; cost per successful answer where measurable</td><td>Budget and anomaly alerts</td></tr>
</tbody>
</table>

<style>.sli td { font-size: 16.5px; padding: 3px 8px; } .sli th { font-size: 14px; }</style>

<!--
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
-->

---
layout: default
---

<div class="sec">08 · Evolution, limitations and operation</div>

# Review Decisions and Request

<p class="sub">Company use needs decisions on access, approvals, safeguards and answer quality.</p>

<div class="cols c2 ask">
  <div class="panel r">
    <div class="k r">What we need to decide</div>
    <ol>
      <li><b>Access protection</b>: verified employee-only access before company data?</li>
      <li><b>Corpus approval</b>: is approval per scope enough, and how should we record it?</li>
      <li><b>Security mitigations</b>: which injection safeguards and tests?</li>
      <li><b>Answer acceptance</b>: how do correctness, completeness and citation support decide a pass?</li>
    </ol>
  </div>
  <div class="panel a askbox">
    <div class="k a">What we need to proceed</div>
    <ol>
      <li><b>A company AWS account</b></li>
      <li><b>GitLab and Confluence service accounts</b></li>
      <li><b>Content-owner time</b>: approvals and reference answers</li>
      <li><b>Backstage integration support</b></li>
    </ol>
  </div>
</div>

<p class="note mt-m center">Feedback also wanted on two defaults: hybrid retrieval with a single pass, and 12 passages with no reranker.</p>

<style>
.ask { gap: 26px; }
.ask ol { margin: 6px 0 0; padding-left: 1.3em; }
.ask li { font-size: 21px; margin: 8px 0; line-height: 1.3; }
.askbox { border-width: 3px; }
</style>

<!--
Let me bring it together.

What exists: a complete design, built and deployed in a development account. The export, staging and indexing workflows are implemented and tested in unit tests and a simulator; a sync from the real sources has not run yet. What we have seen work, on invented sample pages loaded by hand: indexing, and answers from one retrieval pass with hybrid search, numbered citations and checks before the answer returns. When the citation or grounding check fails, the system refuses; the recorded refusal shows that, though no check catches every unsupported answer. Every decision behind it is recorded, with what it rests on.

What remains outstanding: a real synchronisation, answer quality on company documents, an access boundary for company data, defences against injected instructions, and the operational basics of an alert address and a Backstage host.

*(Point to the left panel.)* So there are four decisions I need from this review. Access protection: verified employee-only access, or an approved service route, before company data. Corpus approval: whether approval per project or space is enough, and how it is recorded. Security mitigations: which injection safeguards and adversarial tests are required. And answer acceptance: how correctness, completeness and citation support should decide whether a case passes, with thresholds set from the company set. Accurate answers are the goal in every case; the decision is how the evaluation tests it. Today an answer to our payment question could cite the right page, be faithful to it, miss Klarna, and still pass.

*(Point to the right panel.)* Four things support company deployment: an AWS account, source service accounts, content-owner time, and Backstage integration support. I recommend an access boundary before the first company page is indexed.

I would also welcome your view on two defaults: hybrid retrieval with a single pass, and 12 passages with no reranker.

We started with one question: what payment types do we offer on the website? Company evaluation can show whether the system answers correctly, completely, with sources, and safely. Usage and feedback can guide future improvements.

I will leave this slide up for questions.

**If useful:**
- If asked which decision comes first: access protection, before any company page is indexed (slide 64).

**Reference (not spoken):**
- Decisions map to register SEC-01, SEC-04, SEC-02 and SEC-03, EVAL-01; the stage gates are on slide 64. Feedback defaults: AI-01 and the retrieval-depth row of the decision inventory.
- Appendix index for questions: slide 68; press g and the slide number.
Sources: .claude/reports/architecture-review-2026-12-01.md sections 2, 3 and 6; DEPLOYER.md section 5.
-->
