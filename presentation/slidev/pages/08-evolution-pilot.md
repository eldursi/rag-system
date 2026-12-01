---
layout: default
---

<div class="sec">08 · Evolution, limitations and pilot</div>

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

<div class="sec">08 · Evolution, limitations and pilot</div>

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

<div class="sec">08 · Evolution, limitations and pilot</div>

# Architectural Evolution

<p class="sub">Each extension reuses the two pipelines, and each depends on evidence or an owner decision first.</p>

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

<div class="sec">08 · Evolution, limitations and pilot</div>

# Current Limitations

<p class="sub">The open items concern company data, security, answer quality and operational readiness; some are deliberate constraints.</p>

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
    <p>API protection mode for the pilot <span class="tg dd">decision pending</span></p>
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

<div class="sec">08 · Evolution, limitations and pilot</div>

# Pilot Dependencies

<p class="sub">A pilot needs a company AWS account, source access, content-owner approval and reference answers.</p>

<table class="t dep">
<thead><tr><th style="width:38%">Need</th><th style="width:24%">From</th><th>Unblocks</th></tr></thead>
<tbody>
<tr><td>A company AWS account</td><td>Platform team</td><td>A pilot in a company account</td></tr>
<tr><td>GitLab and Confluence service accounts</td><td>Platform team</td><td>Synchronisation from the real sources</td></tr>
<tr><td>Approval of each project and space</td><td>Content owners</td><td>What the pilot indexes</td></tr>
<tr><td>Approved reference answers</td><td>Content owners</td><td>Measured answer quality</td></tr>
<tr><td>A Backstage host with the plugin</td><td>Backstage owner</td><td>The intended experience</td></tr>
<tr><td>Access mode and alert address</td><td>Owner</td><td>Who can reach it; who is alerted</td></tr>
</tbody>
</table>

<style>.dep td { font-size: 20px; }</style>

<!--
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
-->

---
layout: default
---

<div class="sec">08 · Evolution, limitations and pilot</div>

# Pilot Stages and Entry Criteria

<p class="sub">Provisioning, company-document validation, a user pilot and wider adoption are separate steps, each with its own gate.</p>

<div class="stages">
  <div class="sgx"><span class="sn">1</span><b>Integration validation</b><p>Company account; before any company page is indexed: access boundary, approvals recorded</p><div class="gt"><b>Gate:</b> processing, withdrawal and residency verified on real sources</div></div>
  <div class="sgx"><span class="sn">2</span><b>Restricted evaluation</b><p>Company documents with a small, authorised test group</p><div class="gt"><b>Gate:</b> access tested for the group; security review; injection safeguards; reference answers, pass marks</div></div>
  <div class="sgx"><span class="sn">3</span><b>Controlled user pilot</b><p>An agreed audience in Backstage; measure usefulness and operations</p><div class="gt"><b>Gate:</b> entry criteria agreed; monitoring and alert address; operational ownership</div></div>
  <div class="sgx"><span class="sn">4</span><b>Wider adoption decision</b><p>Review quality, reliability, security and cost</p><div class="gt"><b>Gate:</b> the evidence supports wider use</div></div>
</div>

<p class="cap mt-m">A proposed rollout model from this review, not an agreed plan. Approving step 1 does not accept the risks gated at steps 2 and 3.</p>

<style>
.stages { display: grid; grid-template-columns: repeat(4, 1fr); gap: 14px; }
.sgx { border: 2px solid var(--blue); border-radius: 10px; padding: 10px 12px; display: flex; flex-direction: column; gap: 6px; position: relative; }
.sgx + .sgx::before { content: "→"; position: absolute; left: -14px; top: 14px; font-weight: 800; color: var(--blue); }
.sgx b { font-size: 19px; } .sgx p { font-size: 17px; line-height: 1.3; }
.sn { width: 26px; height: 26px; border-radius: 50%; background: var(--blue); color: #fff; font-weight: 800; font-size: 15px; display: flex; align-items: center; justify-content: center; }
html.dark .sn { color: #0b1520; }
.gt { margin-top: auto; border-top: 2px dashed var(--amber); padding-top: 6px; font-size: 15.5px; line-height: 1.3; }
.gt b { font-size: 15.5px; color: var(--amber); }
</style>

<!--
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
-->

---
layout: default
---

<div class="sec">08 · Evolution, limitations and pilot</div>

# Pilot Proposal and Success Criteria

<p class="sub">The opening question is one acceptance case; the pilot also needs broader evidence.</p>

<div class="q center">“What payment types do we offer on the website?”</div>

<div class="cols c3 crit mt-m">
  <div class="panel a"><div class="k a">Correct</div><p>No payment method that we do not offer</p></div>
  <div class="panel a"><div class="k a">Complete</div><p>All seven expected methods</p></div>
  <div class="panel a"><div class="k a">Attributable</div><p>Cites approved pages that support the list</p></div>
</div>

<p class="note mt-m">One representative acceptance case. The pilot also evaluates retrieval, answer quality, security, synchronisation and operations.</p>

<div class="panel mt-m rep"><b>We report back:</b> documents synchronised and failed · scores per category · cost per day · measured latency</div>

<style>
.crit p { font-size: 21px; }
.rep { font-size: 20px; }
</style>

<!--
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
-->

---
layout: default
---

<div class="sec">08 · Evolution, limitations and pilot</div>

# Service Indicators for the Pilot

<p class="sub">No service-level objectives are set; the pilot measures the indicators that would define them.</p>

<table class="t tight sli">
<thead><tr><th style="width:20%">Indicator</th><th style="width:44%">Pilot measurement</th><th>Alarm today (a trigger, not an objective)</th></tr></thead>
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
-->

---
layout: default
---

<div class="sec">08 · Evolution, limitations and pilot</div>

# Review Decisions and Request

<p class="sub">Four decisions are needed before company documents are used, and four things are needed to proceed.</p>

<div class="cols c2 ask">
  <div class="panel r">
    <div class="k r">What we need to decide</div>
    <ol>
      <li><b>Access protection</b>: verified employee-only access before company data?</li>
      <li><b>Corpus approval</b>: is per-scope approval, recorded how, enough?</li>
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
-->
