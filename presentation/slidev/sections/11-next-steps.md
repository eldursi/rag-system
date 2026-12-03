---
layout: default
---

<div class="sec">10 · Next steps</div>

# What's next?

<div class="cols c3 nx">
  <div class="nx-card a">
    <div class="nx-h"><span>New ways to ask</span></div>
    <div class="nx-it"><b>Our own MCP server</b><span>Ask from any MCP agent</span></div>
    <div class="nx-it"><b>Cursor and Kiro first</b><span>Ask without leaving the editor</span></div>
  </div>
  <div class="nx-card i" v-click="1">
    <div class="nx-h"><span>Better answers</span></div>
    <div class="nx-it"><b>Test sets from our pages</b><span>Shows whether a change helps</span></div>
    <div class="nx-it"><b>Reranking, if it helps</b><span>The most useful chunks first</span></div>
  </div>
  <div class="nx-card r" v-click="2">
    <div class="nx-h"><span>More content</span></div>
    <div class="nx-it"><b>Lucid diagrams</b><span>Answers from Lucidchart too</span></div>
    <div class="nx-it"><b>Page attachments</b><span>Confluence and GitLab files</span></div>
    <div class="nx-it"><b>Images and diagrams</b><span>Multimodal RAG reads pictures</span></div>
  </div>
</div>

<style>
.nx { gap: 16px; margin-top: 22px; align-items: stretch; }
.nx-card { border: 2px solid var(--blue); border-radius: 12px; background: var(--card); overflow: hidden; height: 380px; display: flex; flex-direction: column; }
.nx-card.i { border-color: var(--green); }
.nx-card.r { border-color: var(--amber); }
.nx-h { display: flex; align-items: center; justify-content: space-between; min-height: 64px; font-size: 22px; font-weight: 800; padding: 0 14px; background: var(--tint-blue); color: var(--blue); }
.nx-h img { width: 40px; height: 40px; }
.nx-card.i .nx-h { background: var(--tint-green); color: var(--green); }
.nx-card.r .nx-h { background: var(--tint-amber); color: var(--amber); }
.nx-card .nx-h + .nx-it { margin-top: 8px; }
.nx-it { height: 100px; display: flex; flex-direction: column; justify-content: center; padding: 0 14px; white-space: nowrap; }
.nx-it b { display: block; font-size: 20px; font-weight: 700; line-height: 1.3; }
.nx-it span { display: block; font-size: 18px; line-height: 1.35; color: var(--muted); margin-top: 3px; }
/* A card rises a short way as it appears: entering, so ease-out; opacity and transform only. */
.nx-card.slidev-vclick-target { transition: opacity 350ms ease-out, transform 350ms ease-out; }
.nx-card.slidev-vclick-hidden { transform: translateY(12px); }
@media (prefers-reduced-motion: reduce) { .nx-card.slidev-vclick-hidden { transform: none; } }
</style>

<!--
This isn't fully production-ready yet, but it works, and you've seen it. You can also use it today. I have the agent skill here, so you can point your own coding agent at it right now. It runs against the development account, which only holds the sample pages, and the whole account shares 40 questions a day, so ask each question once.

So what does this open up? I group the possibilities in 3.

*(New ways to ask.)* We could run our own MCP server, so any coding agent that speaks MCP can ask the docs directly, not only through the skill. Company policy allows an MCP server we write ourselves; it's the ones other people write that are the worry. I've already tried a test gateway in dev: AgentCore Gateway in front of the same POST /query, so every answer still goes through the same checks. Cursor and Kiro would be the first clients, so you could ask without leaving the editor.

[click] *(Better answers.)* A test set drawn from our own pages could tell us how good the answers are: a list of questions with the page each answer should cite. A script can already draft one from our pages, and a person approves each case. With that in place, we could test whether the reranker earns its cost, and switch it on only if it does.

[click] *(More content.)* Today the system reads page text only. A lot of what we know sits in our Lucid diagrams, so answers could draw on Lucidchart too. Attachments on Confluence and GitLab pages, such as PDF, Word and Excel files, are the simpler step: Bedrock already reads their text, we would only need to import them. And multimodal RAG could read the images and diagrams inside pages. I've left images out for now, because there is no safe way yet to show an image in an answer, each image adds a vision-model call, and the EU options are limited. Beyond that, each new source is 1 more importer on the same shared engine.

None of these is started as MVP work. Each one needs a decision, and some need evidence first.

**If asked where things stand (the old status slide, not spoken by default):**
- Implemented, tests passing locally: ImportSource and IndexSource with scheduled recovery; hybrid retrieval with citation and grounding checks; feedback emails, alarms and cost controls; the Backstage plugin and the evaluation harness. The latest ImportSource and IndexSource design, D-265, is tested locally and in the Step Functions simulator; it is not deployed yet.
- Shown in dev, on invented pages: 21 of 21 sample pages indexed by 2 jobs I started by hand, not by a sync; cited answers, follow-ups and refusals; the hybrid against semantic comparison on 25 cases; 57 of 63 live checks in an earlier run.
- Not validated: no sync from a real source has completed. 2 behaviours rest on assumptions, not tests: that a deleted page's vectors leave the index, and that the previous vectors keep serving after a failed indexing job. Feedback email delivery to an inbox hasn't been shown; masking in a live answer was refused by grounding in its only test; production has never been deployed.
- Proposed, needs a decision or another team: company reference answers and pass marks; access protection for the API before company pages are indexed; indirect prompt injection safeguards and tests; a real alert address and an operational owner.
- Deliberate constraints, not gaps: import is chosen per project or space, not per page; there is no latency or availability target yet (D-26).
- Other open gaps: nothing detects conflicting documents beyond the deprecated flag; the 0.7 grounding threshold is uncalibrated; an oversized metadata file is skipped without an alarm; there is no production cost model. 2 runs a day are scheduled, but a run that doesn't complete holds freshness back, so freshness has to be measured, not assumed.

**Reference (not spoken):**
- MCP: D-152 (our own MCP server allowed; owner's reading of company policy, confirm with the policy owner [VERIFY]); D-162 (built on AgentCore Gateway, ticket 76, not MVP); D-207 (context `mcpGateway=true`, `infra/constructs/mcp-gateway-construct.ts`, dev only, no sign-in; pilot of 3 calls on 2026-11-27, tool `ask_the_docs`). [VERIFY] that the company counts a Gateway-hosted MCP server as "our own" (D-162 open item).
- Test sets: D-213 (measures, gates nothing), D-226 (company set drafted by `eval/draft_evaluation_set.py`, each case approved).
- Reranker: off by default, on only when `rerankerModelArn` is set (section 7, "Reranking is optional and switched off").
- Multimodal and attachments: D-210 (images and video out for now; text attachments and draw.io files are future work, ticket 81, `needs-info`; the engine needs a binary path, `readable_text` takes UTF-8 up to 1 MB). Lucid diagrams: owner example; how they would be exported is not researched [VERIFY].
- More sources: D-50 (1 shared engine; a source is an adapter). No Jira source (AGENTS.md rule 7).
- Cursor and Kiro first: D-154, D-162.
- GitLab attachments: which file types join `.md` is an open question in ticket 81 [VERIFY].
- Agent skill: skills/ask-the-docs/SKILL.md:12-13 (base URL is the development API, no credentials, a shared daily allowance); contracts/query-settings.ts:141 (`DEFAULT_DAILY_CAP = 40`, dev). The dev API has no authentication (`apiProtection` `none`, ADR-0019), so sharing the skill shares the URL.
- The audience has access to the skill (owner, 2026-12-03). Confirm the dev corpus still holds only the 21 sample pages on the day.
- Register: SEC-01, SEC-02, SEC-04, EVAL-01, OPS-01, OPS-02, OPS-04, DX-01, SYNC-01, SYNC-04, DATA-02.
- Sources: docs/decision-log.md D-265 ("not deployed"), D-206 (hand-started jobs BOTD9LSZ0L and GLYWCG5RXQ); docs/archive/live-proof-2026-11-26.md:11; .claude/reports/retrieval-ab-2026-11-26.md; docs/system/system-map.md; docs/system/failure-modes.md; .claude/reports/architecture-review-2026-12-01.md.
-->

---
layout: default
clicks: 3
---

<div class="sec">10 · Next steps</div>

# 4 workstreams that can run in parallel

<Workstreams :step="$clicks" />

<!--
Those are possibilities. Before any of them, this is the work that takes the system to production with company documents. It isn't a sequence: these 4 workstreams have different owners, and most of them can start at the same time.

*(Security and access.)* The first is security and access: how the API is protected before company data goes in, which address it is reached through, and confirming that processing stays in the EU. Today the API sits on the default API Gateway address with no authentication, so it needs a proper subdomain of ours and a decision on who gets API access. Company security should review it, because my acceptance of the current default is a project decision, not an organisational approval.

[click] Operations: syncing from the real GitLab and Confluence sources, including a deletion, so we see a removed page leave the index. Then a reviewed schedule, a named operational owner, a real alert address, and monitoring that someone reads. The sync runs twice a day at the moment, at 03:00 and 12:00 UTC, and that may need to change once we see how often the real docs change. The platform team can provide the AWS account and the source service accounts.

[click] Evaluation on real docs: reference questions with answers approved by content owners, and the comparisons I haven't run. Retrieval depth and the reranker, chunking and embedding settings, the generation model, and latency and cost. Most of those are deployment settings, so each value is a deploy, and chunking changes need a new data source.

[click] Integration: installing the plugin on a Backstage host, and approved access for coding agents. An MCP server would need the same approval. All 4 can run in parallel, and I'd rather not wait for any of them to finish before starting the others.

**If useful:**
- Extensions are on "What's next?". A further source is 1 more importer on the shared engine, but each source brings its own API, rate limits, change detection and its own projects or spaces to configure. Splitting compound questions, still in a single retrieval pass, is another idea [VERIFY: D-203 removed the earlier query decomposition]. The agent loop stays closed until multi-hop questions fail in the evaluation set (D-142).
- Suggested order of evaluation work: company reference set; real-source sync and deletion; separating retrieval from generation misses; adversarial injection cases; a grounding-threshold sweep; then retrieval depth, chunking and embedding, and the model. None has run yet.
- Service accounts should have an ordinary employee's read rights so restricted pages stay out. That is a configuration intention, not a verified control.

**Reference (not spoken):**
- Company needs and who provides them: DEPLOYER.md section 2 ("Before you start") and docs/owner-checklist.md.
- Subdomain: no custom domain is defined for the API in infra/ (grep for `domainName` finds only the docs site, infra/constructs/static-site-construct.ts:53); the skill's base URL is the default execute-api address (skills/ask-the-docs/SKILL.md:12). API protection mode `none` by default: infra/api-protection.ts, ADR-0019.
- Schedule: infra/constructs/sync-timing.ts:41 (`SYNC_SCHEDULE_HOURS_UTC = [3, 12]`); D-211.
- Sources: components/anim/Workstreams.vue; DEPLOYER.md section 5; docs/system/non-functional-requirements.md:261-270; D-50; D-142; D-210; .claude/reports/architecture-review-2026-12-01.md sections 4 and 6.
-->

---
layout: default
---

<div class="sec">10 · Next steps</div>

# Back to the payment question

<div class="q center" style="margin-top: 10px">“What payment types do we offer on the website?”</div>

<div class="cols c3 crit2 mt-m">
  <div class="panel a"><div class="k a">Correct</div><p>No method we don't offer</p></div>
  <div class="panel a"><div class="k a">Complete</div><p>All 7 methods in the reference answer</p></div>
  <div class="panel a"><div class="k a">Attributable</div><p>Cites indexed pages for the whole list</p></div>
</div>

<div class="k mt-l">Where I want your challenge</div>
<ol class="dq3">
  <li>How should we judge whether an answer is correct and complete?</li>
  <li>Is choosing whole projects and spaces enough, or do we need control per page?</li>
  <li>Which injection safeguards and tests do we need before company pages are indexed?</li>
</ol>

<style>
.crit2 p { font-size: 20px; }
.dq3 { margin: 4px 0 0; padding-left: 1.4em; }
.dq3 li { font-size: 21px; margin: 4px 0; }
</style>

<!--
We started with this question, and it is also the clearest test of the system. A content owner agreed the reference answer: card, gift card, PayPal, Google Pay, Apple Pay, Klarna and long-term credit.

For this question a pass is concrete. Correct: no method we don't offer. Complete: all 7. Attributable: it cites indexed pages that support the whole list. Completeness is the hard part. Today an answer could cite the right page, be faithful to it, miss Klarna, and still pass, because the evaluation reports correctness and completeness but doesn't enforce them.

So these are the 3 places I want your challenge.

First, answer acceptance. How should we judge whether an answer is correct and complete, and at what thresholds? I'd set them from the company set, not from invented pages.

Second, the corpus scope. We configure whole projects and spaces, so a sensitive page inside a configured space is eligible, and everyone with access to Backstage can read it through answers. Is that enough, or do we need control per page?

Third, indirect prompt injection. Someone with write access to an indexed page could plant an instruction, and nothing detects it today. Which safeguards and adversarial tests should be in place before company documentation reaches anyone in the company?

I'd also welcome your view on 2 defaults: hybrid retrieval with a single pass, and 12 chunks with no reranker.

I'll leave this up for the discussion.

**If useful:**
- The 4th decision, access protection for the API before company data, is in the security workstream on the previous page.
- What the company deployment needs, and from whom: a company AWS account and GitLab and Confluence service accounts (platform team), the projects and spaces to import (project owner), a Backstage host with the plugin (Backstage owner), and the access protection and alert address (project owner, with a security review). Full list: DEPLOYER.md section 2 ("Before you start").

**Reference (not spoken):**
- Register: EVAL-01 (correctness and completeness are report-only), SEC-04 (scope chosen per project or space), SEC-02 (injection), AI-01 (hybrid default).
- Sources: .claude/reports/dev-answers-2026-11-30/README.md (reference answer); .claude/reports/architecture-review-2026-12-01.md sections 2, 3 and 6; eval/scoring.py.
-->
