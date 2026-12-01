# 05 — Serving modules validate their own fields

Status: ready-for-agent
Blocked by: 01
Spec: ../spec.md (Rules, Verification)

## What to build
- `handleQuery` takes the decoded body (`unknown`) and owns the text, length and `MAX_QUERY_CHARS` checks, plus the rejected-query audit.
- `handleFeedback(body: unknown, sourceIp)` validates every field. This removes the `as FeedbackVerdict` casts and rejects a non-string comment that is dropped silently today.
- `lambda-handler.ts` keeps only transport: the secret, the origin, the content type, the JSON decode and CORS.
- **Tests:**
  - New module tests: "too long", "non-string comment", "verdict not up/down", all without HTTP.
  - `lambda-handler.test.ts` (29) and `tests/api-protection.test.ts` keep the same status codes and bodies.

## Done when
- The new tests above fail first for the intended reason, then pass.
- The 4 green-checkpoint commands exit 0; counts only rise, except tests replaced at the new interface.
- Infra tickets: the template-equality diff (spec Verification 3) shows no resource or logical-ID change beyond the ones named here.
- A `docs/decision-log.md` entry records the change.

## Comments
