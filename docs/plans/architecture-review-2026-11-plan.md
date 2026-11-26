# Implementation plan: architecture review recommendations (2026-11)

**Status:** mostly built. This page keeps only the open rows. The ticket `Status:` lines in
`.scratch/architecture-review-2026-11/issues/` are authoritative.

- Open: R1 proof (ticket 02, human), R4 (14), R13 golden set and bars (13, owner), R14 (21), R15 threshold (14),
  R25 (33, owner), R26 parts (39, 42), R27 ticket 00f (deployer).

**Scope:** IN - the 27 recommendations (R26 added 2026-11-18 for simplicity, R27 for agent readiness) from the 2026-11-18 review (AWS Generative AI Lens, AWS RAG
blogs, ADR fact-check, sync, frontend and boundary reviews, and an independent Codex review), each
with a completion check.
OUT - anything not listed here; new items get their own row first. Review follow-up tickets (55, 56, 60, 62 and later) live outside the plan rows; their status is their ticket `Status:` line.

**Depends on / touches:** owner decisions below, [D-45](../decision-log.md#d-45), ADR-0002, 0007,
0010, 0011, 0015, 0016, 0017, 0018.

## Owner decisions (2026-11-18) - inputs, not open questions

| # | Decision | Consequence |
|---|---|---|
| OD1 | Data stays in the EU. Storage in eu-west-1; `eu.` inference profiles are acceptable. | Non-EU profiles refused (R0). Frankfurt (eu-central-1) services count as EU. |
| OD2 | No IP allowlist and no API authentication for now. Users reach it through the company Backstage (OAuth) via its backend proxy. The public, unauthenticated API is an accepted risk (re-confirmed 2026-11-18 after the Codex review). | ADR-0019. The cost cap and throttles are the brakes. |
| OD3 | A stale sync answers + warns; it never refuses every question. | Amends the fail-closed freshness rule (R5). |
| OD4 | Models are configuration. | Done in R0; R22 makes it model-agnostic. |
| OD5 | Cost is very important. | R1-R4 first. |
| OD6 | Prefer AWS managed services where OD1 allows. | Shapes R2, R13, R14, R16. |
| OD7 | Stay on Knowledge Base + S3 Vectors because it is cheaper, although the AWS docs now recommend Managed Knowledge Base. | R14 measures query rewriting and Frankfurt reranking instead of switching engine. |
| OD8 | Nightly batch updates are enough (now twice a day, D-137); no webhooks. GitLab is gitlab.com. | R8 is change-only polling. |
| OD9 | Simplicity: remove anything without a user or without measured value. | R26. |

## How to execute a row
1. Read the row's **Done when**. That is the completion check; a row is done only when every clause holds.
2. Write the failing test first (see `AGENTS.md` → Workflow).
3. Implement inside the row's scope only.
4. Run the full green checkpoint (`AGENTS.md` → Commands) and record the test counts.
5. Record the decision: a `docs/decision-log.md` entry, the ticket `Status:` line, and the ADR amendment named in R24 when the row changes a decision.

## Recommendations

Order: R13 (golden set) → R4, R14, R15 threshold, R26 parts (39, 42) → R27 ticket 00f. The tickets' `Blocked by` lines are authoritative.

### Cost
| ID | Change | Done when | Prereq | Effort |
|---|---|---|---|---|
| R1 | Tag model spend: an application inference profile copied from the `eu.` profile, tag `project=rag-system`, used as `modelArn`. At deploy, resolve **every** model ARN with `GetInferenceProfile` and refuse any non-EU destination region (AWS advises against relying on the ID prefix); refuse foundation-model ARNs outside eu-west-1. | The production config accepts an application-profile ARN; tests refuse a profile with a non-EU destination and a non-eu-west-1 foundation model; Cost Explorer shows Bedrock spend under `project=rag-system` after a dev query. | - | S |
| R4 | Generation on Claude Haiku 5.5 (`eu.`), judge on the cheapest passing model, chosen on the golden set. | A recorded eval run per candidate in `eval/`; `modelArn` / `answerabilityModelArn` set from it; deploy default no longer Sonnet 4.5 (Legacy since 2026-10-08). | R13 | S |

### Quality
| ID | Change | Done when | Prereq | Effort |
|---|---|---|---|---|
| R13 | Evaluation: owner golden set harvested from `/feedback`; scheduled Bedrock RAG evaluation jobs (LLM-as-judge); CI regression against dev; calibrate the 0.7 grounding threshold. | `eval/bars.json` has no PLACEHOLDER values; a scheduled run writes results; CI fails on a regression. | eu-west-1 availability of RAG evaluation [VERIFY] | M |
| R14 | Retrieval accuracy on S3 Vectors (owner decision OD7): measure (a) query decomposition (built, off) and (b) reranking with the Bedrock Rerank API in Frankfurt on the Converse path (R22), since eu-west-1 has no reranker and `RetrieveAndGenerate` cannot call another Region. Keep only what wins on accuracy per cost. | Golden-set results with cost and p95 latency for baseline, (a) and (b); losers switched off; ADR amending ADR-0017. | R13, R22 | M |
| R15 | Guardrails: grounding on the Standard tier (EU cross-Region guardrail profile), re-tune 0.7; add prompt-attack + content filters on the question and a PII mask on output. | `guardrail-version.fitness` covers the new filters; threshold set from R13 data. | R13 | S |

### Operations and architecture
| ID | Change | Done when | Prereq | Effort |
|---|---|---|---|---|
| R25 | Data-flow inventory: for query text, answers, feedback comments, citation snippets, source exports and model processing, record EU location, retention, deletion SLA, access role and source-owner recertification. | A table in `docs/system/` covers each data class with all 5 fields. | - | S |
| R26 | Simplify (2026-11-18): delete the Jira live tier and attachment extraction; keep the DynamoDB source lease (a `ListExecutions` guard cannot give mutual exclusion); test a filtered Retrieve for exact identifiers on an `ENHANCED` index and delete the exact-ID table only if it finds every fixture; keep the runtime answerability judge only if the golden set shows it pays for its model call; evaluate only through `/query` and log a retrieval trace per question. Module shape from the architecture review: answer generation as a real seam with 2 adapters; 1 Query pipeline outcome projected to response and audit; 1 owner and contract for the source record; 1 answer view-model in `rag-chat-core`. Accuracy fixes from the independent system evaluation: every question generated and capped, exact hits returned as `related` links; Confluence converted to Markdown that keeps tables, code and links, with the macro mapping of ticket 44 (code → fenced block; expand and panels → body under a label; include/excerpt, Jira, user, status, attachment → deterministic placeholder; unknown → `[macro: name]` + plain body); the vector index moved to `ENHANCED` in place (AWS-recommended, no re-ingestion); one grounding check per answer. | Each removal has a decision-log entry and no leftover code or settings; the guard and reservation are in the workflow fitness; experiments recorded with evidence. | R13, R19, R21 | M |
| R27 | Agent ready (2026-11-18): CLAUDE.md = `@AGENTS.md`; shared `.claude/settings.json` with guardrail hook, local settings untracked; `.python-version` + `scripts/doctor.sh`; `deploy-dev.sh --preflight` (account, bootstrap, model availability, cost tag, alert email); a new-account guide an agent can run top to bottom; a verified dev deploy in a new account from a fresh clone. Tickets 00a–00e are built here; 00f is the deployer's only ticket and runs last, after every build ticket. | Fresh clone → doctor PASS → preflight PASS → dev deploy → documented smoke result, with every guess turned into a fix. | Plan committed | M |

## Open questions (owner)
- How many GitLab projects, Confluence spaces and documents? (gitlab.com rate limits are 2,000 requests/min per user)
- Is the `project` cost tag active? (ticket 63)
