# 06 — IngestSource: native Bedrock steps, visible reconciliation, focused Lambdas

Status: ready-for-human
Blocked by: 01
Spec: ../spec.md (sections 2.3, 4, 9.2, 9.3, 9.4, 9.6)

## What to build
Replace `sync_ingest` with `AcceptIngestionRequest` and `CommitIngestion`. `Reconcile`
(`ListIngestionJobs` + `Choice` on `description`), `StartIngestionJob`, `GetIngestionJob`, release and the
heartbeat become native states. An uncertain start goes back to `Reconcile`. Rename `sync_consumer` to
`ConsumeIngestionRequest`.

## Done when
- [ ] Lost start answer: reconciliation finds the job, no 2nd job (F12, unit test plus mock run).
- [ ] Busy Knowledge Base waits 300 s, then reconciles (F13).
- [ ] Old request after a newer export is refused (F14).
- [ ] No Lambda holds both Bedrock and DynamoDB permissions.
- [ ] Fresh start and unresolved start are separate paths (spec 9.3). An unknown start result never starts
      a 2nd job; after `unresolvedChecks` it checks no active job, releases and notifies `StartUnresolved`.
- [ ] A job of another run that is active → wait, never start beside it.
- [ ] Bedrock errors by class (spec 9.4): throttling retries, quota and conflict wait, unknown result
      reconciles, only validation, access and not-found are permanent.
- [ ] Lock renewal at every poll (native `UpdateItem`, owner condition); a lost lock ends `LockLost`.
- [ ] Spec 9.6 cases: workflow failure after acknowledgement, `ExecutionAlreadyExists` in the consumer,
      lost commit answer, heartbeat failure. 1 test each.
- [ ] Green checkpoint; dev deploy with the mock; ADR-0022 amendment and decision-log entry (after approval).

## Comments
- 2026-12-02 (Claude): Code done: reconcile order fixed (spec 9.3), sync_ingest removed. Left: F12, F13 against a dev Knowledge Base; [VERIFY] BedrockAgent error names. Not committed.
- 2026-12-02 (Claude): audited against Done when: `.claude/reports/2026-12-02-resumable-export-ticket-audit.md`. Live items remain for the owner.
