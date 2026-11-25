# Presentation practices to check the RAG talk against

Date read: 2026-11-25. Question: what best practices does the 2026-11-18 note lack, for a 28-minute talk to engineers who may not know RAG, embeddings or Amazon Bedrock?

This note adds to `architecture-presentation-practices-2026-11-18.md`. It does not repeat C4, progressive disclosure, 10-20-30, Tufte, diagram box counts, animation or ADR slides.

## How to read this note

- Strength: **primary** = the owner of the idea or the official page. **research** = a published study, or a summary of one. **secondary** = a blog or a guide from another event.
- Read status: "opened" = the page text was fetched and read on 2026-11-25. **[VERIFY]** = seen only in a search summary, or not opened. Check before you quote it.
- Items marked **(my inference)** are advice, not source fact.

## Gaps in this research

- No public speaker guide from AWS re:Invent, SREcon, KubeCon or QCon was found. A USENIX guideline URL returned 404.
- The Penn State slides page only redirects. `assertion-evidence.com` was opened, but it holds no study data.
- The Mayer figures come from a search summary. The two PDFs I tried (UNH Mayer summary, Garner 2013 paper) were unreadable binary. Treat the effect sizes as **[VERIFY]**.
- No source in this note is about RAG talks. All are about talks and slides in general.

---

## 1. Slide titles: sentences, not labels

| Rule | Evidence | URL | Strength |
|---|---|---|---|
| Write each title as a sentence that states the takeaway. Keep it to 2 lines. | The assertion-evidence site says a phrase headline "does not communicate the takeaway message". It backs the message with visual evidence, not bullets. Opened. | https://www.assertion-evidence.com/ | primary |
| Use a sentence of 2 lines at most. Title 28 pt, body 18 to 24 pt, lists 2 to 4 items (Alley's checklist, for a 4:3 or small slide). **[VERIFY]** | Alley's checklist, seen through search summaries of the Penn State and UNM copies. Sizes depend on slide size. | https://cpl.health.unm.edu/AssetListing/Using-PowerPoint-Effectively-2506/Checklist-for-Assertion-Evidence-Slides-5559 | primary, **[VERIFY]** |
| Sentence slides help comprehension. 110 engineering students given assertion-evidence slides wrote essays with fewer misconceptions and recalled more later. | Garner, Alley, Wolfe and Sawarynski 2013, Int. J. Eng. Education 29(6). A 2012 follow-up found only a trend, not a significant effect. Search summary only. | https://pure.psu.edu/en/publications/how-the-design-of-presentation-slides-affects-audience-comprehens/ | research, **[VERIFY]** |
| Give every slide a unique, descriptive title. Screen readers use it to navigate. | Microsoft says "a unique, descriptive title on each slide". It can sit off-slide if hidden. Opened. | https://support.microsoft.com/en-us/office/make-your-powerpoint-presentations-accessible-to-people-with-disabilities-6f7772b2-2f33-4bd2-8ca7-dae3b2b3ef25 | primary |

Here: a unique sentence title also fits the 2026-11-18 glance test. Two slides with the same title "Architecture" fail the accessibility check. **(my inference)**

## 2. Text on screen, speech and speaker notes

| Rule | Evidence | URL | Strength |
|---|---|---|---|
| Do not read the slide aloud. Narration plus identical text hurts learning (redundancy principle). | Mayer and Moreno: "Learning is better with audio alone than with audio plus identical on-screen text." The page says: do not read your slides aloud. Opened. | https://www.buffalo.edu/catt/develop/theory/multimedia-learning.html | research |
| The redundancy effect is the weakest of the principles. Median effect size about 0.10, 8 of 12 tests. Do not treat it as a law. **[VERIFY]** | Search summary of a Mayer chapter. Coherence 0.86 (18 of 19 tests). Signaling 0.70 (26 of 28 tests). | https://www.unh.edu/teaching-learning-resource-hub/sites/default/files/media/2023-06/itow-research-based-principles-for-designing-multimedia-instruction-mayer.pdf | research, **[VERIFY]** |
| Cut interesting but extra material (coherence). Add cues to the key part (signaling). | Buffalo page: "Remove extraneous material, even if it is interesting." Signaling gives cues on how to process a diagram with no linear path. Opened. | https://www.buffalo.edu/catt/develop/theory/multimedia-learning.html | research |
| Put words next to the part of the picture they describe (alignment). | Same page. Opened. | https://www.buffalo.edu/catt/develop/theory/multimedia-learning.html | research |
| Teach key terms before the process (pre-training). | Same page: "Introduce the names and characteristics of system components before the main lesson." Opened. | https://www.buffalo.edu/catt/develop/theory/multimedia-learning.html | research |
| Show a short label on the slide. Say the detail aloud. Put long definitions in the notes. | Walter: "after 4/5 bullets it's hard to follow"; keep bullets short, give the detail in speech. Opened. | https://stephaniewalter.design/blog/create-better-conference-presentations-slides/ | secondary |
| Cap text at about 6 lines. Avoid full sentences in bullets. | Columbia hints: "no more than six to seven lines". TEDx: at most 6 lines. Opened (Columbia). | https://www.cs.columbia.edu/~hgs/etc/talk-hints.html | secondary |
| Say everything that is on the slide, including graphics. Describe what you do not say in words. | W3C: "Say all of the information that is on each slide, including text and graphics." Opened. | https://www.w3.org/WAI/teach-advocate/accessible-presentations/ | primary |

Note on a conflict. Alley says a sentence title is text. Mayer says on-screen text plus the same speech hurts. The two fit if the title carries the point and the speaker adds the how and why, not the same words. **(my inference)**

Here: pre-training means one early slide with the terms the talk needs: document chunk, embedding, vector, retrieval, grounding, guardrail. Then the process slides use them without a pause.

## 3. Jargon for newcomers in an expert talk

| Rule | Evidence | URL | Strength |
|---|---|---|---|
| Define a term at first use, in 1 short sentence (about 10 to 15 words). Do not define in a block at the start only. | Columbia: explain symbols "as you use them, not all at the start". Mayer pre-training supports a short intro of the main terms. Opened. The 10 to 15 word limit is **(my inference)**. | https://www.cs.columbia.edu/~hgs/etc/talk-hints.html | secondary |
| Use an everyday word if one exists. Cut any word you can cut. | Orwell's rules 3 and 4, from search summaries and the essay copies listed. | https://en.wikipedia.org/wiki/Politics_and_the_English_Language | primary, **[VERIFY]** |
| Speak slowly. Many in the room are not native speakers. | EuroPython guidelines: speak clearly and not too quickly. Opened. | https://ep2026.europython.eu/guidelines | secondary |
| Define by what the thing does, with an example from this system. | **(my inference)** No source gives a standard form. | none | inference |

Here: example definition for the notes: "An embedding is a list of numbers that stands for the meaning of a text. Texts with similar meaning get similar numbers." Check the jargon list against `CONTEXT.md`, which has an Avoid list.

## 4. Accessibility and the room

| Rule | Evidence | URL | Strength |
|---|---|---|---|
| Make text readable from the back of the room. Use simple fonts with even stroke width. | W3C accessible presentations. Opened. | https://www.w3.org/WAI/teach-advocate/accessible-presentations/ | primary |
| Use dark text on light in a lit room. Use light on dark in a dark room. Use bold on dark. | Same page. Opened. | https://www.w3.org/WAI/teach-advocate/accessible-presentations/ | primary |
| Font floor: 18 pt (EuroPython, Microsoft), 16 pt (Columbia), 24 to 28 pt body with 40 pt titles (UF guide), 28 px (Walter). Code in an editor at 24 pt or 175 percent zoom. | EuroPython and Microsoft opened. UF, Becker's 30 pt: search summary **[VERIFY]**. The 2026-11-18 floor of 24 pt labels and 28 pt body is stricter than all of these and stays valid. | https://ep2026.europython.eu/guidelines | secondary |
| Do not use colour alone for meaning. Add text, a shape or a line style. | WCAG 1.4.1: "Color is not used as the only visual means of conveying information." Opened. | https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html | primary |
| Avoid red-green pairs. Prefer an off-white to bright white. | EuroPython guidelines. Opened. | https://ep2026.europython.eu/guidelines | secondary |
| Test by turning the slide to greyscale. | Microsoft: turn on greyscale colour filters and scan the slides. Opened. | https://support.microsoft.com/en-us/office/make-your-powerpoint-presentations-accessible-to-people-with-disabilities-6f7772b2-2f33-4bd2-8ca7-dae3b2b3ef25 | primary |
| Give each diagram alt text: the image, its intent, what matters. 1 or 2 sentences. Do not start with "image of". Mark decoration as decorative. | Microsoft. Opened. | same URL | primary |
| If an image holds key text, repeat that text in the slide or notes. Avoid text baked into images. | Microsoft and EuroPython. Opened. | same URLs | primary |
| Warn the room before flashing or loud effects. Add captions to any video with sound. | EuroPython (warning), Walter (captions). Opened. | https://stephaniewalter.design/blog/create-better-conference-presentations-slides/ | secondary |
| Repeat a question into the microphone before you answer. | EuroPython. Opened. | https://ep2026.europython.eu/guidelines | secondary |

Slidev note **(my inference)**: SVG and HTML diagrams in a Slidev deck have no alt text field. Add `role="img"` and `aria-label` on the diagram container, and put the same text in the slide notes. Test with the PDF export. WCAG 1.4.3 contrast numbers are in the 2026-11-18 note.

## 5. Voice: sound like the speaker, not like boilerplate

| Rule | Evidence | URL | Strength |
|---|---|---|---|
| Avoid stock phrases and stock metaphors you often see in print. Say what happens in your own words. | Orwell, rule 1, and his remark that ready-made phrases dull the writer's thinking. Search summary and essay copies **[VERIFY]**. | https://en.wikipedia.org/wiki/Politics_and_the_English_Language | primary, **[VERIFY]** |
| Know what makes you comfortable. The audience does not see your notes. Do not match a script word for word. | Walter. Opened. | https://stephaniewalter.design/blog/create-better-conference-presentations-slides/ | secondary |
| Say the point of the talk by slide 2 or 3. Give a real overview, not a list of section names. | Columbia hints. Opened. | https://www.cs.columbia.edu/~hgs/etc/talk-hints.html | secondary |
| Use your own numbers, with unit and basis. Use one real question and one real answer from the system. | **(my inference)** Supported in part by the 2026-11-18 note, section 4.3. No source tests "voice". | none | inference |
| Pause instead of filler words. | Columbia: "Speak slower than you think you have to." Opened. | https://www.cs.columbia.edu/~hgs/etc/talk-hints.html | secondary |

I found no study on how audiences judge generic or machine-written phrasing. The rule below is a review heuristic **(my inference)**: if a sentence could open any talk on any product, rewrite it with a fact from this system. Examples of such sentences: "In today's fast-moving landscape", "unlock the power of", "seamlessly", "robust and scalable", "leverage".

## 6. Demos

| Rule | Evidence | URL | Strength |
|---|---|---|---|
| Record the demo. Keep the recording as plan B at minimum. | Walter: "now, I don't do them live anymore, I pre-record them instead." EuroPython: for live coding, record a video as plan B. Opened. | https://ep2026.europython.eu/guidelines | secondary |
| Keep local copies of everything. Do not rely on the venue network. | EuroPython. Opened. | https://ep2026.europython.eu/guidelines | secondary |
| Export the deck to PDF. Store it locally and where another device can fetch it. Give it to a colleague. | EuroPython. Columbia: USB stick and a web copy. Opened. | https://www.cs.columbia.edu/~hgs/etc/talk-hints.html | secondary |
| Add captions to a recording that has sound. | Walter. Opened. | https://stephaniewalter.design/blog/create-better-conference-presentations-slides/ | secondary |
| A screenshot walk-through is the lowest-risk form. Use it if the recording fails. | **(my inference)** No source ranks the three forms. | none | inference |

The 2026-11-18 note already covers the demo sources and the 45-second recording. Nothing here changes that advice.

## 7. Opening and closing

| Rule | Evidence | URL | Strength |
|---|---|---|---|
| State 1 big idea: a full sentence with your point of view and what is at stake. | Duarte Big Idea: "a single complete sentence" with a point of view and what is at stake. Search summary of Duarte pages **[VERIFY]**. | https://www.duarte.com/blog/how-to-develop-the-best-big-idea-for-your-presentation/ | primary, **[VERIFY]** |
| End with the action you want, and a picture of the benefit. | Duarte, as summarised in search. The "vivid picture" point is the summariser's reading. | https://www.duarte.com/resources/communication-skills/business-storytelling/ | primary, **[VERIFY]** |
| A short preview at the start helps listeners "project into the talk". Make it a real overview. Titles are optional. | Walter and Columbia. Opened. | https://stephaniewalter.design/blog/create-better-conference-presentations-slides/ | secondary |
| Make the last slide a summary. Leave it up during questions. Skip a "Thank you" or "Questions" slide. | Columbia hints. Opened. | https://www.cs.columbia.edu/~hgs/etc/talk-hints.html | secondary |
| Do not use question time to show slides you cut. Pick 1 or 2 highlights if short on time. | Columbia. Opened. | https://www.cs.columbia.edu/~hgs/etc/talk-hints.html | secondary |

Agenda or not: no source gives a rule. A 1-slide preview of 3 parts is enough for 28 minutes. Do not show a repeating agenda slide between parts. **(my inference)**

## 8. Pacing

| Rule | Evidence | URL | Strength |
|---|---|---|---|
| About 2 minutes per slide is a starting point. 10 slides a minute is "a waste". | Columbia. Opened. | https://www.cs.columbia.edu/~hgs/etc/talk-hints.html | secondary |
| Slide rates differ by speaker: about 0.5 to 2.7 slides per minute (25 to 125 slides in 45 min). Pick by rehearsal. | Walter: 125 slides, 25 slides and about 90 slides per 45 min. Opened. | https://stephaniewalter.design/blog/create-better-conference-presentations-slides/ | secondary |
| Segment the lesson into small pieces with a pause between. | Mayer segmenting. Buffalo page. Opened. | https://www.buffalo.edu/catt/develop/theory/multimedia-learning.html | research |
| Keep 5 minutes for Q and A inside the slot. Tell the chair if you opt out. | EuroPython: slots of 25 or 40 minutes include 5 minutes of Q and A. Opened. | https://ep2026.europython.eu/guidelines | secondary |
| Put a time check on the notes at each part boundary. | Reveal.js and Slidev timing is in the 2026-11-18 note, 7.5. The part-boundary rule is **(my inference)**. | none | inference |

Here, 28 minutes: if 3 to 5 minutes are for questions, about 23 to 25 minutes remain. At 1 to 1.3 minutes per slide that is about 18 to 24 main slides. A flow diagram with clicks counts as 1 slide but takes 2 to 3 minutes. **(my inference)**

---

## Checklist for the deck (25 items)

Titles and text
1. Every slide has a unique title that is a full sentence stating the point, in 2 lines or fewer.
2. No two slides share a title.
3. No slide carries more than 6 lines of text, and bullets are short phrases.
4. No slide shows the same words the speaker says, except the title.
5. Long definitions and detail sit in the speaker notes, not on the slide.

Terms
6. One early slide defines the terms the talk needs before the first process slide (pre-training).
7. Each other new term gets a definition of 15 words or fewer at first use.
8. Every definition uses a fact from this system, not a generic example.
9. No jargon appears if an everyday word works.

Accessibility
10. Body text is 28 pt or more and diagram labels 24 pt or more on a 1920x1080 slide, and the deck was checked from the back of a room.
11. Text contrast is at least 4.5:1 (aim for 7:1), and graphic contrast at least 3:1.
12. No meaning depends on colour alone: each colour also has a label, shape or line style.
13. No red-green pair carries meaning.
14. The deck, turned to greyscale, still reads.
15. Each diagram has alt text (1 to 2 sentences: what it shows and why it matters) and no key text is baked into an image.
16. Any video with sound has captions, and the demo recording has no flashing.

Voice
17. No sentence could open a talk on any other product (no "unlock", "seamless", "leverage", "robust and scalable").
18. At least 3 numbers or examples come from this system, each with unit and basis.

Opening and closing
19. The big idea appears by slide 2 or 3 as one sentence with a point of view and what is at stake.
20. The opening preview names the parts of this talk, not generic section names.
21. The last slide is a summary with one call to action, and no "Thank you" or "Questions" slide follows.

Demo and backup
22. The demo is a local recording, narrated live, with captions if it has sound.
23. A PDF of the deck is stored locally, on a USB stick and on a second device, and a colleague has a copy.

Pacing
24. Each part boundary has a time check in the notes, and a timed rehearsal ends with 3 to 5 minutes spare.
25. Cut slides are not shown during questions.

---

## Source list

Opened on 2026-11-25:
- https://www.assertion-evidence.com/
- https://support.microsoft.com/en-us/office/make-your-powerpoint-presentations-accessible-to-people-with-disabilities-6f7772b2-2f33-4bd2-8ca7-dae3b2b3ef25 (first 100,000 of 127,074 characters)
- https://www.w3.org/WAI/teach-advocate/accessible-presentations/
- https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html
- https://www.buffalo.edu/catt/develop/theory/multimedia-learning.html (Mayer and Moreno 2003, nine ways)
- https://www.cs.columbia.edu/~hgs/etc/talk-hints.html
- https://ep2026.europython.eu/guidelines
- https://stephaniewalter.design/blog/create-better-conference-presentations-slides/

Search summary only **[VERIFY]**:
- Alley checklist: https://cpl.health.unm.edu/AssetListing/Using-PowerPoint-Effectively-2506/Checklist-for-Assertion-Evidence-Slides-5559
- Garner et al. 2013: https://pure.psu.edu/en/publications/how-the-design-of-presentation-slides-affects-audience-comprehens/ and https://www.ijee.ie/articles/Vol29-6/23_ijee2791ns.pdf (PDF unreadable)
- Mayer effect sizes: https://www.unh.edu/teaching-learning-resource-hub/sites/default/files/media/2023-06/itow-research-based-principles-for-designing-multimedia-instruction-mayer.pdf (PDF unreadable)
- Duarte: https://www.duarte.com/blog/how-to-develop-the-best-big-idea-for-your-presentation/ , https://www.duarte.com/resources/communication-skills/business-storytelling/
- Orwell: https://en.wikipedia.org/wiki/Politics_and_the_English_Language
- UF and Becker's font sizes: search listing only.

Failed: https://www.writing.engr.psu.edu/slides.html (redirect only), USENIX presenter guidelines (404), mayer-multimedia.com (no host), Duarte big-idea blog (404 on one URL), digital.gov plain language (not retried after 404).
