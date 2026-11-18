# Technical fact-check: architecture review 2026-11

Date: 2026-11-18. Scope: `.scratch/architecture-review-2026-11/spec.md`, `deployer-questions.md`, `issues/*.md` (58 tickets). pnpm/npm/Corepack details are out of scope. No repo file was changed. Paths below are relative to `.scratch/architecture-review-2026-11/` unless they start with `src/`, `infra/`, `ingestion/`, etc.

Method: 5 repo checks (each claim grepped and opened at the line) and 3 doc checks (official AWS, GitLab, Atlassian, Claude Code and Backstage pages). I re-checked the highest-impact items by hand (grounding limit, GitLab rate limits, `.scratch` tracking, `requirements-docs.txt`, daily budget default).

Totals: 10 high-impact errors, about 20 lower-impact errors or imprecisions, all other claims verified.

---

## 1. High-impact errors (fix before the build)

### H1. Grounding source limit is 50,000 characters in eu-west-1, not 100,000
- Where: `spec.md:154`, `issues/15-guardrails-standard-tier-and-input-filters.md:9`.
- Claim: "query 1,000, source 100,000, response 5,000 characters".
- True: the prose page says 100,000, but the service quota says "Contextual grounding source length in text units: us-east-1: 100, us-west-2: 100, Each of the other supported Regions: 50. Adjustable: No." https://docs.aws.amazon.com/general/latest/gr/bedrock.html . The code already uses this: `src/adapters/bedrock/guardrails-grounding.ts:77-78` `// 50 text units x 1,000 chars - the eu-west-1 ceiling, NOT the 100,000 the prose page quotes` / `GROUNDING_SOURCE_MAX_CHARS = 50_000`.
- Also: the clamp already exists and is tested (`guardrails-grounding.ts:116-118`, `guardrails-grounding.test.ts:163`), so ticket 15's "a Query over 1,000 characters is handled by a tested rule" is not new work.
- Fix: "source 50,000 in eu-west-1 (50 text units, service quota; the 100,000 on the prose page applies to us-east-1/us-west-2). The ApplyGuardrail call already clamps all 3 inputs (`guardrails-grounding.ts:116-118`); the new rule covers only the input-filter guardrail on RetrieveAndGenerate."

### H2. Tag-based anomaly monitor cannot be created in a member account
- Where: `issues/04-monthly-budget-alerts-and-anomaly-detection.md:9`, `spec.md:140`.
- Claim: "Add a Cost Anomaly Detection monitor on the `project` tag".
- True: "Cost monitors for linked accounts, cost allocation tags, and cost categories can only be created in the management account." https://docs.aws.amazon.com/cost-management/latest/userguide/getting-started-ad.html
- Fix: "If the target is a member account (deployer question 7), use an AWS-services monitor (`MonitorType: DIMENSIONAL`, `MonitorDimension: SERVICE`), or ask the management account for the tag monitor. Make it a config switch."

### H3. Ticket 01's EU check rejects or cannot resolve the reranker and guardrail profile
- Where: `issues/01-tag-model-spend-and-eu-destination-check.md:9`, `spec.md:139`, `issues/15:9`.
- Claim: every model, guardrail-profile and reranker ARN is resolved; "a foundation-model ARN must be in eu-west-1".
- True: `GetInferenceProfile` accepts only `inference-profile`/`application-inference-profile` ARNs (https://docs.aws.amazon.com/bedrock/latest/APIReference/API_GetInferenceProfile.html), so it cannot resolve `guardrail-profile/eu.guardrail.v1:0`. Guardrail-profile destinations are a static doc table (eu-west-1 source: eu-central-1, eu-west-1, eu-west-3, eu-north-1; https://docs.aws.amazon.com/bedrock/latest/userguide/guardrails-cross-region-support.html). Rerank is in eu-central-1 only (https://docs.aws.amazon.com/bedrock/latest/userguide/rerank-supported.html), so "foundation-model ARN must be in eu-west-1" rejects it.
- Fix: "Guardrail profile is checked against a documented constant (with doc URL), not `GetInferenceProfile`. Foundation-model ARNs must be in eu-west-1, except reranker ARNs, which must be in an allowed EU Region."

### H4. Preflight model check can fail on a working profile-only model
- Where: `issues/00d-deploy-preflight.md:9`.
- Claim: `get-foundation-model-availability` must show the Region "available".
- True: field names are real (`authorizationStatus`, `entitlementAvailability`, `regionAvailability`, `agreementAvailability.status`; https://docs.aws.amazon.com/bedrock/latest/userguide/model-access.html). But Claude Haiku 5.5 is In-Region "not-supported" in every EU Region and runs only through `eu.`/`global.` profiles (https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-anthropic-claude-haiku-5-5.html). The docs do not say what `regionAvailability` returns then.
- Fix: "Require `authorizationStatus=AUTHORIZED`, `entitlementAvailability=AVAILABLE`, `agreementAvailability.status=AVAILABLE`; report `regionAvailability` but do not fail on it for profile-only models."

### H5. "RetrieveAndGenerate cannot call a reranker in another Region" is unverifiable
- Where: `spec.md:143`, `issues/21-retrieval-accuracy-decision.md:9`, `issues/16-converse-generation-experiment.md:22`.
- True: RetrieveAndGenerate supports `rerankingConfiguration` (https://docs.aws.amazon.com/bedrock/latest/userguide/kb-test-retrieve-generate.html). The reranker `modelArn` pattern carries a Region (https://docs.aws.amazon.com/bedrock/latest/APIReference/API_agent-runtime_VectorSearchBedrockRerankingModelConfiguration.html). No page allows or forbids a cross-Region reranker.
- Fix: "No reranker in eu-west-1; whether RetrieveAndGenerate accepts an eu-central-1 reranker ARN is unverified. Test once in dev before choosing the Converse-only path." In 16, "only path" becomes "the documented path".

### H6. `.scratch/` is not tracked, so a fresh clone has no spec or tickets
- Where: `issues/00f-verified-dev-deploy-new-account.md:12` ("Fresh clone … shows the spec, all tickets and the plan"); `AGENTS.md:8` points agents at `.scratch/`.
- True: `git ls-files .scratch` returns nothing. No ticket commits it.
- Fix: add to 00a or 00f: "commit `.scratch/architecture-review-2026-11/` (spec, issues, reports, deployer-questions) together with the plan".

### H7. Ticket 52 says `none` is today's behaviour
- Where: `issues/52-api-protection-mode.md:9`.
- True: today the API has a resource-policy IP allowlist (`infra/constructs/query-api-construct.ts:274-289`, `NotIpAddress: { 'aws:SourceIp': props.allowedCidrs }`).
- Fix: "`none` (the behaviour after ticket 11 removes the IP allowlist)".

### H8. Ticket 52 lists an API key as a protection mode
- Where: `issues/52:9`, option (d).
- True: "Don't use API keys for authentication or authorization to control access to your APIs." https://docs.aws.amazon.com/apigateway/latest/developerguide/api-gateway-api-usage-plans.html
- Fix: append "(not an access control per AWS; only together with another mode)".

### H9. Ticket 49 transaction design is ambiguous on a DynamoDB rule
- Where: `issues/49-source-record-owner.md:9` ("checking that `lock#` is still owned…, writing `source#` and deleting `lock#`").
- True: "no two actions can target the same item. For example, you cannot both `ConditionCheck` and `Update` the same item." https://docs.aws.amazon.com/amazondynamodb/latest/APIReference/API_TransactWriteItems.html
- Fix: "one `TransactWriteItems`: `Put` `source#` and `Delete` `lock#` with `ConditionExpression` owner = :owner (no separate `ConditionCheck` on `lock#`)".

### H10. Ticket 12 deletes a test that ticket 03 uses as its pattern
- Where: `issues/03-generation-temperature-and-max-tokens.md:18` vs `issues/12-eval-judge-schedule-and-end-to-end.md:9,14`.
- True: "the retrieval-parameters contract" is 3 files, including `src/adapters/bedrock/retrieval-parameters.contract.test.ts`, which also asserts the ADR-0010 deprecation filter on both retrieval modes (header lines 8-10). Deleting it conflicts with 12's "no test is weakened".
- Fix in 12: "move the deprecation-filter assertions to the adapter test before deleting the contract". Fix in 03: name the adapter test as the seam.

---

## 2. Lower-impact errors and imprecisions

### Repo claims
| Where | Claim | True (evidence) | Minimal fix |
|---|---|---|---|
| `spec.md:168`, `issues/18:39` | "sync-workflow fitness" test | No such test. `tests/fitness/` has `sync-alarms.fitness.test.ts`, `sync-cadence.fitness.test.ts`. | "sync-alarms / sync-cadence fitness tests" |
| `spec.md:170` | `query-response` and `source-record` contract tests on TS and Python side | `contracts/` holds `query-response` and `retrieval-parameters` only. `source-record` is created by 49. Query-response has TS tests only (`tests/fitness/query-response-contract.fitness.test.ts`, `frontend/packages/rag-chat-core/test/contract.test.ts`). | "query-response contract tests (TS); source-record contract tests on both sides once 49 adds them" |
| `issues/43:15` | `query-response.contract.json` pinned by "TS and Python contract tests" | Same as above; no Python reader. | "(backend fitness test and `rag-chat-core` contract test)" |
| `spec.md:28` | "no trace of what was retrieved" | Audit record already has `citedUris`, `contextUsagePercent` (`src/modules/ports/audit-log-port.ts:50-53`). | "the audit record lists only cited URIs, not what was retrieved or its scores" |
| `issues/00c:9,15` | Python docs install "not written down"; add a pinned docs requirements file | `requirements-docs.txt` exists, tracked, with ranges (`mkdocs>=1.6,<2` …); CI uses it (`.gitlab-ci.yml:60`). | "`requirements-docs.txt` exists with ranges; pin exact versions and document the local install" |
| `issues/00b:9` | allow list "for the commands in AGENTS.md (… `cdk synth`, `cdk diff`)" | AGENTS.md Commands (`AGENTS.md:55-65`) has no `cdk synth`/`cdk diff`. | "the commands in AGENTS.md plus `cdk synth` and `cdk diff`" |
| `issues/00b:9` vs `:13` | Hook blocks only `cdk deploy`/`deploy:production`, but test expects hook to block `pnpm run deploy` | Internal inconsistency. | Hook also matches `run deploy`, or the test expects the deny rule to block it |
| `issues/00d:9` | "new context `expectedAccountId`" | Already a production-config root key (`infra/deployment-config.ts:12,100`), checked in `scripts/deploy-production.ts:61`. | "new dev CDK context `expectedAccountId`, same meaning as the production key" |
| `issues/00e:9` | "the model profile id" listed as CDK context | It is env var `MODEL_PROFILE_ID` in `scripts/deploy-dev.sh`. | "the model profile id (`MODEL_PROFILE_ID`)" |
| `issues/04:9` | daily budget "becomes ~$20" | Default today is $50 and not a context key (`infra/constructs/cost-control-construct.ts:156`, `props.dailyBudgetUsd ?? 50`). | "change the daily budget from $50 to ~$20 and make it config" |
| `issues/13:12` | `eval/bars.json` has PLACEHOLDER values | Bars are numbers; "PLACEHOLDER" is only in the `note` field (`eval/bars.json:2`). | "the `note` no longer says PLACEHOLDER and each bar comes from a measured run" |
| `issues/18:11`, `issues/34` | GitLab token scope `read_api` | Ticket is right; infra secret descriptions still say `read_repository` (`infra/ingestion-stack.ts:122`, `infra/app.ts:162`). | Add "update those descriptions" |
| `issues/19:13,18,21` | `backstage:check` at root; packages `rag-chat-core`/`rag-chat-ui` | Script is in `frontend/package.json:15`; package names are `@rag/chat-core`, `@rag/chat-ui`. | Say "in `frontend/`" and use package names |
| `issues/32:9` | "invariant 9 / invariant 12" in AGENTS.md | These are CLAUDE.md invariants (`CLAUDE.md:48,51`). AGENTS.md rule 9 is "Tests are author-owned"; the allowlist rule is AGENTS.md rule 8. The 2048 B claim is at `CLAUDE.md:37,113` and `docs/system/architecture.md:295`, not AGENTS.md. | Point at the right files; note 00a moves CLAUDE.md content first |
| `issues/37:9,12` | "No Jira code … remains (grep test)" | `jira-key` identifier kind stays (`ingestion/gitlab_export/models.py:16`), plus `infra/ui/index.html:234`, `CONTEXT.md`. | "grep targets the live tier only (`LiveDataPort`, `JiraLiveData`, `liveDegraded`, `live/`, `JIRA_`)" |
| `issues/27:9` | each source has its own store port | GitLab has its own text `ObjectStore` (`gitlab_export/ports.py:33`); Confluence uses the shared bytes port (`common/ports.py:24`). | "two store port shapes" |
| `issues/47:9` | `Evidence.generatedAnswer` at `retrieval-port.ts:20-39` | Declared at `src/core/entities/entities.ts:80,89`; the port file only mentions it. | Cite `entities.ts:80-89` |
| `issues/48:9` | handler calls `classify()` again (`handler.ts:187, 230`) | Lines right, but only on the unexpected-error and deadline paths. | "on the timeout and unexpected-error paths" |
| `issues/43:9` | "'EU-WEST-1' as Jira keys" | Regex `/\b[A-Z][A-Z0-9]+-\d+\b/` (`classifier.ts:11`) extracts `WEST-1`. Routing claim still true. | "(matched as the Jira key `WEST-1`)" |
| `issues/45:9,12,21` | "the retrieval adapter" (singular) | Guardrail is passed to both `S3VectorsRetrieval` (`compose.ts:154`) and legacy `BedrockRetrieval` (`compose.ts:168`). | "the S3 Vectors adapter (and the legacy one until 25)" |
| `issues/49:9` | "TypeScript reads them" (`lock#`, `source#`, `pause`) | `dynamo-freshness-gate.ts:56` reads `pause` and `source#` only; `scripts/freshness-control.ts:56-60` writes `pause`. | Say exactly that |
| `issues/34:9` | Confluence scoped token with `read:page:confluence`, `read:space:confluence` | Client calls v1 `/wiki/rest/api/content` on the site URL with Basic auth (`confluence_client.py:63,96`). Scoped tokens need `api.atlassian.com` URLs. | Make 34 depend on 18's v2 move, or say "change the client base URL" |
| `deployer-questions.md:11` | REST API with `POST /query`, `POST /feedback` | Also `GET /` from a 2nd Lambda (`query-api-construct.ts:349`). Optional. | Add "(plus a `GET /` console page)" |

### External claims
| Where | Claim | True (evidence) | Minimal fix |
|---|---|---|---|
| `issues/18:42` | GitLab "raw files 300/min per project" | Files API used by the ticket: "Repository files API requests (`GET /api/v4/projects/:id/repository/files/*`) for an IP address and file path: 500 requests each minute". 300/min is "Raw endpoint traffic". Plan-based limits "are proposed … planned to take effect in January 2027". https://docs.gitlab.com/user/gitlab_com/rate_limits/ | "repository files API 500/min per IP and file path; plan-based limits planned for Jan 2027" |
| `issues/18:15` | fall back to full walk on any non-200 compare | Compare can return 503 with `Retry-After` while computing (https://docs.gitlab.com/api/repositories/). | "5xx/429 goes through ticket 06 retries first" |
| `issues/00a:9`, `spec.md:31` | "Claude Code reads CLAUDE.md, not AGENTS.md" | "By default, Claude reads `AGENTS.md` only when you have no `CLAUDE.md` in your working directory or above it." https://code.claude.com/docs/en/memory (00a:21 and spec.md:161 already say this correctly) | "reads CLAUDE.md instead of AGENTS.md when a CLAUDE.md exists" |
| `issues/04:21`, `spec.md:140` | "Budgets data updates at least once a day" | "updated up to three times a day … typically 8–12 hours after the previous update." https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-managing-costs.html | Use the doc wording |
| `issues/04:21`, `spec.md:140` | API Gateway throttling is a real-time limit | "applied on a best-effort basis … targets rather than guaranteed request ceilings." https://docs.aws.amazon.com/apigateway/latest/developerguide/api-gateway-request-throttling.html | "throttling (best effort) … the daily cap is the hard limit" |
| `issues/04:9` | FORECASTED 100% alert, no caveat | Forecasts need about 5 weeks of usage data (budgets best-practices page; found by search, not fetched). | Note the alert is silent for ~5 weeks in a new account |
| `issues/04:9` | anomaly "alert subscription above $10" | `Threshold` is deprecated; use `ThresholdExpression`. SNS only with `IMMEDIATE`. https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-ce-anomalysubscription.html . Topic policy must allow `budgets.amazonaws.com` to publish (https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-sns-policy.html). | Name `ThresholdExpression`, `IMMEDIATE`, and the SNS policy |
| `spec.md:222`, `issues/27:22` | Lambda "one role per function" source `specialized-all-purpose.html` | URL redirects to the guide root (dead). Current page gives least-privilege advice only. | Cite https://docs.aws.amazon.com/lambda/latest/dg/lambda-intro-execution-role.html ; say one role per function is our choice |
| `spec.md:246` | tag delay sourced to custom-tags.html | Timing is on activating-tags.html: up to 24 h to appear, up to 24 h to activate. https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/activating-tags.html | Add this URL |
| `issues/17:24` | "AWS recommends pre-split files with no chunking over hierarchical" | Docs: "Hierarchical chunking is not recommended when using S3 vector bucket"; pre-splitting is a "might want to". https://docs.aws.amazon.com/bedrock/latest/userguide/kb-chunking.html | "AWS does not recommend hierarchical on S3 Vectors; no chunking with pre-split files is the documented alternative" |
| `issues/51:9` | CLASSIC "filters run after the vector search" | "Applies metadata filters during the vector search." https://docs.aws.amazon.com/AmazonS3/latest/API/API_S3VectorBuckets_UpdateIndexMode.html . Consequence (fewer than top-K) is right. | "after" → "during"; "created after 2026-09-30" → "on or after" |
| `issues/51:9` | operator CLI steps | Full forms: `aws s3vectors update-index-mode --vector-bucket-name … --index-name … --index-mode ENHANCED`; `aws s3vectors put-vector-bucket-default-index-mode --vector-bucket-name … --default-index-mode ENHANCED`. Assert `index.indexMode`, `vectorBucket.defaultIndexMode`. https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors-index-mode.html | Write the full commands and fields |
| `issues/39:9` | KB `equals` on a list attribute matches any element | True for native S3 Vectors `$eq`; KB `equals` is documented for string/number/boolean only. https://docs.aws.amazon.com/bedrock/latest/userguide/kb-test-config.html | Add "unverified through the KB; the live test decides" |
| `spec.md:234`, `issues/44:9` | macros "need page context Confluence does not give in storage format" | Cited v1 content-body page does not say this. Unverifiable. | Give a product reason or drop the source |
| `issues/44:9` | links rendered as `[text](url)` | Internal links are `ac:link`/`ri:page` with a title, no URL (https://confluence.atlassian.com/doc/confluence-storage-format-790796544.html). | Add a rule and fixture for internal links |

---

## 3. Verified claims (one line each)

### Repo: cost, freshness, sync
- Daily budget is tag-scoped (`cost-control-construct.ts:161`, `config.ts:41`); at 100% trips the circuit breaker; no monthly budget or anomaly monitor exists.
- RetrieveAndGenerate sends no `textInferenceConfig`; only the judge sets `maxTokens: 8, temperature: 0` (`bedrock-answerability.ts:47`).
- `dailyCap` → `DAILY_CAP` (`query-api-construct.ts:175`), default 10 (`config.ts:21`); throttle 20/40; reserved concurrency 20 (`:164`).
- 28 h freshness: `DEFAULT_MAX_FRESHNESS_SECONDS = 28 * 60 * 60` (`dynamo-freshness-gate.ts:32`); gate is `'available' | 'blocked'`.
- 1 unreadable file withholds the watermark (`gitlab_client.py:121-125`, `handler.py:49-63`); 1 unreadable project fails the run.
- Every run walks every tree and fetches every Markdown file; Confluence uses v1 `expand=body.storage`; StartIngestionJob runs every sync.
- Lease `lock#` (`ingestion/common/lease.py:31`), watermark `source#`, MarkFresh only on COMPLETE with 0 failures (`sync-workflow-construct.ts:482-507`).
- `SOURCE_NAME` exists in both constructs and `lease.py:137`.

### Repo: query path
- Router regexes match "read/write" and "UTF-8" (`classifier.ts:11,14`); exact lane answers `passages[0]`, skips the judge and `costGuard`.
- Chunks FIXED_SIZE 512 tokens, 20% overlap (`s3-vectors-kb-construct.ts:174-176`); embedding model hard-coded (`:31-32`).
- Query decomposition off by default; `deprecated` `notEquals` filter (`s3-vectors-retrieval.ts:100-103`); `numberOfResults` 12.
- Custom prompt must contain `$search_results$` (`s3-vectors-retrieval.ts:79-82`, `deployment-config.ts:142`).
- Guardrail is GROUNDING-only, threshold 0.7 (`query-api-construct.ts:92-103`); ApplyGuardrail via `GuardrailsGrounding`.
- Legacy defaults: `'managed-kb'` engine and `freshnessTable ?? costTable` (`query-api-construct.ts:84-85`).
- Static stacks depend on `existsSync` (`infra/app.ts:233-237`); `GET /` added unconditionally.
- Confluence conversion runs cells together, drops CDATA code and `href` (`content.py:29-72`).
- NUL separator at `answer-policy.ts:30`; `AnswerPolicy.finalise` at `:59`.

### Repo: agent readiness, docs, removals
- CLAUDE.md 29,893 bytes, stale; `docs/05_agents_md.md` and its references exist; `.claude/settings.local.json` tracked, no `settings.json`.
- No `.python-version`, no doctor, no `--preflight`; new-account guide still describes Model access page; 502 vs refusal contradiction at lines 87, 97.
- Jira files, env vars, `live/*` errors, `liveDegraded` exist; attachment package, construct and flags exist and are off.
- IP allowlist locations in ticket 11 all exist; ADR numbers cited (0002, 0006, 0007, 0008, 0009, 0010, 0011, 0012, 0015, 0016, 0017, 0018) match their content.
- Frontend: legacy `createPlugin`/`createRoutableExtension`, MUI v4, duplicated views (206 vs 281 lines), VPN copy at `errors.ts:108`.
- All ticket cross-references and plan rows (R0–R27, R9 dropped) exist.

### AWS
- S3 Vectors: `UpdateIndexMode`, `PutVectorBucketDefaultIndexMode`, `GetIndex.indexMode`, `GetVectorBucket.defaultIndexMode`; CLASSIC default for buckets before 2026-09-30; ENHANCED 100-constraint limit; no CFN index-mode property.
- KB on S3 Vectors: 1 KB / 35 keys metadata; no `startsWith`/`stringContains`; no hybrid search.
- `textInferenceConfig` (`temperature`, `topP`, `maxTokens`, `stopSequences`); `guardrailConfiguration`; `queryTransformationConfiguration` `QUERY_DECOMPOSITION`; guardrails apply to input and response only.
- Rerank (Amazon Rerank 1.0, Cohere Rerank 3.5) in eu-central-1, not eu-west-1.
- Guardrails Standard tier needs `crossRegionConfig.guardrailProfileIdentifier`; `tierConfig.tierName`; Classic default; Standard grounding available in eu-west-1; `eu.guardrail.v1:0` EU-only.
- Model access on first use; `PutUseCaseForModelAccess`; `GetInferenceProfile` returns `models[].modelArn`; Sonnet 4.5 Legacy since 2026-10-08.
- Step Functions `ListExecutions` eventually consistent, best effort.
- Cost allocation tags: management or single account only; up to 24 h + 24 h.
- `AWS::Budgets::Budget` up to 5 notifications; ACTUAL/FORECASTED; tag cost filters. `AWS::CE::AnomalyMonitor` / `AnomalySubscription` exist.
- Private REST API through interface VPC endpoint with `aws:SourceVpce`; `AWS_IAM` with SigV4 and `execute-api:Invoke`.
- `TransactWriteItems` up to 100 actions with conditions.

### GitLab, Confluence, Claude Code, Backstage
- GitLab: `/projects/:id` (`default_branch`, `last_activity_at`), branch `commit.id`, compare `from`/`to`/`straight`, `compare_timeout`, diff fields, tree `recursive`/keyset, files `ref` → `blob_id`, HEAD headers, 2,000 req/min per user.
- Confluence v2: `/spaces/{id}/pages` `status`, `limit` max 250, cursor in `Link`, `version`, `parentId`, `body-format=storage`; scoped tokens via `api.atlassian.com/ex/confluence/{cloudId}`; scopes `read:page:confluence`, `read:space:confluence`.
- Claude Code: AGENTS.md rule quotes in 00a:21 are verbatim; `@` imports relative, max 4 hops; deny → ask → allow; PreToolUse `Bash` matcher, exit 2 blocks, `permissionDecision`.
- Backstage: `proxy.endpoints` with `target`, `headers`, `credentials` (default `require`), `allowedMethods`; new frontend system stable from 1.0.

### Not checked
- Lambda reserved concurrency behaviour (ticket 41 states only that it serializes single-function invocations, which matches the concept).
- "Artifact tab" references in 30:20 and 34:20 (not in the repo).
