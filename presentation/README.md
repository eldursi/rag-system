# Ask the docs — architecture talk

`rag-system-overview.html` — a self-contained 20-minute deck. Open it in any browser; there is
no build step, no server and no network dependency (no CDN, no webfonts, nothing external), so it
works offline and on a conference-room machine you don't control.

**Budget:** 20:00 exactly, including a 3-minute live demo on slide 11. Each slide carries its own
budget, shown in the notes pane.

| Key | |
|---|---|
| `→` / `space` / click | next step, then next slide |
| `←` | back |
| `N` | speaker notes (shrinks the slide so nothing is covered) |
| `T` | start/pause the timer — turns red past 20:00 |
| `R` | replay the animation on slides 4 and 7 |
| `F` | fullscreen |
| `?` | key help |

## The architecture map (slide 6)

The centrepiece, and the slide to *present from* rather than read. It is a live diagram of the
whole system with three ways in:

- **Step it with `→`.** Nine beats, each lighting the boxes and wires it talks about and swapping
  the caption underneath. The narrative and the diagram cannot drift apart, because each beat
  names the parts it lights.
- **Click any box.** Fourteen of them, each with real detail behind it - the actual service, the
  real limit, the decision it encodes - so you can follow a question without leaving the slide.
  `Esc` clears the selection and returns to the walkthrough.
- **Play a path.** "Play a question" traces one colleague's question to a cited answer in about
  four seconds; "Play a sync run" does the same for the ingestion path. If the room is quiet,
  play the question twice: once while you narrate, once in silence.

The shape is the message: **two bands, two different times.** The top runs once a night with
nobody watching; the bottom runs in the two seconds after someone presses Enter. They meet in
exactly two places - the Knowledge Base and DynamoDB.

Don't try to cover all fourteen boxes. The three that repay attention are **SYNC WORKFLOW** (why a
lease exists), **DYNAMODB** (every safety property is a conditional write or a transaction) and
**ANSWER POLICY** (the refusal). As of 2026-11-18 (D-80) the map shows one Query pipeline lane, a
public API (no IP allowlist, ADR-0019) and an **AUDIT & ALARMS** box (`n-obs`) where the Jira box was.

Two further slides animate step-by-step rather than all at once: **slide 4** (a question travelling through
a RAG pipeline) and **slide 7** (the ingestion workflow). Step them with `→`; each step
swaps the caption underneath. Going *backwards* into an animated slide lands on it fully revealed,
so you never replay it by accident when you step back to re-answer a question.

## The AWS appendix (slides 15-20)

Six slides after the close, deliberately **outside** the 20-minute budget: the service map, the
limits that shaped the design, how each safety guarantee is actually made atomic, deployment, and
a closing point about region choice. The progress bar stays full through them and the position
readout switches to `appendix 3/6`, so a glance down mid-appendix never reads as running behind.

Use them for an engineering follow-up, an architecture review, or a Q&A that goes deeper than the
main talk allows. **Skip them in the 20 minutes.**

The densest one is "Forced, not chosen" — every row is a decision that looks arbitrary until you
know the AWS constraint behind it. If you only use one appendix slide, use that one.

## Presenting it

The notes are written as things to *say*, not as a summary of the slide — the slides deliberately
carry very little text. Slides 4, 7, 9 and 13 have the most in the notes and are the ones worth
reading before you present.

If you have less than 20 minutes: cut slide 3 (one headline, and slide 4 re-teaches it as an
animation) and take the map's steps 5-8 at pace. **Do not** cut slide 13's right-hand column -
it is the answer to "so what next", and it is the only forward-looking thing on a slide face.
Do not cut slide 9 (refusal) or 10 (the two gates) — they are the argument.

## Before you present — the demo is live

Slide 11 is the only part of this deck that needs something outside the file: a reachable `/query`
endpoint. The API is public (ADR-0019, no IP allowlist), so any machine with the URL can call it.

> **As of 2026-09-28 there is no endpoint that can answer, and no configuration makes one.** Decide
> this when you schedule the talk, not on the morning. Production has never been deployed
> ([board, archived](../docs/archive/PROJECT-PLAN.md)). Update 2026-11-18: a missing or old
> watermark no longer blocks (D-75); the answer carries `index.stale = true` and the UI shows a
> warning. Only the operator pause returns 503. But a deploy with no configured source still cannot
> answer: `freshnessSources` is empty and `createProductionApp` throws at cold start, so every
> `POST` is a 502 (D-72). So the live demo needs a configured source with real credentials, and
> **one successful sync** if the answers should come from current content — until then, plan on the
> slide-6 walkthrough (`Play a question`), which needs no backend at all, and say plainly that you
> are showing the path rather than a live call.

Once an endpoint does exist, the notes tell you not to debug it live, which only works if you
checked beforehand. Do it the morning of, not five minutes before:

```bash
RAG_BASE_URL="https://<api-id>.execute-api.eu-west-1.amazonaws.com/prod/" \
  RAG_SMOKE_GROUNDED_Q="<a question the indexed corpus answers>" pnpm run smoke
```

The grounded question **must match the corpus that is actually indexed**. The default asks about
the dev sample corpus, which a production deploy never contains.

**Mind the budget while you check.** Every smoke run consumes guarded attempts against the org-wide
daily cap, which defaults to **ten** — the script prints what it spent. Run it three or four times
to reassure yourself and the demo fails on stage with *"The daily query allowance for this service
has been used up"*, which looks exactly like a broken system and is not one. Check once, early.

If the endpoint is not reachable at all, present slide 11 as a walkthrough: the architecture map on
slide 6 will play the same question path (`Play a question`) without a backend. Say plainly that you
are showing the path rather than a live call — this audience will respect that far more than a
demo that hangs.

## Sources

System facts are drawn from `docs/decision-log.md` and the ADRs. The RAG-variation citations on
slide 13 are to primary papers: Gao et al. arXiv:2312.10997 (the Naive/Advanced/Modular taxonomy),
Asai et al. arXiv:2310.11511 (Self-RAG — an ICLR 2024 **Oral**, per
[iclr.cc/virtual/2024/oral/19736](https://iclr.cc/virtual/2024/oral/19736); the arXiv record has only a v1
from before acceptance and names no venue, so check the conference site rather than the preprint), arXiv:2401.15884 (Corrective RAG),
arXiv:2501.09136 (agentic RAG survey), arXiv:2501.00309 (GraphRAG), Gao et al. arXiv:2212.10496 (HyDE). The "not recommended on an S3
vector bucket" claim about hierarchical chunking is quoted verbatim from AWS's chunking guide —
see the D-25 amendment in the decision log.

## Citations verified against the primary sources (2026-09-29)

The brief asked for every claim to be fact-checked against primary sources. The citations had been
*stated* but never *checked*, so each was resolved against the source itself rather than against
memory. All eight arXiv IDs in the deck resolve, and every title matches the claim made beside it:

| ID | Title | First author |
| --- | --- | --- |
| 2005.11401 | Retrieval-Augmented Generation for Knowledge-Intensive NLP Tasks | Lewis |
| 2212.10496 | Precise Zero-Shot Dense Retrieval without Relevance Labels (HyDE) | Gao |
| 2310.11511 | Self-RAG: Learning to Retrieve, Generate, and Critique through Self-Reflection | Asai |
| 2312.10997 | Retrieval-Augmented Generation for Large Language Models: A Survey | Gao |
| 2401.05856 | Seven Failure Points When Engineering a Retrieval Augmented Generation System | Barnett |
| 2401.15884 | Corrective Retrieval Augmented Generation | Yan |
| 2501.00309 | Retrieval-Augmented Generation with Graphs (GraphRAG) | Han |
| 2501.09136 | Agentic Retrieval-Augmented Generation: A Survey on Agentic RAG | Singh |

Resolved via the arXiv API (`export.arxiv.org/api/query?id_list=…`), which is the record itself
rather than a search result about it. **HyDE (2212.10496) is cited on slide 13 but was missing from
the Sources list above** - the list named five of the six variations. Added.

The one citation that makes a claim *about* a paper rather than merely pointing at it was checked
word for word: the deck says Barnett et al. "concludes that validation of a RAG system is only
feasible during operation, and that robustness evolves rather than being designed in at the start."
Both phrases appear in that paper's own abstract, near-verbatim ("the robustness of a RAG system
evolves rather than designed in at the start"). It is quoting, not paraphrasing.

The two load-bearing AWS facts were re-checked the same day, because regional availability is the
kind of claim that goes false without anyone touching the deck:

- **No Bedrock reranker in eu-west-1.** Still true. AWS lists Amazon Rerank 1.0 in ap-northeast-1,
  ca-central-1, eu-central-1 and us-west-2; Cohere Rerank 3.5 adds us-east-1. Ireland is in neither
  list. This is what slide 12's "we took the regional constraint over the accuracy gain" rests on,
  and what makes the Landscape slide's item 4 a reserve rather than a plan.
- **S3 Vectors raw limits: 2 KB filterable metadata, 50 keys per vector.** Confirmed verbatim from
  the S3 Vectors limitations page. The deck and D-25 budget against the stricter **1 KB / 35 keys**
  that a Bedrock knowledge base imposes on top - the distinction `tests/doc-drift.test.ts` enforces,
  so the two figures cannot be confused back together.

## Checked against how RAG is usually presented (2026-09-28)

The brief asked for this before building; it was never recorded, so it was done afterwards instead
and is written down as what it actually changed - not as a checkbox.

The canonical structure for a RAG talk (hallucination problem -> core idea -> pipeline -> real use
-> failure modes -> practices -> demo) is already what slides 2, 3, 4/6, 7-10, 11 and 12 do, so
nothing was restructured. One thing was missing: **Barnett et al., *Seven Failure Points When
Engineering a Retrieval Augmented Generation System*** (arXiv:2401.05856, 2024) - a primary source
about engineering RAG in production, which is this deck's actual subject. Its two stated
conclusions bear directly on the weakest-looking slide: validation of a RAG system is *only
feasible during operation*, and robustness *evolves* rather than being designed in up front.

Slide 12 admits "no formal accuracy gate yet", which is the decision this audience is most likely
to push on. That admission now carries a citation in the speaker notes, framed as a reason rather
than an excuse - the gate is still owed. No slide text changed.

## Claims audited against the code (2026-09-27, citations re-checked 2026-09-29)

Cited by **searchable anchor rather than line number**. Four rows used `file:line` and one had
already rotted two days later: the grounding-threshold default was cited at
`query-api-construct.ts:89`, which is now a comment - the `?? 0.7` moved to line 90. The claim was
still true; only the number was wrong, which is the worst kind of stale because an off-by-one still
looks right. The other three were re-verified and were correct. Anchors do not drift with edits
above them, and the three rows that already used symbol names (`FRESHNESS_ALARM_WINDOW_HOURS`,
`SYNC_SCHEDULE_HOURS_UTC`, `production-deploy-guard.ts`) had not rotted at all.

Every checkable claim the deck makes about *this system*, traced to the code that implements it:

| Deck claim | Verified against |
| --- | --- |
| Three stacks today, two after cutover | `infra/app.ts`, `buildApp` - the Docs stack is appended ONLY with `--context docsStack=true` (D-51; the Web stack was removed, ticket 20), so the core is three: legacy `RagStack` plus the two target stacks. Ticket 25 deletes `RagStack`. |
| Guardrail: contextual grounding, BLOCK-only, threshold 0.7 provisional, applied once in the Answer policy | `query-api-construct.ts`, search `groundingThreshold ?? 0.7`, action BLOCK set explicitly because the default is detect-but-do-not-block; no in-call guardrail (D-49) |
| Daily cap is atomic - two questions at the cap cannot both pass | `dynamo-cost-guard.ts`, search `new TransactWriteCommand` - one of them, kill-switch condition and counter increment as a single transaction |
| Raw `cdk deploy` at production fails at the app entry point; GitLab CI only | `production-deploy-guard.ts` - it THROWS when `env=prod` and `GITLAB_CI !== 'true'`; it does not quietly downgrade to non-prod |
| One lane: freshness gate before any lookup or paid work | `router.ts`, `steps()` - `freshnessGate.authorizeAnswering` runs first, then the cost guard, exact lookup, generate and `answerPolicy.finalise` (D-53, D-69) |
| A stale index answers and warns; only the pause blocks | `router.ts` returns `freshness/paused` only on `decision === 'blocked'`; `index` is on every answer (D-75); warn threshold `indexWarnAfterHours`, default 48 |
| Ops is paged at 18h without a verified watermark | `FRESHNESS_ALARM_WINDOW_HOURS` computes to 18 (derived, D-40) |
| Sync at 03:00 & 15:00 UTC, so one missed run leaves 24h | `SYNC_SCHEDULE_HOURS_UTC`; 12h gap, so one miss is 24h, inside the 48h warning threshold |

One correction came out of it beyond Jira: nothing. The rest of the deck's system claims hold as
written.

## Rendered and checked in a browser

**2026-11-18: diagrams refreshed to D-80 (D-81).** Slides 6, 7, 8, 10, 11 and the appendix were
edited to the merged system: one Query pipeline lane, no Jira, no IP allowlist, no in-call
guardrail, no 28-hour refusal, the engine commit/release. The map's Jira node became `n-obs`
(AUDIT & ALARMS) on the same wire 12; the walkthrough has 9 beats. The inline script parses
(`new Function` check). The browser render of this version is recorded in D-81, not here.

A single 80 KB file with an interactive SVG map is exactly the kind of artefact that parses fine
and throws on load. It is checked by rendering it, not by parsing it.

**2026-09-27** (current file, after the Jira correction):

- No console errors, on load or while stepping; the map still works and the Jira node returns its
  corrected detail.
- Keyboard navigation confirmed by dispatching `ArrowRight` to the document.
- The HUD counter is **step-within-slide**, not slide number - "6/14" on the map means wire 6 of
  14. Easy to misread as a navigation bug.

**2026-09-24** (still true of the current file; re-checked above where noted):

- Zero external references, confirmed against the live DOM. It genuinely runs with no network.
- All 20 slides reachable by keyboard (14 main line + 6 appendix).
- Every slide has speaker notes - none empty, none under 250 characters; 23,110 total. Slide 13
  (the RAG-variations close) carries the most, at 3,596.
- `playPath('sync')` and `playPath('query')` both run clean and light 13 of the 14 wires; 14 nodes
  present.
- The map's schedule band reads "SCHEDULED - 03:00 & 15:00 UTC", matching `SYNC_SCHEDULE_HOURS_UTC`.

That first run was made at 08:22 and the deck then changed five times the same day, which is how
the Jira claim survived it. **Re-render after editing; a dated check is only about the file it ran
against.**

Repeat it with:

```bash
cd presentation && python3 -m http.server 8847 --bind 127.0.0.1
# then open http://127.0.0.1:8847/rag-system-overview.html
```

A `file://` URL works for presenting, but Chrome automation refuses it, which is why the check
uses a local server.
