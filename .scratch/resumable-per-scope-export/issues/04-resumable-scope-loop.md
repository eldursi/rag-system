# 04 — Resumable scope loop; remove weighted batching

Status: ready-for-human
Blocked by: 01, 03
Spec: ../spec.md (sections 2.2, 3.6, 5, 9.2, 9.7)

## What to build
The Map runs over scopes. `ExportGitLabScope` and `ExportConfluenceScope` each do 1 thing: bounded work on
1 scope, then `done`, `more` or `wait`. The listing saves its continuation in the checkpoint. The item loops
until `done` or `maxRoundsPerScope`. Remove `plan_batches`, the contract weights, the 450 s budget, the
`acquire`/`summarise`/`release` actions and planning inside `acquire`.

## Done when
- [ ] A mock scope larger than 1 call completes over several calls (F4).
- [ ] Round cap reached → scope `incomplete`, progress kept, next run resumes.
- [ ] A paused listing writes no removal markers (F9).
- [ ] Synth test: history bound for the configured allowlist ≤ 20,000 events, with events per round
      measured from a mock execution history (F16). The estimated total parent state stays within 200,000 bytes,
      including long scope names, JSON escaping, large counts and fixed workflow data.
- [ ] Each exporter package holds only its own code and `common/`.
- [ ] The history bound is the worst case: rounds, retry events per round, cleanup rounds and waits
      (spec 9.7). The time bound (worst rounds x 960 s / concurrency + waits) fits the 24 h timeout.
- [ ] 3 executions over 1 scope that needs 2.5 executions of rounds: it completes in the 3rd, with the
      same corpus, checkpoint and rows as 1 long run.
- [ ] A failed item drains before release (spec 9.2), tested with 1 failing and 2 running items.
- [ ] Green checkpoint; dev deploy with the mock.

## Comments
- 2026-12-02 (Claude): Code done: scope loop with round cap (off-by-one fixed), all behaviour tests on the scope path, export_batch removed. Listing re-lists per call; no page-token continuation (D-260). Left: events per round from a dev history. Not committed.
- 2026-12-02 (Claude): audited against Done when: `.claude/reports/2026-12-02-resumable-export-ticket-audit.md`. Live items remain for the owner.
