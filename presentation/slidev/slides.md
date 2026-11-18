---
theme: seriph
title: Ask the docs
info: |
  The rag-system: cited answers from approved GitLab and Confluence pages, on AWS Bedrock in eu-west-1.
  A 27-minute talk for principal, senior and platform engineers. Facts as of 2026-11-18.
colorSchema: auto
aspectRatio: 16/9
canvasWidth: 980
transition: slide-left
duration: 27min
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

# Ask the docs: cited answers from our own pages, or an honest "no"

Retrieval-augmented generation on Amazon Bedrock, S3 Vectors, eu-west-1

<div class="chips">
  <span class="chip">How a question travels</span>
  <span class="chip">How the corpus stays fresh</span>
  <span class="chip">What we traded away</span>
</div>

<!--
[min 1] Good morning. This is a retrieval-augmented generation service, RAG for short: the model answers only from passages we retrieve from our own GitLab and Confluence pages, it cites them, and it says "no" when they do not support an answer.
RAG is not training: the model learns nothing from our pages, and a deleted page stops being cited after the next sync.
You leave with 3 things: how a question travels, how the corpus stays fresh, and what we traded away to keep it cheap and in the EU.
Interrupt me on any trade-off; slides 14 to 18 exist for that.
Expected question: "Why not fine-tune?" Answer: fine-tuning cannot cite, cannot forget a withdrawn page, and costs a training run per change (qa-prep.md, question 6).
-->

---

# Six requirements decide every trade-off you will see

<div class="tiles">
  <div class="tile"><img class="ico" src="/icons/kb.svg" /> Cited answers</div>
  <div class="tile"><img class="ico" src="/icons/guardrails.svg" /> Refuse, never guess</div>
  <div class="tile"><span class="ico">EU</span> Data stays in the EU</div>
  <div class="tile"><img class="ico" src="/icons/budgets.svg" /> Hard spend ceiling</div>
  <div class="tile"><img class="ico" src="/icons/stepfunctions.svg" /> Fresh within a day</div>
  <div class="tile"><img class="ico" src="/icons/logs.svg" /> Pause and audit</div>
</div>

<!--
[min 2.5] These 6 come from docs/requirements.md, and each one has a test and, where it exists, a live proof row.
Cited answers is FR-1; refusing is FR-2, and a refusal is a normal HTTP 200 with refused set to true.
EU only is NFR-1: every stack in eu-west-1 and every model call on an "eu." inference profile; the deploy refuses anything else.
The spend ceiling is FR-16 and NFR-3: a daily question cap, default 10, and a 50 USD monthly budget that stops all answers.
Fresh within a day is FR-7 (sync at 03:00 and 15:00 UTC); pause and audit are FR-17 and NFR-16.
Expected question: "Who decided these?" The owner, recorded as ADRs and decision-log entries D-45 to D-112.
-->

---

# The requirements become 6 keys in 1 reviewed file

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
[min 4] This is deployment/production.json, the only file a deployer edits; GitLab CI reviews its diff before a production deploy.
Click 1: modelArn must be an "eu." inference profile; assertEuModelArn refuses global or US profiles at synth (AGENTS.md rule 1, D-45).
Click 2: dailyCap 10 is the default org-wide question cap; monthlyBudgetUsd 50 is the default monthly stop (D-84). The live dev deploy runs a cap of 40 (verification check 1).
Click 3: apiProtection is "none" by default, an owner-accepted risk (ADR-0019); "secret-header" is built (ADR-0020).
Click 4: the corpus is an allow-list: only the projects and spaces named here are read. The two budget and protection keys are shown with their defaults; the shipped file leaves them out.
Expected question: "Can a team add its own repo?" Today by a reviewed change to this list; slide 22 shows the proposal.
-->

---

# Settings flow through 1 contract, so no model ID lives in code

```jsonc {all|2-3|4|5}
// contracts/query-lambda-env.contract.json (excerpt)
{ "name": "MODEL_ARN",       "contextKey": "modelArn" },
{ "name": "DAILY_CAP",       "contextKey": "dailyCap" },
{ "name": "GENERATION_PATH", "default": "retrieve-and-generate" },
{ "name": "API_PROTECTION",  "default": "none" },
{ "name": "IO_GUARDRAIL_ID", "contextKey": null },
```

<p class="small">1 list, 2 readers: CDK writes it, the Lambda reads it.</p>

<!--
[min 5] SKIP IF BEHIND: say "every setting is configuration, read through one contract" and move on.
The CDK construct writes the Lambda environment by iterating this list, and src/compose.ts reads only through it (D-104).
A missing required variable fails at cold start and names itself, so a half-configured deploy never answers.
GENERATION_PATH is the switch for the Converse experiment on slide 16; production stays on retrieve-and-generate.
A fitness test, tests/fitness/env-contract.fitness.test.ts, pins that the synthesised key set equals this list.
Expected question: "Why not just environment variables?" They are environment variables; the contract stops the two sides drifting apart.
-->

---

# Two guardrails split the work: one screens the question, one checks the answer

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
[min 6.5] Two Bedrock guardrails, each with one job (D-49, D-99).
Click 1: the grounding guardrail has a single GROUNDING filter at threshold 0.7, BLOCK. The Answer policy calls it with all 3 inputs: the sources, the question and the answer. Below 0.7 the user gets a polite refusal.
Click 2: the input-output guardrail blocks prompt attacks and 5 kinds of harmful content in the question, and masks 10 types of personal data in the answer. It has no grounding filter, so grounding runs exactly once.
Both were READY in the live check: input-output version 1, grounding version 2, tier classic (verification, deploy 9 addendum, check 3).
Expected question: "Is 0.7 right?" Honest answer: it is provisional and uncalibrated (ADR-0008); calibration needs the owner-approved golden set.
-->

---
clicks: 2
---

# One system, two lanes, and they meet in 2 places

<ArchDiagram scene="overview" :step="$clicks" />

<!--
[min 8] Here is the whole system: 9 boxes, the official AWS icons, 2 CDK stacks in eu-west-1 (RagIngestionStack and RagRetrievalStack).
Click 1: the top lane answers a question in seconds; solid arrows mean request time.
Click 2: the bottom lane keeps the corpus fresh twice a day; dashed arrows mean scheduled work.
The two lanes meet only in DynamoDB (cap, pause, leases, watermarks) and in the Bedrock Knowledge Base.
There is no container anywhere: Lambda, Step Functions and managed services only (architecture.md section 5).
Expected question: "Where is the full picture?" docs/diagrams/aws-architecture-2026-11-18.png, linked on the last slide.
-->

---
clicks: 3
---

# Two cheap gates run before anything costs money

<ArchDiagram scene="ask1" :step="$clicks" />

<!--
[min 9.5] An employee asks in Backstage; the backend plugin checks sign-in and sends only a SHA-256 hash of the user (D-93).
Click 1, step 1: POST /query with an idempotency key. Bad JSON, empty text, over 4000 characters or no key gets a 400 before any paid work (FR-22).
Click 2, step 2: one Lambda, one lane for every question (D-53).
Click 3, step 3: the freshness gate checks the operator pause, then the cost guard does the kill-switch check and the counter increment in one DynamoDB transaction, so two questions at the cap cannot both pass.
Expected question: "What if DynamoDB is down?" It fails closed: no answer and no paid work (NFR-7).
-->

---
clicks: 2
---

# Bedrock retrieves and drafts the answer in 1 call

<ArchDiagram scene="ask2" :step="$clicks" />

<!--
[min 11] Only now does the request cost money.
Click 1, step 4: RetrieveAndGenerate, one Bedrock call, with the input-output guardrail inside it; a prompt attack is refused here in about 1 second (latencyMs 990 in the deploy 9 addendum).
Click 2, step 5: vector search over S3 Vectors returns the top 12 chunks, and a "deprecated" metadata filter drops withdrawn pages. Claude Haiku 4.5 then writes a draft with citations.
Retrieval is semantic only: no keyword arm and no reranker, because eu-west-1 has no Bedrock reranker (ADR-0017).
Expected question: "Why Haiku?" It is the Active model this account can call; Sonnet 4.5 went Legacy and is refused (live proof, deploy lessons).
-->

---
clicks: 3
---

# One gate decides: grounded answer or honest refusal

<ArchDiagram scene="ask3" :step="$clicks" />

<!--
[min 12.5] This is the single answer gate, AnswerPolicy.finalise (AGENTS.md rule 5, D-49).
Click 1, step 6: it drops broken citations, refuses an empty answer, then calls ApplyGuardrail with source, question and answer; below 0.7 the user sees "I couldn't find a grounded answer in the docs."
Click 2, step 7: one audit record per request with outcome, status, errorKind, retrievalTrace and citedUris; if that write fails, the user gets an error, not the answer (NFR-5).
Click 3, step 8: the answer returns with citations, the index age and a traceId. Live: the grounded question returned 1 citation, the France question was refused (verification 2.2 and 2.3).
Expected question: "Does this stop hallucination?" It reduces it; nothing guarantees it, and the answerability judge fails open (architecture.md section 1).
-->

---
clicks: 3
---

# The sync copies only what changed

<ArchDiagram scene="fresh1" :step="$clicks" />

<!--
[min 14] Two EventBridge rules start the Step Functions sync at 03:00 and 15:00 UTC.
Click 1, step 1: the workflow leases each source, so only one sync writes a source at a time (FR-15), then invokes that source's exporter.
Click 2, step 2: GitLab compares HEAD SHAs and fetches only changed Markdown; Confluence compares page versions (D-77).
Click 3, step 3: writes are SHA-gated, so unchanged bytes are never re-embedded; a deleted page is tombstoned. A listing error aborts before any tombstone, so an API hiccup cannot wipe the corpus.
Expected question: "What if GitLab is down?" That branch fails and alarms, Confluence still syncs (D-98), and GitLab answers carry a stale warning after 48 hours.
-->

---
clicks: 3
---

# Only a clean sync run moves the watermark

<ArchDiagram scene="fresh2" :step="$clicks" />

<!--
[min 15] Click 1, step 4: the Knowledge Base ingestion job chunks at 512 tokens with 20% overlap and embeds with Titan Text Embeddings V2, 1024 dimensions. Both are one-way doors: changing them rebuilds the index.
Click 2, step 5: vectors land in the S3 Vectors index; live, the seed corpus indexed 11 of 11 documents (live proof).
Click 3, step 6: only a complete, error-free run commits the watermark, then releases the lease; live, a second owner got LeaseLost.
Every answer shows the index age and warns after 48 hours, so a stale index is visible, not hidden (D-75).
Expected question: "How does withdrawn content disappear?" Tombstone on delete, a deprecated flag on a Confluence label, and an operator pause for urgent cases (D-101).
-->

---
clicks: 3
---

# Three automatic stops keep it safe and cheap

<ArchDiagram scene="operate" :step="$clicks" />

<!--
[min 16.5] Click 1: 26 CloudWatch alarms publish to one SNS topic, OpsAlerts (verification check 7a); the runbook gives each one a first action.
Click 2: the daily cap, default 10 questions for the whole organisation, then HTTP 429 cost/over-cap until 00:00 UTC; live, it blocked past 10 (live proof).
Click 3: a 50 USD monthly budget, scoped to the project cost tag, trips a kill switch in DynamoDB. A 20 USD daily budget and a 10 USD anomaly monitor only alert (D-84).
Cost per question is not measured yet: tagged spend is not proven (verification check 11). Say that plainly.
Expected question: "Can one person use up the cap?" Yes, in mode none; secret-header mode is the control (D-95), see slide 17.
-->

---

# The corpus refreshes on 2 cron rules, not on webhooks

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
[min 17] SKIP IF BEHIND: say "two cron rules, 12 hours apart" and go to the trade-off.
SYNC_SCHEDULE_HOURS_UTC is one constant; the freshness alarm window is derived from it, not written down (D-40).
Each rule has a dead-letter queue, so a failed start alarms instead of vanishing (failure mode D1.1).
tests/fitness/sync-cadence.fitness.test.ts pins that exactly this schedule deploys.
Expected question: "Why 2 rules and not 1 cron expression?" One rule per hour keeps each schedule visible and alarmed on its own.
-->

---
clicks: 4
---

# We sync twice a day because webhooks buy minutes we do not need

<div class="opts">
  <div v-click class="opt win" :class="{ decided: $clicks >= 4 }"><b>Batch, 2 a day</b><span>Chosen: one missed run stays fresh</span><em>2/day</em></div>
  <div v-click class="opt lose" :class="{ decided: $clicks >= 4 }"><b>Batch, 1 a day</b><span>Meets the bar, no slack</span><em>1/day</em></div>
  <div v-click class="opt lose" :class="{ decided: $clicks >= 4 }"><b>Webhooks</b><span>Public route, GitLab Premium</span><em>+1 route</em></div>
</div>

<!--
[min 18] The owner's bar is one batch update a day (plan decision OD8, requirements "Not required").
Click 1: twice a day means one missed run still leaves a 24-hour gap, inside the 48-hour stale warning (D-39).
Click 2: once a day meets the bar, but a single failed night would make answers stale.
Click 3: webhooks add a public route into the system and a GitLab Premium dependency, to save hours nobody asked for.
Click 4: the decision. Expected question: "What about urgent removals?" The operator pause blocks every answer within one request (FR-17); freshness is not the safety tool.
-->

---
clicks: 4
---

# We chose S3 Vectors: the store stays ours, in the EU, at low cost

<div class="opts">
  <div v-click class="opt win" :class="{ decided: $clicks >= 4 }"><b><img src="/icons/s3vectors.svg" /> KB on S3 Vectors</b><span>Chosen: ours, EU, cheap at rest</span><em>1 KB cap</em></div>
  <div v-click class="opt lose" :class="{ decided: $clicks >= 4 }"><b><img src="/icons/kb.svg" /> Managed KB</b><span>Hybrid and reranker; Bedrock owns store</span><em>store lost</em></div>
  <div v-click class="opt lose" :class="{ decided: $clicks >= 4 }"><b>OpenSearch</b><span>Hybrid search, standing cost</span><em>always on</em></div>
</div>

<!--
[min 19.5] Click 1: the chosen engine, a classic Knowledge Base on S3 Vectors in eu-west-1; live, KB type VECTOR with storage S3_VECTORS, index mode ENHANCED (managed-services review). The number is the price: 1 KB and 35 keys of metadata per vector, and an over-cap vector fails the whole ingestion job (D-25, D-44).
Click 2: a Managed KB has native connectors, hybrid search and a reranker, but Bedrock runs its store, so our S3 Vectors bucket is gone (D-52).
Click 3: OpenSearch gives hybrid search but was excluded on standing cost (architecture.md section 6, decision 1).
Click 4: the owner reconfirmed S3 Vectors for cost on 2026-11-18. The accepted risk: semantic-only retrieval.
Expected question: "Did you measure quality?" Not yet: the gate was a 30-question spot check, not a measured bake-off (ADR-0017).
-->

---
clicks: 3
---

# We generate with RetrieveAndGenerate and keep Converse as a measured experiment

<div class="opts">
  <div v-click class="opt win" :class="{ decided: $clicks >= 3 }"><b>RetrieveAndGenerate</b><span>Chosen: managed, citations built in</span><em>1 call</em></div>
  <div v-click class="opt lose" :class="{ decided: $clicks >= 3 }"><b>Retrieve + Rerank + Converse</b><span>Own citation parser; rerank in Frankfurt</span><em>3 calls</em></div>
</div>

<!--
[min 20.5] Click 1: RetrieveAndGenerate is one managed call that searches and writes the answer with citations; it is the live default (GENERATION_PATH retrieve-and-generate, verification check 1).
Click 2: the Converse path is Retrieve, an optional Rerank, then Converse. Rerank exists in the EU only in eu-central-1, and the path needs our own citation-marker parser (D-100, D-111).
Click 3: it stays off behind generationPath until ticket 21's A/B on the golden set shows a gain; if it shows none, we delete it (managed-services review, item 5).
Expected question: "Isn't a reranker obviously better?" Maybe; that is exactly what the A/B must show, and it costs a cross-region call per question.
-->

---
clicks: 4
---

# The API is public behind Backstage today, and a secret header is the next lock

<div class="opts">
  <div v-click class="opt win" :class="{ decided: $clicks >= 4 }"><b>Public, mode none</b><span>Chosen for the pilot: accepted risk</span><em>0 auth</em></div>
  <div v-click class="opt lose" :class="{ decided: $clicks >= 4 }"><b>secret-header</b><span>Built; not yet deployed</span><em>1 header</em></div>
  <div v-click class="opt lose" :class="{ decided: $clicks >= 4 }"><b>Per-user auth</b><span>Waits for the target account's pattern</span><em>SigV4?</em></div>
</div>

<!--
[min 21.5] Click 1: today the API is public and unauthenticated (ADR-0019, D-48). Anyone with the URL can read the approved corpus and use the daily cap; that is the owner-accepted risk, and the reason only employee-readable pages are indexed.
Click 2: secret-header mode is built: the Backstage backend adds x-rag-proxy-secret, and the Lambda refuses anything else with 403 before the cost guard (ADR-0020, D-95). Not yet proven in a deployed account.
Click 3: per-user auth, for example IAM SigV4 from Backstage, is named in the plugin's seam but not built (D-92).
Click 4: the IP allowlist was removed (D-48). Expected question: "Why no document-level ACL?" The corpus rule: index only pages every employee may read (ADR-0010).
-->

---
clicks: 4
---

# We kept Python exporters because no native connector can feed S3 Vectors

<div class="opts">
  <div v-click class="opt win" :class="{ decided: $clicks >= 4 }"><b><img src="/icons/lambda.svg" /> Python exporters</b><span>Chosen: 1 engine, 2 small adapters</span><em>2</em></div>
  <div v-click class="opt lose" :class="{ decided: $clicks >= 4 }"><b>Confluence connector</b><span>Needs a Managed KB: no S3 Vectors</span><em>8-12 d</em></div>
  <div v-click class="opt lose" :class="{ decided: $clicks >= 4 }"><b>GitLab connector</b><span>Does not exist in Bedrock</span><em>0</em></div>
</div>

<!--
[min 22.5] Click 1: GitLab and Confluence share one engine, ingestion/common/engine.py; each source is an adapter with 2 operations, list changes and fetch (D-50).
Click 2: on our customer-managed KB the Confluence connector works only with OpenSearch Serverless, and since 2026-09-30 no new one can be created; a Managed KB has it, but then the vectors leave S3 Vectors. Estimated 8 to 12 days (managed-services review, item 6).
Click 3: Bedrock has no GitLab connector at all.
Click 4: our engine also does what connectors do not document: fail closed on a listing error, keep an unreadable space, honour the deprecated label (D-74, D-101).
Expected question: "Isn't that a lot of code to own?" It is stdlib Python with no bundling; the alternative breaks the owner's first rule.
-->

---

# The evidence: green tests, a failure catalogue, and a live deploy

<div class="stats">
  <div v-click class="stat"><strong>835</strong><span>tests passed</span></div>
  <div v-click class="stat"><strong>111</strong><span>failure modes catalogued</span></div>
  <div v-click class="stat"><strong>10/14</strong><span>live checks PASS, 0 FAIL</span></div>
  <div v-click class="stat"><strong>10</strong><span>questions a day, hard cap</span></div>
</div>

<!--
[min 23.5] Click 1: pnpm run check, "Tests 835 passed | 1 todo" (verification check 10a).
Click 2: docs/system/failure-modes.md lists 111 failure rows (counted 2026-11-18), each with blast radius, detection and a probe; 2 adversarial reviews fed it (D-98, D-105).
Click 3: the live verification of deploy 8: 10 PASS, 0 FAIL, 4 NOT PROVEN; the deploy 9 addendum then passed 5 of 5.
Click 4: the default daily cap, proven live at HTTP 429 past 10 (live proof).
Not proven yet: a real GitLab or Confluence sync with a real token, a real Backstage host, secret-header mode, the budget breaker firing, alert email delivery, a GitLab CI run, tagged spend, and an owner-approved golden set. Say this list out loud.
-->

---

# Every answer shows its sources, its age and a trace id

<div class="shot">
  <img src="/ui-answer.png" alt="The chat UI answering 'What is the on-call escalation process?' with 1 citation" />
  <span v-click class="pin" style="left: -7.5rem; top: 61%;">1 citation →</span>
  <span v-click class="pin" style="left: -8rem; top: 84%;">index age →</span>
  <span v-click class="pin" style="right: -6.5rem; top: 77%;">← traceId</span>
</div>

<!--
[min 24.5] This is the shared chat UI, the same components the Backstage widget renders (D-60, D-90).
Click 1: the citation names the Incident Response Runbook, the page the answer came from.
Click 2: "Index updated 3 hours ago": every answer carries the index age, and a stale or partial index shows a warning (D-78).
Click 3: the traceId; a user reports a bad answer with it, and the audit record has the same id (FR-4).
RECORDING SLOT: if you recorded the 45-second live run, play it here instead and say "a recording of the live system from <date>".
-->

---

# Four known limits, each with its next step

<div class="rows">
  <div v-click class="row"><div class="from">Public URL</div><div class="arrow">→</div><div class="to">secret-header mode</div></div>
  <div v-click class="row"><div class="from">No reranker in eu-west-1</div><div class="arrow">→</div><div class="to">Converse A/B</div></div>
  <div v-click class="row"><div class="from">Kill switch is our Lambda</div><div class="arrow">→</div><div class="to">Budgets action</div></div>
  <div v-click class="row"><div class="from">Text only</div><div class="arrow">→</div><div class="to">Images, by decision</div></div>
</div>

<!--
[min 26] Name the weakest part first: the URL is public in mode none; secret-header is built and waits for the target account (ADR-0020).
Click 2: semantic-only retrieval with no reranker in the region; the Converse A/B (ticket 21) measures whether a Frankfurt reranker helps.
Click 3: the money stop is a circuit-breaker Lambda; a Budgets action with an IAM deny is the more managed option, at the price of a 502 instead of a clean 429 (managed-services review, item 3).
Click 4: attachments and images were deleted (D-71); adding them starts with a new decision. Also: the 0.7 threshold is uncalibrated until the golden set exists.
How it was built: numbered tickets, a decision log of 112 entries, architecture rules as fitness tests, and coding agents with a human owner reviewing every merge.
-->

---

# Next: a team opts in with 1 line in its catalog file

```yaml {all|6}
# catalog-info.yaml, repository root, default branch
apiVersion: backstage.io/v1alpha1
kind: Component
metadata:
  annotations:
    rag.internal/rag-index: "true"   # the string, not a boolean
```

<p><span class="tag">Proposal, not built</span> &nbsp; <span class="small">Docs: docs/index.md · Which trade-off would you challenge?</span></p>

<!--
[min 27] Today a team gets its docs in by a reviewed change to gitlabProjects or confluenceSpaces in deployment/production.json, and only employee-readable pages qualify (ADR-0010). Changes appear after the next sync at 03:00 or 15:00 UTC.
The next phase is design 57 v3, a draft for owner review: the config lists GitLab groups by id, and a project joins when this annotation holds the string "true".
Its rule: discovery adds, never removes on its own; a project leaves only on a readable "not true", an archived flag, or a human exclusion list. It is blocked on the GitLab plan question (Q1).
Links: docs/index.md, docs/decision-log.md, docs/system/failure-modes.md, docs/diagrams/aws-architecture-2026-11-18.png, presentation/qa-prep.md.
Close with the open question: "Which trade-off would you challenge?" Then take questions.
-->
