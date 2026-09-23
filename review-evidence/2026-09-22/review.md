# RAG system: architecture and relocation review

Reviewed 22 September 2026 against commit `73a4189`. Scope: local source, CDK, runtime, ingestion, frontend, tests, deployment scripts, glossary, ADRs and current official documentation. Skills applied: `.codex/skills/improve-codebase-architecture` and `.codex/skills/codebase-design`, including an independent exploration. This is a review and deployment design; no AWS deployment or live account inspection was performed.

## Assessment

The project has a sensible serverless foundation and can be recreated in another AWS account without moving the old account's resources. Its strongest choices are the ingestion/retrieval split, a replayable S3 evidence spine, and retrieval and grounding behavior isolated behind tested interfaces. However, it is not yet a repeatable production installation. Configuration is dispersed, the production pipeline is absent, several important integrations need target-account proof, and the review found correctness gaps in cost enforcement and evidence freshness.

The other computer is a development/deployment workstation or a browser client. It does not need to run the retrieval engine continuously. AWS runs the backend after deployment. A different computer using the existing backend needs the correct URL and an allowlisted network; a different AWS account needs new infrastructure, new credentials/configuration, fresh indexing and a new client endpoint.

Repository deployment notes record legacy verification in June and S3 Vectors verification in July. Those are historical repository evidence, not confirmation of today's running resources. The intended production model is Haiku 4.5, while the latest recorded dev proof and deploy helper use Sonnet 4.5. Resolve the actual target-account model at deployment time.

## Architecture that the code implements

| Area | Implementation and ownership |
|---|---|
| Source sync plane | Python GitLab Markdown exporter and Confluence page/attachment exporter, each with Secrets Manager credentials. Source allowlists implement Source Eligibility. |
| S3 evidence spine | Private encrypted S3 bucket in `RagIngestionStack`: `gitlab/`, `confluence/`, `confluence-attachments/`, `ingestion-state/`, `bda-output/`. Only the first two prefixes are indexed. |
| Document processing | Bedrock Knowledge Base, type `VECTOR`, two S3 data sources, fixed 512-token chunks with 20% overlap, Titan Text Embeddings V2 with a 1024-dimensional float32 cosine S3 Vectors index. |
| Sync orchestration | When a source allowlist is configured: EventBridge rule at 03:00 UTC → Standard Step Functions → exporter → StartIngestionJob → poll. GitLab and Confluence run sequentially against the same Knowledge Base. Overall timeout: four hours. |
| Multimodal extraction | Separate 04:00 UTC EventBridge rule → 15-minute Python Lambda → Bedrock Data Automation → extracted Markdown in `confluence/` → StartIngestionJob. Enabled only with a BDA profile ARN. This is not a stage inside the main workflow. |
| Exact Match | GitLab ingestion writes an identifier-to-evidence DynamoDB table. Retrieval reads it across the stack dependency. Confluence does not populate this table. |
| Serving | `RagRetrievalStack`: API Gateway REST, IP resource policy, Query Lambda, DynamoDB cost and feedback tables, Bedrock Guardrail/version, CloudWatch audit, Budgets circuit breaker. |
| Retrieval | `RetrievalPort` has two production adapters. Target `S3VectorsRetrieval` uses Bedrock Retrieve or RetrieveAndGenerate. Legacy `BedrockRetrieval` uses Managed Knowledge Base retrieval, including bounded AgenticRetrieveStream. |
| Answering | Central `AnswerPolicy`: citation checks, grounding with ApplyGuardrail, and a separate Bedrock Converse answerability judge for generated answers on the target path. The judge is enabled by default and fails open on judge errors; grounding fails closed. |
| Live Context | Jira adapter exists in composition, selected only when all three `JIRA_*` settings exist. Current CDK does not supply these settings or provision Jira credentials. |
| Interaction | Same-origin query console at API Gateway `/`, optional standalone React app on CloudFront/private S3, and a Backstage plugin using a proxy. Query and feedback use JSON requests. |
| Operations | CloudWatch operational logs/alarms, SQS dead-letter queues for async exporter failures, shared OpsAlerts SNS, separate budget SNS → breaker Lambda → DynamoDB kill switch. |

The two target application stacks have a one-way deployment dependency: retrieval consumes the Knowledge Base identifier, exact table and OpsAlerts topic from ingestion. This improves lifecycle separation but does not make ingestion freely replaceable while retrieval imports its values. Resource replacement still needs a planned handover.

`buildApp()` always constructs legacy `RagStack` plus both target stacks. Docs and web stacks are added when their prebuilt directories exist. Therefore a bare synth is not a declaration of the intended production deployment. The successful local synthesis listed four stacks: legacy, ingestion, retrieval and docs. No configured sources were supplied in that invocation, so it did not create the main sync workflow. Old files in `cdk.out/` are not evidence of current app membership; use the assembly manifest.

No VPC, NAT gateway, ECS/EKS cluster, EC2 host, OpenSearch cluster, Cognito pool or document ACL mirror is provisioned by the target implementation. Source HTTP requests originate from Lambda outside a configured VPC. A private GitLab or Confluence host requiring corporate routing will need an explicit connectivity design; the existing Lambda setup does not inherit a laptop's VPN.

## Data flows

1. **GitLab evidence:** timer/manual execution → Step Functions → export Lambda → approved GitLab Markdown. The exporter compares source/content state, writes changed Markdown and metadata to S3, updates exact identifiers in DynamoDB and persists its Manifest outside indexed prefixes. Step Functions then requests and monitors indexing. Bedrock reads S3, chunks and embeds through Titan, and writes vectors to S3 Vectors.
2. **Confluence evidence:** the same workflow runs the Confluence exporter after the preceding source finishes indexing. Page text and sidecars go to `confluence/`; raw attachments go to `confluence-attachments/`. The latter are not directly indexed.
3. **Attachment evidence:** the separate extraction timer reads raw attachments, runs asynchronous BDA work while polling inside Lambda, writes extraction output and Markdown, checkpoints its Manifest and requests Confluence data-source indexing. Its timer does not establish completion ordering with the four-hour main workflow.
4. **Question:** client → API Gateway network policy → Query Lambda → QueryClassification. Exact queries read DynamoDB and can supplement with semantic evidence or optional Jira Live Context. Simple retrieval uses Retrieve. Generated-answer queries reserve budget then use RetrieveAndGenerate. The target's method name `agentic` is inherited from the shared interface; it does not make this implementation the legacy managed multi-hop loop. Query decomposition is optional and off by default.
5. **Response:** evidence and generated/exact text → AnswerPolicy → grounding and, where applicable, answerability judge → answer or Refusal → audit record → JSON response with resolved citations. A failed required audit prevents successful answer delivery.
6. **Feedback:** `/feedback` → the same Query Lambda dispatcher → feedback DynamoDB keyed by trace ID. This records a verdict; it does not automatically train a model or run an evaluation pipeline.
7. **Control:** delayed budget notification → separate SNS → circuit breaker → DynamoDB kill-switch item. Query authorization checks this table. Operational failures separately reach OpsAlerts; a subscriber must be configured and tested.

The chat-shaped UI sends `{text}` for each question. There is no implemented shared conversation history/session contract in the client. Multi-turn chat is a plan, not a capability to assume when integrating.

## Clean Architecture and clean code assessment

The right objective is that business rules remain understandable, testable and stable when transport, storage, source systems or account configuration change. The existing project already has much of this shape. Its next improvement should be stronger ownership of behavior and clearer contracts, rather than a wholesale folder reorganization.

### Dependency direction

| Clean Architecture role | Current location | Assessment |
|---|---|---|
| Domain concepts and values | `src/core/entities`, `errors`, `result` | AWS-free types give the inner model independence. Domain rules also live in application modules, which is reasonable for this workflow-oriented application. Moving every rule into an entity class would not itself improve the design. |
| Application use cases and policy | `src/modules/router`, `answering`, ingestion `sync.py` | Injected dependencies allow tests to exercise real application logic without AWS. Reservation/execution and evidence lifecycle guarantees need clearer ownership. |
| Application-owned external interfaces | `src/modules/ports`, Python Protocols | Correct dependency inversion: implementations depend on contracts expressed using project types. Small method counts are useful only when the behavioral contract is complete. |
| External adapters | `src/adapters`, Python AWS/HTTP adapters | SDK and external payload handling mostly stay here. Keep source-specific pagination, authentication and API formats out of use cases. |
| Composition and deployment | `src/compose.ts`, Python handlers, `infra/` | Concrete wiring belongs here. Destination-account validation should be concentrated here, before the application starts serving. |
| Presentation/transport | API Gateway Lambda adapter, frontend packages, parts of `modules/serving` | HTTP parsing is outside core, but the serving handler combines application audit orchestration with HTTP response mapping. This is a concrete separation opportunity. |

Source-code dependency direction should be **adapters → application contracts → domain**, with the composition root selecting concrete adapters. At runtime the application calls an injected adapter through a contract; runtime call arrows and source-code dependency arrows are different diagrams. Two AWS stacks describe deployment ownership, not the whole Clean Architecture.

The existing no-AWS fitness test is valuable but narrower than a full dependency rule: it rejects direct AWS imports, not every possible application-to-adapter or core-to-application dependency. The production imports inspected here did not show those reverse local dependencies. Add an appropriate dependency check when strengthening this rule; do not claim the current AWS check already guarantees every direction.

### Four changes that would improve the design

**1. Give one query use case ownership of the complete business transaction.** Today Router owns classification/retrieval/answering, `handleQuery` owns mandatory audit and HTTP status mapping, and the cost adapter owns reservation deduplication without owning work execution. The design needs a clear owner for “process this query under the budget and audit guarantees.” Keep the policy modules inside that use case; let a presenter or transport adapter map its outcome to HTTP. This does not require a class for each step or a new interface for every helper. Evidence: `src/modules/serving/handler.ts:42`, `:111`; `src/modules/router/router.ts:194`.

**2. Make a port's promise match its implementation.** `authorizeAgenticCall` names a legacy implementation strategy and implies that authorizing an execution accounts for that execution. The demonstrated duplicate-work behavior shows the promise is incomplete. Define retry and execution semantics before renaming the method. Likewise, the target retrieval adapter implements a path historically called agentic without being the legacy managed multi-hop loop. Use capability-accurate language in a later coordinated refactor; preserve existing contracts until callers and tests migrate. Keep the retrieval/generation combination allowed by ADR-0012 rather than introducing a speculative GenerationPort.

**3. Concentrate evidence integrity rules.** Source eligibility, deprecation, output ownership, Tombstones and Manifest recovery should produce consistent guarantees for exact and semantic Evidence. The exact writer/reader disagreement and the source-specific corruption policies show that these rules are currently distributed. Share the invariant and contract where it is truly the same; leave GitLab pagination, Confluence markup and BDA job mechanics in their source adapters. Do not build a universal ingestion framework merely because all three paths write S3 objects.

**4. Make deployment a validated composition concern.** A new account should change the reviewed configuration and selected credentials, while the use cases remain unchanged. Consolidate required settings, expected account, region and production safety checks. The composition root should reject incomplete production configuration before deployment or cold start. This gives deployment callers a smaller, safer interface without pushing account IDs or model ARNs into domain logic.

### Clean code priorities

- **Names describe behavior:** `synthesise()` currently selects the generated answer or first passage; it does not generally synthesize an answer. `authorizeAgenticCall` and some retrieval comments still describe the legacy engine. Fix names alongside semantics, rather than using renaming to conceal a contract mismatch.
- **Comments explain constraints:** preserve reasons for immutable index configuration, ordering, failure policy and logical-ID stability. Remove or update stale claims such as future-only adapters, unused `userId` commentary and old pricing assumptions. Historical review IDs and repeated ticket narratives belong in ADRs or change history when they obscure today's implementation.
- **Cohesion determines module size:** a longer function can be clear if it owns one workflow. Extract only behavior with a coherent responsibility or a justified seam. Pure forwarding helpers and one-method classes do not automatically improve clean code.
- **Error policy is explicit:** distinguish Refusal, transient degradation, permanent misconfiguration and corrupt state. Do not normalize corruption into an empty valid state. Preserve the project's typed Result convention in TypeScript and the documented failure behavior at Python orchestration boundaries.
- **Tests exercise promises:** retain the useful unit/fitness tests, but add use-case and adapter-contract tests for duplicate paid work, restart after partial writes, stale evidence removal and exact/semantic eligibility. A fake that returns richer Evidence than the production adapter hides defects rather than proving substitutability.
- **Avoid premature abstraction:** standard-library hashing in Router is not an urgent Clean Architecture violation. Inject clock/ID mechanisms only where determinism or real variation warrants the seam. Do not introduce a dependency-injection framework, generic repository or event bus without a concrete need.

Recommended sequence: fix the known behavior defects with regression coverage; clarify complete-query and evidence-lifecycle ownership; separate HTTP presentation from application audit orchestration; consolidate validated deployment configuration; then simplify names, comments and obsolete compatibility code. Remove legacy production adapters only at the already-agreed cutover gate. Application and infrastructure source remain unchanged in this review.

## Findings to resolve before production

### 1. High — wildcard CORS weakens the network-only access model

API Gateway accepts every browser origin, and Lambda responds with `Access-Control-Allow-Origin: *`. An employee on the allowlisted network can open an unrelated website whose JavaScript calls the public RAG endpoint and reads internal answers without credentials. The request still has the employee's allowed source IP. Restricting browser origins and using the Backstage proxy where appropriate can address this browser exposure without introducing per-user backend authentication. CORS is not a replacement for the IP policy.

Evidence: `infra/constructs/query-api-construct.ts:236`, `src/adapters/serving/lambda-handler.ts:37`. The exploit scenario is a code-grounded inference, not a live penetration test. [MDN wildcard behavior](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Access-Control-Allow-Origin).

### 2. High — repeated requests bypass counting of actual paid work

The cost adapter treats an existing idempotency key for the same question as authorized without incrementing the daily counter. Router then runs retrieval/generation again. Offline reproduction with the real Router and DynamoCostGuard, fake Dynamo responses, and `dailyCap=1` allowed three generation calls. The kill switch still takes precedence, but the cap is not a hard ceiling on model calls. Idempotency expiry also relies on item deletion rather than checking the stored TTL.

Either coalesce/replay the work associated with a reservation, or count each actual paid execution. Test duplicate, concurrent, failed and expired requests through the execution interface, counting downstream invocations.

Evidence: `src/modules/router/router.ts:194`, `src/adapters/dynamo/dynamo-cost-guard.ts:94` and `:126`. The answerability judge and grounding also incur work; a query reservation is not a dollar reservation. Ingestion and BDA are outside this query cap.

### 3. High — two Manifest failure modes preserve stale evidence

**Attachment text → no-text:** when a newer attachment produces terminal no-text, its Manifest entry loses the previous output key. Cleanup skips the still-present reference, leaving old Markdown and its sidecar behind. Offline reproduction also showed that subsequent source removal cannot delete that forgotten output.

**Corrupt GitLab Manifest:** corruption is treated as an empty Manifest. Existing source documents may be rewritten, but removed source documents and their exact rows cannot be rediscovered for deletion. Offline reproduction left both an old S3 document and its identifier row behind. Confluence already fails closed on corrupt state, demonstrating the inconsistent guarantee.

Evidence: `ingestion/attachment_extract/sync.py:132` and `:225`; `ingestion/gitlab_export/manifest.py:193`; compare `ingestion/confluence_export/sync.py:26`. Preserve deletion ownership through checkpoints and fail closed or explicitly reconcile corrupt state. Also recognize the normal delay between source deletion, export and successful vector re-indexing: the current architecture cannot promise immediate removal from retrieval.

### 4. High — Exact Match has weaker evidence and freshness rules

The production exact writer stores a document title/path as passage text; Router uses the first passage as the answer. A question about a configuration identifier can therefore return a document title rather than the requested explanation. Supplementary evidence does not synthesize a replacement answer, and answerability skips this path. Separately, deprecated documents are filtered in the semantic adapter but are still written and returned through Exact Match.

Evidence: `ingestion/gitlab_export/aws_adapters.py:49`, `src/modules/router/router.ts:54` and `:149`, `src/modules/answering/answer-policy.ts:86`, `ingestion/gitlab_export/manifest.py:60`, `src/adapters/dynamo/dynamo-exact-lookup.ts:93`. Treat meaningful/current Evidence as a cross-language contract and exercise the actual Python writer against the TypeScript reader. Include deprecated documents and identifier questions in the cutover spot check.

### 5. High — production deployment can silently use development defaults

Only `env === 'prod'` enables production retention and termination protection. Missing/incorrect context falls back to dev. Model ARN can be omitted at synthesis but then causes the target Lambda to fail at cold start; missing CIDRs restore the closed placeholder. Sources, model and API configuration must be repeated on every deployment. The web deployment script explicitly passes `env=dev` and skips approval; it must not be reused against a production profile unchanged.

There is no expected-account assertion, persistent validated environment specification, or implemented production CI job. The pipeline's commented bake-off wording predates ADR-0017. Use an account-bound deployment configuration, early validation, explicit stack selection and a reviewed GitLab CI diff/manual deployment gate. Do not deploy legacy `RagStack` to a fresh production account.

Evidence: `infra/app.ts:199`, `infra/retrieval-stack.ts:38`, `scripts/deploy-dev.sh`, `scripts/deploy-web.sh:60`, `.gitlab-ci.yml`.

### 6. Medium — the monetary backstop needs billing proof

The budget correctly scopes `user:project$rag-system`, but activating the cost-allocation tag alone does not prove that generation spend receives that tag. The helper selects a system inference profile; this app does not provision a tagged application inference profile. AWS documents application profiles for inference cost attribution. Validate that actual Bedrock generation, judge, embedding, BDA and other costs appear in the chosen budget scope. A tagged application profile is a candidate for generation attribution, subject to target-path IAM and runtime verification. Preserve ADR-0018's project filter unless an explicit new decision changes it.

AWS Budgets updates up to three times daily, typically 8–12 hours apart. It is a delayed backstop, not a hard $50 stop. The breaker stops query authorization, not ingestion/BDA scheduling or already running model work. [AWS inference profiles](https://docs.aws.amazon.com/bedrock/latest/userguide/inference-profiles.html), [AWS Budgets timing](https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-managing-costs.html).

Evidence: `infra/constructs/cost-control-construct.ts:83`, `infra/config.ts:10`, `scripts/deploy-dev.sh`. Budget coverage is unproven here, not asserted to be definitely absent in the live account.

### 7. Medium — scheduled extraction is not ordered with source sync

The 03:00 workflow may run for four hours, while extraction starts independently at 04:00. These can overlap and request indexing against the same Knowledge Base. Conflict handling attaches to an existing job but does not establish that it indexed all newly exported content. A successful job status alone is also insufficient for per-document success; existing vended-log alarms help but need subscribers and live proof. Consider including extraction and its final indexing in one ordered lifecycle, retaining checkpoints and execution time limits. Test overlap, partial indexing and timeout paths. The current failure metric alarm is not an explicit execution-timeout alarm.

Evidence: `infra/constructs/sync-workflow-construct.ts:81`, `:155`; `infra/constructs/attachment-extract-construct.ts:68`; `infra/constructs/s3-vectors-kb-construct.ts` logging delivery.

### 8. Medium — new-account runtime and integration readiness

CDK selects Node.js 20 for Query, UI, breaker and legacy helpers. AWS currently lists Node.js 20 as deprecated since 30 April 2026, with new-function creation blocked from 1 February 2027 and updates blocked from 3 March 2027. It is not already creation-blocked today, but upgrade and validate a supported runtime before a new production installation. Python exporters use 3.12 and runtime-bundled boto3; the local boto3 pin does not pin the deployed BDA SDK. [AWS Lambda runtime schedule](https://docs.aws.amazon.com/lambda/latest/dg/lambda-runtimes.html).

Jira is application-wired but not deployment-wired. Backstage is isolated from frontend workspaces and requires a real host integration test. Browser-based standalone deployment must bake in the new account's URL; the fallback is `http://localhost:3000`, not a local backend provided by this repository.

### 9. Medium — retention, hosting and observability claims need precision

Production RETAIN protects resources during removal/replacement. It is not version history, point-in-time recovery or a tested restoration process. Corpus S3 versioning and DynamoDB PITR are not configured. Decide and test recovery objectives, particularly for Manifests and feedback, which are not all reconstructible from current source content.

CloudFront viewers are public in the optional docs/web construct; OAC protects the S3 origin, not the audience of the distribution. Publishing internal architecture docs requires a separate audience decision. The API-served query console does inherit the API IP gate. CloudWatch audit is retained for a year but is not WORM storage. The context-usage percentage is derived from returned cited passages, not all retrieved context, and some empty-evidence refusals lose adapter trace diagnostics.

Evidence: `infra/constructs/static-site-construct.ts:53`, `infra/ingestion-stack.ts:60`, `infra/retrieval-stack.ts:52`, `src/modules/serving/handler.ts:124`, `src/modules/answering/answer-policy.ts:65`.

## Moving to another computer

Use a fresh clone of the **rag-system repository itself** at the reviewed revision. The surrounding AI Projects directory is not required to run the application. Local skill folders are agent tooling, not runtime dependencies.

Install Git, a tested Node version compatible with the lockfiles (CI currently declares Node 24), Python 3.12 for ingestion parity and AWS CLI v2. Use the repository-pinned CDK through npm. Bash is used by deployment helpers; on Windows use WSL or an equivalent supported shell. Current ingestion packaging does not require Docker. If private source hosts are involved, establish how AWS—not just the workstation—can reach them.

Recreate dependencies and virtual environments; do not copy `node_modules/`, `.venv*`, `cdk.out/`, `site/` or frontend `dist/`. This review found an actual copied-environment failure: `.venv-docs` pointed at an old machine path/interpreter, and its `mkdocs` launcher was unusable. The frontend's installed dependency state also lacked declared React types and the Vite plugin. That is not proof that a clean lockfile install fails.

Suggested clean-machine validation order, from the repository root:

```bash
npm ci
npm run check
python3.12 -m unittest discover -s ingestion/tests -t ingestion
python3.12 -m venv .venv-docs
.venv-docs/bin/python -m pip install -r requirements-docs.txt
.venv-docs/bin/python -m mkdocs build --clean --strict
cd frontend
npm ci
npm run -w @rag/chat-core build
npm run -w @rag/chat-ui build
npm run typecheck
npm test
```

Build shared frontend packages before consumers because their package exports point to `dist/`. Then build standalone with `VITE_RAG_API_BASE_URL` set to the actual new endpoint. The Backstage package is a separate installation with its own lockfile and `file:../rag-chat-core`; a portable published package must replace that local dependency appropriately. Do not assume copying only the Backstage folder is sufficient.

Configure a named AWS SSO/profile and confirm `aws sts get-caller-identity`. Do not copy the old user's AWS credentials or source tokens from their computer. A new computer accessing the old deployment normally needs no infrastructure redeploy: use the existing endpoint and approved VPN/egress network.

## Moving to another AWS account

### Configuration inventory

| Recreate/resolve in the destination | Why |
|---|---|
| Account ID, profile/CI role, eu-west-1 bootstrap | CDK resolves account from credentials; environment name alone does not select it. |
| Generation inference profile ARN and effective permissions | ARN, model entitlement, quotas and SCP routing permissions must be proven in the destination. |
| CIDRs or Backstage proxy egress | Old laptop/office ranges may not apply. Private/public IP confusion causes 403s. |
| GitLab URL, project allowlist, fresh service token | Source content and source authentication are separate from AWS authentication. |
| Confluence URL, space allowlist, service email/token | Same rule; source owners must approve employee-wide access. |
| BDA profile/project and access, if enabled | Cross-account ARNs must not be copied blindly. Extraction remains off without configuration. |
| Jira settings/secret and CDK wiring, if required | Adapter support alone does not enable it in the destination. |
| Budget tag activation, billing attribution, alert recipients | These are not fully established by deploying the two stacks. |
| API URL, frontend build value, proxy target, optional domain/TLS | New stacks produce new endpoints and distributions. |
| Query cap, grounding threshold, top-k and feature flags | Persist the chosen configuration so a later deployment cannot revert it. |

Do not transplant Knowledge Base IDs, table names, bucket names, Guardrail IDs, Secrets Manager ARNs, CloudFormation exports or build artifacts from the old account. CDK should create destination resources and wire their identifiers. Region remains eu-west-1 by repository policy. `eu.` inference profiles can process model requests elsewhere in the EU geography, so resource region is not a guarantee of strictly Ireland-only processing; inspect profile destinations and organization policies. [AWS profile permissions](https://docs.aws.amazon.com/bedrock/latest/userguide/inference-profiles-support.html).

### Ordered deployment design

1. **Prepare and validate.** Resolve the high findings, upgrade the Lambda runtime, create one reviewed destination configuration, and run clean-machine validation. Preserve the decided S3 Vectors architecture; a new account does not require introducing Kubernetes or a self-managed vector database.
2. **Establish destination access.** Use SSO for local investigation and short-lived CI role credentials for production. Restrict CI trust to the intended repository/environment. Assert the expected account and region before every diff/deploy. Bootstrap the destination account/region once. [CDK bootstrap](https://docs.aws.amazon.com/cdk/v2/guide/bootstrapping-env.html).
3. **Prove model prerequisites.** Discover the actual profile, check model quotas and cross-region permissions, and invoke representative target operations. Current Bedrock commercial model access uses automatic access with required permissions; Anthropic additionally requires first-time-use details. Older instructions to simply toggle all models in a model-access screen are incomplete. Handle Marketplace onboarding with an authorized setup identity rather than expanding Query Lambda's role. [AWS model access](https://docs.aws.amazon.com/bedrock/latest/userguide/model-access.html).
4. **Deploy the target stacks through CI.** Produce and retain a diff using the same immutable revision and configuration as deployment. Manual approval then deploys only `RagIngestionStack` and `RagRetrievalStack` with `env=prod`. The existing pipeline must be implemented first. Do not use `--all`, the legacy stack, or the dev web helper for this production deployment.
5. **Populate fresh source secrets and enable sources deliberately.** CDK creates Secret resources, not valid source credentials. Avoid a scheduled run racing credential population. A two-phase installation can initially leave allowlists empty, populate Secrets Manager, then deploy the full reviewed source configuration. Prod does not auto-seed the sample corpus.
6. **Build destination evidence.** Prefer re-exporting approved sources into the new account, rebuilding exact rows and re-embedding into the new Knowledge Base. Do not copy only S3 vectors or only Manifests. If historical evidence must be preserved, migrate an explicitly frozen corpus/state snapshot and rebuild/verify derived indexes; source paths and account-specific attribution need review.
7. **Prove readiness.** Run source export and deletion/restart scenarios, monitor per-document indexing outcomes, test BDA if enabled, and exercise exact/semantic/generated/refusal responses, citations, network denies, concurrency, cap, kill switch, audit and feedback. Subscribe and confirm alert delivery. Verify billing coverage after usage appears.
8. **Integrate the chosen client.** Use the new API output directly, build the SPA with it, or configure the Backstage proxy. Optionally deploy `RagWebStack` from CI after assets exist, with production configuration. The separate docs stack is optional and its viewer audience needs review.
9. **Cut over and preserve rollback.** Compare roughly 30 representative questions on the same frozen content, per ADR-0017, and record owner go/no-go. Switch the client endpoint, observe a soak period and keep the old endpoint/configuration available for rollback. Delete the legacy dev path only after the authorized cutover gate. Formal evaluation remains a separate gate for org-wide rollout.

Example destination CI command shape below is a design template, not an executed deployment. `MODEL_ARN`, `ALLOWED_CIDRS`, source lists and the expected account must come from the reviewed environment configuration. Secrets must not be passed through CDK context.

```bash
# In the destination GitLab CI job, after credentials/account assertion:
CTX=(--context env=prod
     --context "modelArn=$MODEL_ARN"
     --context "allowedCidrs=$ALLOWED_CIDRS"
     --context "gitlabBaseUrl=$GITLAB_BASE_URL"
     --context "gitlabProjects=$GITLAB_PROJECTS"
     --context "confluenceBaseUrl=$CONFLUENCE_BASE_URL"
     --context "confluenceSpaces=$CONFLUENCE_SPACES")
npx cdk diff RagIngestionStack RagRetrievalStack "${CTX[@]}"
# Separate manual approval after reviewing the captured diff:
npx cdk deploy RagIngestionStack RagRetrievalStack "${CTX[@]}"
```

For CI, configure CDK approval handling consistently with the manual deployment gate so it does not wait for an interactive prompt. Use the same explicit settings on every redeploy, including optional BDA and retrieval settings when enabled.

### Integration choices

| Client | Destination wiring | Network/access consequence |
|---|---|---|
| Built-in console | Open destination API stage `/` | Browser must exit through allowed IP. Simplest initial proof. |
| Standalone React | Build shared packages, then SPA with destination `VITE_RAG_API_BASE_URL`; deploy optional web stack | CloudFront serves static files, while browser calls API Gateway directly. Allowlist browser/VPN egress, not CloudFront edges. |
| Backstage | Install/build plugin and shared core, register route, configure authenticated `/rag` proxy target | API Gateway sees Backstage server egress. Allowlist stable proxy egress. Test backend proxy credentials, not only page login. |
| Another application | POST JSON `{ "text": "..." }` to `/query`; optional `x-idempotency-key`; render answer/refusal/citations and errors | No AWS keys belong in frontend code. Access is IP-based. Current idempotency bug must be resolved before relying on retries. |

Backstage configuration should explicitly require proxy credentials according to the host version. Its identity gate does not create per-user audit or document permissions in the RAG backend. Verify routing when frontend and backend are on different hosts: the current relative `/api/proxy/rag` default assumes that URL is routed to the backend. [Backstage proxy configuration](https://backstage.io/docs/plugins/proxying/).

## Architecture deepening candidates

### Strong — Manifest and Tombstone lifecycle

**Files:** GitLab Manifest/sync, Confluence sync, attachment sync. **Problem:** corruption rules, output ownership, checkpoints and cleanup are distributed across source modules. **Solution:** concentrate these invariants into a coherent lifecycle implementation, with source adapters supplying source-specific evidence. **Benefits:** locality for recovery fixes and leverage across three source paths. Tests cross the sync interface and cover deletion, no-text, corrupt state, crash/restart and replay. **Deletion test:** this behavior earns its keep; deleting it spreads complexity into callers. Deepen its ownership rather than add a forwarding module.

Before: source module → separate plan/write/checkpoint/delete knowledge. After: source adapter → lifecycle module containing these guarantees. This is the top architecture recommendation because silently stale Evidence can survive an apparently successful sync. Immediate CORS and cap fixes remain launch priorities.

### Strong — paid query execution

**Files:** Router, CostGuard adapter, serving idempotency handling. **Problem:** reservation and actual paid execution have separate ownership. **Solution:** make execution identity, reservation and retry/replay semantics one coherent module. **Benefits:** locality for concurrency and expiry decisions, leverage for callers that can safely retry. **Deletion test:** removing CostGuard would duplicate atomic budget/kill-switch knowledge; preserve it and deepen the execution seam. Tests should count downstream calls, not just inspect Dynamo command shapes.

Before: request → authorize key → independent paid call. After: request → execution module owning reservation and work identity → paid adapter.

### Strong — Exact Match Evidence

**Files:** Python identifier planner/writer, TypeScript classifier/exact reader/Router. **Problem:** the seam exposes a row whose callers assume it contains current, answerable Evidence. **Solution:** own passage content, eligibility/deprecation and identifier semantics together and verify with a shared cross-language fixture. **Benefits:** locality of the evidence contract and leverage for every Exact Match query. **Deletion test:** removing tiny converters saves little; removing Exact Match forces callers to relearn important domain rules. Preserve the module and improve its depth.

Before: Python row assumptions → Dynamo row → TypeScript answer assumptions. After: one Evidence contract tested through both production adapters. Preserve `RetrievalPort`: two production adapters justify this real seam. No new interface signatures or architecture decisions are proposed in this review.

## Validation and limits

| Check | Result in this review |
|---|---|
| Backend TypeScript, ESLint, Mermaid lint | Passed via `npm run check` before synthesis. |
| Backend tests | 28 files passed, 227 tests passed, 1 todo. |
| CDK synthesis | Initially blocked by sandbox IPC; rerun outside sandbox succeeded. No deployment performed. |
| Python ingestion | 115 tests passed. |
| Offline defect reproductions | Confirmed repeated paid work, attachment stale output, corrupt-Manifest stale output using production logic and fake external systems. |
| Frontend typecheck | Failed in existing local installation: missing declared React types, package dist references and Vite plugin. Subsequent chained frontend tests did not run. Fresh install/build has not been proven. |
| Strict documentation build | Blocked by a broken relocated `.venv-docs` interpreter path; system Python has no MkDocs. No documentation source was changed. |
| Live AWS / source systems | Not inspected or called. Destination model access, IAM, billing, network reachability, BDA and full sync remain to prove. |

Current AWS documentation disagrees on the S3 Vectors Knowledge Base metadata allowance: the Bedrock prerequisite page still states 1 KB/35 custom keys, while S3 limits and an AWS integration article describe 2 KB filterable / 40 KB total / 50 keys. Repository D-25 records a live 2048-byte filterable error and its correction. Distinguish underlying S3 limits from Bedrock integration limits; preserve the observed non-filterable-key configuration and test actual sidecars in the target account rather than treating either statement as universally settled. [Bedrock prerequisites](https://docs.aws.amazon.com/bedrock/latest/userguide/knowledge-base-setup.html), [S3 limits](https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors-limitations.html), [AWS integration article](https://aws.amazon.com/blogs/machine-learning/building-cost-effective-rag-applications-with-amazon-bedrock-knowledge-bases-and-amazon-s3-vectors/).

The source/ADR baseline is semantic-only retrieval and no in-region reranker; this review did not independently establish today's complete regional reranker catalogue. The code does not configure hybrid retrieval or a reranker. Do not turn an old availability statement into a new deployment guarantee.

No application source or infrastructure source was edited. Existing untracked `.claude/` content was left untouched. The architecture report and diagrams are separate review artifacts.
