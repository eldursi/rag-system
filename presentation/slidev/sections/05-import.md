---
layout: default
---

<div class="sec i">5 · Import</div>

# Phase 1: importing documents into S3

<div class="w-map"><CoreMap focus="import" :step="0" /></div>

<style>.w-map { width: 800px; margin: 0 auto; }</style>

<!--
The first thing I needed to solve was getting the documents in. That is the bottom left of the map, and its job is narrow: copy the configured pages out of GitLab and Confluence into a bucket we control.

The S3 corpus bucket is where import ends. Everything after it is indexing.

Here is one import in the order it really runs. EventBridge Scheduler starts ImportSource, which is an AWS Step Functions state machine. It takes the Source lock, then the importer Lambdas fetch only the pages that changed and write them with their metadata files. Each importer reads its GitLab or Confluence token from AWS Secrets Manager, so no token is in code or configuration. Removed pages get a removal marker, and the last thing the run does is queue 1 indexing request.

I follow one document through this phase and the next: an edited payment page in a Confluence space.

**If useful:**
- AWS also says "ingestion": a Bedrock ingestion job builds the index. In this talk that job belongs to indexing. Import is our own code that copies documents into S3.
- The importers are Python, 1 Lambda per source, on 1 shared engine. The 2 secrets are `GitlabToken` and `ConfluenceToken`; the deployer fills them in.
- Both schedules stay disabled until `syncSchedulesEnabled` is true. A manual start uses the same input, for example `{"source":"gitlab"}`.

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
The security boundary of the corpus sits here, where data comes in. It has 2 parts of different kinds.

[click] The first is a choice. We pick whole GitLab projects and Confluence spaces that every employee can already read, and I list them in the deployment configuration.

[click] The second is code. The importer reads only the projects and spaces in that list, so it never asks for anything else. That part is enforced.

[click] Everything else stays outside. The choice is per project or space, not per page. If a sensitive page is open to everyone inside a configured space, it is eligible, and everyone with access to Backstage can get answers from it. There is no document-level access control: the corpus is shared.

Whether a choice per project or space is enough is one of the decisions I ask you about at the end.

**If useful:**
- There is no separate approval step: the configuration is the record, and it changes only through the reviewed deploy (D-269). That is our decision; an organisational governance view may differ.
- Eligible is not the same as indexed. A page also needs a supported format, a successful extraction, metadata under the limit and a successful indexing job. Nothing checks its sensitivity.
- The intention is that the Confluence service account has an ordinary employee's read rights, so restricted pages stay out. That is a configuration intention, not a verified control.

**Reference (not spoken):**
- Project and space names on the diagram are illustrative.
- Register: SEC-04 (High, open): check the open-to-all pages in each configured project or space before the first company sync.
- Withdrawing a sensitive page depends on vector removal after deletion, which is designed, not demonstrated (DATA-02).
- Likely question: "Who can add a project or space?" Whoever can change `deployment/production.json` and pass the reviewed CI diff. Production has never been deployed.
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
Next I had to decide how the importer finds out that something changed. I looked at 2 options.

[click] The first was webhooks. GitLab or Confluence calls us on every change, and we import that page straight away.

[click] I considered it, but it costs more than it looks. We'd need a public endpoint to receive the calls, and our tokens are read-only. Confluence needs an app installed to send webhooks, and it doesn't tell you about deletions, so we'd still need a full listing to find removed pages.

[click] So, for simplicity, I went with a scheduled sync twice a day, at 03:00 and 12:00 UTC. Each source lists everything in its configured projects and spaces and compares it with the last run: changed pages are written, and missing pages get a removal marker. The cost is freshness. A change can wait up to 15 hours for the next run, plus the run itself. For internal documentation I think that's fine, and I'd revisit it once we know how often pages really change and how much people mind the delay.

There's also no managed connector that covers both sources for an index we own. AWS has no GitLab connector, and new Confluence connectors on a customer-managed Knowledge Base are no longer supported. So we own the import code, and with it change detection, removals and upkeep when the source APIs change.

**If useful:**
- The gaps between runs are 9 and 15 hours. A scheduled start is not a completed run: a run can finish later, skip its source or fail.
- Change detection: GitLab compares commit SHAs; Confluence compares page versions. Unchanged bytes are never rewritten.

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
Somebody edits the payment methods page in a Confluence space. Here is what happens to that edit, on AWS. The diagram uses the AWS conventions: solid arrows carry data, dashed arrows are control, and a dashed pink box is 1 execution of a Step Functions state machine.

It starts with the schedule. At 03:00 or 12:00 UTC, Amazon EventBridge Scheduler starts ImportSource for 1 source, here Confluence. ImportSource is an AWS Step Functions state machine, and every box inside the pink frame is one of its states. GitLab has its own schedule and its own execution, and neither waits for the other.

[click] AcquireImport calls a small Lambda that takes the Source lock in DynamoDB with a conditional put. If another run still holds the lock, Acquired? says no and the execution ends as Skipped. A skip is not a failure, so no email goes out.

[click] Then a Distributed Map starts 1 child execution per configured space, in parallel. Each child has its own history in the console. How many run at once is a per-source setting: the default is 1, and the cap is 40.

[click] The child for the payment space runs ImportBatch, which calls the Confluence importer Lambda. The importer reads its token from AWS Secrets Manager, lists the space and fetches only the pages whose version changed. It works in batches and saves a checkpoint after each one, so a large space never needs 1 long Lambda call. If Confluence says slow down, the child goes to WaitForRetryAfter, waits the time Confluence asked for, and calls again.

[click] The edited page lands in the S3 corpus bucket with its metadata file next to it: URL, title, the deprecated flag and the modified time. From Confluence we store the rendered HTML. Our first design converted pages to Markdown with our own converter, and it lost Confluence macros, so we replaced it. GitLab pages are stored as Markdown.

[click] Now the removals. A page that the space no longer lists gets a removal marker; the importer works that out in the same batches, by comparing the listing with the saved sync state. After the Map, CleanupRemovedContent runs a cleanup Lambda that deletes everything from a project or space that has left the configuration. Then ImportResult? checks the results of every child and decides how the run ends.

[click] If the import is safe, SendIndexRequest puts 1 indexing request on Amazon SQS, and the execution ends as RequestSent. That message is small: 5 keys that name the source and this import. It carries no documents, because the documents are already in S3. The Source lock stays held, because indexing takes it over next.

**If useful:**
- The 2 sources share 1 engine with 2 small adapters. GitLab: configured projects, `.md` only, read-only token, 200 calls a minute by default, change by commit SHA. Confluence: configured spaces, service account, 300 calls a minute by default, change by page version. Those rates are settings, not measured provider limits.
- The engine writes only on a hash change, holds back oversized files and saves 1 checkpoint per project or space in the same bucket, under `ingestion-state/`, which is not indexed. A new source is a new adapter on this engine.
- If 1 space can't be read, the import is incomplete: the request still goes out so the changes get indexed, but the Last complete sync doesn't move.
- Limits: ImportSource times out after 12 hours; an importer call after 15 minutes.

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
That was the good path. When something goes wrong, the question that decides what happens next is simple: could an importer still be writing to the bucket?

[click] If it could, the run doesn't just let go of the lock. That's the case when the Map fails, the cleanup fails, or a child reports that its writes are unsafe. MarkDraining marks the lock in DynamoDB as draining, and DrainBeforeRelease waits 960 seconds. That's longer than an importer call can run, so by the end nothing is still writing.

[click] Then Release deletes the lock, NotifyFailure publishes 1 email through Amazon SNS, and the execution ends as ImportFailed.

[click] If nothing can still be writing, there's no reason to wait. That's the case when taking the lock fails, when no space could be listed at all, or when the request can't be sent to SQS. The run goes straight to Release, then the same email and ImportFailed.

**If useful:**
- A partial import is not a failure: if 1 space can't be read, the request still goes out and the Last complete sync stays where it was.
- If MarkDraining itself fails, the run emails without releasing. The lock then stays until its expiry plus 960 seconds, and the next schedule takes it over.
- Redrive is denied by a managed policy, `SyncNoRedrive`, because a redrive resets the machine timeout and would break the lock guarantee.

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
GitLab and Confluence sync independently. Each has its own schedule, its own ImportSource execution, its own index request, its own IndexSource execution and its own Source lock. They share the queue and the Knowledge Base, but no run ever waits for the other source.

[click] At 03:00 both schedules fire, and both imports start at the same time. Each takes its own lock: lock#gitlab and lock#confluence are separate rows in 1 DynamoDB table.

[click] Say the Confluence import fails. It releases its lock, sends 1 email and ends. GitLab doesn't notice: its import finishes and puts its index request on SQS. The consumer starts IndexSource for GitLab, and the lock moves straight from the import to the indexing run, so the source is never unlocked in between.

[click] IndexSource runs a Bedrock ingestion job on the GitLab data source only. The Knowledge Base has 2 data sources on S3, 1 per source, so GitLab indexing never touches the Confluence documents.

[click] When indexing ends, GitLab records its Last complete sync and releases the lock. Confluence just tries again at the next schedule, 12:00.

The lock is there because 2 overlapping runs on the same source could let an older snapshot overwrite newer documents. If a run dies holding a lock, the next schedule takes it over only once that holder has ended and nothing can still write, otherwise it skips and tries again later.

**If useful:**
- I use a queue between import and indexing because it's a durable handoff: the import doesn't wait for Bedrock, and a request waits if indexing can't start. SQS can deliver twice, so the consumer starts IndexSource with a fixed run name per import, and a duplicate starts nothing.
- The request has 5 keys and no documents; the ingestion job reads the documents from S3.
- Lock expiry: import 12 hours plus a 30-minute queue handoff; indexing 24 hours from the IndexSource start. Nothing renews a lock.
- The queue keeps a request for 14 days and moves it to a dead-letter queue after 5 receives. Both have alarms.

**Reference (not spoken):**
- The Confluence failure on the slide is illustrative.
- Synth (both sources configured, 2026-12-03): 2 `AWS::Scheduler::Schedule` (1 per source), 1 ImportSource and 1 IndexSource state machine (1 execution per source), 1 queue `IndexSourceRequests` with a Lambda consumer, 1 DynamoDB table, 2 `AWS::Bedrock::DataSource` on 1 Knowledge Base. IndexSource states: AcceptIndexRequest, StartIngestionJob, RecordIndexJob, WaitJob, GetJob, Finished?, FinaliseResult, Notify, Failed, Done.
- Takeover rules: the holder run has ended; for an indexing holder, no ingestion job is still active; for an import holder, expiry plus 960 s has passed; the conditional put succeeds.
- Sources: ingestion/common/lock.py (acquire_import, _safe_to_recover, take_over, commit, release); infra/constructs/index-source-construct.ts (queue, DLQ, consumer batch size 1, AcceptIndexRequest); infra/constructs/sync-timing.ts (IMPORT_LOCK, INDEX_LOCK, drainWait, queueHandoff, maxReceiveCount 5); ingestion/finalise_index/handler.py; ADR-0022; D-265.
-->
