# 14 - Infra changes

Status: ready-for-agent
Blocked by: 12, 13
Spec: ../spec.md (sections 2.9, 2.10, 2.11, 3 RQ-42, RQ-109; DR-12; LD-4)

## What to build
The infra work for the 6 Node.js 24 Lambdas stays (`ingestionFunction`, `CONTROL_RETRY` with `TRANSIENT_ERROR_NAME`). Change only this:
- `import-source-construct.ts`:
  - Run cleanup only after a clean Map. Add a `Choice` right after the Map: any child with `status = 'unsafe'` goes to the failure path (mark draining, drain, release, notify) and cleanup does not run. Today cleanup runs first and the check follows (DR-12).
  - Remove `cleanup.unrepaired` from `VALID` and from the `Choice` that reads it, and the `UnrepairedClaims` error. The cleanup result is `{status: "done" | "more", deferred}`. Keep the `more` loop (cleanup again at once).
  - **Deferred scopes block indexing:** after the loop ends on `done`, `deferred > 0` goes to the failure path with the error name `CleanupDeferred` (mark draining, drain, release, notify, `ImportFailed`). Only `done` with `deferred = 0` reaches `SendIndexRequest`. A `deferred` that is not a count is an invalid result. Keep `ListingUnavailable` (all scopes unreadable) and `InvalidImportResult`.
- `cleanup-source-construct.ts` and `source-import-construct.ts`: check the IAM against the new calls. The importer needs `GetObject`, `PutObject`, `DeleteObject` on its corpus prefix and its state prefix (conditional writes need no extra action). Cleanup needs `ListBucket` with a prefix condition, `GetObject`, `PutObject` (it takes a lease) and `DeleteObject` on both prefixes. `HeadObject` needs `GetObject`. Without `ListBucket` a missing key answers 403, not 404: confirm the importer role has it (the grant helper gives it bucket-wide). Make no wider grant.
- Pin SSE-S3 on the corpus bucket in an architecture or synth test (`BucketEncryption.S3_MANAGED`, versioned). The comment names the ETag = MD5 facts (spec 2.8).
- `index-source-construct.ts`: drop the Python-era source package exclusions from the index Lambda asset if they are still there (RQ-109).
- Alarm text and names: the importer errors alarm text in the RUNBOOK names `ScopeOwned` (LD-4). Ticket 18 writes the RUNBOOK; this ticket changes any alarm description in code and `alarm-names.architecture.test.ts` if a description names `CheckpointOwned`.
- No new environment variable. If the builder finds a need, stop and ask.
- Keep the D-267 step-time synth rule unchanged (LD-6).
- Update the tests that pin these: `sync-machines.architecture.test.ts`, `source-record`, `ingestion-engine-synth`, `export-allowlist-synth`, `index-source-construct.test.ts`. Use the ASL simulator (`tests/support/asl-simulator.ts`) for the ImportSource check: a Map with `complete`, `failed DocumentReadFailed` and `unsafe` children, and a cleanup `done`.
- Run `cdk diff` through `./scripts/deploy-dev.sh` (preview, no `--deploy`) and paste the diff summary in Comments.

Failing tests first: **with 1 `unsafe` child the simulator never enters the cleanup state** and ends in the failure path; with no `unsafe` child cleanup runs and `{status: "done", deferred: 0}` reaches `SendIndexRequest`; **`{status: "done", deferred: 1}` never reaches `SendIndexRequest` (no queue message, no index request) and ends `ImportFailed` with `CleanupDeferred` in the notification**; a cleanup that answers `more` twice and then `done` loops and then proceeds; a cleanup result with no `status` is invalid; the bucket is SSE-S3 and versioned; no `UnrepairedClaims` string in any definition.

## Done when
- [ ] The failing tests exist, failed for the right reason, and pass.
- [ ] The ASL simulator run shows the 3 cleanup outcomes: `more` loops, `done` with 0 deferred indexes, `done` with deferred fails with `CleanupDeferred`.
- [ ] The `cdk diff` has only the changes listed above. Anything else has a reason in Comments.
- [ ] No IAM statement is wider than before, except the cleanup `PutObject` on the state prefix (state it in Comments).
- [ ] Green checkpoint with test counts.

## Test seam
Synth tests, ASL simulator, architecture tests.

## Comments
- From ticket 13 (2026-12-03): the cleanup handler now returns `{status, deferred}` with no `unrepaired`, so the ImportSource machine of today would call the result invalid until this ticket lands. Cleanup calls: `ListObjectsV2` on `ingestion-state/<source>/` and `<source>/<scope>/`, `GetObject` and `PutObject` (lease) and `DeleteObject` with `If-Match` on the state prefix, `DeleteObjects` (action `s3:DeleteObject`) on the corpus prefix. It no longer touches the old checkpoint or saved-listing objects.
- From ticket 09 (2026-12-03): the K3 call (10,000-document state, 3.4 MB) peaked at about 99 MB `heapUsed` and 262 MB RSS under `--max-old-space-size=300`, so 512 MB is enough for the import Lambdas at that size. 100,000 documents (about 34 MB) would need a re-measure (K3). The Lambda timeout must allow for the state I/O: about 1 to 2 s per batch of 25 documents at 10,000 documents.

- From ticket 12 (2026-12-03): the importer handlers now run the scope run. Needs for the IAM check: the importer calls `GetObject` (also for `HeadObject`), `PutObject` and `DeleteObject` with `If-Match` on `<source>/<scope>/...` and `ingestion-state/<source>/<scope>.json`, and needs `ListBucket` so a missing key answers 404, not 403. It no longer uses the old checkpoint or saved-listing objects. DynamoDB: `GetItem` on `lock#<source>` (before every state write) and on `source#<source>` (last good sync, now only after a failed listing). Secrets Manager: 1 `GetSecretValue` per call. Environment variables are the same as before (`S3_BUCKET`, `SOURCE_NAME`, `SYSTEM_STATE_TABLE_NAME`, `REQUESTS_PER_MINUTE`, `CONCURRENCY`, the base URL and the secret ARN per source, `AWS_REGION`, `LAMBDA_TASK_ROOT`). No new variable.
- From ticket 12: the worker still answers only `more`, `retry`, `complete`, `failed`. `ScopeOwned`, `CorpusWriteRefused`, `LockLost`, `StateCorruptError` and `ImportRequestInvalid` leave the Lambda as thrown errors with that `name`; the child's Catch in `import-batch-steps.ts` already returns `unsafe` with the name. `sync-protocol.contract.json` needs no change. Check that no retry rule in the machine repeats a call after one of these errors (only `IMPORT_THROTTLE_RETRY`).

- From the lead (2026-12-03, after ticket 12): ticket 12 lets `ScopeOwned`, `CorpusWriteRefused`, `LockLost` and `StateCorruptError` propagate by name and relies on the ImportSource child Catch to map any error to `unsafe`. Pin this with the ASL simulator: each of the 4 error names ends the child `unsafe`, with no machine Retry that repeats the call.
