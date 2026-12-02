# 05 — Configurable concurrency, rate budgets and durable Retry-After waits

Status: ready-for-human
Blocked by: 04
Spec: ../spec.md (sections 3.4, 3.5, 6, 9.2, 9.7)

## What to build
Per-source settings: `requestsPerMinute` (GitLab 200, Confluence 300, provisional), `concurrency`
(default 1, maximum 40), `maxWaitSeconds`. Each worker paces at `requestsPerMinute / concurrency`.
`Retry-After` in both forms; long waits return `wait` and the item runs a `Wait` state. Reserved
concurrency = `concurrency`. The source mock gains a 429 switch and a latency switch.

## Done when
- [ ] Mock 429 with `Retry-After: 900` → progress saved, durable wait, resume (F5).
- [ ] `Retry-After` over `maxWaitSeconds` → scope `incomplete` (F6).
- [ ] Concurrency 1, 3 and 5 give identical corpus objects, checkpoints and exact rows (mock).
- [ ] Synth fails for `concurrency` > 40.
- [ ] `RAG_INGEST_SCOPE_DONE` logs the rate-limit remaining headers.
- [ ] `DEPLOYER.md` lists the settings as provisional and unmeasured.
- [ ] Concurrency 1, 3 and 5 with failure injection (1 scope fails, 1 scope 429s): independent scopes
      complete, the failed one recovers in the next run, and the end state equals concurrency 1.
- [ ] Throughput numbers stay provisional: no figure is written as measured.
- [ ] Green checkpoint; dev deploy with the mock, schedules disabled.

## Comments
- 2026-12-02 (Claude): Code done: sourceExport settings, Retry-After wait, mock 429 and latency switches, concurrency 1/3/5 unit test. Left: mock runs at concurrency 1, 3 and 5. Not committed.
- 2026-12-02 (Claude): audited against Done when: `.claude/reports/2026-12-02-resumable-export-ticket-audit.md`. Live items remain for the owner.
