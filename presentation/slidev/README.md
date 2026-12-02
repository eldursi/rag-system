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

Present from `pnpm run dev`. Press `p` for the presenter view: a second window with the notes and
the next slide. Put that window on the laptop and the deck on the projector. The deck follows the
system theme; use the light theme on stage (`d` switches).

The slides for the indexing outcomes, the retrieval decision, safeguards, answer validation, refusal, the recorded
answer, the cost timeline and the MCP gateway contain looping GIFs. The detailed workflows and feedback use click-through
builds: press the right arrow or Space to reveal each step. The PDF shows the final state; it cannot
play animations. The embedded GIFs in `public/animations/` are snapshots. Update them whenever their
source slides change. Original GIFs in `docs/assets/animations/` are historical versions.

Keep a built `dist/` on the laptop as the backup. It uses hash URLs (`/#/7`), so any static web
server can host it: run `python3 -m http.server 8848` inside `dist/` and open `http://127.0.0.1:8848/`.
`rag-system-slides.pdf` is the exported deck (final state of every slide). Make it with `pnpm run export`:
it first runs `scripts/check-print-overflow.mjs`, which fails if any slide content reaches past its slide edge.
Chrome cannot split an SVG across PDF pages, so a diagram only 2 px too tall moves to the next page and
that slide covers it; the live deck still looks right. `pnpm run check-pdf` runs the check alone.
`pnpm run export-dark` runs the same check and writes the dark-theme copy, `rag-system-slides-dark.pdf` (git-excluded).

| Key | What it does |
|---|---|
| `→` or `Space` | Next step (the next part of a diagram), then the next slide |
| `←` or `Shift`+`Space` | Previous step |
| `↓` / `↑` | Next / previous slide, skipping the steps |
| `p` | Presenter view in a new window |
| `f` | Fullscreen on and off |
| `d` | Light or dark theme |
| `o` | Overview of all slides; `Esc` closes it |
| `g` | Go to a slide by number |

`p` and `f` come from `setup/shortcuts.ts`; the other keys are Slidev defaults.

## The slides

A technical design review in 8 sections, with no time limit: what the application is, how it is
built, why, how it was evaluated and where it goes next. `slides.md` holds the cover and imports 1
file per section from `pages/`. The full speaker notes, in order, are in `speaker-notes.md`. The
review findings behind the deck are in `.claude/reports/architecture-review-2026-12-01.md` (not committed).

| Slides | Section | File |
|---|---|---|
| 1 | Cover | `slides.md` |
| 2-6 | 01 Problem and application | `pages/01-problem.md` |
| 7-9 | 02 Solution architecture | `pages/02-architecture.md` |
| 10-17 | 03 Document ingestion | `pages/03-ingestion.md` |
| 18-27 | 04 Document indexing | `pages/04-indexing.md` |
| 28-46 | 05 Retrieval and answer generation | `pages/05-answering.md` |
| 47-64 | 06 Application integration, security and platform operations | `pages/06-security-platform.md` |
| 65-72 | 07 Evaluation and demonstration | `pages/07-evaluation.md` |
| 73-83 | 08 MCP, integrated architecture and readiness | `pages/08-evolution-pilot.md` |
| 84-93 | Appendix A1-A9, shown only when asked | `pages/appendix.md` |

The running example is the sample Incident Response Runbook and the question "Who owns the
communications?". The opening and closing example is "What payment types do we offer on the
website?"; it is never shown as a system output.

PDF copies of earlier deck versions are in `backup/`, `backup-0112/`, `backup-13.10/` and `backup-14.25/`. They are snapshots only; `backup/slides-2026-12-01.md` names components that no longer exist and does not build.

## The live demo

Slide 70 asks 3 questions live in dev, through Bruno: "What is the on-call escalation process?",
the follow-up "Who owns the communications?", and the Lisbon guest Wi-Fi question. Slides 71 and 72
show the recorded answers and follow slide 70 directly, so they are the fallback. Before the talk:

1. Check that dev is deployed (`docs/deploy-dev-from-a-laptop.md`) and holds all 21 sample pages:
   11 GitLab (`sample-corpus/`) and 10 Confluence (`sample-confluence/README.md`, "Load into dev").
   A sync state reset (`docs/RUNBOOK.md`) empties the `gitlab/` and `confluence/` prefixes; then
   load them again.
2. Check that the daily question limit is not spent (40 a day in dev) and that the spend stop is off.
3. Get the API endpoint:
   `aws cloudformation describe-stacks --region eu-west-1 --stack-name RagRetrievalStack --query "Stacks[0].Outputs[?starts_with(OutputKey,'QueryApiEndpoint')].OutputValue | [0]" --output text`.
4. Open the Bruno collection (`bruno/README.md`), set its base URL to that endpoint, and set a large
   font for the response view. Set the request bodies locally (do not commit): `Query - grounded question`
   to the escalation question, `Query - identifier` to "Who owns the communications?" (it sends the captured
   `sessionId`, so it is the follow-up) and `Query - out of corpus` to the Lisbon question. Every dev answer
   shows `index.stale: true`, because dev has no configured source (D-206); that is expected.
5. If the live demo works, skip the recorded slides: press `g`, type 73, Enter.
6. Ask the 3 questions once. The escalation answer varies between runs; the escalation path itself
   must match slide 71. If the core answer differs, update slides 71 and 72 from the new record.

The recorded answers, traces and checks are in `.claude/reports/dev-answers-2026-11-30/` (not
committed). `public/ui-answer.png` is not shown in the deck; `scripts/docs-images.mjs` copies it into the docs.

## Edit the slides and the notes

- Each section file holds its slides, separated by a line with `---`. A slide with settings starts
  with a block between 2 `---` lines (for example `clicks: 4`). Inside a slide, never start a line
  with `---` (write `&#45;&#45;&#45;`), and use `<pre>` for code, because Vue collapses whitespace.
- Every talk slide has 3 levels: a section label (`<div class="sec i">03 · Document ingestion</div>`; `i` =
  ingestion and indexing, green; `a` = answering, blue), a technical topic heading, and a subtitle that states the
  point (`<p class="sub">`).
- The speaker note is the HTML comment at the end of the slide, in 3 parts: the spoken explanation
  (with any `[click]` markers and short presenter cues in italics), then `**If useful:**` (detail to expand
  on when asked), then `**Reference (not spoken):**` (configuration, evidence, likely questions and 1
  "Sources:" line). Keep the spoken parts one continuous explanation. Never start a note line with `# `
  or `---`. After a change, run `python3 scripts/speaker-notes.py` to regenerate `speaker-notes.md`.
  Likely questions by audience are in `qa-reference.md`.
- Language: natural British English. Spell out small numbers in explanatory prose; keep digits for
  settings, results, measurements, thresholds and costs. No calendar dates on slides or in spoken
  notes; evidence paths and trace ids keep theirs.
- Colours (`style.css`): green = indexing, blue = answering, amber = risk or gap, slate = shared
  parts. A tick, cross, ⚠ or text label always goes with the colour. No grey backgrounds. Check
  light and dark.
- Type: heading 40 px, subtitle 26 px, body 24 px, tables and secondary text 18-22 px, on the 980 px
  canvas (about 1 pt per px on a 13.33-inch slide). Split a slide rather than shrink its text.
- `components/Arch.vue` draws the logical view: ingestion, indexing and answering, every row left to right
  (slide 7). `components/AppArch.vue` is the application view (slide 8). `components/AwsArch.vue` is the
  AWS architecture, drawn once and focused per section (`focus="all" | "ingest" | "index" | "query"`,
  slides 9, 10, 17, 27, 57); its positions never change; its width is set once, as `.awsw` in `style.css`.
  `QuerySeq.vue` is the runtime sequence (slide 28), `SyncTimeline.vue` the 2 sync timelines (`view="overlap"` and `view="freshness"`, the 2 slides before the failure-handling slide) and
  `CosineAngle.vue` the cosine-similarity drawing (slide 21).
- The docs use the images listed in `scripts/docs-images.mjs`. When a listed slide changes, run
  `pnpm run docs-images` and commit the images in `docs/assets/slides/`. The script reads `slides.md` and `pages/` in deck order, finds slides by title
  and captures each step; a slide without steps gets a PNG only. Install Chromium with `pnpm exec playwright install chromium` if needed.
- GIF generation needs Pillow. To use a temporary environment:

  ```bash
  python3 -m venv /tmp/rag-docs-images-venv
  /tmp/rag-docs-images-venv/bin/pip install Pillow
  DOCS_IMAGES_PYTHON=/tmp/rag-docs-images-venv/bin/python3 pnpm run docs-images
  ```

  The images appear in the system map, architecture, diagrams, employee and content-owner journeys,
  coding-tool guide, alternatives and cost, Runbook, and data-flow inventory.
