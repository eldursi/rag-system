---
theme: seriph
title: Ask the docs
info: |
  The rag-system: cited answers from approved GitLab and Confluence pages, on AWS Bedrock in the EU (the stacks in eu-west-1).
  A 28-minute talk for engineers who may not know RAG yet: about 25 minutes of slides and a live demo, then questions on the summary slide.
  Updated 2026-11-26. Each fact carries its date in the notes: the live checks of 2026-11-18, the dev deploys of 2026-11-25 and the live tests of 2026-11-26. The sync (design 69 Shape C, D-133) is in dev since 2026-11-25. ExportAll ran once there on 2026-11-26 and took the failure path (GitLab token 401); IngestAll has not run yet. Since D-180 (2026-11-26) the answer path is Converse with hybrid search on S3 Vectors; RetrieveAndGenerate is the rollback. 7 backup slides follow the summary, after a divider.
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

# Ask the docs

1 question in Backstage, an answer with links to our GitLab and Confluence pages

<!--
[min 0.5]
Say:
Good morning. We have a lot of internal docs, and they are hard to find.
This talk is about a small service that answers questions from those docs.
Each answer links to the pages it used.
It has 5 parts: our docs today, RAG, what we built, the choices we made, and a demo with what comes next.
If you know RAG already, the design starts in about 8 minutes. Interrupt me at any time.

Sources:
The service runs in the AWS Region eu-west-1 (docs/system/architecture.md, section 5).
The problem statement is the owner's (2026-11-19).
-->

---
clicks: 3
---

# Our docs live in 3 tools, with 3 search boxes

<DocsToday :step="$clicks" />

<!--
[min 1.75] 3 clicks.
Say:
This is the problem we started from.
Our docs live in 3 tools: Backstage TechDocs, GitLab and Confluence.
Our lists name 960 GitLab projects and 127 Confluence spaces. Today we index none of them.
TechDocs pages are built from Markdown files in GitLab repos. That is the dotted line.
Click 1: say you need to know who owns incident response.
Each tool has its own search. You search all 3, and you must know where to look.
Click 2: the tools do not link to each other.
A GitLab runbook links to a Confluence page only if someone added that link by hand.
Click 3: so the goal is simple.
You ask 1 question in Backstage. The answer links to the pages it used, in whichever tool they live.
RAG is how we get there.

Sources:
The problem: the owner, 2026-11-19. 960 projects and 127 spaces: the company lists (D-121). The company Backstage has TechDocs and the GitLab integration installed (.scratch/architecture-review-2026-11/backstage-host-brief.md).
TechDocs is "docs like code": Markdown next to the code, built with MkDocs (backstage.io/docs/features/techdocs).
What we index: .md files of listed GitLab projects (D-11, ingestion/gitlab_export/gitlab_client.py) and pages of listed Confluence spaces. Backstage itself is not a source. TechDocs Markdown is indexed only as GitLab files of a listed project; the citation opens the file in GitLab, not the TechDocs page.
The opening shape: docs/research/rag-internal-docs-talks-2026-11-19.md.
-->

---
clicks: 4
---

# The model has never read our docs

<RagCompare :step="$clicks" />

<p class="def">RAG searches our docs first. Then the model answers from what it found.</p>

<!--
[min 2.75] 4 clicks.
Say:
RAG stands for retrieval-augmented generation. Think of 3 assistants, each asked the same question.
A large language model is the kind of model behind a chat assistant. It has never read our docs.
Click 1: the first assistant answers from memory. It sounds right, but it is a guess with no source.
Click 2: the second is a search box. It gives you links, and you read the pages yourself.
It even lists the old runbook.
Click 3: with RAG, the system searches our docs first. Then the model answers and links to the page.
Click 4: RAG is the search box and the model together. The model learns nothing.

Sources:
The left answer is an illustration, not a real output. AWS names the risk "Presenting false information when it does not have the answer" (AWS, "What is RAG?"; docs/research/rag-talks-and-aws-diagram-style-2026-11-18.md, section 1.1).
The right answer is the real one from the seed pages: the SRE team (sample-corpus/runbooks/incident-response.md).
The middle panel is an illustration of plain keyword search over the seed pages, with no deprecated filter: both runbook titles are real (incident-response.md, incident-response-legacy.md). The 3-assistant frame: Ray Tsou, "An Introduction to RAG" (docs/research/rag-talk-visuals-2026-11-25.md, section 1.3).
-->

---
clicks: 3
---

# 2 phases: index ahead of time, answer in seconds

<RagPhases :step="$clicks" />

<p class="def tight">A vector is the list of numbers for 1 chunk. Close vectors mean similar text.</p>

<!--
[min 4] 3 clicks.
Say:
RAG has 2 phases, so I draw them as 2 rows.
Click 1, the green row: index. This runs ahead of time, and again after each sync.
We cut each GitLab and Confluence page into chunks, short passages of up to 512 tokens.
A token is a short piece of a word. The cut falls between sentences, where the meaning changes.
An embedding model turns each chunk into a list of numbers that stands for its meaning.
That list of numbers is a vector. The vectors of both tools go into 1 vector store, S3 Vectors.
Click 2, the blue row: answer. This runs for each question, in seconds.
The question becomes a vector too, and we find the 12 closest chunks.
The model reads the question and those chunks, and writes an answer with links.
Click 3: 1 search covers both tools. Keep the colours: green is the sync, blue is the question.

Sources:
Chunks: SEMANTIC chunking, at most 512 tokens, buffer 1, breakpoint at the 95th percentile, no overlap (infra/constructs/s3-vectors-kb-construct.ts; D-128, ADR-0021). Deployed in dev since deploy 12 (data sources gitlab-sem and confluence-sem); live, 2026-11-26: it ran on the 11 sample pages (ingestion job 2026-11-25 17:35 UTC: 11 scanned, 11 new, 0 failed); it has not run on real company pages. It replaces fixed 512-token chunks with 20% overlap (D-22). Embeddings: Titan Text Embeddings V2, 1024 numbers (D-106). Store: S3 Vectors, 1 Knowledge Base with 1 data source per tool. Top 12 (D-106).
The letters and numbers on the architecture slide count other steps; only the colours carry over (Claude review 2026-11-19, finding 2).
The Bedrock User Guide and LangChain also draw the 2 phases apart (docs/research/rag-intro-explainers-2026-11-19.md, section 3, point 3).
-->

---
clicks: 4
---

# Embeddings put similar passages close together

<EmbeddingMap :step="$clicks" />

<!--
[min 5.25] 4 clicks.
Say:
This is the part that people find hardest, so here is a real example.
On the left is 1 chunk of our runbook, the escalation path. An embedding model turns it into 1024 numbers.
These are its first 4 numbers, from Titan V2.
Click 1: each chunk becomes a point on a map. Chunks about incidents sit together, even when nobody linked their pages.
Click 2: the question "Who owns the communications?" becomes a point too. It lands among the incident chunks.
Click 3: the nearest points are the passages the model gets. We take the 12 nearest.
The old runbook is close too, but it is deprecated, so the search drops it.
Click 4: the page says "comms", not "communications". A keyword search misses it. The vector search finds it.
For the experts: an exact code can miss the other way. We come back to that.

Sources:
The positions are drawn by hand to teach the idea. A real vector has 1024 numbers, not 2 (D-106). Distance: cosine (D-106).
The chunk text on the left is quoted from sample-corpus/runbooks/incident-response.md, section "Escalation path" (line 16-17; "The IC owns comms"). Where Bedrock puts the chunk boundary is not measured. The real runbook has 217 words, about 300 tokens by my estimate, under the 512-token cap. Semantic chunking cuts where the meaning changes (D-128, ADR-0021). Semantic chunking ran on the 11 sample pages (live, 2026-11-26); the exact chunk boundaries of this page were not read out.
The 4 numbers are the first 4 of the real Titan V2 output for this chunk (InvokeModel amazon.titan-embed-text-v2:0, dimensions 1024, normalize true, eu-west-1, 2026-11-26). The input was the Escalation path section of sample-corpus/runbooks/incident-response.md; the KB's semantic chunker may cut it differently.
Keyword miss: the word "communications" appears in no file of sample-corpus/ (grep -w, 2026-11-25); the runbook says "comms". Checked live, 2026-11-26: "Who owns the communications during an incident?" found the incident runbook first (score 0.670). Idea: Pamela Fox's "vocabulary gap" slide (rag-talk-visuals note, section 1.1). The real chunk next to its numbers: Willison and Tsou (sections 1.6, 1.3).
The map idea: Google Machine Learning Crash Course (docs/research/rag-intro-explainers-2026-11-19.md, section 1.8).
"We come back to that": the slide "We gave up keyword search, then S3 Vectors added it". Since D-180 (2026-11-26) the live search is hybrid: it also matches keywords and fuses both rankings. The map shows the vector half.
-->

---
clicks: 8
---

# An example question, from start to finish

<WorkedExample :step="$clicks" />

<p class="def tight">Amazon Bedrock is the AWS service that runs the models and the checks.</p>
<p class="def tight">Grounding checks that the retrieved passages support the answer.</p>

<!--
[min 7.5] 8 clicks.
Say:
Here is an example. We asked this question on 18 November, before the redeploy.
I ask it live later, in the demo.
Click 1: the question, as an employee typed it.
"What is the incident response process and who owns it?"
Click 2: an embedding model turns the question into 1024 numbers. It is Titan Text Embeddings V2.
Click 3: the search finds the 12 best chunks. 2 come from the current runbook: the escalation path and the owner.
A third chunk is close too: an old runbook that names a different team.
That page is marked deprecated, which means withdrawn. The search filter drops it, so we do not give a wrong owner.
Click 4: the model gets the question, the numbered passages, and a rule: use only these passages and cite them.
The model is Claude Haiku 4.5, a small and fast model from Anthropic.
Click 5: the model writes a draft. It cites passage 1.
Click 6: the grounding check scores how well the passages support the draft.
At 0.7 or more, the draft passes. Below 0.7, the user gets the refusal.
Click 7: the recorded answer. The SRE team owns the process. It links to 1 page, the runbook.
Click 8: today steps 2 and 3 are our own search in S3 Vectors. Steps 4 and 5 are 1 call to Amazon Bedrock.
2 more calls check the answer: the grounding check, and a judge, a small model call that asks whether the draft answers the question.
Bedrock is the AWS service that runs the models and the checks.

Sources:
The live check: docs/archive/verification-2026-11-18.md, check 2.2. The draft box quotes the recorded answer with 1 cut (…); the answer box says the same in 5 words.
Embedding: Titan Text Embeddings V2, 1024 numbers (D-106). Box 2 shows the first 2 of the real Titan V2 numbers for the question (InvokeModel, dimensions 1024, normalize true, eu-west-1, 2026-11-26). Top 12: numberOfResults, default 12 (src/adapters/bedrock/s3-vectors-retrieval.ts; D-106).
Calls: on 2026-11-18, RetrieveAndGenerate did the embedding, the search and the draft in 1 Bedrock call. Since D-180 (2026-11-26) the default is Converse with hybrid search: 1 Titan V2 embedding and 1 S3 Vectors QueryVectors call (src/adapters/s3vectors/hybrid-retrieval.ts), then 1 Converse call (src/adapters/bedrock/converse-generation.ts). Dev runs it: the query Lambda has GENERATION_PATH converse and RETRIEVAL_MODE hybrid (read 2026-11-26, last modified 17:55 UTC). Then AnswerPolicy.finalise runs the grounding check (ApplyGuardrail, threshold 0.7: DEFAULT_GROUNDING_THRESHOLD, infra/constructs/query-api-construct.ts) and, only if that passes, the answerability judge (a Converse call; on unless ANSWERABILITY_CHECK is off, src/compose.ts:250-256; src/modules/answering/answer-policy.ts). The judge turns a grounded non-answer into the refusal. "12 best", not "12 closest": the hybrid search fuses the vector and the keyword rankings (D-180).
The old page: sample-corpus/runbooks/incident-response-legacy.md, metadata deprecated: true; the retrieval filter drops it (D-25, ADR-0010).
On 2026-11-18 the rule came from Bedrock's default knowledge-base prompt. The built code sends our own prompt file with the same rule (D-129; the slide "Sonnet 4.5 was Legacy, so Haiku 4.5"). Dev runs the bundled prompt file since the 2026-11-25 deploys: the query Lambda code is the branch head, and createProductionApp always loads it (src/compose.ts, loadBundledGenerationPrompt). That prompt file serves the RetrieveAndGenerate rollback. On the Converse path the rule is the system prompt in src/adapters/bedrock/converse-generation.ts (SYSTEM_PROMPT): use only the numbered passages and cite them as [1], [2].
-->

---

# Every answer links to its pages

<div class="cite">
  <img src="/ui-answer.png" alt="The chat UI with 2 turns: a question and its answer with 1 citation link, then a follow-up question, and a New conversation button" />
  <div class="cite-pts">
    <p>Links to the pages it used</p>
    <p>No supporting passage, no answer</p>
    <p>Ask a follow-up</p>
  </div>
</div>

<!--
[min 8]
Say:
This is the part that solves the linking problem.
Every answer links to the pages it used, so you can open a page and check.
Sometimes no passage supports an answer. Then the service says "I couldn't find a grounded answer in the docs."
You can trust a linked answer only because the service is also willing to say no.
And you can ask a follow-up. We keep a conversation for 24 hours. "New conversation" starts again.

Sources:
Citations are per answer, not per statement (answer-policy.ts). A GitLab citation opens the file in GitLab (ingestion/gitlab_export/gitlab_client.py, the /-/blob/ URL). A refusal is HTTP 200 with refused set to true (FR-2, docs/requirements.md). The card shows only its number and the title as a link (D-119); the index age is on the answer, as the stale-index banner.
Follow-ups (D-180, amends D-120): our own DynamoDB table, ConversationTable, keeps the last 3 turns of a session; a TTL deletes them 24 hours after the last turn (src/adapters/dynamo/dynamo-conversation-store.ts). A follow-up is first rewritten into a standalone question for the search; the guardrail and the answer get the original text. The browser sends the session id back in x-rag-session-id. The thread lives in the browser tab, so a reload ends it.
Deploy 11 (2026-11-19, dev, mode none) showed follow-ups and the stale-session restart work on the old Bedrock session (docs/owner-checklist.md rows 8.2, 8.3). A live follow-up on the new table is not recorded in D-180 [VERIFY]. Not run live: the secret-header session binding (row 8.5, D-122, unchanged). The grounding check still sees a follow-up as typed, so a short follow-up may be refused more often.
The screenshot is the real chat component against a stub API, made on 2026-11-19. It is not a live answer.
-->

---
transition: fade
clicks: 1
---

# 2 paths, no servers

<ArchDiagram scene="full" :step="$clicks">
  <p class="def arch-def">A Knowledge Base is the Bedrock part that cuts our pages into chunks and indexes them.</p>
  <p class="def arch-def">A guardrail is a set of policies that Bedrock applies to the question and the answer.</p>
</ArchDiagram>

<!--
[min 9.25] 1 click.
Say:
Here is the whole system, in 2 steps.
First the question path, the blue arrows 1 to 7. It answers in a few seconds.
This is the blue row of slide 4: our Lambda searches S3 Vectors, our vector store, and Haiku writes the answer.
On the left, outside AWS: Backstage, our developer portal, where an employee asks.
Inside AWS, our stacks are in 1 Region, eu-west-1. The model call can run in another EU Region.
2 words on screen are new. A Knowledge Base is the Bedrock part that indexes our pages.
A guardrail is a set of policies that Bedrock applies. We come back to both.
Click 1: the sync path, the green dashed arrows A to F. It refreshes the pages twice a day.
GitLab and Confluence, where the pages live, are bottom left.
The 2 paths meet in 2 places: DynamoDB and S3 Vectors.
There is no server and no container. We use only managed services.
The next slides walk through both paths.

Sources:
If asked: the answerability judge, a direct model call from the Query Lambda, is not drawn (no room). Nor is the Titan V2 embedding of the question, 1 Bedrock call just before the search (D-180).
Question path since D-180 (2026-11-26): the Lambda calls S3 Vectors itself (QueryVectors, hybrid), because a Bedrock Knowledge Base offers no hybrid search on S3 Vectors; the Knowledge Base now only indexes (the sync path). RetrieveAndGenerate through the Knowledge Base is the rollback (context generationPath=retrieve-and-generate).
If asked: EventBridge Scheduler (03:00 and 12:00 UTC) starts ExportAll, ExportAll starts IngestAll, Secrets Manager holds the GitLab and Confluence tokens, and CloudWatch Logs holds the audit log.
Stacks: RagRetrievalStack and RagIngestionStack. Services: API Gateway, Lambda, Step Functions, DynamoDB, Bedrock, S3, S3 Vectors (docs/system/architecture.md, section 5).
DynamoDB holds the daily cap, the pause switch, the DynamoDB locks, the watermarks and, since D-180, the follow-up turns (ConversationTable, 24 h).
Model Region: the eu. inference profile can route a call to another EU Region (AGENTS.md rule 1; infra/model-residency.ts).
No server: infra/ declares no EC2 instance, ECS service or Fargate task (grep of infra/ on 2026-11-25). The Scheduler times are in the caption of the sync slide, not on the diagram, so the labels fit at 24 pt.
-->

---
transition: fade
clicks: 3
---

# No paid call until the cap says yes

<ArchDiagram scene="ask1" :step="$clicks" />

<!--
[min 10.25] 3 clicks.
Say:
The same diagram. The outlined part is what I talk about.
Click 1: an employee asks in Backstage. The Backstage backend sends the question to our API.
It sends only a hash of the user, not the name. Bad input gets an error before any paid work.
Click 2: 1 Lambda function handles every question.
Click 3: before any paid call, the Lambda checks 3 things in DynamoDB.
Did an operator pause answering, to withdraw a page at once? Then the answer is 503. Is the kill switch on? Then it is 429, titled "Service paused".
Is the daily cap reached? Then the answer is 429 until midnight UTC.

Sources:
If asked: It sends only a hash of the user, not the name.
If asked: The counter is 1 conditional update, so 2 questions at the cap cannot both pass.
If asked: The backend also limits each user: 1 question at a time and 10 a minute. API Gateway adds a limit of 3 requests a second.
POST /query with the question, an idempotency key, a SHA-256 user hash (D-93) and, on a follow-up, the session id (D-120; stored in our ConversationTable since D-180). Bad JSON, empty text or more than 4000 characters: 400 (FR-22).
1 Lambda (D-53). 3 checks in 2 tables (the caption in components/ArchDiagram.vue says "checks 3 things first"). Pause: the operator's urgent-withdrawal pause, set only by an operator, never by the sync (D-75; docs/RUNBOOK.md, "Urgent withdrawal pause"). DynamoFreshnessGate reads the pause item with a consistent BatchGet before the cost guard (src/adapters/dynamo/dynamo-freshness-gate.ts:57-60); paused gives 503 freshness/paused. Cap (D-138): 1 strongly consistent GetItem on the kill-switch item (dynamo-cost-guard.ts:5-8; engaged gives 429 cost/kill-switch), then 1 conditional UpdateItem on the day counter; no transaction; retry on throttling only. If DynamoDB is down: no answer and no spend (NFR-7).
Limits (D-139, D-141; the stage throttle and the cost guard are live-checked in dev on 2026-11-25; the Backstage limits need a Backstage host): Backstage backend per user 1 in flight, 10 a minute, burst 5; 18 in flight in total; over a limit 429 with Retry-After 5; a closed tab aborts the call, but its Lambda keeps running, so it keeps its place in the total of 18. Stage throttle 3 requests a second, burst 10 (D-141). Live check: a burst of 40 parallel requests still gets past the stage burst, and the Lambda throttles (500); the Backstage backend retries that 500 once. The limits are in memory per backend process, so with R replicas they are R times higher [VERIFY the replica count].
-->

---
transition: fade
clicks: 4
---

# Now it costs money: 1 search, 1 answer, 2 checks

<ArchDiagram scene="ask2" :step="$clicks" />

<!--
[min 11.75] 4 clicks.
Say:
Only now does the request cost money. This is the blue row of slide 4, on real services.
Click 1, step 4: our Lambda searches S3 Vectors itself. Titan turns the question into numbers.
1 query finds the 12 best chunks, by meaning and by keyword, and drops deprecated pages.
Click 2, step 5: 1 Bedrock call, Converse. Guardrail 1 screens the question inside this call, and Haiku writes a draft.
Click 3, step 6: the Lambda sends the passages, the question and the draft to the second guardrail.
It scores how well the passages support the answer. Below 0.7, the user gets the refusal.
Then a judge, 1 more small model call, asks whether the draft really answers the question.
Click 4, step 7: the answer goes back with its citations and the age of the index.
We write 1 audit record first. If that write fails, the user gets an error, not the answer.
The next slide opens up the guardrails.

Sources:
If asked: On a follow-up, the Lambda first reads the last 3 turns from DynamoDB, and 1 small model call rewrites the question for the search (D-180).
If asked: Why not RetrieveAndGenerate any more? Through a Knowledge Base, S3 Vectors has no hybrid search. RetrieveAndGenerate stays as the rollback, 1 context setting away (generationPath=retrieve-and-generate; D-180).
If asked: Not drawn, no room: the Query Lambda also calls a Bedrock model directly, as the answerability judge. It is on unless ANSWERABILITY_CHECK is off (src/compose.ts:250-256), and it turns a grounded non-answer into a refusal. The audit record goes to the CloudWatch log group /rag/audit-retrieval.
Path (D-180, live in dev since 2026-11-26 17:55 UTC: GENERATION_PATH converse, RETRIEVAL_MODE hybrid): src/adapters/s3vectors/hybrid-retrieval.ts (1 Titan V2 embedding, 1 QueryVectors with the vector and a BM25 text query on AMAZON_BEDROCK_TEXT, fused with RRF, deprecated filtered, top 12), then src/adapters/bedrock/converse-generation.ts (1 Converse call with the input-output guardrail and its trace; only the question is guard content). While the text field is BUILDING the search runs vector-only and the audit record says hybridFallback: true. Cost per question: still 1 unit of the daily cap; the embedding and QueryVectors add about 0 USD a month at the dev cap (D-180).
A prompt attack was refused in about 1 second on RetrieveAndGenerate (latencyMs 990, deploy 9 addendum). Grounding: AnswerPolicy.finalise, the only answer check (D-49). Audit fail-closed: NFR-5. Follow-ups: D-180 (amends D-120).
Live on 2026-11-18 (RetrieveAndGenerate): a grounded question got 1 citation; "What is the capital of France?" was refused (verification 2.2, 2.3). Live on 2026-11-26 (Converse, hybrid): 2 judged runs over the golden cases (D-180).
-->

---
clicks: 4
---

# No supporting passage, no answer

<div class="policies row">
  <div class="pol on"><b>Content filters</b></div>
  <div class="pol on"><b>Sensitive info</b></div>
  <div class="pol on"><b>Grounding</b></div>
  <div class="pol"><b>Denied topics</b><em>not used</em></div>
  <div class="pol"><b>Word filters</b><em>not used</em></div>
  <div class="pol"><b>Automated Reasoning</b><em>not used</em></div>
</div>

<MiniFlow :width="900" colour="#0972D3" :numbered="false" :focus="[[], [1], [2], [3], []][$clicks]" :items="[
  { name: 'Search', icon: 's3vectors', lines: ['12 best chunks', 'meaning, keyword'] },
  { name: 'Guardrail 1', icon: 'guardrails', lines: ['on the question', 'blocks attacks'] },
  { name: 'Guardrail 1', icon: 'guardrails', lines: ['on the draft', 'masks 6 types'] },
  { name: 'Guardrail 2', icon: 'guardrails', lines: ['grounding check', 'score 0.7 or more'] },
]" />

<p class="refusal">Grounding stops it? <b>"I couldn't find a grounded answer in the docs."</b><br>Guardrail 1 blocks the question? <b>"I can't help with this request."</b></p>

<p class="small center">Names, email, phone and username are not masked. 5 content filters, 3 of them at MEDIUM.</p>

<p class="def tight first-value"><b>0.7 is a first value.</b> A golden set, test questions with approved answers, will set it.</p>

<!--
[min 12.75] 4 clicks.
Say:
Bedrock Guardrails has 6 policy types. We use the 3 outlined at the top, in 2 guardrails.
Click 1: inside the Bedrock call, guardrail 1 checks the question with 5 content filters and a prompt-attack filter. A blocked question gets no draft.
Click 2: the same guardrail masks 6 types of data in Haiku's draft, such as passwords and AWS keys.
It does not mask names, email, phone or username. People ask the docs who to contact.
Click 3: guardrail 2 is the grounding check. Below a score of 0.7, the user gets the refusal.
Click 4: the user sees 1 of 2 texts, and no citations.
0.7 is a first value, not yet calibrated. A golden set will set it: test questions with approved answers.
If asked: the score varies from run to run for the same question. A rollback question scored 0.58, under 0.7, right after it passed (live, 2026-11-26). So we measure with the golden set before we change the threshold.

Sources:
Title and the merge of the old slides 11 and 12: owner decision, 2026-11-26 (slides content review, changes 1 and 4). 0.7 is provisional and uncalibrated: ADR-0008 ("We treat the exact threshold as provisional"; "The provisional grounding threshold (0.7) is still uncalibrated"); groundingThreshold 0.7 in deployment/production.json.
If asked: At HIGH, normal ops words such as "kill the process" can be blocked.
If asked: Sexual content and hate are at HIGH. Violence, insults and misconduct are at MEDIUM.
If asked: the 3 unused policy types: denied topics (tried, removed, D-155), word filters, and Automated Reasoning checks (report only).
AWS: Guardrails helps "detect and filter undesirable content and protect sensitive information that might be present in user inputs or model responses" (Bedrock User Guide, guardrails.html and guardrails-how.html, checked 2026-11-18). Types: content filters (harmful categories and prompt attacks), denied topics, word filters, sensitive information (PII, block or replace with a tag such as {PASSWORD}), contextual grounding, Automated Reasoning checks (report only).
infra/constructs/query-api-construct.ts; D-49, D-99, D-108, D-118, D-125. Content filters: INPUT_CONTENT_FILTERS, SEXUAL and HATE at HIGH, VIOLENCE, INSULTS and MISCONDUCT at MEDIUM (query-api-construct.ts:68). Owner decision 2026-11-19: the deck shows the D-125 settings as the live settings.
Guardrail 1: rag-input-output-guardrail-s3-vectors, inside the Converse call since D-180 (only the question is guard content, not the passages; inside RetrieveAndGenerate on the rollback path); prompt attack HIGH; masks address, password, AWS access key, AWS secret key, card number, UK national insurance number. Names unmasked since D-118 (team names are first names). A blocked question returns the guardrail's own text "This request cannot be processed." (blockedInputMessaging, infra/constructs/query-api-construct.ts:271), but the user never sees it: evidence.guardrailBlocked makes AnswerPolicy use GUARDRAIL_BLOCK_TEXT "I can't help with this request." (src/modules/answering/answer-policy.ts:13-15, 69-71; D-155); the UI title "Outside what I can answer" is in frontend/packages/rag-chat-core/src/answer-view.ts:116; trace guardrail-intervened/input (D-108). A grounding stop, or an answer with no citations, gives REFUSAL_TEXT.
Guardrail 2: rag-grounding-guardrail-s3-vectors, 1 filter, GROUNDING 0.7, BLOCK; ApplyGuardrail once per answer with source, query and answer (D-49).
Both READY in the live check (deploy 9 addendum, check 3).
The flow: the search (our QueryVectors call, D-180) comes first; the draft sits between the 2 guardrail-1 boxes, because the guardrail and Haiku run in 1 Converse call. 4 boxes keep the labels at 24 pt. A blocked question has already cost 1 embedding and 1 QueryVectors call, about 0 USD (D-180).
-->

---
clicks: 8
---

# An example the docs cannot answer

<WorkedExample variant="refusal" :step="$clicks" />

<p class="def tight">The response: HTTP 200, <b class="mono">refused: true</b>, <b class="mono">citations: []</b>. No guess.</p>

<!--
[min 13.5] 8 clicks.
Say:
The mirror image: a question our docs cannot answer.
Click 1: the Wi-Fi policy for guests at the Lisbon site.
Click 2: the search still returns the 12 closest chunks. No page mentions Wi-Fi or Lisbon.
Click 3: the model replies, but cites no passage.
Click 4: no citation, so nothing to score. The service refuses before the grounding check.
Click 5: the user gets the fixed sentence and no links.
Click 6: the audit record keeps the reason: no-evidence.
Click 7: when half the questions in 1 hour are refused, the RefusalRate alarm emails us.
Click 8: no guess, in 1.9 seconds.

Sources:
Slide added 2026-11-26 (owner decision: the mirror image of slide 6, after slide 11).
The record: /rag/audit-retrieval in dev, eu-west-1, read with Logs Insights on 2026-11-26: "timestamp":"2026-11-26T00:39:55.055Z", "queryText":"What is the office Wi-Fi password policy for guests at the Lisbon site?", "tier":"answer", "outcome":"refused", "status":200, "traceId":"bbf0bf50-1fae-458f-b611-3fdbbe22525e", "trace":[{"step":0,"type":"no-evidence"}], "citedUris":[], "contextUsagePercent":0, "latencyMs":1901, "retrievalTrace":[], "sessionRestarted":false. It is the only run of this question after the D-163 deploy at 00:38 UTC, when the refusal screenshot was taken.
no-evidence: the reply cites no retrieved reference, and no guardrail acted (D-108; S3VectorsRetrieval.toDraft, src/adapters/bedrock/s3-vectors-retrieval.ts). AnswerPolicy.finalise then refuses before ApplyGuardrail, because there are 0 citations (src/modules/answering/answer-policy.ts). So there is no grounding score; the slide shows none. This record is from the RetrieveAndGenerate path, before dev switched to Converse and hybrid search at 17:55 UTC that day (D-180). RetrieveAndGenerate returns only the cited references, so we do not know which 12 chunks the search found; the Converse path lists all 12 in retrievalTrace. Before the talk, ask the question once on the new path [VERIFY that it still refuses]. Dev now also holds 10 Confluence sample pages (D-179); none mentions Wi-Fi or Lisbon. No page in sample-corpus/ mentions Wi-Fi, Lisbon or guests (grep, 2026-11-26).
If asked: the stage can change from run to run. The same question at 00:21:51 UTC (traceId 1fc752d8-88c7-4696-9c75-4bbebf53909a) cited gitlab/meridian/handbook/README.md, and the answerability judge refused it: "trace":[{"step":0,"type":"answerability","detail":"NO_ANSWER"}], latencyMs 2593. Either way the user sees the same sentence.
Response shape: bruno/README.md, "What a refusal can mean"; REFUSAL_TEXT. The body never says why; trace goes to the audit record only (D-36).
Alarm: ObservabilityRefusalRateAlarm, 50 % or more of the questions refused over 1 hour, at least 5 questions in the hour (docs/RUNBOOK.md; infra/constructs/observability-construct.ts). It notifies the OpsAlerts SNS topic (opsAlarm, infra/constructs/ops-alarm.ts). Audit retention 1 month (docs/system/data-flow-inventory.md).
-->

---

# Every employee may read every page we index

<div class="areas access">
  <div class="area"><h3>Approved sources only</h3><p>Each source owner confirms that every employee may read it.</p><p class="need">So no answer needs a check per user.</p></div>
  <div class="area risk"><h3>Today: no sign-in</h3><p>Mode <b>none</b>: anyone with the URL can read what we index.</p><p class="need">An accepted risk. In effect, the corpus is public.</p></div>
  <div class="area"><h3>Secret header: built</h3><p>Mode <b>secret-header</b>: only the Backstage backend can call the API.</p><p class="need">The owner decides it for production.</p></div>
</div>

<div class="audit"><img src="/icons/logs.svg" alt="" /><p>The audit log keeps each question and IP for 1 month. <b>No audit record, no answer.</b></p></div>

<div class="mini-gap tight"><AccessRoutes /></div>

<!--
[min 14.25]
Say:
Who may ask, and what can they read?
Left: we index only sources whose owner confirms that every employee may read them. So no answer needs a check per user.
Middle: today the API has no sign-in. Anyone with the URL can read what we index. The owner accepted that risk.
Right: a shared-secret mode is built. Then only the Backstage backend can call the API. The owner decides it for production.
Bottom: each answer first writes 1 audit record, with the question and the IP, kept 1 month. No record, no answer.

Sources:
Slide added 2026-11-26 (owner decision B1, slides content review, change 1).
Corpus rule: ADR-0010 (index only what every employee may read; a written attestation by each source owner before a source is turned on; no document-level ACL). Its 2026-11-18 amendment: "employee-readable" is a rule about the corpus, not the network.
Mode none: ADR-0019 (owner decision 2026-11-18): no IP allowlist, no authentication; Backstage is the intended route, not an enforced boundary; "anyone who learns the URL can read the corpus. In effect, the corpus is public." AGENTS.md rule 8.
Mode secret-header: ADR-0020, D-95: the API accepts only requests with the shared header x-rag-proxy-secret. It is a shared secret, not access per user.
Production: deployment/production.json has no apiProtection key, so the mode stays none (DEFAULT_API_PROTECTION, infra/api-protection.ts). DEPLOYER.md, "Questions for the owner", question 1, asks the owner to decide.
Audit: answered requests fail closed, "No audit means no answer" (ADR-0019, audit policy; NFR-5). Log group /rag/audit-retrieval, 1 month (RetentionDays.ONE_MONTH); fields include the timestamp, the source IP and the query text; no answer text (docs/system/data-flow-inventory.md, table and notes 1 and 7).
If asked: in mode none, whoever holds a session id can continue that conversation; the session is bound to x-rag-user only in mode secret-header (D-122, unchanged by D-180). Per-user sign-in needs a new design and a new ADR (ADR-0010).
If asked: follow-up turns, question and answer text, stay 24 h in ConversationTable, then the DynamoDB TTL deletes them (D-180). It is personal data, kept 24 h.
If asked: the API is REGIONAL and accepts only TLS 1.2 or 1.3 (SecurityPolicy_TLS13_1_2_2021_06, endpoint access mode BASIC; D-169). The existing dev API moved from EDGE in 2 deploys; afterwards TLS 1.2 connects and TLS 1.1 is refused (live, 2026-11-26; D-169 amendment, D-180 "Also proven in dev"). A new API, as in production, needs 1 deploy.
-->

---
transition: fade
clicks: 3
---

# Copy only what changed

<ArchDiagram scene="sync1" :step="$clicks" />

<!--
[min 15] 3 clicks.
Say:
Now the green path, the sync. This is the green row of slide 4.
Click 1, step A: at 03:00 and 12:00 UTC, the ExportAll workflow adds a DynamoDB lock for each source.
The lock expires, and only 1 run writes a source at a time.
Click 2, step B: the exporter asks only for what changed since the last complete sync.
Click 3, step C: it writes only the changed pages to S3, each with a small metadata file.
A listing error stops the run before anything is marked deleted. A GitLab outage cannot empty the index.

Sources:
Schedule: 1 EventBridge Scheduler schedule (SYNC_SCHEDULE_HOURS_UTC = [3, 12]; design 69, D9, D-133). Lock: FR-15. Change-only: D-77. Listing error: D-74.
-->

---
transition: fade
clicks: 4
---

# Index, then record the watermark

<ArchDiagram scene="sync2" :step="$clicks">
  <p class="def arch-def">The watermark records when a source last synced completely.</p>
</ArchDiagram>

<!--
[min 16] 4 clicks.
Say:
Click 1, step D: when ExportAll ends, it starts the second workflow, IngestAll.
IngestAll starts 1 ingestion job per source. The job cuts each new page into chunks and embeds them.
Click 2, step E: the vectors go into S3 Vectors. In dev 21 sample pages are indexed with semantic chunks: 11 GitLab pages and 10 Confluence pages, 0 failed.
Click 3, step F: after a complete job, IngestAll has the exporter record the watermark in DynamoDB and remove the DynamoDB lock.
The watermark is the record in DynamoDB of the last complete sync of a source.
Answers show stale if it is older than 48 hours.
Click 4: the 2 paths meet in DynamoDB and in S3 Vectors. The sync writes the vectors; the question path searches them.

Sources:
If asked: In 1 line: they run in batches with checkpoints, and a first import of 960 projects takes about 6 hours, an assumption.
Chunking: SEMANTIC, at most 512 tokens, buffer 1, breakpoint 95 (s3-vectors-kb-construct.ts; D-128, ADR-0021). Deployed in dev; ran on the 11 sample pages (live, 2026-11-26: job of 2026-11-25 17:35 UTC, 11 scanned, 11 new, 0 failed); not run on real company pages. Titan V2, 1024 numbers (D-106). 11 of 11: docs/live-proof-2026-11-18.md, with the old fixed-size chunks (D-22). The dev watermark is still 2026-11-18 (stale: true), because the real sync has never run (GitLab token 401; live, 2026-11-26). An upload test (live, 2026-11-26): a new page in S3 was indexed (1 new, 0 failed), found at score 0.835 and answered with its citation; after delete and reindex it was gone (1 deleted).
Confluence samples (D-179): 10 hand-written pages in export_view HTML, loaded into dev by hand; ingestion job Q2SFVDZL8G: 10 scanned, 10 indexed, 0 failed (live, 2026-11-26). The KB also writes each chunk's text into AMAZON_BEDROCK_TEXT, which the keyword half of the hybrid search reads (D-180).
Only a complete export with a finished KB job records the watermark; a source can still be recorded as partial (ingestion/common/lease.py). Stale after 48 hours: D-75.
-->

---
clicks: 4
---

# Our own Knowledge Base, our own exporters

<p class="chose">The reason: our vectors stay in our own S3 vector bucket.</p>
<p class="small sub">Managed KB: AWS runs the store and the connectors. Ours: we choose the store, and we write the loading.</p>

<div class="opts tight four">
  <div v-click class="opt lose" :class="{ decided: $clicks >= 4 }"><b>Managed KB</b><span>AWS picks the store; no GitLab connector</span><em>Rejected</em></div>
  <div v-click class="opt win" :class="{ decided: $clicks >= 4 }"><b>Own KB, own exporters</b><span>Store in the EU; we write the loading</span><em>Chosen</em></div>
  <div v-click class="opt lose" :class="{ decided: $clicks >= 4 }"><b>No KB at all</b><span>The most code to own</span><em>Rejected</em></div>
  <div v-click class="opt lose" :class="{ decided: $clicks >= 4 }"><b>Webhooks</b><span>A public route into the system</span><em>Rejected</em></div>
</div>

<!--
[min 17.25] 4 clicks.
Say:
A knowledge base, in Bedrock, is the managed part that indexes and searches for you.
Click 1: we started in June on a Managed Knowledge Base. AWS runs the store and offers connectors.
But we cannot choose its store, and Bedrock has no GitLab connector.
Click 2: in July the owner chose a Knowledge Base that we own, on S3 Vectors.
The reason: the owner wants the vectors in our own S3 vector bucket. A Managed KB keeps its own store.
The price: we write our own exporters. At our size, the cost is about the same.
Click 3: no Knowledge Base at all was rejected. It is the most code to own.
Click 4: webhooks would update within minutes. But they need a public route into the system, and nobody asked for minutes.

Sources:
If asked: A sync twice a day keeps the index about a day old, even if 1 run fails.
If asked: Its Confluence connector could not do a change-only sync or hide a deprecated page.
Managed KB live on 2026-06-23, 10 of 10 documents (ADR-0011 update); its limits: managed-services review, item 6. Own KB: ADR-0015, ADR-0017, reconfirmed in D-52. Old Managed KB code deleted (D-109).
The reason (ADR-0017 amendment of 2026-11-25, D-148, D-149): we own the vector store. A Managed KB keeps its store "managed completely by Bedrock" (kb-build-managed.html, read 2026-11-25). Owning it gives control (a visible index, semantic chunking), EU certainty (Titan V2 in eu-west-1) and RetrieveAndGenerate with sessions.
If asked: owning the store paid off on 26 November. S3 Vectors added hybrid search, a Knowledge Base cannot use it on S3 Vectors, and our Lambda now queries the index itself (D-180; the next slide). RetrieveAndGenerate is now the rollback.
Cost is a minor factor (D-148): at about 25 daily users a Managed KB costs about 3 to 8 USD a month (ADR-0017 amendment). Per question: ours 0.0114 USD, a Managed KB with Retrieve + Converse 0.0124 USD (docs/research/why-not-native-aws-2026-11-25.md, "Cost at 25 users"). The old line "77 against 59 USD at 9,000 questions" is the old 100-user model (docs/system/alternatives-and-cost.md, row "9,000 (old model)"); the deck no longer uses it.
Connectors: on our KB type the Confluence connector works only with OpenSearch Serverless, and since 2026-09-30 no new one can be created. Engine: 1 engine, 2 adapters (D-50). Twice a day: D-39; the owner's bar is 1 update a day. Webhooks also add a GitLab Premium dependency.
-->

---
clicks: 4
---

# We gave up keyword search, then S3 Vectors added it

<p class="chose">July: S3 Vectors searched by meaning only. 16 Nov: it added keyword search.</p>

<div class="opts tight four">
  <div v-click class="opt win" :class="{ decided: $clicks >= 4 }"><b>S3 Vectors</b><span>Meaning only in July; hybrid since 16 Nov</span><em>Chosen</em></div>
  <div v-click class="opt lose" :class="{ decided: $clicks >= 4 }"><b>OpenSearch Serverless</b><span>Hybrid, billed every hour</span><em>Rejected</em></div>
  <div v-click class="opt lose" :class="{ decided: $clicks >= 4 }"><b>Aurora pgvector</b><span>Hybrid, a database to run</span><em>Rejected</em></div>
  <div v-click class="opt lose" :class="{ decided: $clicks >= 4 }"><b>MongoDB Atlas</b><span>Hybrid, a third party</span><em>Rejected</em></div>
</div>

<div class="modes">
  <p><b>Keyword search</b> finds exact codes and names</p>
  <p><b>Vector search</b> finds meaning</p>
  <p><b>Hybrid search</b> does both</p>
</div>

<p class="small center">Our test, 8 exact-code questions: right page first in 5, not 4. IDN-388: rank 10 to 2.<br>AWS judges: same relevance, slightly better correctness. The default since 26 Nov.</p>

<!--
[min 18.5] 4 clicks.
Say:
The 3 boxes at the bottom say what each kind of search is good at. Hybrid search runs both together.
Click 1: in July we chose S3 Vectors. It runs in eu-west-1 and costs cents to a few dollars a month. But it searched by meaning only.
Clicks 2 to 4: the stores with hybrid search bill every hour, need a database to run, or are a third party.
So we gave up keyword search. Exact codes such as SRE-204 were our weak spot.
On 16 November S3 Vectors added hybrid search. Bedrock Knowledge Bases cannot use it on S3 Vectors yet, so our Lambda queries the index itself.
The owner's rule: hybrid, unless the judges rank it lower.
On 8 exact-code questions, the right page came first 5 times, not 4. IDN-388 moved from rank 10 to 2.
The judges gave the same relevance and slightly better correctness.
Faithfulness dipped on 1 question that semantic search always refused. Since 26 November, hybrid is the default.

Sources:
Title: was "We gave up keyword search" (option (b) of the phrasing review); extended on 2026-11-26 with D-180. "Cents to a few dollars a month": ADR-0017.
Launch: S3 Vectors full-text (BM25) and hybrid search, 16 Nov 2026: QueryVectors with queryVector and queryTexts, fused with RRF (D-180, the AWS What's New post). A Knowledge Base still offers no HYBRID search type on an S3 Vectors store (kb-test-config.html; D-180). Research: .claude/reports/s3-vectors-hybrid-search-2026-11-26.md. ADR-0017 amendment of 2026-11-26: accepted risk 1, "retrieval that is only semantic", is closed.
Index: full-text search on AMAZON_BEDROCK_TEXT, the chunk text the KB writes; no new index, no re-embed; NonFilterableMetadataKeys unchanged (D-22). Dev: the field is ACTIVE, the index ENHANCED (D-180).
Evidence (dev, 2026-11-26, D-180): retrieval A/B over 25 golden cases (scripts/retrieval-ab.ts; .claude/reports/retrieval-ab-2026-11-26.md): recall@12 equal in every category (25 of 25 both); exact-identifier (8 cases) recall@1 4 to 5, recall@5 7 to 8; IDN-388 (case ce2) rank 10 to 2. Live /query on the Converse path, 2 runs each, AgentCore built-in judges: relevance 1.0 both; exact-identifier faithfulness and correctness 1.0 both; factual correctness 0.929 (semantic) and 0.933 (hybrid); factual faithfulness 1.0 and 0.983. The owner ruled "hybrid unless the judges rank it lower" and flipped on this evidence.
If asked, the 0.983: it is 1 case (c4). Hybrid answers it correctly with a small inference (judge 0.75); semantic refuses it every time.
If asked, why a custom resource: CloudFormation's update handler for MetadataConfiguration.TextSearchConfigurations failed in eu-west-1 with 403 "The security token included in the request is invalid" (dev, twice, under an admin role). AWS documents only the SDK, CLI and console for an existing index, so 1 AwsCustomResource makes the documented UpdateMetadataConfiguration call, on that index only. It moves back to the native property when the handler works (D-180).
If asked, cost: still 1 unit of the daily cap per question; 1 embedding and 1 QueryVectors call add about 0 USD a month at the dev cap (D-180).
If asked, the golden cases ce1 and ce4 were weak (the page did not hold the answer) and were replaced after the A/B (D-180, "Open").
S3 Vectors: ADR-0017; index: Titan V2, 1024 dimensions, cosine, top 12, mode ENHANCED (live, D-106). OpenSearch: architecture.md section 6, decision 1. Aurora: ADR-0015. Atlas: about 60 USD a month and up, not yet confirmed.
Hybrid search through a Bedrock Knowledge Base: the API reference names OpenSearch Serverless for HYBRID (docs/research/why-not-x-and-aws-samples-2026-11-25.md, checked 2026-11-25); whether a KB on RDS or Atlas also offers it is [VERIFY]. A Managed KB also has hybrid search (D-148), but it keeps its own store (D-149). The exact-lookup table in DynamoDB is filled from GitLab front matter and still adds related links (router.ts; D-160); it changes neither the search nor the answer.
What the code does with SRE-204: the classifier detects it as a jira-key (src/modules/router/classifier.ts, /\b[A-Z][A-Z0-9]+-\d+\b/); the router looks it up in the exact table and lists every matching page that the answer does not already cite as a related link (src/modules/router/router.ts, relatedLinks). It changes neither the search nor the answer (D-53, D-98). In the seed corpus SRE-204 tags incident-response.md. The 3-line contrast: Pamela Fox (rag-talk-visuals note, section 1.1).
-->

---
clicks: 4
---

# A count cap acts at once; budgets come hours late

<p class="chose">Dev: 40 a day, about 10 USD a month. Production: 125 a day, at most about 43 USD.</p>

<p class="small pair-head">dev / production</p>
<div class="opts tight four pair">
  <div v-click class="opt win" :class="{ decided: $clicks >= 4 }"><b>Daily cap</b><span>Counts questions; then HTTP 429 until midnight UTC</span><em>40 / 125</em></div>
  <div v-click class="opt win" :class="{ decided: $clicks >= 4 }"><b>Monthly budget</b><span>Turns answering off; its data lags 8 to 12 h</span><em>$84 / $263</em></div>
  <div v-click class="opt win" :class="{ decided: $clicks >= 4 }"><b>Alerts</b><span>Daily budget, cost anomaly; email only</span><em>$20 · $10</em></div>
  <div v-click class="opt win" :class="{ decided: $clicks >= 4 }"><b>Cost tag</b><span>Active in dev since 25 Nov. The budget stop can fire.</span><em>Active</em></div>
</div>

<div v-click="4" class="mini-gap"><CapTimeline /></div>

<!--
[min 19.75] 4 clicks.
Say:
Each row has 2 values: dev, then production.
Dev allows 40 questions a day for the whole company. That costs at most about 10 USD a month.
Production plans for about 25 users: a cap of 125 a day and a budget of 263 USD. At the cap every day, that is about 43 USD a month.
Click 1: the daily cap counts questions. After the cap, the answer is 429 until midnight UTC.
Why count questions? AWS updates budget data only every 8 to 12 hours. A count stops spend at once.
Click 2: the monthly budget turns answering off. It is the backstop.
Click 3: a 20 USD daily budget and a cost-anomaly monitor only send email.
Click 4, the cost tag: the budgets count only spend with our project tag. It became active in dev on 25 November.

Sources:
Title and the dev and production values: owner decision B2 (2026-11-26; slides content review, change 3).
Dev: DAILY_CAP 40, the code default since D-177 (read from the query Lambda environment, 2026-11-25; owner decision to show 40); monthly budget 84 USD (D-178) and daily budget 20 USD, the defaults (infra/config.ts DEFAULT_MONTHLY_BUDGET_USD; infra/constructs/cost-control-construct.ts).
Production: deployment/production.json, dailyCap 125 and monthlyBudgetUsd 263 (D-147: about 25 daily users x 5; 125 x 30 x 0.07, rounded up). dailyBudgetUsd is not set, so it stays 20 USD. Expected spend: about 0.011 USD a question, about 31 USD a month at 125 questions on 22 working days, 43 USD at the cap every day (D-147; docs/research/why-not-native-aws-2026-11-25.md, "Cost at 25 users"). The budget rule (0.07 USD a question) is about 6 times the expected cost, so the kill switch is a backstop (D-147).
Why a count cap: AWS says Budgets data is "updated up to three times a day ... typically 8-12 hours after the previous update" (ADR-0007, "Why"; budgets-managing-costs.html). The count cap is the hard limit in real time; the monthly budget is the backstop (ADR-0007).
Dev cost: docs/system/alternatives-and-cost.md, "The cost model", pricing of 2026-11-18: Haiku 4.5 list price 1 USD in and 5 USD out per million tokens; 6,000 input and 500 output tokens per question. At the cap of 40 a day: 40 x 30 x 0.0085 USD = about 10.2 USD a month (2.55 USD at the default of 10). The EU price is confirmed: the AWS Price List API gives the eu. profile in eu-west-1 at 1.10 USD in and 5.50 USD out per million tokens, 10 % above list (docs/research/cost-per-request-2026-11-25.md, "Measured cost of 1 question"). That gives about 11 USD a month at the cap of 40, so "about 10" holds. A measured question on the sample corpus cost about 0.007 USD, grounding and judge included (same file).
If asked: live, the cap blocked at the cap (10 on 18 Nov; 40 on 25 Nov).
Cap: live proof. Budget kill switch in DynamoDB: D-84. Anomaly monitor: 10 USD. Cost tag: ticket 63; activated 2026-11-25T11:48:46Z in dev account 284455008985 (list-cost-allocation-tags), and the deploy preflight reports "cost-allocation tag project is Active". The company account still needs the tag activated.
The old line "9,000 questions a month, about 77 USD" was the old 100-user model (alternatives-and-cost.md, row "9,000 (old model)"); replaced on 2026-11-26.
-->

---

# Ruled out, and why

<table class="tried">
  <thead><tr><th>Tried or weighed</th><th>What happened</th><th>Decision</th></tr></thead>
  <tbody>
    <tr><td>Managed Knowledge Base</td><td>Worked in June; cannot use our own vector bucket</td><td>Closed (D-149)</td></tr>
    <tr><td>Denied topics</td><td>Still blocked 4 of 18 fair questions after tuning</td><td>Removed (D-155)</td></tr>
    <tr><td>Our own LLM judge</td><td>Caught no fault the AWS judges missed</td><td>Dropped (D-155)</td></tr>
    <tr><td>Fine-tuning</td><td>No page to cite; retrain for each change</td><td>Retrieve instead</td></tr>
    <tr><td>Fixed-size chunks</td><td>Cut at 512 tokens, not where meaning changes</td><td>Semantic (D-128)</td></tr>
    <tr><td>Sonnet 4.5</td><td>Bedrock: "marked by provider as Legacy"</td><td>Haiku 4.5 (D-45)</td></tr>
    <tr><td>Our Confluence converter</td><td>Could not render macros</td><td>Rendered HTML (D-126)</td></tr>
  </tbody>
</table>

<!--
[min 20.25]
Say:
7 things we tried or weighed, and dropped.
The Managed Knowledge Base worked in June. But it cannot use our own vector bucket.
Denied topics blocked fair questions. After 5 rounds of tuning, 4 of 18 fair questions were still blocked.
Our own judge found no fault that the AWS built-in judges missed.
Fine-tuning gives no page to cite.
Fixed-size chunks became semantic chunks.
Sonnet 4.5 was marked Legacy at our first deploy.
Our Confluence converter could not render macros, so Confluence now sends rendered HTML.

Sources:
Managed KB: live on 2026-06-23 (ADR-0011 update); closed by the owner, the vector store must be our own S3 vector bucket (D-149). Amazon Q Business: also closed (D-149; owner "I don't want Q Business"; closed to new customers).
Denied topics: D-155, docs/research/denied-topics-trial-2026-11-25.md: 5 rounds, 39 questions plus a held-out set of 8, and a Standard-tier test; the best setup still blocked 4 of 18 fair questions plus 1 of 4 held-out ones. Removed; not tried: topics on the answer side only.
Custom judge: D-155, fault test A1, 90 Evaluate calls, about 0.34 USD (estimate): built-in Faithfulness and Correctness scored every fault 0.75 or lower and every correct answer 1.0.
Fine-tuning: backup slide "Why not fine-tune?". Chunks: D-128, ADR-0021; ran on the 11 sample pages, 0 failed (live, 2026-11-26). Sonnet 4.5: the D-45 amendment (2026-11-18, dev account): Sonnet 4.5 is Legacy and Bedrock refuses it; Haiku 4.5 is Active; the 5.x Claude models are not available in this account; production still chooses its model by measurement (ticket 14). D-86 only maps the Legacy error. Backup slide "Sonnet 4.5 was Legacy, so Haiku 4.5". Converter: D-126 (supersedes D-62).
If asked: on sample pages, Bedrock keeps Confluence tables but loses the indentation of code (D-179, 10 hand-written pages in dev). Accept it or store code differently: an open owner decision.
If asked, replaced rather than ruled out: semantic-only search, by hybrid search on 26 Nov; RetrieveAndGenerate is now the rollback (D-180).
If asked, also ruled out: OpenSearch Serverless, Aurora pgvector and MongoDB Atlas (the slide "We gave up keyword search, then S3 Vectors added it"); Jira as a source (D-47); an agentic loop (D-142 as amended by D-148; the backup slide "1 search, 1 answer"). Not ruled out: RAG frameworks. D-151 removed the LangChain ban; a library must remove more code than it adds.
-->

---

# Live: 3 questions to dev

<span class="target">21 sample pages in dev</span>

<div class="demo">
  <p><span class="pi">1</span>"How do I roll back a bad deployment?"<span class="tag">1 link</span></p>
  <p><span class="pi">2</span>"What does error PAY-5009 mean for finance/ledger-service and what should I do?"<span class="tag">2 links</span></p>
  <p><span class="pi">3</span>"What is the office Wi-Fi password policy for guests at the Lisbon site?"<span class="tag">refusal</span></p>
</div>

<p class="small center">The dev account, the 21 sample pages, the chat page on a laptop</p>

<!--
[min 21.75] Live part under 60 seconds.
Say:
Now the real thing, on the dev account. 3 questions, in under 1 minute.
Question 1: watch the answer link to the GitLab page it used.
Question 2 names an error code and a service. The answer cites 2 pages.
Question 3 is not in our docs. The service must refuse.
If anything fails, I press the right arrow. The next slide shows the same 3 questions.

Before the talk (the day before and 30 minutes before):
1. Dev has 21 sample pages indexed: 11 GitLab pages (2026-11-25) and 10 Confluence pages (D-179, 2026-11-26). Check that no ingestion job has failed since.
2. Check the daily cap is not spent (40 a day in dev) and the kill switch is off.
3. Start the chat page: cd frontend/apps/standalone, then VITE_RAG_API_BASE_URL=<QueryApiEndpoint> pnpm run dev. The endpoint: aws cloudformation describe-stacks --region eu-west-1 --stack-name RagRetrievalStack --query "Stacks[0].Outputs[?starts_with(OutputKey,'QueryApiEndpoint')].OutputValue | [0]" --output text.
   A browser on localhost gets 403 request/disallowed-origin from dev: dev has no trustedOrigins and no OPTIONS route (seam test D6, live, 2026-11-26). The screenshots of 2026-11-26 used a local proxy. Set that up again, or the demo fails.
4. Ask the 3 questions once, so you know the answers. Dev answers on Converse with hybrid search since 26 Nov 17:55 UTC (D-180); the screenshots are from the earlier RetrieveAndGenerate path, so the wording and the link count can differ. Check the "1 link" and "2 links" tags against the new answers [VERIFY].

Sources:
All 3 questions: live in dev, 2026-11-26, after the citation-link fix D-163 (deployed 00:38 UTC); screenshots on the next slide. Refusal text: REFUSAL_TEXT (src/modules/answering/answer-policy.ts).
Question 2: in the screenshot, "Related pages" lists "Feature Flag Register". The exact-lookup rows behind it were temporary test rows; the table has 0 rows again, so live the answer shows its 2 citations only, until the first real sync fills the table.
If asked: "Who owns the communications during an incident?" found the incident runbook first (score 0.670), although "communications" is in no sample page (live, 2026-11-26). 3 questions were answered with citations in 3 to 5 s, and the legacy runbook was filtered (live, 2026-11-26).
Grounding varies: the same rollback question once scored 0.58 under the 0.7 threshold right after a pass (live, 2026-11-26). If question 1 refuses, say so; that is the check working.
The chat page is the local dev harness (frontend/apps/standalone, D-51), not Backstage: no Backstage host exists yet.
Demo practice: a live part under 60 s, the fallback 1 click away (docs/archive/research/presentation-practices-2026-11-25.md).
-->

---
clicks: 2
---

# The same 3 questions, as screenshots

<div class="shot-tabs">
  <span :class="{ on: $clicks === 0 }">1 · 1 link</span>
  <span :class="{ on: $clicks === 1 }">2 · 2 links, related pages</span>
  <span :class="{ on: $clicks === 2 }">3 · refusal</span>
</div>

<div class="shot-big">
  <img v-if="$clicks === 0" src="/ui-dev-answer.png" style="width: 860px" alt="The question 'How do I roll back a bad deployment?' and its answer: find the last-good image tag and trigger the deployer's /internal/deploy endpoint; 1 citation card linking to the Deployment and Rollback Runbook" />
  <img v-else-if="$clicks === 1" src="/ui-dev-related.png" style="width: 660px" alt="The question 'What does error PAY-5009 mean for finance/ledger-service and what should I do?' and its answer: a downstream ledger timeout; 2 citation cards, Incident Response Runbook and checkout-api Service, and under Related pages a link to the Feature Flag Register" />
  <img v-else src="/ui-dev-refusal.png" style="width: 860px" alt="The question 'What is the office Wi-Fi password policy for guests at the Lisbon site?' and the refusal card: Couldn't find a grounded answer. I couldn't find a grounded answer in the docs." />
</div>

<p class="small center">Dev, live answers, 26 Nov</p>

<!--
[min 21.75] 2 clicks. The fallback for the live demo. Skip it when the demo worked.
Say:
The demo did not work, so here are the same 3 questions, from 26 November.
1: the answer and 1 card that links to the runbook in GitLab.
Click 1: an error code. 2 cited pages, and under them a related page found by the code.
Click 2: a question that is not in our docs. The answer is "I couldn't find a grounded answer in the docs."

How to retake the screenshots:
1. Start the chat page against dev, as on the demo slide (with the local proxy; see seam test D6).
2. Use a browser window 1280 x 800, in the light theme.
3. Ask each question in a new conversation. Wait for the whole answer.
4. Screenshot the window, then crop to the question and its answer card: x 300, width 680, from y 262 (sips -c <height> 680 --cropOffset 262 300 in.png --out out.png).
5. Save them as presentation/slidev/public/ui-dev-answer.png, ui-dev-related.png and ui-dev-refusal.png.

Sources:
Screenshots: dev, 2026-11-26, after the citation-link fix D-163 (deployed 00:38 UTC), 1280 x 800, cropped to the answer card. They show the RetrieveAndGenerate path; dev switched to Converse with hybrid search at 17:55 UTC that day (D-180). Retake them before the talk if the live answers differ. The UI's own light panels are the real product. "Related pages: Feature Flag Register" came from temporary exact-lookup test rows, since deleted (the table has 0 rows; the real sync fills it).
4th screenshot, not shown: public/ui-dev-paused.png, the kill switch on: 429, titled "Service paused" (D-159).
Related pages: D-160. Refusal: FR-2, REFUSAL_TEXT.
-->

---

# Proven live in dev

<div class="stats compact">
  <div class="stat"><strong>1,427</strong><span>tests passed</span><small>26 Nov</small></div>
  <div class="stat"><strong>125</strong><span>failure modes listed</span><small>26 Nov</small></div>
  <div class="stat"><strong>57/63</strong><span>live checks passed</span><small>26 Nov; 6 findings</small></div>
  <div class="stat"><strong>21/21</strong><span>sample pages indexed</span><small>11 GitLab, 10 Confluence</small></div>
</div>

<div class="now compact single">
  <div class="col yes"><h3>Proven live</h3><p>Cited answers in 3 to 5 s, and refusals</p><p>The old runbook filtered out</p><p>Daily cap, pause, audit log</p><p>A new page: indexed, found, deleted</p><p>Failed sync cleans up</p><p>"comms" found for "communications"</p><p>Hybrid search ranks exact codes higher</p></div>
</div>

<p class="quality">Answer quality: judged on sample pages only. The golden set needs approved answers.</p>
<p class="def agentcore">AgentCore is an AWS service for building and running agents; we use only its Evaluations judges, offline.</p>

<!--
[min 22.5]
Say:
4 numbers, each with its date and source.
1,427 tests passed on 26 November, across the TypeScript, ingestion and eval suites. We list 125 ways the system can fail.
On 26 November we ran 63 live checks against dev. 57 passed.
All 21 sample pages are indexed: 11 from GitLab and 10 from Confluence.
On the Confluence pages, Bedrock kept the tables but lost the indentation of code.
This is a dev account with sample pages, not company pages. The next slide lists what is missing.
And 1 honest line: we have judged answer quality only on sample pages. The golden set needs approved answers first.
We use AgentCore only for that: its built-in judges grade answers offline, on a laptop. They are not in the answer path.

Sources:
If asked: the 6 findings led to 1 code fix: citations now link to the page. The other 5 are doc fixes, known limits and 1 open check.
Seam tests, live, 2026-11-26 (docs/live-proof-2026-11-26.md, D-163): 63 checks, 57 pass, 6 defects or doc mismatches. D1 the Bruno dev environment has no live URL; D2 citations carried s3:// URIs, so the UI showed no link and a cited page also showed as related: fixed by D-163 (deployed 00:38 UTC); D3 the 1 KB metadata limit applies to the metadata file, and an oversize metadata file is skipped silently; D4 a metadata file restored by deleting an S3 version is not reindexed; D5 an answer from the PII page was refused by grounding (score 0.47), cause unverified; D6 the standalone harness gets 403 from dev (no trustedOrigins, no OPTIONS route). So: 1 code fix (D2), 1 setup fix (D1), 1 doc correction (D3), 2 known limits (D4, D6) and 1 open check (D5, [VERIFY]) (D-163). "Failed sync cleans up": the ExportAll failure path on the 401 token took and released the lock, sent the email, raised the alarm and left the source stale (D-163, live, 2026-11-26). Earlier: 10 of 14 live checks passed on 2026-11-18, 0 failed, 4 not run.
Live, 2026-11-26: 11 sample pages indexed with semantic chunking (ingestion job 2026-11-25 17:35 UTC: 11 scanned, 11 new, 0 failed). Upload test: a new page in S3 indexed (1 new, 0 failed), found at score 0.835, answered with its citation; after delete and reindex it was gone (1 deleted). 3 questions answered with citations in 3 to 5 s; the legacy runbook filtered. "Who owns the communications during an incident?" found the runbook first (score 0.670).
If asked: also not proven: how long the sync takes at company size, and the budget stop.
21 of 21 (live, 2026-11-26): the 11 GitLab sample pages (ingestion job 2026-11-25 17:35 UTC, 11 new, 0 failed) and the 10 Confluence sample pages (D-179: ingestion job Q2SFVDZL8G, 10 scanned, 10 indexed, 0 failed; each of the 13 answerable cases has its page at rank 1 with Retrieve). What the Bedrock parser does with Confluence export_view HTML (D-179): tables become Markdown tables with the cells kept; code keeps its line breaks but loses its indentation, so YAML and Python lose their meaning; panel labels are dropped, their text kept; images keep the alt text, not the link. The pages are hand-written, not captured from a live site. Accepting the code loss is an open owner decision.
Hybrid search (D-180, live in dev since 2026-11-26 17:55 UTC): on 8 exact-code questions the right page came first in 5, not 4; IDN-388 rank 10 to 2; recall@12 equal. The AgentCore judges, 2 runs each: relevance 1.0 both; factual correctness 0.929 and 0.933; factual faithfulness 1.0 and 0.983 (1 case, c4, that semantic search refuses every time). "Judged on sample pages only": those runs, on the golden cases over the sample pages; no approved company answers exist yet.
Also proven live on 2026-11-26: the API is REGIONAL with TLS 1.2 or 1.3; TLS 1.1 is refused (D-169 amendment, D-180).
1,427: the green checkpoint at commit 2e739d6, 26 Nov: vitest (pnpm run check) 1052 tests, 1051 passed; ingestion unittest 304 passed; eval unittest 72 passed. 1051 + 304 + 72 = 1,427. If asked about the 1 vitest failure: it is the doctor test, which flags iCloud conflict copies (such as "file 2.ts") on my laptop; it is not a code fault. Before that: 1008 vitest tests at 84d67e3. 125: the unique ID rows of docs/system/failure-modes.md, counted 2026-11-26 (40 D, 49 Q, 11 P, 11 S, 8 C, 6 O; D6.2a included); not every row has a probe (for example D1.1, D6.4). Earlier counts: 946 tests on 25 Nov, 111 failure modes on 2026-11-18. 10 of 14: deploy 8 verification; the deploy 9 addendum then passed 5 of 5. 11 of 11 GitLab pages: now semantic chunks (live, 2026-11-26); on 2026-11-18 the same 11 pages indexed with fixed-size chunks (docs/live-proof-2026-11-18.md). The stat was 11/11 until the Confluence samples (D-179).
AgentCore: eval/score.py --judge agentcore calls the 4 AgentCore built-in judges per answered case; Faithfulness gates, the others are reported (D-154, D-155). It runs offline, never in the query Lambda.
Title: was "Proven in dev, and not yet" (option b); the gaps moved to their own slide on 2026-11-26.
Setup: deployed from a laptop with scripts/deploy-dev.sh; the GitLab source is a placeholder with no real token; no Confluence space. Public API: ADR-0019.
Deploy 11 (2026-11-19): follow-ups and the stale-session restart work in dev mode none, on the old Bedrock session (D-120, owner-checklist rows 8.2, 8.3). Follow-ups now use our own ConversationTable, 24 h (D-180); a live follow-up on it is not recorded [VERIFY]. Also not proven: the secret-header mode and session binding, alert email delivery, a GitLab CI run, tagged spend. The test count 1,427 is from before the D-180 tests were added.
-->

---

# 8 gaps, and what unblocks each

<div class="road tight">
  <div class="ritem"><span class="n">1</span><span>A real GitLab sync</span><span class="tag">token 401</span></div>
  <div class="ritem"><span class="n">2</span><span>Confluence</span><span class="tag">no spaces set</span></div>
  <div class="ritem"><span class="n">3</span><span>The ticket-code lookup table, a fresh watermark</span><span class="tag">need a real sync</span></div>
  <div class="ritem"><span class="n">4</span><span>Anyone with the URL can ask</span><span class="tag">built, off</span></div>
  <div class="ritem"><span class="n">5</span><span>A real Backstage host</span><span class="tag">needs a host</span></div>
  <div class="ritem"><span class="n">6</span><span>A golden set of approved answers</span><span class="tag">needs answers</span></div>
  <div class="ritem"><span class="n">7</span><span>A production account</span><span class="tag">platform team</span></div>
  <div class="ritem"><span class="n">8</span><span>Attachments, images and diagrams</span><span class="tag">not built</span></div>
</div>

<!--
[min 23.25]
Say:
Here is what is missing, with what unblocks each item.
1 to 3: the real sync has never run. The GitLab token gets 401, and no Confluence space is set.
So the lookup table for ticket codes is empty, and the index age still says 18 November.
4: on 26 November anyone with the URL can ask (API mode none, ADR-0019), as slide 13 showed. A shared-secret mode is built. The owner decides whether production turns it on.
5: no Backstage host runs our plugins yet.
6: the golden set, test questions with approved answers. The tool exists, and a script now drafts candidate questions. The approved answers do not exist yet.
7: today the tokens and the AWS account are personal, and I leave at the end of the year.
8: the index holds page text only, no attachments and no images.

Sources:
Live, 2026-11-26: the exact-lookup table has 0 rows and the index watermark is 2026-11-18 (stale: true), because the real sync has never run (GitLab token 401). No Confluence space is set in dev (verification 6b); the 10 Confluence sample pages were loaded by hand and must go before a real space syncs there (D-179, sample-confluence/README.md). API mode none: ADR-0019. Attachments and images: D-71 (attachment capture deleted), ticket 62.
If asked: the old "Next" items. 1: run the new sync on GitLab and Confluence; the first run also gives the real timing. 3: the golden set sets the 0.7 threshold. (The Converse path is decided: the A/B and the judges made it the default on 26 Nov, D-180.) 4 and 5: with the platform team, service accounts, so no token belongs to a person, and a company AWS account, then the first sync of real company pages.
If asked: in the shared-secret mode the Backstage backend adds a secret, and the API refuses any other caller. Real per-user sign-in needs a new design.
The sync on screen is design 69 Shape C.
Sync: design 69 Shape C, slices 69a to 69e built (D-133); slice 69g (Confluence as rendered HTML, D-126) built and deployed to dev on 2026-11-25, never run on real Confluence. Secret header: ADR-0020. deployment/production.json has no apiProtection key, so production stays in mode none (DEFAULT_API_PROTECTION, infra/api-protection.ts) until the owner decides; DEPLOYER.md, "Questions for the owner", question 1, asks. Evals: ADR-0008, ticket 13, eval/; follow-up refusals measured there too (D-120). Deploy guide: DEPLOYER.md.
-->

---

# 3 areas to explore next

<div class="areas">
  <div class="area"><h3>An MCP server, chosen</h3><p>Cursor and Kiro ask the docs as a tool, through AgentCore Gateway.</p><p class="need">Not built, not in the first release. It keeps the cap and the checks.</p></div>
  <div class="area"><h3>Attachments and images</h3><p>Index the files and pictures on a page, not only its text.</p><p class="need">A test on 10 real diagrams first. A new embedding model means a new index.</p></div>
  <div class="area"><h3>Rewrite and judge</h3><p>Follow-ups are rewritten today. Next: split compound questions, judge offline.</p><p class="need">Needs the golden set. An agent loop stays closed.</p></div>
</div>

<p class="def tight">MCP is an open protocol that lets AI agents call tools, such as our ask-the-docs API.</p>

<!--
[min 24.25]
Say:
3 areas. The first is decided; the other 2 are ideas.
1: an MCP server, so coding agents such as Cursor and Kiro can ask the docs as a tool.
AgentCore Gateway runs it and calls our same API. So every agent answer keeps the grounding check, the masking, the cap and the audit record.
It is not built yet, and it is not part of the MVP.
2: attachments and images. Today we index page text only. A spike comes first: quality and cost on 10 real diagrams.
3: rewrite and judge the question. A follow-up is already rewritten into a standalone question. Splitting a compound question is next.
A full agent loop stays closed. A backup slide gives the 4 reasons.
The golden set decides all 3.

Sources:
MCP: D-162 (2026-11-26, owner): built on Amazon Bedrock AgentCore Gateway, an API Gateway stage target pointing at POST /query; we write the tool definition, AWS runs the MCP endpoint. It supersedes "Gateway or our own SDK code: undecided" in D-154. Not built, not MVP (D-154); first clients Cursor and Kiro. Because the Gateway calls /query, every agent answer keeps the grounding check, PII masking, the daily cap and the audit record. [VERIFY] the company counts a Gateway-hosted MCP as our own (D-152). Today AgentCore is used only as AgentCore Evaluations, offline on a laptop (D-154, D-155). AgentCore in eu-west-1: available (docs/research/agentcore-fit-2026-11-25.md, read 2026-11-25).
Attachments and images: D-71 (attachment capture deleted; re-adding starts from a new ticket), ticket 62 (a new embedding model is a one-way door: it replaces the index and re-embeds every page).
Rewrite and judge: the follow-up rewrite is on, on the Converse path (D-180, converse-generation.ts REWRITE_SYSTEM_PROMPT). QUERY_DECOMPOSITION exists only on the RetrieveAndGenerate rollback path, default off (src/compose.ts:221, src/adapters/bedrock/s3-vectors-retrieval.ts: "helps compound questions but adds latency"); the default Converse path has no split yet. Judges: AgentCore Evaluations built-in judges, offline (D-154, D-155). Agent loop: D-142 as amended by D-148 (decision-log, "Amended" bullet): the reason no longer rests on cost; it needs a Managed KB (AgenticRetrieveStream), its guardrails cannot mask, the cost per question varies (an estimate of 1.6 to 3.5 times; docs/research/why-not-native-aws-2026-11-25.md, D-148 "Corrected figure"), and no evidence shows a need. Backup slide "1 search, 1 answer". Closed; reopens only with evidence that multi-part questions fail, and a new ADR; it would stay inside the same cap and the same grounding check.
If asked (the old "Later" slide): more sources, each 1 adapter on the shared engine; Lucid and SharePoint not researched; Jira comes back only with a service account and per-user access (D-47: an unauthenticated read would bypass ADR-0010). Teams add their own GitLab group with 1 line in catalog-info.yaml: a proposal (design 57 v3, ticket 57, annotation rag.internal/rag-index: "true").
-->

---
layout: center
---

# 3 points, 1 ask

<div class="sum">
  <p><span class="pi">1</span>1 question gets an answer with links to its pages, or a refusal.</p>
  <p><span class="pi">2</span>No paid call runs before the pause switch and the daily cap say yes.</p>
  <p><span class="pi">3</span>It all runs in the EU on managed services, for tens of USD a month.</p>
</div>

<p class="ask"><b>Our ask:</b> service accounts for GitLab and Confluence, and a company AWS account.</p>

<p class="small center">Which of these decisions would you challenge? · Docs: docs/index.md · Q&A: presentation/qa-prep.md</p>

<!--
[min 25, then questions to min 28; at the latest min 30] Questions are taken on this slide.
Say:
3 points to keep.
1: you ask 1 question, and you get an answer with links, or an honest refusal.
2: nothing costs money before the pause switch and the cap say yes.
3: it runs in the EU, on managed services only, for tens of USD a month.
And 1 ask. Today the tokens and the AWS account are personal, and I leave at the end of the year.
We need service accounts for GitLab and Confluence, and a company AWS account, from the platform team.
Thank you. Which of these decisions would you challenge?

Sources:
Point 1 and 2: "Proven live" on the slide "Proven live in dev" (cited answers, refusals, daily cap, pause; verification 2.2, 2.3; deploy 8 and 9). Point 3: the stacks in eu-west-1 (docs/system/architecture.md, section 5) and the model call through an eu. inference profile that can route to other EU Regions (AGENTS.md rule 1); no server (the slide "2 paths, no servers"); about 10 USD at the dev cap of 40 a day, at most about 43 USD at the production cap of 125 (D-147; the cost slide). The ask: the slide "8 gaps, and what unblocks each", items 1, 2 and 7 (DEPLOYER.md).
Decisions: docs/decision-log.md. The hardest questions and short answers: presentation/qa-prep.md. The backup slides (fine-tuning, exporters, Sonnet to Haiku, ExportAll, IngestAll, the feedback email, no agent loop) follow; show 1 only on request.
-->

---
layout: center
---

# Backup

<p class="small">Shown only when someone asks</p>

<!--
[backup] Not part of the 28 minutes.
The 7 slides after this one: Why not fine-tune?, Read-only tokens (the exporters), Sonnet 4.5 was Legacy, ExportAll, IngestAll, the feedback email (added 2026-11-26, D-167), and why there is no agent loop (added 2026-11-26, D-142 as amended by D-148). ExportAll and IngestAll moved here on 2026-11-25 (best-practices review, fix 1); the other 3 on 2026-11-26, to pay for the slides on what we ruled out, the gaps and the next areas. The old "Later" slide merged into "3 areas to explore next".
-->

---

# Why not fine-tune?

<div class="opts">
  <div class="opt lose decided"><b>Fine-tune the model</b><span>Retrain for each change; no page to cite</span><em>Rejected</em></div>
  <div class="opt lose decided"><b>Paste in every page</b><span>Too big for 1 call; each question pays for all</span><em>Rejected</em></div>
  <div class="opt win decided"><b>Retrieve 12 chunks</b><span>Fresh after each sync; cites its pages</span><em>Chosen</em></div>
</div>

<!--
[backup] Show only on request.
Say:
1 line each, for those who know RAG already.
Fine-tuning trains the model on our pages. Every change needs a new training run, and a trained fact has no page to cite.
Pasting every page into the prompt does not fit 1 call, and every question would pay for all of it.
Retrieval reads only 12 chunks and can cite each page.

Sources:
Fine-tuning: Pinecone, IBM and MongoDB (docs/research/rag-intro-explainers-2026-11-19.md, sections 1.3, 1.6, 1.7); "No fine-tuning" (docs/aws-best-practices-2026-11-18.md, GENOPS05).
Size: 960 GitLab projects and 127 Confluence spaces (D-121); "does not fit" is my estimate. The cost model assumes about 6,000 input tokens per question (docs/system/alternatives-and-cost.md).
Long inputs: Liu et al., "Lost in the Middle", 2023 (research note, section 1.9).
-->

---

# Read-only tokens, listed sources only

<span class="target">In dev, only the failure path ran</span>

<div class="flows">
<MiniFlow :width="760" colour="#1D8102" :labels="['B', 'C']" :items="[
  { name: 'GitLab', ext: true, lines: ['listed projects', '.md files only'] },
  { name: 'Exporter', icon: 'lambda', lines: ['read_api token', 'changed commits'] },
  { name: 'S3 bucket', icon: 's3', lines: ['changed pages', '+ 1 metadata file'] },
]" />
<MiniFlow :width="760" colour="#1D8102" :labels="['B', 'C']" :items="[
  { name: 'Confluence', ext: true, lines: ['listed spaces', 'changed pages'] },
  { name: 'Exporter', icon: 'lambda', lines: ['scoped token', 'changed versions'] },
  { name: 'S3 bucket', icon: 's3', lines: ['rendered HTML', '+ 1 metadata file'] },
]" />
</div>

<!--
[backup] Show only on request.
Say:
2 rows, 1 for each source. Both exporters are Python Lambdas on 1 shared engine.
Top row, GitLab: a token that can only read. It reads only the projects we list, and only Markdown files.
If the newest commit has not changed, the project costs nothing more.
Bottom row, Confluence: a scoped token that can only read spaces and pages.
It reads only the listed spaces, and only pages with a new version number.
A page labelled deprecated is still exported, and the search filter drops it.

Sources:
If asked: We store each Confluence page as rendered HTML. Bedrock parses the HTML. Our own converter is gone. It has never run against real Confluence.
If asked: At company size the lists hold 960 projects and 127 spaces.
Engine: D-50. GitLab: REST API v4, read_api scope (read_repository cannot list files), token in Secrets Manager; listed projects only, closed by default (ADR-0010); .md up to 1 MB (D-11). ingestion/gitlab_export/gitlab_client.py.
Confluence: REST API v2, read:space:confluence and read:page:confluence; the exact auth form is not yet confirmed at a live run. ingestion/confluence_export/confluence_client.py.
Rendered HTML: design 69 v5, decision D12, slice 69g; D-126, deployed to dev, never run on real Confluence (body-format=export_view, .html files; confluence_client.py read_page, content.py). It supersedes the storage-to-Markdown converter of D-62, now deleted.
Labels are read on every run, because a label does not change the page version (D-101). Lists as bundled JSON files, because Lambda environment variables allow 4 KB (D-121).
Today the GitLab token belongs to a person, and no Confluence space or token is configured in dev (verification 6b). The GitLab exporter ran once in dev, on 2026-11-26 (ExportAll execution seam-test-2026-11-26): the token got HTTP 401, so it stopped with SourceUnavailable and wrote nothing (docs/live-proof-2026-11-26.md, section 6; D-163). The Confluence exporter has never run.
-->

---
clicks: 3
---

# Sonnet 4.5 was Legacy, so Haiku 4.5

<p class="chose">Converse writes from our own hybrid search; the model is configuration.</p>

<div class="opts tight">
  <div v-click class="opt win" :class="{ decided: $clicks >= 3 }"><b>Converse</b><span>After our hybrid search; default since 26 Nov</span><em>Chosen</em></div>
  <div v-click class="opt risk" :class="{ decided: $clicks >= 3 }"><b>RetrieveAndGenerate</b><span>1 managed call; no hybrid search on S3 Vectors</span><em>Rollback</em></div>
  <div v-click class="opt win" :class="{ decided: $clicks >= 3 }"><b>Claude Haiku 4.5</b><span>Fast, low cost; Sonnet 4.5 was marked Legacy</span><em>Chosen</em></div>
</div>

<!--
[backup] 3 clicks. Show only on request.
Say:
Click 1: since 26 November our Lambda runs the hybrid search, then 1 Converse call writes the answer.
Our own parser checks that each citation names a passage we sent.
Click 2: RetrieveAndGenerate searches and writes in 1 managed call. It was the default until 26 November.
Through a Knowledge Base it cannot run hybrid search on S3 Vectors. So it is now the rollback, 1 setting away.
Click 3: our first dev deploy called Sonnet 4.5, and Bedrock said the model was Legacy.
We moved to Claude Haiku 4.5 through an eu. inference profile. The model is configuration, not code.

Sources:
If asked: Our first custom prompt for RetrieveAndGenerate returned empty citations, so every answer was refused. It lacked a required placeholder.
If asked: The built code now ships our own prompt file, with that placeholder. Dev ran the built-in one on 18 November; since the 2026-11-25 deploys it runs the bundled prompt file.
Title: option (b) of the phrasing review. Option (a), "1 call to Bedrock", is not true per question: the grounding check and the judge are 2 more calls (worked example).
GENERATION_PATH converse and RETRIEVAL_MODE hybrid since D-180 (2026-11-26; live in dev, query Lambda environment read 2026-11-26); rollback: context generationPath=retrieve-and-generate. Converse system prompt: SYSTEM_PROMPT in src/adapters/bedrock/converse-generation.ts; an unknown citation marker, or none, makes the draft refusal-eligible (D-37). RetrieveAndGenerate prompt file: infra/prompts/generation-prompt.txt, bundled into the query Lambda and read at cold start by loadBundledGenerationPrompt (src/adapters/bedrock/s3-vectors-retrieval.ts); dev and production use the same file; no switch (D-129, amended 2026-11-19; deployed to dev 2026-11-25, D-129 heading). Custom template failure on 2026-07-28: no $output_format_instructions$ (D-129, evidence 1). A custom template must contain $search_results$ and $output_format_instructions$ (Bedrock User Guide, kb-test-config.html, checked 2026-11-18; D-58).
Converse path: src/adapters/bedrock/converse-generation.ts (D-100, made the default by D-180); the Rerank step in eu-central-1 runs only when a reranker ARN is configured.
Sonnet 4.5: "This Model is marked by provider as Legacy" (the D-45 amendment, 2026-11-18; D-86 maps that error). Haiku 4.5 is Active in our account; the 5.x Claude models are not available; production still chooses its model by measurement (D-45 amendment, ticket 14). Regions: the eu. profiles route only to 6 EU Regions: eu-north-1, eu-west-3, eu-south-1, eu-south-2, eu-west-1 and eu-central-1 (live ListInferenceProfiles, eu-west-1, 2026-11-26; EU_INFERENCE_REGIONS in infra/config.ts; D-164). The deploy check in infra/model-residency.ts allows 8 European Regions; London (eu-west-2) and Zurich (eu-central-2) are in that list, but no eu. profile routes to them. Tagged profile: D-56, D-107. No model ID in code: AGENTS.md rule 2.
-->

---
clicks: 4
---

# ExportAll copies the pages in batches

<span class="target">In dev, only the failure path ran</span>

<SyncV5 part="export" :step="$clicks" />

<!--
[backup] 4 clicks. Show only on request.
Say:
This sync has been in dev since 25 November. On 26 November we ran ExportAll once.
The GitLab token got 401, so it took the failure path: lock released, email sent, alarm raised.
ExportAll is the first of 2 workflows. It starts twice a day. GitLab and Confluence run in 2 branches.
Click 1: each branch adds a DynamoDB lock and plans batches. The batch sizes are estimates.
Click 2: the batches run 1 at a time. Each saves a checkpoint every 200 documents.
A batch that times out counts as incomplete. The later batches still run.
Any other error stops that source and sends an email. The next run continues from the checkpoint.
Click 3: a usable source starts IngestAll. ExportAll does not wait.
Click 4: size. A first import of 960 projects takes about 6 hours. That is an assumption, not a measurement.

Sources:
.scratch/architecture-review-2026-11/design-69-sync-shape-c-v5.md, sections 3 to 7.3; D-133, D-136; infra/constructs/export-all-construct.ts, infra/constructs/sync-timing.ts. Deployed to dev on 2026-11-25 08:16 UTC (D-133 heading). The D-136 and D-137 code is in dev since the 12:46Z deploy of 2026-11-25 (docs/decision-log.md, the live check after that deploy). 1 run: execution seam-test-2026-11-26 on 2026-11-26. AddLock acquired the lock; ExportBatch failed with SourceUnavailable (HTTP 401 on meridian/handbook); ReleaseLockOnFailure released it; NotifyFailure sent "RAG sync: export failed (gitlab)"; the run ended in ExportAllFailed without starting IngestAll; ExportAllFailedExecutionsAlarm and IngestionExportErrorsAlarm went to ALARM; source#gitlab stayed stale (docs/live-proof-2026-11-26.md, section 6; D-163). The success path and the batch timeout path have not run.
D-136: a timed-out batch (Sandbox.Timedout, Lambda.Unknown, States.Timeout) returns complete false; summarise gives incomplete; IngestAll indexes the source without a watermark (D-27). Every other batch error, for example LockLost, still stops the source.
ExportAll timeout 24 h. Lock 24 h 30 min (SOURCE_LOCK): a source that times out is skipped by the next scheduled run. Checkpoint every 200 documents. No clock checks (D5): every limit is a timeout or a count.
Pacer: GitLab 80 calls a minute, Confluence 300. First import: 960 projects = 48 batches, 1 run, about 6 h; 127 Confluence spaces about 3 h. The weights (30 and 3 calls per project) are ASSUMED; the owner has no corpus numbers. The 24 h bound holds about 1,820 GitLab projects (design 69 section 7.3; failure-modes D3.10, D1.2).
-->

---
clicks: 4
---

# IngestAll indexes 1 source at a time

<span class="target">In dev, not run yet</span>

<SyncV5 part="ingest" :step="$clicks" />

<!--
[backup] 4 clicks. Show only on request.
Say:
IngestAll is the second workflow. It indexes 1 source at a time: GitLab, then Confluence.
Click 1: it starts the ingestion job and polls it every 60 seconds. A failed read retries 4 times.
The 24 hour workflow timeout is the only other bound.
Click 2: a complete job and a complete export record the watermark. After an incomplete export, the old watermark stays.
A failed job sends an email. So does an unknown outcome, and it keeps the lock until it expires (D-134).
Every other path removes the lock, and the next source runs.
Click 3: GitLab pages are Markdown. Confluence pages are rendered HTML.
Click 4: the lock lasts 24 hours 30 minutes, longer than the 24 hour timeout.

Sources:
Design 69 v5, section 3.3, D-134 and D-136: IngestAll timeout 24 h; KB_BUSY_RETRY 6 retries; no poll limit (D18). GetIngestionJob: 30 s timeout, 4 retries (States.Timeout, BedrockAgent.InternalServerException, BedrockAgent.ServiceUnavailableException), 5 s backoff 2 with full jitter, at most 75 s of wait; past that it goes to NotifyHold. The Step Functions name of a 503 is [VERIFY]. Unknown job outcome alerts and holds the lock. A failed source does not stop the next one (D-98).
Freshness alarm: 22 h (D-137). Lock: 24 h + 30 min margin = 24 h 30 min (SOURCE_LOCK, sync-timing.ts). Rendered HTML: D12, D-126. Not run live yet.
-->

---
clicks: 4
---

# A thumbs-down lands in the alarm inbox

<span class="target">Built, not deployed yet</span>

<FeedbackFlow :step="$clicks" />

<!--
[backup] 4 clicks. Show only on request.
Say:
This is built and tested, but not deployed yet. No email has gone out.
A thumbs-down now reaches us by email, at most 25 a day.
Click 1: a thumbs-down goes to POST /feedback. The same Query Lambda writes 1 item to FeedbackTable.
Click 2: the table stream starts a second function, FeedbackNotifyFn. Only thumbs-down items start it.
It waits up to 5 minutes and sends 1 email per batch. A repeat on the same answer sends nothing.
Click 3: a counter in CostTable allows 25 emails a UTC day. Then 1 closing line, then silence until midnight UTC.
Click 4: the email goes to OpsAlerts, our alarm inbox. It has the traceId, the category and the comment.
It never has the IP address or the question. To read the question, search the audit log by traceId.
A batch that fails 3 times goes to a failure queue, and an alarm fires.

Sources:
docs/decision-log.md D-167 (owner decisions 2026-11-26, ticket 71, not deployed); docs/RUNBOOK.md "Feedback emails".
infra/constructs/feedback-notify-construct.ts: filter verdict = down, batch 25, window 300 s, 2 retries, FeedbackNotifyFailureQueue, FeedbackNotifyErrorsAlarm.
Why the counter is in CostTable: the FeedbackTable key is the traceId, which any caller of /feedback chooses (D-167).
-->

---

# 1 search, 1 answer: why there is no agent loop

<div class="road">
  <div class="ritem"><span class="n">1</span><span>Bedrock's agentic retrieval needs a Managed KB; we keep our own store</span><span class="tag">ADR-0017</span></div>
  <div class="ritem"><span class="n">2</span><span>Its guardrails can block, but cannot mask personal data</span><span class="tag">masking</span></div>
  <div class="ritem"><span class="n">3</span><span>Estimate: a loop costs 1.6 to 3.5 times as much, and the cost varies</span><span class="tag">cost</span></div>
  <div class="ritem"><span class="n">4</span><span>No evidence yet that multi-part questions fail</span><span class="tag">golden set</span></div>
</div>

<p class="refusal">It reopens with evidence and a new ADR. It keeps the cap and the grounding check.</p>

<div class="mini-gap"><PassVsLoop /></div>

<!--
[backup] Show only on request.
Say:
Every question gets 1 search and 1 answer. The model chooses no tools. 4 reasons.
1: Bedrock's own agentic retrieval needs a Managed Knowledge Base. We keep our own vector store.
2: its guardrails can block, but they cannot mask personal data. Our answer guardrail masks 6 types.
3: we estimate that a loop costs 1.6 to 3.5 times as much per question. This is a price model, not a measurement. The cost also changes from question to question.
4: we have no evidence that we need one. The golden set can show it: multi-part questions that fail.
Cost alone is no longer the reason. At our size the difference is a few USD a month.
If the evidence comes, a new ADR picks the loop. It must keep the 1 grounding check, the cap and the masking.

Sources:
D-142 as amended by D-148 (owner, 2026-11-25; docs/decision-log.md, D-142 "Amended" bullet): "Reason 1 no longer rests on cost"; the rule stands because AgenticRetrieveStream needs a Managed Knowledge Base and we keep our own vector store (ADR-0017 amendment of 2026-11-25); its guardrails reject ANONYMIZE, so PII masking would move after the call; a loop makes the cost per question variable (an estimate of 1.6 to 3.5 times; the first run's 1.2 to 2.7 in the D-142 text is corrected by D-148, "Corrected figure"); and no evidence shows a need.
1.6 to 3.5 times: docs/research/why-not-native-aws-2026-11-25.md, "Cost at 25 users", the same-day correction: with the 3,000-token tool set AWS documents, the Harness costs 51.19 to 108.66 USD a month against 31.44 today. The first run (1,000 tokens) gave 1.2 to 2.7 times; D-148 "Corrected figure" (2026-11-26) records the correction. Both are script output from the AWS Price List API, eu-west-1, with assumed token counts ("Assumptions, not measured").
Reopen (D-142, ADR-0017 risk 3): multi-part, comparison or multi-hop questions fail in the cutover check or the golden set (ticket 13); then a new ADR picks a custom loop, for example with Strands. A Managed KB for an agentic lane is no longer an option: D-149 closed the Managed KB. Either must keep AnswerPolicy.finalise as the only grounding gate, count each model call against the cap, keep PII masking and prove EU residency. AGENTS.md rule 5.
If asked: it is not a technical limit. It is an owner decision on control and evidence (AGENTS.md rule 5; qa-prep Q14).
If asked: a follow-up adds 1 rewrite call before the search (D-180). That is still 1 search and 1 answer, not a loop.
-->
