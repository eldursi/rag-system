# Journey 2: A content owner publishes, changes or removes a page

- Part of the [user journeys](journeys.md). The words follow the [glossary](../glossary.md).
- Each source names the file and the symbol. The [user journeys](journeys.md) page gives the full source rule.
- A bare file name means the full path named earlier in the same table.

**Entry.** A page in an allowlisted GitLab project (a `.md` file) or in an allowlisted Confluence space.

- **No webhook.** The sync reads the source on a schedule. The page becomes answerable only after the next run.
- **Schedule.** Twice a day ([times](architecture.md#the-ingestion-path-end-to-end), step 2).
- **Emails.** The content owner gets no message from the system. The Owner gets the alert emails.

<div role="region" aria-label="The scheduler starts export and copies changed content. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/slides/sync-path.png"><img src="../assets/slides/sync-path.png" alt="The scheduler starts export and copies changed content" style="width: 1200px; max-width: none;"></a>
</div>

Scroll horizontally or open the image to read the diagram.

[View the steps](../assets/slides/sync-path.gif)


<div role="region" aria-label="IngestAll indexes content and records the last complete sync. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/slides/sync-path-2.png"><img src="../assets/slides/sync-path-2.png" alt="IngestAll indexes content and records the last complete sync" style="width: 1200px; max-width: none;"></a>
</div>

Scroll horizontally or open the image to read the diagram.

[View the steps](../assets/slides/sync-path-2.gif)


**Part 1 of 7 - from the save to the next sync.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
  A["Content owner saves a page<br/>GitLab Markdown or Confluence page"] --> B{"Project or space<br/>on the Allowlist?"}
  B -->|"no"| NOP["Nothing happens<br/>the page is never read"]
  B -->|"yes"| C["Waits for the next sync<br/>twice a day"]
  C --> D["EventBridge Scheduler starts ExportAll"]
  D --> E{"Another run has<br/>the Source lock?"}
  E -->|"yes"| SKIP["Skip: this source waits<br/>for the next sync, no email"]
  E -->|"no"| F["Exporter lists what changed<br/>since the Sync State"]

  classDef warn fill:#f0c24b33,stroke:#b07d00,stroke-width:2px
  classDef bad fill:#f08a9633,stroke:#b8323f,stroke-width:2px
  class SKIP warn
  class NOP bad
```

**Part 2 of 7 - listing the source.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
  F["Exporter lists what changed<br/>since the Sync State"]
  F --> G{"Can the project<br/>or space be listed?"}
  G -->|"no"| STALE["Marked stale, documents kept<br/>old text keeps answering<br/>index shows partial"]
  G -->|"yes"| H{"What happened<br/>to the page?"}
  STALE --> I["IngestAll starts 1 Knowledge Base job<br/>and checks it every 60 s"]

  classDef warn fill:#f0c24b33,stroke:#b07d00,stroke-width:2px
  class STALE warn
```

**Part 3 of 7 - a page that is new or changed.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
  H{"What happened<br/>to the page?"}
  H -->|"new"| W1["Write body and metadata file to S3<br/>add its exact identifiers (GitLab only)"]
  H -->|"changed"| SHA{"Bytes differ from<br/>the stored SHA?"}
  SHA -->|"no"| NOW["No write"]
  SHA -->|"yes"| W2["Overwrite body and metadata file"]
  W1 --> I["IngestAll starts 1 Knowledge Base job<br/>and checks it every 60 s"]
  W2 --> I

  classDef good fill:#6fcf8633,stroke:#1f8a43,stroke-width:2px
  class NOW good
```

**Part 4 of 7 - a page that is deleted or marked deprecated.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
  H{"What happened<br/>to the page?"}
  H -->|"deleted or renamed away"| TOMB["Removal marker: delete the S3 object<br/>and its exact rows (GitLab only)"]
  H -->|"marked deprecated"| DEP["Metadata file gets deprecated true<br/>retrieval filter drops the page"]
  TOMB --> I["IngestAll starts 1 Knowledge Base job<br/>and checks it every 60 s"]
  DEP --> I
```

**Part 5 of 7 - a page that cannot be read.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
  H{"What happened<br/>to the page?"}
  H -->|"cannot be read"| Q{"Why?"}
  Q -->|"temporary fault"| INC["Old copy kept, run incomplete<br/>last complete sync not moved"]
  Q -->|"over 1 MB, not UTF-8,<br/>or metadata file over cap"| QUAR["Held back: old copy kept,<br/>marked deprecated,<br/>exact rows deleted (GitLab only)"]
  INC --> I["IngestAll starts 1 Knowledge Base job<br/>and checks it every 60 s"]
  QUAR --> I

  classDef warn fill:#f0c24b33,stroke:#b07d00,stroke-width:2px
  class INC,QUAR warn
```

**Part 6 of 7 - the ingestion job and what the employees see.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
  I["IngestAll starts 1 Knowledge Base job<br/>and checks it every 60 s"] --> J{"Job COMPLETE<br/>with 0 failed documents?"}
  J -->|"no: FAILED, STOPPED<br/>or failed documents"| ALERT["Owner gets a failure email<br/>last complete sync stays old"]
  J -->|"yes"| E{"Was the export<br/>complete?"}
  E -->|"yes"| WM["Last complete sync written<br/>the change is answerable"]
  E -->|"no"| INC["No email, lock released<br/>last complete sync stays old"]
  ALERT --> AGE{"No new last complete sync<br/>for about 22 h?"}
  INC --> AGE
  AGE -->|"yes"| FA["Freshness alarm email<br/>to the Owner"]
  FA --> WARNUI["After 48 h employees see:<br/>The index may be out of date."]
  AGE -->|"no"| WAIT["Next sync tries again"]

  classDef good fill:#6fcf8633,stroke:#1f8a43,stroke-width:2px
  classDef warn fill:#f0c24b33,stroke:#b07d00,stroke-width:2px
  class WM good
  class ALERT,INC,FA,WARNUI warn
```

**Part 7 of 7 - content that must disappear now.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
  U["Content must disappear now"] --> U1["Owner sets the Content pause"]
  U1 --> U2["Every question shows<br/>Paused for a content fix"]
  U2 --> U3["Remove project or space from the Allowlist<br/>and deploy, then run a sync"]
  U3 --> U4{"Removal markers written and<br/>Knowledge Base job COMPLETE?"}
  U4 -->|"yes"| U5["Owner runs resume<br/>with the 3 verification flags"]
  U4 -->|"no"| U6["Pause stays on<br/>fix the sync and run it again"]

  classDef warn fill:#f0c24b33,stroke:#b07d00,stroke-width:2px
  class U2,U6 warn
```

## What happens, and how long it takes

| Step | The content owner does or sees | The system does (component) | How long | Source |
|---|---|---|---|---|
| 1. Approve | Nothing. A project or space is read only if it is on the Allowlist. | Two bundled files, `allowed-projects.json` and `allowed-spaces.json`, hold the Allowlist. A missing, empty or bad file stops the exporter at start. GitLab reads only files that end in `.md`. | A change needs a redeploy ([Journey 3](journey-deployer-owner.md)). | `ingestion/common/allowlist.py` (`load_allowlist`); `infra/constructs/source-export-construct.ts` (`SOURCE_EXPORTS`, `bundledFiles` in `SourceExportConstruct`); `ingestion/gitlab_export/gitlab_client.py` (`MARKDOWN_EXTENSIONS`, `_is_markdown`) |
| 2. Wait for the schedule | Nothing. | EventBridge Scheduler starts ExportAll twice a day. 2 retries inside 1 h, then a dead-letter queue. | Gaps of 9 h and 15 h. | `infra/constructs/sync-timing.ts` (`SYNC_SCHEDULE_HOURS_UTC`); `infra/constructs/export-all-construct.ts` (`ExportAll`: the schedule and `ScheduleDlq`) |
| 3. Take the lock | Nothing. | For each source, ExportAll takes the Source lock (`acquire`). If another run has it, the source is skipped. A skip writes nothing and sends no email. | Seconds (estimate). A skipped source waits for the next sync, up to 15 h more. | `infra/constructs/sync-steps.ts` (`exportBranch`: `AddLock-n`, `Acquired?-n`); `infra/constructs/sync-timing.ts` (`HEALTHY_RUN_HOURS`) |
| 4. List the changes | Nothing. | GitLab: compare the stored HEAD SHA with the new one (a tree walk if there is none or the compare is over 500 paths). Confluence: list the pages whose version, parent, title or `deprecated` label changed. Only changed documents are fetched. | A batch holds at most half of 1 exporter call (the Lambda timeout is 15 min). A first import of about 960 projects takes about 6 hours (DEPLOYER estimate). | `ingestion/gitlab_export/adapter.py` (module docstring, `COMPARE_MAX_PATHS`, `GitLabAdapter.list_changes`); `ingestion/confluence_export/adapter.py` (`ConfluenceAdapter.list_changes`); `ingestion/common/engine.py` (`export_batch`); `DEPLOYER.md`, "Long project and space lists" |
| 5. New page | The page becomes answerable after step 9. | The engine writes the body and the metadata file to S3 under `gitlab/` or `confluence/`. It adds the exact-index rows for the identifiers. | Seconds per page (estimate). The state is saved every 200 documents. | `ingestion/common/engine.py` (`CHECKPOINT_EVERY_DOCUMENTS`, `plan_sync`) |
| 6. Changed page | Same wait as a new page. | The SHA gate: bytes that did not change are never rewritten. Changed bytes overwrite the body and the metadata file. | Same as step 5. | `ingestion/common/engine.py` (`content_sha`, `plan_sync`) |
| 7. Deleted page | The page stops answering after the Knowledge Base job ends. | A key that the listing no longer reports gets a removal marker: the S3 object and its exact rows go. A confirmed deletion gets a removal marker even in an incomplete run. The vectors stay until 1 Knowledge Base job ends `COMPLETE`. | Same delay as step 5, plus the job. | `ingestion/common/engine.py` (module docstring, "Confirmed deletions"; `plan_sync`); `docs/RUNBOOK.md`, "Withdrawn content" |
| 8. Page that cannot be read | Nothing on screen. A permanent fault (held-back document) sends the Owner an alarm email. A temporary fault sends none at once; the freshness alarm fires if the source stays stale for about 22 h. | A temporary fault: the old copy stays, the run is incomplete and the last complete sync does not move. A permanent fault (over 1 MB, not UTF-8, metadata file over cap) holds the page back. It is not fetched again until its change token changes. Its old copy gets `deprecated: true` and its exact rows go. Alarm `IngestionHeldBackAlarm` (GitLab) or `ConfluenceIngestionHeldBackAlarm`. | The page stays held back until it changes. | `ingestion/common/engine.py` (module docstring; `MAX_DOCUMENT_BYTES`, `check_metadata_cap`); `docs/RUNBOOK.md`, "Withdrawn content" and "Alarms & audit" |
| 9. Project or space that cannot be listed | Nothing on screen. The Owner gets an alarm email. | The scope is marked stale and keeps every document. The run still completes, and the last complete sync moves on with `partial` true. Employees see "Some sources could not be updated." If every scope is stale, the exporter fails. Alarm `IngestionStaleProjectAlarm` (GitLab) or `ConfluenceIngestionStaleProjectAlarm`. | Until the cause is fixed. | `ingestion/common/engine.py` (module docstring; `fail_closed_when_every_scope_is_stale`); `docs/RUNBOOK.md`, "Alarms & audit"; `frontend/packages/rag-chat-core/src/answer-view.ts` (`toIndexView`) |
| 10. Deprecated page | The page stops answering. GitLab: front matter `deprecated: true` or `status: deprecated`. Confluence: the label `deprecated`. | The metadata file gets `deprecated: true`. Retrieval drops the page while context `suppressDeprecated` is true (the default, and `true` in `deployment/production.json`). A deprecated page also loses its exact identifiers. | Same as step 5. | `ingestion/gitlab_export/content.py` (`_DEPRECATED_TRUE`, `_front_matter_deprecated`, `is_exact_eligible`); `ingestion/confluence_export/adapter.py` (`ConfluenceAdapter.list_changes`); `src/implementations/bedrock/knowledge-base-retrieval.ts` (`vectorSearchConfiguration`); `deployment/production.json` (`suppressDeprecated`) |
| 11. Index the change | Nothing. | IngestAll starts 1 Knowledge Base job for each source, one after the other, and polls it every 60 s. It has no time budget. | Polls every 60 s. The job time is not fixed in code (estimate: minutes for a small corpus). | `infra/constructs/ingest-all-construct.ts` (`IngestAllConstruct`: `StartIngestionJob-n`, `WaitIngestion-n`, `GetIngestionJob-n`); `infra/constructs/sync-timing.ts` (`SYNC_TIMING.pollInterval`) |
| 12. Commit | The page is answerable. | If the job ends `COMPLETE` with no document failures, and the export was complete, `commit` writes the last complete sync and releases the lock. | Seconds (estimate). | `infra/constructs/ingest-all-construct.ts` (`IngestAllConstruct`: `CommitSource-n`) |
| 13. Something fails | Nothing. The Owner reads the email. | 1 of 6 email subjects (see "The 6 failure emails" below the table). The last complete sync stays old. The freshness alarm fires after 22 h of silence. | Alarm window: 22 h. | `infra/constructs/sync-steps.ts` (`exportBranch`: `NotifyFailure-n`); `infra/constructs/ingest-all-construct.ts` (`NotifyInputRejected`, `NotifyFailure-n`, `NotifyHold-n`); `infra/constructs/export-all-construct.ts` (`NotifyIngestNotStarted`, `NotifyExportsAborted`); `infra/constructs/sync-timing.ts` (`FRESHNESS_ALARM_WINDOW_HOURS`) |
| 14. Exact lookup by identifier (GitLab) | The author writes `identifiers: service-repo:payments-api, route:/checkout` in the front matter. Kinds: `jira-key`, `feature-flag`, `route`, `service-repo`. | The engine indexes an identifier only when exactly 1 current document claims it. When an employee question holds the identifier, the Router looks it up and adds a `related` link. It never answers from it. The chat shows the link under "Related pages". | Same as step 5. | `ingestion/README.md`, "Front-matter contract"; `ingestion/gitlab_export/content.py` (`parse_front_matter`, `parse_identifiers`); `ingestion/common/engine.py` (`_plan_identifiers`); `src/modules/router/classifier.ts` (`IDENTIFIER_PATTERNS`); `src/modules/router/router.ts` (`relatedLinks`); `frontend/packages/rag-chat-ui/src/AnswerView.tsx` (`AnswerView`: "Related pages") |
| 15. Content that must disappear now | Employees see "Paused for a content fix". | The Owner runs the steps in "Content pause, step by step" below the table. The pause is a script, not an HTTP endpoint. | The pause takes effect on the next question (strongly consistent read). The rest takes at least 1 sync. | `docs/RUNBOOK.md`, "Content pause"; `scripts/content-pause.ts` (header comment); `src/implementations/dynamo/dynamo-freshness-check.ts` (`DynamoFreshnessCheck.authorizeAnswering`) |

**The 6 failure emails** (step 13). `SOURCE` is `gitlab` or `confluence`.

| Subject | Sent when | Construct (state) |
|---|---|---|
| "RAG sync: export failed (SOURCE)" | The export of that source failed. | `sync-steps.ts` (`exportBranch`: `NotifyFailure-n`) |
| "RAG sync: ingest failed (SOURCE)" | The Knowledge Base job failed, or gave an unexpected result. | `ingest-all-construct.ts` (`NotifyFailure-n`) |
| "RAG sync: ingest outcome unknown (SOURCE) - lock held until it expires" | The job may still run. The lock is not released; it ends when it expires. | `ingest-all-construct.ts` (`NotifyHold-n`) |
| "RAG sync: export aborted" | ExportAll failed outside every source branch, for example a result over the state size limit. | `export-all-construct.ts` (`NotifyExportsAborted`) |
| "RAG sync: IngestAll did not start" | ExportAll could not start IngestAll. | `export-all-construct.ts` (`NotifyIngestNotStarted`) |
| "RAG sync: ingest input rejected" | The IngestAll input is not version 2 for the configured sources. | `ingest-all-construct.ts` (`NotifyInputRejected`) |

**Content pause, step by step** (step 15; Part 7 draws it; source: `docs/RUNBOOK.md`, "Content pause").

1. Run `pnpm run content-pause pause`. It sets the Content pause item (`pk=content-pause`). Every question gets 503 `content/paused`.
2. Remove the project or space from the Allowlist, and deploy.
3. Run a sync.
4. Check S3, the exact index and the Knowledge Base job.
5. Run `resume` with the 3 verification flags.
6. A second withdrawal needs fresh checks.

## The longest wait from an edit to an answer

The longest healthy wait is the longest schedule gap plus 1 healthy run.

- The longest gap is 15 h. An edit made just after the 12:00 UTC run read the source waits until 03:00 UTC.
- The code assumes a healthy run takes up to 4 h (`HEALTHY_RUN_HOURS`). A typical steady-state run is under 1 h (a code comment, estimate).
- The total is 15 h + 4 h = **19 h** (constant `MAX_HEALTHY_LAST_COMPLETE_SYNC_SILENCE_HOURS` in `infra/constructs/sync-timing.ts`).
- A skipped source adds the next gap: up to 9 h or 15 h more.
- A deleted page needs a successful Knowledge Base job as well. The wait is the same, but the job must end `COMPLETE`.
- A first import of a long list takes longer. The 960-project figure of about 6 h is an estimate in `DEPLOYER.md`.
