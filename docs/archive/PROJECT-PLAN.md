> **Archived 2026-11-18.** Historical record; it describes the system as it was on 2026-09-24. Current facts: AGENTS.md, docs/decision-log.md, docs/system/.

# Project Plan - RAG System (S3 Vectors engine, deploy → cutover → beyond)

The execution board for the RAG system. This file is the **single source of truth for
progress** - the one place to answer "where are we?" at a glance. Prose rationale lives in
`docs/10_next_phase_vertical_slices.md` (the active plan) and the ADRs; this file tracks
*state*. Keep it in sync with reality on every slice.

**Planning note (updated 2026-09-24):** the [principal-engineer improvement plan](plans/final-improvements-plan.md) records an optional all-employee experimental trial: GitLab/Confluence text, Backstage, GitLab CI, one engineer/no deadline, counted retries and no SLA. Hiba Eldursi owns manual recovery/alerts; >28-hour freshness or urgent withdrawal pauses every query path. Audit logs, operational logs and feedback retention are all one month. ADR-0002 explicitly permits the trial before calibrated evaluation; ADR-0007 records counted retries. The owner decision interview is closed. Most plan slices are now code-complete and locally tested, but destination-account acceptance remains outstanding; no deployment is authorised by this board. Start with `docs/NEXT_AGENT_HANDOFF.md` and then use this board for detailed state.

## Where we are (2026-09-24)

This board promises an at-a-glance answer and did not give one. It does now.

**The code is done; the proof is not.** 151 items are `CODE-COMPLETE` — built, committed, green
locally, never exercised against a live account. Nothing on this board is waiting on more code.

| | |
|---|---|
| Branch | `fix/final-review-findings`, not merged. **How far ahead of `origin/main` it is is deliberately NOT written here** - run `git rev-list --count origin/main..HEAD`. A figure in this cell rots on the very next commit, and the one that used to sit here read 217 while the true count was 282. Whether a PR is open is likewise not recorded: `gh` is not installed on this machine, so nothing here can verify it - check the forge. |
| Local green | **All SIX CI jobs re-run by hand 2026-09-28, every one exit 0:** backend `npm run check` **63 files / 517 passed / 1 todo** (re-verified exit 0 on 2026-09-29) · ingestion **189** · eval-harness **25** · strict MkDocs (fresh venv) · frontend `ci`+`build`+`lint`+`typecheck`+`test` (**4+2 files, 57+21 tests**) · Backstage plugin `backstage:install`+`backstage:check` (34 shipped files, tarball self-contained). Six, not the five this row used to list — the omitted one was the Backstage plugin, which `.gitlab-ci.yml` splits out *precisely because* launch UI code can fail while everything else stays green. Neither the frontend nor the plugin is covered by `npm run check`; each has its own lockfile and is run from `frontend/`. Read the test COUNT, not just the exit code: a truncated `node_modules` made `npm run check` exit 1 with *no tests run* (`npm ci` fixes it), and two concurrent `npm ci` runs in the same workspace corrupt it into a build failure that looks like a code defect. |
| Deployed | **Dev only** (shared acct, 2026-07-28, [`STEP0_CONSOLE_GATE.md`](STEP0_CONSOLE_GATE.md)). Production: nothing, ever |
| Board | 151 `CODE-COMPLETE` · 10 `IN PROGRESS` · 9 `DONE` · 8 `TODO` · 6 `BLOCKED` · 4 `PARKED` (188 tasks, re-derived 2026-09-28) |

<small>The Board row counts every status token that labels a task — a table row, a section
heading, or a list bullet — excluding the status-key legend, prose mentions, and this row itself.
**The rule used to say "column 2 of a table row", which undercounts its own board by 15:** the epics
table and the docs/10 hardening table both put the status in a later column. Where a row carries
several tokens, the first is the task's own state. **It is hand-maintained and drifts within a day:**
it read `41 · 7 · 7 · 7 · 3 · 2` (67) against an actual 137, was corrected, and was stale again
fourteen tasks later — by the same hand that corrected it. Do not nudge it; re-derive it:

```bash
python3 - <<'EOF'
import pathlib, re, collections
S = r'`(CODE-COMPLETE|IN PROGRESS|DONE|TODO|BLOCKED|PARKED)`'
c, n = collections.Counter(), 0
for l in pathlib.Path('docs/PROJECT-PLAN.md').read_text().split('\n'):
    s = l.strip()
    if not re.search(S, s) or s.startswith('| Board ') or re.match(rf"^-\s*{S}\s*[-–—]\s", s): continue
    if s.startswith('<small>') or 'Recount on that' in s or s.startswith('**The code is done'): continue
    if not (s.startswith('|') or s.startswith('#') or s.startswith('- ') or re.match(r'^\d+\. ', s)): continue
    c[re.findall(S, s)[0]] += 1; n += 1
print(' · '.join(f"{c[k]} `{k}`" for k in
    ['CODE-COMPLETE','IN PROGRESS','DONE','TODO','BLOCKED','PARKED']) + f" ({n} tasks)")
EOF
```
</small>

### Blocked on the owner — five things, none automatable

1. **Bedrock model access** in eu-west-1: Claude Sonnet 4.5 + Titan Text Embeddings V2. A console
   toggle. **It gates the entire chain below** — do this one first (Epic 1.1).
   <br>**Checked against AWS on 2026-09-27, and the plan holds with three things worth knowing.**
   **(a)** The intended profile exists and eu-west-1 is a supported source Region:
   `eu.anthropic.claude-haiku-4-5-20251001-v1:0`, routing to Frankfurt, Stockholm, Milan, Spain,
   Ireland and Paris — which is exactly the EU-wide routing ADR-0015 accepted. Titan Text Embeddings
   V2 is supported **In-Region** in eu-west-1, so the embedding half needs no profile.
   **(b)** That profile is **required, not preferred**: AWS states the bare model ID is not supported
   for on-demand throughput on `bedrock-runtime`, so a plain `anthropic.claude-haiku-4-5` will fail.
   **(c)** If single-Region residency is ever required — ADR-0015 lists it as a Phase 0 question —
   AWS now documents a route that did not exist when that was written: the `bedrock-mantle` endpoint
   supports **In-Region** inference in eu-west-1 with the bare model ID. Noted for whoever answers
   that question; it changes nothing today.
   <br>**Timing worth a glance:** Haiku 4.5 is `Active` with EOL *no sooner than* 16 Oct 2026 and a
   legacy period of at least six months — a floor, not a scheduled removal, but the switch from
   Sonnet 4.5 is worth doing while that floor is comfortably ahead. Claude Sonnet 5 is now listed
   In-Region in eu-west-1 if a newer model is preferred.
2. **Real CIDRs + approved scopes for BOTH text sources**, each with its source owner's OK
   (ADR-0010) and real credentials (Epic 3.1). **GitLab alone will not pass the gate**, which this
   list previously implied: `assertDeployableProductionConfig` refuses until *both* `gitlabProjects`
   + `gitlabBaseUrl` **and** `confluenceSpaces` + `confluenceBaseUrl` are configured. The stacks
   themselves are happy with one source (`workflowActive` is an OR), so the gate is deliberately
   stricter than the infrastructure — whether to relax it to one source is an **owner call**, not a
   loop decision, since it is a safety gate. To see what is still missing, run **`npm run
   deploy:review`** (not `deploy:validate`) `-- --config deployment/production.json`: it is offline
   and names **every** unconfigured field in one pass (six today) instead of one per CI run.
   `deploy:validate` checks the file's SHAPE and **exits 0 on the checked-in template** while
   naming none of them - run it and the answer looks like "ready", which is the opposite of true.
   Verified by running both, 2026-09-27.
3. **No dev deploy can answer a question.** Seeding requires no projects; serving requires at least
   one; they are mutually exclusive, and every route out touches the 28-hour fail-closed rule or the
   seed gating. See the row in the hardening table — this is a decision, not a bug to fix.
   <br>**Traced to its root 2026-09-28, because there is an escape hatch that looks like a way out
   and is not.** `seedSampleCorpus` is `??`-defaulted (`app.ts`), so it can be forced ON *while*
   projects are configured — corpus and sources together, which appears to defeat the exclusion. It
   does not: nothing writes a freshness **watermark** except a completed sync. The gate reads
   `source#<name>` and treats a missing record exactly like a stale one (NaN timestamps, no jobId →
   `blocked / stale-or-unknown`, `dynamo-freshness-gate.ts`), so that combination still answers 503.
   The real constraint is therefore narrower than "seed vs serve": **a dev deploy cannot answer
   until something writes a verified watermark, and only a real sync does** — which is why this
   waits on blocker 2's credentials rather than on a config choice.
4. **The `RagDocsStack`/`RagWebStack` stack-set policy** — still an explicit/pinned choice nobody
   has made. **Checked 2026-09-28: it has no operational consequence today, so decide it at
   leisure.** The two stacks are appended only when their pre-built asset directories exist
   (`app.ts`), which sounds alarming - what `cdk synth` lists depends on whether you last ran
   `mkdocs build`. But nothing deploys by wildcard: `deploy-dev.sh` hardcodes
   `STACKS="RagIngestionStack RagRetrievalStack"`, `PRODUCTION_STACKS` is the same pair,
   `deploy-web.sh` names `RagWebStack`, and a bare `cdk deploy` is refused by CDK itself once an
   app has several stacks (DEPLOY.md). So the asset-dependence changes what you SEE from `synth`
   and `list`, never what gets deployed.
5. **Set a git identity:** `git config --global user.email` (and `user.name`). **This stopped being
   cosmetic on 2026-09-27: git refused a commit outright** (`unable to auto-detect email address
   (got 'hibaeldursi@Mac.(none)')`) because the hostname resolved with no domain. Work could not be
   committed at all until an identity existed. Unblocked with a **repo-local** identity matching the
   branch majority (`Hiba Eldursi <hibaeldursi@hibas-mbp.lan>`, 122 of 233 commits) - deliberately
   local, not `--global`, and deliberately not a new address: `origin` is GitHub, so a commit email
   is permanent public record and picking one is the owner's call, not the loop's. Override it with
   `git config user.email <real address>` in this repo, or set a global one. It is **not** a blocker
   on deploying, but this branch's authorship is already split
   because nothing pins it. Git falls back to auto-detecting from the hostname, and across these
   commits that produced **two different addresses** - `hibaeldursi@hibas-mbp.lan` and
   `hibaeldursi@Hibas-MacBook-Pro.local` - because the machine's hostname changed mid-branch. (Counts
   are deliberately not written here: they move with every commit. `git shortlog -sne origin/main..HEAD`
   prints the current split.)
   So: `blame` and `shortlog` split one person in two, and any tooling that maps commits to a person
   sees half of them. Recorded here because it had lived only in session chat, which does not
   survive.

### Housekeeping — not blocking anything

- ~~**~1.2 GB of leftover agent worktrees** under `.claude/worktrees/`~~ — **DONE (2026-09-28).**
  Removed all four; the directory is now 0 B. Checked before deleting, not after: each HEAD was an
  ancestor of this branch (no commit lived only there) and each had zero uncommitted files. The
  four `worktree-agent-*` **branches are retained**, so any of them can be recreated with
  `git worktree add`. Worth reclaiming rather than ignoring because the folder was syncing to
  iCloud.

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
| **P0 — contract and evidence baseline** | `DONE` (2026-09-22) | Re-ran the packaged offline reproductions at `73a4189`: E1 admitted three same-key generations at cap 1; E2 retained an old extracted attachment after terminal no-text and source deletion; E3 accepted |
| **P0b — enforced validation** | `IN PROGRESS` (2026-09-28) | The validation-only `.gitlab-ci.yml` **defines** six jobs — backend (`npm run check`), ingestion, eval-harness, strict MkDocs, clean-installed frontend, and the isolated Backstage-plugin gate. **It has never executed**, and cannot yet: its destination is the non-routable placeholder the file names in its own header, and the remote actually in use (`origin` = GitHub) does not read `.gitlab-ci.yml` — there is no `.github/` directory. So every green result on this branch was produced by running the five surfaces **by hand**; nothing blocks a red commit from being pushed. Re-checked 2026-09-28. Which forge enforces the gate is an **owner decision**, so no second pipeline was written: a GitHub Actions copy would duplicate all six jobs and have to be kept in sync with them. |
| **P1 — browser request controls** | `CODE-COMPLETE` (2026-09-23) | Replaced wildcard browser CORS with an explicit `allowedOrigins` context input; default is no cross-origin browser caller. |
| **P2 — paid attempt semantics** | `CODE-COMPLETE` (2026-09-23) | Removed cost-guard replay/deduplication: each fresh guarded retrieval/generation execution now atomically checks the kill switch and increments the daily counter, while request keys remain audit correlation only. |
| **P3-text — manifest and text-only integrity** | `IN PROGRESS` (2026-09-23) | GitLab rejects any present corrupt/incompatible manifest before source listing or external mutation, preserving evidence, exact rows and KB state. |
| **P4 — Exact Match contract** | `IN PROGRESS` (2026-09-23) | The GitLab writer now stores a bounded cleaned-Markdown excerpt rather than a title, with a shared Python-writer/TypeScript-reader Dynamo fixture and `exactEvidenceVersion: 1`. |
| **P5 — reproducible deployment** | `CODE-COMPLETE` (2026-09-23) | Added a checked-in non-secret production configuration contract with a deliberately non-routable GitLab placeholder. |
| **P6a — sync completion and overlap** | `IN PROGRESS` (2026-09-23) | Query admission now reads the pause/watermark control batch strongly consistently, and the pause command aliases DynamoDB’s reserved `operator` attribute (F1/F2 fixed locally with command-contract regressions). |
| **P6b — operational readiness** | `CODE-COMPLETE` (2026-09-23) | Target audit and operational logs are configured for 30 days; feedback now receives a DynamoDB `ttl` at 30 days and `FeedbackTable` enables that TTL. |
| **P7 — destination integration and pilot** | `IN PROGRESS` (2026-09-23) | The Backstage plugin ships a fail-closed host configuration template (`credentials: require`, POST-only proxy, non-routable API target) and a repeatable isolated install/typecheck/build/package gate. |
| **P8b — evaluated general-use gate** | `IN PROGRESS` (2026-09-23) | Added a fail-closed P8b promotion-record validator. |
| **R8 — change-only nightly sync** | `CODE-COMPLETE` (2026-11-18) | [D-77](../decision-log.md#d-77), ticket 18: GitLab reads the default branch and HEAD SHA (2 calls when unchanged) and fetches only the paths `repository/compare?straight=true` reports, walking the tree when it must; Confluence lists pages without bodies (REST v2) and fetches only changed versions, parents or titles. Live API facts still `[VERIFY]` at the first run. |
| **M1 — configurable models, EU-only** | `CODE-COMPLETE` (2026-11-18) | [D-45](../decision-log.md#d-45): `answerabilityModelArn` (optional judge model), `MODEL_PROFILE_ID` in `deploy-dev.sh`, and non-EU inference profiles refused in dev synth and the production config. `npm run check` 65 files / 546 passed / 1 todo. Not deployed. |
| **R5 — freshness: answer and warn (ticket 09)** | `CODE-COMPLETE` (2026-11-18) | [D-75](../decision-log.md#d-75): only the operator pause blocks (503); every answer and Refusal carries `index: { updatedAt, stale, partial }`; context `indexWarnAfterHours` (default 48); the 28-hour refusal is deleted. UI rendering is ticket 10. Not deployed. |

### Post-review hardening (2026-09-23, beyond F1-F7)

Three later reviews - an adversarial pass over the F1-F7 repairs, an AWS/clean-architecture review,
and a comparison against AWS's published RAG reference architectures - found defects the original
seven did not cover. These are committed on `fix/final-review-findings` and, like everything else
on this board, are **proven locally only**.

> **This table is the evidence log, not the to-do list.** It is ~75% of this file (128 KB of 170 KB)
> and every row in it is finished work. To see what is still OUTSTANDING, read only the two short
> sections near the top — *Blocked on the owner* and *Blocked on an AWS account* — plus the Epics
> table further down. New rows here should be **one line**, per CLAUDE.md's working agreement; the
> ones below average 1.1 KB, which is how the file reached this length. Moving this table to its own
> `review-log.md` **is done for every entry of this review** (134 rows, detail preserved verbatim in
> [`review-log.md`](review-log.md)). Each row here keeps its title, status and first sentence. Checked
> before extending it: 142 of the 143 commits that wrote these rows carry the same co-author trailer,
> so they are one review's evidence, not a predecessor's record.

| Fix | Status | Recorded evidence |
|---|---|---|
| **Defects in the F4/F5 repairs themselves** | `CODE-COMPLETE` (2026-09-23) | An incomplete migration run closed the migration window, stranding legacy exact rows permanently; `serialize_manifest` then discarded the fix by hardcoding the version constant. |
| **Guardrail input limits** | `CODE-COMPLETE` (2026-09-23) | The edge accepts 4 000-character questions; Bedrock's contextual-grounding check documents a 1 000-character query maximum, and nothing shortened it. |
| **Serving fail-open defaults** | `CODE-COMPLETE` (2026-09-23) | The retrieval engine defaulted to the weaker adapter, silently dropping the deprecated-document filter (an ADR-0010 control) and the answerability judge; it is now required with no default. |
| **Cross-source lease privilege** | `CODE-COMPLETE` (2026-09-23) | Both exporters carried an identical `lock#*` condition, so either could take, forge or delete the other source's lease - defeating across sources the exclusion D-28 provides within one. |
| **Verification layer repaired** | `CODE-COMPLETE` (2026-09-23) | The required `frontend` CI job could never have passed on a clean runner - it typechecked before building, and the workspace packages resolve through a gitignored `dist/`. |
| **Frontend response trust and backend discovery** | `CODE-COMPLETE` (2026-09-23) | A partial `/query` body produced an answer whose `citations` was `undefined`, which both render surfaces dereference with no error boundary - a white screen. |
| **Watermark signal and query deadline** | `CODE-COMPLETE` (2026-09-23) | The freshness heartbeat now follows the durable `MarkFresh` control-table write, so a failed watermark cannot mask stale evidence. |
| **eu-west-1 grounding cap and the hexagon's direction** | `CODE-COMPLETE` (2026-09-24) | `GROUNDING_SOURCE_MAX_CHARS` was 100 000, taken from the user-guide prose page. |
| **Deploy-time env contract** | `CODE-COMPLETE` (2026-09-24) | Infra writes ~15 environment variables onto the query Lambda and `compose.ts` reads them, with no compiler link in either direction. |
| **Caller-facing error strings** | `CODE-COMPLETE` (2026-09-24) | `/query` returned `error.reason` / `error.message` verbatim, so an operator's free-text pause reason and raw AWS `AccessDeniedException` text (account id, role ARN, KB id) reached every caller. |
| **Retrieval engines disagreed on the port contract** | `CODE-COMPLETE` (2026-09-24) | An answer with zero supporting passages was a 502 on the legacy engine and a graceful refusal on the S3 Vectors target - each pinned by its own test, so both suites were green while the implementations contradicted each other. |
| **One derivation for the lease duration** | `CODE-COMPLETE` (2026-09-24) | `14400` was written out four times against one real derivation (`SOURCE_LEASE_SECONDS = SYNC_MACHINE_TIMEOUT`). |
| **Typed contracts across the HTTP seam, and a 502 that skipped the audit** | `CODE-COMPLETE` (2026-09-24) | `lane` and `kind` were `string` on the client while both are closed unions on the backend, so the union evaporated at the seam - `lane` was rendered raw into a user-facing badge and nothing read `kind |

| **The eval harness measured a different system** | `CODE-COMPLETE` (2026-09-24) | `run_eval.py` sent no `retrievalConfiguration` - right for the legacy `MANAGED` KB, wrong once the S3 Vectors engine landed, where the serving adapter sends top-k 12 **and** `deprecated != true`. |
| **The live runner scored outages as bad answers** | `CODE-COMPLETE` (2026-09-24) | `run_live_eval.mjs` never checked `res.ok`, so a 403/429/503 parsed to `{}` and scored "expected source not cited" - an outage recorded as a retrieval regression, in the artefact whose numbers get believed. |
| **Seed sidecars were not the bytes they claimed** | `CODE-COMPLETE` (2026-09-24) | `gen-seed-sidecars.mjs` claimed byte-identity with `common/metadata.py`; Python sorts keys at every level and it sorted only the outer names. |

| **OPEN (owner decision): there is no working dev deploy** | `TODO` (2026-09-24) | Found reviewing the new-account guide. A dev deploy cannot produce a `/query` that answers, by any combination of context flags. |
| **INCIDENT (2026-09-24): production config changed by accident, and nothing went red** | `CODE-COMPLETE` | A subagent code-reviewing this branch mutated `deployment/production.json` to `numberOfResults: 20` / `suppressDeprecated: false` to test a claim; a concurrent `git add -A` in this session swept it into `e52ac13`. |

| **Documented numbers drifted from the code, twice** | `CODE-COMPLETE` (2026-09-24) | `docs/system/architecture.md` promises "every claim below was read out of a file in this repository" and nothing enforced it. |

| **Two cross-layer seams had no test** | `CODE-COMPLETE` (2026-09-24) | Found by listing source files with no sibling test. |

| **Both render surfaces now covered for D-30** | `CODE-COMPLETE` (2026-09-24) | [D-30](../decision-log.md#d-30) names **two** surfaces dereferencing `citations` with no error boundary. |
| **The frontend had never been rendered** | `CODE-COMPLETE` (2026-09-24) | It had unit tests but had never been built and opened. |

| **The path allowlist had no regression test** | `CODE-COMPLETE` (2026-09-24) | Found by scanning for *fixed* defects with nothing holding them. |

| **The RUNBOOK told operators to skip the deploy approval prompt** | `CODE-COMPLETE` (2026-09-24) | Checked whether the RUNBOOK's commands are real, the way the deploy guide was. |

| **Six docs told operators to type a live token onto the command line** | `CODE-COMPLETE` (2026-09-24) | `docs/17_secrets_and_tokens.md` said in bold *"Never echo a token to a terminal"* and its next code block passed the token as `--secret-string '{"token":"glpat-..."}'` — which is **worse**: permanent |

| **D-21 was enforced by prose only** | `CODE-COMPLETE` (2026-09-24) | The `Rag*` namespace exists because rag-system shares account 284455008985 with project-agent, which runs a live `IngestionStack`. |

| **The RUNBOOK teardown had no way to do its own first step** | `CODE-COMPLETE` (2026-09-24) | Swept docs and scripts for destructive patterns. |

| **The pause procedure never said how to tell it worked** | `CODE-COMPLETE` (2026-09-24) | Checked the incident procedures against code. |

| **The production contract showed how to defeat its own gate** | `CODE-COMPLETE` (2026-09-24) | `deployment/README.md` is cited as the authoritative production contract. |

| **The Backstage install instructions still advertised a registry version** | `CODE-COMPLETE` (2026-09-24) | [D-30](../decision-log.md#d-30) records these being corrected once, because they "advertised a registry version that does not exist". |

| **Checked the last P7 artefact; split the doc guards** | `CODE-COMPLETE` (2026-09-24) | `app-config.rag.example.yaml` — shipped in the tarball, merged by a Backstage host — is **correct**: its `/rag` proxy endpoint matches `RAG_PROXY_ENDPOINT`, `rag.apiBaseUrl` matches `configApi.getOpti |

| **"Never commit a credential" had no enforcement** | `CODE-COMPLETE` (2026-09-24) | `manual-cdk-deployment.md:53` states the rule; nothing checked the Git half — which mattered this week, because six places across four documents were telling operators to pass a live token on the comm |
| **Ponytail audit of the ingestion Python (~2.9k lines, never audited): lean already** | `CODE-COMPLETE` (2026-09-26) | Largest candidate was `attachment_extract` — a full 8-file package for a feature whose flag is off. |
| **All six CI jobs re-verified from a pristine clone at `63d778a`** | `CODE-COMPLETE` (2026-09-26) | 28 commits since the last clean-clone run, including changes to two test files, `CLAUDE.md`, `scripts/smoke.mjs` and the new `vi.setConfig` timeouts — exactly the kind of thing a warm tree hides. |
| **Retracted my own iCloud hypothesis — evidence says no** | `CODE-COMPLETE` (2026-09-26) | Last tick I offered iCloud sync as a *plausible* cause for the test flakiness, since the tree sits under `com~apple~CloudDocs`. |
| **Fixed the latent CI flake: per-file `testTimeout` for the subprocess tests** | `CODE-COMPLETE` (2026-09-26) | `smoke-script.test.ts` and `live-eval-script.test.ts` spawn a real Node subprocess in every test and ran under vitest's **5000 ms default**. |
| **Corrected my own note: the 5 s ceiling is vitest's, not the script's** | `CODE-COMPLETE` (2026-09-26) | Last tick's CLAUDE.md note said `smoke-script.test.ts` *"spawns a subprocess on a ~5 s budget"*. |
| **The test suite is not parallel-safe, and two runs produced a phantom red** | `CODE-COMPLETE` (2026-09-26) | I chained `npm run check` and `git commit` with `;`, so `a66a4db` committed and pushed while the check had exited **1** — reading an exit code is not gating on it. |
| **Ponytail audit: hand-rolled dir walk replaced with the stdlib one** | `CODE-COMPLETE` (2026-09-26) | `readdirSync(dir, { recursive: true })` replaces 11 hand-written lines in the corpus test (−6 net); guard re-verified — the mutant still fails. |
| **Smoke test vs deploy guide: consistent, no defect** | `CODE-COMPLETE` (2026-09-25) | Tested the hypothesis that the documented verification step cannot pass on the deploy it describes: `smoke.mjs` asserts *grounded answer is NOT refused* and *>=1 citation*, while a fresh dev deploy can only refuse. |
| **The deploy-gating smoke test described the wrong failure behaviour** | `CODE-COMPLETE` (2026-09-25) | Prompted by my own reporting bug — I had been reading `PUSH EXIT` from a pipeline, so it was `tail`'s code, not git's. |
| **Why the golden-set mislabel is invisible: e3 most likely PASSES** | `CODE-COMPLETE` (2026-09-25) | Completed the golden-set check by verifying something I had skipped: that each `expectAnswerContains` string is actually present in its `expectSource`. |
| **Rest of the golden set verified sound — and a near-miss worth the note** | `CODE-COMPLETE` (2026-09-25) | Finished checking the golden set after last tick's exact-identifier finding. |
| **Only 1 of 3 `exact-identifier` golden cases reaches the exact lane** | `CODE-COMPLETE` (2026-09-25) | Ran each golden question through `classify` rather than reading labels. |
| **What the seed corpus can actually demonstrate, verified end to end** | `CODE-COMPLETE` (2026-09-25) | Followed the feature-flag find through the other three identifier kinds. |
| **The seeded corpus contains no detectable feature flag at all** | `CODE-COMPLETE` (2026-09-25) | Checked whether a dev deploy can actually demonstrate the exact lane. |
| **Deliverable checked against its purpose — being presented — and it holds** | `CODE-COMPLETE` (2026-09-25) | Everything reachable is swept, so this pass tested the deck as a *presenter tool* rather than as a document. |
| **Deploy guide's troubleshooting and teardown: no defects** | `CODE-COMPLETE` (2026-09-25) | Chased a plausible failure and found the code had already solved it. |
| **The deploy-day guide contradicted itself about the kill switch** | `CODE-COMPLETE` (2026-09-25) | The one doc an owner actually follows predates this session's five runbook fixes. |
| **Documented commands and env vars swept: all live** | `CODE-COMPLETE` (2026-09-25) | Generalised last tick's `.venv-docs` find. |
| **The repo's own definition of "green" was wrong in three places** | `CODE-COMPLETE` (2026-09-25) | Followed last tick's structural point — `npm run check` runs **no Python** — into the files that define done. |
| **Runbook seam closed — last gap was one I created** | `CODE-COMPLETE` (2026-09-25) | Teardown and re-ingest both verified accurate: teardown is correctly dev-scoped, notes `RETAIN` in prod, warns off the non-`Rag*` stacks (D-21), and gets the destroy order right (Retrieval imports fro |
| **The deploy page named two required context params but not what forgetting them does** | `CODE-COMPLETE` (2026-09-25) | `modelArn` and `allowedCidrs` must be re-supplied on every deploy, and the runbook said so — but **omitting either still deploys cleanly**, so the failure surfaces from users, not from `cdk diff`. |
| **"Inspect the lease" without saying what to look for** | `CODE-COMPLETE` (2026-09-25) | The concurrent-sync section is otherwise accurate — cadence, lease-before-first-write, and the `start-ingestion-job` vs state-machine distinction all check out against code. |
| **The D-22 recovery procedure is blocked in production by the protections themselves** | `CODE-COMPLETE` (2026-09-25) | The live-found D-22 caveat gives the escape from a KB replacement as *"`cdk destroy RagIngestionStack` and deploy fresh… safe in dev; needs a maintenance window in prod"*. |
| **"Every /query is audited" flattened a deliberate asymmetry** | `CODE-COMPLETE` (2026-09-25) | Checked the runbook's other control claims after the breaker fix. |
| **The runbook's emergency stop promised an automatic breaker that may not exist yet** | `CODE-COMPLETE` (2026-09-25) | Followed the inert-budget window into the one place it could hurt. |
| **Considered a pre-deploy prerequisite checker; rejected with a reason** | `CODE-COMPLETE` (2026-09-25) | The owner prerequisites are documented but unchecked: `validate` is structural only, and `review`/`deploy` check placeholders and account identity, not AWS-side state. |
| **What the end-to-end run actually added (corrected)** | `CODE-COMPLETE` (2026-09-27) | **This row first claimed the composed serving path had never run as a whole. |
| **The query console works — verified through the real UI Lambda** | `CODE-COMPLETE` (2026-09-27) | This is the tool the **~30-question cutover spot check** (4.2, ADR-0017) will be run in, and nobody had ever watched it run. |
| **The 403 copy was unit-tested but never seen on screen** | `CODE-COMPLETE` (2026-09-27) | Closing the loop on the locked-out-colleague fix: the tests assert what `ragErrorMessage` *returns*, which is not the same as proving `RagChat` renders it. |
| **Checked the top blocker's premise: the model plan holds** | `CODE-COMPLETE` (2026-09-27) | Blocker 1 says *enable Sonnet 4.5 + Titan V2 in eu-west-1*, and nothing had confirmed those are **available** there rather than merely unenabled — a different problem if false. They are. `eu.anthropic.claude-haiku-4-5-20251001-v1:0` exists with eu-west-1 as a supported **source** Region, routing only within the EU exactly as ADR-0015 accepted, and Titan Text Embeddings V2 is **In-Region**, so the embedding half needs no profile at all. **Two things the repo did not know:** the `eu.` profile is *required* — AWS says the bare model ID is unsupported for on-demand throughput on `bedrock-runtime`, so a plain model ID fails rather than degrades; and the `bedrock-mantle` endpoint now offers **In-Region** inference in eu-west-1 with the bare ID, which is a real answer to the Phase 0 residency question ADR-0015 left open and did not exist when it was written. **Timing:** Haiku 4.5 is `Active` with an EOL floor of 16 Oct 2026 plus ≥6 months legacy — a floor, not a removal date. Recorded on the blocker itself, where it will be read before the console toggle. |
| **Two more AWS quotas checked — and a design worry raised then dismissed** | `CODE-COMPLETE` (2026-09-27) | **The lease's justification holds:** the General Reference gives **1 concurrent ingestion job per knowledge base** *and* **1 per data source**, neither adjustable, for standard `VECTOR` KBs — which is what the S3 Vectors engine is. Worth knowing: a **MANAGED** KB gets **50**, so the deck's flat *"1 per KB"* is true of the architecture it describes and would be wrong applied to the legacy engine. **The per-KB limit made me suspect a real bug** — two data sources on one KB means the sources cannot ingest concurrently *with each other*, and production mandates both. The workflow already handles it: branches are chained back-to-front, with the reason in the code — *"parallel StartIngestionJobs on one KB just churn ConflictExceptions"*. Concern dismissed by evidence, not assumption. **Grounding limits confirmed too:** source length is 100 text units in us-east-1 **and us-west-2**, 50 everywhere else including eu-west-1, not adjustable — the deck's *"50 here, 100 in us-east-1"* is right, merely silent about us-west-2. Query length 1 unit, response 5, both fixed. |
| **The two AWS facts the architecture rests on, re-checked at the source** | `CODE-COMPLETE` (2026-09-27) | Both were fact-checked in July/September and quoted second-hand ever since; AWS limits move. **The binding metadata cap is unchanged** — `knowledge-base-setup.html` still reads *"you can attach up to 1 KB of custom metadata (including both filterable and non-filterable metadata) and 35 metadata keys per vector"* and *"the ingestion job will throw an exception"*, matching [D-25](../decision-log.md#d-25)'s amendment word for word, along with its ≤10 non-filterable keys and the hierarchical-chunking warning. **No reranker in eu-west-1 still holds** — `rerank-supported.html` lists Amazon Rerank 1.0 in ap-northeast-1/ca-central-1/eu-central-1/us-west-2 and Cohere Rerank 3.5 in those plus us-east-1; eu-west-1 appears in neither, exactly as ADR-0015 records. So the accepted handicap is still an accepted handicap rather than a stale one. Noted without acting on it: **eu-central-1 has both** — a fact for whoever revisits residency, not a reason to touch invariant #1. |
| **The deck's five citations checked against arXiv itself** | `CODE-COMPLETE` (2026-09-27) | The brief says *fact-check every claim against primary sources*, and the one class I had never checked was the external one — five arXiv IDs, exactly the thing that survives every internal gate while being transposed. **All five correct**, title, authors and the specific claim each is cited for: 2312.10997 Gao et al. really does propose Naive/Advanced/Modular; 2310.11511 is Asai's Self-RAG; 2401.15884 is Yan's Corrective RAG; 2501.09136 is Singh's agentic survey; 2501.00309 is Han's *RAG with Graphs*. **One claim was true but unverifiable where a reader would look:** Self-RAG's *ICLR 2024* is right — an **Oral**, per `iclr.cc/virtual/2024/oral/19736` — but arXiv has only a v1 from before acceptance whose comments read *"30 pages, 2 figures, 12 tables"* and name no venue, so checking the preprint alone suggests the claim is unsupported. The README now cites the conference page beside it. Memory agreed with all five beforehand; I checked anyway, which is the point. |
| **Fired the Python invariants too — I1, F3 and the deprecation rule** | `CODE-COMPLETE` (2026-09-27) | The guard sweep had covered TypeScript (15/16 fitness files, 3 contracts) but never the 189 Python tests. Mutated the three properties that matter most. **I1** — dropping the SHA gate so every doc rewrites — fails **9** tests, one asserting literally *"nothing rewritten, not even the manifest (I1)"*, which is the re-embedding cost the invariant exists to prevent. **F3** — reporting `export_complete=True` unconditionally, so a partial export could advance a watermark — fails 3 tests including *"repeated failure never advances beyond incomplete"*. **The deprecation rule** — letting a withdrawn document own an exact-match row — fails 3, including the live→deprecated transition. All named for the property they protect, all restored, suite green at 189. |
| **The review's method lived only in its own evidence file** | `CODE-COMPLETE` (2026-09-27) | Applied last tick's lesson to the lessons themselves. Four habits that produced most of this review's findings — *empty output is a question*, *ask which check failed*, *confirm the mutation landed*, *grep for the verification first* — existed **only in `review-log.md`**, a dated evidence file I had just excluded from the doc guards and which nobody reads to learn how to work. Moved into CLAUDE.md's working agreement, each with the concrete failure that earned it. **My first scan said four more were missing and was wrong:** markdown emphasis breaks literal grep (`**gate** on the exit code` does not contain *"gate on the exit code"*), and I had searched four files rather than all of them — the same pattern-and-scope error these habits exist to catch, committed while auditing them. Re-ran with markup stripped. Link form verified by precedent and by resolving it, since CLAUDE.md sits outside `docs_dir` and no gate checks its links. |
| **Two things I reported every tick were written down nowhere** | `CODE-COMPLETE` (2026-09-27) | Reading the board now that it is 62 KB rather than 193 KB, its *"four things"* did not match the five I have been closing every report with. **The git identity was recorded nowhere** — and my claim about it was overstated: commits do *not* fail today, git auto-detects from the hostname. The real cost is attribution, measured: this branch's 217 commits carry **two** author addresses (119 `@hibas-mbp.lan`, 98 `@Hibas-MacBook-Pro.local`) because the hostname changed mid-branch, plus one outright failure when it resolved with no domain. **The 1.2 GB of leftover worktrees** were likewise unrecorded; prune-safety re-verified before writing it down (all four HEADs are ancestors of this branch). **Two of my four suspicions were wrong:** the PR state *is* on the board and the cost tag *is* in DEPLOY/RUNBOOK/CLAUDE/ADR-0018 — my `grep -E "PR\b"` simply failed. Lesson worth keeping: **a finding that only ever appears in chat has not been recorded.** |
| **Finished the split: the whole review's detail now lives in the log** | `CODE-COMPLETE` (2026-09-27) | Last tick I moved only my own 66 rows and left the rest as *"not mine to restructure"* — then checked, and **142 of the 143 commits that wrote them carry the same co-author trailer**, so they are one review's evidence, not a predecessor's record. Moved the remaining 68 on the same terms: board **193 KB → 62 KB**, evidence share 77% → 55%, 134/134 titles intact, recount unchanged, `npm run check` exit 0. |
| **Split out the 44% of this file that was mine** | `CODE-COMPLETE` (2026-09-27) | 66 rows I wrote on 2026-09-25..27 averaged **1,280 chars** against CLAUDE.md's *"a one-line dated result"*, and were 44% of a 193 KB board whose job is answering *"where are we?"* at a glance. Detail moved verbatim to [`review-log.md`](review-log.md); each row keeps its title, status and first sentence. Board 193 KB → **124 KB**, titles 66/66 intact, summary recount unchanged. Older rows left alone — those are not mine to restructure. |
| **Applied the list-vs-rule lens to context keys; found the attachment lock undocumented** | `CODE-COMPLETE` (2026-09-27) | Same pattern as the port list: `assertExactKeys` is a hand-maintained whitelist of deploy-time context keys, so I derived the other side — every `tryGetContext` call across `infra/`. |
| **Closed the ADR-0012 gap as a rule, without touching the author-owned file** | `CODE-COMPLETE` (2026-09-27) | Last tick proved `adapters.fitness.test.ts` cannot enforce its own title — it lists eight fakes by name, so `FreshnessGatePort` was never checked and a tenth port would slip the same way. |
| **Fitness sweep finished: 15 of 16 fire; the 16th is a list, and it omits a port** | `CODE-COMPLETE` (2026-09-27) | Finished what I left at 9/16 last tick. Six more fired on their real property, not a string: `env-contract` (requiring a var infra never deploys), `runtime-upgrade` (PYTHON_3_14 → 3_13), `sync-cadence |
| **Three more fitness guards fired by mutation — and one false negative** | `CODE-COMPLETE` (2026-09-27) | A guard that never fires is worse than none, so I mutated the code behind three previously-unfired files. |
| **All three cross-language contracts proved live, from both sides** | `CODE-COMPLETE` (2026-09-27) | [D-43](../decision-log.md#d-43) was a contract with a *silent side*, so having both sides *present* proves nothing — mutated each file and required both to go red. |
| **Swept for other expired premises; corrected the one I left behind** | `CODE-COMPLETE` (2026-09-27) | Generalised last tick's lesson — *a deferral whose premise moved elsewhere, with nothing re-examining it* — into a search for scoping language of that shape. |
| **The 1 KB cap was guarded for GitLab only — and production mandates Confluence** | `CODE-COMPLETE` (2026-09-27) | Finishing the `docs/plans/*.md` read. `sidecar-metadata-cap-plan.md` scoped D-44 to GitLab, reasoning that the Confluence path was *"unexercised"* — **that reasoning expired** when the deploy gate beg |
| **The emergency stop said "stop all spend" and stopped half of it** | `CODE-COMPLETE` (2026-09-27) | Found by finally reading `docs/plans/*.md` for outstanding work, which the loop instruction names and I had only ever skimmed for status. |
| **Followed the handoff as a next agent would, and it had two flaws** | `CODE-COMPLETE` (2026-09-27) | Tested the pickup path by *executing* it rather than reading it. |
| **Ponytail audit of the last 31 commits: no cuts** | `CODE-COMPLETE` (2026-09-27) | 446 non-doc lines since `1a394bd`. Four candidates examined, all kept with reasons: `RAG_SMOKE_OUT_OF_CORPUS_Q` looked like speculative config until I thought of a corpus that *would* answer the defau |
| **"Everything left is owner-blocked" — checked, not repeated** | `CODE-COMPLETE` (2026-09-27) | I had asserted this in ~10 consecutive reports without re-deriving it, so I walked all 24 non-complete items. |
| **The next-agent handoff now carries the current state** | `CODE-COMPLETE` (2026-09-27) | Its validation record stopped at 2026-09-25 (58 files/464) and 40+ commits had landed since. |
| **Every custom-metric alarm traced to a real publisher** | `CODE-COMPLETE` (2026-09-27) | An alarm on a metric nobody emits never fires and reads as coverage — the exact bug this repo already fixed once, when the DLQ-depth alarm *"could never fire"*. |
| **Env vars cross-checked: infra ↔ code, both directions clean** | `CODE-COMPLETE` (2026-09-27) | Nobody had compared what the stacks actually *set* against what the handlers actually *read* — a var read but unset is a cold-start 502, one set but unread is dead config. |
| **`npm run destroy` was a one-word, unguarded `cdk destroy`** | `CODE-COMPLETE` (2026-09-27) | `package.json` shipped `"destroy": "cdk destroy"` with **no stack names**, while every document that tells anyone to tear down writes `npx cdk destroy RagIngestionStack RagRetrievalStack --context env=dev`. |
| **Every documented AWS command verified offline — all valid** | `CODE-COMPLETE` (2026-09-27) | The `aws` commands in the deploy and incident docs are the ones an operator types under pressure, and none had ever been executed. |
| **`docs/12` never told you to validate the config offline** | `CODE-COMPLETE` (2026-09-27) | The canonical procedure in `manual-cdk-deployment.md` has `npm run deploy:validate` at step 2; the sibling production guide `docs/12` did not, so it sent you at AWS with placeholders intact. |
| **I re-staled the board summary I had just fixed** | `CODE-COMPLETE` (2026-09-27) | Applied last tick's habit — *check before asserting* — to this file's own header, and it had drifted again **by my own hand**: it read `101 · 10 · 8 · 8 · 6 · 4` (137) against an actual `114 · 10 · 9 |
| **The deck's demo needs a backend, and nothing said so** | `CODE-COMPLETE` (2026-09-27) | Slide 11 is the one part of an otherwise self-contained deck that needs something outside the file: a reachable `/query` and the presenting machine inside the IP allowlist. |
| **My own row overstated a deck verification — corrected** | `DONE` (2026-09-27) | **Correction to what this row first said.** It claimed the deck had never been opened in a browser and that no earlier pass proved it works. |
| **All six CI jobs reproduced locally, from a clean install** | `CODE-COMPLETE` (2026-09-27) | Direct follow-up to the row below: the branch was red for nine commits because I had verified the jobs I *thought* mattered. |
| **I left the branch red for nine commits, and no local gate could see it** | `CODE-COMPLETE` (2026-09-27) | Ran `mkdocs build --strict` while measuring this file and it **failed**: a board row I added in `4bd5f09` cited `adr/0017-adopt-s3-vectors-as-the-production-target.md` — a plausible filename I invented rather than checked. |
| **A locked-out colleague was told "Something went wrong"** | `CODE-COMPLETE` (2026-09-27) | The IP allowlist (ADR-0009) is the MVP's **only** access control, and the chat app is served from CloudFront rather than from behind it — so someone on a home network loads the page perfectly and then cannot ask anything. |
| **The post-deploy smoke test would read a corpus mismatch as a broken deploy** | `CODE-COMPLETE` (2026-09-27) | `npm run smoke` is the owner's only post-deploy gate, and it is otherwise meticulous — 9 checks, it never stops at the first failure, and it labels 403/429/503/502 as *"not a deploy failure"*. |
| **Alarm surface verified from the synthesized template — clean** | `CODE-COMPLETE` (2026-09-27) | Checked what an on-call person actually receives, not what the source says. |
| **Two RUNBOOK procedures started with an empty variable** | `CODE-COMPLETE` (2026-09-27) | Swept every bash block in the RUNBOOK and both deploy guides for variables used but never assigned in the same block — the failure mode of a doc whose sections are each an entry point. |
| **The deploy gate revealed its six blockers one CI run at a time** | `CODE-COMPLETE` (2026-09-27) | `assertDeployableProductionConfig` threw on the **first** placeholder. |
| **Owner-path verification sweep — five checks, four already clean** | `CODE-COMPLETE` (2026-09-27) | Probed the things the owner touches first, by running them rather than reading them (which is how the deploy-CLI defect above surfaced). |
| **Every deploy refusal reached the operator as a stack trace** | `CODE-COMPLETE` (2026-09-27) | Exercised `npm run deploy:validate` — the first command the owner runs. |
| **`infra/` ponytail audit complete — the last unaudited block** | `CODE-COMPLETE` (2026-09-27) | 3630 lines of TypeScript swept. **One cut applied** (the lease grant, row above). |
| **A security grant that already drifted once lived in two copies** | `CODE-COMPLETE` (2026-09-27) | `infra/` ponytail audit: the two text exporters were 67% identical (52 shared code lines of 78). |
| **Three safety properties were true, and guarded by nothing** | `CODE-COMPLETE` (2026-09-28) | All three fail OPEN: delete them and every test stays green, the stacks deploy, the system answers — it is just less safe. `enforceSSL` on the corpus bucket and the query Lambda's concurrency cap (`silent-limits.test.ts`); the golden set's links into `sample-corpus`, which would otherwise break first during a live eval and read as a retrieval failure (`golden-set-corpus.test.ts`); and the launch-gate template, which nothing stopped from becoming a valid approval (`general-use-gate.test.mjs`). Each mutation-tested, with the mutation confirmed to land. |
| **The secrets procedure could leave a live token stageable** | `CODE-COMPLETE` (2026-09-28) | `17_secrets_and_tokens.md` writes `gl.json`/`cf.json` with real tokens and removes them with `rm -P` — but only if the `put-secret-value` above succeeded. An expired SSO session stops the shell with the token on disk, untracked and un-ignored. `.gitignore` now covers them (and `.env`), guarded by a test that DERIVES the filenames from the procedure doc. |
| **143 code citations had rotted into false precision** | `CODE-COMPLETE` (2026-09-28) | `docs/system/` promised every claim was "cited as `path:LINE`". All 143 resolved to a real file and line, so a structural check passed — but sampled citations were stale by 10, 25 and 64 lines. A wrong line is worse than none: it reads as precise. Line numbers dropped, paths kept; `review-evidence/` deliberately keeps its own, being a dated record rather than a pointer. |
| **The owner's readiness check named the command that says "ready"** | `CODE-COMPLETE` (2026-09-28) | Blocker 2 told the owner to run `deploy:validate` to see what was unconfigured. It exits 0 on the checked-in template and names nothing; `deploy:review` exits 1 and lists all six. Ran both to confirm. Board and the canonical manual procedure now name `review`. |
| **The browser client parsed the /query body across an unchecked workspace boundary** | `CODE-COMPLETE` (2026-09-28) | `rag-chat-core` is a separate TS project reading `body.refused` and nine siblings as untyped string keys. A rename in `handler.ts` compiles, passes the backend suite, and passes the frontend suite — while the client falls back to its defaults for the vanished field. `refused` defaults to **false**, so a refusal would render as an ordinary answer, inverting the system's headline property. Fields matched exactly (10/10); now derived from both sources and asserted as a subset, mutation-verified by renaming `refused` server-side. |
| **Swept every throwing validator for an untested call site — three more were hollow** | `CODE-COMPLETE` (2026-09-28) | Mutation-tested each by deleting its call. `resolveGenerationPromptTemplate` bypassed → **all 504 tests passed**, so D-23's guard could be removed silently; now covered through `createProductionApp`. **Two remain deliberately unguarded and are the owner's call:** removing `assertReviewed` (the review↔deploy binding `deployment/README.md` advertises) or `assertIdentity` leaves every test green, but both sit behind `assertedAccountId`'s live STS call, so a wiring test needs either AWS or making identity injectable — a refactor of the riskiest path in the repo, not taken unasked. |
| **The production placeholder gate was exported, tested, and unwired-if-deleted** | `CODE-COMPLETE` (2026-09-28) | `assertDeployableProductionConfig` sits above the review/deploy branch, so one call guards both paths — and deleting that one line would have opened both with every test still green. The suite called the function directly, or drove `main(['deploy'])` and was satisfied by the GitLab-CI refusal that throws earlier. Now driven through `main()` for BOTH commands against the real checked-in template; mutation-verified by removing the call, which fails exactly those two tests and nothing else. |
| **The retrieval-breadth knob was the only one parsed by hand** | `CODE-COMPLETE` (2026-09-28) | Every context knob in `retrieval-stack.ts` used a named throwing parser except `numberOfResults`, which used an inline `Number.isFinite(...)` ternary — so 0, -5 and 3.7 reached the Bedrock request. A top-k of 0 retrieves nothing, so every query refuses and the system reads as broken rather than misconfigured, exactly as D-23 presented. Production was already safe (`positiveInteger` in deployment-config); this closes the CDK-context path behind it, via a `parseOptionalPositiveInteger` twin of the existing optional parser. |
| **A grounding threshold of 0 was legal, and silently disabled grounding** | `CODE-COMPLETE` (2026-09-28) | Both validators accepted `[0, 1]`. Contextual grounding blocks what scores BELOW the threshold, so 0 blocks nothing while the guardrail still reports `action: BLOCK` / `enabled: true` — invariant #6 made vacuous by a number. `general-use-gate.mjs` already refuses a quality bar of 0 for the identical reason and calls it the minimal honest tightening; the same argument had not been applied to the knob deciding whether an ungrounded answer reaches a person. Now `(0, 1]`, no floor above 0 (that would be a parser choosing ADR-0008's policy). |
| **The deck's opening slide promised a source the system does not read** | `CODE-COMPLETE` (2026-09-28) | Slide 1 said "GitLab, Confluence and Jira". `buildLiveData` returns `NoopLiveData` unless three `JIRA_*` vars are set, no stack sets any, and D-26 defers live Jira. Qualified in six places rather than deleted — the lane is built and tested — and the speaker notes now say not to demo it. |
| **Invariant sweep complete: every named enforcer verified by mutation** | `CODE-COMPLETE` (2026-09-25) | **#8 budget cost filter** — pointing it at another project's tag fires `wiring.fitness.test.ts` *"scopes the daily budget to this project, so a co-tenant project cannot trip our kill-switch"*, naming |
| **Invariants #1 and #5 are correctly attributed and properly guarded** | `CODE-COMPLETE` (2026-09-25) | Mutation-tested the other invariants that name an enforcer. |
| **Invariant #2 named the wrong enforcer** | `CODE-COMPLETE` (2026-09-25) | CLAUDE.md said invariant #2 is enforced by *"(ESLint no-restricted-imports.)"*. |
| **ADR-0015 still read as a live, undecided bake-off** | `CODE-COMPLETE` (2026-09-25) | Followed the ADR-0007 finding through the rest of the ADRs. |
| **An ADR carried a false implementation status** | `CODE-COMPLETE` (2026-09-25) | Swept the docs for stale current-tense *"not yet…"* claims — the systematic form of the heading-versus-body pattern found four times already. |
| **The two handoff docs were stale — the files a next agent reads first** | `CODE-COMPLETE` (2026-09-25) | Both predate all 25 commits of this review, and `architecture.md` points readers to `NEXT_AGENT_HANDOFF.md` for current status. |
| **Frontend seam swept: both past render defects are guarded** | `CODE-COMPLETE` (2026-09-24) | Applied the mutation lens to the one layer left. |
| **Ponytail audit: one cut, and the board rows are now the problem** | `CODE-COMPLETE` (2026-09-24) | Folded `production-data-protection.test.ts`'s standalone vacuity `it` into the assertion it protects — it was load-bearing (the filter returns `[]` on an empty set) but did not need its own test; re-verified the empty-set mutant still fails. |
| **Prod-path sweep finished: scope deliberately stops at the two target stacks** | `CODE-COMPLETE` (2026-09-24) | Enumerated every `isProd` branch in `infra/`. |
| **Production's data-protection settings were never asserted anywhere** | `CODE-COMPLETE` (2026-09-24) | Every infra check so far had been on the **dev** path. |
| **Sync workflow proven from the template, and two earlier corrections upgraded** | `CODE-COMPLETE` (2026-09-24) | Checked the infra analogue of *imported but never called*: **an alarm with no action** — monitoring that notifies nobody. |
| **Cutover tightens IAM — every wildcard grant lives in the stack being deleted** | `CODE-COMPLETE` (2026-09-24) | Scanned the synthesized templates for `Resource: "*"`. |
| **Infra claims checked against the synthesized template, not the CDK source** | `CODE-COMPLETE` (2026-09-24) | Read the actual CloudFormation rather than the constructs that produce it. |
| **Ingestion outage paths: swept, and genuinely guarded** | `CODE-COMPLETE` (2026-09-24) | Took the *which test caught it* lens to ingestion, expecting the serving-side gap to repeat. |
| **"The dependency broke" was the untested class — all four outage paths now pinned** | `CODE-COMPLETE` (2026-09-24) | Swept every fail-closed decision by mutation, asking **which** test catches it. |
| **A Guardrails outage would have shipped unverified answers as grounded** | `CODE-COMPLETE` (2026-09-24) | **The most serious finding of this session.** Deleting `if (!checked.ok) return checked;` from `AnswerPolicy.finalise` — the line that surfaces a **grounding backend failure** — left **all 458 tests green**. |
| **The most safety-critical fail-closed path was guarded only by accident** | `CODE-COMPLETE` (2026-09-24) | Stopped counting test references and mutated the fail-closed behaviour instead. |
| **No dead exports, and no path from production to the fake router** | `CODE-COMPLETE` (2026-09-24) | Generalised the *imported ≠ called* lesson across all **128** exported symbols in `src/`, `infra/` and `scripts/`. |
| **Verification tick: the production placeholder guards are CALLED, not just defined** | `CODE-COMPLETE` (2026-09-24) | Prompted by last tick's grep-flakiness finding, re-ran this session's grep-based *negative* results with Python instead. |
| **Systematic sweep for the deck's compressed-claim pattern: zero further defects** | `CODE-COMPLETE` (2026-09-24) | Three defects of one family had been found one at a time (four lanes; 29s "cannot be raised"; "the cheapest option we evaluated"), so this pass hunted the *shape* instead: stripped the speaker notes — |
| **The deck claimed an evaluation that [ADR-0017](../adr/0017-owner-selects-s3-vectors-two-stack-target.md) says never happened** | `CODE-COMPLETE` (2026-09-24) | Checked the deck's cost claims, expecting to find the unreconciled `$0.006/query` estimate stated as fact. |
| **The deck's AWS claims, checked against AWS rather than our own comments** | `CODE-COMPLETE` (2026-09-24) | The previous pass verified the deck against **repo code** — but the repo can be wrong too, so this pass went to AWS documentation. |
| **Deck's RAG-theory claims fact-checked against the papers, not the repo** | `CODE-COMPLETE` (2026-09-24) | The previous deck pass checked architecture claims against **code**; the brief also says fact-check against **primary sources**, and the intro and landscape sections make claims about RAG itself that code cannot settle. |
| **All six CI jobs re-verified from a pristine clone** | `CODE-COMPLETE` (2026-09-24) | Six commits had landed since the last clean-clone run, including a **cross-language** change (D-44 touched the Python builder, the JS seed generator and 11 committed sidecars), which is exactly the kind of change a developer tree can hide. |
| **The deck contradicted itself on how many lanes ship** | `CODE-COMPLETE` (2026-09-24) | Fact-checked `presentation/rag-system-overview.html` against code, prompted by D-44 and the lane work. |

| **One long file path could stop the service** | `CODE-COMPLETE` (2026-09-24) | The binding metadata cap is **1 KB / 35 keys** ([D-25](../decision-log.md#d-25) as amended), and AWS states an over-limit sidecar makes *"the ingestion job throw an exception"*. |

| **A flagged answer could not be diagnosed from its own record** | `CODE-COMPLETE` (2026-09-24) | The feedback control sends `{traceId, verdict, comment}` so a bad answer can be harvested (ADR-0002) — and the operator then looks that traceId up in the audit trail, which under ADR-0009 is the **only** record in the no-SSO MVP. |

| **Half the known-gaps register was wrong, all overstating risk** | `CODE-COMPLETE` (2026-09-24) | After one bad item surfaced last tick, all six in `non-functional-requirements.md` §12 were checked against the code. |
| **Ponytail audit of this session's own tests: 4 cut, 0 coverage lost** | `CODE-COMPLETE` (2026-09-24) | Audited the three test files added this session, since adding four guards in a row is when over-testing creeps in. |
| **The `lane` field declared four values and could only ever carry two** | `CODE-COMPLETE` (2026-09-24) | `classifier.ts` has exactly two `tier:` returns and the Router passes the tier through unchanged on every branch — so `/query`'s `lane` can only be `exact` or `agentic`. |
| **Five source-file header comments told the next reader something false** | `CODE-COMPLETE` (2026-09-24) | The `architecture.md` gaps register is explicitly a *historical snapshot* and correctly quarantines itself — but it recorded five stale **code** comments as drift "deliberately left alone". |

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
`tests/fitness/sync-cadence.fitness.test.ts` bounds it from both sides. See [D-40](../decision-log.md#d-40).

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
- **Task:** on go, flip the client endpoint (one-step reversible - rollback = flip back; the flip
  point is `proxy.endpoints./rag.target` in the **Backstage host's** `app-config.yaml`, NOT this
  repo - exact procedure and the `rag.apiBaseUrl` precedence trap are in
  [RUNBOOK](../RUNBOOK.md#rollback)); `RagStack`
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
- **The harness measured the wrong system: FIXED (2026-09-24, [D-43](../decision-log.md#d-43)).**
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
