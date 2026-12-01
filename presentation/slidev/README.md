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
next slide and a 36-minute countdown. Put that window on the laptop and the deck on the projector.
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

The talk has 4 parts. A problem hook. Then "How RAG works" in 8 steps, after the "RAG, step by
step" carousel the owner chose on 1 Dec 2026: 1 running example (the Incident Response Runbook and
"Who owns the communications?"), a step badge, a phase tag and a progress bar
(`components/StepHead.vue`). Then the AWS architecture: a recap that names the AWS part behind each
step, and the full AWS map. Then the story, from the demo to the ask.

The 26 talk slides take 33 minutes. Questions run on slide 27 until minute 36. The backup slides
follow a divider; each title is the question it answers. Show them only on request.

| # | Slide | Ends at |
|---|---|---|
| 1 | Ask the docs (cover) | min 0.25 |
| 2 | What payment types do we offer on the website? | min 1.5 |
| 3 | How RAG answers a question | min 2.5 |
| 4 to 11 | Steps 1 to 8: Load, Chunk, Embed, Store, Query, Retrieve, Augment, Generate | min 8.5 |
| 12 | The 8 steps, and the AWS part behind each | min 9.5 |
| 13 | The same steps as 2 paths on AWS | min 11 |
| 14 | On our sample docs, it answers with its sources (live demo 1) | min 14.5 |
| 15 | How that passage reached the answer | min 16 |
| 16 | Search by meaning finds "comms" for "communications" | min 16.75 |
| 17 | Exact codes: right page first in 5 of 8, up from 4 | min 18 |
| 18 | When no page supports an answer, it says so (live demo 2) | min 19 |
| 19 | 3 ways to say no, and what a yes does not prove | min 20 |
| 20 | Approved pages only, but no sign-in yet | min 21.5 |
| 21 | We load the pages ourselves, so the vectors stay ours | min 22.25 |
| 22 | How a changed runbook is meant to reach the index | min 25 |
| 23 | A daily cap, because budget data arrives hours late | min 28 |
| 24 | What we have shown, on 21 sample pages in dev | min 29.5 |
| 25 | What we cannot know until it runs on company pages | min 30.5 |
| 26 | The ask: accounts for a pilot on real pages | min 32 |
| 27 | Questions (backup index) | min 36 |
| 28 onward | Backup, by question | backup |

If you are behind, say slides 20 and 21 in 1 sentence each. The steps of the teaching part are the
same in every RAG system; the AWS names appear only from slide 12 on.

A copy of the deck before this restructure is in `backup/` (slides, style and PDF of 1 Dec 2026).

## The live demo

Slide 14 asks "What is the on-call escalation process?" and slide 18 asks the Lisbon Wi-Fi question,
live in dev. Each slide also shows the recorded answer of 30 November, so it is the fallback when the
demo fails. Do these steps the day before and 30 minutes before the talk:

1. Check that dev is deployed (`docs/deploy-dev-from-a-laptop.md`; dev was torn down on 28 Nov and
   redeployed on 30 Nov) and that it holds all 21 sample pages: 11 GitLab (`sample-corpus/`) and 10
   Confluence (`sample-confluence/README.md`, "Load into dev"). A sync state reset
   (`docs/RUNBOOK.md`) empties the `gitlab/` and `confluence/` prefixes; then load them again.
2. Check that the daily cap is not spent (40 a day in dev) and that the Spend stop is off.
3. Get the API endpoint:
   `aws cloudformation describe-stacks --region eu-west-1 --stack-name RagRetrievalStack --query "Stacks[0].Outputs[?starts_with(OutputKey,'QueryApiEndpoint')].OutputValue | [0]" --output text`.
4. Open the Bruno collection (`bruno/README.md`), set its base URL to that endpoint, and set a large
   font for the response view. The local chat page is gone (D-242). When the Deployer reports a
   Backstage page (`DEPLOYER.md` section 5, check 9), ask in its widget instead.
5. Ask both questions once. The escalation answer varies between runs; the escalation path itself
   must match slide 14. If the core answer differs, update slide 14 from the new answer, with its date.

The recorded answers, traces and checks are in `.claude/reports/dev-answers-2026-11-30/` (not
committed). The old screenshots `public/ui-*.png` are no longer used by the deck.

## Edit the slides and the notes

- Slides are separated by a line with `---`. A slide with settings starts with a block between 2
  `---` lines (for example `clicks: 3`).
- The speaker note is the HTML comment (`<!-- ... -->`) at the end of the slide. It holds the time
  mark (`[min 12.5]`), then "Say:" (what you say, about 130 words a minute), then 1 "Sources:" line
  (files, symbols and doc pages; not spoken).
- Keep body text short: 1 point per slide, with the claim in the title. A new term gets 1 on-screen line (`<p class="def">`)
  where it first appears. There is no glossary slide.
- The main talk draws the 2 paths with `components/PathDiagram.vue` (slides 15 and 22), at canvas
  scale, on 1 fixed layout: the question path in blue on top, the sync path in green below, into
  the index. The full AWS map (`components/ArchDiagram.vue`) is slide 13. The meaning map of steps 4 to 6 is `components/MeaningMap.vue` (positions drawn by hand).
- Focus rule: the part in focus gets a thin coloured outline; everything else drops to 40% opacity.
  No blur, glow or zoom. Every effect lasts under 0.5 s; "reduce motion" turns them off.
- Style: AWS architecture-blog style (white background, thin lines, open arrowheads, black numbered
  circles, official icons from `public/icons/`). No grey: secondary text is navy (`#1E3A5F`,
  `--deck-muted` in `style.css`). Where red and green mean bad and good, a cross or a tick goes with them.
- Type sizes, main slides (`class: m`): titles 36 px, body at least 24 px, labels at least 21 px on
  the 980 px canvas, which is about as wide as a 960 pt PowerPoint slide. Backup slides
  (`class: b`): at least 21 px. 3 dense backup slides keep the old sizes. Older rule, kept for the
  backup diagrams: no diagram label under 24 pt at 1920 px.
  pt = SVG units x (shown width / viewBox width) x 1.96 x 0.75. So a viewBox 1600 wide shown at
  900 px needs 30 units; 1800 wide needs 33. The backup sync slides stay at about 17 pt; each is followed by its decision written out as a table.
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
