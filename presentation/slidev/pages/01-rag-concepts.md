---
layout: default
---

<div class="sec">01 · Introducing RAG</div>

# Preparing Documents for RAG

<p class="sub">Document preparation turns source text into passages that can be searched by meaning.</p>

<div class="flow mt-l">
  <div class="st"><b>Documents</b>GitLab Markdown and Confluence pages</div><div class="ar"></div>
  <div class="st"><b>Ingest</b>Obtain and store approved content</div><div class="ar"></div>
  <div class="st"><b>Chunk</b>Divide documents into passages</div><div class="ar"></div>
  <div class="st"><b>Embed</b>Represent each passage as numbers</div><div class="ar"></div>
  <div class="st"><b>Index</b>Store vectors and passage information</div>
</div>

<p class="note mt-l">A vector is a list of numbers. An embedding model creates a vector that represents the passage.</p>

<!--
I chose retrieval-augmented generation as the approach to explore. First I needed a way to prepare our documentation for retrieval.

I obtain the approved documents, divide them into smaller passages, and use an embedding model to represent each passage as a vector. A vector is a list of numbers. The index stores those vectors with passage information, so the system can search for relevant passages later.

This is the conceptual preparation path. I will show the AWS implementation and the choices behind it after the overall architecture.

**Reference (not spoken):**
- Sources: docs/system/system-map.md; infra/constructs/s3-vectors-kb-construct.ts.
-->

---
layout: default
---

<div class="sec">01 · Introducing RAG</div>

# Answering Questions with RAG

<p class="sub">Retrieved passages give the language model context for its answer.</p>

<div class="flow mt-l">
  <div class="st"><b>Question</b>An engineer asks in plain language</div><div class="ar"></div>
  <div class="st"><b>Retrieve</b>Find relevant passages</div><div class="ar"></div>
  <div class="st"><b>Augment</b>Add passages to the prompt</div><div class="ar"></div>
  <div class="st"><b>Generate</b>Draft an answer from the evidence</div><div class="ar"></div>
  <div class="st"><b>Validate</b>Return an answer or a refusal</div>
</div>

<p class="note mt-l">A citation helps the reader inspect the source. It does not guarantee a correct or complete answer.</p>

<!--
When an engineer asks a question, the application retrieves relevant passages from the prepared index. It adds those passages to the prompt, which is the augmentation in retrieval-augmented generation. A language model then drafts an answer using that context.

The application validates the draft and returns an answer with sources, or a refusal. A citation helps the reader inspect evidence, but it does not guarantee that the answer is correct or complete.

This was the conceptual solution. Building the application around it led to the AWS architecture on the following slides.

**Reference (not spoken):**
- Sources: docs/system/architecture.md; src/modules/answering/answer-policy.ts.
-->
