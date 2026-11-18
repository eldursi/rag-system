# Design 69 (Shape C): combined review, 2026-11-18

Three independent reviews of `design-69-sync-shape-c.md`; full reports in `.claude/reports/design-69-review-{aws,architecture,resiliency}-2026-11-18.md`.

| Axis | Verdict | Blocker | High | Medium | Low |
|---|---|---|---|---|---|
| AWS best practice (every point tied to an AWS doc line) | approve with changes | 0 | 1 | 5 | 8 |
| Clean code and architecture | approve with changes | 0 | 4 hard | 8 judgement | - |
| Resiliency (27 cases walked; 3 better, 16 same, 8 worse than today) | approve with changes | 0 | 1 | 4 | 13 |

## Verdict: approve with changes. Nothing blocks the shape; 11 changes go into the design before anyone builds.

### Must change before build (High and the hard architecture findings)
1. Guard every result field AWS does not promise with `IsPresent` (`IngestionJobId`, `IngestionJobSummaries`): a missing field ends the run with `States.Runtime`, which no catch takes, and holds every lease for 4 h. (AWS H1, resiliency S15)
2. The KB slot check must not be a hard dependency: on any error from `ListIngestionJobs`, continue to `StartIngestionJob` and let the conflict retry do its job. (resiliency S15)
3. The ingestion input carries the source name, and the exporter Lambda refuses a mismatch between the source and its own `SOURCE_NAME`; the input document gets a version field and a length check (`AnyFailed?` guarded by `IsPresent`). (architecture H1, H4; resiliency S18)
4. Drop the "re-run IngestAll by hand with a saved input" feature: with the same clientToken Bedrock ignores the start, the commit takes its idempotent path and the watermark resets the freshness alarm with no new data. Nobody asked for it; a manual re-index is a runbook action that starts a fresh ExportAll. (architecture, AWS H1, resiliency S17)
5. Rename to the glossary: no `ReleaseLock*`, no `IngestedPartial`, no `ExportComplete` as a success state, "Knowledge Base" in prose; add "outcome", "usable", "slot" to `CONTEXT.md`. (architecture H2, H3)

### Change before build (Medium)
6. In each export branch, give the SNS task a retry and a catch, and end the Parallel catch in `ExportFailed` without releasing leases: a failing branch must not delete the lease of an exporter that is still writing. (AWS M1, resiliency S19)
7. When the ingestion start finds the execution name already taken by another execution, release the leases and alert. (AWS M2, resiliency S16)
8. The job poll loop gets its own counter and `StopIngestionJob` on give-up; the slot wait bound is written as about 61 minutes per source, not 30. (AWS M3, resiliency L)
9. SNS tasks inside the Map get retry and catch, so one notification failure does not stop the remaining sources. (AWS M4)
10. Add jitter to the conflict and quota retries; keep the throttle retry outside the 0.1 req/s window. (AWS L3, L6)
11. Extract the notify → release → mark-failed path and the retry settings into construct helpers used by both machines; move the D-98 simulator to `tests/support/asl-simulator.ts`; every new fitness test names its rule. (architecture)

### Settled by the reviews (no change needed)
- Map with MaxConcurrency 1 runs items in order, one at a time (AWS doc).
- `StartExecution` with the same name deduplicates while the execution runs; the name is reusable 90 days after it closes.
- The lease split 1 h + 3 h fits the 4 h timeouts (about 44 min of real margin) and the 18 h freshness window.
- `states:StartExecution` on the IngestAll ARN is the right grant for a fire-and-forget start; no DLQ is needed.
- No `release-if-owned` action is needed in `lease.py`: `release` and `commit` already check the owner.

### Live tests still required before build (the docs do not settle them)
- What a busy Knowledge Base returns to `StartIngestionJob` (409 assumed).
- Whether `STOPPING` holds the slot; typical job duration on this corpus.
- How long Bedrock remembers a `clientToken` and what a repeat returns.
- The error name the optimised `states:startExecution` integration raises on a name collision (`TestState`).

### Effort
Architect's estimate 7 days; the 11 changes add about 1 day. Build after the deployer's first real sync (owner decision pending).
