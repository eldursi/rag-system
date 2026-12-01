---
theme: seriph
title: Ask the docs
info: |
  The rag-system: cited answers from approved GitLab and Confluence pages, on AWS Bedrock in the EU (eu-west-1).
  A 36-minute talk for engineers, some new to RAG: how RAG works in 8 steps, our AWS architecture, then the story with a live demo (33 minutes), then 3 minutes of questions. Backup slides follow, by question.
colorSchema: light
aspectRatio: 16/9
canvasWidth: 980
transition: slide-left
duration: 36min
timer: countdown
routerMode: hash
background: ''
fonts:
  provider: none
  sans: Inter
  serif: Inter
  mono: Menlo
layout: cover
class: m
---

# Ask the docs

Can engineers find a complete, current answer across GitLab and Confluence?

<!--
[min 0 to 0.25]
Say:
Morning. This is about a small service that answers questions from our internal docs and links to the pages it used.
I'll explain how this kind of tool works, show you ours working, and finish with a request.
Transition: let's start with a question someone here has probably had to answer.
Presenter rationale (not to read out): the talk opens on 1 engineer with 1 question, teaches RAG in 8 steps, maps them to AWS, then follows that engineer from demo to request (Anderson, HBR 2013). Each title states the point of the slide (Naegle, PLOS Comp Biol 2021).
-->

---
class: m
clicks: 2
---

# What payment types do we offer on the website?

<p class="lead">You're an engineer on checkout. You need the full list, today.</p>

<div v-click="1" class="where">
  <div><h3>Backstage TechDocs</h3><p>built from Markdown in GitLab</p></div>
  <div><h3>GitLab</h3><p>960 projects on our list</p></div>
  <div><h3>Confluence</h3><p>127 spaces on our list</p></div>
</div>

<p v-click="2" class="punch">Which page would you trust to give you the complete, current list?</p>

<!--
[min 0.25 to 1.5] 2 clicks.
Say:
Say you work on checkout and someone asks: what payment types do we offer on the Dunelm website?
Click 1: you know the answer is written down somewhere. Maybe TechDocs, maybe a service README in GitLab, maybe a Confluence page. Each has its own search box.
Our lists name 960 GitLab projects and 127 Confluence spaces.
Click 2: and when you find a page, you still have a judgement to make. Is it current? Has it been replaced? And does it cover every payment method, or just the one its author worked on?
I'll come back to this exact question at the end, because it's the first thing we want to test on real pages.
Transition, say this before you advance: "Before I show you a tool that tries to answer that, here's how this kind of tool works, in 8 steps."
Sources: the lists behind 960 and 127 are the original slide 2 notes; ingestion/gitlab_export/gitlab_client.py.
-->

---
class: m
---

# How RAG answers a question

<p class="rs-lead"><b>RAG</b>, retrieval-augmented generation: search our pages first, then let the model answer only from what the search found.</p>

<div class="rs-phases">
  <div class="idx"><h3>INDEXING · AHEAD OF TIME</h3><p><span><small>1</small>Load</span><span><small>2</small>Chunk</span><span><small>3</small>Embed</span><span><small>4</small>Store</span></p></div>
  <div class="ans"><h3>ANSWERING · EVERY QUESTION</h3><p><span><small>5</small>Query</span><span><small>6</small>Retrieve</span><span><small>7</small>Augment</span><span><small>8</small>Generate</span></p></div>
</div>

<p class="rs-body">1 example runs through all 8 steps: our sample <b>Incident Response Runbook</b>, and the question <b>"Who owns the communications?"</b></p>

<!--
[min 1.5 to 2.5]
Say:
Before I show you our service, here's how this kind of tool works. It's called RAG, retrieval-augmented generation.
The idea is simple. The model doesn't know our pages. So we search our pages first, and we give the model only what the search found.
There are 2 phases. Indexing happens ahead of time, before anyone asks: 4 steps, in green.
Answering happens every time someone asks: 4 more steps, in blue.
I'll use 1 example all the way through: a runbook from our sample pages, and the question "Who owns the communications?".
Transition: step 1 is getting the pages in.
Presenter rationale (not to read out): teach the general model first, with 1 running example, then map it to AWS, then tell the story on that map. The structure follows the "RAG, step by step" carousel the owner chose on 1 Dec.
Sources: docs/system/system-map.md.
-->

---
class: m
---

<StepHead :n="1" />

# Load

<p class="rs-lead idx"><b>Load</b> each approved page as plain text, with a small metadata file.</p>

<div class="rs-stage">
  <div class="rs-col">
    <div class="rs-card"><span class="rs-tag gl">GITLAB</span><br><b>incident-response.md</b></div>
    <div class="rs-card"><span class="rs-tag cf">CONFLUENCE</span><br><b>Payments on-call rota</b></div>
  </div>
  <div class="rs-arrow">→</div>
  <div class="rs-box idx">Exporter<small>our code</small></div>
  <div class="rs-arrow">→</div>
  <div class="rs-col" style="flex: 1.5">
    <div class="rs-card mono"><span class="lbl">PLAIN TEXT</span>## Escalation path<br>On-call engineer → team lead → IC …</div>
    <div class="rs-card"><span class="lbl">METADATA FILE</span>title · link · <b>deprecated: false</b></div>
  </div>
</div>

<p class="rs-body">The metadata file is how an answer can <b>link to its page</b>, and how the search can <b>skip a withdrawn page</b>.</p>

<!--
[min 2.5 to 3.25]
Say:
Step 1 is load. The pages live in GitLab and Confluence, in different formats.
Our exporter copies each approved page as plain text, as Markdown.
Next to each page it writes a small metadata file: the title, the link back to the page, and a flag that says whether the page is deprecated.
The title and link are how the final answer can link to its source. The deprecated flag is how the search can skip a page that has been withdrawn. You'll see that flag again.
Transition: a whole page is too long to search well, so step 2 cuts it up.
Sources: sample-corpus/runbooks/incident-response.md and its .metadata.json; sample-confluence (page 98005, "Payments on-call rota"); ingestion/common/engine.py.
-->

---
class: m
---

<StepHead :n="2" />

# Chunk

<p class="rs-lead idx"><b>Chunk</b> each page into short passages, cut where the topic changes.</p>

<div class="rs-stage">
  <div class="rs-card mono" style="flex: 1">
    <span class="lbl">INCIDENT RESPONSE RUNBOOK</span>
    ## Severity levels<br>## Escalation path<br>## Declaring an incident<br>## Common error codes
  </div>
  <div class="rs-arrow">→</div>
  <div class="rs-col" style="flex: 1.2">
    <div class="rs-card c1"><b>Passage 1</b> · Severity levels</div>
    <div class="rs-card c2"><b>Passage 2</b> · Escalation path</div>
    <div class="rs-card c3"><b>Passage 3</b> · Declaring an incident</div>
    <div class="rs-card c4"><b>Passage 4</b> · Common error codes</div>
  </div>
</div>

<p class="rs-body">Search is sharper on short, focused passages. Ours are at most <b>512 tokens</b>; a token is about ¾ of a word.</p>

<!--
[min 3.25 to 4]
Say:
Step 2 is chunk. We cut each page into short passages.
Why? The search works better on a short passage about 1 thing than on a whole page about 10 things.
Many systems cut every few hundred words, with some overlap so a sentence at the edge isn't lost.
We cut where the topic changes instead. It's called semantic chunking. Each passage is at most 512 tokens, and a token is about three quarters of a word.
The 4 passages here show the idea; the real cut can join or split sections.
Transition: now each passage needs a form a computer can compare by meaning.
Sources: infra/constructs/s3-vectors-kb-construct.ts (SEMANTIC, maxTokens 512, bufferSize 1, breakpoint 95; ADR-0021, D-128). The 4 passages are illustrative, not the recorded chunk boundaries.
-->

---
class: m
---

<StepHead :n="3" />

# Embed

<p class="rs-lead idx"><b>Embed</b> each passage as a list of numbers that captures its meaning.</p>

<div class="rs-stage">
  <div class="rs-card c2" style="flex: 1"><span class="lbl">PASSAGE 2</span>"The IC owns comms; engineers own the fix."</div>
  <div class="rs-arrow">→</div>
  <div class="rs-box idx">Embedding<br>model<small>Titan Text V2</small></div>
  <div class="rs-arrow">→</div>
  <div style="flex: 1">
    <div class="rs-card mono">[-0.021,<br>&nbsp;0.047,<br>&nbsp;0.030,<br>&nbsp;0.003, …]</div>
    <span class="rs-pill idx">1,024 NUMBERS</span>
  </div>
</div>

<p class="rs-body">"comms" and "communications" are different words, but their numbers sit <b>close together</b>.</p>

<!--
[min 4 to 4.75]
Say:
Step 3 is embed. An embedding model turns each passage into a list of numbers. Ours is Amazon Titan Text Embeddings V2, and it gives 1,024 numbers per passage.
These are the real first 4 numbers for the escalation passage.
The point is this: passages with similar meaning get similar numbers, even when they share no words.
The runbook says "comms". Someone will ask about "communications". Those land close together.
Transition: we save those numbers somewhere we can search fast.
Sources: infra/constructs/s3-vectors-kb-construct.ts (default Titan Text Embeddings V2, EMBEDDING_DIMENSION 1024, cosine); components/EmbeddingMap.vue (the 4 numbers are real Titan V2 output).
-->

---
class: m
---

<StepHead :n="4" />

# Store

<p class="rs-lead idx"><b>Store</b> the numbers in an index built for search by meaning.</p>

<div class="rs-stage">
  <div class="rs-map"><MeaningMap /></div>
  <div class="rs-arrow">→</div>
  <div style="flex: 0.8; text-align: center">
    <div class="rs-box idx">S3 Vectors<small>in our own bucket</small></div>
    <span class="rs-pill idx">21 SAMPLE PAGES</span>
  </div>
</div>

<p class="rs-body">Each vector is saved with its passage and metadata. Steps 1 to 4 run <b>when pages change</b>; steps 5 to 8 run on <b>every question</b>.</p>

<!--
[min 4.75 to 5.5]
Say:
Step 4 is store. A list of numbers is called a vector. We keep the vectors in an index built for 1 job: given a new vector, find the closest ones.
Here, the points are drawn flat so you can see them. Passages about incidents sit together, apart from deploys and onboarding.
Our index is Amazon S3 Vectors, in our own S3 bucket. Each vector is stored with its passage and its metadata file.
Steps 1 to 4 run ahead of time, and again only when pages change. The sync that does that is meant to run twice a day; I'll come back to it.
Steps 5 to 8 run every time someone asks a question.
Transition: so, someone asks.
Sources: infra/constructs/s3-vectors-kb-construct.ts; infra/constructs/sync-timing.ts (03:00 and 12:00 UTC); 21 sample pages: presentation/slidev/README.md, "The live demo". The map positions are drawn by hand.
-->

---
class: m
---

<StepHead :n="5" />

# Query

<p class="rs-lead"><b>Query:</b> turn the question into numbers with the same model.</p>

<div class="rs-stage">
  <div style="flex: 1">
    <div class="rs-card"><b>🔍 "Who owns the communications?"</b></div>
    <div style="text-align: center; margin: 0.6rem 0"><span class="rs-box ans" style="display: inline-block">Same model · Titan Text V2</span></div>
    <span class="rs-pill ans">★ LANDS NEXT TO THE INCIDENT PASSAGES</span>
  </div>
  <div class="rs-map"><MeaningMap question /></div>
</div>

<p class="rs-body">Same model, same space. Use a different model and the numbers <b>do not line up</b>.</p>

<!--
[min 5.5 to 6.25]
Say:
Step 5 is query. The question goes through the same embedding model as the passages.
Same model, same space, so the question lands next to the passages that answer it. That's the star.
If you embedded the question with a different model, the numbers wouldn't line up, and the search would return nonsense. That's why changing our embedding model means rebuilding the index.
1 detail: if it's a follow-up in a conversation, we first rewrite it into a full question, so "who owns it?" becomes a question that makes sense on its own.
Transition: now we find the closest passages.
Sources: s3-vectors-kb-construct.ts, "CANNOT CHANGE IN PLACE (D-22)"; REWRITE_SYSTEM_PROMPT in src/implementations/bedrock/converse-generation.ts.
-->

---
class: m
---

<StepHead :n="6" />

# Retrieve

<p class="rs-lead"><b>Retrieve</b> the 12 passages that sit closest to the question.</p>

<div class="rs-stage">
  <div class="rs-map"><MeaningMap question nearest /></div>
  <div class="rs-col">
    <div class="rs-card"><span class="lbl">✓ KEPT</span>Incident Response Runbook · "The IC owns comms"</div>
    <div class="rs-card"><span class="lbl">✓ KEPT</span>… 11 more passages</div>
    <div class="rs-card out"><span class="lbl">✗ DROPPED · DEPRECATED</span>Incident Response Runbook (LEGACY)</div>
  </div>
</div>

<p class="rs-body">A <b>keyword search</b> runs alongside, for exact codes like IDN-388. A page marked deprecated <b>never comes back</b>.</p>

<!--
[min 6.25 to 7]
Say:
Step 6 is retrieve. The index compares the question's numbers with every passage, and we keep the 12 closest.
Many teams add a keyword search here, because codes like IDN-388 carry no meaning. We do too; I'll show you what it changed.
And here's the metadata flag from step 1. An old runbook sits close to this question too. Its metadata says deprecated, so the search filter drops it.
Transition: we have 12 passages. Step 7 hands them to the model.
Sources: DEFAULT_NUMBER_OF_RESULTS = 12 and the filter deprecated != true in src/implementations/s3vectors/hybrid-retrieval.ts; D-180 (hybrid default since 26 Nov); sample-corpus/runbooks/incident-response-legacy.md (deprecated).
-->

---
class: m
---

<StepHead :n="7" />

# Augment

<p class="rs-lead"><b>Augment</b> the prompt: put the passages next to the question.</p>

<div class="rs-stage" style="display: block">
  <div class="rs-card mono" style="font-size: 19px">
    <span class="lbl" style="color: #0972D3">RULE</span>Use only the numbered passages you are given. After each statement, cite its passage, for example [1]. If the passages do not answer, say so and cite nothing.<br><br>
    <span class="lbl" style="color: #0972D3">PASSAGES</span>[1] The IC owns comms; engineers own the fix. … [12]<br><br>
    <span class="lbl" style="color: #0972D3">QUESTION</span>Who owns the communications?
  </div>
</div>

<p class="rs-body">The model is <b>not retrained</b>. It reads the right passages just before it answers. Change the page, and the answer changes.</p>

<!--
[min 7 to 7.75]
Say:
Step 7 is augment. That's the A in RAG. We build 1 prompt: a rule, the 12 numbered passages, and the question.
The rule is our real one, shortened a little: use only these passages, cite the passage number after each statement, and if they don't answer the question, say so.
Notice what doesn't happen. Nobody retrains the model. It reads the right passages just before it answers.
So when a content owner fixes a page, the next answer changes. No training run.
Transition: last step, the model writes the answer.
Sources: SYSTEM_PROMPT in src/implementations/bedrock/converse-generation.ts (quoted in part); backup "Why not fine-tune the model?".
-->

---
class: m
---

<StepHead :n="8" />

# Generate

<p class="rs-lead"><b>Generate</b> an answer, then check it before anyone sees it.</p>

<div class="rs-stage">
  <div class="rs-box ans">Claude<br>Haiku 4.5</div>
  <div class="rs-arrow">→</div>
  <div class="rs-card" style="flex: 1"><span class="lbl">DRAFT</span>"The IC owns communications. [1]"</div>
  <div class="rs-arrow">→</div>
  <div class="rs-box ans">Check<small>cited? grounded ≥ 0.7?</small></div>
  <div class="rs-arrow">→</div>
  <div class="rs-col" style="flex: 0.9">
    <div class="rs-card"><span class="lbl">✓ PASS</span>answer + link</div>
    <div class="rs-card"><span class="lbl">✗ FAIL</span>refusal</div>
  </div>
</div>

<p class="rs-body">Many systems trust the prompt to make the model say "I don't know". We also <b>check after the model</b>, and refuse when the check fails.</p>

<!--
[min 7.75 to 8.5]
Say:
Step 8 is generate. The model, Claude Haiku 4.5, writes a draft, with passage numbers as citations.
Most RAG guides stop there, and trust the prompt to make the model say "I don't know".
We add 1 more thing. Before anyone sees the draft, a check asks 2 questions. Did it cite a passage? And does a grounding check agree that those passages support it, with a score of 0.7 or more?
Pass, and you get the answer with links to the pages. Fail, and you get a fixed refusal. Nothing in between.
Transition: that's the whole pipeline. Here it is with the AWS part behind each step.
Sources: AnswerPolicy.finalise in src/modules/answering/answer-policy.ts (the only answer gate, D-49); grounding threshold 0.7 (docs/decision-log.md:135, uncalibrated).
-->

---
class: m
---

<StepHead />

# The 8 steps, and the AWS part behind each

<div class="rs-recap">
  <p class="row idx">INDEXING · WHEN PAGES CHANGE</p>
  <div><span>1 LOAD</span><b>Exporters</b><em>our code, Lambda</em></div>
  <div><span>2 CHUNK</span><b>Bedrock</b><em>Knowledge Base</em></div>
  <div><span>3 EMBED</span><b>Titan Text V2</b><em>1,024 numbers</em></div>
  <div><span>4 STORE</span><b>S3 Vectors</b><em>our own bucket</em></div>
  <p class="row ans">ANSWERING · EVERY QUESTION</p>
  <div><span>5 QUERY</span><b>Query Lambda</b><em>+ Titan Text V2</em></div>
  <div class="hot"><span>6 RETRIEVE</span><b>S3 Vectors</b><em>meaning + keyword</em></div>
  <div><span>7 AUGMENT</span><b>Query Lambda</b><em>rule + passages</em></div>
  <div class="hot"><span>8 GENERATE</span><b>Haiku 4.5</b><em>+ grounding check</em></div>
</div>

<p class="rs-body">Steps 6 and 8 are where we measured things, so the story spends its time there.</p>

<!--
[min 8.5 to 9.5]
Say:
Here are the same 8 steps, with the AWS part that does each one.
Top row, indexing. Our own exporters load the pages; they run as Lambda functions. The Bedrock Knowledge Base cuts and embeds them. S3 Vectors stores them, in our bucket.
Bottom row, answering. 1 Lambda function handles the question: it embeds it, searches S3 Vectors, builds the prompt, and calls Claude Haiku 4.5, then the check.
Everything runs in the EU, in eu-west-1.
The 2 yellow boxes, retrieve and generate, are where we've measured things. That's where I'll spend the rest of the talk.
Transition: here's how those parts connect.
Sources: infra/constructs/python-export-lambda.ts; infra/constructs/export-all-construct.ts; infra/constructs/s3-vectors-kb-construct.ts; src/compose.ts; AGENTS.md rule 1 (EU only).
-->

---
transition: fade
clicks: 1
class: b
---

# The same steps as 2 paths on AWS

<ArchDiagram scene="full" :step="$clicks">
  <p class="def arch-def">A Knowledge Base is the Bedrock part that cuts our pages into chunks and indexes them.</p>
  <p class="def arch-def">A guardrail is a set of policies that Bedrock applies to the question and the answer.</p>
</ArchDiagram>

<!--
[min 9.5 to 11] 1 click.
Say:
Here are the same parts as AWS draws them. First the question path, the blue arrows 1 to 7. It answers in a few seconds.
On the left, outside AWS: Backstage, our developer portal, where an employee would ask.
Our Lambda searches S3 Vectors, steps 5 and 6, and Haiku writes the answer, step 8. The guardrail is the check after it.
2 words on screen are new. A Knowledge Base is the Bedrock part that cuts and indexes our pages. A guardrail is a set of policies that Bedrock applies to the question and the answer.
Click 1: the sync path, the green dashed arrows A to F. That's steps 1 to 4, and it's meant to run twice a day.
The 2 paths meet in 2 places: DynamoDB and S3 Vectors. There is no server and no container; only managed services.
Transition: "That's how it works. Now back to the engineer with a question. Here's what it does with a real one."
Sources: docs/system/system-map.md; docs/system/diagrams.md; infra/model-region-check.ts.
-->

---
class: m
---

# On our sample docs, it answers with its sources

<div class="answer">
  <p class="q">"What is the on-call escalation process?"</p>
  <p class="a">"For general incidents: The escalation path is: On-call engineer → team lead → incident commander (IC) → VP Engineering (SEV1 only). The IC owns communications while engineers own the fix."</p>
  <p class="more">The answer has 2 more paragraphs, on the Payments rota and a payment vendor.</p>
  <p class="cites"><span>Incident Response Runbook</span><span>Payments on-call rota</span><span>Payment vendor contacts</span></p>
  <p class="status">Dev · 21 sample pages, not company pages · 30 Nov, 19:47 UTC · 3.2 s</p>
</div>


<!--
[min 11 to 14.5] Live demo here, then this slide as the fallback.
Live: ask "What is the on-call escalation process?" in Bruno (large response view). When the Backstage page is ready (DEPLOYER.md section 5, check 9), ask in the widget instead.
Say:
Payments is the first question we want to test on company pages. Today, dev holds 21 sample pages of a made-up company, not our pages. So here's an engineer asking about on-call escalation, in dev.
Read the middle paragraph: the escalation path, and who owns communications. Each paragraph links to the page it came from. 3 pages here, from GitLab and Confluence.
The answer varies a little between runs. The 2 extra paragraphs come from the Payments pages; the core path stays the same.
If the live demo fails, say: "Here's the same question from earlier today" and stay on this slide.
Transition: "There was also an older runbook in the index. It says to phone the Operations Duty Manager. You've seen the citation. How did the current passage reach the answer, and not the old one?"
Sources: .claude/reports/dev-answers-2026-11-30 (q-escalation-21.json, trace ee667d28; its audit record lists 12 passages, none from the legacy page); sample-corpus/runbooks/incident-response-legacy.md (status: deprecated, date 2025-11-22; the current runbook is dated 2024-08-09).
-->

---
class: m
clicks: 4
---

# How that passage reached the answer

<PathDiagram path="request" :step="$clicks" />

<!--
[min 14.5 to 16] 4 clicks. Build it 1 box at a time.
Say:
You've seen the 8 steps. Here they are for that answer, on the question path.
Click 1, search: steps 5 and 6. Your question searches the index by meaning and by keyword.
That's what happened to the old runbook. Its owner marked it deprecated, and a page whose metadata says deprecated is never returned. It has the newer date in its header, so date alone wouldn't have saved you. It only works if the page owner marks it. An unmarked old page would still be found.
Click 2, model: steps 7 and 8. The 12 best passages go to Claude Haiku 4.5, with 1 rule: use only these passages, and cite them.
Click 3, checks: did the draft cite a passage? And does a grounding check agree that the passages support it?
Click 4, answer: you get the answer with links to the pages, or a refusal. Nothing in between.
1 search and 1 answer per question. No agent loop. There's a backup slide on why.
Transition: the follow-up question shows why searching by meaning matters.
Sources: hybridRetriever in src/implementations/s3vectors/hybrid-retrieval.ts (filter deprecated != true); DEFAULT_NUMBER_OF_RESULTS in src/implementations/s3vectors/hybrid-retrieval.ts; AnswerPolicy.finalise in src/modules/answering/answer-policy.ts.
-->

---
class: m
---

# Search by meaning finds "comms" for "communications"

<div class="pair">
  <div><h3>Follow-up question</h3><p>"Who owns the communications?"</p></div>
  <div class="link">close in meaning</div>
  <div><h3>The runbook says</h3><p>"The IC owns comms; engineers own the fix."</p></div>
</div>

<div class="answer short">
  <p class="a">"According to the Incident Response Runbook, the incident commander (IC) owns communications during an incident. The engineers own the fix."</p>
  <p class="cites"><span>Incident Response Runbook</span></p>
  <p class="status">Dev · same conversation · 30 Nov, 19:47 UTC</p>
</div>

<!--
[min 16 to 16.75]
Say:
I asked a follow-up in the same conversation: who owns the communications?
The runbook never says "communications". It says "comms". A plain keyword search would miss it.
That's step 3 at work: similar meaning gives similar numbers, so the question lands next to the right passage.
The follow-up also works because the service rewrites it into a standalone question first, using the conversation.
Transition: people search by meaning, but they also paste exact error codes. How well did our search handle those?
Sources: q-comms-21.json (trace 9ff10618); sample-corpus/runbooks/incident-response.md, "Escalation path"; REWRITE_SYSTEM_PROMPT in src/implementations/bedrock/converse-generation.ts. Coordinates and the map: backup.
-->

---
class: m
---

# Exact codes: right page first in 5 of 8, up from 4

<div class="result">
  <div class="bars">
    <p class="n">8 questions that contain an exact code, such as IDN-388</p>
    <div class="bar"><span class="lbl">Meaning only</span><span class="fill" style="width: 50%">4 of 8</span></div>
    <div class="bar"><span class="lbl">Plus keyword</span><span class="fill win" style="width: 62.5%">5 of 8</span></div>
  </div>
  <div class="side"><b>IDN-388</b><span>rank 10 → 2</span></div>
</div>

<p class="caveat">This measures where the right page ranks, not whether the final answer is right.</p>
<p class="src">Dev, sample pages, 26 Nov. Recall in the top 12 was equal in every question category.</p>

<!--
[min 16.75 to 18]
Say:
Meaning is great until someone pastes a ticket code. Codes like IDN-388 carry no meaning, so a meaning-only search can rank the right page low.
On 16 November S3 Vectors, our index, added keyword search alongside meaning. We measured it on 8 exact-code questions.
The right page came first in 4 of 8 before, and 5 of 8 with both. IDN-388 went from rank 10 to rank 2.
It's 8 questions, so treat it as a direction, not a statistic.
And it measures ranking, not answers. The answer can still be wrong with the right page first, which you'll see in a moment.
The owner's rule was: switch to hybrid unless the AWS judges scored it lower. They didn't, so it's been the default since 26 November.
Transition: so far it found an answer. What happens when the docs don't have one?
Presenter rationale (not to read out): the measured comparison is the main visual, with n beside it. In 1 study, 110 engineering students saw the same talk with claim-and-evidence slides or default slides; the first group showed better comprehension and fewer misconceptions (Garner and Alley, International Journal of Engineering Education 29(6), 2013).
Sources: D-180 in docs/decision-log.md (recall@1 4 to 5, IDN-388 rank 10 to 2, recall@12 equal in every category); scripts/retrieval-ab.ts; .scratch/architecture-review-2026-11/issues/39-exact-id-metadata-filter.md. Store comparison and vendor history: backup.
-->

---
class: m
---

# When no page supports an answer, it says so

<div class="answer">
  <p class="q">"What is the office Wi-Fi password policy for guests at the Lisbon site?"</p>
  <p class="a">"I couldn't find an answer to this in the docs."</p>
  <p class="cites none">No links</p>
  <p class="status">Dev · 21 sample pages · 30 Nov, 19:47 UTC · 1.8 s</p>
</div>

<p class="def">The search still returned 12 passages. The draft cited none of them, so there was nothing to check. The service refused.</p>

<!--
[min 18 to 19] Live demo here if time allows, then this slide as the fallback.
Say:
No sample page mentions Wi-Fi or Lisbon. For this question the search still returned 12 passages, just not useful ones.
The model wrote a draft, but it cited none of those passages.
No citation means there's nothing for the grounding check to score. So the service refuses before that check, with a fixed sentence and no links.
The audit record keeps the reason: no-evidence.
Transition: that's 1 way to say no. There are 3, and they mean different things.
Sources: q-lisbon.json (trace 9c68d541); its audit record, saved without the IP as .claude/reports/dev-answers-2026-11-30/audit-lisbon.json: steps[0].type "no-evidence", citedUris [], 12 retrievedSources; REFUSAL_TEXT in src/modules/answering/answer-policy.ts:10.
-->

---
class: m
clicks: 1
---

# 3 ways to say no, and what a yes does not prove

<div class="three">
  <div><h3>No citation</h3><p>Nothing to score.</p><p class="ex">Lisbon, today</p></div>
  <div><h3>Cited, not grounded</h3><p>Grounding score below 0.7.</p><p class="ex">A rollback question scored 0.58 once, 26 Nov</p></div>
  <div><h3>Blocked question</h3><p>A guardrail stops it before any draft.</p><p class="ex">"I can't help with this request."</p></div>
</div>

<p class="caveat">0.7 is a first setting. Test questions with approved answers will set it.</p>

<p v-click="1" class="proof">A yes is not proof. Today 1 answer cited the right runbook and still swapped 2 steps.</p>

<!--
[min 19 to 20] 1 click.
Say:
Left: no citation, like Lisbon. Nothing to score, so a refusal.
Middle: the draft cites passages, but a grounding check, a second Bedrock guardrail, scores how well those passages support it. Below 0.7, a refusal.
The user sees the same sentence for both. The audit record keeps which one it was.
On 26 November a rollback question that normally passes scored 0.58 once and was refused. The draft varies from run to run.
Right: a guardrail on the question itself, for example a prompt attack. That gets a different sentence: "I can't help with this request."
0.7 is a first value, not calibrated. The Evaluation set, test questions with approved answers, will set it.
Click 1: and a yes isn't proof either. Today I asked "What is the incident response process and who owns it?".
The answer cited the right runbook, passed every check, and still put 2 steps in the wrong order. A link lets you check. It doesn't check for you.
Transition: "That tells us how much confidence to place in an answer. Before we connect company documents, there's another question: who should be able to ask?"
Sources: answer-policy.ts (REFUSAL_TEXT, GUARDRAIL_BLOCK_TEXT); D-163 entry in docs/decision-log.md:2040 (0.58, 26 Nov); .claude/reports/dev-answers-2026-11-30/README.md (trace 79b28d9b, steps 2 and 3 swapped); docs/decision-log.md:135 (0.7 uncalibrated). Guardrail settings: backup.
-->

---
class: m
---

# Approved pages only, but no sign-in yet

<table class="status-table">
  <tbody>
    <tr><td>Only pages that their content owner approves for every employee</td><td><span class="st plan">Rule for real sources</span></td></tr>
    <tr><td>So no answer needs a check per user</td><td><span class="st plan">Design</span></td></tr>
    <tr><td>Dev today: no sign-in, anyone with the URL can ask</td><td><span class="st risk">Accepted risk</span></td></tr>
    <tr><td>Secret header: only the Backstage backend can call</td><td><span class="st built">Built, off</span></td></tr>
    <tr><td>A Backstage host that runs our plugin</td><td><span class="st need">Needed</span></td></tr>
    <tr><td>Each answer writes an audit record first, kept 1 month</td><td><span class="st done">Shown in dev</span></td></tr>
  </tbody>
</table>

<!--
[min 20 to 21.5]
Say:
We only index pages whose content owner says every employee may read them. That's why there's no per-user permission check: every reader may see every page.
Today, in dev, there's no sign-in. Anyone with the URL can ask, and so read what we index. The owner accepted that risk for dev, with sample pages.
A shared-secret mode is built. With it on, only the Backstage backend can call the API. It's off, and production's setting is an owner decision.
The intended front door is Backstage, and no Backstage host runs our plugin yet.
Every answer writes an audit record first: the question and the IP, kept for a month. If that write fails, you get an error, not an answer.
Transition: there's one more thing about where the pages come from. We copy them ourselves.
Sources: ADR-0010; ADR-0019 (re-confirmed 2026-11-27); ADR-0020; infra/api-protection.ts; docs/system/data-flow-inventory.md.
-->

---
class: m
---

# We load the pages ourselves, so the vectors stay ours

<div class="two">
  <div><h3>Bedrock's managed option</h3><p>AWS keeps the vectors in its own store.</p><p>No GitLab connector.</p></div>
  <div class="win"><h3>What we built</h3><p>The vectors stay in our own S3 bucket.</p><p>We write the code that copies pages.</p></div>
</div>

<p class="punch">That copying code is the sync. Its freshness is our job.</p>

<!--
[min 21.5 to 22.25]
Say:
Bedrock has a managed option that loads pages for you. It keeps the vectors in its own store, and it has no GitLab connector.
The owner wanted the vectors in our own S3 vector bucket. So we wrote our own exporters for GitLab and Confluence.
At our size the running cost is about the same. The price is that we own the copying code, and keeping the index fresh is on us.
Transition: that answer used today's indexed copy. What happens when the content owner changes the runbook?
Sources: ADR-0017; D-149; docs/research/why-not-native-aws-2026-11-25.md.
-->

---
class: m
clicks: 3
---

# How a changed runbook is meant to reach the index

<div class="narrow"><PathDiagram path="sync" :step="$clicks" /></div>

<p class="caveat">No real sync has completed. The last attempt, before 25 Nov, stopped at the GitLab token (401). Today's dev has no source set up; the sample pages were loaded by hand.</p>

<!--
[min 22.25 to 25]
Say:
Same layout as before. The question path is faded on top. The green row is the sync: steps 1 to 4 from the start of the talk. It's meant to run twice a day, at 03:00 and 12:00 UTC.
Click 1, exporter: it asks GitLab and Confluence only for what changed since the last complete sync.
Click 2, our S3: it writes each changed page to our bucket with a small metadata file. That file carries the deprecated flag you saw earlier.
A page that's deleted at the source is removed from the index. A page marked deprecated stays, and the search filters it out.
Click 3, index: an ingestion job turns the new pages into passages and vectors. Then we record the time of the last complete sync.
If that record is older than 48 hours, every answer warns: "These docs may be out of date. Recent edits could be missing." In dev today every answer shows it, because no real sync has completed.
Safety: a listing error stops the run before anything is marked deleted, so a GitLab outage can't empty the index.
Now the status, and it matters. This is built and tested in code. On the old dev, before 25 November, it ran once against a token that got 401 and took the failure path. Today's dev has no source set up at all: the sample pages were copied in by hand.
Transition: each question costs money. How do we stop that running away?
Sources: SYNC_SCHEDULE_HOURS_UTC in infra/constructs/sync-timing.ts:43; ingestion/common/engine.py; infra/constructs/ingest-all-construct.ts; sample-confluence/README.md, "Load into dev"; original backup slides 31 and 32 (failure path, 401). Details: backup "What happens when a sync is incomplete?".
-->

---
class: m
---

# A daily cap, because budget data arrives hours late

<table class="cost">
  <thead><tr><th></th><th>Dev</th><th>Production plan</th></tr></thead>
  <tbody>
    <tr><td><b>Question cap</b> · acts at once, then HTTP 429 until midnight UTC</td><td>40 a day</td><td>125 a day</td></tr>
    <tr><td><b>Monthly budget</b> · turns answering off; its data lags 8 to 12 h</td><td>$84</td><td>$263</td></tr>
    <tr><td><b>Alerts only</b> · daily budget email, cost anomaly email</td><td>$20 a day</td><td>same</td></tr>
    <tr><td><b>Estimate</b> · at the cap every day</td><td>about $10 a month</td><td>about $43 a month</td></tr>
    <tr><td><b>Actual</b> · tagged spend, 1 to 30 Nov</td><td>$1.17</td><td>none yet</td></tr>
  </tbody>
</table>

<!--
[min 25 to 28]
Say:
Each row is a different kind of number, so I've labelled them.
The question cap is a hard limit. It counts questions and stops at 40 a day in dev. After that, every request gets 429 until midnight UTC.
Why count questions instead of watching money? AWS updates budget data only every 8 to 12 hours. By the time a budget notices, the money's spent. A count stops it at once.
The monthly budget is the backstop. When it fires, it switches answering off. We call that the spend stop.
The alerts only send email: a 20-dollar daily budget and an anomaly monitor.
The estimates assume we hit the cap every day: about 10 dollars a month in dev, about 43 in production for around 25 users.
The actual: 1 dollar 17 of tagged spend this month, from Cost Explorer, which itself lags.
If asked about the content pause: it's not a cost control. It stops all answers at once, with 503, while someone fixes or withdraws a page.
Transition: so what have we actually shown?
Sources: DEFAULT_DAILY_CAP in contracts/query-settings.ts (re-exported by infra/config.ts); DEFAULT_MONTHLY_BUDGET_USD, DEFAULT_DAILY_BUDGET_USD in infra/config.ts; deployment/production.json (dailyCap 125, monthlyBudgetUsd 263); ADR-0007; docs/system/alternatives-and-cost.md; Cost Explorer, tag project=rag-system, read 30 Nov 20:30 UTC: .claude/reports/dev-answers-2026-11-30/cost-explorer-nov.json (UnblendedCost 1.1712865383 USD).
-->

---
class: m
---

# What we have shown, on 21 sample pages in dev

<div class="evidence">
  <div class="stat"><strong>21/21</strong><span>sample pages indexed</span><small>11 GitLab, 10 Confluence · 26 Nov, again 30 Nov</small></div>
  <div class="stat"><strong>57/63</strong><span>live checks passed</span><small>26 Nov · the 6: 1 code fix, 1 setup fix, 1 doc fix, 2 known limits, 1 open check</small></div>
  <div class="stat warn"><strong>Sample only</strong><span>answer quality tested</span><small>1 pilot reference answer approved; quality on company pages still untested</small></div>
</div>

<p class="src">Also: about 1,600 automated tests pass (27 Nov). That is an engineering check, not a quality score.</p>

<!--
[min 28 to 29.5]
Say:
3 numbers, and the third matters as much as the first 2.
All 21 sample pages indexed, with none failing. 11 from GitLab, 10 from Confluence. On 26 November, and again today after a fresh deploy.
On 26 November we ran 63 live checks against dev and 57 passed. The 6 others: 1 needed a code fix, 1 a setup fix, 1 a doc fix, 2 are known limits, and 1 check is still open.
And answer quality: we've only judged it on sample pages, written for testing. We have 1 approved reference answer for the pilot, but we don't know yet how it does on our real pages.
About 1,600 automated tests pass. That tells you the code does what we think. It doesn't tell you the answers are good.
Transition: we've shown these behaviours on 21 sample pages. Here's what we need to find out whether they hold on company documents.
Sources: docs/archive/live-proof-2026-11-26.md:11 and "Defects"; ingestion jobs BOTD9LSZ0L and GLYWCG5RXQ (30 Nov); AGENTS.md green checkpoint on 27 Nov (vitest 1,085, ingestion 277, eval 72, frontend 135).
-->

---
class: m
---

# What we cannot know until it runs on company pages

<table class="deps">
  <thead><tr><th>Need</th><th>From</th><th>Unblocks</th></tr></thead>
  <tbody>
    <tr><td>GitLab and Confluence service accounts</td><td>Platform team</td><td>A real sync</td></tr>
    <tr><td>A company AWS account</td><td>Platform team</td><td>A pilot not tied to me</td></tr>
    <tr><td>Approval of each source</td><td>Content owners</td><td>Which pages we index</td></tr>
    <tr><td>Approved reference answers</td><td>Content owners</td><td>A quality score</td></tr>
    <tr><td>A Backstage host with our plugin</td><td>Backstage owner</td><td>The real front door</td></tr>
    <tr><td>Sign-in mode for the pilot</td><td>Owner</td><td>Who can reach it</td></tr>
  </tbody>
</table>

<p class="caveat">Not tested on company pages yet: a complete sync, and pages that change, are withdrawn or cannot be read.</p>

<!--
[min 29.5 to 30.5]
Say:
These are separate things with separate owners, and they get mixed up.
The service accounts let a real sync run. Today the GitLab token is mine, and it gets 401 in dev.
The company AWS account means the pilot isn't on my personal account.
Content owners approve which spaces and projects we index. Without that, there's nothing to sync.
Content owners also write reference answers, the right answer to real questions. That's the only way to score quality.
A Backstage host is where engineers would actually ask. And the sign-in mode decides who can reach the pilot.
Today we're asking for the first 2.
Transition: so here's the ask, and how we'll know if it worked.
Sources: DEPLOYER.md, "Questions for the owner" and section 5; original slide 24; eval/AGENTS.md.
-->

---
class: m
---

# The ask: accounts for a pilot on real pages

<p class="askline"><b>We ask for:</b> GitLab and Confluence service accounts, and a company AWS account.</p>

<div class="testcase">
  <p class="q">First test question: "What payment types do we offer on the Dunelm website?"</p>
  <p><b>Reference answer, approved 30 Nov:</b> card, gift card, PayPal, Google Pay, Apple Pay, Klarna and long-term credit.</p>
  <p><b>Pass:</b> it lists exactly these 7 and cites approved pages that support the full list.</p>
</div>

<p class="src">We will come back with: pages synced and failed, scores per question type, cost per day. This is a pilot, not a rollout.</p>

<!--
[min 30.5 to 32]
Say:
The ask: service accounts for GitLab and Confluence, and a company AWS account.
Today the tokens and the AWS account are personal, and I leave at the end of the year. That's the main reason this needs to move now.
With them, we run a real sync on approved pages.
Then we ask the question from the start. The approved right answer: card, gift card, PayPal, Google Pay, Apple Pay, Klarna and long-term credit.
It passes only if it lists exactly these 7, no more and no fewer, and cites approved pages that support the whole list. Different wording for the same method still counts, such as "pay later with Klarna". That becomes the first of a set of reference answers.
We'll come back with the sync results, the scores per type of question, and the cost per day.
That's a pilot to find out whether it works on our pages. Rolling it out to everyone is a separate decision, after that.
Thank you. Questions?
Sources: DEPLOYER.md section 5, checks 2 and 8; the reference answer was given and approved by the owner on 30 Nov 2026 (.claude/reports/dev-answers-2026-11-30/README.md); it is not a system output.
-->

---
layout: center
class: m
---

# Questions

<div class="qindex">
  <p>Why our own exporters?</p>
  <p>What happens when a sync is incomplete?</p>
  <p>Why 1 retrieval pass, not an agent loop?</p>
  <p>Which guardrail settings?</p>
  <p>Why S3 Vectors?</p>
  <p>What did we rule out?</p>
</div>

<!--
[min 32 to 33 spare, then 3 minutes of questions]
Leave this up during questions. Each line is a backup slide.
-->

---
layout: center
class: b
---

# Backup, by question

<p class="small">Shown only when someone asks</p>

<!--
[backup] Not part of the 36 minutes. Each slide title is the question it answers.
-->

---
class: b
---

# Why not fine-tune the model?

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
clicks: 4
class: b
---

# Why our own exporters?

<p class="chose">The reason: our vectors stay in our own S3 vector bucket.</p>
<p class="small sub">Managed KB: AWS runs the store and the connectors. Ours: we choose the store, and we write the loading.</p>

<div class="opts tight four">
  <div v-click class="opt lose" :class="{ decided: $clicks >= 4 }"><b>Managed KB</b><span>AWS picks the store; no GitLab connector</span><em>Rejected</em></div>
  <div v-click class="opt win" :class="{ decided: $clicks >= 4 }"><b>Own KB, own exporters</b><span>Store in the EU; we write the loading</span><em>Chosen</em></div>
  <div v-click class="opt lose" :class="{ decided: $clicks >= 4 }"><b>No KB at all</b><span>The most code to own</span><em>Rejected</em></div>
  <div v-click class="opt lose" :class="{ decided: $clicks >= 4 }"><b>Webhooks</b><span>A public route into the system</span><em>Rejected</em></div>
</div>

<!--
[backup] Show only on request. 4 clicks.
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
class: b
---

# How do the exporters read GitLab and Confluence?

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
clicks: 4
class: b
---

# What happens when a sync is incomplete? 1: export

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
class: b
---

# What happens after a partial export?

<table class="steps">
  <thead><tr><th>When</th><th>Then</th></tr></thead>
  <tbody>
    <tr><td>A batch times out</td><td>It counts as incomplete. The later batches still run.</td></tr>
    <tr><td>Any other batch error</td><td>That source stops: remove its DynamoDB lock, email via SNS OpsAlerts.</td></tr>
    <tr><td>Each source finishes</td><td>Summarise: ok or incomplete.</td></tr>
    <tr><td>Any source usable? Yes</td><td>Start IngestAll. ExportAll does not wait.</td></tr>
    <tr><td>Any source usable? No</td><td>End without IngestAll.</td></tr>
  </tbody>
</table>

<!--
[backup] The decision at the end of ExportAll, from the diagram on the previous slide, in words. In dev, only the failure path ran (GitLab token 401, before 25 Nov). Sources: infra/constructs/export-all-construct.ts; components/SyncDiagram.vue.
-->
---
clicks: 4
class: b
---

# What happens when a sync is incomplete? 2: indexing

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
class: b
---

# What does each indexing result do?

<table class="steps">
  <thead><tr><th>When</th><th>Then</th></tr></thead>
  <tbody>
    <tr><td>Job complete, export ok</td><td>Record the last complete sync in DynamoDB; remove the DynamoDB lock.</td></tr>
    <tr><td>Export incomplete</td><td>Keep the old last complete sync; remove the DynamoDB lock.</td></tr>
    <tr><td>Job failed or stopped</td><td>Publish to SNS OpsAlerts (email); remove the DynamoDB lock.</td></tr>
    <tr><td>Job outcome unknown</td><td>Publish to SNS OpsAlerts (email); keep the lock until it expires.</td></tr>
    <tr><td>Then</td><td>Next source, even after a failure. At the end: fail if any failed.</td></tr>
  </tbody>
</table>

<!--
[backup] The "Job result?" decision of IngestAll, from the diagram on the previous slide, in words. In dev, IngestAll has not run on real sources. Sources: infra/constructs/ingest-all-construct.ts; components/SyncDiagram.vue.
-->
---
class: b
---

# Why 1 retrieval pass, not an agent loop?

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

---
clicks: 4
class: b
---

# Which guardrail settings?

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
[backup] Show only on request. 4 clicks.
Say:
Bedrock Guardrails has 6 policy types. We use the 3 outlined at the top, in 2 guardrails.
Click 1: inside the Bedrock call, guardrail 1 checks the question with 5 content filters and a prompt-attack filter. A blocked question gets no draft.
Click 2: the same guardrail masks 6 types of data in Haiku's draft, such as passwords and AWS keys.
It does not mask names, email, phone or username. People ask the docs who to contact.
Click 3: guardrail 2 is the grounding check. Below a score of 0.7, the user gets the refusal.
Click 4: the user sees 1 of 2 texts, and no citations.
0.7 is a first value, not yet calibrated. An Evaluation set will set it: test questions with approved answers.
Sources: `INPUT_CONTENT_FILTERS` and `OUTPUT_PII_ENTITIES` in infra/constructs/query-guardrails.ts; `GUARDRAIL_BLOCK_TEXT` in src/modules/answering/answer-policy.ts; ADR-0008.
-->

---
clicks: 4
class: b
---

# Why S3 Vectors?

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
[backup] Show only on request. 4 clicks.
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
---

# What did we rule out?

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
[backup] Show only on request.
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
clicks: 3
class: b
---

# Why Haiku 4.5, and why Converse?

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

# How do the cap, budget and alerts fit together?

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
[backup] Show only on request. 4 clicks.
Say:
Each row has 2 values: dev, then production.
Dev allows 40 questions a day for the whole company. That costs at most about 10 USD a month.
Production plans for about 25 users: a cap of 125 a day and a budget of 263 USD. At the cap every day, that is about 43 USD a month.
Click 1: the daily cap counts questions. After the cap, the answer is 429 until midnight UTC.
Why count questions? AWS updates budget data only every 8 to 12 hours. A count stops spend at once.
Click 2: the monthly budget turns answering off. It is the backstop.
Click 3: a 20 USD daily budget and a cost-anomaly monitor only send email.
Click 4, the cost tag: the budgets count only spend with our project tag. It became active in dev on 25 November.
Sources: `DEFAULT_DAILY_CAP` in contracts/query-settings.ts; `DEFAULT_MONTHLY_BUDGET_USD` in infra/config.ts; deployment/production.json; ADR-0007; docs/system/alternatives-and-cost.md.
-->

---
clicks: 4
class: b
---

<div class="kicker">RAG</div>

# How does an embedding place passages?

<EmbeddingMap :step="$clicks" />

<!--
[backup] Show only on request. 4 clicks.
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

# What happens to 1 question, step by step? (18 Nov record)

<WorkedExample :step="$clicks" />

<div class="terms two oneline">
  <div><b>Amazon Bedrock</b><span>runs the models and the checks</span></div>
  <div><b>Grounding</b><span>the passages support the answer</span></div>
</div>

<!--
[backup] Show only on request. 8 clicks.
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
class: b
---

# Can I ask from my coding tool?

<span class="target">Dev test gateway: not deployed since 28 Nov</span>

<div class="mini-gap"><McpRoute /></div>

<div class="audit"><p><code>claude mcp add --transport http rag-docs &lt;gateway URL&gt;</code></p></div>

<div class="areas">
  <div class="area"><h3>Claude Code: proven</h3><p>1 call answered with a citation.</p><p class="need">Cursor and Kiro: not tested yet.</p></div>
  <div class="area risk"><h3>Dev only, no sign-in</h3><p>Anyone with the URL can ask.</p><p class="need">Each answer counts toward the cap.</p></div>
  <div class="area"><h3>Then we hand over</h3><p>Your tool moves to the company gateway.</p><p class="need">The test gateway goes.</p></div>
</div>

<p class="def tight">MCP is an open protocol that lets AI agents call tools, such as our ask-the-docs API.</p>

<!--
[backup] Show only on request. The dev test gateway is not deployed since 28 Nov: redeploy dev with --context mcpGateway=true before showing this.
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
clicks: 4
class: b
---

# What feedback reaches us?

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
class: b
---

# What could come after the pilot?

<div class="areas">
  <div class="area"><h3>MCP for coding agents</h3><p>Coding agents ask the docs as a tool, through AgentCore Gateway.</p><p class="need">A dev test worked on 27 Nov. Production waits for the company gateway.</p></div>
  <div class="area"><h3>Attachments</h3><p>Index the PDF, Word, Excel and draw.io files on a page, not only its text.</p><p class="need">Needs a path for binary files. Images are out for now.</p></div>
  <div class="area"><h3>Rewrite and judge</h3><p>Follow-ups are rewritten today. Next: split compound questions, judge offline.</p><p class="need">Needs the Evaluation set. An agent loop stays closed.</p></div>
</div>

<!--
[backup] Show only on request.
Say:
3 areas. The first is decided; the other 2 are ideas.
1: MCP, so coding agents such as Claude Code, Cursor and Kiro can ask the docs as a tool.
AgentCore Gateway calls our same API. So every agent answer keeps the grounding check, the masking, the cap and the audit record.
A dev test gateway worked on 27 Nov (backup: coding tool); it is not deployed now. Production waits for the platform team's company gateway; it is not part of the first release.
2: attachments. Today we index page text only. Bedrock already reads PDF, Word and Excel text; our exporter needs a path for binary files.
Images are out for now. We looked: serving an image safely, the cost of describing it, and EU model choices are still open.
3: rewrite and judge the question. A follow-up is already rewritten into a standalone question. Splitting a compound question is next.
A full agent loop stays closed. A backup slide gives the 4 reasons.
The Evaluation set decides all 3.
Sources: D-162 (MCP on AgentCore Gateway); D-207 (dev test gateway); D-142 (no agent loop); `REWRITE_SYSTEM_PROMPT` in src/implementations/bedrock/converse-generation.ts.
-->
