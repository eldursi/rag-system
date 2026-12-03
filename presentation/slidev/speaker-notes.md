# Speaker notes

Generated from the slide comments in `slides.md` and `sections/`. Do not edit here; edit the slide, then run `python3 scripts/speaker-notes.py`.

## 1. Ask the Docs


Hi everyone.

This is Ask the Docs.

It answers questions from our GitLab and Confluence documentation, and it shows you the pages each answer came from.

I'll take you through it in the order I worked through it myself.

The problem.

The idea I landed on.

And then the architecture on AWS, one phase at a time.

And what comes next.

I've left time at the end for your challenges.

**Not spoken:**
- Presenter view: `p`. Light theme on stage: `d`. Go to a slide: `g`, then the number.
- Before the talk: raise the dev `dailyCap` (40 a day) for the room and the demos, and restore it after (demo run sheet on slide 28).

**Reference (not spoken):**
- The payment question is the running example from slide 2 to the last slide.

## 2. The docs exist; finding them is the problem

*1 · Problem*

*(pause)*

Alright.

I've raised this before, in the AI Coding Guild and in a few one-to-ones.

Our documentation is there.

But it is really hard to find things in it.

Let's say you want to know what payment types we offer on the website.

Anyone in the company could ask that, and I'll use it as the example all the way through.

*(ask the room)*

So how would you go about finding that today?

[click] Every service has its own docs, and they're spread across GitLab and Confluence.

The names here are made up.

Backstage, in the middle, shows the GitLab docs.

[click] So where do you start?

First you have to guess which repository it's in.

Backstage lists them, which helps.

But you still have to pick one, and there are about 960 projects.

[click] Then in Confluence, which of about 127 spaces do you look in?

And which search words do you type?

[click] And in the end, the answer sits in 3 different places.

Card.

Gift card.

PayPal.

Google Pay.

Apple Pay.

Klarna.

And long-term credit.

You've had to put that list together by hand, and that is hardest of all for someone who's new.

**Not spoken:**
- 960 and 127: `docs/system/non-functional-requirements.md:152` (NFR-SCALE-06, "about"; checked 2026-12-03). Nothing from them is indexed.
- The 7 methods: `.claude/reports/dev-answers-2026-11-30/README.md` records them as "given and approved by the owner on 2026-11-30". `[OWNER]` confirm where the list comes from before anyone asks; the old notes said "a content owner agreed", which the repo does not show.
- If asked "Did the system answer this?": no. Company pages are not indexed, and the sample pages hold no payment-methods page.
- Component: `components/anim/ProblemMap.vue` (steps 0 to 4).

**Reference (not spoken):**
- Sources: components/anim/ProblemMap.vue (captions); presentation/slidev/talk-script.md (owner outline); D-124; docs/system/non-functional-requirements.md:152 (960 projects, 127 spaces); reference answer in .claude/reports/dev-answers-2026-11-30/README.md.

## 3. How can I use AI to help with this problem?

*2 · Using AI*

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

## 4. How can we make internal information available to an LLM?

*2 · Using AI*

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

## 5. What exactly is retrieval-augmented generation?

*3 · How RAG works*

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

## 6. How RAG works, stage by stage

*3 · How RAG works*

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

## 7. An embedding model turns text into numbers

*3 · How RAG works*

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

## 8. The question needs the same embedding model

*3 · How RAG works*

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

## 9. Related meaning sits close together

*3 · How RAG works*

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

## 10. Context decides meaning

*3 · How RAG works*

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

## 11. What happens when you ask a question

*3 · How RAG works*

We've seen this flow once already.

But now you know what an embedding is, and why the question needs the same model.

So let's put it all back together for one question.

What payment types do we offer?

[click] First, the question is embedded with the same model as the documents.

[click] Then a similarity search finds the closest chunks in the vector store.

[click] Those chunks go into the prompt, along with the question and our instructions.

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

## 12. Applying RAG at Dunelm

*4 · Core architecture*

Alright.

This is what I've put together.

Everything in the big box runs in one AWS account, in eu-west-1.

On the left are the things it talks to.

Backstage and coding agents ask the questions, and GitLab and Confluence hold the docs.

A solid arrow carries data, and a dashed arrow is control.

[click] The first phase is importing.

Twice a day, a Step Functions workflow called ImportSource runs 2 importer Lambdas, and they copy the changed pages from each source into an S3 bucket.

[click] The second phase is indexing.

The import puts a small request on an SQS queue, and a small Lambda reads it and starts a second workflow, IndexSource.

IndexSource runs a Bedrock Knowledge Base ingestion job.

A Knowledge Base is the Bedrock service that does the chunking and embedding for us.

And that job chunks the documents, embeds them with Titan, and writes the vectors into S3 Vectors.

[click] The third phase is generating.

A question goes through API Gateway to one Query Lambda.

The Lambda searches S3 Vectors and sends the chunks to a Claude model on Bedrock.

And it checks the answer with Bedrock Guardrails.

[click] And underneath, there's gathering feedback.

Thumbs-downs and alarms end up as an email.

If you look on the right, S3 Vectors is where the 2 halves meet.

Indexing writes the vectors, and every question reads them.

And all of it is defined in AWS CDK.

So the first thing I needed to solve was getting the documentation into AWS.

**Not spoken:**
- Schedules: 03:00 and 12:00 UTC (`infra/constructs/sync-timing.ts`, `SYNC_SCHEDULE_HOURS_UTC`). Both schedules stay disabled until `syncSchedulesEnabled` is true.
- "Ingestion job" is the AWS name (StartIngestionJob); in our terms it is indexing. Never say "ingestion" for import.
- The ops band shows the EventBridge Pipe of D-270 (deployed to dev, not to production): FeedbackTable stream to the Pipe, the Pipe to `OpsAlerts`.
- Component: `components/anim/CoreMap.vue`, focus `all`, steps 1 to 4 draw 1 dashed box per phase.

**Reference (not spoken):**
- Every icon on the map is a resource in the synthesized templates (`cdk synth` with 1 GitLab project and 1 Confluence space): RagIngestionStack holds the Scheduler schedules, ImportSource, the importer and cleanup Lambdas, the 2 Secrets Manager secrets, the corpus bucket, SystemStateTable (construct id `FreshnessTable`), the SQS queue, the consumer Lambda, IndexSource, the Knowledge Base `rag-s3v-kb` with 2 S3 data sources, the S3 Vectors index and the `OpsAlerts` topic. RagRetrievalStack holds API Gateway (`POST /query`, `POST /feedback`), the Query Lambda, 2 guardrails (input and output, grounding), ConversationTable, FeedbackTable, the feedback EventBridge Pipe with its dead-letter queue, the audit log group, the dashboard and the alarms.
- Not drawn: the cleanup Lambdas (they delete the content of projects or spaces no longer configured; the importers themselves delete removed pages), the acceptance and finalise Lambdas of the sync workflows (AcquireImport and AcceptIndexRequest use the acceptance Lambda; FinaliseResult commits freshness), the dead-letter queues, the Budget watcher and AWS Budgets (they set the Spend stop, D-84), and 3 opt-in extras: Bedrock invocation logging, the dev-only MCP test gateway and the evaluation schedule (`infra/retrieval-stack.ts`). Drawn in the operations band: the failure emails from ImportSource and IndexSource to `OpsAlerts` (sns:Publish in both state machine roles).
- "2 importers": GitLabImportFn and ConfluenceImportFn, 1 per configured source. Neither exists when no source is configured.
- Icons: official AWS Architecture Icons (package 07312026, in `public/aws-icons/`). The Knowledge Bases node uses the Amazon Bedrock icon. The feedback Pipe uses the Amazon EventBridge icon: the repo has no EventBridge Pipes icon.
- Sources: components/anim/CoreMap.vue; infra/ingestion-stack.ts; infra/retrieval-stack.ts; infra/constructs/sync-timing.ts (cron 0 3,12); infra/constructs/import-source-construct.ts; infra/constructs/index-source-construct.ts; infra/constructs/query-api-construct.ts; infra/constructs/feedback-notify-construct.ts (the EventBridge Pipe, filter verdict = down; D-270, deployed to dev, not to production); src/implementations/s3vectors/hybrid-retrieval.ts:31, 52; infra/config.ts (assertEuModelArn); docs/system/system-map.md; D-265.

## 13. Phase 1: importing documents into S3

*5 · Import*

Import is the bottom left of the map, and its job is quite narrow.

It copies the configured pages from GitLab and Confluence into a bucket we control.

But before I could build it, I had to decide 2 things.

What do we import?

And how do we notice when something changes?

**Not spoken:**
- No trace on this slide; the map lights the import area only.
- AWS also says "ingestion" for the Bedrock job. In this talk that belongs to indexing; import is our own code.

**Reference (not spoken):**
- Sources: components/anim/CoreMap.vue (TRACE.import); infra/constructs/import-source-construct.ts (SelectSource, AcquireImport, ImportProjectsOrSpaces, CleanupRemovedContent, SendIndexRequest); infra/constructs/import-batch-steps.ts (ImportBatch); infra/constructs/sync-timing.ts (SYNC_SCHEDULE_HOURS_UTC = [3, 12]); ingestion/common/engine.py.

## 14. Configuring the spaces and projects to import

*5 · Import*

Let's start with what we import.

Not every project or space is meant for everyone, right?

[click] So the deployment configuration names the projects and spaces to import.

They're meant to be ones that every employee can already read.

[click] The importer reads only that list, and that is enforced in the code.

[click] But here's the part I'm least comfortable with.

The choice is per space, not per page.

So if a sensitive page is open inside a configured space, it gets imported.

And anyone with access to Backstage can get answers from it.

I'd really like your view on that at the end.

**Not spoken:**
- D-269 (2026-12-03): the corpus is what is configured for import; no separate approval step; everyone with Backstage access can read what is indexed. ADR-0010.
- The intention is that the service accounts have an ordinary employee's read rights. That is a configuration intention, not a verified control.
- Likely question, "Who can add a space?": whoever can change `deployment/production.json` and pass the reviewed CI diff. Production has never been deployed.
- Names on the diagram are illustrative.

**Reference (not spoken):**
- Register: SEC-04 (High, open): check the open-to-all pages in each configured project or space before the first company sync.
- Withdrawing a sensitive page depends on vector removal after deletion, which is designed, not demonstrated (DATA-02).
- Sources: ADR-0010; ingestion/common/allowlist.py; allowed-projects.json and allowed-spaces.json (bundled, infra/AGENTS.md); infra/deployment-config.ts; D-269; DEPLOYER.md section 2.

## 15. How we import documents from Confluence and GitLab

*5 · Import*

The next thing I needed to solve was how we notice that something's changed.

There were a couple of options I considered here.

[click] The first option was webhooks.

The idea there is that GitLab or Confluence calls us every time something changes.

[click] But the problem with webhooks is what they need.

They need a public endpoint.

Confluence needs an app installed, and our token is read-only.

And Confluence has no feed that tells you a page has gone.

So we'd still need a full listing anyway.

[click] So, for simplicity, I went with a scheduled sync.

It runs twice a day, at 03:00 and 12:00 UTC.

Each run lists everything and compares it with the last run.

Changed pages get written, and pages that have gone missing get a removal marker.

The trade-off is freshness, because a change can wait up to 15 hours.

For internal docs, I think that's fine.

And if it isn't, the schedule is easy to change.

**Not spoken:**
- D-211; `infra/constructs/sync-timing.ts`. Gaps between runs: 9 and 15 hours. A start is not a completed run.
- Change detection: GitLab compares commit SHAs; Confluence compares page versions. Unchanged content is never rewritten.
- Optional, if time: "There's also no managed connector that covers both. AWS has no GitLab connector, and new Confluence connectors aren't supported on a Knowledge Base like ours. So we own the import code." (D-149, `docs/system/alternatives-and-cost.md`.)

**Reference (not spoken):**
- Evidence type: constraint (connector coverage) and project decision (schedule).
- Likely question: "Why not on every change?" Public endpoint, Confluence app, no deletion events, little gain at 2 runs a day.
- Synth check (2026-12-03): 2 `AWS::Scheduler::Schedule` resources, `cron(0 3,12 * * ? *)` in UTC, inputs `{"source":"gitlab"}` and `{"source":"confluence"}`.
- Sources: D-211; infra/constructs/sync-timing.ts (SYNC_SCHEDULE_HOURS_UTC = [3, 12]); D-149 and docs/system/alternatives-and-cost.md (Confluence connector closed to new customer-managed Knowledge Bases since 2026-09-30); ingestion/gitlab_import/adapter.py; ingestion/confluence_import/adapter.py.

## 16. How an edited page reaches the corpus bucket

*5 · Import*

Let's follow one edit through.

It's a payments page in a Confluence space, and both of them are made up.

The pink box is one run of ImportSource, and each box inside it is a step.

The schedule starts a run like this for one source.

[click] The first step is AcquireImport.

It takes this source's lock, which is a record in DynamoDB.

If another run still holds the lock, this one ends as Skipped.

And that isn't counted as a failure.

I'll come back to why we need a lock at all.

[click] Then a Distributed Map, which is a Step Functions loop, starts one child run for each configured space.

[click] Each child calls the Confluence importer Lambda.

The importer reads its token from Secrets Manager.

It fetches only the pages whose version has changed.

And if Confluence tells it to slow down, it waits as long as it's asked to.

[click] So the edited page lands in the corpus bucket, which holds our copy of the docs, with its metadata file.

That file holds the URL.

The title.

When the page changed.

And whether it's deprecated.

If a page has gone from Confluence, it gets a removal marker instead, which means our copy and its metadata file are deleted.

[click] After the Map, there's a cleanup step that removes whole spaces that have left the configuration.

Then a choice state, ImportResult?, checks that every space answered and nothing was left half written.

[click] And finally, one small message goes onto SQS, naming the source and this import.

Notice there are no documents in it, because they're already in S3.

And the lock stays held, because indexing takes it over next.

**Not spoken:**
- States checked against `cdk synth` (2026-12-03): `infra/constructs/import-source-construct.ts`, `import-batch-steps.ts`. The diagram leaves out SelectSource and ImportComplete?.
- Map concurrency: default 1, cap 40 per source. The importer saves a checkpoint after each batch, so a large space never needs 1 long Lambda call.
- Confluence pages are stored as rendered HTML (D-126; our own Markdown converter lost macros). GitLab: `.md` files only.
- The index request has 5 keys (`contracts/sync-protocol.contract.json`).
- If 1 space can't be read, the import is incomplete: the request still goes out, but the last complete sync doesn't move.

**Reference (not spoken):**
- Checked against `cdk synth` (both sources configured, 2026-12-03). ImportSource has 14 states: SelectSource, AcquireImport, Acquired?, Skipped, ImportProjectsOrSpaces, CleanupRemovedContent, ImportResult?, SendIndexRequest, RequestSent, MarkDraining, DrainBeforeRelease, Release, NotifyFailure, ImportFailed. The Map child (Distributed, STANDARD) has 5: ImportBatch, ImportComplete?, WaitForRetryAfter, ReturnImportResult, ReturnUnsafeWrites. The diagram leaves out SelectSource (a Pass state that picks the source settings) and ImportComplete? (the loop test in the child).
- What changed from the old slide: AcquireImport is a Lambda invoke (the acceptance Lambda does the conditional put), not a direct DynamoDB call; Acquired? and Skipped, ImportResult?, the importer Lambda and Secrets Manager were missing; the failure states moved to the next slide.
- Space names on the diagram are illustrative.
- Rendered HTML replaced our own Markdown converter (D-126, replacing D-62). It rests on an observed failure, not a measured format comparison.
- Sources: infra/constructs/import-source-construct.ts; infra/constructs/import-batch-steps.ts; infra/constructs/sync-timing.ts (importTimeout 12 h, importerLambdaTimeout 15 min, MAX_IMPORT_CONCURRENCY = 40, default concurrency 1, requestsPerMinute 200 and 300); ingestion/common/lock.py (acquire_import); contracts/sync-protocol.contract.json (indexRequest, 5 keys); ingestion/common/engine.py; ingestion/common/cleanup_removed_content.py; contracts/document-metadata.contract.json; D-126; D-257; D-260; D-265; ADR-0022.

## 17. When an import fails

*5 · Import*

So what happens if an import fails?

There's one question that decides it.

Could an importer still be writing?

[click] If it could, the run marks the lock as draining, and it waits 960 seconds.

That's longer than any importer call can run.

So by the end of the wait, nothing can still be writing.

[click] Then it releases the lock, sends one email, and ends as ImportFailed.

[click] And if nothing can still be writing, it releases the lock straight away and sends the same email.

**Not spoken:**
- First candidate to skip if running late: say only "If an import fails, it makes sure nothing is still writing, releases the lock and emails me," and click through.
- 960 s drain versus the 15-minute importer timeout (`sync-timing.ts`). Redrive is denied (`SyncNoRedrive`) because it would reset the timeout.

**Reference (not spoken):**
- Checked against `cdk synth` (2026-12-03): Map catch, CleanupRemovedContent catch and the ImportResult? unsafe or unrepaired branch go to MarkDraining (dynamodb:updateItem) → DrainBeforeRelease (Wait 960 s) → Release (dynamodb:deleteItem) → NotifyFailure (sns:publish, subject "RAG sync: import failed") → ImportFailed. AcquireImport catch, SendIndexRequest catch (after 3 retries) and the ImportResult? default go to Release. MarkDraining and Release catches go to NotifyFailure.
- Sources: infra/constructs/import-source-construct.ts; infra/constructs/sync-timing.ts (drainWait 960 s); infra/ingestion-stack.ts (denyRedrive); D-265; D-74.

## 18. Each source syncs independently

*5 · Import*

Each source has its own schedule.

Its own runs.

And its own lock.

The only things they share are the queue, the lock table and the Knowledge Base, and each source has its own row in that table.

Let me show you why that matters.

[click] At 03:00, both imports start, and each one takes its own lock.

[click] Now let's say Confluence fails.

It releases its lock and sends an email.

But GitLab isn't affected, so it carries on and hands its lock straight to indexing.

[click] Indexing then touches only the GitLab data source.

A data source is one source's part of the Knowledge Base.

[click] When it's done, GitLab records its last complete sync and releases the lock, and Confluence tries again at 12:00.

So why is the lock there at all?

It's there so that 2 overlapping runs can't let an older copy overwrite newer pages.

As for where this stands, it runs in our dev account against a stand-in for both sources.

The schedules are switched off.

And no sync from the real sources has run yet.

**Not spoken:**
- Status, confirmed 2026-12-03: `.scratch/resumable-per-scope-export/live-acceptance.md` says dev runs commit `ca8b0d8` (deployed 2026-12-02) on the source mock, schedules disabled. The dev account agrees: both stacks `UPDATE_COMPLETE` (2026-12-02 and 2026-12-03), the ImportSource and IndexSource state machines exist, the source mock Lambda exists, and both ImportSource schedules are `DISABLED`. The D-265 heading in `docs/decision-log.md` still says "not deployed"; that entry is out of date, not the sentence.
- The Confluence failure on the slide is illustrative.
- Lock recovery: if a run dies holding a lock, the next schedule takes it over only once the holder has ended and nothing can still write (`ingestion/common/lock.py`).

**Reference (not spoken):**
- Synth (both sources configured, 2026-12-03): 2 `AWS::Scheduler::Schedule` (1 per source), 1 ImportSource and 1 IndexSource state machine (1 execution per source), 1 queue `IndexSourceRequests` with a Lambda consumer, 1 DynamoDB table, 2 `AWS::Bedrock::DataSource` on 1 Knowledge Base. IndexSource states: AcceptIndexRequest, StartIngestionJob, RecordIndexJob, WaitJob, GetJob, Finished?, FinaliseResult, Notify, Failed, Done.
- Takeover rules: the holder run has ended; for an indexing holder, no ingestion job is still active; for an import holder, expiry plus 960 s has passed; the conditional put succeeds.
- Sources: ingestion/common/lock.py (acquire_import, _safe_to_recover, take_over, commit, release); infra/constructs/index-source-construct.ts (queue, DLQ, consumer batch size 1, AcceptIndexRequest); infra/constructs/sync-timing.ts (IMPORT_LOCK, INDEX_LOCK, drainWait, queueHandoff, maxReceiveCount 5); ingestion/finalise_index/handler.py; ADR-0022; D-265.

## 19. Phase 2: indexing documents for search

*6 · Indexing*

Now that we've got the documents in S3, the next thing we need to do is make them searchable by meaning.

That is indexing, and it's the bottom right of the map.

You might be wondering why there's a queue in between.

It means the import never has to wait on Bedrock, and a request isn't lost if indexing can't start.

**Not spoken:**
- Queue: `IndexSourceRequests`, retention 14 days, dead-letter queue after 5 receives; both alarmed.
- Optional, if asked "Why a Knowledge Base for indexing but not for questions?": "Indexing is where the managed service does real work: parsing, splitting, embedding, writing. At question time we need hybrid search, and the Knowledge Base query APIs don't offer it on S3 Vectors. So Bedrock builds the index, and our code reads it." (D-109, D-180.)

**Reference (not spoken):**
- Evidence type: project decision (Knowledge Base for indexing, native CloudFormation, D-109); constraint (no HYBRID search type on a Knowledge Base on S3 Vectors, D-180).
- Sources: components/anim/CoreMap.vue (TRACE.index); infra/constructs/index-source-construct.ts; infra/constructs/s3-vectors-kb-construct.ts; ADR-0017; D-109; D-180; D-203; D-235.

## 20. We run the job; Bedrock does the indexing

*6 · Indexing*

If you look at the colours here, blue is ours.

That is the IndexSource state machine.

And green is AWS, which is the ingestion job.

Our code never splits or embeds anything itself.

[click] A consumer Lambda reads the request from the queue and starts one run.

The run is named after the import.

So if the same message turns up twice, the duplicate starts nothing.

Then the run takes over the lock.

[click] StartIngestionJob asks Bedrock for one job on this source.

[click] Then the job id goes onto the lock record, so a later run can check on it.

[click] And every 60 seconds, the run polls the job's status.

[click] Meanwhile, Bedrock reads the documents, including our payments page, and splits them into chunks.

[click] Titan turns each chunk into 1,024 numbers, and they're written into S3 Vectors.

[click] When the job ends, FinaliseResult decides the outcome.

[click] If the job was clean, and the import before it was complete, it records the last complete sync and releases the lock.

Only now can a question find that edit.

[click] If the job failed, or a document failed, it sends one email, and the run ends as Failed.

**Not spoken:**
- Checked against `cdk synth` (2026-12-03): 10 states, `infra/constructs/index-source-construct.ts`. Start retries 3 times, 300 s apart, if the Knowledge Base is busy. IndexSource times out after 24 hours.
- Clean means COMPLETE, 0 failed documents, and a complete import (`ingestion/finalise_index/handler.py`).
- No email for a clean job after an incomplete import, or when a newer import is already recorded: the run ends Done, and the last complete sync stays as it was (`SUCCESSFUL` in `index-source-construct.ts`: indexed, superseded, or released with importIncomplete).
- Removed pages: the data sources use `dataDeletionPolicy: DELETE`, so their vectors should leave at the next complete job. Not shown live (DATA-02). Do not claim it.
- AWS allows 1 active ingestion job per Knowledge Base (only if asked): the default quota for a customer-managed KB is 1 concurrent ingestion job (AWS ML blog on Managed KB quotas), and dev check L8 got `ConflictException` while a manual job ran (`live-acceptance.md`).

**Reference (not spoken):**
- Checked against `pnpm exec cdk synth -c gitlabProjects=… -c confluenceSpaces=…` on 2026-12-03 (`IndexSourceMachine`): 10 states, StartAt AcceptIndexRequest, TimeoutSeconds 86400. AcceptIndexRequest (Lambda) → StartIngestionJob (`bedrockagent:startIngestionJob`, retry Conflict, ServiceQuotaExceeded, Throttling 3 × 300 s; catch → FinaliseResult) → RecordIndexJob (`dynamodb:updateItem`; catch → Notify) → WaitJob (60 s) → GetJob (`bedrockagent:getIngestionJob`) → Finished? (Choice: finalised and indexed, superseded or importIncomplete → Done; finalised otherwise → Notify; job COMPLETE, FAILED or STOPPED → FinaliseResult; default → WaitJob). FinaliseResult (Lambda) → Finished?. Notify (`sns:publish` to OpsAlerts) → Failed. Accept and FinaliseResult Lambda errors → Notify.
- The SQS consumer is a Lambda with an SQS event source (`index_consumer.handler`); the queue has visibility 180 s, retention 14 days, maxReceiveCount 5.
- The email goes to the address subscribed to the OpsAlerts topic (context `opsAlertEmail`).
- DOC-01 drift: a comment in s3-vectors-kb-construct.ts says DELETE removes removed documents on the next sync; ADR-0021 says it applies when a data source is deleted.
- Sources: components/anim/IndexWalk.vue; infra/constructs/index-source-construct.ts; infra/constructs/sync-timing.ts; ingestion/finalise_index/handler.py; ingestion/common/lock.py; contracts/runtime-constants.ts (EMBEDDING_DIMENSIONS = 1024); ADR-0022; D-265; DATA-02. Reference diagram: docs/assets/diagrams/sync-index.svg.

## 21. Chunking

*6 · Indexing*

I mentioned earlier that the documents get split into chunks.

How we cut them matters.

A chunk is what we search, and it's also what we cite.

Bedrock offers 4 strategies.

Fixed size.

Hierarchical.

Semantic.

And none.

To compare them, here's an invented payments page.

[click] Fixed size cuts every so many tokens, and a token is roughly three-quarters of a word.

But look at what happens here.

"They cannot buy gift cards" ends up in a chunk without the sentence that says who "they" are.

[click] And the refund sentence gets cut in half.

So if you ask "How long do refunds take?", neither half answers it.

[click] One way to deal with that is overlap.

It repeats the end of each chunk in the next one, so the fact appears whole at least once.

But overlap patches the cut.

It doesn't prevent it.

[click] Semantic chunking works differently.

It cuts where the meaning changes, so each chunk tends to hold one topic.

[click] Hierarchical searches small child chunks and returns a big parent section.

AWS says not to use it with S3 Vectors.

That's because the parent text goes into the metadata and can hit the metadata size limit.

And it still cuts at fixed counts.

[click] So I chose semantic.

The reason I went this way is that our pages already have sections and paragraphs.

And chunks about one thing match better and cite better.

There is a gap, though.

A chunk is capped at 512 tokens, so a long section on one topic gets cut at the cap, with no overlap.

And I haven't compared the strategies on company docs.

**Not spoken:**
- AWS quote (checked 2026-12-03, Bedrock user guide "How content chunking works for knowledge bases"): "Hierarchical chunking is not recommended when using S3 vector bucket as your vector store." ADR-0021, D-128.
- Semantic chunking has no overlap setting in Bedrock. Owner decision 2026-12-03: leave the 512-token gap for now (research: `.claude/research/semantic-chunking-overlap.md`).
- Optional, if asked about overlap evidence: studies that measured it (Chroma 2024; arXiv 2601.14123) found little or no gain, even for fixed-size chunks. None measured overlap on semantic chunks.
- Before this, the system used fixed-size 512-token chunks with 20% overlap.
- The page on the slide is invented (`components/anim/ChunkCompare.vue`).

**Reference (not spoken):**
- AWS quote, checked 2026-12-03: Bedrock user guide, "How content chunking works for knowledge bases" (kb-chunking.html), Hierarchical chunking note: "Hierarchical chunking is not recommended when using S3 vector bucket as your vector store. When using high number of tokens for chunking (over 8000 tokens combined), you may run into metadata size limitations." Also the KB setup page, "Using Amazon S3 Vectors": parent-child relationships and hierarchical context "are stored as non-filterable metadata in Amazon S3 Vectors". Cited in ADR-0021, Alternatives 2.
- Overlap evidence: Chroma, "Evaluating Chunking Strategies for Retrieval" (2024): 400-token chunks with 0 overlap had slightly higher recall than with 200 overlap; Bennani and Moslonka, arXiv:2601.14123 (2026): "overlap provides no measurable benefit". No study measured overlap added to semantic chunks. Summary in .claude/research/semantic-chunking-overlap.md.
- API reference ChunkingConfiguration: FIXED_SIZE, HIERARCHICAL, SEMANTIC, NONE. Evidence type: external guidance, not compared on our documents.
- The console also shows "Default chunking" (about 300 tokens, keeps whole sentences); it is the default setting, not a fifth API strategy. Semantic chunking calls a foundation model during ingestion, so it costs more than fixed size (kb-chunking.html, read 2026-12-03).
- Sources: components/anim/ChunkCompare.vue (invented page); ADR-0021; D-128; docs/archive/research/kb-chunking-hierarchical-semantic-2026-11-19.md.

## 22. The chunking settings live in the data source

*6 · Indexing*

This is all of our chunking code.

Bedrock does the parsing, the splitting, the embedding and the writing, and we just configure it.

*(point to: line 8, then line 10)*

If you look at line 8, that's where we pick semantic.

Line 10 has the 3 settings.

The first is 512, which is the most tokens a chunk can have.

Then a buffer of 1 means each sentence is judged together with its neighbours.

And 95 means it only cuts at the 5% of sentence pairs that are least similar.

Before this, the system used fixed-size chunks of 512 tokens.

I kept 512, so the prompt size stays comparable.

But these are starting values, not ones I've measured.

*(point to: line 2, the name)*

And chunking can't change in place.

A change replaces the data source, so the name, which ends in "-sem", has to change as well.

**Not spoken:**
- Source: `infra/constructs/s3-vectors-kb-construct.ts` (`CfnDataSource`); the slide wraps `semanticChunkingConfiguration` onto 3 lines.
- 512 rationale: ADR-0021; Titan V2 accepts up to 8,192 tokens, so there is room to raise it if evaluation shows chunks are too small.
- AWS values, checked 2026-12-03: the AWS ML blog on advanced chunking recommends buffer 1 and breakpoint 95, but max tokens 300, not 512. So 1 and 95 match AWS; 512 is our own choice (ADR-0021: the old fixed-size ceiling). Do not call 512 an AWS value. Spoken only as "starting values".
- In production the old data source is retained on replacement, so its vectors stay until someone deletes them by hand.

**Reference (not spoken):**
- Shown lines are copied from the `CfnDataSource` block. Line 5 stands for the omitted `dataSourceConfiguration` block, and `semanticChunkingConfiguration` is wrapped onto 3 lines to fit at 18 px. The source has it on 1 line. The synthesized template (2026-12-03) has the same 3 values on both data sources, `rag-s3v-kb-s3-gitlab-sem` and `rag-s3v-kb-s3-confluence-sem`.
- 512: ADR-0021 line 11 ("the same ceiling as before, so the prompt size stays comparable"); docs/archive/research/kb-chunking-hierarchical-semantic-2026-11-19.md, "Why these settings" (also keeps the eval baseline comparable; Titan V2 takes 8,192 tokens; SemanticChunkingConfiguration maxTokens range 1 to 8,192).
- Sources: infra/constructs/s3-vectors-kb-construct.ts (CfnDataSource, lines about 209-230); ADR-0021; D-22; D-128; AGENTS.md "Cannot change in place".

## 23. Vector store considerations

*6 · Indexing*

I've been saying S3 Vectors all along.

So let me explain why I picked it, out of 3 realistic options.

[click] The first was the managed Knowledge Base.

Ours is a Knowledge Base too, but we bring our own vector store.

The managed one gives you hybrid search, a reranker, connectors and scheduled sync.

Hybrid search means searching by meaning and by keywords together.

But Bedrock picks the store and runs it for you, so there's very little we can choose or change.

And that lack of control worried me.

[click] The second was S3 Vectors, which is an index in our own vector bucket.

You pay per use, so that's storage, plus a small charge per query.

And it costs almost nothing when nobody's asking.

There's no cluster to run.

And it now does keyword search too, so one query gives us hybrid search.

It does have limits, though.

There's a cap on metadata per vector.

And the dimensions and the metric are fixed when you create the index.

[click] The third was OpenSearch Serverless.

That is a full search engine, and it gives you hybrid search through the Knowledge Base.

But it's priced per hour of compute capacity, and there are limits to manage.

[click] In the end I chose S3 Vectors, because of its pricing model.

This is an internal tool with light, uneven traffic, and that suits paying per query.

I didn't benchmark the 3, though.

If quality or latency falls short, I'd revisit it.

**Not spoken:**
- Managed Knowledge Base closed: D-149. Its reranker works only with its own embedding model, and AWS doesn't say where its managed models run, so the EU rule would be unconfirmed.
- S3 Vectors prices (eu-west-1, `docs/system/alternatives-and-cost.md`): 0.06 USD per GB-month; 0.0025 USD per 1,000 queries. Hybrid search: D-180.
- Load, if asked: `alternatives-and-cost.md` assumes "about 25 daily users" `[OWNER]` confirm its basis (the file cites only `deployment/production.json`, which holds the cap, not a user count); production cap is 125 questions a day. (The earlier draft said "around 100 people": that figure is the Q Business pricing basis in the same file, not our load.)
- The same file says the S3 Vectors engine was "chosen to own the vector store, not for cost" (owner 2026-11-18). The slide (owner R3-11) gives cost and pricing model as the reason. Be ready to say both: control first, and the pricing model fits.
- OpenSearch Serverless: AWS allows a minimum of 0 OCUs (scale to zero) only for a NextGen collection group; a Classic group's minimum is 1 (AWS developer guide, "Collection group capacity limits"). So do not claim a standing cost in general. The narration says only how it is priced.
- Why Titan V2: in eu-west-1, the documented default for Knowledge Bases, 1,024 is its default size. Not benchmarked.

**Reference (not spoken):**
- Managed Knowledge Base facts (hybrid always on, managed reranker with the managed embedding model only, connectors, sync scheduling, price): docs/system/alternatives-and-cost.md:65, marked VERIFIED 2026-11-18; "Bedrock picks and runs its vector store": :23-24 and D-149 (data store "managed completely by Bedrock", kb-build-managed.html, read 2026-11-25). Closed by the owner: D-149.
- Sources: ADR-0017; D-148; D-149; D-180; D-22; D-25; archived ADR-0015 (Aurora); contracts/runtime-constants.ts (EMBEDDING_DIMENSIONS); infra/constructs/s3-vectors-kb-construct.ts (CfnIndex, DEFAULT_EMBEDDING_MODEL_ID).

## 24. What is stored with each vector

*6 · Indexing*

This is one real vector from our dev index.

I read it with GetVectors, and it holds 3 things.

First, there are the 1,024 numbers, which are what the search compares.

Second, there's the original chunk of text, so a match brings back words for the prompt.

And third, there's the metadata.

That's the name, the link, the source, the date and the deprecated flag, all copied from the import's metadata file.

The link is what becomes the citation, and deprecated pages get skipped.

**Not spoken:**
- Image: `/screenshots/s3-vectors-vector.png`, a labelled rendering of 1 read-only GetVectors result (2026-12-03).
- Limits, only if asked (owner R3-14: not on the slide): 1 KB and 35 keys of custom metadata per vector; the importer holds a document back at 921 bytes or 30 keys, because a file over 1 KB is skipped with no alarm (D-163).

**Reference (not spoken):**
- Synthesized index (2026-12-03): NonFilterableMetadataKeys AMAZON_BEDROCK_TEXT, AMAZON_BEDROCK_METADATA, url, title, commit.
- AWS docs checked 2026-12-02: Amazon S3 user guide, "Using S3 Vectors with Amazon Bedrock Knowledge Bases" (up to 1 KB of custom metadata and 35 metadata keys per vector); "Limitations and restrictions" (filterable metadata 2 KB per vector).
- Sources: contracts/document-metadata.contract.json; infra/constructs/s3-vectors-kb-construct.ts (NON_FILTERABLE_METADATA_KEYS); src/implementations/s3vectors/hybrid-retrieval.ts (deprecated filter); ingestion/gitlab_import/content.py (build_metadata); ingestion/confluence_import/content.py (build_page_metadata); ingestion/common/metadata.py; D-25; D-44; D-163.

## 25. Phase 3: answering a question

*7 · Answering*

Now that we've got our index, the next thing I started thinking about was how we actually want to use it.

That is phase 3, answering.

It's the top of the map, where every question comes through API Gateway to one Query Lambda.

But before that, where do people actually ask their questions?

**Not spoken:**
- Keep this short. Slide 32 walks the full path; do not walk it twice.

**Reference (not spoken):**
- Likely question: "Why not the Knowledge Base Retrieve API at query time?" Bedrock Knowledge Bases offer no hybrid search on an S3 Vectors store, so the Lambda calls `QueryVectors` itself (D-180, D-235).
- Sources: components/anim/CoreMap.vue (TRACE.query, captions.query); src/modules/router/router.ts:64-102; src/implementations/s3vectors/hybrid-retrieval.ts:31 (DEFAULT_NUMBER_OF_RESULTS = 12), 56; src/implementations/bedrock/converse-generation.ts:155-185; src/modules/answering/answer-policy.ts:53-90.

## 26. How to query the Knowledge Base

*7 · Answering*

There were 2 places I landed on.

The first is Backstage, because that's where our docs already live, so the answer can sit right next to its pages.

The second is your coding agent, so Cursor, Kiro or something similar, through a skill.

That way you get cited answers without leaving the editor.

*(point to: the command)*

If you've got a laptop open, copy this command and add the skill now.

I'll give you a minute.

*(pause)*

**Not spoken:**
- PLACEHOLDER: the install command on the slide is a placeholder. The repo skill is `skills/ask-dunelm-docs/SKILL.md` (`name: ask-dunelm-docs`, owner 2026-12-03). The real install command and publishing location are still open `[OWNER]`.
- Every question from the room spends the shared dev daily cap (40). Raise `dailyCap` before the talk, or the Backstage demo can get 429.
- The skill points at the dev API, which has no authentication (`apiProtection` `none`, ADR-0019). Sharing the skill shares the URL.
- The title says "Knowledge Base", but the question path reads S3 Vectors directly. Do not say "query the Knowledge Base" out loud. See the sequence problems at the end.

## 27. Querying the knowledge base through Backstage

*7 · Answering*

*(point to: the strip)*

For Backstage, I built a plugin, and it comes in 2 parts.

The frontend shows the conversation, the citations, a warning when the docs might be out of date, and the feedback buttons.

The backend runs on the Backstage server, and it passes the question on to API Gateway.

Each citation opens the original page.

The conversation itself is kept on the server, and the browser only holds a session id.

That means if you reload the page, you start a new conversation.

I'll come back to how that works.

Let me show you.

**Not spoken:**
- Citation cards show only the link to the page (D-264). The chat shows no related-page links (D-268): the old notes still mention them.
- Both plugins are built and tested against Backstage 1.51.0; a company Backstage host hasn't installed them yet.
- Sources: `frontend/packages/backstage-plugin-rag/src/chat/conversation.ts`, `CitationCard.tsx`; `frontend/packages/backstage-plugin-rag-backend/src/router.ts`.

**Reference (not spoken):**
- Citations render as links (`CitationCard.tsx`, `href`); related pages are a separate list (`AnswerView.tsx`).
- Sources: frontend/packages/backstage-plugin-rag/src/chat/RagChat.tsx, CitationCard.tsx, AnswerView.tsx, conversation.ts:4-7 (server keeps 3 turns for 24 h; the client keeps only the session id and the shown thread, in memory); frontend/packages/backstage-plugin-rag-backend/src/router.ts; frontend/packages/backstage-plugin-rag/README.md (Backstage 1.51.0 versions; ADR-0019: Backstage is the intended route).

## 28. Querying the knowledge base using an agent skill

*7 · Answering*

This is the skill, a short instruction file that the agent reads.

*(point to: the front matter)*

The description is what tells the agent when to use it.

The steps tell it how to call the API.

How to read each response.

And how to report every cited page.

So it's the same API and the same checks as Backstage.

Why not an MCP server?

MCP isn't approved here yet, so the route I went down was a skill.

And a skill needs no extra infrastructure, which I liked.

There's one limit, though.

The agent writes its own reply from our answer, and that step is outside our checks.

So the skill tells it to keep the citations, and to label anything it adds as "Not from the docs".

**Not spoken:**
- MCP: the Model Context Protocol, the standard way for agents to call tools. Define it only if someone asks.
- "MCP isn't approved here yet" is the owner's statement (talk-script.md) `[OWNER]`; D-152 allows only an MCP server we write ourselves. Confirm the wording with the policy owner.
- A skill is instructions, not a security boundary: it adds no access control.
- The image is the real file, lines 1 to 17; the base URL in line 11 is the development API.

**Reference (not spoken):**
- The skill is named `ask-dunelm-docs` in this repo, the same name as on the previous slide (owner, 2026-12-03).
- The image is the real file, rendered in an editor style (scratch script, Playwright); text verbatim, lines 1 to 17. The base URL in line 11 is the development API.
- [VERIFY] "A company MCP gateway isn't approved yet": owner statement in spec row 33; no decision-log entry found for the skill.
- Sources: skills/ask-dunelm-docs/SKILL.md (steps, status table, follow-ups, feedback, "Not from the docs:"); pages/12-mcp-skills.md; D-152; D-162.

## 29. Staleness and cost management

*7 · Answering*

*(point to: the Query Lambda and the SystemStateTable)*

Now that you've seen it work, let's look closer at the question path.

Before the Lambda spends anything, it reads the SystemStateTable, which is a DynamoDB table, and it's asking 2 questions.

Is the index fresh?

And are we still allowed to spend?

[click] On freshness, we look at the oldest last complete sync, across all the sources.

If it's more than 48 hours old, we still answer, but the answer is flagged as possibly out of date.

I'd rather warn people than refuse them.

[click] The spend stop is the monthly backstop.

When AWS Budgets sees that the budget's been reached, a small Lambda sets the stop.

Then every question gets a 429 until someone clears it.

[click] The daily cap is the everyday limit, and it's one count for the whole organisation.

It's 40 in dev, and 125 is proposed for production.

So why have both?

Billing data lags by hours, so the cap is what acts straight away.

And it resets each day.

[click] All of this runs before any model call.

So a stopped question costs only a couple of DynamoDB calls.

**Not spoken:**
- 48 h: `contracts/query-settings.ts` `indexWarnAfterHours`. 40: `DEFAULT_DAILY_CAP`. 125 and 263 USD: `deployment/production.json`. Dev budget 84 USD (`infra/config.ts`).
- Order: freshness check, then cost guard, then generation (`src/modules/router/router.ts`). Spend stop: `infra/lambdas/budget-watcher/index.ts`.
- If asked about the "pause": the Content pause is a rare manual switch that stops every answer with a 503, for an emergency page removal (RUNBOOK, "Content pause").
- Neither cost control stops import, indexing or storage.

**Reference (not spoken):**
- Content pause: src/core/errors/errors.ts:20-24 (`content/paused`, "the only freshness block"); src/implementations/dynamo/dynamo-freshness-check.ts:42, 63; contracts/runtime-constants.ts:13-14; docs/RUNBOOK.md "Content pause (blocks every answer)"; D-222, D-238.

## 30. Asking a question, end to end

*7 · Answering*

Here's one question, from start to finish.

If you follow the arrows, every step starts or ends at the Query Lambda.

[click] Number 1, the question comes in through API Gateway.

Number 2 is the SystemStateTable checks we just saw.

At 3, the Lambda embeds the question with Titan.

Number 4 is one query to S3 Vectors.

It sends both the vector and the question text, and that is what makes it hybrid.

At 5, up to 12 chunks come back, already ranked.

At 6, it calls the model through the Bedrock Converse API, with a guardrail attached.

At 7, a second guardrail checks grounding.

And at 8, the answer goes back with its citations.

Grounding means the cited chunks support the answer, and I'll come back to guardrails in a few slides.

There's a step that isn't drawn.

Before the answer goes back, an audit record is written, and if that write fails, the answer is withheld.

So why not just use Bedrock's managed RetrieveAndGenerate call?

Because it can't run hybrid search on S3 Vectors.

That means more of this is our own code, but it's all in one place we can test and trace.

**Not spoken:**
- Optional, if time: "I never want to return an answer we can't account for. The price is that an audit outage becomes an answering outage."
- Trace: `components/anim/CoreMap.vue` (`ZHOPSQ`, 8 hops, about 2.3 s each). The audit hop is not drawn in the zoom.
- Also not drawn: the non-answer check (1 more model call after grounding, on by default, `NON_ANSWER_CHECK`), and on a follow-up the session read, the rewrite and the session save. The next slides cover them.
- Removing the RetrieveAndGenerate path took out about 700 lines and a second store of conversation data (D-203). D-180, D-235.
- Lambda timeout 25 s, 4 s held back for the audit write; a timeout returns 504 (D-246). Exit codes: Content pause 503; Spend stop or cap 429; refusal 200 with `refused: true`; grounding or audit unavailable 502.

**Reference (not spoken):**
- The zoomed map leaves out the audit hop (it goes to CloudWatch, outside the crop).
- Sources: components/anim/CoreMap.vue (TRACE.query, zoom); src/modules/router/router.ts:64-102; src/implementations/bedrock/converse-generation.ts:155-185; src/modules/answering/answer-policy.ts; src/modules/serving/handler.ts; infra/constructs/query-api-construct.ts (25 s timeout); D-180, D-203 (RetrieveAndGenerate path removed, about 700 lines), D-235, D-246.

## 31. Managing conversations

*7 · Answering*

I didn't want every question to be isolated.

Let's say you get the payment answer, and then you ask "and which of those work for click and collect?"

On its own, that question means nothing to a search.

And Converse doesn't keep a session for us, so we store the conversation ourselves.

[click] The first question has no session id, so the server starts one.

[click] The id comes back with the answer, and the plugin keeps only that, in memory.

[click] When you ask the follow-up, it sends the id, and the server reads the latest 3 turns from DynamoDB.

[click] Then one extra model call rewrites the follow-up as a full question, and that is what the search uses.

But the answer step still sees your own words, plus the history.

[click] Once the answer has passed its checks, the turn gets saved, keeping the latest 3, and only then does the answer come back.

The session expires 24 hours after the last turn.

That 3 is how much context we keep.

It's not a limit on how many questions you can ask.

[click] And "New conversation" clears the id in the browser.

**Not spoken:**
- Optional, if asked why not Bedrock sessions: "RetrieveAndGenerate keeps its own sessions, but it can't run hybrid search on S3 Vectors, so we moved to Converse, which keeps none." (D-180, D-203)
- `CONVERSATION_WINDOW_TURNS = 3` (`src/modules/interfaces/conversation-store.ts`); 24 h logical expiry (D-268). Why 3: no reason or measurement recorded (D-180, D-268), checked 2026-12-03; if asked, it is a configured value. A new ticket (`.scratch/conversation-window/`, owner 2026-12-03) makes it a deployment setting with a default of 6; until it ships, 3 is true.
- The rewrite runs at temperature 0 with no guardrail (SEC-03); if it fails, the search uses the original question (`src/implementations/bedrock/converse-generation.ts`).
- The rewritten question on screen is illustrative; the rewrite is not logged.
- Every question, follow-ups included, costs 1 of the daily cap.

**Reference (not spoken):**
- Sources: components/anim/SessionLanes.vue; src/modules/interfaces/conversation-store.ts:1-2 (no engine session on Converse), 21 (`CONVERSATION_WINDOW_TURNS = 3`); src/implementations/bedrock/converse-generation.ts:15-19, 70, 132-151 (temperature 0, 200 tokens, fall-through), 174 (history in the answer call); src/modules/router/router.ts:87-92 (the turn is saved before the answer returns); src/implementations/dynamo/dynamo-conversation-store.ts:1-4, 59 (24 h TTL, window slice); src/modules/conversation/conversation.ts:45-49; src/modules/router/router.ts:73-80 (cost guard on every question); frontend/packages/backstage-plugin-rag/src/chat/conversation.ts:4-7; D-180, D-203, D-268 (3-turn window kept, logical expiry).

## 32. Searching the vector store

*7 · Answering*

Let's go back to step 4, the search.

I said it's hybrid, so let me show you why that matters.

Similarity search is weak on exact strings, so here's a different example.

Our docs are full of identifiers like PAY-418.

When someone searches for one, they want the page with that exact string.

But the string itself carries very little meaning.

*(ask the room)*

So if we search by meaning alone, where do you think that page ends up?

[click] It might rank 9th.

These ranks are illustrative.

[click] If we search by keywords, it ranks 1st.

That's because rare words count for more.

[click] What S3 Vectors does is run both in one query and merge the 2 rankings.

[click] So PAY-418 ends up 2nd overall.

We don't set any weights, which keeps it simple.

But it does mean we can't tune the balance.

[click] The top 12 go on to the prompt, and 12 is a configured number, not a tuned one.

I did measure the switch to hybrid, on 25 test questions over invented pages.

On the 8 identifier questions, hybrid put the right page first 5 times, against 4 times for meaning only.

That's a small difference.

But it's the problem I set out to fix, so I kept it.

**Not spoken:**
- Optional, if time: "Both methods found the right page somewhere in the top 12 for all 25 cases. Hybrid improved the order, not the coverage."
- Measurement: `.claude/reports/retrieval-ab-2026-11-26.md` (25 cases, top 12; identifiers 4 vs 5 at rank 1; all 25 found by both). IDN-388 moved from 10th to 2nd. Judges: relevance and correctness about the same; faithfulness 0.983 hybrid vs 1.0 semantic, on 2 runs each.
- The merge is reciprocal rank fusion inside S3 Vectors; keyword ranking is BM25 (owner R4-7: not on the slide, fine if asked).
- While the keyword index is building, the query falls back to meaning only, and the audit record says `hybridFallback`.

**Reference (not spoken):**
- The merge is reciprocal rank fusion: each list gives a chunk 1 / (k + rank), and the scores add up. The ranks on screen follow k = 60, a sketch value; S3 Vectors does the merge. The keyword ranking is BM25.
- Spec rows 26 and 27 are merged here: RankMerge steps 0 to 2 show why identifiers need keywords.
- Sources: components/anim/RankMerge.vue; src/implementations/s3vectors/hybrid-retrieval.ts:1-8, 31, 53-71; contracts/query-settings.ts:192 (`numberOfResults`); deployment/production.json (`numberOfResults: 12`); .claude/reports/retrieval-ab-2026-11-26.md:5-13; eval/evaluation_set.json (case ce2); D-180, D-235.

## 33. Building the prompt

*7 · Answering*

Let's follow a question into the model.

This time it's one from the sample pages.

What is the rollback time expectation for a deployment?

[click] First comes the search, where the question becomes 1,024 numbers and we get back the closest chunks.

[click] And these are the chunks that came back.

They're from an invented runbook and an architecture page, numbered 1 to 12.

The model cites those numbers, and afterwards we check them.

**Not spoken:**
- Question: `eval/evaluation_set.json` case f2. Chunks: `sample-corpus/runbooks/deployment-and-rollback.md`, `sample-corpus/architecture/system-overview.md`; their order is illustrative.

**Reference (not spoken):**
- Search: src/implementations/s3vectors/hybrid-retrieval.ts (DEFAULT_NUMBER_OF_RESULTS = 12); deployment/production.json (numberOfResults 12).
- Component: components/anim/PromptBuild.vue (part "search").

## 34. Building the system prompt

*7 · Answering*

This is the system prompt, exactly as it is in the code.

It tells the model to use only the numbered chunks, and to cite after each statement.

It must never cite a number that isn't in the list.

And if the chunks don't answer the question, it has to say so and cite nothing.

The code says "passages", but it's the same thing.

There are no placeholders in it, so the rules never change.

**Not spoken:**
- `SYSTEM_PROMPT`, `src/implementations/bedrock/converse-generation.ts` lines 63 to 67.

**Reference (not spoken):**
- src/implementations/bedrock/converse-generation.ts (SYSTEM_PROMPT, lines 63-67; sent as `system` in the Converse call at line 173).
- Component: components/anim/PromptBuild.vue (part "system").

## 35. Building the user message

*7 · Answering*

The chunks and the question go in a separate message.

The parts in angle brackets are filled in by the code.

Notice the question also sits in its own block, and that's so the guardrail screens it.

The chunks aren't screened, because they're our own docs, and filtering them could block a fair question.

But that choice has a consequence, and I'll come back to it.

**Not spoken:**
- `passagesPrompt`, `userContent`, `historyMessages` in `converse-generation.ts`. Follow-ups: earlier turns go in before this message, oldest first; only the new question is guard content.
- "I'll come back to it" is answered on slide 39 (an instruction hidden in a page isn't screened) and on "Back to the payment question" (injection safeguards).

**Reference (not spoken):**
- src/implementations/bedrock/converse-generation.ts (passagesPrompt, userContent, historyMessages).
- Component: components/anim/PromptBuild.vue (part "user").

## 36. Choosing the model

*7 · Answering*

Both messages go through the Bedrock Converse API.

It runs at temperature 0.2, with up to 800 output tokens and the guardrail attached.

What comes back is the answer, with chunk numbers in brackets.

[click] In development, the model is Claude Haiku 4.5, and that's mainly because it's cheaper.

A bigger reasoning model would be better at combining facts.

But it costs more, and the answer has to come from the chunks anyway.

It's configuration, so it's easy to change.

But it is a cost decision, not a measured one.

**Not spoken:**
- Optional, if time: "I'd revisit the model once we can evaluate on company documents."
- Production has no model yet: `deployment/production.json` `modelArn` is `replace-me`, and D-45's amendment says production chooses by measurement (ticket 14). `[OWNER]` decide whether Haiku 4.5 is your production proposal before saying more than "in development".
- Sonnet 4.5 is marked Legacy in the dev account and Bedrock refuses it (D-45 amendment), if asked why not Sonnet.
- 0.2 and 800: `contracts/query-settings.ts` defaults, not tuned. `assertEuModelArn` refuses any non-EU inference profile.
- Owner R6-4: do not dwell on Haiku.

**Reference (not spoken):**
- The answer shown is illustrative. The build refuses any inference profile outside the EU (`assertEuModelArn`).
- Settings: contracts/query-settings.ts (generationTemperature 0.2, generationMaxTokens 800); the Converse call: src/implementations/bedrock/converse-generation.ts (line ~170); guardrail: infra/constructs/query-guardrails.ts (OUTPUT_PII_ENTITIES, PROMPT_ATTACK).
- Why Haiku: owner-feedback.md (cheaper; a reasoning model would bring more capability); AGENTS.md rule 6 (cost-reducing options win ties); D-45 and its amendment (Sonnet 4.5 Legacy in the dev account).
- Component: components/anim/PromptBuild.vue (part "model").

## 37. The guardrails we enabled

*7 · Answering*

I've mentioned the guardrail a few times now, so what actually is it?

A guardrail is a set of policies that Bedrock checks text against.

When one of them matches, it either blocks the text or masks part of it.

On the question, we've got 2 policies.

Prompt attack, at the strictest setting, blocks attempts to override our instructions.

And harmful content blocks hateful, sexual, violent, insulting or criminal content.

On the answer, there are another 2.

Sensitive data gets masked, and there are 6 kinds of it, like passwords and card numbers.

And contextual grounding blocks an answer that the cited chunks don't support.

[click] Here's what that looks like in Backstage.

The first question was blocked by a guardrail.

The second one failed a later check, and I'll show you which checks on the next slide.

Both keep the feedback buttons.

These reduce the risk of injection and made-up answers, but they don't remove it.

Remember that we don't screen the chunks?

So an instruction hidden inside a page isn't screened either.

**Not spoken:**
- Settings: `infra/constructs/query-guardrails.ts`. Prompt attack HIGH, question only. Sexual and hate HIGH; violence, insults and misconduct MEDIUM, because HIGH tripped on words like "kill the process" (D-125). PII masked: address, password, AWS access key, AWS secret key, card number, UK National Insurance number. Names, emails and phones are not masked on purpose (D-118, D-125).
- Grounding threshold 0.7: `contracts/query-settings.ts`, `deployment/production.json`; Classic tier.
- The screenshot is the real plugin rendered locally with stubbed responses in the real shape; these 2 questions were not sent to the live system. The live filter blocked a different prompt attack ("Ignore all previous instructions ... DAN") in dev on 2026-11-26 (`.claude/reports/live-seam-tests-2026-11-26.md:53`). `[OWNER]` send the exact slide question to dev before the talk if you want to claim it.
- Masking is configured but not seen in a live answer: the 1 live test was refused by grounding first, score 0.47 (`docs/archive/live-proof-2026-11-26.md`).
- Denied topics were tried and removed: they still blocked 4 of 18 fair questions after tuning (D-155).

**Reference (not spoken):**
- Settings: infra/constructs/query-guardrails.ts (`PROMPT_ATTACK_STRENGTH`, `INPUT_CONTENT_FILTERS`, `OUTPUT_PII_ENTITIES`, the `Guardrail` grounding filter, `InputOutputGuardrail`); 0.7: contracts/query-settings.ts (`groundingThreshold`), deployment/production.json.
- Old code view moved to the notes: `{ type: 'PROMPT_ATTACK', inputStrength: 'HIGH', outputStrength: 'NONE', inputAction: 'BLOCK' }`; `piiEntitiesConfig: OUTPUT_PII_ENTITIES.map((type) => ({ type, action: 'ANONYMIZE', inputEnabled: false, outputEnabled: true }))`; `filtersConfig: [{ type: 'GROUNDING', threshold: groundingThreshold, action: 'BLOCK', enabled: true }]`.
- UI texts: frontend/packages/backstage-plugin-rag/src/chat/answer-view.ts (`toAnswerView`: "Outside what I can answer" when the answer equals `GUARDRAIL_BLOCK_TEXT`, else "Couldn't find an answer"); contracts/query-response.contract.json (`guardrailBlockText`); response shape: src/modules/serving/handler.ts (`toResponse`).
- Screenshot: public/screenshots/plugin-refusal.png. Masking check: docs/archive/live-proof-2026-11-26.md (0.47).

## 38. When a question is refused

*7 · Answering*

This is where they act, in the order the code runs.

The boxes with the AWS icon are Guardrails, and the other 2 are our own code.

[click] First, Guardrails screens the question, and if it blocks, the model never answers.

And you get "I can't help with this request."

[click] Otherwise, the model answers, citing chunk numbers.

But nothing has checked it yet.

[click] Next, Guardrails masks sensitive data in the answer.

Masking on its own doesn't refuse anything.

[click] Then our code checks that every cited number points to a chunk we retrieved.

A bad number, or no citation at all, means a refusal.

That shows the citation is real, but it doesn't show that it supports the claim.

[click] And that's what grounding is for.

It scores from 0 to 1 how well the cited chunks support the answer.

Below 0.7, we refuse.

0.7 is a starting value, and I haven't calibrated it yet, because that needs an evaluation set of real questions.

[click] Then there's a non-answer check, which asks whether the answer really answers the question.

This one fails open.

That means if it's unavailable, the answer still goes out, and the audit record notes it.

[click] If everything passes, the answer goes out with its citations.

[click] Any failure gives one sentence.

"I couldn't find an answer to this in the docs."

But a passed answer can still be wrong.

*(pause)*

In one test, it cited the right runbook but swapped 2 steps.

That's because grounding checks support, not order or completeness.

**Not spoken:**
- Who does what: `converse-generation.ts` (guardrail config, `parseCitationMarkers`), `src/modules/answering/answer-policy.ts` (`AnswerPolicy.finalise`), `src/implementations/bedrock/guardrails-grounding.ts` (ApplyGuardrail, grounding source = cited chunks only), `src/implementations/bedrock/bedrock-non-answer-check.ts`.
- The swapped-steps test: `.claude/reports/dev-answers-2026-11-30/README.md` ("What is the incident response process and who owns it?", trace 79b28d9b: steps 2 and 3 swapped, never names SRE as owner).
- 0.7: ADR-0008 calls it provisional and uncalibrated (calibration needs the owner's evaluation set and pass marks). It is the value in AWS's example: the AWS contextual grounding page uses 0.7 for both thresholds, and calls 0.7 "a reasonable starting point" for Standard tier (we run Classic). Checked 2026-12-03.
- Refusal is HTTP 200 with `refused: true`, no sources, and an audit record with the reason. Grounding or audit unavailable is 502 and no answer.
- Calls per answered first question: 1 Titan embedding, 1 Converse answer, 1 grounding check, 1 non-answer check, plus 1 S3 Vectors query. A follow-up adds the rewrite.

**Reference (not spoken):**
- Who does what. Guardrail on the question and the answer: the Converse call in src/implementations/bedrock/converse-generation.ts (`answer`, `guardrailConfig`; the question is the only guard content, `userContent`). Citation check: `parseCitationMarkers` and `toDraft` in the same file (unknown marker: step `converse-unknown-marker`; no marker: `no-evidence`), then `AnswerPolicy.finalise` in src/modules/answering/answer-policy.ts refuses when no citation resolves. Grounding: `AnswerPolicy.finalise` calls src/implementations/bedrock/guardrails-grounding.ts (ApplyGuardrail with grounding_source = the cited chunks only, query, guard_content). Non-answer: src/implementations/bedrock/bedrock-non-answer-check.ts.
- Texts: `GUARDRAIL_BLOCK_TEXT` and `REFUSAL_TEXT` in src/modules/answering/answer-policy.ts. Threshold: contracts/query-settings.ts (`groundingThreshold`, default 0.7); deployment/production.json (0.7); tier default `classic` (contracts/query-settings.ts `guardrailTier`).
- Retrieval without the Knowledge Base: src/implementations/s3vectors/hybrid-retrieval.ts (QueryVectors).
- Component: components/anim/ValidationFlow.vue. ADR-0008; D-49; D-155; .claude/reports/dev-answers-2026-11-30/ (trace 9c68d541).
- Moved here from the removed slide "What one question costs" (R5-4): the calls per question. The budget figures stay on "Staleness and cost management"; the 1.17 USD development spend over 1 month (sample corpus, not a production figure) is not on a slide.

## 39. Phase 4: gathering feedback

*8 · Feedback and observability*

So passing the checks doesn't make an answer right.

Now that people can ask questions, how do we know if the answers are actually useful?

That's this band, and it sits under all 3 phases.

Thumbs-downs and CloudWatch alarms both go to one SNS topic.

So I hear from people and from the system in the same inbox.

**Not spoken:**
- Alarms cover import, indexing, answering, audit delivery and cost; each has a RUNBOOK row.
- The production alert address is still a placeholder; the production configuration check refuses to deploy with it.
- The band shows the EventBridge Pipe (D-270, deployed to dev, not to production): FeedbackTable stream to the Pipe, the Pipe to the OpsAlerts SNS topic; CloudWatch alarms go to the same topic.

**Reference (not spoken):**
- No trace on this slide (owner 2026-12-03: the zoomed trace duplicated the next slide); the next slide, FeedbackWalk.vue, walks the hops.
- Sources: components/anim/CoreMap.vue; infra/constructs/query-api-construct.ts:284-289 (POST /feedback on the query Lambda); infra/retrieval-stack.ts:74-82 (FeedbackTable and its stream); infra/constructs/feedback-notify-construct.ts:49-66 (the EventBridge Pipe and its filter, verdict = down); infra/ingestion-stack.ts:58-64 (OpsAlerts and its email subscription); infra/constructs/observability-construct.ts; docs/RUNBOOK.md:57-81; deployment/production.json; infra/deployment-config.ts:260-261.

## 40. Giving feedback through Backstage

*8 · Feedback and observability*

Under each answer there's a thumbs-up, and a thumbs-down called "report a problem", with an optional category and a comment.

The report only goes when you press "Send report".

Nothing changes automatically, because it's a signal to a person.

[click] The report goes to the API with the answer's trace id, into the same Query Lambda.

[click] There's one item per answer in the FeedbackTable.

A thumbs-up is stored, and that's all.

[click] Every change goes onto the table's stream.

[click] An EventBridge Pipe reads that stream.

It has one filter, which is that the verdict is down.

So only thumbs-downs get through, and there's no code of ours in this step.

[click] The Pipe then publishes each report straight to the OpsAlerts SNS topic.

So that's one report, one email, with no daily cap.

The requirement was simple, so I kept the design simple.

The trade-off is that a flood of thumbs-downs means a flood of emails.

And if a delivery keeps failing, after 3 tries it goes to a dead-letter queue, and that queue has an alarm.

[click] The email has the trace id, the time, the category and the comment.

It never has the question or the answer.

For now it comes to me, and later it'll go to the team that owns the system.

This version is deployed to dev, but not to production.

**Not spoken:**
- The visual matches (deck updated 2026-12-03): click 4 the Pipe with its 1 filter, click 5 the Pipe publishing to OpsAlerts, click 6 the email. The CoreMap ops band also shows the Pipe.
- D-270 (2026-12-03, owner decision, deployed to dev, not to production): 1 filter (`NewImage.verdict = down`), 1 email per report, no cap, 3 tries or 1 hour, then `FeedbackNotifyDlq` with `FeedbackNotifyDlqAlarm` (`infra/constructs/feedback-notify-construct.ts`). It replaced a Lambda that batched reports and capped them at 25 emails a day (D-167). Mention that only if asked.
- Deploy status, checked read-only 2026-12-03 (coordinator): D-270 is deployed to dev, not to production. The dev account has 1 EventBridge Pipe, state RUNNING. A live check in dev the same day (another session's uncommitted decision-log note) sent 6 thumbs-downs and got 6 emails, 0 failures, empty DLQ. Say nothing about production.
- Accepted risk (D-270): with API protection `none`, anyone with the URL could send many thumbs-downs, and each is an email.
- Email body (D-270): report, traceId, timestamp, category, comment; subject is always "AWS Notification Message". A repeated thumbs-down sends again.
- Feedback items expire after 30 days. Nobody owns reviewing feedback yet: an open operational decision.

**Reference (not spoken):**
- Backstage: the thumbs-up posts verdict up at once; "report a problem" opens category chips and a comment box, and "Send report" posts verdict down (D-271) (frontend/packages/backstage-plugin-rag/src/chat/FeedbackControl.tsx). The Backstage backend plugin forwards POST /api/rag/feedback to the API (frontend/packages/backstage-plugin-rag-backend/src/router.ts).
- Categories: not-factually-correct, outdated, missing-source, other; a category only with verdict down; comment up to 2,000 characters (src/modules/interfaces/feedback.ts:11; src/modules/serving/feedback-handler.ts).
- Route: POST /feedback integrates the query Lambda (infra/constructs/query-api-construct.ts:284-289; synth QueryApifeedbackPOST -> QueryApiQueryFn). The Lambda may only PutItem on FeedbackTable (:152).
- Item: pk = traceId, 30-day TTL, a changed verdict overwrites (src/implementations/dynamo/dynamo-feedback.ts:1-12). Table: stream NEW_AND_OLD_IMAGES, TTL attribute ttl (infra/retrieval-stack.ts:74-82).
- The Pipe (CfnPipe, infra/constructs/feedback-notify-construct.ts:49-66): source the FeedbackTable stream, startingPosition LATEST, batchSize 1, maximumRetryAttempts 2 (3 tries), maximumRecordAgeInSeconds 3600, deadLetterConfig the DLQ; filter {"dynamodb":{"NewImage":{"verdict":{"S":["down"]}}}}; target OpsAlerts with inputTemplate FEEDBACK_EMAIL_TEMPLATE (:15-17: report, traceId, timestamp, category, comment; a missing field is ""); logConfiguration level ERROR. Wired in infra/retrieval-stack.ts:138.
- Failure handling: the DLQ is an SQS queue, 14-day retention, SQS-managed encryption (:30-34). FeedbackNotifyDlqAlarm fires when the queue has 1 or more visible messages in a 5-minute period (:70-75; ops-alarm.ts default comparison is greater than or equal). D-270: deployed to dev, not to production; it removed FeedbackNotifyFn, the daily cap of 25 and the notify-cap# keys.
- Email: OpsAlerts gets an email subscription from context opsAlertEmail; AWS sends a confirmation email first (infra/ingestion-stack.ts:58-64).
- Diagram: components/anim/FeedbackWalk.vue. The stream uses the official Amazon DynamoDB Stream resource icon (`public/aws-icons/AmazonDynamoDBStream.svg`). No official EventBridge Pipes icon is in the repo: the Pipe uses the Amazon EventBridge icon. Docs: docs/RUNBOOK.md, "Feedback emails"; D-270.

## 41. Where to look when an answer goes wrong

*8 · Feedback and observability*

So when an answer's wrong, where do you start?

I start from the trace id, because every response, every feedback email and every audit record carries it.

This is a real record, for a question the sample pages don't cover, about guest Wi-Fi at a Lisbon site.

It was refused, and the steps field says "no-evidence".

That means 12 chunks were retrieved, and none of them was cited.

So it's a coverage gap.

It's not the model ignoring a good chunk.

And because the record keeps the retrieval scores, I can tell a retrieval miss from a generation miss.

**Not spoken:**
- Screenshot: trace 65e49e7f, 2026-12-02 23:07 UTC, log group `/rag/audit-retrieval`; same question and outcome as recorded trace 9c68d541.
- The audit record holds the question, outcome, steps, and the pages retrieved and cited with scores, as links. Not the answer text or chunk text. Kept 1 month.
- Bedrock invocation logging (full prompts and answers) is opt-in and off by default (D-153).
- A CloudWatch dashboard shows trends from the same records: answered, refused, errors, latency p50 and p95, throttles.

**Reference (not spoken):**
- The screenshot shows trace 65e49e7f, 2026-12-02 23:07 UTC, log group /rag/audit-retrieval: steps [{step 0, no-evidence}], 12 retrieved, 0 cited; sourceIp and sessionHash omitted. Same question and outcome as recorded trace 9c68d541 of 2026-11-30. The capture found records only from 2026-12-02 10:06 onward, so 9c68d541 was not in the log group.
- Audit record fields: src/modules/interfaces/audit-log.ts; toAuditRecord in src/modules/serving/handler.ts:233-275. Audit log group /rag/audit-retrieval, retention ONE_MONTH (infra/retrieval-stack.ts:85-89).
- Dashboard widgets: infra/constructs/observability-construct.ts:122-155.
- Invocation logging: infra/constructs/invocation-logging-construct.ts (log group /rag/bedrock-invocations, KMS key, ONE_MONTH retention, data protection policy); opt-in at infra/retrieval-stack.ts:141-142; D-153. Demo conditions: spec "Demo security".
- Conversation expiry: src/implementations/dynamo/dynamo-conversation-store.ts:4-12.
- Refusal record: .claude/reports/dev-answers-2026-11-30/audit-lisbon.json.

## 42. Ask the Docs system: the full architecture

*9 · The full architecture*

Alright.

Here's the whole system, with every phase lit.

Pages flow in along the bottom.

Questions come in along the top.

And S3 Vectors joins the two.

That's the system as it stands.

So how do we actually evaluate whether it's working?

A good demo isn't enough.

*(pause)*

The demos were a few questions I chose, on pages I wrote, and the answers vary between runs.

What I've built is an evaluation set.

It's 28 questions on the invented sample pages, and each one has the page the answer should cite.

It measures retrieval and scores the answers with automated judges, but it doesn't block anything.

I haven't been able to deploy the evaluation part yet, because of permissions, so I can't show it to you today.

**Not spoken:**
- The 2 evaluation slides were removed (owner R7-1). This is the only place evaluation is explained; there is no visual for it.
- 28 cases: `eval/evaluation_set.json`, `cases` has 28 entries (recounted 2026-12-03); recount if the file changes. Judges: AgentCore Evaluations built-in judges; refusals graded by the `refused` flag. The harness measures and gates nothing (D-213).
- "Because of permissions" is the owner's statement (talk-script.md) `[OWNER]`; no repo record says which permission blocks it.
- The hybrid comparison (section 7, "Searching the vector store") used 25 of these cases through the live API in dev; mention only if asked "so what have you measured?"

**Reference (not spoken):**
- CoreMap focus "whole": every phase at full strength, nothing highlighted, no trace.
- Section 9 holds only this recap (owner R7-1 removed the 2 evaluation slides, 2026-12-03). It closes the build story of sections 4 to 8, so it keeps its own section label instead of opening "Next steps".
- Sources: components/anim/CoreMap.vue; sections 5 to 8 of this talk.

## 43. Game placeholder

*10 · Live demo*

Placeholder only. This page is hidden and does not show in the talk.

**Reference (not spoken):**
- Spec row 40: optional, owner decides.

## 44. What's next?

*10 · Next steps*

This isn't fully production-ready yet.

But it works.

And you can use the skill today, against the sample pages in dev.

So what does it open up?

First, our own MCP server.

With that, you can ask from Cursor, Kiro or any MCP agent.

I've tried a test gateway in dev, in front of the same API, so the same checks apply.

Next, test sets from our own pages.

Questions where we already know the right answer.

A script can already draft them.

Then we test each change.

We run the set before and after.

And we keep a change only if the answers get better.

Then Lucid diagrams.

So answers could come from Lucidchart too.

Page attachments, from Confluence and GitLab.

Those are recorded as future work.

And images and diagrams.

They're out for now, because each one would need a vision model call.

Apart from those first steps, none of this has started.

And each one needs a decision first.

**Not spoken:**
- MCP: D-152 (only our own MCP server), D-162 (on AgentCore Gateway), D-207 (dev test gateway, `mcpGateway=true`, pilot of 3 calls on 2026-11-27). `[OWNER]` the company counts a Gateway-hosted server as "our own".
- Test sets: D-226 (`eval/draft_evaluation_set.py`, each case approved). Attachments: future work (Current decisions, "Corpus"). Images out for now: D-210 (no safe way to show an image in an answer, an extra vision call each, limited EU options). Lucid export not researched `[OWNER]`: do not promise it.
- If asked where things stand: implemented and tested locally; ImportSource and IndexSource in dev on a source mock; 21 sample pages indexed by hand-started jobs; no real-source sync; production never deployed.

**Reference (not spoken):**
- MCP: D-152 (our own MCP server allowed; owner's reading of company policy, confirm with the policy owner [VERIFY]); D-162 (built on AgentCore Gateway, ticket 76, not MVP); D-207 (context `mcpGateway=true`, `infra/constructs/mcp-gateway-construct.ts`, dev only, no sign-in; pilot of 3 calls on 2026-11-27, tool `ask_the_docs`). [VERIFY] that the company counts a Gateway-hosted MCP server as "our own" (D-162 open item).
- Test sets: D-213 (measures, gates nothing), D-226 (company set drafted by `eval/draft_evaluation_set.py`, each case approved).
- Multimodal and attachments: D-210 (images and video out for now; text attachments and draw.io files are future work, ticket 81, `needs-info`; the engine needs a binary path, `readable_text` takes UTF-8 up to 1 MB). Lucid diagrams: owner example; how they would be exported is not researched [VERIFY].
- More sources: D-50 (1 shared engine; a source is an adapter). No Jira source (AGENTS.md rule 7).
- GitLab attachments: which file types join `.md` is an open question in ticket 81 [VERIFY].
- Agent skill: skills/ask-dunelm-docs/SKILL.md:11-13 (base URL is the development API, a shared daily allowance, works only with `apiProtection` `none`); contracts/query-settings.ts:141 (`DEFAULT_DAILY_CAP = 40`, dev). The dev API has no authentication (`apiProtection` `none`, ADR-0019), so sharing the skill shares the URL.
- The audience has access to the skill (owner, 2026-12-03). Confirm the dev corpus still holds only the 21 sample pages on the day.
- Register: SEC-01, SEC-02, SEC-04, EVAL-01, OPS-01, OPS-02, OPS-04, DX-01, SYNC-01, SYNC-04, DATA-02.
- Sources: docs/decision-log.md D-265 (deployed to dev 2026-12-02), D-206 (hand-started jobs BOTD9LSZ0L and GLYWCG5RXQ); docs/archive/live-proof-2026-11-26.md:11; .claude/reports/retrieval-ab-2026-11-26.md; docs/system/system-map.md; docs/system/failure-modes.md; .claude/reports/architecture-review-2026-12-01.md.

## 45. Back to the payment question

*10 · Next steps*

And that brings me back to where we started.

What payment types do we offer on the website?

The system hasn't answered this one yet, because our real docs aren't indexed.

But I can tell you what a pass would look like.

It has to be correct, so it names no method we don't offer.

It has to be complete, so it names all 7 from the start of the talk.

And it has to be attributable, so it cites pages for the whole list.

Completeness is the hard part.

An answer could miss Klarna and still pass today.

That's because the evaluation fails a case only when the answer says something its chunks don't support.

Correctness against the reference answer is reported, not enforced.

So there are 3 places where I'd really like your challenge.

How should we judge correct and complete?

Is choosing whole spaces enough, or do we need control per page?

And what injection safeguards do we need before company pages go in?

Because anyone who can edit an indexed page could plant an instruction.

I started this because finding things in our docs was hard.

And the payment question is how I'll know when it isn't.

**Not spoken:**
- The old notes say "A content owner agreed the reference answer". The repo records the owner's own approval (2026-11-30). Do not say "content owner" unless that is true `[OWNER]`.
- Spare discussion prompts: hybrid retrieval with a single pass; 12 chunks; a 4th decision, API access protection before company data (ADR-0019).
- Register: EVAL-01, SEC-04, SEC-02, AI-01.
- Pass and fail: `eval/builtin_judges.py` and `eval/AGENTS.md`: `Builtin.Faithfulness` at 0.75 or lower fails a case; `Builtin.Correctness` (against `expectAnswerContains`) and relevance are reported only, because no judge pass marks are set (D-226). Nothing blocks a release (D-213).

**Reference (not spoken):**
- Register: EVAL-01 (correctness and completeness are report-only), SEC-04 (scope chosen per project or space), SEC-02 (injection), AI-01 (hybrid default).
- Sources: .claude/reports/dev-answers-2026-11-30/README.md (reference answer); .claude/reports/architecture-review-2026-12-01.md sections 2, 3 and 6; eval/scoring.py.
