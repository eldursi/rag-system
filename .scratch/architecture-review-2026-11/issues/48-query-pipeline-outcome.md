# 48 — One Query pipeline, one outcome, two projections

Status: done
Blocked by: 43, 37, 11
Plan row: R26 (shape)
Spec: ../spec.md

## What to build
Today `RouteOutcome` carries fields that exist only for the audit write (`degraded`, `degradationKind`, `retrievedPassages`, `liveDegraded`; `router.ts:30-49`), the handler calls `classify()` again on the timeout and unexpected-error paths (`handler.ts:187, 230`) and builds the audit record field by field (`handler.ts:280-303`), and rejected requests are audited in the Lambda adapter with the opposite failure policy (`lambda-handler.ts:100-112` best effort vs `handler.ts:304-309` fail closed). Make the router a pipeline module (freshness gate → cost guard → exact lookup → generate → Answer policy) that returns one outcome record; the HTTP response and the audit record are two projections of it in the serving module; rejected requests go through the same projection. State the audit failure policy once: answered requests fail closed (no audit, no answer), rejected requests best effort.

## Done when
- [ ] `classify()` runs once per request (test).
- [ ] One function builds the audit record from the outcome; one builds the response (tests at `handleQuery`).
- [ ] Rejected and answered requests share the audit projection; the failure policy per kind is tested.
- [ ] Router and handler behaviour tests pass at the `handleQuery` seam.
- [ ] The ADR that supersedes ADR-0009 (ticket 11) states this audit policy per request kind, replacing ADR-0009's "every request logged" wording.
- [ ] Green checkpoint: `pnpm run check` (`npm run check` until ticket 00c is done), both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Query behaviour (`handleQuery` with fakes).

## Notes
From the 2026-11-18 architecture review, candidate 2 (strong). Tickets 09 (`index`), 22 (retrieval trace) and 43 (`related`) each add one field; after this ticket each is one edit.

## Comments

- 2026-11-18 (implementer, D-69): `Router.run(query, signal?)` classifies once and never throws (timeout and
  unexpected rejection become typed outcomes with the tier). `handler.ts` has `toResponse` and
  `toAuditRecord` (both request kinds) and `AUDIT_FAILURE_POLICY`; `lambda-handler.ts` audits rejections
  through `auditRejected`. A thrown audit write now also fails closed (was an escaping throw).
  `Router.route()`/`routeWithMetadata()` removed; the dead `degraded`/`degradationKind` audit fields
  removed. Router tests moved to the `handleQuery` seam (16 → 11; 5 duplicated handler tests dropped);
  handler +4 tests, lambda-handler +1. Class and file names kept (`Router`, `router.ts`) so ticket 47's
  merge into `router.ts`/`compose.ts` stays small. Contract unchanged (no field moved). ADR-0019 already
  stated the split; amended to say it replaces "every request logged" and covers routed errors.
  Counts: vitest 628 passed + 1 failed + 1 todo in 76 files (the failure is `tests/toolchain-pnpm.test.ts`
  on `tests/block-non-dev-deploy-hook.test.ts`, untouched here; the checkpoint-2 "+fix" is not in this
  base); eval gate 16/16; synth ok; ingestion 254 OK; mkdocs strict clean; eval suite not run (guard).
