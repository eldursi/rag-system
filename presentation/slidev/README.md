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
`slides.md`). The summary slide starts at about minute 25; questions run on it until minute 28. 7 backup slides follow
it, after a divider; show them only when someone asks. The presenter view is also at `http://localhost:3030/#/presenter/1` while `pnpm run dev`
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

The docs embed 7 animated GIFs made from these slides, in the light theme, in `docs/assets/animations/`:
`architecture-full.gif` (slide 8, the whole diagram), `question-path.gif` (slide 9 and the last step of slide 10:
steps 1 to 3 and 7), `question-path-2.gif` (slide 10, steps 4 to 6), `sync-path.gif` (slide 14, steps A to C),
`sync-path-2.gif` (slide 15, steps D to F), `feedback-email.gif` (slide 32, step 1) and `feedback-email-2.gif` (slide 32,
steps 2 to 4). Each has 1 frame per click, 1.8 s
per step and 3 s on the last. The 6 GIFs of the paths and the feedback email show only the part of the diagram that their steps use, with the
caption wrapped to that width. Reason: the docs column is about 580 px wide.
There the whole diagram has labels of about 11 px; the crops give 13 to 18 px (the feedback crops about 14 px). When one of these slides changes, make its GIF again. Open
each step at `http://localhost:3030/#/<slide>?clicks=<n>`.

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
- `components/ArchDiagram.vue` is the architecture diagram, used by slides 8, 9, 10, 14 and 15. Each slide
  passes a scene name and its click count. Slide 8 (scene `full`) shows the question path first and adds the
  sync path on its 1 click; its 2 definition lines go into the component's slot. The table `scenes` in that file says, per click, which
  boxes and arrows are in focus and which caption appears under the diagram.
- Focus rule (owner, 2026-11-18): the part being discussed gets a thin coloured outline, and
  everything else drops to 40% opacity. Nothing else changes: no blur, no glow, no zoom. The first
  time a diagram appears (slide 8, backup slides 30 and 32) it is shown whole, with nothing dimmed. The opening and RAG
  diagrams (slides 2, 3, 4 and 6) and the refusal example (slide 12) end with a last click that shows the whole diagram again, because
  the PDF shows the last step.
- `components/SyncV5.vue` draws the sync of design 69 Shape C (backup slides 30 and 31, updated 2026-11-19 to
  the numbers of D-133 and D-134, and 2026-11-25 to D-136 and D-137): `part="export"` is ExportAll, `part="ingest"` is IngestAll and
  the data it reads. Source: `docs/diagrams/sync-design-69-v5-2026-11-19.svg`. The owner wording:
  "Add DynamoDB lock", "Remove DynamoDB lock", "publish to SNS
  OpsAlerts (email)", "Record the watermark in DynamoDB".
- `components/FeedbackFlow.vue` draws the feedback email (backup slide 32, D-167, built, not deployed) in the
  ArchDiagram style: 4 clicks walk the thumbs-down from `POST /feedback` to `FeedbackTable`, the stream to
  `FeedbackNotifyFn`, the daily cap in `CostTable`, and 1 email to `OpsAlerts`. Step 0 shows it whole. The same
  viewBox and sizes as ArchDiagram (1600 at 900 px). The failure path (queue and alarm) is red and dashed.
- 3 small diagrams fill the lower third of 3 slides, in the same style: `components/AccessRoutes.vue` (slide 13,
  the intended route through Backstage and the direct route that mode `none` leaves open and mode `secret-header`
  refuses; ADR-0019, ADR-0020), `components/CapTimeline.vue` (slide 18, the cap acts at once, Budgets data comes
  8 to 12 h later; ADR-0007) and `components/PassVsLoop.vue` (backup slide 33, 1 pass beside an agent loop; D-142,
  D-148). Each is a viewBox 1600 wide shown at 900 px, so 30-unit text projects at 24.8 pt.
- `components/MiniFlow.vue` draws the small left-to-right flows (slide 11 and backup slide 28). At 900 px it takes at
  most 4 boxes; with 5 the labels fall under 24 pt. `colour` sets
  the path colour (green sync, blue question) and `labels` the circle labels.
- The opening and the RAG introduction have 5 components in the same style (white background, thin navy boxes,
  open arrowheads, black numbered circles, the blue focus outline, 40% dimming):
  `DocsToday.vue` (slide 2, our docs in Backstage TechDocs, GitLab and Confluence, each with its own
  search, and links added by hand; why: `docs/research/rag-internal-docs-talks-2026-11-19.md`),
  `RagCompare.vue` (slide 3, a chat model on its own and with RAG), `RagPhases.vue` (slide 4, index then answer;
  the green and blue of the architecture diagram, with no step labels, because its letters count other steps),
  `EmbeddingMap.vue` (slide 5, chunks as points on a map) and `WorkedExample.vue` (slide 6, the
  live question of 2026-11-18 in 7 steps: question, 1024 numbers, 12 closest chunks, what the model gets,
  draft, grounding check, answer). With `variant="refusal"` the same component draws slide 12, its mirror image:
  the live-demo question that the docs cannot answer, as 1 dev audit record of 2026-11-26 shows it (question,
  12 closest chunks, a draft that cites 0 passages, grounding not run, the fixed sentence, the audit record with
  `no-evidence`, the `RefusalRate` alarm; the record is quoted in the slide note). Why each one: `docs/research/rag-intro-explainers-2026-11-19.md`,
  section 3.
- 1 icon per concept. `public/icons/model.svg` is a plain glyph for the language model (not an AWS
  icon), on a purple tile, not grey; `kb.svg` stands only for the Bedrock Knowledge Base.
- The AWS icons in `public/icons/` were cut from `docs/diagrams/aws-architecture-2026-11-19.svg`
  (AWS Architecture Icons, package 07312026).
- Type sizes live in `style.css` and in the SVG components. Do not go below 17 px for any text on
  the 980 px canvas, and below 24 pt for diagram labels projected at 1920 px. The rule: pt at 1920 =
  SVG units x (shown width / viewBox width) x 1.96 x 0.75. So a viewBox 1800 wide shown at 900 px needs
  33 units; ArchDiagram (1600 at 900 px) needs 30. The backup sync slides (SyncV5) stay at about 17 pt.
- No grey (owner, 2026-11-25): no grey fills, icon tiles or text. Secondary text is navy (`#1E3A5F` in
  the SVGs, `--deck-muted` in `style.css`). Rejected options and unused guardrail types have a dashed
  amber border and an amber label, not a dimmed row. Where red and green mark good and bad, a cross or
  a tick goes with them.

## The slides

| # | Slide | Ends at |
|---|---|---|
| 1 | Ask the docs (cover) | min 0.5 |
| 2 | Our docs live in 3 tools, with 3 search boxes | min 1.75 |
| 3 | The model has never read our docs (3 assistants) | min 2.75 |
| 4 | 2 phases: index ahead of time, answer in seconds | min 4 |
| 5 | Embeddings put similar passages close together | min 5.25 |
| 6 | An example question, from start to finish (8 clicks) | min 7.5 |
| 7 | Every answer links to its pages | min 8 |
| 8 | 2 paths, no servers | min 9.25 |
| 9 | No paid call until the cap says yes | min 10.25 |
| 10 | Now it costs money: 1 search, 1 answer, 2 checks | min 11.75 |
| 11 | No supporting passage, no answer (the 6 policy types, our 2 guardrails; 4 clicks) | min 12.75 |
| 12 | An example the docs cannot answer (8 clicks) | min 13.5 |
| 13 | Every employee may read every page we index | min 14.25 |
| 14 | Copy only what changed | min 15 |
| 15 | Index, then record the watermark | min 16 |
| 16-18 | Our own Knowledge Base, our own exporters. We gave up keyword search, then S3 Vectors added it. A count cap acts at once; budgets come hours late | min 19.75 |
| 19 | Ruled out, and why | min 20.25 |
| 20 | Live: 3 questions to dev | min 21.75 |
| 21 | The same 3 questions, as screenshots (only if the demo fails) | min 21.75 |
| 22 | Proven live in dev | min 22.5 |
| 23 | 8 gaps, and what unblocks each | min 23.25 |
| 24 | 3 areas to explore next | min 24.25 |
| 25 | 3 points, 1 ask (questions on this slide) | min 28 (30 at the latest) |
| 26 | Backup (divider) | backup |
| 27-31 | Why not fine-tune? Read-only tokens, listed sources only. Sonnet 4.5 was Legacy, so Haiku 4.5. ExportAll copies the pages in batches. IngestAll indexes 1 source at a time | backup |
| 32 | A thumbs-down lands in the alarm inbox (4 clicks; built, not deployed) | backup |
| 33 | 1 search, 1 answer: why there is no agent loop | backup |

## The live demo and its screenshots

Slide 20 is the live demo; slide 21 holds the same 3 questions as screenshots, 1 per click (2 clicks).
The screenshots are real dev answers of 2026-11-26, taken after the citation-link fix D-163 and before dev
switched to Converse with hybrid search at 17:55 UTC (D-180), so they show the RetrieveAndGenerate path, at
1280 x 800 and cropped to the answer card: `public/ui-dev-answer.png`, `ui-dev-related.png`,
`ui-dev-refusal.png`. `ui-dev-paused.png` (the kill switch, 429 "Service paused") is kept but not
shown. The "Related pages" link in `ui-dev-related.png` came from temporary exact-lookup test rows;
live, the table is empty until the first real sync. The PDF export shows only the last click (the
refusal); export with `--with-clicks` to get all 3. To retake them:

1. Get the API endpoint: `aws cloudformation describe-stacks --region eu-west-1 --stack-name RagRetrievalStack --query "Stacks[0].Outputs[?starts_with(OutputKey,'QueryApiEndpoint')].OutputValue | [0]" --output text`.
2. Start the chat page: `cd frontend/apps/standalone && VITE_RAG_API_BASE_URL=<endpoint> pnpm run dev`.
   Dev refuses a browser on localhost (403 `request/disallowed-origin`: no `trustedOrigins`, no
   OPTIONS route; seam test D6, 2026-11-26), so run it behind a local proxy.
3. Use a browser window 1280 x 800, in the light theme.
4. In a new conversation each, ask the 3 questions on slide 20. Wait for each whole answer.
5. Screenshot the window and crop to the question and its card:
   `sips -c <height> 680 --cropOffset 262 300 in.png --out out.png`.
6. Save them under the same 3 names in `public/`.

## Design rules this deck follows

From `docs/archive/research/architecture-presentation-practices-2026-11-18.md` and the owner:

- At most 25 words of body text per slide; the rest is in the notes.
- Titles (owner, 2026-11-25): option (a) of the slide phrasing review of 2026-11-25 (not in the repo),
  option (b) where a number in (a) did not hold. A mix of short labels and claims, 1 line each; no
  repeated "What X is" or "Consideration N:" frames. Style rules for new on-screen text:
  `docs/archive/research/slide-phrasing-2026-11-25.md`. A term gets 1 on-screen line where it first appears
  (`<p class="def">`): RAG (slide 3), vector (slide 4), Amazon Bedrock and grounding (slide 6), Knowledge Base and guardrail (slide 8), golden set (slide 11), watermark (slide 15), AgentCore (slide 22), MCP (slide 24).
  No glossary slide.
- 1 architecture diagram for the whole talk. Each click outlines the next step in the order the
  request or the page travels and shows its caption under the diagram. The note uses the same
  numbers (1 to 7) and letters (A to F). The legend sits inside the diagram; the sync path is dashed.
- Every effect lasts under 0.5 s and runs once. With "reduce motion" on in the operating system,
  the effects are off.
