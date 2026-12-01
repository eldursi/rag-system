# 10 — Pin the CDK-Python timing facts

Status: ready-for-agent
Blocked by: none
Spec: ../spec.md (Rules, Verification)

## What to build
- `sync-steps.ts:157-159` builds the `BatchTimedOut` result from the `exportBatch.out` keys in the contract, not from hand-written fields.
- 1 bound test checks 2 things:
  - `batchBudgetSeconds` equals `exporterLambdaTimeout / 2`.
  - 200 documents at the GitLab `callsPerMinute`, and `COMPARE_MAX_PATHS`, fit in the batch budget.
- Delete the stale `__pycache__` files for removed modules. Git ignores them, so this only tidies the working copy.

## Done when
- The new tests above fail first for the intended reason, then pass.
- The 4 green-checkpoint commands exit 0; counts only rise, except tests replaced at the new interface.
- Infra tickets: the template-equality diff (spec Verification 3) shows no resource or logical-ID change beyond the ones named here.
- A `docs/decision-log.md` entry records the change.

## Comments
