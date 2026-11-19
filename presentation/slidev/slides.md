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
Interrupt me at any time. The considerations are slides 20 to 24.
-->

---
clicks: 3
---

# A model alone guesses; with RAG, it reads our pages first

<RagCompare :step="$clicks" />

<p class="def">Like an exam: closed book on the left, open book on the right.</p>

<!--
[min 1.5] 3 clicks. Start with the problem, then 1 picture for the whole idea.
A large language model is the kind of model behind a chat assistant. It learned from public text up to a fixed date. It has never read our runbooks or our design pages.
Click 1, left, closed book: we ask "Who owns incident response?". The model answers from memory. It may still write an answer that sounds right. The answer on the left is an illustration, not a real model output. AWS names this risk: "Presenting false information when it does not have the answer". Source: AWS, "What is RAG?", in docs/research/rag-talks-and-aws-diagram-style-2026-11-18.md, section 1.1.
Click 2, right, open book: retrieval-augmented generation, RAG for short. Step 1, the system finds the closest passages in our pages. Step 2, it gives them to the model with the question. Step 3, the model answers from them and names the page. The right-hand answer is the real one from our seed pages: the SRE team (sample-corpus/runbooks/incident-response.md).
Click 3, both again: the only change is the search before the model. The model learns nothing. It reads the pages again for each question. Delete a page, and after the next sync it can no longer be cited.
The exam analogy is from IBM Research, 2023, and MongoDB (docs/research/rag-intro-explainers-2026-11-19.md, sections 1.1 and 1.7).
-->

---
clicks: 3
---

# RAG has 2 phases: index the pages, then answer each question

<RagPhases :step="$clicks" />

<!--
[min 2.5] 3 clicks. Newcomers often mix up these 2 phases, so I draw them as 2 rows.
Click 1, the green row, index. This runs ahead of time, and again after each sync. A: we cut each page into chunks, short passages of about 512 tokens with 20% overlap (D-22). B: an embedding model turns each chunk into a list of numbers that stands for its meaning; we use Titan Text Embeddings V2, 1024 numbers (D-106). C: we store the numbers, the vectors, in a vector store, S3 Vectors.
Click 2, the blue row, ask. This runs for each question, in seconds. 1: the question comes in. 2: we turn it into numbers too, and find the 12 chunks closest to it in the same store. 3: the model reads the question and those chunks and writes the answer with citations.
Click 3, both rows: the dashed line is the link. The ask row searches the store that the index row fills. Keep the colours in mind. On the architecture diagram, green is the sync and blue is the question, with the same letters and numbers.
The Bedrock User Guide and LangChain also draw these 2 phases apart. Source: docs/research/rag-intro-explainers-2026-11-19.md, section 3, point 3.
-->

---
clicks: 2
---

# An embedding turns each chunk into a point; similar meaning sits close together

<EmbeddingMap :step="$clicks" />

<!--
[min 3.5] 2 clicks. This is the part people find hardest, so here is a picture.
Left: 1 page, the Incident Response Runbook, cut into chunks. The split here shows the idea. The seed pages are short, so a real seed page may be 1 chunk of 512 tokens (D-22).
Each chunk becomes a point on a map. Chunks about incidents sit together. Chunks about onboarding, data rules or deploys sit far away. The positions are drawn by hand to teach the idea. A real vector has 1024 numbers, not 2 (D-106).
Click 1: the question becomes a point on the same map. It lands among the incident chunks.
Click 2: the nearest points are the passages the model gets. We take the 12 nearest, by cosine distance (D-106). This is semantic search: search by meaning, not by the same words.
For the experts: meaning is not spelling. An exact code such as AUTH-4031 can miss. Consideration 2 covers how we handle that.
The map idea is from the Google Machine Learning Crash Course (docs/research/rag-intro-explainers-2026-11-19.md, section 1.8).
-->

---
clicks: 5
---

# This is 1 question from start to finish

<WorkedExample :step="$clicks" />

<!--
[min 4.75] 5 clicks. 1 real question, asked live on 2026-11-18 (docs/verification-2026-11-18.md, check 2.2).
Click 1: the question, as typed: "What is the incident response process and who owns it?"
Click 2: the closest chunks. 2 come from the current runbook: the escalation path and the owner. A third is close in meaning too: the legacy runbook, which says the Platform Operations team. That page has deprecated set to true in its metadata, so the retrieval filter drops it (D-25, ADR-0010; sample-corpus/runbooks/incident-response-legacy.md). Search alone would have found it. The filter stops a wrong owner.
Click 3: what the model gets. The question, the numbered passages and the rule: use only these passages and cite them. Today that rule is Bedrock's default knowledge-base prompt (slide 17).
Click 4: the live answer, word for word with 2 cuts: "The incident response process follows a structured escalation path. ... The incident response process is owned by the SRE team." It cites 1 page, the Incident Response Runbook.
Click 5, the whole row again. In our system, the search, the prompt and the answer are 1 Bedrock call, RetrieveAndGenerate. It is the live default (consideration 3). The architecture slides show where it runs.
-->

---

# We retrieve passages; we do not fine-tune the model or paste in every page

<div class="opts">
  <div class="opt lose decided"><b>Fine-tune the model</b><span>Retrain for each change; no page to cite</span><em>No</em></div>
  <div class="opt lose decided"><b>Paste in every page</b><span>Too big for 1 call; each question pays for all</span><em>No</em></div>
  <div class="opt win decided"><b>Retrieve 12 chunks</b><span>Fresh after each sync; cites its pages</span><em>Chosen</em></div>
</div>

<!--
[min 5.25] 1 line each, for those who know RAG already.
Fine-tuning trains the model on our pages. Every change would need a new training run, and a trained fact has no page to cite. Pinecone, IBM and MongoDB make the same point (docs/research/rag-intro-explainers-2026-11-19.md, sections 1.3, 1.6 and 1.7). The AWS Well-Architected review records "No fine-tuning" (docs/aws-best-practices-2026-11-18.md, GENOPS05).
Pasting every page into the prompt: the target is 960 GitLab projects and 127 Confluence spaces (D-121). My estimate: this does not fit 1 model call. Every question would also pay to read all of it. The cost model assumes about 6,000 input tokens per question (docs/system/alternatives-and-cost.md). Long inputs also hurt: models miss facts in the middle of a long input. Source: Liu et al., "Lost in the Middle", 2023, research note section 1.9.
Retrieval reads only the 12 closest chunks, sees a change after the next sync, and can cite each page.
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
[min 6] Two more ideas complete RAG.
Citations: every answer links to its supporting pages, so a reader can open a page and check. The links are per answer, not per statement. The grounding check can refuse an answer that the passages do not support. On the screenshot, each answer shows a citation card with only the title as a link, and the age of the index: "Index updated 3 hours ago". The card has no snippet, no date and no badges: the owner wanted the link and nothing else (D-119).
Refusal: when no passage supports an answer, the service says "I couldn't find a grounded answer in the docs." and shows no citations. A refusal is a normal response, HTTP 200 with refused set to true (FR-2, docs/requirements.md).
Follow-ups (D-120, ticket 70): the next question continues the conversation. A conversation is a Bedrock session: Bedrock creates the session id on the first answer, the browser sends it back on the next question in the header x-rag-session-id, and Bedrock reads the earlier turns inside the same RetrieveAndGenerate call. So "who owns the communications?" is understood as a follow-up. The "New conversation" button forgets the thread and starts fresh. Honest limits: the thread lives in memory in the browser tab, so a reload ends it; deploy 11 (2026-11-19, dev, mode none) showed that follow-ups and the stale-session restart work, but we have not measured how long Bedrock keeps a session (AWS re:Post says 24 hours, the API reference is silent), and the secret-header session binding is not yet run live (docs/owner-checklist.md rows 8.2 to 8.5); a short follow-up may be refused more often, because the grounding check sees the follow-up as typed (to be measured in the eval). The screenshot is the real chat component against a stub API, made on 2026-11-19; it is not a live answer.
Why this matters: an engineer can trust a cited answer only because the service is also willing to say no.
-->

---
transition: fade
---

# This is the system we built on AWS, in eu-west-1

<ArchDiagram scene="full" />

<!--
[min 7] Here is the whole system on one picture, in the style of the AWS architecture blog. Take a moment; the next 4 slides walk through it.
Left, outside AWS: Backstage, our developer portal, where an employee asks; and GitLab and Confluence, where the pages live.
Inside AWS, everything is in 1 Region, eu-west-1, in 2 CDK stacks: RagRetrievalStack and RagIngestionStack.
The blue arrows, numbered 1 to 7, are the question path: it answers 1 question in a few seconds.
The green arrows, lettered A to F, are the sync path: it refreshes the pages twice a day.
The 2 paths meet in 2 places: DynamoDB, which holds the daily cap, the pause switch, the source locks and the watermarks, and the Bedrock Knowledge Base.
There is no server and no container: API Gateway, Lambda, Step Functions and managed services only (docs/system/architecture.md, section 5).
-->

---
transition: fade
clicks: 3
---

# A question first passes the pause switch and the cap

<ArchDiagram scene="ask1" :step="$clicks" />

<!--
[min 8] 3 clicks. The same diagram; the outlined part is what I am talking about.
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
[min 9.25] 4 clicks. Only now does the request cost money.
This is the blue row of slide 3, and the worked example of slide 5, on the real services.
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
[min 10] 3 clicks. Now the green path, the sync: the green row of slide 3.
Click 1, step A: 2 EventBridge rules start the Step Functions workflow at 03:00 and 15:00 UTC. For each source, the exporter first takes a lock on it. The lock has an expiry time, so only 1 run writes a source at a time (FR-15).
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
[min 11] 4 clicks.
Click 1, step D: the workflow starts a Knowledge Base ingestion job. Bedrock cuts each new page into chunks of 512 tokens with 20% overlap and embeds them with Titan Text Embeddings V2, 1024 numbers per vector. Both settings are one-way doors: changing them rebuilds the index (D-22).
Click 2, step E: the vectors land in the S3 Vectors index. Live, the seed corpus indexed 11 of 11 documents (live proof).
Click 3, step F: only a complete export with a finished KB job commits the watermark (a source can still be recorded as partial), the time of the last good sync, and releases the lock, in 1 DynamoDB transaction. Every answer shows the index age and warns after 48 hours (D-75).
Click 4: the whole picture again. The 2 paths meet in DynamoDB and in the Knowledge Base, and nowhere else.
-->

---

# The exporters read only the GitLab projects and the Confluence spaces we list

<div class="flows">
<MiniFlow :width="760" :items="[
  { name: 'GitLab', ext: true, lines: ['listed projects', '.md files only'] },
  { name: 'Exporter', icon: 'lambda', lines: ['read_api token', 'changed commits'] },
  { name: 'S3 bucket', icon: 's3', lines: ['changed pages', '+ 1 metadata file'] },
]" />
<MiniFlow :width="760" :items="[
  { name: 'Confluence', ext: true, lines: ['listed spaces', 'current pages'] },
  { name: 'Exporter', icon: 'lambda', lines: ['scoped token', 'changed versions'] },
  { name: 'S3 bucket', icon: 's3', lines: ['changed pages', 'deprecated label'] },
]" />
</div>

<!--
[min 12] 2 rows, 1 per source. Both exporters are Python Lambdas on 1 shared engine (D-50).
Top row, GitLab. Source: ingestion/gitlab_export/gitlab_client.py and docs/13_connecting_data_sources.md.
Arrow 1: the GitLab REST API, version 4, with a personal access token that has only the read_api scope; read_repository cannot list a project's files. The token is in AWS Secrets Manager; rotating it needs no redeploy.
It reads only the projects listed in deployment/production.json (gitlabProjects). No list means nothing is read: closed by default (ADR-0010). Only .md files, up to 1 MB each (D-11).
Change-only: if the newest commit equals the last synced commit, the project costs nothing more. Otherwise the compare API lists the changed files, and only those are fetched.
Bottom row, Confluence. Source: ingestion/confluence_export/confluence_client.py.
Arrow 1: the Confluence Cloud REST API, version 2, with a scoped API token: read:space:confluence and read:page:confluence. The exact auth form is still [VERIFY] at the first live run.
It reads only the listed spaces (confluenceSpaces), and fetches only pages whose version number changed.
A page labelled deprecated is still exported. Its metadata marks it deprecated, and the retrieval filter drops it from every answer, like the legacy runbook of slide 5. A label does not change the page version, so the exporter reads the labels on every run (D-101).
Arrow 2, both rows: each changed page goes to S3 with a metadata file.
At company size: 960 projects and 127 spaces. A Lambda allows 4 KB for all its environment variables, so the lists ship as bundled JSON files (D-121).
Today the GitLab token belongs to a person, and no Confluence space or token is configured in dev (verification 6b). Service accounts are on the next-steps slide.
-->

---
transition: fade
---

# Every sync run goes through these states

<StateMachine />

<!--
[min 13] This is the whole sync workflow, Step Functions, drawn again so you can read every state. It is the GitLab branch in full; the Confluence branch is the same 15 states with the suffix -confluence, shown as 1 box. Source: the synthesized RagIngestionStack template, table in presentation/slidev/sync-states-notes.md.
A task box does work, a tinted box is a choice, a red dot means: on an error, go to part 5. "Next source" means the branch is over and the run moves on.
Part 1: Start, then Export. The exporter takes the source lock and writes the changes. SourceOwned asks: does another run hold the lock? If yes, NotifyConflict tells ops and we skip the source.
Part 2: the Knowledge Base job. Start it, wait 60 seconds, read its status, and loop while it runs.
Part 3: the commit. If the export read every file, commit the watermark, then publish a metric.
Part 4: an incomplete export. Tell ops, keep the old watermark, release the lock.
Part 5: the failure path. Notify, release the lock, mark the source failed.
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
[min 14] 3 clicks, about 20 seconds each.
Click 1, part 1: EventBridge starts this Standard workflow at 03:00 and 15:00 UTC. Export runs the exporter Lambda: it locks the source for 4 hours, the same as the execution timeout, and writes only changed files. It saves progress per project or space and stops before its 15-minute limit, so a big first sync continues next run (D-96). Export is never retried: a retry could write twice.
Click 2, part 2: StartIngestionJob starts the Bedrock job with a token tied to this execution, so a retry cannot start a second paid job (D-13). WaitIngestion waits 60 seconds; GetIngestionJob reads the status; IngestionDone loops while it runs. Only COMPLETE with 0 failed documents goes on (D-27).
Click 3, part 3: ExportComplete asks: did the exporter read every file? If yes, CommitSource writes the watermark and deletes the lock in 1 DynamoDB transaction. If this run lost its lock, the commit is refused: live, a second owner got the error LeaseLost, the code's old name for a lost lock. PublishWatermark then sends a CloudWatch metric; the freshness alarm watches for its silence (D-40).
-->

---
transition: fade
clicks: 3
---

# Every other path tells us and releases the lock

<StateMachine :focus="[[4, 5, 6], [4], [5], [6]][$clicks]" />

<!--
[min 15] 3 clicks.
Click 1, part 4: the export was incomplete, for example it ran out of time. NotifyIncomplete tells ops, the old watermark stays, and ReleaseLock deletes the lock, but only if this execution still owns it (D-70). The run still counts as a success.
Click 2, part 5: any red-dot state that fails lands here. NotifyFailure sends the error to the ops topic. ReleaseLockOnFailure frees the lock, so the next run is not locked out for 4 hours. MarkFailed records the failure and hands on to the next source. Live, a sync with no token went Export, NotifyFailure, ReleaseLockOnFailure, SyncFailed, and the lock was released (live proof).
Click 3, part 6: the Confluence branch runs the same way, so a GitLab outage does not stop the Confluence refresh (D-98). At the end, AnyBranchFailed fails the whole execution if any source failed, so the SyncFailedExecutionsAlarm still fires.
Part 1's other exit, NotifyConflict, is the same idea: another run holds the lock, so we skip and say so.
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
[min 16] A system prompt is the instruction text the model reads before the question.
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
[min 17] Bedrock Guardrails is a managed service of configurable safety checks. AWS: it helps "detect and filter undesirable content and protect sensitive information that might be present in user inputs or model responses" (Bedrock User Guide, guardrails.html, checked 2026-11-18).
It works in 2 passes. First it checks the input, the question. If a policy intervenes, it returns a blocked message you configure and the model is never called, so there is no model charge. If the input passes, it checks the output, the model's answer, and blocks it or masks parts of it (guardrails-how.html).
The 6 policy types: content filters, for harmful categories and prompt attacks, an attempt to make the model ignore its instructions; denied topics; word filters; sensitive information filters for PII, personal data such as addresses, passwords or keys, which they block or replace with a tag such as {PASSWORD}; contextual grounding, which scores whether the answer is supported by the sources and relevant to the question; and Automated Reasoning checks, which only report.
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
  { name: 'Guardrail 1', icon: 'guardrails', lines: ['masks 6 types', 'such as AWS keys'] },
  { name: 'Guardrail 2', icon: 'guardrails', lines: ['grounding check', 'score 0.7 or more'] },
]" />

<p class="refusal">Stopped? The user sees <b>"I couldn't find a grounded answer in the docs."</b> and no citations.</p>

<p class="small center">From the next deploy (D-125): email, phone and username unmasked; 3 content filters at MEDIUM.</p>

<!--
[min 18] 3 clicks. Source: infra/constructs/query-api-construct.ts; decisions D-49, D-99, D-108, D-118 and D-125. The slide shows the settings from the next deploy. D-125 is an owner decision of 2026-11-19, built and tested, not deployed as of 2026-11-19 (docs/decision-log.md, D-125).
Click 1, guardrail 1 on the question: rag-input-output-guardrail rides inside the RetrieveAndGenerate call. It blocks prompt attacks at HIGH strength, plus 5 content categories. From the next deploy: sexual and hate stay HIGH; violence, insults and misconduct drop to MEDIUM, because HIGH can block normal ops words such as "kill the process" (D-125). Until then, deploy 11 runs all 6 filters at HIGH. When it blocks, Bedrock returns "This request cannot be processed." with nothing to cite, and our Answer policy turns that into the refusal. The audit trace records it as guardrail-intervened/input (D-108).
Click 2, the same guardrail on the answer. From the next deploy it masks 6 types of data: address, password, AWS access key, AWS secret key, card number and UK national insurance number, with a tag such as {PASSWORD}. Email, phone and username are no longer masked: people ask the docs who to contact (D-125). Names were already unmasked: our team names are also first names, so the mask turned them into {NAME} (D-118). The corpus is internal pages that every employee can read, so a contact detail in an answer leaks nothing new. Until the next deploy, deploy 11 masks 9 types, including email, phone and username. The answer still goes out, masked. It does not content-filter the answer: the answer comes from our approved pages.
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
[min 19] A knowledge base, in Bedrock, is the managed part that does indexing and retrieval for you.
Click 1: we started in June on a Bedrock Managed Knowledge Base. AWS runs the vector store and offers native connectors. It was fast: live on 2026-06-23, 10 of 10 documents indexed (ADR-0011 update). But we cannot choose its store, Bedrock has no GitLab connector, and its Confluence connector could not do our change-only sync or hide a deprecated page (managed-services review, item 6).
Click 2: in July the owner chose a classic Knowledge Base that we own, on S3 Vectors, for low storage cost and full control (ADR-0015, ADR-0017; reconfirmed in D-52). At Haiku 4.5 prices our generation costs more than the Managed KB (77 USD against 59 USD a month at 9,000 questions, alternatives-and-cost.md); the owner accepted that. The price: we write our own exporters (consideration 5).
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
[min 20] Semantic search finds passages by meaning: "how do I page the on-call" finds "escalation process". Hybrid search runs a keyword search and a semantic search together and merges the results. Hybrid matters for exact strings such as an error code, because a vector matches meaning, not spelling.
Click 1: S3 Vectors. AWS runs it in eu-west-1, and at our size it costs cents to a few dollars a month (ADR-0017). It is semantic only. Our exact index: Titan Text Embeddings V2, 1024 dimensions, cosine distance, top 12 results, index mode ENHANCED (live, D-106).
Click 2: OpenSearch Serverless gives hybrid search but bills by the hour even when idle (architecture.md section 6, decision 1).
Click 3: Aurora PostgreSQL with pgvector: hybrid in Bedrock, but a cost floor and a database to operate (ADR-0015).
Click 4: MongoDB Atlas: hybrid, but a dedicated cluster that runs all the time, about 60 USD a month and up [VERIFY], and a third-party processor for the EU rule.
Bedrock supports hybrid search only on RDS, OpenSearch Serverless and MongoDB Atlas. For exact identifiers, an exact-lookup table in DynamoDB, filled from GitLab front matter, adds optional related links next to the answer. It does not change retrieval or generation, so identifier retrieval quality is an evaluation risk. We revisit if the golden set shows identifier questions failing (alternatives-and-cost.md).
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
[min 21] Click 1: RetrieveAndGenerate searches the Knowledge Base and writes the answer with citations in 1 managed call. It is the live default (GENERATION_PATH retrieve-and-generate).
Click 2: the Converse path: Retrieve, an optional rerank in eu-central-1, then the Converse API with the system prompt from slide 17 and our own citation parser. Built and off (D-100); ticket 21 decides it on the golden set, or we delete it.
Click 3: the first dev deploy on 2026-11-18 called Sonnet 4.5 and got "This Model is marked by provider as Legacy" (D-86). We moved to Claude Haiku 4.5 through an EU inference profile, which keeps every call inside the 8 European Regions that infra/model-residency.ts allows (eu-west-1, eu-west-2, eu-west-3, eu-central-1, eu-central-2, eu-north-1, eu-south-1, eu-south-2). London and Zurich are European but not EU. CDK creates that profile with the project tag, so model spend reaches the budget (D-56, D-107). The model is configuration: no model ID in code (AGENTS.md rule 2).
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
[min 22] The estimate: docs/system/alternatives-and-cost.md, "The cost model", pricing research of 2026-11-18. 9,000 questions a month is 100 users asking 3 a day. On Haiku 4.5 at list price, 1 USD in and 5 USD out per million tokens, with 6,000 input and 500 output tokens per question, that is about 77 USD a month. The Bedrock EU price is [VERIFY]. At the default cap of 10 a day, it is about 2.55 USD a month.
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
[min 23] This follows from consideration 1: with our own Knowledge Base, we load it ourselves.
Click 1: GitLab and Confluence share 1 engine, ingestion/common/engine.py; each source is an adapter with 2 operations, list changes and fetch (D-50). A batch twice a day, at 03:00 and 15:00 UTC, means 1 missed run still leaves the index under 24 hours old, inside the 48-hour warning (D-39). The owner's bar is 1 update a day.
Click 2: webhooks would update within minutes, but they need a public route into the system and add a GitLab Premium dependency. Nobody asked for minutes.
Click 3: on our Knowledge Base type, the Confluence connector works only with OpenSearch Serverless, and since 2026-09-30 no new one can be created. Bedrock has no GitLab connector at all (managed-services review, item 6). Our engine also does what connectors do not document: stop on a listing error, keep an unreadable space, honour the deprecated label (D-74, D-101).
Scale: the sync redesign (ticket 69, design 69 v3) is being sized for 960 GitLab projects and 127 Confluence spaces, with batches inside 1 run. It is a design under review, not built: today's exporter is the one on the earlier slides.
-->

---

# The evidence: 835 tests and 10 of 14 live checks passed on 2026-11-18, in a dev account

<div class="stats compact">
  <div class="stat"><strong>835</strong><span>tests passed</span><small>verification, check 10a</small></div>
  <div class="stat"><strong>111</strong><span>failure modes listed</span><small>failure-modes.md</small></div>
  <div class="stat"><strong>10/14</strong><span>live checks passed</span><small>verification, deploy 8</small></div>
  <div class="stat"><strong>11/11</strong><span>seed pages indexed</span><small>live proof</small></div>
</div>

<div class="now compact">
  <div class="col yes"><h3>Proven live</h3><p>Cited answers and refusals</p><p>Daily cap, pause, audit log</p><p>Failed sync cleans up</p></div>
  <div class="col no"><h3>Not proven yet</h3><p>A real GitLab or Confluence sync</p><p>A real Backstage host</p><p>The budget stop</p></div>
</div>

<!--
[min 24.5] 4 numbers, each with its source, then the honest state on 2026-11-18.
835: pnpm run check printed "Tests 835 passed | 1 todo" (docs/verification-2026-11-18.md, check 10a).
111: docs/system/failure-modes.md lists 111 ways the system can fail, each with its blast radius, how we detect it and a probe (counted 2026-11-18).
10 of 14: the live verification of deploy 8: 10 passed, 0 failed, 4 not proven; the deploy 9 addendum then passed 5 of 5.
11 of 11: the first ingestion job indexed every seed document (docs/live-proof-2026-11-18.md).
Where it runs: both stacks run in a development AWS account in eu-west-1, deployed from a laptop with scripts/deploy-dev.sh. The corpus is 11 seed documents. The GitLab source is a placeholder project with no real token, and no Confluence space is configured. The API is public with no authentication, an owner-accepted risk (ADR-0019).
Proven live (docs/live-proof-2026-11-18.md): a grounded question gets a cited answer, an off-topic one is refused, the cap answers 429 past 10, the pause answers 503, every request is audited, and a failed sync released its lock.
Follow-ups: deploy 11 on 2026-11-19 showed that follow-ups and the stale-session restart work in dev mode none (D-120, owner-checklist rows 8.2 and 8.3). Not proven: the Bedrock session lifetime and the secret-header session binding, a real GitLab or Confluence sync, a real Backstage host, the secret-header mode, the budget breaker firing, alert email delivery, a GitLab CI run, tagged spend, the golden set, and the D-125 guardrail settings.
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
[min 25.75] The next weeks.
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
[min 27] Later, in the owner's order.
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
