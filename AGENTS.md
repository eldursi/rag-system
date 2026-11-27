# AGENTS.md - RAG System

Internal question-answering over approved GitLab Markdown and Confluence pages, on AWS Bedrock
(Knowledge Base on S3 Vectors) in eu-west-1. Claude Code reads this file through `CLAUDE.md`. TypeScript CDK `infra/`, TypeScript Lambda `src/`,
Python `ingestion/`, React `frontend/` (own pnpm workspace).

## Two roles
- The **builder** implements tickets on this repo, tests them, and commits.
- The **deployer** only configures and deploys. Start at `DEPLOYER.md` (1 page: what you deploy,
  what to have first, the settings you may change, the GitLab CI steps, how to prove it works).
  Change only the settings that page lists (`deployment/production.json` and the CI variables),
  and stop and report when code would need to change.

## Where to look
- **Picking work** → `.scratch/architecture-review-2026-11/`: `spec.md`, then tickets in `issues/`
  numbered in build order. Take the lowest-numbered ticket with `Status: ready-for-agent` whose
  `Blocked by` tickets are done (a ticket that no longer exists is done: done tickets are deleted); its **Done when** list is the completion check. If no ticket qualifies, build nothing: report which owner
  inputs (tickets with `needs-info`) block the queue. Rationale per ticket:
  `docs/plans/architecture-review-2026-11-plan.md` (row IDs R1-R25).
- **Issue tracker** → Markdown in this repo: `.scratch/<feature>/spec.md` plus
  `.scratch/<feature>/issues/NN-<slug>.md`. Status values: `needs-triage`, `needs-info`,
  `ready-for-agent`, `ready-for-human`, `wontfix`, and `done` once finished. Append notes under `## Comments`.
  Delete a ticket once it is `done` or `wontfix`; the commit and `docs/decision-log.md` are the record.
- **Progress and open items** → the ticket `Status:` lines in `.scratch/` and `docs/decision-log.md`. This file
  holds rules, not status.
- **System map (start here)** → `docs/system/system-map.md`
- **Naming things** → `CONTEXT.md` (glossary; respect its _Avoid_ lists).
- **Changing a decision** → `docs/adr/` and `docs/decision-log.md`. ADRs override prose. Several ADRs
  are being amended (plan row R24); the owner decisions in the plan override them until then.
  Why-index (`docs/decision-log.md`): a failed exact lookup fails soft, not 502 = D-98; the query
  Lambda env contract = D-104; the sync machines ExportAll and IngestAll (design 69 Shape C, no time budget) = D-133; the tagged model profile copy = D-107;
  alarms on the first event = D-94; audit trace names = D-108; legacy `RagStack` deleted = D-109; the managed-KB engine and other dead code removed = D-127;
  output PII list without NAME = D-118; without EMAIL, PHONE, USERNAME, and filters at MEDIUM = D-125; citation cards show only the link = D-119; follow-up
  questions through a Bedrock session on the rollback path = D-120 (on the Converse path, the `ConversationTable` = D-180), bound to the user in mode `secret-header` = D-122;
  exporter allowlists as bundled files = D-121; the cost guard's strong kill-switch read, counter update and retries = D-138;
  a batch timeout makes only that batch incomplete = D-136; sync schedule 03:00 and 12:00 UTC, freshness alarm 22 h = D-137;
  Backstage backend limits and the stage throttle = D-139, D-141; Backstage plugin versions = D-140;
  no agentic loop, why and how to reopen = D-142; Managed KB and Amazon Q Business closed, AgentCore Evaluations
  adopted = D-149; libraries earn their place, no framework banned by name = D-151; only our own MCP server = D-152;
  cost widgets, opt-in invocation logging (off in dev) and the judge trial = D-153; AgentCore Evaluations kept,
  MCP later (Cursor and Kiro first) = D-154; built-in judges only with the exact `refused` gate, denied topics
  removed, the block text and its title, lane `answer`, feedback category = D-155; the grounding check gets each
  distinct passage text once = D-156; review follow-ups (M5 as designed, M7 covered, M9 declined: all company repos are
  private) = D-157; production needs at least 1 source = D-158; the kill switch titled "Service paused" = D-159;
  the chat shows related links = D-160; docs reading path, user journeys, readable diagrams, no grey = D-161;
  the MCP server on AgentCore Gateway = D-162; citations link to the page URL, live seam tests = D-163;
  the query role in 6 EU Regions without Scan = D-164; the truncated GitLab compare walks the tree = D-165; identifiers as a `STRING_LIST` metadata attribute = D-166;
  a thumbs-down emails `OpsAlerts`, 25 a day = D-167; Corepack and the template hash in CI = D-168; REGIONAL API with TLS 1.2 or 1.3 (an existing EDGE API needs 2 deploys) = D-169;
  `contextUsagePercent` kept = D-170; the weekly unanswered-questions query = D-171; the golden-set drafting script = D-172; the docs-sweep owner decisions (rule 3 names 2 composition roots, dev cap 10, 1 home per duplicate) = D-173; the Codex readability review (API stays `none`, 3 doc fixes) = D-174; each exporter gets only its own sync state = D-175; the stale-files sweep (requirements in 1 home, archive, dead code) = D-176; the dev cap is 40 by default = D-177; the default monthly budget is 84 USD = D-178; Confluence sample pages and what Bedrock does with their HTML = D-179; hybrid search on S3 Vectors, the Converse path as the default with the guardrail and the `ConversationTable` = D-180; the repo layout rule (1 top-level folder per deployable unit or shared input, no moves) = D-181; the duplication audit fixes (1 home per rule, the metadata contract) = D-182; "metadata file", not "sidecar" = D-183.
- **Finding code** → `docs/system/architecture.md` (cites files by symbol).
- **Query Lambda** → `src/AGENTS.md`; its environment variables → `contracts/query-lambda-env.contract.json` (D-104).
- **Infra and deploy scripts** → `infra/AGENTS.md`
- **Ingestion exporters** → `ingestion/AGENTS.md`
- **Chat UIs** → `frontend/AGENTS.md`
- **Repo tests and fitness tests** → `tests/AGENTS.md`
- **Eval harness** → `eval/AGENTS.md`
- **Ingestion** → the seam is the docstring at the top of `ingestion/common/engine.py` (it exports 1 batch of
  scopes and saves the state every 200 documents; no time budget, D-133); the exporter actions are in
  `ingestion/common/protocol.py` (contract `contracts/sync-protocol.contract.json`); one adapter per source in
  `ingestion/<source>_export/adapter.py`; HTTP, config and retries in `ingestion/common/{http,config,retry}.py`.
  Per-source Lambdas and alarms: `infra/constructs/ingestion-construct.ts` (GitLab) and
  `confluence-ingestion-construct.ts`. The 2 sync machines: `infra/constructs/export-all-construct.ts` (ExportAll,
  its schedule) and `ingest-all-construct.ts` (IngestAll); their numbers: `infra/constructs/sync-timing.ts`.
  A third source needs: an adapter; its own construct; a `branches` entry (`SyncBranch[]`, from
  `ingest-all-construct.ts`) and a data source id in `infra/ingestion-stack.ts`; its prefix in `INDEXED_PREFIXES`
  (`infra/config.ts`); its pacer rate and scope weights under `plan.sources` in `contracts/sync-protocol.contract.json`;
  that entry also adds it to `SyncSource` (`sync-timing.ts`), which `grantSourceLease` (`python-export-lambda.ts`) uses.
  Tests to extend: `tests/fitness/sync-alarms.fitness.test.ts`, `tests/fitness/sync-cadence.fitness.test.ts`,
  `tests/fitness/sync-machines.fitness.test.ts`, `tests/fitness/alarm-names.fitness.test.ts` (+5 alarms per source: ExportErrors, ExportDuration, Quarantine, StaleProject and `IngestAllSourceFreshnessAlarm<source>`),
  `tests/ingest-all-construct.test.ts`, `tests/ingestion-engine-synth.test.ts`, `ingestion/tests/test_engine.py`.
- **Alarms** → defined in 9 files in `infra/constructs/`: `observability-construct.ts`, `feedback-notify-construct.ts`,
  `query-api-construct.ts`, `cost-control-construct.ts`, `python-export-lambda.ts`,
  `export-all-construct.ts`, `ingest-all-construct.ts`, `ops-alarm.ts` (`executionAlarms`, 3 per sync machine),
  `s3-vectors-kb-construct.ts`. Full table:
  `docs/system/architecture.md`, "CloudWatch alarms". `tests/fitness/alarm-names.fitness.test.ts` pins
  the alarm list and requires a `docs/RUNBOOK.md` row per alarm id (D-114, D-115); a new or renamed alarm updates both.
- **New machine** → `./scripts/doctor.sh`. **New AWS account** → `DEPLOYER.md`.
- **Deploying** → `DEPLOYER.md` (company account); `docs/deploy-dev-from-a-laptop.md` (laptop, dev account only).
  What the first dev deploy proved (dated record): `docs/live-proof-2026-11-18.md`. Backstage install (both plugins):
  `frontend/packages/backstage-plugin-rag/README.md`.
- **CI pipeline** → `docs/ci-pipeline.md` (jobs, gates, variables, local checks; D-103).
- **Personal data and retention** → `docs/system/data-flow-inventory.md`.
- **Operating** → `docs/RUNBOOK.md` (each alarm, its meaning and first action); what can fail and what
  catches it: `docs/system/failure-modes.md`.
- **Calling the API by hand** → the Bruno collection, `bruno/README.md`.

## Rules
1. **EU only.** Stacks deploy to eu-west-1. Model calls use `eu.` inference profiles;
   `assertEuModelArn` (`infra/config.ts`) refuses other geographies.
2. **Models are configuration.** Read model ARNs from CDK context (`modelArn`,
   `answerabilityModelArn`, `embeddingModelArn`, `rerankerModelArn`); write no model ID into code.
   Where to set them: dev = env `MODEL_ARN` for `scripts/deploy-dev.sh`; production = `context.modelArn`
   in `deployment/production.json`. Validators: `parseDeploymentConfig` (`infra/deployment-config.ts`)
   and `assertEuModelArn` (`infra/config.ts`). `./scripts/deploy-dev.sh --preflight` and
   `pnpm run deploy:review` run the model Region check (`infra/model-residency.ts`).
3. **Layering.** AWS SDK imports live only in `src/adapters/**` and `infra/**`; `src/modules` imports
   nothing from `src/adapters`. Only 2 composition roots name adapters: `src/compose.ts` (the query Lambda) and
   `src/adapters/notify/feedback-notify-entry.ts` (`FeedbackNotifyFn`, D-167).
4. **Errors are values.** Ports return `Result`; errors are discriminated unions in `src/core/errors/errors.ts`.
5. **One answer gate.** Every answer path ends in `AnswerPolicy.finalise`, the only grounding check
   (D-49). Contextual grounding needs all 3 inputs: source, query, answer. No answer path runs an
   agentic loop: an owner decision on cost and control, not a technical limit. It reopens only with
   evidence and a new ADR (why and how: D-142).
6. **Cost.** The cost cap is org-wide (this project); the budget keeps its `user:project$rag-system`
   filter, and no per-team cost logic exists. Cost-reducing options win ties. The daily question cap
   lives in `src/adapters/dynamo/dynamo-cost-guard.ts` (1 strongly consistent kill-switch `GetItem`, then
   1 conditional counter `UpdateItem`; no transaction, D-138). `statusForError`
   (`src/modules/serving/handler.ts`) maps `cost/over-cap` and `cost/kill-switch` to 429. The cap
   value: context `dailyCap` → env `DAILY_CAP` (default `DEFAULT_DAILY_CAP`, `infra/config.ts`).
7. **Corpus.** Index only employee-readable, owner-approved sources. Ingestion writes only changed
   content (SHA gate) and tombstones removed documents. GitLab and Confluence share one engine,
   `ingestion/common/engine.py`; a new source is an adapter (D-50). No document-level ACL, no Jira tier.
8. **Access.** The intended route is Backstage via its backend plugin. Context `apiProtection` has 2 modes
   (`infra/api-protection.ts`): `none` (default, no authentication, owner-accepted risk, ADR-0019) and
   `secret-header` (the API accepts only requests with the shared `x-rag-proxy-secret`, ADR-0020). Answered requests fail closed on the audit write;
   rejected requests log best effort. There is no IP allowlist. In mode `none`, Backstage is the
   intended route, not an enforced boundary: anyone with the URL can read the corpus. A follow-up
   session is bound to `x-rag-user` only in mode `secret-header` (`src/modules/serving/session-binding.ts`,
   D-122); in mode `none` whoever holds a session id can continue that conversation.
9. **Tests are author-owned.** Make code meet the tests; `*.fitness.test.ts` encode architecture
   rules and change only with an ADR.
10. **Fact-check.** Ground each change in command output, an ADR or official docs. Keep an unproven
    claim marked `[VERIFY]`. An empty grep result is a question: check the pattern and the file set.
11. **Libraries earn their place.** Add a library or framework when it removes more code than it adds, and ask the
    owner first. No framework is banned by name (D-151).
12. **No custom-resource KB.** The legacy `RagStack` and its managed-KB custom resource were deleted
    (D-109); its engine code went with D-127. Declare every Bedrock KB as a native CloudFormation resource. A future Managed KB uses
    `AWS::Bedrock::KnowledgeBase` with `Type: MANAGED` (ADR-0011 amendment), never a new custom resource.

## One-way doors (replacement, not configuration)
- KB chunking settings, and the vector index dimension, metric and `nonFilterableMetadataKeys`:
  changing any replaces the data source or index; the fixed KB name then fails with a 409 (D-22).
  Chunking is `SEMANTIC` (512 tokens, buffer 1, breakpoint 95; ADR-0021, D-128). A chunking change
  must also change the data source name suffix (now `-sem`), or the replacement collides with the old name.
- Metadata budget: a Bedrock KB on S3 Vectors caps custom metadata at 1 KB and 35 keys per
  vector, not the raw S3 Vectors 2 KB filterable and 50 keys (D-25, D-44). Live in dev (2026-11-26, D-163):
  36 keys fail that 1 document (the job completes, `KbIngestionFailure` alarms); a metadata file over
  1 KB is skipped silently (0 failed, no alarm). The exporter quarantines at 921 bytes and 30 keys.
- A custom generation prompt must contain `$search_results$` and `$output_format_instructions$`,
  or citations come back empty and every answer refuses.

## Workflow for a plan row
1. Write a failing test that encodes the row's **Done when**. Done: it fails for the intended reason.
2. Implement the smallest change inside the row. Done: the new test passes.
3. Run the green checkpoint below. Done: all 4 exit 0, with test counts recorded. A frontend change
   also runs the frontend line under Commands.
4. Record it: a `docs/decision-log.md` entry, the ticket's `Status:` line, and the ADR
   amendment the row names. Done: `mkdocs build --strict` exits 0.

## Commands
Start on a new machine with the toolchain check. It prints one PASS or FAIL line per tool, with the fix:
```bash
./scripts/doctor.sh
```
Local install of the docs packages: `python3 -m pip install -r requirements-docs.txt` (Python version in
`.python-version`). The package manager is pnpm, pinned by `packageManager` in `package.json`. Call scripts
as `pnpm run <name>`, because built-ins such as `pnpm deploy` win over same-named scripts.

Green checkpoint, all 4, one at a time (the suite is not parallel-safe):
```bash
pnpm run check                                        # tsc, eslint, mermaid lint, vitest, eval gate, cdk synth
cd ingestion && python3 -m unittest discover -s tests -t . && cd ..
cd eval && python3 -m unittest discover -s tests -t . && cd ..
mkdocs build --strict                                # the only check of documentation links
```
Frontend changes: `cd frontend && pnpm run lint && pnpm run typecheck && pnpm run test && pnpm run build`.
For the Backstage plugins, run `pnpm run backstage:install` once in `frontend/`, then `pnpm run backstage:check` there.
The 2 plugins are their own pnpm roots with their own lock files, so the check fails with
"Cannot find module '@backstage/backend-plugin-api'" until the install has run. A build folder (`site/`,
`frontend/apps/standalone/dist`) does not change `cdk synth`: `RagDocsStack` needs
`--context docsStack=true` (D-51). There is no chat-app stack; the standalone app is a local dev harness.

Gotchas:
- Read the vitest **test count**. "no tests" is a broken install (`pnpm install --frozen-lockfile` fixes it), not a pass.
- The shell is zsh: `$var` does not word-split; use arrays or `${=var}`.
- A vitest run with a timeout in a file you did not touch, or a huge `collect` time, is iCloud I/O: re-run that file alone.
- Layering has 2 enforcers: lint blocks `@aws-sdk` in `src/core` and `src/modules`; the modules-to-adapters direction is caught only by `tests/fitness/no-aws-in-core.fitness.test.ts`. Run `pnpm run check`, not `pnpm run lint`.
- `tests/no-nul-bytes.test.ts` keeps NUL bytes out of source files (D-62-era fix, ticket 40).
- Deploys: laptop → dev only, via `./scripts/deploy-dev.sh` (preview without `--deploy`).
  Production runs only in GitLab CI behind the reviewed diff.
