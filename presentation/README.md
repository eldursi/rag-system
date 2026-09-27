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

- **Step it with `→`.** Eight beats, each lighting the boxes and wires it talks about and swapping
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
lease exists), **DYNAMODB** (every safety property is a conditional write) and **ANSWER POLICY**
(the refusal).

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
endpoint, with the machine you are presenting from inside the IP allowlist (ADR-0009). The notes
tell you not to debug it live, which only works if you checked beforehand. Do it the morning of,
not five minutes before:

```bash
RAG_BASE_URL="https://<api-id>.execute-api.eu-west-1.amazonaws.com/prod/" \
  RAG_SMOKE_GROUNDED_Q="<a question the indexed corpus answers>" npm run smoke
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
arXiv:2501.09136 (agentic RAG survey), arXiv:2501.00309 (GraphRAG). The "not recommended on an S3
vector bucket" claim about hierarchical chunking is quoted verbatim from AWS's chunking guide —
see the D-25 amendment in the decision log.

## Claims audited against the code (2026-09-27)

The Jira error below was found by chance - by reading slide 1. That is not a method, so every
checkable claim the deck makes about *this system* was then traced to the code that implements it.
Verified, each against the named source:

| Deck claim | Verified against |
| --- | --- |
| Three stacks today, two after cutover | `infra/app.ts:236-237` - Docs/Web stacks are appended ONLY when their pre-built asset dirs exist, so the core is three. (Run `mkdocs build` first and `cdk synth` lists five - not a contradiction, but it looks like one.) |
| Guardrail: contextual grounding, BLOCK-only, threshold 0.7 provisional | `query-api-construct.ts:89` (`?? 0.7`), action BLOCK set explicitly because the default is detect-but-do-not-block |
| Daily cap is atomic - two questions at the cap cannot both pass | `dynamo-cost-guard.ts:68` - one `TransactWriteCommand`, kill-switch condition and counter increment as a single transaction |
| Raw `cdk deploy` at production fails at the app entry point; GitLab CI only | `production-deploy-guard.ts` - it THROWS when `env=prod` and `GITLAB_CI !== 'true'`; it does not quietly downgrade to non-prod |
| Freshness is checked before EVERY lane, EXACT included | `router.ts:109` - `authorizeAnswering()` runs before both `routeExact` and `routeAgentic`, and before any paid work |
| Ops is paged at 18h against the 28h ceiling | `FRESHNESS_ALARM_WINDOW_HOURS` computes to 18 (derived, D-40); 28h is D-26 |
| Sync at 03:00 & 15:00 UTC, so one missed run leaves 24h | `SYNC_SCHEDULE_HOURS_UTC`; 12h gap, so one miss is 24h, still inside 28h |

One correction came out of it beyond Jira: nothing. The rest of the deck's system claims hold as
written.

## Re-verified after later edits (2026-09-27)

The 2026-09-24 verification below was real, but it stopped being about *this* file: the deck was
rendered at 08:22 that day and then changed five more times, up to 19:04. A verification that
predates five commits is a claim about a version nobody ships. Re-rendered today, after correcting
the Jira claims:

- **No console errors**, on load or while stepping; the interactive map still works and clicking
  the Jira node returns its (now corrected) detail text.
- **Keyboard navigation confirmed** by dispatching `ArrowRight` to the document. Note for whoever
  repeats this: driving the deck with *synthetic* OS-level key events through browser automation
  did not reach the page, which looks exactly like broken navigation and is not. Dispatch the
  event, or step with a real keyboard.
- The HUD counter is **step-within-slide**, not slide number - "6/14" on the map means wire 6 of
  14, not slide 6. Easy to misread as a navigation bug.

**Why the deck changed:** it claimed the system covers Jira. It does not. `buildLiveData` returns
`NoopLiveData` unless `JIRA_BASE_URL`/`JIRA_EMAIL`/`JIRA_API_TOKEN` are all set, no stack sets
them, and D-26 defers live Jira explicitly. The lane is built and tested, so the fix qualifies the
claim rather than deleting the story - but the title slide no longer promises a source the system
does not read.

## Browser-verified (2026-09-24)

Until now this deck had only ever been checked *structurally* — that the HTML parses, the links
resolve, the notes extract. It had never been rendered. An 80 KB single file with an interactive
SVG map is exactly the kind of artefact that parses fine and throws on load, and nobody would have
known until it was on a projector.

Rendered in Chrome from a local HTTP server and exercised:

- **No console errors or unhandled rejections**, on load or while stepping.
- **Zero external references** — confirmed against the live DOM, not just the source. It genuinely
  runs with no network.
- **All 20 slides** reachable by keyboard (14 main line + 6 appendix); stepping reaches the final
  appendix slide.
- **Every slide has speaker notes** — none empty, none under 250 characters, 23,110 characters in
  total. Slide 13 (the RAG-variations close) carries the most, at 3,596.
- **The architecture map works**: `playPath('sync')` and `playPath('query')` both run clean and
  light 13 of the 14 wires; clicking a node swaps the caption to that node's detail (verified on
  the S3 evidence spine); 14 nodes present, as documented.
- The map's schedule band reads **"SCHEDULED — 03:00 & 15:00 UTC"**, matching
  `SYNC_SCHEDULE_HOURS_UTC`.

Repeat it with:

```bash
cd presentation && python3 -m http.server 8847 --bind 127.0.0.1
# then open http://127.0.0.1:8847/rag-system-overview.html
```

A `file://` URL works for presenting, but Chrome automation refuses it, which is why the check
uses a local server.
