---
theme: seriph
title: Ask the Docs
info: |
  Technical design review: retrieval-augmented generation over internal engineering documentation
  (GitLab and Confluence), on AWS Bedrock with an S3 Vectors index in eu-west-1. It follows the system
  in 4 phases on 1 architecture map: import, indexing, answering, and gathering feedback. It then
  shows the full architecture and what comes next.
colorSchema: auto
aspectRatio: 16/9
canvasWidth: 980
transition: fade
routerMode: hash
background: ''
fonts:
  provider: none
  sans: Inter
  serif: Inter
  mono: Menlo
layout: cover
class: cover
---

# Ask the Docs

<p class="cover-sub">An AWS architecture for retrieval-augmented access to internal engineering documentation</p>

<p class="cover-by">Hiba Eldursi</p>

<!--
Ask the Docs answers engineering questions from our GitLab and Confluence documentation, and shows the pages each answer came from.

This is a design review, so I follow the system the way the data moves. First the problem and why I chose retrieval-augmented generation, then how RAG works, with no AWS in it. Then the architecture on 1 map, and 4 phases on it: importing documents, indexing them, answering a question, and gathering feedback, which serves all 3. At each step I explain the decision, the alternatives and the evidence, including where the evidence is thin. Some of you build with RAG every day and some of you never have, so I introduce each idea where the design needs it.

After that: the full architecture on 1 slide, what it opens up, and where I want your challenge.

**Reference (not spoken):**
- Presenter view: `p`. Light theme on stage: `d`. Go to a slide: `g`, then the number.
- The payment question is the running example from slide 2 to the last slide.
-->

---
src: ./sections/01-problem.md
---

---
src: ./sections/02-why-rag.md
---

---
src: ./sections/03-how-rag-works.md
---

---
src: ./sections/04-core-architecture.md
---

---
src: ./sections/05-import.md
---

---
src: ./sections/06-indexing.md
---

---
src: ./sections/07-answering.md
---

---
src: ./sections/08-feedback-observability.md
---

---
src: ./sections/09-evaluation.md
---

---
src: ./sections/10-demo.md
---

---
src: ./sections/11-next-steps.md
---

