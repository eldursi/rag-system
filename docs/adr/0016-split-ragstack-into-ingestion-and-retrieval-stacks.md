# Split RagStack into IngestionStack + RetrievalStack; Step Functions owns KB sync

**Status: accepted 2026-07-12. Implemented; deployed to dev.**

A CDK stack is one unit of deployment. The single `RagStack` ties the life cycle of building the index to the life cycle of serving queries. We cannot deploy, remove or change one without the other. If we host two retrieval candidates in one stack (the Managed Knowledge Base path and the S3 Vectors challenger of ADR-0015), a fault can reach more of the system. The user required separate CDK stacks for ingestion and for retrieval.

**Decision:** two stacks with a one-way dependency (`RetrievalStack → IngestionStack`).

- **IngestionStack** owns everything about *building the index*:
    - the S3 bucket for the corpus;
    - the GitLab export Lambda (unchanged: writes gated by SHA, and tombstones);
    - the DynamoDB table for exact lookup;
    - **both retrieval candidates**: `ManagedKbConstruct` of the Managed Knowledge Base path, and the native `CfnKnowledgeBase` plus `CfnVectorBucket`/`CfnIndex` of the S3 Vectors challenger;
    - the secret for the GitLab token;
    - the orchestration of the sync.

  It exports the KB IDs and the table names (as CloudFormation exports or SSM parameters).
- **RetrievalStack** owns everything about *serving queries*:
    - the API Gateway REST `/query`, with an IP allowlist in a resource policy;
    - the query Lambda;
    - the Guardrail;
    - the DynamoDB table for the cost guard, and the Budgets circuit-breaker;
    - the audit log group.

  It uses the exported KB IDs. The wiring of `RetrievalPort` selects the Managed Knowledge Base adapter or the S3 Vectors challenger adapter for each request or flag, for the measured comparison.
- Placements that we rejected:
    - The KBs in RetrievalStack. This inverts the dependency, because ingestion would depend on serving.
    - A third stack for shared data. Its life cycles would be cleaner, but it exceeds the two stacks that the user required, and we have no need for it now. We revisit it if the index itself needs to be removed on its own.
    - A single stack. It gives up the independence that was the reason for the split.

**Step Functions sync (replaces fire-and-forget):** the nightly flow becomes EventBridge → export Lambda → a small state machine. The state machine runs `StartIngestionJob` for **both KBs in parallel**. It polls each job until it is `COMPLETE`. It sends an alarm (SNS) on failure. Today the export Lambda fires one `StartIngestionJob` and never watches the outcome. With two KBs, both must stay in step for a fair comparison. If a sync failed without anyone seeing it, the result would be wrong without any sign. This is the case of "Step Functions where it makes sense". The workflow type is ~~Express workflow~~ **Standard workflow** (see the amendment of 2026-07-13 below). The cost is a few pennies.

**Consequences:**
- The resources in CloudFormation move. Only dev is deployed. So the migration path is `cdk destroy` and a new deploy of the two new stacks. Prod, when it exists, deploys fresh through CI. We need no tricks to retain resources.
- `infra/app.ts` splits in two. The region fitness test must assert eu-west-1 on **every** stack. It already loops over the stacks. We verify that it picks up both.
- The rule for splitting DynamoDB tables: the **exact-lookup** table belongs to ingestion (export writes it, and retrieval reads it across stacks). The **cost-guard** table belongs to retrieval (nothing in ingestion touches it).
- `DEPLOY.md`, the folder shape in `docs/01_architecture §6` and the deploy scripts must describe two stacks once we implement this. Until then, this ADR records the intent.

## Amendment - 2026-07-13: Standard workflow, not Express

The choice of an "Express workflow" above was wrong. Express workflows stop after **5 minutes**. Polling two `StartIngestionJob`s to COMPLETE on a real corpus will often take longer. The sync state machine is a **Standard** workflow. At a nightly frequency it still costs a few pennies. We may reconsider Express only if we measure that both ingestion jobs always finish under the limit. (`docs/09` Phase 6 already said "Standard unless Express duration is proven safe". This amendment makes the ADR agree with the plan.)

## Amendment - 2026-11-18 - status, allowlist and sync shape

The decision (two stacks, one-way dependency) stands, and the text above stays as written. Several statements in it describe a target that the build no longer follows.

- **Status.** We built and synthesised the two stacks (`infra/ingestion-stack.ts`, `infra/retrieval-stack.ts`). "Pre-implementation" is out of date. The legacy `RagStack` still exists until the cutover soak ends (ADR-0017). (A soak is a period of watching the new system before we remove the old one.)
- **One Knowledge Base, not two.** ADR-0017 chose S3 Vectors. So IngestionStack owns one classic Knowledge Base on S3 Vectors. The "both retrieval candidates" in IngestionStack are the engine of the legacy `RagStack` and the target engine. They are not two candidates under comparison.
- **The sync no longer runs both Knowledge Bases in parallel.** The state machine runs one branch for each source, one after the other, against the one Knowledge Base. Parallel `StartIngestionJob` calls on one Knowledge Base only produce `ConflictException` errors (`sync-workflow-construct.ts`). A sync of changes only (D-77) and a first sync that can resume (D-96) replaced the full nightly export.
- **No IP allowlist.** RetrievalStack no longer has an IP allowlist in a resource policy. [ADR-0019](0019-public-unauthenticated-query-api-no-ip-allowlist.md) deleted it (D-48). The optional `secret-header` mode is a check in the Lambda ([ADR-0020](0020-api-protection-modes-none-and-secret-header.md)).
- **Jira is not in the retrieval path.** We deleted the live tier (D-47). So the list of stacks above has no dependency on Jira.
- **Conditional, ticket 17 (chunking, not built).** The A/B test of chunking (ticket 17) may adopt section objects. If it does, IngestionStack gets a second, experimental Knowledge Base. That KB has its own S3 Vectors index and a sibling prefix `gitlab-sections/`. The list of ownership in this ADR must then name them. If the A/B test does not adopt them, this amendment needs no change.
- **Update (2026-11-18, doc review).** The legacy `RagStack` is now opt-in: `infra/app.ts` builds it only with `--context legacyStack=true` (D-105). A plain `cdk synth` or `--all` builds the 2 target stacks only. Ticket 25 still deletes it after the cutover. Ticket 17 (chunking) is still not built (`Status: ready-for-agent`), so the conditional bullet above stays as it is.
- **Update (2026-11-25, D-109, D-133): 3 statements above no longer hold.**
    - The legacy `RagStack` and the `legacyStack` flag are deleted (D-109). `infra/app.ts` builds the 2 target stacks, `RagIngestionStack` and `RagRetrievalStack`, plus the optional `RagDocsStack` (`infra/app.ts`).
    - `sync-workflow-construct.ts` is gone. 2 state machines replaced the sync machine (D-133): ExportAll (`infra/constructs/export-all-construct.ts`, schedule 03:00 and 12:00 UTC, D-137) and IngestAll (`infra/constructs/ingest-all-construct.ts`). Ingestion jobs still run one at a time against the 1 Knowledge Base.
    - The conditional bullet on chunking (ticket 17) is closed: both data sources use semantic chunking ([ADR-0021](0021-semantic-chunking-on-both-kb-data-sources.md), D-128). No section-object Knowledge Base exists.

**Amendment 2026-11-26:** "nightly" above now means 2 runs a day, at 03:00 and 12:00 UTC (D-137).
