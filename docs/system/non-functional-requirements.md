# Non-functional requirements

This page lists how well the RAG system must behave. The other requirement list is
[functional requirements](functional-requirements.md). Both pages use the same ID scheme and status
words.

Use sections 1 to 5 for quality, speed, freshness, scale and cost. Sections 6 to 10 cover reliability,
security, monitoring, maintenance and operations. Section 11 lists missing targets.

Each number below comes from a file in this repository, and the row cites that file. Where the code
and docs give no target, the row says **No stated target**. No number is guessed or borrowed from
industry practice.

The **How we know** note in the last column names the evidence: the test files, and a link to the dated
live record ([live 11-18](../archive/live-proof-2026-11-18.md),
[live 11-26](../archive/live-proof-2026-11-26.md)) or the decision. The live record has the details.

| Status | Meaning |
|---|---|
| `Implemented` | Code or IaC enforces the rule, **and** tests or live evidence exercise it. |
| `Partial` | Code enforces part of the rule, or uses a value the project marks as provisional. |
| `Planned` | The intent is written down, but no code enforces it. |
| `Unverified` | A number is stated, but nothing in the repo measures or enforces it. |
| `Not built (owner decision)` | Left out on purpose; the row names the decision. A change needs a new decision. |
| `Retired` | No longer applies; the row names the decision that retired it. |

A status has no qualifier. A limit or a missing proof goes in the target or source column.

---

## 1. Retrieval and answer quality (`NFR-QUAL`)

| ID | Requirement | Stated target | Status | Source |
|---|---|---|---|---|
| NFR-QUAL-01 | Per-category retrieval and refusal accuracy must meet its pass mark, or the Evaluation reports a failure. | `factual: 0.8`, `exact-identifier: 0.9`, `multi-hop: 0.6`, `refusal: 1.0` | Partial | `eval/pass_marks.json`. The file calls these pass marks placeholders that must be calibrated against a real Evaluation set (D-226)<br>**How we know:** `eval/tests/test_scoring.py`, `tests/evaluation-schedule.test.ts`. |
| NFR-QUAL-02 | The end-to-end pass rate against a deployed `/query` must meet an overall floor. | Not built: no overall floor exists. The live runner checks each category on `eval/pass_marks.json` (placeholders) and exits 2 on an inconclusive run | Planned | `eval/live-runner.mjs` (`runLiveEval` exit codes 0, 1, 2), `eval/run_live_eval.mjs` |
| NFR-QUAL-03 | Contextual grounding must block answers below a grounding threshold. | **0.7** (`GROUNDING` filter, `action: BLOCK`) | Partial | `infra/constructs/query-guardrails.ts`. ADR-0008 marks 0.7 as uncalibrated: refusal can vary on borderline questions |
| NFR-QUAL-04 | Refusal of out-of-corpus questions must be **deterministic** across repeated runs. | `eval:live` **9/9 = 100 %**, refusal category **2/2 across runs**; the revenue case refuses **3/3** | Implemented | `docs/14_rag_quality_roadmap.md` R1, ADR-0008 amendment |
| NFR-QUAL-05 | Retrieval breadth (top-k) must be tunable without a code change. | Default **12**; roadmap target **20 to 40** | Partial | `src/implementations/s3vectors/hybrid-retrieval.ts` (`DEFAULT_NUMBER_OF_RESULTS = 12`), `infra/constructs/query-api-construct.ts` (`--context numberOfResults=…`). The move to 20 to 40 is roadmap R3 and is not built (`docs/14_rag_quality_roadmap.md`) |
| NFR-QUAL-06 | Context precision, context recall, faithfulness and answer relevancy must be measured. | **No stated target** (metrics named, no numbers) | Partial | `eval/builtin_judges.py` (AgentCore built-in Eval judges) scores faithfulness, correctness and relevance, uncalibrated. No scorer measures context precision or recall (`docs/14_rag_quality_roadmap.md` R5) |
| NFR-QUAL-07 | Abstention (refusal precision and recall on out-of-corpus questions) must be measured. | **No stated target** | Planned | `docs/14_rag_quality_roadmap.md` R5 |
| NFR-QUAL-08 | A retrieval-score floor that decides whether a Question can be answered. | **None, by decision:** a score gate was measured and rejected, because the scores overlap. In-corpus top-1 **0.588 to 0.882**, out-of-corpus **0.516 to 0.631**; "Q3 revenue" scored **0.631**, above an in-corpus question at **0.588**. The Non-answer check replaced it | Not built (owner decision) | ADR-0008 amendment, `docs/14_rag_quality_roadmap.md` R1 |
| NFR-QUAL-09 | The Evaluation must measure answer quality on an Evaluation set from the real Corpus. A low score blocks no release (D-213). | **No stated numeric pass mark** (the NFR-QUAL-01 pass marks are placeholders) | Planned | [D-213](../decision-log.md#d-213), [D-214](../decision-log.md#d-214), [D-226](../decision-log.md#d-226): the Deployer drafts the real-corpus set (`DEPLOYER.md` section 5, check 8) |

> **Known quality limits, accepted by ADR:** eu-west-1 has no Bedrock reranker, and this engine has
> no managed multi-hop. ADR-0015 and ADR-0017 accept both risks. The Converse path can rerank in
> eu-central-1 when `rerankerModelArn` is set; no reranker is set by default. Hybrid search (BM25 plus
> vector) on the S3 Vectors index is the default (ADR-0017 amendment).

---

## 2. Latency (`NFR-LAT`)

| ID | Requirement | Stated target | Status | Source |
|---|---|---|---|---|
| NFR-LAT-01 | A `/query` request must complete within the serving timeout; past it, the caller gets a timeout status. | Query Lambda timeout **25 s**, below the API Gateway integration timeout. So the application returns its own typed error, with a `traceId` and an audit record. A gateway 504 has neither | Implemented | `infra/constructs/query-api-construct.ts` (`const queryTimeout = Duration.seconds(25)`)<br>**How we know:** `src/modules/serving/handler.test.ts`. |
| NFR-LAT-02 | p95 query latency near the timeout must alarm before Users see 504s. | Alarm at **80 % of the query timeout = 20 000 ms**, p95 over 5 minutes. The threshold derives from the timeout constant, so it follows a timeout change | Implemented | `infra/constructs/query-api-construct.ts` (`threshold: queryTimeout.toMilliseconds() * 0.8`), `tests/architecture/observability.architecture.test.ts` |
| NFR-LAT-05 | A user-facing end-to-end latency budget for `/query`. | **No stated target.** Every response carries a measured `latencyMs`, but no budget or SLO exists | Unverified | `src/modules/serving/handler.ts` (measures), `scripts/quick-check.mjs` (checks that the field is present, not a bound) |
| NFR-LAT-06 | Added retrieval stages must not silently multiply latency and cost. | **No stated target.** The roadmap warns that each stage multiplies model calls (decomposition, wide retrieval and an extra model check can be 3 to 5 calls) | Planned | `docs/14_rag_quality_roadmap.md` R9 |

---

## 3. Freshness and ingestion timeliness (`NFR-FRESH`)

| ID | Requirement | Stated target | Status | Source |
|---|---|---|---|---|
| NFR-FRESH-01 | Source content must sync at least twice a day, so 1 missed run cannot push the index past the 48-hour stale warning (`indexWarnAfterHours`). | 1 EventBridge Scheduler schedule per source starts ExportSource twice a day ([times](architecture.md#the-ingestion-path-end-to-end)). ExportSource and IngestSource are the only sync owners; the exporters have no schedule of their own. The freshness alarm pages after **22 h** without a new last complete sync | Implemented | `infra/constructs/sync-timing.ts`, `infra/constructs/export-source-construct.ts`<br>**How we know:** `tests/architecture/sync-cadence.architecture.test.ts`. |
| NFR-FRESH-02 | 2 runs must not write the same source at the same time. | 1 lock per source (`lock#<source>`), held in turn by `export#<run>` and `ingest#<run>`. Machine timeouts **24 h**; lock expiry **24 h 30 min** (`SOURCE_LOCK`), so an expired lock proves its holder stopped. IngestSource polls the ingestion job every **60 s** (`GetJob`). On an unknown job outcome, IngestSource alerts and keeps the lock. `GetIngestionJob` has a 30 s timeout and 4 retries. A scope that passes `maxRoundsPerScope` or `maxWaitSeconds` ends `incomplete`, and the other scopes still run. A failed GitLab branch does not stop the Confluence sync. Network errors retry with backoff | Implemented | `infra/constructs/sync-timing.ts`, `infra/constructs/ingest-source-construct.ts`, `ingestion/common/lock.py`<br>**How we know:** `ingestion/tests/test_source_lock.py`, `ingestion/tests/test_project_isolation.py`, `tests/architecture/sync-alarms.architecture.test.ts`, `tests/architecture/sync-machines.architecture.test.ts`; [live 11-18](../archive/live-proof-2026-11-18.md). |
| NFR-FRESH-04 | A Last complete sync may only come from a run that read its source completely. | The exporter reports `exportComplete`. Otherwise IngestSource keeps the old last complete sync, and the freshness alarm fires when the source gets too old | Implemented | `ingestion/gitlab_export/handler.py`, `infra/constructs/ingest-source-construct.ts` (`CommitIngestion`)<br>**How we know:** `tests/architecture/source-record.architecture.test.ts`; [live 11-18](../archive/live-proof-2026-11-18.md). |
| NFR-FRESH-05 | A stale or partial index must still answer and say so; it must not refuse. Only the Content pause blocks answers. | `index: { updatedAt, stale, partial }` on every answer and Refusal. `stale` is true when the oldest Last complete sync is `null` or older than `indexWarnAfterHours` (default **48**) | Implemented | `contracts/query-response.contract.json` (`indexFields`), `tests/architecture/sync-cadence.architecture.test.ts`, `frontend/packages/backstage-plugin-rag/src/chat/answer-view.ts` (the UI shows the index age) |
| NFR-FRESH-03 | A **freshness SLO** (the most staleness allowed between a source edit and its retrieval) must exist. | **No stated target.** The domain model asks for delete and rename canary tests per source, a freshness SLO and a stale-source denylist, but names no number | Planned | `docs/04_domain_model.md` (I1 commentary) |
| NFR-FRESH-06 | Answers must show the freshness of each cited source. | `modifiedAt` on every citation in the API. The citation card shows no date; the reader sees the index age instead | Partial | `ingestion/common/metadata.py`, `src/modules/answering/answer-policy.ts`, `frontend/packages/backstage-plugin-rag/src/chat/types.ts` |
| NFR-FRESH-07 | A guarantee of how fast a deleted document stops being cited. | **None, a documented limit:** re-parsing, re-embedding and delete speed are Knowledge Base behaviour, outside this system's control | Not built (owner decision) | `docs/04_domain_model.md` (I1) |

---

## 4. Throughput, scale and limits (`NFR-SCALE`)

| ID | Requirement | Stated target | Status | Source |
|---|---|---|---|---|
| NFR-SCALE-01 | The API must throttle runaway traffic before it reaches a paid path. | **3 requests/s** steady, burst **10** (API Gateway stage throttle, below the 20 Lambda slots). Best effort: a sudden parallel burst still reaches the Lambda and throttles there | Implemented | `infra/constructs/query-api-construct.ts` (`STAGE_THROTTLE_RATE = 3`, `STAGE_THROTTLE_BURST = 10`); the Backstage backend total of 18 (`router.ts`) |
| NFR-SCALE-02 | Query Lambda concurrency must be bounded, to limit the load on downstream services. | **20** reserved concurrent executions | Implemented | `infra/constructs/query-api-construct.ts` (`QUERY_RESERVED_CONCURRENCY = 20`) |
| NFR-SCALE-03 | Total org-wide question volume must have a daily cap. | Context `dailyCap` per UTC day (values: `DEPLOYER.md`, "The file, filled"). Past the cap, every question gets HTTP 429 `cost/over-cap` until 00:00 UTC. The cap is 1 shared ceiling, not a share per User | Implemented | `deployment/production.json` (`dailyCap`), `infra/config.ts` (`DEFAULT_DAILY_CAP`), ADR-0007<br>**How we know:** `tests/architecture/cost-controls.architecture.test.ts`, `tests/architecture/query-api.architecture.test.ts`; the cost guard tests are on FR-OPS-01; [live 11-18](../archive/live-proof-2026-11-18.md) (dev cap 10). |
| NFR-SCALE-04 | Request inputs must be bounded. | Question `text` **≤ 4000 characters**, checked by `handleQuery`. The contextual grounding check sees at most the first **1 000**, cut in the implementation. Feedback `comment` **≤ 2000 characters**; feedback `traceId` **≤ 256 characters** | Implemented | `src/modules/serving/handler.ts` (`MAX_QUERY_CHARS`), `src/modules/serving/feedback-handler.ts` (`MAX_COMMENT_CHARS`, `MAX_TRACE_ID_CHARS`) |
| NFR-SCALE-05 | Per-vector metadata must fit the store's limits. | The binding limit is the **Bedrock KB on S3 Vectors** one: **1 KB custom metadata (filterable and non-filterable) and 35 keys** per vector. The raw S3 Vectors limits (2 KB filterable, 40 KB total, 50 keys, at most 10 non-filterable) are looser and do not apply here | Implemented | `docs/decision-log.md` D-25 (read it before you add a metadata key), `infra/constructs/s3-vectors-kb-construct.ts` (KB-native keys made `nonFilterable`), `ingestion/common/metadata.py` (`check_budget`: holds back at 921 bytes and 30 keys), `AGENTS.md`<br>**How we know:** `ingestion/tests/test_metadata_size_budget.py`, `ingestion/tests/test_error_policy.py`; [D-163](../decision-log.md#d-163). Not yet measured against a real corpus. |
| NFR-SCALE-06 | Target corpus size, document count and QPS the system must sustain. | **No stated target** for corpus size or QPS. The company corpus is about 960 GitLab projects and 127 Confluence spaces. ExportSource runs 1 child execution per project, `concurrency` at a time (default 1, maximum 40); a first import that passes the 24 h machine timeout resumes from the per-scope checkpoints ([failure-modes.md](failure-modes.md) D3.10) | Unverified | `ingestion/common/scope_worker.py` (`export_one_scope`), `ingestion/common/engine.py` (`export_scope`), `infra/constructs/sync-timing.ts` (`sourceExportSettings`) |
| NFR-SCALE-07 | The vector store suits this traffic profile, not high QPS. | S3 Vectors for a low-QPS internal knowledge base of about 100 users, chosen for the lowest running cost | Implemented | ADR-0017, [alternatives-and-cost.md](alternatives-and-cost.md) |

### Question path limits

Each hop of 1 question, with the limit that hop sets. The daily cap applies first.

```mermaid
flowchart TD
  U["Employee in Backstage"] --> B["Backstage backend<br/>1 question in flight per user<br/>10 a minute, burst 5<br/>18 in flight in total<br/>35 s deadline"]
  B --> G["API Gateway stage<br/>3 requests/s, burst 10<br/>29 s integration timeout"]
  G --> L["Query Lambda<br/>20 reserved slots<br/>25 s timeout<br/>text up to 4,000 characters"]
  L --> C["Cost guard (DynamoDB)<br/>daily question cap<br/>Spend stop<br/>monthly budget"]
  C --> R["Embedding, S3 Vectors QueryVectors, Converse"]
  R --> M["Claude Haiku 4.5 (eu. profile)<br/>5,000,000 tokens/min<br/>10,000 calls/min"]
  M --> Q["Grounding check (ApplyGuardrail)<br/>106 text units/s"]
  Q --> A["Answer or refusal"]
```

| Hop | Limit | Source |
|---|---|---|
| Backstage backend | 1 in flight per user, 10 a minute, burst 5, 18 in total, 35 s | `frontend/packages/backstage-plugin-rag-backend/src/router.ts` (`MAX_IN_FLIGHT_PER_USER`, `MAX_IN_FLIGHT_TOTAL`, `DEFAULT_TIMEOUT_MS`) |
| API Gateway stage | 3 requests/s, burst 10 | `STAGE_THROTTLE_RATE`, `STAGE_THROTTLE_BURST` (`infra/constructs/query-api-construct.ts`) |
| API Gateway integration | 29 s | API Gateway default; [failure-modes.md](failure-modes.md) Q1.1 |
| Query Lambda | 20 slots, 25 s, 4,000 characters | `QUERY_RESERVED_CONCURRENCY`, `queryTimeout` (`query-api-construct.ts`); `MAX_QUERY_CHARS` (`src/modules/serving/handler.ts`) |
| Cost guard | `dailyCap` a UTC day, `monthlyBudgetUsd` a month; values: `DEPLOYER.md`, "The file, filled" | `deployment/production.json` |
| Haiku 4.5, grounding | 5,000,000 TPM and 10,000 RPM; 106 text units/s | AWS quotas, read live ([scalability review](../research/scalability-review-2026-11-25.md) rows KB-4, KB-11) |
| Embedding and `QueryVectors` | Not read yet `[VERIFY]` | The only answer path calls both on every question |

At 20 slots and about 5 s an answer, the Lambda serves about 3 to 4 questions/s. This is inferred;
no load test exists (KB-2).

### Sync path at company size

1 Sync for the company lists: about 960 GitLab projects and 127 Confluence spaces.
The rates are settings, because the owner has no corpus numbers.

```mermaid
flowchart TD
  S["1 schedule per source<br/>twice a day"] --> E["ExportSource<br/>1 execution per source<br/>24 h backstop"]
  E --> GL["GitLab execution<br/>200 calls/min (requestsPerMinute)<br/>1 Standard child per project"]
  E --> CF["Confluence execution<br/>300 calls/min (requestsPerMinute)<br/>1 Standard child per space"]
  GL --> GB["First import: 960 projects<br/>concurrency 1 to 40, default 1<br/>checkpoint per scope"]
  CF --> CB["First import: 127 spaces<br/>concurrency 1 to 40, default 1<br/>checkpoint per scope"]
  GB --> I["IngestSource<br/>1 ingestion job at a time across the Knowledge Base<br/>poll every 60 s<br/>Titan V2: 300,000 tokens/min, fixed"]
  CB --> I
  I --> W["Last complete sync written<br/>lock released"]
```

| Number | How it is built | Source |
|---|---|---|
| 200 and 300 calls/min | Defaults of `requestsPerMinute` for GitLab and Confluence; context `sourceExport.<source>` overrides them | `infra/constructs/sync-timing.ts` (`SOURCE_EXPORT_DEFAULTS`) |
| 8 rounds, 3,600 s wait, 8 cleanup rounds | Defaults of `maxRoundsPerScope`, `maxWaitSeconds`, `maxCleanupRounds` | Same file |
| `concurrency` 1 (maximum 40) | Child executions that run at the same time per source | Same file (`MAX_INLINE_MAP_CONCURRENCY`) |
| 60 s poll; 24 h backstops | `pollInterval`, `exportTimeout`, `ingestTimeout` | `infra/constructs/sync-timing.ts` |
| 300,000 tokens/min | Titan V2 quota L-DE641971, not adjustable | AWS quota, read live (scalability review row KB-8) |

Each source runs in its own execution, so the sources run at the same time. The scopes of 1 source run `concurrency` at a time (default 1, maximum 40).
These are settings, not measured times.
At steady state, a scope with no change needs 1 round.

---

## 5. Cost (`NFR-COST`)

| ID | Requirement | Stated target | Status | Source |
|---|---|---|---|---|
| NFR-COST-04 | A spend ceiling must set the Spend stop automatically. | The monthly budget on the `project` cost tag sets it at 100 % of actual spend. Every question then gets HTTP 429 `cost/spend-stop`. The budget is at least `dailyCap` × 30 days × 0.07 USD (values: `DEPLOYER.md`, "The file, filled"). The daily budget only alerts | Partial | `deployment/production.json` (`monthlyBudgetUsd`), `infra/constructs/cost-control-construct.ts` (`props.monthlyBudgetUsd ?? DEFAULT_MONTHLY_BUDGET_USD` = 84, `props.dailyBudgetUsd ?? 20`), ADR-0007. **No value is checked against a real bill yet** (see gaps)<br>**How we know:** `tests/architecture/cost-controls.architecture.test.ts`, `tests/budget-watcher.test.ts`. A real budget notification has not yet reached the Budget watcher. |
| NFR-COST-05 | Cost accounting must be **org-wide only**: no per-team attribution, tags or counters. | Hard constraint | Implemented | ADR-0005, ADR-0007, `src/implementations/dynamo/dynamo-cost-guard.ts` (no team dimension), `AGENTS.md` rule 6 |
| NFR-COST-06 | Unchanged documents must never be embedded again. | Invariant I1: write only on a real content change | Implemented | `ingestion/common/engine.py` (`plan_checkpoint`), `ingestion/tests/test_plan_sync.py` |
| NFR-COST-09 | Cost per ingested document or per GB indexed. | **No stated target** | Unverified | - |
| NFR-COST-10 | Estimates must be checked against the **first real bill** before budget approval. | Required, not done. The `project` cost tag is active in dev; the company account still needs it (ticket 63). The first real bill is still open | Planned | ADR-0011, ticket 02 (verify tagged model spend) |
| NFR-COST-11 | Cost alerts must reach the Owner before the monthly stop. | A daily budget (code default **20 USD**) and a Cost Anomaly Detection subscription (**10 USD or more**) only alert `OpsAlerts`. An unrecognised Budgets message also alerts. Model spend carries the `project` cost tag, so the budgets see it. AWS updates Budgets data up to 3 times a day, typically 8 to 12 hours apart (ADR-0007). A newly active tag can take up to 48 hours to reach the budgets (ADR-0018 amendment) | Partial | `infra/constructs/cost-control-construct.ts` (`CfnAnomalySubscription`, `dailyBudgetUsd`), `infra/lambdas/budget-watcher/index.ts`<br>**How we know:** `tests/architecture/cost-controls.architecture.test.ts`, `tests/budget-watcher.test.ts`; the subscription to the account's existing anomaly monitor, [live 11-18](../archive/live-proof-2026-11-18.md); the `project` cost tag is active in dev ([architecture](architecture.md), "Known gaps"). Tagged spend has not yet reached the budgets. |

---

## 6. Availability, reliability and failure modes (`NFR-REL`)

| ID | Requirement | Stated target | Status | Source |
|---|---|---|---|---|
| NFR-REL-01 | Service availability or uptime SLO. | **None, by owner decision:** this internal service needs no SLA, and there is no out-of-hours response | Not built (owner decision) | [D-26](../decision-log.md#d-26) |
| NFR-REL-02 | RPO, RTO and disaster-recovery posture. | **None, by owner decision:** no DR plan and no promised restore time. Recovery is a manual restore or rebuild in 1 Region (eu-west-1). Built: point-in-time recovery on `FreshnessTable` and `FeedbackTable` in production, and a versioned Corpus bucket (noncurrent versions expire after 30 days) | Not built (owner decision) | [D-26](../decision-log.md#d-26); `infra/ingestion-stack.ts` (`FreshnessTable`, Corpus bucket `versioned`, `noncurrentVersionExpiration`), `infra/retrieval-stack.ts` (`FeedbackTable`) |
| NFR-REL-03 | All serving resources must live in 1 Region. | **eu-west-1 only**, asserted on every stack | Implemented | `AGENTS.md` rule 1, `infra/config.ts` (`ENV`)<br>**How we know:** `tests/architecture/region.architecture.test.ts`; [live 11-18](../archive/live-proof-2026-11-18.md). |
| NFR-REL-04 | Generation must survive a model outage in 1 Region. | `eu.` cross-Region inference profile (routes across EU Regions) | Implemented | `src/compose.ts`, `infra/retrieval-stack.ts` (`modelArn` = `eu.` profile ARN) |
| NFR-REL-05 | Errors must never be thrown across module boundaries; every failure is a typed `Result`. | Hard invariant | Implemented | `src/core/result/result.ts`, `AGENTS.md` rule 4, `tests/architecture/no-aws-in-core.architecture.test.ts`, `src/modules/serving/handler.ts` (`assertNever` on the error union) |
| NFR-REL-06 | A missing part of an answer must be **visible, never silent**. | A stale or partial index shows in `index.stale` and `index.partial`. A hybrid search that ran vector-only shows `hybridFallback` on the audit record. A failed session save shows `sessionSaveFailed`. An exact-lookup fault shows `lookupFault`. Every other failure is a typed error with a `kind`, a status and an audit record | Implemented | `src/modules/router/router.ts`, `src/modules/serving/handler.ts`, `src/modules/router/router.test.ts` |
| NFR-REL-07 | A step may fail and let the answer continue without it only when the answer does not depend on it; every other failure must surface. | Exact lookup, the Non-answer check, and conversation read, rewrite or save can fail without stopping an answer. Every retrieval, cost, freshness, grounding or audit failure is a typed error. Status: 504 on timeout; 503 on the Content pause or an unreadable freshness state (`freshness/backend-unavailable`); 502 otherwise | Implemented | `src/modules/router/router.ts`<br>**How we know:** `router.test.ts`, `src/modules/answering/answer-policy.test.ts`, `src/implementations/dynamo/dynamo-freshness-check.test.ts`. |
| NFR-REL-08 | When the Non-answer check is unavailable, the grounded answer must continue unchecked, so a check outage never refuses good answers. | The answer continues unchecked, by design | Implemented | `src/modules/answering/answer-policy.ts`, ADR-0008 amendment |
| NFR-REL-09 | A failed audit write must **refuse the request** on the answered path, and audit writes must be **best effort** on requests the API entry rejects. | Different by design, so a flood of malformed requests cannot cause an outage | Implemented | `src/modules/serving/handler.ts`, `src/implementations/serving/lambda-handler.ts`<br>**How we know:** `handler.test.ts`, `lambda-handler.test.ts`. |
| NFR-REL-10 | Ingestion must be crash-safe and at-least-once: writes come before the sync state write, so a failed run is repeated in the next run. | Idempotent puts and deletes | Implemented | `ingestion/common/engine.py`, `ingestion/tests/` |
| NFR-REL-11 | Failed starts of a run must be kept for inspection and retry. | The sync schedule DLQ, **14-day** retention, with an alarm on visible messages. The exporters run synchronously and have no DLQ | Implemented | `infra/constructs/export-source-construct.ts` (`ScheduleDlq`), `tests/architecture/sync-alarms.architecture.test.ts` |
| NFR-REL-12 | Ingestion job starts must be safe to retry and must tolerate throttling. | A fixed `ClientToken` per run (SHA-256 of the lock holder and the source); **3 retries**, 10 s interval, backoff 2, on `BedrockAgent.ThrottlingException` (`START_JOB_THROTTLE_RETRY`) | Implemented | `infra/constructs/ingest-source-construct.ts`, `infra/constructs/sync-timing.ts` |
| NFR-REL-13 | Misconfiguration must fail **at cold start**, not as a runtime 502. | Missing environment variables and non-positive integers throw at compose time. A missing `MODEL_ARN` fails the cold start; no ARN is made up | Implemented | `src/compose.ts`, `ingestion/*/config.py`, `infra/retrieval-stack.ts`<br>**How we know:** `src/compose.test.ts`, `tests/architecture/env-contract.architecture.test.ts`. |
| NFR-REL-14 | Ingestion Lambdas must have a time limit. | GitLab export **15 min**, Confluence export **15 min** (512 MB, `EXPORT_MEMORY_MB`); each sync machine **24 h** (a backstop). The Lambdas have no time budget of their own: each exporter call is 1 bounded round of 1 scope | Implemented | `infra/constructs/source-export-construct.ts` (`SourceExportConstruct`), `infra/constructs/python-export-lambda.ts` (`EXPORT_TIMEOUT`, `EXPORT_MEMORY_MB`) |

---

## 7. Security, access and data protection (`NFR-SEC`)

| ID | Requirement | Stated target | Status | Source |
|---|---|---|---|---|
| NFR-SEC-01 | In mode `none`, `/query` and `/feedback` are public and unauthenticated, with no IP allowlist. Mode `secret-header` admits only callers with the shared secret (ADR-0020). The accepted risk is a confidentiality risk. | Owner decision (ADR-0019) | Implemented | `infra/constructs/query-api-construct.ts`, `src/implementations/serving/lambda-handler.ts`<br>**How we know:** `tests/architecture/query-api.architecture.test.ts`, `tests/api-protection.test.ts`, `lambda-handler.test.ts`; mode `none`, [live 11-18](../archive/live-proof-2026-11-18.md). Mode `secret-header` is not yet proven in a deployed account. |
| NFR-SEC-02 | The REST API has no resource policy and no `allowedCidrs` context key. | Pinned by an architecture test | Implemented | `tests/architecture/query-api.architecture.test.ts` |
| NFR-SEC-04 | Per-user authentication and authorization (SSO). | **Absent on purpose.** Accepted risk: no per-user audit, revocation, throttling or ACL | Not built (owner decision) | ADR-0019 (a change needs a new ADR) |
| NFR-SEC-05 | Document-level ACLs or source-permission mirroring. | **Absent on purpose.** The corpus holds only employee-readable, Content-owner-approved content | Partial | ADR-0010. Code enforces the allowlist (`ingestion/common/allowlist.py`), but **no Content owner's approval is recorded** (D-233); the owner review of what the service accounts can read is open ([failure-modes.md](failure-modes.md) S5) |
| NFR-SEC-06 | Tenant isolation. | **Not applicable:** there is 1 internal org-wide corpus and no tenant concept | Not built (owner decision) | `GLOSSARY.md`, ADR-0005 (org-wide only), ADR-0010 |
| NFR-SEC-07 | Credentials must live in Secrets Manager. Environment variables hold only ARNs; code reads the secret at run time. | Required | Implemented | `infra/ingestion-stack.ts` (`GitlabToken`, `ConfluenceToken` secrets), `src/implementations/secrets/extension-secret.ts` (the shared secret), `docs/13_connecting_data_sources.md`<br>**How we know:** `tests/no-committed-credentials.test.ts`, `tests/architecture/wiring.architecture.test.ts`, `frontend/packages/backstage-plugin-rag-backend/test/router.test.ts`. |
| NFR-SEC-08 | Corpus storage must be private, encrypted, and TLS-only. | `BLOCK_ALL` public access, `S3_MANAGED` encryption, `enforceSSL: true`; static sites through CloudFront OAC | Implemented | `infra/ingestion-stack.ts`, `infra/constructs/static-site-construct.ts`, `tests/architecture/wiring.architecture.test.ts` ("creates a private, encrypted corpus bucket") |
| NFR-SEC-09 | Customer-managed KMS keys for the corpus and the KB. | Recommended by the AWS SRA; **not adopted** | Planned | `docs/archive/aws-best-practices-2026-11-18.md` (SEC08), ticket 66 (a KMS key for `/rag/audit-retrieval`) |
| NFR-SEC-10 | A private network path (VPC endpoints or PrivateLink) to Bedrock and the KB. | **Not built:** the public API has no network boundary (ADR-0019) | Planned | ADR-0019 (public API, owner-accepted risk); no ticket |
| NFR-SEC-11 | IAM grants must be least-privilege and name their resources. | The KB service role and the query Lambda grants name the KB ARN, the guardrail ARN, and the model and profile ARNs | Partial | `infra/constructs/query-api-construct.ts`, `tests/architecture/query-api-iam.architecture.test.ts`. 2 documented exceptions: `bedrock:Rerank` must be granted on `*`, because it has no resource type (only when `rerankerModelArn` is set). `s3vectors:QueryVectors` and `GetVectors` are on the 1 index ARN; `ConversationTable` gets only `GetItem` and `PutItem`. The **deploy role is still admin-broad** [VERIFY] |
| NFR-SEC-12 | Input must be validated and bounded at the API entry. | Bounded input (NFR-SCALE-04) | Implemented | `src/implementations/serving/lambda-handler.ts`, `src/implementations/serving/lambda-handler.test.ts` |
| NFR-SEC-13 | Browser origins are an explicit list (`allowedOrigins`); CORS controls what a browser may read, not who may call. | Documented reason | Implemented | `infra/constructs/query-api-construct.ts`, `src/implementations/serving/lambda-handler.ts` |
| NFR-SEC-14 | Audit records must be kept long enough to stand in for SSO, which ADR-0019 leaves out. | Audit log group retention **1 month**; operational log groups **1 month**. Feedback rows expire after **30 days** (`ttl`, `src/implementations/dynamo/dynamo-feedback.ts`) | Implemented | `infra/retrieval-stack.ts` (`RetentionDays.ONE_MONTH`), `infra/constructs/log-retention.ts` (`ONE_MONTH` default)<br>**How we know:** `tests/architecture/stack-ownership.architecture.test.ts`, `tests/architecture/observability.architecture.test.ts`. |
| NFR-SEC-15 | PII handling: detection, redaction, minimisation or retention of personal data, for the corpus, Question text and feedback comments. | **Owner rule (2026-11-30, [D-236](../decision-log.md#d-236)):** personal data is deleted by automatic expiry (periods: [data-flow inventory](data-flow-inventory.md)). TTL deletion can lag. Only the Owner's AWS role reads the audit logs.<br>Built: the expiry above; the input-output guardrail masks 6 types of personal data in answers (not names, emails, phones or usernames); the audit record keeps only a SHA-256 of a conversation session id; error replies carry no internal detail; the Backstage plugin forwards only a SHA-256 of the user.<br>Not built: the Owner's audit-log role is not in this repo; the full Question text goes unchanged to the audit log | Partial | `infra/constructs/query-guardrails.ts` (`OUTPUT_PII_ENTITIES`), `src/modules/serving/session-binding.ts` (`sessionHash`), `src/modules/serving/handler.ts` (`queryText` in the audit record), [data-flow inventory](data-flow-inventory.md)<br>**How we know:** `tests/architecture/guardrail-version.architecture.test.ts`, `src/modules/serving/handler.test.ts`, `frontend/packages/backstage-plugin-rag-backend/test/router.test.ts`. |
| NFR-SEC-16 | Data residency. | Storage stays in eu-west-1. Model calls may use `eu.` cross-Region inference profiles, which keep prompts inside the EU. Synth and the production config check refuse any other prefix (`assertEuModelArn`). Settled by the owner | Implemented | [D-45](../decision-log.md#d-45) (read it before you change a model ARN), `infra/config.ts` (`assertEuModelArn`), ADR-0015 amendment<br>**How we know:** `tests/model-region-check.test.ts`, `tests/model-config.test.ts`. |
| NFR-SEC-17 | Guardrail scope: the grounding guardrail does contextual grounding only (block or allow). Prompt-attack, content and PII policies live in the separate input-output guardrail on the model call. | Explicit constraint | Implemented | ADR-0008, `infra/constructs/query-guardrails.ts` (the grounding guardrail sets only `contextualGroundingPolicyConfig`; `InputOutputGuardrail` sets the content and PII policies, with no grounding filter) |

---

## 8. Observability (`NFR-OBS`)

| ID | Requirement | Stated target | Status | Source |
|---|---|---|---|---|
| NFR-OBS-01 | Every response must link to its server-side logs. | `traceId` on every `/query` response **and** on the audit record (the API Gateway request id, or a new UUID) | Implemented | `src/modules/serving/handler.ts`, `src/implementations/serving/lambda-handler.ts`, `scripts/quick-check.mjs`<br>**How we know:** `handler.test.ts`, `lambda-handler.test.ts`; [live 11-18](../archive/live-proof-2026-11-18.md). |
| NFR-OBS-02 | Serving health must alarm on defined thresholds. | API 5xx **≥5 / 5 min**; query Lambda errors **≥5 / 5 min**; Lambda throttles **≥1 / 5 min**; p95 duration **≥20 000 ms / 5 min** (80 % of the 25 s timeout); Budget watcher errors **≥1 / 5 min** | Implemented | `infra/constructs/query-api-construct.ts`, `infra/constructs/cost-control-construct.ts`<br>**How we know:** `tests/architecture/observability.architecture.test.ts`; [live 11-18](../archive/live-proof-2026-11-18.md). |
| NFR-OBS-03 | Ingestion health must alarm. | Each exporter's `Errors` and `Duration` alarm; each sync machine's timed-out and aborted run alarms (6 h period); 1 email from each failed ExportSource run; the schedule DLQ alarm; a KB **`number_of_resources_failed > 0`** metric-filter alarm on the ingestion logs | Implemented | `infra/constructs/python-export-lambda.ts`, `infra/constructs/ops-alarm.ts`, `infra/constructs/export-source-construct.ts`, `infra/constructs/s3-vectors-kb-construct.ts`<br>**How we know:** `tests/architecture/sync-alarms.architecture.test.ts`, `tests/architecture/observability.architecture.test.ts`; [live 11-18](../archive/live-proof-2026-11-18.md). |
| NFR-OBS-04 | Alarms must notify on **breach and recovery** through 1 shared ops topic. | `addAlarmAction` and `addOkAction`; 1 `OpsAlerts` topic for both stacks. Missing data counts as not breaching, except for `SourceFreshnessAlarm-<source>`: there missing data counts as BREACHING, because silence is the failure it watches (`ingest-source-construct.ts`) | Implemented | `infra/constructs/ops-alarm.ts`, `infra/ingestion-stack.ts`<br>**How we know:** `tests/architecture/observability.architecture.test.ts`. A test alarm delivered by email is not yet proven (the dev email subscription is confirmed). |
| NFR-OBS-05 | A person must receive the alerts. | Context `opsAlertEmail` adds an email subscription to `OpsAlerts`, and `infra/deployment-config.ts` requires it for production. The checked-in value is the placeholder `replace-me@example.invalid`, and the subscriber must confirm the AWS email | Partial | `infra/ingestion-stack.ts` (`EmailSubscription`), `deployment/production.json` (`opsAlertEmail`) |
| NFR-OBS-06 | Every explicit log group must have a bounded retention (no group that never expires). | An architecture test enforces it across the stacks | Implemented | `infra/constructs/log-retention.ts`, `tests/architecture/observability.architecture.test.ts` ("every explicit log group carries bounded retention", "every Lambda in RetrievalStack routes to an explicit (bounded-retention) log group") |
| NFR-OBS-07 | Refusals must be logged with the steps that blocked them, for later threshold tuning. | Required by ADR-0008: log every block with its steps (field `steps`, D-221) | Implemented | `src/modules/answering/answer-policy.ts` (carries `steps`), `src/modules/serving/handler.ts` (writes `steps` on refusals) |
| NFR-OBS-08 | The caller must see answer-usage telemetry. | `contextUsagePercent` (cited ÷ retrieved passages) on every answer | Implemented | `src/modules/serving/handler.ts`, `src/modules/serving/handler.test.ts` |
| NFR-OBS-09 | Operational dashboards or metric views. | **No stated target.** 1 CloudWatch dashboard shows the query metrics | Implemented | `infra/constructs/observability-construct.ts` (`Dashboard`)<br>**How we know:** `tests/architecture/observability.architecture.test.ts`; [live 11-18](../archive/live-proof-2026-11-18.md). |

---

## 9. Maintainability and testability (`NFR-MAINT`)

| ID | Requirement | Stated target | Status | Source |
|---|---|---|---|---|
| NFR-MAINT-01 | `src/core/**` and `src/modules/**` must import no AWS SDK; AWS code lives only in `src/implementations/**` and `infra/**`. | Hard invariant, enforced by ESLint **and** an architecture test | Implemented | `AGENTS.md` rule 3, `eslint.config.mjs` (`no-restricted-imports`)<br>**How we know:** `tests/architecture/no-aws-in-core.architecture.test.ts`, `tests/architecture/interface-fake-coverage.architecture.test.ts`. |
| NFR-MAINT-02 | Every external-boundary interface must have 1 production implementation **and** 1 fake. An interface swaps implementations in production only with 2 or more production implementations. | Hard invariant (ADR-0012) | Implemented | `tests/architecture/interface-fake-coverage.architecture.test.ts` ("finds a fake implementing every interface that declares a method"), `src/implementations/bedrock/answer-generation-fake-contract.test.ts` (the 2 implementations), `src/implementations/fake/` |
| NFR-MAINT-03 | Architecture rules must be executable tests, not prose. | **18 architecture test suites** in `tests/architecture/`. Topics: Region, stack ownership, wiring, implementations, observability, alarm names, query API shape and IAM, no AWS in core, sync alarms, cadence and machines, environment and response contracts, and others | Implemented | `tests/architecture/*.architecture.test.ts`; `AGENTS.md` rule 9 (an architecture test changes only with an ADR) |
| NFR-MAINT-04 | 1 green checkpoint must gate every change. | 4 checks, run 1 at a time: (1) `pnpm run check` = `typecheck` → `lint` → `lint:mermaid` → `test` → `synth`; (2) `cd ingestion && python3 -m unittest discover -s tests -t .`; (3) `cd eval && python3 -m unittest discover -s tests -t .`; (4) `zensical build --strict` | Implemented | `package.json`, `AGENTS.md` ("Workflow for a plan row")<br>**How we know:** the 4 commands themselves. No GitLab CI run of the same jobs yet. |
| NFR-MAINT-05 | The application layer must run end to end with **no AWS** (fakes only). | `createFakeRouter()` wires the whole query path on fakes | Implemented | `src/compose.ts`, `src/compose.test.ts` |
| NFR-MAINT-06 | Python ingestion tests must run with **no AWS calls and no third-party test packages**. | Standard-library `unittest` and in-memory fakes | Implemented | `ingestion/tests/support/`, `ingestion/README.md`, `eval/tests/test_scoring.py` |
| NFR-MAINT-07 | A dependency is added only when it removes more code than it adds or does platform work; no framework is banned by name. | ADR-0014 library strategy | Implemented | ADR-0014, `package.json` (CDK, vitest, tsx, AWS SDK only) |
| NFR-MAINT-08 | Continuous integration must run the green checkpoint on every change. | `.gitlab-ci.yml` runs the checks in 6 `validate` jobs. The pipeline has not run in GitLab, and GitHub does not run it | Partial | `README.md` §CI, `.gitlab-ci.yml`, `docs/ci-pipeline.md` |
| NFR-MAINT-09 | Decisions must be recorded as ADRs or numbered `D-#` log entries, in step with the prose docs and the glossary. | 15 ADRs and a numbered decision log; an ADR wins over prose | Implemented | `docs/adr/` (15 files), `docs/decision-log.md`, `AGENTS.md` |
| NFR-MAINT-10 | The API response and the source record must each have 1 **contract file** that both sides test against. | `contracts/query-response.contract.json`, `contracts/source-record.contract.json` | Implemented | `contracts/`<br>**How we know:** `tests/architecture/query-response-contract.architecture.test.ts`, `frontend/packages/backstage-plugin-rag/test/chat/contract.test.ts`, `src/implementations/dynamo/source-record.contract.test.ts`, `ingestion/tests/test_source_record.py`. |
| NFR-MAINT-11 | The **docs** must build with no broken links and state the numbers the code uses. Current guides hold no live account id or URL. The docs give no reader a dangerous command, and use plain words. | `AGENTS.md` rule 10; owner rule: plain language | Partial | `mkdocs.yml`<br>**How we know:** `zensical build --strict`, `tests/doc-drift.test.ts`, `tests/deploy-guide.test.ts`, `tests/doc-unsafe-commands.test.ts`, `tests/glossary-terms.test.ts`. No automatic check covers plain language. |

---

## 10. Operational constraints (`NFR-OPS`)

| ID | Requirement | Stated target | Status | Source |
|---|---|---|---|---|
| NFR-OPS-01 | Every stack must deploy to **eu-west-1** and fail fast if pinned elsewhere. | Hard invariant, asserted in each stack constructor **and** by an architecture test | Implemented | `infra/app.ts`, `infra/ingestion-stack.ts`, `infra/retrieval-stack.ts`, `tests/architecture/region.architecture.test.ts` |
| NFR-OPS-02 | Production stacks must resist accidental deletion. | `--context env=prod` sets `RemovalPolicy.RETAIN` and CloudFormation `terminationProtection` | Implemented | `infra/app.ts` (`buildApp`), `infra/ingestion-stack.ts`, `infra/retrieval-stack.ts` |
| NFR-OPS-03 | Every deploy must supply the model ARN; without it, the deploy fails fast. | `--context modelArn=<eu. profile ARN>` on every `RagRetrievalStack` deploy | Implemented | `README.md` §Deploy, `docs/deploy-dev-from-a-laptop.md`, `infra/retrieval-stack.ts` |
| NFR-OPS-04 | Model IDs must never be made up; a missing `MODEL_ARN` must fail at cold start instead of calling an invented ARN. | Hard working rule | Implemented | `infra/constructs/query-api-construct.ts`, `src/compose.ts`, `AGENTS.md` rule 2 |
| NFR-OPS-05 | Generation must run on a model the owner approves, set as configuration and inside the EU. | `modelArn` (and optional `nonAnswerCheckModelArn`) from CDK context; `scripts/deploy-dev.sh` defaults to the `eu.` Claude Haiku 4.5 profile. **Open, owner: choose the production model** (ticket 14) | Partial | [D-45](../decision-log.md#d-45), [D-52](../decision-log.md#d-52), `scripts/deploy-dev.sh` (`MODEL_PROFILE_ID`) |
| NFR-OPS-06 | Laptops deploy **dev only**; production goes through CI behind a manual approval that shows `cdk diff`. | Hard rule | Partial | `AGENTS.md` (Deploying), `.gitlab-ci.yml` (`deployment:review`, `deployment:production`, both manual)<br>**How we know:** `tests/production-deploy-guard.test.ts`, `tests/block-non-dev-deploy-hook.test.ts`. The GitLab CI pipeline has not run. |
| NFR-OPS-07 | An Owner must be able to stop all spend within minutes. | The Spend stop blocks answer requests. It does not stop ingestion spend. | Partial | `docs/RUNBOOK.md` §"Spend stop"; **no production Spend stop drill has run** |
| NFR-OPS-08 | **Retired (D-203).** It required the bundled generation prompt file to keep 2 placeholders. The file went with the removed `RetrieveAndGenerate` rollback. | Not applicable: the Converse prompt is the `SYSTEM_PROMPT` constant | Retired | [D-203](../decision-log.md#d-203), `src/implementations/bedrock/converse-generation.ts` |
| NFR-OPS-09 | A change to a create-once KB or index setting needs a maintenance window (empty the index, destroy, redeploy), and the runbook must write the procedure. | Operational constraint ([D-22](../decision-log.md#d-22)) | Implemented | `docs/RUNBOOK.md` §"Known operational caveats", [D-22](../decision-log.md#d-22) |
| NFR-OPS-10 | A **runbook** must give each alarm its meaning and first action, and a failure-mode list must say what can fail and what catches it. | 1 row in `docs/RUNBOOK.md` per pinned alarm id; [failure-modes.md](failure-modes.md) | Implemented | `docs/RUNBOOK.md`, `docs/system/failure-modes.md`, `AGENTS.md` ("Operating")<br>**How we know:** `tests/architecture/alarm-names.architecture.test.ts`, `tests/doc-drift.test.ts`. |
| NFR-OPS-11 | A new machine, a target account and a deployment must each have a **check**. | `./scripts/toolchain-check.sh` prints 1 PASS or FAIL line per tool; `./scripts/deploy-dev.sh --checks` checks the account read-only; `pnpm run quick-check` checks a deployment | Implemented | `scripts/toolchain-check.sh`, `scripts/deploy-dev.sh`, `scripts/quick-check.mjs`<br>**How we know:** `tests/toolchain-check-script.test.ts`, `tests/deploy-checks-cli.test.ts`, `tests/quick-check-script.test.ts`; Quick check 7 of 7, [live 11-18](../archive/live-proof-2026-11-18.md). |
| NFR-OPS-12 | A person or agent with no context must be able to **deploy** to the company account from `DEPLOYER.md`. A dev account uses `docs/deploy-dev-from-a-laptop.md`. Steps that only the person with AWS admin rights can do are marked. | Owner goal | Partial | `DEPLOYER.md`, `docs/deploy-dev-from-a-laptop.md`<br>**How we know:** `tests/deploy-guide.test.ts`; [live 11-18](../archive/live-proof-2026-11-18.md). No deploy by the deployer agent in the company account yet. |

---

## 11. Where non-functional targets are missing

| # | Gap | Rows | What closes it | Owner |
|---|---|---|---|---|
| 1 | **No latency target.** Every response carries `latencyMs`. An alarm fires at 80 % of the 25 s timeout (20,000 ms). No p50 or p95 budget exists. No uptime SLO and no RPO or RTO is an owner decision, not a gap. | `NFR-LAT-05` | A stated latency budget | Owner |
| 2 | **The cost ceiling is not checked against a bill.**<br>The monthly budget sets the Spend stop.<br>The daily budget only alerts.<br>The production budget comes from an estimate of 0.07 USD a question. | `NFR-COST-04`, `NFR-COST-10` | The first real bill | Owner |
| 3 | **Every quality pass mark is provisional.**<br>`eval/pass_marks.json` calls itself a placeholder.<br>ADR-0008 calls the 0.7 grounding threshold uncalibrated.<br>No overall floor for the live Evaluation exists.<br>`eval/live-runner.mjs` checks each category against those pass marks, over 9 sample-corpus cases. | `NFR-QUAL-01`, `NFR-QUAL-02`, `NFR-QUAL-03` | The real-corpus Evaluation set (`DEPLOYER.md` section 5, check 8; D-226) and measured baselines | Owner |
| 4 | **The personal-data rule is only partly enforced.**<br>The owner set deletion by automatic expiry (D-236).<br>Only the Owner's AWS role may read the audit logs, but this repo defines no such role.<br>The full Question text goes unchanged to the audit log (`/rag/audit-retrieval`).<br>No Content owner recertification period is set. | `NFR-SEC-15` | An Owner role for the audit logs; a recertification period ([data-flow inventory](data-flow-inventory.md)) | Owner |
| 5 | **Alarms reach a person only when 1 value is set.**<br>Alarms, metric filters, bounded retention and OK actions exist, with architecture tests.<br>`OpsAlerts` (`infra/ingestion-stack.ts`) gets an email subscription only when `opsAlertEmail` is set.<br>`infra/deployment-config.ts` requires the key for production.<br>The checked-in value is the placeholder `replace-me@example.invalid`.<br>Until a real address confirms the AWS email, nobody hears about a failure. | `NFR-OBS-05` | A real `opsAlertEmail` and a confirmed subscription | Deployer |
| 6 | **No CI has run.** `.gitlab-ci.yml` defines the validate jobs and the manual production deploy. The pipeline has not run in GitLab. `eval:live` is not a blocking job. | `NFR-MAINT-08`, `FR-EVAL-07` | A first GitLab pipeline run | Owner |
