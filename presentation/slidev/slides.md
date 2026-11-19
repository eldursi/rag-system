---
theme: seriph
title: Ask the docs
info: |
  The rag-system: cited answers from approved GitLab and Confluence pages, on AWS Bedrock in eu-west-1.
  A 28-minute talk for engineers who may not know RAG yet. Facts as of 2026-11-18, with the code changes of 2026-11-19.
colorSchema: auto
aspectRatio: 16/9
canvasWidth: 980
transition: slide-left
duration: 28min
timer: countdown
routerMode: hash
background: ''
fonts:
  provider: none
  sans: Inter
  serif: Inter
  mono: Menlo
layout: cover
---

# Ask the docs: a service that answers questions from our GitLab and Confluence pages

Built on Amazon Bedrock and S3 Vectors, in the AWS Region eu-west-1

<div class="chips">
  <span class="chip">What RAG is</span>
  <span class="chip">What we built</span>
  <span class="chip">What we considered</span>
  <span class="chip">What comes next</span>
</div>

<!--
[min 0.5] Good morning. This talk is about a small service that answers questions from our own documentation and shows where each answer came from.
It has 4 parts: what retrieval-augmented generation is, for anyone who has not met it yet; what we built; the decisions we made on the way; and what comes next.
Interrupt me at any time. The considerations are slides 18 to 22.
-->

---

# A language model does not know our internal pages

<div class="problem">
  <div class="pr"><span class="pi">1</span>Trained on public text, up to a fixed date</div>
  <div class="pr"><span class="pi">2</span>It has never read our GitLab or Confluence pages</div>
  <div class="pr"><span class="pi">3</span>It may still answer, confidently and wrongly</div>
</div>

<!--
[min 1.5] Start with the problem. A large language model, the kind of model behind a chat assistant, learned from a large set of public text that stops at a fixed date.
It has never seen our runbooks, our handbook or our design pages. If you ask it about our on-call process, it does not know.
Worse, it may still write an answer that sounds right. AWS calls this out first in its own explanation: the model "can give false answers" (AWS, "What is RAG?", checked 2026-11-18, https://aws.amazon.com/what-is/retrieval-augmented-generation/).
Source of this framing: docs/research/rag-talks-and-aws-diagram-style-2026-11-18.md, section 1.
-->

---

# Retrieval-augmented generation works in 3 steps: index, retrieve, generate

<MiniFlow :numbered="false" :width="880" :items="[
  { name: 'Index', icon: 's3', lines: ['cut pages into chunks', 'store each as a vector'] },
  { name: 'Retrieve', icon: 's3vectors', lines: ['find the chunks', 'closest to the question'] },
  { name: 'Generate', icon: 'kb', lines: ['the model answers', 'only from chunks'] },
]" />

<p class="def">A <b>vector</b> is a list of numbers that stands for the meaning of a passage.</p>

<!--
[min 3] Retrieval-augmented generation, RAG for short, fixes the problem without training the model. We look up the right passages first, then give them to the model with the question.
Step 1, index: done ahead of time, and again when pages change. We cut each page into chunks, short passages of about 512 tokens. An embedding model turns each chunk into a vector, a list of numbers that stands for its meaning; texts with similar meaning get similar vectors. We store the vectors in a vector store.
Step 2, retrieve: for each question, we turn the question into a vector too, and find the chunks whose vectors are closest. That is semantic search: search by meaning, not by exact words.
Step 3, generate: we send the question and those chunks to the model, and tell it to answer only from them.
The model learns nothing from our pages. Delete a page, and after the next sync it can no longer be cited.
This is the order AWS uses in the Prescriptive Guidance and the Bedrock User Guide: prepare once, then search, add to the prompt, generate (research note, section 1.10).
-->

---

# Each answer cites its sources, the service can refuse, and you can ask a follow-up

<div class="cite">
  <img src="/ui-answer.png" alt="The chat UI with 2 turns: a question and its answer with 1 citation link, then a follow-up question, and a New conversation button" />
  <div class="cite-pts">
    <p><b>Citation:</b> each answer links to the pages it used.</p>
    <p><b>Refusal:</b> no supporting passage, no answer.</p>
    <p><b>Follow-up:</b> the next question continues the conversation.</p>
  </div>
</div>

<!--
[min 4] Two more ideas complete RAG.
Citations: because the model only saw the passages we gave it, we know where each statement came from. Every answer links to its source pages, so a reader can open the page and check. On the screenshot, each answer shows a citation card with only the title as a link, and the age of the index: "Index updated 3 hours ago". The card has no snippet, no date and no badges: the owner wanted the link and nothing else (D-119).
Refusal: when no passage supports an answer, the service says "I couldn't find a grounded answer in the docs." and shows no citations. A refusal is a normal response, HTTP 200 with refused set to true (FR-2, docs/requirements.md).
Follow-ups (D-120, ticket 70): the next question continues the conversation. A conversation is a Bedrock session: Bedrock creates the session id on the first answer, the browser sends it back on the next question in the header x-rag-session-id, and Bedrock reads the earlier turns inside the same RetrieveAndGenerate call. So "who owns the communications?" is understood as a follow-up. The "New conversation" button forgets the thread and starts fresh. Honest limits: the thread lives in memory in the browser tab, so a reload ends it; we have not yet verified how long Bedrock keeps a session (AWS re:Post says 24 hours, the API reference is silent), which needs a dev deploy; a short follow-up may be refused more often, because the grounding check sees the follow-up as typed (to be measured in the eval). The screenshot is the real chat component against a stub API, made on 2026-11-19; it is not a live answer.
Why this matters: an engineer can trust a cited answer only because the service is also willing to say no.
-->

---
transition: fade
---

# This is the system we built on AWS, in eu-west-1

<ArchDiagram scene="full" />

<!--
[min 5.5] Here is the whole system on one picture, in the style of the AWS architecture blog. Take a moment; the next 4 slides walk through it.
Left, outside AWS: Backstage, our developer portal, where an employee asks; and GitLab and Confluence, where the pages live.
Inside AWS, everything is in 1 Region, eu-west-1, in 2 CDK stacks: RagRetrievalStack and RagIngestionStack.
The blue arrows, numbered 1 to 7, are the question path: it answers 1 question in a few seconds.
The green arrows, lettered A to F, are the sync path: it refreshes the pages twice a day.
The 2 paths meet in 2 places: DynamoDB, which holds the daily cap, the pause switch, the leases and the watermarks, and the Bedrock Knowledge Base.
There is no server and no container: API Gateway, Lambda, Step Functions and managed services only (docs/system/architecture.md, section 5).
-->

---
transition: fade
clicks: 3
---

# A question first passes the pause switch and the cap

<ArchDiagram scene="ask1" :step="$clicks" />

<!--
[min 6.5] 3 clicks. The same diagram; the outlined part is what I am talking about.
Click 1: an employee asks in Backstage. The Backstage backend plugin checks the sign-in and sends POST /query with the question, an idempotency key, only a SHA-256 hash of the user (D-93) and, on a follow-up, the session id (D-120). Bad JSON, empty text or more than 4000 characters gets a 400 before any paid work (FR-22).
Click 2: one Lambda function handles every question (D-53).
Click 3: before any paid call, the Lambda reads 2 things in DynamoDB. Is the service paused by an operator? Then 503. Is the daily cap of questions reached? Then 429 until 00:00 UTC. The cap check and the counter increase are 1 DynamoDB transaction, so 2 questions at the cap cannot both pass (D-105). If DynamoDB is down, no answer and no spend (NFR-7).
-->

---
transition: fade
clicks: 4
---

# Bedrock writes the answer and a guardrail checks it

<ArchDiagram scene="ask2" :step="$clicks" />

<!--
[min 8] 4 clicks. Only now does the request cost money.
Click 1, step 4: 1 Bedrock call, RetrieveAndGenerate. It retrieves and generates in 1 managed call. A guardrail, a set of safety checks that Bedrock runs, screens the question inside this call; a prompt attack is refused here in about 1 second (latencyMs 990, deploy 9 addendum).
Click 2, step 5: on a follow-up, Bedrock first reads the earlier turns of the session (D-120). Then it turns the question into a vector, finds the 12 closest chunks in S3 Vectors, drops pages marked deprecated, and Claude Haiku 4.5 writes a draft with citations.
Click 3, step 6: the Lambda sends the sources, the question and the draft to the second guardrail, the grounding check. It scores how well the passages support the answer. Below 0.7, the user gets the refusal. This is the only answer check (AnswerPolicy.finalise, D-49).
Click 4, step 7: the answer goes back with its citations, the index age, a traceId and the session id for the next question. One audit record per request is written first; if that write fails, the user gets an error, not the answer (NFR-5).
Live on 2026-11-18: a grounded question got 1 citation; "What is the capital of France?" was refused (verification 2.2 and 2.3).
-->

---
transition: fade
clicks: 3
---

# Twice a day, the sync copies only the pages that changed

<ArchDiagram scene="sync1" :step="$clicks" />

<!--
[min 9] 3 clicks. Now the green path, the sync.
Click 1, step A: 2 EventBridge rules start the Step Functions workflow at 03:00 and 15:00 UTC. For each source, the exporter first takes a lease: a lock with an expiry time, so only 1 run writes a source at a time (FR-15).
Click 2, step B: the exporter asks the source only for what changed since the last good run: GitLab compares commits, Confluence compares page versions (D-77). The next 2 slides show each connection.
Click 3, step C: it writes only the changed pages to the S3 bucket, each with a small JSON metadata file next to it. A deleted page is marked deleted. A listing error stops the run before anything is marked deleted, so a GitLab outage cannot empty the index (D-74).
-->

---
transition: fade
clicks: 4
---

# The Knowledge Base turns the changed pages into vectors

<ArchDiagram scene="sync2" :step="$clicks" />

<!--
[min 10] 4 clicks.
Click 1, step D: the workflow starts a Knowledge Base ingestion job. Bedrock cuts each new page into chunks of 512 tokens with 20% overlap and embeds them with Titan Text Embeddings V2, 1024 numbers per vector. Both settings are one-way doors: changing them rebuilds the index (D-22).
Click 2, step E: the vectors land in the S3 Vectors index. Live, the seed corpus indexed 11 of 11 documents (live proof).
Click 3, step F: only a complete run without errors moves the watermark, the time of the last good sync, and releases the lease, in 1 DynamoDB transaction. Every answer shows the index age and warns after 48 hours (D-75).
Click 4: the whole picture again. The 2 paths meet in DynamoDB and in the Knowledge Base, and nowhere else.
-->

---

# The GitLab exporter reads only Markdown files in the projects we list

<MiniFlow :width="880" :items="[
  { name: 'GitLab', ext: true, lines: ['listed projects', 'listed folders'] },
  { name: 'Exporter', icon: 'lambda', lines: ['Python Lambda', 'read_api token'] },
  { name: 'S3 bucket', icon: 's3', lines: ['changed .md files', '+ 1 metadata file'] },
]" />

<div class="facts">
  <p><b>Token:</b> read_api, kept in Secrets Manager</p>
  <p><b>Change-only:</b> compare the last synced commit with the newest one</p>
</div>

<!--
[min 11] How we connect to GitLab. Source: ingestion/gitlab_export/gitlab_client.py and docs/13_connecting_data_sources.md.
Arrow 1: the exporter calls the GitLab REST API, version 4, with a personal access token that has only the read_api scope. read_repository is not enough: it cannot list a project's files. The token lives in AWS Secrets Manager; rotating it needs no redeploy.
What it reads: only the projects listed in deployment/production.json (gitlabProjects), and optionally only some folders. No list means nothing is read: closed by default (ADR-0010). Only .md files, up to 1 MB each (D-11). At company size the list is 960 projects, about 47 KB. A Lambda allows 4 KB for all its environment variables, so the list ships as a bundled JSON file in the deploy package, not as an environment variable (D-121).
Change-only: 2 calls read the project's newest commit. If it equals the last synced commit, the project costs nothing more. Otherwise the compare API lists the changed files, and only those are fetched. If the compare fails, it walks the whole file tree instead.
Arrow 2: each changed file goes to S3 with a metadata file. Front matter can declare identifiers, such as a service name or an error code; those go to an exact-lookup table in DynamoDB.
Today the token belongs to a person. A service account is on the next-steps slide.
-->

---

# The Confluence exporter reads only the spaces we list and hides deprecated pages

<MiniFlow :width="880" :items="[
  { name: 'Confluence', ext: true, lines: ['listed spaces', 'current pages'] },
  { name: 'Exporter', icon: 'lambda', lines: ['Python Lambda', 'scoped token'] },
  { name: 'S3 bucket', icon: 's3', lines: ['changed page text', '+ 1 metadata file'] },
]" />

<div class="facts">
  <p><b>Token:</b> scoped to read:space and read:page</p>
  <p><b>Label <code>deprecated</code>:</b> the page stays out of answers</p>
</div>

<!--
[min 12] How we connect to Confluence. Source: ingestion/confluence_export/confluence_client.py.
Arrow 1: the exporter calls the Confluence Cloud REST API, version 2. It uses a scoped API token with 2 read scopes, read:space:confluence and read:page:confluence, sent as Basic auth through the Atlassian API gateway. That exact form is still [VERIFY] at the first live run.
What it reads: only the spaces listed in deployment/production.json (confluenceSpaces); no space means the exporter refuses to run. It lists the current pages of each space without their bodies, then fetches only pages whose version number changed.
Labels: a page labelled deprecated is still exported, but its metadata marks it deprecated, and the retrieval filter drops it from every answer. Adding a label does not change the page version, so the exporter reads the space's labels on every run (D-101).
Arrow 2: the page text goes to S3 as Markdown with its metadata file.
The 127 spaces use the same bundled-file route as the GitLab list (D-121). The Confluence branch does not exist yet in dev: no space and no token were configured (verification 6b).
-->

---
transition: fade
---

# Every sync run goes through these states

<StateMachine />

<!--
[min 13.5] This is the whole sync workflow, Step Functions, drawn again so you can read every state. It is the GitLab branch in full; the Confluence branch is the same 15 states with the suffix -confluence, shown as 1 box. Source: the synthesized RagIngestionStack template, table in presentation/slidev/sync-states-notes.md.
A task box does work, a tinted box is a choice, a red dot means: on an error, go to part 5. "Next source" means the branch is over and the run moves on.
Part 1: Start, then Export. The exporter takes the lease and writes the changes. SourceOwned asks: does another run hold the lease? If yes, NotifyConflict tells ops and we skip the source.
Part 2: the Knowledge Base job. Start it, wait 60 seconds, read its status, and loop while it runs.
Part 3: the commit. If the export read every file, commit the watermark, then publish a metric.
Part 4: an incomplete export. Tell ops, keep the old watermark, release the lease.
Part 5: the failure path. Notify, release the lease, mark the source failed.
Part 6: the Confluence branch, then AnyBranchFailed decides how the whole run ends.
The next 2 slides go through these parts one at a time.
-->

---
transition: fade
clicks: 3
---

# This is the path of a run that succeeds

<StateMachine :focus="[[1, 2, 3], [1], [2], [3]][$clicks]" />

<!--
[min 14.5] 3 clicks, about 20 seconds each.
Click 1, part 1: EventBridge starts this Standard workflow at 03:00 and 15:00 UTC. Export runs the exporter Lambda: it leases the source for 4 hours, the same as the execution timeout, and writes only changed files. It saves progress per project or space and stops before its 15-minute limit, so a big first sync continues next run (D-96). Export is never retried: a retry could write twice.
Click 2, part 2: StartIngestionJob starts the Bedrock job with a token tied to this execution, so a retry cannot start a second paid job (D-13). WaitIngestion waits 60 seconds; GetIngestionJob reads the status; IngestionDone loops while it runs. Only COMPLETE with 0 failed documents goes on (D-27).
Click 3, part 3: ExportComplete asks: did the exporter read every file? If yes, CommitSource writes the watermark and deletes the lease in 1 DynamoDB transaction. If this run lost its lease, the commit is refused: live, a second owner got LeaseLost. PublishWatermark then sends a CloudWatch metric; the freshness alarm watches for its silence (D-40).
-->

---
transition: fade
clicks: 3
---

# Every other path tells us and releases the lease

<StateMachine :focus="[[4, 5, 6], [4], [5], [6]][$clicks]" />

<!--
[min 15.5] 3 clicks.
Click 1, part 4: the export was incomplete, for example it ran out of time. NotifyIncomplete tells ops, the old watermark stays, and ReleaseLock deletes the lease, but only if this execution still owns it (D-70). The run still counts as a success.
Click 2, part 5: any red-dot state that fails lands here. NotifyFailure sends the error to the ops topic. ReleaseLockOnFailure frees the lease, so the next run is not locked out for 4 hours. MarkFailed records the failure and hands on to the next source. Live, a sync with no token went Export, NotifyFailure, ReleaseLockOnFailure, SyncFailed, and the lease was released (live proof).
Click 3, part 6: the Confluence branch runs the same way, so a GitLab outage does not stop the Confluence refresh (D-98). At the end, AnyBranchFailed fails the whole execution if any source failed, so the SyncFailedExecutionsAlarm still fires.
Part 1's other exit, NotifyConflict, is the same idea: another run holds the lease, so we skip and say so.
-->

---

# The system prompt tells the model to use only the passages and cite them

```ts
// src/adapters/bedrock/converse-generation.ts
const SYSTEM_PROMPT =
  'You answer questions about internal engineering documentation. ' +
  'Use only the numbered passages you are given. After each ' +
  'statement, cite the passage it comes from with its number in ' +
  'square brackets, ... Do not cite a number that is not in the ' +
  'list. If the passages do not answer the question, say so and ' +
  'cite nothing.';
```

<div class="callouts">
  <p><span class="cn">1</span>Live today: Bedrock's built-in prompt</p>
  <p><span class="cn">2</span>A custom prompt needs <code>$search_results$</code> and <code>$output_format_instructions$</code></p>
  <p><span class="cn">3</span>This prompt: the Converse path, switched off</p>
</div>

<!--
[min 16.5] A system prompt is the instruction text the model reads before the question.
Callout 1: in production we send no prompt of our own. deployment/production.json sets generationPromptTemplate to "off", so RetrieveAndGenerate uses Bedrock's default knowledge-base prompt, which also tells the model to answer from the search results. Why: on the first deploy, 2026-07-28, a custom template returned citations with empty references, and every answer refused (src/adapters/bedrock/s3-vectors-retrieval.ts).
Callout 2: Bedrock fills a template at run time. $search_results$ is where the retrieved chunks go, and AWS says that without $output_format_instructions$ "the response won't contain citations" (Bedrock User Guide, kb-test-config.html, checked 2026-11-18). The deploy refuses a custom template that lacks either (D-58).
Callout 3: the prompt on screen is the one we wrote, word for word, for the second path: Retrieve, then the Converse API with our own citation parser. It is built and off behind generationPath until a measured comparison decides (D-100, ticket 21). The "..." hides 1 clause: "one number per bracket, for example [1] or [2][3]".
-->

---

# A guardrail is a set of checks that Bedrock runs on the question and on the answer

<div class="policies">
  <div class="pol on"><b>Content filters</b><span>hate, violence, prompt attack</span><em>question</em></div>
  <div class="pol"><b>Denied topics</b><span>subjects to refuse</span><em>not used</em></div>
  <div class="pol"><b>Word filters</b><span>blocked words</span><em>not used</em></div>
  <div class="pol on"><b>Sensitive information</b><span>block or mask PII</span><em>answer</em></div>
  <div class="pol on"><b>Contextual grounding</b><span>answer supported by sources?</span><em>answer</em></div>
  <div class="pol"><b>Automated Reasoning</b><span>logic rules</span><em>not used</em></div>
</div>

<!--
[min 17.5] Bedrock Guardrails is a managed service of configurable safety checks. AWS: it helps "detect and filter undesirable content and protect sensitive information that might be present in user inputs or model responses" (Bedrock User Guide, guardrails.html, checked 2026-11-18).
It works in 2 passes. First it checks the input, the question. If a policy intervenes, it returns a blocked message you configure and the model is never called, so there is no model charge. If the input passes, it checks the output, the model's answer, and blocks it or masks parts of it (guardrails-how.html).
The 6 policy types: content filters, for harmful categories and prompt attacks, an attempt to make the model ignore its instructions; denied topics; word filters; sensitive information filters for PII, personal data such as emails, phone numbers or keys, which they block or replace with a tag such as {EMAIL}; contextual grounding, which scores whether the answer is supported by the sources and relevant to the question; and Automated Reasoning checks, which only report.
The 3 outlined types are the ones we run. Next slide: how.
-->

---
clicks: 3
---

# We run 2 guardrails, and the user sees a refusal when either one stops an answer

<MiniFlow :width="900" :focus="[[], [0, 1], [3], [4]][$clicks]" :items="[
  { name: 'Question', ext: true, lines: ['from Backstage'] },
  { name: 'Guardrail 1', icon: 'guardrails', lines: ['prompt attack', '5 content filters'] },
  { name: 'Haiku 4.5', icon: 'kb', lines: ['writes the draft'] },
  { name: 'Guardrail 1', icon: 'guardrails', lines: ['masks 9 types', 'of personal data'] },
  { name: 'Guardrail 2', icon: 'guardrails', lines: ['grounding check', 'score 0.7 or more'] },
]" />

<p class="refusal">Stopped? The user sees <b>"I couldn't find a grounded answer in the docs."</b> and no citations.</p>

<!--
[min 18.5] 3 clicks. Source: infra/constructs/query-api-construct.ts; decisions D-49, D-99, D-108.
Click 1, guardrail 1 on the question: rag-input-output-guardrail rides inside the RetrieveAndGenerate call. It blocks prompt attacks at HIGH strength, plus 5 content categories: sexual, violence, hate, insults and misconduct. When it blocks, Bedrock returns "This request cannot be processed." with nothing to cite, and our Answer policy turns that into the refusal. The audit trace records it as guardrail-intervened/input (D-108).
Click 2, the same guardrail on the answer: it masks 9 types of personal data: email, phone, address, password, username, AWS access key, AWS secret key, card number and UK national insurance number, with a tag such as {EMAIL}. Names are not masked: our team names are also first names, so the mask turned them into {NAME} (D-118, owner decision). The corpus is internal pages that every employee can read, so a name in an answer leaks nothing new. The answer still goes out, masked. It does not content-filter the answer: the answer comes from our approved pages.
Click 3, guardrail 2: rag-grounding-guardrail has 1 filter, GROUNDING at 0.7, action BLOCK. AnswerPolicy.finalise calls it once per answer through ApplyGuardrail with all 3 inputs: the sources, the question and the answer. Below 0.7: the refusal. It is the only grounding check; an earlier design ran it twice, and we removed the copy (D-49).
Both guardrails were READY in the live check (deploy 9 addendum, check 3). Open: 0.7 is not calibrated yet; that needs the golden set (ADR-0008).
-->

---
clicks: 3
---

# Consideration 1: the knowledge base

<p class="chose">We chose our own Knowledge Base, with the vectors in S3 Vectors.</p>

<div class="opts tight">
  <div v-click class="opt lose" :class="{ decided: $clicks >= 3 }"><b><img src="/icons/kb.svg" /> Managed KB</b><span>AWS picks the store; no GitLab connector</span><em>Rejected</em></div>
  <div v-click class="opt win" :class="{ decided: $clicks >= 3 }"><b><img src="/icons/s3vectors.svg" /> Our own KB</b><span>In the EU, cents a month</span><em>Chosen</em></div>
  <div v-click class="opt lose" :class="{ decided: $clicks >= 3 }"><b>No KB at all</b><span>The most code to own</span><em>Rejected</em></div>
</div>

<!--
[min 19.5] A knowledge base, in Bedrock, is the managed part that does indexing and retrieval for you.
Click 1: we started in June on a Bedrock Managed Knowledge Base. AWS runs the vector store and offers native connectors. It was fast: live on 2026-06-23, 10 of 10 documents indexed (ADR-0011 update). But we cannot choose its store, Bedrock has no GitLab connector, and its Confluence connector could not do our change-only sync or hide a deprecated page (managed-services review, item 6).
Click 2: in July the owner chose a classic Knowledge Base that we own, on S3 Vectors, for the lowest running cost and full control (ADR-0015, ADR-0017; reconfirmed in D-52). The price: we write our own exporters (consideration 5).
Click 3: no Knowledge Base at all, our own pipeline straight into S3 Vectors, was rejected: the most code to own, and it reopens solved problems (ADR-0015). The old Managed KB code is deleted (D-109).
-->

---
clicks: 4
---

# Consideration 2: the vector store and the type of search

<p class="chose">We chose S3 Vectors: semantic search only, no keyword search.</p>

<div class="opts tight four">
  <div v-click class="opt win" :class="{ decided: $clicks >= 4 }"><b><img src="/icons/s3vectors.svg" /> S3 Vectors</b><span>Semantic only, cents a month</span><em>Chosen</em></div>
  <div v-click class="opt lose" :class="{ decided: $clicks >= 4 }"><b>OpenSearch Serverless</b><span>Hybrid, billed every hour</span><em>Rejected</em></div>
  <div v-click class="opt lose" :class="{ decided: $clicks >= 4 }"><b>Aurora pgvector</b><span>Hybrid, a database to run</span><em>Rejected</em></div>
  <div v-click class="opt lose" :class="{ decided: $clicks >= 4 }"><b>MongoDB Atlas</b><span>Hybrid, a third party</span><em>Rejected</em></div>
</div>

<!--
[min 20.5] Semantic search finds passages by meaning: "how do I page the on-call" finds "escalation process". Hybrid search runs a keyword search and a semantic search together and merges the results. Hybrid matters for exact strings such as an error code, because a vector matches meaning, not spelling.
Click 1: S3 Vectors. AWS runs it in eu-west-1, and at our size it costs cents to a few dollars a month (ADR-0017). It is semantic only. Our exact index: Titan Text Embeddings V2, 1024 dimensions, cosine distance, top 12 results, index mode ENHANCED (live, D-106).
Click 2: OpenSearch Serverless gives hybrid search but bills by the hour even when idle (architecture.md section 6, decision 1).
Click 3: Aurora PostgreSQL with pgvector: hybrid in Bedrock, but a cost floor and a database to operate (ADR-0015).
Click 4: MongoDB Atlas: hybrid, but a dedicated cluster that runs all the time, about 60 USD a month and up [VERIFY], and a third-party processor for the EU rule.
Bedrock supports hybrid search only on RDS, OpenSearch Serverless and MongoDB Atlas. Our answer to exact identifiers: an exact-lookup table in DynamoDB, filled from GitLab front matter, plus metadata filters. We revisit if the golden set shows identifier questions failing (alternatives-and-cost.md).
-->

---
clicks: 3
---

# Consideration 3: the generation call and the model

<p class="chose">We chose RetrieveAndGenerate on Claude Haiku 4.5.</p>

<div class="opts tight">
  <div v-click class="opt win" :class="{ decided: $clicks >= 3 }"><b>RetrieveAndGenerate</b><span>1 call, citations built in</span><em>Chosen</em></div>
  <div v-click class="opt lose" :class="{ decided: $clicks >= 3 }"><b>Retrieve + Converse</b><span>Our own citation parser</span><em>Off</em></div>
  <div v-click class="opt win" :class="{ decided: $clicks >= 3 }"><b>Haiku 4.5, eu.</b><span>Sonnet 4.5 is Legacy</span><em>Active</em></div>
</div>

<!--
[min 21.5] Click 1: RetrieveAndGenerate searches the Knowledge Base and writes the answer with citations in 1 managed call. It is the live default (GENERATION_PATH retrieve-and-generate).
Click 2: the Converse path: Retrieve, an optional rerank in eu-central-1, then the Converse API with the system prompt from slide 15 and our own citation parser. Built and off (D-100); ticket 21 decides it on the golden set, or we delete it.
Click 3: the first dev deploy on 2026-11-18 called Sonnet 4.5 and got "This Model is marked by provider as Legacy" (D-86). We moved to Claude Haiku 4.5 through an EU inference profile, which keeps every call inside 6 EU Regions. CDK creates that profile with the project tag, so model spend reaches the budget (D-56, D-107). The model is configuration: no model ID in code (AGENTS.md rule 2).
-->

---
clicks: 4
---

# Consideration 4: cost

<p class="chose">About 77 USD a month at 9,000 questions, priced on 2026-11-18.</p>

<div class="opts tight four">
  <div v-click class="opt win" :class="{ decided: $clicks >= 4 }"><b>Daily cap</b><span>Then HTTP 429 until midnight UTC</span><em>10</em></div>
  <div v-click class="opt win" :class="{ decided: $clicks >= 4 }"><b>Monthly budget</b><span>Turns answering off</span><em>$50</em></div>
  <div v-click class="opt win" :class="{ decided: $clicks >= 4 }"><b>Alerts</b><span>Daily budget, cost anomaly</span><em>$20 · $10</em></div>
  <div v-click class="opt lose" :class="{ decided: $clicks >= 4 }"><b>Cost tag</b><span>Not active in Billing yet</span><em>Open</em></div>
</div>

<!--
[min 22.5] The estimate: docs/system/alternatives-and-cost.md, "The cost model", pricing research of 2026-11-18. 9,000 questions a month is 100 users asking 3 a day. On Haiku 4.5 at list price, 1 USD in and 5 USD out per million tokens, with 6,000 input and 500 output tokens per question, that is about 77 USD a month. The Bedrock EU price is [VERIFY]. At the default cap of 10 a day, it is about 2.55 USD a month.
Click 1: the daily cap, 10 questions for the whole organisation, then 429 until 00:00 UTC. Live, it blocked past 10 (live proof).
Click 2: a 50 USD monthly budget, filtered on the project cost tag, trips a kill switch in DynamoDB that turns answering off (D-84).
Click 3: a 20 USD daily budget and a 10 USD cost-anomaly monitor only send email.
Click 4, the open problem: the budgets count only spend with the project tag, and on 2026-11-18 that tag was not active in Billing, so both budgets read 0 (ticket 63). Until someone activates it, the 50 USD stop cannot fire.
-->

---
clicks: 3
---

# Consideration 5: how the pages reach the index

<p class="chose">We chose our own exporters on a schedule, twice a day.</p>

<div class="opts tight">
  <div v-click class="opt win" :class="{ decided: $clicks >= 3 }"><b><img src="/icons/lambda.svg" /> Own exporters</b><span>1 engine, 2 adapters</span><em>Chosen</em></div>
  <div v-click class="opt lose" :class="{ decided: $clicks >= 3 }"><b>Webhooks</b><span>A public route into the system</span><em>Rejected</em></div>
  <div v-click class="opt lose" :class="{ decided: $clicks >= 3 }"><b>Native connectors</b><span>None for GitLab</span><em>Rejected</em></div>
</div>

<!--
[min 23.5] This follows from consideration 1: with our own Knowledge Base, we load it ourselves.
Click 1: GitLab and Confluence share 1 engine, ingestion/common/engine.py; each source is an adapter with 2 operations, list changes and fetch (D-50). A batch twice a day, at 03:00 and 15:00 UTC, means 1 missed run still leaves the index under 24 hours old, inside the 48-hour warning (D-39). The owner's bar is 1 update a day.
Click 2: webhooks would update within minutes, but they need a public route into the system and add a GitLab Premium dependency. Nobody asked for minutes.
Click 3: on our Knowledge Base type, the Confluence connector works only with OpenSearch Serverless, and since 2026-09-30 no new one can be created. Bedrock has no GitLab connector at all (managed-services review, item 6). Our engine also does what connectors do not document: stop on a listing error, keep an unreadable space, honour the deprecated label (D-74, D-101).
Scale: the sync redesign (ticket 69, design 69 v3) is being sized for 960 GitLab projects and 127 Confluence spaces, with batches inside 1 run. It is a design under review, not built: today's exporter is the one on the earlier slides.
-->

---

# The evidence: 835 tests pass, and 10 of 14 live checks passed

<div class="stats">
  <div class="stat"><strong>835</strong><span>tests passed</span><small>verification, check 10a</small></div>
  <div class="stat"><strong>111</strong><span>failure modes listed</span><small>failure-modes.md</small></div>
  <div class="stat"><strong>10/14</strong><span>live checks passed</span><small>verification, deploy 8</small></div>
  <div class="stat"><strong>11/11</strong><span>seed pages indexed</span><small>live proof</small></div>
</div>

<!--
[min 24.5] 4 numbers, each with its source.
835: pnpm run check printed "Tests 835 passed | 1 todo" (docs/verification-2026-11-18.md, check 10a).
111: docs/system/failure-modes.md lists 111 ways the system can fail, each with its blast radius, how we detect it and a probe (counted 2026-11-18).
10 of 14: the live verification of deploy 8: 10 passed, 0 failed, 4 not proven; the deploy 9 addendum then passed 5 of 5.
11 of 11: the first ingestion job indexed every seed document (docs/live-proof-2026-11-18.md).
-->

---

# Today the system runs in a dev account, with test pages

<div class="now">
  <div class="col yes"><h3>Proven live</h3><p>Cited answers and refusals</p><p>Daily cap, pause, audit log</p><p>Failed sync cleans up</p></div>
  <div class="col no"><h3>Not proven yet</h3><p>A real GitLab or Confluence sync</p><p>A real Backstage host</p><p>The budget stop</p></div>
</div>

<!--
[min 25.5] The honest state on 2026-11-18.
What runs where: both stacks run in a development AWS account in eu-west-1, deployed from a laptop with scripts/deploy-dev.sh. The corpus is 11 seed documents. The GitLab source is a placeholder project with no real token, and no Confluence space is configured. The API is public with no authentication, an owner-accepted risk (ADR-0019).
Proven live (docs/live-proof-2026-11-18.md): a grounded question gets a cited answer, an off-topic one is refused, the cap answers 429 past 10, the pause answers 503, every request is audited, and a failed sync released its lease.
Not proven: follow-up questions on a deployed account (the code and tests exist, D-120; the session lifetime and the stale-id error need a dev deploy), a real GitLab or Confluence sync, a real Backstage host, the secret-header mode, the budget breaker firing, alert email delivery, a GitLab CI run, tagged spend, and the golden set.
-->

---

# Next: secure the endpoint, measure quality and move to company accounts

<div class="road">
  <div class="ritem"><span class="n">1</span><span>Secure the endpoint</span><span class="tag">built, off</span></div>
  <div class="ritem"><span class="n">2</span><span>Evals on a golden set of questions</span><span class="tag">needs answers</span></div>
  <div class="ritem"><span class="n">3</span><span>Service accounts: GitLab, Confluence, Jira</span><span class="tag">platform team</span></div>
  <div class="ritem"><span class="n">4</span><span>A company AWS account, then the first real sync</span><span class="tag">platform team</span></div>
</div>

<!--
[min 26.5] The next weeks.
1, secure the endpoint. Today anyone with the URL can ask. The secret-header mode is built (ADR-0020): the Backstage backend adds a shared secret, and the Lambda refuses any other caller with 403. The company deploy turns it on with apiProtection in deployment/production.json. Proper per-user authentication, for example signed requests from Backstage, needs a new design and an ADR.
2, evals: an evaluation measures answer quality on a fixed list of questions with approved answers, the golden set. It calibrates the 0.7 grounding threshold and decides the Converse comparison (ADR-0008, ticket 13). It will also show whether follow-up questions are refused more often than first questions (D-120). The harness exists in eval/; the approved answers do not.
3 and 4: I leave at the end of the year. Today the tokens and the AWS account are personal. With the platform team: service accounts for GitLab, Confluence and Jira, so no token belongs to a person, and a separate company AWS account owned by the platform team. DEPLOYER.md is the 1-page guide for that deploy. Then the first sync of real company pages.
-->

---

# Later: more sources, images, team opt-in and agentic RAG

<div class="road">
  <div class="ritem"><span class="n">1</span><span>Lucid, SharePoint and Jira as sources</span><span class="tag">not researched</span></div>
  <div class="ritem"><span class="n">2</span><span>Images and architecture diagrams</span><span class="tag">spike first</span></div>
  <div class="ritem"><span class="n">3</span><span>Teams add their own GitLab group</span><span class="tag">proposal</span></div>
  <div class="ritem"><span class="n">4</span><span>Agentic RAG: plan, search, check</span><span class="tag">experiment</span></div>
</div>

<!--
[min 27.5] Later, in the owner's order.
1, sources. Each new source is 1 adapter on the shared engine plus its own construct (D-50, AGENTS.md "Ingestion"). Lucid and SharePoint are not researched yet: no ticket, no API study. Jira was removed on 2026-11-18 (D-47): a public, unauthenticated read would bypass the rule that we index only pages every employee may read (ADR-0010); it comes back with a service account and per-user access.
2, images: today the corpus is text only (D-71). A spike first: image parsing and a multimodal embedding model in eu-west-1, quality on 10 real diagrams, cost, and the one-way door of a new embedding model (ticket 62).
3, group discovery: design 57 v3, a proposal. The config lists GitLab groups, and a repo joins when its catalog-info.yaml has the annotation rag.internal/rag-index: "true" (ticket 57).
4, agentic RAG: the model plans several steps and calls tools, for example searching GitLab, Confluence and Jira for 1 question, or rewriting the query before it refuses. Every step is another paid call and another way to fail, so it starts as an experiment behind a switch, inside the same cap and the same grounding check. AgentCore in eu-west-1 is [VERIFY].
-->

---
layout: center
---

# Questions

<p class="small">Docs: docs/index.md · Decisions: docs/decision-log.md · Q&A: presentation/qa-prep.md</p>

<!--
[min 28] Thank you. Which of these decisions would you challenge?
The hardest questions and short answers are in presentation/qa-prep.md.
-->
