---
layout: default
clicks: 4
---

<div class="sec">3 · How RAG works</div>

# What exactly is retrieval-augmented generation?

<RagDefinition :step="$clicks" />

<!--
The name tells you the steps, if you take it one word at a time.

[click] Retrieval means finding the chunks that match the question, in a source that sits outside the model.

For us, that is our docs.

[click] Augmented means we add those chunks to the prompt, together with the question.

[click] And generation is the model writing the answer from the chunks it was given.

[click] So put simply, RAG lets a model answer from your own documents.

It finds first, and then it writes.

That gives us the 3 things along the bottom.

The model can use knowledge it was never trained on.

That knowledge stays current without retraining.

And the answers can name their sources.

Now, when people describe the pipeline rather than the acronym, they add a stage that happens before any question.

Indexing.

So let's walk through all 4 stages: indexing ahead of time, then retrieval, augmentation and generation for every question.

**Not spoken:**
- The term: Lewis et al. 2020, arXiv 2005.11401. Stages: Gao et al. 2023, arXiv 2312.10997 (indexing, retrieval, generation). AWS "What is RAG?" names the augment step.
- Step 4 has no caption on purpose (owner, 2026-12-03).

**Reference (not spoken):**
- AWS, "What is RAG?" (aws.amazon.com/what-is/retrieval-augmented-generation): "the process of optimizing the output of a large language model, so it references an authoritative knowledge base outside of its training data sources before generating a response"; augment: "adding the relevant retrieved data in context"; "all without the need to retrain the model"; "source attribution".
- Lewis et al. 2020, arXiv 2005.11401: RAG combines "pre-trained parametric and non-parametric memory for language generation".
- Gao et al. 2023, arXiv 2312.10997: naive RAG is "indexing, retrieval, and generation"; augmentation is part of building the prompt.
- Sources: components/anim/RagDefinition.vue.
-->

---
layout: default
clicks: 6
---

<div class="sec">3 · How RAG works</div>

# How RAG works, stage by stage

<RagFlow :step="$clicks" />

<style>
/* Full-height walkthrough: less page padding so the caption fits, with no text shrunk. */
.slidev-layout { padding-top: 14px; padding-bottom: 2px; }
/* The section label sits on the heading row, at the right, so it takes no height. */
.slidev-layout .sec { position: absolute; right: 40px; top: 28px; margin: 0; }
</style>

<!--
Here's the whole flow on one diagram.

The top row is indexing, and it happens ahead of time.

The bottom row runs for every question.

[click] In indexing, we split the documents into chunks.

Each chunk goes through what's called an embedding model.

That is a model that turns text into a vector.

And a vector is a long list of numbers that captures meaning.

That list of numbers is what we call an embedding.

Those vectors go into a vector store, together with the chunk's text and a link back to its page.

[click] When a question comes in, it goes through the embedding model too.

Now, this is important.

It has to be the same model.

I'll come back to why in a minute.

[click] Then, in retrieval, a similarity search finds the chunk vectors closest to the question's.

The blue point is the question, and its nearest chunks light up.

[click] What happens at this point is the augmented step.

Those chunks go into the prompt as text, along with the question and our instructions.

The model never sees the vectors.

It only sees the words.

[click] And in generation, the LLM writes the response from that prompt, with its sources.

Nothing gets retrained on our documents.

[click] So that is the flow.

Indexing fills the vector store ahead of time, and every question reads from it.

**Not spoken:**
- "Vector store" is the deck's word (owner). Do not say "vector database".
- In Ask the Docs, a Bedrock Knowledge Base does the chunking and embedding (Titan Text Embeddings V2, 1,024 dimensions). That comes in section 6; do not name AWS here.
- Component: `components/anim/RagFlow.vue` (steps 0 to 6).

**Reference (not spoken):**
- Layout after the owner's reference picture (stages grouped Retrieval, Augmented, Generation). Gao et al. (2023), "Retrieval-Augmented Generation for Large Language Models: A Survey": naive RAG is indexing, retrieval, generation; AWS "What is RAG?" names "Augment the LLM prompt" as its own step.
- Sources: components/anim/RagFlow.vue (captions); infra/constructs/s3-vectors-kb-construct.ts (Titan V2, 1024); src/implementations/s3vectors/hybrid-retrieval.ts; src/modules/answering/answer-policy.ts.
-->

---
layout: default
clicks: 3
---

<div class="sec">3 · How RAG works</div>

# An embedding model turns text into numbers

<EmbeddingTable :step="$clicks" />

<!--
Before we go further, what is an embedding actually for?

We want to find text by what it means, not by the exact words it uses.

A computer can't compare meaning directly.

But it can compare numbers.

That's why we turn text into vectors.

Our model always returns 1,024 numbers, whether it's a short question or a long chunk.

Each number is one dimension, so our embeddings have 1,024 dimensions.

[click] That's hard to picture, so here's a simplified version with just 4 numbers.

Each column scores one feature.

Animal.

Cat-like.

Young.

And female.

Kitten and cat only differ on "young".

[click] If we treat each row as a point in space, words with similar numbers land close together.

The animals are on one side, and the people are on the other.

And kitten sits right next to cat.

[click] And the directions mean something too.

Man to woman runs parallel to boy to girl.

And cat to kitten runs parallel to dog to puppy.

A real model doesn't have columns like these.

Nobody decides what each dimension means; the model learns that during training.

But the idea holds.

Similar meaning gives similar numbers, and similar numbers sit close together.

**Not spoken:**
- Model: Amazon Titan Text Embeddings V2, 1,024 dimensions (`infra/constructs/s3-vectors-kb-construct.ts`, `contracts/runtime-constants.ts` `EMBEDDING_DIMENSIONS`).
- The table values and the 2D positions are invented for teaching. The numbers in the top strip are illustrative; the count of 1,024 is real.
- If asked: V2 also offers 256 and 512 dimensions (AWS News Blog, Titan Text Embeddings V2: 256, 512 or 1,024; 512 keeps about 99 % of the accuracy, 256 about 97 %).

**Reference (not spoken):**
- Layout after the owner's reference picture (reference/owner-images/embedding-table-features-to-2d.png). The table values and the 2D positions are invented for the example. The plot is drawn as a vector space with axes from an origin (owner feedback 2026-12-03); the axes are unnamed on purpose.
- Sources: infra/constructs/s3-vectors-kb-construct.ts:30 (`amazon.titan-embed-text-v2:0`), :93 (`distanceMetric: 'cosine'`); contracts/runtime-constants.ts:19 (`EMBEDDING_DIMENSIONS = 1024`); components/anim/EmbeddingTable.vue.
-->

---
layout: default
clicks: 2
---

<div class="sec">3 · How RAG works</div>

# The question needs the same embedding model

<EmbeddingSameModel :step="$clicks" />

<!--
So why does it have to be the same model?

Each model has its own vector space.

Model A places every chunk in its space.

The payment chunks end up together, and deployments and on-call end up together.

[click] If we send the question through model A, it lands right next to the payment chunks.

That is exactly what we want.

[click] But what would happen if we used model B?

Its numbers mean something different.

So in model A's space, the question lands somewhere meaningless.

That is why the embedding model is fixed for the whole index.

If you change it, you have to embed every chunk again.

**Not spoken:**
- The answering path embeds each question with the Knowledge Base's own model ARN (`infra/ingestion-stack.ts`, `infra/retrieval-stack.ts`) and the same 1,024 dimensions (`src/implementations/s3vectors/hybrid-retrieval.ts`).
- Model B's landing spot is illustrative: it is meaningless, not predictably wrong.

**Reference (not spoken):**
- Idea from the owner's reference picture reference/owner-images/embedding-documents-to-vector-space-nearest.png (a query and its nearest chunks).
- Sources: infra/constructs/s3-vectors-kb-construct.ts:30-31 (model ID, `EMBEDDING_DIMENSION`), :93 (cosine); contracts/runtime-constants.ts:19; src/implementations/s3vectors/hybrid-retrieval.ts:86 (question embedded with `EMBEDDING_DIMENSIONS`); infra/ingestion-stack.ts:101 and infra/retrieval-stack.ts:108 (the KB embedding model ARN passed to answering); components/anim/EmbeddingSameModel.vue.
-->

---
layout: default
clicks: 5
---

<div class="sec">3 · How RAG works</div>

# Related meaning sits close together

<VectorSpace :step="$clicks" />

<!--
This one is real data, 16 chunks plus the payment question.

They're embedded with Amazon Titan Text Embeddings V2, which is the model the system uses.

To draw them on a slide, I squeezed the 1,024 numbers down to 2.

[click] The first thing you'll notice is that chunks on the same topic group together.

Payments.

Refunds.

On-call.

And deployments.

On-call and deployments overlap a bit, which makes sense: they're both about running services.

[click] And the question lands among the payment chunks.

Now, that is important.

The question says "payment types", but the card chunk just says "pay at checkout with Visa".

It never uses the word "payment", and it still lands right there, so it's matching on meaning.

[click] The search doesn't use this picture, though.

It uses a number called cosine similarity.

It's based on the angle between the question's arrow and a chunk's arrow, across all 1,024 numbers.

It measures direction, not length.

If they point the same way, the score is 1, and at a right angle it's 0.

The best match here is PayPal, at 0.57.

[click] Then we keep the top of the ranking.

That's 5 here, and up to 12 in Ask the Docs.

It is a count, not a threshold, so a weak match can still get in.

That is one reason the answer gets checked later.

[click] And look at Klarna.

It looks far away here, but it ranks 5th.

That's because this picture is only a rough flat view.

The ranking always uses all 1,024 numbers.

**Not spoken:**
- PCA is not said out loud and not on a slide (owner, 2026-12-03). If asked how the picture was drawn: principal component analysis, which keeps 24% of the variation here.
- Data: `components/anim/vector-space-data.json`, Titan V2, eu-west-1, generated 2026-12-02; explained variance 0.133 + 0.108 = 24%.
- All 5 scores: PayPal 0.57, Visa/Mastercard/Amex 0.44, Apple Pay and Google Pay 0.38, gift cards 0.23, Klarna 0.18; refund 0.12.
- 12: `DEFAULT_NUMBER_OF_RESULTS` (`src/implementations/s3vectors/hybrid-retrieval.ts`), `numberOfResults` 12 in `deployment/production.json`. Cosine: `distanceMetric: 'cosine'` on the index.
- Optional, if time: "Similarity is weak on exact strings like error codes. That's where keyword search does better, and Ask the Docs combines the 2. I'll show that in the answering section."

**Reference (not spoken):**
- The cosine part of the former slide "How similarity search scores a chunk" (components/anim/SimilarityScore.vue) is folded in here (owner feedback 2026-12-03).
- Answering uses hybrid search, meaning plus keywords (D-235); this slide shows only the meaning half.
- Sources: components/anim/VectorSpace.vue; src/implementations/s3vectors/hybrid-retrieval.ts:31 (`DEFAULT_NUMBER_OF_RESULTS = 12`); infra/constructs/s3-vectors-kb-construct.ts (`distanceMetric: 'cosine'`, 1024).
-->

---
layout: default
clicks: 6
---

<div class="sec">3 · How RAG works</div>

# Context decides meaning

<WordSense :step="$clicks" />

<!--
Here's one more experiment.

It shows why we compare chunks of text rather than single keywords.

[click] If we embed some fruit words, they group together.

[click] Technology words do the same, and they sit away from the fruit.

[click] So where does "apple" go on its own?

It sits almost halfway between the two.

[click] Give it a capital letter, and it leans towards technology.

[click] But put it in a sentence, and the context decides.

Look at the scores on the right.

The apple pie sentence is closer to "fruit", and the iPhone launch is much closer to "iPhone".

[click] And the sentences sit apart from the single words.

Questions are sentences, and chunks are runs of sentences.

So we're comparing like with like.

And that is also why it matters where we cut the chunks.

I'll come back to that when we get to indexing.

**Not spoken:**
- If running long, this whole slide can go fast: 6 clicks in about 30 seconds, saying only the last paragraph.
- Scores: "apple" 0.49 to "fruit", 0.47 to "iPhone"; "Apple" 0.58 to "iPhone", 0.36 to "fruit". Data: `components/anim/word-sense-data.json`.

**Reference (not spoken):**
- Data: components/anim/word-sense-data.json, amazon.titan-embed-text-v2:0, 1,024 dimensions, normalised, eu-west-1, generated 2026-12-02; PCA on all 16 items, explained variance 0.123 + 0.115.
- Scores are cosine similarity in all 1,024 dimensions.
- Sources: components/anim/WordSense.vue (captions).
-->

---
layout: default
clicks: 5
---

<div class="sec">3 · How RAG works</div>

# What happens when you ask a question

<QuestionTimeFlow :step="$clicks" />

<!--
We've seen this flow once already.

But now you know what an embedding is, and why the question needs the same model.

So let's put it all back together for one question.

What payment types do we offer?

[click] First, the question is embedded with the same model as the documents.

[click] Then a similarity search finds the closest chunks in the vector store.

[click] Those chunks go into the prompt, along with our instructions. And the question goes in too, as plain text, not as numbers.

[click] Then the LLM writes the answer from that prompt.

[click] And it comes back with its sources, so you can check it.

That is the theory.

But how do I actually build this for our own docs, on AWS?

**Not spoken:**
- Likely question, "Does it search again if the chunks are weak?": no, 1 search per question; the application runs the steps, not the model (D-142).
- Component: `components/anim/QuestionTimeFlow.vue` (steps 0 to 5).

**Reference (not spoken):**
- Layout after the owner's reference pictures (reference/owner-images/question-time-laptop-llm-loop.png, rag-indexing-and-query-flow.png, query-embeddings-vector-store-llm.png); generic LLM box, no vendor logos (owner feedback 2026-12-03). It replaces the slide "Why we retrieve once per question"; that decision stays in the answering section (D-142).
- Sources: components/anim/QuestionTimeFlow.vue; contracts/runtime-constants.ts:19 (`EMBEDDING_DIMENSIONS = 1024`); src/implementations/s3vectors/hybrid-retrieval.ts:31 (up to 12 chunks).
-->
