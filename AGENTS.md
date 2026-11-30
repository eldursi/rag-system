# AGENTS.md - RAG System

Internal question-answering over approved GitLab Markdown and Confluence pages, on AWS Bedrock
(Knowledge Base on S3 Vectors) in eu-west-1. Claude Code reads this file through `CLAUDE.md`. TypeScript CDK `infra/`, TypeScript Lambda `src/`,
Python `ingestion/`, React `frontend/` (own pnpm workspace).

## Two roles
- The **developer** implements tickets on this repo, tests them, and commits.
- The **deployer** only configures and deploys. Start at `DEPLOYER.md` (what you deploy,
  what to have first, the settings you may change, the GitLab CI steps, how to prove it works).
  Change only the settings that page lists (`deployment/production.json` and the CI variables)
  and the 2 company evaluation files, `eval/company/evaluation_set.json` and `eval/company/pass_marks.json`
  (made with the owner, `DEPLOYER.md` section 5, D-226). Stop and report when code would need to change.

## Where to look

### Find work

- **Picking work** → `.scratch/architecture-review-2026-11/`: `spec.md`, then tickets in `issues/`
  numbered in build order. Take the lowest-numbered ticket with `Status: ready-for-agent` whose
  `Blocked by` tickets are done (a ticket that no longer exists is done: done tickets are deleted); its **Done when** list is the completion check. If no ticket qualifies, build nothing: report which owner
  inputs (tickets with `needs-info`) block the queue. Rationale per ticket:
  `docs/plans/architecture-review-2026-11-plan.md` (row IDs R1-R27).
- **Issue tracker** → Markdown in this repo: `.scratch/<feature>/spec.md` plus
  `.scratch/<feature>/issues/NN-<slug>.md`. Status values: `needs-triage`, `needs-info`,
  `ready-for-agent`, `ready-for-human`, `wontfix`, and `done` once finished. Append notes under `## Comments`.
  Delete a ticket once it is `done` or `wontfix`; the commit and `docs/decision-log.md` are the record.
- **Progress and open items** → the ticket `Status:` lines in `.scratch/` and `docs/decision-log.md`. This file
  holds rules, not status.
### Understand the system and its decisions

- **System map (start here)** → `docs/system/system-map.md`
- **Naming things** → `GLOSSARY.md` (respect its _Avoid_ lists; implementation of each term: `docs/04_domain_model.md`).
  Plain words for general code and operations jargon (interface, implementation, architecture test, refuses the request, and others): D-215.
- **Changing a decision** → `docs/adr/` and `docs/decision-log.md`. ADRs override prose. Each ADR states
  its current rule first. **Why is it like this?** → the "Current decisions" table at the top of
  `docs/decision-log.md`: 1 row per topic, with the entry or ADR that holds the reason.
- **Finding code** → `docs/system/architecture.md` (cites files by symbol).
### Change code

- **Query Lambda** → `src/AGENTS.md`; its environment variables → `contracts/query-lambda-env.contract.json` (D-104).
- **Infra and deploy scripts** → `infra/AGENTS.md`
- **Ingestion exporters** → `ingestion/AGENTS.md`
- **Chat UIs** → `frontend/AGENTS.md`
- **Repo tests and architecture tests** → `tests/AGENTS.md`
- **Evaluation** → `eval/AGENTS.md`
- **Ingestion** → the entry point is the docstring at the top of `ingestion/common/engine.py` (it exports 1 batch of
  scopes and saves the state every 200 documents; no time budget, D-133); the exporter actions are in
  `ingestion/common/protocol.py` (contract `contracts/sync-protocol.contract.json`); one implementation per source in
  `ingestion/<source>_export/adapter.py`; HTTP, config and retries in `ingestion/common/{http,config,retry}.py`.
  Per-source Lambdas and alarms: `SourceExportConstruct` in `infra/constructs/source-export-construct.ts`; the
  per-source values (handler, allowlist file, S3 keys) are its `SOURCE_EXPORTS` entries. The 2 sync machines: `infra/constructs/export-all-construct.ts` (ExportAll,
  its schedule) and `ingest-all-construct.ts` (IngestAll); their numbers: `infra/constructs/sync-timing.ts`.
  A third source needs: an implementation; its rate limit and scope weights under `plan.sources` in
  `contracts/sync-protocol.contract.json` (that entry adds it to `SyncSource` in `sync-timing.ts`, which
  `SOURCE_EXPORTS` and `grantSourceLock` use); a `SOURCE_EXPORTS` entry; in `infra/ingestion-stack.ts`, a
  `SourceExportConstruct`, a `branches` entry (`SyncBranch[]`, from `ingest-all-construct.ts`) and a data source id;
  its prefix in `INDEXED_PREFIXES` (`infra/config.ts`).
  Tests to extend: `tests/architecture/sync-alarms.architecture.test.ts`, `tests/architecture/sync-cadence.architecture.test.ts`,
  `tests/architecture/sync-machines.architecture.test.ts`, `tests/architecture/alarm-names.architecture.test.ts` (+5 alarms per source: ExportErrors, ExportDuration, HeldBack, StaleProject and `IngestAllSourceFreshnessAlarm<source>`),
  `tests/ingest-all-construct.test.ts`, `tests/ingestion-engine-synth.test.ts`, `ingestion/tests/test_engine.py`.
- **Alarms** → defined in 9 files in `infra/constructs/`: `observability-construct.ts`, `feedback-notify-construct.ts`,
  `query-api-construct.ts`, `cost-control-construct.ts`, `python-export-lambda.ts`,
  `export-all-construct.ts`, `ingest-all-construct.ts`, `ops-alarm.ts` (`executionAlarms`, 3 per sync machine),
  `s3-vectors-kb-construct.ts`. Full table:
  `docs/system/architecture.md`, "CloudWatch alarms". `tests/architecture/alarm-names.architecture.test.ts` pins
  the alarm list and requires a `docs/RUNBOOK.md` row per alarm id (D-114, D-115); a new or renamed alarm updates both.
### Deploy and operate

- **New machine** → `./scripts/toolchain-check.sh`. **New AWS account** → `DEPLOYER.md`.
- **Deploying** → `DEPLOYER.md` (company account); `docs/deploy-dev-from-a-laptop.md` (laptop, dev account only).
  What the first dev deploy proved (dated record): `docs/archive/live-proof-2026-11-18.md`. Backstage install (both plugins):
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
   `nonAnswerCheckModelArn`, `embeddingModelArn`, `rerankerModelArn`); write no model ID into code.
   Where to set them: dev = env `MODEL_ARN` for `scripts/deploy-dev.sh`; production = `context.modelArn`
   in `deployment/production.json`. Validators: `parseDeploymentConfig` (`infra/deployment-config.ts`)
   and `assertEuModelArn` (`infra/config.ts`). `./scripts/deploy-dev.sh --checks` and
   `pnpm run deploy:review` run the model Region check (`infra/model-region-check.ts`).
3. **Layering.** AWS SDK imports live only in `src/implementations/**` and `infra/**`; `src/modules` imports
   nothing from `src/implementations`. Only 2 wiring files name implementations: `src/compose.ts` (the query Lambda) and
   `src/implementations/notify/feedback-notify-entry.ts` (`FeedbackNotifyFn`, D-167).
4. **Errors are values.** Interfaces return `Result`; errors are discriminated unions in `src/core/errors/errors.ts`.
5. **One answer gate.** Every answer path ends in `AnswerPolicy.finalise`, the only grounding check
   (D-49). Contextual grounding needs all 3 inputs: source, query, answer. No answer path runs an
   agentic loop: an owner decision on cost and control, not a technical limit. It reopens only with
   evidence and a new ADR (why and how: D-142).
6. **Cost.** The cost cap is org-wide (this project); the budget keeps its `user:project$rag-system`
   filter, and no per-team cost logic exists. Cost-reducing options win ties. The daily question cap
   lives in `src/implementations/dynamo/dynamo-cost-guard.ts` (1 strongly consistent Spend stop `GetItem`, then
   1 conditional counter `UpdateItem`; no transaction, D-138). `statusForError`
   (`src/modules/serving/handler.ts`) maps `cost/over-cap` and `cost/spend-stop` to 429. The cap
   value: context `dailyCap` → env `DAILY_CAP` (default `DEFAULT_DAILY_CAP`, `infra/config.ts`).
7. **Corpus.** Index only employee-readable sources that their Content owner approved. Ingestion writes only changed
   content (SHA gate) and puts a removal marker on removed documents. GitLab and Confluence share one engine,
   `ingestion/common/engine.py`; a new source is an implementation (D-50). No document-level ACL, no Jira source.
8. **Access.** The intended route is Backstage via its backend plugin. Context `apiProtection` has 2 modes
   (`infra/api-protection.ts`): `none` (default, no authentication, owner-accepted risk, ADR-0019, re-confirmed 2026-11-27) and
   `secret-header` (the API accepts only requests with the shared `x-rag-shared-secret`, ADR-0020). Answered requests refuse the request on the audit write;
   rejected requests log best effort. There is no IP allowlist. In mode `none`, Backstage is the
   intended route, not an enforced boundary: anyone with the URL can read the corpus. A follow-up
   session is bound to `x-rag-user` only in mode `secret-header` (`src/modules/serving/session-binding.ts`,
   D-122); in mode `none` whoever holds a session id can continue that conversation.
9. **Tests are author-owned.** Make code meet the tests; `*.architecture.test.ts` encode architecture
   rules and change only with an ADR.
10. **Fact-check.** Ground each change in command output, an ADR or official docs. Keep an unproven
    claim marked `[VERIFY]`. An empty grep result is a question: check the pattern and the file set.
11. **Libraries earn their place.** Add a library or framework when it removes more code than it adds, and ask the
    owner first. No framework is banned by name (D-151).
12. **No custom-resource KB.** The legacy `RagStack` and its managed-KB custom resource were deleted
    (D-109); its engine code went with D-127. Declare every Bedrock KB as a native CloudFormation resource. A future Managed KB uses
    `AWS::Bedrock::KnowledgeBase` with `Type: MANAGED` (ADR-0011 amendment), never a new custom resource.

## Cannot change in place (replacement, not configuration)
- KB chunking settings, and the vector index dimension, metric and `nonFilterableMetadataKeys`:
  changing any replaces the data source or index; the fixed KB name then fails with a 409 (D-22).
  Chunking is `SEMANTIC` (512 tokens, buffer 1, breakpoint 95; ADR-0021, D-128). A chunking change
  must also change the data source name suffix (now `-sem`), or the replacement collides with the old name.
- Metadata budget: a Bedrock KB on S3 Vectors caps custom metadata at 1 KB and 35 keys per
  vector, not the raw S3 Vectors 2 KB filterable and 50 keys (D-25, D-44). Live in dev (2026-11-26, D-163):
  36 keys fail that 1 document (the job completes, `KbIngestionFailure` alarms); a metadata file over
  1 KB is skipped silently (0 failed, no alarm). The exporter holds back a document at 921 bytes and 30 keys.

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
./scripts/toolchain-check.sh
```
Local install of the docs packages: `python3 -m pip install -r requirements-docs.txt` (Python version in
`.python-version`). The package manager is pnpm, pinned by `packageManager` in `package.json`. Call scripts
as `pnpm run <name>`, because built-ins such as `pnpm deploy` win over same-named scripts.

Green checkpoint, all 4, one at a time (the suite is not parallel-safe):
```bash
pnpm run check                                        # tsc, eslint, mermaid lint, vitest, cdk synth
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
- Layering has 2 enforcers: lint blocks `@aws-sdk` in `src/core` and `src/modules`; the modules-to-implementations direction is caught only by `tests/architecture/no-aws-in-core.architecture.test.ts`. Run `pnpm run check`, not `pnpm run lint`.
- `tests/no-nul-bytes.test.ts` keeps NUL bytes out of source files (D-62-era fix, ticket 40).
- Deploys: laptop → dev only, via `./scripts/deploy-dev.sh` (preview without `--deploy`).
  Production runs only in GitLab CI behind the reviewed diff.
