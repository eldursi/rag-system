# Principal architecture challenge: query and ingestion refactors

Reviewed 2026-09-22 at `73a4189` against `AGENTS.md`, ADR-0012/0014/0016/0017, the source, tests, and the prior review. This is a design review only; no repository, AWS, or installed dependency state was changed.

## Decision

Do **not** start with a new `CompleteQueryUseCase`, presenter class, or generic ingestion-lifecycle framework. Those names suggest cleaner boxes, but neither abstraction fixes the demonstrated failures by itself.

The smallest coherent plan is:

1. Restore trustworthy CI on the repository's actual host.
2. Fix the two stale-evidence defects locally, with transition-focused regression tests.
3. Make the cost cap count actual paid executions; keep the existing `handleQuery` workflow and explicitly document its post-model audit failure behavior.
4. Before enabling BDA in production, put attachment extraction and its subsequent indexing under the existing Standard Step Functions workflow.
5. Reassess extraction only after the behavior changes. A pure response-mapping function or a shared ingestion helper may then be useful; new classes/interfaces are not justified today.

This preserves the strong seams already selected by ADR-0012: external dependencies remain behind ports, while `RetrievalPort` remains the only real production substitution seam (`docs/adr/0012-split-adapter-rule-boundary-vs-real-seam.md:5-13`). It also follows ADR-0014's requirement that an abstraction remove more code and knowledge than it adds (`docs/adr/0014-library-strategy-handroll-only-the-tiny-result-core.md:3-15`).

## Principal-review objections

### “One use case owns the complete business transaction” overstates the guarantee

There is no atomic transaction spanning DynamoDB authorization, Bedrock retrieval/generation, Guardrails, the answerability model, and CloudWatch Logs. Moving calls into one class cannot close failures between them. It can only make their order and recovery policy explicit.

The current code already has a coherent two-level application workflow: `Router.routeWithMetadata()` classifies, retrieves, applies cost policy, and finalises an answer (`src/modules/router/router.ts:104-115`, `:132-214`); `handleQuery()` adds timing, audit, and the caller result (`src/modules/serving/handler.ts:101-162`). The second function is already the effective process-query use case. Renaming it or wrapping it would add a shallow module unless its outcome contract changes.

The real defect is semantic. The cost guard treats a repeated key as allowed-but-already-counted (`src/adapters/dynamo/dynamo-cost-guard.ts:89-111`, `:119-130`), after which the Router invokes retrieval again (`src/modules/router/router.ts:194-213`). The fake and adapter tests enshrine that mismatch (`src/adapters/fake/fake-cost-guard.ts:20-30`; `src/adapters/dynamo/dynamo-cost-guard.test.ts:43-49`). A class called “complete query” does not coalesce or replay the work.

The audit path also has an unavoidable failure window: the model work finishes before `recordQuery`, and an audit failure replaces the answer with a 502 (`src/modules/serving/handler.ts:111-162`). The test deliberately requires this (`src/modules/serving/handler.test.ts:131-140`). ADR-0009 requires every request to be logged with tier and outcome (`docs/adr/0009-no-sso-ip-allowlist-for-query.md:17-20`), while the fail-closed rule is stated in later build documentation rather than in the ADR itself. A retry after that 502 is a new external execution unless a durable replay store exists.

Recommendation: call this a **failure-aware query workflow**, not a transaction. For the pilot, count every actual guarded generation execution. Remove idempotent allowance from `CostGuardPort`; retain the client key as correlation/audit data. This makes the daily cap honest with a small change. It accepts that a retry can consume another unit, which matches the actual paid call. If product requirements later demand replay of the same answer, add a durable execution record with `claimed/in-progress/completed` states and cached outcomes as a separate feature. Even that provides at-least-once recovery around model calls, not cross-system atomicity; define behavior for a crash after model completion and before result persistence.

Audit semantics require an explicit owner decision before changing behavior:

- Preserve fail-closed: a post-model audit failure returns 502; every retry is counted if it performs paid work. Add an operational metric/alarm for these failures. This is the smallest change and matches current documented behavior.
- Adopt durable audit intent/outbox: write a durable request record before model work and update the outcome afterward, with retry delivery to the audit sink. This improves recovery but adds a table/queue and an asynchronous worker.
- Return the answer when post-model audit fails: operationally simpler, but weakens the current MVP control and needs an ADR amendment.

Do not imply that a module makes DynamoDB, model calls, and audit atomic under any of these choices.

### A presenter is optional structure

`handler.ts` mixes status/message mapping with workflow orchestration, but its mapping is small and pure (`src/modules/serving/handler.ts:44-99`, `:114-137`). There is one HTTP caller (`src/adapters/serving/lambda-handler.ts:127-135`). A `QueryPresenter` interface or class would expose almost as much behavior as it hides and would have one implementation: a hypothetical seam under ADR-0012.

If response mapping grows or a second caller needs a different representation, extract a pure `toQueryResponse(routeOutcome, diagnostics)` function in the same module first. No new port, adapter, or class is needed. Until then, keep it inline. The mandatory change is a precise workflow outcome and audit policy, not a presentation layer.

### “Shared ingestion lifecycle” combines three different workflows

The three Python paths share goals, not one algorithm:

- GitLab has a pure plan, a text-only store, an exact-index side effect, and manifest state for fetched versus seen documents (`ingestion/gitlab_export/manifest.py:112-172`; `ingestion/gitlab_export/sync.py:26-75`).
- Confluence owns nested pages and attachments and has no exact-index step (`ingestion/confluence_export/sync.py:36-110`).
- BDA is a bounded paid-work loop with per-item checkpoints, terminal versus transient failure, and wall-clock deferral (`ingestion/attachment_extract/sync.py:80-158`, `:161-239`).

The code already shares the genuinely identical `KbSync` and bytes-oriented `ObjectStore` protocols, while keeping GitLab's different text store local (`ingestion/common/ports.py:14-35`). A generic lifecycle would need callbacks for listing shape, partial fetch, exact-index updates, per-item billing, checkpoint timing, terminal no-text, and deferral. That is a large interface with little common implementation: a shallow module.

The proven stale-evidence defects are local and should be fixed locally first:

1. GitLab currently maps corrupt JSON to an empty manifest and skips malformed entries (`ingestion/gitlab_export/manifest.py:193-220`); its test explicitly expects this (`ingestion/tests/test_manifest.py:170-180`). Missing state may mean first run, but corrupt or invalid state must fail closed before writes/deletes. Validate version and every entry as one document.
2. On a text-to-terminal-no-text version transition, BDA replaces the manifest entry with one that has no key (`ingestion/attachment_extract/sync.py:130-139`). The tombstone pass skips the same reference (`:222-233`), so the previous Markdown and sidecar remain. Delete the prior owned output during that transition, then checkpoint the no-text state. Add the missing transition test; the current test starts from no prior text and only proves no rebilling (`ingestion/tests/test_attachment_extract.py:222-238`).

After those fixes, add a small invariant-test matrix across exporters: corrupt state performs no mutation; disappeared owned outputs are deleted; partial enumeration never tombstones; a restart converges; and an unchanged run performs no content write. Keep source-specific fixtures. Extract a shared runtime helper only if at least two implementations remain byte-for-byte equivalent in policy and ordering. Likely candidates are strict manifest decoding or an owned-output deletion helper, not a lifecycle framework.

### Ordered ingestion is real, but belongs in orchestration

The main Standard state machine starts at 03:00, runs source branches sequentially, and may last four hours (`infra/constructs/sync-workflow-construct.ts:78-108`). BDA starts independently at 04:00 and invokes its own KB ingestion (`infra/constructs/attachment-extract-construct.ts:42-65`; `ingestion/attachment_extract/handler.py:37-50`). Attaching to an already-running ingestion job does not prove that objects written after that job began were indexed (`infra/constructs/sync-workflow-construct.ts:157-187`).

Before BDA is enabled, make the existing state machine the sole scheduling owner: Confluence export and index completion → attachment extraction Lambda → a new Confluence `StartIngestionJob` and poll → success. Disable the independent BDA schedule and use `NoopKbSync` in the Lambda when Step Functions owns indexing, as the exporters already do. This is an infrastructure workflow change, not evidence for a universal Python lifecycle abstraction. If the 15-minute Lambda/deferred-tail design cannot complete the required corpus in the freshness window, move BDA's per-item polling into a Step Functions map only after measurements justify that larger change.

## Mandatory versus optional

| Priority | Change | Why |
|---|---|---|
| Mandatory now | Put validation on the repository's active host | `origin` is `https://github.com/eldursi/rag-system.git`; the only tracked workflow is `.gitlab-ci.yml`. GitHub does not discover that file. The current file has validation only and keeps deploy jobs commented (`.gitlab-ci.yml:15-35`, `:37-58`). Unless an external GitLab mirror is proven, commits have no repository-native gate. |
| Mandatory now | Count actual guarded executions | The current retry path performs paid work without incrementing the cap. This is correctness, not layering. |
| Mandatory now | Fail closed on corrupt GitLab manifest | Empty-state recovery loses deletion ownership and exact-row ownership. |
| Mandatory now | Delete prior BDA output on text → no-text | Otherwise stale evidence remains retrievable. |
| Mandatory before BDA production enablement | Serialize extraction and its final index job with the existing workflow | Independent schedules can overlap and acknowledge the wrong ingestion job. |
| Mandatory before changing audit behavior | Record the chosen post-model audit policy in an ADR and test its retry consequence | Current fail-closed behavior can cause a paid, undisclosed result followed by duplicate retry work. |
| Optional | Pure response-mapping helper | Useful only if mapping grows or gains another caller. No interface/class. |
| Optional, evidence-triggered | Durable query execution/replay store | Required only for true client-visible idempotency/coalescing. It adds state and recovery policy. |
| Optional, evidence-triggered | Shared manifest/ownership helper | Extract only after the invariant tests expose identical behavior in two paths. |
| Reject for now | Presenter port/class; generic ingestion lifecycle; DI framework; new generation port | Each creates a shallow or hypothetical seam and conflicts with ADR-0012/0014's current direction. |

## Staged delivery, dependencies, gates, and rollback

### Stage 0 — restore the evidence loop

Add a GitHub Actions validation workflow equivalent to `npm ci && npm run check` plus the documented Python suite, or prove and document a protected GitHub→GitLab mirror whose status is required on GitHub. Update the stale `.gitlab-ci.yml` commentary: ADR-0017 superseded the bake-off gate, and production deploy is still not implemented.

Gate: a pull request at the canonical remote must show required TypeScript/CDK and Python checks. Rollback: remove/disable the workflow only after another required check is visibly enforcing the same commands.

### Stage 1 — local correctness repairs

Change GitLab corrupt/malformed manifest handling and the BDA text→no-text transition. Add focused tests before implementation, including “no store/index mutations after corrupt state” and “old body and sidecar removed, manifest checkpointed, subsequent run not billed.” Do not restructure packages in this stage.

Gate: new tests fail on `73a4189`, pass after the fix; all 115 Python tests pass. Rollback: revert each isolated fix independently. Because fail-closed changes availability on corrupt state, provide a deliberate operator recovery procedure (restore/versioned manifest or explicit full reconciliation); never silently reinterpret corruption as first run.

### Stage 2 — honest cost semantics and audit decision

First change `CostGuardPort` and its Dynamo/fake adapters to check kill switch and atomically increment per actual generation attempt. Remove the idempotency item from the cost transaction or stop treating its conflict as authorization. Keep the request key in audit/correlation until the edge contract is intentionally revised. Add a Router-level test that submits the same key repeatedly and asserts both downstream call count and cap count/blocking.

In the same stage, document the post-model audit failure policy. Default recommendation for the pilot: preserve fail-closed and count every rerun, because it changes the least security policy. Add tests that prove one paid call occurred before a 502 and that a retry consumes another count. If that user experience is unacceptable, stop and implement the durable execution/outbox alternative as its own stage.

Gate: at cap `N`, no more than `N` guarded retrieval/generation calls begin, including duplicate and concurrent requests; kill switch wins; adapter cancellation reasons are tested; audit-failure retry behavior is explicit. Rollback: the prior behavior is unsafe as a cap, so rollback should disable the generated-answer lane or lower exposure rather than restore uncounted repeat execution.

### Stage 3 — order BDA under Step Functions

Make one scheduler own Confluence page export, indexing, BDA extraction, and final indexing. Preserve the existing checkpoints and per-run limits. Add synthesis/fitness assertions that exactly one schedule can launch the lifecycle and exactly one owner initiates each ingestion phase.

Gate: synthesized graph proves ordering; an integration test covers overlap/conflict; a dev run shows the final ingestion job started after extracted objects were written and per-document failure alarms stayed clear. Rollback: disable BDA scheduling and continue text-only Confluence ingestion; do not restore overlapping schedules.

### Stage 4 — reassess module depth

Use the deletion test after the behavior is stable. Extract response mapping if a second representation exists. Extract an ingestion helper only when deleting it would duplicate the same policy in at least two callers. Preserve source adapters and existing external-boundary ports.

Gate: the proposed interface is smaller than the knowledge it hides, has at least two callers or materially improves the one workflow's test surface, and removes duplicated invariant logic. Rollback: inline a pure helper; no persisted data or deployment resource should depend on this refactor.

## Alternatives deliberately left open

- **True query replay:** a DynamoDB execution record can coalesce concurrent calls and replay a completed response. It needs a TTL, query-fingerprint mismatch behavior, an in-progress response policy, result size limits, and recovery for crash-after-model/before-save. Adopt it only if client retries are common enough to justify persistent state.
- **Async query workflow:** SQS/Step Functions can give stronger retry control, but changes the synchronous `/query` contract and UI. It is disproportionate for the current pilot unless model latency/reliability data forces it.
- **Schedule separation by time:** moving BDA after 07:00 is a low-effort mitigation because the main workflow has a four-hour timeout, but manual executions and overruns still race. Use it only as a temporary operational control while BDA remains disabled.
- **Full ingestion reconciliation:** listing the owned S3 prefixes and rebuilding manifest ownership can recover corrupt state. This is valuable as an operator tool, but should be explicit and separately tested; it must not run implicitly on every sync.

## Verification performed for this review

- Git facts: `origin` is GitHub; branch `main`; only `.gitlab-ci.yml` is tracked among common CI workflow locations; worktree had only the pre-existing untracked `.claude/` directory.
- Targeted TypeScript tests: 3 files, 32 tests passed (`router`, serving handler, Dynamo cost guard).
- Targeted Python tests: 53 tests passed after running from `ingestion/`; the suite logs and accepts corrupt GitLab manifest as empty, confirming the behavior under challenge.
- No deployment, AWS call, package installation, or repository edit was performed.
