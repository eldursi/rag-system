# How good talks show RAG, embeddings and vector search

Read date for every source: 2026-11-25.

Question: how do the best RAG talks explain RAG, embeddings and vector search to newcomers?
This note records what they draw, what they say, and in what order. It looks at slides and figures,
not only text.

This note does not repeat the sources of 5 earlier notes. It cites them only for comparison:

- `docs/research/rag-intro-explainers-2026-11-19.md` (IBM, NVIDIA, Pinecone, LangChain docs, LlamaIndex, MongoDB, Google MLCC)
- `docs/research/rag-internal-docs-talks-2026-11-19.md`
- `docs/research/rag-talks-and-aws-diagram-style-2026-11-18.md`
- `docs/archive/research/aws-rag-talk-structures-2026-11-25.md`
- `docs/archive/research/slide-phrasing-2026-11-25.md`

## How to read this note

- "Seen" means I rendered the slide or figure to PNG and looked at it.
- "Text" means I read the slide text or the page text, but did not see the picture.
- `[VERIFY]` marks a claim I did not see directly.
- Method: 4 PDFs came from Speaker Deck and GitHub. A PDFKit script extracted the text and rendered pages at 960 px.
  Figures from blogs were downloaded and viewed.

## 1. The sources

### 1.1 Pamela Fox: "Vector search and state-of-the-art retrieval for generative AI apps"

- Speaker and org: Pamela Fox, Principal Cloud Advocate (Python), Microsoft.
- Event and date: Microsoft AI Tour, San Francisco, January 2024 `[VERIFY]` (date from a search snippet). The deck is
  "based on presentation by Pablo Castro at MS Ignite in 2023" (Speaker Deck description).
- URL: https://speakerdeck.com/pamelafox/vector-search-and-retrieval-for-generative-ai-app-microsoft-ai-tour-sf
- Evidence: 37-page PDF; text of all pages; pages 8, 12 and 13 seen.
- First RAG picture (page 8, seen): dark background, 1 row left to right. A person icon "User Question", a
  database-with-magnifier icon "Document Search", a network icon "Large Language Model", then a robot icon. A
  speech bubble above the person holds the question. A bubble above the robot holds the answer with a superscript
  citation "1". The retrieved passage text ("PerksPlus.pdf#page=2: Some of the lessons covered ...") sits under
  the arrow into the model. A second arrow takes the question straight to the model.
- Analogy: none.
- Embeddings and similarity: page 11 shows `"dog" → [0.017198, -0.007493, ...]` and a table of models and vector
  lengths (300, 768, 1536, 1024). Page 12 (seen) shows 3 small axes with 2 arrows each: "Similar: θ near 0,
  cos(θ) near 1", "Orthogonal", "Opposite", next to a 3-line `cosine_sim` function. Page 13 (seen) shows the
  search as 2 rows of blue boxes: the general row (Query → Compute embedding vector → Search existing vectors →
  K closest vectors), then the same row with values ("tortoise" → ada-002 → numbers → "snake", "frog").
- Running example: "Do my company perks cover underwater activities?" Page 9 reuses it to show the "vocabulary
  gap": the question "Looking for lessons on underwater activities" "Won't match" "Scuba classes" or
  "Snorkeling group sessions" by keyword.
- Build-up order: limits of LLMs (no internal knowledge, outdated knowledge), prompt engineering vs fine-tuning
  vs retrieval ("Learn new facts (temporarily)" vs "Learn new skills (permanently)"), the benefit, the RAG
  picture, why retrieval quality matters, then vectors, similarity, vector search, vector databases. The "what
  is RAG" part takes 6 slides (pages 4 to 9).
- Demo: live, linked on the slides ("Demo: Compute a vector with ada-002", "Demo: Compare vectors with cosine
  similarity", "Demo: Search vectors with query vector", "Demo: Compare text, vector, hybrid, reranker").
- Borrow: the general row first, then the same row with real values under it (page 13).
- Avoid: pages 15 to 25 turn into a product feature list (Azure AI Search tiers). The teaching stops there.

### 1.2 Pamela Fox: "Building a RAG-powered AI chat app with Python and VS Code"

- Speaker and org: Pamela Fox, Microsoft.
- Event and date: VS Code Day, April 2024 `[VERIFY]` (date from a search snippet).
- URL: https://speakerdeck.com/pamelafox/building-a-rag-powered-ai-chat-app-with-python-and-vs-code
- Evidence: 27-page PDF; text of all pages. Pictures not viewed; the layout of page 10 matches page 8 of 1.1 by
  its text `[VERIFY]`.
- First RAG picture (page 10, text): the same User Question → Search → Large Language Model row. The answer
  cites 3 sources: "Flask 1, FastAPI 2, Django 3". The retrieved blog passage sits on the arrow.
- Analogy: none.
- Embeddings: none in this deck. It goes straight to search quality.
- Running example: "What python frameworks does Pamela use?" The same question appears in the code slide
  (page 6) before RAG, where the bare model cannot know the answer. Later a second example on database rows:
  "Do you sell climbing gear?"
- Build-up order: what an LLM is (a sentiment few-shot example), popular LLMs, calling the API, limits, the 3
  ways to add knowledge, RAG on documents, "The importance of the search step", "Optimal search strategy", what
  RAG searches (documents vs rows), then the PostgreSQL build. "What is RAG" takes 3 slides (pages 9 to 11).
- Page 11, "The importance of the search step": "Garbage in, garbage out: If the search results don't contain
  a good answer, the LLM will be unable to answer or will answer wrongly." "Noisy input: If the LLM receives too
  much information, it may not find the correct answer amidst the noise." An accuracy chart sits beside it.
- Page 12: "Vector search is best for finding semantically related matches. Keyword search is best for exact
  matches (proper nouns, numbers, etc). Hybrid search combines ..."
- Demo: live code in VS Code and links to the sample repos `[VERIFY]` (the recording was not watched).
- Borrow: the question is about the speaker herself. The audience knows a bare model cannot know it.
- Avoid: the model-size table (page 5) dates fast and teaches nothing about RAG.

### 1.3 Ray Tsou: "An Introduction to RAG: Retrieval-Augmented Generation"

- Speaker: Ray Tsou. Date on the title slide: 16 June 2025. Event: not named `[VERIFY]`.
- URL: https://speakerdeck.com/raytsou/an-introduction-to-rag-retrieval-augmented-generation
- Evidence: 15-page PDF; text of all pages; pages 2, 6, 8 and 9 seen.
- First RAG picture (page 2, seen): no diagram. A question, "If a RAG Application were a personal assistant...
  Who would it be?", over 3 boxes: "Alex: Knows a lot and answers confidently, but can be wrong sometimes."
  "Bella: Searches everything and just throws you the links, with no explanation." "Chris: Answers your
  question and provides reference information." The answer is Chris.
- Analogy: the personal assistant, as 3 personas. It contrasts RAG with a bare model (Alex) and with plain
  search (Bella).
- Embeddings (page 6, seen): left box "Vectorization": `king → [0.7, 0.3, -0.3, -0.5, ...]` and `queen → [...]`.
  Right box "Vector search": a 3-axis plot with 4 dots, blue for king and dog, green for queen and puppy, a dashed
  line between each pair. 2 bullets: vectors "represent its meaning"; search "finds similar meanings by
  comparing these vectors, rather than matching exact words."
- Running example: "How do I apply for reimbursement for an overseas business trip?" It appears in chat
  screenshots on the architecture slides. The answer lists "Related Files (ranked by relevance)" with file name,
  type and position (sheet, page).
- Build-up order: personas, a comparison table (prompt engineering vs fine-tuning vs RAG, by cost, effort,
  freshness, fit), vectorization and vector search (1 slide), a 1-sentence definition, then 3 architecture
  slides. Page 8 (seen): the question path in blue, numbered 1 embed, 2 search, 3 generate, with an empty chat
  screenshot at the start and the answered chat at the end. Page 9 (seen): the indexing path in green, numbered
  1 to 5 from a cron job (storage, optional OCR, embedding model, search service, optional database). The
  "what is RAG" part takes about 6 slides (pages 2 to 10).
- Page 13 names a myth as a slide title: "If I just load a bunch of PDFs into a vector database, a RAG
  Application can answer your questions." Page 11 asks the audience: "what applications could make work or
  life easier?"
- Demo: screenshots only.
- Borrow: the 3-persona opener. It separates RAG from plain search as well as from a bare model.
- Avoid: the architecture slides use vendor icons and small screenshots. The chat text is too small to read
  at 960 px.

### 1.4 Umar Jamil: "Retrieval Augmented Generation (RAG)" (video and slides)

- Speaker: Umar Jamil (YouTube channel and GitHub `hkproj`). Date: 2023 `[VERIFY]`.
- URL: https://github.com/hkproj/retrieval-augmented-generation-notes (slides, CC BY-NC 4.0); video:
  https://www.youtube.com/watch?v=rhZgXNdhWDY
- Evidence: 40-page PDF; text of the first 20 pages; pages 12 and 14 seen. Video not watched.
- First RAG picture (page 12, seen): 1 diagram with both paths. Orange "Documents" and "Web Pages" → "Split into
  chunks" → green "Embeddings" → "Store" → orange "Vector DB". Above it, the purple question "How many
  parameters are there in Grok-0?" → "Query" → green "Embeddings" → "Search" → the same Vector DB. "Top-K" →
  purple "Context", with the real passage under it. Query and Context curve into a "Prompt Template" box, whose
  template text is shown. Then a blue "LLM" → purple "Answer", with the real answer text under it.
- Analogy: none. Page 6 has a title phrase: "You are what you eat" (a model outputs only what it was trained on).
- Embeddings (page 14, seen): "Why do we use vectors to represent words?" 3 arrows from 1 origin: "cherry"
  points up; "digital" and "information" point right, close together. A green arc marks the large angle. The
  caption: "the angle between words with similar meaning is small". The figure comes from Jurafsky and Martin.
  Pages 15 to 19 explain the distributional idea ("teacher" and "professor" occur near "school", "exam") and
  the fill-in-the-blank task ("Rome is the ____ of Italy").
- Running example: the Grok-0 question, about a model released after most LLMs were trained.
- Build-up order: what a language model is, training, "You are what you eat", cons of fine-tuning, prompt
  engineering, pros of fine-tuning, the RAG pipeline (1 slide), then embeddings, Sentence-BERT, vector DB, HNSW.
  "What is RAG" is 1 slide after 9 slides of setup.
- Demo: none in the slides `[VERIFY]` for the video.
- Borrow: every arrow carries the real value: the question text, the passage, the template, the answer.
- Avoid: the deep path (BERT training, mean pooling, HNSW) is for engineers. It loses a newcomer.

### 1.5 LangChain: "RAG From Scratch" (video series and overview diagram)

- Speaker and org: LangChain. Presenter Lance Martin `[VERIFY]` (the README does not name him). 2024 `[VERIFY]`.
- URL: https://github.com/langchain-ai/rag-from-scratch; playlist:
  https://www.youtube.com/playlist?list=PLfaIDFEXuae2LXbO1_PKyVJiQ23ZztA0x
- Evidence: README text and the overview diagram (seen). Videos not watched.
- First picture (README, seen): a hand-drawn (Excalidraw style) map. 1 centre line: Question → 2 dots → 3
  stores (Graph DB, Relational DB, Vectorstore) → Documents → a filter → a brain icon → Answer. 6 coloured,
  dashed panels around it: Query Translation (red), Routing (orange), Query Construction (yellow), Indexing
  (blue), Retrieval (green), Generation (purple). Each panel names techniques (HyDE, RAG-Fusion, RAPTOR,
  ColBERT, CRAG, Self-RAG).
- Analogy: none. The README motivation: models are "trained on a large but fixed corpus of data"; fine-tuning
  is "not well-suited for factual recall".
- Embeddings: 1 glyph only in the Indexing panel: a page → brain → `[0.1, ... ]`.
- Running example, build-up order and the "what is RAG" slide count: in the videos `[VERIFY]`. The README says
  the series starts "with the basics of indexing, retrieval, and generation".
- Demo: notebooks for parts 1 to 18.
- Borrow: 1 colour per stage, with the same colour on the panel border and its dashed link to the centre line.
- Avoid: as a first picture for newcomers it shows about 20 techniques at once. It works as a map for experts.

### 1.6 Simon Willison: "Embeddings: What they are and why they matter"

- Speaker: Simon Willison. Event: PyBay 2023. Annotated write-up posted 23 October 2023.
- URL: https://simonwillison.net/2023/Oct/23/embeddings/
- Evidence: page text; slides 2 and 3 seen.
- First embedding picture (slide 2, seen): a screenshot of 1 of his own blog entries on the left, a white
  arrow, and a column of long float numbers on the right, labelled "Array of floating point numbers" and
  "Fixed zise: 300, 1000, 1536..." (typo in the original).
- Slide 3 (seen): "A location in many-multi-dimensional space": a 3D scatter of about 400 red dots and 1
  blue dot.
- Analogy: "vibes-based search": find content whose meaning matches, not its words.
- Similarity: cosine scores as numbers (an article to itself 1.0; related articles about 0.88), tables for
  word2vec and CLIP, and a 2D PCA plot of podcast episodes in clusters.
- Running example: his own site. "Related articles" on his TIL blog comes first. RAG comes near the end, with
  the question "What is shot-scraper?" over 19,000 paragraphs of his blog.
- Build-up order: what an embedding is, related content, word2vec, a CLI tool, vibes-based search, code search,
  CLIP (text and images), clustering, 2D views, classification, then RAG. RAG is 1 section of 13.
- Demo: live (word2vec explorer, CLIP notebooks, Datasette queries) plus screenshots.
- Borrow: slide 2 shows a real page next to its real numbers. The audience sees what "turn text into
  numbers" means.
- Avoid: slide 3 shows random points. A newcomer sees no meaning in the positions.

### 1.7 Jay Alammar: "The Illustrated Word2vec"

- Author: Jay Alammar. Blog post, 27 March 2019.
- URL: https://jalammar.github.io/illustrated-word2vec/
- Evidence: page text; the `king-analogy-viz.png` figure seen.
- First picture: a Big Five personality test result. 1 trait (introversion, 38 of 100) becomes a point on 1
  line, then 2 traits become a point on 2 axes and an arrow from the origin. With 5 traits the arrows cannot be
  drawn, "but the similarity calculation still works".
- Analogy: the personality test. A person is a list of scores; similar people have similar lists.
- Embeddings and similarity: a vector is drawn as 1 row of 50 coloured cells: "red if they're close to 2",
  "blue if they're close to -2", white near 0. The seen figure stacks 5 rows (king, man, woman, king-man+woman,
  queen) under the title "king − man + woman ~= queen". Matching colour columns show what the rows share,
  without any numbers. Cosine similarity: "Vectors pointing at the same direction ... have a higher cosine
  similarity score."
- Running example: king, man, woman, queen. The post says the result is not exactly "queen", but queen is the
  closest of 400,000 words.
- Build-up order: 1 number, 2 numbers, 5 numbers, then words as 50 numbers, then colour strips, then analogies,
  then how word2vec is trained.
- Demo: none (static figures; code results from Gensim).
- Borrow: the colour strip. It shows many numbers at a glance and invites visual comparison.
- Avoid: the training part (skip-gram, negative sampling) is far deeper than a RAG talk needs.

### 1.8 3Blue1Brown: "But what is a GPT? Visual intro to transformers" (Deep Learning, chapter 5)

- Author: Grant Sanderson, 3Blue1Brown. Video April 2024 `[VERIFY]`; text lesson on the website.
- URL: https://www.3blue1brown.com/lessons/gpt (video: https://www.youtube.com/watch?v=wjZofJX0v4M)
- Evidence: lesson text only. Animation frames not seen `[VERIFY]` for every visual claim below.
- Picture: "a 3D slice through the very high-dimensional space" (12,288 dimensions for GPT-3). Words are arrows
  from the origin. A difference (woman minus man) is a vector "connecting the tip of one to the tip of the other."
- Analogy: none named; nearest words to "tower" "generally have the same vibe".
- Similarity: the dot product "can be thought of as measuring how well they align": positive, zero, negative.
- Examples: king and queen, with the honest note that queen is "a little farther off than the difference would
  suggest"; Italy minus Germany plus Hitler is near Mussolini; a "cats minus cat" direction scores how plural a
  word is.
- Build-up order (lesson headings): embedding, embedding matrix, direction, dot product, beyond words. No RAG.
- Demo: animation, not live.
- Borrow: directions carry meaning. A "plural" direction is easy to grasp.
- Avoid: the political example (Hitler, Mussolini) is a poor fit for a company talk.

### 1.9 Kevin Henner: "An intuitive introduction to text embeddings" (Stack Overflow blog)

- Author: Kevin Henner, machine learning engineer at Contenda. Published 9 November 2023.
- URL: https://stackoverflow.blog/2023/11/09/an-intuitive-introduction-to-text-embeddings/
- Evidence: page text. Figures not seen `[VERIFY]`.
- First picture: a "single-story library". Books stand on a floor plan with 2 axes: how often each book says
  "dog" and how often it says "cat". Close books are similar. More words need "a series of new libraries down
  the street", which shows why word counts do not scale.
- Analogy: the library floor plan, then attention as "semantic plumbing in the floor between each level of
  the library".
- Similarity: Euclidean distance, then cosine distance as a projection onto a unit circle. 1 figure plots the
  1536 numbers of the article's own first paragraph as vertical bands (per the text).
- Running example: books about dogs and cats; king minus man plus woman.
- Build-up order: why intuition matters, what an embedding is, distance, latent topics (LSA, LDA), neural
  methods, sequence models, multimodal. No RAG; the nearest use case is "Search".
- Demo: none.
- Borrow: 2 named axes ("dog" count, "cat" count) make a 2D map that a newcomer can read.
- Avoid: the history tour (LSA, LDA, RNN, LSTM) before the payoff.

### 1.10 Benjamin Soltoff: "Retrieval Augmented Generation (RAG)" (Cornell INFO 4940/5940)

- Speaker and org: Dr. Benjamin Soltoff, Cornell University. Lecture of 6 November 2025.
- URL: https://info4940.infosci.cornell.edu/slides/20-rag.html
- Evidence: slide text from the HTML deck. Diagrams not seen `[VERIFY]`.
- First RAG picture: 4 slides titled "Retrieval-Augmented Generation (RAG)" (slides 9 to 12), after 1 titled
  "Augmented Generation". Their images were not in the text `[VERIFY]`.
- Analogy: none. Embeddings start with emoji arithmetic: "🤴 - 🧔‍♂️ + 💁‍♀️ = ❓", answer 👸.
- Similarity: real `text-embedding-3-small` outputs for "dplyr::left_join", "LEFT JOIN" and "suitcase"; similar
  items have "small cosine distance, or Euclidean distance."
- Running example: a coding assistant over a book ("R for Data Science" or "The Polars Cookbook").
- Build-up order: augmented generation (tools), RAG (4 slides), "How do we find relevant documents?", embeddings,
  "Two ways that users encounter RAG", code, an exercise.
- Demo: a hands-on class exercise (`16_rag`).
- Borrow: 2 near-synonyms from the audience's own field ("dplyr::left_join" and "LEFT JOIN") next to an
  unrelated word ("suitcase").
- Avoid: emoji arithmetic needs the audience to decode the emoji first.

### 1.11 Martin Keen, IBM Technology: "What is a Vector Database? Powering Semantic Search & AI Applications"

- Speaker and org: Martin Keen, IBM Technology (YouTube). Published 24 March 2025 (secondary source).
- URL: https://mediacenter.ibm.com/media/What+is+a+Vector+Database+Powering+Semantic+Search++AI+Applications/1_95ihhhnm
- Evidence: IBM's 1-paragraph description and a third-party summary
  (https://www.hendryadrian.com/?p=54699). Video not watched. Treat every point as `[VERIFY]`.
- Picture: a lightboard talk `[VERIFY]`. It opens with a digital image (a mountain) stored in a relational
  database: the file and some tags, but not its meaning. That is the "semantic gap".
- Embeddings: an array of numbers per item, with "similar items close together in vector space". Some
  dimensions are read as features of the mountain image `[VERIFY]`.
- Order: the gap, embeddings, embedding models (CLIP, GloVe), similarity search, indexing (HNSW, IVF), RAG last.
- Demo: none.
- Borrow: start from what an ordinary database cannot do with the same item.
- Avoid: unknown; not seen.

## 2. Summary table

| # | Source | First RAG picture | Analogy | Embedding picture | Running example | Demo |
|---|---|---|---|---|---|---|
| 1.1 | Fox, AI Tour 2024 | 1 row: user, search, LLM, bot; passage on the arrow | none | angle panels; general row then real values | company perks, underwater activities | live |
| 1.2 | Fox, VS Code Day 2024 | same row, 3 citations | none | none | "What python frameworks does Pamela use?" | live `[VERIFY]` |
| 1.3 | Tsou 2025 | 3 personas, no diagram | personal assistant | numbers + 3D plot, pairs with dashed lines | overseas trip reimbursement | screenshots |
| 1.4 | Jamil 2023 | 1 diagram, both paths, real values on arrows | none | 3 arrows, angle | Grok-0 parameters | none `[VERIFY]` |
| 1.5 | LangChain 2024 | technique map, 6 coloured panels | none | 1 glyph `[0.1, ...]` | `[VERIFY]` | notebooks |
| 1.6 | Willison 2023 | RAG late; no diagram seen | "vibes" | page → numbers; 3D cloud; scores | his own blog | live |
| 1.7 | Alammar 2019 | no RAG | personality test | colour strips; 2D arrows | king, queen | none |
| 1.8 | 3Blue1Brown 2024 | no RAG | "same vibe" | 3D arrows, directions | king, plural direction | animation |
| 1.9 | Henner 2023 | no RAG | library floor plan | 2 named axes | dog, cat books | none |
| 1.10 | Soltoff 2025 | 4 slides `[VERIFY]` | none | emoji arithmetic; real outputs | coding book | exercise |
| 1.11 | Keen 2025 | `[VERIFY]` | semantic gap | `[VERIFY]` | mountain image | none |

## 3. Synthesis

### 3.1 The 5 most effective ways to explain RAG to a newcomer

1. **1 real question flows through the picture, with the real text on each arrow.** The retrieved passage
   appears under the arrow into the model, and the answer carries a citation number. Sources: Fox 1.1 and 1.2,
   Jamil 1.4, Tsou 1.3 (as chat screenshots). Earlier: LangChain docs and MongoDB (rag-intro-explainers, section 3).
2. **Show the literal embedding: 1 text, 1 arrow, 1 list of numbers.** Then move to a picture of space. Sources:
   Willison 1.6 (slide 2), Fox 1.1 (page 11), Tsou 1.3 (page 6), Jamil 1.4. Alammar 1.7 replaces the numbers with
   colours.
3. **Motivate vector search by a keyword miss.** Show 2 phrases with the same meaning and no shared word. Sources:
   Fox 1.1 (page 9, "underwater activities" vs "Scuba classes"), Soltoff 1.10 ("dplyr::left_join" vs "LEFT
   JOIN"). Fox 1.2 (page 12) then says keyword search still wins on exact names and numbers.
4. **Contrast RAG with both neighbours: the bare model and plain search.** Sources: Tsou 1.3 (Alex, Bella,
   Chris). Most others contrast only with the bare model or with fine-tuning: Fox 1.1, Jamil 1.4, LangChain 1.5.
5. **Say early that the answer is only as good as the search.** Sources: Fox 1.2 ("Garbage in, garbage
   out"), Tsou 1.3 (the "load a bunch of PDFs" myth as a slide title), Fox 1.1 (page 9, "Responses only as good
   as retrieved data").

Similarity as an angle is common too (Fox 1.1, Jamil 1.4, 3Blue1Brown 1.8, Alammar 1.7). It suits an
engineering audience more than a general one.

### 3.2 Analogies, ranked by how often they appear

| Rank | Analogy or device | New sources | Earlier notes | Criticism found |
|---|---|---|---|---|
| 1 | Word arithmetic (king − man + woman ≈ queen) | Alammar, 3Blue1Brown, Henner, Soltoff (emoji), Tsou (king/queen pair), Willison (germany + paris − france) = 6 | none counted | Alammar: the result "is not exactly queen". 3Blue1Brown: queen is "a little farther off". It teaches words, not passages. |
| 2 | No analogy; a concrete question instead | Fox (2 decks), Jamil, LangChain, Soltoff = 5 | Pinecone, LangChain docs, LlamaIndex, IBM Think | none |
| 3 | Points on a map or "location in space" | Willison, Tsou, 3Blue1Brown, Henner (floor plan) = 4 | Google MLCC (food on axes) | Willison's random cloud shows no meaning; a real space has 1000+ dimensions. |
| 4 | "Vibes" | Willison, 3Blue1Brown = 2 | none | informal; fine for a talk, vague in a doc |
| 5 | Personal assistant (3 personas) | Tsou = 1 | none | none found |
| 5 | Library / librarian | Henner (floor plan for embeddings) = 1; a DEV post uses a librarian for RAG (not a talk, not counted) | NVIDIA (court clerk to a law library) | none found |
| 5 | Personality test as a vector | Alammar = 1 | none | none found |
| 5 | Semantic gap | Keen = 1 `[VERIFY]` | none | none found |
| - | Open-book exam | 0 in the new sources | IBM Research, MongoDB | earlier note: no criticism recorded |

Fact: none of the 11 new sources uses the open-book exam. The 2 earlier sources that use it are written
explainers, not slide talks.

### 3.3 Comparison with our deck

Our deck: `presentation/slidev/slides.md`, slides "What RAG is" (`RagCompare.vue`), "How RAG works"
(`RagPhases.vue`), "Embeddings put similar passages close together" (`EmbeddingMap.vue`), "A real question,
step by step" (`WorkedExample.vue`), "Why we retrieve instead of fine-tuning", "Every answer links to its pages",
"Consideration 2". Read on 2026-11-25 while another agent edits it; it can change.

| Idea | Sources using it | Our deck |
|---|---|---|
| Bare model answers wrong; RAG answers with a source | Tsou, Fox 1.2 (code slide before RAG) | has: `RagCompare` ("The DevOps team owns it." vs "The SRE team owns it. [1]") |
| Third contrast: plain search returns only links | Tsou | no |
| 1 real question through the whole flow | Fox, Jamil, Tsou | has: `WorkedExample` ("What is the incident response process and who owns it?") |
| Real passage text shown on the way to the model | Fox 1.1, Jamil | has: `WorkedExample` column 2 |
| The prompt the model gets, shown | Jamil (prompt template box) | has: `WorkedExample` column 3 |
| Index path and question path drawn apart, 1 colour each | Tsou (green, blue), Jamil, LangChain | has: `RagPhases` (green index row, blue ask row) |
| Order: question path first, then index path | Tsou | no: `RagPhases` shows the index row first |
| Text → arrow → list of numbers | Willison, Fox, Tsou, Jamil | partly: `RagPhases` shows `[0.12, -0.40, …]` as a glyph; `EmbeddingMap` labels the arrow "embed" |
| Points on a 2D map, question as a point, nearest highlighted | Tsou, Willison, Henner, 3Blue1Brown | has: `EmbeddingMap` |
| Similarity as an angle or cosine | Fox, Jamil, 3Blue1Brown, Alammar | partly: speaker notes only ("Distance: cosine") |
| Vector as colour strip | Alammar | no |
| Keyword miss on synonyms, as an on-screen pair | Fox 1.1, Soltoff | partly: the narration says "search by meaning, not by the same words"; no pair on screen |
| Keyword wins on exact names and numbers; hybrid | Fox 1.1, Fox 1.2 | partly: narration on the embedding slide and "Consideration 2" (we chose semantic only) |
| Word arithmetic (king − man + woman) | 6 sources | no |
| Fine-tuning vs retrieval | Fox, Tsou, Jamil, LangChain | has: "Why we retrieve instead of fine-tuning" |
| "Only as good as the search" / the PDF myth | Fox 1.2, Tsou | partly: the considerations cover it; no slide states it `[VERIFY]` |
| Real chat screenshot | Tsou (inside the architecture slide) | partly: `ui-answer.png` on "Every answer links to its pages", a stub API, not on the architecture slide |
| Analogy | Tsou (assistant), Alammar, Henner | no, by owner decision ("No analogy (owner, 2026-11-19)", `RagCompare.vue` comment) |
| Live demo | Fox, Willison | no: recorded question; the notes say dev is empty |

### 3.4 Borrowable ideas (facts about the sources; the owner decides)

1. **A third panel for plain search.** Tsou's page 2 shows 3 helpers: a confident guesser, a link thrower, and
   1 who answers with references. `RagCompare` has the first and the third.
2. **A synonym pair on screen.** Fox page 9 puts the question "Looking for lessons on underwater activities"
   next to "Won't match: Scuba classes". Soltoff puts "dplyr::left_join" next to "LEFT JOIN" and "suitcase".
   Both pairs come from the audience's own domain.
3. **A real chunk next to its real numbers.** Willison's slide 2 puts his own blog page beside its float array
   and states the fixed size. Our chunk would show beside a list ending in "1024 numbers".
4. **A general row, then the same row with values.** Fox page 13 draws "Query → Compute embedding vector →
   Search → K closest" and repeats it with "tortoise" → numbers → "snake", "frog".
5. **The vector as a colour strip.** Alammar draws each vector as 1 row of cells, red for high and blue for low.
   Stacked rows let the eye compare without numbers.
6. **Similarity as 3 small angle panels.** Fox page 12 draws similar, orthogonal and opposite as 3 tiny axes with
   "cos(θ) near 1 / 0 / -1". Jamil page 14 shows "cherry" far in angle from "digital" and "information".
7. **Name the failure up front.** Fox 1.2 page 11 says "Garbage in, garbage out" for the search step. Tsou
   page 13 uses the myth "If I just load a bunch of PDFs into a vector database, a RAG Application can answer
   your questions" as a slide title.
8. **Keyword vs vector in 3 lines.** Fox 1.2 page 12: vector search for meaning, keyword search for "exact
   matches (proper nouns, numbers, etc)", hybrid for both. Our "Consideration 2" makes the same point as a
   choice between stores.

## 4. Gaps

- Videos (Jamil, LangChain, 3Blue1Brown, Keen) were not watched. Their visual claims are `[VERIFY]`.
- Searches found no NDC, GOTO, QCon or Devoxx newcomer RAG deck with a downloadable PDF.
- The AI Engineer Summit and re:Invent decks were not searched in this pass; re:Invent decks are in
  `../archive/research/aws-rag-talk-structures-2026-11-25.md`.
- Downloaded files live in `/private/tmp/claude-501/rag-decks/` (not kept in the repo).
