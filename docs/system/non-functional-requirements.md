# Non-functional requirements

**Full list here.** This page and [functional requirements](functional-requirements.md) are the only
requirement lists. The old short IDs (NFR-1 to NFR-26) map to rows here through the index in
[Requirements](../requirements.md).

How well the RAG system is required to behave. The ID scheme, the status vocabulary and the
**How we know** notes in the last column match [`functional-requirements.md`](functional-requirements.md):
`Test:` names a test, `Live 11-18:` a row of the [live proof of 2026-11-18](../live-proof-2026-11-18.md),
`Live 11-26:` a row of the [live seam tests of 2026-11-26](../live-proof-2026-11-26.md), and
`Not yet proven:` what is still needed.

**Every concrete number below comes from a file in this repository, and the row cites that file.**
Where the code and docs give no target, the row says **"No stated target"**. No number is invented,
inferred or borrowed from industry practice.

| Status | Meaning |
|---|---|
| `Implemented` | The constraint is enforced in code/IaC **and** exercised by tests or recorded live evidence. |
| `Partial` | Enforced in part, or enforced with a value the project itself marks provisional/uncalibrated. |
| `Planned` | Documented intent only; no enforcing code. |
| `Unverified` | A stated number exists but nothing in the repo measures or enforces it. |

---

## 1. Retrieval & answer quality (`NFR-QUAL`)

| ID | Requirement | Stated target | Status | Source |
|---|---|---|---|---|
| NFR-QUAL-01 | Per-category retrieval/refusal accuracy must meet its bar or the gate fails. | `factual: 0.8`, `exact-identifier: 0.9`, `multi-hop: 0.6`, `refusal: 1.0` | Partial | `eval/bars.json` - the file itself says these are "**PLACEHOLDER** per-category accuracy bars … MUST be calibrated against the real golden set + measured baselines before they gate launch"<br>**How we know:** Test: `eval/tests/test_scoring.py` `test_expected_source_cited_passes`; `tests/evaluation-schedule.test.ts` "points the runner at the /query API and the audit log group". Not yet proven: an owner-approved golden set (ticket 13). |
| NFR-QUAL-02 | End-to-end pass rate against a deployed `/query` must meet an overall floor. | Not built. No `EVAL_BAR` and no overall floor exist. The live runner gates per category on `eval/bars.json` (placeholders) and exits 2 on an inconclusive run | Planned (not built; see NFR-QUAL-01) | `eval/live-runner.mjs` (`runLiveEval` exit codes 0, 1, 2), `eval/run_live_eval.mjs` |
| NFR-QUAL-03 | Contextual grounding must block answers below a grounding threshold. | **0.7** (`GROUNDING` filter, `action: BLOCK`) | Partial | `infra/constructs/query-api-construct.ts`; explicitly **uncalibrated** - "Guardrail threshold (0.7) uncalibrated; refusal is non-deterministic on borderline queries" (ADR-0008) |
| NFR-QUAL-04 | Refusal of out-of-corpus questions must be **deterministic** across repeated runs. | `eval:live` **9/9 = 100 %**, refusal category **2/2 across runs**; revenue case refuses **3/3** | Implemented | `docs/14_rag_quality_roadmap.md` R1, ADR-0008 amendment (2026-07-28) |
| NFR-QUAL-05 | Retrieval breadth (top-k) must be tunable without a redeploy. | Default **12**; roadmap target **20–40** | Partial | `src/adapters/bedrock/knowledge-base-retrieval.ts` (`DEFAULT_NUMBER_OF_RESULTS = 12`), `infra/constructs/query-api-construct.ts` (`--context numberOfResults=…`); the 20–40 move is roadmap R3, not shipped (`docs/14_rag_quality_roadmap.md`) |
| NFR-QUAL-06 | Context precision, context recall, faithfulness and answer relevancy must be measured. | **No stated target** (metrics named, no numbers) | Partial | `eval/builtin_judges.py` (AgentCore built-in judges, D-155) scores faithfulness, correctness and relevance, not calibrated; no context precision or recall scorer (`docs/14_rag_quality_roadmap.md` R5) |
| NFR-QUAL-07 | Abstention (refusal precision/recall on out-of-corpus queries) must be measured. | **No stated target** | Planned | `docs/14_rag_quality_roadmap.md` R5 |
| NFR-QUAL-08 | A retrieval-score floor must **not** be used to decide answerability. | Measured overlap: in-corpus top-1 **0.588–0.882**, out-of-corpus **0.516–0.631** ("Q3 revenue" scored **0.631**, above an in-corpus query at **0.588**) | Implemented (as a negative constraint) | ADR-0008 amendment, `docs/14_rag_quality_roadmap.md` R1 - a score gate was measured and rejected; the answerability judge replaced it |
| NFR-QUAL-09 | Answer quality must be gated before **org-wide** rollout by a calibrated eval harness. | **No stated numeric bar** (the bars in NFR-QUAL-01 are placeholders) | Planned | ADR-0002 (the eval harness still gates org-wide rollout), ticket 13 |

> **Known quality handicaps, accepted by ADR, not defects to fix:** no Bedrock reranker in eu-west-1,
> and no managed multi-hop on this engine. Both are accepted risks in ADR-0015/0017. The Converse path
> can rerank in eu-central-1 when `rerankerModelArn` is set (D-100); no reranker is set by default.
> Semantic-only retrieval is no longer a handicap: hybrid (BM25 plus vector) search on the S3 Vectors
> index is the default (D-180, ADR-0017 amendment 2026-11-26).

---

## 2. Latency (`NFR-LAT`)

| ID | Requirement | Stated target | Status | Source |
|---|---|---|---|---|
| NFR-LAT-01 | A `/query` request must complete within the serving timeout; beyond it the caller gets a timeout status. | Query Lambda timeout **25 s**, deliberately below the API Gateway integration timeout. So the application returns its own typed error, with a `traceId` and an audit record. A gateway 504 has neither ([D-33](../decision-log.md#d-33)) | Implemented | `infra/constructs/query-api-construct.ts` (`const queryTimeout = Duration.seconds(25)`)<br>**How we know:** Test: `src/modules/serving/handler.test.ts` "returns and audits a typed timeout before the Lambda hard-stop reserve". |
| NFR-LAT-02 | p95 query latency approaching the timeout must alarm before users see 504s. | Alarm at **80 % of the query timeout = 20 000 ms**, p95 over a 5-minute period. The threshold is derived from the timeout constant, so it tracks automatically | Implemented | `infra/constructs/query-api-construct.ts` (`threshold: queryTimeout.toMilliseconds() * 0.8`), `tests/fitness/observability.fitness.test.ts` |
| NFR-LAT-04 | The query console UI Lambda must respond promptly. | **10 s** timeout, 128 MB | Implemented | `infra/constructs/query-api-construct.ts` (`UiFn`) |
| NFR-LAT-05 | A user-facing end-to-end latency budget for `/query`. | **No stated target** - `latencyMs` is measured and returned on every response, but no budget/SLO exists anywhere in the repo | Unverified | `src/modules/serving/handler.ts` (measures), `scripts/smoke.mjs` (asserts presence, not a bound) |
| NFR-LAT-06 | Added retrieval stages must not silently multiply latency and cost. | **No stated target**; roadmap warns each stage "multiplies model calls (decomposition + wide-retrieve + judge can be 3-5 calls)" | Planned | `docs/14_rag_quality_roadmap.md` R9 |

---

## 3. Freshness & ingestion timeliness (`NFR-FRESH`)

| ID | Requirement | Stated target | Status | Source |
|---|---|---|---|---|
| NFR-FRESH-01 | Source content must be re-synced at least twice a day. Then 1 missed run cannot push the index past the 48-hour stale warning (`indexWarnAfterHours`, D-75). | 1 EventBridge Scheduler schedule starts ExportAll at **03:00 and 12:00 UTC** (`SYNC_SCHEDULE_HOURS_UTC = [3, 12]`); ExportAll and IngestAll are the single sync owner, and the exporters have no schedule of their own (design 69, D-133). The freshness alarm pages after **22 h** without a new watermark (D-137) | Implemented | `infra/constructs/sync-timing.ts`, `infra/constructs/export-all-construct.ts`<br>**How we know:** Test: `tests/fitness/sync-cadence.fitness.test.ts` "one missed run does not mark the index stale". |
| NFR-FRESH-02 | Two sync runs must not write the same source concurrently. | Per-source lock (`lock#<source>`), held in turn by `export#<run>` and `ingest#<run>`; machine timeouts **24 h**, lock expiry **24 h 30 min** (`SOURCE_LOCK`); ingestion-job poll every **60 s**; on an unknown job outcome IngestAll alerts and keeps the hold (D-134); `GetIngestionJob` has a 30 s timeout and 4 retries, and a batch timeout makes the batch incomplete, and the later batches still run (D-136). A failed GitLab branch still lets Confluence sync (D-98). Network errors retry with backoff (D-61) | Implemented | `infra/constructs/sync-timing.ts`, `infra/constructs/ingest-all-construct.ts`, `ingestion/common/lease.py`, [D-28](../decision-log.md#d-28)<br>**How we know:** Test: `ingestion/tests/test_source_lease.py` `test_a_second_execution_cannot_take_a_live_lease`; `tests/fitness/sync-alarms.fitness.test.ts` "runs the Confluence ingest after a GitLab failure, then fails the execution (D-98)"; `tests/fitness/sync-machines.fitness.test.ts` "all 48 batches run, no release, outcome incomplete" (D-136); `ingestion/tests/test_project_isolation.py` `test_an_api_error_is_retried_before_the_project_is_marked_stale`. Live 11-18: "A second owner cannot commit.", "A failed sync cleans up." |
| NFR-FRESH-04 | A source watermark may only be recorded from a run that read its source completely. | Exporter reports `exportComplete`; the branch withholds the watermark, alerts, and lets the source age out otherwise | Implemented | `ingestion/gitlab_export/handler.py`, `infra/constructs/ingest-all-construct.ts`, [D-27](../decision-log.md#d-27)<br>**How we know:** Test: `tests/fitness/source-record.fitness.test.ts` "the commit runs only after a COMPLETE job with zero failures and a complete export". Live 11-18: "The source commit is transactional." |
| NFR-FRESH-05 | A stale or partial index must answer and say so; it must not refuse. Only the operator pause blocks. | `index: { updatedAt, stale, partial }` on every answer and Refusal; `stale` when the oldest Source Watermark is `null` or older than `indexWarnAfterHours` (default **48**). | Implemented | [D-75](../decision-log.md#d-75), `contracts/query-response.contract.json` (`indexFields`), `tests/fitness/sync-cadence.fitness.test.ts`, `frontend/packages/rag-chat-core/src/answer-view.ts` (the UI shows the index age) |
| NFR-FRESH-03 | A **freshness SLO** (maximum acceptable staleness between a source edit and it being retrievable) must exist. | **No stated target** - the domain model *calls for* "delete/rename canary tests per source, a **freshness SLO**, and an app-side stale-source denylist", but names no number | Planned | `docs/04_domain_model.md` (I1 commentary) |
| NFR-FRESH-06 | Answers must expose the freshness of each cited source so staleness is visible to the reader. | `modifiedAt` on every citation in the API. The citation card shows no date (D-119); the reader sees the index age instead | Partial | `ingestion/common/metadata.py`, `src/modules/answering/answer-policy.ts`, `frontend/packages/rag-chat-core/src/types.ts` |
| NFR-FRESH-07 | Deletion lag in the managed sync is **not** guaranteed by this system. | Explicit non-guarantee - "whether the managed KB re-parses/re-embeds, and how fast a delete stops being cited, is the connector's behaviour, not ours to guarantee" | Implemented (as a documented limit) | `docs/04_domain_model.md` (I1) |

---

## 4. Throughput, scale & limits (`NFR-SCALE`)

| ID | Requirement | Stated target | Status | Source |
|---|---|---|---|---|
| NFR-SCALE-01 | The API must throttle abusive/runaway traffic before it reaches a paid path. | **3 req/s** steady, **10** burst (API Gateway stage throttle, below the 20 Lambda slots, D-139, D-141). Best effort: a sudden parallel burst still reaches the Lambda and throttles there (D-141 live check) | Implemented | `infra/constructs/query-api-construct.ts` (`STAGE_THROTTLE_RATE = 3`, `STAGE_THROTTLE_BURST = 10`); the Backstage backend total of 18 (`router.ts`) |
| NFR-SCALE-02 | Query-Lambda concurrency must be bounded to cap blast radius and downstream load. | **20** reserved concurrent executions | Implemented | `infra/constructs/query-api-construct.ts` (`QUERY_RESERVED_CONCURRENCY = 20`) |
| NFR-SCALE-03 | Total org-wide question volume must be capped daily. | Production cap **125/UTC day** (`deployment/production.json`, D-147, about 25 users). Dev: **40**, the default (`DEFAULT_DAILY_CAP`, D-177); the live query Lambda shows `DAILY_CAP` 40 (read 2026-11-26). `./scripts/deploy-dev.sh` never sets it. Past the cap, every question gets HTTP 429 `cost/over-cap` until 00:00 UTC. The cap is a shared hard ceiling, not per-caller fairness. | Implemented | `deployment/production.json` (`dailyCap`), `infra/config.ts` (`DEFAULT_DAILY_CAP = 40`), ADR-0007<br>**How we know:** Test: `tests/fitness/cost-controls.fitness.test.ts` "DEFAULT_DAILY_CAP is the dev value, 40 (D-177)"; `tests/fitness/query-api.fitness.test.ts` "honors allowedOrigins and dailyCap CDK context overrides"; the cost guard tests are on FR-OPS-01. Live 11-18: "The daily cap blocks questions past 10." |
| NFR-SCALE-04 | Request inputs must be bounded. | query `text` **≤ 4000 chars** at the edge. The contextual-grounding check sees at most the first **1 000**, clamped in the adapter ([D-32](../decision-log.md#d-32)); idempotency key **≤ 256 chars**; feedback `comment` **≤ 2000 chars**; feedback `traceId` **≤ 256 chars** | Implemented | `src/adapters/serving/lambda-handler.ts` (`MAX_QUERY_CHARS`), `src/modules/serving/feedback-handler.ts` (`MAX_COMMENT_CHARS`, `MAX_TRACE_ID_CHARS`) |
| NFR-SCALE-05 | Per-vector metadata must fit the store's caps. | Binding cap for this architecture is the **Bedrock-KB-on-S3-Vectors** limit: **1 KB custom metadata (filterable + non-filterable) / 35 keys** per vector. The raw S3 Vectors service caps are looser and do NOT bind here (D-25 amendment). They are 2 KB filterable, 40 KB total, 50 keys, ≤10 non-filterable | Unverified - not measured against a real corpus | `docs/decision-log.md` D-25, `infra/constructs/s3-vectors-kb-construct.ts` (KB-native keys made `nonFilterable`), `ingestion/common/engine.py` (`check_metadata_cap`), `AGENTS.md` |
| NFR-SCALE-06 | Target corpus size / document count / QPS the system must sustain. | **No stated target** for corpus size or QPS. The company corpus is about 960 GitLab projects and 127 Confluence spaces (D-121). A first GitLab import of about 960 projects is 48 batches in 1 run, about 6 hours; the 24 h machine timeout holds about 1,820 projects (D-133, [failure-modes.md](failure-modes.md) D3.10). | Unverified | `ingestion/common/protocol.py` (`plan_batches`), `ingestion/common/engine.py` (`export_batch`), `infra/constructs/sync-timing.ts` |
| NFR-SCALE-07 | The chosen vector store is positioned for this traffic profile, not high-QPS. | S3 Vectors for a low-QPS internal knowledge base of about 100 users, chosen for the lowest running cost | Implemented (as a design constraint) | ADR-0017, [alternatives-and-cost.md](alternatives-and-cost.md) |

### Question path limits

Each hop of 1 question, with the limit that hop sets. The daily cap bites first.

```mermaid
flowchart TD
  U["Employee in Backstage"] --> B["Backstage backend<br/>1 question in flight per user<br/>10 a minute, burst 5<br/>18 in flight in total<br/>35 s deadline"]
  B --> G["API Gateway stage<br/>3 requests/s, burst 10<br/>29 s integration timeout"]
  G --> L["Query Lambda<br/>20 reserved slots<br/>25 s timeout<br/>text up to 4,000 characters"]
  L --> C["Cost guard (DynamoDB)<br/>125 questions a UTC day (production)<br/>kill switch<br/>263 USD monthly budget"]
  C --> R["Default: embedding, S3 Vectors QueryVectors, Converse<br/>Rollback: RetrieveAndGenerate, 20 calls/s per Region, fixed"]
  R --> M["Claude Haiku 4.5 (eu. profile)<br/>5,000,000 tokens/min<br/>10,000 calls/min"]
  M --> Q["Grounding check (ApplyGuardrail)<br/>106 text units/s"]
  Q --> A["Answer or refusal"]
```

| Hop | Limit | Source |
|---|---|---|
| Backstage backend | 1 in flight per user, 10 a minute, burst 5, 18 in total, 35 s | `frontend/packages/backstage-plugin-rag-backend/src/router.ts` (`MAX_IN_FLIGHT_PER_USER`, `MAX_IN_FLIGHT_TOTAL`, `DEFAULT_TIMEOUT_MS`); D-139, D-141 |
| API Gateway stage | 3 requests/s, burst 10 | `STAGE_THROTTLE_RATE`, `STAGE_THROTTLE_BURST` (`infra/constructs/query-api-construct.ts`) |
| API Gateway integration | 29 s | API Gateway default; D-89, [failure-modes.md](failure-modes.md) Q1.1 |
| Query Lambda | 20 slots, 25 s, 4,000 characters | `QUERY_RESERVED_CONCURRENCY`, `queryTimeout` (`query-api-construct.ts`); `MAX_QUERY_CHARS` (`src/adapters/serving/lambda-handler.ts`) |
| Cost guard | 125 a day, 263 USD a month (production) | `deployment/production.json`, D-147 |
| RetrieveAndGenerate, Haiku 4.5, grounding | 20/s; 5,000,000 TPM and 10,000 RPM; 106 text units/s | Quotas read live 2026-11-25 ([scalability review](../research/scalability-review-2026-11-25.md) rows KB-2, KB-4, KB-11) |
| Embedding and `QueryVectors` (the default path since D-180) | Not read yet `[VERIFY]` | The default path does not call `RetrieveAndGenerate`, so its 20/s limit applies only to the rollback (D-180) |

At 20 slots and about 5 s an answer, the Lambda serves about 3 to 4 questions/s. INFERRED; no load test yet (KB-2).

### Sync path at company size

1 sync run for the company lists: about 960 GitLab projects and 127 Confluence spaces (D-121).
The batch sizes come from assumed weights: the owner has no corpus numbers yet.

```mermaid
flowchart TD
  S["Schedule<br/>03:00 and 12:00 UTC"] --> E["ExportAll<br/>24 h backstop"]
  E --> GL["GitLab branch<br/>80 calls/min, 600 calls a batch<br/>20 new or 200 known projects a batch"]
  E --> CF["Confluence branch<br/>300 calls/min, 2,250 calls a batch<br/>5 new or 375 known spaces a batch"]
  GL --> GB["First import: 960 projects<br/>48 batches, about 6 h, at most 12 h<br/>24 h holds about 1,820 projects"]
  CF --> CB["First import: 127 spaces<br/>26 batches, about 3 h 15 min<br/>at most 6 h 30 min"]
  GB --> I["IngestAll<br/>1 ingestion job per source<br/>poll every 60 s<br/>Titan V2: 300,000 tokens/min, fixed"]
  CB --> I
  I --> W["Watermark written<br/>lock released"]
```

| Number | How it is built | Source |
|---|---|---|
| 600 and 2,250 calls a batch | 450 s budget × 80/min and × 300/min | `contracts/sync-protocol.contract.json` (`plan`) |
| 20 new, 200 known projects | 600 / 30 and 600 / 3 | Same file (`newScopeCalls`, `knownScopeCalls`) |
| 5 new, 375 known spaces | 2,250 / 450 and 2,250 / 6 | Same file |
| About 6 h, at most 12 h | 48 × 450 s budget; 48 × 900 s Lambda timeout | `exportBoundSeconds` (`infra/constructs/sync-timing.ts`); [failure-modes.md](failure-modes.md) D3.10 |
| About 3 h 15 min, at most 6 h 30 min | 26 × 450 s; 26 × 900 s | INFERRED, same rule |
| 1,820 projects in 24 h | The 24 h machine timeout | `exportBoundSeconds`, D-133 |
| 60 s poll; 24 h backstops | `pollInterval`, `exportAllTimeout`, `ingestAllTimeout` | `infra/constructs/sync-timing.ts` |
| 300,000 tokens/min | Titan V2 quota L-DE641971, not adjustable | Read live 2026-11-25 (review row KB-8) |

The sources run in parallel; the batches of 1 source run 1 at a time (`maxConcurrency: 1`).
At steady state, 960 known projects need 5 batches.

---

## 5. Cost (`NFR-COST`)

| ID | Requirement | Stated target | Status | Source |
|---|---|---|---|---|
| NFR-COST-04 | A spend ceiling must trip the kill-switch automatically. | The monthly budget on the `project` cost tag trips it at 100 % of actual spend, and every question then gets HTTP 429 `cost/kill-switch`: production **263 USD/month** (D-147: 125 × 30 × 0.07), code default **84 USD/month** (D-178). The daily budget (code default **20 USD/day**) only alerts (D-84) | Partial | `deployment/production.json` (`monthlyBudgetUsd`), `infra/constructs/cost-control-construct.ts` (`props.monthlyBudgetUsd ?? DEFAULT_MONTHLY_BUDGET_USD` = 84, `props.dailyBudgetUsd ?? 20`), ADR-0007 D-84 amendment. **No value is checked against a real bill yet** (see gaps)<br>**How we know:** Test: `tests/fitness/cost-controls.fitness.test.ts` "ACTUAL 100% trips the circuit breaker; the 3 early warnings go to OpsAlerts"; `tests/circuit-breaker.test.ts` "writes the kill-switch item the cost guard checks". Not yet proven: a real budget notification that reaches the breaker. |
| NFR-COST-05 | Cost accounting must be **org-wide only** - no per-team attribution, tagging, or counters. | Hard constraint | Implemented | ADR-0005, ADR-0007, `src/adapters/dynamo/dynamo-cost-guard.ts` (no team dimension), `AGENTS.md` rule 6 |
| NFR-COST-06 | Unchanged documents must never be re-embedded (embedding cost control). | Invariant I1 - write only on real content change | Implemented | `ingestion/gitlab_export/manifest.py`, `ingestion/tests/test_manifest.py` |
| NFR-COST-09 | Cost per ingested document / per GB indexed. | **No stated target** | Unverified | - |
| NFR-COST-10 | Estimates must be reconciled against the **first real bill** before budget approval. | Required, not done. The cost tag `project` has been Active since 2026-11-25 (ticket 63); the first real bill is still open | Planned | ADR-0011, ticket 02 (verify tagged model spend) |
| NFR-COST-11 | Cost alerts must reach the operator before the monthly stop. | A daily budget (code default **20 USD**) and a Cost Anomaly Detection subscription (**10 USD or more**) only alert `OpsAlerts` (D-84). An unrecognised Budgets message also alerts (D-97). Model spend carries the `project` cost tag, so the budgets see it (D-56). AWS updates Budgets data "up to three times a day ... typically 8-12 hours after the previous update" (ADR-0007). A newly active tag can take up to 48 hours to reach the budgets (ADR-0018 amendment) | Partial | `infra/constructs/cost-control-construct.ts` (`CfnAnomalySubscription`, `dailyBudgetUsd`), `infra/lambdas/circuit-breaker/index.ts`<br>**How we know:** Test: `tests/fitness/cost-controls.fitness.test.ts` "the daily budget is alert-only: tag-scoped, default 20 USD, never wired to the breaker", "the subscription alerts OpsAlerts immediately at 10 USD or more through ThresholdExpression"; `tests/circuit-breaker.test.ts` "does not engage, and logs one RAG_BREAKER_UNRECOGNISED line with the reason". Live: the stack subscribed to the existing anomaly monitor of the account (deploy attempt 6). The `project` cost tag has been active in dev since 2026-11-25. Not yet proven: tagged spend reaches the budgets. |

---

## 6. Availability, reliability & failure modes (`NFR-REL`)

| ID | Requirement | Stated target | Status | Source |
|---|---|---|---|---|
| NFR-REL-01 | Service availability / uptime SLO. | **None, by owner decision:** the owner requires no SLA for this internal service, and there is no out-of-hours response ([D-26](../decision-log.md#d-26)) | Implemented (as an owner decision) | [D-26](../decision-log.md#d-26) |
| NFR-REL-02 | RPO / RTO / disaster-recovery posture. | **None, by owner decision:** recovery is a manual restore or rebuild, with no promised recovery time ([D-26](../decision-log.md#d-26)). The system is single-Region (eu-west-1 invariant) and has no DR or backup plan | Implemented (as an owner decision) | [D-26](../decision-log.md#d-26); the corpus bucket is versioned (`infra/ingestion-stack.ts`) |
| NFR-REL-03 | All serving resources must live in a single region. | **eu-west-1 only**, asserted on every stack | Implemented | `AGENTS.md` rule 1, `infra/config.ts` (`ENV`), `tests/fitness/region.fitness.test.ts` ("every stack in the app is eu-west-1")<br>**How we know:** Test: `tests/fitness/region.fitness.test.ts` "every stack in the app is eu-west-1". Live 11-18: deployed to eu-west-1 with an `eu.` Haiku 4.5 profile. |
| NFR-REL-04 | Generation must survive a single-region model outage. | `eu.` cross-region inference profile (routes across EU regions) | Implemented | `src/compose.ts` / `infra/retrieval-stack.ts` (`modelArn` = `eu.` profile ARN) |
| NFR-REL-05 | Errors must never be thrown across module boundaries; every failure is a typed `Result`. | Hard invariant | Implemented | `src/core/result/result.ts`, `AGENTS.md` rule 4, `tests/fitness/no-aws-in-core.fitness.test.ts`, `src/modules/serving/handler.ts` (`assertNever` on the error union) |
| NFR-REL-06 | Degradations must be **observable, never silent**. | `degraded` is always `false` (D-53). A stale or partial index shows in `index.stale` / `index.partial` (D-75). An exact-lookup fault shows in `lookupFault` on the audit record (D-98). Every other failure is a typed error with a `kind`, a status and an audit record. | Implemented | `src/modules/router/router.ts`, `src/modules/serving/handler.ts`, `src/modules/router/router.test.ts` |
| NFR-REL-07 | Fail soft only where the answer does not depend on the step; every other failure must surface. | Only the exact lookup fails soft (D-98). Every retrieval, cost, freshness, grounding or audit failure is a typed error. Status: 504 on timeout; 503 on the operator pause or an unreadable freshness state (`freshness/backend-unavailable`); 502 otherwise | Implemented | `src/modules/router/router.ts`, `src/modules/router/router.test.ts`<br>**How we know:** Test: `src/modules/router/router.test.ts` "answers without related links on ..., and audits the fault (D-98)", "records no lookup fault on a healthy lookup", "does not start retrieval after an ambiguous cost-guard failure"; `src/modules/answering/answer-policy.test.ts` "fails CLOSED: surfaces the error when the GROUNDING backend fails, never an answer"; `src/adapters/dynamo/dynamo-freshness-gate.test.ts` "fails closed when DynamoDB cannot prove the pause is off". |
| NFR-REL-08 | The answerability judge must **fail open** so a judge outage never refuses good answers. | Fail-open by design | Implemented | `src/modules/answering/answer-policy.ts`, ADR-0008 amendment |
| NFR-REL-09 | Audit writes must fail **closed** on the answered path and **best-effort** on edge-rejected requests. | Asymmetric by design ("a flood of malformed requests must not amplify into an outage") | Implemented | `src/modules/serving/handler.ts`, `src/adapters/serving/lambda-handler.ts` + tests<br>**How we know:** Test: `src/modules/serving/handler.test.ts` "fails closed when the audit log cannot be written"; `src/adapters/serving/lambda-handler.test.ts` "still returns 400 (not 500) if auditing a rejected request fails". |
| NFR-REL-10 | Ingestion must be crash-safe and at-least-once: mutations precede the manifest write, so a mid-run failure re-attempts next run. | Idempotent puts/deletes | Implemented | `ingestion/common/engine.py`, `ingestion/tests/` |
| NFR-REL-11 | Failed asynchronous sync runs must be retained for inspection and retry. | The sync schedule DLQ, **14-day** retention, with a DLQ-visible alarm; the exporters run synchronously and have no DLQ (D-135) | Implemented | `infra/constructs/export-all-construct.ts` (`ScheduleDlq`), `tests/fitness/sync-alarms.fitness.test.ts` |
| NFR-REL-12 | Ingestion-job starts must be retry-safe and throttle-tolerant. | Deterministic per-execution `ClientToken` (SHA-256 of the owner and the source); **3 retries**, 10 s interval, backoff 2, on `BedrockAgent.ThrottlingException` (`START_JOB_THROTTLE_RETRY`) | Implemented | `infra/constructs/ingest-all-construct.ts`, `infra/constructs/sync-timing.ts` |
| NFR-REL-13 | Misconfiguration must fail **fast at cold start**, not as a runtime 502. | Required env vars and positive-integer validation throw at compose time; `MODEL_ARN` absent ⇒ cold-start failure rather than a fabricated ARN | Implemented | `src/compose.ts`, `src/compose.test.ts`, `ingestion/*/config.py`, `infra/retrieval-stack.ts`<br>**How we know:** Test: `src/compose.test.ts` "names each missing required variable at cold start"; `tests/fitness/env-contract.fitness.test.ts` "composes the production app from exactly the variables infra deploys" (D-104). |
| NFR-REL-14 | Ingestion Lambdas must be bounded in wall-clock time. | GitLab export **15 min**, Confluence export **15 min** (512 MB, `EXPORT_MEMORY_MB`); each sync machine **24 h** (a backstop); no in-Lambda time budget (D-133) | Implemented | `infra/constructs/ingestion-construct.ts`, `infra/constructs/confluence-ingestion-construct.ts`, `infra/constructs/python-export-lambda.ts` |
| NFR-REL-15 | Known operational failure modes must be documented with a recovery procedure. | KB/index parameters are **create-once** - a change forces empty-index → `cdk destroy` → redeploy (D-22); a custom generation prompt without `$output_format_instructions$` **breaks citations** so every answer refuses (D-23) | Implemented | `docs/RUNBOOK.md` §"Known operational caveats", `docs/decision-log.md` |

---

## 7. Security, access & data protection (`NFR-SEC`)

| ID | Requirement | Stated target | Status | Source |
|---|---|---|---|---|
| NFR-SEC-01 | `/query` and `/feedback` are public and unauthenticated in mode `none`, with no IP allowlist. Mode `secret-header` admits only callers with the shared proxy secret (ADR-0020). The accepted risk is stated as a confidentiality risk. | Owner decision (D-48, ADR-0019) | Implemented | `infra/constructs/query-api-construct.ts`, `tests/fitness/query-api.fitness.test.ts`, `src/adapters/serving/lambda-handler.ts`<br>**How we know:** Test: `tests/fitness/query-api.fitness.test.ts` "has exactly the none and secret-header API protection modes (ADR-0020)"; `tests/api-protection.test.ts` "grants the query Lambda read access to that secret only"; `src/adapters/serving/lambda-handler.test.ts` "rejects feedback without the right header and writes nothing". Live 11-18: mode `none` served the smoke test. Not yet proven: mode `secret-header` in a deployed account. |
| NFR-SEC-02 | The REST API has no resource policy and no `allowedCidrs` context key. | Pinned by a fitness test | Implemented | `tests/fitness/query-api.fitness.test.ts` |
| NFR-SEC-04 | Per-user authentication/authorization (SSO). | **Deliberately absent in MVP.** Accepted risk: "no per-user audit/revocation/throttling/ACL enforcement" | Implemented (as an accepted-risk decision) | ADR-0019 (a change needs a new ADR) |
| NFR-SEC-05 | Document-level ACLs / source-permission mirroring. | **Deliberately absent.** Mitigated by indexing only employee-readable, owner-approved content | Partial | ADR-0010; the technical allowlist is enforced (`ingestion/common/allowlist.py`) but **source-owner attestations are not recorded**<br>**How we know:** Not yet proven: the owner review of what the GitLab and Confluence service accounts can read ([failure-modes.md](failure-modes.md) S5). |
| NFR-SEC-06 | Tenant isolation. | **Not applicable by design** - one internal org-wide corpus, no tenant concept anywhere in the model | Implemented (as a scope decision) | `CONTEXT.md`, ADR-0005 (org-wide only), ADR-0010 |
| NFR-SEC-07 | Credentials must live in Secrets Manager; only ARNs in environment variables, fetched at runtime. | Required | Implemented | `infra/ingestion-stack.ts` (`GitlabToken`, `ConfluenceToken` secrets), `src/adapters/secrets/extension-secret.ts` (the proxy secret, D-95), `docs/17_secrets_and_tokens.md`<br>**How we know:** Test: `tests/no-committed-credentials.test.ts` "finds tracked files to scan" (then scans each one); `tests/fitness/wiring.fitness.test.ts` "creates the GitLab and Confluence credential secrets for ingestion"; `frontend/packages/backstage-plugin-rag-backend/test/router.test.ts` "sends x-rag-proxy-secret on /query and /feedback when set, and never logs it". |
| NFR-SEC-08 | Corpus storage must be private, encrypted, and TLS-enforced. | `BLOCK_ALL` public access, `S3_MANAGED` encryption, `enforceSSL: true`; static sites via CloudFront OAC | Implemented | `infra/ingestion-stack.ts`, `infra/constructs/static-site-construct.ts`, `tests/fitness/wiring.fitness.test.ts` ("creates a private, encrypted corpus bucket") |
| NFR-SEC-09 | Customer-managed KMS keys for corpus and KB. | Recommended by the AWS SRA; **not adopted** | Planned | `docs/aws-best-practices-2026-11-18.md` (SEC08), ticket 66 (a KMS key for `/rag/audit-retrieval`) |
| NFR-SEC-10 | Private network path (VPC endpoints / PrivateLink) to Bedrock and the KB. | **Not implemented** - the public API has no network boundary (ADR-0019) | Planned | ADR-0019 (public API, owner-accepted risk); no ticket |
| NFR-SEC-11 | IAM grants must be least-privilege and scoped to named resources. | KB service role and query-Lambda grants scoped to the KB ARN, guardrail ARN, and model/profile ARNs | Partial | `infra/constructs/query-api-construct.ts`, `tests/fitness/query-api-iam.fitness.test.ts`; 2 documented exceptions. `bedrock:Rerank` must be granted on `*` (no resource type, only when `rerankerModelArn` is set, D-100, D-180). `s3vectors:QueryVectors` and `GetVectors` are on the 1 index ARN; `ConversationTable` gets only `GetItem` and `PutItem` (D-180). The **deploy role is still admin-broad** [VERIFY] |
| NFR-SEC-12 | Input must be validated and bounded at the edge; the console must be injection-safe. | Bounded input (NFR-SCALE-04); the console escapes output and sets a CSP | Implemented | `src/adapters/serving/lambda-handler.ts`, `infra/ui/handler.mjs` (escaping + CSP), `tests/query-console.test.ts` |
| NFR-SEC-13 | Browser origins are an explicit list (`allowedOrigins`); CORS is a read control, not access control. | Documented justification | Implemented | `infra/constructs/query-api-construct.ts`, `src/adapters/serving/lambda-handler.ts` |
| NFR-SEC-14 | Audit records must be retained long enough to serve as the ADR-0019 no-SSO substitute. | Audit log group retention **1 month**; operational log groups **1 month**. Feedback rows expire after **30 days** (`ttl`, `src/adapters/dynamo/dynamo-feedback.ts`) | Implemented | `infra/retrieval-stack.ts` (`RetentionDays.ONE_MONTH`), `infra/constructs/log-retention.ts` (`ONE_MONTH` default), `tests/fitness/observability.fitness.test.ts`<br>**How we know:** Test: `tests/fitness/stack-ownership.fitness.test.ts` "enforces one-month audit and feedback retention in the target stack" (audit log group 30 days; feedback table `ttl` on). |
| NFR-SEC-15 | PII handling: detection, redaction, minimisation or retention of personal data. Scope: the corpus, query text and feedback comments. | **No stated policy target.**<br>Built: the input-output guardrail masks 6 types of personal data in answers.<br>It does not mask names, emails, phones or usernames (D-99, D-118, D-125; D-125 in dev since 2026-11-25).<br>The audit record keeps only a SHA-256 of a conversation session id (D-122).<br>Error replies carry no internal detail; the Backstage plugin forwards only a SHA-256 of the user (D-93).<br>Not covered: the full query text goes verbatim to the 1-month audit log.<br>Feedback comments are stored for 30 days.<br>On the Converse path the last 3 turns (question and answer text) stay in `ConversationTable` for 24 h after the last turn (D-180) | Partial | `infra/constructs/query-api-construct.ts` (`OUTPUT_PII_ENTITIES`), `tests/fitness/guardrail-version.fitness.test.ts` (D-118 block, D-125 tests), `src/modules/serving/session-binding.ts` (`sessionHash`), `src/modules/serving/handler.ts` (`queryText` in the audit record), `docs/system/data-flow-inventory.md`<br>**How we know:** Test: `src/modules/serving/handler.test.ts` "withholds a raw AWS failure message but keeps it in the audit record"; `frontend/packages/backstage-plugin-rag-backend/test/router.test.ts` "logs the hashed user, route, status and traceId, never the question or the entity ref". |
| NFR-SEC-16 | Data residency. | Storage stays in eu-west-1. Model calls may use `eu.` cross-region inference profiles, which keep prompts inside the EU geography; any other prefix is refused at synth and in the reviewed production config (`assertEuModelArn`). Settled by the owner. | Implemented | [D-45](../decision-log.md#d-45), `infra/config.ts` (`assertEuModelArn`), ADR-0015 amendment<br>**How we know:** Test: `tests/model-residency.test.ts` "refuses a profile with any destination outside the allowed regions"; `tests/model-config.test.ts` "refuses a global or non-EU inference profile for either model". |
| NFR-SEC-17 | Guardrails scope: the grounding guardrail does contextual grounding only, block/allow; prompt-attack, content and PII policies live in the separate in-call input-output guardrail (D-99). | Explicit constraint | Implemented | D-49, D-99, D-118, ADR-0008, `infra/constructs/query-api-construct.ts` (the grounding guardrail sets only `contextualGroundingPolicyConfig`; `InputOutputGuardrail` sets the content and PII policies, with no grounding filter) |

---

## 8. Observability (`NFR-OBS`)

| ID | Requirement | Stated target | Status | Source |
|---|---|---|---|---|
| NFR-OBS-01 | Every response must be correlatable to server-side logs. | `traceId` on every `/query` response **and** on the audit record (API Gateway request id, or a minted UUID) | Implemented | `src/modules/serving/handler.ts`, `src/adapters/serving/lambda-handler.ts`, `scripts/smoke.mjs`<br>**How we know:** Test: `src/modules/serving/handler.test.ts` "mints a traceId when none is supplied"; `src/adapters/serving/lambda-handler.test.ts` "echoes the API Gateway request id as the response traceId". Live 11-18: step 3 reads `traceId` from a real answer. |
| NFR-OBS-02 | Serving health must alarm on defined thresholds. | API 5xx **≥5 / 5 min**; query-Lambda errors **≥5 / 5 min**; Lambda throttles **≥1 / 5 min**; p95 duration **≥20 000 ms / 5 min** (80 % of the 25 s timeout); circuit-breaker errors **≥1 / 5 min** | Implemented | `infra/constructs/query-api-construct.ts`, `infra/constructs/cost-control-construct.ts`, `tests/fitness/observability.fitness.test.ts`<br>**How we know:** Test: `tests/fitness/observability.fitness.test.ts` "alarms on Bedrock throttles, the Refusal rate and audit-delivery failures, all to SNS". Live 11-18: "Observability exists." |
| NFR-OBS-03 | Ingestion health must alarm. | Every exporter's `Errors` and `Duration` alarmed; each sync machine's failed, timed-out and aborted executions alarmed (6 h period); the schedule DLQ alarmed; KB **`number_of_resources_failed > 0`** metric-filter alarm on the ingestion observability logs | Implemented | `infra/constructs/python-export-lambda.ts`, `infra/constructs/ops-alarm.ts`, `infra/constructs/export-all-construct.ts`, `infra/constructs/s3-vectors-kb-construct.ts`, `tests/fitness/sync-alarms.fitness.test.ts`, `tests/fitness/observability.fitness.test.ts`<br>**How we know:** Test: `tests/fitness/sync-alarms.fitness.test.ts` "alarms SUM < 1 over the derived freshness window with TreatMissingData BREACHING, per source". Live 11-18: "A freshness alarm fires when no sync has run." |
| NFR-OBS-04 | Alarms must notify on **breach and recovery** through one shared ops topic. | `addAlarmAction` + `addOkAction`; single `OpsAlerts` topic shared across both stacks; missing data treated as not-breaching, except `SourceFreshnessAlarm-<source>`, which treats missing data as BREACHING (`ingest-all-construct.ts`) | Implemented | `infra/constructs/ops-alarm.ts`, `infra/ingestion-stack.ts`, `tests/fitness/observability.fitness.test.ts` ("IngestionStack … owns the single shared ops topic")<br>**How we know:** Not yet proven: a test alarm delivered by email (the dev subscription was confirmed 2026-11-18). |
| NFR-OBS-05 | Someone must actually receive the alerts. | Context `opsAlertEmail` adds an email subscription to `OpsAlerts`, and `infra/deployment-config.ts` makes it required for production. The checked-in value is the placeholder `replace-me@example.invalid`, and AWS must confirm the subscription | Partial | `infra/ingestion-stack.ts` (`EmailSubscription`), `deployment/production.json` (`opsAlertEmail`) |
| NFR-OBS-06 | Every explicit log group must carry bounded retention (no never-expire groups). | Enforced by a fitness test across the new stacks | Implemented | `infra/constructs/log-retention.ts`, `tests/fitness/observability.fitness.test.ts` ("every explicit log group carries bounded retention", "every Lambda in RetrievalStack routes to an explicit (bounded-retention) log group") |
| NFR-OBS-07 | Refusals must be logged with their block trace for later threshold tuning. | Required by ADR-0008 ("log every block with its `traceEvent`") | Implemented | `src/modules/answering/answer-policy.ts` (carries `trace`), `src/modules/serving/handler.ts` (writes `trace` on refusals) |
| NFR-OBS-08 | Answer-usage telemetry must be visible to the caller. | `contextUsagePercent` (cited ÷ retrieved passages) and `lane` on every answer | Implemented | `src/modules/serving/handler.ts`, `src/modules/serving/handler.test.ts` |
| NFR-OBS-09 | Operational dashboards / metric views. | **No stated target** - one CloudWatch dashboard of the query metrics | Implemented | `infra/constructs/observability-construct.ts` (`Dashboard`)<br>**How we know:** Test: `tests/fitness/observability.fitness.test.ts` "builds one dashboard". Live 11-18: "Observability exists." |

---

## 9. Maintainability & testability (`NFR-MAINT`)

| ID | Requirement | Stated target | Status | Source |
|---|---|---|---|---|
| NFR-MAINT-01 | No AWS SDK may be imported in `src/core/**` or `src/modules/**`; AWS lives only in `src/adapters/**` and `infra/**`. | Hard invariant, enforced by ESLint **and** a fitness test | Implemented | `AGENTS.md` rule 3, `eslint.config.mjs` (`no-restricted-imports`), `tests/fitness/no-aws-in-core.fitness.test.ts`<br>**How we know:** Test: `tests/fitness/no-aws-in-core.fitness.test.ts` (imports no AWS SDK or CDK; imports nothing from `src/adapters`); `tests/fitness/adapters.fitness.test.ts` "every port has a fake test double". |
| NFR-MAINT-02 | Every external-boundary port must have one production adapter **and** one fake; a port counts as a real seam only with ≥2 production adapters. | Hard invariant (ADR-0012) | Implemented | `tests/fitness/adapters.fitness.test.ts` ("every port has a fake test double", "AnswerGenerationPort is a real seam: 2 production adapters"), `src/adapters/fake/` |
| NFR-MAINT-03 | Architecture rules must be executable, not prose. | **18 fitness suites** in `tests/fitness/`. Topics: region, stack ownership, wiring, adapters, observability, alarm names, query-API shape and IAM, no-AWS-in-core, sync alarms, cadence and machines, env and response contracts, and others | Implemented | `tests/fitness/*.fitness.test.ts`; "Treat `*.fitness.test.ts` as architecture guardrails … do not weaken tests to pass" (`AGENTS.md` rule 9) |
| NFR-MAINT-04 | A single green checkpoint must gate every change. | 4 checks, run 1 at a time: (1) `pnpm run check` = `typecheck` → `lint` → `lint:mermaid` → `test` → `eval:gate:test` → `synth`; (2) `cd ingestion && python3 -m unittest discover -s tests -t .`; (3) `cd eval && python3 -m unittest discover -s tests -t .`; (4) `mkdocs build --strict` | Implemented | `package.json`, `AGENTS.md` ("Workflow for a plan row"), D-103<br>**How we know:** the 4 commands themselves (counts recorded per ticket). Not yet proven: a GitLab CI run of the same jobs (D-103). |
| NFR-MAINT-05 | The application layer must be runnable end to end with **zero AWS** (fakes only). | `createFakeRouter()` wires the whole query path on fakes | Implemented | `src/compose.ts`, `src/compose.test.ts` |
| NFR-MAINT-06 | Python ingestion tests must run with **no AWS calls and no third-party test dependencies**. | stdlib `unittest` + in-memory fakes | Implemented | `ingestion/tests/fakes.py`, `ingestion/README.md`, `eval/tests/test_scoring.py` |
| NFR-MAINT-07 | Dependencies are added only when they remove more code than they add or do platform work; no framework is banned by name (D-151). | ADR-0014 library strategy | Implemented | ADR-0014, `package.json` (CDK, vitest, tsx, AWS SDK only) |
| NFR-MAINT-08 | Continuous integration must run the green checkpoint on every change. | `.gitlab-ci.yml` runs the checks in 7 `validate` jobs. The pipeline has not run in GitLab yet, and GitHub does not run it | Partial | `README.md` §CI, `.gitlab-ci.yml`, `docs/ci-pipeline.md` |
| NFR-MAINT-09 | Decisions must be recorded as ADRs or numbered `D-#` log entries. They must stay in sync with the prose docs and glossary. | 17 ADRs + a numbered decision log; ADRs override prose on conflict | Implemented | `docs/adr/` (17 files), `docs/decision-log.md`, `AGENTS.md` |
| NFR-MAINT-10 | The API response and the source record must each have 1 **contract file** that both sides test against. | `contracts/query-response.contract.json`, `contracts/source-record.contract.json` (D-60, D-70, D-91) | Implemented | `contracts/`<br>**How we know:** Test: `tests/fitness/query-response-contract.fitness.test.ts` "the index status carries exactly the contract fields"; `frontend/packages/rag-chat-core/test/contract.test.ts`; `src/adapters/dynamo/source-record.contract.test.ts`; `ingestion/tests/test_source_record.py`. |
| NFR-MAINT-11 | The **docs** must build with no broken links and state the numbers the code uses. Current guides hold no live account id or URL; dated proof pages and the dev try-it wizard may name the dev account. The docs hand no reader a dangerous command, and use plain words. | AGENTS.md rule 10, D-73, D-82, owner 2026-11-18 (plain language) | Partial | `mkdocs.yml`, `tests/doc-drift.test.ts`, `tests/doc-unsafe-commands.test.ts`<br>**How we know:** Test: `mkdocs build --strict`; `tests/doc-drift.test.ts` "every hour these documents attribute to the sync is one the code schedules"; `tests/deploy-guide.test.ts` "current docs carry no live account id or endpoint"; `tests/doc-unsafe-commands.test.ts`. Not yet proven: plain language has no automatic check. |

---

## 10. Operational constraints (`NFR-OPS`)

| ID | Requirement | Stated target | Status | Source |
|---|---|---|---|---|
| NFR-OPS-01 | Every stack must deploy to **eu-west-1** and fail fast if pinned elsewhere. | Hard invariant, asserted in each stack constructor **and** by a fitness test | Implemented | `infra/app.ts`, `infra/ingestion-stack.ts`, `infra/retrieval-stack.ts`, `tests/fitness/region.fitness.test.ts` |
| NFR-OPS-02 | Production stacks must resist accidental destruction. | `--context env=prod` ⇒ `RemovalPolicy.RETAIN` + CloudFormation `terminationProtection` | Implemented | `infra/app.ts` (`buildApp`), `infra/ingestion-stack.ts`, `infra/retrieval-stack.ts` |
| NFR-OPS-03 | Every deploy must supply the model ARN; the default must fail fast. | `--context modelArn=<eu. profile ARN>` on every `RagRetrievalStack` deploy | Implemented | `README.md` §Deploy, `docs/deploy-dev-from-a-laptop.md`, `infra/retrieval-stack.ts` |
| NFR-OPS-04 | Model IDs must never be invented; a missing `MODEL_ARN` must fail at cold start rather than call a fabricated ARN. | Hard working-agreement rule | Implemented | `infra/constructs/query-api-construct.ts`, `src/compose.ts`, `AGENTS.md` rule 2 |
| NFR-OPS-05 | Generation must run on a model the owner approves, set as configuration and inside the EU geography. | `modelArn` (and optional `answerabilityModelArn`) from CDK context; `scripts/deploy-dev.sh` defaults to the `eu.` Claude Haiku 4.5 profile. **Open, owner: choose the production model** (D-52, ticket 14). | Partial | [D-45](../decision-log.md#d-45), [D-52](../decision-log.md#d-52), `scripts/deploy-dev.sh` (`MODEL_PROFILE_ID`) |
| NFR-OPS-06 | Laptops deploy **dev only**; production goes through CI behind a manual-approval gate showing `cdk diff`. | Hard rule | Partial | `AGENTS.md` (Deploying), `.gitlab-ci.yml` (`deployment:review`, `deployment:production`, both manual); the pipeline has not run yet<br>**How we know:** Test: `tests/production-deploy-guard.test.ts` "refuses a raw production context outside GitLab CI"; `tests/block-non-dev-deploy-hook.test.ts` "denies every non-dev deploy entry point and asks before the dev deploy". Not yet proven: a GitLab CI pipeline run (D-103). |
| NFR-OPS-07 | An operator must be able to stop all spend within minutes. | Kill-switch engage/reset documented as two CLI commands | Implemented | `docs/RUNBOOK.md` §"Emergency stop"; **a prod kill-switch drill has not been run** |
| NFR-OPS-08 | The bundled generation prompt `infra/prompts/generation-prompt.txt` must contain `$search_results$` and `$output_format_instructions$`. | A prompt without them drops `retrievedReferences`, so every answer refuses (D-23, D-129); synth and cold start both throw | Implemented | `docs/RUNBOOK.md`, `docs/decision-log.md` D-129, `src/adapters/bedrock/s3-vectors-retrieval.ts` (`loadBundledGenerationPrompt`) |
| NFR-OPS-09 | Changing create-once KB/index parameters requires a maintenance window (empty index → destroy → redeploy). | Operational constraint (D-22) | Implemented | `docs/RUNBOOK.md` §"Known operational caveats", `docs/decision-log.md` D-22 |
| NFR-OPS-10 | A **runbook** must give each alarm its meaning and first action, and a failure-mode list must say what can fail and what catches it. | 1 row in `docs/RUNBOOK.md` per pinned alarm id (D-114, D-115); [failure-modes.md](failure-modes.md) (D-94) | Implemented | `docs/RUNBOOK.md`, `docs/system/failure-modes.md`, AGENTS.md ("Operating")<br>**How we know:** Test: `tests/fitness/alarm-names.fitness.test.ts` "every pinned alarm id has a row in the docs/RUNBOOK.md alarm table"; `tests/doc-drift.test.ts` "names every validate job in the runbook, so none can be quietly dropped from the list". |
| NFR-OPS-11 | A new machine, a target account and a deployment must each have a **check**. | `./scripts/doctor.sh` prints 1 PASS or FAIL line per tool (D-46); `./scripts/deploy-dev.sh --preflight` checks the account read-only (D-67, D-94); `pnpm run smoke` checks a deployment (D-72) | Implemented | `scripts/doctor.sh`, `scripts/deploy-dev.sh`, `scripts/smoke.mjs`<br>**How we know:** Test: `tests/doctor-script.test.ts` "exits 0 on this machine and prints one PASS line per tool"; `tests/deploy-preflight-cli.test.ts` "fails with 3 fix lines for a wrong account, a missing bootstrap and an unavailable base model"; `tests/smoke-script.test.ts` "passes every check and states the budget it spent". Live 11-18: "The deployed API passes the smoke test." (7 of 7). |
| NFR-OPS-12 | A person or agent with no context must be able to **deploy** to the company account from `DEPLOYER.md`. A dev account uses `docs/deploy-dev-from-a-laptop.md`. Human-only steps are marked. | Owner 2026-11-18 (GOAL), D-72 | Partial | `DEPLOYER.md`, `docs/deploy-dev-from-a-laptop.md`<br>**How we know:** Test: `tests/deploy-guide.test.ts` "marks the human-only steps", "names the preflight and deploy flags the script implements". Live 11-18: "The deploy works end to end." (attempt 6). Not yet proven: a deploy by the deployer agent in the company account. |

---

## 11. Status summary

| Area | Implemented | Partial | Planned | Unverified | Total |
|---|---:|---:|---:|---:|---:|
| Quality (`NFR-QUAL`) | 2 | 4 | 3 | 0 | 9 |
| Latency (`NFR-LAT`) | 3 | 0 | 1 | 1 | 5 |
| Freshness (`NFR-FRESH`) | 5 | 1 | 1 | 0 | 7 |
| Scale (`NFR-SCALE`) | 5 | 0 | 0 | 2 | 7 |
| Cost (`NFR-COST`) | 2 | 2 | 1 | 1 | 6 |
| Reliability (`NFR-REL`) | 15 | 0 | 0 | 0 | 15 |
| Security (`NFR-SEC`) | 11 | 3 | 2 | 0 | 16 |
| Observability (`NFR-OBS`) | 8 | 1 | 0 | 0 | 9 |
| Maintainability (`NFR-MAINT`) | 9 | 2 | 0 | 0 | 11 |
| Operations (`NFR-OPS`) | 9 | 3 | 0 | 0 | 12 |
| **Total** | **69** | **16** | **8** | **4** | **97** |

---

## 12. Where non-functional targets are missing or contradictory

| # | Gap | Rows | What closes it | Owner |
|---|---|---|---|---|
| 1 | **No latency target.** `latencyMs` is on every response. An alarm fires at 80 % of the 25 s timeout (20,000 ms, derived). No p50/p95 budget exists. No uptime SLO and no RPO/RTO is an owner decision (D-26), not a gap. | `NFR-LAT-05` | A stated latency budget | Owner |
| 2 | **Cost ceiling not checked against a bill.**<br>The monthly budget trips the kill switch.<br>Production: 263 USD (D-147).<br>Code default: 84 USD (D-178).<br>The daily budget (code default 20 USD) only alerts (D-84).<br>D-147 sizes the budget from an estimate, 0.07 USD a question. | `NFR-COST-04`, `NFR-COST-10` | The first real bill | Owner |
| 3 | **Every quality bar is provisional.**<br>`eval/bars.json` labels itself PLACEHOLDER.<br>ADR-0008 calls the 0.7 grounding threshold uncalibrated.<br>No overall live-eval floor exists.<br>`eval/live-runner.mjs` gates per category on those bars, over 9 sample-corpus cases. | `NFR-QUAL-01`, `NFR-QUAL-02`, `NFR-QUAL-03` | A golden set and measured baselines (ticket 13) | Owner |
| 4 | **No PII or data-classification requirement.**<br>Full query text goes verbatim to the audit log (`/rag/audit-retrieval`, 1 month, `infra/retrieval-stack.ts`).<br>Feedback comments keep a 30-day `ttl`.<br>Conversation turns keep a 24-hour `ttl` (D-180).<br>So 30 days is a default, not a decision.<br>Built: the guardrail masks 6 types of personal data in answers (D-99, D-118, D-125).<br>The audit keeps only a hash of a session id (D-122). | `NFR-SEC-15` | A retention and PII rule for query text and feedback | Owner |
| 5 | **Alarms reach a human only with 1 value set.**<br>Alarms, metric filters, bounded retention and OK-actions exist, with fitness tests.<br>`OpsAlerts` (`infra/ingestion-stack.ts`) gets an email subscription only when `opsAlertEmail` is set.<br>`infra/deployment-config.ts` makes the key required for production.<br>The checked-in value is the placeholder `replace-me@example.invalid`.<br>Until a real address confirms the AWS email, a failure is found later. | `NFR-OBS-05` | A real `opsAlertEmail` and a confirmed subscription | Deployer |
| 6 | **No CI has run.** `.gitlab-ci.yml` defines the validate jobs and the manual production deploy. The pipeline has not run in GitLab. `eval:live` is not a blocking job. | `NFR-MAINT-08`, `FR-EVAL-07` | A first GitLab pipeline run | Owner |
