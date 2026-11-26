# How well-known explainers introduce RAG to a newcomer

Checked on 2026-11-19.

Question: how do well-known RAG tutorials, docs and talks explain RAG to a mixed audience? What
analogy do they use, what shape is the diagram, in what order do the ideas come, and what do
newcomers find hard? The answer shapes slides 2 to 7 of the talk (`presentation/slidev/slides.md`).

## How to read this note

- Each source gives its URL and the date on the page. "No date" means the page shows none.
- Text in quotation marks is copied from the page. The fetch tool returns extracts, so quotes are short.
- **(my reading)** marks my own reading, not a sentence on the page.
- The AWS explainers were reviewed on 2026-11-18 in
  `docs/research/rag-talks-and-aws-diagram-style-2026-11-18.md`, section 1. This note adds
  non-AWS sources and does not repeat that work.
- Terms: a **chunk** is a short passage cut from a page. An **embedding** is a list of numbers that
  stands for the meaning of a text. A **vector store** holds embeddings and finds the closest ones.

## 1. The sources

### 1.1 IBM Research blog: "What is retrieval-augmented generation?"
- URL: https://research.ibm.com/blog/retrieval-augmented-generation-RAG (Kim Martineau, 2023-08-22).
- Analogy: the exam. "It's the difference between an open-book and a closed-book exam" (Luis Lastras,
  quoted). A second image: "Think of the model as an overeager junior employee that blurts out an
  answer before checking the facts".
- Diagram: 1 image, not readable through the fetch tool.
- Order: the problem (inconsistent answers), the fix (ground the model in sources), 2 benefits
  (current facts, sources the user can check), then retrieval phase and generation phase, then an
  HR chatbot example, then a wrong answer without RAG.
- Newcomer difficulty it addresses: why a model answers wrongly with confidence. It shows a wrong
  answer before the fix.

### 1.2 NVIDIA blog: "What Is Retrieval-Augmented Generation, aka RAG?"
- URL: https://blogs.nvidia.com/blog/what-is-retrieval-augmented-generation/ (Rick Merritt,
  first published 2023-11-15, updated 2025-01-31).
- Analogy: the court. A judge knows the law in general, but for a special case "sends a court clerk
  to a law library". "The court clerk of AI is a process called retrieval-augmented generation".
  Citations are "like footnotes in a research paper".
- Diagram: several figures; the text describes the flow in prose: query to embedding, match against
  an index, retrieve, pass the text to the model.
- Order: analogy first, then the name, a plain definition, the benefits, use cases, history, and
  only then how it works.
- Newcomer difficulty it addresses: what "retrieval" adds. The clerk image makes the 2 roles clear:
  1 part finds, 1 part writes.

### 1.3 Pinecone Learn: "Retrieval-Augmented Generation (RAG)"
- URL: https://www.pinecone.io/learn/retrieval-augmented-generation/ (Jenna Pederson, 2025-06-12).
- Analogy: none. Plain technical text.
- Diagram: a left-to-right pipeline: user query, chunking and embedding, vector search, reranking,
  model output. A second diagram for agentic RAG.
- Order: why models fall short (knowledge cut-off, no private data, no citations, hallucination),
  then 4 components (ingestion, retrieval, augmentation, generation), then benefits.
- RAG compared with the alternatives: it is cheaper than "retraining, fine-tuning, or stuffing the
  context window".
- Newcomer difficulty it addresses: chunks and vectors. Vectors are "numerical representations of
  meaning"; search finds similar meaning, not matching keywords. It adds that keywords such as
  product or team names need hybrid search.

### 1.4 LangChain docs: "Build a RAG agent"
- URL: https://docs.langchain.com/oss/python/langchain/rag (no date).
- Analogy: none. 1 running example question about its own documentation.
- Diagram: 2 pictures with 2 names, "index_diagram" and "retrieval_diagram": the offline part and
  the per-question part are drawn apart.
- Order: the motivation ("A language model on its own does not have access to your documentation"),
  then indexing (load, split, embed, store), then retrieval and generation.
- Newcomer difficulty it addresses: what happens ahead of time versus at question time.

### 1.5 LlamaIndex docs: "Introduction to RAG"
- URL: https://developers.llamaindex.ai/python/framework/understanding/rag/ (no date).
- Analogy: none. "RAG solves this problem by adding your data to the data LLMs already have access to."
- Diagram: 1 "basic_rag" picture (not readable through the fetch tool).
- Order: 5 stages: loading, indexing, storing, querying, evaluation. Evaluation is a stage of its
  own, not an extra.
- Newcomer difficulty it addresses: the vocabulary. It gives key terms per stage.

### 1.6 IBM Think: "What is RAG?"
- URL: https://www.ibm.com/think/topics/retrieval-augmented-generation (Ivan Belcic, 2024-10-21,
  updated 2026-10-02).
- Analogy: none.
- Diagram: a linear flow of 5 steps, drawn as connected nodes (alt text).
- Order: definition and the limit of static training data, benefits, use cases, how it works,
  components, then RAG compared with fine-tuning.
- RAG compared with fine-tuning: RAG queries an outside source; fine-tuning trains the model on
  domain data; the 2 can be combined.
- Newcomer difficulty it addresses: chunk size. "Chunk size is an important hyperparameter":
  too large is too general, too small loses meaning. Embeddings place "similar content close
  together in vector space". It also says RAG reduces hallucination but does not remove it.

### 1.7 MongoDB blog: "RAG: The Open-Book Test for Gen AI"
- URL: https://mongodb.com/blog/post/retrieval-augmented-generation-rag-open-book-test-gen-ai
  (Steve Jurczak, 2023-10-26, updated 2025-04-21).
- Analogy: the open-book test: RAG turns question answering into an "open-book quiz".
- Diagram: none.
- Order: context, definition, 1 worked example (a stock price the model cannot know), then RAG
  compared with fine-tuning.
- RAG compared with fine-tuning: fine-tuning gives the model "entirely new memories"; it is costly
  and a poor fit for data that changes.
- Newcomer difficulty: it does not explain embeddings at all **(my reading)**. This is the gap a
  map picture fills.

### 1.8 Google Machine Learning Crash Course: "Embeddings: embedding space"
- URL: https://developers.google.com/machine-learning/crash-course/embeddings/embedding-space (no date).
- Not a RAG explainer, but the clearest picture of an embedding found.
- Analogy: food on axes. 1 axis ("sandwichness"), then 2 ("dessertness"), then 3 ("liquidness").
  Each food is a point; shawarma sits near hot dog, apple strudel is far from borscht.
- Key sentence: "the distance between any two items can be calculated mathematically" and reads as
  similarity.
- Caveat it gives: real embeddings have far more dimensions (it names 256 to 1024), so the axes are
  not as easy to name as "dessertness". Our index uses 1024 (D-106).

### 1.9 Two papers the experts may know
- The origin of the name: Lewis et al., "Retrieval-Augmented Generation for Knowledge-Intensive NLP
  Tasks", https://arxiv.org/abs/2005.11401 (2020-05-22). It contrasts "parametric memory" (the
  model's weights) with "non-parametric memory" (an index it reads), and names "providing
  provenance" and "updating their world knowledge" as open problems.
- Why not paste every page into 1 long prompt: Liu et al., "Lost in the Middle: How Language Models
  Use Long Contexts", https://arxiv.org/abs/2307.03172 (2023-07-06): "performance can degrade
  significantly when changing the position of relevant information"; models do worst when the
  answer sits in the middle of a long input.

### 1.10 A talk I could not read in full
- IBM Technology video "What is Retrieval-Augmented Generation (RAG)?", Marina Danilevsky:
  https://www.ibm.com/think/videos/rag (no date). The page gives no transcript, only the 2 benefits:
  current facts and knowing where the answer came from. I recall the video uses a question about
  which planet has the most moons, with an answer that went out of date; I could not confirm this
  from a transcript, so the deck does not use it.
- Stanford CS25 "Retrieval Augmented Language Models" (Douwe Kiela, a RAG paper author): found only
  on third-party listings, no official slides. Not used.

## 2. Summary table

| Source | Analogy | Diagram shape | Order | Hard part it addresses |
|---|---|---|---|---|
| IBM Research (2023-08-22) | Open-book exam; overeager junior | Not readable | Problem, fix, retrieve and generate | Confident wrong answers |
| NVIDIA (2025-01-31) | Judge and court clerk; footnotes | Prose flow | Analogy, definition, benefits, steps | Who finds and who writes |
| Pinecone (2025-06-12) | None | 1 left-to-right pipeline | Gaps, 4 components | Vectors = meaning, not keywords |
| LangChain (no date) | None; 1 running question | 2 pictures: index, then ask | Motivation, index, ask | Ahead of time vs per question |
| LlamaIndex (no date) | None | 1 picture | 5 stages incl. evaluation | Vocabulary per stage |
| IBM Think (2026-10-02) | None | Linear 5 steps | Definition, benefits, steps, vs fine-tuning | Chunk size |
| MongoDB (2025-04-21) | Open-book test | None | Example, then vs fine-tuning | Does not explain embeddings |
| Google MLCC (no date) | Food on axes | 1D, 2D, 3D scatter | Build up 1 axis at a time | What "close" means |

## 3. What the deck takes from them

1. **1 analogy, used once: the open-book exam** (IBM Research, MongoDB, and the "closed-book
   versus open-book" contrast in many tutorials). Why this one: every engineer has sat an exam,
   and it maps to 2 pictures side by side. The court clerk (NVIDIA) needs a legal picture first.
2. **Show the wrong answer before the fix** (IBM Research, AWS JumpStart blog in the 2026-11-18
   note). Slide 2 shows the model alone, then with retrieved pages.
3. **2 phases drawn apart: index ahead of time, then ask** (LangChain's 2 diagrams, AWS Bedrock
   User Guide "pre-processing" and "runtime"). Newcomers mix the 2 up; 2 rows on 1 slide fix that.
4. **Embeddings as points on a map, close = similar meaning** (Google MLCC). The slide uses 2
   named axes as a teaching device and says the real index has 1024 numbers, not 2.
5. **1 real question followed end to end** (LangChain's running question, MongoDB's example).
   The deck uses the live question of 2026-11-18, "What is the incident response process and who
   owns it?" (`docs/archive/verification-2026-11-18.md`, check 2.2), on the seed page
   `sample-corpus/runbooks/incident-response.md`.
6. **1 line for the experts on the alternatives**: fine-tuning (Pinecone, IBM Think, MongoDB:
   costly, slow to update, no source to cite) and a long prompt (Pinecone "stuffing the context
   window", Liu et al. "Lost in the Middle").
7. **Citations as footnotes** (NVIDIA) fits our citation slide.

## 4. What newcomers find confusing, and the slide answer

| Confusion | Seen in | Slide answer |
|---|---|---|
| "Does the model learn our pages?" | Lewis et al. (parametric vs non-parametric) | Slide 2: the model reads pages at question time; nothing is trained |
| What happens ahead of time vs per question | LangChain, Bedrock UG | Slide 3: 2 rows, index and ask |
| What a chunk is and why we cut pages | IBM Think (chunk size) | Slide 4: a page cut into passages of about 512 tokens |
| What an embedding or vector is | Google MLCC, Pinecone | Slide 4: points on a map; close = similar meaning |
| Why search by meaning misses exact codes | Pinecone (hybrid) | Note on slide 4; consideration 2 later |
| Why not just fine-tune, or paste it all in | Pinecone, IBM Think, Liu et al. | Slide 6: 3 rows |
