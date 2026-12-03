---
layout: default
---

<div class="sec">2 · Using AI</div>

# How can I use AI to help with this problem?

<div class="aiq">
  <div class="aiq-row">
    <div class="aiq-c"><b>The problem</b>A lot of documentation, hard to find and combine</div>
    <div class="aiq-ar">→</div>
    <div class="aiq-c aiq-ai"><b>AI?</b>An LLM that answers from our docs</div>
  </div>
</div>

<style>
.slidev-layout h1 { font-size: 52px !important; line-height: 1.15 !important; text-align: center; max-width: 820px; margin: 70px auto 0 !important; }
.aiq { display: flex; justify-content: center; margin-top: 56px; }
.aiq-row { display: flex; align-items: center; gap: 26px; }
.aiq-c { width: 300px; border: 2px solid var(--slate); border-radius: 14px; padding: 16px 20px; font-size: 20px; line-height: 1.3; color: var(--muted); }
.aiq-c b { display: block; font-size: 22px; color: var(--text); margin-bottom: 4px; }
.aiq-ai { border: 3px dashed var(--blue); }
.aiq-ai b { color: var(--blue); }
.aiq-ar { font-size: 36px; font-weight: 800; color: var(--slate); }
</style>

<!--
*(Pause on the question.)*

So that's the problem I kept running into. And the question I started asking was a simple one: how can I use AI to help with this?

An LLM is good at reading text and answering in plain language. But it only knows what was in its training data, and our internal documentation was never in it. Ask it about our payment methods and it may still write a fluent answer that's wrong for us.

So the real question becomes: how do I give a model our documentation?

**Reference (not spoken):**
- The question is the slide: the heading is set large and centred.
- Sources: presentation/slidev/talk-script.md (owner outline: "how can I use AI to help with this problem?").
-->

---
layout: default
clicks: 3
---

<div class="sec">2 · Using AI</div>

# How can we make internal information available to an LLM?

<ThreeWays :step="$clicks" />

<style>
.slidev-layout { padding-top: 14px; padding-bottom: 2px; }
.slidev-layout .sec { margin-bottom: 2px; }
</style>

<!--
When you want an LLM to use internal or private information, there are a few ways to do it. I looked at 3.

The first is to put the documents straight into the context window. You take a document, or a few, paste them into the prompt, and the model answers from them. For a handful of documents that works well. For us it doesn't scale. We're talking about many files across many repositories, so I'd have to know which ones matter, which is the problem we started with. Or I paste everything and let the model decide what's relevant, which is expensive on every question, and models get worse at using information buried in a very long context. People call that last effect context rot.

[click] The second is to let an agent loose with search tools. It decides what to search, reads the results and searches again. That's flexible, and it might solve some cases. But how is it going to search? Which keywords will it pick? It might find the page, it might not, and every extra search adds cost and time. It's also harder to evaluate, because the path changes from question to question.

[click] The third is to prepare an index of the documents ahead of time. For each question the application retrieves only the chunks that match, and gives those to the model with the question. It finds documents you didn't name, it searches once per question, and because we know which chunks went in, the answer can cite its sources. The cost is that the index has to stay up to date as the docs change, and a lot of this talk is about how we do that.

[click] That third option is what I landed on: retrieval-augmented generation, or RAG.

These aren't exclusive. An agent can call a RAG service as 1 of its tools, and later I show coding agents doing exactly that with our API. People also ask about fine-tuning: it changes the model's parameters, but it gives no source to cite, and it goes stale as soon as the docs change.

**If useful:**
- Traditional search returns documents that might be relevant, but leaves the reading and combining to you, which is the problem we started with.
- RAG doesn't guarantee a correct answer. Validation and evaluation, later on, are how we find out.
- No ADR records the choice of RAG. It's engineering judgement, based on 2 properties: retrieval can cite its sources, and it can refuse when it finds nothing.

**Reference (not spoken):**
- Order and wording follow the owner's outline (talk-script.md). No answer path runs an agentic loop (AGENTS.md rule 5, D-142).
- Sources: components/anim/ThreeWays.vue; presentation/slidev/qa-reference.md (principal engineers, question 2); .claude/reports/architecture-review-2026-12-01.md section 3; D-142.
-->
