---
theme: seriph
title: Ask the Docs
info: |
  Technical design review: retrieval-augmented generation over internal engineering documentation
  (GitLab Markdown and Confluence), on AWS Bedrock with an S3 Vectors index in eu-west-1.
  The document and question journeys introduce the AWS architecture. Backstage, coding assistants,
  evaluation, feedback and cost controls lead to the integrated architecture and demonstration.
  The review closes with current limitations and company deployment decisions.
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
Someone asks a simple question: what payment types do we offer on the website? Most of us could find the answer. But it would take a while, because the answer is spread across several documents in GitLab and Confluence, and nobody tells you which of them are current.

That is the problem this application addresses: engineering knowledge that exists, but is slow to find and slow to put together. Ask the Docs answers questions like that one from our approved internal documentation, and shows the pages each answer came from.

I am going to follow two lifecycles through the architecture. The first is a document: how a page gets from GitLab or Confluence into a searchable index, and how that index keeps up as pages change. The second is a question: how an engineer's question becomes a cited answer, or a refusal. At each point I explain the decision we made there, the alternatives, and the evidence behind it, including where the evidence is still thin. Some of you build with retrieval-augmented generation every day and some of you have never touched it, so I introduce each AI concept at the point where the design needs it.

We then follow the answer through Backstage and consider how a coding assistant can use the application. We look at answer quality, engineer feedback and cost controls before returning to the complete AWS architecture. A demonstration shows the user experience. I close with the decisions and support needed for company use.

**If useful:**
- Retrieval-augmented generation, RAG for short, means: find the relevant passages first, then ask a language model to answer from them. The opening diagrams show both document preparation and question answering.
- The technical appendix contains detail for questions.

**Reference (not spoken):**
- Presenter view: `p`. Light theme on stage: `d`. Go to a slide: `g`, then the number.
- The payment question returns in the conclusion. A content owner agreed its reference answer.
Sources: presentation/slidev/README.md; .claude/reports/dev-answers-2026-11-30/README.md (reference answer).
-->

---
src: ./pages/01-problem.md
---

---
src: ./pages/01-rag-concepts.md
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
src: ./pages/12-mcp-skills.md
---

---
src: ./pages/07-evaluation.md
---

---
src: ./pages/14-feedback.md
---

---
src: ./pages/15-cost.md
---

---
src: ./pages/16-integrated-architecture.md
---

---
src: ./pages/17-demonstration.md
---

---
src: ./pages/08-evolution-pilot.md
---

---
src: ./pages/appendix.md
---
