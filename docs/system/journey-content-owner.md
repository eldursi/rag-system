# Journey 2: A content owner publishes, changes or removes a page

The system reads approved GitLab Markdown files and Confluence pages. The Content owner writes the source page.
The Owner receives sync alerts. The system does not notify the Content owner when a page is indexed.

## How a change reaches answers

<div role="region" aria-label="On each scheduled run, changed documents are detected, written, removed and indexed. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/slides/sync-path.png"><img src="../assets/slides/sync-path.png" alt="On each scheduled run, changed documents are detected, written, removed and indexed" style="width: 1200px; max-width: none;"></a>
</div>

Scroll horizontally or open the image to read the diagram.

[View the steps](../assets/slides/sync-path.gif)

<div role="region" aria-label="IngestSource indexes content and records the last complete sync. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/slides/sync-path-2.png"><img src="../assets/slides/sync-path-2.png" alt="IngestSource indexes content and records the last complete sync" style="width: 1200px; max-width: none;"></a>
</div>

Scroll horizontally or open the image to read the diagram.

[View the steps](../assets/slides/sync-path-2.gif)

```mermaid
flowchart LR
  A["Content owner saves a page"] --> B["Scheduled sync copies changed content"]
  B --> C["Knowledge Base indexes the content"]
  C --> D["Employees can ask about the page"]
```

1. The Owner approves the project or space. Its content must be employee-readable and approved by its Content owner.
2. The Deployer adds the project or space to the approved source list and deploys the change.
3. The Content owner saves a Markdown file in GitLab or a page in Confluence.
4. The next scheduled sync reads changed content. There is no webhook. GitLab and Confluence sync as 2 separate runs, so 1 source never waits for the other.
5. When a source has exported, it sends 1 ingestion request. A Knowledge Base ingestion job then indexes the content.
   The Knowledge Base runs 1 job at a time, so the 2 sources index in turn. A successful job makes the change available to answers.

The sync starts at 03:00 and 12:00 UTC. The longest schedule gap is 15 hours.
The system assumes a healthy run takes up to 4 hours. Together, these give a **19-hour healthy-run estimate**.
This is not a deadline. A skipped run, a failure, a first import, or a longer indexing job can extend the wait.
The first import of about 960 projects is estimated at 6 hours for export, plus indexing.

Source: [sync timing](architecture.md#the-ingestion-path-end-to-end) and [deployer guide](../deployer-guide.md).

## Changed, deleted and deprecated pages

- **Changed:** the sync writes a new copy when the content changes. Employees can receive the new content after indexing.
- **Deleted or renamed:** the exporter marks the old page removed. Its vectors remain until a Knowledge Base job completes.
- **Deprecated:** GitLab front matter can contain `deprecated: true` or `status: deprecated`. Confluence uses the `deprecated` label.
  The default retrieval setting excludes a deprecated page after its updated metadata is indexed.
- **Exact identifiers:** GitLab authors can add identifiers in front matter. Each document keeps its own rows, so 2 pages can share an identifier. Up to 3 matches appear under “Related pages”.
  For example, `identifiers: service-repo:payments-api` identifies a service. The [architecture reference](architecture.md#stage-1-ingestion-ours-python) explains the index.

## When a sync cannot update a page

- **A page cannot be read temporarily:** the old copy stays. The export is incomplete and the last complete sync does not advance.
- **A page is held back:** a page over 1 MB, invalid UTF-8, or metadata over the cap is held back.
  The old copy stays, but its metadata is marked deprecated and its exact identifiers are removed.
  The exporter retries the page after its source version changes. The index reports a partial update, and the Owner receives an alarm.
- **A project or space cannot be listed:** its old content remains. Answers can still use that content.
  The index reports a partial update and the Owner receives an alarm. If every scope is stale, the exporter fails.
- **The indexing job fails:** the last complete sync does not advance. The Owner receives a failure alert.
- **Another run holds the source lock:** that source is skipped and waits for a later sync. The other source is not affected.

After about 22 hours without a new complete sync, a freshness alarm alerts the Owner. After 48 hours, the default setting warns readers that the docs may be out of date.
An old or partial index does not stop answers. See [failure modes](failure-modes.md) and the [Runbook](../RUNBOOK.md#content-pause-blocks-every-answer).

## Content that must disappear now

Tell the Owner immediately. Deleting a source page alone does not remove its indexed vectors at once.

1. The Owner sets the Content pause. It blocks new answers while the removal is in progress.
2. For a project or space, the Deployer removes it from the approved source list and deploys. For 1 file, delete it at the source.
3. Follow the [urgent removal procedure](../RUNBOOK.md#withdrawn-content) to remove stored objects when required and start a sync.
4. The Owner confirms the Knowledge Base job completed. The Owner checks the stored objects, an identifier query,
   and a question about the withdrawn text.
5. The Owner resumes answering only after the required checks pass. If a check fails, keep the pause on.

The pause does not retract answers already delivered. It does not guarantee cancellation of a request already running.

## Related pages

- [User journeys](journeys.md): the other reader journeys.
- [Connect data sources](../13_connecting_data_sources.md): source approval and setup.
- [System architecture](architecture.md#the-ingestion-path-end-to-end): the sync path and code entry points.
- [Runbook: withdrawn content](../RUNBOOK.md#withdrawn-content): the complete removal procedure.
