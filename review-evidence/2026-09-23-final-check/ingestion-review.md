# Final ingestion correctness review (`73a4189..c7da632`)

Scope: read-only review of GitLab/Confluence state handling, text-only operation, Exact Match evidence migration, snapshot watermarking, and sync overlap. I did not edit the repository, install anything, call AWS, or run the broad suites. Findings below exclude the explicitly deferred attachment/BDA lifecycle and destination-only proof.

## Findings

### High — A failed GitLab file fetch can still refresh the source watermark indefinitely

**Locations:** `ingestion/gitlab_export/gitlab_client.py:117-122,139-152`; `ingestion/gitlab_export/sync.py:34-39,65-77`; `ingestion/gitlab_export/handler.py:55-74`; `infra/constructs/sync-workflow-construct.ts:133-140,154-182`.

**Trigger and impact:** When GitLab tree enumeration succeeds but one Markdown file GET fails or returns malformed content, `_fetch_doc()` returns `None` while the path remains in `seen_keys`. That is correct for deletion safety, but `run_sync()` reports a normal success, preserves the old S3 object/exact row, and unconditionally allows the workflow to start an ingestion job. Bedrock sees the preserved old object, so its job can complete with `NumberOfDocumentsFailed = 0`; the workflow then stores the current `snapshotCapturedAt`. Repeated per-file failures can therefore keep arbitrarily old, removed, or newly deprecated source content "fresh" forever, so the 28-hour gate never pauses queries.

**Minimal fix:** Make source completeness explicit. Either fail the export before any mutations whenever a listed file cannot be fetched, or carry an `incomplete`/failed-fetch count through `SourceListing` and the Lambda result and prevent `MarkFresh` unless it is zero. If partial successful files are still published, the workflow may index them, but must fail/alert and leave the prior watermark unchanged.

**Local proof:** An in-memory run with a prior document and a subsequent `FakeGitLab([], extra_seen=(key,))` returned `SyncResult(... ingest_triggered=True)`, preserved `old evidence`, and incremented the KB-sync trigger. This proves the local control flow. No real GitLab error or Bedrock job was exercised.

### High — The overlap guard runs after exporters have already raced on shared state

**Locations:** `infra/constructs/sync-workflow-construct.ts:10-12,115-140,196-215`; `ingestion/gitlab_export/sync.py:34-77`; the equivalent Confluence manifest/object writes are at `ingestion/confluence_export/sync.py:41-49,66-74,102-123`.

**Trigger and impact:** A manual execution can overlap the scheduled execution. Both invoke the exporter before either reaches `StartIngestionJob`, so both can read the same manifest and concurrently write S3, Exact Match rows, and the manifest. `ConflictException` only protects the later Bedrock start, not those mutations. If an older/slow export reaches its writes after a newer/fast export, it can overwrite the newer body, exact evidence, and manifest. It can also start a second job after the newer job has completed, so both workflows may succeed and the older snapshot becomes the final indexed/watermarked state. This contradicts the board's P6a claim that overlap conflicts fail safely and permits evidence rollback.

**Minimal fix:** Acquire a workflow-wide conditional lease/lock before invoking the first exporter, with owner and expiry tied to the Step Functions execution, and release it on every terminal path. A conditional monotonic watermark write is useful defense in depth, but it does not protect S3/manifests/exact rows and is not sufficient by itself.

**Local proof:** A deterministic two-thread in-memory run paused older execution A at its first object write, completed newer execution B, then resumed A. Both `run_sync()` calls succeeded; final S3 body, manifest commit, and exact row were all A's older version. The additional Step Functions ordering needed for both Bedrock jobs to succeed is code-grounded but was not live-tested.

### High — Existing Exact Match rows never migrate to evidence version 1

**Locations:** `ingestion/gitlab_export/manifest.py:85-90`; `ingestion/gitlab_export/aws_adapters.py:45-67`; `src/adapters/dynamo/dynamo-exact-lookup.ts:95-106`; deployment status acknowledgment at `docs/PROJECT-PLAN.md:19`.

**Trigger and impact:** The deployed/baseline writer created unversioned title-only rows, while the new reader rejects every unversioned row. The manifest already used version 2 before this change and records only identifier ownership and body/sidecar hashes. On the first sync after upgrade, an unchanged live document has the identifier in `prior_keys` and neither body nor sidecar changed, so `_plan_identifiers()` emits no put. A normal source sync or Bedrock re-index therefore cannot add `exactEvidenceVersion: 1`; existing identifier queries keep returning `lookup/backend-unavailable` until the document changes or operators perform an undocumented destructive/reconciliation step.

This finding is limited to an existing table/manifest populated by the old writer. A fresh account's first source sync writes versioned rows and does not encounter this migration path.

**Minimal fix:** Version the Exact Match projection in manifest state and treat missing/old projection versions as dirty, forcing every eligible identifier row to be rewritten once. Deploy/run that writer migration and verify all rows before enabling the strict reader (or temporarily treat legacy rows as non-answerable misses with observable migration telemetry).

**Local proof:** I constructed a baseline-compatible manifest entry for an unchanged eligible document. Current `plan_sync()` reported `identifier_puts=[]`, `changed=False`, while retaining the identifier in `indexed_identifiers`. The reader rejection is directly covered by its code/test. No existing DynamoDB table was queried.

## Reviewed with no additional concrete finding

The explicit Confluence text-only switch avoids attachment list/download calls, retains prior attachment ownership, removes attachment-prefix IAM when disabled, and omits the BDA construct. I found no additional non-deferred regression there. GitLab corrupt-manifest handling now fails before source listing or mutations for the malformed cases it validates. Snapshot timestamps are taken before source enumeration and the freshness reader rejects malformed/future/stale records; the findings above concern completeness and concurrency rather than timestamp parsing.
