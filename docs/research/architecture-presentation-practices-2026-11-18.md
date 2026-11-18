# Presenting the RAG architecture to 120 engineers: practices and a deck plan

Date read: 2026-11-18. Question: how to present a system architecture to about 120 experienced engineers (principal, senior, platform) in 35 minutes.

The system: a RAG service (retrieval-augmented generation: the model answers from your documents) on AWS Bedrock. It uses a Knowledge Base on S3 Vectors, 2 stacks, a twice-daily sync from GitLab and Confluence, guardrails, a cost guard and a Backstage UI.

## How to read this note

- "Source" gives the URL. All URLs were read on 2026-11-18.
- "Strength" says how good the source is. Primary = the owner of the idea or the official doc. Secondary = a summary or a blog.
- "Rule" is one line. "Here" says how it applies to this talk.
- Items marked **(my inference)** are not in a source. Treat them as advice, not fact.
- Gaps: the official AWS re:Invent speaker guide was not found. Tufte, Reynolds and Duarte were read only through summaries and Duarte's own site, not the books.

---

## 1. Structure

### 1.1 Zoom levels (C4)
- Source: https://c4model.com/ and https://c4model.com/diagrams (primary).
- Facts: C4 has 4 levels: system context, containers, components, code. The site says "the different levels of zoom allow you to tell different stories to different audiences." You need not draw all 4. Context and container are enough for most teams.
- Rule: zoom in one level at a time. Never mix levels in one picture.
- Here: use 3 levels. Context (user, RAG service, GitLab, Confluence, Bedrock). Containers (2 stacks, Knowledge Base, S3 Vectors, guardrails, cost guard, Backstage UI). Components only for the 2 parts that are interesting (the query path, the sync path). Skip the code level.

### 1.2 Progressive disclosure
- Source: https://www.nngroup.com/articles/progressive-disclosure/ (primary, NN/g; about interfaces, not talks, so applying it to a talk is **my inference**).
- Facts: show the few most important things first and put the specialised things behind a request. More than 2 levels of disclosure "typically have low usability".
- Rule: keep the main line simple for newcomers. Put principal-level detail in 2 clearly marked "go deeper" moments, not in every slide.
- Here: the main line is 1 story (a question goes in, an answer comes out). Mark deep dives with a visible tag such as "Deep dive: why S3 Vectors". Newcomers can skip them. Principals wait for them. Keep the backup slides after the closing slide for the Q and A.

### 1.3 One idea per slide, and the glance test
- Source: https://www.duarte.com/resources/guides-tools/the-glance-test/ and the Duarte page found in search (primary, Duarte's own site). Also https://builder.aws.com/content/3K8ZaJKTuxMNmQ8P9sGqcrHWma4/a-few-things-ive-learned-about-making-good-conference-decks (secondary, AWS Builder Center author).
- Facts: Duarte says the audience should get the main point in 3 seconds or less. The AWS Builder post says: 1 main idea per slide, and "stop adding boxes, arrows, and notes once the diagram needs a minute to decode".
- Rule: if a slide fails a 3-second look, split it.
- Here: the slide title states the point as a sentence ("A question reaches the model only after the guardrail checks it"), not a label ("Query flow").

### 1.4 The 10-20-30 rule and its critics
- Source: https://mannerofspeaking.org/2010/03/09/powerpoint-math-the-10-20-30-rule/ (secondary, a speaking blog). Critic: https://markbernstein.org/Jan0601/Presentations.html (secondary).
- Facts: Kawasaki (blog post, 2005-12-30) says 10 slides, 20 minutes, 30-point font. It is for investor pitches. Critics say 2 minutes per slide is "far from ideal" and the numbers are a catchy guide, not a law. I found no source for an empirical basis of "30 points".
- Rule: use the intent (few words, big text), not the numbers.
- Here: 35 minutes does not fit 10 slides. Plan about 22 to 26 main slides, which is about 1.3 minutes each, plus 4 to 6 backup slides. Many are quick diagram steps, not new slides. **(my inference)**

### 1.5 Signal and noise
- Source: https://garrreynolds.com/ and summaries (the search found only secondary summaries; weak source).
- Facts: Reynolds' Presentation Zen asks for restraint, simplicity and naturalness. Signal = the message. Noise = everything else, such as extra logos, labels and shapes.
- Rule: delete anything that does not carry the message.
- Here: no AWS-icon wall. Show only the boxes that the current story step needs. Dim the rest.

### 1.6 Tufte, the critic of slides
- Source: search results on "The Cognitive Style of PowerPoint" (2003). Not read in full. Secondary summaries only.
- Facts: Tufte says slide software pushes a thin, bullet style of thought and he uses the Columbia shuttle slides as his example. Other experts dispute him.
- Rule: where the audience needs to compare numbers or options, show a real table with real numbers, not bullets.
- Here: the trade-offs slide is a dense table (section 4), because 120 engineers can read a table.

### 1.7 How many things at once
- Source: https://www.cambridge.org/core/journals/behavioral-and-brain-sciences/article/magical-number-4-in-shortterm-memory-a-reconsideration-of-mental-storage-capacity/44023F1147D4A1D44BDC0AD226838496 (Cowan 2001, primary; read through a search summary).
- Facts: Cowan argues working memory holds about 4 chunks, not Miller's 7. The debate is still open, and "chunk" is hard to define.
- Rule: assume the audience holds about 4 new things at once.
- Here: at most 4 to 5 new boxes appear per slide. The rest stay grey or hidden.

---

## 2. Diagrams

### 2.1 Box count and diagram hygiene
- Source: https://c4model.com/diagrams/checklist (primary). Builder post above (secondary).
- Facts: the C4 review checklist asks: Does the diagram have a title, a type, a scope and a key or legend? Does every element have a name and a clear job? Does every arrow have a label that matches its direction? Are all colours, shapes, icons and acronyms understood?
- Rule: title, legend, labelled arrows, no unexplained colour or icon.
- Here: **(my inference, no source gives a number)** limit a projected slide to about 7 to 9 boxes and 10 labelled arrows. Past that, split by zoom level. Label arrows with the verb and the protocol ("retrieve top-5", "sync, twice a day"), as the checklist asks.

### 2.2 Numbered steps that match the speaker
- Source: https://c4model.com/diagrams/dynamic (primary).
- Facts: dynamic diagrams show how the static elements work together at run time for one use case. Numbers show the order, so the layout is free. Use them sparingly, for interesting or complicated flows.
- Rule: put a number on each arrow, and say the same number out loud.
- Here: the ask-a-question path has 6 numbered steps. The words in the speaker notes use the same numbers ("Step 3: the guardrail checks the question").

### 2.3 Keep one diagram, highlight the path
- Source: C4 "tell different stories to different audiences" (https://c4model.com/diagrams) for the idea; the technique itself is **my inference**.
- Rule: keep the same layout on every slide of a section so the eye does not re-learn the map. Change only the highlight.
- Here: draw the container diagram once. The query slide and the sync slide use the same boxes in the same place. Only the highlighted path changes (colour A for query, colour B for sync).

### 2.4 Colour and legend discipline
- Source: https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html (primary). Non-text contrast, 1.4.11: found via search, a secondary read of the W3C page.
- Facts: WCAG 2.2 AA needs 4.5:1 for normal text and 3:1 for large text (18 pt, or 14 pt bold). Meaningful graphics need 3:1 against the background. 1 pt = 1.333 px.
- Rule: use at most 3 meaning-colours. Never rely on colour alone. Add a shape, a line style or a label.
- Here: 3 colours: path (accent), data stores (neutral blue-grey), guard rails (amber). Dashed line = asynchronous (sync). Solid = request time. Put the legend in a fixed corner on every diagram.

---

## 3. Animation for flows

### 3.1 Which technique works on a projector
No primary source ranks these. The ranking below is **my inference** from the sources in 2.x and from how projectors behave (low contrast, lag, far seats).

| Technique | Use it for | Risk on a projector |
|---|---|---|
| Step reveal (nodes appear in the order the request travels) | The first time the audience sees a flow | Low. The speaker controls the pace. |
| Highlighted path (one edge or node lights up per click) | Re-telling a flow on the same diagram | Low. Needs 3:1 contrast against the dim state. |
| Auto-animate between slide states | Zoom from context to containers | Medium. Fade and move are fine. Avoid slow easing. |
| Moving dot along an edge | Showing direction and time on the 1 flow that matters | Medium. A small dot disappears at the back. Make it 2 to 3 times the line width. |
| Short looping GIF or video of a live run | Evidence that the real system works | Medium. Needs a fixed, large crop. |

Rules:
- Animate to show order or direction. Never animate for decoration.
- One build step per spoken step. Each step takes a click, not a timer. Timers drift from the speaker.
- Keep each motion under 0.5 s. It is a cue, not a film.
- A loop must have a still last frame that also reads when you pause.
- Respect `prefers-reduced-motion` if the deck is shared later. **(my inference)**

**Recommendation for this deck:** step reveal plus highlighted path with `data-fragment-index` (reveal.js) driven by SVG class toggling, and one moving dot only on the query path. Reason: a click per step keeps the animation in step with the speaker's words, and the highlighted path works as a still frame in the exported PDF.

### 3.2 reveal.js
Sources: https://revealjs.com/fragments/ and https://revealjs.com/auto-animate/ (both primary).

Step reveal with order control:
```html
<g class="fragment" data-fragment-index="1">box A</g>
<g class="fragment" data-fragment-index="2">box B</g>
<path class="fragment" data-fragment-index="2"/> <!-- same index = same click -->
```

Highlight an SVG path using the fragment event and a CSS class (events are in the fragments doc):
```js
Reveal.on('fragmentshown', e => e.fragment.dataset.hl &&
  document.getElementById(e.fragment.dataset.hl).classList.add('on'));
Reveal.on('fragmenthidden', e => e.fragment.dataset.hl &&
  document.getElementById(e.fragment.dataset.hl).classList.remove('on'));
```
```css
.edge { stroke: #888; transition: stroke .3s, stroke-width .3s; }
.edge.on { stroke: #e8590c; stroke-width: 4; }
```
Use an empty `<span class="fragment" data-fragment-index="3" data-hl="e3"></span>` as the trigger for step 3.

Custom fragment style (from the doc):
```css
.fragment.dim { opacity: .3 } .fragment.dim.visible { opacity: 1 }
```
```html
<g class="fragment custom dim" data-fragment-index="2">guardrail</g>
```

Auto-animate between two slide states (use `data-id` to match nodes):
```html
<section data-auto-animate><div data-id="svc" style="width:200px">service</div></section>
<section data-auto-animate><div data-id="svc" style="width:400px">service</div></section>
```
Note: the auto-animate doc does not cover SVG. Matching works on HTML elements, so put each box in an HTML `div` with a `data-id`. Test any SVG case first. Set `autoAnimateDuration: 0.5` in `Reveal.initialize`.

Moving dot (CSS, from MDN https://developer.mozilla.org/en-US/docs/Web/CSS/offset-path; "widely available" since March 2022):
```css
.dot { offset-path: path("M40,40 L300,40 L300,200"); animation: go 1.5s linear 1; }
@keyframes go { from { offset-distance: 0% } to { offset-distance: 100% } }
```
Start it when the fragment becomes visible: add class `.dot.run` in the `fragmentshown` handler. MDN says check the compatibility table for value types. Test on the venue browser.

### 3.3 Slidev
Source: https://sli.dev/guide/animations (primary).

```md
<div v-click="1">1. Question</div>
<div v-click="2">2. Guardrail</div>
<div v-after>(appears with step 2)</div>
<div v-click="[3, 5]">Shown at click 3, hidden at click 5</div>
```
```html
<div v-motion :initial="{ x: 0 }" :click-1="{ x: 120 }" :click-2="{ x: 240 }">●</div>
```
The doc says `v-click` and `v-motion` must be on the same element when combined. `v-clicks` reveals each list item or table row in turn.

Which tool: reveal.js has the more direct auto-animate and fragment events. Slidev is faster for writing in Markdown and has `v-motion`. Both export to PDF. Pick the one the team already uses. Not a primary-source decision.

---

## 4. Decisions and trade-offs

### 4.1 Architectural decision records (ADR) on a slide
- Source: https://adr.github.io/ (primary). The page defines an ADR as a record of one architecturally significant decision with its rationale, trade-offs and consequences. It points to the Y-statement format but the page does not describe it. The field list below is **my inference**.
- Rule: one decision per slide: Context, Options, Decision, Consequences. Four short lines each at most.
- Here: pick 3 decisions: S3 Vectors vs another vector store, a twice-daily sync vs event-driven sync, Bedrock Guardrails vs a custom filter. Check each against the repo ADRs (`docs/`) before the talk so the slide matches the real record. I did not read those files.

### 4.2 "Options considered" table and "what we rejected"
- Source: no primary source for the talk pattern. The pattern follows from Tufte's call for real data tables (1.6) and the ADR idea (4.1). **(my inference)**
- Rule: rows = options, columns = 3 to 4 criteria the audience cares about (cost, latency, ops effort, risk). The chosen row is marked. The rejected rows say why in 6 words or fewer.
- Here: see slide 3 in the animation plan below.

### 4.3 Cost and risk numbers
- Rule: give a number with its unit and its basis ("about X USD per month at Y queries per day, measured"). Say which numbers are measured and which are estimated.
- Here: take numbers only from the repo cost budget and system reference (commit fb66953). Do not invent figures. Show the cost guard as a number: the limit, what happens when it trips, and who is told.

---

## 5. Credibility with senior engineers

All items below are **(my inference)**, supported only in part by the sources named.

- Evidence over claims. Show a real trace, a real log line or a real result, not an adjective. The Builder post says to remove anything kept only because you worked on it (https://builder.aws.com/content/3K8ZaJKTuxMNmQ8P9sGqcrHWma4/a-few-things-ive-learned-about-making-good-conference-decks).
  - Here: one real question with its real answer, its source citations and the guardrail result.
- Show failure modes and what catches them. One slide in the form: failure, detector, effect on the user. Examples: stale index (sync lag metric), prompt injection from a document (guardrail), cost runaway (cost guard), empty retrieval (the "I do not know" answer).
- Show limits and the roadmap. One slide: what it does not do today, and what comes next, with dates only if they are real.
- Invite challenge. Say at the start: "Interrupt me on any trade-off." Put 1 deliberate open question on the closing slide (for example, the sync interval). Leave 8 minutes for questions.
- Do not oversell. Principals will probe the weakest claim. Name it first.

---

## 6. Demo

- Sources: https://www.red-gate.com/simple-talk/career/how-to-avoid-demo-fails-when-presenting-at-tech-conferences/ , https://www.devconf.info/us/speakerguide/ , https://lornajane.net/?p=3720 , https://sessionize.com/playbook/technical-issues-during-sessions (all secondary, speaker experience). The search summary was read, not each page in full.
- Facts: the sources agree on a recorded backup, a test on the venue network and hardware, and a planned switch. They disagree about live demos. Lorna Jane notes that talks under 45 minutes almost never include a demo. Red Gate advises against playing a clip with voice-over only. Keep the talk live.
- Rule: record the demo and narrate it live. Keep a live option only if it takes under 60 seconds and has an automatic fallback.
- Here: in a 35-minute talk, use a 45-second recorded run of the real system (question, answer with citations, then a stale-document case). Cut it to 1920x1080 and crop to the part that matters. Embed it in the deck as a local file with no network need. Say "this is a recording of the live system from <date>". Bonus: let 1 person in the room suggest the question and run it live in the Q and A, with the recording as the fallback.

---

## 7. Accessibility and the room

### 7.1 Contrast
- Source: https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html (primary).
- Rule: 4.5:1 for normal text, 3:1 for large text (18 pt, 14 pt bold) and for meaningful graphics.
- Here: aim higher than the minimum. Projectors wash out colour. Aim for 7:1 for text and 4.5:1 for lines. **(my inference)**

### 7.2 Font size
- Sources: https://www.ted.com/participate/organize-a-local-tedx-event/tedx-organizer-guide/speakers-program/prepare-your-speaker/create-prepare-slides (primary for TEDx) and the Builder post.
- Facts: TEDx says text must be readable by the person "sitting farthest from the stage", and tells you to test it in rehearsal. It names no point size. The Builder post says to test by stepping back and says "tiny diagram labels" fail first. A medical-society guide suggested 20 pt or more. Another suggested 32 pt. I found no source for a "points at 10 m" figure.
- Rule: test, do not calculate. **(my inference)** Use a floor of 24 pt for diagram labels and 28 pt or more for body text on a 1920x1080 slide. Titles 40 pt or more. Check by standing 10 m from a screen with the slide at its real size.
- Here: 24 pt labels limit boxes to about 6 to 8 words in total per box. That agrees with the box limit in 2.1.

### 7.3 Dark or light
- Source: Builder post (secondary): test on a large projector, prefer a soft off-white (the author used #FDFBF2), and keep a light and a dark version if the venue is unknown. TEDx: on a dark background, use bold text.
- Rule: build both. Choose in the room.
- Here: light theme as the default for a lit room with a projector. Dark for an LED wall or a dark room. Both come from one set of CSS variables.

### 7.4 Format and fonts
- Source: TEDx page. 16:9, 1920x1080 or 1280x720. Use a simple sans serif (Inter, Helvetica, Verdana). Put the deck on the house computer plus a backup device.
- Here: export a PDF of the deck as a fallback (with the highlighted path as still frames). Bring it on a USB stick.

### 7.5 Speaker notes and timing
- Sources: https://revealjs.com/speaker-view/ and https://sli.dev/guide/syntax (primary).
- Facts: reveal.js: press S for the speaker view. Notes are in `<aside class="notes">`. `totalTime` (seconds) and `data-timing` per slide drive the pacing light. Slidev: notes are an HTML comment at the end of a slide.
- Rule: write the notes as the words for each numbered step, and give each slide a time.
- Here: set `totalTime: 2100` (35 minutes, but see budget below). Add a rehearsal run with a timer.

Suggested time budget for 35 minutes **(my inference)**:

| Part | Minutes |
|---|---|
| Hook and context (what RAG is, the ask) | 4 |
| Containers and the 2 stacks | 4 |
| Ask-a-question path | 6 |
| Keep-the-corpus-fresh path | 5 |
| Guardrails, cost guard, failure modes | 5 |
| Trade-offs and rejected options | 5 |
| Limits, roadmap, close | 2 |
| Questions | 4 |

If the 35 minutes include questions, trim the first 5 parts by 4 minutes. A short talk that ends early beats a long one that is cut off.

---

## Rules for this deck (1-page checklist)

Structure
1. Use 3 zoom levels only: context, containers, then 2 component views (query and sync). No code level.
2. One idea per slide. Each title is a full sentence that states the point. Apply the 3-second glance test.
3. Newcomers get one clear story line. Principals get 2 tagged deep dives and the backup slides.
4. Plan 22 to 26 main slides plus 4 to 6 backups. Ignore the 10 slide limit, keep its spirit.

Diagrams
5. At most 7 to 9 boxes and 10 labelled arrows on a slide. Dim, do not delete, what is not in the current step.
6. Same layout on every slide of a section. Only the highlight changes.
7. 3 colours at most. Every colour and line style is in a fixed legend. Never use colour alone for meaning.
8. Number the arrows. The speaker says the same numbers.

Animation
9. One click per spoken step. No timers. Each effect is under 0.5 s.
10. Animate only order and direction. The final frame of every build must read well as a still image (for the PDF).
11. Use a moving dot on one path only (the query path).

Decisions and credibility
12. Three ADR slides: context, options, decision, consequences.
13. One trade-off table with real numbers. The basis (measured or estimated) is stated.
14. One failure-mode slide: failure, what detects it, what the user sees.
15. One limits and roadmap slide. Name the weakest part first.
16. Invite challenge in the first minute and at the close.

Demo and room
17. A 45 second recorded run, narrated live, stored locally. Say that it is a recording and give the date.
18. Labels 24 pt or more, body 28 pt or more. Check from the back of the room in a rehearsal.
19. Light and dark themes from one set of variables. 16:9. PDF backup on a USB stick.
20. Speaker notes per slide. A timer on. One full rehearsal under 33 minutes.

---

## Animation plan for 3 slides

### Slide A: the ask-a-question path (6 steps, same diagram as the containers slide)
Boxes shown: Backstage UI, API, guardrail (input), Knowledge Base (retrieve), model, guardrail (output). Show S3 Vectors as a store under the Knowledge Base.

| Click | What happens | Speaker says |
|---|---|---|
| 0 | Diagram appears dimmed except the Backstage UI | "A user types a question." |
| 1 | Arrow 1 and the API light up. A dot moves along it. | "1. The question goes to the API." |
| 2 | Input guardrail turns amber | "2. The guardrail checks the question before anything else." |
| 3 | Knowledge Base and S3 Vectors light up | "3. We look up the best text chunks." |
| 4 | Model lights up | "4. The model answers using only those chunks." |
| 5 | Output guardrail lights up | "5. The answer is checked again." |
| 6 | Answer with citations returns to the UI. A small cost counter ticks. | "6. The user sees the answer, with sources." |

Technique: SVG with `class="edge"` and `fragment` with `data-fragment-index`, one `.on` class toggle per click, one CSS offset-path dot on step 1 only (the dot repeats on step 6 in reverse). Notes carry the same numbers.
Fallback: the PDF has 7 still frames of the same slide.

### Slide B: the keep-the-corpus-fresh path (dashed, asynchronous)
Same diagram, different colour (colour B) and dashed lines. Boxes: scheduler (twice a day), GitLab, Confluence, ingestion, S3, Knowledge Base sync, S3 Vectors.

| Click | What happens |
|---|---|
| 0 | A clock icon and the text "2 times a day" appear. Query path stays grey. |
| 1 | GitLab and Confluence light up. Two dashed edges go to the ingestion step. |
| 2 | The ingestion box and the S3 bucket light up ("only changed files"). |
| 3 | Knowledge Base sync and S3 Vectors light up. |
| 4 | A freshness badge appears: "worst-case age: about 12 hours". |

The 12 hour figure follows from a twice-daily schedule. It is the worst case if each sync works. Check it against the real schedule and the sync-lag metric before you show it.
Technique: use `data-auto-animate` from the containers slide to this one, so the audience sees the same boxes with a new highlight. Put each box in an HTML `div` with a `data-id` (auto-animate does not document SVG). If this fails in rehearsal, fall back to fragments as in slide A.
Include a 5-second still of the sync run output (from the live system) as evidence.

### Slide C: the trade-offs table
Static table, 4 rows and 4 columns. Columns: Option, Cost (USD per month, basis stated), Operations effort, Main risk. Rows: the chosen option and 3 rejected options. Do not animate the table body.
Build:
1. Click 1: the table header and the first column appear (the options).
2. Click 2: the cost column fills in (numbers, measured or estimated).
3. Click 3: the risk column fills in.
4. Click 4: the chosen row gets a thick border. The other rows go to 60 percent opacity, each with a "rejected because" note in 6 words or fewer.
Technique: `fragment` with `data-fragment-index` per column, and a `.fragment.custom.dim` style for step 4. In Slidev, use `v-click` per column with `v-clicks` or `<v-click>` on each `<td>`.
Reason: Tufte's point (1.6) is that a table lets people compare. The reveal order only paces the speaker. Keep the whole table on screen at the end for the questions.

---

## Source list (all read 2026-11-18)

- C4 model: https://c4model.com/ , https://c4model.com/diagrams , https://c4model.com/diagrams/checklist , https://c4model.com/diagrams/dynamic
- reveal.js: https://revealjs.com/fragments/ , https://revealjs.com/auto-animate/ , https://revealjs.com/speaker-view/
- Slidev: https://sli.dev/guide/animations , https://sli.dev/guide/syntax
- MDN offset-path: https://developer.mozilla.org/en-US/docs/Web/CSS/offset-path
- NN/g progressive disclosure: https://www.nngroup.com/articles/progressive-disclosure/
- Duarte glance test: https://www.duarte.com/resources/guides-tools/the-glance-test/ (found in search; the page itself was not opened)
- Garr Reynolds: https://garrreynolds.com/ (summaries only)
- Kawasaki 10-20-30 and critics: https://mannerofspeaking.org/2010/03/09/powerpoint-math-the-10-20-30-rule/ , https://markbernstein.org/Jan0601/Presentations.html
- Tufte: search summaries only; the essay was not read.
- Cowan 2001: https://www.cambridge.org/core/journals/behavioral-and-brain-sciences/article/magical-number-4-in-shortterm-memory-a-reconsideration-of-mental-storage-capacity/44023F1147D4A1D44BDC0AD226838496 (search summary)
- WCAG 2.2 contrast: https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html
- TEDx slide guide: https://www.ted.com/participate/organize-a-local-tedx-event/tedx-organizer-guide/speakers-program/prepare-your-speaker/create-prepare-slides
- AWS Builder Center deck advice: https://builder.aws.com/content/3K8ZaJKTuxMNmQ8P9sGqcrHWma4/a-few-things-ive-learned-about-making-good-conference-decks
- ADR: https://adr.github.io/
- Demos: https://www.red-gate.com/simple-talk/career/how-to-avoid-demo-fails-when-presenting-at-tech-conferences/ , https://www.devconf.info/us/speakerguide/ , https://lornajane.net/?p=3720 , https://sessionize.com/playbook/technical-issues-during-sessions

## Open points

- No official AWS or Google or Microsoft talk guide was found for architecture talks. The AWS Builder Center post is a community author, not an AWS rule.
- No source gives a box limit or a "points at 10 m" number. Both are marked as inference. Verify the font floor in the room.
- The auto-animate behaviour on SVG is not documented. Test it before you rely on it.
- The ADR content and the cost numbers must come from the repo. This note did not read them.
