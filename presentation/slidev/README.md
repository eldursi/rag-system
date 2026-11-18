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
projector. The timer counts down from 27 minutes (`duration` and `timer` at the top of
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
- The architecture diagram is 1 component, `components/ArchDiagram.vue`, used by slides 6 to 12.
  Each slide passes a scene name and its click count. The table `scenes` in that file says, per
  click, which arrow and box light up and which callout (at most 8 words) appears. Change a step
  there, and every slide that uses it stays consistent.
- The AWS icons in `public/icons/` were cut from `docs/diagrams/aws-architecture-2026-11-18.svg`
  (AWS Architecture Icons, package 07312026). The full diagram is in `public/` too.
- Type sizes live in `style.css`. Do not go below 17 px for any text on the 980 px canvas: that
  is 24 pt when projected at 1920 px.

## Design rules this deck follows

From `docs/research/architecture-presentation-practices-2026-11-18.md` and the owner:

- At most 25 words of body text per slide; the rest is in the notes.
- Every title is a sentence that states the point.
- 1 diagram for the whole talk. Each click lights the next arrow in the order the request or the
  document travels, dims the rest and shows 1 numbered callout. The note uses the same numbers.
- Every effect lasts under 0.5 s and runs once. With "reduce motion" on in the operating system,
  the effects are off.
