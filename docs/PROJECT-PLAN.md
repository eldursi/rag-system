# Project Plan - RAG System (S3 Vectors engine, deploy → cutover → beyond)

The execution board for the RAG system. This file is the **single source of truth for
progress** - the one place to answer "where are we?" at a glance. Prose rationale lives in
`docs/10_next_phase_vertical_slices.md` (the active plan) and the ADRs; this file tracks
*state*. Keep it in sync with reality on every slice.

**Planning note (updated 2026-09-24):** the [principal-engineer improvement plan](plans/final-improvements-plan.md) records an optional all-employee experimental trial: GitLab/Confluence text, Backstage, GitLab CI, one engineer/no deadline, counted retries and no SLA. Hiba Eldursi owns manual recovery/alerts; >28-hour freshness or urgent withdrawal pauses every query path. Audit logs, operational logs and feedback retention are all one month. ADR-0002 explicitly permits the trial before calibrated evaluation; ADR-0007 records counted retries. The owner decision interview is closed. Most plan slices are now code-complete and locally tested, but destination-account acceptance remains outstanding; no deployment is authorised by this board. Start with `docs/NEXT_AGENT_HANDOFF.md` and then use this board for detailed state.

## Where we are (2026-09-24)

This board promises an at-a-glance answer and did not give one. It does now.

**The code is done; the proof is not.** 41 items are `CODE-COMPLETE` — built, committed, green
locally, never exercised against a live account. Nothing on this board is waiting on more code.

| | |
|---|---|
| Branch | `fix/final-review-findings`, **121 commits ahead of `origin/main`, not merged, no PR open** |
| Local green | `npm run check` — 57 test files, 457 passed / 1 todo · ingestion 186 · eval 25 · strict MkDocs · frontend green (separate workspace, **not** covered by `npm run check`) |
| Deployed | **Dev only** (shared acct, 2026-07-28, [`STEP0_CONSOLE_GATE.md`](STEP0_CONSOLE_GATE.md)). Production: nothing, ever |
| Board | 41 `CODE-COMPLETE` · 7 `IN PROGRESS` · 7 `DONE` · 7 `TODO` · 3 `BLOCKED` · 2 `PARKED` (67 tasks) |

<small>The Board row counts every status token that labels a task — column 2 of a table row, a
section heading, or a list bullet — excluding the status-key legend and this row itself. It is
hand-maintained and had drifted badly: it read `33 · 11 · 11 · 10 · 8 · 5`, a total of 78 against an
actual 67, understating `CODE-COMPLETE` by eight and overstating every other column. Recount on that
definition rather than nudging it by hand.</small>

### Blocked on the owner — four things, none automatable

1. **Bedrock model access** in eu-west-1: Claude Sonnet 4.5 + Titan Text Embeddings V2. A console
   toggle. **It gates the entire chain below** — do this one first (Epic 1.1).
2. **Real CIDRs + one approved GitLab repo**, with the source owner's OK (ADR-0010) and a real PAT
   (Epic 3.1).
3. **No dev deploy can answer a question.** Seeding requires no projects; serving requires at least
   one; they are mutually exclusive, and every route out touches the 28-hour fail-closed rule or the
   seed gating. See the row in the hardening table — this is a decision, not a bug to fix.
4. **The `RagDocsStack`/`RagWebStack` stack-set policy** — still an explicit/pinned choice nobody
   has made.

### Blocked on an AWS account — in this order

Deploy → first real sync → spot-check a real answer (3.2) → freeze the corpus (4.1) → the
~30-question cutover spot check (4.2, ADR-0017) → flip and delete `RagStack` (4.3). Plus first-bill
reconciliation, alert-delivery proof, and the restore/re-index drill.

### Parked by decision, not blockage

Epic E (E1–E4): the curated golden set, calibrated bars, the answer-quality judge. ADR-0002 parks
these; they gate **org-wide** rollout, not the pilot or the cutover.

### Deliverable

`presentation/rag-system-overview.html` — 20 slides, interactive animated architecture map, speaker
notes, self-contained, fact-checked. Done, and **browser-verified 2026-09-24**: no console errors,
zero external references confirmed against the live DOM, all 20 slides reachable, every slide
carrying notes (23,110 chars, none thin), and both animated paths plus click-to-inspect exercised.
Until then it had only ever been checked structurally — an 80 KB file with an interactive SVG map
is exactly the kind of artefact that parses fine and throws on load.

---

## Improvement-plan execution

| Slice | Status | Recorded evidence |
|---|---|---|
| **P0 — contract and evidence baseline** | `DONE` (2026-09-22) | Re-ran the packaged offline reproductions at `73a4189`: E1 admitted three same-key generations at cap 1; E2 retained an old extracted attachment after terminal no-text and source deletion; E3 accepted a corrupt GitLab Manifest as empty and retained deleted evidence/exact state. The production regression destinations are P2 (fresh counted attempts), P3-text (corrupt GitLab Manifest; Confluence attachment capture OFF) and deferred P3-attachments (E2). E4 remains P4, where its Python-writer/TypeScript-reader fixture must land with the repair. The accepted ADR-0002/0007 amendments and D-26 already settle the required contracts; no decision-record change is needed. |
| **P0b — enforced validation** | `IN PROGRESS` (2026-09-24) | The validation-only `.gitlab-ci.yml` now parses and runs backend (`npm run check`), ingestion tests, strict MkDocs and clean-installed frontend typecheck/test/build as separate jobs. F7 fixed (2026-09-23): a separate required `backstage-plugin` validate job now runs the isolated lockfile install and `backstage:check`, including the F6 portability regression. It is a separate job rather than extra steps in `frontend` so its isolated install cannot disturb the workspace lockfile and a failure names the plugin directly. The YAML parses and the job is in the `validate` stage; confirming that an intentional Backstage error actually fails a required job still needs the real GitLab project. Its non-routable project placeholder is `https://gitlab.example.invalid/replace-me/rag-system`; replace it with the destination project, runner and protected-branch rule before claiming an executing CI gate. Local validation is not a CI run. **Update 2026-09-24:** a required `eval-harness` job now runs `eval/tests`. Nothing did - `npm run check` runs `eval:gate:test` (a different suite) and the `ingestion` job only covers `ingestion/` - so the Python half of [D-43](decision-log.md#d-43)'s cross-language contract could have been deleted and the pipeline stayed green. Split out as its own job, like `backstage-plugin`, so a failure names the eval harness directly. **Clean-clone proof added 2026-09-24.** Nothing had ever shown this repo goes green from a checkout with no build artefacts — and it once had a job that "could never have passed on a clean runner". Cloned the branch to a scratch directory (no `node_modules`, `dist/`, `cdk.out`, `site/`) and ran all six validate-stage jobs exactly as `.gitlab-ci.yml` defines them: **all six pass** (backend 53 files/434 tests, ingestion 177, eval-harness 25, strict MkDocs, frontend 74, backstage-plugin 9 + portability). Still *not* proven: that a deliberate error **fails** a required job — that needs the real GitLab project. The exercise also found an undeclared toolchain: 7 Lambdas on `NODEJS_24_X` and every CI image on `node:24`, with no `engines`, no `.nvmrc` and no documented requirement, while local Node is 26 — so every green this session came from a major neither CI nor Lambda uses. Declared (`engines.node >=24`, `.nvmrc 24`) and guarded against a stale pin. |
| **P1 — browser request controls** | `CODE-COMPLETE` (2026-09-23) | Replaced wildcard browser CORS with an explicit `allowedOrigins` context input; default is no cross-origin browser caller. The Lambda rejects an untrusted `Origin` before query routing or feedback writes and requires JSON content, while the same-origin diagnostic console and originless Backstage server-side proxy remain supported. Focused edge and synth tests pass, as do the full Node, ingestion and strict-docs checkpoints. Destination Backstage proxy authentication, egress allowlisting and two-origin browser proof remain required before this slice can be accepted. |
| **P2 — paid attempt semantics** | `CODE-COMPLETE` (2026-09-23) | Removed cost-guard replay/deduplication: each fresh guarded retrieval/generation execution now atomically checks the kill switch and increments the daily counter, while request keys remain audit correlation only. Focused scenarios cover same-key retry, contention, UTC rollover, kill switch, ambiguous admission and one-attempt SDK configuration. The packaged E1 reproduction now permits one of three same-key requests at cap 1. Actual DynamoDB transaction evidence and destination model-call observation remain required before acceptance. |
| **P3-text — manifest and text-only integrity** | `IN PROGRESS` (2026-09-23) | GitLab rejects any present corrupt/incompatible manifest before source listing or external mutation, preserving evidence, exact rows and KB state. Confluence attachment capture is explicit-off by default: text-only runs neither list nor download attachments, retain old attachment deletion ownership, and the CDK omits the BDA extractor and attachment-prefix grant unless `captureAttachments=true`. F3 fixed (2026-09-23): export completeness is now explicit. A listed file the exporter could not read stays preserved and untombstoned (H1) but is reported in `incomplete_keys`, which surfaces as `exportComplete: false`; the sync branch then indexes what it could read, alerts ops, and withholds the source watermark, so unreadable content ages out past 28 h instead of looking permanently fresh. Regressions cover repeated failure of a previously indexed file and the synthesized state graph (MarkFresh has exactly one entry, through the completeness gate). Confluence lists all-or-nothing and reports complete. Destination proof of the stale-close drill remains required. |
| **P4 — Exact Match contract** | `IN PROGRESS` (2026-09-23) | The GitLab writer now stores a bounded cleaned-Markdown excerpt rather than a title, with a shared Python-writer/TypeScript-reader Dynamo fixture and `exactEvidenceVersion: 1`. Deprecated or body-empty documents cannot own an exact identifier; a live→deprecated transition deletes the row. The reader rejects unversioned legacy rows rather than treating title-only data as evidence. F5 fixed (2026-09-23): the manifest version is now the migration signal. State written before the evidence contract (version 2) makes the next sync rewrite every eligible identifier once - bodies stay SHA-gated, so migrating the projection never re-embeds the corpus - and the manifest is then persisted at version 3 so the run happens once and ordinary diffing resumes. Unknown versions still refuse to sync (E3 intact), ineligible documents are not resurrected, and documents that could not be fetched keep their legacy rows rather than being rewritten from stale state. `ingestion/README.md` previously claimed a Bedrock re-index would migrate these rows; it cannot, and has been corrected. Separately, the exact-lookup read is now strongly consistent so a stale replica cannot cite a withdrawn document ([D-31](decision-log.md#d-31)) - an audit finding beyond F1-F7. Upgrade verification against a real table with legacy rows remains required destination evidence. |
| **P5 — reproducible deployment** | `CODE-COMPLETE` (2026-09-23) | Added a checked-in non-secret production configuration contract with a deliberately non-routable GitLab placeholder. It refuses placeholder/wrong-account/source-scope inputs before CDK, names only the two target stacks, records config byte hash + revision in the reviewed-diff artifact, and accepts production deployment only from GitLab CI with that same artifact. Raw CDK `env=prod` now also fails at the app entry point outside GitLab CI, while the human CDK runbook preserves an explicit two-stack development path. Target Lambdas now use Node.js 24/Python 3.14 with synth fitness coverage. Full Node (269 pass, 1 todo), Python (129), and strict-doc checks pass. **Update 2026-09-24:** the deploy script's refusals are now tested. They previously could not be - `main(process.argv.slice(2))` ran at import, so importing the module to exercise a refusal would execute a deploy command instead. Entry point guarded, and 14 tests now cover the CI-only gate, review-artifact revision/config-hash/account/target mismatches, malformed artifacts and option parsing; all five refusals mutation-checked. The CI-only gate also moved ahead of config validation and `sts get-caller-identity`, so running `deploy` locally declines without reaching AWS. Destination account, actual GitLab project/runner/protected variables, bootstrap, CI identity/run, source setup, re-index and live proof remain required; no deployment occurred. |
| **P6a — sync completion and overlap** | `IN PROGRESS` (2026-09-23) | Query admission now reads the pause/watermark control batch strongly consistently, and the pause command aliases DynamoDB’s reserved `operator` attribute (F1/F2 fixed locally with command-contract regressions). F3 is fixed (see P3-text): only a complete export can advance a source watermark. F4 fixed (2026-09-23): each source is now leased (`lock#<source>` on the control table). The exporter takes the lease as its first action - in the same process that writes - so there is no window between proving ownership and using it, and the branch holds it through indexing, releasing it only after the watermark decision. A run that cannot take the lease exports nothing, alerts, and skips the branch without touching the incumbent's lease. Lease duration is derived from the workflow timeout and is an order of magnitude longer than the exporter's own Lambda timeout, so a lapsed lease proves the writer is dead rather than merely slow; a fitness test pins that relationship. Destination concurrent/manual/nightly, partial-index, timeout, fresh/delete-canary, pause propagation and verified-resume drills remain required. No deployment occurred. |
| **P6b — operational readiness** | `CODE-COMPLETE` (2026-09-23) | Target audit and operational logs are configured for 30 days; feedback now receives a DynamoDB `ttl` at 30 days and `FeedbackTable` enables that TTL. A real `opsAlertEmail` is mandatory before review/deploy; its checked-in value is the non-routable placeholder `replace-me@example.invalid`, and the configured address becomes an SNS email subscription. The runbook records the required destination-account subscriber, retention, tag-attribution, restore/re-index and independent breaker/pause drills without claiming they happened. Local proof: Node checkpoint 266 passed/1 todo plus synth; ingestion 129 passed; strict MkDocs build passed. Actual alert delivery, account billing attribution, TTL behavior, restore and drill evidence remain required; no deployment occurred. |
| **P7 — destination integration and pilot** | `IN PROGRESS` (2026-09-23) | The Backstage plugin ships a fail-closed host configuration template (`credentials: require`, POST-only proxy, non-routable API target) and a repeatable isolated install/typecheck/build/package gate. F6 fixed (2026-09-23): the shared runtime `@rag/chat-core` is compiled into `dist/vendor/chat-core/` at build time and the emitted specifiers are rewritten to relative paths, so the tarball is self-contained and a host needs neither this repository nor a registry entry. `@rag/chat-core` moved to `devDependencies` (its lockfile regenerated), source imports are untouched, and the plugin README's install instructions were corrected - they previously advertised a registry version that does not exist. The regression (`npm run backstage:portability`) packs the real tarball, unpacks it outside the repository and fails if anything it ships imports something it does not carry; it is mutation-tested and runs in CI (F7). Target account/IAM/model/network, approved source configuration, actual Backstage build/authenticated and logged-out proxy tests, manual query/citation/refusal/feedback/pause smoke (`npm run smoke` now prints the guarded attempts it consumed - **each run costs 2 of the org's 10 daily** - and names a 429/503/403 as a budget, pause or allowlist result rather than a deploy failure; its usage guard previously could never fire), experimental label and Hiba go/no-go remain required. No deployment occurred. |
| **P8b — evaluated general-use gate** | `IN PROGRESS` (2026-09-23) | Added a fail-closed P8b promotion-record validator. It rejects placeholder or incomplete evidence and requires a harvested-real-query set reference/hash, raw-query retention ≤30 days plus explicit derived-data policy, human/judge calibration records, numeric bars for answer usefulness/citation support/refusal behavior/Exact Match quality, observed trial evidence, harvested regression/CI record and explicit owner `go`. The checked-in example is intentionally rejected; local validator and existing eval tests pass. This is a structural evidence guard, not an LLM judge, real-query evaluation, actual CI run or endorsement. Those controlled destination/trial artifacts remain required before general use. **Update 2026-09-24:** the guard accepted a quality bar of **zero** - an endorsement record with no quality requirement, which is the one thing a promotion gate exists to refuse. `qualityBar()` now requires `> 0` ([D-41](decision-log.md#d-41)). Separately, the offline harness this gate would consume was measuring a different system than users hit ([D-43](decision-log.md#d-43)); numbers taken from `run_eval.py` before that date scored unfiltered, default-breadth retrieval. |

### Post-review hardening (2026-09-23, beyond F1-F7)

Three later reviews - an adversarial pass over the F1-F7 repairs, an AWS/clean-architecture review,
and a comparison against AWS's published RAG reference architectures - found defects the original
seven did not cover. These are committed on `fix/final-review-findings` and, like everything else
on this board, are **proven locally only**.

| Fix | Status | Recorded evidence |
|---|---|---|
| **Defects in the F4/F5 repairs themselves** | `CODE-COMPLETE` (2026-09-23) | An incomplete migration run closed the migration window, stranding legacy exact rows permanently; `serialize_manifest` then discarded the fix by hardcoding the version constant. The lease allowed a run to re-acquire its own lease, which a Step Functions task retry would have used to start a second exporter on one source. A direct invocation leaked the lease. The DynamoDB test double re-implemented the lease rules instead of evaluating the condition expression, so deleting a clause left every test green. All fixed and mutation-tested. See [D-28](decision-log.md#d-28), [D-29](decision-log.md#d-29). |
| **Guardrail input limits** | `CODE-COMPLETE` (2026-09-23) | The edge accepts 4 000-character questions; Bedrock's contextual-grounding check documents a 1 000-character query maximum, and nothing shortened it. Clamped in the adapter with the truncation recorded in the trace, so a check run on shortened input never looks like a check run on the whole thing. [D-32](decision-log.md#d-32). |
| **Serving fail-open defaults** | `CODE-COMPLETE` (2026-09-23) | The retrieval engine defaulted to the weaker adapter, silently dropping the deprecated-document filter (an ADR-0010 control) and the answerability judge; it is now required with no default. The query Lambda could outlive API Gateway's integration timeout, producing an uncorrelatable gateway 504 while the Lambda completed and audited the query as answered. Lambda reduced to 25 s and memory set explicitly. [D-33](decision-log.md#d-33). |
| **Cross-source lease privilege** | `CODE-COMPLETE` (2026-09-23) | Both exporters carried an identical `lock#*` condition, so either could take, forge or delete the other source's lease - defeating across sources the exclusion D-28 provides within one. Scoped per source. [D-34](decision-log.md#d-34). |
| **Verification layer repaired** | `CODE-COMPLETE` (2026-09-23) | The required `frontend` CI job could never have passed on a clean runner - it typechecked before building, and the workspace packages resolve through a gitignored `dist/`. Reproduced in a pristine worktree, fixed, and re-verified there. Separately, the freshness gate returned `available` when no source was configured, so the 28-hour rule was absent rather than weakened; `compose.ts` now refuses to build the target engine with nothing to enforce. Both mutation-tested. [D-35](decision-log.md#d-35). **Consequence for earlier rows:** any "frontend checks passed" evidence recorded before this was taken from a contaminated tree. |
| **Frontend response trust and backend discovery** | `CODE-COMPLETE` (2026-09-23) | A partial `/query` body produced an answer whose `citations` was `undefined`, which both render surfaces dereference with no error boundary - a white screen. Normalised at the contract boundary. The Backstage plugin hardcoded a same-origin proxy path and now resolves it via `discoveryApi`; an unused `@backstage/theme` dependency that dragged MUI v5 into every host was removed. [D-30](decision-log.md#d-30). |
| **Watermark signal and query deadline** | `CODE-COMPLETE` (2026-09-23) | The freshness heartbeat now follows the durable `MarkFresh` control-table write, so a failed watermark cannot mask stale evidence. Query handling now derives an application deadline before Lambda's 25-second hard stop, cancels composed AWS calls, and returns/audits typed `retrieval/timeout` (HTTP 504). Synthesized workflow and handler regressions pin both behaviours. Destination timeout, alarm and pause-propagation drills remain required. |
| **eu-west-1 grounding cap and the hexagon's direction** | `CODE-COMPLETE` (2026-09-24) | `GROUNDING_SOURCE_MAX_CHARS` was 100 000, taken from the user-guide prose page. The binding quota is region-split and not adjustable - `us-east-1: 100, us-west-2: 100, Each of the other supported Regions: 50` text units - so our ceiling is **50 000**, and a unit test asserted the wrong figure, pinning the defect. Separately `src/modules/serving/handler.ts` imported `src/adapters/`, inverting the hexagon; neither ESLint nor the fitness scan could see it because both only look for `@aws-sdk/*`. Split along the real seam and the layering rule added to the fitness scan, mutation-checked against three violations. [D-32](decision-log.md#d-32) amendment. |
| **Deploy-time env contract** | `CODE-COMPLETE` (2026-09-24) | Infra writes ~15 environment variables onto the query Lambda and `compose.ts` reads them, with no compiler link in either direction. A dropped *required* name fails only on the first invocation after deploy; a dropped *optional* one inverts a policy silently - a missing `TRUSTED_ORIGINS` disables browser access, a missing `FEEDBACK_TABLE_NAME` accepts feedback and discards it. A fitness test now synthesises the stack and boots the real composition root from the real variables. Mutation-checked against four drifts. |
| **Caller-facing error strings** | `CODE-COMPLETE` (2026-09-24) | `/query` returned `error.reason` / `error.message` verbatim, so an operator's free-text pause reason and raw AWS `AccessDeniedException` text (account id, role ARN, KB id) reached every caller. Now an exhaustive switch returning caller-safe copy, with the detail preserved in the audit record as `errorDetail` and `traceId` as the support handle. Fixed at the serving boundary, not the frontend, so it holds for every client. [D-36](decision-log.md#d-36). |
| **Retrieval engines disagreed on the port contract** | `CODE-COMPLETE` (2026-09-24) | An answer with zero supporting passages was a 502 on the legacy engine and a graceful refusal on the S3 Vectors target - each pinned by its own test, so both suites were green while the implementations contradicted each other. Cutover would have silently converted one into the other. Converged on the refusal, the rule written into `RetrievalPort`, and a parity suite now drives both adapters through the same situations. [D-37](decision-log.md#d-37). |
| **One derivation for the lease duration** | `CODE-COMPLETE` (2026-09-24) | `14400` was written out four times against one real derivation (`SOURCE_LEASE_SECONDS = SYNC_MACHINE_TIMEOUT`). The legacy `RagStack` was the path actually running on the hard-coded fallback. Both construct props are now required and un-defaulted, and Python fails fast rather than leasing for a duration nobody chose - a lease shorter than the workflow that holds it breaks the "expired means dead, not slow" property. |
| **Typed contracts across the HTTP seam, and a 502 that skipped the audit** | `CODE-COMPLETE` (2026-09-24) | `lane` and `kind` were `string` on the client while both are closed unions on the backend, so the union evaporated at the seam - `lane` was rendered raw into a user-facing badge and nothing read `kind` or the status, making a cap exhausted, a pause and an outage indistinguishable. Both are now pinned by `contracts/query-response.contract.json`, asserted from each side, with `APP_ERROR_KINDS` checked against `AppError['kind']` at compile time in both directions. Building it found three `request/*` kinds the edge emits that no one had accounted for, and a client test asserting a kind the backend has never sent. Separately, `handleQuery` threw a raw `Error` past the audit write on any unexpected rejection - a bare 502 with no traceId and no ADR-0009 record - now a typed `serving/unexpected`. [D-37](decision-log.md#d-37), [D-38](decision-log.md#d-38). |

| **The eval harness measured a different system** | `CODE-COMPLETE` (2026-09-24) | `run_eval.py` sent no `retrievalConfiguration` - right for the legacy `MANAGED` KB, wrong once the S3 Vectors engine landed, where the serving adapter sends top-k 12 **and** `deprecated != true`. Unfiltered retrieval can return a **deprecated** document and the harness scored finding it as a PASS: the one document class the serving path exists to withhold. Parameters now come from `contracts/retrieval-parameters.contract.json`, `--backend` is required with no default, and the TypeScript half drives the real adapter and asserts the request that leaves the process. Five documents carried the old "known defect" wording; all corrected. [D-43](decision-log.md#d-43). |
| **The live runner scored outages as bad answers** | `CODE-COMPLETE` (2026-09-24) | `run_live_eval.mjs` never checked `res.ok`, so a 403/429/503 parsed to `{}` and scored "expected source not cited" - an outage recorded as a retrieval regression, in the artefact whose numbers get believed. It compounds with cost: 9 golden cases against a daily cap of 10, so a run can exhaust the budget and then score its own exhaustion as a quality collapse. A case that never answered is now INCONCLUSIVE, a partial run publishes **no** rate and exits 2 (distinct from exit 1, measured-and-below-bar). Its usage guard also could never fire - the identical `''.replace(/\/?$/, '/')` defect already fixed in `smoke.mjs` and left alive here. 8 tests against a stub API, mutation-checked. |
| **Seed sidecars were not the bytes they claimed** | `CODE-COMPLETE` (2026-09-24) | `gen-seed-sidecars.mjs` claimed byte-identity with `common/metadata.py`; Python sorts keys at every level and it sorted only the outer names. Harmless today (different prefixes, nothing compares them) but the stated reason is I1, where the sidecar SHA gates re-embedding - the kind of claim that gets built on. Also ran `main()` at module scope, so importing it rewrote all 11 sidecars: untestable by construction, the same shape as `deploy-production.ts`. Entry-guarded, deep-sorted, and pinned by one GOLDEN literal asserted from both languages. Mutation-checked against four drifts. |

| **OPEN (owner decision): there is no working dev deploy** | `TODO` (2026-09-24) | Found reviewing the new-account guide. A dev deploy cannot produce a `/query` that answers, by any combination of context flags. **No source context** → `freshnessSources = []` → `FRESHNESS_REQUIRED_SOURCES=''` → `compose.ts` throws at cold start (D-35, correct fail-closed behaviour) → every `/query` 502s; confirmed by synth. **With source context** → the Lambda starts, but `seedSampleCorpus` is off (it is gated on `allowedProjects.length === 0` and has **no context flag**, props only), and with no sync run there is no watermark, so `dynamo-freshness-gate.ts` returns `blocked / stale-or-unknown` and refuses everything. Nothing calls `StartIngestionJob` for the seeded corpus either — `docs/STEP0_CONSOLE_GATE.md` records the first real deploy needing a manual one. The two conditions are **mutually exclusive**: seeding requires no projects, serving requires at least one. The guide now states this plainly rather than promising an answer it cannot deliver. **Not fixed here on purpose** — every route out touches the 28-hour fail-closed rule or the seed/source gating, which is an owner call, not a loop decision. |
| **INCIDENT (2026-09-24): production config changed by accident, and nothing went red** | `CODE-COMPLETE` | A subagent code-reviewing this branch mutated `deployment/production.json` to `numberOfResults: 20` / `suppressDeprecated: false` to test a claim; a concurrent `git add -A` in this session swept it into `e52ac13`. `suppressDeprecated: false` turns off the deprecated-document filter — an ADR-0010 control — in the reviewed production config. **All 238 tests stayed green.** `2178326` restored it and HEAD is correct (`git diff bdadfe2 HEAD -- deployment/production.json` is empty), but `e52ac13` still carries it, so that commit must not be cherry-picked or deployed from. Root cause is two things: `git add -A` with another agent live in the same tree, and — the real defect — the contract test built the adapter with no overrides, so it only ever proved the module **defaults** matched. Production sets both explicitly, so the defaults are never used there. `retrieval-parameters.contract.test.ts` now asserts `deployment/production.json` against the contract; mutation-checked by re-applying the exact 20/false edit, which now fails 2 tests. |

| **Documented numbers drifted from the code, twice** | `CODE-COMPLETE` (2026-09-24) | `docs/system/architecture.md` promises "every claim below was read out of a file in this repository" and nothing enforced it. The cadence became twice daily and **26 live claims** still said nightly - including `RUNBOOK.md` telling on-call the sync "fires at 03:00 UTC" while checking for a collision, when there are two windows. Separately the metadata cap was documented **inverted** in five places, one of them the comment on the construct that creates the KB: it called the binding 1 KB/35 figure "the earlier" wrong one, erring toward headroom the architecture does not have (D-25 as amended). Both swept. `tests/doc-drift.test.ts` now reads `SYNC_SCHEDULE_HOURS_UTC`, `SYNC_MACHINE_TIMEOUT`, `FRESHNESS_ALARM_WINDOW_HOURS` and `DEFAULT_MAX_FRESHNESS_SECONDS` from source and fails when a doc contradicts them, and pins the chain they form (one missed run stays inside the gate; ops pages before it closes). Historical records are excluded by path. Mutation-checked against six drifts, including a vacuous-pass trap. |

| **Two cross-layer seams had no test** | `CODE-COMPLETE` (2026-09-24) | Found by listing source files with no sibling test. (1) `retrieval-error-map.ts` — shared by BOTH production adapters and the one place the degrade-or-surface decision is made — had none. Move an error name across that line and a wrong KB id, a revoked permission or an exhausted quota starts returning a quietly degraded answer instead of surfacing; under load that reads as "quality got worse", not "misconfigured". Now asserted against the Router's own `const transient =` statement rather than a copy. (2) `entry.ts` dispatches feedback on the literal `'/feedback'`, created three layers away by `api.root.addResource('feedback')`. Nothing connected them, and the dispatch is a ternary with no third branch — rename the resource and every feedback POST silently falls through to the **query** handler, degrading the ADR-0002 eval harvest with no 5xx and no error rate. Both mutation-checked (5 and 4 drifts). Also pinned: the `TRUSTED_ORIGINS` parsing entry.ts does outside `compose.ts`, where unset/empty admits no browser origin rather than all of them. |

| **Both render surfaces now covered for D-30** | `CODE-COMPLETE` (2026-09-24) | [D-30](decision-log.md#d-30) names **two** surfaces dereferencing `citations` with no error boundary. The standalone one was proven in a browser (row below). The Backstage leg — the one that ships behind SSO — had four tests, all accessibility, and none touching that defect or any backend error. Five added against the real component and real `RagClient`: the D-30 partial body renders and stays interactive; 503 → "Answering is paused" with the operator detail beneath it; 429 → "Daily limit reached"; an honest refusal reads as one; an unrecognised kind degrades rather than throws. **The first mutation of the headline guard changed nothing** — the fix is not in the component (`AnswerView` dereferences unguarded *on purpose*) but at the contract boundary in `client.ts`, which is the single source of truth for the API shape. Mutating `toRagAnswer` to pass `undefined` through fails that test and only that test. |
| **The frontend had never been rendered** | `CODE-COMPLETE` (2026-09-24) | It had unit tests but had never been built and opened. Both defects previous reviews found here were render-time — a partial `/query` body white-screening both surfaces ([D-30](decision-log.md#d-30)), and a cap/pause/outage being indistinguishable ([D-37](decision-log.md#d-37), [D-38](decision-log.md#d-38)) — neither of which a package unit test catches. Built the real bundle against a stub `/query` and exercised five scenarios in Chrome with **no console errors in any**: grounded answer with citations, the D-30 partial body (**renders, no crash**), honest refusal, 503 → "Answering is paused", 429 → "Daily limit reached". Confirmed live that `modifiedAt` renders from epoch seconds ("Updated 24 Sept 2025", not 1970) and `lane` renders as "Exact match" rather than raw `exact`. **No defect found — the one I suspected was my stub's fault**: the backend sends `{ error, kind }` and `toRagError` deliberately ignores a `kind` arriving without an `error` string, so a wrong-shaped stub makes a correct client look broken. Recorded in `frontend/README.md`. |

| **The path allowlist had no regression test** | `CODE-COMPLETE` (2026-09-24) | Found by scanning for *fixed* defects with nothing holding them. `_allowed_path` decides which paths inside an approved repo are in scope — an **ADR-0010 / invariant 13** control — and its comment records a fix (Codex M5: `docs` must match `docs/x.md` but not `docs-private/`) with no test behind it. Every existing test built the source with **no** prefixes, taking the `return True` branch, so the restricting branch was never exercised. Loosened to `path.startswith(p)`, a repo approved for `docs` silently starts indexing `docs-private/` — content nobody approved, which then becomes citable. Six offline tests: the sibling-prefix regression, nested paths, trailing-slash equivalence (the value is operator-typed CSV), multiple prefixes, exclusion from `seen_keys` (which drives tombstoning — "seen but not indexed" and "never in scope" are different states), and the empty-prefix default pinned as a decision, since inverting it would *empty* the corpus rather than widen it. Mutation-checked against four drifts. D-11 (`.md` only) turned out already covered. |

| **The RUNBOOK told operators to skip the deploy approval prompt** | `CODE-COMPLETE` (2026-09-24) | Checked whether the RUNBOOK's commands are real, the way the deploy guide was. They are, with one exception in the worst place: "Deploy a change" used `--require-approval never` for the two target stacks, applying IAM and security-group changes without showing them. Every other path uses `any-change` (`DEPLOY.md`, `deploy-dev.sh`, `package.json`, `docs/12`); the RUNBOOK was the lone outlier, in the page people follow under incident pressure. Corrected and guarded in `tests/doc-drift.test.ts`. The guard is narrow on purpose — writing it surfaced two **legitimate** uses of `never`: a CI job has no TTY to answer a prompt (`deploy-production.ts` relies on GitLab's protected manual job as the gate), and the static-site stacks have no IAM surface. Mutation-checked in both directions, including the two false-positive cases. Verified-and-unchanged: every npm script the RUNBOOK names exists, and all six `freshness:control` flags are really parsed. |

| **Six docs told operators to type a live token onto the command line** | `CODE-COMPLETE` (2026-09-24) | `docs/17_secrets_and_tokens.md` said in bold *"Never echo a token to a terminal"* and its next code block passed the token as `--secret-string '{"token":"glpat-..."}'` — which is **worse**: permanent in shell history, and visible in `ps` to every other user while the call runs. It contradicted itself within six lines, and contradicted `manual-cdk-deployment.md:53`, which states the rule outright. Writing the guard showed it was not one page: **six instances across four files** (`DEPLOY.md`, `docs/12`, `docs/13`, `docs/17`) — every documented route to populating the GitLab and Confluence secrets. All now use `read -rs` into a `umask 077` file and `--secret-string file://…`. Verified rather than assumed: the CLI really resolves `file://` (a bad path fails at paramfile load, a real one reaches the credentials error), and the shell mechanics were executed (0600, correct JSON, `unset`, `rm -P`). Guarded in `tests/doc-drift.test.ts`, narrow by design — it checks the *argument*, so the JSON-shape table and the prose warning both correctly pass. Mutation-checked both directions. |

| **D-21 was enforced by prose only** | `CODE-COMPLETE` (2026-09-24) | The `Rag*` namespace exists because rag-system shares account 284455008985 with project-agent, which runs a live `IngestionStack`. [D-21](decision-log.md#d-21) calls an unprefixed name "a hard collision: a deploy would have CloudFormation treat rag-system's template as an **update to project-agent's live stack**" — silent, because from CloudFormation's side it is an ordinary update. Nothing checked it. The slip is easy: the **classes** are still `IngestionStack`/`RetrievalStack`, and only the construction id carries the prefix. `tests/stack-namespace.test.ts` now asserts every synthesized stack is prefixed and none takes one of the five neighbour names. Mutation-checked against all three drifts — my first run targeted the wrong file and left the guard briefly unproven. **Also checked and found NOT defects:** 17 doc `aws` commands pin no `--region`, but the RUNBOOK exports it in a document-level preamble; and `cdk.out`'s stale pre-rename templates are gitignored and inert. |

| **The RUNBOOK teardown had no way to do its own first step** | `CODE-COMPLETE` (2026-09-24) | Swept docs and scripts for destructive patterns. Clean on the dangerous ones: every `cdk destroy` is stack-scoped, no `--all`, `--force`, or `rm -rf`. But the teardown said *"Empty the S3 Vectors index first (it only deletes when empty)"* and gave **no command for it** — so `cdk destroy` stops at `DELETE_FAILED` on `RagIngestionStack` and the page goes quiet. The nearest guidance, the D-22 caveat, pointed at `delete-vectors`, which — checked against the CLI, not assumed — takes `--keys` as its only required argument and has no delete-all form, so emptying an index that way means enumerating every vector. Both places now name `delete-index`, matching the verified remedy in `deploy-to-a-new-aws-account.md`. **Deliberately not guarded by a test:** this failure is loud and immediate, unlike the silent inline-secret and skipped-approval defects; a guard per fix is how a suite becomes ceremony. |

| **The pause procedure never said how to tell it worked** | `CODE-COMPLETE` (2026-09-24) | Checked the incident procedures against code. Most hold: the kill-switch item shape is right (cost table really is `pk`, HASH-only; writing `engaged: true` makes the guard's ConditionCheck fail), `cost/kill-switch` really maps to 429, and all six `freshness:control` flags are really parsed. The gap is the **withdrawal pause** — the control that blocks every lane and is most likely used under pressure. It stated no status, while both neighbouring sections state theirs, so an operator had no way to confirm the latch engaged: it is **503 `freshness/paused`**, and the distinction from the cap's 429 is not academic — a browser renders 503 as "Answering is paused" and 429 as "Daily limit reached". It also never mentioned [D-42](decision-log.md#d-42): `pause` clears the prior cycle's verification, so a second withdrawal must redo all three checks. That is exactly what an operator would assume the other way. Not guarded — documentation completeness, and both behaviours already have regressions. |

| **The production contract showed how to defeat its own gate** | `CODE-COMPLETE` (2026-09-24) | `deployment/README.md` is cited as the authoritative production contract. Its flags and its description of `review`/`deploy` are accurate — but its third command was `GITLAB_CI=true npm run deploy:production …`, setting the exact variable the gate reads, as a copy-pasteable line **three paragraphs above** the same page's sentence saying `deploy` is blocked outside GitLab CI. In a real pipeline the runner sets it; writing it by hand is only needed when bypassing. The consequence is specific: `deploy` runs `cdk deploy --require-approval never` *because* GitLab's protected manual job is the approval gate, so defeating it yields a production deploy with prompts disabled **and** nothing approving it. Rewritten to show what the job runs, with the bypass called out rather than demonstrated, and guarded. Writing that guard exposed a gap in the earlier `--require-approval` one — it had no blockquote exemption, so prose explaining a danger tripped it; added, then its original mutations re-run to prove it still catches real drift. |

| **The Backstage install instructions still advertised a registry version** | `CODE-COMPLETE` (2026-09-24) | [D-30](decision-log.md#d-30) records these being corrected once, because they "advertised a registry version that does not exist". The **prose** was corrected; the jsonc block showing `"@internal/plugin-rag": "^0.1.0"` was not — sitting immediately above the sentence *"not published to any registry"*. Both halves established by running them: installing the real tarball writes `"file:internal-plugin-rag-0.1.0.tgz"` (a path, not a range), and following the documented block produces `npm error 404 … could not be found or you do not have permission` against registry.npmjs.org. Block now shows what the install writes, after the install. Guarded — and the guard reads `private` from package.json rather than banning the string, so it **retires itself** the day the package is published internally. Mutation-checked four ways, including that flip. Last operational artefact on the P7 path not previously checked against its own code. |

| **Checked the last P7 artefact; split the doc guards** | `CODE-COMPLETE` (2026-09-24) | `app-config.rag.example.yaml` — shipped in the tarball, merged by a Backstage host — is **correct**: its `/rag` proxy endpoint matches `RAG_PROXY_ENDPOINT`, `rag.apiBaseUrl` matches `configApi.getOptionalString`, and POST-only matches the client. No defect; that closes the P7 artefact sweep. Separately, `doc-drift.test.ts` had grown to 289 lines and seven blocks while its own header said *"this is not a prose linter"* — four blocks were exactly that. Split into `doc-drift.test.ts` (documents state the numbers the code defines; reads live constants) and `doc-unsafe-commands.test.ts` (documents must not hand a reader a harmful command; pattern checks), sharing one walk in `tests/support/live-docs.ts`. **All eight concerns re-mutated after the split**, not merely re-run — restructuring is when coverage vanishes unnoticed. |

| **"Never commit a credential" had no enforcement** | `CODE-COMPLETE` (2026-09-24) | `manual-cdk-deployment.md:53` states the rule; nothing checked the Git half — which mattered this week, because six places across four documents were telling operators to pass a live token on the command line, and the step from that to pasting one into a file is short. **Scanned first: 440 tracked files and all 221 commits, against GitLab PATs, AWS access/secret keys, Atlassian and GitHub tokens, private-key blocks and Slack tokens — zero hits.** The repository has never leaked one. Then guarded, scoped to `git ls-files` (exactly the set that reaches a push). Patterns tuned against this repo's real placeholders (`glpat-xxxx` is too short to match), which is what makes that zero meaningful. A failure reports file and length, **never the value** — a secret printed into a CI log has moved, not been contained. Mutation-checked five ways, including that the value stays out of the output and that an empty file list fails rather than passing vacuously. |
| **A Guardrails outage would have shipped unverified answers as grounded** | `CODE-COMPLETE` (2026-09-24) | **The most serious finding of this session.** Deleting `if (!checked.ok) return checked;` from `AnswerPolicy.finalise` — the line that surfaces a **grounding backend failure** — left **all 458 tests green**. With it gone, a failed `ApplyGuardrail` call falls straight through to `return ok({ refused: false })`: the answer ships, marked grounded, having been checked by nothing. That is precisely what [ADR-0008](adr/) and invariant #6 exist to forbid, and it is the system's central promise (*"it is allowed to say no"*). Thirteen tests in `answer-policy.test.ts` and not one exercised a grounding backend failure. **The shape is what makes it dangerous:** five lines below sits the *answerability judge*, which deliberately fails **OPEN** and **is** tested (*"availability > catching soft-refusals"*). Two adjacent behaviours, opposite required directions, and only the fail-open one guarded — so anyone making them "consistent" would flip the grounding path with nothing going red. The asymmetry is sound and now stated: the judge answers *is this a soft refusal?* (losing it costs a nicety), Guardrails answers *is this answer supported by its evidence?* (losing it means we cannot tell, and must not answer). Added `fails CLOSED: surfaces the error when the GROUNDING backend fails, never an answer`, asserting the call was reached, that the result is a typed error — **not** `ok({refused:true})` and not an answer — and the error kind. **Mutation-verified:** the full suite goes exit 0 → exit 1 with the mutant, solely because of this test. Found by asking *which* test catches a mutation, not merely whether one does. `npm run check` exit **0**, 459 passed (was 458). |
| **The most safety-critical fail-closed path was guarded only by accident** | `CODE-COMPLETE` (2026-09-24) | Stopped counting test references and mutated the fail-closed behaviour instead. Both mutations went red — but *how* they went red is the finding. Ignoring a **blocked** decision is caught by purpose-built tests (*"blocks Exact Match before lookup when an urgent pause is latched"*). Making a freshness **backend error** fail OPEN was caught only **incidentally**, by two tests in `handler.test.ts` named *"does not leak internal detail to the caller"* — tests about **message redaction**, which notice only because the caller receives something different. **No test said a freshness backend failure must refuse.** Rewrite those two to assert purely on redaction, as their names claim, and answering from an unverifiable corpus would ship silently — the exact failure the 28-hour fail-closed rule with no operator escape hatch ([D-27](decision-log.md#d-27)) exists to prevent. The gate *failing* is not the gate *saying no*, and only the second was guarded for its own reason. Added `refuses when the freshness gate itself fails, and starts no paid work` to `router.test.ts`: asserts **both** lanes refuse (the gate runs before the tier branch) and that neither the cost guard nor the exact lookup is touched. **Mutation-verified alone** — with the mutant applied it is the *only* failure in `router.test.ts`, which previously passed the mutation outright. `npm run check` exit **0**, 458 passed / 1 todo (was 457). |
| **No dead exports, and no path from production to the fake router** | `CODE-COMPLETE` (2026-09-24) | Generalised the *imported ≠ called* lesson across all **128** exported symbols in `src/`, `infra/` and `scripts/`. **Zero are never referenced** — no dead guards, no dead code. Exactly one is test-only: `createFakeRouter`, which lives in `src/compose.ts`, the production composition root. That raised the sharper question — **can production select the fake?** A fake retrieval would answer confidently from fabricated evidence, so this was worth settling rather than assuming. **It cannot:** all six `Fake*` instantiations are inside `createFakeRouter` and nothing calls it outside tests; the production path instantiates only `NoopFeedback` and `NoopLiveData`, which are deliberate no-ops for *optional* features (no feedback table configured, no Jira env set), not stand-ins for core retrieval. `compose.ts` also reads no `process.env` directly — env arrives as a parameter. **Deliberately not changed:** moving `createFakeRouter` into a test helper would keep the fake adapters out of the Lambda bundle, but the risk is nil (verified), the saving is ~1 KB inside a 1.9 MB bundle that is mostly AWS SDK, and it would churn 22 test call sites — the exact trade the ponytail audit exists to refuse. |
| **Verification tick: the production placeholder guards are CALLED, not just defined** | `CODE-COMPLETE` (2026-09-24) | Prompted by last tick's grep-flakiness finding, re-ran this session's grep-based *negative* results with Python instead. **All hold.** (1) Zero `TODO/FIXME` in first-party source — the 20 hits are all vendored `mermaid.min.js`; the earlier grep was correctly scoped, not silently failing. (2) `deployment/production.json` still carries three placeholders (`modelArn`, `gitlabBaseUrl`, `opsAlertEmail`) — and `assertDeployableProductionConfig` catches **all** of them, plus `expectedAccountId`, the closed CIDR and the Confluence defaults. `opsAlertEmail` is checked twice over (`.invalid` suffix **and** `replace-me`). (3) Applying the `productionContextIsAllowed` lesson — imported ≠ called — all four config guards have real call sites in `scripts/deploy-production.ts` with test coverage; **no dead guards**. So when the owner fills in the real values, the gate will enforce them rather than wave them through. **Separate, out of scope, for the owner:** `.claude/worktrees/` holds **1.2 GB** in four stale agent worktrees inside an iCloud-synced path. All four are fully-merged ancestors of `HEAD` with zero unique commits and zero uncommitted changes, so nothing would be lost — but deleting a gigabyte of the owner's disk is not this loop's call. Command is in the session report. |
| **Systematic sweep for the deck's compressed-claim pattern: zero further defects** | `CODE-COMPLETE` (2026-09-24) | Three defects of one family had been found one at a time (four lanes; 29s "cannot be raised"; "the cheapest option we evaluated"), so this pass hunted the *shape* instead: stripped the speaker notes — the notes hold the nuance, the compressed surfaces lose it — and extracted every absolute (`cannot|never|always|every|only|guarantee|zero`) left on slides, labels, captions and `MAP_DETAIL`. **Every substantive one checks out**, including the two that would have mattered most. *"Every citation the caller receives resolves to a real passage"* is genuinely enforced, in one place: `resolveCitations` in `answer-policy.ts` drops any citation whose `passageRef` misses (`if (!passage) continue;`) and the answer **refuses entirely** if none resolve — stronger than the slide claims. *"GitLab CI only; raw `cdk deploy` against production fails at the app entry point"* is real: `productionContextIsAllowed()` is **called** at `infra/app.ts:218`, not merely imported, and has its own refusal test suite. Cost guard really is one `TransactItems` call; the freshness gate really does run at `router.ts:110`, before the tier branch at 116. **Methodological note worth keeping:** `grep` for `passageRef` in `answer-policy.ts` returned **nothing** although the file plainly contains it — the same tool flakiness that mis-fired twice earlier this session. A silent empty grep would have produced a confident false finding ("no citation enforcement exists"); it was caught only because the result was implausible enough to re-check by reading the file. **Treat an empty grep as a question, not an answer.** The seam is now exhausted — stop hunting it. |
| **The deck claimed an evaluation that [ADR-0017](adr/) says never happened** | `CODE-COMPLETE` (2026-09-24) | Checked the deck's cost claims, expecting to find the unreconciled `$0.006/query` estimate stated as fact. **It is not there at all** — the deck deliberately argues from *"the SHAPE of the bill, not a headline number"*, which is the right call under [ADR-0006](adr/). The defect was elsewhere and sharper: the storage card read *"The cheapest durable option **we evaluated**"*, while ADR-0017's accepted risk 6 records, in as many words, **"No measured comparison happened."** The deck holds itself to exactly this standard everywhere else — the Glean card says *"the honest answer is we haven't priced them"* and its note warns *"say that, rather than implying one happened"* — so this was the deck breaking its own rule, in a one-line label where it is easiest to miss. Now reads *"Chosen on the shape of the bill — consumption-priced, not per-hour"*, with a speaker note telling the presenter **not** to claim an evaluation and why. **Third defect of the same family this session** (four lanes; 29s "cannot be raised"; this): the careful, qualified statement exists somewhere in the deck, and a compressed version elsewhere drops the qualifier. Swept for siblings — `evaluated|benchmark|measured|compared` — and the other five uses are all sound. Verified: 20 slides, 20 note blocks, 24,547 chars, `MAP_DETAIL` still parses at 14 keys, zero external links. |
| **The deck's AWS claims, checked against AWS rather than our own comments** | `CODE-COMPLETE` (2026-09-24) | The previous pass verified the deck against **repo code** — but the repo can be wrong too, so this pass went to AWS documentation. **One defect, and it is the same self-contradiction shape as the lane bug:** the trade-offs slide says the 29s integration timeout is *"Not raisable on this endpoint type… honest caveat: a regional REST API **can** be raised"*, while the map detail — the text spoken when somebody asks mid-talk — said flatly *"cannot be raised"*. AWS confirms the slide: the limit **is** raisable for **regional and private** REST APIs (traded against a lower account throttle quota), just not for edge-optimized. The flat version would have been caught by any engineer who knows the June-2024 change. Map detail now names the endpoint-type condition. **Three claims verified correct:** the metadata cap is *verbatim* AWS — *"up to 1KB of custom metadata and 35 metadata keys per vector"* — so [D-25](decision-log.md#d-25) as amended and [D-44](decision-log.md#d-44) rest on solid ground; reranking is genuinely absent from eu-west-1 (us-west-2, ca-central-1, eu-central-1, ap-northeast-1 only); S3 Vectors is semantic-only with no hybrid search. **Two negative results:** the deck already carries the Frankfurt-has-it fact in its appendix, and the 50k grounding cap — which public prose contradicts at 100k — has documented provenance in the [D-32](decision-log.md#d-32) amendment quoting the **Service Quotas** table (`Each of the other supported Regions: 50`, adjustable **No**). Verified by evaluating the edited `MAP_DETAIL` object literal directly — it parses, 14 keys. |
| **Deck's RAG-theory claims fact-checked against the papers, not the repo** | `CODE-COMPLETE` (2026-09-24) | The previous deck pass checked architecture claims against **code**; the brief also says fact-check against **primary sources**, and the intro and landscape sections make claims about RAG itself that code cannot settle. Fetched all five cited arXiv abstracts — **all five are correct**: `2312.10997` Gao et al. (Naive→Advanced→Modular taxonomy), `2501.09136` Singh et al. (Agentic RAG survey), `2310.11511` Asai et al. (Self-RAG), `2401.15884` Yan et al. (Corrective RAG), `2501.00309` Han et al. (GraphRAG survey), and `2212.10496` Gao et al. is indeed HyDE. The AWS hierarchical-chunking quote also verified against AWS docs. **The gap was an omission, not an error:** a deck that cites five arXiv IDs never cited the paper that *named the field*. Added Lewis et al., NeurIPS 2020 (`arXiv:2005.11401`) on the slide that defines RAG, with a note that its value is dating the idea — a five-year-old technique, not something that arrived with ChatGPT. Also added **why** AWS advises against hierarchical chunking (parent-child relationships are stored as per-vector metadata and can breach the cap) — the same 1 KB ceiling as [D-44](decision-log.md#d-44), which turns an edict into a constraint the room has already seen. Re-rendered: 20 slides, notes 23,230 → **24,100** chars, edited slide still only **46 visible words** (brief: not much text on slides), zero external refs, no console output. |
| **All six CI jobs re-verified from a pristine clone** | `CODE-COMPLETE` (2026-09-24) | Six commits had landed since the last clean-clone run, including a **cross-language** change (D-44 touched the Python builder, the JS seed generator and 11 committed sidecars), which is exactly the kind of change a developer tree can hide. Cloned the branch fresh (no `node_modules`, no `dist/`, no `site/`, no `cdk.out/`) and ran every `validate` job: **backend** `npm ci` + `npm run check` → 0 (57 files), **ingestion** → 0 (186), **eval-harness** → 0 (25), **documentation** strict MkDocs → 0, **frontend** ci→build→lint→typecheck→test → 0 (build-before-typecheck matters: `dist/` is gitignored), **backstage-plugin** isolated install + F6 portability → 0 (*"tarball is self-contained"*, 34 shipped files). The clone also confirmed the D-44 seeds were really committed (6 keys, no `repo`/`path`). **An incidental confirmation:** a pristine `cdk synth` emits exactly **three** stacks — `RagStack`, `RagIngestionStack`, `RagRetrievalStack` — not the five a developer tree shows, because the Docs/Web asset directories do not exist on a clean checkout. That independently verifies the `infra/app.ts` comment corrected earlier this session ("THREE by default … up to FIVE") and the deck's "three stacks today, two after cutover". One real defect found and fixed: `plans/sidecar-metadata-cap-plan.md` linked `[ADR-0010](../adr/)`, a directory rather than a page — MkDocs reports it as INFO so `--strict` never failed, but the link resolved to nothing. Now points at the file; zero unrecognized links remain. |
| **The deck contradicted itself on how many lanes ship** | `CODE-COMPLETE` (2026-09-24) | Fact-checked `presentation/rag-system-overview.html` against code, prompted by D-44 and the lane work. One real defect: an animation caption said the Router "decides which of the **four** lanes it takes", while slide 8 says "**Two lanes ship**" and the router detail says "Two lanes, chosen by a regex scan" — the deck asserted both, and the four-lane version is the one that is wrong. Corrected to "by regex scan alone, which of the two shipping lanes it takes", which also makes the no-model-decides point the notes rely on. **Everything else verified against code:** 512 tokens / 20% overlap (`s3-vectors-kb-construct.ts:176`), 1024 dims, 03:00 & 15:00 UTC (`SYNC_SCHEDULE_HOURS_UTC`), 4-hour machine timeout, 28-hour freshness, 25s Lambda / 29s API Gateway, daily cap 10, 1 KB / 35 keys (D-25 amended). **Negative result worth recording:** D-44 did *not* make the deck stale — it says "metadata sidecars" generically and never enumerates fields, so removing `repo`/`path` changed nothing. Re-rendered after the edit (the caption lives in a JS array, so a bad quote would have broken the deck): 20 slides, 20 note blocks, 23,230 chars of notes, **zero** external references, flow animation advances, **no console output at all** on a fresh load. |

| **One long file path could stop the service** | `CODE-COMPLETE` (2026-09-24) | The binding metadata cap is **1 KB / 35 keys** ([D-25](decision-log.md#d-25) as amended), and AWS states an over-limit sidecar makes *"the ingestion job throw an exception"*. Nothing bounds the sidecar — `build_sidecar` writes `repo`, `path`, `commit`, `url` and `title` verbatim. Measured against the real builder: **530 bytes of envelope before any content**, and `path` is charged **twice** (its own attribute, and again inside `url`). A realistic enterprise document — subgrouped repo, docs tree, descriptive title — is **969 of 1024 bytes (94%)**; one more directory level goes over. A front-matter `date` costs **67 bytes**, so the freshness feature that wants every document dated is also what spends the headroom. **The failure is not one F3 can catch:** the oversized sidecar writes to S3 *successfully*, and Bedrock rejects it later at `StartIngestionJob` — so the whole source's ingestion fails, the watermark is withheld, and after 28h answering closes. One badly-named file takes down the service. Quantified and pinned by `ingestion/tests/test_sidecar_size_budget.py`. **Decision written up: [`plans/sidecar-metadata-cap-plan.md`](plans/sidecar-metadata-cap-plan.md).** Measuring the options changed the answer: the serving path reads only `title`, `url`, `modified_at` (+ `deprecated` as the filter key), so **`repo` and `path` are 252 bytes of data already inside `url`, read by nothing** — dropping just those two takes the realistic case 94% → 69%, omits no document and breaks no citation. Recommended first step; skip-and-report (the F3 shape) second, with an ADR because it quietly shrinks an approved corpus. **BUILT 2026-09-24 ([D-44](decision-log.md#d-44)).** Measured after: envelope 597 → **491**, the realistic document 969 → **717 (95% → 70%)**, and the deeper path that exceeded the cap 1045 → **755**. `path` is now charged **once**, not twice, so deepening a path costs half what it did. `commit` and `source` kept on purpose (~154 B; `commit` is provenance the url may not carry, `source` is the future filter-by-source key). **Option B (skip-and-report) is still unbuilt and is still the only real bound** — this is headroom, not a guarantee. The fix also surfaced a cross-language gap: `scripts/gen-seed-sidecars.mjs` reimplements the sidecar in JavaScript and silently regenerated the OLD shape, because nothing compared the two; the Python test now asserts the seeded key set equals what `build_sidecar` emits. Mutation-checked both ways. |

| **A flagged answer could not be diagnosed from its own record** | `CODE-COMPLETE` (2026-09-24) | The feedback control sends `{traceId, verdict, comment}` so a bad answer can be harvested (ADR-0002) — and the operator then looks that traceId up in the audit trail, which under ADR-0009 is the **only** record in the no-SSO MVP. It carried the question, the lane, `answered`, the status and the degraded flags, and **nothing about the evidence** — so it could not tell "retrieval fetched the wrong documents" from "the model misread the right ones". `trace` is carried only on a refusal, so a successful-but-wrong answer had nothing at all. Added `citedUris` and `contextUsagePercent`, both already computed for the response. **URIs only** — a snippet would copy document text into a second store with its own retention, and `queryText` is already the more sensitive field. Both now derived **once** and used twice, so the response and the audit cannot describe the same answer differently; absent rather than `[]` on an error path, since "cited nothing" and "never got that far" are different statements. Mutation-checked four ways. **Follow-through (same day):** `RUNBOOK.md` listed the old field set beside "correlate a user report by `traceId`" — the very workflow the new fields serve — and now states what to *do* with them (wrong documents ⇒ retrieval; right documents ⇒ generation). That surfaced a separate error in the NFR gap register: item 4 claimed query text goes to a **1-year** audit log and feedback is kept **indefinitely**. Both wrong — `/rag/audit-retrieval` is `RetentionDays.ONE_MONTH` and feedback carries a 30-day `ttl`. It **overstated** the risk, which made P8b's "raw-query retention ≤30 days" look unmet when it is met; the real gap is that no requirement *states* what retention should be, so 30 days is a default rather than a decision. |

| **Half the known-gaps register was wrong, all overstating risk** | `CODE-COMPLETE` (2026-09-24) | After one bad item surfaced last tick, all six in `non-functional-requirements.md` §12 were checked against the code. **Three were wrong, every one overstating the gap.** *Item 1* said alarms fire at 80% of a **30 s** Lambda timeout — it is 25 s since [D-33](decision-log.md#d-33), threshold 20 000 ms derived from it. *Item 4* claimed a 1-year audit retention and indefinite feedback — both 30 days (corrected last tick). *Item 5* said the stack declares `OpsAlerts` with **no subscriptions**, citing lines that are the region invariant check, not the topic — synthesising with `opsAlertEmail` produces an `AWS::SNS::Subscription`, and `deployment-config.ts` makes that key **required**, so the gap is a placeholder address and an unconfirmed subscription, not a missing capability. Items 2, 3 and 6 verified accurate and left alone. **The pattern will recur:** a gaps register drifts toward overstating risk, because each item is written when the gap is real and nobody revisits it when it closes. Re-read it against the code; do not trust it. |
| **Ponytail audit of this session's own tests: 4 cut, 0 coverage lost** | `CODE-COMPLETE` (2026-09-24) | Audited the three test files added this session, since adding four guards in a row is when over-testing creeps in. **Four tests cut and two exact pins dropped, -40 lines.** The instructive one: `lane-reachability`'s "strict subset" test asserted `reachableLanes.length < lanes.length` — which **fails once all four lanes are wired**, i.e. it punished the designed end state while adding nothing tests 2 and 3 did not already cover. Also cut: a "routes real queries only into reachable lanes" backstop whose three queries are already tier-asserted in `classifier-ambiguity.test.ts`; `test_commit_and_source_are_kept_on_purpose`, which **cannot fail independently** because the key-set assertion already catches a dropped field; and `test_headroom_is_larger_but_still_finite`, whose 400-segment path is not a document. Two of five byte pins dropped as algebraically dependent (491 − 424 = the 67 already asserted) or duplicative (755, where `assertLess(CAP_BYTES)` is the actual guard). **What survived and why:** the regex that reads `classifier.ts` source — it is the only thing that can prove a *negative* (the classifier **cannot** emit `live`); a behavioural test only ever proves the lanes it happens to trigger. **Proof the cuts were safe:** all four mutations re-run after cutting and all four still go red — re-adding `repo` to the Python builder, drifting the JS generator, widening `reachableLanes`, and adding a third classifier tier. Root check exit **0** (57 files), ingestion **186 OK** (was 188). |
| **The `lane` field declared four values and could only ever carry two** | `CODE-COMPLETE` (2026-09-24) | `classifier.ts` has exactly two `tier:` returns and the Router passes the tier through unchanged on every branch — so `/query`'s `lane` can only be `exact` or `agentic`. But `contracts/query-response.contract.json` declared all four, and that over-promise had **already reached a consumer**: the frontend's `laneLabel()` is a four-arm switch rendering a user-facing badge, two arms of which are dead, and the Backstage plugin's **default test fixture used `lane: 'simple'`** — every assertion in that file ran against a response shape the backend cannot produce. The fix is not deletion: `simple`/`live` are real routing concepts and the switch must stay exhaustive over the closed union. Instead the contract now says **both** things — `lanes` (declared) and new **`reachableLanes`** (what v1 emits) — with `tests/lane-reachability.test.ts` deriving the truth from `classifier.ts`'s own source so it cannot go stale. **Mutation-checked from both sides:** widening `reachableLanes` to include `simple`, and adding a third tier to the classifier, each turn it red. Fixture corrected to `exact`; `docs/01_architecture.md`'s tier table gained an `In v1?` column and lost a stale `Retrieve (hybrid)` (hybrid is the legacy engine, deleted at cutover). **The `live` row is the subtle one:** the Jira overlay IS wired at `router.ts:150`, but it enriches the *exact* tier rather than reporting itself as one — wired ≠ reachable as a lane. No new frontend test: `contract.test.ts` already covers `laneLabel` exhaustively. Root `npm run check` exit **0** (57 files), frontend tests exit **0**, strict MkDocs clean. |
| **Five source-file header comments told the next reader something false** | `CODE-COMPLETE` (2026-09-24) | The `architecture.md` gaps register is explicitly a *historical snapshot* and correctly quarantines itself — but it recorded five stale **code** comments as drift "deliberately left alone". A header comment is the first thing a reader of that file sees, so leaving it wrong is not free. All five checked against the code and corrected: `infra/app.ts` said the S3 Vectors engine was **"not yet deployed"** with its first dev deploy the open gate (deployed and live-verified **2026-07-28**; the open gate is the cutover spot check) and claimed a bare "THREE stacks" (synth emits **five**, all `Rag*`); `query-api-construct.ts` said the ADR-0016 split was "not implemented here yet" while `retrieval-stack.ts:88` **instantiates that very construct**; `ingestion-stack.ts` named the cross-stack surface as `knowledgeBaseId`/`dataSourceId`/exact-table when `buildRetrievalStack()` passes **`knowledgeBaseId`, `exactTable`, `freshnessTable`, `freshnessSources`, `opsTopic`** and `dataSourceId` is ingestion-internal — the same file also called the Step Functions sync pending when `SyncWorkflowConstruct` is wired at line 190; `jira-live-data.ts` said the live tier was "not yet wired" when `router.ts:150` calls `liveOverlay()` on every query. **The instructive one is `retrieval-port.ts`:** its correction had been *appended* below the imports while the original header was left in place, so the file asserted **both** versions five lines apart — a fix that adds without removing leaves the contradiction behind. The register's own disclaimer was stale too, listing "a second sync schedule" and "source-age/alarm coverage" as unresolved when `SYNC_SCHEDULE_HOURS_UTC = [3, 15]` and a per-source `SourceFreshnessAlarm-${branch.name}` both exist. No behaviour changed; `npm run check` exit **0** (56 files), strict MkDocs clean. |

**Closed 2026-09-24:** ~~the freshness window has no slack~~. The sync now runs **twice a day
(03:00 and 15:00 UTC)**, so a single missed or incomplete run no longer closes answering. The
arithmetic that made it urgent: freshness is measured from the exporter's **capture** time, so a
Monday 03:00 capture closed the gate at 07:00 Tuesday and the Tuesday 03:00 run was the only
chance to refresh it - one bad night shut the service four hours later, the same working morning.
With two runs the worst case after one miss is a 24 h watermark against a 28 h ceiling. Two
*consecutive* failures still close it, which is correct. `tests/fitness/sync-cadence.fitness.test.ts`
pins the relationship between the three numbers rather than the numbers themselves, and asserts
the exporters' own schedules stay disabled so there is still one sync owner. **Three items on this list were stale and are struck (2026-09-24), checked against the code rather
than carried forward:** ~~both export DLQ alarms are unreachable~~ - the export alarm watches
`Errors`, not DLQ depth, so the synchronous Step Functions path is covered; ~~the sync alarm
watches only `ExecutionsFailed`~~ - it alarms on Failed, TimedOut **and** Aborted, plus a
watermark-heartbeat alarm whose `treatMissingData: BREACHING` catches the silent case where an
incomplete export *succeeds*; ~~source-age monitoring~~ - there is a per-source freshness alarm.

What the alarm review *did* find is a defect introduced by the twice-daily change above: the
heartbeat alarm's window was a hard-coded 26 h, derived from *"the 24-hour nightly cadence plus a
4-hour machine timeout"*. That premise went false the moment the cadence changed, and nothing said
so - 26 h of silence would have meant two missed runs, paging about two hours before the gate
closed. The window is now **derived** from the cadence (16 h of legitimate silence + 2 h margin =
**18 h**, against a 28 h gate), giving roughly ten hours of warning, and
`tests/fitness/sync-cadence.fitness.test.ts` bounds it from both sides. See [D-40](decision-log.md#d-40).

Still open: an explicit/pinned optional docs-and-web stack-set policy (an owner decision). The Budgets topic policy, guardrail
versioning and conservative daily cap default (10) are now fixed locally; their destination
behaviour still needs proof.

**Status key:**
- `TODO` - not started.
- `IN PROGRESS` - being worked now.
- `CODE-COMPLETE` - built, committed, green through `npm run check` + Python tests, but **not
  live-verified**. The dominant state on this board: roughly forty items are here. A
  `CODE-COMPLETE` task is not `DONE` - it still owes a live proof.
  > **What this does NOT mean.** This key previously read "the S3 Vectors engine is built in code
  > and has never touched a real AWS account". That was true when written and has been false since
  > **2026-07-28**, when `RagIngestionStack` + `RagRetrievalStack` were deployed and live-verified
  > in the shared dev account (284455008985, eu-west-1) - KB lifecycle proven native, sample corpus
  > indexed 10/10, `/query` returning a grounded cited answer and an honest refusal. Evidence is in
  > [`STEP0_CONSOLE_GATE.md`](STEP0_CONSOLE_GATE.md); the board's own Epic 1.2 has said `DONE` since
  > that date, and `CLAUDE.md` has said the same. The sentence contradicted the table directly below
  > it and understated where the project actually stands.
  >
  > What the `CODE-COMPLETE` items genuinely owe is narrower: they were built **after** that deploy
  > and have not been exercised against a live account since. The **production** account is the one
  > nothing has ever touched.
- `DONE` - built **and** live-verified, with evidence recorded (in `docs/STEP0_CONSOLE_GATE.md`
  for deploy proofs).
- `BLOCKED` - waiting on an external input (AWS account, a real token, an owner decision).
- `PARKED` - deliberately deferred per an ADR/owner direction; not lost, not next.

> Inspired by the sibling `project-agent` board. Adapted to rag-system's discipline: **one slice
> per session** (`CLAUDE.md` working agreement), green checkpoint = `npm run check`
> (tsc → eslint → vitest → cdk synth) **+** `cd ingestion && python3 -m unittest discover -s tests -t .`,
> deploy is **local → dev only** (`cdk synth` → `cdk diff --context env=dev` →
> `cdk deploy --context env=dev`); prod is **GitLab CI only** with a manual `cdk diff` gate.

---

## How this plan is executed (the loop protocol)

Each working session:
1. Pick the **next `TODO` task** in order, respecting dependencies. The critical path (Epics 1→4)
   is strictly sequential; nothing in it parallelizes because each slice's first dev deploy is
   what unblocks the next.
2. Mark it `IN PROGRESS` here. **Touch only what the slice owns** (working agreement).
3. Implement (or, for the deploy epics, *deploy and observe*). Every `[VERIFY]` unknown is
   resolved in the **real construct's first dev deploy**, not a throwaway spike (owner directive,
   ADR-0017 / docs/10). Record each live shape in `docs/STEP0_CONSOLE_GATE.md` as it is proven.
4. Run the green checkpoint. Never leave red. Never deploy without showing `cdk diff`.
5. Update this file: status + a one-line dated result. Add any hard-to-reverse + surprising
   decision to `docs/decision-log.md` (and an ADR if it clears that bar).

**Sequencing rationale (ADR-0017, docs/10):** functional-first. A colleague getting a cited
answer from a real doc beats every non-functional concern. Slices 1→4 make the system work and
retire the legacy engine; hardening (mostly already built) and the feature backlog come after the
cutover. Evaluation, reranking, and orchestration polish are explicitly last.

**Guardrails (hard invariants, `CLAUDE.md`):** eu-west-1 only · no AWS SDK in `src/core`/`src/modules`
· `RetrievalPort` stays a real seam (two production adapters) · `Result` unions, no cross-boundary
throws · `maxAgentIteration` always bounded · cost control org-wide only · corpus employee-readable
only · `*.fitness.test.ts` off-limits.

---

## Epic overview

| Epic | Theme | Deploy? | Status |
|---|---|---|---|
| **1** | IngestionStack - documents become a searchable S3 Vectors index (Slice 1) | ✅ deployed dev 2026-07-28 | `IN PROGRESS` (KB+ingest+retrieve LIVE; 1.3 sidecar + 1.5 IAM open) |
| **2** | RetrievalStack + adapter - questions become cited answers (Slice 2) | ✅ deployed dev 2026-07-28 | `IN PROGRESS` (grounded+refusal LIVE on Sonnet 4.5; Haiku access pending) |
| **3** | Real documents, real access (Slice 3) | dev deploy | `BLOCKED` (real CIDRs/token) |
| **4** | Cutover - one engine, reversibly (Slice 4) | flip endpoint, delete `RagStack` | `BLOCKED` (on 1–3 + owner go/no-go) |
| **H** | Hardening + quality (docs/10 list) | with the slices | `DONE` items 1–7 · item 8 `BLOCKED` |
| **E** | Evaluation harness + LLM judge | CI gate | `PARKED` (gates org-wide rollout only) |
| **S** | Stretch / feature backlog (from `project-agent`) | post-cutover | `PARKED` (see `docs/plans/`) |

**The one gating action:** Epic 1's first dev deploy. It resolves the code `[VERIFY]` markers and
unblocks everything downstream. Nothing has touched a real AWS account since the legacy `RagStack`
proof (2026-06-23).

---

## Epic 1 - IngestionStack: documents become a searchable index (Slice 1)

**Goal:** deploy `IngestionStack` to dev, index the sample corpus into the S3 Vectors KB, and get
a console `Retrieve` returning cited chunks. The first deploy *is* the verification.
Code: `infra/ingestion-stack.ts`, `infra/constructs/s3-vectors-kb-construct.ts`, the exporters.

### 1.0 - Stack namespacing for the shared account · `DONE` (2026-07-28)
- Renamed the target stacks `RagIngestionStack` / `RagRetrievalStack` (D-21) so they don't collide
  with project-agent's live `IngestionStack` in shared account 284455008985. `cdk list` + synth green;
  `RagIngestionStack` confirmed non-existent in CloudFormation (fresh create).

### 1.1 - Pre-deploy account readiness · `BLOCKED` (owner console action)
- **Task:** account 284455008985 / eu-west-1 confirmed reachable (SSO OK via the shared profile).
  **Still needs the owner to enable Bedrock model access** for **Titan Text Embeddings V2** (KB
  creation embeds with it) and a **Haiku-class model via its `eu.` inference profile** (slice-2
  generation) - Console → Bedrock → Model access, eu-west-1. Confirm S3 Vectors is enabled.
- **Acceptance:** model access granted (without Titan V2, `RagIngestionStack` KB creation fails).

### 1.2 - Deploy RagIngestionStack to dev + record live shapes · `DONE` (2026-07-28)
- Deployed to acct 284455008985. **S3 Vectors KB lifecycle live-proven** (VectorBucket + Index + KB
  ACTIVE + 2 data sources AVAILABLE, native - no custom-resource Lambda). Clean `cdk destroy` proven
  (vector bucket deletes only when index empty). Evidence in `STEP0_CONSOLE_GATE.md`. Resolves the
  `[VERIFY]`s in `s3-vectors-kb-construct.ts` (items 1/7/10). Live finding + fix: **2048-byte
  filterable-metadata cap** → mark `AMAZON_BEDROCK_TEXT`/`_METADATA` non-filterable (D-22).

### 1.3 - Sidecar / freshness metadata contract · `DONE` (2026-07-28)
- **Root cause:** the dev seed (`sample-corpus/` via BucketDeployment) shipped raw `.md` with NO
  `.metadata.json` sidecars, so `numberOfMetadataDocumentsScanned: 0`. The real GitLab exporter
  writes sidecars; the seed didn't. **Fix:** `scripts/gen-seed-sidecars.mjs` generates faithful
  sidecars (byte-matching `common/metadata.py`) for the sample corpus.
- **Live-proven after re-ingest:** `metadataDocumentsScanned: 11`; vectors carry
  `title`/`modified_at`(NUMBER)/`deprecated`(BOOLEAN)/`url` - resolves the `metadata.py:18`
  `[VERIFY]` (S3 Vectors DOES index NUMBER/BOOLEAN). `/query` citations now carry title + modifiedAt.
  Deprecation suppression proven: a `status: deprecated` legacy doc is filtered out of retrieval
  (answer cites only the current doc). Resolves the `s3-vectors-retrieval.ts` + `compose.ts` `[VERIFY]`.

### 1.4 - Index the sample corpus + Retrieve · `DONE` (2026-07-28)
- `StartIngestionJob` indexed the seed corpus **10/10, 0 failed**; live `Retrieve` for "incident
  response process" returned the correct doc top (score 0.732) with cited S3 URIs.

### 1.5 - Tighten KB service-role IAM · `DONE` (2026-07-28)
- KB role narrowed from `s3vectors:*` to the explicit 7-action CRUD+query set (Get/Put/Delete/List/Query
  Vectors + GetIndex + GetVectorBucket), still resource-scoped to our bucket+index. **Verified live:**
  re-ingest COMPLETE 0-failed (Put/Get/Delete/List) + smoke OK (Query). Corpus read already scoped to
  the indexed prefixes only.
- **Remaining documented-as-necessary wildcards** (NOT tightenable): the query Lambda's
  `foundation-model/*` (the `eu.` profile routes across EU regions) and the legacy managed path's
  `AgenticRetrieveStream` on `*` (the action has no resource-level support). Left as-is with comments.

*Epic done when:* dev deploy indexes the corpus into the S3 Vectors KB, console `Retrieve` returns
cited chunks, evidence recorded, fitness tests green (region pin, two-stack ownership, prod RETAIN).

---

## Epic 2 - RetrievalStack + adapter: questions become cited answers (Slice 2)

**Goal:** deploy `RetrievalStack`, prove the six live checks. Imports IngestionStack exports only.
Code: `infra/retrieval-stack.ts`, `src/adapters/bedrock/s3-vectors-retrieval.ts`.

### 2.1 - Read the `eu.` inference-profile ARN live · `DONE` (2026-07-28)
- Read live: `eu.anthropic.claude-haiku-4-5-...` and `eu.anthropic.claude-sonnet-4-5-...`. **Haiku 4.5
  model access is NOT enabled** (marketplace-subscription error on direct invoke); **Sonnet 4.5 IS
  enabled**, so `MODEL_ARN` currently = the Sonnet profile. `[OWNER]` enable Haiku 4.5 → swap `MODEL_ARN`.

### 2.2 - Deploy RagRetrievalStack + live checks · `IN PROGRESS` (2026-07-28)
- **DONE:** deployed (39 resources); **grounded cited answer** live (`refused:false`, 1 citation),
  **honest refusal** live (`refused:true`), **IP allowlist** proven (caller `/32` passed), response
  v2 shape present. Audit rows written (`/rag/audit-retrieval`).
- Fixes from this deploy: `bedrock:GetInferenceProfile` IAM (D-23); default generation prompt to
  Bedrock's own so citations populate (D-23 - custom template returned 0 `retrievedReferences` → refusal).
- **Kill-switch 429 PROVEN live (2026-07-28):** engaged the DynamoDB kill-switch item → `/query`
  returned HTTP 429 `cost/kill-switch`; disengaged → HTTP 200 cited answer. This exercises the same
  cost-block 429 path the daily over-cap uses. 403 off-allowlist is pinned by fitness tests
  (single allowlisted test IP makes a live 403 awkward); over-cap needs ~2000 queries (impractical).

*Epic done when:* generation runs on the owner-approved model (Haiku 4.5 access) - the only remaining item.

---

## Epic 3 - Real documents, real access (Slice 3)

**Goal:** first real sync into both engines from a normal office machine.

### 3.1 - Real CIDRs + real GitLab source · `BLOCKED`
- **Task:** real office/VPN CIDRs (`allowedCidrs`); 1–2 employee-readable GitLab repos with the
  source owner's OK (ADR-0010) via `gitlabProjects` (`.md`-only, owner constraint); real PAT into
  the secret. Resolves `[VERIFY]` placeholders in `app.ts` + `query-api-construct.ts`.
- **Acceptance:** first real sync indexes real docs into **both** engines.

### 3.2 - Spot-check real answers · `TODO`
- **Task:** ask a real question about a real internal doc from an office machine, on both engines.
- **Acceptance:** a working cited answer returns.

*Epic done when:* a real question about a real doc returns a working cited answer from a normal
office machine.

---

## Epic 4 - Cutover: one engine, reversibly (Slice 4)

**Goal:** retire the legacy Managed KB engine (ADR-0017).

### 4.1 - Freeze corpus + snapshot manifest · `TODO`
- **Task:** record object SHAs, commit IDs, ingestion-job IDs - prove both engines indexed
  identical content.
- **Acceptance:** snapshot manifest recorded.

### 4.2 - ~30-question cutover spot check · `BLOCKED`
- **Task:** run ~30 real questions through **both** `/query`s (legacy Managed KB vs S3 Vectors);
  owner judges answers/citations/refusals; **written go/no-go**.
- **Acceptance:** owner decision recorded. (No-go likely reopens ADR-0017 risk 3, multi-hop.)

### 4.3 - Flip + soak + delete · `TODO`
- **Task:** on go, flip the client endpoint (one-step reversible - rollback = flip back); `RagStack`
  runs dark ~2 weeks; then deletion dry-run on dev copies, then destroy `RagStack` + delete
  `ManagedKbConstruct`, the custom-resource Lambda, the old adapter paths; update ADR-0017 + docs.
- **Acceptance:** users on the S3 Vectors engine; the old engine is gone.

*Epic done when:* users are on the S3 Vectors engine and the old engine is gone.
**The system is functionally complete here.**

---

## Epic H - Hardening + quality (docs/10 list)

Built and committed on `feat/pre-gate-implementation`, each Codex-reviewed, each green in code.
`CODE-COMPLETE` until the slice-1 deploy exercises them end to end.

| # | Item | Status |
|---|---|---|
| 1 | Standard Step Functions sync workflow (`aa13a32`) | `CODE-COMPLETE` |
| 2 | Ops alarms + explicit log retention (`ca40b1c`) | `CODE-COMPLETE` |
| 3 | Response v2 (`lane`/`latencyMs`/`traceId`, `degraded`/`contextUsagePercent`) (`02132df`) | `CODE-COMPLETE` |
| 4 | Query console UI - framework-free static (`02132df`); shadcn/React deferred → Epic S | `CODE-COMPLETE` |
| 5 | Freshness (`modified_at` + `deprecated` suppression) (`881fb7a`) | `CODE-COMPLETE` |
| 6 | Chunk metadata in the model's context (`8d8fc48`) | `CODE-COMPLETE` |
| 7 | Jira live tier wiring - fail-soft, `liveDegraded` audited (`bad865f`) | `CODE-COMPLETE` (OFF until Jira env set) |
| 8 | First-bill cost reconciliation (ADR-0006) | `BLOCKED` (needs a real deploy + bill) |

---

## Epic E - Evaluation harness + LLM judge  ·  `PARKED` (baseline measured 2026-07-28)

Scaffold + live runner exist (`eval/`). Un-parks to gate **org-wide** rollout (not the pilot/cutover),
per ADR-0002. **Live baseline (9-case starter golden set, `npm run eval:live`): now 9/9 = 100%
deterministically across runs** (was ~78-100% swinging) after **R1** shipped the answerability judge
(`docs/14` R1, D-24) - the refusal category is now reliably 2/2.

- **Refusal reliability gap: FIXED (2026-07-28, R1).** The measured soft-refusal miss (grounded
  "I couldn't find it" shipping as `refused:false`) is closed by the answerability judge; a top-1
  score gate was proven insufficient (score overlap). ADR-0008 amended.
- **The harness measured the wrong system: FIXED (2026-09-24, [D-43](decision-log.md#d-43)).**
  `run_eval.py` sent no `retrievalConfiguration` - correct against the legacy `MANAGED` KB, wrong
  once the S3 Vectors engine landed, where the serving adapter sends top-k 12 **and** a
  `deprecated != true` filter. Unfiltered retrieval can return a **deprecated** document and the
  harness scored finding it as a PASS: the one document class the serving path exists to withhold.
  Parameters now come from `contracts/retrieval-parameters.contract.json` with a test each side of
  the language boundary, and `--backend` is required with no default. Mutation-checked against four
  drifts. **Consequence for the numbers above:** the 9/9 live baseline came from `npm run eval:live`
  (`run_live_eval.mjs`, through `/query`), which never had this defect, so it stands. Any figure
  taken from `run_eval.py` before this date measured unfiltered, default-breadth retrieval.
- **E1** - owner-curated golden set (expand the 9-case starter to ~100-150 real cases). `TODO`
  **Read this before trusting a per-category number (2026-09-24).** Classifying every case through
  the real `classifier.ts` shows the labels do not hold: of three `exact-identifier` cases, **one**
  reaches the exact lane with a hit. `e2` (error code `AUTH-4031`) classifies as a jira-key, finds
  no such identifier, and is answered by the semantic fallback; `e3` (`new_checkout_v2`) is not
  detected at all, because the classifier's feature-flag pattern requires a trailing `_flag` the
  corpus does not use. `e1` additionally yields a spurious `service-repo` from its own route text.
  None of this is a bug — `classifier.ts` states that precise error-code detection is deliberately
  out of v1 — but the `exact-identifier` accuracy is not a measure of the exact lane, and the 9/9
  baseline above should be read as an overall rate only. Behaviour now pinned by
  `src/modules/router/classifier-ambiguity.test.ts`; labels deliberately **not** changed, since
  re-categorising would move a recorded baseline and curation is this task.
- **E2** - calibrated numeric per-category bars + **grounding/judge threshold calibration**. `TODO`
- **E3** - broader answer-quality judge (faithfulness/relevancy) - prefer **Bedrock RAG Evaluation**
  (GA, managed; `docs/16`). The narrow answerability judge (R1) already ships. `TODO`
- **E4** - wire as the launch-gate CI check (harvested regression gate). `TODO`

---

## Epic S - Stretch / feature backlog (inspired by `project-agent`)  ·  `PARKED`

Capabilities the sibling `project-agent` has that rag-system lacks. **Not next** - the cutover
comes first (ADR-0017). Each item that gets picked up gets a `docs/plans/<name>-plan.md`
("proposal, not yet built") and, if it crosses an invariant, a new ADR **before** any code.

| ID | Capability | Notes / blocker | Plan doc |
|---|---|---|---|
| **S1** | Multi-turn conversational follow-ups | Biggest UX gap; needs a conversation store + turn routing. `RETRIEVAL_BACKEND` seam already isolates retrieval. | `docs/plans/multi-turn-chat-plan.md` |
| **S2** | SSO / per-user auth + per-project authorization | ADR-0009 currently says IP-allowlist only for MVP - **needs a new ADR to change**. project-agent uses Cognito + WAF. | *(stub TBD)* |
| **S3** | React/shadcn web UI (replaces the static console) | AI Elements on a Vite SPA + S3/CloudFront; feeds JSON `/query` (no streaming). Small new ADR (bundler + CloudFront). | `docs/plans/shadcn-query-console-plan.md` |
| **S4** | More connectors (SharePoint, Lucid, …) | Each is a `SourceConnector`-shaped ingestion adapter; ADR-0010 employee-readable gate applies. | *(stub TBD)* |
| **S5** | Image/diagram OCR inside Jira/Confluence content | Confluence BDA extraction already built (slice 2c); extend the pattern to Jira live content. | *(stub TBD)* |
| **S6** | Delivery-grade Jira answers (epic rollups, landing-zone forecast) | Live tier already fetches Jira status; this computes rollups over epics. | *(stub TBD)* |
| **S7** | Reranking | No reranker in eu-west-1 (ADR-0017 risk 2). Substitute = wide-retrieve + prompt reordering (roadmap R3). | `docs/14_rag_quality_roadmap.md` |
| **S8** | Multi-hop replacement | **Correction:** native query decomposition IS available on the managed KB (roadmap R2) - try it before a Strands loop. | `docs/14_rag_quality_roadmap.md` |

**Retrieval/answer-quality roadmap → `docs/14_rag_quality_roadmap.md`.** Research-backed, highest-ROI
first. The top 3 are small-effort + S3-Vectors-compatible and close real gaps: **R1** deterministic
pre-generation score gate + canonical refusal sentinel (fixes the measured non-deterministic refusal;
needs an ADR-0008 amendment), **R2** native query reformulation/decomposition, **R3** wide-retrieve +
prompt-side reordering. Then ~~**R4** hierarchical chunking~~ (**struck 2026-09-24** - not recommended on an S3 vector bucket; D-25 amendment) and **R5** RAGAS
eval (calibrates R1, feeds Epic E). Hybrid search is the only high-value lever locked behind S3 Vectors.

---

## Decisions this board enacts

- **No monorepo migration.** project-agent is a pnpm workspace (`packages/*`); rag-system stays a
  single-package repo. Splitting buys nothing pre-deploy and violates "one slice, don't churn."
  Recorded as a decision in `docs/decision-log.md`.
- **Board + decision-log adopted; ADRs unchanged.** The 18 ADRs remain authoritative for
  hard-to-reverse choices; `docs/decision-log.md` is the lightweight numbered log for sub-ADR
  decisions and the CLAUDE.md amendments.
