# 03 — Port the control path: lock, acceptance, finalisation, consumer

Status: ready-for-agent
Blocked by: 02
Spec: ../spec.md (sections 3 F11-F14, 5 R1 R2 R3 R6)

## What to build
`ingestion/aws/`: the source lock (`acquireImport`, `takeOver`, `commit`, `release`, `holder`,
`lastSnapshot`) on `@aws-sdk/lib-dynamodb`, the inspections (DescribeExecution; GetIngestionJob,
else ListIngestionJobs of the active jobs), and the freshness metric. `ingestion/core/`: the 5-key
index request check and the execution name. `ingestion/handlers/`: `accept-index-request.ts`,
`finalise-index.ts`, `index-consumer.ts`, the only `process.env` readers of this path.

Error classes that reach Step Functions set an explicit `name` (`LockLost`, `SourceLocked`,
`CommitSuperseded`, `InspectionFailed`, `RequestRejected`). A transient AWS SDK error must still be
retried by `CONTROL_RETRY` (R1): wrap it as a named error, and ticket 05 puts that name in the list.

Add `@aws-sdk/client-sfn`, `client-bedrock-agent` and `client-cloudwatch` (D3).

## Done when
- [ ] TypeScript twins of `test_source_lock`, `test_source_record`, `test_scheduled_ownership`,
      `test_accept_index_request`, `test_finalise_index`, `test_index_consumer`, `test_contract`.
- [ ] `commit` has a test per branch: landed; retry of a landed commit; superseded
      (`CancellationReasons[0]`); lock lost; lock taken by a new run (R3).
- [ ] The commit item and the lock item equal the example items in
      `contracts/source-record.contract.json`.
- [ ] A throttled DynamoDB or Bedrock call in acceptance and finalisation throws the named
      transient error (R1).
- [ ] Every finalisation outcome of `finalise_index/handler.py` has a test: indexed, superseded,
      released (startRejected, jobFailed, documentsFailed, importIncomplete), retained
      (unreadableStatus, uncertainStart, activeJob, inspectionFailed).
- [ ] Fakes throw the real SDK v3 error classes (`ConditionalCheckFailedException`,
      `TransactionCanceledException` with `CancellationReasons`, `ExecutionAlreadyExists`,
      `ResourceNotFoundException`, `ThrottlingException`), built with their constructors, never
      plain objects shaped like what the code expects.
- [ ] Opt-in live suite `ingestion/tests/live/lock.live.test.ts` (runs only with
      `RAG_LIVE_TABLE=<dev SystemStateTable name>`; skipped otherwise): acquire, take over, commit
      landed, commit retried, commit superseded, lock lost, release, against the dev table, on a
      test-only source name. Results recorded in Comments with the date.
- [ ] Python decision oracle for the control path: `ingestion/oracle/gen_control_oracle.py` runs the
      Python lock, acceptance, finalisation and consumer over fake tables and writes
      `ingestion/fixtures/oracle/control.json` (outcome, items written, conditions used, error name).
      A Vitest test expects the same decisions from the TypeScript. Deliberate differences carry a
      `tsDiffers` reason.
- [ ] Hand mutation checks, each recorded as `mutation | test that failed`: release condition,
      take-over condition, commit Put condition (`snapshotCapturedAt <=`), `CancellationReasons[0]`
      index, safe-recovery time check (expiry plus drain), active-job check, the 5-key request check,
      the definitive start-error list. A surviving mutation gets a new test.
- [ ] Coverage of the control path at least 90 % lines and branches (`pnpm run
      test:coverage:ingestion`).
- [ ] Green checkpoint, all 4, with test counts.

## Test seam
Vitest with fake DynamoDB, SFN, Bedrock and CloudWatch clients (`aws-sdk-client-mock` is NOT added:
hand-written fakes, as `ingestion/tests/support/` does today).

## Comments
