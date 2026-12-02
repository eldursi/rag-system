---
layout: default
---

<div class="sec">12 · MCP and agent skills</div>

# Extending the Application with MCP

<p class="sub">An MCP gateway lets coding tools reuse the server-side retrieval and validation path; client identity and governance are still needed.</p>

<div class="mcpd">
  <div class="mc a"><b>Backstage plugin</b><span>engineers in the portal</span></div>
  <div class="ln a"></div>
  <div class="mapi"><b>POST /query</b><span>retrieval · validation · configured masking · daily limit · audit</span></div>
  <div class="mc p"><b>Coding tools</b><span>Cursor</span></div>
  <div class="gw"><b>AgentCore Gateway</b><span>test tool <span class="mono">ask_the_docs</span></span></div>
</div>

<div class="cols c3 mt-l mcps">
  <div class="panel i"><span class="stat st-dev">shown in development</span><p>Gateway without sign-in returned a cited answer</p></div>
  <div class="panel r"><span class="stat st-not">not tested</span><p>Cursor integration</p></div>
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
-->

---
layout: default
---

<div class="sec">12 · MCP and agent skills</div>

# MCP Test Gateway

<p class="sub">The historical AgentCore Gateway reused the query API. Cursor is the intended client and remains untested.</p>

<img class="slide-animation" src="/animations/mcp-route.gif" alt="" aria-hidden="true">
<McpRoute />

<div class="cols c3 mt-m mcpn">
  <div class="panel"><b>Historical evidence</b><p>One client received a cited answer through the development gateway.</p></div>
  <div class="panel r"><b>Cursor</b><p>Intended coding client. Integration testing remains outstanding.</p></div>
  <div class="panel"><b>Company direction</b><p>Use the company gateway after identity, authorisation and governance decisions.</p></div>
</div>

<style>.mcpn p { font-size: 18px; } .mcpn b { font-size: 20px; }</style>

<!--
This is the historical development gateway. It exposed one MCP tool, `ask_the_docs`, and called the same `POST /query` interface as Backstage. The demonstration proves the gateway mechanism for one historical client. It does not prove Cursor integration.

The test gateway had no sign-in and it is not deployed now. A production build refuses it. Cursor is the intended coding client, with integration testing outstanding.

The proposed company gateway must establish client identity, authorisation, limits, audit handling, residency and prompt-injection governance. Until then, this remains a direction rather than a company integration.

**Reference (not spoken):**
- Sources: infra/constructs/mcp-gateway-construct.ts; docs/connect-ai-coding-tool.md; D-162; D-207.
-->

---
layout: default
---

<div class="sec">12 · MCP and agent skills</div>

# MCP Tool Design and Security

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

*(Point to the four amber items.)* Before company use, four things need answers. Agent identity: which clients are approved, and how limits and audit apply per client. Residency: our model calls stay in the EU, but once an answer reaches a coding tool, it may be processed outside that boundary, depending on the client, its model provider and its configuration. Injection: documentation returned to an agent that can change code is a new form of the risk of instructions embedded in indexed pages. And testing: MCP Inspector and a test per client, which I propose and have not run.

**If useful:**
- Giving an agent the index itself was never evaluated, and I do not propose it: it would bypass the deprecated filter, the answer policy, the limits and the audit.
- An EU deployment does not by itself make the whole client path EU-only.

**Reference (not spoken):**
- Register: DX-02, DATA-04 (proposed treatment: approved-client list with residency terms before company use).
- Likely question: "Why not both tools?" A passages tool needs its own grounding, limits and audit design; none exists, and the spec rejected it.
Sources: D-162 (docs/decision-log.md:2029-2031); D-152 (1940-1946); .scratch/mcp-gateway/spec.md:58; docs/connect-ai-coding-tool.md; MCP specification, modelcontextprotocol.io (authorisation guidance).
-->
