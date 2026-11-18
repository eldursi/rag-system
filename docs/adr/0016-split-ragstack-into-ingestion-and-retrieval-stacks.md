# Split RagStack into IngestionStack + RetrievalStack; Step Functions owns KB sync

**Status: accepted 2026-07-12 (architecture rethink session). Pre-implementation.**

The single `RagStack` couples the index-building lifecycle to the serving lifecycle: neither can be deployed, torn down, or evolved independently, and hosting two retrieval candidates (ADR-0015's Managed Knowledge Base path and S3 Vectors challenger) in one stack compounds the blast radius. The user mandated separate CDK stacks for ingestion and retrieval.

**Decision:** two stacks with a one-way dependency (`RetrievalStack → IngestionStack`).

- **IngestionStack** owns everything about *building the index*: the corpus S3 bucket, the GitLab export Lambda (unchanged: SHA-gated writes, tombstones), the DynamoDB exact-lookup table, **both retrieval candidates** (the Managed Knowledge Base path's `ManagedKbConstruct`, the S3 Vectors challenger's native `CfnKnowledgeBase` + `CfnVectorBucket`/`CfnIndex`), the GitLab token secret, and the sync orchestration. It exports KB IDs and table names (CloudFormation exports or SSM parameters).
- **RetrievalStack** owns everything about *serving queries*: the API Gateway REST `/query` + resource-policy IP allowlist, the query Lambda, the Guardrail, the DynamoDB cost-guard table + Budgets circuit-breaker, and the audit log group. It consumes the exported KB IDs; the `RetrievalPort` wiring selects the Managed Knowledge Base adapter or the S3 Vectors challenger adapter per request/flag for the measured comparison.
- Rejected placements: KBs in RetrievalStack (inverts the dependency - ingestion would depend on serving); a third shared Data stack (cleaner lifecycles, but exceeds the mandated two stacks for no current need - revisit if teardown independence of the index itself becomes real); staying single-stack (forfeits the independence that motivated the split).

**Step Functions sync (replaces fire-and-forget):** the nightly flow becomes EventBridge → export Lambda → a small state machine running `StartIngestionJob` for **both KBs in parallel**, polling each to `COMPLETE`, alarming (SNS) on failure. Today the export Lambda fires one `StartIngestionJob` and never observes the outcome; with two KBs that must stay in lockstep for a fair comparison, unobserved sync failure would silently corrupt the result. This is the "Step Functions where it makes sense" case - ~~Express workflow~~ **Standard workflow** (see the 2026-07-13 amendment below), cost in pennies.

**Consequences:**
- CloudFormation resource moves: since only dev is deployed, the migration path is `cdk destroy` + redeploy of the two new stacks (prod, when it exists, deploys fresh via CI). No resource-retention gymnastics.
- `infra/app.ts` splits; the region fitness test must assert eu-west-1 on **every** stack (it already iterates stacks - verify it picks up both).
- DynamoDB table split rule: **exact-lookup** table is ingestion-owned (written by export, read cross-stack by retrieval); **cost-guard** table is retrieval-owned (nothing in ingestion touches it).
- `DEPLOY.md`, `docs/01_architecture §6` folder shape, and the deploy scripts gain a two-stack reality once implemented; until then this ADR records the intent.

## Amendment - 2026-07-13: Standard workflow, not Express

The "Express workflow" call above was wrong: Express workflows cap at **5 minutes**, and polling two `StartIngestionJob`s to COMPLETE on a real corpus will routinely exceed that. The sync state machine is a **Standard** workflow (still pennies at nightly frequency). Express may be reconsidered only with measured proof that both ingestion jobs reliably finish under the cap. (`docs/09` Phase 6 already said "Standard unless Express duration is proven safe"; this amendment makes the ADR agree with the plan.)

## Amendment - 2026-11-18 - status, allowlist and sync shape

The decision (two stacks, one-way dependency) stands and the text above stays as written. Several
statements in it describe a target that the build no longer follows.

- **Status.** The two stacks are built and synthesised (`infra/ingestion-stack.ts`,
  `infra/retrieval-stack.ts`). "Pre-implementation" is out of date. The legacy `RagStack` still
  exists until the cutover soak ends (ADR-0017).
- **One Knowledge Base, not two.** ADR-0017 chose S3 Vectors, so IngestionStack owns one classic
  Knowledge Base on S3 Vectors. The "both retrieval candidates" in IngestionStack are the legacy
  `RagStack` engine and the target engine, not two candidates under comparison.
- **The sync no longer runs both Knowledge Bases in parallel.** The state machine runs one branch per
  source, sequentially, against the one Knowledge Base. Parallel `StartIngestionJob` calls on one
  Knowledge Base only produce `ConflictException` errors (`sync-workflow-construct.ts`). A change-only
  sync (D-77) and a resumable first sync (D-96) replaced the full nightly export.
- **No IP allowlist.** RetrievalStack no longer has a resource-policy IP allowlist. It was deleted
  by [ADR-0019](0019-public-unauthenticated-query-api-no-ip-allowlist.md) (D-48). The optional
  `secret-header` mode is a check in the Lambda ([ADR-0020](0020-api-protection-modes-none-and-secret-header.md)).
- **Jira is not in the retrieval path.** The live tier was deleted (D-47), so the stack list above
  has no Jira dependency.
- **Conditional, ticket 17 (chunking, not built).** If the chunking A/B (ticket 17) adopts section
  objects, IngestionStack gains a second, experimental Knowledge Base with its own S3 Vectors index
  and a sibling prefix `gitlab-sections/`, and this ADR's ownership list must name them. If the A/B
  does not adopt them, this amendment needs no change.
