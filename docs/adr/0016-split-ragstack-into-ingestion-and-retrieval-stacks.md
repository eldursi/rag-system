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
