# ADR-0016 - 2 stacks, ingestion and retrieval; Step Functions owns the sync

- **Status:** accepted
- **Date:** 2026-12-03
- **Decision:** `infra/app.ts` builds 2 stacks, `RagIngestionStack` (builds the index) and `RagRetrievalStack` (serves questions), with a 1-way dependency from retrieval to ingestion, and the sync runs as Standard Step Functions workflows.
- **Decided by:** owner

## Context

A CDK stack is 1 unit of deployment: CloudFormation deploys, changes and removes its resources together.

The index changes often: importers run on a schedule and every run can change the corpus and the Knowledge Base. Serving questions must stay stable. In 1 stack, each change to the importers or the Knowledge Base deploys together with the API and the query Lambda, and removing one part removes the other with it.

A sync also has a time limit to respect. An ingestion job (the Knowledge Base's run that indexes new or changed documents) can run longer than 5 minutes, and a Knowledge Base accepts 1 job at a time: parallel `StartIngestionJob` calls return `ConflictException`.

## Decision

`infra/app.ts` builds 2 stacks with a 1-way dependency, `RagRetrievalStack` → `RagIngestionStack`. The optional `RagDocsStack` needs `--context docsStack=true`.

**`RagIngestionStack` builds the index** (`infra/ingestion-stack.ts`):

- the corpus bucket and the `OpsAlerts` topic;
- SystemStateTable (CDK id `FreshnessTable`): ownership, freshness, the 2 latches and the counters (ADR-0024);
- the S3 vector bucket and index, and 1 classic Knowledge Base with 1 data source per indexed prefix
  (`gitlab/`, `confluence/`; ADR-0017, ADR-0021);
- the GitLab and Confluence importers and their token secrets;
- 2 Standard Step Functions state machines: ImportSource (1 execution per source on a schedule, 03:00 and 12:00 UTC) and IndexSource
  (1 run per index request from SQS; the Knowledge Base runs 1 job at a time). See ADR-0022.

**`RagRetrievalStack` serves questions** (`infra/retrieval-stack.ts`):

- the REST API (no resource policy, ADR-0019) and the query Lambda with its guardrails;
- the conversation table, the feedback table and the audit log group;
- the budgets, the Budget watcher (ADR-0007) and the thumbs-down email: an EventBridge Pipe from the feedback
  table stream to `OpsAlerts` ([D-270](../decision-log.md#d-270));
- the observability alarms.

It reads the ingestion stack's identifiers (tables, source list, topic, vector index ARN, embedding model ARN) across stacks. The Knowledge Base id is not passed (D-254).

**Table rule.** SystemStateTable lives in the ingestion stack. The retrieval stack reads its name and ARN across stacks. The query Lambda and the Budget watcher each get only their own keys (ADR-0024). The thumbs-down email Pipe reads no key there.

**Sync rule.** The workflows are Standard, not Express: Express stops after 5 minutes, and an ingestion job can run longer. Ingestion jobs never run in parallel on 1 Knowledge Base.

We considered putting the Knowledge Base in the retrieval stack. We did not choose it because ingestion would then depend on serving. We considered a third data stack. We did not choose it because it is not needed yet. We considered a single stack. We did not choose it because it ties the deployment of the index to the deployment of serving.

## Consequences

- Ingestion and retrieval deploy, change or remove independently of each other.
- The retrieval stack depends on the ingestion stack, so the ingestion stack deploys first and cannot be removed while retrieval exists.
- The retrieval stack reads identifiers across stacks, so a change to an exported identifier in ingestion affects retrieval.
- Standard workflows have no 5-minute limit, so a long ingestion job completes.
- We revisit this decision if a third data stack becomes necessary.
