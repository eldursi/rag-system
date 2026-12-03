---
layout: default
---

<div class="sec">10 · Next steps</div>

# What's next?

<div class="cols c3 nx">
  <div class="nx-card a">
    <div class="nx-h"><span>New ways to ask</span></div>
    <div class="nx-it"><b>Our own MCP server</b><span>Cursor, Kiro or any MCP agent</span></div>
  </div>
  <div class="nx-card i" v-click="1">
    <div class="nx-h"><span>Better answers</span></div>
    <div class="nx-it"><b>Test sets from our pages</b><span>Questions with known answers</span></div>
    <div class="nx-it"><b>Testing each change</b><span>Shows whether a change helps</span></div>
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
This isn't fully production-ready yet.

But it works.

And you can use the skill today, against the sample pages in dev.

So what does it open up?

The first thing is new ways to ask.

One way we could do that is our own MCP server.

With that, you can ask from any MCP agent, Cursor or Kiro included.

I've tried a test gateway in dev, in front of the same API, so the same checks apply.

[click] The second is better answers.

That means an evaluation set from our own pages, with a person approving each case, and a script can already draft one.

Then we can run it before and after each change.

And we keep a change only if the answers get better.

[click] And the third is more content.

Lucid diagrams.

Page attachments.

And images.

Attachments are recorded as future work.

Images are out for now, because they'd each need a vision model call.

Apart from those first steps, none of this has started, and each one needs a decision first.

**Not spoken:**
- MCP: D-152 (only our own MCP server), D-162 (on AgentCore Gateway), D-207 (dev test gateway, `mcpGateway=true`, pilot of 3 calls on 2026-11-27). `[OWNER]` the company counts a Gateway-hosted server as "our own".
- Test sets: D-226 (`eval/draft_evaluation_set.py`, each case approved). Attachments: future work (Current decisions, "Corpus"). Images out for now: D-210 (no safe way to show an image in an answer, an extra vision call each, limited EU options). Lucid export not researched `[OWNER]`: do not promise it.
- If asked where things stand: implemented and tested locally; ImportSource and IndexSource in dev on a source mock; 21 sample pages indexed by hand-started jobs; no real-source sync; production never deployed.

**Reference (not spoken):**
- MCP: D-152 (our own MCP server allowed; owner's reading of company policy, confirm with the policy owner [VERIFY]); D-162 (built on AgentCore Gateway, ticket 76, not MVP); D-207 (context `mcpGateway=true`, `infra/constructs/mcp-gateway-construct.ts`, dev only, no sign-in; pilot of 3 calls on 2026-11-27, tool `ask_the_docs`). [VERIFY] that the company counts a Gateway-hosted MCP server as "our own" (D-162 open item).
- Test sets: D-213 (measures, gates nothing), D-226 (company set drafted by `eval/draft_evaluation_set.py`, each case approved).
- Multimodal and attachments: D-210 (images and video out for now; text attachments and draw.io files are future work, ticket 81, `needs-info`; the engine needs a binary path, `readable_text` takes UTF-8 up to 1 MB). Lucid diagrams: owner example; how they would be exported is not researched [VERIFY].
- More sources: D-50 (1 shared engine; a source is an adapter). No Jira source (AGENTS.md rule 7).
- GitLab attachments: which file types join `.md` is an open question in ticket 81 [VERIFY].
- Agent skill: skills/ask-the-docs/SKILL.md:12-13 (base URL is the development API, no credentials, a shared daily allowance); contracts/query-settings.ts:141 (`DEFAULT_DAILY_CAP = 40`, dev). The dev API has no authentication (`apiProtection` `none`, ADR-0019), so sharing the skill shares the URL.
- The audience has access to the skill (owner, 2026-12-03). Confirm the dev corpus still holds only the 21 sample pages on the day.
- Register: SEC-01, SEC-02, SEC-04, EVAL-01, OPS-01, OPS-02, OPS-04, DX-01, SYNC-01, SYNC-04, DATA-02.
- Sources: docs/decision-log.md D-265 (deployed to dev 2026-12-02), D-206 (hand-started jobs BOTD9LSZ0L and GLYWCG5RXQ); docs/archive/live-proof-2026-11-26.md:11; .claude/reports/retrieval-ab-2026-11-26.md; docs/system/system-map.md; docs/system/failure-modes.md; .claude/reports/architecture-review-2026-12-01.md.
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
And that brings me back to where we started.

What payment types do we offer on the website?

The system hasn't answered this one yet, because our real docs aren't indexed.

But I can tell you what a pass would look like.

It has to be correct, so it names no method we don't offer.

It has to be complete, so it names all 7 from the start of the talk.

And it has to be attributable, so it cites pages for the whole list.

Completeness is the hard part.

An answer could miss Klarna and still pass today.

That's because the evaluation fails a case only when the answer says something its chunks don't support.

Correctness against the reference answer is reported, not enforced.

So there are 3 places where I'd really like your challenge.

How should we judge correct and complete?

Is choosing whole spaces enough, or do we need control per page?

And what injection safeguards do we need before company pages go in?

Because anyone who can edit an indexed page could plant an instruction.

I started this because finding things in our docs was hard.

And the payment question is how I'll know when it isn't.

**Not spoken:**
- The old notes say "A content owner agreed the reference answer". The repo records the owner's own approval (2026-11-30). Do not say "content owner" unless that is true `[OWNER]`.
- Spare discussion prompts: hybrid retrieval with a single pass; 12 chunks; a 4th decision, API access protection before company data (ADR-0019).
- Register: EVAL-01, SEC-04, SEC-02, AI-01.
- Pass and fail: `eval/builtin_judges.py` and `eval/AGENTS.md`: `Builtin.Faithfulness` at 0.75 or lower fails a case; `Builtin.Correctness` (against `expectAnswerContains`) and relevance are reported only, because no judge pass marks are set (D-226). Nothing blocks a release (D-213).

**Reference (not spoken):**
- Register: EVAL-01 (correctness and completeness are report-only), SEC-04 (scope chosen per project or space), SEC-02 (injection), AI-01 (hybrid default).
- Sources: .claude/reports/dev-answers-2026-11-30/README.md (reference answer); .claude/reports/architecture-review-2026-12-01.md sections 2, 3 and 6; eval/scoring.py.
-->

---
layout: default
---

<div class="qend">Any questions?</div>

<style>
.qend { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; font-size: 88px; font-weight: 800; letter-spacing: -0.02em; }
</style>

<!--
Thank you.

Any questions?

*(pause)*

**Not spoken:**
- The 3 points on screen repeat the closing slide, so they stay up during the discussion. Leave this slide up until the end.
- No clicks.

**Reference (not spoken):**
- Owner, 2026-12-03: the last slide shows only "Any questions?" in the middle.
-->
