# 03 — Infra stops importing `src/implementations`

Status: ready-for-agent
Blocked by: 02
Spec: ../spec.md (Rules, Verification)

## What to build
- Move these shared constants into pure `contracts/` modules:
  - `SESSION_HEADER` and `USER_HEADER` into `contracts/http-headers.ts`
  - `RERANK_REGION`, `SPEND_STOP_KEY`, `NOTIFY_CAP_KEY_PREFIX`, `EMBEDDING_DIMENSIONS` and `TEXT_KEY` into `contracts/runtime-constants.ts`
- The implementations import them from there. Point `one-home-constants.test.ts` at the new homes.
- **Test:** extend `no-aws-in-core.architecture.test.ts` with a rule: non-test `infra/**` files import nothing from `src/implementations`. The only exception is the `ENTRY` path string. Type-only imports from `src/modules` and `src/core` stay allowed.

## Done when
- The new tests above fail first for the intended reason, then pass.
- The 4 green-checkpoint commands exit 0; counts only rise, except tests replaced at the new interface.
- Infra tickets: the template-equality diff (spec Verification 3) shows no resource or logical-ID change beyond the ones named here.
- A `docs/decision-log.md` entry records the change.

## Comments
