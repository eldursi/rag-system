# 04 — Guardrails construct (after T2)

Status: ready-for-agent
Blocked by: 02
Spec: ../spec.md (Rules, Verification)

## What to build
- New `infra/constructs/query-guardrails-construct.ts`. It owns:
  - `GuardrailTier` and its parser, which becomes a settings row from T2, so `deployment-config.ts` stops importing a construct
  - the 2 guardrails, their versions and the fingerprint (`query-api-construct.ts:46-80`, `173-247`)
  - a `grantApply(fn)` method
- `QueryApiConstruct` takes `guardrails` as a prop. It keeps the Lambda, the env from T2, the API and the alarms.
- Guardrail runtime behaviour stays configuration only; `finalise` is still the only gate.
- **Tests:**
  - `guardrail-version.architecture.test.ts` and `query-api-iam.architecture.test.ts` pass unchanged.
  - The template-equality check (see Verification) shows the same logical IDs, so no guardrail is replaced.

## Done when
- The new tests above fail first for the intended reason, then pass.
- The 4 green-checkpoint commands exit 0; counts only rise, except tests replaced at the new interface.
- Infra tickets: the template-equality diff (spec Verification 3) shows no resource or logical-ID change beyond the ones named here.
- A `docs/decision-log.md` entry records the change.

## Comments
