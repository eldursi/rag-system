---
layout: default
---

<div class="sec">17 · Demonstration</div>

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

*(Cmd+Tab back to the browser.)* If all three worked, press the down arrow three times to reach “Current Limitations”. If a request failed, advance once for the recorded answers.

**If useful:**
- Answers vary between runs. The escalation path itself must match the recording; the wording and the extra service lines can differ.
- Each question spends one of the 40 daily questions in development.

**Reference (not spoken):**
- Before the talk, in the local Bruno app (do not commit): set the body text of "Query - grounded question" to "What is the on-call escalation process?"; of "Query - identifier" to "Who owns the communications?" (it sends the captured sessionId as x-rag-session-id, so it is the follow-up and must run second); of "Query - out of corpus" to "What is the office Wi-Fi password policy for guests at the Lisbon site?". Set baseUrl to the QueryApiEndpoint output, with the trailing slash. Large response font.
- The collection's assertions were written for the original texts; a failed assertion on changed text does not mean the answer failed. Read the response body.
- Checklist (README, "The live demo"): dev deployed, 21 sample pages indexed, daily limit not spent, spend stop off, one rehearsal run.
- Presenter mode: g opens "go to slide"; the down arrow skips any remaining click steps and then moves to the next slide. From the live demonstration, three down-arrow presses skip both recordings.
Sources: presentation/slidev/README.md, "The live demo"; bruno/README.md (requests 1, 2, 3 and the session header); bruno/rag-system/Query - identifier.bru.
-->

---
layout: default
---

<div class="sec">17 · Demonstration</div>

# Recorded Demonstration: Cited Answer

<p class="sub">The escalation question, from a recorded development test.</p>
<img class="slide-animation" src="/animations/worked-example.gif" alt="" aria-hidden="true">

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
This is the recorded fallback for the first question, from a development test.

The first part describes the Payments team's on-call escalation.

The second describes the general incident escalation path.

The third covers an external vendor. The answer draws on three pages from both sources: the Payments on-call rota and the payment vendor contacts in Confluence, and the Incident Response Runbook in GitLab. Each statement traces to one of them. The names and numbers come from the invented sample corpus.

The thing to notice is that it combined several documents into one structured answer, which is the behaviour the payment question needs, on a smaller scale.

*(If the live demonstration worked, press the down arrow twice for “Current Limitations”.)*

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

<div class="sec">17 · Demonstration</div>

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

Together these are the three behaviours the design promises: an answer drawn from several cited documents, a follow-up understood in context, and a refusal when the corpus had no answer. What they cannot show is quality on company documents. That is the subject of the last section.

*(Advance to “Current Limitations”.)*

**If useful:**
- Both were single recorded runs: 2.6 seconds for the follow-up, 1.8 seconds for the refusal.

**Reference (not spoken):**
- Follow-up trace 9ff10618; refusal trace 9c68d541, audit step no-evidence, 12 passages retrieved and none cited.
Sources: .claude/reports/dev-answers-2026-11-30/q-comms-21.json (trace 9ff10618); q-lisbon.json and audit-lisbon.json (trace 9c68d541).
-->
