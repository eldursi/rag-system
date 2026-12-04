# 19 - Switch dev and validate end to end with the source mock

Status: ready-for-agent
Blocked by: 15, 18
Spec: ../spec.md (sections 6 items 7 and 8, 7)

## What to build
Replaces old ticket `ingestion-typescript/07`. Deploy dev with `sourceMock=true` through `./scripts/deploy-dev.sh`. Follow the switch procedure (spec section 7): pause, deploy, empty `gitlab/`, `confluence/`, `ingestion-state/`, delete the `lock#` and `source#` items, 1 sync by hand, resume. Dev account only. Then run every scenario of spec section 6 item 7, using the mock switches of ticket 15.

After the deploy, read `Init Duration` and `Max Memory Used` of the 3 control Lambdas at 128 MB first. Compare all 7 functions with the Python baseline below.

## Done when
- [ ] Each scenario of spec section 6 item 7 has a dated result in Comments: execution ARN, objects written, the alarm or metric seen.
- [ ] The second run with no change writes 0 bodies and 0 metadata files.
- [ ] 3-failure hold-back: runs 1 and 2 end with an incomplete import (no Last complete sync move); run 3 holds the document back, the source commits as `partial`, the held-back alarm and email fire. A success in run 2 (second test) resets the count. A failed listing between failures neither counts nor resets. The next import reads the held-back document once: a success releases it; a failure keeps it with no new alarm. A held-back document fixed by a new commit is released through a compare.
- [ ] Killed importer (short timeout once): the next call logs `RAG_INGEST_RECOVERED`, the run indexes, no `UnrepairedClaims`.
- [ ] Label flip and rename: the label flip writes only the metadata file; the rename removes the old key and writes the new one; the KB job shows the metadata-only count from ticket 01.
- [ ] A removed project: its objects and its state file are gone, and the next KB job removes its vectors. A removal that needs more than 1 cleanup call (many objects) loops and ends `done`. A removed scope with a live foreign lease (start an importer call for it with a long mock latency, then remove it from the allowlist) ends the run in `ImportFailed` with `CleanupDeferred`, with no index request; the next run cleans it.
- [ ] A throttled DynamoDB call in acceptance is retried and the run succeeds (R1 of the old plan).
- [ ] A question through the query API cites a GitLab and a Confluence document.
- [ ] The KB job after the first import has `numberOfDocumentsFailed = 0`.
- [ ] The 20 % comparison below is done and every row passes, or the lead accepts a recorded reason.
- [ ] 1 run against a real public gitlab.com project (no token; a small project with Markdown; record its path): first import, a second run with 0 writes, citations in 1 answer. Remove the project from the dev allowlist after.
- [ ] Known gap recorded: real Confluence is first seen in ticket 20.
- [ ] `docs/decision-log.md` entry with the results.

## The 20 % comparison (defined)
- **Statistics:** per function, the average and the p90 of `@duration` (the baseline table has these), the average `@initDuration` of cold starts, and the maximum of `@maxMemoryUsed`. Also record the p50 for later.
- **Sampling:** Logs Insights over the `REPORT` lines in the function's own log group, with the query of the baseline. Python: the 14 days before 2026-12-03. Node.js: from the deploy until the function has at least 30 invocations (the first import, 2 unchanged runs and the scenarios; if a function has fewer, record all and mark it "small sample").
- **Baseline split, before the deploy:** re-query the Python log groups and split the `REPORT` lines into cold (`@initDuration` present) and warm, and into workload classes by joining each import call's `RAG_INGEST_SCOPE_DONE` line on `@requestId`: unchanged (`written` = 0) and changed or first (`written` > 0). Save the split table in Comments. The Python logs are the only baseline, so do this first.
- **Comparable workload:** the same dev sources (the source mock and the sample corpus), run as 1 first run and then unchanged runs. Judge the import functions per class (unchanged, first). The control Lambdas have 1 workload.
- **Judging:** cold start (average `Init Duration`, and `Duration` of cold calls) and steady state (warm average and p90, per class) are judged separately. Each Node.js figure must be at most 1.2 times the Python figure of the same class. A figure from fewer than 10 calls is recorded and judged by the lead. The 3 control Lambdas at 128 MB are read first for `Init Duration` and `Max Memory Used`; a memory use above 80 % of the size, or an init above 1.2 times, raises the memory size (record the new size and ask the lead).
- Import functions spend most of their time waiting on sources, so also record the call count per run next to the duration.

## Test seam
Live dev account, source mock, public gitlab.com project.

## Comments

### Lead, 2026-12-03: Python baseline before the switch
Dev account, eu-west-1, Python 3.14 Lambdas, Logs Insights over the `REPORT` lines of the 14 days before 2026-12-03 (each function's own
log group). Times in ms; `Init` is the average `Init Duration` of the cold starts. Compare the Node.js values against these (no regression above 20 %).

| Function | Memory MB | Invocations | Avg | p90 | Max | Cold starts | Avg Init | Max memory used MB |
|---|---|---|---|---|---|---|---|---|
| GitLabImportFn | 512 | 73 | 5254 | 7290 | 43670 | 15 | 228 | 199 |
| ConfluenceImportFn | 512 | 2 | 7303 | 12217 | 12217 | 2 | 225 | 103 |
| GitLabImportCleanupFn | 512 | 7 | 2292 | 5988 | 5988 | 6 | 227 | 111 |
| ConfluenceImportCleanupFn | 512 | 2 | 1633 | 1663 | 1663 | 2 | 228 | 101 |
| IndexSourceAcceptFn | 128 | 20 | 2569 | 6679 | 7033 | 7 | 205 | 98 |
| IndexSourceFinaliseFn | 128 | 7 | 5990 | 7147 | 7147 | 6 | 216 | 97 |
| IndexSourceConsumer | 128 | 7 | 6182 | 6416 | 6416 | 7 | 127 | 90 |

Query: `filter @type = "REPORT" | stats count(*), avg(@duration), pct(@duration, 90), max(@duration), avg(@initDuration), count(@initDuration), max(@maxMemoryUsed/1000/1000)`.
Note: the control Lambdas run at 128 MB. A 2.5 to 3 MB Node.js bundle with the SDK may need more memory or init time there; watch `Init Duration` and `Max Memory Used` of those 3 first.
- From ticket 09 (2026-12-03): on the dev bucket, `PUT If-None-Match: *` on a key that has a delete marker succeeds, and `PUT If-Match` on a deleted key answers `NoSuchKey` 404 (not 412 or 409): `refusalStatus` maps that 404 to a refusal only when the request had `If-Match`. Live-test objects sit under `live-test/<uuid>/`; the suite removes every version and marker it makes. Rerun `pnpm exec vitest run ingestion/tests/live/scope-run` with `RAG_LIVE_BUCKET` set before the dev switch, to confirm S3 still answers as recorded.

- From ticket 12 (2026-12-03): measure the batch time on dev. Estimate for a 10,000-document scope: reads up to 60 s (synth rule), then 2 state writes (1 to 2 s) and up to 50 corpus puts, so a call can run about 10 s past the planned stop point of 780 s. The Duration alarm is 840 s and the timeout 900 s. Read `Duration` p90 and max of the 2 importers with a large scope (the source mock can serve one). If the max passes 840 s, report it; do not change the margin in this ticket (LD-6). Also read the number of Secrets Manager reads (1 per call) and the `Init Duration` of the 2 importers.

- From ticket 14 (2026-12-03): the dev `cdk diff` is noisy because the dev account holds an older stack (SourceMock, old machines). Before the switch, read the diff again and check the cleanup role: `ListBucket` with prefixes `ingestion-state/<source>/*` and `<source>/*`, Get/Put/Delete on the state prefix only, and only DeleteObject on the corpus prefix (the lead narrowed it in ticket 14). After deploy, run 1 execution per outcome: clean, `unsafe` child (cleanup must not run), cleanup with `deferred > 0` (must end `ImportFailed` with `CleanupDeferred`).
- From ticket 16 (2026-12-03): RQ-112 (greenfield switch) and RQ-8 have no unit test; the switch procedure of this ticket is the check for RQ-112. Check on dev that the `RAG_INGEST_SCOPE_DONE` line shows the 4 counts (`written`, `removed`, `unread`, `heldBack`) and that they match the second-run rule (all 0 on an unchanged scope).
- From ticket 17 (2026-12-04): the green checkpoint has 3 commands now, and `ingestion` is out of CI. Run the switch with the new `DEPLOYER.md` section "Switch an account to the TypeScript ingestion" (dev first). It pauses the sync with `syncSchedulesEnabled`, not the Content pause. The old Python test fakes are gone, so the dev run is the only proof of the AWS side.
- From ticket 18 (2026-12-04): after the dev switch, update ADR-0026 (its status line still says "not built yet") and the "Where it runs" part of `docs/system/system-map.md` with the dev result. The pictures `docs/assets/diagrams/sync-import.svg` and `sync-architecture.svg` (and their `build_sync_import.py` and `build_sync_architecture.py`) still show "checkpoint", "scopes/", "listings/" and "unrepaired claims": the Mermaid diagrams are updated, the pictures are not. Regenerate them with the builders once the labels are changed. The deck sources in `presentation/slidev/` (sections 05, 06, appendix, 3 `components/anim` files, speaker notes) also still name the checkpoint claim; the deck owner feedback rules apply there.

### Builder, 2026-12-04: switch part 1 (stopped on the lead's order after the first sync; G3 found)
Dev account 284455008985, eu-west-1. Scripts and raw data: `/private/tmp/claude-501/s/426997447903/scratchpad/t19/` (session scratch, not kept).

**State before the switch (recorded first).** Both ImportSource schedules `DISABLED` (`RagIngestionStack-ImportSourceSchedulegitlab3F3327-52HAY7KGIR7G`, `...confluence62-N7QB7UIX342J`). No RUNNING execution on any `*Source*` machine. Items: `source#gitlab`, `source#confluence`, `content-pause` (`engaged: false`), `count#...`, `notify-cap#...`; no `lock#` item. Allowlist in the live ImportSource definition: GitLab `meridian/handbook`, Confluence `ENG`. Importers pointed at the SourceMock API (`ml1yi85sv1`), no `MOCK_SCENARIO`. So the schedules were already paused; `sourceMock=true` keeps them off (`infra/ingestion-stack.ts:203`).

**Baseline split of the Python logs (done before the deploy).** Window 2026-11-19T00:00Z to the deploy; every Python `REPORT` line falls between 2026-12-02 22:35Z and 2026-12-03 00:45Z (the log groups are newer than 14 days); the counts match the lead's table (73, 2, 7, 2, 20, 7, 7). The Python importer logs no per-call count (`RAG_INGEST_SCOPE_DONE` is a TypeScript term; Python logged only errors at its level). So each call was joined instead through its Step Functions record: the `x-amzn-RequestId` of the `TaskSucceeded` output is the Lambda request id. Class: `failed` (ListingUnavailable), `retry`, `unchanged` (complete, no corpus object version under its scope prefix in the call's time window), `first-or-changed` (complete, with such a version), `error or aborted` (raised LockLost or CheckpointOwned, or an aborted run: no Step Functions result). Times in ms. **No Python call in the window is `first-or-changed`**: the last Python corpus writes are of 2026-12-02 10:04Z, from executions of machines that D-266 replaced. The first-import class has no Python baseline; the lead judges it.

| Python function | Class | Calls | n | Avg | p50 | p90 | Max | Cold | Avg Init | Max mem MB |
|---|---|---|---|---|---|---|---|---|---|---|
| ConfluenceImportCleanupFn | all | cold | 2 | 1633 | 1604 | 1663 | 1663 | 2 | 228 | 101 |
| ConfluenceImportFn | unchanged | cold | 2 | 7303 | 2389 | 12217 | 12217 | 2 | 225 | 103 |
| GitLabImportCleanupFn | all | cold | 6 | 2462 | 1655 | 5988 | 5988 | 6 | 227 | 101 |
| GitLabImportCleanupFn | all | warm | 1 | 1276 | 1276 | 1276 | 1276 | 0 | - | 111 |
| GitLabImportFn | failed | cold | 4 | 7358 | 7354 | 7468 | 7468 | 4 | 226 | 103 |
| GitLabImportFn | failed | warm | 36 | 6107 | 6081 | 6271 | 6291 | 0 | - | 199 |
| GitLabImportFn | retry | cold | 1 | 2249 | 2249 | 2249 | 2249 | 1 | 233 | 103 |
| GitLabImportFn | unchanged | cold | 5 | 12668 | 2376 | 43670 | 43670 | 5 | 231 | 103 |
| GitLabImportFn | error or aborted | cold | 5 | 8181 | 7176 | 12177 | 12177 | 5 | 225 | 103 |
| GitLabImportFn | error or aborted | warm | 22 | 1263 | 776 | 871 | 11317 | 0 | - | 162 |
| IndexSourceAcceptFn | all | cold | 7 | 6570 | 6629 | 7033 | 7033 | 7 | 205 | 97 |
| IndexSourceAcceptFn | all | warm | 13 | 414 | 347 | 535 | 841 | 0 | - | 98 |
| IndexSourceConsumer | all | cold | 7 | 6182 | 6164 | 6416 | 6416 | 7 | 127 | 90 |
| IndexSourceFinaliseFn | all | cold | 6 | 6877 | 6785 | 7147 | 7147 | 6 | 216 | 97 |
| IndexSourceFinaliseFn | all | warm | 1 | 662 | 662 | 662 | 662 | 0 | - | 97 |

Every class except the GitLab `failed` and `error or aborted` warm rows has fewer than 10 calls: the lead judges those. The Python warm `failed` calls (6.1 s) are 404 retries of `mock/p1` to `mock/p20` (projects the mock does not serve), not a comparable workload.

**Python corpus snapshot (lead addition).** Saved to `.../t19/python-corpus/` (30 objects: `gitlab/` 4, `confluence/` 24, `ingestion-state/` 2). Produced by the allowlist above against the SourceMock, except `confluence/ENG/98001` to `98006` and `confluence/OPS/99001` to `99004` (written 2026-11-30 19:46Z, URLs `meridian.atlassian.net`: earlier sample data, not from the mock; OPS is not in the allowlist).

**Live suites before the switch.** `RAG_LIVE_BUCKET=<dev corpus bucket> pnpm exec vitest run ingestion/tests/live/scope-run`: 8 passed. `.../live/s3`: 6 passed. S3 still answers as ticket 09 recorded.

**Diff preview** (`DEPLOY_STACKS=RagIngestionStack ./scripts/deploy-dev.sh --exclusively` with `sourceMock=true`, `gitlabProjects=meridian/handbook`, `confluenceSpaces=ENG`, `anomalyMonitorArn`). Not noisy (the earlier session had deployed most of it). No data store deleted or replaced: bucket, table, KB, data sources and log groups unchanged. Changes: the 7 Lambdas Python 3.14 to `nodejs24.x` with `index.handler`; the SourceMock code; both state machines' retry list `ClientError` to `TransientAwsError`; ImportSource gets `ImportSafe?` before cleanup and the `deferred`/`CleanupDeferred` result; the 2 cleanup role policies. Ticket 14 check of the cleanup role: `ListBucket` with prefixes `ingestion-state/<source>/*` and `<source>/*`; Get/Put/Delete on `ingestion-state/<source>/*` only; only `DeleteObject` on `<source>/*`. Passes.

**Deploy.** 2026-12-04 06:42:46Z to 06:44:15Z, `UPDATE_COMPLETE` (CloudFormation 58 s). Schedules still `DISABLED` after it.

**Switch step 3.** The dry-run list held exactly the 30 snapshot objects; then `aws s3 rm` of `gitlab/`, `confluence/` and `ingestion-state/` (0 left). Deleted `source#gitlab` and `source#confluence` (the dry-run list held only those 2; no `lock#` item existed).

**Switch step 4, first sync, 2026-12-04 06:45:00Z.**
- Confluence: `arn:aws:states:eu-west-1:284455008985:execution:ImportSourceMachine48681221-87uSMEWEFLA8:confluence-t19-first` SUCCEEDED (8 s), `ENG` complete, `partial: false`, cleanup `done`, `deferred: 0`. IndexSource `confluence-confluence-t19-first` SUCCEEDED; KB job `SDVXHTTDNG` COMPLETE: scanned 2, metadata scanned 2, deleted 10 (the 98xxx and OPS pages), **`numberOfDocumentsFailed` 0**, new 0 and modified 0 (same bytes as Python). `source#confluence` written (`snapshotCapturedAt` 06:45:00Z, `indexedAt` 06:46:12Z).
- GitLab: `...:gitlab-t19-first` SUCCEEDED (8 s), but `meridian/handbook` ended `failed` / `DocumentReadFailed`. Its line: `RAG_INGEST_SCOPE_DONE {"status":"failed","error":"DocumentReadFailed","written":0,"removed":0,"unread":2,"heldBack":0,"calls":7,...,"stateBytes":343}`, after 2 lines `failed to read commit 0123...4567 of meridian/handbook: HTTP 404 from .../repository/commits/0123...4567`. **Bug G3:** the mock had no `repository/commits/:sha` route, which `commitDate` (`ingestion/sources/gitlab-client.ts`, D-282) calls. The state file holds `failures` count 1 for both documents. IndexSource `gitlab-gitlab-t19-first` (request `importComplete: false`) SUCCEEDED; KB job `L5UR3MOHR1` COMPLETE: deleted 2, failed 0. `source#gitlab` was not written: the Last complete sync did not move, as designed.
- Corpus diff, Confluence (`.../t19/ts-corpus/` against `python-corpus/`): `ENG/1001` and `ENG/1002`, both bodies and both metadata files, have the **same bytes**. The 10 sample pages are only in Python (not mock content: expected). GitLab has no TypeScript objects yet (G3), so its diff waits for the next deploy.

**G3 fix (test-first).** New test in `tests/source-mock-scenarios.test.ts`: `commitDate` through the mock gives `2026-12-01T09:00:00.000+00:00` for the default sha, `2026-12-02T09:00:00.000+00:00` for a scenario sha, and 404 for a sha that is not HEAD. It failed (`expected null`), then passed after the mock got the route (`infra/lambdas/source-mock/index.ts`). Not deployed yet.

**128 MB control Lambdas, first Node.js figures (read first, as the ticket asks).** `REPORT` lines after the deploy: Accept 4 calls (cold 1325 and 1384 ms, Init 477 and 459 ms, warm 96 and 58 ms), max memory 111 MB; Finalise 2 calls (cold 1649 ms, Init 491 ms; warm 841 ms), 111 MB; Consumer 2 cold calls (1051 and 1109 ms, Init 342 and 427 ms), 104 MB. **Memory is 81 to 87 % of 128 MB, above the 80 % limit**, so the memory size goes up: `CONTROL_MEMORY_MB = 256` in `infra/constructs/index-source-construct.ts`, test-first (`tests/index-source-construct.test.ts`, "runs the 3 control Lambdas at 256 MB"; it failed with `undefined`). Not deployed yet. **Init is 2.3 to 3.0 times Python** (Accept 468 against 205; Finalise 491 against 216; Consumer 385 against 127). More memory probably does not fix it: the importers at 512 MB have about the same Init (GitLab 537 against 228, Confluence 493 against 225, cleanups 520 and 481 against 227 and 228). The likely cause is the 2.4 to 2.9 MB bundle [VERIFY after the 256 MB deploy]. The cold Duration is about 5 times shorter than Python's (Accept 1.3 s against 6.6 s), so the total cold time (Init plus Duration) is lower. **Lead: judge Init against the 1.2 rule.** `pnpm run check` exit 0: 148 files, 2041 tests passed, 19 skipped.

**Dev state at stop (2026-12-04 about 07:00Z).** RagIngestionStack runs the TypeScript ingestion with the mock (code without G3). Schedules `DISABLED`, as before the switch. Allowlist `meridian/handbook` and `ENG`. Corpus: `confluence/ENG/1001`, `1002` and the 2 state files. `source#confluence` exists; `source#gitlab` does not; no `lock#` item; no open run. RagRetrievalStack untouched (`DAILY_CAP` 300). The KB holds the 2 Confluence documents only. Open: the switch's GitLab half, all Done-when scenarios, the 20 % comparison, the public gitlab.com run and the records. All of these wait for the lead's single deploy with G1, G2, G3 and the 256 MB change.
