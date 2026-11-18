# 65 — Point-in-time recovery on the tables that cannot be rebuilt

Status: done
Blocked by: none
Plan row: AWS best-practices check 2026-11-18 (`docs/aws-best-practices-2026-11-18.md`), section 4 item 4; row REL09
Spec: ../spec.md (Implementation Decisions)

## What to build
Point-in-time recovery (PITR) makes DynamoDB keep a continuous backup for 35 days, so a table can
be restored to any second in that window. Live on 2026-11-18 it was `DISABLED` on all 4 tables.
Turn it on in production for the tables whose rows cannot be rebuilt from GitLab or Confluence.

## Done when
- [x] `FeedbackTable` and `FreshnessTable` synthesize `PointInTimeRecoverySpecification.PointInTimeRecoveryEnabled: true` in production, pinned by `tests/production-data-protection.test.ts`.
- [x] Dev stays without PITR, pinned by the same test.
- [x] Decision-log entry D-115 with the cost.

## Comments
- 2026-11-18: done with [D-115](../../../docs/decision-log.md). Per table:
  - `FeedbackTable` (`infra/retrieval-stack.ts`): on. User verdicts exist nowhere else.
  - `FreshnessTable` (`infra/ingestion-stack.ts`): on. It holds the latched withdrawal pause, the
    source watermarks and the leases. Losing the pause re-opens answers on withdrawn content.
  - `CostTable` (`infra/retrieval-stack.ts`): off. Its counter resets each UTC day, and the
    runbook sets the kill-switch item again with 1 command.
  - `ExactIndexTable` (`infra/ingestion-stack.ts`): off. The next sync writes every row again.
  - Production only: the flag follows `removalPolicy === RETAIN`, the switch the other production
    protections use. Dev tables are disposable by design.
  - Deviation: the request said the tables live in `infra/constructs/*.ts`. They are created in
    the 2 stack files, so the change is there.
  - Test: `tests/production-data-protection.test.ts` failed first (PITR `false` on both tables in
    production), then passed: 6 tests.
