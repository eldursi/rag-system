# The rag-system talk

A 28-minute conference talk for about 120 engineers (principal, senior and platform), including
people who have not met RAG yet. It has 25 slides, then 8 backup slides (a divider and 7). The 25 slides take 25 minutes, then questions until minute 28 (30 at the latest).
Every fact on a slide comes from a dated page in `docs/`, and each speaker note names that page under "Sources".

| File | What it is |
|---|---|
| [`slidev/`](slidev/README.md) | The deck. Install, present, keys, export and how to edit the notes are in its README. |
| `rag-system-talk.pdf` | The light PDF, 1 page per slide. Use it if the laptop or the network fails. |
| `rag-system-talk-dark.pdf` | The same PDF in the dark theme, for a dark room or an LED wall. |
| [`qa-prep.md`](qa-prep.md) | The 22 hardest questions with short answers, and the rehearsal plan. |

## The plan of the talk

The slide list, with each slide's time mark, is in one place: the table in [`slidev/README.md`](slidev/README.md).
Each note starts with a time mark such as `[min 12]`: the minute you should reach at the end of that slide.
Then comes "Say:" (what you say) and "Sources:" (paths and symbols, not spoken). If you are behind, say the 2 sync
slides in 1 sentence each.

The structure and the diagram style follow
`docs/research/rag-talks-and-aws-diagram-style-2026-11-18.md` (how AWS explains RAG to a newcomer,
and the AWS architecture-diagram style). The RAG introduction (slides 3 to 7) follows
`docs/research/rag-intro-explainers-2026-11-19.md` (8 non-AWS explainers: the diagram
shape, the order of ideas and what newcomers find hard). The opening (slides 1 and 2) follows
`docs/research/rag-internal-docs-talks-2026-11-19.md` (12 talks and write-ups by teams that built
an internal-docs assistant).

## Sources of the facts

Each slide's speaker note names its sources under "Sources". The main pages are `docs/system/architecture.md`,
`docs/system/failure-modes.md`, `docs/live-proof-2026-11-18.md`, `docs/live-proof-2026-11-26.md`,
`docs/decision-log.md`, the ADRs in `docs/adr/`, `deployment/production.json` and
`docs/diagrams/aws-architecture-2026-11-19.svg`. Slides that draw a design not yet run on real data say so on the slide.
