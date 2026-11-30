# 89 — Rename the stops: Spend stop, Budget watcher, Content pause

Status: ready-for-agent
Blocked by: none
Plan row: none (owner decision D-215, 2026-11-30)
Spec: ../spec.md

## Problem
The glossary names the 2 stops **Spend stop** and **Content pause**, and the Lambda that sets the Spend stop
the **Budget watcher** (D-215). The code says kill switch, circuit breaker, urgent withdrawal pause, operator
pause and freshness pause. The owner chose to rename everything, also the stored keys and the API error codes.

## Where
- `grep -rniE "kill[-_ ]?switch|killswitch|circuit[-_ ]?breaker|breaker|withdrawal|operator pause|freshness[-_ ]?(pause|gate|control)" src infra frontend/packages scripts tests contracts docs/RUNBOOK.md --exclude-dir=node_modules`
- Stored keys: `CostTable` `pk=killswitch`, `FreshnessTable` `pk=pause`. API error codes: `cost/kill-switch`,
  `freshness/paused` (`src/core/errors/errors.ts`, `statusForError`, `contracts/`, the chat UI error texts).
- `infra/lambdas/circuit-breaker/`, `infra/constructs/cost-control-construct.ts`, the alarms
  `CostControlKillSwitchEngagedAlarm`, `CostControlCircuitBreakerErrorsAlarm`, `CostControlBreakerUnrecognisedAlarm`,
  the log event `RAG_BREAKER_UNRECOGNISED`, the script `pnpm run freshness:control`.

## Care
- **A renamed key silently clears an active stop.** `docs/RUNBOOK.md` warns about this for table replacement.
  Read both the old and the new key for 1 release (a stop is set if either is set), and write only the new one.
  Remove the old-key read in a later release, after checking that no old item exists.
- **Error codes:** the Backstage plugin and the standalone page must accept the new codes before the API sends
  them. Ship the frontend first (accept both), then the API.
- Alarm renames replace the alarms: update `docs/RUNBOOK.md` rows and `tests/fitness/alarm-names.fitness.test.ts`
  together (D-114, D-115). Do not change table logical IDs.

## Done when
- [ ] The grep above finds only the 1-release compatibility read and history notes.
- [ ] A test proves that an old `pk=killswitch` or `pk=pause` item still stops answering.
- [ ] Green checkpoint and the frontend line pass; test counts recorded.
- [ ] `docs/RUNBOOK.md` and `DEPLOYER.md` use the new names; a decision-log entry records the 2-release plan.

## Comments
