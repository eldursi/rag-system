# 55 — Replay, floods below the cap, and per-caller fairness

Status: needs-info: owner
Blocked by: none
Plan row: adversarial review 2026-11-18 (B1 and H4 follow-ups)
Spec: ../spec.md (Access)

## What to build
The secret-header mode of `apiProtection` (D-95) was built outside this ticket (D-95, ADR-0020). It rejects callers without the header before the cost guard. That closes anonymous exhaustion (B1) but not the cases below, which stay open for a caller that holds the header (the Backstage proxy, or a leaked header). Decide which to build once D-95 is merged and the proxy is the only caller.

- **Replay.** `x-idempotency-key` is correlation only (`src/adapters/serving/lambda-handler.ts:147-153`, `src/adapters/dynamo/dynamo-cost-guard.ts:78-79`): a replayed key spends a new unit, and a client retry after a 504 burns allowance. Options: rename it `x-request-id`; or deduplicate within a short TTL (1 conditional write).
- **Floods below the cap (H4).** At the 20 req/s stage limit (`query-api-construct.ts:37-38`), requests after the cap still pay a consistent `BatchGet`, a 2-item `TransactWriteItems` and an audit write (`router.ts:96-110`); a no-key request with 4,000 characters audits the full text (`lambda-handler.ts:155`); `/feedback` costs 1 `PutItem` each (`dynamo-feedback.ts:45-57`). Options: WAF rate rule per IP; check the header as the first statement in both handlers; audit 200 characters of a rejected text.
- **`/feedback` shares `/query` concurrency (M3).** Reserved concurrency 20 and the stage throttle are shared (`query-api-construct.ts:35-38`, `entry.ts:15-16`); `traceId` is not checked. Options: own function, or a method throttle of about 2 req/s; accept only `traceId`s found in the audit log before any harvester exists (ADR-0002).
- **Per-caller fairness.** The daily cap is org-wide (one counter, `src/adapters/dynamo/dynamo-cost-guard.ts:78-89`; AGENTS.md rule 6 says no per-team cost logic). With the header on, 1 user can still use all 10 units. `x-rag-user` (D-93, a SHA-256 of the entity ref, sent by the Backstage plugin; the Lambda does not read it yet) can serve for a per-user sub-cap. Owner decision: keep the org-wide counter, or add a per-user limit.
- **Attribution (L6).** Behind the proxy every audit record carries the proxy's IP (`lambda-handler.ts:108`); log `x-rag-user` as the caller hint.
- **Alarm on 429s.** A 429 is a 4xx, so `Api5xxAlarm` never fires on a cap closure; D-94 added `CapReachedAlarm`. Check whether a flood that stays below the cap needs its own alarm.

## Done when
- [ ] Owner answers the questions below and marks each option build or won't-build in Comments.
- [ ] Each built option has a failing test first, then the change.
- [ ] `docs/system/failure-modes.md` rows S2, S6, C5 and Q5.5 name the result.
- [ ] Green checkpoint, with counts recorded.

## Test seam
Query Lambda handler tests (`src/adapters/serving/lambda-handler.test.ts`), cost guard tests, and the query-api fitness test for infra changes.

## Notes
Questions for the owner: (1) is a per-user sub-cap wanted, or is the org-wide counter the policy? (2) Is a WAF acceptable on cost (about USD 5 a month for a web ACL plus rules; [VERIFY] current price)? (3) Is a replay of the same `x-idempotency-key` a charge or a no-op?

## Comments
- 2026-11-18 (consistency lint row 1.20): `Blocked by: 52` changed to `Blocked by: none`. Ticket 52 is done. Alternatives: keep the line as a record (rejected: AGENTS.md says a ticket is picked when its `Blocked by` tickets are done, so a stale line hides or misstates work), or change Status (rejected: the build state did not change).
- 2026-11-18 (consistency lint row 1.24): "is being built" changed to "was built" (D-95, ADR-0020 built the secret-header mode).
