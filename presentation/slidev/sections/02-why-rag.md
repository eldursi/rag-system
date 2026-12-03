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
That's the problem I kept running into.

And so what I started thinking about was this.

How can I use AI to help with this problem?

*(pause)*

An LLM, a large language model, is really good at reading text and answering in plain language.

But it only knows what was in its training data, and our internal docs were never in there.

So the real question becomes this.

How do we get our documentation in front of the model?

**Not spoken:**
- The heading is the slide. Give it the pause; this is the turning point of the talk.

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
Now, there are a few different ways we can do this, and I looked at 3 of them.

The first one, on screen now, is to paste the documents straight into the prompt.

You take a few documents and paste them into the model's context with your question.

And the model uses them to answer.

For a handful of documents, that works.

But the problem with that approach is that we don't have a handful.

Either I already know which files matter, and that is the original problem.

Or I paste in everything and let the model decide what's relevant.

That costs more on every question, and it works worse in a very long prompt.

[click] The second option is agentic retrieval.

You give an agent search tools for GitLab and Confluence, and you let it loose to find things.

It's flexible, right?

But how is it going to search?

Which keywords will it use?

How does it know where to look?

And how does it know when it's found enough?

Every extra search also adds time and cost.

[click] The third option is to prepare an index ahead of time.

We cut each document into chunks.

A chunk is just a short piece of text from a document.

Then, for each question, we search the index once, and we give the model only the chunks that match.

Because we know which chunks went in, the answer can cite them.

The catch is that the index has to keep up as the docs change.

[click] And that's where I landed.

Retrieval-augmented generation, or RAG.

*(pause)*

That doesn't mean agents are out.

An agent can still use RAG as a tool, and you'll see that later.

But the reason I went down this route for a first version is this.

I wanted the same steps for every question.

A cost I could predict.

And answers I could check.

So that's the choice.

But what exactly is RAG?

**Not spoken:**
- Optional, if time: "People call that long-prompt effect context rot."
- "Chunk" is defined here, once. From now on just say "chunk".
- No answer path runs an agentic loop: AGENTS.md rule 5, D-142 (an owner decision on cost and control; reopens only with evidence and a new ADR).
- Likely question, fine-tuning: it changes the model, gives no source to cite, and goes stale when the docs change.
- Likely question, plain search: it returns pages that might be relevant, and leaves the reading and combining to you.
- Component: `components/anim/ThreeWays.vue` (option 1 on arrival, then 2, 3, and the choice).

**Reference (not spoken):**
- Order and wording follow the owner's outline (talk-script.md). No answer path runs an agentic loop (AGENTS.md rule 5, D-142).
- Sources: components/anim/ThreeWays.vue; presentation/slidev/qa-reference.md (principal engineers, question 2); .claude/reports/architecture-review-2026-12-01.md section 3; D-142.
-->
