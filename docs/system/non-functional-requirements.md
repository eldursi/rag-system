# Non-functional requirements

How well the RAG system is required to behave. Same ID scheme and status vocabulary as
[`functional-requirements.md`](functional-requirements.md).

**Every concrete number below is quoted from a file in this repository and cited.** Where no target
exists anywhere in the code or docs, the row says **"No stated target"** — no number has been
invented, inferred, or borrowed from industry practice.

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
| NFR-QUAL-01 | Per-category retrieval/refusal accuracy must meet its bar or the gate fails. | `factual: 0.8`, `exact-identifier: 0.9`, `multi-hop: 0.6`, `refusal: 1.0` | Partial | `eval/bars.json` — the file itself says these are "**PLACEHOLDER** per-category accuracy bars … MUST be calibrated against the real golden set + measured baselines before they gate launch" |
| NFR-QUAL-02 | End-to-end pass rate against a deployed `/query` must meet an overall floor. | `EVAL_BAR` default **0.8** (80 %) | Implemented | `eval/run_live_eval.mjs` (`const BAR = Number(process.env.EVAL_BAR ?? '0.8')`; `process.exit(rate >= BAR ? 0 : 1)`) |
| NFR-QUAL-03 | Contextual grounding must block answers below a grounding threshold. | **0.7** (`GROUNDING` filter, `action: BLOCK`) | Partial | `infra/constructs/query-api-construct.ts`; explicitly **uncalibrated** — "Guardrail threshold (0.7) uncalibrated; refusal is non-deterministic on borderline queries" (ADR-0008) |
| NFR-QUAL-04 | Refusal of out-of-corpus questions must be **deterministic** across repeated runs. | `eval:live` **9/9 = 100 %**, refusal category **2/2 across runs**; revenue case refuses **3/3** | Implemented | `docs/archive/PROJECT-PLAN.md` Epic E, `docs/14_rag_quality_roadmap.md` R1, ADR-0008 amendment (2026-07-28) |
| NFR-QUAL-05 | Retrieval breadth (top-k) must be tunable without a redeploy. | Default **12**; roadmap target **20–40** | Partial | `src/adapters/bedrock/s3-vectors-retrieval.ts` (`DEFAULT_NUMBER_OF_RESULTS = 12`), `infra/constructs/query-api-construct.ts` (`--context numberOfResults=…`); the 20–40 move is roadmap R3, not shipped (`docs/14_rag_quality_roadmap.md`) |
| NFR-QUAL-06 | Context precision, context recall, faithfulness and answer relevancy must be measured. | **No stated target** (metrics named, no numbers) | Planned | `docs/14_rag_quality_roadmap.md` R5, `eval/README.md` ("deferred to the judge layer") |
| NFR-QUAL-07 | Abstention (refusal precision/recall on out-of-corpus queries) must be measured. | **No stated target** | Planned | `docs/14_rag_quality_roadmap.md` R5 |
| NFR-QUAL-08 | A retrieval-score floor must **not** be used to decide answerability. | Measured overlap: in-corpus top-1 **0.588–0.882**, out-of-corpus **0.516–0.631** ("Q3 revenue" scored **0.631**, above an in-corpus query at **0.588**) | Implemented (as a negative constraint) | ADR-0008 amendment, `docs/14_rag_quality_roadmap.md` R1 — a score gate was measured and rejected; the answerability judge replaced it |
| NFR-QUAL-09 | Answer quality must be gated before **org-wide** rollout by a calibrated eval harness. | **No stated numeric bar** (the bars in NFR-QUAL-01 are placeholders) | Planned | ADR-0002 (the eval harness still gates org-wide rollout), `docs/archive/15_production_readiness.md` ("Evaluation harness 🔴") |
| NFR-QUAL-10 | Cutover from the legacy engine is decided by a **~30-question side-by-side spot check** with an owner go/no-go, not a measured bake-off. | **~30 questions**, owner judgement | Planned | ADR-0017, `CONTEXT.md` ("Cutover spot check"), `docs/archive/15_production_readiness.md` Phase 5 |

> **Known quality handicaps, accepted by ADR, not defects to fix:** semantic-only retrieval (no
> hybrid/BM25 — blocked by the S3 Vectors store), no Bedrock reranker in eu-west-1, and no managed
> multi-hop on this engine. All three are recorded as accepted risks in ADR-0015/0017 and ranked as
> the top gap in `docs/archive/16_aws_architecture_review.md`.

---

## 2. Latency (`NFR-LAT`)

| ID | Requirement | Stated target | Status | Source |
|---|---|---|---|---|
| NFR-LAT-01 | A `/query` request must complete within the serving timeout; beyond it the caller gets a timeout status. | Query Lambda timeout **25 s**, deliberately below API Gateway's integration timeout so the application returns its own typed error with a `traceId` and an audit record rather than an uncorrelatable gateway 504 ([D-33](../decision-log.md#d-33)) | Implemented | `infra/constructs/query-api-construct.ts` (`const queryTimeout = Duration.seconds(25)`) |
| NFR-LAT-02 | p95 query latency approaching the timeout must alarm before users see 504s. | Alarm at **80 % of the query timeout = 20 000 ms**, p95 over a 5-minute period. The threshold is derived from the timeout constant, so it tracks automatically | Implemented | `infra/constructs/query-api-construct.ts` (`threshold: queryTimeout.toMilliseconds() * 0.8`), `tests/fitness/observability.fitness.test.ts` |
| NFR-LAT-03 | The live Jira overlay must be time-boxed so a Jira outage cannot stall an answer. | Not applicable: the Jira live tier is deleted. | Removed (D-47) | [D-47](../decision-log.md#d-47), `tests/no-live-tier.test.ts` |
| NFR-LAT-04 | The query console UI Lambda must respond promptly. | **10 s** timeout, 128 MB | Implemented | `infra/constructs/query-api-construct.ts` (`UiFn`) |
| NFR-LAT-05 | A user-facing end-to-end latency budget for `/query`. | **No stated target** — `latencyMs` is measured and returned on every response, but no budget/SLO exists anywhere in the repo | Unverified | `src/modules/serving/handler.ts` (measures), `scripts/smoke.mjs` (asserts presence, not a bound) |
| NFR-LAT-06 | Added retrieval stages must not silently multiply latency and cost. | **No stated target**; roadmap warns each stage "multiplies model calls (decomposition + wide-retrieve + judge can be 3-5 calls)" | Planned | `docs/14_rag_quality_roadmap.md` R9 |

---

## 3. Freshness & ingestion timeliness (`NFR-FRESH`)

| ID | Requirement | Stated target | Status | Source |
|---|---|---|---|---|
| NFR-FRESH-01 | Source content must be re-synced at least twice a day, so one missed run cannot push the index past the 48-hour stale warning (`indexWarnAfterHours`, D-75). | 1 EventBridge Scheduler schedule starts ExportAll at **03:00 and 15:00 UTC** (`SYNC_SCHEDULE_HOURS_UTC = [3, 15]`); ExportAll and IngestAll are the single sync owner, and the exporters have no schedule of their own (design 69, D-133) | Implemented | `infra/constructs/sync-timing.ts`, `infra/constructs/export-all-construct.ts` |
| NFR-FRESH-02 | Two sync runs must not write the same source concurrently. | Per-source lock (`lock#<source>`), held in turn by `export#<run>` and `ingest#<run>`; machine timeouts **24 h**, lock expiry **24 h 30 min** (`SOURCE_LOCK`); ingestion-job poll every **60 s**; on an unknown job outcome IngestAll alerts and keeps the hold (D-134) | Implemented | `infra/constructs/sync-timing.ts`, `infra/constructs/ingest-all-construct.ts`, `ingestion/common/lease.py`, [D-28](../decision-log.md#d-28) |
| NFR-FRESH-04 | A source watermark may only be recorded from a run that read its source completely. | Exporter reports `exportComplete`; the branch withholds the watermark, alerts, and lets the source age out otherwise | Implemented | `ingestion/gitlab_export/handler.py`, `infra/constructs/ingest-all-construct.ts`, [D-27](../decision-log.md#d-27) |
| NFR-FRESH-05 | A stale or partial index must answer and say so; it must not refuse. Only the operator pause blocks. | `index: { updatedAt, stale, partial }` on every answer and Refusal; `stale` when the oldest Source Watermark is `null` or older than `indexWarnAfterHours` (default **48**). The 28-hour refusal is removed. | Implemented (backend); UI rendering is ticket 10 | [D-75](../decision-log.md#d-75), `contracts/query-response.contract.json` (`indexFields`), `tests/fitness/sync-cadence.fitness.test.ts` |
| NFR-FRESH-03 | A **freshness SLO** (maximum acceptable staleness between a source edit and it being retrievable) must exist. | **No stated target** — the domain model *calls for* "delete/rename canary tests per source, a **freshness SLO**, and an app-side stale-source denylist", but names no number | Planned | `docs/04_domain_model.md` (I1 commentary) |
| NFR-FRESH-04 | Answers must expose the freshness of each cited source so staleness is visible to the reader. | `modified_at` (epoch seconds) on every citation | Implemented | `ingestion/common/metadata.py`, `src/modules/answering/answer-policy.ts`, `frontend/packages/rag-chat-core/src/types.ts` |
| NFR-FRESH-05 | Deletion lag in the managed sync is **not** guaranteed by this system. | Explicit non-guarantee — "whether the managed KB re-parses/re-embeds, and how fast a delete stops being cited, is the connector's behaviour, not ours to guarantee" | Implemented (as a documented limit) | `docs/04_domain_model.md` (I1) |

---

## 4. Throughput, scale & limits (`NFR-SCALE`)

| ID | Requirement | Stated target | Status | Source |
|---|---|---|---|---|
| NFR-SCALE-01 | The API must throttle abusive/runaway traffic before it reaches a paid path. | **20 req/s** steady, **40** burst (API Gateway stage throttle) | Implemented | `infra/constructs/query-api-construct.ts` (`throttlingRateLimit ?? 20`, `throttlingBurstLimit ?? 40`) |
| NFR-SCALE-02 | Query-Lambda concurrency must be bounded to cap blast radius and downstream load. | **20** reserved concurrent executions | Implemented | `infra/constructs/query-api-construct.ts` (`reservedConcurrentExecutions: props.reservedConcurrency ?? 20`) |
| NFR-SCALE-03 | Total org-wide agentic query volume must be capped daily. | Day-one cap default **10/UTC day**. It is deliberately conservative while token cost is measured, and is a shared hard ceiling rather than per-caller fairness. | Implemented | `infra/config.ts` (`DEFAULT_DAILY_CAP = 10`), ADR-0007 |
| NFR-SCALE-04 | Request inputs must be bounded. | query `text` **≤ 4000 chars** at the edge (the contextual-grounding check sees at most the first **1 000**, clamped in the adapter - [D-32](../decision-log.md#d-32)); idempotency key **≤ 256 chars**; feedback `comment` **≤ 2000 chars**; feedback `traceId` **≤ 256 chars** | Implemented | `src/adapters/serving/lambda-handler.ts` (`MAX_QUERY_CHARS`), `src/modules/serving/feedback-handler.ts` (`MAX_COMMENT_CHARS`, `MAX_TRACE_ID_CHARS`) |
| NFR-SCALE-05 | Per-vector metadata must fit the store's caps. | Binding cap for this architecture is the **Bedrock-KB-on-S3-Vectors** limit: **1 KB custom metadata (filterable + non-filterable) / 35 keys** per vector. The raw S3 Vectors service caps (2 KB filterable / 40 KB total / 50 keys / ≤10 non-filterable) are looser and do NOT bind here - see the D-25 amendment | Unverified - not measured against a real corpus | `docs/decision-log.md` D-25, `infra/constructs/s3-vectors-kb-construct.ts` (KB-native keys made `nonFilterable`), `CLAUDE.md` |
| NFR-SCALE-06 | Target corpus size / document count / QPS the system must sustain. | **No stated target** for corpus size or QPS. The only volume figure anywhere is the cost model's **11,000 queries/month**. The company corpus is about 960 GitLab projects and 127 Confluence spaces (D-121). **Known limit:** a first GitLab sync of about 960 projects does not finish today, because the old `run_sync` (deleted in D-135) listed every project before its first time check and saves nothing (ticket 69, design v4, not built). | Unverified | ADR-0004, ADR-0006 (`docs/adr/0006-…md`); `ingestion/common/engine.py` (`export_batch`); `.scratch/architecture-review-2026-11/design-69-sync-shape-c-v4.md` section 2.1 |
| NFR-SCALE-07 | The chosen vector store is positioned for this traffic profile, not high-QPS. | AWS positions S3 Vectors for "serverless / cost-optimized / internal knowledge base, **low-QPS**" — "*exactly* our profile" | Implemented (as a design constraint) | `docs/archive/16_aws_architecture_review.md` |

---

## 5. Cost (`NFR-COST`)

| ID | Requirement | Stated target | Status | Source |
|---|---|---|---|---|
| NFR-COST-01 | Cost per query must stay within the budget-derived ceiling. | **£600 ≈ $760/month** budget at **11,000 queries/month** ⇒ **~$0.069/query ceiling** | Unverified | ADR-0004, ADR-0006 — no bill has ever been reconciled |
| NFR-COST-02 | Expected per-query cost on the `MANAGED` path. | **~$0.006/query** (assumes ≈2 underlying retrieves) ⇒ **≈$66/month** + storage | Unverified | ADR-0006, ADR-0007 — explicitly "a working estimate"; ADR-0011 requires reconciliation against a real bill |
| NFR-COST-03 | `CUSTOM`-mode cost reference points. | `CUSTOM`+Sonnet **≈$748/month**, `CUSTOM`+Haiku **≈$121/month**, ≈**$0.068/query** on Sonnet | Unverified | ADR-0006, ADR-0007 |
| NFR-COST-04 | A spend ceiling must trip the kill-switch automatically. | Monthly budget, code default **50 USD/month**, trips it; the daily budget (default **20 USD/day**) only alerts (D-84). ADR-0007 originally stated **~£40/day (≈2× expected)** | Partial | `infra/constructs/cost-control-construct.ts` (`props.monthlyBudgetUsd ?? 50`, `props.dailyBudgetUsd ?? 20`), ADR-0007 D-84 amendment — **neither default is calibrated against a real bill** (see gaps) |
| NFR-COST-05 | Cost accounting must be **org-wide only** — no per-team attribution, tagging, or counters. | Hard constraint | Implemented | ADR-0005, ADR-0007, `src/adapters/dynamo/dynamo-cost-guard.ts` (no team dimension), `AGENTS.md` rule 6 |
| NFR-COST-06 | Unchanged documents must never be re-embedded (embedding cost control). | Invariant I1 — write only on real content change | Implemented | `ingestion/gitlab_export/manifest.py`, `ingestion/tests/test_manifest.py` |
| NFR-COST-08 | The exact-identifier tier must incur **no generation spend**. | Not applicable: the exact lane is removed. Every question is generated and consumes one unit of the daily cap; an exact hit only adds a `related` link. | Removed (D-53) | [D-53](../decision-log.md#d-53), `src/modules/router/router.ts` |
| NFR-COST-09 | Cost per ingested document / per GB indexed. | **No stated target** | Unverified | — |
| NFR-COST-10 | Estimates must be reconciled against the **first real bill** before budget approval. | Required, not done | Planned | ADR-0006, ADR-0011, `docs/archive/PROJECT-PLAN.md` Epic H item 8 (`BLOCKED` — "needs a real deploy + bill"), `docs/archive/15_production_readiness.md` ("Cost reconciliation 🔴") |

---

## 6. Availability, reliability & failure modes (`NFR-REL`)

| ID | Requirement | Stated target | Status | Source |
|---|---|---|---|---|
| NFR-REL-01 | Service availability / uptime SLO. | **No stated target** | Unverified | No SLO/SLA statement found in `docs/`, `README.md`, `AGENTS.md`, or `docs/RUNBOOK.md` |
| NFR-REL-02 | RPO / RTO / disaster-recovery posture. | **No stated target** — recorded as an open gap: "Single-region (eu-west-1 invariant); no DR/backup story yet" | Planned | `docs/archive/15_production_readiness.md` ("Reliability / DR 🔴"), `docs/archive/16_aws_architecture_review.md` gap #6 |
| NFR-REL-03 | All serving resources must live in a single region. | **eu-west-1 only**, asserted on every stack | Implemented | `AGENTS.md` rule 1, `infra/config.ts` (`ENV`), `tests/fitness/region.fitness.test.ts` ("every stack in the app is eu-west-1") |
| NFR-REL-04 | Generation must survive a single-region model outage. | `eu.` cross-region inference profile (routes across EU regions) | Implemented | `src/compose.ts` / `infra/retrieval-stack.ts` (`modelArn` = `eu.` profile ARN), `docs/archive/16_aws_architecture_review.md` ("exactly the resilience pattern AWS recommends") |
| NFR-REL-05 | Errors must never be thrown across module boundaries; every failure is a typed `Result`. | Hard invariant | Implemented | `src/core/result/result.ts`, `AGENTS.md` rule 4, `tests/fitness/no-aws-in-core.fitness.test.ts`, `src/modules/serving/handler.ts` (`assertNever` on the error union) |
| NFR-REL-06 | Degradations must be **observable, never silent**. | `degraded` is always `false` since the exact fail-soft path is gone (D-53) and `liveDegraded` is deleted (D-47). A stale or partial index shows in `index.stale` / `index.partial` (D-75). Every other failure is a typed error with a `kind`, a status and an audit record. | Implemented | `src/modules/router/router.ts`, `src/modules/serving/handler.ts`, `src/modules/router/router.test.ts` |
| NFR-REL-07 | Fail-soft only on **transient** failures; permanent/contract failures must surface. | `retrieval/timeout` and `retrieval/backend-unavailable` degrade; `retrieval/invalid-query` and `retrieval/permanent` surface | Implemented | `src/modules/router/router.ts`, `src/modules/router/router.test.ts` |
| NFR-REL-08 | The answerability judge must **fail open** so a judge outage never refuses good answers. | Fail-open by design | Implemented | `src/modules/answering/answer-policy.ts`, ADR-0008 amendment |
| NFR-REL-09 | Audit writes must fail **closed** on the answered path and **best-effort** on edge-rejected requests. | Asymmetric by design ("a flood of malformed requests must not amplify into an outage") | Implemented | `src/modules/serving/handler.ts`, `src/adapters/serving/lambda-handler.ts` + tests |
| NFR-REL-10 | Ingestion must be crash-safe and at-least-once: mutations precede the manifest write, so a mid-run failure re-attempts next run. | Idempotent puts/deletes | Implemented | `ingestion/common/engine.py`, `ingestion/tests/` |
| NFR-REL-11 | Failed asynchronous sync runs must be retained for inspection and retry. | The sync schedule DLQ, **14-day** retention, with a DLQ-visible alarm; the exporters run synchronously and have no DLQ (D-135) | Implemented | `infra/constructs/export-all-construct.ts` (`ScheduleDlq`), `tests/fitness/sync-alarms.fitness.test.ts` |
| NFR-REL-12 | Ingestion-job starts must be retry-safe and throttle-tolerant. | Deterministic per-execution `ClientToken` (SHA-256 of the owner and the source); **3 retries**, 10 s interval, backoff 2, on `BedrockAgent.ThrottlingException` (`START_JOB_THROTTLE_RETRY`) | Implemented | `infra/constructs/ingest-all-construct.ts`, `infra/constructs/sync-timing.ts` |
| NFR-REL-13 | Misconfiguration must fail **fast at cold start**, not as a runtime 502. | Required env vars and positive-integer validation throw at compose time; `MODEL_ARN` absent ⇒ cold-start failure rather than a fabricated ARN | Implemented | `src/compose.ts`, `src/compose.test.ts`, `ingestion/*/config.py`, `infra/retrieval-stack.ts` |
| NFR-REL-14 | Ingestion Lambdas must be bounded in wall-clock time. | GitLab export **15 min**, Confluence export **15 min** (512 MB default memory); each sync machine **24 h** (a backstop); no in-Lambda time budget (design 69 D5, D-133) | Implemented | `infra/constructs/ingestion-construct.ts`, `infra/constructs/confluence-ingestion-construct.ts`, `infra/constructs/python-export-lambda.ts` |
| NFR-REL-15 | Known operational failure modes must be documented with a recovery procedure. | KB/index parameters are **create-once** — a change forces empty-index → `cdk destroy` → redeploy (D-22); a custom generation prompt without `$output_format_instructions$` **breaks citations** so every answer refuses (D-23) | Implemented | `docs/RUNBOOK.md` §"Known operational caveats", `docs/decision-log.md` |

---

## 7. Security, access & data protection (`NFR-SEC`)

| ID | Requirement | Stated target | Status | Source |
|---|---|---|---|---|
| NFR-SEC-01 | `/query` and `/feedback` are public and unauthenticated; the IP allowlist is removed. The accepted risk is stated as a confidentiality risk. | Owner decision (D-48, ADR-0019) | Implemented | `infra/constructs/query-api-construct.ts`, `tests/fitness/query-api.fitness.test.ts`, `src/adapters/serving/lambda-handler.ts` |
| NFR-SEC-02 | The REST API has no resource policy and no `allowedCidrs` key remains. | Pinned by a fitness test | Implemented | `tests/fitness/query-api.fitness.test.ts` |
| NFR-SEC-04 | Per-user authentication/authorization (SSO). | **Deliberately absent in MVP.** Accepted risk: "no per-user audit/revocation/throttling/ACL enforcement" | Implemented (as an accepted-risk decision) | ADR-0009, ADR-0019, `docs/archive/PROJECT-PLAN.md` S2 ("needs a new ADR to change") |
| NFR-SEC-05 | Document-level ACLs / source-permission mirroring. | **Deliberately absent.** Mitigated by indexing only employee-readable, owner-approved content | Partial | ADR-0010; the technical allowlist is enforced (`ingestion/*/config.py`) but **source-owner attestations are not recorded** (`docs/archive/15_production_readiness.md`) |
| NFR-SEC-06 | Tenant isolation. | **Not applicable by design** — one internal org-wide corpus, no tenant concept anywhere in the model | Implemented (as a scope decision) | `CONTEXT.md`, ADR-0005 (org-wide only), ADR-0010 |
| NFR-SEC-07 | Credentials must live in Secrets Manager; only ARNs in environment variables, fetched at runtime. | Required | Partial | `infra/ingestion-stack.ts` (`GitlabToken`, `ConfluenceToken` secrets), `docs/17_secrets_and_tokens.md`, security review in `docs/archive/15_production_readiness.md` ("secrets (ARNs only, fetched at runtime) … confirmed clean"). The Jira token exception is gone with the Jira live tier (D-47). |
| NFR-SEC-08 | Corpus storage must be private, encrypted, and TLS-enforced. | `BLOCK_ALL` public access, `S3_MANAGED` encryption, `enforceSSL: true`; static sites via CloudFront OAC | Implemented | `infra/ingestion-stack.ts`, `infra/constructs/static-site-construct.ts`, `tests/fitness/wiring.fitness.test.ts` ("creates a private, encrypted corpus bucket") |
| NFR-SEC-09 | Customer-managed KMS keys for corpus and KB. | Recommended by the AWS SRA; **not adopted** | Planned | `docs/archive/16_aws_architecture_review.md` gap #7, `docs/archive/15_production_readiness.md` Phase 4 item 12 |
| NFR-SEC-10 | Private network path (VPC endpoints / PrivateLink) to Bedrock and the KB. | **Not implemented** — the public API has no network boundary (ADR-0019) | Planned | `docs/archive/16_aws_architecture_review.md` gap #3 ("Network security ❌"), `docs/archive/15_production_readiness.md` Phase 4 item 12 |
| NFR-SEC-11 | IAM grants must be least-privilege and scoped to named resources. | KB service role and query-Lambda grants scoped to the KB ARN, guardrail ARN, and model/profile ARNs | Partial | `infra/constructs/query-api-construct.ts`, `tests/fitness/query-api-iam.fitness.test.ts`; two documented exceptions — `bedrock:Rerank` must be granted on `*` (no resource type, Converse path only, D-100), and the **deploy role is still admin-broad** (`docs/archive/15_production_readiness.md`) |
| NFR-SEC-12 | Input must be validated and bounded at the edge; the console must be injection-safe. | Security review (2026-07-29) found **no HIGH/MEDIUM** findings; 3 LOW defence-in-depth items, one fixed | Implemented | `docs/archive/15_production_readiness.md` ("Security review 🟢"), `src/adapters/serving/lambda-handler.ts`, `infra/ui/handler.mjs` (escaping + CSP) |
| NFR-SEC-13 | Browser origins are an explicit list (`allowedOrigins`); CORS is a read control, not access control. | Documented justification | Implemented | `infra/constructs/query-api-construct.ts`, `src/adapters/serving/lambda-handler.ts` |
| NFR-SEC-14 | Audit records must be retained long enough to serve as the ADR-0009 no-SSO substitute. | Audit log group retention **1 year**; operational log groups **1 month** | Implemented | `infra/retrieval-stack.ts` (`RetentionDays.ONE_YEAR`), `infra/constructs/log-retention.ts` (`ONE_MONTH` default), `tests/fitness/observability.fitness.test.ts` |
| NFR-SEC-15 | PII handling — detection, redaction, minimisation, or retention policy for personal data in the corpus, in query text, or in feedback comments. | **No stated policy target.** Built: the input-output guardrail masks 6 types of personal data in answers, and not names, emails, phones or usernames (D-99, D-118, D-125; D-125 not deployed as of 2026-11-19); the audit record keeps only a SHA-256 of a conversation session id (D-122). Not covered: the full query text is written verbatim to the 1-month audit log, and feedback comments are stored for 30 days | Partial | `infra/constructs/query-api-construct.ts` (`OUTPUT_PII_ENTITIES`), `tests/fitness/guardrail-version.fitness.test.ts` (D-118 block, D-125 tests), `src/modules/serving/session-binding.ts` (`sessionHash`), `src/modules/serving/handler.ts` (`queryText` in the audit record), `docs/system/data-flow-inventory.md` |
| NFR-SEC-16 | Data residency. | Storage stays in eu-west-1. Model calls may use `eu.` cross-region inference profiles, which keep prompts inside the EU geography; any other prefix is refused at synth and in the reviewed production config (`assertEuModelArn`). Settled by the owner. | Implemented | [D-45](../decision-log.md#d-45), `infra/config.ts` (`assertEuModelArn`), ADR-0015 amendment |
| NFR-SEC-17 | Guardrails scope: the grounding guardrail does contextual grounding only, block/allow; prompt-attack, content and PII policies live in the separate in-call input-output guardrail (D-99). | Explicit constraint | Implemented | D-49, D-99, D-118, ADR-0008, `infra/constructs/query-api-construct.ts` (the grounding guardrail sets only `contextualGroundingPolicyConfig`; `InputOutputGuardrail` sets the content and PII policies, with no grounding filter) |

---

## 8. Observability (`NFR-OBS`)

| ID | Requirement | Stated target | Status | Source |
|---|---|---|---|---|
| NFR-OBS-01 | Every response must be correlatable to server-side logs. | `traceId` on every `/query` response **and** on the audit record (API Gateway request id, or a minted UUID) | Implemented | `src/modules/serving/handler.ts`, `src/adapters/serving/lambda-handler.ts`, `scripts/smoke.mjs` |
| NFR-OBS-02 | Serving health must alarm on defined thresholds. | API 5xx **≥5 / 5 min**; query-Lambda errors **≥5 / 5 min**; Lambda throttles **≥1 / 5 min**; p95 duration **≥24 000 ms / 5 min**; circuit-breaker errors **≥1 / 5 min** | Implemented | `infra/constructs/query-api-construct.ts`, `infra/constructs/cost-control-construct.ts`, `tests/fitness/observability.fitness.test.ts` |
| NFR-OBS-03 | Ingestion health must alarm. | Every exporter's `Errors` and `Duration` alarmed; each sync machine's failed, timed-out and aborted executions alarmed (6 h period); the schedule DLQ alarmed; KB **`number_of_resources_failed > 0`** metric-filter alarm on the ingestion observability logs | Implemented | `infra/constructs/python-export-lambda.ts`, `infra/constructs/ops-alarm.ts`, `infra/constructs/export-all-construct.ts`, `infra/constructs/s3-vectors-kb-construct.ts`, `tests/fitness/observability.fitness.test.ts`; live-verified per `docs/archive/plans/features-today.md` |
| NFR-OBS-04 | Alarms must notify on **breach and recovery** through one shared ops topic. | `addAlarmAction` + `addOkAction`; single `OpsAlerts` topic shared across both stacks; missing data treated as not-breaching | Implemented | `infra/constructs/ops-alarm.ts`, `infra/ingestion-stack.ts`, `tests/fitness/observability.fitness.test.ts` ("IngestionStack … owns the single shared ops topic") |
| NFR-OBS-05 | Someone must actually receive the alerts. | **Not met in the repo** — the synthesized stack declares the topic with **no subscriptions**, so nothing in this repository routes these alarms to a human. Live subscriber state was not queried, so a manually added subscription cannot be ruled out | Partial | `docs/archive/15_production_readiness.md` ("Observability 🟡"; "no subscriber yet [OWNER]"), `infra/ingestion-stack.ts` ("No subscriptions yet - the owner wires email/Slack") |
| NFR-OBS-06 | Every explicit log group must carry bounded retention (no never-expire groups). | Enforced by a fitness test across the new stacks | Implemented | `infra/constructs/log-retention.ts`, `tests/fitness/observability.fitness.test.ts` ("every explicit log group carries bounded retention", "every Lambda in RetrievalStack routes to an explicit (bounded-retention) log group") |
| NFR-OBS-07 | Refusals must be logged with their block trace for later threshold tuning. | Required by ADR-0008 ("log every block with its `traceEvent`") | Implemented | `src/modules/answering/answer-policy.ts` (carries `trace`), `src/modules/serving/handler.ts` (writes `trace` on refusals) |
| NFR-OBS-08 | Answer-usage telemetry must be visible to the caller. | `contextUsagePercent` (cited ÷ retrieved passages) and `lane` on every answer | Implemented | `src/modules/serving/handler.ts`, `src/modules/serving/handler.test.ts` |
| NFR-OBS-09 | Operational dashboards / metric views. | **No stated target** — no dashboard construct or definition found | Unverified | No `Dashboard` construct exists under `infra/` |

---

## 9. Maintainability & testability (`NFR-MAINT`)

| ID | Requirement | Stated target | Status | Source |
|---|---|---|---|---|
| NFR-MAINT-01 | No AWS SDK may be imported in `src/core/**` or `src/modules/**`; AWS lives only in `src/adapters/**` and `infra/**`. | Hard invariant, enforced by ESLint **and** a fitness test | Implemented | `AGENTS.md` rule 3, `eslint.config.mjs` (`no-restricted-imports`), `tests/fitness/no-aws-in-core.fitness.test.ts` |
| NFR-MAINT-02 | Every external-boundary port must have one production adapter **and** one fake; a port counts as a real seam only with ≥2 production adapters. | Hard invariant (ADR-0012) | Implemented | `tests/fitness/adapters.fitness.test.ts` ("every port has a fake test double", "AnswerGenerationPort is a real seam: 2 production adapters"), `src/adapters/fake/` |
| NFR-MAINT-03 | Architecture rules must be executable, not prose. | **16 fitness suites** in `tests/fitness/` (region, stack ownership, wiring, adapters, observability, query-API shape and IAM, agent iteration bounds, no-AWS-in-core, sync alarms and cadence, env and response contracts, and others) | Implemented | `tests/fitness/*.fitness.test.ts`; "Treat `*.fitness.test.ts` as architecture guardrails … do not weaken tests to pass" (`AGENTS.md` rule 9) |
| NFR-MAINT-04 | A single green checkpoint must gate every change. | `pnpm run check` = `typecheck` → `lint` → `lint:mermaid` → `test` → `eval:gate:test` → `synth`; plus `cd ingestion && python3 -m unittest discover -s tests -t .` | Implemented | `package.json`, `AGENTS.md` |
| NFR-MAINT-05 | The application layer must be runnable end to end with **zero AWS** (fakes only). | `createFakeRouter()` wires the whole query path on fakes | Implemented | `src/compose.ts`, `src/compose.test.ts` |
| NFR-MAINT-06 | Python ingestion tests must run with **no AWS calls and no third-party test dependencies**. | stdlib `unittest` + in-memory fakes | Implemented | `ingestion/tests/fakes.py`, `ingestion/README.md`, `eval/tests/test_scoring.py` |
| NFR-MAINT-07 | Dependencies are added only when they remove more code than they add or do platform work; no `langchain`/`langgraph`. | ADR-0014 library strategy | Implemented | ADR-0014, `package.json` (CDK, vitest, tsx, AWS SDK only) |
| NFR-MAINT-08 | Continuous integration must run the green checkpoint on every change. | **Not met** — `.gitlab-ci.yml` is validate-only and "this repo is hosted on GitHub, which does **not** run `.gitlab-ci.yml` — there is no active CI here yet" | Planned | `README.md` §CI, `.gitlab-ci.yml`, `docs/archive/15_production_readiness.md` ("CI/CD 🔴") |
| NFR-MAINT-09 | Decisions must be recorded as ADRs (or numbered `D-#` log entries) and kept in sync with the prose docs and glossary. | 19 ADRs + a numbered decision log; ADRs override prose on conflict | Implemented | `docs/adr/` (19 files), `docs/decision-log.md`, `AGENTS.md` |

---

## 10. Operational constraints (`NFR-OPS`)

| ID | Requirement | Stated target | Status | Source |
|---|---|---|---|---|
| NFR-OPS-01 | Every stack must deploy to **eu-west-1** and fail fast if pinned elsewhere. | Hard invariant, asserted in each stack constructor **and** by a fitness test | Implemented | `infra/app.ts`, `infra/ingestion-stack.ts`, `infra/retrieval-stack.ts`, `tests/fitness/region.fitness.test.ts` |
| NFR-OPS-02 | Production stacks must resist accidental destruction. | `--context env=prod` ⇒ `RemovalPolicy.RETAIN` + CloudFormation `terminationProtection` | Implemented | `infra/app.ts` (`buildApp`), `infra/ingestion-stack.ts`, `infra/retrieval-stack.ts` |
| NFR-OPS-03 | Every deploy must supply the model ARN; the default must fail fast. | `--context modelArn=<eu. profile ARN>` on every `RagRetrievalStack` deploy | Implemented | `README.md` §Deploy, `docs/deploy-dev-from-a-laptop.md`, `infra/retrieval-stack.ts` |
| NFR-OPS-04 | Model IDs must never be invented; a missing `MODEL_ARN` must fail at cold start rather than call a fabricated ARN. | Hard working-agreement rule | Implemented | `infra/constructs/query-api-construct.ts`, `src/compose.ts`, `AGENTS.md` rule 2 |
| NFR-OPS-05 | Generation must run on a model the owner approves, set as configuration and inside the EU geography. | `modelArn` (and optional `answerabilityModelArn`) from CDK context; `scripts/deploy-dev.sh` defaults to the `eu.` Claude Sonnet 4.5 profile, which AWS now lists as Legacy. Haiku 4.5 is the intended cheaper model and its model access is **not enabled**. **Open, owner: choose the production model** (D-52). | Partial | [D-45](../decision-log.md#d-45), [D-52](../decision-log.md#d-52), `scripts/deploy-dev.sh`, `docs/archive/15_production_readiness.md` ("Model access 🟡") |
| NFR-OPS-06 | Laptops deploy **dev only**; production goes through CI behind a manual-approval gate showing `cdk diff`. | Hard rule | Planned | `AGENTS.md` (Deploying); the prod deploy stage is commented out (`docs/archive/15_production_readiness.md`) |
| NFR-OPS-07 | An operator must be able to stop all spend within minutes. | Kill-switch engage/reset documented as two CLI commands | Implemented | `docs/RUNBOOK.md` §"Emergency stop"; **a prod kill-switch drill has not been run** (`docs/archive/15_production_readiness.md` Phase 4 item 10) |
| NFR-OPS-08 | The bundled generation prompt `infra/prompts/generation-prompt.txt` must contain `$search_results$` and `$output_format_instructions$`. | A prompt without them drops `retrievedReferences`, so every answer refuses (D-23, D-129); synth and cold start both throw | Implemented | `docs/RUNBOOK.md`, `docs/decision-log.md` D-129, `src/adapters/bedrock/s3-vectors-retrieval.ts` (`loadBundledGenerationPrompt`) |
| NFR-OPS-09 | Changing create-once KB/index parameters requires a maintenance window (empty index → destroy → redeploy). | Operational constraint (D-22) | Implemented | `docs/RUNBOOK.md` §"Known operational caveats", `docs/decision-log.md` D-22 |
| NFR-OPS-10 | Both engines must be able to coexist during cutover without cross-contaminating metrics or resources. | Per-engine `restApiName` (`rag-query-api-<backend>`), separate audit log groups (`/rag/audit` vs `/rag/audit-retrieval`), `Rag*` stack namespacing (D-21) | Implemented | `infra/constructs/query-api-construct.ts`, `infra/retrieval-stack.ts`, `infra/ingestion-stack.ts`, `tests/fitness/observability.fitness.test.ts` |

---

## 11. Status summary

| Area | Implemented | Partial | Planned | Removed | Unverified | Total |
|---|---:|---:|---:|---:|---:|---:|
| Quality (`NFR-QUAL`) | 3 | 3 | 4 | 0 | 0 | 10 |
| Latency (`NFR-LAT`) | 3 | 0 | 1 | 1 | 1 | 6 |
| Freshness (`NFR-FRESH`) | 5 | 0 | 1 | 0 | 0 | 6 |
| Scale (`NFR-SCALE`) | 6 | 0 | 0 | 0 | 1 | 7 |
| Cost (`NFR-COST`) | 3 | 1 | 1 | 1 | 4 | 10 |
| Reliability (`NFR-REL`) | 13 | 0 | 1 | 0 | 1 | 15 |
| Security (`NFR-SEC`) | 10 | 4 | 3 | 0 | 0 | 17 |
| Observability (`NFR-OBS`) | 7 | 1 | 0 | 0 | 1 | 9 |
| Maintainability (`NFR-MAINT`) | 8 | 0 | 1 | 0 | 0 | 9 |
| Operations (`NFR-OPS`) | 8 | 1 | 1 | 0 | 0 | 10 |
| **Total** | **66** | **10** | **13** | **2** | **8** | **99** |

---|---:|---:|---:|---:|---:|
| Quality (`NFR-QUAL`) | 3 | 3 | 4 | 0 | 10 |
| Latency (`NFR-LAT`) | 4 | 0 | 1 | 1 | 6 |
| Freshness (`NFR-FRESH`) | 4 | 0 | 1 | 0 | 5 |
| Scale (`NFR-SCALE`) | 6 | 0 | 0 | 1 | 7 |
| Cost (`NFR-COST`) | 4 | 1 | 1 | 4 | 10 |
| Reliability (`NFR-REL`) | 13 | 0 | 1 | 1 | 15 |
| Security (`NFR-SEC`) | 9 | 4 | 3 | 1 | 17 |
| Observability (`NFR-OBS`) | 7 | 1 | 0 | 1 | 9 |
| Maintainability (`NFR-MAINT`) | 8 | 0 | 1 | 0 | 9 |
| Operations (`NFR-OPS`) | 8 | 1 | 1 | 0 | 10 |
| **Total** | **66** | **10** | **13** | **9** | **98** |

---

## 12. Where non-functional targets are missing or contradictory

1. **Latency and availability have no targets at all.** The system measures `latencyMs` on every response and alarms at 80 % of the query Lambda's **25 s** timeout (threshold 20 000 ms, derived rather than pinned), but there is no p50/p95 latency budget, no uptime SLO, and no RPO/RTO anywhere in the repo (`NFR-LAT-05`, `NFR-REL-01`, `NFR-REL-02`). *(Number corrected 2026-09-24: this said 30 s, which it was until [D-33](../decision-log.md#d-33) cut it to 25 s so the Lambda could not outlive API Gateway's integration timeout. The gap itself is unchanged.)*
2. **The cost ceiling is not calibrated.** Since D-84 the monthly budget (`infra/constructs/cost-control-construct.ts`, default **50 USD/month**) trips the kill-switch and the daily budget (default **20 USD/day**) only alerts; ADR-0007 originally specified **~£40/day (≈2× expected)**. Both defaults wait on a real bill, which has never arrived (`NFR-COST-04`, `NFR-COST-10`).
3. **Every quality bar in the repo is self-declared provisional.** `eval/bars.json` labels itself PLACEHOLDER; the 0.7 grounding threshold is labelled uncalibrated in ADR-0008. The only bar that is actually enforced and non-placeholder is the live-eval overall floor of **0.8** (`eval/run_live_eval.mjs`) — and it runs over 9 sample-corpus cases (`NFR-QUAL-01`, `NFR-QUAL-03`).
4. **No PII or data-classification requirement exists.** Full query text is written verbatim to the audit log, and feedback comments are stored with it. *(Corrected 2026-09-24: this item previously said the audit log kept query text for **a year** and that feedback was retained **indefinitely**. Neither is so — `/rag/audit-retrieval` is created with `RetentionDays.ONE_MONTH` (`infra/retrieval-stack.ts`, and the shared default in `infra/constructs/log-retention.ts`), and the feedback table carries a 30-day `ttl`. The gap is the absent **requirement**, not the retention: nothing states what the retention ought to be, so today's 30 days is a default rather than a decision. Overstating it mattered — P8b's promotion record requires raw-query retention ≤ 30 days, which this item made look unmet when it is met.)* The corpus contains a `security/data-classification.md` sample document, but no requirement governs the system's own handling of personal data (`NFR-SEC-15`). *(Corrected 2026-11-19: answers are now filtered — the input-output guardrail masks 9 types of personal data, not names (D-99, D-118) — and the audit keeps only a hash of a session id (D-122). The missing requirement for query text and feedback stands.)*
5. **Observability is built; whether it reaches a human depends on one unset value.** Alarms, metric filters, bounded retention and OK-actions are all implemented and fitness-tested, and the shared `OpsAlerts` topic (`infra/ingestion-stack.ts`) **does** get an email subscription — but only when `opsAlertEmail` is supplied. `infra/deployment-config.ts` makes it a **required** key, so no sanctioned production deploy can omit it; the value checked in is the non-routable placeholder `replace-me@example.invalid`. Until it is replaced and AWS's subscription-confirmation email is accepted, every reliability guarantee above degrades to "discovered later" (`NFR-OBS-05`). *(Corrected 2026-09-24: this previously said the stack declares the topic with **no subscriptions**, citing `ingestion-stack.ts` — lines that are the region invariant check, not the topic. Synthesising with `opsAlertEmail` produces an `AWS::SNS::Subscription` with protocol `email`. The gap is a placeholder address and an unconfirmed subscription, not a missing capability.)*
6. **No CI enforces any of this.** The green checkpoint (`pnpm run check`) is a local ritual: `.gitlab-ci.yml` is validate-only and the repo lives on GitHub, which does not run it. Neither `run_eval.py` nor `eval:live` is wired to a blocking job (`NFR-MAINT-08`, `FR-EVAL-07`).
