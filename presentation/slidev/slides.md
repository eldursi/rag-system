---
theme: seriph
title: Ask the docs
info: |
  The rag-system: cited answers from approved GitLab and Confluence pages, on AWS Bedrock in the EU (eu-west-1).
  A 28-minute talk for engineers who may not know RAG yet: 25 minutes of slides and a live demo, then questions. 7 backup slides follow.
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
Sources: docs/system/system-map.md.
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
Sources: ingestion/gitlab_export/gitlab_client.py (.md files of listed projects); backstage.io/docs/features/techdocs.
-->

---
clicks: 4
---

<div class="kicker">RAG</div>

# The model has never read <span class="acc">our docs</span>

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
Sources: sample-corpus/runbooks/incident-response.md and incident-response-legacy.md (the left and middle panels are illustrations); AWS, "What is RAG?".
-->

---
clicks: 3
---

<div class="kicker">RAG</div>

# 2 phases: <span class="acc-index">index</span> ahead of time, <span class="acc-answer">answer</span> in seconds

<RagPhases :step="$clicks" />

<div class="terms">
  <div><b>Chunk</b><span>A passage of 1 page</span></div>
  <div><b>Vector</b><span>Close means similar</span></div>
  <div><b>Index</b><span>Finds the closest fast</span></div>
  <div><b>12 nearest</b><span>What the model reads</span></div>
</div>

<!--
[min 4] 3 clicks.
Say:
RAG has 2 phases, so I draw them as 2 rows.
Click 1, the green row: index. This runs ahead of time, and again after each sync.
We cut each GitLab and Confluence page into chunks, short passages of up to 512 tokens.
A token is a short piece of a word. The cut falls between sentences, where the meaning changes.
An embedding model turns each chunk into a list of numbers that stands for its meaning.
That list of numbers is a vector. The vectors of both tools go into 1 index, S3 Vectors.
Click 2, the blue row: answer. This runs for each question, in seconds.
The question becomes a vector too, and we find the 12 best chunks.
The model reads the question and those chunks, and writes an answer with links.
Click 3: 1 search covers both tools. Keep the colours: green is the sync, blue is the question.
Sources: infra/constructs/s3-vectors-kb-construct.ts (semantic chunking); `DEFAULT_NUMBER_OF_RESULTS` in src/implementations/bedrock/knowledge-base-retrieval.ts; ADR-0021.
-->

---
clicks: 4
---

<div class="kicker">RAG</div>

# Embeddings put similar passages <span class="acc">close together</span>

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
Sources: sample-corpus/runbooks/incident-response.md, "Escalation path" (the map positions are drawn by hand; the 4 numbers are real Titan V2 output).
-->

---
clicks: 8
---

<div class="kicker">RAG</div>

# An example question, <span class="acc">from start to finish</span>

<WorkedExample :step="$clicks" />

<div class="terms two oneline">
  <div><b>Amazon Bedrock</b><span>runs the models and the checks</span></div>
  <div><b>Grounding</b><span>the passages support the answer</span></div>
</div>

<!--
[min 7.5] 8 clicks.
Say:
Here is an example question, from a live check in dev.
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
Click 8: steps 2 and 3 are our own search in S3 Vectors. Steps 4 and 5 are 1 call to Amazon Bedrock.
2 more calls check the answer: the grounding check, and the non-answer check, a small model call that asks whether the draft answers the question.
Sources: docs/archive/verification-2026-11-18.md (check 2.2); src/implementations/s3vectors/hybrid-retrieval.ts; src/implementations/bedrock/converse-generation.ts; `AnswerPolicy.finalise` in src/modules/answering/answer-policy.ts.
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
Sometimes no passage supports an answer. Then the service says "I couldn't find an answer to this in the docs."
You can trust a linked answer only because the service is also willing to say no.
And you can ask a follow-up. We keep a conversation for 24 hours. "New conversation" starts again.
Sources: `REFUSAL_TEXT` in src/modules/answering/answer-policy.ts; src/implementations/dynamo/dynamo-conversation-store.ts (the screenshot is the chat UI against a stub API).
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
This is the blue row of slide 4: our Lambda searches S3 Vectors, our index, and Haiku writes the answer.
On the left, outside AWS: Backstage, our developer portal, where an employee asks.
Inside AWS, our stacks are in 1 Region, eu-west-1. The model call can run in another EU Region.
2 words on screen are new. A Knowledge Base is the Bedrock part that indexes our pages.
A guardrail is a set of policies that Bedrock applies. We come back to both.
Click 1: the sync path, the green dashed arrows A to F. It refreshes the pages twice a day.
GitLab and Confluence, where the pages live, are bottom left.
The 2 paths meet in 2 places: DynamoDB and S3 Vectors.
There is no server and no container. We use only managed services.
The next slides walk through both paths.
Sources: docs/system/system-map.md; docs/system/diagrams.md; infra/model-region-check.ts.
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
Is the Content pause on, to withdraw a page at once? Then the answer is 503, titled "Paused for a content fix". Is the Spend stop on? Then it is 429, titled "Paused: spending limit".
Is the daily cap reached? Then the answer is 429 until midnight UTC.
Sources: src/implementations/dynamo/dynamo-freshness-check.ts; src/implementations/dynamo/dynamo-cost-guard.ts; docs/RUNBOOK.md, "Content pause".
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
Then the non-answer check, 1 more small model call, asks whether the draft really answers the question.
Click 4, step 7: the answer goes back with its citations and the age of the index.
We write 1 audit record first. If that write fails, the user gets an error, not the answer.
The next slide opens up the guardrails.
Sources: src/implementations/s3vectors/hybrid-retrieval.ts; src/implementations/bedrock/converse-generation.ts; src/modules/answering/answer-policy.ts; docs/system/non-functional-requirements.md (NFR-5).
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

<p class="refusal">Grounding stops it? <b>"I couldn't find an answer to this in the docs."</b><br>Guardrail 1 blocks the question? <b>"I can't help with this request."</b></p>

<p class="small center">Names, email, phone and username are not masked. 5 content filters, 3 of them at MEDIUM.</p>

<p class="def tight first-value"><b>0.7 is a first value.</b> An Evaluation set, test questions with approved answers, will set it.</p>

<!--
[min 12.75] 4 clicks.
Say:
Bedrock Guardrails has 6 policy types. We use the 3 outlined at the top, in 2 guardrails.
Click 1: inside the Bedrock call, guardrail 1 checks the question with 5 content filters and a prompt-attack filter. A blocked question gets no draft.
Click 2: the same guardrail masks 6 types of data in Haiku's draft, such as passwords and AWS keys.
It does not mask names, email, phone or username. People ask the docs who to contact.
Click 3: guardrail 2 is the grounding check. Below a score of 0.7, the user gets the refusal.
Click 4: the user sees 1 of 2 texts, and no citations.
0.7 is a first value, not yet calibrated. An Evaluation set will set it: test questions with approved answers.
Sources: `INPUT_CONTENT_FILTERS` and `OUTPUT_PII_ENTITIES` in infra/constructs/query-api-construct.ts; `GUARDRAIL_BLOCK_TEXT` in src/modules/answering/answer-policy.ts; ADR-0008.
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
Click 2: the search still returns the 12 best chunks. No page mentions Wi-Fi or Lisbon.
Click 3: the model replies, but cites no passage.
Click 4: no citation, so nothing to score. The service refuses before the grounding check.
Click 5: the user gets the fixed sentence and no links.
Click 6: the audit record keeps the reason: no-evidence.
Click 7: when half the questions in 1 hour are refused, the RefusalRate alarm emails us.
Click 8: no guess, in 1.9 seconds.
Sources: src/modules/answering/answer-policy.ts (0 citations means refusal); `RefusalRateAlarm` in infra/constructs/observability-construct.ts; 1 dev audit record of 26 Nov, before hybrid search went live.
-->

---

# Every employee may read every page we index

<div class="areas access">
  <div class="area"><h3>Approved sources only</h3><p>Each content owner confirms that every employee may read it.</p><p class="need">So no answer needs a check per user.</p></div>
  <div class="area risk"><h3>Today: no sign-in</h3><p>Mode <b>none</b>: anyone with the URL can read what we index.</p><p class="need">An accepted risk. In effect, the corpus is public.</p></div>
  <div class="area"><h3>Secret header: built</h3><p>Mode <b>secret-header</b>: only the Backstage backend can call the API.</p><p class="need">The owner decides it for production.</p></div>
</div>

<div class="audit"><img src="/icons/logs.svg" alt="" /><p>The audit record keeps each question and IP for 1 month. <b>No audit record, no answer.</b></p></div>

<div class="mini-gap tight"><AccessRoutes /></div>

<!--
[min 14.25]
Say:
Who may ask, and what can they read?
Left: we index only sources whose content owner confirms that every employee may read them. So no answer needs a check per user.
Middle: today the API has no sign-in. Anyone with the URL can read what we index. The owner accepted that risk.
Right: a shared-secret mode is built. Then only the Backstage backend can call the API. The owner decides it for production.
Bottom: each answer first writes 1 audit record, with the question and the IP, kept 1 month. No record, no answer.
Sources: ADR-0010; ADR-0019; ADR-0020; infra/api-protection.ts; docs/system/data-flow-inventory.md.
-->

---

# Until the company gateway, ask from your coding tool

<div class="mini-gap"><McpRoute /></div>

<div class="audit"><p><code>claude mcp add --transport http rag-docs &lt;gateway URL&gt;</code></p></div>

<div class="areas">
  <div class="area"><h3>Claude Code: proven</h3><p>1 call answered with a citation.</p><p class="need">Cursor and Kiro: not tested yet.</p></div>
  <div class="area risk"><h3>Dev only, no sign-in</h3><p>Anyone with the URL can ask.</p><p class="need">Each answer counts toward the cap.</p></div>
  <div class="area"><h3>Then we hand over</h3><p>Your tool moves to the company gateway.</p><p class="need">The test gateway goes.</p></div>
</div>

<p class="def tight">MCP is an open protocol that lets AI agents call tools, such as our ask-the-docs API.</p>

<!--
[min 14.75]
Say:
Until the platform team sets up the company MCP gateway, you can ask the docs from an AI coding tool.
MCP is an open protocol that lets AI agents call tools.
Diagram: the tool calls ask_the_docs on a test gateway in dev. The gateway calls the same POST /query.
Command: 1 line adds it to Claude Code. The URL and the Cursor and Kiro settings are in docs/connect-ai-coding-tool.md.
Left: Claude Code connects, and 1 call answered with a citation. Cursor and Kiro are not tested yet.
Middle: there is no sign-in, as for the API. Each answer counts toward the daily cap.
Right: when the company gateway exists, we hand over and remove the test gateway.
Sources: D-207; infra/constructs/mcp-gateway-construct.ts; .scratch/mcp-gateway/issues/02-dev-pilot.md and 03-hand-over-to-company-gateway.md.
-->

---
transition: fade
clicks: 3
---

# Copy only what changed

<ArchDiagram scene="sync1" :step="$clicks" />

<!--
[min 15.5] 3 clicks.
Say:
Now the green path, the sync. This is the green row of slide 4.
Click 1, step A: at 03:00 and 12:00 UTC, the ExportAll workflow adds a DynamoDB lock for each source.
The lock expires, and only 1 run writes a source at a time.
Click 2, step B: the exporter asks only for what changed since the last complete sync.
Click 3, step C: it writes only the changed pages to S3, each with a small metadata file.
A listing error stops the run before anything is marked deleted. A GitLab outage cannot empty the index.
Sources: `SYNC_SCHEDULE_HOURS_UTC` and `SOURCE_LOCK` in infra/constructs/sync-timing.ts; infra/constructs/export-all-construct.ts; ingestion/common/engine.py.
-->

---
transition: fade
clicks: 4
---

# Index, then record the last complete sync

<ArchDiagram scene="sync2" :step="$clicks">
  <p class="def arch-def">The last complete sync is when a source was last captured completely.</p>
</ArchDiagram>

<!--
[min 16.5] 4 clicks.
Say:
Click 1, step D: when ExportAll ends, it starts the second workflow, IngestAll.
IngestAll starts 1 ingestion job per source. The job cuts each new page into chunks and embeds them.
Click 2, step E: the vectors go into S3 Vectors. In dev we indexed 21 sample pages this way: 11 GitLab pages and 10 Confluence pages, 0 failed.
Click 3, step F: after a complete job, IngestAll has the exporter record the last complete sync in DynamoDB and remove the DynamoDB lock.
That record in DynamoDB is the time the source was last captured completely.
Answers show stale if it is older than 48 hours.
Click 4: the 2 paths meet in DynamoDB and in S3 Vectors. The sync writes the vectors; the question path searches them.
Sources: infra/constructs/ingest-all-construct.ts; ingestion/common/lock.py; docs/archive/live-proof-2026-11-26.md.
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
[min 17.75] 4 clicks.
Say:
A knowledge base, in Bedrock, is the managed part that indexes and searches for you.
Click 1: we started in June on a Managed Knowledge Base. AWS runs the store and offers connectors.
But we cannot choose its store, and Bedrock has no GitLab connector.
Click 2: in July the owner chose a Knowledge Base that we own, on S3 Vectors.
The reason: the owner wants the vectors in our own S3 vector bucket. A Managed KB keeps its own store.
The price: we write our own exporters. At our size, the cost is about the same.
Click 3: no Knowledge Base at all was rejected. It is the most code to own.
Click 4: webhooks would update within minutes. But they need a public route into the system, and nobody asked for minutes.
Sources: ADR-0017; D-149; docs/research/why-not-native-aws-2026-11-25.md.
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
[min 19] 4 clicks.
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
Sources: D-180; ADR-0017; scripts/retrieval-ab.ts; src/implementations/s3vectors/hybrid-retrieval.ts.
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
[min 20.25] 4 clicks.
Say:
Each row has 2 values: dev, then production.
Dev allows 40 questions a day for the whole company. That costs at most about 10 USD a month.
Production plans for about 25 users: a cap of 125 a day and a budget of 263 USD. At the cap every day, that is about 43 USD a month.
Click 1: the daily cap counts questions. After the cap, the answer is 429 until midnight UTC.
Why count questions? AWS updates budget data only every 8 to 12 hours. A count stops spend at once.
Click 2: the monthly budget turns answering off. It is the backstop.
Click 3: a 20 USD daily budget and a cost-anomaly monitor only send email.
Click 4, the cost tag: the budgets count only spend with our project tag. It became active in dev on 25 November.
Sources: `DEFAULT_DAILY_CAP` and `DEFAULT_MONTHLY_BUDGET_USD` in infra/config.ts; deployment/production.json; ADR-0007; docs/system/alternatives-and-cost.md.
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
    <tr><td>A Confluence change feed</td><td>None exists; webhooks need a Forge app</td><td>Compare full listings (D-211)</td></tr>
  </tbody>
</table>

<!--
[min 20.75]
Say:
8 things we tried or weighed, and dropped.
The Managed Knowledge Base worked in June. But it cannot use our own vector bucket.
Denied topics blocked fair questions. After 5 rounds of tuning, 4 of 18 fair questions were still blocked.
Our own judge found no fault that the AWS built-in judges missed.
Fine-tuning gives no page to cite.
Fixed-size chunks became semantic chunks.
Sonnet 4.5 was marked Legacy at our first deploy.
Our Confluence converter could not render macros, so Confluence now sends rendered HTML.
Confluence has no activity feed that reports deleted pages. Webhooks need a Forge app and a public endpoint.
So each sync lists every current page and removes any page that is no longer listed.
Sources: docs/decision-log.md (the entries on the slide); docs/archive/research/denied-topics-trial-2026-11-25.md.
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
[min 22.25] Live part under 60 seconds. Run the demo checklist in presentation/slidev/README.md before the talk.
Say:
Now the real thing, on the dev account. 3 questions, in under 1 minute.
Question 1: watch the answer link to the GitLab page it used.
Question 2 names an error code and a service. The answer cites 2 pages.
Question 3 is not in our docs. The service must refuse.
If anything fails, I press the right arrow. The next slide shows the same 3 questions.
Sources: `REFUSAL_TEXT` in src/modules/answering/answer-policy.ts; bruno/ (the request collection; the local chat page is gone, D-242).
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
[min 22.25] 2 clicks. The fallback for the live demo. Skip it when the demo worked.
Say:
The demo did not work, so here are the same 3 questions, from 26 November.
1: the answer and 1 card that links to the runbook in GitLab.
Click 1: an error code. 2 cited pages, and under them a related page found by the code.
Click 2: a question that is not in our docs. The answer is "I couldn't find an answer to this in the docs."
Sources: public/ui-dev-*.png, dev answers of 26 Nov, before hybrid search went live; presentation/slidev/README.md says how to retake them.
-->

---

# Proven live in dev

<div class="stats compact">
  <div class="stat"><strong>~1,600</strong><span>tests pass</span><small>27 Nov</small></div>
  <div class="stat"><strong>130</strong><span>failure modes listed</span><small>27 Nov</small></div>
  <div class="stat"><strong>57/63</strong><span>live checks passed</span><small>26 Nov; 6 findings</small></div>
  <div class="stat"><strong>21/21</strong><span>sample pages indexed</span><small>11 GitLab, 10 Confluence</small></div>
</div>

<div class="now compact single">
  <div class="col yes"><h3>Proven live</h3><p>Cited answers in 3 to 5 s, and refusals</p><p>The old runbook filtered out</p><p>Daily cap, 2 stops, audit record</p><p>A new page: indexed, found, deleted</p><p>Failed sync cleans up</p><p>"comms" found for "communications"</p><p>Hybrid search ranks exact codes higher</p><p>A follow-up keeps the context</p></div>
</div>

<p class="quality">Answer quality: judged on sample pages only. The Evaluation set needs approved answers.</p>
<p class="def agentcore">AgentCore is an AWS service for building and running agents; we use only its Evaluations judges, offline.</p>

<!--
[min 23]
Say:
4 numbers, each with its source.
About 1,600 automated tests pass, across the TypeScript, Python and frontend suites. We list 130 ways the system can fail.
On 26 November we ran 63 live checks against dev. 57 passed. The 6 findings led to 1 code fix, 1 setup fix, 1 doc fix, 2 known limits and 1 open check.
All 21 sample pages were indexed: 11 from GitLab and 10 from Confluence.
On 27 November a follow-up kept the context: "What is its escalation path?" got the right answer, with a citation.
On the Confluence pages, Bedrock kept the tables but lost the indentation of code.
This is a dev account with sample pages, not company pages. The next slide lists what is missing.
And 1 honest line: we have judged answer quality only on sample pages. The Evaluation set needs approved answers first.
We use AgentCore only for that: its built-in judges grade answers offline, on a laptop. They are not in the answer path.
Sources: AGENTS.md, green checkpoint (on 27 Nov: vitest 1,085, ingestion 277, eval 72, frontend 135); docs/system/failure-modes.md; docs/archive/live-proof-2026-11-26.md; docs/decision-log.md D-205; eval/score.py.
-->

---

# 8 gaps, and what unblocks each

<div class="road tight">
  <div class="ritem"><span class="n">1</span><span>A real GitLab sync</span><span class="tag">token 401</span></div>
  <div class="ritem"><span class="n">2</span><span>Confluence</span><span class="tag">no spaces set</span></div>
  <div class="ritem"><span class="n">3</span><span>The ticket-code lookup table, a fresh last complete sync</span><span class="tag">need a real sync</span></div>
  <div class="ritem"><span class="n">4</span><span>Anyone with the URL can ask</span><span class="tag">built, off</span></div>
  <div class="ritem"><span class="n">5</span><span>A real Backstage host</span><span class="tag">needs a host</span></div>
  <div class="ritem"><span class="n">6</span><span>An Evaluation set of approved answers</span><span class="tag">needs answers</span></div>
  <div class="ritem"><span class="n">7</span><span>A production account</span><span class="tag">platform team</span></div>
  <div class="ritem"><span class="n">8</span><span>Attachments and draw.io files</span><span class="tag">future work</span></div>
</div>

<!--
[min 23.75]
Say:
Here is what is missing, with what unblocks each item.
1 to 3: the real sync has never run. The GitLab token gets 401, and no Confluence space is set.
So the lookup table for ticket codes is empty, and the index shows as stale.
4: today anyone with the URL can ask, as slide 13 showed. A shared-secret mode is built. The owner decides whether production turns it on.
5: no Backstage host runs our plugins yet.
6: the Evaluation set. We have 28 starter cases on sample pages and a script that drafts more. The approved answers from content owners do not exist yet.
7: today the tokens and the AWS account are personal, and I leave at the end of the year.
8: the index holds page text only. Attachments such as PDF, Word, Excel and draw.io files are future work. Images are out for now.
Sources: docs/system/system-map.md; DEPLOYER.md, "Questions for the owner"; eval/evaluation_set.json; eval/draft_evaluation_set.py.
-->

---

# 3 areas to explore next

<div class="areas">
  <div class="area"><h3>MCP for coding agents</h3><p>Coding agents ask the docs as a tool, through AgentCore Gateway.</p><p class="need">A dev test works today. Production waits for the company gateway.</p></div>
  <div class="area"><h3>Attachments</h3><p>Index the PDF, Word, Excel and draw.io files on a page, not only its text.</p><p class="need">Needs a path for binary files. Images are out for now.</p></div>
  <div class="area"><h3>Rewrite and judge</h3><p>Follow-ups are rewritten today. Next: split compound questions, judge offline.</p><p class="need">Needs the Evaluation set. An agent loop stays closed.</p></div>
</div>

<!--
[min 24.75]
Say:
3 areas. The first is decided; the other 2 are ideas.
1: MCP, so coding agents such as Claude Code, Cursor and Kiro can ask the docs as a tool.
AgentCore Gateway calls our same API. So every agent answer keeps the grounding check, the masking, the cap and the audit record.
A dev test gateway works today (slide 14). Production waits for the platform team's company gateway; it is not part of the first release.
2: attachments. Today we index page text only. Bedrock already reads PDF, Word and Excel text; our exporter needs a path for binary files.
Images are out for now. We looked: serving an image safely, the cost of describing it, and EU model choices are still open.
3: rewrite and judge the question. A follow-up is already rewritten into a standalone question. Splitting a compound question is next.
A full agent loop stays closed. A backup slide gives the 4 reasons.
The Evaluation set decides all 3.
Sources: D-162 (MCP on AgentCore Gateway); D-207 (dev test gateway); D-142 (no agent loop); `REWRITE_SYSTEM_PROMPT` in src/implementations/bedrock/converse-generation.ts.
-->

---
layout: center
---

# 3 points, 1 ask

<div class="sum">
  <p><span class="pi">1</span>1 question gets an answer with links to its pages, or a refusal.</p>
  <p><span class="pi">2</span>No paid call runs before the 2 stops and the daily cap say yes.</p>
  <p><span class="pi">3</span>It all runs in the EU on managed services, for tens of USD a month.</p>
</div>

<p class="ask"><b>Our ask:</b> service accounts for GitLab and Confluence, and a company AWS account.</p>

<p class="small center">Which of these decisions would you challenge? · Docs: docs/index.md · Q&A: presentation/qa-prep.md</p>

<!--
[min 25.5, then questions to min 28; at the latest min 30] Questions are taken on this slide.
Say:
3 points to keep.
1: you ask 1 question, and you get an answer with links, or an honest refusal.
2: nothing costs money before the 2 stops and the cap say yes.
3: it runs in the EU, on managed services only, for tens of USD a month.
And 1 ask. Today the tokens and the AWS account are personal, and I leave at the end of the year.
We need service accounts for GitLab and Confluence, and a company AWS account, from the platform team.
Thank you. Which of these decisions would you challenge?
Sources: the slides "Proven live in dev", "2 paths, no servers" and the cost slide; DEPLOYER.md.
-->

---
layout: center
---

# Backup

<p class="small">Shown only when someone asks</p>

<!--
[backup] Not part of the 28 minutes.
The 7 slides after this one: why not fine-tune, the exporters, Sonnet to Haiku, ExportAll, IngestAll, the feedback email, and why there is no agent loop. Show 1 only on request.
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
Sources: docs/system/alternatives-and-cost.md; Liu et al., "Lost in the Middle", 2023.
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
Sources: ingestion/common/engine.py; ingestion/gitlab_export/gitlab_client.py; ingestion/confluence_export/confluence_client.py.
-->

---
clicks: 3
---

# Sonnet 4.5 was Legacy, so Haiku 4.5

<p class="chose">Converse writes from our own hybrid search; the model is configuration.</p>

<div class="opts tight">
  <div v-click class="opt win" :class="{ decided: $clicks >= 3 }"><b>Converse</b><span>After our hybrid search; default since 26 Nov</span><em>Chosen</em></div>
  <div v-click class="opt risk" :class="{ decided: $clicks >= 3 }"><b>RetrieveAndGenerate</b><span>1 managed call; no hybrid search on S3 Vectors</span><em>Removed 27 Nov</em></div>
  <div v-click class="opt win" :class="{ decided: $clicks >= 3 }"><b>Claude Haiku 4.5</b><span>Fast, low cost; Sonnet 4.5 was marked Legacy</span><em>Chosen</em></div>
</div>

<!--
[backup] 3 clicks. Show only on request.
Say:
Click 1: our Lambda runs the hybrid search, then 1 Converse call writes the answer.
Our own parser checks that each citation names a passage we sent.
Click 2: RetrieveAndGenerate searches and writes in 1 managed call. It was the default until 26 November.
Through a Knowledge Base it cannot run hybrid search on S3 Vectors. So we deleted it on 27 November.
Click 3: our first dev deploy called Sonnet 4.5, and Bedrock said the model was Legacy.
We moved to Claude Haiku 4.5 through an eu. inference profile. The model is configuration, not code.
Sources: `SYSTEM_PROMPT` in src/implementations/bedrock/converse-generation.ts; `assertEuModelArn` in infra/config.ts; infra/model-region-check.ts.
-->

---
clicks: 4
---

# ExportAll copies the pages in batches

<span class="target">In dev, only the failure path ran</span>

<SyncDiagram part="export" :step="$clicks" />

<!--
[backup] 4 clicks. Show only on request.
Say:
This sync is deployed in dev. We ran ExportAll there once.
The GitLab token got 401, so it took the failure path: lock released, email sent, alarm raised.
ExportAll is the first of 2 workflows. It starts twice a day. GitLab and Confluence run in 2 branches.
Click 1: each branch adds a DynamoDB lock and plans batches. The batch sizes are estimates.
Click 2: the batches run 1 at a time. Each saves a checkpoint every 200 documents.
A batch that times out counts as incomplete. The later batches still run.
Any other error stops that source and sends an email. The next run continues from the checkpoint.
Click 3: a usable source starts IngestAll. ExportAll does not wait.
Click 4: size. A first import of 960 projects takes about 6 hours. That is an assumption, not a measurement.
Sources: infra/constructs/export-all-construct.ts; infra/constructs/sync-timing.ts; .scratch/architecture-review-2026-11/design-69-sync-shape-c-v5.md.
-->

---
clicks: 4
---

# IngestAll indexes 1 source at a time

<span class="target">In dev, not run yet</span>

<SyncDiagram part="ingest" :step="$clicks" />

<!--
[backup] 4 clicks. Show only on request.
Say:
IngestAll is the second workflow. It indexes 1 source at a time: GitLab, then Confluence.
Click 1: it starts the ingestion job and polls it every 60 seconds. A failed read retries 4 times.
The 24 hour workflow timeout is the only other bound.
Click 2: a complete job and a complete export record the last complete sync. After an incomplete export, the old record stays.
A failed job sends an email. So does an unknown outcome, and it keeps the lock until it expires.
Every other path removes the lock, and the next source runs.
Click 3: GitLab pages are Markdown. Confluence pages are rendered HTML.
Click 4: the lock lasts 24 hours 30 minutes, longer than the 24 hour timeout.
Sources: infra/constructs/ingest-all-construct.ts; `SOURCE_LOCK` in infra/constructs/sync-timing.ts.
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
It never has the IP address or the question. To read the question, search the audit records by traceId.
A batch that fails 3 times goes to a failure queue, and an alarm fires.
Sources: infra/constructs/feedback-notify-construct.ts; docs/RUNBOOK.md, "Feedback emails".
-->

---

# 1 search, 1 answer: why there is no agent loop

<div class="road">
  <div class="ritem"><span class="n">1</span><span>Bedrock's agentic retrieval needs a Managed KB; we keep our own store</span><span class="tag">ADR-0017</span></div>
  <div class="ritem"><span class="n">2</span><span>Its guardrails can block, but cannot mask personal data</span><span class="tag">masking</span></div>
  <div class="ritem"><span class="n">3</span><span>Estimate: a loop costs 1.6 to 3.5 times as much, and the cost varies</span><span class="tag">cost</span></div>
  <div class="ritem"><span class="n">4</span><span>No proof yet that multi-part questions fail</span><span class="tag">Evaluation set</span></div>
</div>

<p class="refusal">It reopens with proof and a new ADR. It keeps the cap and the grounding check.</p>

<div class="mini-gap"><PassVsLoop /></div>

<!--
[backup] Show only on request.
Say:
Every question gets 1 search and 1 answer. The model chooses no tools. 4 reasons.
1: Bedrock's own agentic retrieval needs a Managed Knowledge Base. We keep our own index.
2: its guardrails can block, but they cannot mask personal data. Our answer guardrail masks 6 types.
3: we estimate that a loop costs 1.6 to 3.5 times as much per question. This is a price model, not a measurement. The cost also changes from question to question.
4: we have no proof that we need one. The Evaluation set can show it: multi-part questions that fail.
Cost alone is no longer the reason. At our size the difference is a few USD a month.
If the proof comes, a new ADR picks the loop. It must keep the 1 grounding check, the cap and the masking.
Sources: D-142; docs/research/why-not-native-aws-2026-11-25.md, "Cost at 25 users"; AGENTS.md rule 5.
-->
