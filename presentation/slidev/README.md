# The deck (Slidev)

Slidev is a slide tool: you write the slides in Markdown (`slides.md`) and it shows them in a
browser. This folder is its own pnpm project with its own lock file. It does not touch the CDK
project at the repository root.

You need Node 22.12 or newer and pnpm 12 (pinned in `package.json`).

## Install

```bash
cd presentation/slidev
pnpm install
```

`pnpm-workspace.yaml` allows 1 build script: `playwright-chromium`, which downloads the headless
Chromium that the PDF export uses.

## Present

```bash
pnpm run dev
```

The deck opens in your browser. For the presenter view, press `p`. A second window opens with the
notes, the next slide and the timer. Put that window on your laptop screen and the deck on the
projector. The timer counts down from 29 minutes (`duration` and `timer` at the top of
`slides.md`). The presenter view is also at `http://localhost:3030/#/presenter/1` while `pnpm run dev`
runs.

The deck opens in the theme of your operating system. Use the light theme on stage: press `d` to
switch.

## Keys

| Key | What it does |
|---|---|
| `→` or `Space` | Next step (the next arrow on a diagram), then the next slide |
| `←` or `Shift`+`Space` | Previous step |
| `↓` / `↑` | Next / previous slide, skipping the steps |
| `p` | Open the presenter view (notes, next slide, timer) in a new window |
| `f` | Fullscreen on and off |
| `d` | Light or dark theme |
| `o` | Overview of all slides; `Esc` closes it |
| `g` | Go to a slide by number |

`p` and `f` come from `setup/shortcuts.ts`; the other keys are Slidev defaults.

## Export

```bash
pnpm run export        # light PDF: ../rag-system-talk.pdf
pnpm run export:dark   # dark PDF:  ../rag-system-talk-dark.pdf
pnpm run build         # static site in dist/ (open it through a web server)
```

The PDF export needs the `playwright-chromium` package. It is a dev dependency here, so
`pnpm install` brings it. Each PDF page shows the last step of its slide.

The static site uses hash URLs (`/#/7`), so any static web server can host `dist/`. To check it
locally, run `python3 -m http.server 8848` inside `dist/` and open `http://127.0.0.1:8848/`.

## Edit the slides and the notes

- Slides are separated by a line with `---`. A slide that needs settings starts with a small block
  between 2 `---` lines (for example `clicks: 3`).
- The speaker note of a slide is the HTML comment (`<!-- ... -->`) at the end of that slide. Keep
  the time mark (`[min 12.5]`) at its start, and name the page each number comes from.
- The architecture diagram is 1 component, `components/ArchDiagram.vue`, used by slides 6 to 11
  and 14. Each slide passes a scene name and its click count. The table `scenes` in that file says,
  per click, which arrows, boxes and badges are in focus and which callout (at most 8 words)
  appears. Change a step there, and every slide that uses it stays consistent.
- Spotlight rule (owner, 2026-11-18): the diagram stays at the same size and place on every slide
  (slides 6 to 10 fade into the next one). Only the focus is in colour, with a soft glow;
  everything else is greyed out. Slide 12 does the same for the sync state machine with
  `components/StateSpotlight.vue` over `public/sync-state-machine.svg` (7 clicks, 1 per phase).
- The AWS icons in `public/icons/` were cut from `docs/diagrams/aws-architecture-2026-11-18.svg`
  (AWS Architecture Icons, package 07312026). The full diagram is in `public/` too.
- Type sizes live in `style.css`. Do not go below 17 px for any text on the 980 px canvas: that
  is 24 pt when projected at 1920 px.

## The slides

| # | Slide | Ends at |
|---|---|---|
| 1 | Cover | min 1 |
| 2 | Six requirements | min 2 |
| 3 | The 6 keys in `deployment/production.json` | min 3 |
| 4 | The env contract (skip if behind) | min 3.5 |
| 5 | The 2 guardrails (code) | min 4.5 |
| 6-11 | The architecture diagram: overview, ask (3 slides), sync (2 slides) | min 10.5 |
| 12 | The sync state machine, 7 phases | min 13.5 |
| 13 | TypeScript and Python, and the libraries | min 14.5 |
| 14 | Operate and pay (diagram) | min 15.5 |
| 15 | Resilience patterns for Bedrock | min 16.5 |
| 16-20 | What we considered: the KB, the vector store, the call and the model, the guardrails, the cost | min 21.5 |
| 21 | The 2 cron rules (skip if behind) | min 22 |
| 22 | Our own exporters, twice a day | min 23 |
| 23 | The evidence: 4 numbers | min 24 |
| 24 | The chat UI | min 25 |
| 25 | What remains: soon | min 26.5 |
| 26 | What remains: later | min 28 |
| 27 | What agentic RAG opens up: today, next, then | min 29 |

## Design rules this deck follows

From `docs/research/architecture-presentation-practices-2026-11-18.md` and the owner:

- At most 25 words of body text per slide; the rest is in the notes.
- Every title is a sentence that states the point.
- 1 diagram for the whole talk. Each click lights the next arrow in the order the request or the
  document travels, dims the rest and shows 1 numbered callout. The note uses the same numbers.
- Every effect lasts under 0.5 s and runs once. With "reduce motion" on in the operating system,
  the effects are off.
