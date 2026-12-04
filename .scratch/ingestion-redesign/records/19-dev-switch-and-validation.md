# 19 - Switch dev and validate end to end with the source mock

Status: done
Blocked by: 15, 18
Spec: ../spec.md (sections 6 items 7 and 8, 7)

## What to build
Replaces old ticket `ingestion-typescript/07`. Deploy dev with `sourceMock=true` through `./scripts/deploy-dev.sh`. Follow the switch procedure (spec section 7): pause, deploy, empty `gitlab/`, `confluence/`, `ingestion-state/`, delete the `lock#` and `source#` items, 1 sync by hand, resume. Dev account only. Then run every scenario of spec section 6 item 7, using the mock switches of ticket 15.

After the deploy, read `Init Duration` and `Max Memory Used` of the 3 control Lambdas at 128 MB first. Compare all 7 functions with the Python baseline below.

## Done when
- [x] Each scenario of spec section 6 item 7 has a dated result in Comments: execution ARN, objects written, the alarm or metric seen.
- [x] The second run with no change writes 0 bodies and 0 metadata files.
- [x] 3-failure hold-back: runs 1 and 2 end with an incomplete import (no Last complete sync move); run 3 holds the document back, the source commits as `partial`, the held-back alarm and email fire. A success in run 2 (second test) resets the count. A failed listing between failures neither counts nor resets. The next import reads the held-back document once: a success releases it; a failure keeps it with no new alarm. A held-back document fixed by a new commit is released through a compare.
- [x] Killed importer (short timeout once): the next call logs `RAG_INGEST_RECOVERED`, the run indexes, no `UnrepairedClaims`.
- [x] Label flip and rename: the label flip writes only the metadata file; the rename removes the old key and writes the new one; the KB job shows the metadata-only count from ticket 01.
- [x] A removed project: its objects and its state file are gone, and the next KB job removes its vectors. A removal that needs more than 1 cleanup call (many objects) loops and ends `done`. A removed scope with a live foreign lease (start an importer call for it with a long mock latency, then remove it from the allowlist) ends the run in `ImportFailed` with `CleanupDeferred`, with no index request; the next run cleans it. **Lead note (2026-12-04, after the Codex review): the live foreign lease was written by hand into the state file and cleared by hand before the next run. This proves that cleanup refuses a live lease and that the next run cleans the scope. A cleanup that overlaps an importer call that keeps writing was not run live.**
- [ ] A throttled DynamoDB call in acceptance is retried and the run succeeds (R1 of the old plan). **Not proven live (3 tries, see Comments 2026-12-04 part 2); unit tests only. Lead decision 2026-12-04: accepted as a recorded gap (D-285); it does not block ticket 20.**
- [x] A question through the query API cites a GitLab and a Confluence document.
- [x] The KB job after the first import has `numberOfDocumentsFailed = 0`.
- [x] The 20 % comparison below is done and every row passes, or the lead accepts a recorded reason. **Lead decision 2026-12-04 (D-285): accepted. Every measured steady-state class passes. Init alone is 1.95 to 3.3x Python; the lead judges cold start on total cold time, which passes. Not compared: warm successful GitLab and Confluence importer calls, and changed or first calls, which have no Python figure.**
- [x] 1 run against a real public gitlab.com project (no token; a small project with Markdown; record its path): first import, a second run with 0 writes, citations in 1 answer. Remove the project from the dev allowlist after.
- [x] Known gap recorded: real Confluence is first seen in ticket 20.
- [x] `docs/decision-log.md` entry with the results.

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

### Builder, 2026-12-04: switch part 2, scenarios, 20 % comparison, public gitlab.com run
Execution ARNs: `arn:aws:states:eu-west-1:284455008985:execution:ImportSourceMachine48681221-87uSMEWEFLA8:<name>`; the index run is `...:IndexSourceMachineBED03013-LQ0oHexNxn0c:<source>-<name>`. Each `<name>` below is the ImportSource execution.

**Deploys (all `RagIngestionStack` only, `--exclusively`, through `./scripts/deploy-dev.sh`, diff read first).**
- 08:28:46 to 08:30:01Z: the parity fixes (ticket 22), G3 and the 256 MB control Lambdas. Diff: Lambda code and `MemorySize` 256 on the 3 control Lambdas only.
- Ended 08:56:15Z: the alarm fix below. Diff: only `AWS::SNS::TopicPolicy OpsAlerts/Policy`.
- 09:47:58 to 09:49:52Z: the public gitlab.com run (`sourceMock=false`, `gitlabProjects=pages/plain-html`). The diff destroys the SourceMock (Lambda, API, 2 placeholder secrets) and points the importers at gitlab.com and the stack's own secrets. No data store changed.
- 10:13:01 to 10:14:38Z: back to the mock (`sourceMock=true`, `meridian/handbook`, `ENG`). The SourceMock is new: function `RagIngestionStack-SourceMockFn5691178D-NVtuYnY7hahn`.

**Finding: alarm emails never reached anyone (fixed, test-first).** The HeldBack alarm went to ALARM at 08:50:29Z, but its action failed: "CloudWatch Alarms is not authorized to perform: SNS:Publish on resource ...OpsAlerts...". The account-wide alarm history shows the same failure for every ops alarm since at least 2026-12-02, also the RagRetrievalStack ones. Cause: the OpsAlerts topic policy holds only the budgets and costalerts statements (`infra/constructs/cost-control-construct.ts`), and a topic policy replaces the SNS default policy. Fix: `infra/ingestion-stack.ts` adds 1 statement, `cloudwatch.amazonaws.com` `sns:Publish`, with `aws:SourceAccount` = this account and `aws:SourceArn` like `arn:<partition>:cloudwatch:eu-west-1:<account>:alarm:*` (AWS: repost "configure a CloudWatch alarm with an SNS topic"). New test `tests/ops-alerts-delivery.test.ts` failed (`expected [] to have a length of 1`), then passed. After the deploy: StaleProject 09:02:02Z, GitLab Errors 09:17:51Z, IndexSource DLQ 09:28:19Z and HeldBack 09:36:29Z all "Successfully executed action"; SNS `NumberOfNotificationsDelivered` 2 (09:00), 3 (09:15), 1 (09:25), 2 (09:30), `NumberOfNotificationsFailed` 0. The company account has the same code [VERIFY there, ticket 20].

**Switch, GitLab half (after deploy 2, 08:30:23Z).** The switch was redone: dry-run list, then `gitlab/`, `confluence/` and `ingestion-state/` emptied and `source#confluence` deleted. `gitlab-t19-first2`: complete, `partial: false`, written 2, calls 6; KB job `35OXBYCM7X` new 2, **failed 0**. `confluence-t19-first2`: written 2; KB `DC8VRQSZOK` failed 0. No `CorpusWriteRefused` after the delete markers.

**Corpus diff against the Python snapshot (lead addition).** Confluence `1001` and `1002`: same bytes (body and metadata). GitLab `README.md` and `docs/onboarding.md`: same body bytes; metadata differs only by the added `modified_at` (1796115600 = 2026-12-01T09:00Z, the mock commit date, D-282). The 10 sample pages are only in Python (expected). No other difference.

**Second run with no change.** `*-t19-unchanged1` (08:36:53Z) and `*-t19-unchanged2` (08:43:09Z), both sources: `written 0, removed 0, unread 0, heldBack 0, calls 2`. KB jobs `9W7DTZSZGT`, `1VKHX2XCWB`, `MVTQHG6SQM`, `BMIBZD3KYO`: 0 new, 0 modified, 0 metadata, 0 deleted, failed 0. No corpus object version was written.

**Question through the query API (08:37:55Z, traceId `0939c5a4-3aff-4fd0-88f6-66d1d4352823`).** "On which day does the Meridian team ship, and how long is each team on call?" The answer cites the GitLab `README.md` and Confluence page 1002.

**Change scenarios.**
- C1 (`gitlab-t19-c1` 08:49:39Z, `confluence-t19-c1` 08:51:00Z). GitLab: README changed, `docs/onboarding.md` renamed to `docs/welcome.md` (old key deleted at 08:49:44Z, new key written), `notutf8.md` held back (`RAG_INGEST_HELD_BACK` reason `not-utf8`); complete, `partial: true`, written 2, removed 1, heldBack 1; KB `RPIQV91HQA` new 1, modified 1, deleted 1, failed 0. Confluence: 1001 v2 changed; 1002 label flip wrote only `1002.html.metadata.json` (body version unchanged); KB `5CLAPW30GQ` modified 1, **metadataModified 1** (the ticket 01 count), failed 0.
- C2 (`gitlab-t19-c2` 08:56:24Z, `confluence-t19-c2` 08:57:45Z). GitLab: README and `notutf8.md` deleted through the compare; removed 2; KB `ETOLMGJHXF` deleted 1, failed 0. Confluence: 1002 deleted, 1001 v3 with the `deprecated` label; written 1, removed 1; KB `1ZPHXZ0RKM` modified 1, deleted 1, failed 0.

**3-failure hold-back (GitLab, state file read after each run).**
- F1 `gitlab-t19-f1` 08:59:23Z: `flaky.md`, `flaky2.md` unreadable. `failed`/`DocumentReadFailed`, unread 2; `failures` count 1 each. Index request `importComplete: false`.
- F2 `gitlab-t19-f2` 09:00:58Z: invalid `MOCK_SCENARIO`, so the listing fails. Run `FAILED` `ImportFailed`, `ListingUnavailable`, `RAG_INGEST_PROJECT_STALE`; counts stay 1 (no count, no reset). StaleProject alarm OK to ALARM 09:02:02Z, email sent.
- F3 `gitlab-t19-f3` 09:01:39Z: plus `flaky3.md` unreadable. `failed`; counts 2, 2 and 1.
- F4 `gitlab-t19-f4` 09:03:14Z: `flaky3.md` readable. `flaky.md` and `flaky2.md` held back (`unread-3-runs`, 2 `RAG_INGEST_HELD_BACK` lines), `flaky3.md` written and its count reset; complete, `partial: true`; KB `DIJG41PLCK` new 1, failed 0. The HeldBack alarm was still in ALARM from C1 (no new transition); the email was proven later (H1).
- F5 `gitlab-t19-f5` 09:04:48Z: new sha; `flaky3.md` changed and unreadable (count 1). The held-back documents were read once, failed again, stayed held back, and logged no new `RAG_INGEST_HELD_BACK` line. `failed` (flaky3 is not held back).
- F6 `gitlab-t19-f6` 09:06:12Z: new sha; the compare names `flaky2.md` (fixed) and `flaky3.md`; `flaky.md` readable again. All 3 written and released, `failures` and `heldBack` empty; complete, `partial: false`; KB `B3SUGWXGUU` new 2, modified 1, failed 0.
- Last complete sync (`RagIngestion/Sync` `LastCompleteSyncUpdated`, Source gitlab): 1 point in 09:00 to 09:05 and 1 in 09:05 to 09:10, so only F4 and F6 moved it; F1, F3 and F5 (incomplete) did not.
- H1 `gitlab-t19-h1` 09:34:39Z: a non-UTF-8 `bad.md` held back; the HeldBack alarm went OK to ALARM at 09:36:29Z and its email was sent.

**Saved listing and `more` (`gitlab-t19-more1` 09:10:14Z).** 60 new files, mock latency 2.5 s, GitLab importer timeout 140 s for this run. 12 calls returned `more` (each wrote 3 to 5 documents from the saved listing, 8 source requests), the 13th `complete`; KB `FSCMMYDQYS` new 60, failed 0. Timeout back to 900 s, read back.

**Killed importer (`gitlab-t19-kill1` 09:16:26Z).** The 60 files removed (tree walk), GitLab importer timeout 3 s. The call died at 3000 ms (`Status: timeout`) after 16 of the 25 removals of its first batch, with 25 keys `inFlight` and a lease in the state file. Timeout back to 900 s at once. The child returned `unsafe`; the run went to MarkDraining (no cleanup ran: the `unsafe` outcome of ticket 14) and ended `ImportFailed` at 09:32:32Z. The GitLab Errors alarm sent its email. `gitlab-t19-recover1` 09:32:42Z: `RAG_INGEST_RECOVERED` with the 25 keys as `refetch`, removed 60, complete; KB `TZC98WLTPP` deleted 60, failed 0. No `UnrepairedClaims` (the term is gone).

**Retry-After.** Confluence labels (`confluence-t19-ra1` 09:17:17Z, importer timeout 150 s for this run, every label request 429 with `Retry-After: 45`): the call returned `retry` 45 (`http429` 1), Step Functions waited, the next call completed (written 2); KB `G4VNNLC78V` failed 0. GitLab (`gitlab-t19-h1`, mock `MOCK_RETRY_AFTER_SECONDS=20`): the wait fitted in the call (`http429` 1, complete).

**Overlapping runs.** `gitlab-t19-overlap1` started 1 s after `gitlab-t19-h1`: `AcquireImport` returned `acquired: false`, the run went to `Skipped` and SUCCEEDED with no import.

**Duplicate and conflicting index requests (09:11:07Z).** The same body as `confluence-t19-c2`: the consumer logged "indexing confluence-confluence-t19-c2 already exists; duplicate request". The same `importId` with `partial: true`: `RunConflict`; after 5 receives it reached the DLQ, and the DLQ alarm sent its email at 09:28:19Z. I deleted that 1 test message from the DLQ (DLQ empty).

**DynamoDB throttle in acceptance: not proven live.** Original setting recorded first: `PAY_PER_REQUEST`, `OnDemandThroughput` none (`null`), warm throughput 12000/4000. 3 runs with `OnDemandThroughput` max 1 read and 1 write unit: `confluence-t19-throttle1` (8 writers for 150 s, 90 % of the load throttled), `-throttle2`, `-throttle3` (a 90 s draining load of 64 writers, then 64 writers for 5 s around the acceptance: 5745 of 5970 load writes throttled). All 3 runs SUCCEEDED, but `AcceptIndexRequest` passed on its first try each time (7 to 12 ms, no retry event). A probe on a second key in the same window was throttled 15 of 20 times, so the limit was active. Reverted after each run (`MaxReadRequestUnits=-1,MaxWriteRequestUnits=-1`); read back at 09:30:03Z: `ACTIVE`, `PAY_PER_REQUEST`, `OnDemandThroughput` `null`, as before. The 2 test items are deleted. The retry path (`retryableAsTransient` and `CONTROL_RETRY`) is proven by unit and synth tests only. **Lead: judge this item.**

**Cleanup outcomes.**
- Clean: every run above ends cleanup `done`, `deferred: 0`.
- `unsafe` child: `gitlab-t19-kill1` (no CleanupRemovedContent state entered).
- Foreign lease: before the public deploy I wrote a live lease (`invocation: t19-foreign-lease-test`, `expiresAt` 10:20:10Z) into the `meridian/handbook` state file, to stand in for a running importer call. An importer call with a long mock latency could not outlive the deploy that removes the mock. `gitlab-t19-public1` 09:50:12Z: cleanup `{"status":"done","deferred":1}`, MarkDraining, `ImportFailed` with `CleanupDeferred` at 10:06:20Z, and no IndexSource run.
- Removed project and many objects: 6,000 dummy objects added under `gitlab/meridian/handbook/`, lease cleared, GitLab cleanup timeout 62 s for this run. `gitlab-t19-public2` 10:06:50Z: cleanup `more`, `more`, `more`, `done` (4 calls); the 6,008 objects and the state file are gone; KB `2E8B1QWRYG` deleted 4 (the meridian vectors), failed 0. Timeout back to 900 s.

**Public gitlab.com project `pages/plain-html`** (README.md only Markdown file; html and css are not imported). The stack's own GitLab secret holds a CDK-generated random value (`infra/ingestion-stack.ts` sets no `secretStringValue`). gitlab.com answers 401 to an unknown token and 200 to an empty one (tested with Node `fetch` and a placeholder). So I set it to `{"token":""}` for these 2 runs and moved `AWSCURRENT` back to the original version afterwards (version ids recorded; the value was never read). `gitlab-t19-public1`: written 1, calls 5, `rateRemaining` 495. `gitlab-t19-public2`: written 0, calls 2. Question at 10:10:18Z (traceId `3383e72c-2b4e-4e86-b323-152df3aaf70c`): "Which Docker image does the plain HTML GitLab Pages example use in its CI job?" Answer: `busybox`, citing `https://gitlab.com/pages/plain-html/-/blob/main/README.md` (`modifiedAt` 1704885182). Then the mock deploy removed the project from the allowlist, and `gitlab-t19-final1` 10:14:43Z removed it: KB `TKAXHBOSET` deleted 1, new 2 (meridian again), failed 0.

**Known gap.** Real Confluence is first seen in ticket 20.

**The 20 % comparison.** Node.js window 08:30:01Z to 09:49:00Z (deploy 2 to the public deploy), minus 09:10:00 to 09:16:20Z and 09:34:00 to 09:36:00Z (runs with mock latency or 429 windows). Classes from each call's `RAG_INGEST_SCOPE_DONE` line. Times in ms.

| Function | Class | Node.js n (cold) | Node.js avg / p90 | Node.js Init | Python n (cold) | Python avg / p90 | Python Init | Cold total Node.js / Python | Verdict |
|---|---|---|---|---|---|---|---|---|---|
| GitLabImportFn | unchanged, cold | 2 (2) | 1080 / 1193 | 450 | 5 (5) | 12668 / 43670 | 231 | 1530 / 12899 | pass on total; Init 1.95x |
| GitLabImportFn | ListingUnavailable, warm | 1 | 4683 | - | 36 | 6107 / 6271 | - | - | pass (0.77x), 1 call |
| ConfluenceImportFn | unchanged, cold | 3 (3) | 942 / 950 | 451 | 2 (2) | 7303 / 12217 | 225 | 1393 / 7528 | pass on total; Init 2.0x |
| GitLabImportCleanupFn | cold | 6 (6) | 570 / 680 | 494 | 6 (6) | 2462 / 5988 | 227 | 1064 / 2689 | pass on total; Init 2.2x |
| GitLabImportCleanupFn | warm | 6 | 160 / 263 | - | 1 | 1276 | - | - | pass |
| ConfluenceImportCleanupFn | cold | 6 (6) | 577 / 620 | 465 | 2 (2) | 1633 / 1663 | 228 | 1042 / 1861 | pass on total; Init 2.0x |
| IndexSourceAcceptFn | cold | 4 (4) | 906 / 955 | 520 | 7 (7) | 6570 / 7033 | 205 | 1426 / 6775 | pass on total; Init 2.5x |
| IndexSourceAcceptFn | warm | 38 | 71 / 125 | - | 13 | 414 / 535 | - | - | pass |
| IndexSourceConsumer | cold | 5 (5) | 761 / 925 | 418 | 7 (7) | 6182 / 6416 | 127 | 1179 / 6309 | pass on total; Init 3.3x |
| IndexSourceFinaliseFn | cold | 3 (3) | 1029 / 1052 | 468 | 6 (6) | 6877 / 7147 | 216 | 1497 / 7093 | pass on total; Init 2.2x |
| IndexSourceFinaliseFn | warm | 18 | 237 / 440 | - | 1 | 662 | - | - | pass |

- Every steady-state figure passes. Every Init is 1.95 to 3.3 times Python, so Init alone fails the 1.2 rule; the lead judges cold start on the total, and every total is 1.8 to 8.4 times shorter. I did not try a smaller bundle: it would need a build change and a new measurement, and the totals pass.
- Changed or first calls (no Python class): GitLab cold 3583 avg (n 4), Confluence cold 2003 (n 3). GitLab `DocumentReadFailed` warm 8211 avg (n 4; it waits through the backoff of 2 or 3 unreadable files): no Python class either.
- Small samples (under 10 calls): every row except the Accept and Finalise warm rows. Max memory: importers 147 MB of 512, cleanups 115 of 512, control Lambdas 112 of 256 (44 %).
- Source requests per run: GitLab unchanged 2, first 6; Confluence unchanged 2, first 5. 1 importer call per run, except the `more` run (13 calls).

**Code changes in this part.** The alarm fix (`infra/ingestion-stack.ts`, `tests/ops-alerts-delivery.test.ts`). Before that, on the lead's order: `isoEpochSeconds` exact with BigInt (`ingestion/core/iso-date.ts`; 6 new cases in `ingestion/tests/common.test.ts`, including `1600-01-01T00:00:00.000001` = -11676095999; 20,000 random dates against Python's `int(datetime.timestamp())`: 0 differences) and the U+0085 title test (`ingestion/tests/confluence-content.test.ts`).

**Dev state at the end (10:16Z).** RagIngestionStack on the TypeScript ingestion with the source mock, allowlist `meridian/handbook` and `ENG`. Both schedules `DISABLED`. No running execution, no `lock#` item, DLQs empty, no alarm in ALARM. All Lambda timeouts back to 900 s (importers and cleanups) and 30 s (control). Corpus: the default mock documents (2 GitLab, 2 Confluence) and 2 state files. The stack's GitLab secret is on its original version. RagRetrievalStack untouched.
