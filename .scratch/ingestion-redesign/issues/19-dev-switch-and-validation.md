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

