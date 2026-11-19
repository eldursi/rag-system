# Requirements

This page is a simple list of what the RAG system must do and how well it must do it.
Each requirement names the decision it comes from and the evidence that it holds today.

## What the system is for

1. Employees ask a question in plain words and get a short answer.
2. Every answer cites the approved GitLab and Confluence pages it came from.
3. When those pages do not support an answer, the system says so instead of guessing.
4. All data and all model calls stay in the EU, and spend stays under a fixed limit.
5. Operators can pause it, see what it did for each question, and deploy it from this repository.

## How to read the tables

- **Source** names the decision behind the requirement. "ADR-00nn" is a file in `docs/adr/`.
  "D-nn" is an entry in the [decision log](decision-log.md). "Owner" is a dated owner decision.
- **How we know** gives the evidence. "Test" names a test file and test name in this repository.
  "Live" names a row of the [live proof of 2026-11-18](live-proof-2026-11-18.md).
  "Not yet proven" says what is still needed.
- A few words have a special meaning here:
    - A *citation* is a link from the answer to the source page that supports it.
    - A *refusal* is the reply "the sources do not answer this". It is a normal answer, not an error.
    - The *index* is the searchable copy of the approved pages.
    - The *sync* is the scheduled job that copies changed pages into the index.
    - A *tombstone* is the record that removes a deleted page from the index.
    - The *watermark* is the time of the last complete sync of a source.
- The longer, code-grounded versions of these lists are
  [functional requirements](system/functional-requirements.md) and
  [non-functional requirements](system/non-functional-requirements.md).

## Functional requirements

What the system must do.

| ID | Requirement | Source | How we know |
|---|---|---|---|
| FR-1 | A user can ask a question (`POST /query`) and get an answer with citations to approved GitLab and Confluence pages. | ADR-0017, ADR-0010, D-49, D-53 | Test: `src/modules/serving/handler.test.ts` "returns 200 with an answer for an agentic query"; `src/modules/answering/answer-policy.test.ts` "returns a grounded answer with resolved citations when the grounding check passes". Live: "A grounded question gets a cited answer." |
| FR-2 | The system refuses when the sources do not support an answer, and a refusal is a normal reply (HTTP 200, `refused: true`). | ADR-0008, D-37, D-49 | Test: `answer-policy.test.ts` "refuses gracefully (not a block) when ungrounded (ADR-0008)"; `handler.test.ts` "returns 200 with refused=true when ungrounded". Live: "An out-of-corpus question is refused." |
| FR-3 | A question that names an identifier (for example a service name) gets a normal answer, and an exact match that the answer does not cite comes back as a `related` link. | D-53, D-69 | Test: `src/modules/router/router.test.ts` "returns an uncited exact hit under related, not as a citation". Live: "An identifier question gets an answer." |
| FR-4 | Every response carries a `traceId`, so a user can report a problem with one exact answer. | D-69, D-76 | Test: `handler.test.ts` "mints a traceId when none is supplied"; `src/adapters/serving/lambda-handler.test.ts` "echoes the API Gateway request id as the response traceId". Live: step 3 of the live proof reads `traceId` from a real answer. |
| FR-5 | A user can send thumbs up or down, with an optional comment, for an answer (`POST /feedback` with its `traceId`). | ADR-0002, D-26 | Test: `src/modules/serving/feedback-handler.test.ts` "records a valid up-vote and returns 200", "400s a missing traceId". Live: the Bruno run (step 9) passed the feedback request with a captured `traceId`. |
| FR-6 | Every answer shows the age of the index, and warns when the index is older than 48 hours (stale) or when some sources could not be updated (partial). | D-75, D-78 | Test: `handler.test.ts` "answers from a stale index and marks it stale", "answers from a partial index and marks it partial"; `frontend/packages/rag-chat-core/test/answer-view.test.ts` "warns when the index is stale". Not yet proven: a completed real sync, then 48 hours without one. |
| FR-7 | The sync runs twice a day, at 03:00 and 15:00 UTC, and fetches only changed GitLab Markdown files and changed Confluence pages. | Owner 2026-11-18 (plan decision OD8: one batch update a day is enough, no webhooks; the code runs the batch twice a day, which meets it), D-39, D-77 | Test: `tests/fitness/sync-cadence.fitness.test.ts` "deploys exactly the declared schedule"; `ingestion/tests/test_change_only_sync.py` `test_an_unchanged_project_reads_only_its_head`. Not yet proven: a real GitLab or Confluence token (live proof, "Still unproven"). |
| FR-8 | The sync reads only the GitLab projects and Confluence spaces in the deploy configuration, and only `.md` files from GitLab. The lists ship as files inside the exporter package, so a change needs a redeploy. | ADR-0010, D-11, D-121, AGENTS.md rule 7 | Test: `ingestion/tests/test_change_only_sync.py` class `TestGitLabScope`; `ingestion/tests/test_confluence_config.py`; `ingestion/tests/test_allowlist.py`; `tests/export-allowlist-synth.test.ts` "keeps the lists out of the Lambda environment, which stays far below 4 KB". Live: the seed corpus was indexed, 11 of 11 documents. Not yet proven: a real source and token. |
| FR-9 | A page deleted at the source is tombstoned, so it stops being cited. | D-50, D-77 | Test: `ingestion/tests/test_engine.py` `test_a_key_missing_from_seen_keys_is_tombstoned`; `ingestion/tests/test_confluence_sync.py` `test_removed_page_tombstones_page_and_sidecar`. Not yet proven: a real source and token. |
| FR-10 | Withdrawn content stops being cited: a page labelled deprecated, a confirmed deletion, and an old version whose newer version could not be read. | D-101 (amends D-61, D-77) | Test: `ingestion/tests/test_withdrawn_content.py` `test_a_deprecated_label_added_without_an_edit_refetches_the_page_and_flags_its_sidecar`, `test_the_old_object_stays_but_its_sidecar_says_deprecated`. Not yet proven: a real Confluence space. |
| FR-11 | Confluence pages are stored as the HTML that Confluence renders (`export_view`), so headings, tables, code blocks, links and rendered macros reach the Bedrock parser. | D-126 (supersedes D-62) | Test: `ingestion/tests/test_change_only_sync.py` `test_both_base_url_forms_build_correct_request_urls`, `test_a_fetched_page_stores_the_rendered_export_view_body`; `ingestion/tests/test_confluence_sync.py` `test_page_text_is_the_rendered_body_under_an_escaped_title_heading`. Not yet proven: real Confluence pages (the research's 20-page dev check). |
| FR-12 | A document that cannot be used (not UTF-8, over 1 MB, or metadata over the 1 KB cap) is set aside (quarantined) with an alarm, and the rest of the sync continues. | D-61, D-25 | Test: `ingestion/tests/test_error_policy.py` `test_a_non_utf8_file_is_quarantined_and_nothing_else_is_affected`, `test_a_file_over_1_mb_is_quarantined`; `tests/fitness/sync-alarms.fitness.test.ts` "alarms every quarantined document through a metric filter on each exporter log group". |
| FR-13 | A project or space that cannot be read keeps its documents, is marked stale, and the rest of the sync completes with `partial = true`. | D-74 | Test: `ingestion/tests/test_project_isolation.py` `test_the_other_projects_sync_and_nothing_in_the_failing_one_is_tombstoned`, `test_partial_is_true_with_a_stale_project_and_cleared_after_repair`. |
| FR-14 | A first sync that is too large for one run saves its progress and finishes in later runs. | D-96 | Test: `ingestion/tests/test_run_budget.py` `test_a_budget_stop_leaves_scope_2_for_the_next_run_which_completes`. Not yet proven: a real source large enough to need 2 runs. Known limit: a first GitLab sync of about 960 projects does not finish, because the listing runs before the time check (ticket 69, not built). |
| FR-15 | Only one sync runs per source at a time, and a source's watermark moves forward only after a complete, error-free run. | D-27, D-28, D-70 | Test: `ingestion/tests/test_source_lease.py` `test_a_second_execution_cannot_take_a_live_lease`; `tests/fitness/source-record.fitness.test.ts` "the commit runs only after a COMPLETE job with zero failures and a complete export". Live: "The source commit is transactional.", "A second owner cannot commit.", "A failed sync cleans up." |
| FR-16 | The organisation has a daily question cap (default 10): past it, every question gets HTTP 429 `cost/over-cap` until 00:00 UTC. | ADR-0007, D-14, Owner 2026-11-18 (`dailyCap`) | Test: `src/adapters/dynamo/dynamo-cost-guard.test.ts` "blocks when the org-wide daily cap is reached", "uses a fresh counter key after UTC day rollover". Live: "The daily cap blocks questions past 10." |
| FR-17 | An operator can pause all answers (HTTP 503 `freshness/paused`), and can resume only after recording that the withdrawn content is gone. | D-26, D-42, D-75 | Test: `tests/freshness-control.test.ts` "latches pause with an operator and reason", "refuses resume unless every evidence projection was verified and recorded"; `handler.test.ts` "returns 503 while an urgent withdrawal is paused". Live: "The operator pause blocks answers." |
| FR-18 | Backstage shows a chat widget and an optional page, and its backend plugin checks sign-in before it forwards a question to the API. | D-90, D-91, D-92, D-93 | Test: `frontend/packages/backstage-plugin-rag/test/plugin.test.ts` "registers the classic plugin with id rag and exports the widget and the page"; `frontend/packages/backstage-plugin-rag-backend/test/router.test.ts` "no credential gets 401 and the RAG API is not called". Not yet proven: an install in a real Backstage host. |
| FR-19 | A Bruno collection lets a person call the deployed API by hand (8 requests). | AGENTS.md "Where to look"; `bruno/README.md` (no D- entry) | Test: `tests/bruno-collection.test.ts` "finds the 8 requests", "names every public route of the serving handler". Live: on 2026-11-18 the collection had 6 requests, and 6 of 6 requests and 13 of 13 assertions passed (step 9). Live: deploy 8 ran all 8 requests: 7 passed, and request 7 was skipped in mode none (verification check 3). Not yet proven: request 7 in mode secret-header. |
| FR-20 | A small diagnostic console on `GET /` lets an operator ask questions in a browser without Backstage. | D-105 (L8), ADR-0019 | Test: `tests/fitness/query-api.fitness.test.ts` "serves the console on GET / from a data-free UI Lambda". Live: the Bruno run reached the dev console (step 9). |
| FR-21 | A question that looks like a prompt attack is refused, and 6 types of personal data in an answer are masked (names, emails, phones and usernames are not; D-125, not deployed as of 2026-11-19). | D-99, D-118, D-125, ADR-0008 | Test: `handler.test.ts` "refuses a question the input guardrail blocked, and audits the guardrail kind (ticket 15)"; `tests/fitness/guardrail-version.fitness.test.ts` "masks PII in the answer (ANONYMIZE on output only) and carries no grounding filter", "does not mask NAME, EMAIL, PHONE or USERNAME, and still masks the other 6 entities (D-125)". Live: a prompt attack was refused on deploy 8 (verification 2.6). Not yet proven: the D-108 trace name `guardrail-intervened/input` on a live deploy. |
| FR-22 | The API rejects a bad request with HTTP 400 before any paid work: bad JSON, no text, text too long, or no idempotency key. | D-36, ADR-0019 | Test: `lambda-handler.test.ts` "rejects a missing idempotency key with 400", "rejects text over the max length with 400". Live: the Bruno run passed "400 on a missing idempotency key" (step 9). |
| FR-23 | A user can ask a follow-up question in the same conversation: the answer returns a `sessionId`, and the next question sends it in the `x-rag-session-id` header. In mode `secret-header` only the same signed-in user can continue the conversation; in mode `none` anyone who holds the id can. "New conversation" starts over. | D-120, D-122, ADR-0019 amendment | Test: `src/modules/router/router.test.ts` "hands the caller session to generation and returns the session the turn ended in", "another user's token starts a new session: 200, never a 4xx, and the mismatch is in the audit record"; `frontend/packages/rag-chat-ui/test/useRagConversation.test.tsx`. Not yet proven: a follow-up on a live deploy, and the error text of a stale session (deploy 11). |

## Non-functional requirements

How well the system must do it: where data lives, cost, failure, security, operations and upkeep.

| ID | Requirement | Source | How we know |
|---|---|---|---|
| NFR-1 | **EU only.** Every stack deploys to eu-west-1. Every model call uses an `eu.` inference profile (a route that sends calls only to EU regions). The deploy refuses any other model. | AGENTS.md rule 1, Owner 2026-11-18, D-45, D-56 | Test: `tests/fitness/region.fitness.test.ts` "every stack in the app is eu-west-1"; `tests/model-residency.test.ts` "refuses a profile with any destination outside the allowed regions"; `tests/model-config.test.ts` "refuses a global or non-EU inference profile for either model". Live: deployed to eu-west-1 with an `eu.` Haiku 4.5 profile. |
| NFR-2 | **Cost ceiling, real time.** The daily question cap (FR-16) is the hard limit; a redeploy changes it. | ADR-0007, D-14, Owner 2026-11-18 | Test: `tests/fitness/cost-controls.fitness.test.ts` "DEFAULT_DAILY_CAP is the conservative day-one value"; `query-api.fitness.test.ts` "honors allowedOrigins and dailyCap CDK context overrides". Live: "The daily cap blocks questions past 10." |
| NFR-3 | **Cost ceiling, monthly stop.** A monthly budget on the `project` cost tag (default 50 USD) stops all answers at 100% of actual spend (HTTP 429 `cost/kill-switch`). | ADR-0018, D-84 | Test: `cost-controls.fitness.test.ts` "ACTUAL 100% trips the circuit breaker; the 3 early warnings go to OpsAlerts"; `tests/circuit-breaker.test.ts` "writes the kill-switch item the cost guard checks". Not yet proven: a real budget notification that reaches the breaker. |
| NFR-4 | **Cost alerts.** A daily budget (default 20 USD) and a cost anomaly monitor (10 USD or more) only alert; an unrecognised budget message also alerts. Model spend is tagged so the budgets can see it. | D-56, D-84, D-97 | Test: `cost-controls.fitness.test.ts` "the daily budget is alert-only: tag-scoped, default 20 USD, never wired to the breaker", "the subscription alerts OpsAlerts immediately at 10 USD or more through ThresholdExpression"; `circuit-breaker.test.ts` "does not engage, and logs one RAG_BREAKER_UNRECOGNISED line with the reason". Live: the stack subscribed to the account's existing anomaly monitor (deploy attempt 6). Not yet proven: tagged spend; activate the `project` cost tag, then wait up to 48 hours (24 hours for the tag to appear, then up to 24 hours to activate, ADR-0018 amendment; Budgets data refreshes every 8-12 hours). |
| NFR-5 | **Fail closed on audit.** An answer is never sent unless its audit record was written (HTTP 502 `audit/backend-unavailable`). A rejected request is audited best effort. | ADR-0019, AGENTS.md rule 8 | Test: `handler.test.ts` "fails closed when the audit log cannot be written"; `lambda-handler.test.ts` "still returns 400 (not 500) if auditing a rejected request fails". |
| NFR-6 | **Fail soft on exact lookup.** If the identifier lookup fails, the answer still comes back, without `related` links, and the fault is audited. | D-98 | Test: `router.test.ts` "answers without related links on ... and audits the fault (D-98)", "records no lookup fault on a healthy lookup". |
| NFR-7 | **Fail closed on checks.** If the grounding check, the pause check or the cost check cannot run, the system answers nothing and starts no paid work. | ADR-0008, D-75, D-26 | Test: `answer-policy.test.ts` "fails CLOSED: surfaces the error when the GROUNDING backend fails, never an answer"; `dynamo-freshness-gate.test.ts` "fails closed when DynamoDB cannot prove the pause is off"; `router.test.ts` "does not start retrieval after an ambiguous cost-guard failure". |
| NFR-8 | **Sync failure stays contained.** One missed sync does not make the index stale. A failed GitLab branch still lets Confluence sync. Network errors retry with backoff. | D-39, D-61, D-98 | Test: `sync-cadence.fitness.test.ts` "one missed run does not mark the index stale"; `sync-alarms.fitness.test.ts` "runs the Confluence branch after a GitLab failure, then fails the execution (D-98)"; `test_project_isolation.py` `test_an_api_error_is_retried_before_the_project_is_marked_stale`. |
| NFR-9 | **No SLA.** The service is internal with no promised uptime; recovery is a manual rebuild. Every answer path ends before the API Gateway timeout with a typed error. | D-26, D-33 | Test: `handler.test.ts` "returns and audits a typed timeout before the Lambda hard-stop reserve". |
| NFR-10 | **API protection.** Context `apiProtection` has 2 modes: `none` (default, no authentication, owner-accepted risk) and `secret-header` (only requests with the shared `x-rag-proxy-secret` header). | ADR-0019, ADR-0020, D-63, D-95 | Test: `query-api.fitness.test.ts` "has exactly the none and secret-header API protection modes (ADR-0020)"; `tests/api-protection.test.ts` "grants the query Lambda read access to that secret only"; `lambda-handler.test.ts` "rejects feedback without the right header and writes nothing". Live: mode `none` served the smoke test. Not yet proven: mode `secret-header` in a deployed account. |
| NFR-11 | **No secrets in the repository.** Source tokens and the proxy secret live in AWS Secrets Manager; the Backstage plugin never logs the secret. | AGENTS.md, D-93, D-95 | Test: `tests/no-committed-credentials.test.ts` "finds tracked files to scan" (then scans each one); `tests/fitness/wiring.fitness.test.ts` "creates the GitLab and Confluence credential secrets for ingestion"; `router.test.ts` (backend plugin) "sends x-rag-proxy-secret on /query and /feedback when set, and never logs it". |
| NFR-12 | **No document-level access control, by design.** Only pages every employee may read are indexed; that rule is a process on the source accounts, not code. | ADR-0010, AGENTS.md rule 7 | Not yet proven: the owner's review of what the GitLab and Confluence service accounts can read (`docs/system/failure-modes.md` S5). |
| NFR-13 | **Privacy.** Error replies carry no internal detail. The Backstage plugin forwards only a hash of the user. Audit records and feedback are kept for 1 month. The audit record keeps a SHA-256 of a conversation session id, never the id. | D-26, D-36, D-93, D-122 | Test: `handler.test.ts` "withholds a raw AWS failure message but keeps it in the audit record"; backend `router.test.ts` "logs the hashed user, route, status and traceId, never the question or the entity ref"; `tests/fitness/stack-ownership.fitness.test.ts` "enforces one-month audit and feedback retention in the target stack". |
| NFR-14 | **Production deploys only from GitLab CI.** A laptop deploys only to dev, through `./scripts/deploy-dev.sh`. | AGENTS.md "Gotchas", D-65 | Test: `tests/production-deploy-guard.test.ts` "refuses a raw production context outside GitLab CI"; `tests/block-non-dev-deploy-hook.test.ts` "denies every non-dev deploy entry point and asks before the dev deploy". Not yet proven: a GitLab CI pipeline run (D-103: the pipeline has not run). |
| NFR-15 | **Alarms.** Each failure that matters raises an alarm on the shared `OpsAlerts` topic: API errors, Lambda errors, model throttles, refusal rate, audit delivery, sync failure, freshness, quarantine, stale project, cap reached and kill-switch. | D-76, D-94 | Test: `tests/fitness/observability.fitness.test.ts` "alarms on Bedrock throttles, the Refusal rate and audit-delivery failures, all to SNS"; `sync-alarms.fitness.test.ts` "alarms SUM < 1 over the derived freshness window with TreatMissingData BREACHING, per source". Live: "Observability exists." and "A freshness alarm fires when no sync has run." Not yet proven: a test alarm delivered by email (subscription confirmed 2026-11-18). |
| NFR-16 | **Audit record.** Every request writes one record with `outcome`, `status`, `errorKind`, `retrievalTrace` and `citedUris`. One dashboard, X-Ray tracing and API access logs exist. | D-69, D-76 | Test: `handler.test.ts` "answers an identifier query in the answer lane and audits it"; `observability.fitness.test.ts` "builds one dashboard". Live: "Every outcome is audited." and "Observability exists." |
| NFR-17 | **Runbook.** `docs/RUNBOOK.md` gives each alarm its meaning and first action, and `docs/system/failure-modes.md` lists what can fail and what catches it. | AGENTS.md "Operating", D-94 | Test: `tests/doc-drift.test.ts` "names every validate job in the runbook, so none can be quietly dropped from the list". Not yet proven: no test checks that every alarm has a runbook entry. |
| NFR-18 | **Deploy guide.** A person or agent with no context can deploy to the company account from `DEPLOYER.md`, and to a dev account from `docs/deploy-dev-from-a-laptop.md`; human-only steps are marked. | D-72, Owner 2026-11-18 (GOAL) | Test: `tests/deploy-guide.test.ts` "marks the human-only steps", "names the preflight and deploy flags the script implements". Live: "The deploy works end to end." (attempt 6). Not yet proven: a deploy by the deployer agent in the company account. |
| NFR-19 | **Doctor, preflight and smoke test.** `./scripts/doctor.sh` checks the toolchain; `deploy-dev.sh --preflight` checks the account read-only; `pnpm run smoke` checks a deployment in 7 steps. | D-46, D-67, D-72, D-94 | Test: `tests/doctor-script.test.ts` "exits 0 on this machine and prints one PASS line per tool"; `tests/deploy-preflight-cli.test.ts` "fails with 3 fix lines for a wrong account, a missing bootstrap and an unavailable base model"; `tests/smoke-script.test.ts` "passes every check and states the budget it spent". Live: "The deployed API passes the smoke test." (7 of 7). |
| NFR-20 | **Layering.** AWS SDK imports live only in `src/adapters/**` and `infra/**`, and `src/modules` imports nothing from `src/adapters`. | AGENTS.md rule 3, ADR-0012 | Test: `tests/fitness/no-aws-in-core.fitness.test.ts` (imports no AWS SDK/CDK; imports nothing from src/adapters); `tests/fitness/adapters.fitness.test.ts` "every port has a fake test double". |
| NFR-21 | **One answer gate.** Every answer passes through `AnswerPolicy.finalise`, and the code-only agentic path (managed-kb, ticket 61) sets `maxAgentIteration` to 2 or 3. | AGENTS.md rule 5, D-49 | Test: `handler.test.ts` "refuses an ungrounded generated answer through one Answer policy grounding check (D-49)"; `tests/fitness/max-agent-iteration.fitness.test.ts` "rejects values above our ceiling". |
| NFR-22 | **Configuration, not code.** Models are CDK context, and one env contract lists every query Lambda variable with its default. | AGENTS.md rule 2, D-45, D-104 | Test: `tests/fitness/env-contract.fitness.test.ts` "composes the production app from exactly the variables infra deploys"; `src/compose.test.ts` "names each missing required variable at cold start". |
| NFR-23 | **Shared contracts.** The API response and the source record each have one contract file that both sides test against. | D-60, D-70, D-91 | Test: `tests/fitness/query-response-contract.fitness.test.ts` "the index status carries exactly the contract fields"; `frontend/packages/rag-chat-core/test/contract.test.ts`; `src/adapters/dynamo/source-record.contract.test.ts`; `ingestion/tests/test_source_record.py`. |
| NFR-24 | **Green checkpoint.** A change is done only when 4 checks pass: `pnpm run check`, the ingestion suite, the evaluation suite and `mkdocs build --strict`. | AGENTS.md "Workflow for a plan row", D-103 | Test: the 4 commands themselves (counts recorded per ticket). Not yet proven: a GitLab CI run of the same jobs (D-103). |
| NFR-25 | **Answer quality is measured.** A golden set of questions runs through `/query` and gates on citation recall and refusal correctness. | ADR-0002, D-83 | Test: the scoring tests in the evaluation suite (`test_scoring.py` `test_expected_source_cited_passes`); `tests/evaluation-schedule.test.ts` "points the runner at the /query API and the audit log group". Not yet proven: an owner-approved golden set (ticket 13). |
| NFR-26 | **Documentation.** The docs build with no broken links, state the numbers the code uses, hold no live account id or URL in current guides (dated proof pages and the dev try-it wizard name the dev account), hand no reader a dangerous command, and use plain words. | AGENTS.md rule 10, D-73, D-82, Owner 2026-11-18 (plain language) | Test: `mkdocs build --strict`; `tests/doc-drift.test.ts` "every hour these documents attribute to the sync is one the code schedules"; `tests/deploy-guide.test.ts` "current docs carry no live account id or endpoint"; `tests/doc-unsafe-commands.test.ts`. Not yet proven: plain language has no automatic check. |

## How we score against common RAG practice

*Dated 2026-11-18. Moved from tab 2 of the retired System Map ([D-117](decision-log.md#d-117)).*

RAG (retrieval-augmented generation) means: find the passages that match a question, then let a
model write the answer from them. On 2026-11-18, before the build tickets, the code was checked
against all 51 practices of the AWS Well-Architected Generative AI Lens (version 2025-11-19). 6
practices cover model training and do not apply.

| Pillar | Meets | Partial | Gap | Does not apply |
|---|---|---|---|---|
| Operational excellence | 3 | 6 | 1 | 0 |
| Security | 2 | 6 | 1 | 1 |
| Reliability | 4 | 3 | 1 | 2 |
| Performance | 1 | 5 | 2 | 0 |
| Cost optimization | 2 | 4 | 1 | 2 |
| Sustainability | 2 | 1 | 0 | 1 |
| **Total** | **14** | **25** | **6** | **6** |

**Is this "naive RAG"?** The retrieval is; the answering is not.

- **Naive part.** The question is embedded once and the top 12 passages are taken by meaning only.
  Chunks are a fixed 512 tokens. There is no keyword search, no reranker on the default path, no
  query rewriting and no conversation memory.
- **Beyond naive.** An exact-ID lookup adds related links; deprecated documents are filtered out; a
  cite-or-refuse gate runs 1 grounding check and an answerability judge; every answer shows the index
  age; an audit record keeps the retrieval trace; hard cost brakes stop a runaway bill.
- **Closed during the build.** Tagged model spend (D-56, D-107) and budgets (D-84); answer length and
  temperature (D-57); monitoring (D-76); input and personal-data filters (D-99); the Legacy model
  (D-45 amendment); the IP allowlist (removed, D-48). A reranker exists only on the Converse path,
  which is off (D-100).
- **Still open.** Structure-aware chunking (ticket 17); reranking measured against today's path
  (ticket 21); query rewriting for follow-up questions (ticket 23, only if the owner wants memory);
  measured evaluation against a golden set (tickets 13 and 42).

*(Update 2026-11-19, [D-120](decision-log.md#d-120): follow-up questions now continue a Bedrock
`RetrieveAndGenerate` session, so "no conversation memory" above is no longer true. Our own rewrite
step (ticket 23) stays the fallback if the evaluation shows weak follow-up answers. The 2026-11-18
scores are not changed.)*

The 2026-11-18 scores are not re-run after the build. The AWS best-practices check of the same day
([aws-best-practices-2026-11-18.md](aws-best-practices-2026-11-18.md)) covers the deployed system.

## Not required (by decision)

These are left out on purpose. Adding one starts with a new decision.

- **Jira.** The Jira live tier is deleted. Source: D-47; `tests/no-live-tier.test.ts` keeps it out.
- **Document-level access control.** Only employee-readable pages are indexed instead. Source: ADR-0010, AGENTS.md rule 7.
- **Webhooks or real-time sync.** The owner decided that one batch update a day is enough (plan decision OD8). The code syncs twice a day (03:00 and 15:00 UTC, D-39), which is more often than that. A webhook adds a public route and a GitLab Premium dependency. Source: Owner 2026-11-18, spec "Out of Scope".
- **Per-team cost.** The cost cap is org-wide only. Source: ADR-0005, AGENTS.md rule 6.
- **IP allowlist.** It was removed. Source: D-48, ADR-0019; `query-api.fitness.test.ts` "keeps no allowedCidrs or aws:SourceIp gate in code, scripts or deployment config".
- **Non-EU models.** `global.` and non-EU profiles are refused at deploy. Source: D-45, AGENTS.md rule 1.
- **Attachments.** Attachment capture and extraction are deleted. Source: D-71; `tests/no-attachment-extraction.test.ts`.
