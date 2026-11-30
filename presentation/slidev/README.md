# The deck (Slidev)

Slidev is a slide tool: you write the slides in Markdown (`slides.md`), and it shows them in a
browser. This folder is its own pnpm project with its own lock file. It does not touch the CDK
project at the repository root. You need Node 22.12 or newer and pnpm 12 (pinned in `package.json`).

## Run it

```bash
cd presentation/slidev
pnpm install
pnpm run dev      # opens the deck in the browser, at http://localhost:3030
pnpm run build    # static copy of the deck in dist/ (git-ignored)
```

Present from `pnpm run dev`. Press `p` for the presenter view: a second window with the notes, the
next slide and a 28-minute countdown. Put that window on the laptop and the deck on the projector.
Use the light theme on stage (`d` switches).

Keep a built `dist/` on the laptop as the backup. It uses hash URLs (`/#/7`), so any static web
server can host it: run `python3 -m http.server 8848` inside `dist/` and open `http://127.0.0.1:8848/`.

| Key | What it does |
|---|---|
| `→` or `Space` | Next step (the next arrow on a diagram), then the next slide |
| `←` or `Shift`+`Space` | Previous step |
| `↓` / `↑` | Next / previous slide, skipping the steps |
| `p` | Presenter view in a new window |
| `f` | Fullscreen on and off |
| `d` | Light or dark theme |
| `o` | Overview of all slides; `Esc` closes it |
| `g` | Go to a slide by number |

`p` and `f` come from `setup/shortcuts.ts`; the other keys are Slidev defaults.

## The slides

The 26 slides take 25.5 minutes. Questions run on slide 26 until minute 28 (30 at the latest). The
backup slides follow a divider; show them only on request.

| # | Slide | Ends at |
|---|---|---|
| 1 | Ask the docs (cover) | min 0.5 |
| 2 | Our docs live in 3 tools, with 3 search boxes | min 1.75 |
| 3 | The model has never read our docs | min 2.75 |
| 4 | 2 phases: index ahead of time, answer in seconds | min 4 |
| 5 | Embeddings put similar passages close together | min 5.25 |
| 6 | An example question, from start to finish | min 7.5 |
| 7 | Every answer links to its pages | min 8 |
| 8 | 2 paths, no servers | min 9.25 |
| 9 | No paid call until the cap says yes | min 10.25 |
| 10 | Now it costs money: 1 search, 1 answer, 2 checks | min 11.75 |
| 11 | No supporting passage, no answer | min 12.75 |
| 12 | An example the docs cannot answer | min 13.5 |
| 13 | Every employee may read every page we index | min 14.25 |
| 14 | Until the company gateway, ask from your coding tool | min 14.75 |
| 15 | Copy only what changed | min 15.5 |
| 16 | Index, then record the last complete sync | min 16.5 |
| 17 | Our own Knowledge Base, our own exporters | min 17.75 |
| 18 | We gave up keyword search, then S3 Vectors added it | min 19 |
| 19 | A count cap acts at once; budgets come hours late | min 20.25 |
| 20 | Ruled out, and why | min 20.75 |
| 21 | Live: 3 questions to dev | min 22.25 |
| 22 | The same 3 questions, as screenshots (only if the demo fails) | min 22.25 |
| 23 | Proven live in dev | min 23 |
| 24 | 8 gaps, and what unblocks each | min 23.75 |
| 25 | 3 areas to explore next | min 24.75 |
| 26 | 3 points, 1 ask | min 28 |
| 27 | Backup (divider) | - |
| 28 | Why not fine-tune? | backup |
| 29 | Read-only tokens, listed sources only | backup |
| 30 | Sonnet 4.5 was Legacy, so Haiku 4.5 | backup |
| 31 | ExportAll copies the pages in batches | backup |
| 32 | IngestAll indexes 1 source at a time | backup |
| 33 | A thumbs-down lands in the alarm inbox | backup |
| 34 | 1 search, 1 answer: why there is no agent loop | backup |

If you are behind, say slides 14 and 15 in 1 sentence each.

## The live demo

Slide 21 asks 3 questions to the dev account; slide 22 shows the same 3 as screenshots. Do these
steps the day before and 30 minutes before the talk:

1. Check that the dev corpus still holds the sample pages and that no ingestion job failed. A sync
   state reset (`docs/RUNBOOK.md`, the entry on a sync state that does not parse) empties the
   `gitlab/` and `confluence/` prefixes. After it, load the sample pages again, or the demo has
   nothing to cite.
2. Check that the daily cap is not spent (40 a day in dev) and that the Spend stop is off.
3. Get the API endpoint:
   `aws cloudformation describe-stacks --region eu-west-1 --stack-name RagRetrievalStack --query "Stacks[0].Outputs[?starts_with(OutputKey,'QueryApiEndpoint')].OutputValue | [0]" --output text`.
4. Start the chat page: `cd frontend/apps/standalone && VITE_RAG_API_BASE_URL=<endpoint> pnpm run dev`.
   Dev accepts only browser origins in its `allowedOrigins` context, so add the local origin there or
   run the page behind a local web server that adds the origin.
5. Ask the 3 questions once. The slide tags ("1 link", "2 links", "refusal") come from the answers
   of 26 November, before hybrid search went live. Nobody has checked them on the current answer
   path. If an answer differs, change the tag or retake the screenshots.

To retake the screenshots: use a browser window of 1280 x 800 in the light theme, ask each question
in a new conversation, and crop to the question and its card
(`sips -c <height> 680 --cropOffset 262 300 in.png --out out.png`). Save them in `public/` as
`ui-dev-answer.png`, `ui-dev-related.png` and `ui-dev-refusal.png`.

## Edit the slides and the notes

- Slides are separated by a line with `---`. A slide with settings starts with a block between 2
  `---` lines (for example `clicks: 3`).
- The speaker note is the HTML comment (`<!-- ... -->`) at the end of the slide. It holds the time
  mark (`[min 12.5]`), then "Say:" (what you say, about 130 words a minute), then 1 "Sources:" line
  (files, symbols and doc pages; not spoken).
- At most 25 words of body text per slide. A new term gets 1 on-screen line (`<p class="def">`)
  where it first appears. There is no glossary slide.
- 1 architecture diagram for the whole talk: `components/ArchDiagram.vue`, used by slides 8, 9, 10,
  15 and 16. Each click outlines the next step and shows its caption. The question path is numbered
  1 to 7 (blue); the sync path is lettered A to F (green, dashed).
- Focus rule: the part in focus gets a thin coloured outline; everything else drops to 40% opacity.
  No blur, glow or zoom. Every effect lasts under 0.5 s; "reduce motion" turns them off.
- Style: AWS architecture-blog style (white background, thin lines, open arrowheads, black numbered
  circles, official icons from `public/icons/`). No grey: secondary text is navy (`#1E3A5F`,
  `--deck-muted` in `style.css`). Where red and green mean bad and good, a cross or a tick goes with them.
- Type sizes: no text under 17 px on the 980 px canvas, and no diagram label under 24 pt at 1920 px.
  pt = SVG units x (shown width / viewBox width) x 1.96 x 0.75. So a viewBox 1600 wide shown at
  900 px needs 30 units; 1800 wide needs 33. The backup sync slides stay at about 17 pt.
- The docs use the images listed in `scripts/docs-images.mjs`. When a listed slide changes, run
  `pnpm run docs-images` and commit the images in `docs/assets/slides/`. The script finds slides by title
  and captures each step. Install Chromium with `pnpm exec playwright install chromium` if needed.
- GIF generation needs Pillow. To use a temporary environment:

  ```bash
  python3 -m venv /tmp/rag-docs-images-venv
  /tmp/rag-docs-images-venv/bin/pip install Pillow
  DOCS_IMAGES_PYTHON=/tmp/rag-docs-images-venv/bin/python3 pnpm run docs-images
  ```

  The images appear in the system map, architecture, diagrams, employee and content-owner journeys,
  coding-tool guide, alternatives and cost, Runbook, and data-flow inventory.
