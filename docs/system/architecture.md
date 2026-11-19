# System Architecture

> **Scope and method.** This page is a code-first architecture description: every claim below was
> read out of a file in this repository and is cited by `path`.
>
> **Citations name the file, deliberately not the line.** They used to carry line numbers, and by
> 2026-09-28 they had rotted: `OpsAlerts` was cited 10 lines from where it lives, the Docs/Web
> stacks 25, `RETRIEVAL_BACKEND` 64 - and a reader had no way to tell a good citation from a stale
> one. A wrong line is worse than no line, because it reads as precise. The rows name the symbol in
> backticks; grep finds it in a second and keeps finding it after the next refactor. Do not add the
> numbers back without something that keeps them honest.
>
> **This rule is for live reference pages only.** `review-evidence/` keeps its line numbers: those
> are dated findings recording what a reviewer saw at that commit, so the number is part of the
> record rather than a pointer to follow. The four `path:LINE` citations left in live docs were
> checked on 2026-09-28 and are accurate. Where the prose docs and the
> code disagree, the code is reported as the fact and the disagreement is listed in
> [Known gaps or drift](#8-known-gaps-or-drift). Where nothing in the repo proves a claim, it is
> marked **[unverified]**. Diagrams for everything here live in
> [`diagrams.md`](diagrams.md). One question traced through the code, the seams and "where to change
> what" are in [`code-tour.md`](code-tour.md); the 2 languages and every dependency are in
> [`languages-and-dependencies.md`](languages-and-dependencies.md).
>
> This page describes the **current repository shape**, not a claim that an AWS account contains
> those resources. Authoritative current status is [`docs/decision-log.md`](../decision-log.md);
> decisions live in `docs/adr/`, and progress is in the ticket `Status:` lines under `.scratch/`.

---

## 1. What the system is

An internal Retrieval-Augmented Generation service over approved GitLab Markdown, Confluence page
text, designed for AWS in `eu-west-1`. There is no Jira tier ([D-47](../decision-log.md#d-47)). Confluence attachments are not
exported ([D-71](../decision-log.md#d-71)). A colleague posts a natural-language question to a single `/query` HTTP
endpoint and gets back a grounded answer with resolved citations, or an honest refusal when the
corpus cannot support an answer (`README.md`, `src/modules/answering/answer-policy.ts`,
`src/modules/answering/answer-policy.ts`). Refusing rather than guessing is the design intent,
and three mechanisms *reduce* that risk — the pre-flight citation check, contextual grounding and
the answerability judge — but none of them **guarantees** it: the 0.7 grounding threshold is
explicitly provisional and uncalibrated (ADR-0008,
`infra/constructs/query-api-construct.ts`), and the answerability judge **fails open**, so a
judge outage lets a faithful non-answer through (`src/modules/answering/answer-policy.ts`).

Chunking, embedding and vector storage are *managed* by Amazon Bedrock Knowledge Bases on both
engines. **Generation is managed on the S3 Vectors engine** — its one call is
`RetrieveAndGenerate` (`src/adapters/bedrock/s3-vectors-retrieval.ts`). Every question takes that
one lane ([D-53](../decision-log.md#d-53)); an exact-lookup hit never answers on its own, it only
adds a `related` link (`src/modules/router/router.ts`). The grounding, refusal and
citation-construction policy is application-owned (`src/modules/answering/answer-policy.ts`). The repository owns acquisition, routing,
grounding policy, cost control, audit and the API edge, not a hand-built vector pipeline.

## 2. Architectural style

Four styles compose, each with concrete evidence in the tree:

**a. Hexagonal (ports and adapters), strictly enforced.** Eight port interfaces live in
`src/modules/ports/` (`answer-generation-port.ts`, `exact-lookup-port.ts`, `cost-guard-port.ts`,
`freshness-gate-port.ts`, `grounding-port.ts`, `answerability-port.ts`, `audit-log-port.ts`,
`feedback-port.ts`). Every one is AWS-free: it speaks only in domain types from
`src/core/entities/entities.ts` and `Result` from `src/core/result/result.ts`. All AWS SDK use is
confined to `src/adapters/**` — `src/adapters/bedrock/`, `dynamo/`, `cloudwatch/`,
`serving/`, `secrets/`, `noop/`, plus `fake/` test doubles. The rule is machine-enforced twice: an ESLint
`no-restricted-imports` rule and the fitness test `tests/fitness/no-aws-in-core.fitness.test.ts`
(AGENTS.md rule 3).

**b. A single composition root.** `src/compose.ts` `createProductionApp(env)` is the one place
that names concrete adapters, reads configuration from environment variables, and returns
`{ router, auditLog, feedback }` (`src/compose.ts`; the `ProductionApp` shape it returns is
declared at `src/compose.ts`). `src/compose.ts`
`createFakeRouter()` builds the same object graph entirely on fakes, so the whole query path runs
with zero AWS.

**c. Errors as data, not exceptions.** Every port returns
`Promise<Result<T, SomeError>>`; errors are discriminated unions in `src/core/errors/errors.ts`.
Nothing throws across a module boundary (AGENTS.md rule 4). The serving layer maps the union
exhaustively to HTTP status codes with an `assertNever` default arm, so adding an error kind is a
compile error rather than a silent 500 (`src/modules/serving/handler.ts`).

**d. Two-stack *application* IaC with a one-way dependency.** `infra/ingestion-stack.ts` owns
*evidence*; `infra/retrieval-stack.ts` owns *judgment*. Retrieval imports only the knowledge-base ID,
exact table, freshness/control table, configured-source list, and shared operations topic. It never
reaches into the corpus bucket or exporter internals; ingestion never depends on retrieval.

*Reconciling the stack counts.* Three different numbers circulate in this repo and all three are
true once scoped, so read them as three different questions:

| Number | Scope | Source |
|---|---|---|
| **Two** | The ADR-0016/0017 *application* split described here — ingestion and retrieval | `infra/ingestion-stack.ts`, `infra/retrieval-stack.ts` |
| **Three** | The full synthesizable set: the two above **plus** `RagDocsStack`, appended only by `--context docsStack=true` (D-51), which needs the built `site/`. The CloudFront chat stack (`RagWebStack`) was removed (ticket 20) | §3.3, `infra/app.ts` |

The freshness/control table is intentionally a cross-stack input: query admission reads it to
block on the operator pause and to report the index age. A missing, stale or partial watermark answers and
warns through `index` ([D-75](../decision-log.md#d-75)); the 28-hour refusal is removed.

Two more shape-defining rules: **`eu-west-1` only**, asserted per-stack at synth time
(`infra/app.ts`, `infra/ingestion-stack.ts`, `infra/retrieval-stack.ts`,
`infra/config.ts`), and **the adapter rule** — an external-boundary port has one production
adapter plus one fake, and is only a "real seam" with two *production* adapters
(ADR-0012). Today exactly one port clears that bar: `AnswerGenerationPort` (was `RetrievalPort` until D-68). It has 3 production adapters since D-100.

## 3. Module-by-module

### 3.1 `src/` — the application layer (TypeScript, ESM, Node 24 Lambda runtime)

| Layer | Path | Owns |
|---|---|---|
| Core | `src/core/` | `result/result.ts` (the ~20-line `Result` + `match`), `entities/entities.ts` (ubiquitous language), `errors/errors.ts` (the `AppError` union), `assert.ts` (`assertNever`) |
| Ports | `src/modules/ports/` | The eight AWS-free contracts |
| Router | `src/modules/router/` | `classifier.ts` (deterministic identifier detection), `router.ts` (the one answer lane: freshness gate, cost guard, exact lookup for `related` links, retrieve, Answer policy) |
| Answering | `src/modules/answering/answer-policy.ts` | The single grounding / refusal / citation-resolution gate |
| Serving | `src/modules/serving/` | `handler.ts` (transport-agnostic `/query` logic + audit), `feedback-handler.ts` (`/feedback`) |
| Adapters | `src/adapters/` | `bedrock/` (2 answer-generation adapters: `s3-vectors-retrieval.ts` and `converse-generation.ts` (D-100); grounding, answerability; `client.ts` pins the Rerank client to eu-central-1), `dynamo/` (exact lookup, cost guard, freshness gate, feedback), `cloudwatch/` (audit), `serving/` (API Gateway edge + Lambda entry), `secrets/` (`extension-secret.ts`: reads the `secret-header` value through the Parameters and Secrets Lambda Extension, D-95), `fake/` (test fakes); `aws-client-config.ts` defines the region and the 1-attempt retry budget once (D-86) |

**Public surface.** Three exported entry points matter:
`src/adapters/serving/entry.ts` (`handler` — the Lambda export, dispatching `/feedback` vs
`/query` on `event.resource`), `src/compose.ts` (`createProductionApp`), and
`src/compose.ts` (`createFakeRouter`). Everything else is internal to the layer. `compose.ts` reads
the environment only through `readConfig`, which is built from
`contracts/query-lambda-env.contract.json`. A missing required variable fails at cold start and
names it ([D-104](../decision-log.md#d-104)).

**Dependencies.** Five AWS SDK v3 clients, all pinned `^3.1170.0`: `client-bedrock-agent-runtime`,
`client-bedrock-runtime`, `client-cloudwatch-logs`, `client-dynamodb`,
`lib-dynamodb` (`package.json` — `package.json` is the dev-dependency block). No RAG
framework: `langchain`/`langgraph` are explicitly rejected because the managed runtime owns
retrieval orchestration (AGENTS.md rule 11). Adapters share one hand-rolled narrow client shape,
`src/adapters/aws-send-client.ts` (`AwsSendClient.send`), which is what makes them mockable without
a mocking library.

### 3.2 `ingestion/` — acquisition (Python 3.14, stdlib + runtime `boto3`)

Three packages: one shared engine and 2 source adapters (D-50). Read the docstring at the top of
`ingestion/common/engine.py` first; it is the seam.

- `common/` — what every source shares. `engine.py` (`export_batch`: 1 batch of scopes; `run_sync`,
  the whole source in 1 call, reached only from tests since design 69 slice 69e; the
  `SourceAdapter`, `ObjectStore`, `ExactIndex` and `KbSync` Protocols, SHA gate `content_sha`,
  Tombstones, sync state, run summary); `protocol.py` (the 5 actions the sync machines send:
  `acquire` with the batch plan, `exportBatch`, `summarise`, `release`, `commit`; shapes in
  `contracts/sync-protocol.contract.json`, D-131); `handler.py` (`run_export`: runs 1 action and
  refuses an event without one, [D-133](../decision-log.md#d-133)); `lease.py` (the only writer of
  the source record, D-70); `retry.py` (transient-error retries and the request pacer, D-61);
  `http.py` (the one urllib JSON GET); `config.py` (env readers); `metadata.py`
  (`typed_attributes`, `serialize_sidecar`, `parse_epoch`); `aws_adapters.py` (`S3ObjectStore`,
  `BedrockKbSync`, `NoopKbSync`). `export_batch` saves the sync state every 200 documents and
  re-reads the source lock before each save. No clock decides anything: slice 69e removed the D-96
  time budget (design 69 D5).
- `gitlab_export/` — GitLab Markdown → `gitlab/<repo>/<path>` plus sidecars and exact-index rows.
  `adapter.py` (`GitLabAdapter`), `gitlab_client.py` (`GitLabHttpSource`, `urllib` only),
  `manifest.py` (the GitLab sync state), `content.py`, `aws_adapters.py` (`DynamoExactIndex`),
  `config.py`, `models.py`, `ports.py` (`GitLabSource`), `handler.py` (composition root).
- `confluence_export/` — Confluence pages as rendered HTML (`body-format=export_view`, D-126) to
  `confluence/<SPACE>/<page id>.html`; the Bedrock default parser reads them. `adapter.py` (`ConfluenceAdapter`, which also encodes its sync state),
  `confluence_client.py`, `content.py`, `config.py`, `models.py`, `ports.py`, `handler.py`.

**Public surface.** Two `lambda_handler(event, context)` functions, one per exporter, named as
CDK handler strings (e.g. `infra/constructs/confluence-ingestion-construct.ts` passes
`confluence_export.handler.lambda_handler`).

**Dependencies.** Deliberately none that need bundling: stdlib plus the Lambda runtime's `boto3`,
so `Code.fromAsset` zips the source directly with no Docker step
(`infra/constructs/ingestion-construct.ts`, `infra/constructs/python-export-lambda.ts`).
`boto3` is imported lazily inside the handler so unit tests stay boto3-free
(`ingestion/gitlab_export/handler.py`).

**Allowlists are bundled files (D-121).** Lambda environment variables hold 4 KB in total, and 960
GitLab project paths are about 47 KB. So `addPythonExportLambda` copies `ingestion/` to a temporary
folder, writes `allowed-projects.json` (GitLab) or `allowed-spaces.json` (Confluence) into its root
(`bundledFiles`, `allowlistJson`), and zips that folder. The lists come from the CDK context
`gitlabProjects` and `confluenceSpaces`. At cold start `common/allowlist.py` `load_allowlist` reads the
file and returns the whole list; a missing, empty or malformed file raises. The file content is part of
the asset hash, so a changed list redeploys the function.

### 3.3 `infra/` — AWS CDK (TypeScript, `cdk.json` → `pnpm exec tsx infra/app.ts`)

`infra/app.ts` `buildApp()` synthesizes **up to three** stacks — the two-stack application
split of §2d and one optional docs-site stack (see the stack-count table in §2d). The legacy
single `RagStack` was deleted on 2026-11-18 ([D-109](../decision-log.md#d-109)):

1. `RagIngestionStack` (`infra/ingestion-stack.ts`) — corpus bucket, exact table, S3 Vectors KB,
   two exporters, the 2 Step Functions sync machines (ExportAll, IngestAll) with their schedule,
   the `SyncNoRedrive` managed policy, the shared `OpsAlerts` SNS topic.
2. `RagRetrievalStack` (`infra/retrieval-stack.ts`) — cost table, feedback table, audit log
   group, `QueryApiConstruct` pinned to `backend: 's3-vectors'`, cost control.
4. `RagDocsStack` (`infra/web-stack.ts`, `buildDocsStack`) — CloudFront + private S3 static docs
   site, added **only by** `--context docsStack=true` (`infra/app.ts`, D-51), so a build folder never
   changes `cdk synth`. There is no chat-app stack (ticket 20).

Ten constructs and 5 helper files (`python-export-lambda.ts`, `ops-alarm.ts`, `log-retention.ts`, `sync-steps.ts`, `sync-timing.ts`) in `infra/constructs/`, plus 2 Lambdas in `infra/lambdas/` (the Budgets circuit
breaker and the opt-in `eval-runner`) and the static query console in `infra/ui/` (dev only: `queryConsole` is false in prod, ticket 20).
`infra/config.ts` holds the shared, validating context parsers plus `CORPUS_PREFIX = 'gitlab/'` and
`INDEXED_PREFIXES = ['gitlab/', 'confluence/']` (`infra/config.ts`). `infra/region.ts` (`assertEuWest1`)
is the one stack-level region check. `infra/api-protection.ts` is the registry of the 2
`apiProtection` modes, `none` (default) and `secret-header` (ADR-0020, [D-95](../decision-log.md#d-95)).

**Public surface.** `buildApp()`, `buildIngestionStack(app, isProd)`, `buildRetrievalStack(app,
ingestion, isProd)`, `buildDocsStack` — all exported so fitness tests can build
stacks cheaply without a full synth.

### 3.4 `frontend/` — three delivery surfaces and a Backstage backend plugin (separate pnpm workspace)

`frontend/package.json` is its own workspace root, independent of the CDK workspace at repo root.

- `packages/rag-chat-core` — framework-agnostic `RagClient` plus the TypeScript mirror of the
  `/query` response v2 and `/feedback` contracts, plus the answer view-model (`toAnswerView`,
  `toErrorView`, [D-60](../decision-log.md#d-60)) that both UIs render. `query()` and `submitFeedback()` **never reject**:
  network and HTTP failures come back as a discriminated `RagResult`. React hooks live behind a
  separate `@rag/chat-core/react` entry point so React stays an optional peer dependency.
- `packages/rag-chat-ui` — the shared React chat components (`RagChat`, `AnswerView`,
  `CitationCard`, `FeedbackControl`) with their own stylesheet. `RagChat` shows every turn of a
  conversation and a "New conversation" button; `useRagConversation` (`@rag/chat-core/react`) keeps the
  turns and the session id in memory only ([D-120](../decision-log.md#d-120)). A `CitationCard` shows
  only its number and its title as a link; the answer has no footer chips and does not show the trace
  id ([D-119](../decision-log.md#d-119)).
- `packages/backstage-plugin-rag` — `@internal/plugin-rag`: the `RagChatWidget` (a global button and
  drawer) and the optional `RagPage`, both rendering `@rag/chat-ui` through a MUI v4 theme bridge
  ([D-90](../decision-log.md#d-90)).
- `packages/backstage-plugin-rag-backend` — `@internal/plugin-rag-backend`: `POST /query` and
  `POST /feedback` behind Backstage sign-in. It forwards the body unchanged (D-91), adds
  `x-rag-user` (SHA-256 of the user entity ref, D-93) and, when `rag.proxySecret` is set,
  `x-rag-proxy-secret` for the API's `secret-header` mode (`src/apiProtection.ts`, D-92, D-95).
  On `/query` only it forwards `x-rag-session-id` (`withSessionHeader`, D-120).
  In that mode the API binds a conversation session to `x-rag-user` (D-122).
- `apps/standalone` — a Vite SPA that mounts `<RagChat apiBaseUrl={…} />`, with the base URL baked in
  at build time from `VITE_RAG_API_BASE_URL`.

Both Backstage packages are self-contained when packed: the frontend plugin vendors chat-core and
chat-ui into its tarball, and `pnpm run backstage:check` runs an isolated portability check of both. A real Backstage host still needs authenticated
and logged-out integration proof.

### 3.5 `eval/` — the quality gate (Python + Node, no framework)

- `golden_set.json` — categorized cases (`factual`, `exact-identifier`, `multi-hop`, `refusal`).
- `bars.json` — per-category minimum pass rate, self-labelled `PLACEHOLDER`.
- `live-runner.mjs` (`runLiveEval`, `cloudWatchAuditReader`) — the only runner (D-83): each case
  goes to a deployed `/query`; it scores Citation recall and Refusal correctness per category and
  reads each audit record by `traceId` from CloudWatch Logs. CLI: `run_live_eval.mjs`. Scheduled:
  `infra/lambdas/eval-runner` via `EvaluationScheduleConstruct`, opt-in with `--context evalSchedule`.
- `score.py` / `scoring.py` (`score_run`) — the offline gate over a run's observations document,
  AWS-free; the CI `eval-gate` job runs it.
- `judge.py` (`judge_answer`, `bedrock_judge_model`) — the LLM judge for faithfulness and
  relevance, on a configured `eu.` inference profile.

## 4. The RAG pipeline, stage by stage

The single most important structural fact: **chunking, embedding and vector storage are managed by
Bedrock on every call; generation is managed on the S3 Vectors engine's one call,
`RetrieveAndGenerate` (stage 7). Every question takes that one lane (D-53), and the answer policy
of stage 8 is application-owned throughout. This repository owns everything on either side of that box.

### Stage 1 — Ingestion (ours, Python)

Every source runs on one shared engine (`ingestion/common/engine.py` `run_sync(adapter, store,
exact, kb)`, [D-50](../decision-log.md#d-50)): **list changes → fetch → plan → execute → save sync
state → trigger sync**. Each source is an adapter with two operations, `list_changes(state)` and
`fetch(ref)` (`ingestion/gitlab_export/adapter.py`, `ingestion/confluence_export/adapter.py`).
Four invariants are encoded in the engine:

- **I1, SHA-gated writes.** Text is normalized first (CRLF/trailing-whitespace canonicalization,
  `ingestion/gitlab_export/content.py`), then hashed with `common/engine.py` `content_sha`.
  Unchanged bytes are never rewritten, so the KB never re-embeds them
  (`ingestion/common/engine.py`).
- **Tombstones.** Documents that fall out of the source listing have their object *and* sidecar
  deleted (`ingestion/common/engine.py`), and the data source is configured
  `dataDeletionPolicy: 'DELETE'` so the vectors follow
  (`infra/constructs/s3-vectors-kb-construct.ts`).
- **Fail closed.** A listing error aborts before any tombstoning, so an API hiccup can never
  mass-delete the corpus (`ingestion/common/engine.py`). A corrupt sync state also aborts
  (each adapter's `decode_state`).
- **Change-only listing ([D-77](../decision-log.md#d-77)).** GitLab compares each project's
  default branch and HEAD SHA with the sync state and fetches only the paths
  `repository/compare?straight=true` reports, walking the tree when it must
  (`ingestion/gitlab_export/adapter.py`). Confluence lists pages without bodies (REST v2) and
  fetches only changed versions, parents or titles (`ingestion/confluence_export/adapter.py`).
- **Unconditional sync trigger.** IngestAll starts an ingestion job for every source whose export
  was usable (`ok` or `incomplete`) on every run, even with no source change, so a failed job
  self-heals on the next run ([D-101](../decision-log.md#d-101)). The exporters get
  `TRIGGER_INGESTION=false` (`infra/ingestion-stack.ts`), so they never start a job themselves.

Alongside the document body, each exporter writes a **metadata sidecar** at
`<object-key>.metadata.json` (`ingestion/gitlab_export/content.py`) containing Bedrock's
typed `metadataAttributes` envelope (`ingestion/common/metadata.py`). Two of its keys are
load-bearing downstream: `deprecated` (emitted on *every* indexed doc, so a `notEquals` filter is
safe) and `modified_at` (epoch seconds, the freshness signal). Serialization is sorted-key with
fixed separators so identical metadata always produces identical bytes and never destabilizes the
I1 hash (`ingestion/common/metadata.py`).

GitLab ingestion additionally writes **exact-lookup rows** to DynamoDB, keyed `kind#value`, from
front-matter `identifiers:` declarations (the GitLab adapter supplies them, the engine plans the rows:
`ingestion/common/engine.py`,
`infra/ingestion-stack.ts`).

**Key layout of the S3 evidence spine** (`infra/config.ts` and the exporters' `content.py`):

| Prefix | Contents | Indexed? |
|---|---|---|
| `gitlab/` | Exported Markdown + sidecars | Yes |
| `confluence/` | Rendered page HTML (`.html`, D-126) + sidecars | Yes |
| `ingestion-state/` | Per-source sync states (e.g. `ingestion-state/gitlab/manifest.json`) | **No** |

### Stage 2 — Chunking (managed, configured by us)

`FIXED_SIZE`, **512 max tokens, 20% overlap**, set on the KB data source
(`infra/constructs/s3-vectors-kb-construct.ts`). This is a **one-way door**: chunking cannot
be changed after data-source creation, so altering it means recreating the data source and
re-ingesting (`infra/constructs/s3-vectors-kb-construct.ts`). There is no chunking code in
this repository.

### Stage 3 — Embedding (managed, configured by us)

The embedding model is configuration: context `embeddingModelArn`, read by
`S3VectorsKbConstruct` ([D-104](../decision-log.md#d-104)). The default is **Amazon Titan Text
Embeddings V2** (`amazon.titan-embed-text-v2:0`), **1024 dimensions**.
`parseEmbeddingModelArn` (`infra/config.ts`) accepts only a foundation-model ARN in eu-west-1.
This is a one-way door ([D-22](../decision-log.md#d-22)): a new model replaces the Knowledge Base
and needs a full re-ingest. The index dimension stays 1024. Bedrock invokes the model under the KB
service role, which is granted `bedrock:InvokeModel` scoped to exactly that model ARN
(`infra/constructs/s3-vectors-kb-construct.ts`). No embedding code in this repository.

### Stage 4 — Vector store

**Target engine:** Amazon S3 Vectors, provisioned natively (no custom-resource Lambda) — a
`CfnVectorBucket` plus a `CfnIndex` of `float32` / dimension 1024 / `cosine`
(`infra/constructs/s3-vectors-kb-construct.ts`), attached to a classic `VECTOR` Knowledge Base
via `storageConfiguration.type = 'S3_VECTORS'`
(`infra/constructs/s3-vectors-kb-construct.ts`).

Two metadata caps matter, at different scopes ([D-25](../decision-log.md#d-25) as amended). The
**binding** cap is the Bedrock Knowledge Base one: **1 KB of custom metadata and 35 keys per vector**,
and an over-cap vector fails the whole ingestion job ([D-44](../decision-log.md#d-44)). The engine
guards it before any write: `check_sidecar_cap` (`ingestion/common/engine.py`) quarantines a
document whose sidecar exceeds 921 bytes or 30 keys (`SIDECAR_MAX_BYTES`, `SIDECAR_MAX_KEYS`, a
margin under the cap), so it never reaches the KB and its `RAG_INGEST_QUARANTINE` line alarms. The raw S3
Vectors service limit (2048 bytes *filterable*, 50 keys) does not bind here. The raw limit caused a
real failure: the KB writes `AMAZON_BEDROCK_TEXT` (the chunk body) and `AMAZON_BEDROCK_METADATA` into
every vector. Both — plus `url`, `title`, `commit` — are declared `nonFilterableMetadataKeys`, or
chunks are rejected outright (8 of 10 seed docs failed on the first ingestion)
(`infra/constructs/s3-vectors-kb-construct.ts`). `nonFilterableMetadataKeys` is fixed at index
creation: changing it **replaces the index**.

One **data source per prefix**, because the classic S3 data source accepts at most one inclusion
prefix (`infra/constructs/s3-vectors-kb-construct.ts`). The KB's per-document
ingestion outcomes are delivered to CloudWatch Logs and a metric filter on
`number_of_resources_failed` raises an alarm — this catches the "job COMPLETE but N documents
silently failed to embed" class (`infra/constructs/s3-vectors-kb-construct.ts`).

**Legacy engine (deleted):** a Bedrock *Managed* Knowledge Base with a managed vector store, provisioned by a
Lambda-backed custom resource. The stack, the construct and the handler were deleted on 2026-11-18
([D-109](../decision-log.md#d-109)). Its engine code in `src/` was removed on 2026-11-19 (D-127). A future Managed KB uses the native
`Type: MANAGED` (ADR-0011 amendment, AGENTS.md rule 12), never a custom resource.

### Stage 5 — Retrieval

Selected at composition time by `GENERATION_PATH` (`src/compose.ts`), which is set from context
`generationPath` by the CDK construct (`infra/constructs/query-api-construct.ts`). Each adapter has one operation,
`AnswerGenerationPort.generate(query)`; the old `simple` (plain `Retrieve`) mode was removed
([D-68](../decision-log.md#d-68)).

| Path | Concrete call | File |
|---|---|---|
| S3 Vectors, default (`generationPath=retrieve-and-generate`) | `RetrieveAndGenerateCommand`, with the input-output guardrail in-call (D-99) | `src/adapters/bedrock/s3-vectors-retrieval.ts` |
| S3 Vectors, experiment (`generationPath=converse`, D-100) | `Retrieve`, optional `Rerank` (eu-central-1), `Converse` | `src/adapters/bedrock/converse-generation.ts`, `knowledge-base-retrieval.ts` |
| Exact identifiers (for `related` links) | DynamoDB `BatchGetItem` on `kind#value` | `src/adapters/dynamo/dynamo-exact-lookup.ts` |

Both S3 Vectors paths share one vector-search configuration
(`src/adapters/bedrock/knowledge-base-retrieval.ts`): top-k defaults to **12**
(`DEFAULT_NUMBER_OF_RESULTS`) and, unless disabled, a
`notEquals: { key: 'deprecated', value: true }` filter suppresses superseded documents. Optional
native `QUERY_DECOMPOSITION` orchestration is available but **off by default**
(`src/adapters/bedrock/s3-vectors-retrieval.ts`).

The Router runs one lane for every question ([D-53](../decision-log.md#d-53), `src/modules/router/router.ts`
`Router.steps`): freshness gate, cost guard, exact lookup (only when the classifier detects
identifiers), retrieve and generate, Answer policy. An exact-lookup fault (a malformed exact-index
row or a table outage) fails soft ([D-98](../decision-log.md#d-98)): the answer goes out without
`related`, and the fault message goes to `lookupFault` on the audit record, never the response.
`degraded` is always `false`. An exact hit the answer does not cite is returned in `related` as `{ title, url }`, never as
a citation.

### Stage 6 — Reranking

**None on the default path.** No Bedrock reranker is available in `eu-west-1`, recorded
as an accepted handicap of the chosen engine (ADR-0017, reconfirmed on cost in
[D-52](../decision-log.md#d-52)). Retrieval on this engine is **semantic-only** — no hybrid/keyword
arm either (ADR-0015 accepted risk). The deleted Managed KB had both a reranker and hybrid search; the owner
accepted the trade-off for lower cost. Query decomposition
(`src/adapters/bedrock/s3-vectors-retrieval.ts`) and prompt-level recency steering are the
compensating levers.

**Optional on the Converse path ([D-100](../decision-log.md#d-100)).** With context
`generationPath=converse` and `rerankerModelArn` set, `ConverseGeneration` reranks the retrieved
passages before it calls Converse. A reranker puts the most relevant passages first. The Rerank
call goes to eu-central-1, the only EU Region that has it (`RERANK_REGION`,
`src/adapters/bedrock/client.ts`). A failed or empty Rerank fails the query. `bedrock:Rerank` has
no resource type, so the grant is on `*`. Whether this helps is ticket 21's live A/B.

### Stage 7 — Generation

On the default path, generation is managed, inside `RetrieveAndGenerate`. Context
`generationPath=converse` switches to `ConverseGeneration`, which calls Converse on the same model
([D-100](../decision-log.md#d-100)). Its prompt numbers the passages `[1]..[k]`. An unknown marker,
or no marker, gives an empty Draft, so the Answer policy refuses. Production stays on
RetrieveAndGenerate. `MODEL_ARN` is the ARN of the stack's tagged application inference profile, copied from the
`eu.` profile in context `modelArn` (D-107). It is supplied by CDK and never
invented in code: missing it fails the Lambda at cold start rather than calling Bedrock with a
fabricated ARN (`infra/retrieval-stack.ts`, `src/compose.ts`,
`infra/constructs/query-api-construct.ts`). Model spend carries `project=rag-system` because of that copy (D-56, D-107). The profile routes across EU regions — hence the region-wildcarded foundation-model grant and the extra
`bedrock:GetInferenceProfile` permission needed to resolve it
(`infra/constructs/query-api-construct.ts`).

**Which model, exactly — configuration.** The model is `modelArn` in CDK context, and the judge's
`answerabilityModelArn` defaults to it ([D-45](../decision-log.md#d-45)); no model ID is written in
code, and only `eu.` profiles pass `assertEuModelArn` (`infra/config.ts`). Historical dev evidence
used Claude Sonnet 4.5, which became Legacy on 2026-10-08 (ADR-0017 amendment); Haiku 4.5 is Active.
Read any "`eu.` Haiku" in a code comment as intent, not as a deployed value. `MODEL_ARN` is required
configuration and the owner supplies it.

The generation prompt uses **Bedrock's own default template**. A custom `promptTemplate` without
`$output_format_instructions$` returns citations with empty `retrievedReferences`, which — because
the app requires a citable reference per answer — makes every grounded query refuse. A custom
template must contain both `$search_results$` and `$output_format_instructions$`
([D-58](../decision-log.md#d-58)), and the default stays `off`
(`src/adapters/bedrock/s3-vectors-retrieval.ts`).

**The in-call input-output guardrail ([D-99](../decision-log.md#d-99)).** A guardrail is a Bedrock
filter that checks text. On the default path, `S3VectorsRetrieval` sends a second guardrail,
`InputOutputGuardrail`, with the RetrieveAndGenerate call (env `IO_GUARDRAIL_ID`,
`IO_GUARDRAIL_VERSION`). It blocks prompt attacks and 5 kinds of harmful content in the question,
and masks 6 types of personal data (not names, D-118; not emails, phones or usernames, D-125) in the answer.
Violence, insults and misconduct filter at MEDIUM; sexual, hate and prompt attacks at HIGH (D-125, not deployed as of 2026-11-19). It has no grounding filter. `INTERVENED` with the
guardrail's blocked-input message means the question was blocked: the adapter returns an empty Draft
with trace event `guardrail-intervened/input`, and the Answer policy refuses. Any other `INTERVENED`
means the answer was masked. With references it goes on to grounding; with none, the trace is
`guardrail-intervened/output` then `no-evidence`, and the Answer policy refuses (D-108). The Converse path does not apply this guardrail.
Context `guardrailTier` (`classic` default, or `standard`) sets both guardrails' tier;
`standard` routes them through the EU guardrail profile `eu.guardrail.v1:0`. CloudFormation has no
tier setting for the contextual-grounding filter, so grounding stays Classic on `standard`.

### Stage 8 — Answer policy (the honesty gate)

`src/modules/answering/answer-policy.ts` `AnswerPolicy.finalise(query, answerText, evidence)` is
the **single** gate every answer funnels through, and the only grounding check
([D-49](../decision-log.md#d-49), AGENTS.md rule 5).
Four checks, in order:

1. **Citation resolution (C1).** Internal index-pointer `Citation`s resolve to caller-facing
   `ResponseCitation`s. Dangling refs are dropped, and duplicates are collapsed by *content* identity
   (`RetrieveAndGenerate` lists the same source under several response parts)
   (`src/modules/answering/answer-policy.ts`).
2. **Pre-flight refusal.** Empty answer, zero passages, or zero resolvable citations → graceful
   refusal *before* calling Guardrails (`src/modules/answering/answer-policy.ts`).
3. **Grounding.** `GroundingPort.check(query, answerText, evidenceText)` →
   `GuardrailsGrounding` → Bedrock `ApplyGuardrail`. Contextual grounding requires **all three**
   inputs — omitting the query is rejected by the live API
   (`src/modules/ports/grounding-port.ts`, `src/adapters/bedrock/guardrails-grounding.ts`).
   Any intervention is BLOCK-only and becomes a graceful refusal, never a block page
   (`src/adapters/bedrock/guardrails-grounding.ts`). Contextual grounding reads only the first
   5,000 characters of the answer. When `GuardrailsGrounding` had to cut a longer answer, it returns
   `grounded: false`, so an unchecked tail never ships ([D-105](../decision-log.md#d-105)). The guardrail itself is `CfnGuardrail`
   with a single `GROUNDING` filter at threshold **0.7**, explicitly `action: 'BLOCK', enabled: true`
   (`infra/constructs/query-api-construct.ts`).
4. **Answerability.** An optional narrow yes/no LLM judge that catches a *faithful non-answer* —
   a grounded "I couldn't find this in the docs" that grounding passes but which must refuse
   deterministically. Scoped to model-generated answers and
   **fails open**, so a judge outage never refuses good answers. The answer then carries an
   `answerability/backend-unavailable` trace event in the audit record ([D-105](../decision-log.md#d-105))
   (`src/modules/answering/answer-policy.ts`,
   `src/adapters/bedrock/bedrock-answerability.ts`).

Refusal is a `200` with `refused: true` and the single message
`"I couldn't find a grounded answer in the docs."` (`src/modules/answering/answer-policy.ts`,
`src/modules/serving/handler.ts`).

## 5. Runtime topology — what runs where

**There is no ECS/Fargate and no container anywhere in this system.** Every compute unit is Lambda,
Step Functions, or a browser. Stated explicitly because the deliverable asked.

| Where | What | Evidence |
|---|---|---|
| **Browser (local dev only)** | Standalone Vite SPA, run with `vite` on a laptop; not hosted (ticket 20) | `frontend/apps/standalone/` |
| **Browser** | Backstage plugin inside the host portal | `frontend/packages/backstage-plugin-rag/README.md` |
| **Backstage backend (host)** | `@internal/plugin-rag-backend`: `POST /query` and `POST /feedback` behind Backstage sign-in; forwards to the API with a hashed `x-rag-user`, and `x-rag-proxy-secret` when `rag.proxySecret` is set (D-90 to D-93, D-95) | `frontend/packages/backstage-plugin-rag-backend/src/router.ts` |
| **Browser (dev only)** | Built-in query console at `GET /` of the REST API itself — served from the API, not CloudFront, so one URL (and, later, one protection switch) covers both. The production template has no `GET /` and no `UiFn` (ticket 20, `tests/query-console.test.ts`) | `infra/constructs/query-api-construct.ts` |
| **API Gateway (REST)** | `POST /query`, `POST /feedback`, `GET /` (dev only), stage `prod`, throttle 20 rps / 40 burst. CORS is absent by default and opt-in for exact trusted origins only. | `infra/constructs/query-api-construct.ts` |
| **API Gateway resource policy** | None. The API is public and unauthenticated; there is no IP allowlist (ADR-0019, [D-48](../decision-log.md#d-48)). `apiProtection` context has 2 modes (D-63): `none` (default) and `secret-header`, where the query Lambda refuses a request without the `x-rag-proxy-secret` header with 403 `request/forbidden` before the cost guard (ADR-0020, D-95) | `infra/constructs/query-api-construct.ts`, `infra/api-protection.ts` |
| **Lambda (Node 24)** | `QueryFn` — composed application, 25 s timeout, 512 MB, reserved concurrency 20; application deadline reserves four seconds to audit a typed 504 | `infra/constructs/query-api-construct.ts`, `src/adapters/serving/lambda-handler.ts` |
| **Lambda (Node 24)** | `UiFn` — stdlib-only static console, 10 s, 128 MB, dev only | `infra/constructs/query-api-construct.ts` |
| **Lambda (Node 24)** | Budgets circuit breaker — validates its notification then flips the kill-switch item | `infra/lambdas/circuit-breaker/index.ts` |
| **Lambda (Python 3.14)** | GitLab and Confluence exporters, 15-minute timeout (`SYNC_TIMING.exporterLambdaTimeout`, the Lambda maximum), reserved concurrency 1 each (design 69 D20); each has a 14-day SQS DLQ and bounded-retention log group | `infra/constructs/python-export-lambda.ts` |
| **Step Functions (Standard)** | 2 sync machines (design 69 v5.3, D-133). **ExportAll**: a Parallel state with 1 branch per source (add the lock, export the batch plan in an inline Map, summarise, remove the lock), then starts IngestAll with the same execution name. **IngestAll**: per source, 1 at a time: add the lock, `StartIngestionJob`, poll every 60 s, commit or release, heartbeat. Standard, not Express, because ingestion-job polling exceeds Express's 5-minute cap. 24 h timeout each (backstops); redrive denied by the `SyncNoRedrive` managed policy | `infra/constructs/export-all-construct.ts`, `infra/constructs/ingest-all-construct.ts`, `infra/constructs/sync-steps.ts`, `infra/constructs/sync-timing.ts` |
| **EventBridge Scheduler** | 1 schedule, `cron(0 3,15 * * ? *)` UTC (`SYNC_SCHEDULE_HOURS_UTC`), flexible window off, 2 retries within 1 h, then a 14-day SQS DLQ; its role may start ExportAll only | `infra/constructs/export-all-construct.ts` |
| **DynamoDB** | `ExactIndexTable` + `FreshnessTable` (ingestion), `CostTable` + `FeedbackTable` (retrieval), all `PAY_PER_REQUEST` | `infra/ingestion-stack.ts`, `infra/retrieval-stack.ts` |
| **S3** | Corpus bucket (SSE-S3, block-public, enforce-SSL, versioned; old versions expire after 30 days, [D-105](../decision-log.md#d-105)), S3 vector bucket, one private docs-site bucket (`RagDocsStack`, opt-in) | `infra/ingestion-stack.ts`, `infra/constructs/static-site-construct.ts` |
| **CloudWatch Logs** | `/rag/audit-retrieval` (one-month retention) — audit trail compensating for the MVP's lack of per-user identity | `infra/retrieval-stack.ts` |
| **CloudWatch alarms** | All publish to `OpsAlerts`. Query side: `Api5xxAlarm`, `QueryFn{Errors,Throttles,Duration}Alarm`, `BedrockThrottlesAlarm`, `RefusalRateAlarm`, `AuditDeliveryFailedAlarm`, and from the audit record `CapReachedAlarm` (`cost/over-cap`) and `PermanentRetrievalErrorsAlarm` (`retrieval/permanent`), each on the first event (D-94). Cost: `KillSwitchEngagedAlarm`, `CircuitBreakerErrorsAlarm`, `BreakerUnrecognisedAlarm` (a delivery the breaker cannot read as a Budgets message, D-97). Ingestion, per exporter: `ExportErrorsAlarm`, `QuarantineAlarm`, `StaleProjectAlarm` and `ExportDurationAlarm` (`Duration` Maximum at 720 s, 80 % of the timeout, design 69 D23); per sync machine: `FailedExecutionsAlarm`, `TimedOutExecutionsAlarm`, `AbortedExecutionsAlarm`; plus `ExportAllScheduleDlqAlarm`, `SourceFreshnessAlarm-<source>` (IngestAll) and `KbIngestionFailureAlarm` | `infra/constructs/observability-construct.ts`, `query-api-construct.ts`, `cost-control-construct.ts`, `python-export-lambda.ts`, `export-all-construct.ts`, `ingest-all-construct.ts`, `ops-alarm.ts`, `s3-vectors-kb-construct.ts` |
| **SNS** | One shared `OpsAlerts` topic created by ingestion and imported by retrieval, plus a separate internal Budgets topic | `infra/ingestion-stack.ts`, `infra/constructs/cost-control-construct.ts` |
| **AWS Budgets (global)** | Monthly 50 USD ACTUAL-cost budget whose 100 % notification trips the kill-switch, plus a daily 20 USD budget that only alerts OpsAlerts (D-84). Both are **scoped by cost-allocation tag** to `user:project$rag-system` so a co-tenant project in the shared account cannot trip our kill-switch (ADR-0018). Inert until the tag is activated in the Billing console | `infra/constructs/cost-control-construct.ts`, `infra/config.ts`, `infra/app.ts` |
| **Bedrock** | Knowledge Base, data sources, 2 guardrails with versions (grounding, and `InputOutputGuardrail`, D-99), the embedding model from `embeddingModelArn` (default Titan V2, D-104), `eu.` Claude inference profile set by `modelArn` (§4 stage 7). Rerank in eu-central-1 on the Converse path only (D-100) | `infra/constructs/s3-vectors-kb-construct.ts`, `query-api-construct.ts` |
| **CLI / laptop** | `scripts/deploy-dev.sh`, `scripts/smoke.mjs`, `pnpm run check`, `eval/run_live_eval.mjs`, `eval/score.py` | `package.json` |

Deployment rule: laptop deploys **dev only**; production goes through CI behind a manual-approval
gate showing `cdk diff` (AGENTS.md, Deploys gotcha; [D-65](../decision-log.md#d-65)).

### The query path, end to end

1. Browser (SPA, Backstage plugin, or the built-in console) `POST`s `{ text }` with an
   `x-idempotency-key` header. A follow-up question also sends the `sessionId` of the last answer
   in the `x-rag-session-id` header (D-120). The client never throws — failures return a discriminated result
   (`frontend/packages/rag-chat-core/src/client.ts`).
2. API Gateway has no resource policy (ADR-0019): any caller reaches the Lambda. Stage throttling,
   reserved concurrency and the daily cap bound cost, not confidentiality
   (`src/adapters/serving/lambda-handler.ts`). In `apiProtection` mode `secret-header` the edge
   checks `x-rag-proxy-secret` first, before the origin check and the cost guard; a missing or
   wrong header gets 403 `request/forbidden` (ADR-0020, D-95).
3. `entry.ts` dispatches on `event.resource` — `/feedback` to the feedback handler, everything else
   to the query handler (`src/adapters/serving/entry.ts`).
4. The edge adapter decodes (possibly base64) the body, parses defensively, rejects empty text,
   text over **4000 characters**, and a missing idempotency key — each as a `400`, each written
   best-effort to the audit log as `outcome: 'rejected'` through the serving module's one audit
   projection (`auditRejected`), so audit pressure cannot turn a 400 into a 500 (ADR-0019, D-69)
   (`src/adapters/serving/lambda-handler.ts`).
5. `handleQuery` mints/echoes a `traceId`, starts the latency clock, and calls `router.run` under
   the request deadline (`src/modules/serving/handler.ts`). In mode `secret-header` the edge passes a
   `SessionBinding` built from `x-rag-user` and the proxy secret; `handleQuery` opens the caller's token
   with `openSession`, and a token sealed for anyone else starts a new session with status 200
   (`src/modules/serving/session-binding.ts`, D-122). In mode `none` the header goes to generation as it is.
   `S3VectorsRetrieval` sends a well-formed id to `RetrieveAndGenerate`. It asks once more without the id
   only when Bedrock's error names the session (`SESSION_REFERENCE`, D-122).
6. The Router is the **Query pipeline** (D-69): `classify()` runs once, then freshness gate → cost
   guard → exact lookup → generate → Answer policy. Every question takes the answer lane (D-53);
   detected identifiers only drive the exact lookup, whose hits come back as `related` links. The
   run never throws: a deadline becomes `retrieval/timeout` and an unexpected rejection becomes
   `serving/unexpected`, both with the tier (`src/modules/router/router.ts`).
7. The cost guard runs before any lookup or model call. Every fresh retrieval/generation execution
   performs a kill-switch check + counter increment in one
   `TransactWriteItems`, mapping `CancellationReasons` back to the precise block cause
   (`src/adapters/dynamo/dynamo-cost-guard.ts`). A request key remains audit correlation and never
   authorizes free work. Blocked → `429`.
   Allowed → the exact lookup (only when step 6 found identifiers; a miss is an omission, a
   *failure* drops `related` and is audited as `lookupFault`, D-98) → generation: `RetrieveAndGenerate`
   with the input-output guardrail (D-99), or `Retrieve` → optional Rerank → `Converse` when
   `generationPath=converse` (D-100). The same kill-switch item is what the Budgets circuit breaker
   writes — which is why that budget is tag-scoped to this project (§6, decision 6).
8. `AnswerPolicy.finalise` applies the four checks of §4 stage 8.
9. The pipeline returns one outcome (`QueryOutcome`). The serving module projects it twice:
   `toResponse` shapes **response v2** — `lane`, `latencyMs`, `traceId` on *every* response, plus
   `related` and `contextUsagePercent` (cited passages ÷ retrieved passages) on answers, plus
   `sessionId` when the turn ran in a Bedrock session (the sealed token from `sealSession` in mode
   `secret-header`) — and
   `toAuditRecord` builds the audit record (`src/modules/serving/handler.ts`).
10. The audit record is written to CloudWatch, carrying tier, outcome, status, error kind,
    `errorDetail`, `traceId`, `trace` (on a Refusal and, since D-105, on an answer too),
    `lookupFault` when the exact lookup failed (D-98), and for an answer `citedUris` and
    `contextUsagePercent`, plus `sessionHash` (a SHA-256 of the session id, never the id itself),
    `sessionRestarted` and `sessionOwnerMismatch` when the turn ran in a Bedrock conversation
    session (D-120, D-122). **A request
    that reached the pipeline fails closed:** if the audit write fails or throws, the caller gets
    the audit error, not the answer. The edge logs `audit-delivery-failed`, which
    `AuditDeliveryFailedAlarm` counts (D-105). The policy per request kind is stated once,
    `AUDIT_FAILURE_POLICY` (`src/modules/serving/handler.ts`, ADR-0019).
11. The user can `POST /feedback` with the `traceId` and an up/down verdict, stored in
    `FeedbackTable` for later harvesting into the eval golden set. It never touches retrieval, cost,
    or the answer path (`infra/constructs/query-api-construct.ts`,
    `src/modules/ports/feedback-port.ts`).

### The ingestion path, end to end

At 03:00 and 15:00 UTC 1 EventBridge Scheduler schedule starts **ExportAll** (design 69 v5.3,
[D-133](../decision-log.md#d-133); `infra/constructs/export-all-construct.ts`). A Parallel state runs
1 branch per configured source at the same time (`exportBranch`, `infra/constructs/sync-steps.ts`):
`AddLock-<s>` (the exporter action `acquire` adds the `export#<run>` hold and returns the batch plan)
→ `ExportBatches-<s>` (an inline Map, 1 batch at a time, each an `exportBatch` call) →
`Summarise-<s>` → `RemoveLock-<s>`. A source whose lock another run holds is skipped, with no email.
A failed batch stops that source for the run: the branch removes its hold, emails, and ends `failed`;
the other source carries on. Then `StartIngestAll` starts **IngestAll** with the same execution name
and the outcomes (`infra/constructs/ingest-all-construct.ts`). IngestAll checks the input
(`InputValid?`), then for each usable source, 1 after the other: `AddLock-<s>` (`ingest#<run>`) →
`StartIngestionJob` with a **deterministic `ClientToken`** (SHA-256 of the owner and source), so a
state retry cannot start a duplicate paid job → poll `GetIngestionJob` every 60 s with no poll limit
→ `COMPLETE` with 0 failed documents and a complete export commits (`CommitSource-<s>`: the
watermark and the lock removal in 1 transaction) and publishes the heartbeat; an incomplete export
releases the lock; `FAILED`/`STOPPED` emails and releases. A busy Knowledge Base
(`ConflictException`) is retried, then the source is skipped. A failed source hands on to the next
one; `AnyFailed?` ends the run in `IngestAllFailed` when any source failed
([D-98](../decision-log.md#d-98)).

For Confluence, each space listing also reads the space's labels and the pages labelled
`deprecated`, because a label change does not change a page's version. When a stored document's
newer version is quarantined, the engine sets `deprecated: true` in its stored sidecar and
deletes its exact rows, so the retrieval filter drops it ([D-101](../decision-log.md#d-101)).

Each `exportBatch` call saves the sync state every 200 documents and re-reads the lock before each
save, so a timeout loses at most 200 documents and a run that lost its lock writes nothing more.
There is no in-Lambda time budget (design 69 D5): the batch plan uses half of the 15-minute timeout,
and `ExportDurationAlarm` warns at 80 %.

**Exactly one sync owner - and exactly one writer per source.** Trigger ownership alone never
provided mutual exclusion: two executions could both export before either called
`StartIngestionJob`, racing S3, exact rows and the manifest, and a later `ConflictException`
cannot undo writes that already landed. Each source therefore has 1 lock (`lock#<source>`), and
each machine adds its own hold before its first write and removes it at the end of that source
([D-28](../decision-log.md#d-28), design 69 D17). A run that finds the lock held skips the source.
The lock expires after 24 h 30 min (`SOURCE_LOCK`), longer than each machine's 24 h timeout plus 1
exporter call, and redrive is denied (it would reset the timeout). Each exporter runs with reserved
concurrency 1, so a 2nd call while 1 runs is refused and never runs; the machines retry it until the
running call has ended. When any exporter is configured, IngestAll owns `StartIngestionJob`: the
exporters get `TRIGGER_INGESTION=false`, which swaps `BedrockKbSync` for `NoopKbSync`
(`infra/ingestion-stack.ts`, `ingestion/common/aws_adapters.py` `kb_sync`). The lock is written only
by the exporter, through the actions in `ingestion/common/protocol.py`.

## 6. Key architectural decisions and rationale

Corroborated against the ADRs in `docs/adr/`, `docs/decision-log.md` and AGENTS.md, and against the code.

1. **Buy the RAG pipeline, build the policy layer (ADR-0015/0017).** Bedrock owns chunking,
   embedding, vector storage and similarity ordering on both engines — and generation on the
   S3 Vectors engine's default path (`RetrieveAndGenerate`); the default path has no reranking
   stage, and the Converse experiment adds an optional one (§4 stage 6, D-100). The repository owns acquisition, routing, the exact lookup for `related` links, grounding/refusal/citation policy, cost, audit and the edge. *Rationale:* OpenSearch
   and similar are excluded on standing cost (`docs/01_architecture.md`), and the managed
   runtime removes more code than it adds (AGENTS.md rule 11).
2. **S3 Vectors as the target engine, chosen by the owner rather than a bake-off (ADR-0017).** The
   accepted risks are recorded rather than hidden: semantic-only retrieval, no in-region reranker,
   no managed multi-hop, the **1 KB / 35-key** Bedrock-KB metadata cap (D-25 as amended 2026-09-24;
   the looser 2 KB-filterable / 50-key figure is the raw S3 Vectors service limit and does not bind
   here), and EU-wide `eu.` profile routing
   (ADR-0017). The gate is a ~30-question side-by-side spot check, not a measured comparison.
3. **Two stacks, one-way dependency (ADR-0016).** Ingestion and retrieval become separately
   deployable, and the export surface is deliberately narrow — five values: the KB id, the exact
   table, the freshness table, the configured sources and the ops topic (`infra/retrieval-stack.ts`
   `RetrievalStackProps`). *Rationale:* the old single `RagStack` (deleted, D-109) packed ingestion,
   retrieval and serving too tightly (`docs/01_architecture.md`).
4. **Honest seams over decorative ones (ADR-0012).** A fake never counts as a second adapter, so
   only `AnswerGenerationPort` is a "real seam". An earlier `GenerationPort` was **deleted** once managed generation
   meant it had zero production adapters (D-68 brought generation back as its own seam, with two; D-100 added `ConverseGeneration` as the third), and the TypeScript `IngestionSourcePort` was deleted once
   Python owned ingestion end to end (`docs/01_architecture.md`). *Rationale:* an interface with
   one implementation is a shallow module that earns nothing.
5. **Graceful refusal over confident guessing (ADR-0008).** A moderate-high threshold, BLOCK-only
   contextual grounding, and a `200`-with-`refused:true` response shape. The threshold is explicitly
   *uncalibrated* and named as such (ADR-0008, D-08).
6. **Org-wide cost cap only, never per-team (ADR-0005/0007).** Three layers: an atomic
   question-count cap (day-one default 10 per UTC day), a kill-switch item, and a monthly Budgets alarm → circuit-breaker Lambda that flips
   that item (D-84; the daily budget only alerts). *Rationale:* per-team attribution is infeasible on flat managed pricing
   (ADR-0005, AGENTS.md rule 6). **"Org-wide" means this project, not the whole account (ADR-0018).** Both
   `CfnBudget`s are filtered to `user:project$rag-system`
   (`infra/constructs/cost-control-construct.ts`, `COST_TAG_FILTER` in `infra/config.ts`) and
   `buildApp()` stamps that tag on every resource in every stack via `Tags.of(app)`
   (`infra/app.ts`). Before the filter the budget was **unfiltered, i.e. account-wide**, and
   `project-agent` shares this AWS account (D-21) — so its spend could reach 100 % of *our*
   budget ceiling, trip the circuit breaker, write the kill-switch item and stop `/query`
   answering. *Trade-off, and it fails silently:* the filter only matches spend once `project` is
   **activated as a cost-allocation tag** in the Billing console (Billing → Cost allocation tags →
   User-defined); until then it matches nothing, the budget never fires, and the money backstop is
   inert. Activation is not retroactive and can take up to 24 h. Fitness tests keep the filter from being dropped: `tests/fitness/cost-controls.fitness.test.ts`
   for both target budgets, and `tests/fitness/wiring.fitness.test.ts` for the 2 target stacks. The remaining
   cross-project couplings — Bedrock throughput quotas and the Lambda concurrency pool, both
   per-account — are untouched by any tag (`docs/system/services.md` §"Cross-project coupling").
7. **Public API, no SSO, no IP allowlist (ADR-0019, superseding ADR-0009).** Backstage is the
   intended route, not an enforced boundary. The accepted cost is a confidentiality risk plus no
   per-user audit, revocation or throttling, which is why the CloudWatch audit log and the 4000-character body cap exist as
   substitutes.
8. **Index only employee-readable content (ADR-0010).** Every exporter is **closed by default**:
   no configured projects/spaces means the Lambda refuses at cold start
   (`ingestion/common/allowlist.py`, called from the two `config.py` files), the schedule stays off, and the seed corpus is used
   instead. There is no document-level ACL and no `userContext` logic — deliberately.
9. **Never invent an AWS fact.** Unproven claims stay marked `[VERIFY]` in the code itself, and
   missing configuration fails fast at cold start rather than being guessed
   (`infra/retrieval-stack.ts`). This is why `MODEL_ARN` is
   required-but-absent-by-default.
10. **Fail-fast defaults.** Every context parser validates and throws rather than coercing
    (`infra/config.ts`).

## 7. Extension points and seams

**Real seam (two production adapters).**
`AnswerGenerationPort` — `S3VectorsRetrieval` (RetrieveAndGenerate) and `ConverseGeneration`
(Retrieve → optional Rerank → Converse, [D-100](../decision-log.md#d-100)). `GENERATION_PATH` picks
between them at `src/compose.ts`. The Managed KB adapter and `RETRIEVAL_BACKEND` were removed (D-127). A third adapter means one new class
in `src/adapters/bedrock/` and one new branch here — nothing in `modules/` or `core/` changes.

**Boundary ports (one production adapter + one fake each).** Substituting any of these is a
one-file change plus one line in the composition root: `ExactLookupPort`, `CostGuardPort`,
`FreshnessGatePort`, `GroundingPort`, `AnswerabilityPort`, `AuditLogPort`, `FeedbackPort`. The
Python side ships one production *null* implementation, `NoopKbSync`. `NoopFeedback` was removed
(D-127): every stack has a feedback table.

**Feature flags, all env-driven and all read in one place (`src/compose.ts`).**
`MODEL_ARN`, `NUMBER_OF_RESULTS`, `SUPPRESS_DEPRECATED`,
`QUERY_DECOMPOSITION`, `ANSWERABILITY_CHECK`,
`GENERATION_PATH` and `RERANKER_MODEL_ARN` (D-100), `IO_GUARDRAIL_ID` and `IO_GUARDRAIL_VERSION` (D-99),
`FEEDBACK_TABLE_NAME`, and `API_PROTECTION` with `API_PROTECTION_SECRET_ARN` (D-95). Every variable
is listed in `contracts/query-lambda-env.contract.json` with its context key (D-104): the construct
writes from that list and `readConfig` reads through it. Two tiers:

| Tier | Settings | How it is changed |
|---|---|---|
| `cdk deploy --context` toggles | `NUMBER_OF_RESULTS`, `SUPPRESS_DEPRECATED`, `MODEL_ARN`, `QUERY_DECOMPOSITION`, `ANSWERABILITY_CHECK` (context `answerabilityCheck`, D-104) (`infra/retrieval-stack.ts`); `GENERATION_PATH` and `RERANKER_MODEL_ARN` (contexts `generationPath`, `rerankerModelArn`, D-100); the guardrail versions, re-cut by context `guardrailTier` (D-99); `API_PROTECTION` and its secret ARN, from context `apiProtection` (`infra/retrieval-stack.ts`, `infra/api-protection.ts`). Context `embeddingModelArn` sets the KB embedding model, not a Lambda variable, and is a one-way door (D-104) | A deploy with a context value — no code change |
| Fixed by the stack | `FEEDBACK_TABLE_NAME`, derived from the feedback table rather than tuned (`infra/constructs/query-api-construct.ts`) | A code change in `infra/` |

No variable is read that infrastructure cannot set: `tests/fitness/env-contract.fitness.test.ts` pins it.

**CDK seams.** `IngestAllConstruct` takes a `SyncBranch[]` (a list with 1 entry per source), and `ExportAll` the same list as `{source, exportFn}` (D-133).
`INDEXED_PREFIXES` (`infra/config.ts`) drives data-source creation, KB role grants and the seed path
together. A third source needs more than 1 array entry:

1. A Python adapter and composition root in `ingestion/<source>_export/` (see "Python seams" below).
2. A per-source construct, like `infra/constructs/confluence-ingestion-construct.ts`. It makes the
   exporter Lambda and its per-source alarms.
3. The source's S3 prefix in `INDEXED_PREFIXES`, so the KB gets a data source for it.
4. In `infra/ingestion-stack.ts`: the construct, its data source id, and its entry in `branches`.
5. Its pacer rate and scope weights under `plan.sources` in `contracts/sync-protocol.contract.json`,
   and its name in `SyncSource` (`infra/constructs/sync-timing.ts`).
6. Extended tests: `tests/fitness/sync-alarms.fitness.test.ts`, `tests/fitness/sync-cadence.fitness.test.ts`,
   `tests/fitness/sync-machines.fitness.test.ts`, `tests/ingest-all-construct.test.ts`,
   `tests/ingestion-engine-synth.test.ts`, `ingestion/tests/test_engine.py`, and the pinned alarm list in
   `tests/fitness/alarm-names.fitness.test.ts` (D-114).

`StaticSiteConstruct` serves the docs site (`RagDocsStack`); the chat SPA stack was removed (ticket 20).

**Python seams.** The engine (`ingestion/common/engine.py`) depends only on `Protocol`s, so it
runs unchanged against fakes or boto3. A new source is one adapter (`SourceAdapter`: list changes,
fetch one document, encode its state) plus a composition root that calls
`common.handler.run_export`; no source package imports another (`ingestion/tests/test_engine.py`).

**Router seams.** `IDENTIFIER_PATTERNS` (`src/modules/router/classifier.ts`) is the
extension point for new deterministic identifier kinds. There is one lane; adding a second means a new
`Tier` arm, a new classifier rule and a contract change (`reachableLanes` in
`contracts/query-response.contract.json`).

**Deliberate non-seams.** Chunking (one-way door at data-source creation),
`nonFilterableMetadataKeys` (changing it replaces the index), and the region
(`eu-west-1`, asserted per stack). Treat these as replacement operations, not configuration.

## 8. Known gaps or drift

**Historical audit snapshot (2026-09-11, disclaimer refreshed 2026-09-24).** The numbered notes
below are retained for provenance; they are not the current handoff. In particular, frontend sources
are now present, target Lambda runtimes/retention/CORS and the freshness workflow have been
reconciled above, and items 2–6 have since been fixed. Two things this disclaimer previously listed
as unresolved are now done: the **second sync schedule** landed
(`SYNC_SCHEDULE_HOURS_UTC = [3, 15]`, now `infra/constructs/sync-timing.ts`) and
**source-age alarm coverage** is per-source
(`SourceFreshnessAlarm-${name}`, now `infra/constructs/ingest-all-construct.ts`). What remains genuinely unresolved is
**destination acceptance** and the **evaluation bars**: the harness runs through `/query` (D-83),
but the golden set and bars are owner inputs (ticket 13, ADR-0002); see `docs/decision-log.md`.
Do not use this historical list to override the current sections.

1. ~~**`frontend/` source is missing from the working tree.** 30 files tracked in `HEAD` are shown
   as deleted by `git status` — every `src/` file under `packages/rag-chat-core`, `rag-chat-ui`,
   `backstage-plugin-rag`, and `apps/standalone`. Right now `pnpm run build` in `frontend/` cannot
   succeed.~~ **— resolved, confirmed 2026-09-28.** All **28** tracked files under
   `frontend/**/src/` are present, `git status frontend/` is clean, and the whole gate runs green
   from a fresh `pnpm install --frozen-lockfile`: build, lint, typecheck and test, 4+2 test files. It was an iCloud sync
   eviction, exactly as this item guessed - the same failure mode that emptied
   `node_modules/vite/dist/client/` twice in two days (see `docs/archive/NEXT_AGENT_HANDOFF.md`). The disclaimer
   above already said "frontend sources are now present"; this item had not been struck to match,
   so the register contradicted its own header - §3.4 no longer needs reconstructing from
   `git show`.
2. ~~**`docs/01_architecture.md` claims "Hybrid search + managed reranking (built in)"**~~
   **— fixed 2026-09-11.** That accuracy-stack item now reads "Semantic (vector) retrieval" and
   names the missing hybrid search and missing reranker as ADR-0015/ADR-0017 accepted handicaps,
   matching the old `CLAUDE.md` (replaced by AGENTS.md, D-64). Recorded here because the claim stood for a long
   time and may still be quoted in older exported HTML under `docs/`.
3. ~~**Stale "not yet" comments in `infra/`.**~~ **— fixed 2026-09-24.** The doc side was
   corrected on 2026-09-11 and the three code comments were left as known drift; they have now been
   corrected too, because a header comment is what the next reader of that file actually reads.
   `infra/app.ts` said the S3 Vectors engine was "not yet deployed" and that its first dev deploy
   was the open gate (it was deployed and live-verified 2026-07-28; the open gate is the cutover
   spot check). `infra/constructs/query-api-construct.ts` said the ADR-0016 split was "not
   implemented here yet" while `infra/retrieval-stack.ts` instantiates that very construct.
   `infra/ingestion-stack.ts` named the cross-stack surface as `knowledgeBaseId`, `dataSourceId` and
   the exact-lookup table; `buildRetrievalStack()` actually passes `knowledgeBaseId`, `exactTable`,
   `freshnessTable`, `freshnessSources` and `opsTopic`, and `dataSourceId` is ingestion-internal.
   The same file also still described the sync as pending when `SyncWorkflowConstruct` is wired at
   `infra/ingestion-stack.ts`.
4. ~~**`src/adapters/jira/jira-live-data.ts` says the live tier "is not yet wired into the
   Router"**~~ **— fixed 2026-09-24.** `src/modules/router/router.ts` calls `liveOverlay()` on
   every classified query. The comment now states the real condition: wired, but active only when
   the Jira env vars are set, degrading to doc-only answers otherwise. *(Superseded: the Jira live tier and
   `liveOverlay()` are deleted, [D-47](../decision-log.md#d-47).)*
5. ~~**`src/modules/ports/retrieval-port.ts` describes the seam's two adapters as "`Retrieve`
   (simple/hybrid) and the verified agentic runtime operation."**~~ **— fixed 2026-09-24.** The
   correction had been *appended* below the imports while the original file header was left in
   place, so the file asserted both versions five lines apart. The header no longer names adapters
   at all, which is what let it drift; the note below the imports is the single place they appear.
6. ~~**"TWO stacks" vs "THREE" vs up to five.**~~ **— The old `CLAUDE.md` reconciled 2026-09-11,
   `infra/app.ts` fixed 2026-09-24.** ADR-0016/0017 describe a *two*-stack application
   split, the old `CLAUDE.md` carried the same reconciliation as §2d (three by default, up to five), and
   `infra/app.ts` now says "THREE stacks by default … and up to FOUR" rather than a bare three;
   `infra/app.ts` adds `RagDocsStack` only by an explicit context flag (D-51; originally when its built
   assets existed); `RagWebStack` was removed (ticket 20, 2026-11-18), so the full set is now four.
   The three numbers answer three different questions and are reconciled in the table in §2d:
   two is the application split, three was the bare-`cdk synth` core set (the split plus the legacy
   `RagStack`), four was the full synthesizable set. The wording in the sources is what drifts, not
   the code. *(Superseded: [D-105](../decision-log.md#d-105) made `RagStack` opt-in and
   [D-109](../decision-log.md#d-109) deleted it. A bare `cdk synth` builds the 2 target stacks; with
   `--context docsStack=true` it builds 3.)*
7. ~~**`Tier` has four arms, the classifier emits two.**~~ **— fixed 2026-09-24.** The gap was real
   and had reached a consumer. `classifier.ts` has exactly two `tier:` returns and the Router passes
   the tier through unchanged on every branch, so `lane` can only ever be `exact` or `agentic` —
   yet `contracts/query-response.contract.json` declared all four, and the frontend's `laneLabel()`
   is a four-arm switch rendering a user-facing badge. Two arms were dead, and the Backstage
   plugin's **default test fixture used `lane: 'simple'`**, so its assertions ran against a response
   shape `/query` cannot produce. Fixed by making the contract say both things: `lanes` stays the
   declared union (the switch must remain exhaustive) and a new **`reachableLanes`** records what v1
   emits, guarded by `tests/lane-reachability.test.ts` — mutation-checked from both sides (widen
   `reachableLanes`, or add a third tier to the classifier, and it goes red). The fixture now uses
   `exact`, and `docs/01_architecture.md`'s tier table gained an `In v1?` column. The `live` row is
   the subtle one: the Jira overlay **was** wired (`router.ts`; removed by D-47, and D-53 later removed the exact lane), but it enriched the *exact* tier
   rather than reporting itself, which is why `lane` never reads `live`.
8. ~~**`eval/run_eval.py` is written for the legacy engine.**~~ **Closed 2026-09-24.** It sent no
   `retrievalConfiguration` — correct for a *MANAGED* KB, which rejects `vectorSearchConfiguration`,
   and wrong for the target classic KB, where the serving adapter sets top-k 12 plus a `deprecated`
   filter. The harness scored unfiltered, default-breadth retrieval: it could count a **deprecated**
   document as a correct hit, which is the one document class the serving path exists to withhold.
   Both sides now read `contracts/retrieval-parameters.contract.json` and `--backend` is required
   with no default. The comment that drifted here is instructive — it was *true when written* and
   quietly went false when the S3 Vectors engine landed, which is why the replacement is data with a
   test on each side rather than another comment. The TypeScript half drives the real adapter and
   asserts the request that leaves the process, so it fails if the adapter stops matching the file.
   [D-43](../decision-log.md#d-43).
9. **Generation model is not the documented one.** *Historical; the model is now configuration,
   [D-45](../decision-log.md#d-45).* The old `CLAUDE.md` and `README.md` both recorded
   generation running on Claude Sonnet 4.5 because Haiku 4.5 model access was not yet enabled, while
   the design throughout refers to "`eu.` Haiku". Owner-gated, tracked, not a code defect.
   *(2026-09-11: the unqualified "Haiku" assertions in the old `CLAUDE.md`, `AGENTS.md`,
   `docs/00_README.md` (archived to `docs/archive/00_README.md`, D-110) and `docs/01_architecture.md` now say Sonnet 4.5 is
   what is deployed. The older planning pages — `docs/09`, `docs/10`, `docs/11`, `docs/archive/HANDOFF.md`
   — still describe the intended Haiku design and are left as design documents.)*
   *(Superseded: Sonnet 4.5 became Legacy on 2026-10-08 and is refused (D-52); the dev helper's
   default is Haiku 4.5, and the model stays configuration.)*
10. **Unverifiable from this repository [unverified].** Whether the deployed stacks currently match
    this code, the live endpoint IDs in `README.md`, the account number, the outcome of
    the ADR-0017 cutover spot check, and **whether the `project` cost-allocation tag has been
    activated in the Billing console** — which decides whether the tag-scoped Budgets
    (ADR-0018) is protecting anything or is silently inert. Nothing in the tree can confirm live
    AWS state — these are documented from `docs/archive/STEP0_CONSOLE_GATE.md` evidence, not from code.
