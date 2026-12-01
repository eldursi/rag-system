---
theme: seriph
title: Ask the Docs
info: |
  Technical design review: retrieval-augmented generation over internal engineering documentation
  (GitLab Markdown and Confluence), on AWS Bedrock with an S3 Vectors index in eu-west-1.
  Eight sections: problem and application, solution architecture, document ingestion, document
  indexing, retrieval and answer generation, security and platform operations, evaluation and
  demonstration, evolution, limitations and operation. Appendix slides follow for questions.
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

<p class="cover-sub">A technical design review of retrieval-augmented generation over our internal engineering documentation</p>

<p class="cover-by">Hiba Eldursi</p>

<!--
Someone asks a simple question: what payment types do we offer on the website? Most of us could find the answer. But it would take a while, because the answer is spread across several documents in GitLab and Confluence, and nobody tells you which of them are current.

That is the problem this application addresses: engineering knowledge that exists, but is slow to find and slow to put together. Ask the Docs answers questions like that one from our approved internal documentation, and shows the pages each answer came from.

I am going to follow two lifecycles through the architecture. The first is a document: how a page gets from GitLab or Confluence into a searchable index, and how that index keeps up as pages change. The second is a question: how an engineer's question becomes a cited answer, or a refusal. At each point I explain the decision we made there, the alternatives, and the evidence behind it, including where the evidence is still thin. Some of you build with retrieval-augmented generation every day and some of you have never touched it, so I introduce each AI concept at the point where the design needs it.

After the two lifecycles come security and operations, the evaluation and a live demonstration, and then what is still open. I finish with four decisions I would like from this group, and one request for the infrastructure the system needs.

**If useful:**
- Retrieval-augmented generation, RAG for short, means: find the relevant passages first, then ask a language model to answer from them. The full definition comes on slide 6.
- The deck has eight sections plus an appendix that I show only when asked.

**Reference (not spoken):**
- Presenter view: `p`. Light theme on stage: `d`. Go to a slide: `g`, then the number.
- The payment question returns on slides 2, 3, 65 and 67. Its reference answer is the one agreed for this question; the system never generated it.
Sources: presentation/slidev/README.md; .claude/reports/dev-answers-2026-11-30/README.md (reference answer).
-->

---
src: ./pages/01-problem.md
---

---
src: ./pages/02-architecture.md
---

---
src: ./pages/03-ingestion.md
---

---
src: ./pages/04-indexing.md
---

---
src: ./pages/05-answering.md
---

---
src: ./pages/06-security-platform.md
---

---
src: ./pages/07-evaluation.md
---

---
src: ./pages/08-evolution-pilot.md
---

---
src: ./pages/appendix.md
---
