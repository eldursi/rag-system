# ADR-0016 - 2 stacks, ingestion and retrieval; Step Functions owns the sync

- **Status:** accepted 2026-07-12. Built and deployed to dev. Rewritten 2026-11-27 to state the current rule.

## Rule today

A CDK stack is 1 unit of deployment. `infra/app.ts` builds 2 stacks with a 1-way dependency,
`RagRetrievalStack` → `RagIngestionStack`. The optional `RagDocsStack` needs `--context docsStack=true`.

**`RagIngestionStack` builds the index** (`infra/ingestion-stack.ts`):

- the corpus bucket and the `OpsAlerts` topic;
- SystemStateTable (CDK id `FreshnessTable`): ownership, freshness, the 2 latches and the counters (amended 2026-12-02, ADR-0024);
- the S3 vector bucket and index, and 1 classic Knowledge Base with 1 data source per indexed prefix
  (`gitlab/`, `confluence/`; ADR-0017, ADR-0021);
- the GitLab and Confluence importers and their token secrets;
- 2 Standard Step Functions state machines: ImportSource (1 execution per source on a schedule, 03:00 and 12:00 UTC) and IndexSource
  (1 run per index request from SQS; the Knowledge Base runs 1 job at a time). See ADR-0022.

**`RagRetrievalStack` serves questions** (`infra/retrieval-stack.ts`):

- the REST API (no resource policy, ADR-0019) and the query Lambda with its guardrails;
- the conversation table, the feedback table and the audit log group;
- the budgets, the Budget watcher (ADR-0007) and the thumbs-down email: an EventBridge Pipe from the feedback
  table stream to `OpsAlerts` (amended 2026-12-03, [D-270](../decision-log.md#d-270); it was a Lambda);
- the observability alarms.

It reads the ingestion stack's identifiers (tables, source list, topic, vector index ARN, embedding model ARN) across stacks. (Amended 2026-12-01: the Knowledge Base id is no longer passed, D-254, D-255.)

**Table rule.** SystemStateTable stays in the ingestion stack, where it was the freshness table. The retrieval stack
reads its name and ARN across stacks. The query Lambda and the Budget watcher each get only their own keys (ADR-0024).
The thumbs-down email Pipe reads no key there (amended 2026-12-03, [D-270](../decision-log.md#d-270)). The exact-lookup table and the cost table are retired.

**Sync rule.** The workflows are Standard, not Express: Express stops after 5 minutes, and an ingestion job can run
longer. Ingestion jobs never run in parallel on 1 Knowledge Base: parallel `StartIngestionJob` calls return
`ConflictException`.

## Why

The index changes often; serving must stay stable. Separate stacks let us deploy, change or remove one without the
other. Rejected: the Knowledge Base in the retrieval stack (ingestion would depend on serving), a third data stack
(not needed yet) and a single stack.

## History

- 2026-07-12: 2 stacks to host 2 engines under comparison, with an IP allowlist on the API (D-02).
- 2026-07-13: the sync workflow became Standard, not Express (D-13).
- 2026-11-18: 1 Knowledge Base, not 2 (ADR-0017). The IP allowlist was deleted (ADR-0019, D-48). Sync of changes
  only (D-77).
- 2026-11-25: the legacy `RagStack` was deleted (D-109). ExportAll and IngestAll replaced the single sync machine
  (D-133). 2026-12-02: IngestSource, started through SQS, replaced IngestAll (ADR-0022). Both data sources use semantic chunking (ADR-0021).
- 2026-11-26: the schedule is 2 runs a day, 03:00 and 12:00 UTC (D-137).
- 2026-11-27: both exporters use 1 construct, `SourceExportConstruct` (D-187).
