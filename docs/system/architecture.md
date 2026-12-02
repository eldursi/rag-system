# System Architecture

> **Scope and method.** This page is a code-first architecture description. Each claim below was
> read out of a file in this repository. The claim cites that file by `path`.
>
> **Citations name the file and the symbol, not the line.** Line numbers go out of date after each refactor. A wrong line looks precise. Grep finds a symbol in backticks after the next refactor too.
> Do not add line numbers without something that keeps them correct. Where the prose docs and the
> code disagree, this page reports the code as the fact. It lists the disagreement in
> [Known gaps](#8-known-gaps). Where nothing in the repo proves a claim, it is
> marked **[unverified]**. Diagrams for everything here live in
> [`diagrams.md`](diagrams.md). [`code-tour.md`](code-tour.md) traces one question through the code. It also lists the extension points and "where to change
> what". [`dependencies.md`](dependencies.md) explains the 2 languages and lists every dependency.
>
> This page describes the **current repository shape**. It does not claim that an AWS account contains
> those resources. What runs in dev now is in 1 place: [Where it runs](system-map.md#where-it-runs).
> Decisions live in `docs/adr/` and [`docs/decision-log.md`](../decision-log.md); progress is in the
> ticket `Status:` lines.

---

## 1. What the system is

An internal Retrieval-Augmented Generation service over approved GitLab Markdown and Confluence pages
(rendered HTML), designed for AWS in `eu-west-1`. There is no Jira source. Confluence attachments are not
exported. A user posts a natural-language question to a single `/query` HTTP
endpoint. The user gets back a grounded answer with resolved citations. If the
corpus cannot support an answer, the user gets an honest refusal (`README.md`, `src/modules/answering/answer-policy.ts`). The design intent is to refuse rather than guess.
Three mechanisms *reduce* the risk of a guess: the early citation check, contextual grounding and
the Non-answer check. None of them **guarantees** it. The 0.7 grounding threshold is
provisional and uncalibrated (ADR-0008,
`infra/constructs/query-guardrails.ts`). The Non-answer check **lets the request continue unchecked**, so an
outage of that check lets a faithful non-answer through (`src/modules/answering/answer-policy.ts`).

Chunking, embedding and vector storage are *managed* by Amazon Bedrock Knowledge Bases.
**The 1 answer path is Converse with hybrid retrieval.** The query
Lambda embeds the question, calls S3 Vectors `QueryVectors` (vector plus keyword search) and then
Bedrock `Converse` (`src/implementations/bedrock/converse-generation.ts`). There is no second answer path
([D-203](../decision-log.md#d-203)). Every question takes the
same answer path; an exact-lookup hit never answers on its own, it only
adds a `related` link (`src/modules/router/router.ts`). The grounding, refusal and
citation-construction policy is application-owned (`src/modules/answering/answer-policy.ts`). The repository owns acquisition, routing,
grounding policy, cost control, audit and the API entry, not a hand-built vector pipeline.

## 2. Architectural style

Four styles compose, each with concrete proof in the tree:

**a. Hexagonal (interfaces and implementations), strictly enforced.** 10 interface files live in
`src/modules/interfaces/` (`answer-generation.ts`, `exact-lookup.ts`, `cost-guard.ts`,
`freshness-check.ts`, `grounding.ts`, `non-answer-check.ts`, `audit-log.ts`,
`conversation-store.ts`, `feedback.ts`, `feedback-notify.ts`). The last one holds the 2 interfaces of the feedback email,
`NotifyCap` and `OpsNotifier`. Every one is AWS-free: it speaks only in domain types from
`src/core/entities/entities.ts` and `Result` from `src/core/result/result.ts`. All AWS SDK use is
confined to `src/implementations/**` - `src/implementations/bedrock/`, `s3vectors/`, `dynamo/`, `cloudwatch/`,
`serving/`, `secrets/`, `notify/`, `sns/`, plus `fake/` test doubles. The rule is machine-enforced twice: an ESLint
`no-restricted-imports` rule and the architecture test `tests/architecture/no-aws-in-core.architecture.test.ts`
(AGENTS.md rule 3).

The words this page uses for that shape:

- **Module:** a unit of code with an interface (what callers see) and an implementation (what it
  hides). A **deep** module hides a lot behind a small interface. A **shallow** module's interface is
  nearly as complex as its implementation, so it earns little.
- **Interface:** the part a caller depends on: the method signatures and types, not the implementation.
  Here, an interface lives in `src/modules/interfaces/` with **no AWS types**. It says *what* the app needs
  (for example "generate an answer"), not *how*.
- **Implementation:** the code behind an interface, in `src/implementations/`. It holds the AWS specifics. A
  **fake** (`src/implementations/fake/`) is a test double, not a production implementation.
- **Swappable:** you can replace 1 implementation with another without changing callers. This is **real**
  only when an interface has 2 production implementations; a fake never counts (ADR-0012).

**b. Two wiring files, 1 for each Lambda in `src/`.** Only these 2 files name concrete implementations (AGENTS.md
rule 3):

- `src/compose.ts` `createProductionApp(env)` for the query Lambda.
- `src/implementations/notify/feedback-notify-entry.ts` for `FeedbackNotifyFn`, the feedback email.
  It builds `DynamoNotifyCap` and `SnsOpsNotifier` from its own 4
  environment variables. It does not import `compose.ts` and does not read the query Lambda env contract.

`createProductionApp` reads configuration from environment variables. It returns
`{ router, auditLog, feedback }`, plus `sharedSecret` in mode `secret-header`. The same file declares the `ProductionApp` shape.
`createFakeRouter()` in the same file builds the same object graph entirely on fakes, so the whole query path runs
with zero AWS.

**c. Errors as data, not exceptions.** Every interface returns
`Promise<Result<T, SomeError>>`; errors are discriminated unions in `src/core/errors/errors.ts`.
Nothing throws across a module boundary (AGENTS.md rule 4). The serving layer maps the union
to HTTP status codes in full, with an `assertNever` default arm. So a new error kind is a
compile error and not a silent 500 (`src/modules/serving/handler.ts`).

**d. Two-stack *application* IaC with a one-way dependency.** `infra/ingestion-stack.ts` owns
the *Corpus*; `infra/retrieval-stack.ts` owns *judgment*. Retrieval imports only 6 values: the
exact table, freshness/control table, configured-source list, shared operations topic, and for hybrid
search the vector index ARN and the embedding model ARN (`RetrievalStackProps`). It never
reaches into the corpus bucket or exporter internals; ingestion never depends on retrieval.

*The stack counts.* Two numbers are in use. Each is true for its scope:

| Number | Scope | Source |
|---|---|---|
| **Two** | The ADR-0016/0017 *application* split described here - ingestion and retrieval | `infra/ingestion-stack.ts`, `infra/retrieval-stack.ts` |
| **Three** | The full synthesizable set: the two above **plus** `RagDocsStack`, appended only by `--context docsStack=true`, which needs the built `site/`. There is no chat UI stack | §3.3, `infra/app.ts` |

The freshness/control table is intentionally a cross-stack input: the query Lambda reads it to
block on the Content pause and to report the index age. A missing, stale or partial last complete sync answers and
warns through `index`; the age never refuses a question.

Two more rules shape the design. The first is **`eu-west-1` only**. Each stack asserts it at synth time
(`infra/app.ts`, `infra/ingestion-stack.ts`, `infra/retrieval-stack.ts`,
`infra/config.ts`). The second is **the implementation rule**. An external-boundary interface has one production
implementation plus one fake. It is swappable for real only with two *production* implementations
(ADR-0012). Today no interface meets that rule. `AnswerGeneration` met it until
[D-203](../decision-log.md#d-203); it now has 1 production implementation, `ConverseGeneration`, and a fake.

## 3. Module-by-module

**Repo shape.** 1 top-level folder per deployable unit or shared input:

```
src/           core/ (result, entities, errors, assert) · modules/ (router, answering, conversation, serving, interfaces)
               implementations/ (bedrock, s3vectors, dynamo, cloudwatch, serving, secrets, notify, sns, fake,
               test-support) · compose.ts (wiring file, fake and production wiring)
infra/         app.ts, ingestion-stack.ts, retrieval-stack.ts, web-stack.ts, constructs/, lambdas/
               (budget-watcher, eval-runner), prompts/
ingestion/     common/ (the engine and the shared helpers) · gitlab_export/ · confluence_export/ · tests/
frontend/      own pnpm workspace: the 2 Backstage plugins, the shared chat packages, a local harness
eval/          Evaluation set, pass marks, live runner, offline scorer, opt-in Eval judge
contracts/     the contracts that 2 or more folders share: JSON files and pure TS modules (settings, header names, shared keys)
```

`infra/AGENTS.md`, `src/AGENTS.md` and `ingestion/AGENTS.md` describe each folder.

### 3.1 `src/` — the application layer (TypeScript, ESM, Node 24 Lambda runtime)

| Layer | Path | Owns |
|---|---|---|
| Core | `src/core/` | `result/result.ts` (the ~20-line `Result` + `match`), `entities/entities.ts` (ubiquitous language), `errors/errors.ts` (the `AppError` union), `assert.ts` (`assertNever`) |
| Interfaces | `src/modules/interfaces/` | The 10 AWS-free interface files |
| Router | `src/modules/router/` | `classifier.ts` (deterministic identifier detection), `router.ts` (the 1 answer path: freshness check, cost guard, exact lookup for `related` links, open the conversation, retrieve, Answer policy, record the turn) |
| Answering | `src/modules/answering/answer-policy.ts` | The single grounding / refusal / citation-resolution gate |
| Conversation | `src/modules/conversation/conversation.ts` | `Conversation`: `open(sessionId)` before generation, `record` after the Answer policy, over the `ConversationStore` interface |
| Serving | `src/modules/serving/` | `handler.ts` (transport-agnostic `/query` logic + audit), `feedback-handler.ts` (`/feedback`), `feedback-notify.ts` (`notifyThumbsDown`: skips a repeated down, keeps the daily cap, builds 1 email per batch), `session-binding.ts` (binds a follow-up session to `x-rag-user` in mode `secret-header`), `request-deadline.ts` (the per-request deadline) |
| Implementations | `src/implementations/` | `bedrock/` (the answer-generation implementation `converse-generation.ts`; grounding, the non-answer check; `client.ts` pins the Rerank client to eu-central-1), `s3vectors/` (`hybrid-retrieval.ts`: the hybrid retriever, the `Retriever` type, `toPassage` and the default top-k), `dynamo/` (exact lookup, cost guard, freshness check, feedback, `dynamo-conversation-store.ts`: the Converse follow-up turns, `dynamo-notify-cap.ts`: the feedback email's daily counter), `cloudwatch/` (audit), `serving/` (the API entry and the Lambda entry), `secrets/` (`extension-secret.ts`: reads the `secret-header` value through the Parameters and Secrets Lambda Extension), `notify/` (`feedback-notify-entry.ts`, the 2nd wiring file, and `feedback-stream.ts`, which decodes the stream records), `sns/` (`sns-ops-notifier.ts`: publishes to `OpsAlerts`), `fake/` (test fakes), `test-support/` (shared test helpers); `aws-client-config.ts` defines the region and the retry budgets once; `retrieval-error-map.ts` maps every SDK error of the Bedrock and S3 Vectors calls to a `RetrievalError`; `request-deadline.ts` makes the SDK clients obey the request deadline |

**Entry points.** Four exported entry points matter:
`src/implementations/serving/entry.ts` (`handler` - the Lambda export, dispatching `/feedback` vs
`/query` on `event.resource`), `src/compose.ts` (`createProductionApp` and
`createFakeRouter`), and `src/implementations/notify/feedback-notify-entry.ts` (`handler` - the
`FeedbackNotifyFn` export). Everything else is internal to the layer. `compose.ts` reads
the environment through `readQuerySettings` (`contracts/query-settings.ts`). A missing required
variable fails at cold start and names it.

**Dependencies.** Seven AWS SDK v3 packages: `client-bedrock-agent-runtime`,
`client-bedrock-runtime`, `client-cloudwatch-logs`, `client-dynamodb` and `lib-dynamodb` at
`^3.1170.0`, and `client-s3vectors` and `client-sns` at `^3.1177.0` (the `"dependencies"` block of
`package.json`; the table is in [dependencies.md](dependencies.md)). No RAG
framework: none removes more code than it adds for a 1-call path (AGENTS.md rule 11; no framework is
banned by name). Implementations share one hand-rolled narrow client shape,
`src/implementations/aws-send-client.ts` (`AwsSendClient.send`), which is what makes them mockable without
a mocking library.

### 3.2 `ingestion/` — acquisition (Python 3.14, stdlib + runtime `boto3`)

Three packages: one shared engine and 2 source implementations. Read the docstring at the top of
`ingestion/common/engine.py` first; it is the entry point.

- `common/` - what every source shares. `engine.py` (`export_scope`: 1 bounded part of 1 scope; the
  `SourceAdapter`, `ObjectStore` and `ExactIndex` Protocols, SHA gate `content_sha`,
  removal markers, the scope checkpoint). `scope_worker.py` (`export_one_scope`: 1 exporter call for 1 scope;
  it returns `done`, `more`, `wait` or `busy`; the shapes are in `contracts/sync-protocol.contract.json`).
  `scope_checkpoint_store.py` and `scope_claim.py` (1 checkpoint file per scope and the conditional claim on it).
  `cleanup_removed_scopes.py` (removes the documents of scopes that are no longer approved).
  `ingestion_request.py` (checks the ingestion request). `handler.py` (`run_export`: wires 1 scope call).
  `lock.py` (`DynamoSourceLock`, the writer of the source record; ExportSource writes only the lock, in native states).
  `retry.py` (transient-error retries and the request rate limit).
  `http.py` (the one urllib JSON GET). `config.py` (env readers). `metadata.py`
  (`typed_attributes`, `serialize_metadata`, `parse_epoch`, the metadata budget with `check_budget`, `fit` and `mark_deprecated`). `aws_adapters.py` (`S3ObjectStore`). `export_scope` saves the scope checkpoint every 25 documents
  (`CHECKPOINT_EVERY`) and re-reads the source lock before each save. It stops at a checkpoint when less than
  120 s of the call is left (`TIME_MARGIN_MS`), so a call can end with `more`. Each scope has 1 checkpoint,
  `ingestion-state/<source>/scopes/<scope>.json`, and a large scope also has a saved listing,
  `ingestion-state/<source>/listings/<scope>.json`. Both sources use 1 format (`SyncState`, `encode_state`).
  `STATE_PREFIX` in each `content.py` names the folder.
- `sync_consumer/`, `accept_ingestion_request/`, `commit_ingestion/`, `cleanup_removed_scopes/` - the 4 small
  Lambda packages of the new sync: the queue consumer (starts IngestSource), the accept step (check the request and
  take over the lock), the commit step (the last complete sync and the lock release in 1 transaction) and the
  cleanup step ExportSource calls after the scopes.
- `gitlab_export/` - GitLab Markdown → `gitlab/<repo>/<path>` plus metadata files and exact-index rows.
  Files: `adapter.py` (`GitLabAdapter`), `gitlab_client.py` (`GitLabHttpSource`, `urllib` only),
  `content.py`, `aws_adapters.py` (`DynamoExactIndex`),
  `config.py`, `models.py`, `ports.py` (`GitLabSource`), `handler.py` (wiring file).
- `confluence_export/` - Confluence pages as rendered HTML (`body-format=export_view`) to
  `confluence/<SPACE>/<page id>.html`. The Bedrock default parser reads them. `adapter.py` (`ConfluenceAdapter`),
  `confluence_client.py`, `content.py`, `config.py`, `models.py`, `ports.py`, `handler.py`.

**Entry points.** Two exporter `lambda_handler(event, context)` functions, one per source, named as
CDK handler strings (`SOURCE_EXPORTS` in `infra/constructs/source-export-construct.ts` names
`gitlab_export.handler.lambda_handler` and `confluence_export.handler.lambda_handler`).

**Dependencies.** Deliberately none that need bundling: stdlib plus the Lambda runtime's `boto3`,
so `Code.fromAsset` zips the source directly with no Docker step
(`infra/constructs/python-export-lambda.ts` `addPythonExportLambda`).
`boto3` is imported lazily inside the handler so unit tests stay boto3-free
(`ingestion/gitlab_export/handler.py`).

**Allowlists are bundled files.** Lambda environment variables hold 4 KB in total, and 960
GitLab project paths are about 47 KB. So `addPythonExportLambda` copies `ingestion/` to a temporary
folder, writes `allowed-projects.json` (GitLab) or `allowed-spaces.json` (Confluence) into its root
(`bundledFiles`, `allowlistJson`), and zips that folder. The lists come from the CDK context
`gitlabProjects` and `confluenceSpaces`. At cold start `common/allowlist.py` `load_allowlist` reads the
file and returns the whole list; a missing, empty or malformed file raises. The file content is part of
the asset hash, so a changed list redeploys the function.

### 3.3 `infra/` — AWS CDK (TypeScript, `cdk.json` → `pnpm exec tsx infra/app.ts`)

`infra/app.ts` `buildApp()` synthesizes **up to three** stacks - the two-stack application
split of §2d and one optional docs-site stack (see the stack-count table in §2d):

1. `RagIngestionStack` (`infra/ingestion-stack.ts`) - corpus bucket, exact table, S3 Vectors KB,
   two exporters and their cleanup Lambdas (1 `SourceExportConstruct` each), the 2 reusable Step Functions
   definitions (ExportSource, IngestSource) with 1 schedule per source, the shared SQS ingestion queue and its
   consumer, the `SyncNoRedrive` managed policy and the shared `OpsAlerts` SNS topic.
2. `RagRetrievalStack` (`infra/retrieval-stack.ts`) - cost, conversation and feedback tables, audit log
   group, `QueryApiConstruct`, `ObservabilityConstruct` (dashboard and query alarms), cost control,
   `FeedbackNotifyConstruct` (the feedback email, always created). The feedback table has a
   `NEW_AND_OLD_IMAGES` stream for it. 2 opt-in constructs: `InvocationLoggingConstruct` (context
   `invocationLogging`) and `EvaluationScheduleConstruct` (context `evalSchedule`).
3. `RagDocsStack` (`infra/web-stack.ts`, `buildDocsStack`) - CloudFront + private S3 static docs
   site, added **only by** `--context docsStack=true` (`infra/app.ts`), so a build folder never
   changes `cdk synth`. There is no chat UI stack.

`infra/constructs/` holds 11 construct files and 5 helper files (`python-export-lambda.ts`, `ops-alarm.ts`, `log-retention.ts`, `sync-steps.ts`, `sync-timing.ts`).
`source-export-construct.ts` holds the fixed facts of each source (`SOURCE_EXPORTS`: handler, allowlist
file, the S3 keys it may touch) and `SourceExportConstruct`, 1 exporter Lambda with its grants and
alarms. `python-export-lambda.ts` builds the Lambda (`addPythonExportLambda`), its log alarms
(`addLogEventAlarms`, through `logEventAlarm` in `ops-alarm.ts`) and its lock grant (`grantSourceLock`).
`invocation-logging-construct.ts` turns on Bedrock model invocation logging. It makes a KMS key,
the log group `/rag/bedrock-invocations` (30 days, with a data-protection policy that masks personal data),
the role that Bedrock uses to write, and 1 `AwsCustomResource`. CloudFormation has no resource type for this setting.
`infra/lambdas/` holds 2 Lambdas: the Budget watcher and the opt-in `eval-runner`.
`infra/config.ts` holds the shared, validating context parsers plus `CORPUS_PREFIX = 'gitlab/'` and
`INDEXED_PREFIXES = ['gitlab/', 'confluence/']` (`infra/config.ts`). `infra/region.ts` (`assertEuWest1`)
is the one stack-level region check. `infra/api-protection.ts` is the registry of the 2
`apiProtection` modes, `none` (default) and `secret-header` (ADR-0020).

**Exports.** `buildApp()`, `buildIngestionStack(app, isProd)`, `buildRetrievalStack(app,
ingestion, isProd)`, `buildDocsStack` - all exported so architecture tests can build
stacks cheaply without a full synth.

### 3.4 `frontend/` — the 2 Backstage plugins (separate pnpm workspace)

`frontend/package.json` is its own workspace root, independent of the CDK workspace at repo root.
1 lock file, `frontend/pnpm-lock.yaml`, covers both plugins.

- `packages/backstage-plugin-rag` - `@internal/plugin-rag`: the `RagChatWidget` (a global button and
  drawer). It renders `<RagChat>` through a MUI v4 theme bridge (`ThemedRagChat`). The chat code is in `src/chat/`:
  - `client.ts` `RagClient` plus the TypeScript mirror of the `/query` response v2 and `/feedback`
    contracts (`types.ts`). `query()` and `submitFeedback()` **never reject**. Network and HTTP
    failures come back as a discriminated `RagResult`.
  - `answer-view.ts` - the answer view-model (`toAnswerView`, `toErrorView`).
  - `hooks.ts` - `useRagQuery`, `useRagConversation` and `useRagFeedback`. `useRagConversation` keeps the
    turns and the session id in memory only.
  - The React components (`RagChat`, `AnswerView`, `CitationCard`, `FeedbackControl`) with their own
    stylesheet. `RagChat` shows every turn of a conversation and a "New conversation" button. A
    `CitationCard` shows only its number and its title as a link. The answer has no footer chips. It
    does not show the trace id. Below the citations, `AnswerView` shows a "Related pages" list from `view.related`.
- `packages/backstage-plugin-rag-backend` - `@internal/plugin-rag-backend`: `POST /query` and
  `POST /feedback` behind Backstage sign-in. Everything is in 1 file,
  `frontend/packages/backstage-plugin-rag-backend/src/router.ts` (`createRouter`, `createQueryLimiter`).
  It forwards the body unchanged. It adds `x-rag-user` (SHA-256 of the user entity ref). When
  `rag.sharedSecret` is set, it also adds `x-rag-shared-secret` for the API's `secret-header` mode.
  On `/query` only it forwards `x-rag-session-id`.
  In mode `secret-header` the API binds a conversation session to `x-rag-user`.
  On `/query` only it also limits each user to 1 question in flight and 10 per minute (burst 5). It limits all users to 18 in flight.
  Over a limit it returns 429 with `Retry-After: 5` and kind `request/rate-limited`. The counts are
  in memory, per backend process. A closed browser tab aborts the upstream call.
  API Gateway does not stop a Lambda that is already running. So a closed question frees its user at once. It keeps its place in the total of 18 for 30 s (`LAMBDA_MAY_RUN_MS`; the query Lambda times out after 25 s).
  An API Gateway 500 for a throttled Lambda is retried once after 1 to 2 s. A second 500 returns 503 with `Retry-After: 5`.
Both Backstage packages are self-contained when packed. `pnpm run pack:check` packs both and checks
that each imports only what it declares or ships. A real Backstage host still needs authenticated
and logged-out integration proof.

### 3.5 `eval/` — the Evaluation (Python + Node, no framework)

- `evaluation_set.json` - 28 starter cases over the sample corpus, by category (`factual`, `exact-identifier`, `multi-hop`, `refusal`). The real-corpus set is an owner input.
- `pass_marks.json` - per-category minimum pass rate, self-labelled `PLACEHOLDER`.
- `live-runner.mjs` (`runLiveEval`, `cloudWatchAuditReader`) - the only runner. Each case
  goes to a deployed `/query`. The runner scores Citation recall and Refusal correctness per category. It
  reads each audit record by `traceId` from CloudWatch Logs. CLI: `run_live_eval.mjs`. Scheduled:
  `infra/lambdas/eval-runner` via `EvaluationScheduleConstruct`, opt-in with `--context evalSchedule`.
- `score.py` / `scoring.py` (`score_run`) - the offline scorer over a run's observations document.
  It is AWS-free. The CI `eval-gate` job runs it.
- `builtin_judges.py` (`agentcore_judge`, `bedrock_agentcore_judge`) with the span builder
  `aws_judges.py` - the opt-in Eval judge (`score.py --judge agentcore`): the 4 AgentCore Evaluations
  built-in judges per answered case. A Faithfulness score of 0.75 or lower fails the case. The report shows Correctness
  and relevance. The Refusal label is information only. boto3 is imported only when the
  Eval judge runs.
- `draft_evaluation_set.py` (`draft`, `critique`, `render`) - the Evaluation set drafting assistant. Offline,
  never on the answer path. A model (env `DRAFT_MODEL_ARN`, `eu.` only) drafts candidate cases from a local corpus
  folder, a second call critiques each, and the script writes a separate file marked `draft, not approved`.
  The owner approves each case before it enters `evaluation_set.json`.

## 4. The RAG pipeline, stage by stage

The most important structural fact is this. **Bedrock manages chunking, embedding and vector storage at ingestion.**
**The query Lambda runs retrieval and generation itself** (stages 5 to 7):
1 embedding, 1 S3 Vectors `QueryVectors`, then `Converse`. Every question takes the same answer path. The application owns the answer policy
of stage 8 throughout. This repository owns everything on either side of that box.

### Stage 1 — Ingestion (ours, Python)

Every source runs on one shared engine (`ingestion/common/engine.py` `export_scope(adapter, store,
exact, scope, claim, ...)`): **list changes → fetch → plan → execute → save the scope
checkpoint**. After all scopes, ExportSource sends 1 ingestion request. Each source is a `SourceAdapter` (in `ingestion/common/engine.py`). It has 3 operations,
`list_scope_resumable`, `fetch(ref)` and `scope_prefix(scope)`, plus its fixed facts
(`name`, `state_prefix`, `key_prefix`, `scopes`) (`ingestion/gitlab_export/adapter.py`,
`ingestion/confluence_export/adapter.py`). The engine encodes and decodes the scope checkpoint for every source.
Four invariants are encoded in the engine:

- **I1, SHA-gated writes.** Text is normalized first (CRLF/trailing-whitespace canonicalization,
  `ingestion/gitlab_export/content.py`), then hashed with `common/engine.py` `content_sha`.
  The system never rewrites unchanged bytes, so the KB never re-embeds them
  (`ingestion/common/engine.py`).
- **Removal markers.** Documents that fall out of the source listing lose their object *and* metadata file
  (`ingestion/common/engine.py`). The data source has
  `dataDeletionPolicy: 'DELETE'`, so the vectors follow
  (`infra/constructs/s3-vectors-kb-construct.ts`).
- **Stop on a listing error.** A listing error aborts the run before it writes any removal marker. So an API hiccup can never
  mass-delete the corpus (`ingestion/common/engine.py`). A corrupt scope checkpoint also aborts the run
  (`decode_state` in `ingestion/common/engine.py`).
- **Change-only listing.** GitLab compares each project's
  default branch and HEAD SHA with the scope checkpoint. It fetches only the paths
  that `repository/compare?straight=true` reports. It walks the tree when it must
  (`ingestion/gitlab_export/adapter.py`). Confluence lists pages without bodies (REST v2). It
  fetches only changed versions, parents or titles (`ingestion/confluence_export/adapter.py`).
- **One ingestion request per source export.** After a source exports, ExportSource sends 1 request to the
  ingestion queue when the export is usable (`ok` or `incomplete`). It does this even with no source change. So
  a failed job self-heals on the next run. The exporters never start a job themselves: IngestSource does.

Alongside the document body, each exporter writes a **metadata file** at
`<object-key>.metadata.json` (`ingestion/gitlab_export/content.py`) containing Bedrock's
typed `metadataAttributes` envelope (`ingestion/common/metadata.py`). Two of its keys are
load-bearing downstream: `deprecated` (emitted on *every* indexed doc, so a `notEquals` filter is
safe) and `modified_at` (epoch seconds, the freshness signal). Serialization is sorted-key with
fixed separators so identical metadata always produces identical bytes and never destabilizes the
I1 hash (`ingestion/common/metadata.py`).

GitLab ingestion additionally writes **exact-lookup rows** to DynamoDB, keyed `kind#value`, from
front-matter `identifiers:` declarations. A row holds `title`, `sourceUri`, `repo` and `path`, not the page text (D-209)
(the GitLab implementation supplies them, the engine plans the rows. A row has `pk` = `<kind>#<value>` and
`sk` = the document key, so each document owns its rows and 2 documents can name the same identifier, ADR-0023:
`ingestion/common/engine.py`,
`infra/ingestion-stack.ts`).

**Key layout of the Corpus bucket** (`infra/config.ts` and the exporters' `content.py`):

| Prefix | Contents | Indexed? |
|---|---|---|
| `gitlab/` | Exported Markdown + metadata files | Yes |
| `confluence/` | Rendered page HTML (`.html`) + metadata files | Yes |
| `ingestion-state/` | 1 checkpoint per scope, `ingestion-state/<source>/scopes/<scope>.json`, and the listing continuation of a large scope, `ingestion-state/<source>/listings/<scope>.json`. Each exporter may touch only its own `ingestion-state/<source>/*` (`SOURCE_EXPORTS`) | **No** |

### Stage 2 — Chunking (managed, configured by us)

`SEMANTIC`, **512 max tokens, buffer size 1, breakpoint percentile 95**, set on each KB data
source (`infra/constructs/s3-vectors-kb-construct.ts`, ADR-0021).
Semantic chunking has no overlap setting. Chunking **cannot change in place**: a change after
data-source creation recreates the data source and re-ingests its prefix. A
change must also change the data source name suffix (now `-sem`), or the new data source collides
with the old name. There is no chunking code in this repository.

### Stage 3 — Embedding (managed, configured by us)

The embedding model is configuration: context `embeddingModelArn`, read by
`S3VectorsKbConstruct`. The default is **Amazon Titan Text
Embeddings V2** (`amazon.titan-embed-text-v2:0`), **1024 dimensions**.
`parseEmbeddingModelArn` (`infra/config.ts`) accepts only a foundation-model ARN in eu-west-1.
This cannot change in place ([D-22](../decision-log.md#d-22)): a new model replaces the Knowledge Base
and needs a full re-ingest. The index dimension stays 1024. Bedrock invokes the model under the KB
service role, which is granted `bedrock:InvokeModel` scoped to exactly that model ARN
(`infra/constructs/s3-vectors-kb-construct.ts`). The corpus has no embedding code in this repository.
On the hybrid path the query Lambda embeds only the question, with the same model
(`EMBEDDING_MODEL_ARN`, passed from IngestionStack), in `src/implementations/s3vectors/hybrid-retrieval.ts`.

### Stage 4 — Vector store

**Target engine:** Amazon S3 Vectors, provisioned natively (no custom-resource Lambda) - a `CfnVectorBucket` plus a `CfnIndex` of `float32` / dimension 1024 / `cosine`
(`infra/constructs/s3-vectors-kb-construct.ts`). The index attaches to a classic `VECTOR` Knowledge Base
via `storageConfiguration.type = 'S3_VECTORS'`
(`infra/constructs/s3-vectors-kb-construct.ts`).

Two metadata caps matter, at different scopes ([D-25](../decision-log.md#d-25) as amended). The
**binding** cap is the Bedrock Knowledge Base one: **1 KB of custom metadata and 35 keys per vector**.
A metadata file with too many keys fails that document; one over 1 KB is skipped with no failure count. The engine
guards it before any write: `check_budget` (`ingestion/common/metadata.py`) holds back a
document whose metadata file exceeds 921 bytes or 30 keys (`METADATA_MAX_BYTES`, `METADATA_MAX_KEYS`, a
margin under the cap), or is not valid JSON (`metadata-malformed`). The document never reaches the KB, and its `RAG_INGEST_HELD_BACK` line alarms. The raw S3
Vectors service limit (2048 bytes *filterable*, 50 keys) does not bind here. The raw limit caused a
real failure. The KB writes `AMAZON_BEDROCK_TEXT` (the chunk body) and `AMAZON_BEDROCK_METADATA` into
every vector. The index must declare both, plus `url`, `title` and `commit`, as `nonFilterableMetadataKeys`. Otherwise
the KB rejects chunks outright (8 of 10 seed docs failed on the first ingestion)
(`infra/constructs/s3-vectors-kb-construct.ts`). `nonFilterableMetadataKeys` is fixed at index
creation: changing it **replaces the index**.

**Full-text search on the chunk text.** The index makes
`AMAZON_BEDROCK_TEXT` full-text (BM25) searchable, with the default analyzer. This adds no index and
no re-embedding, and `nonFilterableMetadataKeys` does not change. 1 `AwsCustomResource`
(`TextSearchConfig`) calls `UpdateMetadataConfiguration` on the index. The native CloudFormation
property fails in eu-west-1 with a 403, so the stack does not use it yet. Hybrid search needs an
`ENHANCED` index: `pnpm run deploy:review` refuses any other mode (`indexModeVerdict`,
`scripts/deploy-production.ts`).

One **data source per prefix**, because the classic S3 data source accepts at most one inclusion
prefix (`infra/constructs/s3-vectors-kb-construct.ts`). The KB sends its per-document
ingestion outcomes to CloudWatch Logs. A metric filter on
`number_of_resources_failed` raises an alarm. This catches the "job COMPLETE but N documents
silently failed to embed" class (`infra/constructs/s3-vectors-kb-construct.ts`).

A future Managed KB uses the native `Type: MANAGED` (ADR-0011 amendment, AGENTS.md rule 12),
never a custom resource.

### Stage 5 — Retrieval

Hybrid is the only retriever (D-235): `src/compose.ts` wires `hybridRetriever` into `ConverseGeneration`.
`AnswerGeneration` has one operation, `generate(question, history)`.

| Path | Concrete call | File |
|---|---|---|
| Converse with hybrid retrieval | `InvokeModel` (embed the question with the KB's own model, `EMBEDDING_MODEL_ARN`), 1 S3 Vectors `QueryVectors` with `queryVector` and `queryTexts` on `AMAZON_BEDROCK_TEXT` (fused with RRF), optional `Rerank` (eu-central-1), `Converse` with the input-output guardrail | `src/implementations/s3vectors/hybrid-retrieval.ts` (`hybridRetriever`), `src/implementations/bedrock/converse-generation.ts` |
| Exact identifiers (for `related` links) | DynamoDB `Query` on `pk = kind#value`, `Limit` 3, sort-key order (ADR-0023) | `src/implementations/dynamo/dynamo-exact-lookup.ts` |

Every retriever uses the same settings. Top-k defaults to **12** (`DEFAULT_NUMBER_OF_RESULTS`).
Unless disabled, a filter on `deprecated` suppresses superseded documents
(`src/implementations/s3vectors/hybrid-retrieval.ts`).
The hybrid retriever maps each vector to a Passage with `toPassage`, the one mapping for citations and links. While the full-text field is still `BUILDING`, the hybrid retriever runs the same search
vector-only. The audit record then has `hybridFallback: true`, so the fallback is never silent. There is no
query decomposition: Bedrock's native one went with the `RetrieveAndGenerate` rollback (D-203).

The Router runs 1 path for every question (`src/modules/router/router.ts`
`Router.run`, private `steps`). The steps are: freshness check, cost guard, exact lookup (only when the classifier detects
identifiers), open the conversation, retrieve and generate, Answer policy, record the turn. An exact-lookup fault (a malformed exact-index
row or a table outage) lets the answer continue without it ([D-98](../decision-log.md#d-98) says why). The answer goes out without
`related`. The fault message goes to `lookupFault` on the audit record, never to the response.
The response returns an exact hit that the answer does not cite in `related` as `{ title, url }`. It never returns it as
a citation.

### Stage 6 — Reranking

**Off by default.** No Bedrock reranker is available in `eu-west-1`. This is an accepted handicap of
the chosen engine (ADR-0017). Retrieval is not semantic-only: the default path fuses keyword and vector
rankings (stage 5).

**Optional on the Converse path.** With context
`rerankerModelArn` set, `ConverseGeneration` reranks the retrieved
passages before it calls Converse. A reranker puts the most relevant passages first. The Rerank
call goes to eu-central-1, the only EU Region that has it (`RERANK_REGION`,
`contracts/runtime-constants.ts`). A failed or empty Rerank ends the Question with the error `retrieval/backend-unavailable` (`converse-generation.ts`). `bedrock:Rerank` has
no resource type, so the grant is on `*`. The stack writes that grant only when `rerankerModelArn` is
set. Whether this helps is ticket 21's live A/B.

The hybrid grant is separate: `s3vectors:QueryVectors` and `s3vectors:GetVectors` on the 1 index ARN,
written only when hybrid runs, with or without a reranker (`infra/constructs/query-api-construct.ts`).

### Stage 7 — Generation

`ConverseGeneration` calls Converse on the configured model. Its system prompt numbers the passages `[1]..[k]`. An unknown marker,
or no marker, gives an empty Draft, so the Answer policy refuses. `parseCitationMarkers` reads no marker inside
inline or fenced code, and keeps a glued bracketed number that names no passage (`rows[0]`) as text (D-209).

**Follow-ups.** `ConversationTable`
(RetrievalStack) holds 1 item per session (pk `sessionId`) with the last 3 turns. Its TTL deletes the
item after the last turn ([retention](data-flow-inventory.md)). `DynamoConversationStore` (interface `ConversationStore`) reads and
writes by key only (`GetItem`, `PutItem`). A follow-up is rewritten into a standalone question
for retrieval only. The rewrite runs on `NON_ANSWER_CHECK_MODEL_ARN`, else on `MODEL_ARN`. The guardrail
and the answer get the original question. A turn with an empty draft (a guardrail block or no evidence)
The Router opens the `Conversation` (`src/modules/conversation/conversation.ts`) before generation and records the
turn after the Answer policy. An answered turn stores the answer text; a refusal, a blocked turn or a gate error
stores an empty answer, which never goes to the model again. A store fault
lets the answer continue without it: a new session, or an answer with `sessionSaveFailed` on the audit record.

`MODEL_ARN` is the ARN of the stack's tagged application inference profile. The stack copies it from the
`eu.` profile in context `modelArn` ([D-107](../decision-log.md#d-107)). CDK supplies it. Code never
invents it. If it is missing, the Lambda fails at cold start. It does not call Bedrock with a
fabricated ARN (`infra/retrieval-stack.ts`, `src/compose.ts`,
`infra/constructs/query-api-construct.ts`). Model spend carries `project=rag-system` because of that copy. The profile routes across EU regions. So the stack needs a region-wildcarded foundation-model grant. The role also keeps
`bedrock:GetInferenceProfile`, added for the removed `RetrieveAndGenerate` path; whether Converse needs it is
`[VERIFY]` (`infra/constructs/query-api-construct.ts`).

**Which model, exactly - configuration.** The model is `modelArn` in CDK context. The Non-answer check's
`nonAnswerCheckModelArn` defaults to it. No code contains a model ID.
Only `eu.` profiles pass `assertEuModelArn` (`infra/config.ts`). Read any "`eu.` Haiku"
in a code comment as intent, not as a deployed value. `MODEL_ARN` is required configuration and the
owner supplies it.

**The in-call input-output guardrail.** A guardrail is a Bedrock
filter that checks text. The answer path sends a second guardrail, `InputOutputGuardrail` (env
`IO_GUARDRAIL_ID`, `IO_GUARDRAIL_VERSION`). `ConverseGeneration` puts it in the Converse call with its
trace on. Only the question is guard content, not the passages. It blocks prompt attacks and 5 kinds of harmful content in the question.
It masks 6 types of personal data in the answer (`OUTPUT_PII_ENTITIES`), not names, emails, phones or
usernames: team names double as first names, and the corpus is employee-readable
([D-118](../decision-log.md#d-118), [D-125](../decision-log.md#d-125) list the reasons).
Violence, insults and misconduct filter at MEDIUM; sexual, hate and prompt attacks at HIGH. It has no grounding filter. `INTERVENED` with the
guardrail's blocked-input message means the guardrail blocked the question. The implementation returns an empty Draft
with the step `guardrail-intervened/input` and `Evidence.guardrailBlocked`. The Answer policy then refuses with
`GUARDRAIL_BLOCK_TEXT` instead of `REFUSAL_TEXT`. The guardrail has no denied topics, so nothing blocks an answer. Any other `INTERVENED`
means the guardrail masked the answer. With references, the answer goes on to grounding. With none, the steps are
`guardrail-intervened/output` then `no-evidence`, and the Answer policy refuses. On the Converse path, an
input block gives the same refusal. An output intervention adds the step `guardrail-intervened/output`, and the
answer goes on to grounding.
Context `guardrailTier` (`classic` default, or `standard`) sets both guardrails' tier;
`standard` routes them through the EU guardrail profile `eu.guardrail.v1:0`. CloudFormation has no
tier setting for the contextual-grounding filter, so grounding stays Classic on `standard`.

### Stage 8 — Answer policy (the honesty gate)

`src/modules/answering/answer-policy.ts` `AnswerPolicy.finalise(question, answerText, evidence)` is
the **single** gate every answer funnels through, and the only grounding check
(AGENTS.md rule 5).
Four checks, in order:

1. **Citation resolution (C1).** Internal index-pointer `Citation`s resolve to caller-facing
   `ResponseCitation`s. Dangling refs are dropped, and duplicates are collapsed by *content* identity
   (an engine may list the same source as several passages)
   (`src/modules/answering/answer-policy.ts`).
2. **Early refusal.** Empty answer, zero passages, or zero resolvable citations → graceful
   refusal *before* calling Guardrails (`src/modules/answering/answer-policy.ts`).
3. **Grounding.** `Grounding.check(question, answerText, evidenceText)` →
   `GuardrailsGrounding` → Bedrock `ApplyGuardrail`. Contextual grounding requires **all three**
   inputs - omitting the `query` part is rejected by the live API
   (`src/modules/interfaces/grounding.ts`, `src/implementations/bedrock/guardrails-grounding.ts`).
   Any intervention is BLOCK-only and becomes a graceful refusal, never a block page
   (`src/implementations/bedrock/guardrails-grounding.ts`). Contextual grounding reads only the first
   5,000 characters of the answer. When `GuardrailsGrounding` had to cut a longer answer, it returns
   `grounded: false`, so an unchecked tail never ships. The guardrail itself is `CfnGuardrail`
   with a single `GROUNDING` filter at threshold **0.7**, explicitly `action: 'BLOCK', enabled: true`
   (`infra/constructs/query-api-construct.ts`).
   `evidenceText` holds each distinct passage text once, in first-seen order: a repeated passage would
   bill grounding units again.
4. **Non-answer check.** An optional narrow yes/no model check. It catches a *faithful non-answer*: a grounded "I couldn't find this in the docs" that grounding passes but that must refuse
   deterministically. It covers model-generated answers only. It
   **lets the request continue unchecked**, so an outage of the check never refuses good answers. The answer then carries a
   `non-answer-check/backend-unavailable` step in the audit record
   (`src/modules/answering/answer-policy.ts`,
   `src/implementations/bedrock/bedrock-non-answer-check.ts`).

Refusal is a `200` with `refused: true` and 1 of 2 texts. `REFUSAL_TEXT` is
`"I couldn't find an answer to this in the docs."`. `GUARDRAIL_BLOCK_TEXT` is
`"I can't help with this request."`: it replaces the first text when an input guardrail blocks the question
(`src/modules/answering/answer-policy.ts`, `src/modules/serving/handler.ts`).

## 5. Runtime topology — what runs where

**There is no ECS/Fargate and no container anywhere in this system.** Every compute unit is Lambda,
Step Functions or a browser.


<div role="region" aria-label="The question and sync paths across AWS services. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/slides/architecture-full.png"><img src="../assets/slides/architecture-full.png" alt="The question and sync paths across AWS services" style="width: 1200px; max-width: none;"></a>
</div>

Scroll horizontally or open the image to read the diagram.

[View the steps](../assets/slides/architecture-full.gif)


| Where | What | Files |
|---|---|---|
| **Browser** | Backstage plugin inside the host portal | `frontend/packages/backstage-plugin-rag/README.md` |
| **Backstage backend (host)** | `@internal/plugin-rag-backend`: `POST /query` and `POST /feedback` behind Backstage sign-in; forwards to the API with a hashed `x-rag-user`, and `x-rag-shared-secret` when `rag.sharedSecret` is set; limits `/query` per user and in total | `frontend/packages/backstage-plugin-rag-backend/src/router.ts` |
| **API Gateway (REST)** | `POST /query` and `POST /feedback` only (no `GET` method), stage `prod`, REGIONAL endpoint, TLS 1.2 or 1.3 (an existing EDGE API needs 2 deploys, [D-169](../decision-log.md#d-169)), throttle 3 rps / 10 burst, below the 20 Lambda slots. CORS is absent by default and opt-in for exact trusted origins only. | `infra/constructs/query-api-construct.ts` |
| **Test MCP gateway (dev only)** | An Amazon Bedrock AgentCore Gateway with no sign-in, created only with `--context mcpGateway=true`; a production build throws. 1 target: the API Gateway stage, `POST /query` only. Tool `ask_the_docs` with 1 input, `text`. MCP version 2025-03-26. Temporary until the company gateway ([D-207](../decision-log.md#d-207); [how to connect](../connect-ai-coding-tool.md)) | `infra/constructs/mcp-gateway-construct.ts` |
| **API Gateway resource policy** | None. In the default mode `none` the API is public and unauthenticated, an owner-accepted risk (ADR-0019); there is no IP allowlist. `apiProtection` context has 2 modes: `none` (default) and `secret-header`, where the query Lambda refuses a request without the `x-rag-shared-secret` header with 403 `request/forbidden` before the cost guard (ADR-0020) | `infra/constructs/query-api-construct.ts`, `infra/api-protection.ts` |
| **Lambda (Node 24)** | `QueryFn` - composed application, 25 s timeout, 512 MB, reserved concurrency 20; application deadline reserves four seconds to audit a typed 504 | `infra/constructs/query-api-construct.ts`, `src/implementations/serving/lambda-handler.ts` |
| **Lambda (Node 24)** | Budget watcher - validates its Budgets notification, then sets the Spend stop item | `infra/lambdas/budget-watcher/index.ts` |
| **Lambda (Node 24)** | `FeedbackNotifyFn` - the feedback email, 30 s, 256 MB. The `FeedbackTable` stream starts it only for `verdict = down` (batch 25, window 300 s, 2 retries). It sends 1 email per batch to `OpsAlerts`, at most 25 a UTC day (counter item `notify-cap#<date>` in `CostTable`; its role may update only those keys). A batch that still fails goes to the SQS queue `FeedbackNotifyFailureQueue` (14 days, shard and sequence numbers only) | `infra/constructs/feedback-notify-construct.ts`, `src/implementations/notify/feedback-notify-entry.ts` |
| **Lambda (Node 24, opt-in)** | `eval-runner` - a scheduled evaluation run through `/query`, 15 minutes; it also reads `/rag/audit-retrieval`. An EventBridge `Rule` starts it. Only with context `evalSchedule` | `infra/constructs/evaluation-schedule-construct.ts` |
| **Lambda (Python 3.14)** | GitLab and Confluence exporters, 15-minute timeout (`SYNC_TIMING.exporterLambdaTimeout`, the Lambda maximum). Each runs 1 scope per call, with reserved concurrency set by `sourceExport.<source>.concurrency` (default 1, at most 40). A call for a scope that another live call holds returns `busy`. Each source also has a cleanup Lambda (Python 3.14, 900 s) that removes the documents of scopes that are no longer approved. Each has a bounded-retention log group and no DLQ, because ExportSource calls it synchronously | `infra/constructs/source-export-construct.ts`, `infra/constructs/cleanup-source-construct.ts`, `infra/constructs/python-export-lambda.ts` |
| **Lambda (Python 3.14)** | The ingestion step Lambdas, 30 s each: `ingestion/sync_consumer` (the SQS consumer, batch 1, starts 1 IngestSource run per request), `ingestion/accept_ingestion_request` (checks the request, takes over the lock) and `ingestion/commit_ingestion` (the last complete sync and the lock release in 1 transaction) | `infra/constructs/ingest-source-construct.ts` |
| **Step Functions (Standard)** | 2 reusable definitions ([ADR-0022](../adr/0022-queue-driven-ingestion-after-each-source-export.md); [D-256 to D-262](../decision-log.md) hold the design). **ExportSource**: each source runs as its own independent execution, input `{"source":"<name>"}`, with no wait for the other source. It adds the lock in a native DynamoDB state, then runs `ExportScopes`, a Distributed Map with 1 Standard child per scope (concurrency `sourceExport.<source>.concurrency`). Each child loops `CheckDeadline`, `ExportScope`, `WaitForSource` for up to `maxRoundsPerScope` rounds (default 8). Then `CleanupRemovedScopes`, `Completion`, and 1 ingestion request on SQS. **IngestSource**: 1 run per request: `AcceptIngestionRequest`, `StartIngestionJob`, poll every 60 s with `RenewLock`, `CommitIngestion` or a release, heartbeat. Standard, not Express, because ingestion-job polling exceeds Express's 5-minute cap. 24 h timeout each (backstops); redrive denied by the `SyncNoRedrive` managed policy | `infra/constructs/export-source-construct.ts`, `infra/constructs/scope-export-steps.ts`, `infra/constructs/ingest-source-construct.ts`, `infra/constructs/sync-steps.ts`, `infra/constructs/sync-timing.ts` |
| **SQS (Standard)** | 1 shared ingestion request queue (14 days, DLQ `IngestSourceDlq` after 5 receives). Each source sends 1 request after its export. The consumer Lambda reads it through an event source mapping with batch 1 | `infra/constructs/ingest-source-construct.ts` |
| **EventBridge Scheduler** | 1 schedule per source (`Schedule-gitlab`, `Schedule-confluence`, input `{"source":"gitlab"}` or `{"source":"confluence"}`), `cron(0 3,12 * * ? *)` UTC (`SYNC_SCHEDULE_HOURS_UTC`), flexible window off, 2 retries within 1 h, then a 14-day SQS DLQ (`ScheduleDlq`); its role may start ExportSource only. The schedules are DISABLED until context `syncSchedulesEnabled` is `true` | `infra/constructs/export-source-construct.ts` |
| **DynamoDB** | `ExactIndexTable` (`pk` identifier, `sk` document; GitLab writes rows, the query Lambda reads with `Query`) + `FreshnessTable` (ingestion), `CostTable` + `FeedbackTable` + `ConversationTable` (retrieval), all `PAY_PER_REQUEST`. `ConversationTable` holds the Converse follow-up turns, with a TTL ([retention](data-flow-inventory.md)). `FeedbackTable` has a `NEW_AND_OLD_IMAGES` stream for `FeedbackNotifyFn` | `infra/ingestion-stack.ts`, `infra/retrieval-stack.ts` |
| **S3** | Corpus bucket (SSE-S3, block-public, enforce-SSL, versioned; old versions expire after 30 days), S3 vector bucket and index (full-text search on `AMAZON_BEDROCK_TEXT`, set by the `TextSearchConfig` `AwsCustomResource`), one private docs-site bucket (`RagDocsStack`, opt-in) | `infra/ingestion-stack.ts`, `infra/constructs/s3-vectors-kb-construct.ts`, `infra/constructs/static-site-construct.ts` |
| **CloudWatch Logs** | `/rag/audit-retrieval` (one-month retention) - audit trail compensating for the MVP's lack of per-user identity | `infra/retrieval-stack.ts` |
| **CloudWatch Logs + KMS (opt-in)** | `/rag/bedrock-invocations` (30 days, KMS key, data-protection policy), a Bedrock delivery role and 1 `AwsCustomResource` that sets model invocation logging. Only with context `invocationLogging=on` | `infra/constructs/invocation-logging-construct.ts` |
| **CloudWatch dashboard** | 1 `Dashboard`: metrics from the audit record, `AWS/Bedrock` throttles, and cost widgets when every model in use has a price. 1 saved Logs Insights query, `RAG unanswered questions (run for 7 days)`, lists refused questions with no evidence | `infra/constructs/observability-construct.ts` |
| **CloudWatch alarms** | All publish to `OpsAlerts`. Query side: `Api5xxAlarm`, `QueryFn{Errors,Throttles,Duration}Alarm`, `BedrockThrottlesAlarm`, `RefusalRateAlarm`, `AuditDeliveryFailedAlarm`, and from the audit record `CapReachedAlarm` (`cost/over-cap`) and `PermanentRetrievalErrorsAlarm` (`retrieval/permanent`), each on the first event. Cost: `SpendStopSetAlarm`, `BudgetWatcherErrorsAlarm`, `BudgetWatcherUnrecognisedAlarm` (a delivery the Budget watcher cannot read as a Budgets message). Feedback: `FeedbackNotifyErrorsAlarm` (the thumbs-down email Lambda failed). Ingestion, per exporter (`addLogEventAlarms` and `addPythonExportLambda`): `ExportErrorsAlarm`, `HeldBackAlarm`, `StaleProjectAlarm` and `ExportDurationAlarm` (`Duration` Maximum at 720 s, 80 % of the timeout); per sync machine: `TimedOutExecutionsAlarm`, `AbortedExecutionsAlarm` (a failed execution sends its own email instead); plus `ExportSourceScheduleDlqAlarm`, `IngestSourceDlqAlarm`, `IngestSourceQueueAgeAlarm`, `SourceFreshnessAlarm-<source>` (IngestSource) and `KbIngestionFailureAlarm` | `infra/constructs/observability-construct.ts`, `query-api-construct.ts`, `cost-control-construct.ts`, `feedback-notify-construct.ts`, `python-export-lambda.ts`, `export-source-construct.ts`, `ingest-source-construct.ts`, `ops-alarm.ts`, `s3-vectors-kb-construct.ts` |
| **SNS** | One shared `OpsAlerts` topic created by ingestion and imported by retrieval, plus a separate internal Budgets topic | `infra/ingestion-stack.ts`, `infra/constructs/cost-control-construct.ts` |
| **AWS Budgets (global)** | Monthly ACTUAL-cost budget whose 100 % notification sets the Spend stop. It also notifies OpsAlerts at 50 % and 80 % ACTUAL and at 100 % FORECASTED. A daily budget only alerts OpsAlerts. Values: `DEPLOYER.md`, "The file, filled". Both are **scoped by cost-allocation tag** to `user:project$rag-system` so a co-tenant project in the shared account cannot set our Spend stop (ADR-0018). Inert until the tag is activated in the Billing console | `infra/constructs/cost-control-construct.ts`, `infra/config.ts`, `infra/app.ts` |
| **Cost Anomaly Detection (global)** | A `CfnAnomalyMonitor` (or the existing one from context `anomalyMonitorArn`) and a `CfnAnomalySubscription`: IMMEDIATE, total impact 10 USD or more, to OpsAlerts | `infra/constructs/cost-control-construct.ts` |
| **Bedrock** | Knowledge Base, data sources, 2 guardrails with versions (grounding, and `InputOutputGuardrail`), the embedding model from `embeddingModelArn` (default Titan V2), `eu.` Claude inference profile set by `modelArn` (§4 stage 7). The query Lambda also embeds each question with the KB's embedding model for hybrid search. Rerank in eu-central-1 on the Converse path, only with `rerankerModelArn` | `infra/constructs/s3-vectors-kb-construct.ts`, `query-guardrails.ts`, `query-api-construct.ts` |
| **CLI / laptop** | `scripts/deploy-dev.sh`, `scripts/quick-check.mjs`, `pnpm run check`, `eval/run_live_eval.mjs`, `eval/score.py`, `eval/draft_evaluation_set.py` | `package.json` |

Deployment rule: laptop deploys **dev only**; production goes through CI behind a manual-approval
gate showing `cdk diff` (AGENTS.md, Deploys gotcha).

### The question path, end to end


<div role="region" aria-label="The runtime sequence of one question, from the API to the reply. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/slides/question-path.png"><img src="../assets/slides/question-path.png" alt="The runtime sequence of one question, from the API to the reply" style="width: 1200px; max-width: none;"></a>
</div>

Scroll horizontally or open the image to read the diagram.

[View the steps](../assets/slides/question-path.gif)


<div role="region" aria-label="Each validation check can end the request with a refusal or an error. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/slides/question-path-2.png"><img src="../assets/slides/question-path-2.png" alt="Each validation check can end the request with a refusal or an error" style="width: 1200px; max-width: none;"></a>
</div>

Scroll horizontally or open the image to read the diagram.

[View the steps](../assets/slides/question-path-2.gif)

1. Browser (Backstage plugin) `POST`s `{ text }`. A follow-up question also sends the `sessionId` of the last answer
   in the `x-rag-session-id` header. The client never throws. Failures return a discriminated result
   (`frontend/packages/backstage-plugin-rag/src/chat/client.ts`).
2. API Gateway has no resource policy (ADR-0019): anyone can reach the Lambda. Stage throttling,
   reserved concurrency and the daily cap limit cost, not confidentiality
   (`src/implementations/serving/lambda-handler.ts`). In `apiProtection` mode `secret-header`, the API entry
   checks `x-rag-shared-secret` first, before the origin check and the cost guard. A missing or
   wrong header gets 403 `request/forbidden` (ADR-0020). A browser `Origin` that is not in
   `TRUSTED_ORIGINS` gets 403 `request/disallowed-origin`; a request with no `Origin` (a server, such
   as the Backstage backend) passes.
3. `entry.ts` dispatches on `event.resource` - `/feedback` to the feedback handler, everything else
   to the query handler (`src/implementations/serving/entry.ts`).
4. The API entry decodes the body (possibly base64) and parses it defensively; a body that is not a
   JSON object is a `400` (`src/implementations/serving/lambda-handler.ts`). `handleQuery` then
   rejects missing text and text over **4000 characters** with a `400`
   (`src/modules/serving/handler.ts` `MAX_QUERY_CHARS`). Each rejection is written best-effort to the
   audit log as `outcome: 'rejected'` through the serving module's one audit projection
   (`auditRejected`). So audit pressure cannot turn a 400 into a 500 (ADR-0019).
5. `handleQuery` mints/echoes a `traceId`, starts the latency clock, and calls `router.run` under
   the request deadline (`src/modules/serving/handler.ts`). In mode `secret-header`, the API entry passes a
   `SessionBinding` built from `x-rag-user` and the shared secret. `handleQuery` opens the caller's signed session id
   with `openSession`. A session id signed for anyone else starts a new session with status 200
   (`src/modules/serving/session-binding.ts`, [D-122](../decision-log.md#d-122)). In mode `none` the
   header goes to generation as it is, so whoever holds a session id can continue that conversation.
   The Router's `Conversation` reads the session's last turns from `ConversationTable`.
   An unknown or expired id starts a new session.
6. The Router runs the **answer path**: freshness check → cost
   guard → exact lookup → open the conversation → generate → Answer policy → record the turn. Every question takes the same path;
   detected identifiers only drive the exact lookup, whose hits come back as `related` links. The
   run never throws. A deadline becomes `retrieval/timeout`. An unexpected rejection becomes
   `serving/unexpected` (`src/modules/router/router.ts`).
7. The cost guard runs before any lookup or model call. Every fresh retrieval and generation attempt
   makes 2 DynamoDB calls, with no transaction ([D-138](../decision-log.md#d-138) says why). The first is a strongly consistent `GetItem` on the
   Spend stop item. The second is 1 conditional `UpdateItem` that adds 1 to the day counter while it is under
   the cap (`src/implementations/dynamo/dynamo-cost-guard.ts`). The read goes through the read client
   (`makeDynamoReadClient`, 3 SDK attempts). The update goes through the 1-attempt client. Code retries only
   a throttled update (full jitter, at most 2 retries). A request key remains
   audit correlation and never authorizes free work. Blocked → `429`.
   Allowed → the exact lookup (only when step 6 found identifiers). A miss is an omission. A
   *failure* drops `related` and the audit record shows `lookupFault`. Then generation: the embedding → S3 Vectors `QueryVectors` (hybrid) → optional Rerank → `Converse` with the input-output
   guardrail. A follow-up adds 1 rewrite call first. All calls use the 1 cap unit of this question. The Budget watcher writes the same Spend stop item. That is why the budget is tag-scoped to this project (§6, decision 6).
8. `AnswerPolicy.finalise` applies the four checks of §4 stage 8.
9. The pipeline returns one outcome (`QueryOutcome`). The serving module projects it twice:
   `toResponse` shapes **response v2**. Every response has `latencyMs` and `traceId`. Answers add
   `related` and `contextUsagePercent` (cited passages ÷ retrieved passages). A turn in a session
   (`ConversationTable`) adds `sessionId` (the signed session id from `signSession` in mode
   `secret-header`). `toAuditRecord` builds the audit record (`src/modules/serving/handler.ts`).
10. The audit record goes to CloudWatch. It carries outcome, status, error kind,
    `errorDetail`, `traceId` and `steps` (on a Refusal and on an answer).
    It adds `lookupFault` when the exact lookup failed. For an answer it adds `citedUris` (page URLs) and
    `contextUsagePercent`. When the turn ran in a conversation
    session, it also adds `sessionHash` (a SHA-256 of the session id, never the id itself),
    `sessionRestarted` and `sessionOwnerMismatch`. On the Converse path it adds
    `hybridFallback` when hybrid ran vector-only, and
    `sessionSaveFailed` when the turn was not saved. **An answer
    needs its audit record:** if the audit write fails or throws, the caller gets
    the audit error, not the answer. The API entry logs `audit-delivery-failed`, which
    `AuditDeliveryFailedAlarm` counts. The policy per request kind is stated once,
    `AUDIT_FAILURE_POLICY` (`src/modules/serving/handler.ts`, ADR-0019).
11. The user can `POST /feedback` with the `traceId` and an up/down verdict, stored in
    `FeedbackTable` for later use in the Evaluation set. It never touches retrieval, cost,
    or the answer path (`infra/constructs/query-api-construct.ts`,
    `src/modules/interfaces/feedback.ts`). A new thumbs-down also starts `FeedbackNotifyFn` through
    the table stream, which emails `OpsAlerts` (see the topology table above).

### The ingestion path, end to end

<div role="region" aria-label="Each source runs its own ExportSource execution, 1 child execution per scope. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/slides/export-source.png"><img src="../assets/slides/export-source.png" alt="Each source runs its own ExportSource execution, 1 child execution per scope" style="width: 1200px; max-width: none;"></a>
</div>

Scroll horizontally or open the image to read the diagram.

[View the steps](../assets/slides/export-source.gif)

<div role="region" aria-label="IngestSource indexes 1 source and records its last complete sync. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/slides/ingest-source.png"><img src="../assets/slides/ingest-source.png" alt="IngestSource indexes 1 source and records its last complete sync" style="width: 1200px; max-width: none;"></a>
</div>

Scroll horizontally or open the image to read the diagram.

[View the steps](../assets/slides/ingest-source.gif)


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

At 03:00 and 12:00 UTC 1 EventBridge Scheduler schedule per source starts 1 **ExportSource**
execution with input `{"source":"<name>"}` (`infra/constructs/export-source-construct.ts`).
The schedules are DISABLED until the setting `syncSchedulesEnabled` is `true`.
Each source runs in its own execution, with no step that waits for the other source. So a GitLab failure
cannot affect Confluence. The states are:

1. `Route` picks `Config-<source>`. An unknown source fails at `UnknownSource`, before any lock.
2. `AddLock` adds the `export#<run>` Source lock in a native DynamoDB state. A lock that another run
   holds ends the execution at `Skipped`, with no email.
3. `ExportScopes` is a Distributed Map with 1 Standard child execution per scope (a GitLab project or a
   Confluence space). Its maximum concurrency is `sourceExport.<source>.concurrency` (default 1, at most 40).
4. Each child loops. `CheckDeadline` stops new rounds past the export deadline. `ExportScope` calls the exporter
   Lambda, which returns `done`, `more`, `wait` or `busy`. `WaitForSource` waits for a source `Retry-After`. The loop runs
   up to `maxRoundsPerScope` rounds (default 8). A call that times out (`Sandbox.Timedout`, `Lambda.Unknown` or
   `States.Timeout`) ends only its scope, as `killed`. The other scopes still run.
5. `CleanupRemovedScopes` calls the cleanup Lambda. It repeats up to `maxCleanupRounds` times while it returns `more`.
6. `Completion` (a native Pass state) gives 1 outcome: `ok`, `incomplete`, `interrupted` or `failed`.
7. `ok` or `incomplete` keeps the lock and sends 1 ingestion request on SQS (`SendIngestionRequest`).
   `interrupted` goes to `ReleaseInterrupted`: it removes the lock and ends with no email. `failed` goes to
   `ReleaseAfterError`, which removes the lock, then `NotifyFailure` sends 1 email, "RAG sync: export failed".

Any child failure fails the Map. A failed Map does not stop the exporter calls it already started. So
`MarkDraining` marks the lock `draining`, which makes every later lock check fail. `DrainBeforeRelease` then waits
960 s (the exporter timeout plus 60 s), removes the lock and sends 1 email. A cleanup error takes the same path.
A failed acquire or a request that cannot be sent removes the lock at once, then sends 1 email.

The ingestion request goes to 1 shared SQS queue (Standard, 14 days). A consumer Lambda starts 1 **IngestSource**
run per request through an event source mapping with batch 1. The run is named `<source>-<export id>`
(`infra/constructs/ingest-source-construct.ts`), so a duplicate request starts nothing new. After 5 failed
receives a request goes to `IngestSourceDlq`. For one source the IngestSource steps are:

1. `AcceptIngestionRequest` (Lambda `ingestion/accept_ingestion_request`) checks the request and takes over the
   lock (`ingest#<run>`).
2. `ListIngestionJobs` looks for an active job and for a job with this run's name. `StartIngestionJob` runs with a
   **deterministic `ClientToken`** (SHA-256 of the run name). So a state retry cannot start a duplicate paid job.
   Bedrock allows 1 active ingestion job across the Knowledge Base. When another job runs, `WaitCapacity` waits 300 s.
   A start with an unknown result is checked up to 10 times. If it stays unresolved, the run sends an email and keeps the lock for the Owner.
3. Poll `GetJob` every 60 s, with no poll limit. `RenewLock` extends the lock before every poll.
   The Task timeout is 30 s. A timeout or server error is retried with jitter (`GET_JOB_RETRY`).
4. If the job is `COMPLETE` with 0 failed documents and the export is complete, `CommitIngestion` (Lambda
   `ingestion/commit_ingestion`) writes the last complete sync and removes the lock in 1 `TransactWriteItems`,
   with the `partial` flag. `PublishHeartbeat` then publishes the heartbeat.
5. If the export is incomplete, `ReleaseIncomplete` releases the lock. It sends no email.
6. If the job fails (`FAILED`, `STOPPED` or failed documents), `ReleaseFailedJob` releases the lock and the run sends
   the email "RAG sync: ingest failed".

The Knowledge Base has 1 ingestion job at a time, so the 2 sources export at the same time but index in turn.
IngestSource runs of the 2 sources do not overlap in Bedrock: the later one waits in `WaitCapacity`.

For Confluence, each space listing also reads the space's labels and the pages labelled
`deprecated`, because a label change does not change a page's version. When a stored document's
newer version is held back, the engine sets `deprecated: true` in its stored metadata file and
deletes its exact rows, so the retrieval filter drops it.

Each `ExportScope` call saves the scope checkpoint every 25 documents and re-reads the lock before each
save, so a timeout loses at most 25 documents. A run that lost its lock writes nothing more.
The worker stops at a checkpoint when less than 120 s of its call is left and returns `more`. The next round
continues from the saved checkpoint and the saved listing. `ExportDurationAlarm` warns at 80 % of the call timeout.

**Exactly one sync trigger - and exactly one writer per source.** A single trigger alone never
provided mutual exclusion. Two runs could both export before either called
`StartIngestionJob`. They would race on S3, exact rows and the scope checkpoints. A later `ConflictException`
cannot undo writes that already landed. So each source has 1 lock (`lock#<source>`).
ExportSource adds its lock before its first write. The lock stays held after a usable export. IngestSource takes it
over in `AcceptIngestionRequest` and removes it at the end of that source. A run that finds the lock held skips the source.
The lock expires after the time `SOURCE_LOCK` gives (`infra/constructs/sync-timing.ts`). It covers 1 machine timeout, the
queue handoff and 1 exporter call. Redrive is denied, because it would reset the timeout. Each exporter has reserved
concurrency from `sourceExport.<source>.concurrency`. Inside the Map, a call for a scope that another live
call holds returns `busy`, and the child waits and tries again. IngestSource owns `StartIngestionJob`: the
exporters start no job. ExportSource writes its lock in
native DynamoDB states. The exporter only reads the lock before it writes.

## 6. Key architectural decisions and rationale

[![A single search and answer compared with an agent loop](../assets/slides/no-agent-loop.png)](../assets/slides/no-agent-loop.png)

[View the steps](../assets/slides/no-agent-loop.gif)

[![The application: consumers, the knowledge-query API and its dependencies](../assets/slides/access-routes.png)](../assets/slides/access-routes.png)

[View the steps](../assets/slides/access-routes.gif)

Corroborated against the ADRs in `docs/adr/`, `docs/decision-log.md` and AGENTS.md, and against the code.

1. **Buy the RAG pipeline, build the policy layer (ADR-0017).** Bedrock owns chunking,
   embedding and vector storage. The query Lambda calls the S3 Vectors index itself for hybrid search and calls
   `Converse` for generation. A reranking
   stage is optional (§4 stage 6). The repository owns acquisition, routing, the exact lookup for `related` links, grounding/refusal/citation policy, cost, audit and the API entry. *Rationale:* OpenSearch
   and similar are excluded on standing cost, and the managed
   runtime removes more code than it adds (AGENTS.md rule 11).
2. **S3 Vectors as the target engine, chosen by the owner rather than a bake-off (ADR-0017).** The
   ADR records the accepted risks. They are: no in-region reranker,
   no managed multi-hop, the **1 KB / 35-key** Bedrock-KB metadata cap, and EU-wide `eu.` profile routing.
   Its first risk, semantic-only retrieval, is closed by hybrid search (ADR-0017 amendment).
   The looser 2 KB-filterable / 50-key figure is the raw S3 Vectors service limit. It does not bind
   here. The gate is a ~30-question side-by-side spot check, not a measured comparison.
3. **Two stacks, one-way dependency (ADR-0016).** Ingestion and retrieval become separately
   deployable. The exported set is deliberately narrow, with 6 values: the exact
   table, the freshness table, the configured sources, the ops topic, and for hybrid search the vector
   index ARN and the KB's embedding model ARN (`infra/retrieval-stack.ts`
   `RetrievalStackProps`). *Rationale:* one stack packs ingestion, retrieval and serving too
   tightly: source writes and question traffic must deploy apart.
4. **Honest interfaces over decorative ones (ADR-0012).** A fake never counts as a second implementation. So
   no interface is swappable for real today: `AnswerGeneration` has 1 production implementation since D-203. There
   is no TypeScript ingestion interface. Python owns ingestion end to end. *Rationale:* an interface with
   one implementation is a shallow module that earns nothing.
5. **Graceful refusal over confident guessing (ADR-0008).** A moderate-high threshold, BLOCK-only
   contextual grounding, and a `200`-with-`refused:true` response shape. The threshold is
   *uncalibrated*, and the ADR says so (ADR-0008).
6. **Org-wide cost cap only, never per-team (ADR-0005/0007).** Three layers: an atomic
   question-count cap per UTC day (context `dailyCap`; values: `DEPLOYER.md`, "The file, filled"), a Spend stop item, and a monthly Budgets alarm → the Budget watcher Lambda that sets
   that item. The daily budget only alerts. *Rationale:* per-team attribution is infeasible on flat managed pricing
   (ADR-0005, AGENTS.md rule 6). **"Org-wide" means this project, not the whole account (ADR-0018).** Both
   `CfnBudget`s are filtered to `user:project$rag-system`
   (`infra/constructs/cost-control-construct.ts`, `COST_TAG_FILTER` in `infra/config.ts`).
   `buildApp()` stamps that tag on every resource in every stack via `Tags.of(app)`
   (`infra/app.ts`). Without the filter the budget is **account-wide**.
   `project-agent` shares this AWS account. So its spend could reach 100 % of *our*
   budget ceiling, start the Budget watcher, set the Spend stop and stop `/query`
   answering. *Trade-off, and it fails silently:* the filter matches spend only after you activate `project` as a
   **cost-allocation tag** in the Billing console (Billing → Cost allocation tags →
   User-defined). Until then it matches nothing, the budget never fires, and the money backstop is
   inert. Activation is not retroactive and can take up to 24 h. Architecture tests keep the filter in place: `tests/architecture/cost-controls.architecture.test.ts`
   for both budgets, and `tests/architecture/wiring.architecture.test.ts` for the 2 stacks. No tag affects the remaining
   cross-project couplings: the Bedrock throughput quotas and the Lambda concurrency pool, both
   per-account (`docs/system/services.md` §"Cross-project coupling").
7. **Public API, no SSO, no IP allowlist (ADR-0019).** Backstage is the
   intended route, not an enforced boundary. The accepted cost is a confidentiality risk plus no
   per-user audit, revocation or throttling. The CloudWatch audit log and the 4000-character body cap exist as
   substitutes. The dev-only test MCP gateway is a second public route to `POST /query`, with the same risk.
8. **Index only employee-readable content (ADR-0010).** Every exporter is **closed by default**.
   With no configured projects or spaces, the Lambda refuses at cold start
   (`ingestion/common/allowlist.py`, called from the two `config.py` files), and the schedule stays off.
   The seed corpus loads only in dev, and only while `gitlabProjects` is empty (`infra/ingestion-stack.ts`).
   Production needs at least 1 configured text source: `assertDeployableProductionConfig`
   (`infra/deployment-config.ts`) refuses a config with none. The stack still creates both token secrets. There is no document-level ACL and no `userContext` logic, by design.
9. **Never invent an AWS fact.** Unproven claims stay marked `[VERIFY]` in the code itself.
   Missing configuration fails fast at cold start. The code never guesses it
   (`infra/retrieval-stack.ts`). This is why `MODEL_ARN` is
   required-but-absent-by-default.
10. **Fail-fast defaults.** Every context parser validates and throws. It never coerces
    (`infra/config.ts`).

## 7. Extension points

**The answer interface (1 production implementation since D-203).**
`AnswerGeneration` has `ConverseGeneration` (hybrid retrieval → optional Rerank → Converse),
wired at `src/compose.ts`, and the fake `FakeAnswerGeneration`. Inside `ConverseGeneration`, the retriever is a function
(`Retriever`), not an interface: `hybridRetriever`. A second engine means one new class
in `src/implementations/bedrock/` and a switch in `compose.ts`. Nothing in `modules/` or `core/` changes.

**Boundary interfaces (one production implementation + one fake each).** Substituting any of these is a
one-file change plus one line in a wiring file: `ExactLookup`, `CostGuard`,
`FreshnessCheck`, `Grounding`, `NonAnswerCheck`, `AuditLog`, `Feedback`,
`ConversationStore` (root `src/compose.ts`); `NotifyCap` and `OpsNotifier` (root
`src/implementations/notify/feedback-notify-entry.ts`).

**The interfaces and their main methods** (all in `src/modules/interfaces/`, all return `Result`):

| Interface | Method | Production implementation |
|---|---|---|
| `AnswerGeneration` | `generate(question, history)` → `Draft` (text, Evidence, retrieved sources) | `ConverseGeneration` |
| `ExactLookup` | `lookup(identifiers)` → exact matches | `DynamoExactLookup` |
| `CostGuard` | `authorizeAnswer()` → `Authorization`: checks the Spend stop and counts 1 question against the org-wide daily cap. It is not reserve-and-reconcile: every fresh attempt, a retry by the user too, uses 1 allowance | `DynamoCostGuard` |
| `FreshnessCheck` | `authorizeAnswering()` → the Content pause and the index age | `DynamoFreshnessCheck` |
| `Grounding` | `check(question, answerText, evidenceText)` | `GuardrailsGrounding` |
| `NonAnswerCheck` | the yes/no check on a grounded answer | `BedrockNonAnswerCheck` |
| `AuditLog` | `recordQuery(event)`: source IP, time, Question text, outcome, status, error kind | `CloudWatchAuditLog` |
| `Feedback` | stores 1 verdict per answer | `DynamoFeedback` |
| `ConversationStore` | `recent(sessionId)`, `save(sessionId, turns)`; a fault lets the answer continue without it | `DynamoConversationStore` |
| `NotifyCap`, `OpsNotifier` | the feedback email's daily counter and its publish | `DynamoNotifyCap`, `SnsOpsNotifier` |

Ingestion is not a TypeScript interface. Python owns it end to end; its extension point is the `SourceAdapter`,
`ObjectStore` and `ExactIndex` Protocols in `ingestion/common/engine.py`.

**Feature flags, all env-driven.** `src/compose.ts` reads them through `readQuerySettings`. The file
`contracts/query-settings.ts` lists every variable with its context key, parser and default ([D-104](../decision-log.md#d-104)). The construct
writes with `toQueryLambdaEnv`, and `readQuerySettings` reads back with the same parsers. 27 variables: 12 have their own context key, 4 follow from other context, and 11 are fixed by the stack. Two kinds:

| Kind | Settings | How it is changed |
|---|---|---|
| `cdk deploy --context` toggles | `DAILY_CAP` (`dailyCap`), `INDEX_WARN_AFTER_HOURS` (`indexWarnAfterHours`), `TRUSTED_ORIGINS` (`allowedOrigins`), `FRESHNESS_REQUIRED_SOURCES` (`gitlabProjects`/`confluenceSpaces`), `NUMBER_OF_RESULTS`, `SUPPRESS_DEPRECATED`, `MODEL_ARN`, `NON_ANSWER_CHECK_MODEL_ARN` (`nonAnswerCheckModelArn`), `NON_ANSWER_CHECK` (context `nonAnswerCheck`), `GENERATION_TEMPERATURE` (`generationTemperature`), `GENERATION_MAX_TOKENS` (`generationMaxTokens`) (`infra/retrieval-stack.ts`); `RERANKER_MODEL_ARN` (context `rerankerModelArn`); `GUARDRAIL_VERSION` (contexts `groundingThreshold`, `guardrailTier`) and `IO_GUARDRAIL_VERSION` (context `guardrailTier`); `API_PROTECTION` and its secret ARN, from context `apiProtection` (`infra/retrieval-stack.ts`, `infra/api-protection.ts`). Context `embeddingModelArn` sets the KB embedding model, not a Lambda variable, and cannot change in place | A deploy with a context value - no code change |
| Fixed by the stack | `EXACT_TABLE_NAME`, `COST_TABLE_NAME`, `FRESHNESS_TABLE_NAME`, `FEEDBACK_TABLE_NAME`, `CONVERSATION_TABLE_NAME`, `GUARDRAIL_ID`, `IO_GUARDRAIL_ID`, `AUDIT_LOG_GROUP`, `AUDIT_LOG_STREAM`, `VECTOR_INDEX_ARN`, `EMBEDDING_MODEL_ARN` (no context key): derived from the resources the stack makes, not tuned (`infra/constructs/query-api-construct.ts`) | A code change in `infra/` |

No variable is read that infrastructure cannot set: `tests/architecture/env-contract.architecture.test.ts` pins it.

**CDK extension points.** `IngestSource` takes `sources` (1 entry per source, with its data source id). `ExportSource` takes `sources` with `{source, exportFn, cleanupFn, scopes, settings}`, 1 entry per source.
A source's fixed facts are 1 entry in `SOURCE_EXPORTS` (`infra/constructs/source-export-construct.ts`).
`INDEXED_PREFIXES` (`infra/config.ts`) drives data-source creation, KB role grants and the seed path
together. A third source needs more than 1 array entry. The full checklist (files to change and tests to
extend) lives in 1 place: the **Ingestion** bullet of "Where to look" in
[`AGENTS.md`](../agent-rules.md#where-to-look).

`StaticSiteConstruct` serves the docs site (`RagDocsStack`); there is no chat UI stack.

**Python extension points.** The engine (`ingestion/common/engine.py`) depends only on `Protocol`s, so it
runs unchanged against fakes or boto3. A new source is one implementation (`SourceAdapter`: list changes,
fetch one document, encode its state) plus a wiring file that calls
`common.handler.run_export`. No source package imports another (`ingestion/tests/test_engine.py`).

**Router extension points.** `IDENTIFIER_PATTERNS` (`src/modules/router/classifier.ts`) is the
extension point for new deterministic identifier kinds. Every question takes the same steps (D-212).

**Deliberately fixed.** Chunking (cannot change in place at data-source creation),
`nonFilterableMetadataKeys` (changing it replaces the index), and the region
(`eu-west-1`, asserted per stack). Treat these as replacement operations, not configuration.

## 8. Known gaps

1. **Owner inputs are open.** The Evaluation runs through `/query`, but the real-corpus Evaluation
   set and the pass marks are owner inputs. The Deployer drafts the set after the first sync
   (`DEPLOYER.md` section 5, check 8; D-226, ADR-0002). Destination acceptance is also open.
2. **Unverifiable from this repository [unverified].** These items need live AWS state:
    - whether the deployed stacks match this code;
    - the live endpoint IDs in `README.md` and the account number;
3. **Checked live, not from this repository.** The `project` cost-allocation tag is Active in the dev account's
   Billing console. `aws ce list-cost-allocation-tags` showed it, with `LastUpdatedDate` 2026-11-25T11:48:46Z
   (read 2026-11-25). Without it, the tag-scoped Budgets (ADR-0018) protect nothing.
