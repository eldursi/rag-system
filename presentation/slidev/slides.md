---
theme: seriph
title: Ask the docs
info: |
  The rag-system: cited answers from approved GitLab and Confluence pages, on AWS Bedrock in eu-west-1.
  A 29-minute talk for principal, senior and platform engineers. Facts as of 2026-11-18.
colorSchema: auto
aspectRatio: 16/9
canvasWidth: 980
transition: slide-left
duration: 29min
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

# Ask the docs: a service that answers from our own pages and cites them

Retrieval-augmented generation on Amazon Bedrock, S3 Vectors, eu-west-1

<div class="chips">
  <span class="chip">How a question is answered</span>
  <span class="chip">How the pages are kept up to date</span>
  <span class="chip">The decisions and what we gave up</span>
</div>

<!--
[min 1] Good morning. This is a retrieval-augmented generation service, RAG for short: the model answers only from passages we retrieve from our own GitLab and Confluence pages, it cites them, and it refuses when they do not support an answer.
RAG is not training: the model learns nothing from our pages, and a deleted page stops being cited after the next sync.
The talk has 3 parts: how a question is answered, how the pages are kept up to date, and the decisions we made, including what we gave up to keep it cheap and in the EU.
Interrupt me on any decision; slides 16 to 22 cover how we chose.
Expected question: "Why not fine-tune?" Answer: fine-tuning cannot cite, cannot forget a withdrawn page, and costs a training run per change (qa-prep.md, question 6).
-->

---

# Six requirements drive the design decisions in this talk

<div class="tiles">
  <div class="tile"><img class="ico" src="/icons/kb.svg" /> Cited answers</div>
  <div class="tile"><img class="ico" src="/icons/guardrails.svg" /> Refuse instead of guessing</div>
  <div class="tile"><span class="ico">EU</span> Data stays in the EU</div>
  <div class="tile"><img class="ico" src="/icons/budgets.svg" /> A fixed spending limit</div>
  <div class="tile"><img class="ico" src="/icons/stepfunctions.svg" /> Pages no older than a day</div>
  <div class="tile"><img class="ico" src="/icons/logs.svg" /> Pause switch and audit log</div>
</div>

<!--
[min 2] These 6 come from docs/requirements.md, and each one has a test and, where it exists, a live proof row.
Cited answers are FR-1; refusing is FR-2, and a refusal is a normal HTTP 200 with refused set to true.
Data in the EU is NFR-1: every stack in eu-west-1 and every model call on an "eu." inference profile; the deploy refuses anything else.
The spending limit is FR-16 and NFR-3: a daily question cap, default 10, and a 50 USD monthly budget that stops all answers.
Pages no older than a day is FR-7 (sync at 03:00 and 15:00 UTC); pause and audit are FR-17 and NFR-16.
Expected question: "Who decided these?" The owner, recorded as ADRs and decision-log entries D-45 to D-112.
-->

---

# The deployer sets the requirements in 1 reviewed file

```jsonc {all|3|4-5|6|7-8}
"region": "eu-west-1",
"context": {
  "modelArn": "…:inference-profile/eu.anthropic.claude-haiku-4-5…",
  "dailyCap": 10,
  "monthlyBudgetUsd": 50,          // default
  "apiProtection": "none",         // or "secret-header"
  "gitlabProjects": ["meridian/handbook"],
  "confluenceSpaces": ["<space key>"]
}
```

<p class="small">deployment/production.json (excerpt). The deployer changes this file, never the code.</p>

<!--
[min 3] This is deployment/production.json, the only file a deployer edits; GitLab CI reviews its diff before a production deploy.
Click 1: modelArn must be an "eu." inference profile; assertEuModelArn refuses global or US profiles at synth (AGENTS.md rule 1, D-45).
Click 2: dailyCap 10 is the default org-wide question cap; monthlyBudgetUsd 50 is the default monthly stop (D-84). The live dev deploy runs a cap of 40 (verification check 1).
Click 3: apiProtection is "none" by default, an owner-accepted risk (ADR-0019); "secret-header" is built (ADR-0020).
Click 4: the corpus is an allow-list: only the projects and spaces named here are read. The two budget and protection keys are shown with their defaults; the shipped file leaves them out.
Expected question: "Can a team add its own repo?" Today by a reviewed change to this list; slide 26 names the proposal.
-->

---

# Every setting reaches the Lambda through 1 contract file, so no model ID is in the code

```jsonc {all|2-3|4|5}
// contracts/query-lambda-env.contract.json (excerpt)
{ "name": "MODEL_ARN",       "contextKey": "modelArn" },
{ "name": "DAILY_CAP",       "contextKey": "dailyCap" },
{ "name": "GENERATION_PATH", "default": "retrieve-and-generate" },
{ "name": "API_PROTECTION",  "default": "none" },
{ "name": "IO_GUARDRAIL_ID", "contextKey": null },
```

<p class="small">CDK writes the Lambda settings from this list, and the Lambda reads only what is on it.</p>

<!--
[min 3.5] SKIP IF BEHIND: say "every setting is configuration, read through one contract" and move on.
The CDK construct writes the Lambda environment by iterating this list, and src/compose.ts reads only through it (D-104).
A missing required variable fails at cold start and names itself, so a half-configured deploy never answers.
GENERATION_PATH is the switch for the Converse experiment on slide 18; production stays on retrieve-and-generate.
A fitness test, tests/fitness/env-contract.fitness.test.ts, pins that the synthesised key set equals this list.
Expected question: "Why not just environment variables?" They are environment variables; the contract stops the two sides drifting apart.
-->

---

# One guardrail screens the question and masks personal data; the other checks the answer is grounded

```ts {all|2-5|7-10}
// rag-grounding-guardrail: the Answer policy calls it once per answer
contextualGroundingPolicyConfig: {
  filtersConfig: [{ type: 'GROUNDING', threshold: 0.7,
                    action: 'BLOCK', enabled: true }],
},
// rag-input-output-guardrail: sent inside RetrieveAndGenerate
{ type: 'PROMPT_ATTACK', inputStrength: 'HIGH', inputAction: 'BLOCK' },
// + 5 harmful-content filters on the question
piiEntitiesConfig: OUTPUT_PII_ENTITIES.map((type) =>
  ({ type, action: 'ANONYMIZE' })),
```

<p class="small">infra/constructs/query-api-construct.ts (excerpt)</p>

<!--
[min 4.5] There are 2 Bedrock guardrails, and each has one job (D-49, D-99).
Click 1: the grounding guardrail has a single GROUNDING filter at threshold 0.7, BLOCK. The Answer policy calls it with all 3 inputs: the sources, the question and the answer. Below 0.7 the user gets a polite refusal.
Click 2: the input-output guardrail blocks prompt attacks and 5 kinds of harmful content in the question, and masks 10 types of personal data in the answer. It has no grounding filter, so grounding runs exactly once.
Both were READY in the live check: input-output version 1, grounding version 2, tier classic (verification, deploy 9 addendum, check 3).
Expected question: "Is 0.7 right?" Honest answer: it is provisional and uncalibrated (ADR-0008); calibration needs the owner-approved golden set.
-->

---
transition: fade
clicks: 2
---

# The question path and the sync path share DynamoDB and the Bedrock Knowledge Base

<ArchDiagram scene="overview" :step="$clicks" />

<!--
[min 5.5] 2 clicks. The diagram stays in the same place for the next 5 slides; only the highlight moves, and the rest turns grey. Here is the whole system: 9 boxes, the official AWS icons, 2 CDK stacks in eu-west-1 (RagIngestionStack and RagRetrievalStack).
Click 1: the question path answers a question in seconds; solid arrows mean request time.
Click 2: the sync path refreshes the pages twice a day; dashed arrows mean scheduled work.
The two paths share only DynamoDB (cap, pause, leases, watermarks) and in the Bedrock Knowledge Base.
There is no container anywhere: Lambda, Step Functions and managed services only (architecture.md section 5).
Expected question: "Where is the full picture?" docs/diagrams/aws-architecture-2026-11-18.png, linked on the last slide.
-->

---
transition: fade
clicks: 3
---

# The daily cap and the operator pause are checked before any model call

<ArchDiagram scene="ask1" :step="$clicks" />

<!--
[min 6.5] 3 clicks. Opens on focus 1, the entry to the system (Backstage and API Gateway); clicks 2 and 3 are focus 2, the pause and cap checks. An employee asks in Backstage; the backend plugin checks sign-in and sends only a SHA-256 hash of the user (D-93).
Click 1, step 1: POST /query with an idempotency key. Bad JSON, empty text, over 4000 characters or no key gets a 400 before any paid work (FR-22).
Click 2, step 2: one Lambda handles every question (D-53).
Click 3, step 3: the freshness check reads the operator pause, then the cost guard does the kill-switch check and the counter increment in one DynamoDB transaction, so two questions at the cap cannot both pass.
Expected question: "What if DynamoDB is down?" It fails closed: no answer and no paid work (NFR-7).
-->

---
transition: fade
clicks: 2
---

# Bedrock retrieves and drafts the answer in 1 call

<ArchDiagram scene="ask2" :step="$clicks" />

<!--
[min 7.5] 2 clicks. Opens on focus 3, retrieval and generation: Bedrock, S3 Vectors, the model and the input-output guardrail. Only now does the request cost money.
Click 1, step 4: RetrieveAndGenerate, one Bedrock call, with the input-output guardrail inside it; a prompt attack is refused here in about 1 second (latencyMs 990 in the deploy 9 addendum).
Click 2, step 5: vector search over S3 Vectors returns the top 12 chunks, and a "deprecated" metadata filter drops withdrawn pages. Claude Haiku 4.5 then writes a draft with citations.
Retrieval is semantic only: no keyword arm and no reranker, because eu-west-1 has no Bedrock reranker (ADR-0017).
Expected question: "Why Haiku?" It is the Active model this account can call; Sonnet 4.5 went Legacy and is refused (live proof, deploy lessons).
-->

---
transition: fade
clicks: 3
---

# A single grounding check decides whether the user gets the answer or a refusal

<ArchDiagram scene="ask3" :step="$clicks" />

<!--
[min 8.5] 3 clicks. Opens on focus 4: the grounding guardrail, the audit log and the reply to Backstage. This is the single answer check, AnswerPolicy.finalise (AGENTS.md rule 5, D-49).
Click 1, step 6: it drops broken citations, refuses an empty answer, then calls ApplyGuardrail with source, question and answer; below 0.7 the user sees "I couldn't find a grounded answer in the docs."
Click 2, step 7: one audit record per request with outcome, status, errorKind, retrievalTrace and citedUris; if that write fails, the user gets an error, not the answer (NFR-5).
Click 3, step 8: the answer returns with citations, the index age and a traceId. Live: the grounded question returned 1 citation, the France question was refused (verification 2.2 and 2.3).
Expected question: "Does this stop hallucination?" It reduces it; nothing guarantees it, and the answerability judge fails open (architecture.md section 1).
-->

---
transition: fade
clicks: 3
---

# The sync copies only what changed

<ArchDiagram scene="fresh1" :step="$clicks" />

<!--
[min 9.5] 3 clicks. Opens on focus 5, the sync path: schedule, Step Functions, exporters, S3 corpus. Two EventBridge rules start the Step Functions sync at 03:00 and 15:00 UTC.
Click 1, step 1: the workflow leases each source, so only one sync writes a source at a time (FR-15), then invokes that source's exporter.
Click 2, step 2: GitLab compares HEAD SHAs and fetches only changed Markdown; Confluence compares page versions (D-77).
Click 3, step 3: a write happens only when the SHA changed, so unchanged files are never re-embedded; a deleted page is tombstoned. A listing error aborts before any tombstone, so an API hiccup cannot wipe the corpus.
Expected question: "What if GitLab is down?" That branch fails and alarms, Confluence still syncs (D-98), and GitLab answers carry a stale warning after 48 hours.
-->

---
clicks: 3
---

# The watermark, the time of the last good sync, moves only after a complete run without errors

<ArchDiagram scene="fresh2" :step="$clicks" />

<!--
[min 10.5] 3 clicks. Opens on the second half of focus 5: corpus, KB ingestion, S3 Vectors, commit. Click 1, step 4: the Knowledge Base ingestion job chunks at 512 tokens with 20% overlap and embeds with Titan Text Embeddings V2, 1024 dimensions. Both are one-way doors: changing them rebuilds the index.
Click 2, step 5: vectors land in the S3 Vectors index; live, the seed corpus indexed 11 of 11 documents (live proof).
Click 3, step 6: only a complete, error-free run commits the watermark, then releases the lease; live, a second owner got LeaseLost.
Every answer shows the index age and warns after 48 hours, so a stale index is always visible (D-75).
Expected question: "How does withdrawn content disappear?" Tombstone on delete, a deprecated flag on a Confluence label, and an operator pause for urgent cases (D-101).
-->

---
clicks: 7
---

# Every sync run goes through these states; every failure ends in a notification and a released lease

<StateSpotlight :step="$clicks" />

<!--
[min 13.5] 7 clicks: 1 spotlight per phase; the rest of the graph greys out. The console graph of the sync workflow: 1 Standard Step Functions workflow, 1 branch per source, run one after another. 18 states for GitLab; Confluence adds the same 15 with a -confluence suffix (33 in all). Source: the synthesized RagIngestionStack template; the state table is in presentation/slidev/sync-states-notes.md. 3 minutes, about 25 s per click.
Click 1, take the lease (0:00-0:25). EventBridge starts this Standard workflow at 03:00 and 15:00 UTC. Each source has its own branch, and the first thing the exporter does is lease that source for 4 hours, the same length as the execution timeout. If another run already holds the lease, SourceOwned skips the source and ops gets a conflict notice.
Click 2, change-only export (0:25-0:50). The exporter compares each file's SHA with the saved sync state and writes only changed content to S3. It saves its progress per scope and stops before its 15-minute limit, so a large first sync carries on next run. We never retry this step, because a retry could write twice; a loud failure is better than a silent skip.
Click 3, start the Knowledge Base job and poll (0:50-1:15). The workflow starts a Bedrock ingestion job with a token tied to this execution, so a retry cannot start a second paid job. Then it waits 60 seconds, reads the job status, and loops. Only a COMPLETE job with 0 failed documents goes on.
Click 4, commit the source record (1:15-1:40). If the exporter read every file, the exporter Lambda commits: it writes the watermark and deletes the lease in 1 DynamoDB transaction. The workflow itself writes no DynamoDB item. If this run lost its lease, the commit is refused and the branch fails.
Click 5, publish the watermark (1:40-2:00). After the commit, the workflow publishes a CloudWatch metric. An alarm cannot read DynamoDB, so the alarm watches for this metric's silence. A failed, timed-out or incomplete run publishes nothing, and ops is paged before users see a stale index.
Click 6, release the lease (2:00-2:20). On the success path, the commit already deleted the lease. When the export was incomplete, the branch alerts, keeps the old watermark, and releases the lease here. The release deletes the lease only if this execution still owns it.
Click 7, failure paths (2:20-3:00). Every error lands in the same 3 steps: notify ops, release the lease, mark the source failed. Then the run hands on to the next source, so a GitLab outage does not stop the Confluence refresh. At the end, AnyBranchFailed fails the whole execution if any source failed, so the alarm still fires.
-->
---

# We use TypeScript for the API and CDK, and Python for the exporters

<div class="langs">
  <div class="lang"><h3>TypeScript</h3><p>Query Lambda, CDK, Backstage plugins</p><p>Types and fitness tests check the contracts</p></div>
  <div class="lang"><h3>Python</h3><p>2 exporter Lambdas</p><p>Standard library and the boto3 that Lambda provides, so no build step</p></div>
</div>

<p class="small">No framework, no LangChain (AGENTS.md rule 11).</p>

<!--
[min 14.5] Why TypeScript for the API: the query Lambda, the 2 CDK stacks and the 2 Backstage plugins share contracts: the response contract, the env contract (D-104) and the layering rules (AGENTS.md rule 3). The type system and the fitness tests enforce them in 1 language, and CDK is TypeScript-first.
Why Python for the exporters: they are I/O scripts: list, fetch, hash, write. ingestion/requirements.txt says the Lambda needs no third-party package: urllib, json and hashlib from the standard library, plus the boto3 that the Lambda runtime already bundles. So the deploy asset has no bundling step and no Docker. The bake-off spike was Python with boto3 (ADR-0014), and the exporters keep that pin; a rewrite would buy nothing.
Libraries, from package.json: the runtime dependencies are only AWS SDK v3 clients: client-bedrock-agent-runtime, client-bedrock-runtime, client-dynamodb with lib-dynamodb, and client-cloudwatch-logs. client-bedrock-agent has no importer since D-109; its removal waits for the owner (ticket 61). Dev: aws-cdk-lib, constructs, esbuild, vitest, eslint, typescript, tsx.
Frontend: React 18, Material UI v4 to match the Backstage theme, Vite, Vitest. Python tests use unittest only. Docs: MkDocs.
The rule: a library only when it removes more code than it adds (AGENTS.md rule 11, ADR-0014).
The cost: 2 toolchains to keep green. ./scripts/doctor.sh checks Node, pnpm and Python on every new machine, and CI runs both test suites. We accepted it because each language does the job where it needs the least code.
Expected question: "Why not Python everywhere?" CDK and the Backstage plugins are TypeScript-native, and the API contracts are shared with the React UI.
-->

---
clicks: 4
---

# Alarms notify the operator; the daily cap and the monthly budget limit what the system can spend

<ArchDiagram scene="operate" :step="$clicks" />

<!--
[min 15.5] 4 clicks. Same diagram, same place. Opens on focus 6: alarms, the daily cap and the monthly budget. Click 1: 27 CloudWatch alarms publish to one SNS topic, OpsAlerts (verification check 7a); the runbook gives each one a first action.
Click 2: the daily cap, default 10 questions for the whole organisation, then HTTP 429 cost/over-cap until 00:00 UTC; live, it blocked past 10 (live proof).
Click 3: a 50 USD monthly budget, scoped to the project cost tag, trips a kill switch in DynamoDB. A 20 USD daily budget and a 10 USD anomaly monitor only alert (D-84).
Cost per question is not measured yet: tagged spend is not proven (verification check 11). Say that plainly.
Click 4, focus 7: everything lit again, the whole system: the question path, the sync path and what they share.
Expected question: "Can one person use up the cap?" Yes, in mode none; secret-header mode is the control (D-95), see slide 25.
-->

---

# We use 5 of the 9 Bedrock resilience patterns, 1 in part, and 3 not yet

<div class="res">
  <div class="ri yes"><i>✓</i>Cross-Region profile</div>
  <div class="ri yes"><i>✓</i>Timeouts and deadlines</div>
  <div class="ri part"><i>◐</i>Retries with jitter</div>
  <div class="ri yes"><i>✓</i>Circuit breaker</div>
  <div class="ri yes"><i>✓</i>Graceful degradation</div>
  <div class="ri yes"><i>✓</i>Alarms on failures</div>
  <div class="ri no"><i>✗</i>Provisioned throughput</div>
  <div class="ri no"><i>✗</i>Prompt caching</div>
  <div class="ri no"><i>✗</i>Invocation logging</div>
</div>

<p class="small legend">✓ in use · ◐ in part · ✗ not yet</p>

<!--
[min 16.5] AWS describes these patterns for Bedrock in 3 places, all checked on 2026-11-18:
the AWS Machine Learning Blog post "Implementing resilience patterns with Amazon Bedrock and LLM gateway" (2026-06-30, https://aws.amazon.com/blogs/machine-learning/implementing-resilience-patterns-with-amazon-bedrock-and-llm-gateway/);
the AWS Public Sector Blog post "Planning for failure: How to make generative AI workloads more resilient" (2025-06-23, https://aws.amazon.com/blogs/publicsector/planning-for-failure-how-to-make-generative-ai-workloads-more-resilient);
the Bedrock guide "Scaling and throughput best practices" (https://docs.aws.amazon.com/bedrock/latest/userguide/scaling-throughput-best-practices.html) and the Well-Architected Generative AI Lens, Reliability (https://docs.aws.amazon.com/wellarchitected/latest/generative-ai-lens/reliability.html).
Cross-Region: the eu. profile spreads Haiku 4.5 over 6 EU Regions (managed-services review, live). AWS calls this capacity, not failover.
Timeouts: the Lambda stops at 25 s and keeps 4 s for the audit write (D-33); deadlineAwareClient cancels every SDK call at the request deadline (src/adapters/request-deadline.ts).
Retries, in part: the exporters retry 4 times with full-jitter backoff (ingestion/common/retry.py, D-61). The query path makes 1 SDK attempt on purpose (MAX_ATTEMPTS_PER_APPLICATION_EXECUTION = 1, ADR-0007): a retry is a new, counted request with an idempotency key, so a hidden retry cannot spend unseen money.
Circuit breaker: the monthly budget trips the kill switch (D-84). Degradation: a stale index answers and warns (D-75), and the exact lookup fails soft (D-98). The audit write fails closed on purpose (NFR-5).
Alarms: 27, pinned by tests/fitness/alarm-names.fitness.test.ts, including BedrockThrottlesAlarm.
Not yet: no provisioned throughput (10 questions a day do not need it), no prompt caching, and Bedrock invocation logging is off; it waits for the owner's deletion rule (managed-services review, item 4).
-->
---
clicks: 4
---

# Consideration 1: the knowledge base

<p class="chose">We chose our own Knowledge Base, with the vectors in S3 Vectors.</p>

<div class="opts tight">
  <div v-click class="opt lose" :class="{ decided: $clicks >= 4 }"><b><img src="/icons/kb.svg" /> Managed KB</b><span>The store is not ours</span><em>Rejected</em></div>
  <div v-click class="opt win" :class="{ decided: $clicks >= 4 }"><b><img src="/icons/s3vectors.svg" /> Our own KB</b><span>In the EU, cheap, on S3 Vectors</span><em>Chosen</em></div>
  <div v-click class="opt lose" :class="{ decided: $clicks >= 4 }"><b>No KB</b><span>The most code to own</span><em>Rejected</em></div>
</div>

<p v-click class="verdict"><b>Reason:</b> with our own KB the vector store stays ours.</p>

<!--
[min 17.5] This starts the decisions section: 5 considerations. Each slide shows the options, what we chose and why.
Click 1, June: the first iteration was a Bedrock Managed Knowledge Base. AWS runs the vector store and offers native connectors. It was fast to start: live on 2026-06-23, 10 of 10 documents indexed (ADR-0011 update). What we learned: the store is not ours and we cannot choose it; Bedrock has no GitLab connector; the Confluence connector could not do our change-only sync or drop a page with the deprecated label (managed-services review, item 6).
Click 2, July: the rethink of 2026-07-12 (ADR-0015) put a challenger beside it: a classic Knowledge Base that we own, on S3 Vectors. On 2026-07-14 the owner chose it for the lowest running cost and full control (ADR-0017). It bought EU storage, cost in cents a month at our size, and control. It cost us our own exporters (slide 22).
Click 3: the third option was no Knowledge Base at all: our own pipeline from Step Functions to S3 Vectors. ADR-0015 rejected it: the most code we own, and it reopens solved problems.
Click 4: on 2026-11-18 the owner reconfirmed S3 Vectors for cost (D-52), and the legacy Managed KB code was deleted (D-109).
-->

---
clicks: 4
---

# Consideration 2: the vector store

<p class="chose">We chose S3 Vectors to hold the vectors.</p>

<div class="opts tight">
  <div v-click class="opt win" :class="{ decided: $clicks >= 4 }"><b><img src="/icons/s3vectors.svg" /> S3 Vectors</b><span>In the EU, cents a month</span><em>Chosen</em></div>
  <div v-click class="opt lose" :class="{ decided: $clicks >= 4 }"><b>OpenSearch Serverless</b><span>Billed by the hour, even idle</span><em>Rejected</em></div>
  <div v-click class="opt lose" :class="{ decided: $clicks >= 4 }"><b>Aurora pgvector</b><span>A database to run</span><em>Rejected</em></div>
</div>

<p v-click class="verdict"><b>Trade-off:</b> S3 Vectors has no hybrid (keyword plus vector) search. Our own exact-lookup index covers identifiers.</p>

<!--
[min 18.5] Once the Knowledge Base was ours, we had to pick its vector store.
Click 1: S3 Vectors: AWS runs it, it is in eu-west-1, and at about 100 users it costs cents to a few dollars a month (ADR-0017). Live: KB type VECTOR, storage S3_VECTORS, index mode ENHANCED (managed-services review). The price: 1 KB and 35 keys of metadata per vector (D-25, D-44).
Click 2: OpenSearch Serverless gives hybrid keyword and vector search, but it bills by the hour even when idle, and it is a cluster to size. It was excluded on standing cost (architecture.md section 6, decision 1).
Click 3: Aurora with pgvector: a cost floor and an operations burden, for search that is still semantic only (ADR-0015, rejected candidates, 2026-07-12).
Click 4: the accepted risk is semantic-only retrieval, and no reranker in eu-west-1 (D-09). Here is the trade-off. Hybrid search runs a keyword search and a vector search together and merges the results. It matters for exact identifiers such as ticket keys or error codes, because a vector search matches meaning, not spelling, and AWS calls pure dense search over such a corpus an anti-pattern. Bedrock supports hybrid only on Amazon RDS, OpenSearch Serverless and MongoDB Atlas; MongoDB Atlas also needs a dedicated cluster that runs all the time (about 60 USD a month and up, [VERIFY]) and is a third-party processor for the EU rule, while S3 Vectors is semantic only. So we cover identifiers with the exact index in DynamoDB (identifiers from page front matter, returned as `related` links) and with metadata filters. We revisit this if the golden set shows identifier questions failing (best-practices check, practice 12 and deviation 1; alternatives-and-cost.md). Deployed and verified in dev on 2026-07-28 (D-02).
Expected question: "Did you measure quality?" Not yet: the quality check was a 30-question spot check, not a bake-off (D-03).
-->

---
clicks: 4
---

# Consideration 3: the generation call and the model

<p class="chose">We chose RetrieveAndGenerate on Claude Haiku 4.5.</p>

<div class="opts tight">
  <div v-click class="opt win" :class="{ decided: $clicks >= 4 }"><b>RetrieveAndGenerate</b><span>1 call, citations built in</span><em>Chosen</em></div>
  <div v-click class="opt lose" :class="{ decided: $clicks >= 4 }"><b>Retrieve + Converse</b><span>We write our own citation parser</span><em>Off</em></div>
  <div v-click class="opt win" :class="{ decided: $clicks >= 4 }"><b>Haiku 4.5, eu.</b><span>Sonnet 4.5 refused: Legacy</span><em>Active</em></div>
</div>

<p v-click class="verdict"><b>Reason:</b> 1 managed call gives citations, and Haiku 4.5 is the Active model we can call.</p>

<!--
[min 19.5] Click 1: RetrieveAndGenerate searches the KB and writes the answer with citations in 1 managed call. It is the live default (GENERATION_PATH retrieve-and-generate). It was not possible on the Managed KB (ADR-0011), one more reason the switch in July paid off.
Click 2: the Converse path: Retrieve, an optional Rerank in eu-central-1 (the only EU Region with Rerank), then Converse with our own citation-marker parser. It is built and off behind generationPath (D-100). Ticket 21 decides it with an A/B on the golden set; if it shows no gain, we delete it.
Click 3: the first dev deploy on 2026-11-18 called Sonnet 4.5 and got "This Model is marked by provider as Legacy" (D-45 amendment, D-86). We moved to Claude Haiku 4.5, Active, through an EU application inference profile. CDK creates that profile with the project tag, so model spend reaches the budget (D-56, D-107). The profile routes to 6 EU Regions.
Click 4: production still picks its model by measurement (ticket 14). Models are configuration: no model ID in code (AGENTS.md rule 2).
-->

---
clicks: 3
---

# Consideration 4: guardrails

<p class="chose">We chose 1 grounding check in the Answer policy, plus an input-output guardrail in the call.</p>

<div class="steps">
  <div v-click class="step"><em>Design 1 · D-08</em><b>Grounding checked twice: in the call and in the policy</b></div>
  <div class="arrow">→</div>
  <div v-click class="step"><em>Design 2 · D-49</em><b>1 grounding check, in the Answer policy</b></div>
  <div class="arrow">→</div>
  <div v-click class="step now"><em>Design 3 · D-99</em><b>+ input-output guardrail in the call</b></div>
</div>

<p class="verdict"><b>Result:</b> each guardrail has 1 job, and each answer pays for 1 grounding check.</p>

<!--
[min 20.5] The guardrail design changed 3 times, and each change came from something we observed.
Click 1, June, D-08: the first design attached the grounding guardrail inside the generation call and ran it again in the Answer policy. Live on 2026-06-23 we learned that the in-call agentic guardrail works only on CUSTOM mode (ADR-0008 update), so the Answer policy became the real check.
Click 2, D-49 (2026-11-18): the in-call copy decided nothing the policy did not decide again, and it cost a second guardrail charge per answer. We removed it. Grounding now runs once, in AnswerPolicy.finalise, with all 3 inputs: source, question and answer.
Click 3, D-99 (2026-11-18): a second guardrail with a different job rides inside RetrieveAndGenerate: it blocks prompt attacks and 5 harmful-content types on the question and masks 10 personal-data types in the answer. It holds no grounding filter, so grounding still runs once. D-108 later taught the audit trace to tell an input block from an answer-side mask.
The code is on slide 5. Open: the 0.7 threshold is uncalibrated until the golden set exists (ADR-0008).
-->

---
clicks: 4
---

# Consideration 5: cost

<p class="chose">We chose Haiku 4.5 on our own KB, with a daily cap, a monthly budget and an anomaly alert.</p>

<div class="opts tight">
  <div v-click class="opt win" :class="{ decided: $clicks >= 4 }"><b>Ours, Haiku 4.5</b><span>9,000 questions a month</span><em>$77</em></div>
  <div v-click class="opt lose" :class="{ decided: $clicks >= 4 }"><b>Managed KB</b><span>Rejected: no S3 Vectors</span><em>$59</em></div>
  <div v-click class="opt win" :class="{ decided: $clicks >= 4 }"><b>Spending limits</b><span>Daily cap, $50 budget, alert</span><em>3 limits</em></div>
</div>

<p v-click class="verdict"><b>Problem found:</b> the cost tag is not active in Billing, so both budgets show 0 spend.</p>

<!--
[min 21.5] Every number here is an estimate, from the Map's tab 6 cost table (.claude/reports/rag-system-map.html), priced on 2026-11-18; docs/system/alternatives-and-cost.md was not written yet when this deck was made.
Click 1: 9,000 questions a month is 100 users asking 3 a day. On Haiku 4.5 at list price, 1 USD in and 5 USD out per million tokens, with 6,000 input and 500 output tokens per question, generation is about 77 USD a month. The Bedrock EU price is still [VERIFY].
Click 2: the Managed KB line is about 59 USD a month: 4 USD per 1,000 agentic calls, 2 retrievals at 1 USD per 1,000, and 5 USD storage. So at Haiku 4.5 prices we pay more than a Managed KB would. We accept it, because the Managed KB cannot use S3 Vectors (owner rule, D-52).
Click 3: the 3 spending limits: the daily cap of 10 questions (429 until 00:00 UTC), a 50 USD monthly budget that trips the kill switch, and a 10 USD anomaly alert; a 20 USD daily budget only alerts (D-84).
Click 4, the lesson: the budgets filter on the project cost tag (ADR-0018, 2026-09-11). Model calls carry that tag only through the application profile (D-56). And the tag must be activated in Billing: live on 2026-11-18 it was not, so both budgets read ActualSpend 0.0 (ticket 63). Until it is active, the 50 USD stop cannot fire.
-->

---

# The sync starts from 2 scheduled rules, at 03:00 and 15:00 UTC, not from webhooks

```ts {all|1|3-6}
export const SYNC_SCHEDULE_HOURS_UTC = [3, 15] as const;

for (const hour of SYNC_SCHEDULE_HOURS_UTC) {
  new Rule(this, `SyncSchedule${String(hour).padStart(2, '0')}`, {
    schedule: Schedule.cron({ minute: '0', hour: String(hour) }),
    targets: [new SfnStateMachine(this.stateMachine /* + DLQ */)],
  });
}
```

<p class="small">infra/constructs/sync-workflow-construct.ts (excerpt)</p>

<!--
[min 22] SKIP IF BEHIND: say "two cron rules, 12 hours apart" and go to the decision.
SYNC_SCHEDULE_HOURS_UTC is one constant; the freshness alarm window is derived from it, not written down (D-40).
Each rule has a dead-letter queue, so a failed start alarms instead of vanishing (failure mode D1.1).
tests/fitness/sync-cadence.fitness.test.ts pins that exactly this schedule deploys.
Expected question: "Why 2 rules and not 1 cron expression?" One rule per hour keeps each schedule visible and alarmed on its own.
-->

---
clicks: 4
---

# Our own Knowledge Base means we run our own exporters, twice a day

<div class="opts tight">
  <div v-click class="opt win" :class="{ decided: $clicks >= 4 }"><b><img src="/icons/lambda.svg" /> Own exporters</b><span>1 engine, 2 adapters</span><em>Chosen</em></div>
  <div v-click class="opt lose" :class="{ decided: $clicks >= 4 }"><b>Webhooks</b><span>Needs a public route and GitLab Premium</span><em>Rejected</em></div>
  <div v-click class="opt lose" :class="{ decided: $clicks >= 4 }"><b>Native connectors</b><span>Managed KB only; none for GitLab</span><em>Rejected</em></div>
</div>

<p v-click class="verdict"><b>Result:</b> a batch sync twice a day. After 1 missed run the index is 24 hours old, inside the 48-hour warning.</p>

<!--
[min 23] This follows from consideration 1: with our own KB, we load it ourselves.
Click 1: GitLab and Confluence share 1 engine, ingestion/common/engine.py; each source is an adapter with 2 operations, list changes and fetch (D-50). Twice a day means 1 missed run still leaves a 24-hour gap, inside the 48-hour stale warning (D-39). The owner's bar is 1 update a day.
Click 2: webhooks add a public route into the system and a GitLab Premium dependency, to save hours nobody asked for.
Click 3: on our KB type the Confluence connector works only with OpenSearch Serverless, and since 2026-09-30 no new one can be created. A Managed KB has it, but then the vectors leave S3 Vectors; estimated 8 to 12 days. Bedrock has no GitLab connector at all (managed-services review, item 6).
Click 4: our engine also does what connectors do not document: fail closed on a listing error, keep an unreadable space, honour the deprecated label (D-74, D-101).
Expected question: "What about urgent removals?" The operator pause blocks every answer within 1 request (FR-17); freshness is not the safety tool.
-->

---

# The evidence: 835 passing tests, 111 catalogued failure modes and 10 of 14 live checks passed

<div class="stats">
  <div v-click class="stat"><strong>835</strong><span>tests passed</span></div>
  <div v-click class="stat"><strong>111</strong><span>failure modes catalogued</span></div>
  <div v-click class="stat"><strong>10/14</strong><span>live checks passed, 0 failed</span></div>
  <div v-click class="stat"><strong>10</strong><span>questions a day, the default cap</span></div>
</div>

<!--
[min 24] Click 1: pnpm run check, "Tests 835 passed | 1 todo" (verification check 10a).
Click 2: docs/system/failure-modes.md lists 111 failure rows (counted 2026-11-18), each with blast radius, detection and a probe; 2 adversarial reviews fed it (D-98, D-105).
Click 3: the live verification of deploy 8: 10 PASS, 0 FAIL, 4 NOT PROVEN; the deploy 9 addendum then passed 5 of 5.
Click 4: the default daily cap, proven live at HTTP 429 past 10 (live proof).
Not proven yet: a real GitLab or Confluence sync with a real token, a real Backstage host, secret-header mode, the budget breaker firing, alert email delivery, a GitLab CI run, tagged spend, and an owner-approved golden set. Say this list out loud.
-->

---

# Every answer shows its sources, the age of the index and a trace id

<div class="shot">
  <img src="/ui-answer.png" alt="The chat UI answering 'What is the on-call escalation process?' with 1 citation" />
  <span v-click class="pin" style="left: -7.5rem; top: 61%;">1 citation →</span>
  <span v-click class="pin" style="left: -8rem; top: 84%;">index age →</span>
  <span v-click class="pin" style="right: -6.5rem; top: 77%;">← traceId</span>
</div>

<!--
[min 25] This is the shared chat UI, the same components the Backstage widget renders (D-60, D-90).
Click 1: the citation names the Incident Response Runbook, the page the answer came from.
Click 2: "Index updated 3 hours ago": every answer carries the index age, and a stale or partial index shows a warning (D-78).
Click 3: the traceId; a user reports a bad answer with it, and the audit record has the same id (FR-4).
RECORDING SLOT: if you recorded the 45-second live run, play it here instead and say "a recording of the live system from <date>".
-->

---

# Next: secure the endpoint, run the first real sync and measure the first month of cost

<div class="road">
  <div v-click class="ritem"><span class="n">1</span><span>Secure the endpoint</span><span class="tag">built, off</span></div>
  <div v-click class="ritem"><span class="n">2</span><span>First sync of company GitLab and Confluence</span><span class="tag">needs tokens</span></div>
  <div v-click class="ritem"><span class="n">3</span><span>Activate the cost tag, then measure the first month</span><span class="tag">needs a person</span></div>
</div>

<!--
[min 26.5] What remains, part 1: the next weeks, all in the company deploy.
Click 1, secure the endpoint. Today the API runs in mode none: public, no authentication, an owner-accepted risk (ADR-0019, D-48). Anyone with the URL can read the approved corpus and use the daily cap. The secret-header mode is built (D-95, ADR-0020): the Backstage backend adds x-rag-proxy-secret, and the Lambda refuses any other request with 403 before the cost guard. The company deploy turns it on with apiProtection in deployment/production.json and rag.proxySecret in Backstage. Not yet proven in a deployed account. Per-user access, for example SigV4 from Backstage (the D-92 seam), would need a new design and an ADR.
Click 2, the first real sync. Dev ran on a seed corpus with a placeholder token; a real GitLab project and Confluence space have never synced (verification, "Not proven and why"). The GitLab CI pipeline has not run either (D-103).
Click 3, the cost tag. Live on 2026-11-18 the project tag was not active, so both budgets read 0 (ticket 63). Someone in the billing account activates it; then ticket 02 checks that model spend appears under it. The first month of real cost then checks the 77 USD estimate (D-18, still open).
-->

---

# Later: images, more sources, and a way for teams to add their own repos

<div class="road">
  <div v-click class="ritem"><span class="n">1</span><span>Images and architecture diagrams</span><span class="tag">spike first</span></div>
  <div v-click class="ritem"><span class="n">2</span><span>Lucid diagrams as a source</span><span class="tag">not researched</span></div>
  <div v-click class="ritem"><span class="n">3</span><span>Jira and other sources</span><span class="tag">needs per-user access</span></div>
  <div v-click class="ritem"><span class="n">4</span><span>Teams add their own repos with a catalog file</span><span class="tag">proposal</span></div>
  <div v-click class="ritem"><span class="n">5</span><span>Compare the Converse path with the current one</span><span class="tag">measure first</span></div>
</div>

<p class="small">Docs: docs/index.md · Which of these decisions would you challenge?</p>

<!--
[min 28] What remains, part 2: the future, in the owner's order.
Click 1, multimodal. Today the corpus is text only by decision: attachment capture was deleted (D-71). The owner said "images will be the next phase" (ticket 62). A research spike comes first: is image parsing and a multimodal embedding model available in eu-west-1; how good are the descriptions on 10 real diagrams; the cost; and the one-way door, because a new embedding model rebuilds the index (D-22). Today, a diagram written as Mermaid in Markdown is already searchable.
Click 2, Lucid. The owner wants Lucid diagrams as a source. We have not researched it yet: no ticket, no API study. It would be a new adapter on the shared engine (D-50), and it likely needs the image work first.
Click 3, Jira and other sources. Jira was removed on 2026-11-18 (D-47): reading it through a public, unauthenticated API would bypass the rule that we index only pages every employee may read (ADR-0010). It comes back only with per-user access. Any other source is an adapter plus its own construct (AGENTS.md, "Ingestion").
Click 4, team opt-in. Design 57 v3, a proposal: the config lists GitLab groups, and a repo joins when its catalog-info.yaml holds the annotation rag.internal/rag-index: "true". Discovery adds and never removes on its own. It waits for the owner (ticket 57).
Click 5, the Converse comparison (ticket 21, D-100): measure it on the golden set, then keep it or delete it.
Do not close yet: the next slide is the last one, and the open question comes after it.
-->

---

# Today the system answers questions; agentic RAG would let it plan and act

<div class="road ladder">
  <div v-click class="ritem"><img src="/icons/kb.svg" alt="" /><span><b>Today:</b> retrieve, answer, cite</span><span class="tag">live</span></div>
  <div v-click class="ritem"><img src="/icons/stepfunctions.svg" alt="" /><span><b>Next:</b> plan, search several sources, check itself</span><span class="tag">experiment</span></div>
  <div v-click class="ritem"><img src="/icons/lambda.svg" alt="" /><span><b>Then:</b> act, open a ticket or a merge request</span><span class="tag">human approves</span></div>
</div>

<!--
[min 29] 3 clicks. Click 1: today we run plain RAG, 1 retrieval, 1 answer with citations, 1 grounding check; it does not plan and it does not act.
Click 2: "agentic" means the model plans several steps and calls tools: in Bedrock Agents (now "Agents Classic", closed to new sign-ups) a knowledge base attaches to the agent as a source it decides when to query and action groups call Lambda functions, and the new home, Amazon Bedrock AgentCore, turns Lambda functions into tools (Gateway), keeps memory and traces every step (Observability); sources checked 2026-11-18: docs.aws.amazon.com/bedrock/latest/userguide/agents-kb-add.html and docs.aws.amazon.com/bedrock-agentcore/latest/devguide/what-is-bedrock-agentcore.html.
For us, that is a question that needs a GitLab page, a Confluence page and a ticket at once, a clarifying question back to the user, or a self-check loop that rewrites the query and retrieves again before it refuses.
Click 3: a "fix the doc" action opens a merge request with the corrected paragraph, and a human approves it before anything changes.
What stays true: only the approved corpus, EU only in eu-west-1, the daily cap and the 50 USD monthly stop, 1 grounding check (AnswerPolicy.finalise) on every answer, every step in the audit log, and a human approving any write.
The caveat: every extra step is another paid model call and another way to fail, so it starts as an experiment behind a switch, like the Converse path (ticket 21), and AgentCore in eu-west-1 is [VERIFY] before any ticket.
Close with the open question from the last slide, "Which of these decisions would you challenge?", then take questions; links: docs/index.md, docs/decision-log.md, presentation/qa-prep.md.
-->
