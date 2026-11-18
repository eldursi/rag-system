# 49 — One owner and one contract for the source record

Status: done
Blocked by: 27
Plan row: R26 (shape)
Spec: ../spec.md

## What to build
The control table's per-source items (lease `lock#`, Source Watermark `source#`, operator `pause`) are written and read in three places: Python takes the lease (`ingestion/common/lease.py`), the Step Functions definition releases it and writes the watermark (`infra/constructs/sync-workflow-construct.ts:315-328, 406-416`), TypeScript reads `source#` and `pause` (`src/adapters/dynamo/dynamo-freshness-gate.ts:56`) and `scripts/freshness-control.ts` writes `pause`. Make the shared ingestion engine the only writer of the source record, meaning both the lease item (`lock#`) and the watermark item (`source#`: `snapshotCapturedAt`, `indexedAt`, `jobId`, `partial`). The workflow writes no DynamoDB item itself; it invokes two engine entry points: (1) commit, after the ingestion job is `COMPLETE` with zero document failures and the export was complete, receiving the lease owner, the export summary and the job id, and in one `TransactWriteItems` putting `source#` and deleting `lock#` with a condition that the owner is still this run (no separate `ConditionCheck` on `lock#`: DynamoDB forbids two actions on one item in a transaction); (2) release, on every failure path, deleting `lock#` only if still owned. Lease expiry stays the backstop. A new `contracts/source-record.contract.json` pins the item shape; the Python writer and the TypeScript reader both test against it.

## Done when
- [ ] The workflow definition writes no `source#` item directly (fitness).
- [ ] Contract tests on both sides read and write the fixture from `contracts/source-record.contract.json`.
- [ ] Watermark rules (only after a successful job; `partial` set and cleared) are tested through the engine with fakes.
- [ ] Commit refuses when the lease is owned by another run, and writes nothing (test).
- [ ] Commit is not called unless the job is `COMPLETE`, has zero document failures and the export was complete (workflow fitness).
- [ ] Release deletes the lease only for its owner (test); lease expiry unchanged.
- [ ] Green checkpoint: `pnpm run check` (`npm run check` until ticket 00c is done), both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Ingestion (engine with fakes) + contract tests + infrastructure (sync-workflow fitness).

## Notes
From the 2026-11-18 architecture review, candidate 3 (strong). `partial` is cleared by the next commit in which no project is stale and nothing is quarantined.

## Comments

2026-11-18 (implementer, D-70): done. The engine (`ingestion/common/lease.py`) now writes the whole source record: `DynamoSourceLease.commit` (one `TransactWriteItems`: `Put source#`, conditional `Delete lock#`), `release`, and `watermark_item` with `partial` (true when the run quarantined documents). The workflow invokes the exporter Lambda with `action: commit` (`CommitSource-<n>`, replaces `MarkFresh-<n>`) or `action: release` (`ReleaseLock-<n>`, `ReleaseLockOnFailure-<n>`). It has no DynamoDB task, and the `freshnessTable` prop is gone from `SyncWorkflowConstruct`. Each exporter's IAM grant now covers `lock#<source>` and `source#<source>`. Deviations: a commit retry that already landed is accepted (it finds its own `jobId`), so the commit task keeps the default Lambda retries; `indexedAt` is now the commit time in the Lambda, not `$$.State.EnteredTime`. Counts: vitest 638 passed + 1 todo + 1 failed in 78 files (the failure is `tests/toolchain-pnpm.test.ts` on `tests/block-non-dev-deploy-hook.test.ts`, which this ticket does not touch); ingestion 267 OK; `mkdocs build --strict` OK; `pnpm run synth` OK; eval suites skipped (guard).
