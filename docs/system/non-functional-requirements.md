# Non-functional requirements

This page lists how well the RAG system must behave: quality, speed, freshness, scale, cost, reliability, security and operations.
The owner and the deployer read it to see each target, whether the system meets it, and where no target exists.
The other requirement list is [functional requirements](functional-requirements.md); both pages use the same ID scheme and status words.

Each requirement has a stable ID, 1 sentence that says what the system must do, its status, and up to 3 short lines:
**Target** (a number from this repo, or "none stated"), **How** the system meets it, and **Evidence** (a test path, a D- number or an ADR).
No number is guessed or borrowed from industry practice. Where the repo gives no target, the entry says so.

| Status | Meaning |
|---|---|
| `Implemented` | Code or IaC enforces the rule, and tests or live evidence exercise it. |
| `Partial` | Code enforces part of the rule, or uses a value the project marks as provisional. |
| `Planned` | The intent is written down, but no code enforces it. |
| `Unverified` | A number is stated, but nothing in the repo measures or enforces it. |
| `Not built (owner decision)` | Left out on purpose. The entry names the decision; a change needs a new decision. |
| `Retired` | No longer applies. The entry names the decision that retired it. |

A status has no qualifier. A limit or a missing proof goes in the target or evidence line. The evidence line links the
dated live record ([live 11-26](../archive/live-proof-2026-11-26.md)) where one exists. The live proof of 2026-11-18 was deleted
on 2026-12-02.

Owner pages, so this page does not repeat them. Sync design: [architecture](architecture.md) and [diagrams](diagrams.md).
Source lock: [domain model](../04_domain_model.md). Why the cost cap exists: [alternatives and cost](alternatives-and-cost.md).
Values to set: `DEPLOYER.md`. Alarm names and first actions: [RUNBOOK](../RUNBOOK.md). API protection modes: [architecture](architecture.md).

---

## 1. Retrieval and answer quality (`NFR-QUAL`)

- **NFR-QUAL-01** (`Partial`) The system must meet a pass mark for each Evaluation category, or the Evaluation reports a failure.
    - Target: `factual` 0.8, `exact-identifier` 0.9, `multi-hop` 0.6, `refusal` 1.0.
    - How: `eval/pass_marks.json`. The file calls these placeholders until the Owner calibrates them on a real Evaluation set (D-226).
    - Evidence: `eval/tests/test_scoring.py`, `tests/evaluation-schedule.test.ts`.
- **NFR-QUAL-02** (`Planned`) The end-to-end pass rate against a deployed `/query` must meet an overall floor.
    - Target: none. No overall floor exists.
    - How: the live runner checks each category against `eval/pass_marks.json` and exits 2 on an inconclusive run.
    - Evidence: `eval/live-runner.mjs` (`runLiveEval`, exit codes 0, 1, 2), `eval/run_live_eval.mjs`.
- **NFR-QUAL-03** (`Partial`) Contextual grounding must block answers below a grounding threshold.
    - Target: 0.6 in dev and production (D-292, D-293); the code default is 0.7 (`GROUNDING` filter, action `BLOCK`).
    - How: `infra/constructs/query-guardrails.ts`.
    - Evidence: ADR-0008 marks 0.7 as uncalibrated: a refusal can vary on borderline questions.
- **NFR-QUAL-04** (`Implemented`) Refusal of out-of-corpus questions must be deterministic across repeated runs.
    - Target: `eval:live` 9 of 9; refusal category 2 of 2 across runs; the revenue question refuses 3 of 3.
    - How: the Non-answer check (ADR-0008 amendment).
    - Evidence: [RAG quality roadmap](../14_rag_quality_roadmap.md) R1.
- **NFR-QUAL-05** (`Partial`) An operator must be able to tune the retrieval breadth (top-k) without a code change.
    - Target: default 12; roadmap target 20 to 40.
    - How: context `numberOfResults`, parsed in `contracts/query-settings.ts`; `DEFAULT_NUMBER_OF_RESULTS = 12` in `src/implementations/s3vectors/hybrid-retrieval.ts`.
    - Evidence: the move to 20 to 40 is roadmap R3 and is not built.
- **NFR-QUAL-06** (`Partial`) The system must measure context precision, context recall, faithfulness and answer relevancy.
    - Target: none stated (metrics named, no numbers).
    - How: `eval/builtin_judges.py` (AgentCore built-in Eval judges) scores faithfulness, correctness and relevance, uncalibrated.
    - Evidence: no scorer measures context precision or recall ([roadmap](../14_rag_quality_roadmap.md) R5).
- **NFR-QUAL-07** (`Planned`) The system must measure abstention: refusal precision and recall on out-of-corpus questions.
    - Target: none stated.
    - How: not built.
    - Evidence: [roadmap](../14_rag_quality_roadmap.md) R5.
- **NFR-QUAL-08** (`Not built (owner decision)`) A retrieval-score floor that decides whether a Question can be answered.
    - Target: none, by decision. The scores overlap: in-corpus top-1 is 0.588 to 0.882, out-of-corpus is 0.516 to 0.631, and "Q3 revenue" scored 0.631, above an in-corpus question at 0.588. The Non-answer check replaced the gate.
    - How: not built.
    - Evidence: ADR-0008 amendment, [roadmap](../14_rag_quality_roadmap.md) R1.
- **NFR-QUAL-09** (`Planned`) The Evaluation must measure answer quality on an Evaluation set from the real Corpus. A low score blocks no release (D-213).
    - Target: no numeric pass mark. The NFR-QUAL-01 marks are placeholders.
    - How: the Deployer drafts the real-corpus set (`DEPLOYER.md` section 5, check 8).
    - Evidence: [D-213](../decision-log.md#d-213), [D-214](../decision-log.md#d-214), [D-226](../decision-log.md#d-226).

**Known quality limits, accepted by ADR.** eu-west-1 has no Bedrock reranker, and this engine has no managed multi-hop.
ADR-0015 (archived) and ADR-0017 accept both risks. The answer path can rerank in eu-central-1 when `rerankerModelArn` is set; no reranker is set by default.
Hybrid search (BM25 plus vector) on the S3 Vectors index is the default (ADR-0017 amendment).

---

## 2. Latency (`NFR-LAT`)

- **NFR-LAT-01** (`Implemented`) A `/query` request must finish within the serving timeout. Past it, the caller gets a timeout status.
    - Target: query Lambda timeout 25 s, below the API Gateway integration timeout. The application then returns its own typed error with a `traceId` and an audit record; a gateway 504 has neither.
    - How: `const queryTimeout = Duration.seconds(25)` in `infra/constructs/query-api-construct.ts`.
    - Evidence: `src/modules/serving/handler.test.ts`.
- **NFR-LAT-02** (`Implemented`) A p95 query latency near the timeout must alarm before Users see 504 errors.
    - Target: alarm at 80 % of the query timeout (20,000 ms), p95 over 5 minutes.
    - How: the threshold is `queryTimeout.toMilliseconds() * DURATION_ALARM_SHARE_OF_TIMEOUT` (`query-api-construct.ts`), so it follows a timeout change.
    - Evidence: `tests/architecture/observability.architecture.test.ts`.
- **NFR-LAT-05** (`Unverified`) The system must meet a user-facing end-to-end latency budget for `/query`.
    - Target: none stated. Every response carries a measured `latencyMs`, but no budget or SLO exists.
    - How: `src/modules/serving/handler.ts` measures it.
    - Evidence: `scripts/quick-check.mjs` checks that the field is present, not a bound.
- **NFR-LAT-06** (`Planned`) Added retrieval stages must not silently multiply latency and cost.
    - Target: none stated. The roadmap warns that decomposition, wide retrieval and an extra model check can be 3 to 5 calls.
    - How: not built.
    - Evidence: [roadmap](../14_rag_quality_roadmap.md) R9.

---

## 3. Freshness and ingestion timeliness (`NFR-FRESH`)

- **NFR-FRESH-01** (`Implemented`) Source content must sync at least twice a day, so 1 missed run cannot push the index past the 48-hour stale warning (`indexWarnAfterHours`).
    - Target: 1 EventBridge Scheduler schedule per source starts ImportSource twice a day ([times](architecture.md#the-ingestion-path-end-to-end)). The freshness alarm pages after 22 h without a new Last complete sync.
    - How: ImportSource and IndexSource are the only sync owners; the importers have no schedule of their own (`infra/constructs/sync-timing.ts`, `import-source-construct.ts`).
    - Evidence: `tests/architecture/sync-cadence.architecture.test.ts`.
- **NFR-FRESH-02** (`Implemented`) 2 runs must not write the same source at the same time.
    - Target: 1 [source lock](../04_domain_model.md) per source (`lock#<source>`). ImportSource times out at 12 h and IndexSource at 24 h. The lock expiry is fixed and never renewed: 45,000 s from the import start, 86,400 s from the IndexSource start. IndexSource polls every 60 s.
    - How: a running owner always causes a skip, and nothing stops an execution or a job. An unsafe import marks the lock draining and waits 960 s before it releases. An unsafe import is a child call that may still write, a removed project or space that cleanup had to skip (`CleanupDeferred`), a failed Map Run or a cleanup error. Any other failure releases at once. Redrive is denied on both machines. A failed GitLab import does not stop the Confluence sync. Design and recovery rules: [architecture](architecture.md), ADR-0022, D-265.
    - Evidence: `ingestion/tests/source-lock.test.ts`, `ingestion/tests/scheduled-ownership.test.ts`, `ingestion/tests/source-isolation.test.ts`, `tests/architecture/sync-machines.architecture.test.ts`. The dev mock acceptance of D-265 passed on 2026-12-02 and 2026-12-03 ([where it runs](system-map.md#where-it-runs)). Accepted risk (owner, D-265): Bedrock can show an earlier job after a takeover, and it can overlap later import writes.
- **NFR-FRESH-04** (`Implemented`) A Last complete sync must come only from a run that read its source completely.
    - Target: the index request carries `importComplete`. When it is false, `FinaliseResult` releases the lock and keeps the old Last complete sync. The freshness alarm fires when the source gets too old. A document held back after 3 failed reads does not make the import incomplete: that run records a Last complete sync, marked partial, and the held-back alarm fires (RD-5, D-276).
    - How: `infra/constructs/index-source-construct.ts` (`FinaliseResult`).
    - Evidence: `tests/architecture/source-record.architecture.test.ts`.
- **NFR-FRESH-05** (`Implemented`) A stale or partial index must still answer and say so. Only the Content pause blocks answers.
    - Target: `index: { updatedAt, stale, partial }` on every answer and refusal. `stale` is true when the oldest Last complete sync is `null` or older than `indexWarnAfterHours` (default 48).
    - How: `contracts/query-response.contract.json` (`indexFields`); the UI shows the index age (`answer-view.ts`).
    - Evidence: `tests/architecture/sync-cadence.architecture.test.ts`.
- **NFR-FRESH-03** (`Planned`) A freshness SLO must exist: the most staleness allowed between a source edit and its retrieval.
    - Target: none stated. The domain model asks for delete and rename canary tests per source, a freshness SLO and a stale-source denylist, but names no number.
    - How: not built.
    - Evidence: [domain model](../04_domain_model.md) (I1 commentary).
- **NFR-FRESH-06** (`Partial`) Answers must show the freshness of each cited source.
    - Target: `modifiedAt` on every citation in the API. The citation card shows no date; the reader sees the index age instead.
    - How: `ingestion/core/metadata.ts`, `answer-policy.ts`, `src/chat/types.ts` in the plugin.
    - Evidence: the `modifiedAt` field in the wire type.
- **NFR-FRESH-07** (`Not built (owner decision)`) A guarantee of how fast a deleted document stops being cited.
    - Target: none, a documented limit. Re-parsing, re-embedding and delete speed are Knowledge Base behaviour, outside this system's control.
    - How: not built.
    - Evidence: [domain model](../04_domain_model.md) (I1).

---

## 4. Throughput, scale and limits (`NFR-SCALE`)

- **NFR-SCALE-01** (`Implemented`) The API must throttle runaway traffic before it reaches a paid path.
    - Target: 3 requests/s steady, burst 10 (API Gateway stage throttle, below the 20 Lambda slots). Best effort: a sudden parallel burst still reaches the Lambda and throttles there.
    - How: `STAGE_THROTTLE_RATE`, `STAGE_THROTTLE_BURST` in `infra/constructs/query-api-construct.ts`; the Backstage backend total of 18 (`router.ts`).
    - Evidence: `tests/architecture/query-api.architecture.test.ts`.
- **NFR-SCALE-02** (`Implemented`) Query Lambda concurrency must be bounded, to limit the load on downstream services.
    - Target: 20 reserved concurrent executions.
    - How: `QUERY_RESERVED_CONCURRENCY = 20` in `query-api-construct.ts`.
    - Evidence: the same file.
- **NFR-SCALE-03** (`Implemented`) The system must cap the total org-wide question volume per day.
    - Target: context `dailyCap` per UTC day (values: `DEPLOYER.md`, "The file, filled"). Past the cap, every question gets HTTP 429 `cost/over-cap` until 00:00 UTC. The cap is 1 shared ceiling, not a share per User.
    - How: `DEFAULT_DAILY_CAP` in `contracts/query-settings.ts`; `deployment/production.json` (`dailyCap`); ADR-0007.
    - Evidence: `tests/architecture/cost-controls.architecture.test.ts`, `tests/architecture/query-api.architecture.test.ts`; cost guard tests on FR-OPS-01.
- **NFR-SCALE-04** (`Implemented`) Request inputs must be bounded.
    - Target: Question `text` at most 4000 characters (`handleQuery`); the grounding check sees at most the first 1,000. Feedback `comment` at most 2000 characters; feedback `traceId` at most 256.
    - How: `MAX_QUERY_CHARS` in `src/modules/serving/handler.ts`; `MAX_COMMENT_CHARS`, `MAX_TRACE_ID_CHARS` in `feedback-handler.ts`.
    - Evidence: `handler.test.ts`, `feedback-handler.test.ts`.
- **NFR-SCALE-05** (`Implemented`) Per-vector metadata must fit the store's limits.
    - Target: the binding limit is the Bedrock KB on S3 Vectors: 1 KB of custom metadata and 35 keys per vector. The raw S3 Vectors limits are looser and do not apply.
    - How: `checkBudget` in `ingestion/core/metadata.ts` holds a document back at 921 bytes and 30 keys. KB-native keys are `nonFilterable` (`s3-vectors-kb-construct.ts`). Read D-25 before you add a metadata key.
    - Evidence: `ingestion/tests/metadata-size-budget.test.ts`, `ingestion/tests/plan.test.ts`; [D-163](../decision-log.md#d-163). Not measured against a real corpus.
- **NFR-SCALE-06** (`Unverified`) The system must sustain a stated corpus size, document count and QPS.
    - Target: none stated. The company corpus is about 960 GitLab projects and 127 Confluence spaces.
    - How: ImportSource runs 1 child per project or space, `concurrency` at a time (default 1, maximum 40). A first import that passes the 12 h timeout resumes from the state files ([failure-modes](failure-modes.md) D3.10).
    - Evidence: `infra/constructs/sync-timing.ts` (`SOURCE_IMPORT_DEFAULTS`), `ingestion/core/scope-worker.ts`. No throughput is measured.
- **NFR-SCALE-07** (`Implemented`) The vector store must suit a low-QPS profile, not high QPS.
    - Target: an internal knowledge base of about 100 users, on the lowest running cost.
    - How: S3 Vectors.
    - Evidence: ADR-0017, [alternatives and cost](alternatives-and-cost.md).

### Question path limits

Each hop of 1 question, with the limit that hop sets. The daily cap applies first.

```mermaid
flowchart TD
  U["Employee in Backstage"] --> B["Backstage backend<br/>1 question in flight per user<br/>10 a minute, burst 5<br/>18 in flight in total<br/>35 s deadline"]
  B --> G["API Gateway stage<br/>3 requests/s, burst 10<br/>29 s integration timeout"]
  G --> L["Query Lambda<br/>20 reserved slots<br/>25 s timeout<br/>text up to 4,000 characters"]
  L --> F["Freshness check (DynamoDB)<br/>Content pause"]
  F --> C["Cost guard (DynamoDB)<br/>daily question cap<br/>Spend stop"]
  C --> R["Embedding, S3 Vectors QueryVectors, Converse"]
  R --> M["Claude Haiku 4.5 (eu. profile)<br/>5,000,000 tokens/min<br/>10,000 calls/min"]
  M --> Q["Grounding check (ApplyGuardrail)<br/>106 text units/s"]
  Q --> A["Answer or refusal"]
```

The monthly budget is not a step in the request. It acts later: at 100 % it sets the Spend stop, which the cost guard then reads.

| Hop | Limit | Source |
|---|---|---|
| Backstage backend | 1 in flight per user, 10 a minute, burst 5, 18 in total, 35 s | `frontend/packages/backstage-plugin-rag-backend/src/router.ts` (`MAX_IN_FLIGHT_PER_USER`, `MAX_IN_FLIGHT_TOTAL`, `DEFAULT_TIMEOUT_MS`) |
| API Gateway stage | 3 requests/s, burst 10 | `STAGE_THROTTLE_RATE`, `STAGE_THROTTLE_BURST` (`infra/constructs/query-api-construct.ts`) |
| API Gateway integration | 29 s | API Gateway default; [failure-modes.md](failure-modes.md) Q1.1 |
| Query Lambda | 20 slots, 25 s, 4,000 characters | `QUERY_RESERVED_CONCURRENCY`, `queryTimeout` (`query-api-construct.ts`); `MAX_QUERY_CHARS` (`src/modules/serving/handler.ts`) |
| Cost guard | `dailyCap` a UTC day, `monthlyBudgetUsd` a month; values: `DEPLOYER.md`, "The file, filled" | `deployment/production.json` |
| Haiku 4.5, grounding | 5,000,000 TPM and 10,000 RPM; 106 text units/s | AWS quotas, read live ([scalability review](../research/scalability-review-2026-11-25.md) rows KB-4, KB-11) |
| Embedding and `QueryVectors` | Titan Text Embeddings V2 on-demand: 6,000 requests and 300,000 tokens a minute, not adjustable (live dev Service Quotas `L-26C560CE`, `L-DE641971`, 2026-12-03). `QueryVectors`: "hundreds" of requests/s per index, no fixed number ([S3 Vectors best practices](https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors-best-practices.html), read 2026-12-03) | The only answer path calls both on every question |

At 20 slots and about 5 s an answer, the Lambda serves about 3 to 4 questions/s. This is inferred; no load test exists (KB-2).

### Sync path at company size

The company lists about 960 GitLab projects and 127 Confluence spaces. The rates are settings, because the owner has no corpus numbers.
Each source runs in its own ImportSource execution, so the sources run at the same time.

```mermaid
flowchart TD
  SG["GitLab schedule<br/>twice a day"] --> EG["ImportSource execution, gitlab<br/>12 h backstop<br/>1 Standard child per project"]
  SC["Confluence schedule<br/>twice a day"] --> EC["ImportSource execution, confluence<br/>12 h backstop<br/>1 Standard child per space"]
  EG --> GB["First import: 960 projects<br/>200 calls/min per source<br/>concurrency 1 to 40, default 1<br/>state file per project"]
  EC --> CB["First import: 127 spaces<br/>300 calls/min per source<br/>concurrency 1 to 40, default 1<br/>state file per space"]
  GB --> RG["Index request<br/>SQS, consumer Lambda"]
  CB --> RC["Index request<br/>SQS, consumer Lambda"]
  RG --> IG["IndexSource run, 1 per request<br/>poll every 60 s"]
  RC --> IC["IndexSource run, 1 per request<br/>poll every 60 s"]
  IG --> W["Last complete sync written<br/>source lock deleted"]
  IC --> W
```

| Number | How it is built | Source |
|---|---|---|
| 200 and 300 calls/min | Defaults of `requestsPerMinute` for GitLab and Confluence; context `sourceImport.<source>` overrides them. This is the rate of the whole source: each worker gets `requestsPerMinute / concurrency`, so a higher `concurrency` does not raise the source rate | `infra/constructs/sync-timing.ts` (`SOURCE_IMPORT_DEFAULTS`), `ingestion/handlers/run-import.ts` |
| No round cap, no deadline | The context `sourceImport.<source>` holds only `requestsPerMinute` and `concurrency`. The 12 h ImportSource timeout ends a long import (D-265) | Same file |
| `concurrency` 1 (maximum 40) | Child executions that run at the same time per source | Same file |
| 60 s poll; 12 h and 24 h backstops | `pollInterval`, `importTimeout`, `indexTimeout` | `infra/constructs/sync-timing.ts` |
| 1 ingestion job at a time | Bedrock allows 1 active ingestion job across the Knowledge Base. IndexSource retries a capacity refusal 3 times, 300 s apart | `INDEX_CAPACITY_RETRY` in `sync-timing.ts` |
| 300,000 tokens/min | Titan V2 quota L-DE641971, not adjustable | AWS quota, read live (scalability review row KB-8) |

These are settings, not measured times. At steady state, a project or space with no change needs 1 importer call.

---

## 5. Cost (`NFR-COST`)

- **NFR-COST-04** (`Partial`) A spend ceiling must set the Spend stop automatically.
    - Target: the monthly budget on the `project` cost tag sets it at 100 % of actual spend. Every question then gets HTTP 429 `cost/spend-stop`. The budget is at least `dailyCap` × 30 days × 0.07 USD (values: `DEPLOYER.md`, "The file, filled"). The daily budget only alerts.
    - How: `infra/constructs/cost-control-construct.ts` (`DEFAULT_MONTHLY_BUDGET_USD` = 84, daily default 20 USD); `deployment/production.json` (`monthlyBudgetUsd`); ADR-0007.
    - Evidence: `tests/architecture/cost-controls.architecture.test.ts`, `tests/budget-watcher.test.ts`. No value is checked against a real bill, and a real budget notification has not reached the Budget watcher.
- **NFR-COST-05** (`Implemented`) Cost accounting must be org-wide only: no per-team attribution, tags or counters.
    - Target: hard constraint.
    - How: `dynamo-cost-guard.ts` has no team dimension.
    - Evidence: ADR-0005, ADR-0007, `AGENTS.md` rule 6.
- **NFR-COST-06** (`Implemented`) An unchanged document must never be embedded again.
    - Target: invariant I1, write only on a real content change.
    - How: the planner in `ingestion/core/plan.ts`.
    - Evidence: `ingestion/tests/plan.test.ts`.
- **NFR-COST-09** (`Unverified`) The cost per ingested document or per GB indexed must be known.
    - Target: none stated.
    - How: not measured.
    - Evidence: none.
- **NFR-COST-10** (`Planned`) Estimates must be checked against the first real bill before budget approval.
    - Target: required, not done. The `project` cost tag is active in dev; the company account still needs it (ticket 63).
    - How: ticket 02 (verify tagged model spend).
    - Evidence: ADR-0011. The first real bill is open.
- **NFR-COST-11** (`Partial`) Cost alerts must reach the Owner before the monthly stop.
    - Target: a daily budget (code default 20 USD) and a Cost Anomaly Detection subscription (10 USD or more) alert `OpsAlerts`. An unrecognised Budgets message also alerts. AWS updates Budgets data up to 3 times a day, 8 to 12 hours apart (ADR-0007). A newly active tag can take up to 48 hours to reach the budgets (ADR-0018 amendment).
    - How: `CfnAnomalySubscription` and `dailyBudgetUsd` in `cost-control-construct.ts`; `infra/lambdas/budget-watcher/index.ts`.
    - Evidence: `tests/architecture/cost-controls.architecture.test.ts`, `tests/budget-watcher.test.ts`. Tagged spend has not reached the budgets yet.

---

## 6. Availability, reliability and failure modes (`NFR-REL`)

- **NFR-REL-01** (`Not built (owner decision)`) An availability or uptime SLO.
    - Target: none, by owner decision. This internal service needs no SLA and has no out-of-hours response.
    - How: not built.
    - Evidence: [D-26](../decision-log.md#d-26).
- **NFR-REL-02** (`Not built (owner decision)`) An RPO, an RTO and a disaster-recovery posture.
    - Target: none, by owner decision. Recovery is a manual restore or rebuild in 1 Region (eu-west-1).
    - How: built anyway: point-in-time recovery on SystemStateTable (CDK id `FreshnessTable`) and `FeedbackTable` in production, and a versioned Corpus bucket (noncurrent versions expire after 30 days).
    - Evidence: [D-26](../decision-log.md#d-26); `infra/ingestion-stack.ts`, `infra/retrieval-stack.ts`.
- **NFR-REL-03** (`Implemented`) All serving resources must live in 1 Region.
    - Target: eu-west-1 only, asserted on every stack.
    - How: `ENV` in `infra/config.ts`; `AGENTS.md` rule 1.
    - Evidence: `tests/architecture/region.architecture.test.ts`.
- **NFR-REL-04** (`Implemented`) Generation must survive a model outage in 1 Region.
    - Target: an `eu.` cross-Region inference profile routes across EU Regions.
    - How: `modelArn` is an `eu.` profile ARN (`src/compose.ts`, `infra/retrieval-stack.ts`).
    - Evidence: `tests/model-region-check.test.ts`.
- **NFR-REL-05** (`Implemented`) Errors must never be thrown across module boundaries; every failure is a typed `Result`.
    - Target: hard invariant.
    - How: `src/core/result/result.ts`; `assertNever` on the error union in `handler.ts`; `AGENTS.md` rule 4.
    - Evidence: `tests/architecture/no-aws-in-core.architecture.test.ts`.
- **NFR-REL-06** (`Implemented`) A missing part of an answer must be visible, never silent.
    - Target: a stale or partial index shows in `index.stale` and `index.partial`. A vector-only search shows `hybridFallback` on the audit record. A failed session save shows `sessionSaveFailed`. Every other failure is a typed error with a `kind`, a status and an audit record.
    - How: `src/modules/router/router.ts`, `handler.ts`.
    - Evidence: `src/modules/router/router.test.ts`.
- **NFR-REL-07** (`Implemented`) A step may fail and let the answer continue without it only when the answer does not depend on it. Every other failure must surface.
    - Target: the Non-answer check, and conversation read, rewrite or save can fail without stopping an answer. Every retrieval, cost, freshness, grounding or audit failure is a typed error: 504 on timeout, 503 on the Content pause or an unreadable freshness state (`freshness/backend-unavailable`), 502 otherwise.
    - How: `src/modules/router/router.ts`.
    - Evidence: `router.test.ts`, `answer-policy.test.ts`, `dynamo-freshness-check.test.ts`.
- **NFR-REL-08** (`Implemented`) When the Non-answer check is unavailable, the grounded answer must continue unchecked, so a check outage never refuses good answers.
    - Target: by design.
    - How: `answer-policy.ts`; ADR-0008 amendment.
    - Evidence: `answer-policy.test.ts`.
- **NFR-REL-09** (`Implemented`) A failed audit write must refuse the request on the answered path, and must be best effort on requests the API entry rejects.
    - Target: different by design, so a flood of malformed requests cannot cause an outage.
    - How: `src/modules/serving/handler.ts`, `lambda-handler.ts`.
    - Evidence: `handler.test.ts`, `lambda-handler.test.ts`.
- **NFR-REL-10** (`Implemented`) Ingestion must be crash-safe and at-least-once: a stopped importer call must leave no half-written document that a later run misses.
    - Target: idempotent puts and deletes.
    - How: the state file records the batch's keys as in-flight before the first corpus write. A later call moves them to `refetch`, fetches them again and adopts or rewrites each object with a conditional write; it deletes nothing (`ingestion/core/scope-run.ts`, ADR-0026).
    - Evidence: `ingestion/tests/scope-run.test.ts`, `ingestion/tests/scope-run-batches.test.ts`.
- **NFR-REL-11** (`Implemented`) Failed starts of a run must be kept for inspection and retry.
    - Target: the sync schedule DLQ keeps messages 14 days and has an alarm on visible messages. The index request queue has its own DLQ (`IndexSourceDlq`) with an alarm. The importers run synchronously and have no DLQ.
    - How: `ScheduleDlq` in `infra/constructs/import-source-construct.ts`.
    - Evidence: `tests/architecture/sync-alarms.architecture.test.ts`.
- **NFR-REL-12** (`Implemented`) Ingestion job starts must be safe to retry and must tolerate throttling.
    - Target: a fixed `ClientToken` per run (SHA-256 of the execution name). 3 retries, 300 s apart, no backoff, on `BedrockAgent.ConflictException`, `ServiceQuotaExceededException` and `ThrottlingException` (`INDEX_CAPACITY_RETRY`). Any other start error goes to `FinaliseResult`, which never starts a second job.
    - How: `infra/constructs/index-source-construct.ts`, `sync-timing.ts`.
    - Evidence: `tests/index-source-construct.test.ts`.
- **NFR-REL-13** (`Implemented`) Misconfiguration must fail at cold start, not as a runtime 502.
    - Target: missing environment variables and non-positive integers throw at compose time. A missing `MODEL_ARN` fails the cold start; no ARN is made up.
    - How: `src/compose.ts`, `ingestion/handlers/config.ts`.
    - Evidence: `src/compose.test.ts`, `tests/architecture/env-contract.architecture.test.ts`.
- **NFR-REL-14** (`Implemented`) Ingestion Lambdas must have a time limit, and a call must stop before the Lambda timeout.
    - Target: the GitLab and Confluence importers run at most 15 min with 512 MB (`IMPORT_MEMORY_MB`). The importer Task timeout is 960 s. ImportSource has a 12 h backstop and IndexSource a 24 h backstop.
    - How: an importer call stops 120 s before its timeout (`TIME_MARGIN_MS` in `ingestion/core/scope-worker.ts`) and saves the state file after every batch of 25 documents (`BATCH_SIZE` in `ingestion/core/scope-run.ts`). The cleanup Lambda stops 60 s before its timeout (`CLEANUP_TIME_MARGIN_MS` in `ingestion/handlers/cleanup-removed-content.ts`) and deletes up to 1,000 keys a request (`ingestion/core/cleanup-by-prefix.ts`).
    - Evidence: `infra/constructs/source-import-construct.ts`, `infra/constructs/import-lambda.ts`, `sync-timing.ts`.

---

## 7. Security, access and data protection (`NFR-SEC`)

- **NFR-SEC-01** (`Implemented`) In mode `none`, `/query` and `/feedback` are public and unauthenticated, with no IP allowlist. Mode `secret-header` must admit only callers with the shared secret.
    - Target: owner decision (ADR-0019, ADR-0020). The accepted risk is a confidentiality risk. The modes are described in [architecture](architecture.md).
    - How: `infra/constructs/query-api-construct.ts`, `src/implementations/serving/lambda-handler.ts`.
    - Evidence: `tests/architecture/query-api.architecture.test.ts`, `tests/api-protection.test.ts`. Mode `none` is proven live in dev; mode `secret-header` is not yet proven in a deployed account.
- **NFR-SEC-02** (`Implemented`) The REST API must have no resource policy and no `allowedCidrs` context key.
    - Target: pinned by an architecture test.
    - How: `query-api-construct.ts`.
    - Evidence: `tests/architecture/query-api.architecture.test.ts`.
- **NFR-SEC-04** (`Not built (owner decision)`) Per-user authentication and authorization (SSO).
    - Target: absent on purpose. Accepted risk: no per-user audit, revocation, throttling or ACL.
    - How: not built.
    - Evidence: ADR-0019 (a change needs a new ADR).
- **NFR-SEC-05** (`Partial`) Document-level ACLs or source-permission mirroring.
    - Target: absent on purpose. The corpus holds only employee-readable projects and spaces configured for import.
    - How: the allowlist in `ingestion/aws/allowlist.ts` (ADR-0010).
    - Evidence: the configuration is the record (D-269). The owner review of what the service accounts can read is open ([failure-modes](failure-modes.md) S5).
- **NFR-SEC-06** (`Not built (owner decision)`) Tenant isolation.
    - Target: not applicable. There is 1 internal org-wide corpus and no tenant concept.
    - How: not built.
    - Evidence: `GLOSSARY.md`, ADR-0005, ADR-0010.
- **NFR-SEC-07** (`Implemented`) Credentials must live in Secrets Manager. Environment variables hold only ARNs, and code reads the secret at run time.
    - Target: required.
    - How: `GitlabToken` and `ConfluenceToken` in `infra/ingestion-stack.ts`; `src/implementations/secrets/extension-secret.ts` for the shared secret; `docs/13_connecting_data_sources.md`.
    - Evidence: `tests/no-committed-credentials.test.ts`, `tests/architecture/wiring.architecture.test.ts`.
- **NFR-SEC-08** (`Implemented`) Corpus storage must be private, encrypted and TLS-only.
    - Target: `BLOCK_ALL` public access, `S3_MANAGED` encryption, `enforceSSL: true`; static sites through CloudFront OAC.
    - How: `infra/ingestion-stack.ts`, `infra/constructs/static-site-construct.ts`.
    - Evidence: `tests/architecture/wiring.architecture.test.ts` ("creates a private, encrypted corpus bucket").
- **NFR-SEC-09** (`Planned`) Customer-managed KMS keys for the corpus and the KB.
    - Target: recommended by the AWS SRA; not adopted.
    - How: not built.
    - Evidence: ticket 66 (a KMS key for `/rag/audit-retrieval`).
- **NFR-SEC-10** (`Planned`) A private network path (VPC endpoints or PrivateLink) to Bedrock and the KB.
    - Target: not built. The public API has no network boundary (ADR-0019).
    - How: not built.
    - Evidence: ADR-0019; no ticket.
- **NFR-SEC-11** (`Partial`) IAM grants must be least-privilege and name their resources.
    - Target: the KB service role and the query Lambda grants name the KB ARN, the guardrail ARN, and the model and profile ARNs.
    - How: `infra/constructs/query-api-construct.ts`. 2 documented exceptions: `bedrock:Rerank` is granted on `*` because it has no resource type (only when `rerankerModelArn` is set); `ConversationTable` gets only `GetItem` and `PutItem`; `FeedbackTable` gets only `PutItem`. On SystemStateTable each role gets only its own keys: the query role reads `content-pause`, `source#<source>` and `spend-stop` and updates `count#*`; the Budget watcher puts `spend-stop`; the Pipe role `FeedbackNotify/PipeRole` reads the `FeedbackTable` stream, publishes to `OpsAlerts` and sends to `FeedbackNotifyDlq`, with no SystemStateTable grant. `s3vectors:QueryVectors` and `GetVectors` are on the 1 index ARN.
    - Evidence: `tests/architecture/query-api-iam.architecture.test.ts`. The deploy role is still admin-broad: the CDK CloudFormation execution role `cdk-hnb659fds-cfn-exec-role-<account>-eu-west-1` has `AdministratorAccess` attached (live dev, 2026-12-03, `ListAttachedRolePolicies`).
- **NFR-SEC-12** (`Implemented`) Input must be validated and bounded at the API entry.
    - Target: NFR-SCALE-04.
    - How: `src/implementations/serving/lambda-handler.ts`.
    - Evidence: `lambda-handler.test.ts`.
- **NFR-SEC-13** (`Implemented`) Browser origins must be an explicit list (`allowedOrigins`). CORS controls what a browser may read, not who may call.
    - Target: documented reason.
    - How: `query-api-construct.ts`, `lambda-handler.ts`.
    - Evidence: `tests/architecture/query-api.architecture.test.ts`.
- **NFR-SEC-14** (`Implemented`) Audit records must be kept long enough to stand in for SSO, which ADR-0019 leaves out.
    - Target: the audit log group keeps 1 month; operational log groups keep 1 month. Feedback rows expire after 30 days (`ttl`).
    - How: `RetentionDays.ONE_MONTH` in `infra/retrieval-stack.ts` and `infra/constructs/log-retention.ts`; `dynamo-feedback.ts`.
    - Evidence: `tests/architecture/stack-ownership.architecture.test.ts`, `tests/architecture/observability.architecture.test.ts`.
- **NFR-SEC-15** (`Partial`) The system must handle personal data in the corpus, Question text and feedback comments: minimise it, redact it where built, and delete it by expiry.
    - Target: owner rule (2026-11-30, [D-236](../decision-log.md#d-236)): automatic expiry deletes personal data (periods: [data-flow inventory](data-flow-inventory.md)). TTL deletion can lag. Only the Owner's AWS role reads the audit logs.
    - How, built: the expiry above; the input-output guardrail masks 6 types of personal data in answers (not names, emails, phones or usernames); the audit record keeps only a SHA-256 of a session id; error replies carry no internal detail; the Backstage plugin forwards only a SHA-256 of the user.
    - How, not built: the Owner's audit-log role is not in this repo, and the full Question text goes unchanged to the audit log.
    - Evidence: `tests/architecture/guardrail-version.architecture.test.ts`, `handler.test.ts`, `frontend/packages/backstage-plugin-rag-backend/test/router.test.ts`; `sessionHash` in `session-binding.ts`.
- **NFR-SEC-16** (`Implemented`) Data residency: storage must stay in eu-west-1, and model calls must stay in the EU.
    - Target: model calls may use `eu.` cross-Region inference profiles, which keep prompts inside the EU. Synth and the production config check refuse any other prefix (`assertEuModelArn`). Settled by the owner.
    - How: `infra/config.ts` (`assertEuModelArn`); read [D-45](../decision-log.md#d-45) before you change a model ARN.
    - Evidence: `tests/model-region-check.test.ts`, `tests/model-config.test.ts`.
- **NFR-SEC-17** (`Implemented`) The grounding guardrail must do contextual grounding only (block or allow). Prompt-attack, content and PII policies must live in the separate input-output guardrail on the model call.
    - Target: explicit constraint.
    - How: `infra/constructs/query-guardrails.ts`. The grounding guardrail sets only `contextualGroundingPolicyConfig`; `InputOutputGuardrail` sets the content and PII policies.
    - Evidence: ADR-0008.

---

## 8. Observability (`NFR-OBS`)

- **NFR-OBS-01** (`Implemented`) Every response must link to its server-side logs.
    - Target: `traceId` on every `/query` response and on the audit record (the API Gateway request id, or a new UUID).
    - How: `src/modules/serving/handler.ts`, `lambda-handler.ts`.
    - Evidence: `handler.test.ts`, `lambda-handler.test.ts`, `scripts/quick-check.mjs`.
- **NFR-OBS-02** (`Implemented`) Serving health must alarm on defined thresholds.
    - Target: API 5xx at 5 or more in 5 min; query Lambda errors at 5 or more in 5 min; Lambda throttles at 1 or more in 5 min; p95 duration at 20,000 ms or more in 5 min (80 % of the 25 s timeout); Budget watcher errors at 1 or more in 5 min.
    - How: `infra/constructs/query-api-construct.ts`, `cost-control-construct.ts`.
    - Evidence: `tests/architecture/observability.architecture.test.ts`.
- **NFR-OBS-03** (`Implemented`) Ingestion health must alarm.
    - Target: each importer's `Errors` and `Duration` alarm; each sync machine's timed-out and aborted run alarms (6 h period); 1 email from each failed ImportSource or IndexSource run; the schedule DLQ alarm and the index request DLQ and queue-age alarms; a KB `number_of_resources_failed > 0` metric-filter alarm.
    - How: `import-lambda.ts`, `ops-alarm.ts`, `import-source-construct.ts`, `s3-vectors-kb-construct.ts`. Alarm names and first actions: [RUNBOOK](../RUNBOOK.md).
    - Evidence: `tests/architecture/sync-alarms.architecture.test.ts`, `tests/architecture/observability.architecture.test.ts`.
- **NFR-OBS-04** (`Implemented`) Alarms must notify on breach and on recovery through 1 shared ops topic.
    - Target: `addAlarmAction` and `addOkAction` on 1 `OpsAlerts` topic for both stacks. Missing data counts as not breaching, except for `SourceFreshnessAlarm-<source>`, where missing data counts as BREACHING because silence is the failure it watches.
    - How: `infra/constructs/ops-alarm.ts`, `infra/ingestion-stack.ts`, `index-source-construct.ts`.
    - Evidence: `tests/architecture/observability.architecture.test.ts`. A test alarm delivered by email is not proven yet.
- **NFR-OBS-05** (`Partial`) A person must receive the alerts.
    - Target: context `opsAlertEmail` adds an email subscription to `OpsAlerts`, and `infra/deployment-config.ts` requires it for production. The checked-in value is the placeholder `replace-me@example.invalid`, and the subscriber must confirm the AWS email.
    - How: `EmailSubscription` in `infra/ingestion-stack.ts`.
    - Evidence: `deployment/production.json` (`opsAlertEmail`).
- **NFR-OBS-06** (`Implemented`) Every explicit log group must have a bounded retention.
    - Target: an architecture test enforces it across the stacks.
    - How: `infra/constructs/log-retention.ts`.
    - Evidence: `tests/architecture/observability.architecture.test.ts` ("every explicit log group carries bounded retention").
- **NFR-OBS-07** (`Implemented`) Refusals must be logged with the steps that blocked them, for later threshold tuning.
    - Target: required by ADR-0008. The audit field is `steps` (D-221).
    - How: `answer-policy.ts` carries `steps`; `handler.ts` writes them on refusals.
    - Evidence: `answer-policy.test.ts`, `handler.test.ts`.
- **NFR-OBS-08** (`Implemented`) The caller must see answer-usage telemetry.
    - Target: `contextUsagePercent` (cited passages ÷ retrieved passages) on every answer.
    - How: `src/modules/serving/handler.ts`.
    - Evidence: `handler.test.ts`.
- **NFR-OBS-09** (`Implemented`) The system must offer an operational dashboard.
    - Target: none stated. 1 CloudWatch dashboard shows the query metrics.
    - How: `infra/constructs/observability-construct.ts` (`Dashboard`).
    - Evidence: `tests/architecture/observability.architecture.test.ts`.

---

## 9. Maintainability and testability (`NFR-MAINT`)

- **NFR-MAINT-01** (`Implemented`) `src/core/**` and `src/modules/**` must import no AWS SDK. AWS code lives only in `src/implementations/**` and `infra/**`.
    - Target: hard invariant.
    - How: ESLint `no-restricted-imports` (`eslint.config.mjs`) and an architecture test; `AGENTS.md` rule 3.
    - Evidence: `tests/architecture/no-aws-in-core.architecture.test.ts`, `tests/architecture/interface-fake-coverage.architecture.test.ts`.
- **NFR-MAINT-02** (`Implemented`) Every external-boundary interface must have 1 production implementation and 1 fake. An interface swaps implementations in production only with 2 or more production implementations.
    - Target: hard invariant (ADR-0012).
    - How: `src/implementations/fake/`.
    - Evidence: `tests/architecture/interface-fake-coverage.architecture.test.ts`, `answer-generation-fake-contract.test.ts`.
- **NFR-MAINT-03** (`Implemented`) Architecture rules must be executable tests, not prose.
    - Target: 18 architecture test suites in `tests/architecture/`. Topics: Region, stack ownership, wiring, implementations, observability, alarm names, query API shape and IAM, no AWS in core, sync alarms, cadence and machines, environment and response contracts, and others.
    - How: `tests/architecture/*.architecture.test.ts`. An architecture test changes only with an ADR (`AGENTS.md` rule 9).
    - Evidence: the files.
- **NFR-MAINT-04** (`Implemented`) 1 green checkpoint must gate every change.
    - Target: 3 checks, run 1 at a time. (1) `pnpm run check` = `typecheck`, `lint`, `lint:mermaid`, `test` (the ingestion tests included), `synth`. (2) `cd eval && python3 -m unittest discover -s tests -t .`. (3) `zensical build --strict`.
    - How: `package.json`; `AGENTS.md` ("Workflow for a ticket").
    - Evidence: the 3 commands. No GitLab CI run of the same jobs yet.
- **NFR-MAINT-05** (`Implemented`) The application layer must run end to end with no AWS (fakes only).
    - Target: `createFakeRouter()` wires the whole query path on fakes.
    - How: `src/compose.ts`.
    - Evidence: `src/compose.test.ts`.
- **NFR-MAINT-06** (`Implemented`) Ingestion tests must run with no AWS calls and no extra test packages.
    - Target: vitest and in-memory fakes. The live suites in `ingestion/tests/live/` are opt-in and skip without their variable.
    - How: `ingestion/tests/support/`.
    - Evidence: `ingestion/AGENTS.md`, `ingestion/tests/fake-s3.test.ts`.
- **NFR-MAINT-07** (`Implemented`) A dependency must be added only when it removes more code than it adds or does platform work. No framework is banned by name.
    - Target: ADR-0014 library strategy.
    - How: `package.json` (CDK, vitest, tsx, AWS SDK only).
    - Evidence: ADR-0014.
- **NFR-MAINT-08** (`Partial`) Continuous integration must run the green checkpoint on every change.
    - Target: `.gitlab-ci.yml` runs the checks in 5 `validate` jobs. The pipeline has not run in GitLab, and GitHub does not run it.
    - How: `README.md` (CI), [CI pipeline](../ci-pipeline.md).
    - Evidence: none yet.
- **NFR-MAINT-09** (`Implemented`) Decisions must be recorded as ADRs or numbered `D-#` log entries, in step with the prose docs and the glossary.
    - Target: 15 ADRs and a numbered decision log. An ADR wins over prose.
    - How: `docs/adr/`, `docs/decision-log.md`.
    - Evidence: `AGENTS.md`.
- **NFR-MAINT-10** (`Implemented`) The API response and the source record must each have 1 contract file that both sides test against.
    - Target: `contracts/query-response.contract.json`, `contracts/source-record.contract.json`.
    - How: `contracts/`.
    - Evidence: `tests/architecture/query-response-contract.architecture.test.ts`, `frontend/packages/backstage-plugin-rag/test/chat/contract.test.ts`, `src/implementations/dynamo/source-record.contract.test.ts`, `ingestion/tests/source-record.test.ts`.
- **NFR-MAINT-11** (`Partial`) The docs must build with no broken links and state the numbers the code uses. Current guides hold no live account id or URL, give no reader a dangerous command, and use plain words.
    - Target: `AGENTS.md` rule 10; owner rule: plain language.
    - How: `mkdocs.yml`.
    - Evidence: `zensical build --strict`, `tests/doc-drift.test.ts`, `tests/deploy-guide.test.ts`, `tests/doc-unsafe-commands.test.ts`, `tests/glossary-terms.test.ts`. No automatic check covers plain language.

---

## 10. Operational constraints (`NFR-OPS`)

- **NFR-OPS-01** (`Implemented`) Every stack must deploy to eu-west-1 and fail fast if pinned elsewhere.
    - Target: hard invariant.
    - How: asserted in each stack constructor (`infra/app.ts`, `ingestion-stack.ts`, `retrieval-stack.ts`).
    - Evidence: `tests/architecture/region.architecture.test.ts`.
- **NFR-OPS-02** (`Implemented`) Production stacks must resist accidental deletion.
    - Target: `--context env=prod` sets `RemovalPolicy.RETAIN` and CloudFormation `terminationProtection`.
    - How: `buildApp` in `infra/app.ts`.
    - Evidence: `infra/ingestion-stack.ts`, `infra/retrieval-stack.ts`.
- **NFR-OPS-03** (`Implemented`) Every deploy must supply the model ARN. Without it, the deploy fails fast.
    - Target: `--context modelArn=<eu. profile ARN>` on every `RagRetrievalStack` deploy.
    - How: `infra/retrieval-stack.ts`.
    - Evidence: `README.md` (Deploy), [dev deploy guide](../deploy-dev-from-a-laptop.md).
- **NFR-OPS-04** (`Implemented`) Model IDs must never be made up. A missing `MODEL_ARN` must fail at cold start instead of calling an invented ARN.
    - Target: hard working rule.
    - How: `src/compose.ts`, `query-api-construct.ts`; `AGENTS.md` rule 2.
    - Evidence: `src/compose.test.ts`.
- **NFR-OPS-05** (`Partial`) Generation must run on a model the owner approves, set as configuration and inside the EU.
    - Target: `modelArn` (and optional `nonAnswerCheckModelArn`) from CDK context. `scripts/deploy-dev.sh` defaults to the `eu.` Claude Haiku 4.5 profile.
    - How: [D-45](../decision-log.md#d-45), [D-52](../decision-log.md#d-52), `MODEL_PROFILE_ID` in `scripts/deploy-dev.sh`.
    - Evidence: open, owner: choose the production model (ticket 14).
- **NFR-OPS-06** (`Partial`) Laptops must deploy dev only. Production must deploy only through CI behind a manual approval that shows `cdk diff`.
    - Target: hard rule.
    - How: the 2 manual jobs `deployment:review` and `deployment:production` in `.gitlab-ci.yml`; `AGENTS.md` ("Deploying").
    - Evidence: `tests/production-deploy-guard.test.ts`, `tests/block-non-dev-deploy-hook.test.ts`. The GitLab CI pipeline has not run.
- **NFR-OPS-07** (`Partial`) An Owner must be able to stop all spend within minutes.
    - Target: the Spend stop blocks answer requests only. It does not stop ingestion spend: import, embedding and ingestion jobs keep running. To stop them, follow "To stop ingestion" in the [RUNBOOK](../RUNBOOK.md#spend-stop-blocks-all-query-spend).
    - How: `docs/RUNBOOK.md` "Spend stop".
    - Evidence: no production Spend stop drill has run.
- **NFR-OPS-08** (`Retired`) The bundled generation prompt file must keep 2 placeholders.
    - Target: not applicable. The file went with the removed `RetrieveAndGenerate` rollback. The Converse prompt is the `SYSTEM_PROMPT` constant.
    - How: retired.
    - Evidence: [D-203](../decision-log.md#d-203), `src/implementations/bedrock/converse-generation.ts`.
- **NFR-OPS-09** (`Implemented`) A change to a create-once KB or index setting must need a maintenance window (empty the index, destroy, redeploy), and the runbook must write the procedure.
    - Target: operational constraint ([D-22](../decision-log.md#d-22)).
    - How: `docs/RUNBOOK.md` "Known operational caveats".
    - Evidence: D-22.
- **NFR-OPS-10** (`Implemented`) A runbook must give each alarm its meaning and first action, and a failure-mode list must say what can fail and what catches it.
    - Target: 1 row in `docs/RUNBOOK.md` per pinned alarm id; [failure-modes.md](failure-modes.md).
    - How: `docs/RUNBOOK.md`, `docs/system/failure-modes.md`.
    - Evidence: `tests/architecture/alarm-names.architecture.test.ts`, `tests/doc-drift.test.ts`.
- **NFR-OPS-11** (`Implemented`) A new machine, a target account and a deployment must each have a check.
    - Target: `./scripts/toolchain-check.sh` prints 1 PASS or FAIL line per tool. `./scripts/deploy-dev.sh --checks` checks the account read-only. `pnpm run quick-check` checks a deployment.
    - How: `scripts/toolchain-check.sh`, `scripts/deploy-dev.sh`, `scripts/quick-check.mjs`.
    - Evidence: `tests/toolchain-check-script.test.ts`, `tests/deploy-checks-cli.test.ts`, `tests/quick-check-script.test.ts`.
- **NFR-OPS-12** (`Partial`) A person or agent with no context must be able to deploy to the company account from `DEPLOYER.md`. A dev account uses `docs/deploy-dev-from-a-laptop.md`. Steps that only the person with AWS admin rights can do are marked.
    - Target: owner goal.
    - How: `DEPLOYER.md`, `docs/deploy-dev-from-a-laptop.md`.
    - Evidence: `tests/deploy-guide.test.ts`. No deploy by the deployer agent in the company account yet.

---

## 11. Where non-functional targets are missing

1. **No latency target.** Every response carries `latencyMs`, and an alarm fires at 80 % of the 25 s timeout (20,000 ms). No p50 or p95 budget exists. No uptime SLO and no RPO or RTO is an owner decision, not a gap. Rows: `NFR-LAT-05`. Closes with: a stated latency budget. Owner: Owner.
2. **The cost ceiling is not checked against a bill.** The monthly budget sets the Spend stop, the daily budget only alerts, and the production budget comes from an estimate of 0.07 USD a question. Rows: `NFR-COST-04`, `NFR-COST-10`. Closes with: the first real bill. Owner: Owner.
3. **Every quality pass mark is provisional.** `eval/pass_marks.json` calls itself a placeholder, ADR-0008 calls the 0.7 grounding threshold uncalibrated, and the live Evaluation has no overall floor. Rows: `NFR-QUAL-01`, `NFR-QUAL-02`, `NFR-QUAL-03`. Closes with: the real-corpus Evaluation set (`DEPLOYER.md` section 5, check 8; D-226) and measured baselines. Owner: Owner.
4. **The personal-data rule is only partly enforced.** Expiry deletes data (D-236), but this repo defines no Owner role for the audit logs. The full Question text goes unchanged to `/rag/audit-retrieval`. No Content owner recertification period is set. Rows: `NFR-SEC-15`. Closes with: an Owner role for the audit logs, and a recertification period ([data-flow inventory](data-flow-inventory.md)). Owner: Owner.
5. **Alarms reach a person only when 1 value is set.** `OpsAlerts` gets an email subscription only when `opsAlertEmail` is set. `infra/deployment-config.ts` requires the key for production, but the checked-in value is a placeholder. Until a real address confirms the AWS email, nobody hears about a failure. Rows: `NFR-OBS-05`. Closes with: a real `opsAlertEmail` and a confirmed subscription. Owner: Deployer.
6. **No CI has run.** `.gitlab-ci.yml` defines the validate jobs and the manual production deploy, but the pipeline has not run in GitLab, and `eval:live` is not a blocking job. Rows: `NFR-MAINT-08`, `FR-EVAL-07`. Closes with: a first GitLab pipeline run. Owner: Owner.
