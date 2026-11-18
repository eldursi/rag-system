# RAG system evaluation (2026-11-18)

Scope: the code at `master` (fb66953), plus the uncommitted working tree. Reviewer: Claude (Opus 5.5). No file in the repo was changed.

Evidence labels:
- **[O]** observed: `path:line` or command output from this review.
- **[V]** verified: primary-source URL and a short quote (full list in §8).
- **[I]** inferred: the basis is stated.
- **[U]** unknown: the missing fact is stated.

Local checks run, one at a time [O]:
- `npm run check`: exit 0. Result: "Test Files 65 passed (65)", "Tests 546 passed | 1 todo (547)". `cdk synth` built 5 stacks, including the legacy `RagStack` and `RagWebStack`.
- `ingestion` unittest: "Ran 189 tests … OK".
- `eval` unittest: "Ran 25 tests … OK".
- The green tests say little about answer quality. Several tests pin known defects as intended behaviour (§1, F1).

---

## 1. Verdict (5 lines)

1. The engineering mechanics are good: strict ports/adapters, errors as values, 760 passing tests, fail-closed ingestion. Answer accuracy is unproven and probably poor on real engineering docs.
2. The biggest accuracy defect is in the router. 7 of 8 ordinary questions I tried go to the "exact" lane, which returns a raw 512-token chunk with no LLM ("read/write", "ci/cd", "UTF-8", "EU-WEST-1").
3. Production blockers: freshness refuses everything after 28 h (this contradicts the owner decision), the org-wide cap is 10 questions per day, ingestion re-downloads every file in a 10-minute Lambda, and Confluence parsing drops code blocks, links and table cell boundaries.
4. The redesign spec fixes cost tagging, freshness, sync scale, chunking (GitLab only) and evaluation. It misses the router defect, the Confluence parser, the uncapped exact lane, the duplicate guardrail call, and the risk of a fully public API that serves the whole corpus.
5. Recommendation: fix the router and the evaluation first (both are small). Then do freshness, the cap and sync. Treat "public + unauthenticated" as a data-exposure decision to make again in writing, not only a cost risk.

## 2. Scorecard

| # | Dimension | Score (1–5) | One-line reason |
|---|---|---|---|
| 1 | Accuracy | **2** | Semantic-only search, no reranker, a broken lane classifier, lossy Confluence parsing, and evaluation with 9 cases on a seed corpus |
| 2 | Performance | **3** | Query path fits the 25 s budget at low QPS. Ingestion does not scale past about 4k files. 5–6 sequential calls per question |
| 3 | Requirements | **2** | The requirement docs contradict the code and the owner decisions in at least 8 places. Answer quality has no requirement |
| 4 | Feasibility | **2** | Works in dev on 10 docs. Freshness, cap, sync scale and auth posture block a real go-live |
| 5 | Simplicity | **2** | 2 engines, about 3,300 LOC of switched-off or legacy features, 63 Markdown docs (about 11.5k lines) and a 872-line decision log |
| 6 | Clean architecture | **3** | TypeScript layering is strong and fitness-tested. The retrieval port leaks generation, Python packages cross-import, and the audit store is coupled to availability |
| 7 | Security / cost / observability / ops | **2** | Public no-auth API serves the internal corpus. The budget probably cannot see model spend. No dashboard. No alarm subscribers |

---

## 3. Findings by dimension

Severity: **Critical** blocks correct use, **High** is a likely incident or wrong answers, **Medium** is a material weakness, **Low** is hygiene. Effort: S < 1 day, M 1–5 days, L > 1 week.

### 3.1 Accuracy — score 2

**F1 (Critical): ordinary questions are routed to a lane that returns a raw chunk, not an answer. Effort: S.**
- The classifier sends any query that matches one of 4 regexes to the `exact` tier [O `src/modules/router/classifier.ts:10-15,32-34`].
  - `service-repo` is `/\b[a-z][a-z0-9-]*\/[a-z][a-z0-9-]*\b/`. It matches "read/write", "ci/cd" and "input/output".
  - `jira-key` is `/\b[A-Z][A-Z0-9]+-\d+\b/`. It matches "UTF-8", "HTTP-503" and the "WEST-1" in "EU-WEST-1".
  - `route` matches any `/path`.
- I ran 8 natural questions through `classify` [O, `npx tsx` run]. 7 of 8 went to `exact`. Examples:
  - "How do I configure read/write access…" was classified as `service-repo:read/write`.
  - "Why does the build fail with UTF-8 errors?" was classified as `jira-key:UTF-8`.
  - "What is the on-call policy for EU-WEST-1 outages?" was classified as `jira-key:WEST-1`.
- In the exact lane, a DynamoDB miss is treated as an omission. The router then runs a plain `Retrieve`, and the answer text becomes `passages[0].text` [O `src/modules/router/router.ts:55-57,152-160`].
  - No model writes an answer. The user receives the top 512-token chunk verbatim.
  - The grounding check then compares that chunk with itself, so it always passes [O `answer-policy.ts:70-72`].
  - The answerability judge is skipped on this lane [O `answer-policy.ts:90-91`].
- The test file `classifier-ambiguity.test.ts` pins this behaviour as a "documented v1 limit" [O].
  - AGENTS.md rule 9 says "Make code meet the tests" [O `AGENTS.md`].
  - Together, the test and the rule make the defect hard to fix.
- Recommendation:
  1. Route to `exact` only when the lookup hits.
  2. On a miss, take the normal answer lane.
  3. When the lookup hits, still generate the answer from the exact passage, or return it clearly labelled as a document excerpt.
  4. Tighten the regexes, for example require a known project-key list for Jira keys.

**F2 (High): retrieval is semantic-only, with no reranker, on a corpus full of identifiers. Effort: M–L.**
- A knowledge base on S3 Vectors cannot do hybrid search [V s3-vectors-bedrock-kb: "Semantic search only: S3 Vectors supports semantic search but not hybrid search capabilities"].
- Dense embeddings handle exact tokens poorly: error codes, flag names, CLI flags and version strings [I from how dense retrieval works, and AWS's own hybrid-search rationale, V hybrid-search blog: "keywords help cover specific entities"].
- The exact table covers only identifiers that authors declared in front matter [O `ingestion/gitlab_export/content.py:80-100`]. It does not cover identifiers in body text, or anything in Confluence.
- There is no reranker [O, no rerank code in `src/`].
  - The docs say "No Bedrock reranker is available in eu-west-1" [O `docs/system/architecture.md:344`]. That is true for single-Region use.
  - Amazon Rerank 1.0 and Cohere Rerank 3.5 do run in eu-central-1 [V rerank-supported]. A Frankfurt call keeps data in the EU, so this is an avoidable gap, not a hard handicap.
- Recommendation:
  1. Measure first (F6).
  2. Then compare 2 options:
     - Converse path + Frankfurt rerank (ticket 16/21).
     - A hybrid-capable store: Aurora PostgreSQL / RDS is listed as hybrid-capable [V kb-test-config]. Its scale-to-zero cost profile is **[U]**; check current pricing before you choose.

**F3 (High): Confluence conversion destroys code, tables and links. Effort: S–M.**
- I fed a representative storage-format snippet to `page_text` [O, python run]. The output was `'…Ports\nServicePort\npayments-api8443\nbash\nError PAY-4031 …\nSee for more.'`. It shows 3 defects:
  - Table cells are concatenated with no separator ("payments-api8443"). `td`/`th` are not block tags [O `confluence_export/content.py:29`].
  - The body of the `code` macro (CDATA) is dropped. Only the language parameter "bash" survives.
  - Page links (`ac:link`) are dropped.
- Heading levels are flattened into plain lines, so no structure survives for chunking.
- For an engineering corpus, code blocks and tables hold many of the answers [I].
- Recommendation: treat `th`/`td` as cell separators, emit Markdown tables, and keep `ac:plain-text-body` as fenced code. Add fixture tests.

**F4 (High): chunking is fixed 512-token windows with no heading context. Effort: M (one-way door).**
- The data source uses `FIXED_SIZE` with 512 tokens and 20% overlap [O `infra/constructs/s3-vectors-kb-construct.ts:175-176`].
- Front matter is stripped, and the title lives only in non-filterable metadata [O `content.py:103-107`, `s3-vectors-kb-construct.ts:44-50`]. So a chunk from the middle of a long document has no title and no section path.
- AWS says chunking cannot change after the data source is created [V UpdateDataSource: "You can't change the chunkingConfiguration after you create the data source connector"].
- AWS also advises against hierarchical chunking on S3 Vectors [V kb-chunking: "Hierarchical chunking is not recommended when using S3 vector bucket"].
- Recommendation: pre-split by heading with the heading path prepended, and use no chunking (ticket 17). Extend this to Confluence.

**F5 (Medium): generation settings are implicit, and the grounding check sees only part of a long answer. Effort: S.**
- `RetrieveAndGenerate` is sent with no `inferenceConfig` [O `s3-vectors-retrieval.ts:170-189`]. The KB API supports temperature and `maxTokenCount` [V kb-test-config "textInferenceConfig … temperature, topP, maxTokenCount"].
- The grounding adapter cuts the answer to 5,000 characters [O `guardrails-grounding.ts:80,118`]. The policy still ships the whole answer [O `answer-policy.ts:97`]. Any text past 5,000 characters is never checked.
- Recommendation: set `maxTokenCount` low enough (≈800, ticket 03) that the answer always fits the check. Refuse or trim when the answer is still too long.

**F6 (High): accuracy is not measured. Effort: M (code) + owner time.**
- The golden set has 9 cases on the seed corpus [O `eval/golden_set.json`]. The bars are self-labelled "PLACEHOLDER" [O `eval/bars.json`].
- The scoring checks retrieval hit@k and a refusal flag only, with no judge of answer correctness [O `eval/scoring.py:26-49`].
- The tests themselves show the categories are mislabelled: e3 never reaches the exact lane [O `classifier-ambiguity.test.ts` comments].
- The GenAI Lens calls for a ground-truth dataset for RAG [V genperf01-bp01].
- Bedrock has managed RAG evaluation, both retrieve-only and retrieve-and-generate, with LLM-as-judge [V evaluation-kb]. Its availability in eu-west-1 is **[U]**.
- Recommendation:
  1. Build 100–150 real questions. Include identifiers, tables, code, long documents, out-of-corpus questions and deprecated documents.
  2. Score both retrieval (recall@k on object keys) and answer (faithfulness and correctness by a judge).

**F7 (Medium): `modified_at` is usually missing for GitLab.** It comes only from front-matter dates [O `content.py:161-172`]. As a result, the citation freshness date is mostly empty for GitLab sources. Effort: S (use the commit date from the compare/commits API).

**Likely top causes of wrong or missing answers, in order [I from F1–F7]:**
1. A mis-routed question returns a raw chunk (F1).
2. An identifier or error code in the body is missed by dense search (F2).
3. An answer inside a code block or table was lost at parse time (Confluence, F3), or split across fixed chunks (F4).
4. A long document whose relevant chunk lacks title or heading context does not rank (F4).
5. The question needs 2 documents, but there is a single retrieve pass (decomposition is off) [O `compose.ts:158`].
6. The answer is refused because the grounding threshold of 0.7 is uncalibrated [O `query-api-construct.ts:92`].

### 3.2 Performance — score 3

**F8 (High): ingestion does not scale. Effort: M (ticket 18).**
- The exporter lists the tree and then makes 1 HTTP GET per Markdown file, every run, one at a time [O `gitlab_client.py:118-127,149-158`]. SHA gating saves S3 writes but not API calls.
- The Lambda timeout is 10 minutes [O `infra/constructs/ingestion-construct.ts:85`]. At about 150 ms per call, that is roughly 4,000 files [I].
- GitLab.com quotas apply [V gitlab rate_limits]:
  - 2,000 authenticated requests per minute.
  - Files API: 500 per minute per IP and file path.
  - Raw: 300 per minute per project.
- There is no 429 or `Retry-After` handling [O `gitlab_client.py:82-87`]. A throttled file marks the run incomplete. That withholds the watermark, and 28 h later all answering stops (F10).
- Confluence also fetches all page bodies every run, using v1 offset pagination [O `confluence_client.py:51-84`].

**F9 (Medium): query latency path. Effort: S–M.**
- Hops in front of the Lambda [O `frontend/.../useRagClient.ts:35`, `query-api-construct.ts`]: browser → Backstage backend proxy → API Gateway → Lambda.
- Sequential calls inside the Lambda on the answer lane [O `router.ts:109,205,213`, `answer-policy.ts:72,92`, `handler.ts:280`]:
  1. DynamoDB BatchGet (freshness).
  2. DynamoDB TransactWrite (cap).
  3. `RetrieveAndGenerate`.
  4. `ApplyGuardrail`.
  5. Converse (judge).
  6. CloudWatch `PutLogEvents`.
- Model work per question:
  - 1 query embedding.
  - 1 generation.
  - 2 contextual-grounding evaluations: one in-call via `guardrailConfiguration` [O `s3-vectors-retrieval.ts:118-123`] and one via `ApplyGuardrail`.
  - 1 judge call.
  - That is 5 model inferences, or more with decomposition [O; V kb-test-config "multiple queries"].
- Lambda settings: timeout 25 s, 512 MB, full SDK bundled (1.9 MB) [O `query-api-construct.ts:152-165`, synth output].
- API Gateway REST integration timeout is 29 s by default. Regional APIs can raise it [V api-gateway limits].
- Node.js cannot use SnapStart. Provisioned concurrency is AWS's answer to cold starts [V snapstart].
- p95 latency is not measured anywhere in the repo [O NFR-LAT-05 "No stated target"].
- Recommendation: drop 1 of the 2 grounding calls (F21), run the judge only on suspected non-answers or remove it (ticket 42), and measure p95.

**F10 (Medium): capacity limits.**
- Reserved concurrency is 20 and the stage throttle is 20 rps / 40 burst [O `query-api-construct.ts:164,305-306`].
- Retrieve and RetrieveAndGenerate quotas are 20 rps each [V bedrock quotas]. So the throttle matches the quota.
- Model TPM in eu-west-1 is **[U]**. Check it in Service Quotas [V quotas].
- The real limit is the cost cap of 10 per day (F13), not throughput.

### 3.3 Requirements — score 2

The requirement docs disagree with the code, the owner decisions, or themselves:

| Requirement / doc | Problem | Evidence |
|---|---|---|
| NFR-SEC-01, FR-OPS-06, ADR-0009, CLAUDE.md inv. 12 | IP allowlist is required; owner removed it | [O] docs; owner decision 2026-11-18 |
| Freshness gate (D-26/27, CONTEXT "pauses all answering") | Code refuses everything after 28 h (503); owner wants "answer and warn" | [O] `dynamo-freshness-gate.ts` stale→`blocked`; `handler.ts:67-70` |
| NFR-SEC-14 "audit retention 1 year" | Code sets one month | [O] `infra/retrieval-stack.ts:91` |
| NFR-SEC-13 "CORS may be `*`" | Code has no CORS by default, exact origins only | [O] `query-api-construct.ts:311-315`, `lambda-handler.ts:263-265` |
| NFR-COST-05 "no tagging" | ADR-0018 tags everything; the spec adds tagged profiles | [O] `infra/app.ts`, ADR-0018 |
| NFR-COST-08 "exact tier no generation spend" | True, but the exact tier still pays Retrieve + ApplyGuardrail **outside** the cap | [O] `router.ts:142-163` (no `costGuard` call) |
| FR-ANS-10 "streaming precluded by REST + IP allowlist" | Premise obsolete (allowlist being removed) | [O] FR doc |
| FR-UX "30 frontend files missing" note | Stale; files present (architecture.md §8 item 1 says resolved) | [O] FR doc §6 note |
| CLAUDE.md header "Managed KB + agentic retrieval", inv. 5/6/12 | Stale: target is S3 Vectors + RetrieveAndGenerate | [O] `CLAUDE.md:3,44-51` |
| CONTEXT.md "Knowledge Base … owns … hybrid search, and reranking" | False on S3 Vectors | [O] `CONTEXT.md`; [V] s3-vectors-bedrock-kb |
| Spec "36 tickets", three-state freshness, blob ids | Tickets say 42, two-state (09), blob ids dropped (06) | [O] `.scratch/.../spec.md` vs `issues/` |
| `cloudwatch-audit-log.ts:22-24` "one stream per writer instance" | All instances write stream `query` | [O] `query-api-construct.ts:180` |

Requirements that are missing or untested:
- No answer-quality requirement exists (accuracy, faithfulness) [O FR §10 item 1].
- No latency SLO exists [O NFR-LAT-05].
- No corpus-size or QPS target exists [O NFR-SCALE-06].
- No PII policy exists, although the full query text is logged [O `handler.ts:283`; NFR-SEC-15].
- Nobody receives alarms: SNS has no subscriptions [O NFR-OBS-05].
- "Models must be configurable": the embedding model is a code constant [O `s3-vectors-kb-construct.ts:31-32`]. It is a one-way door, so this is acceptable but must be documented.

### 3.4 Feasibility — score 2

**F11 (Critical): the freshness gate turns any sync problem into a total outage.**
- A source watermark older than 28 h, or a missing one, blocks every lane [O `dynamo-freshness-gate.ts` loop; `router.ts:109-114`].
- One unreadable file makes the export incomplete, and no watermark is written [O `gitlab_client.py:121-125`; `sync-workflow-construct.ts:469-485`].
- This contradicts the owner decision. Ticket 09 fixes it.
- Effort: S.

**F12 (High): GitLab token type and scope.**
- The stack stores a "personal access token (read_repository)" [O `infra/ingestion-stack.ts:122`].
- The code calls `/projects/:id` and `/repository/tree` [O `gitlab_client.py:110,138`].
- The spec says these need `read_api` [O spec "Further Notes"]. I did not verify this claim against docs.gitlab.com **[U]**.
- A personal token ties production to one person. Project access tokens expire after at most 365 days by default [V project_access_tokens].
- Recommendation: use a service account (ticket 34) and add a token-expiry alarm.

**F13 (Critical for usefulness): the cap is 10 questions per UTC day for the whole organisation.**
- Default `DEFAULT_DAILY_CAP = 10` [O `infra/config.ts:21`]. It is shared and has no per-caller fairness.
- With no authentication, any caller can use up the day's quota in 10 requests [I].
- The cap is the only real-time brake, because Budgets updates "up to three times a day … 8–12 hours" [V budgets-managing-costs].
- Recommendation: set the cap from measured cost per question.
  - My estimate is ≈ $0.03–0.04 per question on Sonnet 4.5 [I: ~7k input tokens at 12×512-token chunks plus prompt, ~500 output tokens, grounding at $0.10 per 1,000 text units, V bedrock pricing for guardrails; model list prices are not verified here].
  - The $50/day budget would then allow over 1,000 questions per day [I].
  - Add a per-source-IP or per-proxy-header rate limit: WAF rate rules allow a 1-minute window and a minimum limit of 10 [V waf rate-based].

**F14 (High): the legacy stack is still in every synth and every dev deploy path.**
- It brings a Managed-KB custom resource and `bedrock:AgenticRetrieveStream` on `*` [O `query-api-construct.ts:237-243`; synth output lists `RagStack`].
- Production deploys only the 2 target stacks [O `infra/deployment-config.ts:5`].
- Effort: S (ticket 25, after the cutover decision).

**Production go-live still needs** [O ticket 34 + findings above]:
1. Real CI. GitHub runs no `.gitlab-ci.yml` [O NFR-MAINT-08].
2. Model access for the chosen model.
3. Tag activation.
4. Alarm subscribers.
5. A real golden set.
6. Token and service-account setup.
7. Fixes for F1, F3, F11 and F13.
8. A written decision on API exposure (F17).

### 3.5 Simplicity — score 2

Parts that can be removed or merged without losing a required function [O line counts via `wc -l`]:

| Item | LOC (incl. tests) | Status |
|---|---|---|
| Legacy engine: `bedrock-retrieval.ts`, managed-KB construct + Lambda, agentic config | 1,381 | Pending cutover |
| Jira live tier (never enabled by any deploy setting) | 372 | Ticket 37 |
| Attachment extraction / BDA (never switched on) | 1,056 | Ticket 38 |
| DynamoDB source lease | 525 | Ticket 41 (workflow guard) |
| `CloudWatchAuditLog` custom PutLogEvents writer | ~190 | Could be structured `console.log` to the Lambda log group + metric filter [I] |
| Answerability judge (1 extra model call per question) | ~140 | Ticket 42 |
| Two grounding checks per answer | — | Keep one (F21) |
| `RagWebStack` CloudFront app + folder-dependent synth | — | Ticket 20 |

Other observations:
- Documentation sprawl: 63 Markdown files with ≈11,548 lines under `docs/`, plus `review-evidence/` (30 files), `presentation/` and `.fragments/` [O].
- `CLAUDE.md` (119 lines) duplicates AGENTS.md and is stale (§3.3).
- `docs/PROJECT-PLAN.md` is 83 KB.
- Several docs explain that other docs are stale (architecture.md §8).
- Moving parts per feature: freshness alone involves a DynamoDB table, a lease, the Step Functions branch, a watermark writer, alarms, a heartbeat metric, a CLI (`scripts/freshness-control.ts`) and the gate adapter [O]. The owner now wants "warn only", so most of this can shrink.
- Comment density is very high. Many source files are about 50% narrative and review history ("Codex review H3") [O e.g. `query-api-construct.ts:107-134`]. History belongs in git and ADRs, not in code [I].

### 3.6 Clean architecture — score 3

Strengths [O]:
- Dependency rule: core ← modules ← adapters ← compose. AWS SDK imports are limited to `src/adapters` and `infra`. ESLint and `tests/fitness/no-aws-in-core.fitness.test.ts` enforce this.
- Single composition root: `src/compose.ts:77-211`.
- Exhaustive error mapping with `assertNever`: `handler.ts:62-93,118-162`.
- Caller-safe error messages, with operator detail kept in the audit record.
- Fakes for every port; `createFakeRouter`.
- 15 fitness suites.

Weaknesses:
- **ISP/SRP leak in `RetrievalPort`.** `retrieve(query, mode)` hides 2 different operations: `simple` (retrieve) and `answer` (retrieve and generate). It returns `Evidence.generatedAnswer` [O `s3-vectors-retrieval.ts:94-96,245-249`]. The router then fakes generation with `synthesise() = generatedAnswer ?? passages[0].text` [O `router.ts:55-57`].
  - That one line causes F1.
  - Clearer ports would be `Retriever.retrieve` and `AnswerGenerator.generate`. Per ADR-0012, `GenerationPort` was deleted because it had 1 adapter, which traded honesty for a count rule [O `architecture.md:521-524`].
- **Availability is coupled to the audit store.** A failed audit write fails the answer [O `handler.ts:304-309`]. All Lambda instances share 1 log stream [O `query-api-construct.ts:180`]. There is no per-stream quota today [V cwl_region "PutLogEvents … 5,000 per second" per Region]. The coupling still turns a logging problem into a user-facing 502 [I].
- **Python packages cross-import.** `confluence_export/handler.py:16` and `attachment_extract/handler.py:12-13` import from `gitlab_export`. `BedrockKbSync` belongs in `common` [O]. Python uses exceptions inside, while TypeScript uses `Result` values. That is acceptable, but inconsistent across the system.
- **Infrastructure boundaries.** Retrieval reads ingestion's freshness table directly [O `architecture.md:93-94`]. That is a shared-database coupling between stacks. It is acceptable while there is 1 team.
- **Tests that pin defects** (`classifier-ambiguity.test.ts`), combined with "tests are author-owned" (AGENTS.md rule 9), invert the purpose of testing for known bugs [O].
- Hygiene: NUL bytes are used as a separator in the dedupe key [O `answer-policy.ts:30`, needs `grep -a`]. The AWS account ID appears in source comments [O `infra/ingestion-stack.ts` `buildIngestionStack` comment; `CLAUDE.md:5`].

### 3.7 Security, cost, observability, operations — score 2

**F17 (Critical risk, owner-accepted): a public, unauthenticated API returns internal documents to anyone on the internet.**
- Ticket 11 removes the IP allowlist. Nothing then stands between the internet and `/query`. The answers and citation snippets contain internal documentation [O `answer-policy.ts:33-38` returns `snippet: passage.text`].
- The owner accepted "no auth". The spec frames this mainly as a cost and abuse risk. It is also a **confidentiality** risk: the corpus becomes enumerable by anyone who learns the URL [I].
- The API is called through the Backstage proxy, so a cheap control exists: the proxy injects a secret header and API Gateway checks it. Options are a usage-plan API key or a tiny Lambda authorizer.
  - AWS says API keys are not authorization [V serverless lens IAM: "API Gateway API Keys is not a security mechanism"]. A Lambda authorizer that checks a rotated secret, or a private API, is better.
- Recommendation: put this decision back to the owner with the confidentiality wording. Cost: about 1 day [I].

**F18 (High): the budget probably cannot see model spend.**
- The budget filters on tag `user:project$rag-system` [O `cost-control-construct.ts:152-160`].
- Model invocations are tagged only through application inference profiles [V inference-profiles "Attach tags to an application inference profile to track costs"]. Ticket 01 fixes generation.
- Gaps the spec misses:
  - Guardrails charges and query-time embeddings: tag attribution is **[U]**.
  - The answerability judge model: it must also be an application profile.
- Budgets lag 8–12 hours and anomaly detection up to 24 hours [V]. So the "circuit breaker" is a next-day backstop, not real time.

**F19 (High): the exact lane is outside the cost cap.**
- `routeExact` never calls `costGuard` [O `router.ts:142-194`]. It still pays for Retrieve and `ApplyGuardrail`, and F1 sends most questions there.
- Effort: S.

**F20 (Medium): observability.**
Present:
- Per-request audit record, `traceId`, 5xx/error/throttle/p95 alarms, a KB ingestion-failure metric filter [O `query-api-construct.ts:355-389`, `s3-vectors-kb-construct.ts:207-224`].

Missing:
- Alarm subscribers [O NFR-OBS-05].
- A dashboard [O NFR-OBS-09].
- Bedrock invocation logging and token metrics [V genops02-bp02 "enable model invocation logging"].
- Retrieved keys and scores in the audit record.
- X-Ray tracing.
- Refusal-rate metric.

`contextUsagePercent` measures little. Passages on the answer lane are only the *cited* references [O `s3-vectors-retrieval.ts:209-234`]. So cited ÷ retrieved mostly measures duplicate removal [I]. Ticket 22 covers most of this.

**F21 (Medium): duplicate grounding.**
- The in-call guardrail [O `s3-vectors-retrieval.ts:118-123`] and `ApplyGuardrail` [O `answer-policy.ts:72`] both use the same guardrail.
- AWS supports contextual grounding inside KB RetrieveAndGenerate [V kb-test-config]. Whether the second check adds value is **[U]**. It does double the cost and adds 1 hop [I].
- Recommendation: keep `ApplyGuardrail` (it sees the query and all lanes), and drop the in-call guardrail. Measure before and after.

**F22 (Medium): operations.**
- Laptop dev deploys with no CI gate [O NFR-OPS-06 "Planned"].
- No kill-switch drill has been run [O NFR-OPS-07].
- One-way-door KB settings need destroy and redeploy [O AGENTS.md "One-way doors"]. Any chunking change is a re-index plus a new KB (ticket 17 does this correctly with a second KB).

---

## 4. Assessment of the redesign (`.scratch/architecture-review-2026-11/`)

### What the spec fixes well
- **Cost tagging** (01/02): correct use of application inference profiles [V inference-profiles].
- **Explicit temperature and max tokens** (03): matches the KB API [V kb-test-config].
- **Monthly budget plus anomaly detection** (04): correctly labelled as a lagging backstop [V].
- **Freshness "answer and warn"** (09): matches the owner decision and removes F11.
- **Per-file and per-project isolation with retries and `Retry-After`** (06/07): matches Atlassian's 429 guidance [V confluence rate-limiting].
- **Change-only sync** (18): uses compare plus v2 cursor pagination. It removes F8 and the Confluence v1 dependency.
- **Prompt placeholders** (05): matches AWS [V kb-test-config "$output_format_instructions$ … required"].
- **Structure-aware chunking in a separate KB** (17): respects the one-way door and AWS's advice on hierarchical chunking [V kb-chunking].
- **Evaluation with a judge, a schedule and CI** (12/13): aligned with the GenAI Lens [V genperf01-bp01].
- **Deletions** (20, 24, 25, 37, 38, 41, 42): good simplifications.

### What it misses (not covered by any ticket)
1. **F1 router mis-routing and raw-chunk answers.** Ticket 39 changes the lookup mechanism only. This is the largest accuracy defect.
2. **F3 Confluence parser:** code macros, tables and links. Ticket 17 is GitLab-only.
3. **F19 exact lane outside the cap.**
4. **F21 duplicate grounding calls.**
5. **F17 confidentiality framing** of the public API, and the cheap header-secret control. Ticket 11 removes the allowlist without any replacement.
6. **F13 cap of 10 per day.** The spec keeps the cap as the brake but never resizes it. It adds no per-caller rate limit.
7. **F18 tag coverage of Guardrails, embeddings and the judge model.**
8. **The audit write that fails answers,** and the shared stream (§3.6).
9. **The `RetrievalPort` / `synthesise` design leak** behind F1.
10. **Pinned-defect tests and AGENTS.md rule 9.** The spec does not authorise changing those tests.

### What it gets wrong or leaves inconsistent
- **The spec text is stale against its own tickets.** It says "36 tickets" (there are 42), "three-state" freshness with per-repo status (ticket 08 is wontfix, ticket 09 is two-state), and "blob ids" (ticket 06 drops them) [O]. Agents are told to read the spec first [O AGENTS.md], so this will cause wrong work.
- **Ticket 18 compare API.** It handles `compare_timeout` but not truncation. GitLab says diffs "might be incomplete" when the comparison "exceeded size limits", and marks files `too_large` [V gitlab repositories]. A truncated diff would silently skip changed files. The ticket needs a fallback to the full walk when the diff is truncated or overflows.
- **Ticket 12 deletes the direct Retrieve runner.** Retrieval-only scores (recall@k) are the standard way to separate retrieval failures from generation failures [V evaluation-kb offers "Retrieve only" for this reason]. Keep a retrieval score, even if it is fed from ticket 22's trace.
- **Ticket 21 rules out hybrid search** because Managed KB costs too much. It does not evaluate the cheaper hybrid-capable KB stores (RDS/Aurora) [V kb-test-config lists "Amazon RDS"]. The cost is **[U]**.
- **Ticket 15 uses the Standard guardrail tier,** which requires cross-Region inference [V contextual-grounding page]. The EU guardrail profile's destinations must pass the ticket 01 check. The ticket notes this, which is good.
- **Ticket 07 advances the watermark when 1 project fails,** and users are not warned (ticket 09 shows one index age). A broken project can then serve stale content silently, with only an operator alarm. This is acceptable only if the alarm has a subscriber (F20).
- **Ticket 17 sections.** "~300–600 tokens" with no chunking is safe against the Titan 8,192-token limit [V titan-embedding-models], but only if very long sections are split. State this explicitly.

---

## 5. Ten highest-value changes, in order

1. **Fix routing (F1).** Use `exact` only on a lookup hit, otherwise the answer lane. Generate or clearly label exact answers. Rewrite the pinned tests through an ADR. Effort S.
2. **Freshness: answer and warn (ticket 09).** Effort S.
3. **Resize the cap from measured cost, put the exact lane under it, and add a per-caller rate limit** (F13, F19). Effort S.
4. **Decide API exposure in writing with confidentiality stated.** Add a proxy-injected secret checked by a Lambda authorizer (F17). Effort S.
5. **Real golden set with retrieval and answer scoring, run on a schedule** (tickets 12/13, keeping a retrieval metric). Effort M + owner.
6. **Confluence parser fixes for tables, code and links** (F3), with fixtures. Effort S–M.
7. **Change-only sync with retries and truncation fallback** (tickets 06/07/18 plus the compare-truncation fix). Effort M.
8. **Tagged application inference profiles for generation and judge, and confirm Guardrails/embedding attribution** (tickets 01/02 plus F18). Effort S.
9. **Set `maxTokenCount` and temperature, drop the duplicate in-call guardrail** (ticket 03 + F21). Effort S.
10. **Structure-aware chunking in a second KB, then Frankfurt reranking via Converse, chosen on evaluation** (tickets 17/16/21). Effort L.

Then: delete the legacy, Jira, BDA and lease code (≈3,300 LOC), collapse CLAUDE.md into AGENTS.md, and archive superseded docs.

---

## 6. Questions for the owner and the team

1. Is serving internal documents to unauthenticated internet callers acceptable to security and legal? This is not the same question as "no SSO".
2. What are the real corpus numbers: repos, Markdown files, Confluence pages, and the largest page?
3. Do London (eu-west-2) and Zurich (eu-central-2) count as "EU"? Run `GetInferenceProfile` to list the real destinations [V inference-profiles-support "Don't rely on the geographic prefix … alone"].
4. Is Bedrock RAG evaluation available in eu-west-1? Can a eu-west-1 caller use the eu-central-1 Rerank API from the Converse path?
5. Does a GitLab `read_repository` token fail on `/projects` and `/repository/tree`? This needs a docs.gitlab.com check or a live test [U].
6. Are Guardrails and KB query-embedding charges attributable to the project tag? [U]
7. What daily question volume is expected, and what is the cap meant to protect (money or fairness)?
8. Is Haiku (or another `eu.` model) access enabled? Today dev runs Sonnet 4.5 [O `architecture.md:361-369`].

---

## 7. Notes on method and limits

- I read the code, ran the 3 local suites, and ran 2 scratch scripts. One ran the classifier; the other ran the Confluence converter. No AWS calls were made.
- I did not verify live AWS state: deployed versions, tag activation, model access.
- The guardrail grounding-source limit is disputed.
  - The code says 50,000 characters in eu-west-1, from the Bedrock quotas table [O `guardrails-grounding.ts:40-78`].
  - The user-guide page says 100,000 [V contextual grounding page].
  - I did not reconcile the two.
- Confluence v1 with `expand=body.storage` may cap the page size at 50. The code uses `limit=50` and stops when it gets fewer than `limit` results [O `confluence_client.py:18,82`].
  - The only source is a CQL-doc excerpt; I have not confirmed it for `/content` **[U]**.
  - If the server ever returns fewer than `limit` while more pages exist, the listing truncates and pages get Tombstoned [I].
  - Ticket 18's v2 cursor approach removes this risk.

## 8. Sources

**Bedrock Knowledge Bases / S3 Vectors**
- https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors-bedrock-kb.html — supports F2: "Semantic search only … not hybrid search"; latency "sub-second cold".
- https://docs.aws.amazon.com/bedrock/latest/userguide/kb-test-config.html — hybrid only on "Amazon RDS, OpenSearch Serverless, and MongoDB"; no `startsWith`/`stringContains` on S3 Vectors; `$output_format_instructions$` required for citations; `textInferenceConfig`; decomposition runs multiple queries; KB contextual grounding supported.
- https://docs.aws.amazon.com/bedrock/latest/APIReference/API_agent-runtime_KnowledgeBaseVectorSearchConfiguration.html — `numberOfResults` 1–100.
- https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors-limitations.html — raw S3 Vectors limits (2 KB filterable, 50 keys, 10 non-filterable keys).
- https://docs.aws.amazon.com/bedrock/latest/userguide/knowledge-base-setup.html — KB-on-S3-Vectors "1 KB of custom metadata … 35 metadata keys"; mark `AMAZON_BEDROCK_TEXT`/`METADATA` non-filterable (supports the code's construct).
- https://docs.aws.amazon.com/bedrock/latest/userguide/kb-chunking.html — hierarchical "not recommended" on S3 Vectors; tables → no chunking + custom Lambda (supports ticket 17).
- https://docs.aws.amazon.com/bedrock/latest/APIReference/API_agent_UpdateDataSource.html — chunking immutable (supports the one-way-door rule).
- https://docs.aws.amazon.com/bedrock/latest/userguide/kb-advanced-parsing.html — default parser text-only; FM/BDA parser recommended for tables/figures (relevant to F3/F4).
- https://docs.aws.amazon.com/bedrock/latest/userguide/s3-data-source-connector.html — sidecar ≤ 10 KB.
- https://docs.aws.amazon.com/bedrock/latest/userguide/rerank-supported.html — rerankers in eu-central-1, not eu-west-1 (qualifies the "no reranker" handicap).
- https://docs.aws.amazon.com/bedrock/latest/userguide/evaluation-kb.html — managed RAG evaluation, retrieve-only and retrieve-and-generate (contradicts deleting the retrieval runner without a replacement).
- https://docs.aws.amazon.com/general/latest/gr/bedrock.html — 1 ingestion job per KB; StartIngestionJob 0.1 rps; Retrieve/R&G 20 rps.
- https://docs.aws.amazon.com/bedrock/latest/userguide/titan-embedding-models.html — Titan V2 8,192 tokens, 1,024/512/256 dims.

**Guardrails, inference profiles, cost**
- https://docs.aws.amazon.com/bedrock/latest/userguide/guardrails-contextual-grounding-check.html — 3 inputs required; 100k/1k/5k character limits; Standard tier needs cross-Region.
- https://aws.amazon.com/bedrock/pricing/ — guardrails $0.10 per 1,000 text units (used in the F13 estimate).
- https://docs.aws.amazon.com/bedrock/latest/userguide/geographic-cross-region-inference.html — EU profiles stay in the geography; KB generation supports CRIS (supports the owner decision).
- https://docs.aws.amazon.com/bedrock/latest/userguide/inference-profiles-support.html — verify destinations with `GetInferenceProfile` (supports ticket 01).
- https://docs.aws.amazon.com/bedrock/latest/userguide/global-cross-region-inference.html — global profiles leave the geography (keep them out).
- https://docs.aws.amazon.com/bedrock/latest/userguide/inference-profiles.html — tags on application profiles track invocation cost (supports F18 / ticket 01).
- https://docs.aws.amazon.com/bedrock/latest/userguide/prompt-caching.html — caching works with CRIS (a cost lever for the Converse path).
- https://docs.aws.amazon.com/bedrock/latest/userguide/quotas.html — check quotas in Service Quotas.
- https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-managing-costs.html — Budgets update 8–12 h (supports F13/F18).
- https://docs.aws.amazon.com/cost-management/latest/userguide/manage-ad.html — anomaly detection up to 24 h.
- https://aws.amazon.com/s3/pricing/ and https://aws.amazon.com/opensearch-service/pricing/ — S3 Vectors vs OSS minimum OCUs (supports the owner's cost choice of S3 Vectors over OSS classic).

**Serverless / API**
- https://docs.aws.amazon.com/apigateway/latest/developerguide/api-gateway-execution-service-limits-table.html — 29 s default, raisable for Regional APIs.
- https://docs.aws.amazon.com/lambda/latest/dg/configuration-timeout.html — 900 s max.
- https://docs.aws.amazon.com/lambda/latest/dg/snapstart.html — no SnapStart for Node.js; use provisioned concurrency.
- https://docs.aws.amazon.com/wellarchitected/latest/serverless-applications-lens/identity-and-access-management.html — "API Keys is not a security mechanism" (relevant to F17 options).
- https://docs.aws.amazon.com/wellarchitected/latest/serverless-applications-lens/rel-foundations.html — throttle at API level; keep run time under the API timeout (supports the 25 s design).
- https://docs.aws.amazon.com/waf/latest/developerguide/waf-rule-statement-type-rate-based-high-level-settings.html — 1-minute windows, minimum limit 10 (per-caller limit for F13).
- https://docs.aws.amazon.com/general/latest/gr/cwl_region.html — PutLogEvents 5,000 TPS per Region, no per-stream quota listed.

**Well-Architected GenAI Lens**
- https://docs.aws.amazon.com/wellarchitected/latest/generative-ai-lens/genperf01-bp01.html — golden dataset (supports F6).
- https://docs.aws.amazon.com/wellarchitected/latest/generative-ai-lens/gensec02-bp01.html — guardrails with fallback (supports graceful refusal).
- https://docs.aws.amazon.com/wellarchitected/latest/generative-ai-lens/gencost03-bp03.html — prompt caching for cost.
- https://docs.aws.amazon.com/wellarchitected/latest/generative-ai-lens/genops02-bp02.html — model invocation logging, token metrics (supports F20).

**GitLab / Confluence**
- https://docs.gitlab.com/user/gitlab_com/rate_limits/ — 2,000/min authenticated; Files 500/min; raw 300/min per project (supports F8).
- https://docs.gitlab.com/api/repositories/ — compare diffs "might be incomplete" / `too_large`; tree keyset pagination; archive 5/min (challenges ticket 18).
- https://docs.gitlab.com/user/project/settings/project_access_tokens/ — 365-day max expiry (F12).
- https://developer.atlassian.com/cloud/confluence/rate-limiting/ — points-based quota, 429 + `Retry-After`, backoff with jitter (supports ticket 06).

**Reference designs**
- https://github.com/aws-samples/amazon-bedrock-rag — KB RAG on OpenSearch Serverless (hybrid-capable store).
- https://github.com/aws-samples/amazon-bedrock-samples — hybrid-search and KB-evaluation notebooks (reference for F2/F6).
- https://aws.amazon.com/blogs/machine-learning/knowledge-bases-for-amazon-bedrock-now-supports-hybrid-search/ — hybrid search helps exact entities (supports F2).
