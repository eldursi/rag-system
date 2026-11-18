> **Archived 2026-11-18.** Historical record; it describes the system as it was on 2026-07-14. Current facts: AGENTS.md, docs/decision-log.md, docs/system/.

# S3 Vectors Build - Detailed Design By Part (2026-07-14, ADR-0017)

> Companion to `10_next_phase_vertical_slices.md` (the slice/milestone order). This document
> designs each part in enough detail to build from. Anything marked `[VERIFY]` must be proven
> in the dev account before dependent behavior is trusted - per the working agreement and
> ADR-0011. **Build mode (owner direction 2026-07-14): no throwaway code and local-first.**
> All production code is written and validated by `cdk synth` + unit/fitness tests with zero
> AWS calls; `[VERIFY]` items are resolved during the **first manual laptop `cdk deploy` to
> dev** (no CI/CD pipeline exists yet), with evidence recorded in `STEP0_CONSOLE_GATE.md`
> and fixes landing in the production constructs themselves.
>
> **Codex-reviewed 2026-07-14 (session 019f5f95-0cc1-7811-8371-a2e711fd269f); all findings
> folded in below** - notably: the ingestion-job-ID handoff and single-flight rule in the
> sync machine, the exact-tier cost hole, the expanded proof register, alarms/retention,
> the immutable-snapshot cutover with soak period, and the UI moved out of this design to
> the backlog.

## Part 0 - Strategy decisions that shape everything else

**D1 - Fresh resources, no CloudFormation migration.** The new stacks create *new* buckets,
tables, and log groups. Nothing is moved out of `RagStack` (moving stateful resources between
stacks risks orphaning or deleting them). The corpus is replayable by design (GitLab export
re-runs; sample corpus re-seeds), so a fresh corpus bucket and a fresh exact-lookup table are
cheaper than a migration. `RagStack` stays deployed until the cutover soak period ends
(Part 5).

**D2 - Chunking is a one-way door.** A Bedrock data source's parsing/chunking configuration
cannot be changed after creation - changing it means recreating the data source and
re-ingesting. Default choice: **fixed-size chunks, 512 tokens, 20% overlap** `[VERIFY the
current option set and limits in-console before creation]`. Rationale: our corpus is already
clean, small Markdown docs; revisiting chunking = recreate the data source (cheap while the
corpus is small).

**D3 - Tier semantics under the new engine (codex-corrected).** The classic KB exposes
*both* runtime calls: plain `Retrieve` (no generation) and `RetrieveAndGenerate`.
- **Exact tier:** stays on plain `Retrieve` for its supplemental evidence - today's router
  discards any generated answer on this path and synthesises from passages
  (`router.ts`), so paying Haiku there would be pure waste. No generation ⇒ no cost-guard
  change needed on this tier, exactly like today.
- **Standard tier (everything else):** `RetrieveAndGenerate`, **always behind the cost
  guard** - it is the metered, generating call, taking over the role the agentic call had.
- `RetrievalMode` keeps its current values; on this adapter `simple` ⇒ `Retrieve`,
  `agentic` ⇒ `RetrieveAndGenerate`. The router needs no type changes, only the lane
  mapping; multi-hop loss is ADR-0017 accepted risk 3.

**D4 - The cost guard survives with the same port.** `CostGuardPort.authorizeAgenticCall`
keeps its name (renaming touches protected tests) but now gates every `RetrieveAndGenerate`
call (D3). The historical 2,000/day cap assumption is superseded for day-one deployment by the
conservative 10-per-UTC-day default. Recorded here so nobody "fixes" the name
mid-build.

**D5 - Both guardrail layers, with a defined interaction (codex-corrected).** Attach the
in-call guardrail under `knowledgeBaseConfiguration.generationConfiguration.guardrailConfiguration`
`[VERIFY shape live]`, and keep the post-answer `AnswerPolicy`/`ApplyGuardrail` gate.
Interaction rule: if the in-call guardrail intervenes (the response's `guardrailAction`
reports it), the adapter normalizes the result to the refusal-eligible empty-answer shape,
`AnswerPolicy` returns its standard graceful refusal *without* a second `ApplyGuardrail`
call, and the audit event records both decisions. One refusal shape for users, both layers
logged.

**D6 - Error vocabulary is the existing one.** The adapter maps AWS failures into the
*current* `RetrievalError` union in `src/core/errors/errors.ts`
(timeout / backend-unavailable / invalid-query / permanent) - no new error names, no
router/test churn.

## Part 1 - IngestionStack

New stack `IngestionStack` (eu-west-1 asserted in constructor, like `RagStack`).

**Resources it owns:**

| Resource | Notes |
|---|---|
| Corpus bucket (S3) | Private, SSE-S3. Dev: auto-empty + DESTROY; prod: RETAIN |
| Vector bucket (`AWS::S3Vectors::VectorBucket` L1) | Deletable only when empty - dev teardown needs an empty-first step `[VERIFY behavior]`; prod: RETAIN |
| Vector index (`AWS::S3Vectors::Index` L1) | `dataType: float32`, dimension **1024** (Titan Text Embeddings V2), distance metric **cosine** `[VERIFY all three against the KB's requirements at creation]`. Non-filterable metadata keys (max 10): put the long fields there - source URL, title - so they don't eat the 2 KB filterable budget `[VERIFY cap mechanics in slice 0]` |
| Knowledge Base (`CfnKnowledgeBase`) | `type: VECTOR`; `storageConfiguration.type: S3_VECTORS` with **`vectorBucketArn` + `indexArn`** (ARNs, not names - per CFN `S3VectorsConfiguration`); embedding model Titan V2 ARN |
| KB service role (IAM) | May start permissive on the **first dev deploy only**, then tightened to the exact least-privilege actions + ARNs proven live (S3 read on corpus prefix, S3 Vectors query/put/delete on the index, `bedrock:InvokeModel` on Titan V2, KMS if used) before the slice's commit |
| Data source (`CfnDataSource`) | S3 connector to the corpus bucket prefix; chunking per D2 |
| Exact-lookup table (DynamoDB) | Same schema as today; new physical table. Dev DESTROY / prod RETAIN |
| GitLab token secret | **New secret owned by this stack**; owner populates the token manually (same runbook step as today); rotation is manual with a named owner - automated rotation is out of scope and recorded as such |
| GitLab export Lambda | The existing Python package unchanged **except** `StartIngestionJob` moves out of the handler in the *same slice* that lands the state machine - until then the Lambda keeps triggering sync so indexing always has an owner (codex sequencing fix). Schedule + DLQ as today |
| Sync state machine | Part 2 |
| Log groups | Explicit retention on every Lambda/state-machine log group (carry today's audit-retention discipline forward) |

**Exports (trimmed per codex):** KB ID, data source ID, exact-table name + ARN, sync state
machine ARN. **Not** the corpus or vector bucket - serving has no business knowing ingestion
internals; add an export only when a concrete IAM need appears.

**Tests:** region fitness on the stack; two-stack ownership fitness test (each resource type
asserted into exactly its owning stack); synth-level IAM assertions for the KB role; a
removal-policy fitness check (prod = RETAIN on all stateful resources).

## Part 2 - Sync state machine (Standard Step Functions, codex-corrected)

```
RunExport            Lambda invoke (GitLab export; returns changedCount)
StartIngestion       SDK integration bedrock-agent:startIngestionJob
                       Parameters: KnowledgeBaseId, DataSourceId,
                                   ClientToken.$ = deterministic per execution
                                   (e.g. States.UUID() stored at execution start,
                                   so a retry of the state reuses it)
                       ResultSelector captures $.IngestionJob.IngestionJobId
WaitTerminal         Wait 60s → GetIngestion (SDK: getIngestionJob with
                       KnowledgeBaseId, DataSourceId, IngestionJobId.$ from above)
                       → Choice: COMPLETE → RecordSuccess (CloudWatch metric
                                  `LastSuccessfulSyncEpoch`) → Succeed
                                 FAILED | STOPPED → NotifyFailure (SNS ops-alerts) → Fail
                                 else → WaitTerminal
Timeout              4h overall; loop guard max 240 polls
```

- **Single-flight (codex):** the EventBridge rule targets the state machine; an execution
  first checks for a running sibling (ListExecutions RUNNING) and exits cleanly if one
  exists. `StartIngestionJob`'s `ConflictException` (a job already running on the data
  source) is handled explicitly: treat as attach-and-poll, not failure - today's Python
  swallows it silently (`aws_adapters.py`); the state machine makes it visible.
- Retry policy: `StartIngestion`/`GetIngestion` get standard SDK retry (2 retries, backoff);
  `RunExport` is not auto-retried (idempotent, but retries hide real failures; the DLQ
  covers the Lambda side).
- Always runs `StartIngestion` even at zero changes (managed sync no-ops cheaply; heals a
  previously failed sync - preserves today's invariant).
- Exact Step Functions SDK-integration names, parameter casing, and status strings are
  **slice-0 proof items** (see register).

**Tests:** definition snapshot fitness test (states, terminal handling, single-flight guard
present); Python unit test proving the export handler no longer calls `StartIngestionJob`
once the state machine owns it.

## Part 3 - The retrieval adapter (`src/adapters/bedrock/s3-vectors-retrieval.ts`)

Implements the existing `RetrievalPort`. **Built only after the D3 tier semantics are locked
(codex sequencing demand).**

- **`simple` mode → `Retrieve`:** plain retrieval, no generation, used by the exact tier.
- **`answer` mode → `RetrieveAndGenerate`:** `retrieveAndGenerateConfiguration.type:
  "KNOWLEDGE_BASE"`; `knowledgeBaseConfiguration`: exported KB ID, `modelArn` = the `eu.`
  Haiku inference-profile ARN **proven in slice 0** (never typed from memory),
  `retrievalConfiguration.vectorSearchConfiguration.numberOfResults` = **12** default,
  env-configurable (valid range 1–100 per the API reference - confirm live), guardrail per
  D5.
- **Citations (codex-corrected):** primary source is each `retrievedReference.location`
  (S3 URI); sidecar metadata keys are the *secondary* source for title/date - exact key
  names are a live-verification item, not an assumption. Span offsets from
  `generatedResponsePart.textResponsePart.span`. The serving response stays byte-compatible
  with today's shape so the cutover comparison is fair and clients don't change.
- **Errors:** mapped into the existing `RetrievalError` union (D6). No throws across the
  boundary.
- **Timeouts:** `AbortSignal.timeout`, default 25s (inside API Gateway's 29s), configurable.

**Tests:** mocked-client unit tests: happy path with citations; empty-results path (produces
refusal-eligible empty evidence, not a throw); each error-union member; timeout;
location-first citation extraction with metadata fallback; guardrail-intervened path
normalizing to refusal (D5). Plus `compose.ts` wiring test.

## Part 4 - RetrievalStack

**Resources it owns:** REST API + resource-policy IP allowlist (same validated
`allowedCidrs` flag, TEST-NET closed default), Query Lambda (composition root selecting the
adapter via env), Guardrail (`CfnGuardrail`, contextual grounding BLOCK at the configurable
threshold), cost-guard table + kill-switch item, Budgets alarm + SNS + circuit-breaker
Lambda, audit log group **with explicit retention**, stage throttling + reserved concurrency
(carried forward from today's stack).

**Alarms (codex addition - carried into CDK, not left to "later"):** API 5xx rate; API
throttle count; Query Lambda errors + duration p95; circuit-breaker Lambda errors; sync
state machine failed-executions (lives with IngestionStack but alerts the same `ops-alerts`
SNS topic); Budgets alarm as today. Ops topic is separate from the cost topic.

**Imports:** the IngestionStack exports only. A fitness test asserts RetrievalStack contains
no S3 bucket, no KB, no data source, and no ingestion Lambda.

**Query Lambda flow (unchanged logic, new engine):** allowlist (edge) → parse + idempotency
key → classifier → exact tier (Dynamo + `Retrieve`) or standard tier (cost guard authorize →
`RetrieveAndGenerate`) → AnswerPolicy per D5 → audit (fail-closed on answered, best-effort
on rejected) → respond.

**Live verification (dev):** grounded cited answer 200; out-of-corpus refusal 200
`refused:true`; 403 off-allowlist; 429 over-cap; 429 kill-switch; audit rows present -
the same six checks that proved the old stack.

## Part 5 - Cutover (codex-hardened)

**Precondition:** representative *real* approved GitLab content is indexed in both engines
first - a sample-corpus-only comparison is a dev-engine swap, not a production cutover
(codex; the slice order in `10_…` reflects this).

1. **Immutable snapshot:** freeze the corpus for the window; record a snapshot manifest -
   object keys + content SHAs, source commit IDs, exact-table row count, and the ingestion
   job IDs both engines indexed from. Both engines must provably hold identical content.
2. **Side-by-side:** run the ~30 real questions through old and new `/query`; capture both
   outputs (script in `spikes/cutover/`, throwaway).
3. **Owner judges** answer quality, citation resolution, refusal honesty. Written go/no-go.
4. **Reversible switch:** clients read the endpoint from configuration (env var / SSM
   parameter - decide at build, either is one-step reversible). Flip to the new stack.
   **Rollback = flip back.**
5. **Soak:** `RagStack` stays deployed but dark for the agreed soak period (default: 2
   weeks) with alarms watched. Only after stable soak: `cdk destroy RagStack`, delete
   `ManagedKbConstruct` + custom-resource Lambda + old adapter paths, update ADR-0017
   status, `CLAUDE.md`, `00_README`, walkthrough page.
6. **No-go at any step:** stop; failing questions + outputs to the owner (likely reopens
   ADR-0017 risk 3 - multi-hop).

**Deletion dry-run (codex):** before the real teardown, prove the retain/empty/delete path
on the dev copies (vector bucket must be emptied before delete; KB deletion order vs its
role - the M6-class orphan bug from the old stack must not recur).

## Part 6 - Response v2 (UI moved to backlog per codex)

Response v2 (still in scope here - it feeds the cutover comparison and tracing): citation
title/link/modified-date, refused/degraded status, trace ID, lane, latency, context-usage
percentage. A fitness test pins the JSON shape.

The shadcn UI is **out of this design** - backlog item in `10_…`, to be designed after the
engine is proven. Its one binding constraint stays recorded: it must live behind the same
allowlist and call only `/query` (note: CloudFront cannot sit behind a REST resource
policy - the UI slice must pick a compliant serving path).

## Part 7 - Costs (estimate; first-bill reconciliation is a register item)

| Item | Estimate | Price source to pin at reconciliation |
|---|---|---|
| S3 Vectors storage + queries | ~$1–3/mo at this corpus + 3k queries/mo | S3 Vectors pricing page |
| Titan V2 embeddings (ingest) | pennies per full re-embed at this corpus size | Bedrock pricing - embeddings |
| Haiku generation | 3k × (~2k in / ~300 out tokens) ≈ $5–10/mo | Bedrock pricing - Haiku + `eu.` profile |
| Step Functions (Standard) | < $1/mo at twice-daily cadence (~60 executions/mo) | Step Functions pricing |
| API GW + Lambda + DynamoDB + Guardrail | unchanged from today | current bill |
| Dropped: Managed KB ($4/1k agentic + $1/1k retrieves + $5/GB-mo) | −$20–25/mo at same volume | - |

Reconcile against Cost Explorer after the first full month (ADR-0006 discipline); until
then these are estimates, not commitments.

## Open `[VERIFY]` register (expanded per codex - resolved at the first dev deploy unless noted)

1. S3 Vectors KB full lifecycle via CDK: vector bucket + index (`float32`/1024/cosine) +
   `CfnKnowledgeBase` with `S3VectorsConfiguration` (ARNs) + data source synth → deploy →
   **first successful ingestion** → query → update → destroy (incl. empty-the-bucket-first
   behavior).
2. Exact `eu.` Haiku inference-profile ID + one successful `RetrieveAndGenerate` with it.
3. Sidecar fields vs the **1 KB total / 35-key** Bedrock-KB cap (D-25 amendment 2026-09-24; raw-service 2 KB filterable / 40 KB total / 50 keys is looser and does not bind); non-filterable key behavior (max 10)
   for URL/title.
4. In-call guardrail: exact `generationConfiguration.guardrailConfiguration` shape +
   `guardrailAction` response behavior (D5).
5. `numberOfResults` accepted range on both `Retrieve` and `RetrieveAndGenerate` for this
   KB type.
6. Citation shapes live: `retrievedReference.location` contents + actual metadata key names.
7. Chunking option set at data-source creation (D2) - confirm before the one-way door.
8. Least-privilege IAM: exact `s3vectors:*` action names actually required by the KB role.
9. Step Functions SDK integrations: service/action identifiers, parameter casing,
   `ClientToken` support, `IngestionJobId` result path, terminal status strings,
   `ConflictException` behavior.
10. Deletion/rollback dry-run on dev before production teardown (Part 5).
11. First-bill cost reconciliation against the Part 7 table (post-cutover, not slice 0).
