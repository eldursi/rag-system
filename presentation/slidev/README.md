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
projector. The timer counts down from 28 minutes (`duration` and `timer` at the top of
`slides.md`). The last content slide ends at minute 24.5; questions fill the rest. The presenter view is also at `http://localhost:3030/#/presenter/1` while `pnpm run dev`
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
  the time mark (`[min 12.5]`) at its start. Then "Say:" holds what you say (about 130 words a
  minute, sentences of 20 words or fewer) and "Sources:" names the page each number comes from.
- The diagrams follow the AWS architecture-blog style: white background, thin lines, flat official
  icons with the name under each icon, open arrowheads, black numbered circles on the arrows,
  left-to-right flow. The rules and their sources are in
  `docs/research/rag-talks-and-aws-diagram-style-2026-11-18.md`.
- `components/ArchDiagram.vue` is the architecture diagram, used by slides 8 to 12. Each slide
  passes a scene name and its click count. The table `scenes` in that file says, per click, which
  boxes and arrows are in focus and which caption appears under the diagram.
- Focus rule (owner, 2026-11-18): the part being discussed gets a thin coloured outline, and
  everything else drops to 40% opacity. Nothing else changes: no blur, no glow, no zoom. The first
  time a diagram appears (slide 8, slide 14) it is shown whole, with nothing dimmed. The RAG
  diagrams (slides 2, 3 and 5) end with a last click that shows the whole diagram again, because
  the PDF shows the last step.
- `components/SyncV5.vue` draws the target sync of design 69 v5 (slides 14 and 15, labelled
  "Target design, being built"): `part="export"` is ExportAll, `part="ingest"` is IngestAll and
  the data it reads. Source: `docs/diagrams/sync-design-69-v5-2026-11-19.svg`. The owner wording:
  "Add DynamoDB lock", "Remove DynamoDB lock", "up to 6 batches per run", "publish to SNS
  OpsAlerts (email)", "Record the watermark in DynamoDB". Today's state machine is no longer in
  the deck; `public/sync-state-machine.svg` and `sync-states-notes.md` keep it for questions.
- `components/MiniFlow.vue` draws the small left-to-right flows (slides 13 and 17). `colour` sets
  the path colour (green sync, blue question) and `labels` the circle labels.
- The RAG introduction has 4 components in the same style (white background, thin grey boxes,
  open arrowheads, black numbered circles, the blue focus outline, 40% dimming):
  `RagCompare.vue` (slide 2, closed book and open book), `RagPhases.vue` (slide 3, index then ask;
  the green and blue of the architecture diagram, with no step labels, because its letters count other steps),
  `EmbeddingMap.vue` (slide 4, chunks as points on a map) and `WorkedExample.vue` (slide 5, the
  live question of 2026-11-18). Why each one: `docs/research/rag-intro-explainers-2026-11-19.md`,
  section 3.
- 1 icon per concept. `public/icons/model.svg` is a plain glyph for the language model (not an AWS
  icon); `kb.svg` stands only for the Bedrock Knowledge Base.
- The AWS icons in `public/icons/` were cut from `docs/diagrams/aws-architecture-2026-11-18.svg`
  (AWS Architecture Icons, package 07312026).
- Type sizes live in `style.css` and in the SVG components. Do not go below 17 px for any text on
  the 980 px canvas, and below 24 px for diagram labels projected at 1920 px.

## The slides

| # | Slide | Ends at |
|---|---|---|
| 1 | Cover | min 0.5 |
| 2 | Closed book and open book: the model alone, then with our pages | min 1.5 |
| 3 | RAG in 2 phases: index, then ask | min 2.5 |
| 4 | Chunks and embeddings as points on a map | min 3.5 |
| 5 | 1 question from start to finish | min 4.75 |
| 6 | Why not fine-tuning, and why not paste in every page | min 5.25 |
| 7 | Citations, refusals and follow-ups | min 6 |
| 8 | What we built: the full architecture diagram | min 7 |
| 9-12 | The question path (9, 10) and the sync path (11, 12) on the same diagram | min 11 |
| 13 | How the exporters reach GitLab and Confluence (target design) | min 12 |
| 14 | The sync, part 1: ExportAll (target design, design 69 v5) | min 13.25 |
| 15 | The sync, part 2: IngestAll (target design, design 69 v5) | min 14.25 |
| 16-17 | What a guardrail is, then our 2 guardrails | min 16.25 |
| 18-21 | Considerations 1 to 4: knowledge base and loading, vector store and search, call and model, cost | min 20.5 |
| 22 | What was proven on 2026-11-18 | min 21.75 |
| 23-24 | Next steps, later | min 24.5 |
| 25 | Questions | min 28 (30 at the latest) |

## Design rules this deck follows

From `docs/research/architecture-presentation-practices-2026-11-18.md` and the owner:

- At most 25 words of body text per slide; the rest is in the notes.
- Plain titles, no slogans, on 1 line (owner, 2026-11-19).
- 1 architecture diagram for the whole talk. Each click outlines the next step in the order the
  request or the page travels and shows its caption under the diagram. The note uses the same
  numbers (1 to 7) and letters (A to F).
- Every effect lasts under 0.5 s and runs once. With "reduce motion" on in the operating system,
  the effects are off.
