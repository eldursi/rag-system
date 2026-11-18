# Spec: architecture review 2026-11 — simpler, cheaper, measurable, ready for go-live

Status: history: the 2026-11 review plan; status lives in each ticket. (Changed 2026-11-18 from `ready-for-agent`: most tickets are done, and the sync now runs at 03:00 and 15:00 UTC, so "nightly" below is the wording when this spec was written.)

Evidence and rationale: `docs/plans/architecture-review-2026-11-plan.md` (rows R0–R27; R9 dropped, so 27 active recommendations; reviews behind it in `reports/`) and the
"RAG System Map" artifact. Tickets: `issues/` in this folder, numbered; build order follows the
`Blocked by` lines. Revised 2026-11-18 for simplicity (see Further Notes).

## Problem Statement

Colleagues will ask questions inside the company Backstage portal and expect a cited answer from
approved GitLab Markdown and Confluence pages, or an honest Refusal. The system works in dev on a
10-document seed corpus, but it is not ready for real use:

- **Cost is not under real control.** The tag-scoped daily budget probably never sees model spend,
  there is no monthly budget or anomaly alert, and answer length and temperature are not set.
- **One broken file or repo ages the whole index.** A single unreadable file withholds the Source
  Watermark, and after 28 hours every question is refused.
- **Sync does not scale.** Every run walks every repo and downloads every Markdown file and every
  Confluence page, only to find that almost nothing changed.
- **There are more moving parts than the job needs.** Each source has its own copy of the sync
  logic; a DynamoDB lease, a switched-off Jira tier and a switched-off attachment pipeline add code
  and risk without a user.
- **Ordinary questions skip the model.** A loose identifier pattern sends questions such as "read/write access" or "not UTF-8" to the exact lane, which returns a raw chunk, checks it against itself and does not count against the cap.
- **Confluence pages lose content.** Table cells run together, code blocks are dropped and link URLs vanish.
- **Answer quality is unmeasured and retrieval is basic.** Fixed 512-token chunks lose their
  headings, search is semantic only, there is no reranking, no calibrated evaluation, and the audit record lists only cited URIs,
  not what was retrieved or its scores.
- **Access and decisions have drifted.** The IP allowlist conflicts with Backstage-only access, the
  legacy stack still sets fail-open defaults, and several ADRs and facts are stale.
- **A fresh clone is not agent ready.** The plan itself is not committed; Claude Code reads a stale 29.9 KB CLAUDE.md instead of AGENTS.md; this machine's agent settings (with its paths and account id) are tracked while no shared settings or guardrail hooks exist; Python is not pinned; there is no doctor or preflight; and the new-account guide still describes the retired Bedrock Model access page.
- **Production go-live is unclear**, including the GitLab and Confluence credentials and how Backstage reaches the API.

## Solution

Small, independently shippable slices that keep every existing safety property (Grounding,
Citation resolution, cost cap, Tombstones, EU residency) and:

1. Make spend visible and bounded: tagged model spend, a monthly budget with early and forecast
   alerts, anomaly detection, and explicit temperature and output limits.
2. Make sync cheap and failure local: one shared ingestion engine; nightly change-only sync (GitLab
   commits, Confluence page versions); per-document quarantine and per-project isolation; one index
   age shown with every answer instead of refusing.
3. Remove what has no user: the Jira live tier, attachment extraction, the IP
   allowlist, the CloudFront web app, per-file hash manifests; later, the exact-ID table and the
   answerability judge if evidence shows they add nothing.
4. Fix the two accuracy defects first: every question is generated, grounded and capped, with exact-lookup hits returned as related links; Confluence converts to Markdown that keeps tables, code and links. One grounding check per answer.
5. Make quality measurable through the API, then improve it on evidence: golden set and judge,
   a cheaper model, stronger guardrails, a Converse path, structure-aware chunking, query
   rewriting and EU reranking.
6. Refresh the decision record and requirements, and give the owner a go-live checklist.
7. Make the repo agent ready first (tickets 00a–00f): one instruction file every agent loads, shared settings and guardrails, a doctor and a deploy preflight that print their own fixes, and a new-account guide an agent can run top to bottom, proven by a verified dev deploy in a new AWS account from a fresh clone.

## User Stories

1. As an employee, I want to ask a question in Backstage and get an answer with Citations, so that I can trust and check it.
2. As an employee, I want an honest Refusal when the docs do not support an answer, so that I am never misled.
3. As an employee, I want answers to keep working when one repo or space fails to sync, so that one team's problem does not block everyone.
4. As an employee, I want every answer to show when the index was last updated, so that I can judge how current it is.
5. As an employee, I want a visible warning when the index is older than expected, so that I check important answers at the source.
6. As an employee, I want answers phrased consistently for the same question, so that I trust the system.
7. As an employee, I want concise answers, so that I can read them quickly.
8. As an employee, I want a Citation to point at the section that supports the answer, so that I do not search a long file.
9. As an employee, I want exact identifiers declared in docs (such as a Jira key or feature flag) to keep finding their document, and ordinary questions never mistaken for identifiers, so that every question gets a generated, grounded answer.
10. As an employee, I want to ask a follow-up like "and in prod?" (if the owner confirms the need), so that I do not repeat context.
11. As an employee, I want a distinct message when the daily question cap is reached, so that I know it is not a fault.
12. As an employee, I want a distinct message when answering is paused by an operator, so that I understand why.
13. As an employee, I want error messages that make sense inside Backstage, so that I am not told to use a VPN.
14. As an employee, I want the chat to look native in Backstage, so that it feels part of the portal.
15. As an employee, I want to rate an answer up or down, so that the team can improve quality.
16. As the owner, I want model spend attributed to this project, so that the budget sees what generation costs.
17. As the owner, I want a monthly budget with alerts at 50%, 80% and 100% and a forecast alert, so that I hear about overspend early.
18. As the owner, I want anomaly detection on this project's spend, so that sudden jumps are flagged.
19. As the owner, I want the automatic stop tied to the monthly budget, so that a planned full re-index cannot switch the service off.
20. As the owner, I want a ceiling on output tokens per answer, so that a single answer cannot run up cost.
21. As the owner, I want the model chosen by measured quality and cost, so that I pay for the cheapest model that meets the bar.
22. As the owner, I want every model, guardrail and reranker call to stay in the EU, checked against the real destination regions, so that data residency holds.
23. As the owner, I want to switch models through configuration, so that new models need no code change.
24. As the owner, I want a Converse generation path behind a switch, so that any Bedrock model and EU reranking become possible.
25. As the owner, I want a rollback to today's generation path, so that an experiment can be undone quickly.
26. As the owner, I want a calibrated golden set with real bars, run through the API, so that every change is measured on what users get.
27. As the owner, I want evaluation to run on a schedule and in CI, so that regressions are caught.
28. As the owner, I want the grounding threshold calibrated from data, so that Refusals are neither too eager nor too lax.
29. As the owner, I want prompt-attack and content filters on questions and PII masking on output, so that obvious abuse is blocked.
30. As the owner, I want query rewriting and reranking kept only if they beat the baseline, so that accuracy improves without guesswork.
31. As the owner, I want structure-aware chunks that carry their heading path, so that retrieval keeps each section's context.
32. As the owner, I want the IP allowlist removed and the accepted risk of an unauthenticated API recorded in an ADR, so that the decision is explicit.
33. As the owner, I want the unused CloudFront web app, Jira tier and attachment pipeline removed, so that there is less to run and secure.
34. As the owner, I want features that do not earn their cost (the answerability judge, the exact-ID table) removed on evidence, so that the system stays small.
35. As the owner, I want a production go-live checklist with service-account credentials, so that the first production sync works and does not depend on one person.
36. As the owner, I want a data-flow inventory with location, retention, deletion and access for each data class, so that governance questions have answers.
37. As the owner, I want the ADRs and decision log corrected, so that agents and engineers act on true facts.
38. As an operator, I want a quarantined document to raise an alert naming the source, project and path, so that I can fix it.
39. As an operator, I want transient GitLab and Confluence errors retried with backoff and `Retry-After`, so that a single hiccup does not fail a run.
40. As an operator, I want a project that cannot be read to keep its documents and raise an alarm, so that nothing is wrongly Tombstoned.
41. As an operator, I want an unchanged GitLab project to cost two API calls, so that a nightly run stays fast with many repos.
42. As an operator, I want only changed Markdown files and changed Confluence pages fetched, so that syncs stay inside rate limits.
43. As an operator, I want the ingestion job to run every night even when nothing changed, so that a job that failed the night before heals itself at no embedding cost.
44. As an operator, I want two sync runs never to overlap, so that the index is never written by two runs at once.
45. As an operator, I want a dashboard and alarms for latency, Refusal rate, throttles and errors, so that I can see health at a glance.
46. As an operator, I want each question's retrieved documents, their scores where the generation path provides them, and Citations in the audit record, so that I can tell a retrieval failure from a generation failure.
47. As an operator, I want a stale index to alarm without blocking answers, so that I fix it while users keep working.
48. As an operator, I want the operator pause to remain a hard stop, so that withdrawn content can be stopped immediately.
49. As a developer, I want one ingestion engine with a small adapter per source, so that a fix is written once and a new source is one adapter.
50. As a developer, I want each source deployed as its own function with its own role, so that least privilege and failure isolation hold.
51. As a developer, I want one env-var contract shared by infrastructure and application, so that a missing setting fails a test, not production.
52. As a developer, I want `cdk synth` to produce the same stacks on every machine, so that CI and laptops agree.
53. As a developer, I want the query construct to have no legacy default engine and no cost-table fallback, so that a missing setting fails loudly.
54. As a developer, I want source files free of NUL bytes, so that ordinary search tools work.
55. As a developer, I want current dependencies, so that security fixes are available.
56. As a developer, I want the Backstage plugin to reuse one chat component, so that there is one UI to maintain.
57. As a developer, I want the response contract to pin every field, so that a renamed field fails a test.
58. As a developer, I want one agent instruction file, so that CLAUDE.md and AGENTS.md cannot disagree.
59. As a developer, I want every ticket to state its completion check, so that I never guess when it is done.
60. As an employee, I want Confluence tables, code blocks and links preserved, so that answers about ports, commands and runbooks are correct.
61. As the owner, I want one grounding check per answer and every answered question counted against the cap, so that cost is predictable.
62. As a developer, I want generation behind one seam with two adapters, so that the Converse path and reranking are adapters, not branches inside retrieval.
63. As a developer, I want each new response field to change one module, so that the response and audit record cannot drift.
64. As a developer, I want one writer and one contract for the source record, so that Python, Step Functions and TypeScript cannot disagree about the watermark.
65. As a developer, I want display decisions made once in the chat core, so that a new field is not built twice.
66. As the owner, I want to clone the repo on a new computer and have a coding agent deploy dev to a new AWS account without guessing, so that setup does not depend on this laptop.
67. As an agent, I want one instruction file that every agent loads, so that Claude Code and Codex start from the same true facts.
68. As an agent, I want a doctor and a deploy preflight that print the fix for each failure, so that I can repair the environment myself.
69. As the owner, I want production deploy commands blocked for local agents, so that only CI can deploy production.
70. As the owner, I want the system fully built and verified on the builder machine before handoff, so that the deployer agent only configures and deploys.
71. As a deployer agent, I want a list of the files I may change and a rule to stop when code would need to change, so that I stay within my role.
72. As a principal engineer, I want each change backed by a test at a stable seam and each AWS claim backed by a source, so that the design survives review.

## Implementation Decisions

- **Two roles** (owner, 2026-11-18): the builder (this machine, with dev AWS access) implements every ticket, including the measurements and experiments that need the dev account and the golden set, and pushes. The deployer (a limited coding agent on another computer) only configures and deploys from a fresh clone, following the deploy guide and editing only the files it lists; it never builds features and stops to report when code would need to change (ticket 00f, the last ticket).
- **Owner decisions are inputs** (2026-11-18): data stays in the EU (eu-west-1 storage; Bedrock calls through `eu.` geographic inference profiles, which route only to EU regions); stay on Knowledge Base + S3 Vectors because it is cheaper; models are configuration; cost first; managed services preferred; no IP allowlist and no API authentication for now (accepted risk); a stale index answers and warns; nightly batch updates are enough; GitLab is gitlab.com.
- **Shared ingestion engine**: one engine owns the run summary, writing bodies and sidecars (unchanged bytes not rewritten), exact-index rows supplied by the adapter, Tombstones, fail-closed listing, completeness, quarantine, retries and the sync state. Each source is an adapter with two operations: list changes since the stored state, and fetch one document. One handler selects the adapter from the existing `SOURCE_NAME` setting; infrastructure deploys it once per source, each function with its own role, secret, prefix grants, timeout and alarm.
- **Change-only nightly sync**: GitLab reads each project's default branch and its HEAD SHA and compares them with the sync state (2 calls when unchanged), then uses the compare API with `straight=true` to get added, changed, renamed and deleted `.md` files and fetches only those (a rename is judged on its old and new path separately against the allowed prefixes); it falls back to a full tree walk when there is no stored SHA, the default branch changed, compare fails or `compare_timeout` is true. Confluence lists each space's current pages without bodies (REST v2, 250 per page), fetches pages whose version rose or whose space, parent or title changed, moves a page's object when it changes space, and Tombstones page ids that disappeared from every configured space. The sync state (GitLab: project → default branch, SHA, status, last good sync; Confluence: page id → version) replaces the per-file hash Manifest. No webhook: with nightly batching it adds a public route and a Premium dependency and no speed.
- **Error policy**: transient errors (5xx, 429, timeouts, resets) retry up to 4 attempts with full-jitter backoff from 1 s, capped at 20 s per wait, honouring `Retry-After` up to 60 s, within 180 s of retry time per run. Permanent errors (not UTF-8, over 1 MB) quarantine the document with its GitLab blob id or Confluence version and reason (re-fetched only when that changes, also during a fallback walk), and alarm through a metric filter. An unread document keeps its object and holds back its project's SHA, so the next run retries.
- **Per-project isolation**: a project or space that cannot be read keeps its documents, is marked `stale` with its last good sync, and alarms; the rest of the run completes and the Source Watermark advances.
- **No overlapping runs**: the existing DynamoDB source lease stays and moves into the shared engine. A workflow guard was rejected: `ListExecutions` is eventually consistent, so it cannot give mutual exclusion. Only one ingestion job can run per Knowledge Base, and the workflow runs data sources one after another. Ingestion completion is polled, because Bedrock emits no ingestion event.
- **Freshness**: the gate returns `available` or `blocked`; only the operator pause blocks (503). Every response carries `index: { updatedAt, stale, partial }`: the oldest Source Watermark, whether it exceeds `indexWarnAfterHours` (default 48), and whether any source recorded projects, spaces or documents it could not update. StartIngestionJob runs every night, even with no changes, so a failed job heals itself.
- **Model residency check at deploy**: every model, guardrail-profile and reranker ARN is resolved; its destination regions must all be in an allowed-regions constant that defaults to the European regions `eu.` profiles route to. Foundation-model ARNs must be in eu-west-1, except the reranker, which must be in an allowed EU region; the guardrail profile is checked against a documented constant, because `GetInferenceProfile` cannot resolve it. Synth stays AWS-free.
- **Cost controls**: a tagged application inference profile becomes the generation model; a monthly tag-scoped budget gets 4 notifications and owns the automatic stop through the existing circuit breaker; the daily budget becomes alert-only; an anomaly monitor watches the project tag when deployed from the management account, otherwise AWS services; the daily question cap is the hard real-time limit and API Gateway throttling is best effort, because Budgets data updates up to three times a day, 8–12 hours apart. A Budget action with a deny policy was rejected (late, no clean reset, errors instead of the "paused" message).
- **Generation settings** become CDK context: temperature (default 0.2) and max output tokens (default ~800), sent through `textInferenceConfig`. Temperature is set without top_p.
- **Generation through Converse** is an experiment behind a switch (default off): `Retrieve` → optional Rerank → Converse → Answer policy. Citation contract: Evidence numbered `[1]..[k]`; unknown markers or no valid marker become a Refusal; the Answer policy receives only resolved Evidence. `RetrieveAndGenerate` stays the default and the rollback.
- **Retrieval accuracy**: measure query decomposition (built, off) and reranking (Bedrock Rerank in eu-central-1 on the Converse path, since eu-west-1 has none; whether RetrieveAndGenerate accepts an eu-central-1 reranker is undocumented and is tested once first) on the golden set; keep only what wins on accuracy per cost.
- **Custom generation prompts** must contain both `$search_results$` and `$output_format_instructions$`; custom prompts stay off until a live Citation proof.
- **Structure-aware chunking**: one object per heading section with a stable key, the heading path prepended and a section anchor in the Citation URL, written to a sibling prefix `gitlab-sections/` and indexed by an experimental Knowledge Base (no chunking) with its own index in the existing vector bucket, after ticket 51 sets the bucket's default index mode to `ENHANCED`. Cutover is an owner decision after the golden-set A/B.
- **Vector index mode**: move the existing index from `CLASSIC` to `ENHANCED` in place (AWS-recommended; no re-ingestion, no query change, no charge; reversible for pre-2026-09-30 buckets), so metadata filters (today `deprecated`) run before the vector search and stop returning fewer than top-k results. CloudFormation cannot set the mode: an operator step in dev, and a `GetIndex` assertion at go-live.
- **Exact identifiers**: keep the exact-ID table until a live test on the `ENHANCED` index shows a filtered Retrieve (`equals` on a list attribute) finds every identifier fixture; then delete the table and its writer.
- **Evaluation** runs only through `/query`: Citation recall on both paths; retrieval recall@k on the Converse path (the trace exists, D-100; the runner does not read it yet) from the per-question trace (read by the runner from the audit log by `traceId` with IAM credentials; never returned by the public API), Refusal correctness and an LLM judge for faithfulness and relevance; scheduled and gated in CI. The direct-Retrieve runner and the retrieval-parameters contract are removed. Each audit record carries the retrieval trace: retrieved keys, scores where available, cited flags. RetrieveAndGenerate returns only cited references without scores; Retrieve (Converse path) returns every result with its score; no second Retrieve call is added.
- **Router**: every question takes the answer lane: generated, checked by the Answer policy and counted against the daily cap. The exact lookup still runs on detected identifiers; a document it finds that is not cited is returned as a `related` link, not as Evidence, because RetrieveAndGenerate generates only from Knowledge Base results. Supplying exact documents as Evidence is decided on the Converse path. The frontend does not draw `related` yet (D-89).
- **Confluence conversion**: storage format becomes Markdown (heading levels, tables, fenced code with language, `[text](url)` links, lists); macros: code → fenced block with language; expand and info/note/warning/panel → body text under a short label; include/excerpt-include, Jira, user mention, status and attachment → deterministic placeholder such as `[jira: PAY-123]`; unknown → `[macro: name]` plus its plain-text body; no macro body is dropped silently; unchanged pages stay byte-identical.
- **One grounding check**: contextual grounding runs only in the Answer policy (`ApplyGuardrail`). The in-call guardrail is removed now (it holds only grounding) and returns with ticket 15 as a separate non-grounding guardrail that RetrieveAndGenerate applies to the question (prompt attack, content filters) and the answer (PII masking).
- **Module shape (2026-11-18 architecture review)**: (1) answer generation is its own module with a real seam: today's RetrieveAndGenerate adapter and the Converse adapter (ticket 16), both on one Knowledge Base retrieval module that maps results to Passages with keys and, where available, scores; both adapters pass one shared seam test suite until the legacy one is deleted; the retrieval port no longer carries generated text; Rerank is a step inside the Converse adapter, not a port. (2) The router becomes a Query pipeline (freshness gate → cost guard → exact lookup → generate → Answer policy) returning one outcome; the response and the audit record are two projections of it; answered requests audit fail-closed, rejected requests best effort, stated in the ADR that supersedes ADR-0009. (3) The shared ingestion engine is the only writer of the source record (`lock#` lease and `source#` watermark with `partial`); the workflow invokes an engine commit (after a `COMPLETE` job with zero document failures and a complete export: one transaction checks lease ownership, writes the watermark and releases the lease) and an engine release on failure paths; `contracts/source-record.contract.json` pins the record for the Python writer and the TypeScript reader. (4) `rag-chat-core` owns one answer view-model; each frontend surface renders it.
- **Answer gate**: Citations required + Guardrails grounding; the runtime answerability judge stays only if the golden set shows it improves Refusal correctness or faithfulness enough to pay for its model call.
- **Guardrails**: Standard tier through the EU guardrail profile is a switch (`guardrailTier`, default `classic`, D-99); the grounding filter stays Classic (D-106); grounding limits in eu-west-1: query 1,000, source 50,000 (service quota, not the 100,000 on the prose page), response 5,000 characters; the ApplyGuardrail call already clamps them.
- **Memory (only if the owner confirms)**: stateless; the client sends recent turns; the API rewrites a follow-up into a standalone Query, retrieves and grounds on it per turn, and passes short history to Converse.
- **Access**: the IP allowlist is removed; reserved concurrency, throttling and the cost cap stay; a new ADR supersedes ADR-0009. API protection becomes a configuration switch `apiProtection` (ticket 52): `none` in the test account, plus `secret-header` (D-95, ADR-0020). The target account's own pattern is still unconfirmed; if it is IAM signing, that is a new ticket.
- **Removals**: the Jira live tier and attachment extraction are deleted with decision-log entries; re-adding either starts from a new ticket.
- **Infrastructure cleanup**: the query construct requires an explicit engine and freshness table; optional static stacks are added only by explicit context flags; the CloudFront chat app is removed.
- **Shared env contract**: one data file lists every query-Lambda variable with required/optional and default; infrastructure writes from it and the composition root reads from it.
- **Package manager**: pnpm instead of npm (owner, 2026-11-18), pnpm 12, pinned by a `packageManager` field (pnpm switches itself to the pinned version; installed once with the standalone installer, no Corepack); `allowBuilds` in `pnpm-workspace.yaml` rules on every dependency build script, at least `esbuild`, because the default `strictDepBuilds` fails the install otherwise; scripts are called as `pnpm run <name>` because built-in commands such as `pnpm deploy` win over same-named scripts; done first in ticket 00c so every later ticket uses it.
- **Agent readiness (tickets 00a–00f, first in build order)**: CLAUDE.md becomes `@AGENTS.md` plus Claude-only notes (Claude Code reads AGENTS.md only when no CLAUDE.md exists in the folder or above it); the `docs/05` mirror is deleted; `.claude/settings.local.json` is untracked and a reviewed `.claude/settings.json` adds allow/ask/deny rules and a hook that blocks non-dev `cdk deploy`; `.python-version`, a pinned docs requirements file and `scripts/doctor.sh`; `deploy-dev.sh --preflight` checks account id, region, CDK bootstrap, model availability (inference profile → base models → `get-foundation-model-availability`; Anthropic use case via `PutUseCaseForModelAccess`) and alert email, read-only, each failure with its fix, and only warns on the cost tag (it appears after the first deploy and, in an Organization, is activated in the management account); settings deny every deploy entry point except `deploy-dev.sh`, while production protection stays in CI and IAM; the new-account guide uses one model name, marks human-only steps and has one exact expected smoke result; the dev account id and live URLs leave current docs. The plan, spec, tickets and cited reports are committed before cloning. The embedding model id becomes configuration (ticket 26).

## Testing Decisions

- A good test drives external behaviour through the highest seam: a request in, a response out; a synthesized template; a sync run against fakes. It never asserts private helpers or call order.
- **Seams (existing, preferred)**:
  1. Query behaviour: the composition root with fakes (`createFakeRouter` / `createProductionApp`) and `handleQuery`; prior art in the handler and compose tests. After ticket 48 most router tests move to this seam; generation adapters are tested only for their API mapping (ticket 47).
  2. Infrastructure: CDK synth templates and the fitness suite; prior art in the cost-controls, env-contract, query-api, sync-alarms, sync-cadence and observability fitness tests.
  3. Ingestion: `run_sync` on the shared engine with in-memory fakes of each source adapter; prior art in the ingestion unittest suite. Fakes return compare diffs, page listings and fetch results, so every sync rule is testable without GitLab or Confluence.
  4. Contract: the `query-response` contract tests (backend fitness test and `rag-chat-core`), and the `source-record` contract tests on both the Python and TypeScript side once ticket 49 adds them.
  5. Frontend: `RagClient` and `RagChat` tests, plus `backstage:check`.
  6. Quality: the golden-set evaluation through `/query` (live runner + offline scorer).
- Fitness tests are author-owned: tickets that change an architectural rule update the matching fitness test only together with the ADR or decision-log entry that changes the rule. Removing a feature removes its tests in the same change, with that entry.
- Every ticket runs the full green checkpoint (TypeScript check, both Python suites, strict docs build) and records test counts.

## Out of Scope

- API authentication, SSO and per-user document permissions (owner decision, revisit before wider rollout). This is a confidentiality risk, not only a cost risk: anyone who finds the URL can read the approved corpus through answers. The cheap controls (a proxy-injected secret header; a private API endpoint reached through a VPC endpoint) are recorded in the ADR (ticket 11); the owner chose to keep the API public for now (2026-11-18).
- Managed Knowledge Base (owner decision: cost), and S3 Vectors native hybrid search (not reachable through a Knowledge Base).
- GitLab webhooks and real-time sync (nightly is enough).
- Multi-region or disaster recovery, VPC endpoints and customer-managed KMS keys.
- Agentic multi-hop retrieval and new data sources beyond GitLab and Confluence.
- Fan-out of sync per project (dropped; change-only sync removes the need).
- Deleting the legacy stack before the owner's cutover decision.

## Further Notes

- Revision 2026-11-18 (technical fact-check, `reports/technical-fact-check.md`, claims re-checked): grounding source 50,000 in eu-west-1 (15); anomaly monitor by account type, `ThresholdExpression`, budget wording (04); EU check handles reranker and guardrail profile (01); preflight does not fail on `regionAvailability` (00d); cross-Region reranker on RetrieveAndGenerate is tested, not assumed (21, 16); `.scratch` committed in 00a; ticket 52 wording and API keys; single-item rule in the 49 transaction; deprecation-filter assertions kept (12); about 20 smaller path, name and wording fixes.
- Revision 2026-11-18 (owner): pnpm replaces npm (ticket 00c, now first; 00a and 00b wait for it; every ticket's checkpoint says `pnpm run check`).
- Revision 2026-11-18 (owner): the deployer-side agent knows the company Backstage and the target account's API protection pattern; ticket 52 makes protection a configuration switch built here; questions for that agent in `deployment/deployer-questions.md`.
- Revision 2026-11-18 (Codex round 11): no Blocker or High in the plan itself; the only blocker is owner input for ticket 13 (golden set, bars, case owners, feedback retention), which gates 14, 15, 16, 17, 21, 42 and therefore 00f.
- Revision 2026-11-18 (Codex round 10, 5 findings, all applied): plan must be committed and pushed before cloning (00f checks it); cost tag is a warning in preflight and verified after deploy (00d, 00f); deploy guardrails deny every entry point except `deploy-dev.sh`, CI and IAM remain the real protection (00b); preflight resolves inference profiles to base models (00d); inbound references to the docs mirror (00a). Also: builder and deployer roles (00e, 00f); the question cap is configuration (`dailyCap` → `DAILY_CAP`).
- Revision 2026-11-18 (agent-ready research, `reports/agent-ready-repo.md`, claims checked): tickets 00a–00f; ticket 32 narrowed and after 00a; ticket 26 adds the embedding model id; ticket 34 notes GitHub/`main`.
- Revision 2026-11-18 (Codex round 9, 4 findings, all applied): ticket 17 wording (index in the existing bucket); `GetVectorBucket` default-mode proof (51); requirements docs wait for the removals (46); go-live waits for the UI index age (34 ← 10).
- Revision 2026-11-18 (Codex round 8, 5 findings, all applied): scores and recall@k moved to ticket 16 so tickets 22 and 12 do not depend on the Converse path; chunking A/B uses the existing vector bucket; plan order puts ticket 47 before R16; rows R0–R26.
- Revision 2026-11-18 (Codex round 7, 6 findings, 5 applied): scores optional on the RetrieveAndGenerate path and a shared seam suite for both adapters (47, 22, 12); engine owns every lease mutation with a transactional commit (49); audit policy written into the ADR superseding ADR-0009 (11, 48); go-live blocked by generation limits, evaluation, model choice, guardrails, freshness, router fix, Confluence fidelity and index mode instead of plugin deduplication (34); ENHANCED latency and filter-operator checks (51). Rejected: unblocking 17 from 51, because indexes created later in a pre-2026-09-30 bucket still default to CLASSIC.
- Revision 2026-11-18 (Codex round 6, 5 findings, all verified): plan rows R6/R8 carry blob ids and Confluence metadata/moves; macro mapping copied into spec and plan; `GetIndex` assertions (17, 39, 34); `partial` set and cleared tests (07); `SOURCE_NAME` and logical-ID synth test (27). Found while verifying: AWS recommends moving `CLASSIC` indexes to `ENHANCED` in place, so ticket 51 replaces the new-bucket dependency of 39.
- Revision 2026-11-18 (architecture review, `codebase-design` vocabulary; evidence checked in code): answer-generation seam (47), Query pipeline outcome (48), source-record owner and contract (49), answer view-model (50); ticket 40 narrowed; `live/*` error kinds removed with 37; adapter-declared grants kept as an optional extension of 26.
- Revision 2026-11-18 (Codex round 5, 6 findings, all verified): default branch read every run (18), Confluence moves and metadata changes (18), quarantine keyed by blob id or version, also in fallback (06), macro policy (44), non-grounding in-call guardrail wording (15, 45), new vector bucket for `ENHANCED` (39).
- Revision 2026-11-18 (Codex feasibility round 4, 8 findings, all verified): ingestion job stays unconditional (18), every question generated with exact hits as `related` links (43), lease kept (41 dropped), renames judged on both paths (18), `index.partial` (07, 09, 10), input-only guardrail separate from grounding (15, 45), recall@k read from the audit log with IAM (12, 22), blockers (26) and plan order.
- Revision 2026-11-18 (independent system evaluation, `reports/system-evaluation.md`, findings verified by reproduction): router exact-lane fix and cap coverage (43), Confluence conversion fidelity (44), one grounding check (45), requirements docs (46), retrieval recall from the trace (12), cost-tag coverage of judge, Guardrails and embeddings (02), confidentiality wording (11), launch cap from the cost model (34).
- Revision 2026-11-18 (simplicity): shared engine (27), change-only sync (18), one index age (09; ticket 08 dropped), the lease kept (41 dropped after Codex review), Jira and attachment removal (37, 38), exact-ID filter experiment (39), judge on evidence (42), end-to-end evaluation (12), retrieval trace (22), fan-out dropped (35). Earlier revisions: Codex review rounds 1–3 (15, 8 and 2 findings).
- Builder prerequisites: dev AWS credentials on the builder machine (tickets 02, 12, 14, 16, 17, 21, 39, 42, 51 need the live dev account) and the owner's golden set (13).
- The daily question cap is configuration: `dailyCap` in the deploy config, delivered as the `DAILY_CAP` environment variable; change the value and redeploy (no SSM parameter needed).
- Ask the deployer-side agent early (`deployment/deployer-questions.md`): API protection pattern (52), Backstage proxy and frontend system (19), network, conventions, alerts, Organization and CI (00d, 00e, 34).
- Open owner questions: number of projects, spaces and documents; which Backstage frontend system; whether conversation memory is wanted; governance facts for the data-flow inventory; golden-set case owners and bars.
- Facts still to confirm at build time: whether `listContains` works on S3 Vectors (39); Bedrock RAG evaluation in eu-west-1 (12); that application-inference-profile tags appear on RetrieveAndGenerate spend (02).

### Sources

AWS (Bedrock and Well-Architected):
- Geographic cross-region inference keeps requests inside the geography: https://docs.aws.amazon.com/bedrock/latest/userguide/cross-region-inference.html
- RetrieveAndGenerate `textInferenceConfig` (temperature, topP, maxTokens) and S3 Vectors filter limits (no `startsWith`/`stringContains`): https://docs.aws.amazon.com/bedrock/latest/userguide/kb-test-config.html
- `modelArn` accepts an inference profile: https://docs.aws.amazon.com/bedrock/latest/APIReference/API_agent-runtime_KnowledgeBaseRetrieveAndGenerateConfiguration.html
- Application inference profiles and cost attribution: https://docs.aws.amazon.com/bedrock/latest/userguide/inference-profiles.html , https://docs.aws.amazon.com/bedrock/latest/userguide/cost-mgmt-application-inference-profiles.html
- Knowledge Base metadata cap (1 KB, 35 keys) on S3 Vectors: https://docs.aws.amazon.com/bedrock/latest/userguide/knowledge-base-setup.html
- S3 Vectors metadata filtering (list `$eq` matches any element): https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors-metadata-filtering.html
- Incremental sync and deletion of removed documents: https://docs.aws.amazon.com/bedrock/latest/userguide/kb-data-source-sync-ingest.html
- Quotas (1 concurrent ingestion job per Knowledge Base): https://docs.aws.amazon.com/general/latest/gr/bedrock.html
- Bedrock EventBridge events (no ingestion-job event): https://docs.aws.amazon.com/eventbridge/latest/ref/events-ref-bedrock.html
- Native Confluence connector (preview; OpenSearch Serverless only): https://docs.aws.amazon.com/bedrock/latest/userguide/confluence-data-source-connector.html
- Contextual grounding limits and tiers: https://docs.aws.amazon.com/bedrock/latest/userguide/guardrails-contextual-grounding-check.html
- Lambda execution roles and least privilege (one role per function is our choice): https://docs.aws.amazon.com/lambda/latest/dg/lambda-intro-execution-role.html
- `ListExecutions` is eventually consistent (why the lease stays): https://docs.aws.amazon.com/step-functions/latest/apireference/API_ListExecutions.html
- RetrieveAndGenerate generates from Knowledge Base results only: https://docs.aws.amazon.com/bedrock/latest/APIReference/API_agent-runtime_RetrieveAndGenerate.html ; an in-call guardrail applies to the input and the generated response: https://docs.aws.amazon.com/bedrock/latest/userguide/kb-test-retrieve-generate.html
- Private REST APIs through an `execute-api` VPC endpoint (considered, not chosen): https://docs.aws.amazon.com/apigateway/latest/developerguide/apigateway-private-apis.html
- Well-Architected Generative AI Lens (GENSEC01, GENSEC02, GENOPS01–03, GENPERF01, GENCOST03, GENREL01): https://docs.aws.amazon.com/wellarchitected/latest/generative-ai-lens/generative-ai-lens.html

GitLab (gitlab.com):
- Compare, `straight`, `compare_timeout`, diff flags: https://docs.gitlab.com/api/repositories/
- Branches (HEAD SHA): https://docs.gitlab.com/api/branches/ ; raw files: https://docs.gitlab.com/api/repository_files/
- Group projects (no `last_activity_after`; `topic`, `visibility`, `archived`): https://docs.gitlab.com/api/groups/ ; project (`default_branch`): https://docs.gitlab.com/api/projects/
- S3 Vectors index mode (`GetIndex`, `UpdateIndexMode`, in-place upgrade): https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors-index-mode.html
- S3 Vectors index (no index-mode property in CloudFormation): https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-s3vectors-index.html
- Confluence content body and macros needing page context: https://developer.atlassian.com/cloud/confluence/rest/v1/api-group-content-body/
- Rate limits: https://docs.gitlab.com/user/gitlab_com/rate_limits/
- Service accounts (all tiers) and group access tokens (Premium): https://docs.gitlab.com/user/profile/service_accounts/ , https://docs.gitlab.com/user/group/settings/group_access_tokens/
- Group webhooks (Premium): https://docs.gitlab.com/user/project/integrations/webhooks/

pnpm:
- Build approvals (`allowBuilds`, `strictDepBuilds`): https://pnpm.io/settings/build ; version pinning: https://pnpm.io/package_json ; built-ins vs scripts: https://pnpm.io/cli/run ; CDK lock-file detection: https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_lambda_nodejs-readme.html

Agent readiness:
- Claude Code reads AGENTS.md only without a CLAUDE.md; `@AGENTS.md` import: https://code.claude.com/docs/en/memory
- Claude Code settings and hooks: https://code.claude.com/docs/en/settings , https://code.claude.com/docs/en/hooks
- Bedrock model access (first use; Anthropic use case; `get-foundation-model-availability`): https://docs.aws.amazon.com/bedrock/latest/userguide/model-access.html ; the API takes a foundation-model id: https://docs.aws.amazon.com/bedrock/latest/APIReference/API_GetFoundationModelAvailability.html
- Cost-allocation tags appear after tagged resources exist; management account activates them: https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/custom-tags.html ; up to 24 h to appear and up to 24 h to activate: https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/activating-tags.html
- Tag-based anomaly monitors only from the management account: https://docs.aws.amazon.com/cost-management/latest/userguide/getting-started-ad.html
- Grounding source quota 50 text units outside us-east-1/us-west-2: https://docs.aws.amazon.com/general/latest/gr/bedrock.html

Confluence Cloud:
- REST v2 pages (`status`, `limit` 250, cursor, `body-format`): https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-page/
- Rate limiting: https://developer.atlassian.com/cloud/confluence/rate-limiting/
