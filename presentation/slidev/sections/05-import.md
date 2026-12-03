---
layout: default
---

<div class="sec i">5 · Import</div>

# Phase 1: importing documents into S3

<div class="w-map"><CoreMap focus="import" :step="0" /></div>

<style>.w-map { width: 800px; margin: 0 auto; }</style>

<!--
Import is the bottom left of the map, and its job is quite narrow.

It copies the configured pages from GitLab and Confluence into a bucket we control.

But before I could build it, I had to decide 2 things.

What do we import?

And how do we notice when something changes?

**Not spoken:**
- No trace on this slide; the map lights the import area only.
- AWS also says "ingestion" for the Bedrock job. In this talk that belongs to indexing; import is our own code.

**Reference (not spoken):**
- Sources: components/anim/CoreMap.vue (TRACE.import); infra/constructs/import-source-construct.ts (SelectSource, AcquireImport, ImportProjectsOrSpaces, CleanupRemovedContent, SendIndexRequest); infra/constructs/import-batch-steps.ts (ImportBatch); infra/constructs/sync-timing.ts (SYNC_SCHEDULE_HOURS_UTC = [3, 12]); ingestion/common/engine.py.
-->

---
layout: default
clicks: 3
---

<div class="sec i">5 · Import</div>

# Configuring the spaces and projects to import

<div style="width: 830px; margin: 0 auto"><TrustBoundary :step="$clicks" /></div>

<!--
Let's start with what we import.

Not every project or space is meant for everyone, right?

[click] So the deployment configuration names the projects and spaces to import.

They're meant to be ones that every employee can already read.

[click] The importer reads only that list, and that is enforced in the code.

[click] But here's the part I'm least comfortable with.

The choice is per space, not per page.

So if a sensitive page is open inside a configured space, it gets imported.

And anyone with access to Backstage can get answers from it.

I'd really like your view on that at the end.

**Not spoken:**
- D-269 (2026-12-03): the corpus is what is configured for import; no separate approval step; everyone with Backstage access can read what is indexed. ADR-0010.
- The intention is that the service accounts have an ordinary employee's read rights. That is a configuration intention, not a verified control.
- Likely question, "Who can add a space?": whoever can change `deployment/production.json` and pass the reviewed CI diff. Production has never been deployed.
- Names on the diagram are illustrative.

**Reference (not spoken):**
- Register: SEC-04 (High, open): check the open-to-all pages in each configured project or space before the first company sync.
- Withdrawing a sensitive page depends on vector removal after deletion, which is designed, not demonstrated (DATA-02).
- Sources: ADR-0010; ingestion/common/allowlist.py; allowed-projects.json and allowed-spaces.json (bundled, infra/AGENTS.md); infra/deployment-config.ts; D-269; DEPLOYER.md section 2.
-->

---
layout: default
clicks: 3
---

<div class="sec i">5 · Import</div>

# How we import documents from Confluence and GitLab

<div style="width: 820px; margin: 0 auto"><SyncChoice :step="$clicks" /></div>

<!--
The next thing I needed to solve was how we notice that something's changed.

There were a couple of options I considered here.

[click] The first option was webhooks.

The idea there is that GitLab or Confluence calls us every time something changes.

[click] But the problem with webhooks is what they need.

They need a public endpoint.

Confluence needs an app installed, and our token is read-only.

And Confluence has no feed that tells you a page has gone.

So we'd still need a full listing anyway.

[click] So, for simplicity, I went with a scheduled sync.

It runs twice a day, at 03:00 and 12:00 UTC.

Each run lists everything and compares it with the last run.

Changed pages get written, and pages that have gone missing get a removal marker.

The trade-off is freshness, because a change can wait up to 15 hours.

For internal docs, I think that's fine.

And if it isn't, the schedule is easy to change.

**Not spoken:**
- D-211; `infra/constructs/sync-timing.ts`. Gaps between runs: 9 and 15 hours. A start is not a completed run.
- Change detection: GitLab compares commit SHAs; Confluence compares page versions. Unchanged content is never rewritten.
- Optional, if time: "There's also no managed connector that covers both. AWS has no GitLab connector, and new Confluence connectors aren't supported on a Knowledge Base like ours. So we own the import code." (D-149, `docs/system/alternatives-and-cost.md`.)

**Reference (not spoken):**
- Evidence type: constraint (connector coverage) and project decision (schedule).
- Likely question: "Why not on every change?" Public endpoint, Confluence app, no deletion events, little gain at 2 runs a day.
- Synth check (2026-12-03): 2 `AWS::Scheduler::Schedule` resources, `cron(0 3,12 * * ? *)` in UTC, inputs `{"source":"gitlab"}` and `{"source":"confluence"}`.
- Sources: D-211; infra/constructs/sync-timing.ts (SYNC_SCHEDULE_HOURS_UTC = [3, 12]); D-149 and docs/system/alternatives-and-cost.md (Confluence connector closed to new customer-managed Knowledge Bases since 2026-09-30); ingestion/gitlab_import/adapter.py; ingestion/confluence_import/adapter.py.
-->

---
layout: default
clicks: 6
---

<div class="sec i">5 · Import</div>

# How an edited page reaches the corpus bucket

<div style="width: 900px; margin: 0 auto"><ImportWalk :step="$clicks" /></div>

<!--
Let's follow one edit through.

It's a payments page in a Confluence space, and both of them are made up.

The pink box is one run of ImportSource, and each box inside it is a step.

The schedule starts a run like this for one source.

[click] The first step is AcquireImport.

It takes this source's lock, which is a record in DynamoDB.

If another run still holds the lock, this one ends as Skipped.

And that isn't counted as a failure.

I'll come back to why we need a lock at all.

[click] Then a Distributed Map, which is a Step Functions loop, starts one child run for each configured space.

[click] Each child calls the Confluence importer Lambda.

The importer reads its token from Secrets Manager.

It fetches only the pages whose version has changed.

And if Confluence tells it to slow down, it waits as long as it's asked to.

[click] So the edited page lands in the corpus bucket, which holds our copy of the docs, with its metadata file.

That file holds the URL.

The title.

When the page changed.

And whether it's deprecated.

If a page has gone from Confluence, it gets a removal marker instead, which means our copy and its metadata file are deleted.

[click] After the Map, there's a cleanup step that removes whole spaces that have left the configuration.

Then a choice state, ImportResult?, checks that every space answered and nothing was left half written.

[click] And finally, one small message goes onto SQS, naming the source and this import.

Notice there are no documents in it, because they're already in S3.

And the lock stays held, because indexing takes it over next.

**Not spoken:**
- States checked against `cdk synth` (2026-12-03): `infra/constructs/import-source-construct.ts`, `import-batch-steps.ts`. The diagram leaves out SelectSource and ImportComplete?.
- Map concurrency: default 1, cap 40 per source. The importer saves a checkpoint after each batch, so a large space never needs 1 long Lambda call.
- Confluence pages are stored as rendered HTML (D-126; our own Markdown converter lost macros). GitLab: `.md` files only.
- The index request has 5 keys (`contracts/sync-protocol.contract.json`).
- If 1 space can't be read, the import is incomplete: the request still goes out, but the last complete sync doesn't move.

**Reference (not spoken):**
- Checked against `cdk synth` (both sources configured, 2026-12-03). ImportSource has 14 states: SelectSource, AcquireImport, Acquired?, Skipped, ImportProjectsOrSpaces, CleanupRemovedContent, ImportResult?, SendIndexRequest, RequestSent, MarkDraining, DrainBeforeRelease, Release, NotifyFailure, ImportFailed. The Map child (Distributed, STANDARD) has 5: ImportBatch, ImportComplete?, WaitForRetryAfter, ReturnImportResult, ReturnUnsafeWrites. The diagram leaves out SelectSource (a Pass state that picks the source settings) and ImportComplete? (the loop test in the child).
- What changed from the old slide: AcquireImport is a Lambda invoke (the acceptance Lambda does the conditional put), not a direct DynamoDB call; Acquired? and Skipped, ImportResult?, the importer Lambda and Secrets Manager were missing; the failure states moved to the next slide.
- Space names on the diagram are illustrative.
- Rendered HTML replaced our own Markdown converter (D-126, replacing D-62). It rests on an observed failure, not a measured format comparison.
- Sources: infra/constructs/import-source-construct.ts; infra/constructs/import-batch-steps.ts; infra/constructs/sync-timing.ts (importTimeout 12 h, importerLambdaTimeout 15 min, MAX_IMPORT_CONCURRENCY = 40, default concurrency 1, requestsPerMinute 200 and 300); ingestion/common/lock.py (acquire_import); contracts/sync-protocol.contract.json (indexRequest, 5 keys); ingestion/common/engine.py; ingestion/common/cleanup_removed_content.py; contracts/document-metadata.contract.json; D-126; D-257; D-260; D-265; ADR-0022.
-->

---
layout: default
clicks: 3
---

<div class="sec i">5 · Import</div>

# When an import fails

<div style="width: 900px; margin: 0 auto"><ImportEndings :step="$clicks" /></div>

<!--
So what happens if an import fails?

There's one question that decides it.

Could an importer still be writing?

[click] If it could, the run marks the lock as draining, and it waits 960 seconds.

That's longer than any importer call can run.

So by the end of the wait, nothing can still be writing.

[click] Then it releases the lock, sends one email, and ends as ImportFailed.

[click] And if nothing can still be writing, it releases the lock straight away and sends the same email.

**Not spoken:**
- First candidate to skip if running late: say only "If an import fails, it makes sure nothing is still writing, releases the lock and emails me," and click through.
- 960 s drain versus the 15-minute importer timeout (`sync-timing.ts`). Redrive is denied (`SyncNoRedrive`) because it would reset the timeout.

**Reference (not spoken):**
- Checked against `cdk synth` (2026-12-03): Map catch, CleanupRemovedContent catch and the ImportResult? unsafe or unrepaired branch go to MarkDraining (dynamodb:updateItem) → DrainBeforeRelease (Wait 960 s) → Release (dynamodb:deleteItem) → NotifyFailure (sns:publish, subject "RAG sync: import failed") → ImportFailed. AcquireImport catch, SendIndexRequest catch (after 3 retries) and the ImportResult? default go to Release. MarkDraining and Release catches go to NotifyFailure.
- Sources: infra/constructs/import-source-construct.ts; infra/constructs/sync-timing.ts (drainWait 960 s); infra/ingestion-stack.ts (denyRedrive); D-265; D-74.
-->

---
layout: default
clicks: 4
---

<div class="sec i">5 · Import</div>

# Each source syncs independently

<div style="width: 900px; margin: 0 auto"><OwnershipHandoff :step="$clicks" /></div>

<!--
Each source has its own schedule.

Its own runs.

And its own lock.

The only things they share are the queue, the lock table and the Knowledge Base, and each source has its own row in that table.

Let me show you why that matters.

[click] At 03:00, both imports start, and each one takes its own lock.

[click] Now let's say Confluence fails.

It releases its lock and sends an email.

But GitLab isn't affected, so it carries on and hands its lock straight to indexing.

[click] Indexing then touches only the GitLab data source.

A data source is one source's part of the Knowledge Base.

[click] When it's done, GitLab records its last complete sync and releases the lock, and Confluence tries again at 12:00.

So why is the lock there at all?

It's there so that 2 overlapping runs can't let an older copy overwrite newer pages.

As for where this stands, it runs in our dev account against a stand-in for both sources.

The schedules are switched off.

And no sync from the real sources has run yet.

**Not spoken:**
- Status, confirmed 2026-12-03: `.scratch/resumable-per-scope-export/live-acceptance.md` says dev runs commit `ca8b0d8` (deployed 2026-12-02) on the source mock, schedules disabled. The dev account agrees: both stacks `UPDATE_COMPLETE` (2026-12-02 and 2026-12-03), the ImportSource and IndexSource state machines exist, the source mock Lambda exists, and both ImportSource schedules are `DISABLED`. The D-265 heading in `docs/decision-log.md` still says "not deployed"; that entry is out of date, not the sentence.
- The Confluence failure on the slide is illustrative.
- Lock recovery: if a run dies holding a lock, the next schedule takes it over only once the holder has ended and nothing can still write (`ingestion/common/lock.py`).

**Reference (not spoken):**
- Synth (both sources configured, 2026-12-03): 2 `AWS::Scheduler::Schedule` (1 per source), 1 ImportSource and 1 IndexSource state machine (1 execution per source), 1 queue `IndexSourceRequests` with a Lambda consumer, 1 DynamoDB table, 2 `AWS::Bedrock::DataSource` on 1 Knowledge Base. IndexSource states: AcceptIndexRequest, StartIngestionJob, RecordIndexJob, WaitJob, GetJob, Finished?, FinaliseResult, Notify, Failed, Done.
- Takeover rules: the holder run has ended; for an indexing holder, no ingestion job is still active; for an import holder, expiry plus 960 s has passed; the conditional put succeeds.
- Sources: ingestion/common/lock.py (acquire_import, _safe_to_recover, take_over, commit, release); infra/constructs/index-source-construct.ts (queue, DLQ, consumer batch size 1, AcceptIndexRequest); infra/constructs/sync-timing.ts (IMPORT_LOCK, INDEX_LOCK, drainWait, queueHandoff, maxReceiveCount 5); ingestion/finalise_index/handler.py; ADR-0022; D-265.
-->
