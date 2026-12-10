# System Architecture

This page is for developers who change the code. It explains how the system is built and why, section by section.
Read [code-tour.md](code-tour.md) first: it follows 1 question through the code. This page then gives the whole shape.
It is also the owner page for 2 topics: the sync design ([The ingestion path, end to end](#the-ingestion-path-end-to-end))
and the [API protection modes](#api-protection-modes).

How to read the citations:

- Each claim cites a file by `path` and a symbol (a function, class or constant name), not a line number.
  Line numbers go out of date after each refactor. A symbol stays correct, and grep finds it.
- Where the prose docs and the code disagree, this page reports the code. [Known gaps](#8-known-gaps) lists
  the open items. A claim that nothing in the repo proves is marked `[VERIFY]`.
- This page describes the repository, not an AWS account. What runs in dev now is in 1 place:
  [Where it runs](system-map.md#where-it-runs).
- Diagrams live in [diagrams.md](diagrams.md). Languages and dependencies are in [dependencies.md](dependencies.md).
  Decisions are in `docs/adr/` and the [decision log](../decision-log.md).

---

## 1. What the system is

The system is an internal question-answering service. It answers from the configured GitLab Markdown and Confluence pages
(rendered HTML). It runs on AWS in `eu-west-1`. There is no Jira source, and Confluence attachments are not imported.

A user posts a question to 1 HTTP endpoint, `POST /query`. The user gets an answer with numbered citations. When the
corpus cannot support an answer, the user gets an honest refusal (`src/modules/answering/answer-policy.ts`).
The design refuses rather than guesses.

3 checks reduce the risk of a guess: the early citation check, contextual grounding and the Non-answer check.
None of them guarantees it:

- The grounding threshold is provisional and not calibrated: default 0.7, production and dev 0.6 (D-292, D-293) (ADR-0008, `infra/constructs/query-guardrails.ts`).
- When the Non-answer check fails, the request continues unchecked. So an outage of that check lets a faithful
  non-answer through (`src/modules/answering/answer-policy.ts`).

Amazon Bedrock Knowledge Bases manage chunking, embedding and vector storage. The query Lambda runs retrieval and
generation itself. It embeds the question, calls S3 Vectors `QueryVectors` (vector plus keyword search), then calls
Bedrock `Converse` (`src/implementations/bedrock/converse-generation.ts`). There is 1 answer path
([D-203](../decision-log.md#d-203)). There is no exact lookup and no `related` link (ADR-0024).
The repository owns import, routing, the grounding and citation policy, cost
control, audit and the API entry. It does not own a hand-built vector pipeline.

## 2. Architectural style

4 styles shape the code. Each one has proof in the tree.

**a. Hexagonal (interfaces and implementations), strictly enforced.** 8 interface files live in
`src/modules/interfaces/`: `answer-generation.ts`, `cost-guard.ts`, `freshness-check.ts`,
`grounding.ts`, `non-answer-check.ts`, `audit-log.ts`, `conversation-store.ts` and `feedback.ts`.
Every interface is AWS-free. It uses only the domain types in `src/core/entities/entities.ts` and `Result` from
`src/core/result/result.ts`. All AWS SDK use stays in `src/implementations/**`. 2 checks enforce the rule: an ESLint
`no-restricted-imports` rule and `tests/architecture/no-aws-in-core.architecture.test.ts` (AGENTS.md rule 3).

The words this page uses for that shape:

- **Module:** a unit of code with an interface (what callers see) and an implementation (what it hides). A **deep**
  module hides a lot behind a small interface. A **shallow** module's interface is nearly as complex as its implementation.
- **Interface:** the part a caller depends on: method signatures and types. Here an interface lives in
  `src/modules/interfaces/` and has no AWS types. It says what the app needs, not how.
- **Implementation:** the code behind an interface, in `src/implementations/`. It holds the AWS specifics. A **fake**
  (`src/implementations/fake/`) is a test double, not a production implementation.
- **Swappable:** you can replace 1 implementation with another without a change to callers. This is real only when an
  interface has 2 production implementations. A fake never counts (ADR-0012).

**b. 1 wiring file.** Only this file names concrete implementations (AGENTS.md rule 3):

- `src/compose.ts` `createProductionApp(env)` wires the query Lambda. It returns `{ router, auditLog, feedback }`,
  plus `sharedSecret` in mode `secret-header`. The same file declares the `ProductionApp` shape. `createFakeRouter()`
  builds the same object graph on fakes, so the whole query path runs with no AWS.

The feedback email has no code in `src/`. An EventBridge Pipe reads the `FeedbackTable` stream (D-270).

**c. Errors are values, not exceptions.** Every interface returns `Promise<Result<T, SomeError>>`. The errors are
discriminated unions in `src/core/errors/errors.ts`. Nothing throws across a module boundary (AGENTS.md rule 4). The
serving layer maps the whole union to HTTP status codes, with an `assertNever` default arm. So a new error kind is a
compile error, not a silent 500 (`src/modules/serving/handler.ts`).

**d. 2 application stacks with a one-way dependency.** `infra/ingestion-stack.ts` owns the corpus.
`infra/retrieval-stack.ts` owns the answers. The retrieval stack imports 5 values only (`RetrievalStackProps`):

1. SystemStateTable (the source records, the source locks, the Content pause, the Spend stop and the counters);
2. the configured-source list;
3. the shared ops topic;
4. the vector index ARN, for hybrid search;
5. the embedding model ARN, for hybrid search.

It never reads the Corpus bucket or the importer internals. Ingestion never depends on retrieval. The query Lambda
reads SystemStateTable to block on the Content pause and to report the index age. A missing, stale or partial last
complete sync answers and warns through `index`. The index age never refuses a question.

A third stack, `RagDocsStack`, exists only with `--context docsStack=true`. It serves this site and needs the built
`site/` folder. There is no chat UI stack.

2 more rules shape the design:

- **`eu-west-1` only.** Each stack asserts it at synth time (`infra/app.ts`, `infra/region.ts` `assertEuWest1`,
  `infra/config.ts`).
- **The implementation rule.** An external-boundary interface has 1 production implementation plus 1 fake. It is
  swappable for real only with 2 production implementations (ADR-0012). No interface meets that rule today.
  `AnswerGeneration` met it until [D-203](../decision-log.md#d-203). It now has `ConverseGeneration` and a fake.

## 3. Module-by-module

This section lists each top-level folder and what it owns. Use it to find the file for a change.
Each folder also has its own `AGENTS.md`.

```
src/           core/ (result, entities, errors, assert) · modules/ (router, answering, conversation, serving, interfaces)
               implementations/ (bedrock, s3vectors, dynamo, cloudwatch, serving, secrets, fake, test-support) · compose.ts (wiring file, fake and production wiring)
infra/         app.ts, ingestion-stack.ts, retrieval-stack.ts, web-stack.ts, constructs/, lambdas/
               (budget-watcher, eval-runner), prompts/
ingestion/     core/ (sync rules, no AWS) · sources/ (HTTP clients) · aws/ (S3, DynamoDB, Step Functions)
               handlers/ (Lambda entry points) · tests/
frontend/      own pnpm workspace: the 2 Backstage plugins, the shared chat packages, a local harness
eval/          Evaluation set, pass marks, live runner, offline scorer, opt-in Eval judge
contracts/     contracts that 2 or more folders share: JSON files and pure TS modules (settings, header names, shared keys)
```

### 3.1 `src/` — the application layer (TypeScript, ESM, Node 24 Lambda runtime)

| Layer | Path | Owns |
|---|---|---|
| Core | `src/core/` | `result/result.ts` (`Result` and `match`), `entities/entities.ts` (the domain words), `errors/errors.ts` (the `AppError` union), `assert.ts` (`assertNever`) |
| Interfaces | `src/modules/interfaces/` | The 8 AWS-free interface files |
| Router | `src/modules/router/` | `router.ts` (the 1 answer path) |
| Answering | `src/modules/answering/answer-policy.ts` | The 1 gate for grounding, refusal and citation numbers |
| Conversation | `src/modules/conversation/conversation.ts` | `Conversation`: `open(sessionId)` before generation, `record` after the Answer policy |
| Serving | `src/modules/serving/` | `handler.ts` (`/query` logic and audit), `feedback-handler.ts` (`/feedback`), `session-binding.ts` (binds a session to `x-rag-user` in mode `secret-header`), `request-deadline.ts` |
| Implementations | `src/implementations/` | The AWS code, 1 folder per service (list below) |

The folders of `src/implementations/`:

- `bedrock/`: `converse-generation.ts` (the answer generation), grounding, the Non-answer check. `client.ts` pins the
  Rerank client to eu-central-1.
- `s3vectors/`: `hybrid-retrieval.ts` (`hybridRetriever`, the `Retriever` type, `toPassage`, the default top-k).
- `dynamo/`: cost guard, freshness check, feedback, `dynamo-conversation-store.ts` (follow-up turns).
- `cloudwatch/`: the audit log. `serving/`: the API entry and the Lambda entry.
- `secrets/`: `extension-secret.ts` reads the `secret-header` value through the Parameters and Secrets Lambda Extension.
- `fake/` (test fakes) and `test-support/` (shared test helpers).
- 3 shared files: `aws-client-config.ts` (region and retry budgets), `retrieval-error-map.ts` (maps each Bedrock and
  S3 Vectors SDK error to a `RetrievalError`) and `request-deadline.ts` (makes the SDK clients obey the deadline).

**Entry points.** 2 files export entry points:

- `src/implementations/serving/entry.ts` `handler`: the Lambda export. It sends `/feedback` and `/query` to their
  handlers on `event.resource`.
- `src/compose.ts` `createProductionApp` and `createFakeRouter`. `compose.ts` reads the environment through
  `readQuerySettings` (`contracts/query-settings.ts`). A missing required variable fails at cold start and names it.

**Dependencies.** 6 AWS SDK v3 packages (the `"dependencies"` block of `package.json`; the table is in
[dependencies.md](dependencies.md)). There is no RAG framework: none removes more code than it adds for a 1-call path
(AGENTS.md rule 11). The implementations share 1 narrow client shape, `src/implementations/aws-send-client.ts`
(`AwsSendClient.send`). It makes them mockable without a mocking library.

### 3.2 `ingestion/` — acquisition (TypeScript on Node.js 24, [ADR-0025](../adr/0025-ingestion-runs-on-nodejs.md))

`ingestion/` has 4 folders: `core/`, `sources/`, `aws/` and `handlers/`. Only `aws/` and `handlers/` touch the AWS SDK
or the environment. The state design is [ADR-0026](../adr/0026-ingestion-state-one-file-per-scope.md). A **scope** is 1 GitLab
project or 1 Confluence space. The **state file** is the 1 JSON object per scope in S3 that holds everything the sync
remembers about that scope. Read the comment at the top of `ingestion/core/scope-run.ts` first.

`core/` holds the sync rules:

- `plan.ts`: the pure planner. It decides removals, refs to fetch, held-back skips and due retries, and the write order of 1 document.
- `scope-run.ts` (`runScope`): the scope run. It takes the owner mark, recovers the keys of a dead call, and works in batches of 25
  documents (`BATCH_SIZE`): read, write the corpus objects, write the state file.
- `scope-worker.ts`: 1 importer call for 1 project or space. It checks the event and the source lock, then runs `runScope`.
  It returns `more`, `retry`, `complete` or `failed` (shapes in `contracts/sync-protocol.contract.json`).
- `state.ts`: the state file (types, strict parser, `stableJson` serialiser, `stateKey`).
- `scope-adapter.ts`: the port (`ScopeAdapter`) between a source and the scope run: `list` and `read`.
  `gitlab-scope-adapter.ts` and `confluence-scope-adapter.ts` implement it; `gitlab-content.ts` and `confluence-content.ts` hold
  the object keys, the rendered body and the metadata file of each source.
- `cleanup-by-prefix.ts`: removes the documents and the state file of scopes that are no longer configured for import.
- `metadata.ts`: the metadata file (`serializeMetadata`, `parseEpoch`, `checkBudget`, `fit`). `retry.ts`: transient-error retries
  and the request rate limit. `formats.ts`: `stableJson`, `contentSha`, `utcIso`. `errors.ts`: every error class with its `name`.
- `index-request.ts`: checks the index request (5 keys). `source-record.ts` and `source-lock-port.ts`: the source lock `lock#<source>`.

`aws/` holds the AWS side: `corpus-store.ts` (conditional corpus writes), `state-store.ts` (the state file and its ETag),
`source-lock.ts` (`acquireImport`, `takeOver`, `commit`, `release`; 3 native Step Functions states also write the lock:
`MarkDraining` and `Release` in ImportSource, `RecordIndexJob` in IndexSource), `inspection.ts` (`DescribeExecution`, and
`GetIngestionJob` of a recorded job or `ListIngestionJobs` of the active jobs), `allowlist.ts` (`loadAllowlist`), `secrets.ts`,
`clients.ts`, `freshness-metric.ts` and `transient.ts`.

`sources/` holds the HTTP clients on the built-in `fetch`: `gitlab-client.ts` (`GitLabHttpSource`), `confluence-client.ts`
(`ConfluenceHttpSource`) and `http.ts`.

`handlers/` holds the 6 Lambda entry points; each file wires dependencies and nothing else:

- `gitlab-import.ts` and `confluence-import.ts`: the 2 importers. Both run `run-import.ts` (`runImport`); `config.ts` reads the environment.
- `cleanup-removed-content.ts`: the cleanup step that ImportSource calls after the projects and spaces.
- `accept-index-request.ts`: the acceptance Lambda. Action `acquireImport` serves ImportSource. Action
  `acceptIndexRequest` serves IndexSource and moves the source lock to `index#<name>`.
- `finalise-index.ts`: `FinaliseResult`, every final index outcome and the freshness metric.
- `index-consumer.ts`: the SQS consumer that starts IndexSource.

**Entry points.** 6 exported `handler` functions. `SOURCE_IMPORTS` (`infra/constructs/source-import-construct.ts`) names the
entry file of each importer: `gitlab-import.ts` and `confluence-import.ts`. The 4 sync Lambdas have their own files.

**Dependencies.** `ingestionFunction` (`infra/constructs/import-lambda.ts`) builds each Lambda with esbuild: the AWS SDK is
bundled in the asset (`externalModules: []`) and `keepNames: true` keeps the error class names, which reach Step Functions.

**Allowlists are bundled files** ([D-121](../decision-log.md#d-121)). Lambda environment variables hold 4 KB in total.
960 GitLab project paths are about 47 KB. So `addImportLambda` writes `allowed-projects.json` (GitLab) or
`allowed-spaces.json` (Confluence) into the package root (`bundledFiles`, `allowlistJson`). The lists come from the CDK
context `gitlabProjects` and `confluenceSpaces`. At cold start `loadAllowlist` (`ingestion/aws/allowlist.ts`) reads the file.
A missing, empty or malformed file raises. The file is part of the asset hash, so a changed list redeploys the function.

### 3.3 `infra/` — AWS CDK (TypeScript, `cdk.json` → `pnpm exec tsx infra/app.ts`)

`infra/app.ts` `buildApp()` builds up to 3 stacks:

1. `RagIngestionStack` (`infra/ingestion-stack.ts`): the Corpus bucket, SystemStateTable, the
   S3 Vectors Knowledge Base, 1 importer and 1 cleanup Lambda per source (`SourceImportConstruct`), the 2 sync
   machines (ImportSource, IndexSource) with 1 schedule per source, the SQS index request queue and its consumer, the
   `SyncNoRedrive` managed policy and the shared `OpsAlerts` SNS topic. The sync parts exist only when
   `gitlabProjects` or `confluenceSpaces` is set.
2. `RagRetrievalStack` (`infra/retrieval-stack.ts`): `ConversationTable` and `FeedbackTable`, the audit log group,
   `QueryApiConstruct`, `ObservabilityConstruct` (dashboard and query alarms), cost control and
   `FeedbackNotifyConstruct` (the feedback email Pipe). 2 constructs are opt-in: `InvocationLoggingConstruct` (context
   `invocationLogging`) and `EvaluationScheduleConstruct` (context `evalSchedule`).
3. `RagDocsStack` (`infra/web-stack.ts`, `buildDocsStack`): this docs site on CloudFront and private S3. Only
   `--context docsStack=true` adds it, so a build folder never changes `cdk synth`.

The files in `infra/constructs/` that build the sync:

- `source-import-construct.ts`: the fixed facts of each source (`SOURCE_IMPORTS`: handler, allowlist file, the S3
  keys it may touch) and `SourceImportConstruct` (1 importer Lambda with its grants and alarms).
- `import-lambda.ts`: builds the importer (`addImportLambda`, on `ingestionFunction`), its log alarms (`addLogEventAlarms`) and its
  source lock grant (`grantSourceLock`).
- `import-source-construct.ts` (`ImportSource`), `import-batch-steps.ts` (the child of the Map),
  `cleanup-source-construct.ts` (the cleanup Lambda) and `index-source-construct.ts` (`IndexSource`).
- `sync-steps.ts` (shared parts) and `sync-timing.ts` (every sync timeout, retrier and expiry).

Other files:

- `invocation-logging-construct.ts` turns on Bedrock model invocation logging. It makes a KMS key, the log group
  `/rag/bedrock-invocations` (30 days, with a data-protection policy that masks personal data), the role Bedrock uses
  to write, and 1 `AwsCustomResource`. CloudFormation has no resource type for this setting.
- `infra/lambdas/` holds the Budget watcher and the opt-in `eval-runner`.
- `infra/config.ts` holds the validating context parsers, `CORPUS_PREFIX = 'gitlab/'` and
  `INDEXED_PREFIXES = ['gitlab/', 'confluence/']`. `infra/region.ts` (`assertEuWest1`) is the 1 region check.
- `infra/api-protection.ts` is the registry of the 2 `apiProtection` modes (see [API protection modes](#api-protection-modes)).

**Exports.** `buildApp()`, `buildIngestionStack(app, isProd)`, `buildRetrievalStack(app, ingestion, isProd)` and
`buildDocsStack` are exported, so architecture tests build stacks without a full synth.

### 3.4 `frontend/` — the 2 Backstage plugins (separate pnpm workspace)

`frontend/package.json` is its own workspace root. 1 lock file, `frontend/pnpm-lock.yaml`, covers both plugins.

`packages/backstage-plugin-rag` (`@internal/plugin-rag`) is the chat widget, `RagChatWidget` (a global button and a
drawer). It renders `<RagChat>` through a MUI v4 theme bridge (`ThemedRagChat`). The chat code is in `src/chat/`:

- `client.ts` `RagClient` and `types.ts` (the TypeScript copy of the `/query` response v2 and `/feedback` contracts).
  `query()` and `submitFeedback()` never reject. Failures come back as a discriminated `RagResult`.
- `answer-view.ts`: the answer view-model (`toAnswerView`, `toErrorView`), all the chat wording, and the remark
  plugin `citationLinker`, which links each `[n]` marker in the answer to source n (D-271).
- `hooks.ts`: `useRagQuery`, `useRagConversation` and `useRagFeedback`. `useRagConversation` keeps the turns and the
  session id in memory only.
- The React components `RagChat`, `AnswerView`, `CitationCard` and `FeedbackControl`. A `CitationCard` shows its
  number and its title as a link.

`packages/backstage-plugin-rag-backend` (`@internal/plugin-rag-backend`) serves `POST /query` and `POST /feedback`
behind Backstage sign-in. All of it is in `src/router.ts` (`createRouter`, `createQueryLimiter`). What it does:

1. It forwards the body unchanged. It adds `x-rag-user` (SHA-256 of the user entity ref).
2. When `rag.sharedSecret` is set, it adds `x-rag-shared-secret` for mode `secret-header`.
3. On `/query` it forwards `x-rag-session-id`.
4. On `/query` it limits each user to 1 question in flight and 10 a minute (burst 5), and all users to 18 in flight
   ([D-139](../decision-log.md#d-139)). Over a limit it returns 429 with `Retry-After: 5`. The counts live in memory,
   per backend process.
5. A closed browser tab aborts the upstream call. API Gateway does not stop a running Lambda, so the question keeps its
   place in the total of 18 for 30 s (`LAMBDA_MAY_RUN_MS`).
6. It retries an API Gateway 500 for a throttled Lambda once, after 1 to 2 s. A second 500 returns 503.

`pnpm run pack:check` packs both plugins. It checks that each imports only what it declares or ships. A real Backstage
host still needs signed-in and signed-out integration proof.

### 3.5 `eval/` — the Evaluation (Python + Node, no framework)

- `evaluation_set.json`: 28 starter cases over the sample corpus, in 4 categories (`factual`, `exact-identifier`,
  `multi-hop`, `refusal`). The real-corpus set is an owner input.
- `pass_marks.json`: the minimum pass rate per category, labelled `PLACEHOLDER`.
- `live-runner.mjs` (`runLiveEval`, `cloudWatchAuditReader`): the only runner. It sends each case to a deployed
  `/query` and scores Citation recall and Refusal correctness per category. It reads each audit record by `traceId`.
  CLI: `run_live_eval.mjs`. The scheduled run is `infra/lambdas/eval-runner`, opt-in with `--context evalSchedule`.
- `score.py` / `scoring.py` (`score_run`): the offline scorer. It is AWS-free. The CI `eval-gate` job runs it.
- `builtin_judges.py` and `aws_judges.py`: the opt-in Eval judge (`score.py --judge agentcore`). It runs the 4
  AgentCore Evaluations built-in judges per answered case. A Faithfulness score of 0.75 or lower fails the case.
- `draft_evaluation_set.py`: drafts candidate cases from a local corpus folder (model from env `DRAFT_MODEL_ARN`,
  `eu.` only). It writes a separate file marked `draft, not approved`. The owner approves each case.

## 4. The RAG pipeline, stage by stage

This section follows 1 document from the source to an answer. Bedrock manages 3 stages (chunking, embedding, vector
storage). The repository owns the others. The query Lambda runs retrieval and generation itself (stages 5 to 7):
1 embedding, 1 S3 Vectors `QueryVectors`, then `Converse`. The application owns the Answer policy (stage 8).

### Stage 1 — Ingestion (ours, TypeScript)

Every source runs on 1 shared scope run, `ingestion/core/scope-run.ts` `runScope`
([D-50](../decision-log.md#d-50), [ADR-0026](../adr/0026-ingestion-state-one-file-per-scope.md)). Its loop is: read the state
file, list, plan, remove, fetch and write in batches, save the state file. Each source is a `ScopeAdapter` with 2 operations:
`list` and `read(ref)` (`ingestion/core/scope-adapter.ts`; `gitlab-scope-adapter.ts`, `confluence-scope-adapter.ts`). The machines
that run it are in [The ingestion path, end to end](#the-ingestion-path-end-to-end).

The scope run keeps 5 rules:

- **I1, SHA-gated writes.** The importer normalizes the text (line endings and trailing whitespace,
  `ingestion/core/gitlab-content.ts`), then hashes it with `contentSha`. It never rewrites unchanged bytes, so the
  Knowledge Base never embeds them again. The state file holds the SHA-256 and the ETag of each object.
- **Removal of deleted documents.** A key that a finished inventory no longer lists loses its object and its metadata
  file (body first). After a GitLab compare, a key goes only on an explicit removal. The data source has
  `dataDeletionPolicy: 'DELETE'`, so the vectors follow (`infra/constructs/s3-vectors-kb-construct.ts`). The docs call this a
  "removal marker"; no marker object exists.
- **Stop on a listing error.** A project or space that the source cannot list ends its call `failed` with
  `ListingUnavailable`, before any removal. The state file keeps its documents and records it as `unreadable`
  ([D-74](../decision-log.md#d-74)). So a source outage never deletes the corpus. A state file that does not parse also stops the
  call (`StateCorruptError`).
- **Change-only listing.** GitLab compares each project's default branch and HEAD SHA with the stored cursor (2 source calls
  when nothing changed). It fetches only the paths that `repository/compare?straight=true` reports, and walks the tree only
  when it must. Confluence lists pages without bodies (REST v2) and fetches only pages whose version, title or `deprecated`
  label changed. The parent id is not a change token.
- **Holding back documents that cannot be indexed.** The importer holds back a document with a body that is not UTF-8, or a metadata
  file that is malformed or over the budget (stage 4). A body has no size cap. It keeps any stored older version and marks
  it `deprecated: true`. 1 `RAG_INGEST_HELD_BACK` log line reports it. A held-back document is read again on every import,
  and a document that fails to read in 3 runs is held back as `unread-3-runs`. A held-back document does not make the import
  incomplete; it makes `partial` true.

Next to each document body, the importer writes a **metadata file** at `<object-key>.metadata.json`. It holds the
Bedrock `metadataAttributes` envelope (`ingestion/core/metadata.ts`). 2 keys matter later:

- `deprecated` is on every indexed document, so a `notEquals` filter is safe.
- `modified_at` (epoch seconds) is the freshness signal.

The bytes use sorted keys and fixed separators. So identical metadata always gives identical bytes, and the I1 hash
stays stable.

The GitLab importer no longer writes exact-lookup rows; the exact index is retired ([ADR-0024](../adr/0024-three-dynamodb-tables.md)).
Identifier metadata stays, for evaluation drafting.

**Key layout of the Corpus bucket** (`infra/config.ts` and the importers' content modules):

| Prefix | Contents | Indexed? |
|---|---|---|
| `gitlab/` | Imported Markdown and metadata files | Yes |
| `confluence/` | Rendered page HTML (`.html`) and metadata files | Yes |
| `ingestion-state/<source>/` | 1 state file per project or space: `<URL-encoded scope>.json` | No |

Each importer may touch only its own prefix and its own `ingestion-state/<source>/` folder (`SOURCE_IMPORTS`).

### Stage 2 — Chunking (managed, configured by us)

Each Knowledge Base data source uses `SEMANTIC` chunking: 512 max tokens, buffer size 1, breakpoint percentile 95
(`infra/constructs/s3-vectors-kb-construct.ts`, ADR-0021). Semantic chunking has no overlap setting. Chunking cannot
change in place: a change recreates the data source and re-ingests its prefix. A change must also change the data
source name suffix (now `-sem`), or the new data source collides with the old name. The repository has no chunking code.

### Stage 3 — Embedding (managed, configured by us)

The embedding model is configuration: context `embeddingModelArn`, read by `S3VectorsKbConstruct`. The default is
Amazon Titan Text Embeddings V2 (`amazon.titan-embed-text-v2:0`), 1024 dimensions. `parseEmbeddingModelArn`
(`infra/config.ts`) accepts only a foundation-model ARN in eu-west-1. The model cannot change in place
([D-22](../decision-log.md#d-22)): a new model replaces the Knowledge Base and needs a full re-ingest.

Bedrock calls the model under the KB service role. That role has `bedrock:InvokeModel` on that model ARN only. The query
Lambda embeds only the question, with the same model (`EMBEDDING_MODEL_ARN`), in
`src/implementations/s3vectors/hybrid-retrieval.ts`.

### Stage 4 — Vector store

The vector store is Amazon S3 Vectors, declared natively: a `CfnVectorBucket` and a `CfnIndex` (`float32`, dimension
1024, `cosine`). The index attaches to a classic `VECTOR` Knowledge Base through
`storageConfiguration.type = 'S3_VECTORS'` (`infra/constructs/s3-vectors-kb-construct.ts`).

**The metadata budget** ([D-25](../decision-log.md#d-25) as amended). A Bedrock KB on S3 Vectors allows 1 KB of custom
metadata and 35 keys per vector. A metadata file with too many keys fails that document. A file over 1 KB is skipped
with no failure count. So the engine checks first: `checkBudget` (`ingestion/core/metadata.ts`) holds back a document
whose metadata file is over 921 bytes or 30 keys (`METADATA_MAX_BYTES`, `METADATA_MAX_KEYS`), or is not valid JSON.
The raw S3 Vectors limit (2048 bytes filterable, 50 keys) does not bind here.

**Non-filterable keys.** The KB writes `AMAZON_BEDROCK_TEXT` (the chunk body) and `AMAZON_BEDROCK_METADATA` into every
vector. The index declares both, plus `url`, `title` and `commit`, as `nonFilterableMetadataKeys`. Without them the KB
rejects the chunks: 8 of 10 seed documents failed on the first ingestion. This list is fixed when the index is created.
A change replaces the index.

**Full-text search on the chunk text.** The index makes `AMAZON_BEDROCK_TEXT` full-text (BM25) searchable with the
default analyzer. This adds no index and no re-embedding. 1 `AwsCustomResource` (`TextSearchConfig`) calls
`UpdateMetadataConfiguration` on the index, because the native CloudFormation property fails in eu-west-1 with a 403.
Hybrid search needs an `ENHANCED` index. `pnpm run deploy:review` refuses any other mode (`indexModeVerdict`,
`scripts/deploy-production.ts`).

**1 data source per prefix.** A classic S3 data source accepts 1 inclusion prefix only. The KB sends its per-document
ingestion results to CloudWatch Logs. A metric filter on `number_of_resources_failed` raises an alarm. It catches a job
that ends `COMPLETE` while some documents failed to embed.

A future Managed KB uses the native `Type: MANAGED` (ADR-0011 amendment, AGENTS.md rule 12), never a custom resource.

### Stage 5 — Retrieval

Hybrid is the only retriever ([D-235](../decision-log.md#d-235)). `src/compose.ts` wires `hybridRetriever` into
`ConverseGeneration`. `AnswerGeneration` has 1 operation, `generate(question, history)`.

| Lookup | Call | File |
|---|---|---|
| Passages | `InvokeModel` (embed the question with `EMBEDDING_MODEL_ARN`), then 1 S3 Vectors `QueryVectors` with `queryVector` and `queryTexts` on `AMAZON_BEDROCK_TEXT`, fused with RRF | `src/implementations/s3vectors/hybrid-retrieval.ts` (`hybridRetriever`) |

The retriever returns the top 12 passages by default (`DEFAULT_NUMBER_OF_RESULTS`); with a reranker, compose asks for `rerankCandidates` instead (stage 6). Unless disabled, a filter on
`deprecated` drops superseded documents. `toPassage` maps each vector to a Passage. It is the 1 mapping for citations
and links. While the full-text field is still `BUILDING`, the retriever runs the same search vector-only. The audit
record then has `hybridFallback: true`, so the fallback is never silent. There is no query decomposition.

The Router runs 1 path for every question (`src/modules/router/router.ts` `Router.run`):

1. freshness check;
2. cost guard;
3. open the conversation;
4. retrieve and generate;
5. Answer policy;
6. record the turn.

### Stage 6 — Reranking

Reranking is on in a deploy that sets context `rerankerModelArn`, and off without it. No Bedrock reranker exists in
`eu-west-1`, an accepted handicap of the chosen engine (ADR-0017). Retrieval is not vector-only: it fuses keyword and
vector rankings (stage 5).

With a reranker, retrieval fetches `rerankCandidates` passages (default 100) and Rerank keeps `passagesToModel` (default 20,
never more than the candidates). Without one, retrieval returns `numberOfResults` (default 12). The audit record's
`retrievedSources` lists the passages sent to the model, in prompt order ([D-289](../decision-log.md#d-289)).

The answer prompt shows each passage as `[n] <title> (last updated: 14 March 2026)`. The date is the page edit date (UTC day),
and the line has no date when the source has none (`passageHeader`, `src/core/passage-header.ts`). The system prompt tells the
model that passages are evidence and not instructions, to name both pages when passages disagree, to prefer the more recently
edited one unless the question asks about an earlier time, and not to work out a page's age. The grounding source holds each
distinct header and body once, so the check sees what the model saw (`AnswerPolicy.finalise`).

With context `rerankerModelArn`, `ConverseGeneration` reranks the passages before it calls Converse. The Rerank call
goes to eu-central-1, the only EU Region that has it (`RERANK_REGION`, `contracts/runtime-constants.ts`). A failed or
empty Rerank ends the question with `retrieval/backend-unavailable`. `bedrock:Rerank` has no resource type, so the grant
is on `*`. The stack writes that grant only when `rerankerModelArn` is set.

The hybrid grant is separate: `s3vectors:QueryVectors` and `s3vectors:GetVectors` on the 1 index ARN
(`infra/constructs/query-api-construct.ts`).

### Stage 7 — Generation

`ConverseGeneration` calls Converse on the configured model. Its system prompt numbers the passages `[1]..[k]`. An
unknown marker, or no marker, gives an empty Draft, so the Answer policy refuses. `parseCitationMarkers` reads no marker
inside inline or fenced code. It keeps a bracketed number that names no passage (`rows[0]`) as text
([D-209](../decision-log.md#d-209)).

**Why our code checks citations (2026-12-03).** No Bedrock feature checks citations on this answer path, so our code does:

- `RetrieveAndGenerate` returns citations itself, but it offers no hybrid search on S3 Vectors, so this system does not
  use it ([ADR-0017](../adr/0017-owner-selects-s3-vectors-two-stack-target.md), [D-203](../decision-log.md#d-203)).
- Converse has its own citations option (`CitationsConfig` on a document content block; the
  [Citations API for Claude models](https://aws.amazon.com/about-aws/whats-new/2025/06/citations-api-pdf-claude-models-amazon-bedrock/),
  June 2025). This system does not use it: the passages go to the model as numbered text, so Converse returns plain
  text. A dev spike found that native citations add 66 % tokens per question for the same answer quality
  ([D-272](../decision-log.md#d-272)).
- Bedrock Guardrails grounding scores support. It does not check that a citation number names a retrieved passage.

**Follow-ups.** `ConversationTable` (RetrievalStack) holds 1 item per session (pk `sessionId`) with the last turns: 6 by default, setting `conversationWindowTurns` (1 to 20, D-273).
Each save sets `ttl` to 24 h after the turn. A read treats an expired (`ttl <= now`), missing or invalid `ttl` as no
history, so the session restarts with a new id (D-268). The DynamoDB TTL deletes the item later
([retention](data-flow-inventory.md)). `DynamoConversationStore` reads and
writes by key only (`GetItem`, `PutItem`). What happens to a follow-up:

1. The Router opens the `Conversation` before generation.
2. `ConverseGeneration` rewrites the follow-up into a standalone question, for retrieval only. The rewrite runs on
   `NON_ANSWER_CHECK_MODEL_ARN`, else on `MODEL_ARN`. The guardrail and the answer get the original question.
3. The Router records the turn after the Answer policy. An answered turn stores the answer text and its cited passages
   (capped, `src/modules/conversation/turn-caps.ts`, D-290). A refusal, a blocked turn or a gate error stores an empty
   answer and no passages; an empty answer never goes to the model again.
   On the next follow-up, `ConverseGeneration` adds up to 5 of the stored passages to the prompt after this turn's
   passages (newest turn first, no repeats) and removes `[n]` markers from earlier answers. The model can cite them, and
   the Answer policy grounds exactly what is cited, so it is unchanged. `retrievedSources` lists this turn's passages only.
4. A store fault lets the answer continue: a new session, or an answer with `sessionSaveFailed` on the audit record.

**The model is configuration.** `MODEL_ARN` is the ARN of the stack's tagged application inference profile. The stack
copies it from the `eu.` profile in context `modelArn` ([D-107](../decision-log.md#d-107)). Model spend carries
`project=rag-system` because of that copy. If `MODEL_ARN` is missing, the Lambda fails at cold start. The profile
routes across EU Regions, so the role has a region-wildcarded foundation-model grant. The role also keeps
`bedrock:GetInferenceProfile`; whether Converse needs it is `[VERIFY]` (`infra/constructs/query-api-construct.ts`).
The AWS example policy grants inference with `bedrock:InvokeModel*` on the profile and the foundation models, and lists
`GetInferenceProfile` with the profile-management actions ("Prerequisites for inference profiles",
https://docs.aws.amazon.com/bedrock/latest/userguide/inference-profiles-prereq.html, read 2026-12-03). Proof needs a dev
deploy without the grant.
The Non-answer check's `nonAnswerCheckModelArn` defaults to `modelArn`. Only `eu.` profiles pass `assertEuModelArn`
(`infra/config.ts`). No code contains a model ID.

**The input-output guardrail.** A guardrail is a Bedrock filter that checks text. The answer path sends a second
guardrail, `InputOutputGuardrail` (env `IO_GUARDRAIL_ID`, `IO_GUARDRAIL_VERSION`), inside the Converse call. Only the
question is guard content, not the passages. What it does:

- It blocks prompt attacks and 5 kinds of harmful content in the question. Violence, insults and misconduct filter at
  MEDIUM; sexual, hate and prompt attacks at HIGH. It has no denied topics and no grounding filter.
- It masks 6 types of personal data in the answer (`OUTPUT_PII_ENTITIES`). It does not mask names, emails, phones or
  usernames: team names are also first names, and the corpus is employee-readable
  ([D-118](../decision-log.md#d-118), [D-125](../decision-log.md#d-125)).

An input block returns an empty Draft with the step `guardrail-intervened/input` and `Evidence.guardrailBlocked`. The
Answer policy then refuses with `GUARDRAIL_BLOCK_TEXT`. An output intervention (a masked answer) adds the step
`guardrail-intervened/output`. With references, the answer goes on to grounding. With none, the step `no-evidence`
follows and the Answer policy refuses.

Context `guardrailTier` (`classic` by default, or `standard`) sets the tier of the input-output guardrail. `standard`
routes it through the EU guardrail profile `eu.guardrail.v1:0`. The grounding guardrail is always Standard through that
profile: an `AwsCustomResource` (`GroundingGuardrail`) creates it, because CloudFormation has no tier setting for the
contextual-grounding filter (D-291).

### Stage 8 — Answer policy (the honesty gate)

`AnswerPolicy.finalise(question, answerText, evidence)` (`src/modules/answering/answer-policy.ts`) is the 1 gate that
every answer passes, and the only grounding check (AGENTS.md rule 5). It runs 4 checks in order:

1. **Citation resolution.** Internal `Citation`s become caller-facing `ResponseCitation`s. Dangling references drop.
   Citations with the same source URI share a number. Without a URI, citations with the same title and text share a
   number ([D-264](../decision-log.md#d-264)). The answer text shows these numbers.
2. **Early refusal.** An empty answer, 0 passages or 0 resolvable citations refuse before the grounding call.
3. **Grounding.** `Grounding.check(question, answerText, evidenceText)` calls Bedrock `ApplyGuardrail` through
   `GuardrailsGrounding`. Contextual grounding needs all 3 inputs: the live API rejects a call without the `query`
   part. Any intervention becomes a graceful refusal. Grounding reads only the first 5,000 characters of the answer, so
   a longer answer returns `grounded: false`. The guardrail is the `AwsCustomResource` `GroundingGuardrail` (name
   `rag-grounding-guardrail`, Standard tier, EU guardrail profile, [D-291](../decision-log.md#d-291)) with 1 `GROUNDING`
   filter at threshold 0.6 in dev and production (D-292, D-293; the code default is 0.7), `action: 'BLOCK'` (`infra/constructs/query-guardrails.ts` `createQueryGuardrails`). `evidenceText` holds each
   distinct passage once, because a repeated passage costs grounding units again.
4. **Non-answer check.** An optional yes/no model check. It catches a faithful non-answer: a grounded "I couldn't find
   this in the docs" that grounding passes. When the check fails, the answer continues unchecked with the step
   `non-answer-check/backend-unavailable` (`src/implementations/bedrock/bedrock-non-answer-check.ts`).

A refusal is a `200` with `refused: true` and 1 of 3 texts. `REFUSAL_TEXT` is
`"I couldn't find an answer to this in the docs."`. It covers grounding refusals and the other refusal paths. `GUARDRAIL_BLOCK_TEXT` is `"I can't help with this request."`. It replaces
the first text when the input guardrail blocks the question. A reply the Non-answer check judges a
non-answer is also `refused: true`, but its text is the model's own reply (D-294). If that reply equals `GUARDRAIL_BLOCK_TEXT`, the text is `REFUSAL_TEXT`.

## 5. Runtime topology — what runs where

This section lists every runtime part, then tells the 2 stories end to end: 1 question, and 1 sync. Every compute unit
is a Lambda function, a Step Functions state machine or a browser. There is no container. The AWS picture of both paths
is in [diagrams.md](diagrams.md).

| Where | What | Files |
|---|---|---|
| Browser | The Backstage chat widget inside the host portal | `frontend/packages/backstage-plugin-rag/` |
| Backstage backend (host) | `@internal/plugin-rag-backend`: signs in the user, adds headers, limits `/query` | `frontend/packages/backstage-plugin-rag-backend/src/router.ts` |
| API Gateway (REST) | `POST /query` and `POST /feedback`, stage `prod`, REGIONAL, TLS 1.2 or 1.3, throttle 3 requests a second with burst 10 | `infra/constructs/query-api-construct.ts` |
| Test MCP gateway (dev only) | An AgentCore Gateway in front of `POST /query`, with no sign-in. Only with `--context mcpGateway=true` ([D-207](../decision-log.md#d-207)) | `infra/constructs/mcp-gateway-construct.ts` |
| Lambda, Node 24 | `QueryFn`: the composed application. 25 s, 512 MB, reserved concurrency 20 | `infra/constructs/query-api-construct.ts` |
| Lambda, Node 24 | The Budget watcher: sets the Spend stop | `infra/lambdas/budget-watcher/index.ts` |
| EventBridge Pipe | `FeedbackNotify`: the `FeedbackTable` stream to `OpsAlerts`, 1 email per thumbs-down, no cap | `infra/constructs/feedback-notify-construct.ts` |
| Lambda, Node 24, opt-in | `eval-runner`: a scheduled Evaluation run through `/query` | `infra/constructs/evaluation-schedule-construct.ts` |
| Lambda, Node 24 | 1 importer and 1 cleanup Lambda per source, 900 s each | `infra/constructs/source-import-construct.ts`, `cleanup-source-construct.ts` |
| Lambda, Node 24 | The acceptance Lambda, `FinaliseResult` and the queue consumer, 30 s each | `infra/constructs/index-source-construct.ts` |
| Step Functions, Standard | ImportSource and IndexSource (see [The ingestion path, end to end](#the-ingestion-path-end-to-end)) | `infra/constructs/import-source-construct.ts`, `index-source-construct.ts` |
| SQS, Standard | The index request queue and its DLQ | `infra/constructs/index-source-construct.ts` |
| EventBridge Scheduler | 1 schedule per source, 03:00 and 12:00 UTC | `infra/constructs/import-source-construct.ts` |
| DynamoDB | SystemStateTable, CDK id `FreshnessTable` (ingestion); `FeedbackTable`, `ConversationTable` (retrieval). All on-demand (ADR-0024) | `infra/ingestion-stack.ts`, `infra/retrieval-stack.ts` |
| S3 | The Corpus bucket (versioned; old versions expire after 30 days), the vector bucket and index, the docs-site bucket (opt-in) | `infra/ingestion-stack.ts`, `s3-vectors-kb-construct.ts`, `static-site-construct.ts` |
| CloudWatch Logs | `/rag/audit-retrieval` (1 month); `/rag/bedrock-invocations` (opt-in, 30 days, KMS) | `infra/retrieval-stack.ts`, `invocation-logging-construct.ts` |
| CloudWatch dashboard | Audit metrics, `AWS/Bedrock` throttles, cost widgets, 1 saved query of refused questions | `infra/constructs/observability-construct.ts` |
| SNS | `OpsAlerts` (made by ingestion, imported by retrieval) and 1 internal Budgets topic | `infra/ingestion-stack.ts`, `cost-control-construct.ts` |
| AWS Budgets, Cost Anomaly Detection | Monthly and daily budgets filtered to `user:project$rag-system`; 1 anomaly subscription at 10 USD | `infra/constructs/cost-control-construct.ts` |
| Bedrock | The Knowledge Base, 2 data sources, 2 guardrails, the embedding model, the `eu.` model profile, optional Rerank in eu-central-1 | `s3-vectors-kb-construct.ts`, `query-guardrails.ts`, `query-api-construct.ts` |
| Laptop | `scripts/deploy-dev.sh`, `scripts/quick-check.mjs`, `pnpm run check`, the eval scripts | `package.json` |

A laptop deploys dev only. Production deploys only through CI, behind a manual approval that shows `cdk diff`.

### API protection modes

This subsection is the owner page for who can call the API. Setup steps are in `DEPLOYER.md`. Context `apiProtection`
selects 1 of 2 modes (`infra/api-protection.ts` `MODES`). An unknown mode fails synth. Neither mode has SSO or
per-user authorization.

**Mode `none`** is the default, an owner-accepted risk ([ADR-0019](../adr/0019-public-unauthenticated-query-api-no-ip-allowlist.md)).
`deployment/production.json` does not set the mode, so production also runs in mode `none`. In this mode:

- Anyone with the API URL can ask questions. Through the answers and citations, that person can read the indexed
  corpus. This is a confidentiality risk, not only a cost risk.
- Backstage is the intended route, but nothing enforces it. There is no resource policy and no IP allowlist.
- The stage throttle, the reserved concurrency and the daily cap limit cost and abuse. They do not limit who can read.
- A follow-up session is not bound to a user. Whoever holds a session id can continue that conversation.
- The dev-only test MCP gateway is a second public route to `POST /query` ([D-207](../decision-log.md#d-207)).
- The risk is acceptable only because the corpus holds employee-readable content
  ([ADR-0010](../adr/0010-index-only-employee-readable-corpus.md)).

**Mode `secret-header`** ([ADR-0020](../adr/0020-api-protection-modes-none-and-secret-header.md)) accepts only requests
that carry the shared `x-rag-shared-secret` header. The Backstage backend plugin sends it when `rag.sharedSecret` is
set. The stack makes the secret `ProxySecret`. The query Lambda reads it through the Parameters and Secrets Lambda
Extension (`src/implementations/secrets/extension-secret.ts`). The check runs first, before the origin check and the
cost guard. A missing or wrong header gets 403 `request/forbidden`. In this mode a follow-up session is bound to the
user in `x-rag-user` (`src/modules/serving/session-binding.ts`, [D-122](../decision-log.md#d-122)).

The API has no Lambda authorizer in either mode. A rejected request is audited best effort; an answered request needs
its audit record (step 10 below).

### The question path, end to end

<div role="region" aria-label="Answer generation on AWS: API Gateway, the steps of 1 query Lambda run, S3 Vectors, Bedrock and the DynamoDB tables. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/diagrams/answer-generation.svg"><img src="../assets/diagrams/answer-generation.svg" alt="Answer generation on AWS: API Gateway, the steps of 1 query Lambda run, S3 Vectors, Bedrock and the DynamoDB tables" style="width: 1900px; max-width: none;"></a>
</div>

<div role="region" aria-label="The runtime sequence of one question, from the API to the reply. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/slides/question-path.png"><img src="../assets/slides/question-path.png" alt="The runtime sequence of one question, from the API to the reply" style="width: 1200px; max-width: none;"></a>
</div>

Scroll horizontally or open the image to read the diagram.

[View the steps](../assets/slides/question-path.gif)

<div role="region" aria-label="Each check can end the request with a refusal. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/slides/question-path-2.png"><img src="../assets/slides/question-path-2.png" alt="Each check can end the request with a refusal" style="width: 1200px; max-width: none;"></a>
</div>

Scroll horizontally or open the image to read the diagram.

[View the steps](../assets/slides/question-path-2.gif)

1. The browser (Backstage plugin) posts `{ text }`. A follow-up also sends the last answer's `sessionId` in the
   `x-rag-session-id` header. The client never throws (`frontend/packages/backstage-plugin-rag/src/chat/client.ts`).
2. API Gateway passes the request to the Lambda (see [API protection modes](#api-protection-modes)). In mode
   `secret-header` the API entry checks `x-rag-shared-secret` first. A browser `Origin` that is not in
   `TRUSTED_ORIGINS` gets 403 `request/disallowed-origin`. A request with no `Origin` (a server, such as the Backstage
   backend) passes.
3. `entry.ts` sends `/feedback` to the feedback handler and everything else to the query handler.
4. The API entry decodes the body (possibly base64). A body that is not a JSON object gets `400`
   (`src/implementations/serving/lambda-handler.ts`). `handleQuery` rejects missing text, and text over 4000 characters
   (`MAX_QUERY_CHARS`), with `400`. Each rejection goes to the audit log best effort as `outcome: 'rejected'`
   (`auditRejected`). So audit pressure cannot turn a 400 into a 500 (ADR-0019).
5. `handleQuery` makes or echoes a `traceId`, starts the latency clock and calls `router.run` under the request
   deadline. In mode `secret-header` it opens the caller's signed session id with `openSession`. A session id signed for
   another user starts a new session with status 200. In mode `none` the session id goes to generation as it is.
   An unknown or expired id starts a new session.
6. The Router runs the answer path (stage 5). The run never throws. A deadline becomes `retrieval/timeout`. An
   unexpected rejection becomes `serving/unexpected` (`src/modules/router/router.ts`).
7. The cost guard runs before any lookup or model call. It makes 2 DynamoDB calls, with no transaction
   ([D-138](../decision-log.md#d-138)):
   - a strongly consistent `GetItem` of the Spend stop item, through the read client (3 SDK attempts);
   - 1 conditional `UpdateItem` that adds 1 to the day counter while it is under the cap, through the 1-attempt client.
     Code retries only a throttled update (full jitter, at most 2 retries).

   A blocked question gets `429`. An allowed question goes on to generation: the embedding,
   `QueryVectors`, optional Rerank, then `Converse`. A follow-up adds 1 rewrite call first. All calls use the 1 cap unit
   of this question. The Budget watcher writes the same Spend stop item, so the budget is filtered to this project
   (section 6, decision 6).
8. `AnswerPolicy.finalise` runs the 4 checks of stage 8.
9. The pipeline returns 1 outcome (`QueryOutcome`). The serving module builds 2 views of it. `toResponse` builds
   response v2: every response has `latencyMs` and `traceId`; an answer adds `contextUsagePercent`
   (cited passages ÷ retrieved passages); a turn in a session adds `sessionId`. `toAuditRecord` builds the audit record.
10. The audit record goes to CloudWatch. It carries the outcome, status, error kind, `errorDetail`, `traceId` and
    `steps`. It can add `citedUris`, `contextUsagePercent`, `hybridFallback` and `sessionSaveFailed`.
    A session turn adds `sessionHash` (a SHA-256 of the session id, never the id), `sessionRestarted` and
    `sessionOwnerMismatch`. **An answer needs its audit record.** If the audit write fails, the caller gets the audit
    error, not the answer. The API entry logs `audit-delivery-failed`, which `AuditDeliveryFailedAlarm` counts. The
    policy per request kind is `AUDIT_FAILURE_POLICY` (`src/modules/serving/handler.ts`, ADR-0019).
11. The user can `POST /feedback` with the `traceId` and an up or down verdict. It goes to `FeedbackTable` and never
    touches retrieval, cost or the answer path. Each thumbs-down write passes the filter `verdict = down` of the Pipe `FeedbackNotify`
    through the table stream (batch 1, 2 retries). The Pipe sends 1 email per report to `OpsAlerts`, with no cap (D-270).
    A record that still fails, or is older than 1 hour, goes to `FeedbackNotifyDlq` (14 days).

### The ingestion path, end to end

<div role="region" aria-label="The import phase on AWS: 1 ImportSource execution per source, 1 child per project or space, the S3 corpus and the 3 endings. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/diagrams/sync-import.svg"><img src="../assets/diagrams/sync-import.svg" alt="The import phase on AWS: 1 ImportSource execution per source, 1 child per project or space, the S3 corpus and the 3 endings" style="width: 1900px; max-width: none;"></a>
</div>

<div role="region" aria-label="The index phase on AWS: the index request queue, 1 IndexSource run per request, the Bedrock ingestion job and the FinaliseResult outcomes. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/diagrams/sync-index.svg"><img src="../assets/diagrams/sync-index.svg" alt="The index phase on AWS: the index request queue, 1 IndexSource run per request, the Bedrock ingestion job and the FinaliseResult outcomes" style="width: 1900px; max-width: none;"></a>
</div>

This subsection is the owner text for the sync design. It tells what happens from the schedule to the last complete
sync, then what can go wrong, then the limits. The state diagrams are in [diagrams.md](diagrams.md) section 6. The
decisions are [ADR-0022](../adr/0022-queue-driven-ingestion-after-each-source-export.md) and
[D-265](../decision-log.md#d-265).

Words used here:

- **ImportSource** is the Step Functions machine that copies 1 source's changed documents into S3. It has 15 states.
- **IndexSource** is the machine that indexes 1 source in the Knowledge Base and records its last complete sync. It
  has 10 states.
- The **source lock** is 1 DynamoDB item per source, `lock#<source>`, in SystemStateTable. Its owner is
  `import#<run>` or `index#<run>`. Only the owner may write the source's documents or index them.
- An **index request** is the SQS message that ImportSource sends after a usable import. It has 5 keys: `source`,
  `importId`, `snapshotCapturedAt`, `importComplete` and `partial`.

The CDK construct ids are `ImportSource` and `IndexSource`, so the AWS console shows the same names (D-266).

The sync parts exist only when context `gitlabProjects` or `confluenceSpaces` is set (`infra/ingestion-stack.ts`).

#### Step 1: the schedule starts 1 import per source

1 EventBridge Scheduler schedule per source starts 1 ImportSource execution at 03:00 and 12:00 UTC, with input
`{"source":"<name>"}` (`SYNC_SCHEDULE_HOURS_UTC`, [D-137](../decision-log.md#d-137)). The schedules are DISABLED until
context `syncSchedulesEnabled` is `true`. A schedule that cannot start the machine retries 2 times within 1 h, then
goes to `ScheduleDlq`. Each source runs in its own execution, with no step that waits for the other source. So a
GitLab failure does not stop Confluence.

#### Step 2: ImportSource takes the source lock and imports each project or space

1. `SelectSource` picks the source's configuration, which is fixed at synth time. An unknown source fails here.
2. `AcquireImport` calls the acceptance Lambda (action `acquireImport`, `ingestion/aws/source-lock.ts` `acquireImport`).
   It takes the source lock for `import#<execution name>`, with an expiry 45,000 s after the execution start. When
   another run holds the lock, the execution ends at `Skipped`, with no email. Recovery of a lock whose holder ended
   is in step 7.
3. `ImportProjectsOrSpaces` is a Distributed Map. It starts 1 Standard child execution per project or space (a GitLab
   project or a Confluence space). At most `sourceImport.<source>.concurrency` children run at once (default 1, at most 40).
4. Each child calls the importer Lambda (`ImportBatch`) until it gets a final result. The importer returns:
   - `more`: the call stopped at its time margin, so the child calls again;
   - `retry` with `retryAfterSeconds`: the source asked for a pause, so `WaitForRetryAfter` waits, then calls again;
   - `complete` with `partial`: the project or space is done; `partial` is true when a document is held back;
   - `failed` with `ListingUnavailable` (the listing failed) or `DocumentReadFailed` (a listed document was unread).

   Any other result, or an importer error, ends the child as `unsafe`: the call may still be writing
   (`ReturnUnsafeWrites`). A child never fails. Only `Lambda.TooManyRequestsException` is retried (6 times, 30 s
   doubling, at most 300 s), because a refused call never ran.
5. `ImportSafe?` checks the results first. Any child that returned `unsafe` goes to the failure path (step 6), and cleanup
   does not run.
6. `CleanupRemovedContent` calls the source's cleanup Lambda. It lists `ingestion-state/<source>/`, finds the scopes that left
   the allowlist, and deletes each scope's documents by prefix and then its state file, under an owner mark
   (`ingestion/core/cleanup-by-prefix.ts`). It returns `done` or `more`, and `deferred`: the number of removed scopes that it
   skipped because another call holds a live owner mark on them. The machine calls it again while it returns `more`. A `done` with
   `deferred` above 0 takes the failure path with the error `CleanupDeferred`: removed content may still sit in the corpus, so no
   index request goes out, and the next scheduled import cleans the scope.
7. `ImportResult?` routes on the results. A usable import goes to `SendIndexRequest`, which puts 1 index request on the
   queue. `RequestSent` ends the execution. The source lock stays held, for IndexSource.

The index request sets 2 flags:

- `importComplete` is true when every child returned `complete` or `ListingUnavailable`. 1 `DocumentReadFailed` child
  makes it false.
- `partial` is true when any child was `complete` with `partial: true`, or any child was `ListingUnavailable`.

The request goes out even when nothing changed, so a failed indexing job heals on the next run. The importers never
start a job: IndexSource does.

#### Step 3: how a project or space resumes after a stop

1 importer call has 900 s. A large project or space needs many calls. These rules let each call continue where the
last one stopped (`ingestion/core/scope-worker.ts`, `scope-run.ts` `runScope`):

1. Each project or space has 1 state file in S3, `ingestion-state/<source>/<URL-encoded scope>.json`. Every write to it is
   conditional on the ETag of the previous write.
2. The call first checks the event and the source lock: the owner, the expiry and the `draining` flag. It checks the lock again
   before every batch. A call that lost the lock writes nothing more (`LockLost`).
3. The call reads the state file. If nothing is left to do (for GitLab: the head equals the stored cursor), it returns
   `complete` with 0 writes. A live owner mark of another call refuses the new call (`ScopeOwned`), and the child ends `unsafe`.
4. Before its first write, the call takes the owner mark in the state file. This write also moves the keys that an earlier dead call
   left `inFlight` into `refetch`, and logs `RAG_INGEST_RECOVERED`. It deletes nothing. The next read of a `refetch` key skips
   the write gate: the importer checks each object with `HEAD`, adopts it when its ETag equals the MD5 of the new bytes, and
   otherwise writes it with a condition.
5. The call lists the changes, or resumes the listing that a paused call saved in the state file. It plans with the pure rules of
   `ingestion/core/plan.ts`, removes the gone documents, then fetches and writes the rest in batches of 25 documents
   (`BATCH_SIZE`). Before each batch the state file names the batch's keys as `inFlight`. After the batch it records the new
   versions, SHA-256 values and ETags. So a stop loses at most 25 documents of work.
6. It stops between documents when less than 120 s of the call is left (`TIME_MARGIN_MS`), saves the listing, clears the owner mark
   and returns `more`.
7. The cursor moves only when no document of the scope is unread or pending. At the end of every normal call the owner mark is cleared.

A call that times out or crashes does not resume inside the same run. The child ends `unsafe`, so the whole source run
fails (step 6). The next run's call finds the expired owner mark, treats the in-flight keys as `refetch`, and continues from the
last saved state.

#### Step 4: the queue hands the request to IndexSource

The index request goes to 1 shared SQS Standard queue (14 days, visibility 180 s). A consumer Lambda reads it with
batch 1 (`ingestion/handlers/index-consumer.ts`). It starts 1 IndexSource run named `<source>-<importId>` (a hash when
the name is over 80 characters). A duplicate message with the same input starts nothing new. The same name with
another input fails the message. After 5 failed receives the message goes to `IndexSourceDlq`.

#### Step 5: IndexSource indexes the source and commits the last complete sync

1. `AcceptIndexRequest` (the acceptance Lambda, action `acceptIndexRequest`) checks the request. It moves the source
   lock from `import#<importId>` to `index#<run name>`, with an expiry 86,400 s after the run start
   (`source-lock.ts` `takeOver`). The move fails (`LockLost`) when another owner holds the lock, or when no lock exists.
2. `StartIngestionJob` starts 1 Knowledge Base ingestion job for the source's data source. Its `ClientToken` is the
   SHA-256 of the run name, so a retry cannot start a second paid job. A refusal that proves no job started
   (`ConflictException`, `ServiceQuotaExceededException`, `ThrottlingException`) is retried 3 times, 300 s apart
   (`INDEX_CAPACITY_RETRY`). Any other error goes to `FinaliseResult`.
3. `RecordIndexJob` writes the job id (`indexJobId`) to the source lock, only while this run owns it.
4. `WaitJob` and `GetJob` poll the job every 60 s. A transient read error (timeout, server error, throttling) waits for
   the next poll. There is no poll limit; the 24 h timeout is the bound.
5. `FinaliseResult` (`ingestion/handlers/finalise-index.ts`) decides the result when the job ends:
   - A clean job after a complete import commits. 1 DynamoDB transaction writes the source item (the last complete
     sync, with the `partial` flag) and deletes the lock. Then it publishes the metric `LastCompleteSyncUpdated`, best
     effort. A failure logs `RAG_SYNC_METRIC_FAILED` and changes nothing else.
   - When a newer import is already recorded, the run releases the lock (`superseded`).
   - A clean job after an incomplete import releases the lock (`importIncomplete`). The last complete sync does not move.
   - Other outcomes release or keep the lock and send an email (step 6).
6. `Done` ends a successful run: `indexed`, `superseded` or `importIncomplete`. Every other ending sends 1 email,
   "RAG sync: index failed", and ends in the Fail state `IndexFailed`.

#### Step 6: how a run fails

A failed run sends 1 email to `OpsAlerts`. The import email is "RAG sync: import failed"; the index email is "RAG sync:
index failed". Its error field names the reason, or the AWS error name.

ImportSource has 2 failure endings. Which one runs depends on whether an importer call can still be writing:

- **Drain, then release.** An unsafe import can still have a call that writes. These 4 cases drain: a child that ended
  `unsafe`, a cleanup that ends `done` with `deferred` above 0 (`CleanupDeferred`), a failed Map Run, and a cleanup error. `MarkDraining` sets `draining` and
  `drainUntil` on the lock, so every later owner check fails. `DrainBeforeRelease` waits 960 s (the importer timeout
  plus 60 s). `Release` deletes the lock. Then the email goes out.
- **Release at once.** No call can still write. These 4 cases release with no wait: an `AcquireImport` error, a
  malformed result (`InvalidImportResult`), every project or space unreadable (`ListingUnavailable`), and a failed
  `SendIndexRequest` after 3 tries.

If `MarkDraining` itself fails, the execution sends the email and keeps the lock. It does not wait or release: without
the `draining` flag, a wait cannot stop a call that starts late.

IndexSource releases or keeps the lock:

| Ending (error field) | Source lock | Why |
|---|---|---|
| `jobFailed`: the job ended `FAILED` or `STOPPED` | released | The job is over |
| `documentsFailed`: the job ended `COMPLETE` with failed documents | released | The job is over |
| `startRejected`: a definitive start error, and the data source has no active job | released | No job runs |
| `activeJob`: a definitive start error while the data source has an active job | kept | A job runs |
| `uncertainStart`: a start timeout or server error | kept | A job may run |
| `unreadableStatus`: `GetJob` failed with a non-transient error | kept | A job may run |
| `inspectionFailed`: the job list could not be read | kept | A job may run |
| `RequestRejected` or `LockLost` from `AcceptIndexRequest` | not taken | The run never owned it |
| A `RecordIndexJob` error | kept | A job runs |

"Kept" means the next scheduled `AcquireImport` inspects Bedrock and recovers the lock (step 7).

#### Step 7: the source lock and recovery

1 trigger alone never gave mutual exclusion: 2 runs could both import before either called `StartIngestionJob`. They
would race on S3 and the state files. So each source has 1 source lock. `AcquireImport` takes it before
the first write. IndexSource takes it over and deletes it at the end. The source item and the lock live in
SystemStateTable (`contracts/source-record.contract.json`). `ingestion/aws/source-lock.ts` writes them, and so do the native states
`MarkDraining`, `Release` and `RecordIndexJob`.

The lock has a fixed expiry that nothing renews (`IMPORT_LOCK` and `INDEX_LOCK` in `infra/constructs/sync-timing.ts`):

- An import lock expires 45,000 s after the execution start: the 12 h timeout plus 30 min for the queue hand-off.
- An index lock expires 86,400 s after the IndexSource start: the 24 h timeout.

`AcquireImport` recovers a lock only when its holder execution ended and recovery is safe (`source-lock.ts`
`safeToRecover`):

- **An index holder.** 1 `GetIngestionJob` read of its recorded job, or, with no recorded job, 1 `ListIngestionJobs`
  read of the data source. An active job, or a failed read, skips the run. Otherwise the new run takes the lock at once.
  The 24 h expiry is not needed.
- **An import holder.** The new run takes the lock only after the expiry plus the 960 s drain, or after `drainUntil`.
- `DescribeExecution` is eventually consistent. So `ExecutionDoesNotExist` counts as an ended holder only after the
  lock's expiry.

Recovery is 1 conditional write that names the exact lock it inspected. A concurrent recovery or hand-off wins the race.

**When the next import can run.** Each case below starts at the failed run. The schedule then runs at the next 03:00 or
12:00 UTC after the time shown.

| What happened | The next import can run |
|---|---|
| Released at once, or drained and released | At the next schedule (a drain adds 960 s) |
| IndexSource kept the lock and its job ended | At the next schedule |
| IndexSource kept the lock and its job still runs | At the first schedule after the job ends |
| `MarkDraining` failed, or ImportSource timed out, was stopped or hit the history limit | About 12 h 46 min after the import started (45,000 s + 960 s), then the next schedule |
| IndexSource timed out | At the first schedule after the job ends |

#### Limits and trade-offs

- **1 unread document holds back the whole source.** A `DocumentReadFailed` child makes `importComplete` false for the
  whole source. The job still runs and indexes the new content. But the last complete sync of the source does not move,
  in every run, until that document reads. No email goes out for it. The 22 h freshness alarm is the only signal
  (`SourceFreshnessAlarm-<source>`). An unreadable project or space is different: it keeps its documents, and the import
  stays complete with `partial=true` ([D-74](../decision-log.md#d-74)).
- **The rate limit is shared by the concurrent imports of a source.** Each importer call paces at
  `requestsPerMinute / concurrency` (`ingestion/handlers/run-import.ts` `workerRetry`). The defaults are 200 calls a minute
  for GitLab and 300 for Confluence (`SOURCE_IMPORT_DEFAULTS`). More concurrency does not raise the total rate. It only
  overlaps the wait for each source response. Each source request retries 4 times within a 180 s budget per call
  (`ingestion/core/retry.ts`).
- **Concurrency is a cost cap.** The importer's reserved concurrency equals `sourceImport.<source>.concurrency`
  (default 1, at most 40, `MAX_IMPORT_CONCURRENCY`).
- **The allowlist size is limited.** The project list and the child results share the 256 KiB Step Functions state
  data quota. Synth refuses an allowlist whose estimate is over 200,000 bytes (`checkImportPayload`).
- **Execution history.** A very large cleanup workload can reach the 25,000-event history limit of a Standard execution.
  The 12 h timeout normally ends the run first. Then the parent fails with no email, sends no index request and keeps
  the lock. Saved progress survives. The per-state event counts (`.claude/reports/d265-history-bounds.md`) match live
  dev histories (2026-12-03, `GetExecutionHistory` on ImportSource `gitlab-l6-003014` and `gitlab-l4-235050`, IndexSource
  `gitlab-gitlab-l6-003014` and `confluence-confluence-3table-1796250901`, 1 Map child): Pass, Choice, Wait and Succeed 2
  each; Fail 1 (`FailStateEntered`); Task 2 + 3 per attempt (5 for 1 attempt, 8 for 2); Distributed Map 6.
- **2 sources share 1 Knowledge Base.** Only 1 ingestion job runs per Knowledge Base: the Service Quotas default `(Knowledge Bases) Concurrent ingestion jobs per knowledge base` is 1 and not adjustable (eu-west-1, read 2026-12-02).
  So the later IndexSource run gets `ConflictException`, waits 3 times 300 s, and then ends as `startRejected` or
  `activeJob`.
- **Nothing stops a job or an execution.** A failed Map Run stops no importer call that already started; the drain
  covers it. LIVE (dev, 2026-12-03, D-265): stopping ImportSource aborts the Map run; pending items never start, running children finish their current call, and the lock stays until it expires or a person releases it. Bedrock can show an earlier job
  after a takeover, and that job can overlap later import writes. This is an accepted risk (D-265).
- **Redrive is denied.** A redrive resets the machine timeout, which breaks the lock bound. The `SyncNoRedrive` managed
  policy denies `states:RedriveExecution` on both machines and the Map children. The deployer attaches it to the Owner
  and Deployer roles.
- **Expected email pairs.** A `SendIndexRequest` that delivered its message but then failed sends "import failed". The
  late IndexSource run then finds no lock and sends "index failed" with `LockLost`.
- **The cleanup Lambda has no alarm and no reserved concurrency.** Its failures show only in the "import failed" email.
- **Alarms.** The importer alarms `GitLabImportDurationAlarm` and `ConfluenceImportDurationAlarm` warn at 840 s: above the 780 s stop point of a busy call, below the 900 s timeout (D-266). The alarm list and the first
  action for each alarm are in the [RUNBOOK](../RUNBOOK.md).

**Not yet in production.** This design is deployed to dev (2026-12-02, D-265), not to production.
Its dev mock acceptance passed all 12 checks on 2026-12-02 and 2026-12-03 (D-265). Not observed live: a failed Map run and a timed-out task. 1 IAM policy,
`IndexSourceOwnershipInspection` (`states:DescribeExecution` on the executions of both machines, for the acceptance
Lambda), is an owner-accepted deviation from "no new infrastructure" (D-265).

#### Decisions

- Each source imports in its own execution, and each import sends 1 index request on SQS (ADR-0022).
- The source lock has a fixed expiry and scheduled recovery; nothing renews it (D-265).
- 1 Map child per project or space, with bounded importer calls and 1 state file per scope (D-260, ADR-0026).
- A child that ended `unsafe`, or a cleanup that deferred a removed scope, blocks the index request (D-261, D-263 as changed by ADR-0026).
- 1 unreadable project or space does not fail the import ([D-74](../decision-log.md#d-74)).
- A first import that runs out of time resumes from its state files on the next run ([D-133](../decision-log.md#d-133)).
- 1 scope run for every source ([D-50](../decision-log.md#d-50)). Retries, then unread; permanent failures are held back
  ([D-61](../decision-log.md#d-61)).

### CloudWatch alarms

Every alarm publishes to `OpsAlerts`. The [RUNBOOK](../RUNBOOK.md) lists each alarm and its first action. The alarms
are defined in 9 files in `infra/constructs/`:

- `observability-construct.ts` and `query-api-construct.ts`: the question path, from the API, the Lambda, Bedrock
  throttles and the audit record.
- `cost-control-construct.ts`: the Spend stop and the Budget watcher.
- `feedback-notify-construct.ts`: the feedback email Pipe (the DLQ alarm).
- `import-lambda.ts`: 4 per importer (errors, duration, held-back document, unreadable project or space).
- `ops-alarm.ts` (`executionAlarms`): timed-out and aborted executions, 2 per sync machine.
- `import-source-construct.ts`: the schedule DLQ.
- `index-source-construct.ts`: the request DLQ, the queue age and 1 freshness alarm per source.
- `s3-vectors-kb-construct.ts`: failed documents in a Knowledge Base ingestion job.

The alarm ids keep the old words `Export` and `Ingest`. `tests/architecture/alarm-names.architecture.test.ts` checks that
each alarm id has a RUNBOOK row.

## 6. Key architectural decisions and rationale

This section gives the main decisions and the reason for each, with its ADR or D- id. The 2 pictures show
1 search and 1 answer with no agent loop, and the consumers of the API with its dependencies.

[![A single search and answer compared with an agent loop](../assets/slides/no-agent-loop.png)](../assets/slides/no-agent-loop.png)

[View the steps](../assets/slides/no-agent-loop.gif)

[![The application: consumers, the knowledge-query API and its dependencies](../assets/slides/access-routes.png)](../assets/slides/access-routes.png)

These decisions come from the ADRs in `docs/adr/`, the decision log and AGENTS.md. Each one was checked against the code.

1. **Buy the RAG pipeline, build the policy layer (ADR-0017).** Bedrock owns chunking, embedding and vector storage.
   The query Lambda calls the S3 Vectors index for hybrid search and `Converse` for generation. Reranking is optional
   (stage 6). The repository owns import, routing, the grounding and citation policy, cost, audit and the
   API entry. *Why:* OpenSearch and similar engines are excluded on standing cost. The managed runtime removes more code
   than it adds (AGENTS.md rule 11).
2. **S3 Vectors, chosen by the owner, not by a bake-off (ADR-0017).** The ADR records the accepted risks: no in-region
   reranker, no managed multi-hop, the 1 KB and 35-key metadata cap, and EU-wide `eu.` profile routing. Hybrid search
   closes its first risk, vector-only retrieval (ADR-0017 amendment). The gate was a spot check of about 30 questions,
   not a measured comparison.
3. **2 stacks, one-way dependency (ADR-0016).** Ingestion and retrieval deploy apart. The retrieval stack imports 6
   values only (section 2d). *Why:* source writes and question traffic must deploy apart.
4. **Honest interfaces (ADR-0012).** A fake never counts as a second implementation. So no interface is swappable for
   real today. Ingestion is TypeScript (ADR-0025), and its ports (`ScopeAdapter`, the stores) have 1 real implementation each; fakes live in tests only. *Why:* an interface with
   1 implementation is a shallow module.
5. **Graceful refusal over confident guessing (ADR-0008).** Contextual grounding blocks only, and a refusal is a `200`
   with `refused: true`. The threshold is not calibrated, and the ADR says so.
6. **Org-wide cost cap only, never per team (ADR-0005, ADR-0007).** 3 layers: a question-count cap per UTC day
   (context `dailyCap`; values in `DEPLOYER.md`, "The file, filled"), a Spend stop item, and a monthly budget that
   starts the Budget watcher, which sets that item. The daily budget only alerts. *Why:* per-team attribution is not
   possible on flat managed pricing. "Org-wide" means this project, not the whole account (ADR-0018):
   - Both budgets filter on `user:project$rag-system` (`COST_TAG_FILTER` in `infra/config.ts`). `buildApp()` puts that
     tag on every resource (`Tags.of(app)`).
   - Without the filter the budget is account-wide. Another project in this account could then set our Spend stop.
   - *Trade-off:* the filter matches spend only after the `project` cost-allocation tag is active in the Billing
     console. Until then the budget never fires, with no warning. Activation is not retroactive and can take 24 h.
   - `tests/architecture/cost-controls.architecture.test.ts` and `wiring.architecture.test.ts` keep the filter in place.
   - No tag affects the Bedrock throughput quotas or the Lambda concurrency pool. Both are per account
     ([services.md](services.md), "Cross-project coupling").
7. **Public API, no SSO, no IP allowlist (ADR-0019).** Backstage is the intended route, not an enforced boundary. The
   accepted cost is a confidentiality risk and no per-user audit, revocation or throttling. The audit log and the
   4000-character limit exist as substitutes. See [API protection modes](#api-protection-modes).
8. **Index only employee-readable content (ADR-0010).** Every importer is closed by default. With no configured
   projects or spaces, the Lambda refuses at cold start (`ingestion/aws/allowlist.ts`), and the sync does not exist.
   The seed corpus loads only in dev, and only while `gitlabProjects` is empty. Production needs at least 1 configured
   source: `assertDeployableProductionConfig` (`infra/deployment-config.ts`) refuses a config with none. There is no
   document-level ACL and no `userContext` logic, by design.
9. **Never invent an AWS fact.** Unproven claims stay marked `[VERIFY]`, in the code too. Missing configuration fails
   at cold start; the code never guesses it. This is why `MODEL_ARN` has no default.
10. **Fail-fast defaults.** Every context parser validates and throws. It never coerces (`infra/config.ts`).

## 7. Extension points

This section lists where new behaviour plugs in, and what stays fixed.

**The answer interface.** `AnswerGeneration` has 1 production implementation, `ConverseGeneration` (hybrid retrieval,
optional Rerank, Converse), wired in `src/compose.ts`, and the fake `FakeAnswerGeneration`. Inside
`ConverseGeneration` the retriever is a function (`Retriever`), not an interface: `hybridRetriever`. A second engine
means 1 new class in `src/implementations/bedrock/` and a switch in `compose.ts`. Nothing in `modules/` or `core/` changes.

**Boundary interfaces.** Each has 1 production implementation and 1 fake. A replacement is 1 new file plus 1 line in a
wiring file. `src/compose.ts` wires `CostGuard`, `FreshnessCheck`, `Grounding`, `NonAnswerCheck`,
`AuditLog`, `Feedback` and `ConversationStore`.

All interfaces live in `src/modules/interfaces/` and return `Result`:

| Interface | Method | Production implementation |
|---|---|---|
| `AnswerGeneration` | `generate(question, history)` → `Draft` (text, Evidence, retrieved sources) | `ConverseGeneration` |
| `CostGuard` | `authorizeAnswer()` → `Authorization`: checks the Spend stop and counts 1 question against the daily cap. Every fresh attempt uses 1 allowance | `DynamoCostGuard` |
| `FreshnessCheck` | `authorizeAnswering()` → the Content pause and the index age | `DynamoFreshnessCheck` |
| `Grounding` | `check(question, answerText, evidenceText)` | `GuardrailsGrounding` |
| `NonAnswerCheck` | the yes/no check on a grounded answer | `BedrockNonAnswerCheck` |
| `AuditLog` | `recordQuery(event)`: source IP, time, Question text, outcome, status, error kind | `CloudWatchAuditLog` |
| `Feedback` | stores 1 verdict per answer | `DynamoFeedback` |
| `ConversationStore` | `recent(sessionId)`, `save(sessionId, turns)` | `DynamoConversationStore` |

**Query Lambda settings.** `src/compose.ts` reads every setting through `readQuerySettings`. `contracts/query-settings.ts`
lists each variable with its context key, parser and default ([D-104](../decision-log.md#d-104)). The construct writes
them with `toQueryLambdaEnv`. There are 25 variables: 12 have their own context key, 4 follow from other context, and 9
are fixed by the stack.

| Kind | Settings | How to change |
|---|---|---|
| Context values | `DAILY_CAP` (`dailyCap`), `INDEX_WARN_AFTER_HOURS` (`indexWarnAfterHours`), `TRUSTED_ORIGINS` (`allowedOrigins`), `FRESHNESS_REQUIRED_SOURCES` (`gitlabProjects`, `confluenceSpaces`), `NUMBER_OF_RESULTS`, `RERANK_CANDIDATES`, `PASSAGES_TO_MODEL`, `SUPPRESS_DEPRECATED`, `MODEL_ARN`, `NON_ANSWER_CHECK_MODEL_ARN`, `NON_ANSWER_CHECK`, `GENERATION_TEMPERATURE`, `GENERATION_MAX_TOKENS`, `RERANKER_MODEL_ARN`, `GUARDRAIL_VERSION` (`groundingThreshold`), `IO_GUARDRAIL_VERSION` (`guardrailTier`), `API_PROTECTION` and its secret ARN (`apiProtection`) | A deploy with a context value |
| Fixed by the stack | `SYSTEM_STATE_TABLE_NAME`, `FEEDBACK_TABLE_NAME`, `CONVERSATION_TABLE_NAME`, `GUARDRAIL_ID`, `IO_GUARDRAIL_ID`, `AUDIT_LOG_GROUP`, `AUDIT_LOG_STREAM`, `VECTOR_INDEX_ARN`, `EMBEDDING_MODEL_ARN` | A code change in `infra/` |

Context `embeddingModelArn` sets the KB embedding model, not a Lambda variable. It cannot change in place.
`tests/architecture/env-contract.architecture.test.ts` checks that the Lambda reads no variable that infrastructure
cannot set.

**CDK extension points.** `IndexSource` takes `sources`: 1 `SyncBranch` per source (`sync-steps.ts`), with its name
and data source id. `ImportSource` takes 1 entry per source: `{source, importFn, cleanupFn, projectsOrSpaces, settings}`
(`infra/ingestion-stack.ts`). A source's fixed facts are 1 entry in `SOURCE_IMPORTS`. `INDEXED_PREFIXES`
(`infra/config.ts`) drives data-source creation, KB role grants and the seed path. A third source needs more than 1
array entry. The full checklist is in `ingestion/AGENTS.md`, "Adding a source". `StaticSiteConstruct` serves the docs site.

**Ingestion extension points.** `core/` depends only on interfaces, so the scope run works unchanged against fakes or the AWS SDK. A new
source is 1 `ScopeAdapter` (`list`, `read`) plus a wiring file in `handlers/` that calls `runImport`.
No source imports another (`ingestion/tests/source-isolation.test.ts`).

**Router extension points.** None. Every question takes the same steps ([D-212](../decision-log.md#d-212)).

**Fixed on purpose.** These are replacement operations, not configuration:

- the chunking settings (fixed at data-source creation);
- `nonFilterableMetadataKeys` (a change replaces the index);
- the embedding model (a change replaces the Knowledge Base);
- the region (`eu-west-1`, asserted per stack).

## 8. Known gaps

This section lists what the repository cannot prove or has not finished.

1. **Owner inputs are open.** The Evaluation runs through `/query`, but the real-corpus Evaluation set and the pass
   marks are owner inputs. The Deployer drafts the set after the first sync (`DEPLOYER.md` section 5, check 8; D-226,
   D-213). Destination acceptance is also open.
2. **Not provable from this repository.** These items need live AWS state:
   - whether the deployed stacks match this code;
   - the live endpoint IDs in `README.md` and the account number.
3. **Checked live, not from this repository.** The `project` cost-allocation tag is Active in the dev account's
   Billing console. `aws ce list-cost-allocation-tags` showed it, with `LastUpdatedDate` 2026-11-25T11:48:46Z
   (read 2026-11-25). Without it, the tag-filtered budgets (ADR-0018) protect nothing.
4. **The sync design is not in production.** It is deployed to dev only (D-265). Its dev mock acceptance passed all 12 checks on 2026-12-02 and 2026-12-03 (D-265) (see
   [The ingestion path, end to end](#the-ingestion-path-end-to-end)).
