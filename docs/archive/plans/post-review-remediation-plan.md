> **Archived 2026-11-18.** Historical record; it describes the system as it was on its date. Current facts: AGENTS.md, docs/decision-log.md, docs/system/.

# Post-review remediation plan

**Status: revised after two independent reviews. Phase 0 is BUILT; the rest is proposal.**

!!! warning "Corrections applied after review - read before using the track plan below"
    Two reviews found defects in this plan itself. Recorded rather than silently edited, because
    the reasoning matters more than the conclusions:

    - **The parallelism cost model was backwards.** `npm ci` in a worktree is ~2 s; the cost is the
      *first* `git worktree add` against an iCloud-hosted `.git` (~6 min), paid once per machine.
      `npm run check` and `cdk synth` both work from a worktree; `frontend` does not without a
      build step first.
    - **The collision protocol broke the gate it protects.** `mkdocs.yml` sets
      `validation.nav.omitted_files: warn` and CI builds `--strict`, so fragments under `docs/`
      turn every track's checkpoint red. Fragments must live outside `docs_dir`.
    - **PITR guidance was wrong twice.** PITR restores to a *new* table, so an old `FreshnessTable`
      watermark cannot "re-assert freshness" without a deliberate repoint - declining it on the
      table holding the withdrawal-pause latch was backwards. And `ExactIndexTable` is **not**
      derived: E3 records that a re-export cannot reconstruct deletion ownership.
    - **"A second scheduled run" is unactionable without an offset**, and the cheaper lever was
      missed entirely: the cron *phase*. 03:00 UTC places the whole remediation window overnight so
      answering closes at the start of business.
    - **"Watermark-age alarm read from the FreshnessTable" is not a CloudWatch primitive.** It needs
      a metric publisher, and `ops-alarm.ts` defaults `treatMissingData` to `NOT_BREACHING`, so the
      alarm meant to catch a silent failure would itself fail silently.
    - **"Exact lane behind the cost guard" conflates two controls.** The kill switch should cover
      every lane; the daily cap is sized for agentic cost, and feeding exact queries into it changes
      refusal semantics.
    - **"DynamoDB retries" would reintroduce a cost double-count.** `maxAttempts: 1` is a deliberate
      invariant - `ADD #c :one` is not idempotent.
    - **T1/T4/T6 could not complete their work inside their own files**, and seven files were owned
      by no track.

    **Sequencing changed.** The original plan ordered six parallel tracks behind a gate that could
    not prove any of them. Phase 0 below repairs the verification layer first. Branch `fix/final-review-findings`, 15 commits, pushed.
Everything below is *local-only* work; nothing here substitutes for destination evidence.

## Phase 0 - repair the verification layer (BUILT, 2026-09-23)

Done first because every other claim inherits it. See [D-35](../../decision-log.md#d-35).

- The required `frontend` CI job typechecked before building against a gitignored `dist/`, so it
  could not pass on a clean runner. Reproduced in a pristine worktree, fixed, re-verified there.
- The freshness gate returned `available` with no configured sources - the 28-hour rule absent
  rather than weakened. `compose.ts` now refuses to build the target engine with nothing to enforce.
- Both mutation-tested; all three CI jobs re-run from an untouched checkout.

**Landed since Phase 0 (2026-09-23), each merged from an isolated worktree and independently
re-verified rather than taken on the implementing agent's report:**

- **Guardrail version pinning.** `groundingThreshold` was a silent no-op: the `GuardrailVersion`
  resource was byte-identical across thresholds, so ADR-0008's calibration knob shipped nothing.
  Verified by synthesizing at 0.7 and 0.95 and diffing.
- **Budgets topic conditioned** (`StringEquals` on `aws:SourceAccount`, `ArnLike` on
  `aws:SourceArn`), **circuit breaker validates its message** instead of treating receipt as
  "over budget", and **engaging the kill switch now alerts** - it previously went dark silently.
  Conditions read back out of the synthesized template.
- **Daily cap 2000 -> 10** (owner decision). A deliberately conservative day-one number: the cap is
  a cliff with no per-caller fairness, so it must be raised before any all-employee announcement.

**Still open in Phase 0:** decide whether `RagDocsStack`/`RagWebStack` should remain
`existsSync`-gated (5 stacks locally, 3 in CI) or become context-driven, and add a test pinning the
expected stack set.

## Objective

Close the defects found by four reviews after F1–F7 were fixed, in the smallest number of
wall-clock passes, without the parallel work colliding. Ordered by the failure it prevents, not by
category.

## Constraints that shape the plan

1. **Destination AWS access is imminent (owner, Q1=a).** Bias to work that converts local green
   into destination evidence; stop volunteering speculative hardening.
2. **The 28-hour fail-closed rule stays, with no escape hatch (owner, Q2=a).** This makes silent
   ingestion failure the dominant risk: there is no manual override, so alarms are the only
   backstop and they must be real.
3. **A local `npm run check` green is not evidence.** `.git` lives inside iCloud Drive and has been
   observed giving inconsistent answers about tracked-file state. Verify with `git cat-file`
   against committed objects, never against disk.
4. **One-way doors must be decided before the first destination ingest** (chunking, index params).

## What must be serial

Genuine dependencies, everything else is parallel:

- **Chunking decision → first destination ingest.** `FIXED_SIZE`/512/20% is immutable per data
  source; changing it later means destroy + full re-ingest. AWS's default is ~300 and its docs say
  hierarchical chunking is *not recommended* on an S3 vector bucket — which also means roadmap R4
  should be struck and D-25's metadata caps corrected (the Bedrock-KB ceiling is 1 KB / 35 keys,
  tighter than the raw S3 Vectors limits D-25 cites).
- **Haiku model access → cost recalculation → `dailyCap` value.** Recomputing against Sonnet
  calibrates for a model you intend to stop using.
- **Second sync run → watermark-age alarm threshold.** Same file, so same track anyway.
- **All tracks → decision records and board rows.** Deliberately excluded from every track; see
  the collision protocol.

## Collision protocol — the part that makes parallelism safe

Three files would otherwise be edited by every track and conflict on every merge:
`docs/decision-log.md` (440 lines), `docs/PROJECT-PLAN.md` (304), and
`tests/fitness/stack-ownership.fitness.test.ts` (425).

Rules, binding on every track:

1. **Each track runs in its own git worktree.** No shared working tree, so no mid-flight
   interference and each track can run the full checkpoint against only its own changes.
2. **No track edits `decision-log.md` or `PROJECT-PLAN.md`.** Each writes a fragment to
   `docs/_fragments/<track>.md` containing its proposed `D-#` body and board row. Integration
   merges them, assigns numbers, and deletes the fragments.
3. **No track edits an existing fitness test file.** Each adds a new one named for its track.
   Existing files are append-magnets and the worst conflict surface.
4. **Exclusive file ownership**, below. If a track needs a file it does not own, it stops and
   reports rather than editing.

### Cost of worktree isolation, stated honestly

Worktrees do not share `node_modules`. Tracks T1–T4 each need a root install to run
`npm run check`; T5 needs `frontend/`; T6 needs only the docs venv. That is real setup cost.

It is worth paying. This session produced two changes that looked correct and did nothing — a
manifest fix discarded by a hardcoded constant, and a test assertion that could never match. A
track that cannot run its own tests cannot catch that class of defect, and central verification
after the fact finds it far later.

## Parallel tracks

### T1 — Sync reliability and freshness slack  *(highest value)*
**Owns:** `infra/constructs/sync-workflow-construct.ts`, `infra/constructs/ops-alarm.ts`,
`infra/ingestion-stack.ts`
**New test:** `tests/fitness/sync-reliability.fitness.test.ts`

- **Second scheduled run per window.** 24 h cron + 4 h machine timeout = *exactly* the 28 h limit.
  Zero slack by construction: one missed or incomplete nightly closes answering the next working
  morning, and the remedy can exceed the remaining margin. A second run bypasses no safety
  property — it raises the chances of earning a watermark from one to two.
- **Alarms that can actually fire.** Both export DLQ alarms are unreachable: a Lambda DLQ receives
  only *asynchronous* invocation failures and the workflow invokes synchronously. The sync alarm
  uses `metricFailed()`, which is `ExecutionsFailed` only — timed-out and aborted runs alert nobody.
- **Watermark-age alarm (~20 h), read from the FreshnessTable.** This is the one that matters: an
  incomplete export *succeeds*, so execution-count alarms stay green through exactly the failure
  that takes the service down. Age is the only signal that covers every cause, including
  "EventBridge never fired".
- EventBridge `SfnStateMachine` target: DLQ + retry policy (it has neither).
- Corpus bucket versioning with noncurrent expiry.

### T2 — Serving hardening
**Owns:** `infra/constructs/query-api-construct.ts`, `infra/retrieval-stack.ts`, `infra/app.ts`
**New test:** `tests/fitness/serving-hardening.fitness.test.ts`

- **Pin `GuardrailVersion` to the threshold.** `AWS::Bedrock::GuardrailVersion` has only
  `GuardrailIdentifier` and `Description`; with both unchanged CloudFormation cuts no new version,
  so raising `groundingThreshold` is a **silent no-op** and ADR-0008's calibration knob does
  nothing. `Description` is *Update requires: Replacement*, so deriving it from the threshold forces
  a fresh snapshot. Put the literal value in the string, not a hash.
- **API Gateway access logging.** A request denied by the resource policy never reaches the Lambda,
  so under ADR-0009 — where the IP allowlist is the *only* access control — there is currently no
  record anywhere of who was denied. This is the audit gap the ADR creates, not one it accepted.
- **PITR on `FeedbackTable` only.** It holds irreplaceable user verdicts under a 30-day TTL. Do
  **not** enable it on `FreshnessTable`: PITR always restores to a *new table*, and restoring an old
  watermark would re-assert freshness for evidence that is not fresh — the exact thing the 28 h rule
  exists to prevent. `ExactIndexTable` is derived; re-export is the faster recovery.
- **Remove or gate `RagStack` in `buildApp()`.** It is unconditional, defaults to the weak adapter,
  and has no ops topic — so a plain `cdk deploy --all` in the destination account would stand up a
  second public `/query` with no deprecated filter, no judge, and no alarms.

### T3 — Cost controls and the kill switch
**Owns:** `infra/constructs/cost-control-construct.ts`, `infra/lambdas/circuit-breaker/index.ts`,
`infra/config.ts`
**New test:** `tests/fitness/cost-controls.fitness.test.ts`

- **Condition the Budgets SNS topic policy.** It is currently unconditioned, so any AWS account
  that learns the topic ARN can trip the kill switch with a $0.01 budget. Use
  `StringEquals` on `aws:SourceAccount` **and `ArnLike` on `aws:SourceArn` with
  `arn:aws:budgets::<acct>:budget/*`** — note the empty region segment. Do **not** pin a full budget
  ARN with `StringEquals`: AWS never documents the exact ARN Budgets emits, and a wrong value
  silently kills every budget notification, taking the kill switch offline with no error surfaced.
- **Validate the message in the breaker.** It currently parses nothing — receipt alone means
  "over budget". Conditioning the topic is necessary; validating is the actual defence.
- **Alert when the kill switch engages.** Today it writes the item and tells nobody; the existing
  alarm fires only if the breaker *errors*. The system can go fully dark silently.
- Leave the `dailyCap` **number** to the owner (model-gated); prepare the calculation only.

### T4 — Application correctness
**Owns:** `src/modules/router/`, `src/modules/serving/`, `src/adapters/dynamo/client.ts`,
`src/adapters/dynamo/dynamo-cost-guard.ts`, `src/compose.ts`

- **Put the exact lane behind the cost guard.** Only `routeAgentic` calls `authorizeAgenticCall`.
  `routeExact` issues a real `Retrieve` + `ApplyGuardrail` + judge with no cap and no kill-switch
  check — so the emergency stop does not stop all spend, and the runbook's "blocks ALL agentic
  /query spend" has a load-bearing word nobody parses at 2am.
- **Stop leaking internals to users.** The handler returns `error.reason`/`error.message` verbatim,
  which includes internal composite keys and — worst — the **operator's pause reason**, which the
  runbook tells you to write when withdrawing sensitive content. The port explicitly forbids this.
  Map causes to fixed strings; keep the reason in the audit record.
- **Unique audit log stream.** `AUDIT_LOG_STREAM: 'query'` is a fixed name despite the adapter's
  own contract requiring a per-instance one. `PutLogEvents` is rate-limited per stream and the audit
  write is fail-closed, so a throttle discards an answer already paid for and already counted.
- **DynamoDB retries + `TransactionConflict` classification.** `maxAttempts: 1` with every agentic
  query transacting on one hot item, and the conflict code unrecognised — so contention is a 502
  rather than a retry.
- Emit `latencyMs` into the audit record (computed, currently discarded).

### T5 — Frontend
**Owns:** `frontend/**`

- **Abort, timeout, request ordering.** No `AbortSignal` anywhere; a hung query leaves the UI on
  "Asking…" forever, and this affects the **already-deployed** standalone app. Requires adding
  `signal` to `RagQueryOptions` and threading it into both `fetchImpl` calls — a `chat-core` API
  change. Also needs a distinct abort error kind: today an abort is indistinguishable from a dead
  network. Hand-roll `AbortController` + `setTimeout`; do not use `AbortSignal.any()`, whose
  baseline is materially newer and which cannot distinguish "timed out" from "cancelled".
  **45 s** as agreed (server-side integration timeout is 29 s; the client must outlive it).
- Move `isHttpUrl` / `previewSnippet` / `formatFreshness` into `chat-core` and delete the divergent
  second copy; the chat-ui copy re-declares the citation type instead of importing it, and renders a
  focusable `<button>` with no `onClick` while claiming it exists for keyboard users.
- `remark-gfm` in chat-ui: the same answer currently renders differently in Backstage and standalone.
- First plugin tests (`useRagClient` wiring, the refusal branch).

### T6 — Documentation reconciliation
**Owns:** `docs/**` *except* `decision-log.md` and `PROJECT-PLAN.md`; `AGENTS.md`; `CONTEXT.md`

- `15_production_readiness.md` still calls itself the launch source of truth with a checklist that
  predates the trial workstream.
- `AGENTS.md` and its docs mirror were frozen at 2026-07-28 and omit the trial, D-26
  and the 28-hour contract. Resolved by ticket 00a (D-64): the mirror is deleted.
- `ConflictException` is still documented as attach-on-conflict in four places; the code reversed it.
- Root `CONTEXT.md` attributes hybrid search and reranking to the KB, which `01_architecture.md`
  explicitly denies for the chosen engine.
- **Correct D-25's metadata caps** and **strike roadmap R4** (hierarchical chunking is not
  recommended on S3 Vectors).
- Write the **destination drill procedures**: exact commands, expected output, pass/fail criteria,
  evidence to capture. Sequence: account prep → bring-up → CI actually running → pause/staleness →
  concurrent overlap → Exact Match migration → Backstage host. Account prep is a prerequisite with
  real lead time: `cdk bootstrap`, Bedrock model access, the Lambda concurrency quota (reserved
  concurrency 20 fails at deploy if the account pool cannot give it up), cost-allocation tag
  activation (up to 24 h, and until then the tag-filtered Budget measures nothing), SNS subscription
  confirmation, secret population.
- Note that `scripts/smoke.mjs` hardcodes a `sample-corpus` question and will pass vacuously or fail
  against real content — it is the primary post-deploy check.

## Integration

Merge T1 → T2 → T3 → T4 → T5 → T6, full checkpoint after each. Then, centrally:

1. Merge the `docs/_fragments/*` into `decision-log.md` with assigned numbers, and into
   `PROJECT-PLAN.md` as board rows; delete the fragments.
2. Run the full gate: `npm run check`, ingestion unittest, frontend typecheck/test/build,
   `backstage:check`, strict MkDocs.
3. **Verify every change against committed objects with `git cat-file`**, not disk.
4. Push; confirm `origin` HEAD matches local *after* the push.

## Owner-gated, not in any track

- Chunking: keep 512/20% or move to AWS's 300 — decide before the first real ingest.
- Haiku 4.5 model access, then the `dailyCap` and Budget numbers.
- Whether to re-examine ADR-0017 once the deployed path's real per-query cost is measured against
  the $0.006 Managed-KB figure.
- Prompt-injection posture: record as an accepted risk with an ADR; add a `contentPolicyConfig`.

## Risks

- **Worktrees on iCloud.** Git has already misbehaved here once. Verify merges against objects.
- **Install cost** per worktree, as above.
- **T1 and T2 both change alarm surfaces**; they own different files, but integration should
  confirm no duplicate alarms on one metric.
- **T4 touches the hottest code** (router, serving) and carries the highest regression risk. It
  should merge before T5/T6 so any fallout surfaces against a smaller diff.
