# HTML presentation tools for a 35-minute talk to 120 engineers

Date of research: 2026-11-18. Every source below was read on 2026-11-18.
Facts come from official docs, GitHub READMEs and the GitHub API (api.github.com). Version and date lines come from the GitHub releases API.
Anything I could not confirm is marked **unverified**. The ranking is my judgment, not a source claim.

## Short answer

1. **Slidev** (top pick): best look, best step reveals, native Mermaid, built-in timer. Weak spot: no documented single-file offline HTML.
2. **reveal.js, used directly (no reveal-md)**: the safest "works offline from one folder" choice. Fragments and auto-animate are strong. Weak spot: Markdown setup is fiddly and Mermaid needs a community plugin.
3. **Marp**: simplest Markdown flow. Weak spots: no documented timer, no built-in Mermaid.
4. Quarto with reveal.js, 5. Spectacle, 6. impress.js, 7. remark, 8. WebSlides, 9. Eagle.js, 10. reveal-md (archived).

## Comparison table (versions from the GitHub releases API)

| Tool | Current version, date | Licence | Last-release signal |
|---|---|---|---|
| reveal.js | 6.0.2, 2026-09-10 | MIT | Releases 2026-03-11, 04-11, 09-10. 932 open issues. Active. |
| reveal-md | 6.1.4, 2024-11-27 | MIT | **Archived**. README says "no longer in active development". |
| Slidev | v53.1.0, 2026-11-05 | MIT | Very active (v53.0.0 2026-09-16). 228 open issues. |
| Marp CLI | v4.5.1, 2026-09-06 | MIT | Active (v4.5.0 2026-07-17). 21 open issues. Marp Core v5.0.2, 2026-09-04. |
| impress.js | v2.0.0, 2022-07-22 | MIT | Last release 4 years ago. Commits to 2026-07-23. 61 open issues. |
| remark | v0.15.0, 2020-01-18 | MIT | Last push 2024-06-19. 181 open issues. Stale. |
| Spectacle | spectacle@10.2.4, 2026-10-27 | MIT | README badge "maintenance: active". Push 2026-11-15. 85 open issues. |
| WebSlides | 1.5.0, 2017-09-16 | MIT | Last push 2022-12-10. Abandoned. |
| Eagle.js | v0.6.1, 2019-10-23 | ISC | README: "not actively maintained", recommends Slidev. |
| Quarto (revealjs format) | v1.12.3, 2026-11-17 | GitHub API shows no SPDX id (**unverified**, check repo LICENSE) | Very active. 1952 open issues. |
| DeckTape (PDF tool) | v3.17.0, 2026-10-19 | MIT | Active. |

Sources: https://api.github.com/repos/hakimel/reveal.js, .../webpro/reveal-md, .../slidevjs/slidev, .../marp-team/marp-cli, .../marp-team/marp-core, .../impress/impress.js, .../gnab/remark, .../FormidableLabs/spectacle, .../webslides/WebSlides, .../zulko/eagle.js, .../quarto-dev/quarto-cli, .../astefanutti/decktape (each plus `/releases`), read 2026-11-18.
Cross-checks: https://github.com/hakimel/reveal.js/releases (6.0.2, 10 Sep), https://github.com/slidevjs/slidev/releases (v53.1.0, 05 Nov), https://github.com/marp-team/marp-cli/releases (v4.5.1, 06 Sep), read 2026-11-18. The GitHub web pages omit the year; the API gives it.

## 1. reveal.js (plain)

- **Look:** ships built-in themes (README: "create beautiful presentations"). Source: https://github.com/hakimel/reveal.js/ (README, "MIT licensed | Copyright 2011-2026"), 2026-11-18.
- **Write a slide + step reveal** (HTML; source https://revealjs.com/fragments/, 2026-11-18):
```html
<section>
  <h2>Why RAG</h2>
  <p class="fragment">Step 1 appears</p>
  <p class="fragment highlight-red">Step 2 turns red</p>
  <aside class="notes">Say the cost number here.</aside>
</section>
```
- **Markdown option** (https://revealjs.com/markdown/, 2026-11-18): add `data-markdown` to a `<section>`; `---` starts a new slide; `Note:` starts speaker notes; fragments use an HTML comment `<!-- .element: class="fragment" -->`. External `.md` files need a local web server.
- **Animations:** fragments with many styles (fade-up, grow, highlight-red, custom) https://revealjs.com/fragments/. Transitions `none, fade, slide, convex, concave, zoom`, set with `data-transition` https://revealjs.com/transitions/. Auto-animate: add `data-auto-animate` to two adjacent sections, no JS https://revealjs.com/auto-animate/. All read 2026-11-18.
- **Keys** (from source, https://raw.githubusercontent.com/hakimel/reveal.js/master/js/controllers/keyboard.js, 2026-11-18): arrows / Space / N / P / H / J / K / L navigate; `B` or `.` = Pause (blacks out the screen); `F` fullscreen; `G` jump to slide; `ESC` or `O` overview; `S` speaker view (https://revealjs.com/speaker-view/); `?` help (code calls toggleHelp, same file).
- **Speaker view + timer:** `S` opens a window with next-slide preview, elapsed timer (click to reset), clock, and an optional pacing timer via `defaultTiming` or `totalTime` (green/red/blue). https://revealjs.com/speaker-view/, 2026-11-18.
- **Install / run:** basic setup = download zip, open `index.html`, no build tools. Full setup: Node 20.19.0+, `git clone ...; npm install; npm start` (port 8000). https://revealjs.com/installation/, 2026-11-18.
- **Export:** PDF = open `?print-pdf` in Chrome/Chromium, then Print > Save as PDF, Landscape, Margins None, Background graphics on (https://revealjs.com/pdf-export/). The docs mention DeckTape as a CLI alternative but give no commands. **Single-file HTML: not provided by the docs I read.** The zip setup is one folder that opens offline from `file://`.
- **Diagrams:** PNG/SVG via `<img>` (plain HTML). Mermaid is not a built-in plugin (built-ins: Highlight, Markdown, Search, Notes, Math, Zoom; https://revealjs.com/plugins/). A community plugin exists: https://github.com/zjffun/reveal.js-mermaid-plugin (MIT, v11.15.0, 2026-05-23, via GitHub API). I did not test it.
- **Maintenance:** see table. Active, 932 open issues.
- **2 biggest drawbacks:** (a) Markdown mode is awkward (textarea template, indentation sensitive, external files need a server). (b) No built-in Mermaid and no documented single-file export.

### reveal.js with the reveal-md wrapper
- Source: https://github.com/webpro/reveal-md, read 2026-11-18, plus GitHub API.
- **Status: archived and read-only.** README says "no longer in active development" and recommends other tools. Last release 6.1.4 (2024-11-27).
- Commands (README): `npm install -g reveal-md`; `reveal-md slides.md`; static site `reveal-md slides.md --static _site`; PDF `reveal-md slides.md --print slides.pdf` (Puppeteer).
- Slide = `---`, vertical = `----`, notes = a line starting `Note:`.
- Drawbacks: archived (no fixes); no single-file export documented. **Not recommended.**

## 2. Slidev

- **Look:** Markdown with themes shared as npm packages, built on Vite and Vue. https://sli.dev/guide/why, 2026-11-18. Licence MIT (GitHub API).
- **Write a slide + step reveal** (https://sli.dev/guide/syntax and https://sli.dev/guide/animations, 2026-11-18):
```md
---
transition: slide-left
---
# Architecture
<v-clicks>

- Ingest
- Retrieve

</v-clicks>
<!-- Speaker note: mention latency -->
```
  Slides split on `---`. Notes are an HTML comment at the end of the slide. `v-click`, `v-after`, `v-clicks` do step reveals. Transitions: `fade`, `slide-left`, `slide-up`, `view-transition` (experimental), per slide or whole deck.
- **Keys** (https://sli.dev/guide/ui, 2026-11-18): Right/Space next step, Left previous, Up/Down previous/next slide, `o` overview, `f` fullscreen, `d` dark mode, `g` goto. No blackout key listed.
- **Presenter view + timer:** `/presenter` route, windows sync. Timer is stopwatch or countdown with a progress bar; set `duration` (default 30 min) and `timer` in the headmatter. https://sli.dev/features/timer, 2026-11-18.
- **Install / run:** Node 22.12.0 or higher; `pnpm create slidev`; `slidev` (dev), `slidev build` (static SPA to `dist`), `slidev export`. https://sli.dev/guide/, 2026-11-18. The docs advise against `npm init slidev@latest`.
- **Export:** PDF: `npm i -D playwright-chromium` then `slidev export`. Also `--format pptx`, `png`, `md`; `slidev export-notes`; `--with-clicks` puts each step on its own page. https://sli.dev/guide/exporting, 2026-11-18. `slidev build` makes a static web app (https://sli.dev/guide/hosting). **Single self-contained HTML that opens offline: not documented. Whether `dist/` opens from `file://`: not stated (unverified).** The hosting page suggests `npx vite preview` or a static server.
- **Diagrams:** a fenced block labelled `mermaid` becomes a diagram, with options like `{theme: 'neutral', scale: 0.8}` (https://sli.dev/features/mermaid). Images work as normal Markdown (the page I read gave no image syntax; standard Markdown/HTML `img` is my assumption).
- **Maintenance:** very active; 228 open issues (API).
- **2 biggest drawbacks:** (a) Needs Node 22.12+ and a Vite project, so it is the heaviest of the top 3. (b) No documented single-file offline HTML; plan PDF plus a built folder as a fallback.

## 3. Marp (Marp CLI + Marpit/Marp Core)

- **Look:** built-in themes (Marp Core). Licence MIT.
- **Write a slide + step reveal** (https://github.com/marp-team/marp-cli, 2026-11-18):
```md
---
marp: true
transition: fade
---
# Architecture
* Ingest
* Retrieve
<!-- note for speaker -->
```
  Slides split on `---`. Bullets starting with `*` or `1)` appear one by one in the default bespoke template. Notes are HTML comments (https://marpit.marp.app/usage lists "presenter notes").
- **Transitions:** `transition:` directive via the browser View Transition API. 33 built-in effects, morphing, `--bespoke.transition=false` to disable. Needs Chrome/Edge 111+, Safari 18.2+, Firefox 144+; falls back to fade if reduced motion is on. https://github.com/marp-team/marp-cli/blob/main/docs/bespoke-transitions/README.md, 2026-11-18.
- **Keys** (README "bespoke template"): arrows and swipe; `f` / `F11` fullscreen; `o` or `Esc` overview; `p` presenter view. No blackout key and no timer mentioned.
- **Install / run:** `npm i -g @marp-team/marp-cli` (Node 18+), or `npx @marp-team/marp-cli@latest deck.md`, or `brew install marp-cli`, or a standalone binary that bundles Node. `marp deck.md` writes HTML.
- **Export:** `marp --pdf deck.md`, `marp --pptx deck.md`, `marp --notes deck.md` (text), `--pdf-notes`. PDF/PPTX need Chrome, Edge or Firefox installed. **Whether the HTML output is fully self-contained: the README does not say (unverified). I could not test it.** An attempt to run the CLI locally was blocked by the permission system, so I did not verify.
- **Diagrams:** PNG/SVG images work. Mermaid: no built-in support. The maintainers' discussion says to pre-render to SVG or extend via markdown-it plugins. https://www.github.com/marp-team/marp/discussions/207 (via search summary; I did not open the thread), 2026-11-18.
- **Maintenance:** active, 21 open issues.
- **2 biggest drawbacks:** (a) no documented speaker timer, so pacing a 35-minute talk is manual. (b) No built-in Mermaid, and transition quality depends on the browser (Safari morph is partial).

## 4. Quarto + reveal.js (a strong "newer" candidate)

- Quarto turns `.qmd` into reveal.js. Release v1.12.3, 2026-11-17 (API).
- Write: `##` starts a slide; `. . .` on its own line is a step reveal; `incremental: true` for lists; `::: {.notes}` for notes. https://quarto.org/docs/presentations/revealjs/, 2026-11-18.
- Keys (https://quarto.org/docs/presentations/revealjs/presenting.html): `S` speaker view with timer, `O` overview, `F` fullscreen, `E` print view for PDF.
- Self-contained HTML: `format: html: embed-resources: true` is documented for the `html` format (https://quarto.org/docs/output-formats/html-basics.html). The presenting page says chalkboard "isn't compatible with embed-resources: true", which implies revealjs supports it. I did not see an explicit revealjs statement (unverified).
- Mermaid: native for revealjs via `{mermaid}` cells (https://quarto.org/docs/authoring/diagrams.html). Not usable in speaker notes.
- Drawbacks: needs the Quarto binary install (not npm); 1952 open issues; licence not confirmed here.

## 5. Spectacle

- ReactJS library; MIT; spectacle@10.2.4 (2026-10-27); README badge "maintenance: active". https://github.com/FormidableLabs/spectacle, 2026-11-18.
- Install: `npm add spectacle` or `npx create-spectacle` (templates: one-page HTML, Markdown, React+Vite, React+webpack). https://nearform.com/open-source/spectacle/docs/, 2026-11-18.
- Write: `<Deck><Slide>...</Slide></Deck>`; step reveal with `<Appear>` or `<Stepper>` (https://nearform.com/open-source/spectacle/docs/api-reference/).
```jsx
<Slide>
  <Heading>Why RAG</Heading>
  <Appear><Text>Step 1</Text></Appear>
  <Notes>Say the cost number</Notes>
</Slide>
```
- Keys: arrows; Alt+Shift+O overview, Alt+Shift+P presenter, Alt+Shift+F fullscreen. Presenter mode (URL `presenterMode=true`) shows notes, timer, next slide. PDF: `exportMode=true` then browser "Save to PDF". https://nearform.com/open-source/spectacle/docs/presenting-controls/, 2026-11-18.
- Drawbacks: slides are React/JSX, not Markdown (the Markdown template exists but is secondary); a build step. No Mermaid mention in docs I read; no single-file export documented.

## 6. impress.js

- v2.0.0, 2022-07-22, MIT. Steps are `<div class="step" data-x=".." data-y=".." data-scale="..">`. https://github.com/impress/impress.js/blob/master/DOCUMENTATION.md, 2026-11-18. It is a "prezi"-style zoom canvas, not a slide-by-slide deck.
- Keys (plugin docs): arrows, PageUp/PageDown, Space, Tab. Speaker notes via an `impressConsole` plugin; no timer mentioned. Markdown only via an extra addon. https://github.com/impress/impress.js/blob/master/src/plugins/README.md, 2026-11-18.
- Drawbacks: no overview or step-reveal in the docs I read; last release 4 years old; no export docs.

## 7. remark

- v0.15.0, 2020-01-18, MIT, last push 2024-06-19 (API); 181 open issues. https://remarkjs.com and https://github.com/gnab/remark/wiki/Markdown, 2026-11-18.
- Write: `---` new slide, `--` incremental reveal (new slide that inherits content), `???` starts notes.
```
# Agenda
- Intro
???
Welcome.
--
- Next point
```
- Keys: `P` toggles presenter mode, `C` clones the window. Output is a plain HTML document, "viewed offline" (site). Drawbacks: stale; plain default look; no documented PDF export or Mermaid.

## 8. WebSlides

- 1.5.0, 2017-09-16, MIT. HTML/CSS-only: each `<section>` in `<article id="webslides">` is a slide. README features: keyboard navigation, slide counter, 40+ components. https://github.com/webslides/WebSlides, 2026-11-18.
- Drawbacks: abandoned (no release since 2017); no Markdown, speaker notes, or export in the README.

## 9. Eagle.js

- v0.6.1, 2019-10-23, ISC. Vue 2 library; slides written in Pug/HTML with `slide(:steps=3)` and `v-if="step >= 2"`. README: "considered feature-completed and not actively maintained", recommends Slidev. https://github.com/zulko/eagle.js, 2026-11-18.
- Drawbacks: unmaintained; no Markdown and no export documented.

## Newer options checked

- **Quarto + reveal.js**: see section 4. Best "new angle" for self-contained HTML.
- **Deckrun**: a Markdown presenter that exports a single self-contained HTML or PDF, with speaker notes and overview, per one blog post dated 2026-08-29 (https://arpitbhayani.me/videos/deckrun-markdown-html-presentation-utility, read 2026-11-18). I found no repo URL, licence or version, so I treat it as **unverified and too young to bet on**.
- A web search for 2026 newcomers found mostly blog comparisons of reveal.js, Slidev and Marp, and no other strong new project with primary-source evidence (search, 2026-11-18).

## Scoring against your criteria

| # | Criterion | Slidev | reveal.js | Marp |
|---|---|---|---|---|
| 1 | Sleek default look | themes (npm) | built-in themes | built-in themes |
| 2 | Easy animation | `v-clicks`, transitions | fragments, auto-animate | `*` bullets, 33 transitions |
| 3 | Keys | yes, no blackout | yes, incl. `B` blackout | yes, no blackout |
| 4 | Simplicity | Node 22.12 + project | zip, no build | one `npx` call |
| 5 | Exports | PDF yes; single file undocumented | PDF yes; folder offline | PDF/PPTX yes; HTML self-containment unverified |
| 6 | Notes + timer | yes, timer | yes, timer | notes, no timer found |
| 7 | Diagram + Mermaid | native Mermaid | community plugin | no built-in Mermaid |
| 8 | Maintained | very active | active | active |

## Recommendation for this owner

1. **Slidev.** It wins on criteria 1, 2, 6 and 7 (the top priorities plus diagrams). Risk: criterion 5. Mitigation: export the PDF and run `slidev build` before the talk, and keep the PDF as the fallback on stage.
2. **reveal.js (plain, zip setup).** Pick this if offline robustness matters more than Mermaid. One folder, opens from `file://`, `B` blacks out the screen, speaker view has a pacing timer. Use pre-rendered SVG for Mermaid.
3. **Marp.** Pick this if you want the lowest effort. Pre-render Mermaid to SVG; time yourself separately.
4. Quarto, 5. Spectacle: only if you already use them. 6 to 9: skip (stale or niche). 10. reveal-md: skip (archived).

## Get started (Slidev)

```bash
npm i -g pnpm                       # if pnpm is missing; Node must be 22.12+
pnpm create slidev                  # scaffold, answer the prompts
cd <your-folder>
pnpm i -D playwright-chromium       # needed only for export
pnpm dev                            # edit slides.md; open the URL it prints
# in slides.md: split slides with ---, reveal with <v-clicks>, notes in <!-- -->
# add to the first block:  duration: 35min   and   timer: countdown
# present: press f for fullscreen, o for overview; open /presenter on your laptop
npx slidev export                   # writes slides-export.pdf (fallback copy)
npx slidev build                    # static site in dist/ (host it or serve it locally)
```
Sources: https://sli.dev/guide/, https://sli.dev/guide/exporting, https://sli.dev/features/timer, https://sli.dev/guide/ui, read 2026-11-18. The `duration` value format "35min" is my assumption; the docs I read say only "default 30 minutes", so check https://sli.dev/features/timer.

## Gaps in this research

- I did not run any tool. A local Marp test was blocked, so Marp HTML self-containment and the Slidev `dist/` `file://` behaviour are untested.
- Quarto licence, the Mermaid-on-reveal.js community plugin's quality, and the Marp Mermaid thread (read only as a search summary) are unverified.
