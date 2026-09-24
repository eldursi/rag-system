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
  four seconds; "Play a nightly sync" does the same for the overnight path. If the room is quiet,
  play the question twice: once while you narrate, once in silence.

The shape is the message: **two bands, two different times.** The top runs once a night with
nobody watching; the bottom runs in the two seconds after someone presses Enter. They meet in
exactly two places - the Knowledge Base and DynamoDB.

Don't try to cover all fourteen boxes. The three that repay attention are **SYNC WORKFLOW** (why a
lease exists), **DYNAMODB** (every safety property is a conditional write) and **ANSWER POLICY**
(the refusal).

Two further slides animate step-by-step rather than all at once: **slide 4** (a question travelling through
a RAG pipeline) and **slide 7** (the nightly ingestion workflow). Step them with `→`; each step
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

## Sources

System facts are drawn from `docs/decision-log.md` and the ADRs. The RAG-variation citations on
slide 13 are to primary papers: Gao et al. arXiv:2312.10997 (the Naive/Advanced/Modular taxonomy),
Asai et al. arXiv:2310.11511 (Self-RAG, ICLR 2024), arXiv:2401.15884 (Corrective RAG),
arXiv:2501.09136 (agentic RAG survey), arXiv:2501.00309 (GraphRAG). The "not recommended on an S3
vector bucket" claim about hierarchical chunking is quoted verbatim from AWS's chunking guide —
see the D-25 amendment in the decision log.
