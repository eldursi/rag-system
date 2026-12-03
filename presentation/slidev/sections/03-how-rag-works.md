---
layout: default
clicks: 4
---

<div class="sec">3 · How RAG works</div>

# What exactly is retrieval-augmented generation?

<RagDefinition :step="$clicks" />

<!--
Before the mechanics, the name, because each of its 3 words is a step.

[click] Retrieval: for each question, find the chunks that match it, in a knowledge source that sits outside the model. For us, that's our documentation.

[click] Augmented: add those chunks to the prompt, together with the question. The prompt is augmented with evidence the model didn't have.

[click] Generation: the model writes the answer, from the chunks it was given.

[click] So, in plain words: RAG lets a language model answer from your own documents. It first finds the chunks that match the question, then writes its answer from them. The name comes from a 2020 research paper by Lewis and colleagues. What it gives us is the 3 things on the bottom line: the model can use knowledge it was never trained on, we keep that knowledge current without retraining the model, and the answer can name its sources.

How does it actually do that? That's the next slide.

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
Now the mechanics, still with no AWS in it. There are 4 stages. Indexing, on the top row, happens ahead of time. The other 3, on the bottom row, happen for every question, and they're the 3 words from the last slide.

[click] Indexing. We take the documents and split them into chunks, short pieces of text, because a whole page covers too many things to match 1 question well. Then an embedding model reads each chunk. An embedding model is a model trained for 1 job: it turns text into a vector, a long list of numbers, around a thousand of them, that captures what the text means. Text with similar meaning gets similar numbers. The vectors go into a vector store, with the chunk text and a link back to its page.

[click] Now someone asks a question. The question goes through the embedding model too, and this is the important part: it has to be the same embedding model. You can see it sits right under the one we used for the documents. Vectors from different models can't be compared, so the question and the chunks must land in the same space.

[click] Retrieval. The question vector goes to the vector store, and a similarity search finds the chunk vectors closest to it. The small picture above the store shows the idea: the question is the blue point, and its nearest chunks are highlighted. The top K most similar chunks come back. The next slides show what an embedding is and what "closest" means.

[click] Augmented. The chunks go into the prompt as text, together with the question, and with our instructions. That's the augmentation: the prompt now holds evidence the model never had. The model never sees the vectors; they're only used to find the chunks.

[click] Generation. The LLM reads that prompt and writes the response. It isn't retrained on our documents: everything it knows about us arrives in that prompt, for this 1 question. In Ask the Docs the response cites the chunks it used.

[click] So that's the whole flow. Indexing fills the vector store ahead of time, and every question reads from it: retrieval, augmentation, generation.

**If useful:**
- A citation helps the reader check the source. It doesn't guarantee a correct or complete answer.
- In Ask the Docs, a Bedrock Knowledge Base does the chunking and embedding, with Titan Text Embeddings V2 at 1,024 dimensions. The answering side queries the index directly; I explain why in the answering section.
- Ask the Docs adds 2 things to basic RAG: a check that every citation points to a chunk we actually retrieved, and a refusal when the evidence is missing. Both come back in the answering section.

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
Both rows of the last slide go through an embedding model, so it's worth a minute on what it does. An embedding model is a model trained for 1 job: text goes in, and a vector comes out, a fixed-length list of numbers. Ours returns 1,024 numbers for any text, a 5-word question or a 500-token chunk.

[click] Here is a simplified example, with 4 numbers instead of 1,024. Each column scores 1 feature of the word: is it an animal, is it cat-like, is it young, is it female. Each row is a word, and its 4 numbers are its vector. Kitten and cat share most of their numbers; they differ only on "young".

[click] Now treat each row as a vector, an arrow from the origin, and plot where it ends. That gives us a vector space, here drawn with only 2 dimensions so it fits on a slide. Words with similar numbers land close together: the animals on 1 side, the people on the other, and kitten next to cat.

[click] The directions mean something too. Going from man to woman changes 1 number, "female", and so does going from boy to girl. So the 2 arrows are parallel. The same holds for cat to kitten and dog to puppy, along "young". That is why "close in this space" works as "close in meaning".

A caution: the table is a simplified example. A real model learns its 1,024 dimensions during training, and no single dimension has a name like "young" or "female". Meaning is spread across many numbers at once. What carries over is the idea: similar meaning gives similar numbers, so the vectors land close together.

**If useful:**
- Ask the Docs uses Amazon Titan Text Embeddings V2, with 1,024 dimensions. V2 also offers 256 and 512 [VERIFY: AWS Titan Text Embeddings V2 documentation; not recorded in the repo].
- The search compares vectors with cosine similarity, the angle between 2 vectors. 2 slides on, I show the real scores.
- The numbers in the top strip are illustrative; the count of 1,024 is real.

**Reference (not spoken):**
- Layout after the owner's reference picture (reference/owner-images/embedding-table-features-to-2d.png). The table values and the 2D positions are invented for the example. The plot is drawn as a vector space with axes from an origin (owner feedback 2026-12-03); the axes are unnamed on purpose.
- Sources: infra/constructs/s3-vectors-kb-construct.ts:29 (`amazon.titan-embed-text-v2:0`), :89 (`distanceMetric: 'cosine'`); contracts/runtime-constants.ts:24 (`EMBEDDING_DIMENSIONS = 1024`); components/anim/EmbeddingTable.vue.
-->

---
layout: default
clicks: 2
---

<div class="sec">3 · How RAG works</div>

# The question needs the same embedding model

<EmbeddingSameModel :step="$clicks" />

<!--
On the flow slide I said the question needs to use the same embedding model as the documents. Here is why.

Each model has its own vector space. Model A learned its own 1,024 directions in training, and it places every chunk in that space: payments together, deployments and on-call together.

[click] The question goes through model A as well, so it lands in the same space, right next to the payment chunks. Its nearest neighbours are the chunks we want.

[click] Now embed the same question with a different model, model B. Model B learned different directions, so its numbers mean something else. Put its vector into model A's space and it lands among chunks it has nothing to do with: here rollbacks and on-call. The vectors can't be compared, even when the 2 models return the same number of dimensions.

So the question needs the same embedding model as the chunks, and that model is fixed for the whole index. The Knowledge Base embeds the chunks with Titan Text Embeddings V2, and the answering path embeds each question with the same model and the same 1,024 dimensions. Changing the model means embedding every chunk again into a new index.

**If useful:**
- The placement of model B's question is illustrative: with 2 different models, where it lands is meaningless, not predictably wrong.
- A different dimension count, for example 512 instead of 1,024, doesn't even fit the index: the vector index has a fixed dimension.

**Reference (not spoken):**
- Idea from the owner's reference picture reference/owner-images/embedding-documents-to-vector-space-nearest.png (a query and its nearest chunks).
- Sources: infra/constructs/s3-vectors-kb-construct.ts:29-30 (model ID, `EMBEDDING_DIMENSION`), :89 (cosine); contracts/runtime-constants.ts:24; src/implementations/s3vectors/hybrid-retrieval.ts:84 (question embedded with `EMBEDDING_DIMENSIONS`); infra/ingestion-stack.ts:101 and infra/retrieval-stack.ts:108 (the KB embedding model ARN passed to answering); components/anim/EmbeddingSameModel.vue.
-->

---
layout: default
clicks: 5
---

<div class="sec">3 · How RAG works</div>

# Related meaning sits close together

<VectorSpace :step="$clicks" />

<!--
This is what "nearest" means, on real data. I embedded 16 short chunks and the payment question with Titan V2, the model the system uses. Each vector has 1,024 numbers. To draw them, I flattened them to 2 dimensions, keeping as much of the spread as possible.

[click] Chunks on the same topic land together: payments, refunds, on-call and deployments. On-call and deployments overlap, which makes sense, because both are about running our services.

[click] The question goes through the same model and lands among the payment chunks. The question says "payment types"; the chunks say "PayPal", "Visa" and "gift cards". No shared keyword connects them, only meaning.

[click] The search does not use this picture. It needs a number for "close", and that number is cosine similarity. Read each vector as an arrow from the origin; the score is the cosine of the angle between the question's arrow and a chunk's arrow, using all 1,024 numbers. Only the direction counts, not the length, so a long chunk doesn't win just by being long. Pointing the same way gives 1, a right angle gives 0, which means unrelated. Real text sits well inside that range: the best match here, PayPal, scores 0.57.

[click] Then the cut: rank the chunks and keep the highest. Here I keep 5, from PayPal at 0.57 down to Klarna at 0.18; Ask the Docs keeps up to 12 chunks per question. The cut is a count, not a score threshold. The refund chunk just misses at 0.12, and a weak match can still get in when nothing better exists. That's one reason the answer checks come later.

[click] A caution about the picture. Klarna looks far from the question here, yet it ranks 5th. The flat picture keeps only 24% of the variation, so it is fine for intuition and poor for judging distance. The ranking is always computed in the full space.

Similarity in this space is an approximation of meaning. It is weak on exact strings such as error codes and service names, which is where lexical search, plain keyword matching, does better. Ask the Docs combines the 2, and I show how in the answering section.

**If useful:**
- All 5 scores: PayPal 0.57, Visa, Mastercard and Amex 0.44, Apple Pay and Google Pay 0.38, gift cards 0.23, Klarna 0.18. The on-call chunk scores close to 0.
- The formula multiplies the 2 vectors number by number and divides by their lengths. The vectors I generated for these slides are normalised to length 1, so here the score is simply the dot product. PayPal's 0.57 is an angle of about 56 degrees.
- Up to 12 can be fewer: filters or a small corpus can leave fewer candidates.
- S3 Vectors does the search inside the index; we don't compare the question with every vector in our code. Whether it compares every vector or uses an approximate nearest-neighbour index is the service's business [VERIFY current S3 Vectors documentation].
- Cosine is set when the index is created, together with the 1,024 dimensions, and it can't change in place.
- The same effect lets a question that says "communications" find a chunk that says "comms".

**Reference (not spoken):**
- Data: components/anim/vector-space-data.json, amazon.titan-embed-text-v2:0, eu-west-1, generated 2026-12-02; PCA explained variance 0.133 + 0.108 = 24%. Scores: `cos`, all 1,024 dimensions.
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
One more experiment with the same model, because it explains why we compare chunks and not keywords. These are real Titan V2 vectors again, flattened to 2 dimensions the same way.

[click] Fruit words land together: banana, orange, pear, strawberry.

[click] Technology words land together too, well away from the fruit: iPhone, Samsung, Microsoft, laptop.

[click] Now "apple" by itself. It is ambiguous: it scores 0.49 against "fruit" and 0.47 against "iPhone", almost a tie.

[click] With a capital letter, "Apple" leans to technology: 0.58 against "iPhone", 0.36 against "fruit".

[click] Put the word in a sentence and the context settles it. "Baked an apple pie" sits with the fruit; "Apple announced a new iPhone" sits with technology.

[click] Sentences also sit apart from single words. For us that means we should compare chunks with chunks. Questions are sentences, and chunks are short runs of sentences, not keyword lists. It is also why chunk boundaries matter, which comes up in the indexing section.

**If useful:**
- The sentence scores: "baked an apple pie" 0.21 against "fruit" and 0.12 against "iPhone"; "Apple announced a new iPhone" 0.08 against "fruit" and 0.40 against "iPhone".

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
Let me put the pieces back together, for 1 question, before we look at the real system.

You ask a question on your laptop: "What payment types do we offer?"

[click] The question goes through the embedding model, the same one we used for the documents, and becomes a list of 1,024 numbers.

[click] Those numbers go to the vector store. A similarity search finds the chunks whose vectors point the closest way to the question's.

[click] The best chunks come back as text, and they go into the prompt, together with the question and our instructions. That's the augmentation.

[click] The LLM reads that prompt and writes the answer from those chunks. It hasn't been trained on our documents; everything it knows about them is in this prompt.

[click] And the answer goes back to you, with the sources it came from. That's RAG at question time.

So that's the idea. The next question is how to build it for our own documents, on AWS.

**If useful:**
- Likely question: "Does it search again if the chunks are weak?" No. Ask the Docs searches once per question; the application runs these steps, not the model. Why: the steps and cost per question are predictable, every answer goes through 1 answer gate, and we have no evidence yet that 1 search misses. If important questions fail in the evaluation set for that reason, we revisit it with a new ADR (D-142).
- The search in Ask the Docs is hybrid, meaning plus keywords; this recap shows only the meaning half.

**Reference (not spoken):**
- Layout after the owner's reference pictures (reference/owner-images/question-time-laptop-llm-loop.png, rag-indexing-and-query-flow.png, query-embeddings-vector-store-llm.png); generic LLM box, no vendor logos (owner feedback 2026-12-03). It replaces the slide "Why we retrieve once per question"; that decision stays in the answering section (D-142).
- Sources: components/anim/QuestionTimeFlow.vue; contracts/runtime-constants.ts:24 (`EMBEDDING_DIMENSIONS = 1024`); src/implementations/s3vectors/hybrid-retrieval.ts:31 (up to 12 chunks).
-->
