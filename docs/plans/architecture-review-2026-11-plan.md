# Implementation plan: architecture review recommendations (2026-11)

**Status:** mostly built (updated 2026-11-18, after D-109, from the ticket `Status:` lines in
`.scratch/architecture-review-2026-11/issues/` and `docs/decision-log.md`; the tickets stay authoritative).

- Done: R0 (D-45), R1 code (ticket 01, D-56), R2 code (04, D-84; live proof 02), R3 (03, D-57), R5 (09, 10), R6 (06), R7 (07),
  R8 (18), R10 (11, 52), R11 (19, 50), R12 (20), R13 code (12, D-83), R15 code (15, D-99), R16 (22), R17 "now" (24), R17 stack and custom resource (25, D-109),
  R18 (26, D-104), R19 (27, 40), R20 (28, 29), R22 as an experiment (16, 47, D-100), R24a and R24c (30, 32),
  R26 removals and fixes (37, 38, 43-51), R27 tickets 00a to 00e.
- Dropped: R9 (ticket 35, `wontfix`).
- Open: R1 proof (02, human), R4 (14), R13 golden set and bars (13, owner), R14 (21), R15 threshold (14), R17 engine-switch removal (61, human),
  R21 (17, then 36), R23 (23, owner), R24b (31), R25 (33, owner), R26 parts (39, 42; 41 is `wontfix`),
  R27 ticket 00f (deployer).

**Scope:** IN - the 27 recommendations (R26 added 2026-11-18 for simplicity, R27 for agent readiness) from the 2026-11-18 review (AWS Generative AI Lens, AWS RAG
blogs, ADR fact-check, sync, frontend and boundary reviews, and an independent Codex review), each
with a completion check.
OUT - anything not listed here; new items get their own row first. Review follow-up tickets (54, 55, 56, 58, 59, 60, 61, 62) live outside the plan rows; their status is their ticket `Status:` line.

**Depends on / touches:** owner decisions below, [D-45](../decision-log.md#d-45), ADR-0002, 0007, 0009,
0010, 0011, 0015, 0016, 0017, 0018. Visual version of this review: the "RAG System Map" artifact.

## Owner decisions (2026-11-18) - inputs, not open questions

| # | Decision | Consequence |
|---|---|---|
| OD1 | Data stays in the EU. Storage in eu-west-1; `eu.` inference profiles are acceptable. | Non-EU profiles refused (R0). Frankfurt (eu-central-1) services count as EU. |
| OD2 | No IP allowlist and no API authentication for now. Users reach it through the company Backstage (OAuth) via its backend proxy. The public, unauthenticated API is an accepted risk (re-confirmed 2026-11-18 after the Codex review). | Supersedes ADR-0009 (R10). The cost cap and throttles are the brakes. |
| OD3 | A stale sync answers + warns; it never refuses every question. | Amends the fail-closed freshness rule (R5). |
| OD4 | Models are configuration. | Done in R0; R22 makes it model-agnostic. |
| OD5 | Cost is very important. | R1-R4 first. |
| OD6 | Prefer AWS managed services where OD1 allows. | Shapes R2, R13, R14, R16. |
| OD7 | Stay on Knowledge Base + S3 Vectors because it is cheaper, although the AWS docs now recommend Managed Knowledge Base. | R14 measures query rewriting and Frankfurt reranking instead of switching engine. |
| OD8 | Nightly batch updates are enough; no webhooks. GitLab is gitlab.com. | R8 is change-only polling. |
| OD9 | Simplicity: remove anything without a user or without measured value. | R26. |

## How to execute a row
1. Read the row's **Done when**. That is the completion check; a row is done only when every clause holds.
2. Write the failing test first (see `AGENTS.md` → Workflow).
3. Implement inside the row's scope only.
4. Run the full green checkpoint (`AGENTS.md` → Commands) and record the test counts.
5. Record the decision: a `docs/decision-log.md` entry, the ticket `Status:` line, and the ADR amendment named in R24 when the row changes a decision.

## Recommendations

Order (revised 2026-11-18 after Codex round 8): R27 (tickets 00a–00e; 00f when the new account exists) → R1 → R2-R3 → R26 router fix (ticket 43) and removals (37, 38) → R10 (ticket 11) → R19 (ticket 27) → ticket 49 → R6-R7 → R8 → tickets 47, 48 → R5 (tickets 09, 10 with 50) → R16 → R13 → R4 → R15 → R22 (ticket 16) → R21 → R14 → R11-R12 → R23 if confirmed → R17-R18, R20; R24-R26 alongside each. The tickets' `Blocked by` lines are authoritative.

### Cost
| ID | Change | Done when | Prereq | Effort |
|---|---|---|---|---|
| R0 | Models configurable; non-EU profiles refused. | **Done 2026-11-18 (D-45).** | - | S |
| R1 | Tag model spend: an application inference profile copied from the `eu.` profile, tag `project=rag-system`, used as `modelArn`. At deploy, resolve **every** model ARN with `GetInferenceProfile` and refuse any non-EU destination region (AWS advises against relying on the ID prefix); refuse foundation-model ARNs outside eu-west-1. | The production config accepts an application-profile ARN; tests refuse a profile with a non-EU destination and a non-eu-west-1 foundation model; Cost Explorer shows Bedrock spend under `project=rag-system` after a dev query. | - | S |
| R2 | Monthly budget ($50, tag-scoped) with 50/80/100% ACTUAL + 100% FORECASTED alerts to OpsAlerts; monthly 100% ACTUAL trips the breaker; Cost Anomaly Detection on the tag (alert above $10); the daily budget becomes alert-only (~$20), so a full re-index cannot stop the service. | `cost-controls.fitness` covers the monthly budget, its 4 notifications, its tag filter and the alert-only daily budget; the anomaly monitor synthesizes. | R1 proven in Cost Explorer; `project` tag activated (up to 48 h) | S |
| R3 | Generation inference config: `temperature` default 0.2, allowed 0-1 (today unset → Claude default 1) and `maxTokens` ~800, as CDK context toggles. Set temperature only; newer Claude models reject temperature + top_p together. | The adapter test asserts both values leave the process; env-contract fitness passes with the new keys. | - | S |
| R4 | Generation on Claude Haiku 5.5 (`eu.`), judge on the cheapest passing model, chosen on the golden set. | A recorded eval run per candidate in `eval/`; `modelArn` / `answerabilityModelArn` set from it; deploy default no longer Sonnet 4.5 (Legacy since 2026-10-08). | R13 | S |

### Resilience and sync
| ID | Change | Done when | Prereq | Effort |
|---|---|---|---|---|
| R5 | Freshness always answers: the gate blocks only on the operator `pause` (503); every response carries `index: { updatedAt, stale, partial }` (oldest Source Watermark; `stale` past `indexWarnAfterHours`, default 48), pinned in `contracts/query-response.contract.json` and shown in the chat UI and plugin; a stale index alarms. (Revised 2026-11-18: per-repo warnings dropped for simplicity.) | A stale watermark yields 200 with `index.stale = true` (test); `pause` still yields 503 (test); the contract test pins `index`; the UI shows "Index updated X ago". | ADR-0002 amendment | S-M |
| R6 | Error policy in the shared ingestion engine (R19): retry transient errors (5xx, 429 honouring `Retry-After`, timeouts) with jitter; quarantine permanent ones (non-UTF-8, over 1 MB) with the GitLab `blob_id` or Confluence page version that failed and an alarm, re-fetched only when that changes (also during a fallback walk); an unread document keeps its object and holds back its project's SHA. | A non-UTF-8 fixture is quarantined and nothing else is affected; a 429-then-200 fixture succeeds; both Python suites green. | R19 | S-M |
| R7 | Per-project isolation: a project or space that cannot be read keeps its documents (no Tombstones), keeps its stored SHA or versions, is marked `stale` and alarms; the others sync and the Source Watermark still advances. | A fixture with 1 failing project syncs the others, Tombstones nothing in the failing one, and marks it stale. | R6 | M |
| R8 | Change-only nightly sync. GitLab: read the default branch and its HEAD SHA and compare with the sync state (2 calls when unchanged), then `repository/compare?straight=true` lists added, changed, renamed and deleted `.md` files; fetch only those; full tree walk only when there is no stored SHA, the branch changed, compare fails or `compare_timeout` is true. Confluence REST v2: list current pages without bodies; state per page = version, space, parent id, title; fetch when the version rose or space/parent/title changed; a move between configured spaces re-keys the object; Tombstone ids missing from every configured space. StartIngestionJob still runs every night (an empty incremental job heals a failed one). No webhook. (Revised 2026-11-18: replaces blob ids and the per-file manifest.) | Fixtures: unchanged project = 2 calls; an edit, a delete and a rename (judged on old and new path) fetch and Tombstone the right objects; each fallback trigger walks the tree; only changed Confluence pages are fetched and moves re-key; StartIngestionJob still runs every night. | R6, R7, R19 | M |
| R9 | ~~Fan out per project.~~ Dropped 2026-11-18: change-only sync (R8) touches only changed projects. | Reopen only if exporter Duration nears its timeout. | - | - |

### Access and frontend
| ID | Change | Done when | Prereq | Effort |
|---|---|---|---|---|
| R10 | Remove the IP allowlist: construct props, context parsing, `deploy-dev.sh` detection, `deployment-config.ts`, the tests that pin it. No API authentication for now (owner accepted the risk, 2026-11-18). Keep reserved concurrency and the cost cap. | No `allowedCidrs` in code or config; new ADR supersedes ADR-0009 and records the accepted risk (anyone with the URL can query internal docs and post feedback). | New ADR (OD2) | M |
| R11 | Backstage plugin as a thin wrapper: `<RagChat client={useRagClient()} />` + theme bridge; delete the MUI v4 copy; pin response fields in the contract; rewrite proxy/VPN error copy; distinct cap and pause states. | Plugin source has no duplicated answer/citation components; `backstage:check` green; contract test fails on a renamed field. | Which Backstage frontend system (legacy vs new) | M |
| R12 | Remove `RagWebStack` and folder-existence synth (`infra/app.ts:236-237`); docs stack behind an explicit context flag; `GET /` console dev-only. | `cdk synth` output is identical whether or not `frontend/apps/standalone/dist` exists. | - | S |

### Quality
| ID | Change | Done when | Prereq | Effort |
|---|---|---|---|---|
| R13 | Evaluation: owner golden set harvested from `/feedback`; scheduled Bedrock RAG evaluation jobs (LLM-as-judge); CI regression against dev; calibrate the 0.7 grounding threshold. | `eval/bars.json` has no PLACEHOLDER values; a scheduled run writes results; CI fails on a regression. | eu-west-1 availability of RAG evaluation [VERIFY] | M |
| R14 | Retrieval accuracy on S3 Vectors (owner decision OD7): measure (a) query decomposition (built, off) and (b) reranking with the Bedrock Rerank API in Frankfurt on the Converse path (R22), since eu-west-1 has no reranker and `RetrieveAndGenerate` cannot call another Region. Keep only what wins on accuracy per cost. | Golden-set results with cost and p95 latency for baseline, (a) and (b); losers switched off; ADR amending ADR-0017. | R13, R22 | M |
| R15 | Guardrails: grounding on the Standard tier (EU cross-Region guardrail profile), re-tune 0.7; add prompt-attack + content filters on the question and a PII mask on output. | `guardrail-version.fitness` covers the new filters; threshold set from R13 data. | R13 | S |
| R21 | Markdown-aware chunking: the exporter splits each `.md` by headings into section objects (~300-600 tokens, code blocks and tables whole), prepends `repo › doc title › H2 › H3`, writes a sidecar with `url#anchor`; the data source uses no chunking, on an experimental Knowledge Base with its own index in the existing vector bucket (bucket default mode set to `ENHANCED` first, ticket 51). | New data source on a new prefix; A/B on the golden set beats fixed 512; SHA gate works per section. | New data source + full re-ingest (one-way door); R13 | M |
| R23 | **Owner to confirm the need first** (adds history cost and data exposure). Conversation memory, stateless: UI keeps the conversation and sends the last 3-5 turns; the API rewrites a follow-up into a standalone question (cheap model, temperature 0), retrieves and grounds on that (each turn re-grounded, so the Guardrails "no conversational QA" limit in `multi-turn-chat-plan.md` is respected), passes short history to Converse. Nothing stored server-side; audit records the rewritten question. | A follow-up fixture retrieves on the rewritten question; grounding runs per turn; contract has an optional `history` field. | R22; supersedes the open design question in `multi-turn-chat-plan.md` | M |

### Operations and architecture
| ID | Change | Done when | Prereq | Effort |
|---|---|---|---|---|
| R16 | Observability: metrics from the audit record (latency, refused, lane, context usage), 1 dashboard, Bedrock throttle and refusal-rate alarms, X-Ray, API Gateway access logs. | Dashboard and alarms synthesize; `observability.fitness` covers them. | - | M |
| R17 | Legacy cutover, then delete `RagStack`, `ManagedKbConstruct`, `infra/lambdas/managed-kb`, `BedrockRetrieval`, `agentic-config.ts`. Now: default `QueryApiConstruct.backend` to `s3-vectors` and drop the cost-table fallback (`query-api-construct.ts:84-85`). | "Now" part: tests prove no default engine and no fallback. Delete part: after the ADR-0017 decision. | ADR-0017 re-evaluation | S / L |
| R18 | 1 env contract file read by `infra` and `src`; split `compose.ts` into `readConfig(env)` + wiring; wire or delete `ANSWERABILITY_CHECK` (R26 decides); `JIRA_*` goes with the Jira tier (R26). | env-contract fitness asserts the full key set from the file; no env var is read without being settable. | R26 (Jira removal) | S-M |
| R19 | Shared ingestion engine: 1 engine in `ingestion/common/` owns the run summary, writes, sidecars, exact-index rows, Tombstones, fail-closed listing, completeness and sync state; each source is an adapter (list changes, fetch 1 document); 1 handler selects it from `SOURCE`; CDK deploys it once per source with its own role. Separately: router `evidence.ts` and replace the NUL separator in `answer-policy.ts:30`. | Existing ingestion tests pass unchanged on the engine; no source package imports another; IAM grants unchanged (fitness); no NUL byte in source (test). | - | M |
| R20 | Upgrade `aws-cdk-lib` and AWS SDK minors; vitest / TypeScript / ESLint majors as a separate slice. | Green checkpoint on the new versions. | - | S / M |
| R22 | Converse as an evaluated experiment: agentic tier = `Retrieve` → optional rerank → `Converse` on the tagged `eu.` profile → `AnswerPolicy`. Main reason: 1 API for every Bedrock model. Also: own prompt and citation format, temperature/maxTokens, prompt caching, invocation logging. Keep `RetrieveAndGenerate` as the rollback path. | Citation resolution on the golden set matches or beats `RetrieveAndGenerate`; the adapter test asserts Converse with the configured model; a flag switches back. | R13 and R15 | M |
| R24 | Refresh the decision record: supersede ADR-0009; amend ADR-0017 (owner reconfirmed S3 Vectors for cost, OD7), 0011, 0002, 0010, 0007, 0015, 0018, 0016, 0006, 0008; reword 0004, 0012, 0014; correct D-23 (custom templates need `$output_format_instructions$` for citations), CLAUDE.md "2048 B", invariants 9 and 12. | Each changed decision has its amendment; `mkdocs build --strict` green. | Rows that change the decision | S-M |
| R25 | Data-flow inventory: for query text, answers, feedback comments, citation snippets, source exports and model processing, record EU location, retention, deletion SLA, access role and source-owner recertification. | A table in `docs/system/` covers each data class with all 5 fields. | - | S |
| R26 | Simplify (2026-11-18): delete the Jira live tier and attachment extraction; keep the DynamoDB source lease (a `ListExecutions` guard cannot give mutual exclusion); test a filtered Retrieve for exact identifiers on an `ENHANCED` index and delete the exact-ID table only if it finds every fixture; keep the runtime answerability judge only if the golden set shows it pays for its model call; evaluate only through `/query` and log a retrieval trace per question. Module shape from the architecture review: answer generation as a real seam with 2 adapters; 1 Query pipeline outcome projected to response and audit; 1 owner and contract for the source record; 1 answer view-model in `rag-chat-core`. Accuracy fixes from the independent system evaluation: every question generated and capped, exact hits returned as `related` links; Confluence converted to Markdown that keeps tables, code and links, with the macro mapping of ticket 44 (code → fenced block; expand and panels → body under a label; include/excerpt, Jira, user, status, attachment → deterministic placeholder; unknown → `[macro: name]` + plain body); the vector index moved to `ENHANCED` in place (AWS-recommended, no re-ingestion); one grounding check per answer. | Each removal has a decision-log entry and no leftover code or settings; the guard and reservation are in the workflow fitness; experiments recorded with evidence. | R13, R19, R21 | M |
| R27 | Agent ready (2026-11-18): CLAUDE.md = `@AGENTS.md`; shared `.claude/settings.json` with guardrail hook, local settings untracked; `.python-version` + `scripts/doctor.sh`; `deploy-dev.sh --preflight` (account, bootstrap, model availability, cost tag, alert email); a new-account guide an agent can run top to bottom; a verified dev deploy in a new account from a fresh clone. Tickets 00a–00e are built here; 00f is the deployer's only ticket and runs last, after every build ticket. | Fresh clone → doctor PASS → preflight PASS → dev deploy → documented smoke result, with every guess turned into a fix. | Plan committed | M |

## Open questions (owner)
- How many GitLab projects, Confluence spaces and documents? (sizes R6 retry budget and R8 run time; gitlab.com rate limits are 2,000 requests/min per user)
- Is the `project` cost tag active? (R2)
