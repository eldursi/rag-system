> **Archived 2026-11-18.** Historical record; it describes the system as it was on 2026-09-28. Current facts: AGENTS.md, docs/decision-log.md, docs/system/.

# Current handoff — next agent

**As of 2026-09-28, branch `fix/final-review-findings`: local implementation is green and
pushed; no deployment is authorised by this handoff.** This document is the concise operational
status for the next agent. It does not erase the historical dev-deployment records elsewhere in
the repository; those records must be independently checked in the intended AWS account before
they are used as current evidence.

## Start here

0. **If `node_modules` is broken, use `npm install`, NOT `npm ci`.** Recovered this way on
   2026-09-29 after `npm ci` failed three times. `npm ci` deletes `node_modules` wholesale before
   installing, and under iCloud Drive that mass delete is what wedges: `rm -rf node_modules` sat at
   **0.0% CPU for 85 minutes without removing a single entry**, and two `npm ci` runs did the same
   for over an hour each. `npm install --prefer-offline` reconciles the existing tree instead -
   writing what is missing rather than deleting everything first - and restored `vitest` and the
   `.bin` directory. It also stalled eventually, but by then the tree was usable, and `npm run check`
   then passed clean. **`package-lock.json` was unchanged by it** (verify that with `git status`
   before trusting the result). Because the incremental install **stalls before reporting
   success**, confirm the tree is actually complete rather than assuming it: `npm ls
   --depth=0` exited 0 with nothing `UNMET`, `missing` or `invalid`. After recovery the full gate ran green: exit 0, 63 files,
   **517 passed, 1 todo**, taking 51 minutes - individual assertions stalled up to 17 minutes each
   on iCloud I/O without failing.
1. Confirm `git status --short --branch` and that `HEAD` is on the intended branch.
2. Read this file, then `IMPLEMENTATION_HANDOFF.md`, `docs/PROJECT-PLAN.md`, and decisions
   D-26 through **D-44** in `docs/decision-log.md`.
3. Do **not** deploy, alter an AWS account, populate a secret, or replace a non-routable
   placeholder without an explicit owner instruction. The GitLab URL may remain the checked-in
   placeholder until the real destination project is available.

## Latest completed local tracer slices

| Slice | Commit | What is now true locally |
|---|---|---|
| Durable freshness signal | `c34b972` | The CloudWatch freshness heartbeat is emitted only after `MarkFresh` persists the source watermark. A DynamoDB failure therefore cannot make stale evidence look fresh. |
| Query deadline | `812f64b` | The query handler derives a deadline before Lambda's 25-second hard stop, aborts the composed AWS clients, returns an audited typed `retrieval/timeout` response (HTTP 504), and retains time for audit. |
| Docs/config reconciliation | `526d3b5` | The documented/default agentic cap is 10 UTC-day requests; the Backstage instructions use `discoveryApi` and include the needed proxy setting. |
| Workflow regression | `58fff1c` | The synthesized state machine test pins `MarkFresh → PublishWatermark → ReleaseLock`. |
| Eval measured the wrong system | `3826030` | `run_eval.py` sent no `retrievalConfiguration`, so it scored unfiltered retrieval and could pass a **deprecated** document — the class the serving path exists to withhold. Both sides now read `contracts/retrieval-parameters.contract.json`; `--backend` is required with no default ([D-43](../decision-log.md#d-43)). |
| Eval scored outages as bad answers | `e52ac13` | `run_live_eval.mjs` never checked `res.ok`, so a 403/429/503 scored as "source not cited". 9 golden cases against a cap of 10 means a run could exhaust the budget and score its own exhaustion as a quality collapse. A partial run now publishes **no** rate and exits 2. |
| Seed sidecar bytes | `2178326` | The generator claimed byte-identity with the Python exporter and sorted only the outer keys; it also ran `main()` at import, so importing it rewrote all 11 sidecars. Both fixed, pinned by one `GOLDEN` literal asserted from each language. |
| Docs stopped being code-grounded | `c018118` | The cadence changed and 26 live claims still said "nightly", including the RUNBOOK telling on-call one collision window when there are two. `tests/doc-drift.test.ts` now reads the live constants from source and fails when a document contradicts them. |
| Degrade-or-surface untested | `6e11ae9` | `retrieval-error-map.ts` — shared by both production adapters, deciding whether a failure degrades or surfaces — had no test. Now asserted against the Router's own transient set rather than a copy. |

The **watermark** is the durable per-source proof that a complete export was indexed successfully:
source capture time, workflow/job identity, and indexed time. Query admission fails closed if a
configured source has no watermark, is paused, or is older than 28 hours.

## Validation actually run on this branch

Re-run 2026-09-25, exit codes checked directly (never through a pipe):

- Root TypeScript typecheck and lint: passed.
- Root test suite: **58 files, 464 passed, 1 existing TODO**.
- CDK synthesis: passed (no deployment); CDK reported its normal feature-flag/cross-stack warning.
- Ingestion suite: **186 passed**. Eval suite: **25 passed**.
- All six `validate` CI jobs re-run from a **pristine clone** (no `node_modules`, no `dist/`):
  every one exit 0, including the Backstage plugin's isolated install and its F6 portability check.
- Frontend tests: **74 passed** across the two workspaces (53 + 21).

Re-run 2026-09-27, exit codes checked directly. The 2026-09-25 entry above is kept as provenance;
this is the current state, 202 commits ahead of `origin/main`:

- `npm run check`: **59 files, 475 passed, 1 todo** (the 2026-09-25 entry recorded 58/464; the
  difference is guards added since, less one redundant test removed in a self-audit — the exact
  per-test attribution is in `docs/PROJECT-PLAN.md`, not reconstructed here).
- Ingestion **186 passed**. Eval **25 passed**. Both re-run today.
- `mkdocs build --strict`: exit 0, zero warnings. **This is now a fourth gate, not an optional
  one** — it is the only thing that checks a documentation link, and a bad link had CI red for nine
  commits before anyone ran it. CLAUDE.md's green checkpoint names all four.
- All six CI jobs reproduced locally from a clean `npm ci`, including the Backstage plugin's
  isolated `--no-workspaces` install.

Re-run 2026-09-28 (second pass, later the same day) - **all SIX jobs `.gitlab-ci.yml` defines**,
exit codes read directly, and the test COUNT read as well as the exit code (see the traps below).
Six rather than five: earlier passes tracked "five surfaces" and omitted the Backstage plugin — the
one job the CI file splits out *precisely because* required launch UI code can fail while the rest
stays green. Every job exit 0:

- `backend` — `npm run check`: **63 files, 517 passed, 1 todo** (re-run clean 2026-09-29 after the install recovery above; 515 earlier the same day, before doc-drift gained two tests).
- `ingestion` — `python -m unittest discover -s tests -t .`: **189**.
- `eval-harness` — same command under `eval/`: **25**. Its own job, so a failure names the harness.
- `documentation` — `mkdocs build --clean --strict` in a **freshly created** venv.
- `frontend` — own lockfile, run from `frontend/`: `npm ci` + build + lint + typecheck + test,
  **4+2 files, 57+21 tests**.
- `backstage-plugin` — `backstage:install` + `backstage:check`: packs the real tarball, inspects
  **34 shipped files**, reports self-contained.

None of these ran automatically. See the P0b row on the board: the pipeline has never executed.

### Twelve traps found the hard way since 2026-09-27 - read before trusting a green run

1. **`npm run check` can exit 1 having run NOTHING.** A truncated `node_modules` under iCloud
   (missing `vite/dist/client/env.mjs`) produced 60 `/@vite/env` errors and `Test Files no tests`.
   `npm ci` fixes it. Read the count, not just the exit code - "no tests" and "all passed" both
   avoid printing a failure.
2. **`deploy:validate` is NOT the readiness check.** It exits 0 on the checked-in template while
   every destination fact is still `replace-me`. **`deploy:review`** is the one that names all six
   missing fields. The board used to recommend the wrong one.
3. **Git may refuse to commit at all.** Auto-detection produced `hibaeldursi@Mac.(none)` and git
   errored out. A **repo-local** identity is now set (not `--global`, and not a new address, since
   `origin` is GitHub and a commit email is permanent public record). Owner may override.
4. **A validator can be thoroughly tested while its call site is tested not at all.** The most
   productive check of 2026-09-28, and it found four: `enforceSSL`, the query Lambda's concurrency
   cap, `resolveGenerationPromptTemplate`, and the production placeholder gate — where deleting one
   line would have let a `replace-me` config reach a deploy with every test still green. The method
   is one line: delete the CALL, not the function, and see whether anything fails. Two of the four
   were guards I had written myself the day before, and both looked covered.
5. **`vitest` passing is not `npm run check` passing.** Duplicate object keys sail through the test
   run and fail `tsc`. Verify a new test with the full gate before believing it.
6. **Parsing tool output with a literal grep is unreliable.** Vitest puts ANSI colour codes between
   `Tests` and the count, so a `Tests +[0-9]+ passed` guard reports failure on a green run. Strip
   ANSI (`sed -e 's/\x1b\[[0-9;]*m//g'`) or read the exit code.
7. **A wiring test does not cover the parser it calls.** The converse of trap 4, and just as easy
   to believe the wrong way round. The stack-level tests for `groundingThreshold` pass in one value
   (`0`) and assert the synth throws, so they prove the call site is wired - nothing more. Proven on
   2026-09-28 by deleting the parser's upper bound (`|| n > 1`), which makes a threshold of `1.5`
   legal: all three wiring tests still passed. Keep both levels; neither subsumes the other.
8. **`$PIPESTATUS` is empty in zsh**, which is this repo's shell. `cmd | grep …; echo $PIPESTATUS[0]`
   silently prints nothing, so a pipeline dressed up as an exit-code check reports no code at all.
   Use `$pipestatus[1]`, or redirect to a file and read `$?` - which is what the loop instruction
   "verify the REAL exit code, never a piped one" is actually asking for.
9. **A background task reporting "completed (exit code 0)" can contain four failing steps.** The
   task's code is its LAST command's - here a `sed | grep` that formatted the output - not the
   build's. On 2026-09-28 one such task reported exit 0 while its own lines read `build exit=2`,
   `lint exit=2`, `typecheck exit=2`, `test exit=1`. Read the body, never the task's own verdict.
10. **Two concurrent `npm ci` runs in one workspace corrupt it**, and the wreckage reads exactly
   like a source defect: `error TS2307: Cannot find module 'react'`, then `EEXIST` on a workspace
   symlink when the next `npm ci` tries to repair it. `rm -rf node_modules && npm ci` fixes it. All
   four frontend steps were green on the very next clean install - nothing was wrong with the code.
   Never background an install while running one in the foreground.
11. **The same `/@vite/env` error has a SECOND cause, and the fix for the first does not touch it.**
   Trap 1 is the file being missing. On 2026-09-28 `npm run check` exited 1 with
   `[vitest-worker]: Timeout calling "fetch" with "["/@vite/env","ssr"]"` and one timed-out test
   (`deploy-script-cli`) while `node_modules/vite/dist/client/env.mjs` was **present**. The tell is
   in the summary line vitest already prints: `Duration 404.12s (… collect 2405.22s …)`. Collection
   alone took six times the wall clock across workers - this repository lives in **iCloud Drive**,
   and the I/O starves the worker RPC until it gives up. Reinstalling does not fix it; the run just
   has to be repeated on a quiet machine. **Read the `collect` figure before believing a red run**,
   and treat a timed-out test in a file you did not touch as environmental until shown otherwise.

   Moving the repository off iCloud Drive is the single highest-value environment change available
   here. It is the root cause of every one of traps 1, 10 and 11, plus a batch of 40 stranded
   vitest workers earlier in the same session. It needs the owner, so it is recorded, not done.

12. **`npx <tool>` downloads a DIFFERENT package when the local one is missing**, and says so only
   in a warning nobody reads. With `node_modules` half-deleted, `npx tsc --noEmit` printed
   `npm warn exec The following package was not found and will be installed: tsc@2.0.4` and then
   `This is not the tsc command you are looking for` - `tsc` on npm is an unrelated package, not
   TypeScript. `npx eslint` likewise fetched a fresh ESLint that could not load this repo's config.
   Neither exit code meant anything about this code. **Always run the gate through `npm run check`,
   which resolves the repo's own binaries**, and treat any `npx` result during a broken install as
   no evidence at all.

### What changed since the 2026-09-25 entry

Behaviour, not just documentation:

- **`npm run destroy` was removed.** It was a bare `cdk destroy` — no stack names — which targets
  all five synthesised stacks including the legacy `RagStack` and the production pair. `bootstrap`
  went the same way. Use the documented `npx cdk destroy RagIngestionStack RagRetrievalStack
  --context env=dev`. Guarded in `tests/doc-unsafe-commands.test.ts`.
- **The production deploy gate reports every unconfigured field at once** instead of the first one.
  The template carries six; finding them one per CI run cost a pipeline each.
- **A 403 from the IP allowlist now reads as a network problem, not a fault** — "Not available on
  this network", rather than "Something went wrong / Request failed with status 403".
- **The deploy CLI prints its refusals as one line** rather than a stack trace.
- **`npm run smoke` takes `RAG_SMOKE_GROUNDED_Q`.** Its default question is answerable only by the
  dev seed corpus, which a production deploy never contains, so the grounded checks would fail on a
  real deployment for the wrong reason.
- **The source-ownership lease grant has one definition** (`grantSourceLease`), not two copies that
  had already drifted apart once.

Verified and found clean, so a next agent need not repeat them: every documented `aws` command
(service, operation, flags and JMESPath, offline); env vars set by infra against env vars read by
code, both directions; every custom-metric alarm traced to a real publisher; the composed serving
path end to end behind the real console; the presentation, in a browser; and a ponytail audit of all 31 commits since the last one — 446 non-doc lines, verdict **no cuts**; and all three cross-language contracts mutation-proved live from both sides; **15 of the 16** fitness files fired by mutation, the three core Python invariants (I1 SHA-gating, F3 export completeness, the deprecation rule) fired the same way; and the two load-bearing AWS facts re-checked against AWS's own docs on 2026-09-27 — the 1 KB/35-key Bedrock-KB cap (quoted verbatim, still current) and the absence of any reranker in eu-west-1 (the supported list is ap-northeast-1, ca-central-1, eu-central-1, us-west-2, plus us-east-1 for Cohere) (the 16th, `adapters`, is a hardcoded list rather than a rule - see the board row). Also checked and clean: `LIVE_DOCS` is a derived directory walk, not a list, and covers every operational document (DEPLOY, RUNBOOK, docs/12, the new-account guide, manual-cdk-deployment, CLAUDE.md); and **no test file is stranded** — the root vitest config only runs `src/**` and `tests/**`, `eval/tests/*.mjs` has its own `node --test` runner inside `npm run check`, and every frontend package holding tests declares a test script (four candidates examined and each kept for a stated reason; the one genuine redundancy was removed in the previous audit).
- `mkdocs build --clean --strict`: **passed** — the blocker below is resolved.

> The previous handoff could not run the strict docs build: the checked-in `.venv-docs` carried a
> dangling interpreter symlink (`bin/python -> python3.14`, dated 12 July). Installing
> `requirements-docs.txt` into the ambient interpreter runs the CI job's exact command, which now
> passes. `.venv-docs` has been removed rather than repaired; recreate it only if you want isolation.

## Fail-closed paths are now guarded (2026-09-25)

A mutation sweep asked, for each safety decision, not *whether* a test caught it but **which**
test did. Every "the dependency **said no**" path (over-cap, kill-switch, paused, stale, ungrounded,
deprecated) already had a purpose-built test. Every "the dependency **broke**" path on the serving
side did not, and four are now pinned:

| path | was | now |
|---|---|---|
| grounding backend fails | **nothing caught it** — a Guardrails outage would ship an unverified answer marked grounded | `answer-policy.test.ts` "fails CLOSED …" |
| freshness gate fails | caught only incidentally, by two tests about message redaction | `router.test.ts` "refuses when the freshness gate itself fails …" |
| exact-lookup / retrieval outage | nothing caught either | two `router.test.ts` outage tests |
| production `RETAIN` + termination protection | **never asserted anywhere** — only one test built a prod stack, about Node runtimes | `tests/production-data-protection.test.ts` |

None of these was a bug: every path already behaved correctly. They were right by luck rather than
by guard, which is the state that survives review and breaks later. The production one matters most
— [D-22](../decision-log.md#d-22) records that the knowledge base is **replaced** on an immutable index
change, so `UpdateReplacePolicy`, not `cdk destroy`, is the realistic route to losing the corpus.

Ingestion, infra and the frontend were swept the same way and needed no changes.

## Work still left — do not call this production-ready

### Destination-account acceptance (requires owner access and evidence)

1. Replace only the documented non-secret placeholders in the reviewed deployment configuration:
   destination account, approved source scope, real protected GitLab project/runner and CI
   variables, model profile, allowed CIDRs, and confirmed operations-alert recipient. Follow
   `manual-cdk-deployment.md` and `deployment/README.md`; production remains GitLab-CI-only.
2. Complete account prerequisites: bootstrap, Bedrock model access, Lambda concurrency quota,
   cost-allocation-tag activation, and SNS subscription confirmation.
3. Run the actual GitLab CI pipeline and prove its required Backstage package job fails when it
   should. A valid YAML file is not CI evidence.
4. Deploy only when explicitly authorised, then capture the required real evidence: source sync,
   watermark/stale-close and urgent-pause drills, concurrent manual/nightly sync behaviour,
   Exact Match legacy-row migration, audit/retention/TTL/restore and budget-breaker drills, and
   authenticated/logged-out Backstage host behaviour.
5. Use a real approved corpus to perform the architecture cutover work: frozen snapshot,
   side-by-side questions, written owner go/no-go, reversible flip, soak, then only later retire
   the legacy stack.

### Remaining local engineering / documentation follow-up

**Four items on this list were completed or found already covered on 2026-09-24 and are struck.
Do not start them.** They are kept visible because a handoff that silently drops work is harder to
trust than one that says what happened to it.

- **The suite's one remaining `todo` is stale - it is already covered, by another file.**
  `tests/fitness/max-agent-iteration.fitness.test.ts:36` holds
  `it.todo('bedrock-agentic adapter builds its request via buildAgenticConfig - blocked by #7 gate')`.
  No separate `bedrock-agentic` adapter was ever built: the agentic path was folded into
  `bedrock-retrieval.ts`, which calls `buildAgenticConfig` (line 115). And the assertion the todo
  describes already exists - `bedrock-retrieval.test.ts:104` drives the REAL adapter, inspects the
  actual request (`client.inputs[0].agenticRetrieveConfiguration`) and asserts
  `maxAgentIteration === 2` plus `MANAGED` with no model config, covering invariants #5 and #7.
  So every run has reported `1 todo` since at least 2026-09-22, implying outstanding work that was
  done by a different route. **Left in place deliberately: fitness tests are author-owned.** The
  author can delete that line, and the count becomes `0 todo`. (Verified 2026-09-28.)
- ~~The highest-value unresolved reliability change is a second scheduled sync with deliberate
  timing slack.~~ **Done.** The sync runs **twice daily, 03:00 and 15:00 UTC**
  (`SYNC_SCHEDULE_HOURS_UTC`). Worst case after one missed run is a 24 h watermark against the 28 h
  ceiling; ops pages at 18 h. `tests/fitness/sync-cadence.fitness.test.ts` pins the relationship
  between the three numbers rather than the numbers themselves.
- ~~Implement source-age monitoring and fix the unreachable export-DLQ / incomplete-workflow alarm
  coverage.~~ **Already covered — the premise was wrong**, checked against the code rather than
  carried forward. The export alarm watches `Errors`, not DLQ depth, so the synchronous Step
  Functions path is covered; the sync alarm fires on Failed, TimedOut **and** Aborted; a
  watermark-heartbeat alarm with `treatMissingData: BREACHING` catches the silent
  successful-but-incomplete case; and a per-source freshness alarm already exists. What the review
  *did* find was a defect the cadence change introduced — a 26 h heartbeat window derived from the
  dead nightly premise — now derived from the cadence itself ([D-40](../decision-log.md#d-40)).
- ~~Run strict MkDocs in a newly created temporary virtual environment.~~ **Done** — see Validation
  above. `.venv-docs` removed rather than repaired.
- **STILL OPEN:** decide and pin the optional docs/web stack-set behaviour (asset-dependent
  synthesis vs explicit context), with a test. This is the remaining Phase-0 item in
  `docs/plans/post-review-remediation-plan.md`, and it is an **owner decision**.

**Added 2026-09-24 — a second owner decision, not a bug to fix.** A development deploy cannot
produce a `/query` that answers, by any combination of context flags. With no source configured the
query Lambda refuses to start (`FRESHNESS_REQUIRED_SOURCES` empty, D-35) and every `/query` 502s;
with a source configured the seeded sample corpus switches off (seeding is gated on
`allowedProjects.length === 0` and has no context flag) and, with no sync run, the freshness gate
has no watermark and refuses everything. Seeding requires no projects; serving requires at least
one. Every route out touches the 28-hour fail-closed rule or the seed gating, so it is the owner's
call. `docs/deploy-to-a-new-aws-account.md` states this plainly rather than promising an answer it
cannot deliver.
- Before general availability, complete the parked evaluation gate: owner-curated real query set,
  calibrated metrics, answer-quality judge, CI gate, and promotion record. The experimental trial
  and general-use gates are intentionally different.

## Guardrails that remain settled

- 28-hour freshness and urgent withdrawal pause **every** answer path; resume needs verified
  S3, Exact Match, and semantic-retrieval removal evidence.
- Agentic daily cap defaults to **10** per UTC day. Exact Match does not consume it. Do not raise
  it without measured token-cost and shared-cap fairness review.
- Attachment capture stays explicit-off; text-only GitLab/Confluence is the current scope.
- Keep ports/adapters, typed `Result` values, AWS-free core/modules, a bounded agent loop, and
  fail-closed audit semantics. Do not reopen those decisions without an ADR/owner decision.

## Useful references

- `DEPLOY.md` and `manual-cdk-deployment.md` — manual/local versus protected production paths.
- `docs/RUNBOOK.md` — drill procedures and expected operational behaviour.
- `docs/PROJECT-PLAN.md` — detailed board and acceptance state.
- `docs/plans/post-review-remediation-plan.md` — sequenced remaining local hardening.
- `deployment/README.md` — production configuration and GitLab CI contract.
