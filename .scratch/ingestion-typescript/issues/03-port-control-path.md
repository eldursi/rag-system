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
- [ ] Green checkpoint, all 4, with test counts.

## Test seam
Vitest with fake DynamoDB, SFN, Bedrock and CloudWatch clients (`aws-sdk-client-mock` is NOT added:
hand-written fakes, as `ingestion/tests/support/` does today).

## Comments
