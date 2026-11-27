# Generative AI Lens review of the owner's changes (2026-11-19)

> **Classification: CONFIDENTIAL.** This page names files, controls and open security gaps.
> Share it only with the owner and the people who build or deploy this system.

## Scope and method

This review checks the owner's changes against the AWS Well-Architected Generative AI Lens.
The lens is the AWS list of best practices for workloads that call large language models.

What "the owner's changes" means here:

1. The branch diff `main...feat/scale-and-context` at HEAD `0e24aba` (41 commits, 117 files).
   The decision-log entries D-118 to D-125 give the intent.
2. Today's decisions that are not built yet:
   - Design 69 v5 (`.scratch/architecture-review-2026-11/design-69-sync-shape-c-v5.md`).
     It has no clock checks (D5), IAM identity policies only (D3), no deploy gate and no load test (D4).
   - Confluence as rendered HTML (v5 D12).
   - The guardrail change D-125: emails, phones and usernames unmasked; 3 filters at MEDIUM.
   - Follow-up sessions (D-120, D-122, `docs/research/bedrock-conversation-context-verdict-2026-11-19.md`).
   - The model Regions in `infra/model-residency.ts`.

How the review was done:

1. We loaded the `aws-well-architected-review` skill (topic `agent_skills`, AWS docs MCP).
2. We read the lens table of contents live:
   `https://docs.aws.amazon.com/wellarchitected/latest/generative-ai-lens/toc-contents.json`.
   It lists 6 pillars, 29 questions and 51 best practices (BPs).
3. We read 35 BP pages live. For the other 16 BPs we quote the BP title from the table of contents.
4. We read the code and docs named in each row. We made no AWS call and changed no code.
5. Each BP gets 1 status: **meets**, **partly**, **gap** or **not applicable**.
   A question takes the worst status of its applicable BPs.

The skill ranks findings by impact and likelihood, then sorts the fixes into 4 boxes
(Eisenhower method): Do first, Plan, Delegate, Defer.

Business criticality: standard. The system is an internal question tool with no SLA (D-26, D-45).
We judge the gaps against that level.

## Coverage

| Pillar | Questions | BPs | Meets | Partly | Gap | Not applicable |
|---|---|---|---|---|---|---|
| Operational excellence (GENOPS) | 5 | 10 | 3 | 5 | 1 | 1 |
| Security (GENSEC) | 6 | 10 | 1 | 6 | 1 | 2 |
| Reliability (GENREL) | 6 | 10 | 5 | 1 | 1 | 3 |
| Performance efficiency (GENPERF) | 4 | 8 | 1 | 4 | 3 | 0 |
| Cost optimization (GENCOST) | 5 | 9 | 3 | 3 | 0 | 3 |
| Sustainability (GENSUS) | 3 | 4 | 3 | 0 | 0 | 1 |
| **Total** | **29** | **51** | **16** | **19** | **6** | **10** |

By question (worst applicable BP): **9 meet, 9 partly, 6 gap, 5 not applicable.**
All 51 BPs in the live manifest have a status below.

## Top findings, ranked

Each finding names the lens BP, our evidence, and the smallest fix. "Conflict" means an owner
decision goes against the lens text. The owner decides; this page only states the conflict.

### 1. Answer quality is not measured, and 3 changes today alter answers (GENOPS01-BP01, GENPERF01-BP01) - High

- **Lens.** GENOPS01-BP01: "Implement periodic evaluations using stratified sampling and custom metrics."
  Risk if absent: High. GENPERF01-BP01: "Ground truth data ... should be developed and curated for
  generative AI workloads."
- **Evidence.**
  - `eval/golden_set.json` holds 9 cases: 2 factual, 3 exact-identifier, 2 multi-hop, 2 refusal.
  - It has 0 follow-up (2-turn) cases and 0 Confluence cases.
  - `eval/bars.json` labels every bar `PLACEHOLDER`.
  - The scheduled eval is opt-in (`evalSchedule` in `infra/retrieval-stack.ts`).
    `deployment/production.json` does not set it, so production runs no periodic evaluation.
  - D-125 (filters), D-120 (follow-ups) and v5 D12 (HTML parsing) each change what users get.
    No eval case measures any of the 3.
- **Status.** Gap.
- **Smallest fix.**
  1. Add 5 to 10 two-turn cases. Measure the refusal rate on turn 2.
  2. Add the 20 Confluence questions from the HTML research (§10) to the golden set.
  3. Set `evalSchedule` in `deployment/production.json` (for example weekly).

### 2. D-125 loosens the guardrail before its evidence was read (GENSEC02-BP01, GENSEC04-BP02) - High

- **Lens.** GENSEC02-BP01, implementation steps: "Configure content filter sensitivity based on
  categories and known prompt attacks" and "Specify sensitive information filters for PII".
  GENSEC04-BP02, step 2: "Test the guardrail against a curated list of prompts".
- **Evidence.**
  - `infra/constructs/query-api-construct.ts` `INPUT_CONTENT_FILTERS`: VIOLENCE, INSULTS and MISCONDUCT
    are MEDIUM. SEXUAL, HATE and `PROMPT_ATTACK_STRENGTH` stay HIGH.
  - `OUTPUT_PII_ENTITIES` keeps 6 types. EMAIL, PHONE, USERNAME (D-125) and NAME (D-118) are unmasked.
  - All content filters keep `outputStrength: 'NONE'`, so answers get no content filter (D-99).
  - D-125 "Evidence": "The 17 refusals in `/rag/audit-retrieval` are not yet read one by one."
    The decision log also says many were "our own tests".
  - No guardrail test set exists. The only check is 1 manual `apply-guardrail` call after the deploy.
- **Conflict.** The lens asks for PII filters and tested filter strengths. D-125 removes 3 PII types
  and lowers 3 filters without a test of either direction. The owner's reason is clear: staff ask for
  contact details, and ops words trip HIGH. That reason is not yet backed by the 17 records.
- **Risk.** The corpus can hold personal phone numbers or emails of people outside the company.
  These now reach any caller. In mode `none` any caller with the URL can ask (ADR-0019).
- **Status.** Partly. The grounding gate (0.7, `AnswerPolicy.finalise`) and the input filters still work.
- **Smallest fix.**
  1. Read the 17 refused audit records. Record how many were false blocks on ops words.
  2. Make a 20-prompt guardrail test: 10 ops phrases and 10 harmful prompts.
     Run `apply-guardrail` on HIGH and MEDIUM. Add the result to D-125.
  3. Search the corpus for phone and email patterns outside the company domain before the deploy.

### 3. The rewritten follow-up query is not visible (GENOPS03-BP02, GENSEC01-BP04) - High

- **Lens.** GENOPS03-BP02: "By examining the inputs and outputs at each step, you can refine your
  prompt templates". Risk if absent: High. GENSEC01-BP04: "turn on model invocation logging".
- **Evidence.**
  - `RetrieveAndGenerate` returns no rewritten query (verdict, check (b)).
  - The grounding check sees the follow-up as typed, not as Bedrock rewrote it (D-120 "Rule 5 holds").
  - Model invocation logging is off (live read in `docs/archive/aws-best-practices-2026-11-18.md`, row GENSEC03).
  - The audit record has `sessionHash` and `sessionRestarted`. It has no turn number.
- **Status.** Partly. Single-turn tracing is good: `trace` events, `citedUris`, `contextUsagePercent`.
- **Smallest fix.**
  1. Add a turn number to the audit record, so refusals on turn 2+ can be counted.
  2. Run 1 dev test with invocation logging on. Check whether the orchestration call appears (verdict [VERIFY]).
  3. If the follow-up refusal rate is poor, build the D-120 fallback (own rewrite step).

### 4. Confluence HTML (D12) changes parsing with no retrieval test that stays (GENPERF04-BP01) - Medium

- **Lens.** GENPERF04-BP01: "Begin with effective chunking and embedding strategies, as these have greater
  effects on performance and can only be addressed before data enters the data store."
- **Evidence.**
  - v5 slice 69g lists a 20-page dev check in "Done when". It also says the check "is a dev smoke check,
    not a deploy gate (D4)".
  - The research names 6 blockers that only a check can rule out (tables, `<pre>` line breaks, images).
  - The golden set has 0 Confluence cases, so later regressions stay invisible.
- **Status.** Gap.
- **Smallest fix.** Keep the 20 questions in `eval/golden_set.json` after the check (same as finding 1, step 2).
  Run 69g before the first Confluence import, so no re-embedding is needed.

### 5. Session data and prompts use only AWS-owned keys (GENSEC01-BP03, GENSEC01-BP04) - Medium

- **Lens.** GENSEC01-BP03 benefit: "Protect data in transit and at rest". GENSEC01-BP04: "consider implementing
  guardrails to mask or remove sensitive data elements (like personal data) in the prompts".
- **Evidence.**
  - `src/adapters/bedrock/s3-vectors-retrieval.ts` sends no `sessionConfiguration`. Bedrock uses its own key.
  - `docs/system/data-flow-inventory.md` calls query text "the most sensitive field".
    The audit log keeps it for 1 month, with no customer KMS key.
  - The input guardrail masks no PII in the question.
- **Honest note.** The lens has no BP that requires a customer managed key for sessions.
  The AWS `amazon-bedrock` skill does, for GDPR data (verdict, check (d)).
- **Status.** Partly.
- **Smallest fix.** The owner first decides if this is GDPR data. If yes: 1 `kms.Key` with rotation,
  `sessionConfiguration.kmsKeyArn`, and the same key on `/rag/audit-retrieval`. About 1 USD a month per key.

### 6. Unauthenticated access and a wide model grant (GENSEC01-BP01) - Medium

- **Lens.** GENSEC01-BP01: access to model endpoints "is granted to authorized identities only".
  Risk if absent: High.
- **Evidence.**
  - `apiProtection` defaults to `none` (ADR-0019). Anyone with the URL can drive paid model calls.
  - In mode `none` whoever holds a session id can read that conversation (D-122, accepted in D-124).
  - The query role allows `arn:aws:bedrock:*::foundation-model/*` (`query-api-construct.ts`).
    Ticket 68 fixes this and is `ready-for-agent`.
- **Conflict.** ADR-0019 and D-124 accept both risks. The lens rates this High.
- **Status.** Partly. Mode `secret-header` plus the D-122 sealed token meets the BP when it is on.
- **Smallest fix.** Deploy production in mode `secret-header`. Build ticket 68 item 1.

### 7. Output size and follow-up tokens are not bounded in production (GENCOST03-BP02, GENCOST03-BP01) - Medium

- **Lens.** GENCOST03-BP02: "consider specifying a response length hyperparameter to control and predict
  the upper-limit of the response length."
- **Evidence.**
  - Dev runs with `GENERATION_MAX_TOKENS: 800` (live read, 2026-11-18).
  - `deployment/production.json` sets no `generationMaxTokens`. The env contract default is `null`.
    So production sends no limit.
  - The cost guard counts questions, not tokens (`dynamo-cost-guard.ts`). A follow-up carries the history.
    Its token growth is `[VERIFY]` (D-120).
  - The D-122 session retry is a second paid call that the cap does not count.
  - The tag-scoped budgets are inert until the cost tag is active in Billing (`docs/system/architecture.md` §8 item 10).
- **Status.** Partly. The daily cap (10), the 50 USD kill-switch and the 20 USD daily alert exist.
- **Smallest fix.** Add `"generationMaxTokens": 800` to `deployment/production.json`.
  Confirm the cost tag is active before the first production deploy.

### 8. No load test of the query path; v5 D4 also drops the sync load test (GENPERF02-BP01) - Low

- **Lens.** GENPERF02-BP01: "Load tests should evaluate foundation model performance under average workload
  throughput, as well as extremes."
- **Evidence.**
  - No load test of `/query` is recorded (`docs/archive/aws-best-practices-2026-11-18.md`, row GENPERF01-02).
  - v5 D4: "No load test." R3 accepts that "A live AWS behaviour first shows in production".
- **Conflict.** v5 D4 goes against this BP. The impact is low today, because the daily cap is 10 questions.
- **Status.** Gap.
- **Smallest fix.** Before the cap is raised for all staff, run 1 dev test at the stage throttle (20 rps).

### Other findings, condensed

| # | BP | Finding | Status | Smallest fix |
|---|---|---|---|---|
| 9 | GENOPS02-BP01 | v5 D5 removes the in-Lambda time budget against its own research (§6.2). A wrong weight now ends in a Lambda timeout, an email and `ExportErrorsAlarm`. Alarms that fire on expected events train people to ignore them. | Meets (risk noted) | After the first import, count timeouts per run. If they repeat, fix the weights, not the alarm. |
| 10 | GENOPS01-BP02 | `/feedback` stores verdicts for 30 days. Ticket 71 (email to the alarm inbox) is `needs-triage`. Nothing watches the thumbs-down rate. | Partly | A metric filter and alarm on thumbs-down count. |
| 11 | GENREL05-BP02 | KB and vectors exist only in eu-west-1. | Gap (by decision, D-26, D-45) | None. Accepted for standard criticality. |
| 12 | GENSEC01-BP02 | Lambda calls Bedrock over public TLS endpoints. No VPC endpoint. | Gap | Defer. Serverless with IAM is acceptable at this criticality. |
| 13 | GENREL05-BP01 | `ALLOWED_MODEL_REGIONS` includes eu-west-2 (London) and eu-central-2 (Zurich). These are outside the EU. AGENTS.md rule 1 says "EU only". | Meets (wording conflict) | Make the AGENTS.md rule say "European Regions, owner-accepted", or remove the 2 Regions. |
| 14 | GENSEC01-BP03 | v5 D3 drops aliases and resource policies. The lens asks for identity-based least privilege only. D3 keeps prefix grants and the `LeadingKeys` condition. | Meets (no conflict) | None. The admin-invoke risk (R2) is outside the lens. |

## Eisenhower plan

| Box | Item | Goal (specific, measurable, dated) |
|---|---|---|
| Do first | Findings 1, 2 | Before the D-125 deploy: 17 refusals read, a 20-prompt guardrail test run, and 10 follow-up cases in the golden set. |
| Do first | Finding 4 | Before the first Confluence import: 69g built and 20 Confluence questions in the golden set. |
| Plan | Findings 3, 5, 7 | Before the first production deploy: turn number in the audit record, a GDPR decision on KMS, `generationMaxTokens` set, cost tag confirmed. |
| Delegate | Finding 6, row 10 | Ticket 68 item 1 built by an agent; feedback alarm added with ticket 71. |
| Defer | Finding 8, rows 11, 12 | Load test before the cap is raised; Region and network items stay accepted. |

## Full BP ledger

Lens base URL: `https://docs.aws.amazon.com/wellarchitected/latest/generative-ai-lens/`.
Each BP page is `<id in lower case>.html`, for example `genops01-bp01.html`.
"Title" in the quote column means we quote the BP title from the table of contents only.

### Operational excellence

| BP | Lens quote | Our evidence | Status | Smallest fix |
|---|---|---|---|---|
| GENOPS01-BP01 | "Implement periodic evaluations using stratified sampling and custom metrics" | 9 cases, placeholder bars, no prod schedule (finding 1) | Gap | Finding 1 |
| GENOPS01-BP02 | "Supplement model performance evaluation with direct feedback from users." | `FeedbackTable`, no alarm, ticket 71 open | Partly | Row 10 |
| GENOPS02-BP01 | "Implement comprehensive monitoring and logging across all layers" | 27 alarms in 6 constructs; v5 adds 9, removes 8 | Meets | Row 9 |
| GENOPS02-BP02 | "set up continuous monitoring and alerting for foundation models" | `BedrockThrottlesAlarm`, `RefusalRateAlarm`; no token-use metric per turn | Partly | A token metric once follow-ups are live |
| GENOPS02-BP03 | "rate limit and throttle managed inference" | Stage throttle 20 rps, reserved concurrency 20, daily cap 10 | Meets | None |
| GENOPS03-BP01 | "Implement and maintain a versioned prompt template management system" | Bedrock default template; custom template is context, versioned only in git (D-58) | Partly | None now; revisit if a custom template ships |
| GENOPS03-BP02 | "Implement comprehensive tracing for generative AI agents and RAG workflows" | Audit `trace`; follow-up rewrite invisible (finding 3) | Partly | Finding 3 |
| GENOPS04-BP01 | "version control infrastructure automated through CI/CD pipelines" | CDK, native KB and guardrail resources, CI with manual approval (D-65) | Meets | None |
| GENOPS04-BP02 | "establishes CI/CD pipelines for training, tuning, and deploying foundation models" | CI `eval-gate` scores a stored run, against placeholder bars | Partly | Calibrate bars after finding 1 |
| GENOPS05-BP01 | Title: "Learn when to customize models" | No customization; RAG only | Not applicable | None |

### Security

| BP | Lens quote | Our evidence | Status | Smallest fix |
|---|---|---|---|---|
| GENSEC01-BP01 | "granted to authorized identities only" | Mode `none` default; `foundation-model/*` in all Regions (finding 6) | Partly | Finding 6 |
| GENSEC01-BP02 | "Using private networks instead of the default public endpoints helps to protect data in transit" | No VPC endpoint | Gap | Defer (row 12) |
| GENSEC01-BP03 | "treat generative AI systems and their foundation models just as you would treat privileged users" | Exporter grants by prefix, `LeadingKeys` condition; v5 D3 neutral (row 14) | Meets | None |
| GENSEC01-BP04 | "turn on model invocation logging" | Off (live, 2026-11-18); app audit log on; no PII mask on input | Partly | Findings 3, 5 |
| GENSEC02-BP01 | "Specify sensitive information filters for PII" | D-125 (finding 2); grounding 0.7; output content filters NONE | Partly | Finding 2 |
| GENSEC03-BP01 | "track data access, as well as control plane API requests" | CloudTrail is account-level, ticket 66 `ready-for-human`; guardrail version fingerprint tracks config | Partly | Close ticket 66 |
| GENSEC04-BP01 | "Prompt catalog access can be protected with identity-based permissions." | Prompts in code and context, reviewed by CI diff | Partly | None now |
| GENSEC04-BP02 | "Test the guardrail against a curated list of prompts" | 4,000-character limit, `PROMPT_ATTACK` HIGH, rate limits; no test set; corpus text is not checked for injection | Partly | Finding 2, step 2 |
| GENSEC05-BP01 | Title: "least privilege access and permissions boundaries for agentic workflows" | No agent or tool calls in production | Not applicable | None |
| GENSEC06-BP01 | "Data poisoning is best handled at the data layer before training" | No training; approved-source allowlist (ADR-0010) | Not applicable | None |

### Reliability

| BP | Lens quote | Our evidence | Status | Smallest fix |
|---|---|---|---|---|
| GENREL01-BP01 | "creating alarms for quota utilization" | `BedrockThrottlesAlarm`; load far below quota at cap 10 | Meets | None |
| GENREL02-BP01 | Title: "redundant network connections among model endpoints" | Managed regional services only | Meets | None |
| GENREL03-BP01 | "Define a fallback action or default modality" | Refusal as 200, fail-soft lookup (D-98), session retry (D-122) | Meets | None |
| GENREL03-BP02 | Title: "timeout mechanisms on agentic workflows" | No agentic workflow; v5 keeps every `TimeoutSeconds` | Not applicable | None |
| GENREL04-BP01 | "a prompt catalog enables the ability to roll back" | Git only | Partly | None now |
| GENREL04-BP02 | "Model catalogs store and manage model versions." | Models are context; residency and `ACTIVE` checks at preflight | Meets | None |
| GENREL05-BP01 | "Consider using Amazon Bedrock's cross-Region inference" | `eu.` profile; residency check (row 13) | Meets | Row 13 |
| GENREL05-BP02 | "Replicate the data required for generative AI workloads" | eu-west-1 only | Gap (by decision) | None |
| GENREL05-BP03 | Title: "agent capabilities are available across all regions" | No agents | Not applicable | None |
| GENREL06-BP01 | Title: "fault-tolerance for high-performance distributed computation" | No training or HPC jobs | Not applicable | None |

### Performance efficiency

| BP | Lens quote | Our evidence | Status | Smallest fix |
|---|---|---|---|---|
| GENPERF01-BP01 | "Ground truth data ... should be developed and curated" | 9 cases; 0 follow-up, 0 Confluence | Gap | Finding 1 |
| GENPERF01-BP02 | "identifying performance metrics and evaluating model performance" | Latency, `contextUsagePercent`, refusal rate | Partly | Finding 1 |
| GENPERF02-BP01 | "Load test model endpoints to determine a baseline level of performance." | None; v5 D4 | Gap | Finding 8 |
| GENPERF02-BP02 | "Optimize inference hyperparameters for your use case" | Dev 0.2 and 800; production template unset | Partly | Finding 7 |
| GENPERF02-BP03 | Title: "Select and customize the appropriate model for your use case" | Haiku 4.5 by cost and status, not by eval | Partly | Compare 2 models once the golden set grows |
| GENPERF03-BP01 | Title: "Use managed solutions for model hosting, customization, and data access" | Bedrock KB, S3 Vectors, default parser (D12) | Meets | None |
| GENPERF04-BP01 | "Begin with effective chunking and embedding strategies" | D12 parser change, no lasting test (finding 4) | Gap | Finding 4 |
| GENPERF04-BP02 | Title: "Optimize vector sizes for your use case" | 1024 dimensions, not measured against 512 | Partly | Measure before the next index rebuild |

### Cost optimization

| BP | Lens quote | Our evidence | Status | Smallest fix |
|---|---|---|---|---|
| GENCOST01-BP01 | "use cost as a factor when selecting models" | Haiku 4.5 | Meets | None |
| GENCOST02-BP01 | Title: "Balance cost and performance when selecting inference paradigms" | On-demand inference | Meets | None |
| GENCOST02-BP02 | Title: "Optimize resource consumption to minimize hosting costs" | Serverless, `PAY_PER_REQUEST` | Meets | None |
| GENCOST03-BP01 | "Reducing prompt length lowers the amount of compute needed" | Top-k 12; follow-up history growth unmeasured | Partly | Finding 7 |
| GENCOST03-BP02 | "specifying a response length hyperparameter" | Unset in production template | Partly | Finding 7 |
| GENCOST03-BP03 | "Prompt caching is an optional feature available on supported models" | `RetrieveAndGenerate` exposes no cache point `[VERIFY]` | Not applicable | None |
| GENCOST03-BP04 | "Annotate specific sections of input prompts to selectively apply content filtering" | The in-call guardrail is managed by `RetrieveAndGenerate` | Not applicable | None |
| GENCOST04-BP01 | Title: "Reduce vector length on embedded tokens" | 1024 dimensions | Partly | Same as GENPERF04-BP02 |
| GENCOST05-BP01 | "Develop controls to limit agents from running for extended periods" | No agents; v5 bounds runs by K = 6 and machine timeouts | Not applicable | None |

### Sustainability

| BP | Lens quote | Our evidence | Status | Smallest fix |
|---|---|---|---|---|
| GENSUS01-BP01 | Title: "auto scaling and serverless architectures" | Lambda, Step Functions, on-demand Bedrock | Meets | None |
| GENSUS01-BP02 | Title: "efficient model customization services" | No customization | Not applicable | None |
| GENSUS02-BP01 | Title: "Optimize data processing and storage" | SHA write gate (v5 D13); change-only ingestion | Meets | None |
| GENSUS03-BP01 | Title: "Leverage smaller models" | Haiku 4.5 | Meets | None |

## Strengths

- One answer gate. Every answer passes `AnswerPolicy.finalise` with contextual grounding at 0.7 (D-49).
- The guardrail version fingerprint now covers the filters, so a strength change cuts a new version (D-125 bug fix).
- The D-122 sealed session token binds a conversation to 1 user in mode `secret-header`.
- The audit record never stores the raw session id, only a SHA-256.
- Model Regions are checked at deploy time by resolving each profile (`checkModelResidency`).
- v5 keeps safety on AWS-enforced limits: Task and machine timeouts, the lock, and the K cap.

## Sources

- Lens table of contents: https://docs.aws.amazon.com/wellarchitected/latest/generative-ai-lens/toc-contents.json
- BP pages read live on 2026-11-19, for example:
  - https://docs.aws.amazon.com/wellarchitected/latest/generative-ai-lens/genops01-bp01.html
  - https://docs.aws.amazon.com/wellarchitected/latest/generative-ai-lens/genops03-bp02.html
  - https://docs.aws.amazon.com/wellarchitected/latest/generative-ai-lens/gensec01-bp01.html
  - https://docs.aws.amazon.com/wellarchitected/latest/generative-ai-lens/gensec01-bp04.html
  - https://docs.aws.amazon.com/wellarchitected/latest/generative-ai-lens/gensec02-bp01.html
  - https://docs.aws.amazon.com/wellarchitected/latest/generative-ai-lens/gensec04-bp02.html
  - https://docs.aws.amazon.com/wellarchitected/latest/generative-ai-lens/genperf01-bp01.html
  - https://docs.aws.amazon.com/wellarchitected/latest/generative-ai-lens/genperf02-bp01.html
  - https://docs.aws.amazon.com/wellarchitected/latest/generative-ai-lens/genperf04-bp01.html
  - https://docs.aws.amazon.com/wellarchitected/latest/generative-ai-lens/gencost03-bp02.html
- Repo: `docs/decision-log.md` (D-118 to D-125), design 69 v5, the conversation-context verdict,
  `docs/archive/aws-best-practices-2026-11-18.md`, `infra/constructs/query-api-construct.ts`,
  `infra/model-residency.ts`, `eval/golden_set.json`, `eval/bars.json`, `deployment/production.json`.
