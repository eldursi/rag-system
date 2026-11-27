# Managed services review

> **Closed: D-149, D-109 and D-107. Managed KB is closed; the tagged profile copy is created in CDK.** This page is an archived record.

Read-only review, 2026-11-18. No code changed. No AWS resource changed.

**The owner's question (2026-11-18):** "The most important thing to me is using the vector S3, and as long as that can live in EU West 1, then everything else is fine after that. I do prefer using AWS managed services, so review that."

Some words used below:

- A **managed service** is an AWS service that AWS runs for us. We set it up, but we do not write or run its code.
- **Custom code** is code in this repo that we write, test and fix ourselves.
- **S3 Vectors** is the AWS store for vectors. A vector is a list of numbers that stands for the meaning of a text chunk.
- A **knowledge base (KB)** is the Bedrock service that cuts documents into chunks, turns them into vectors, stores them and searches them.
- A **customer-managed KB** (API type `VECTOR`) uses a vector store that we choose and own. Ours uses S3 Vectors.
- A **Managed KB** (API type `MANAGED`) is a newer Bedrock KB. Bedrock picks and runs the vector store. We cannot see it or choose it.
- A **connector** is a Bedrock feature that reads a source (for example Confluence) and feeds the KB without our code.

Evidence labels: **Live** means a read-only AWS call on account <dev-account-id> in eu-west-1 today. **Repo** means a file in this repo. **Doc** means an AWS docs page, with its URL.

## 1. The short answer

1. Yes, the vector store is S3 Vectors in eu-west-1. Live: KB `V6FGDQ4WNO` is type `VECTOR` with storage `S3_VECTORS`; the bucket and the index are in eu-west-1; index mode is `ENHANCED`. S3 Vectors lists eu-west-1 as a Region (https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors-regions-quotas.html).
2. The system is mostly managed. All storage, search, chunking, embedding, answer writing and safety checks are AWS services. Our own code does 4 jobs: read GitLab and Confluence, keep the cost cap, apply the answer rules, and write the audit record.
3. The owner's first rule blocks the biggest "more managed" move. A Managed KB has native connectors, but Bedrock runs its store, so it does not use our S3 Vectors bucket (https://docs.aws.amazon.com/bedrock/latest/userguide/kb-build-managed.html).
4. On our S3 Vectors KB, AWS offers only the S3 and Custom connectors. Since 2026-09-30 nobody can create a new Confluence connector on this type of KB. GitLab has no Bedrock connector at all (https://docs.aws.amazon.com/bedrock/latest/userguide/data-source-connectors.html).
5. So the Python exporters stay. The useful changes are small: put the hand-made inference profile into CDK, delete the old custom-resource code, and consider a Budgets action instead of the circuit-breaker Lambda.

## 2. Every component

"Keep" means no change. "Consider" means a change could help, but it needs an owner decision or a measurement. "Change" means we recommend the change.

| Component | What it does | Managed service or custom code | The managed alternative | EU residency (where its data sits) | Verdict and reason |
|---|---|---|---|---|---|
| Bedrock KB `rag-s3v-kb` + S3 Vectors bucket and index | Stores the chunk vectors and the chunk text, and searches them | Managed (Bedrock KB, S3 Vectors). Declared natively in CloudFormation, no custom resource (Repo: `infra/constructs/s3-vectors-kb-construct.ts`) | Managed KB (`type: MANAGED`). It is in eu-west-1 (https://docs.aws.amazon.com/bedrock/latest/userguide/kb-managed-regions.html), but Bedrock runs the store, so no S3 Vectors | eu-west-1 (Live) | **Keep.** This is the owner's first rule. A Managed KB would remove S3 Vectors. |
| Chunking (`FIXED_SIZE`, 512 tokens, 20 % overlap) | Cuts each document into chunks | Managed, set on the data source | None needed | Inside the KB, eu-west-1 | **Keep.** No chunking code exists in the repo. |
| Embedding model `amazon.titan-embed-text-v2:0` | Turns each chunk and each question into a vector | Managed (Bedrock foundation model) | The Managed KB's own embedding model. It exists only on a Managed KB | eu-west-1 (the KB role may call only the eu-west-1 model ARN; Repo: `infra/config.ts` `parseEmbeddingModelArn`) | **Keep.** A change replaces the index and needs a full re-ingest (D-22, D-104). |
| `RetrieveAndGenerate` (default, Live `GENERATION_PATH=retrieve-and-generate`) | Searches the KB and writes the answer with citations in 1 call | Managed | Already the most managed choice | Search in eu-west-1; the model call goes through the application inference profile (see that row) | **Keep.** It is the default and it is live. |
| Converse path (`generationPath=converse`, off; D-100) | Searches with `Retrieve`, can rerank, then calls the model and parses `[n]` citation markers itself | Mostly custom code (`src/adapters/bedrock/converse-generation.ts`) on top of managed calls | `RetrieveAndGenerate` | Rerank, if used, runs in eu-central-1, because the EU has Rerank only there (D-56) | **Consider.** Keep it off unless ticket 21 shows a clear quality gain. It adds custom citation code. |
| Grounding guardrail `rag-grounding-guardrail-s3-vectors` | Checks after generation that the answer is supported by the found passages; blocks at score 0.7 | Managed (Bedrock Guardrails, `ApplyGuardrail`). The refusal rule around it is our code (`answer-policy.ts`) | Already managed | eu-west-1. Live: Classic tier, no cross-Region profile | **Keep.** |
| Input-output guardrail `rag-input-output-guardrail-s3-vectors` (D-99) | Blocks prompt attacks and harmful questions; masks 10 types of personal data in the answer | Managed (sent inside `RetrieveAndGenerate`) | Already managed | eu-west-1 on the default `classic` tier. The `standard` tier would route to 4 EU Regions (D-99) | **Keep.** |
| Answer policy and answerability judge | Drops broken citations, refuses empty answers, runs the grounding check, and optionally asks a model "is this a real answer?" | Custom code (`src/modules/answering/answer-policy.ts`) | None. No AWS service applies these rules | No data stored | **Keep.** This is product logic, not plumbing. |
| Sync workflow (Step Functions `SyncMachine`, EventBridge rules at 03:00 and 15:00 UTC) | Runs each export, starts the KB ingestion job, waits, then commits or releases the source record | Managed services (Step Functions, EventBridge) with our state machine definition | A Managed KB `syncSchedule` (daily, weekly or monthly) exists only on a Managed KB (https://docs.aws.amazon.com/bedrock/latest/userguide/kb-managed-sync.html) | eu-west-1 | **Keep.** The workflow also holds the lease and the watermark rules (D-70). |
| GitLab exporter (Python Lambda) | Lists changed Markdown files by HEAD SHA, writes them and their metadata files to S3, deletes removed files, writes exact-lookup rows | Custom code (`ingestion/gitlab_export/`, `ingestion/common/engine.py`) | **None.** No Bedrock connector reads GitLab. The customer-managed list is S3, Confluence, SharePoint, Salesforce, Web Crawler and Custom (https://docs.aws.amazon.com/bedrock/latest/userguide/data-source-connectors.html). The Managed KB list has no GitLab either (https://docs.aws.amazon.com/bedrock/latest/userguide/kb-managed-connect-ds.html) | Writes only to the eu-west-1 corpus bucket and DynamoDB | **Keep.** There is nothing managed to move to. |
| Confluence exporter (Python Lambda) | Lists changed pages by version, reads `deprecated` labels, writes pages and metadata files, deletes removed pages | Custom code (`ingestion/confluence_export/`) | The Confluence connector. On our customer-managed KB it works "only [with] Amazon OpenSearch Serverless", and "Starting September 30, 2026, the creation of new connectors for Confluence ... will no longer be supported on customer-managed knowledge bases" (https://docs.aws.amazon.com/bedrock/latest/userguide/confluence-data-source-connector.html). It exists on a Managed KB, which has no S3 Vectors | eu-west-1 | **Keep.** No native connector can feed our S3 Vectors KB. See section 3, item 6. |
| Web Crawler connector | Not used | n/a | Same notice as Confluence: OpenSearch Serverless only, and no new connectors on customer-managed KBs since 2026-09-30 (https://docs.aws.amazon.com/bedrock/latest/userguide/webcrawl-data-source-connector.html). It crawls static public pages, so it cannot replace the token-based exporters | n/a | **Keep (not used).** |
| Custom data source and direct ingestion | Not used | n/a | `IngestKnowledgeBaseDocuments` works on S3 and Custom data sources (https://docs.aws.amazon.com/bedrock/latest/userguide/kb-direct-ingestion.html) | n/a | **Keep (not used).** It replaces the S3 sync with more of our own API calls, so it does not add managed use. |
| Corpus bucket (S3) and the sync state under `ingestion-state/` | Holds exported documents, metadata files and sync manifests | Managed (S3) | Already managed | eu-west-1 | **Keep.** |
| DynamoDB cost guard (`CostTable`) | Counts questions per day and stops at the daily cap; reads the kill-switch item | Managed store, custom logic (`dynamo-cost-guard.ts`) | API Gateway usage plans: AWS says "Don't rely on usage plan quotas or throttling to control costs or block access to an API" and they need API keys (https://docs.aws.amazon.com/apigateway/latest/developerguide/api-gateway-api-usage-plans.html) | eu-west-1 | **Keep.** It is the only hard, same-second cap. |
| Budgets + circuit-breaker Lambda | The monthly budget (50 USD, tag-scoped) sends an SNS message; a Lambda writes the kill-switch item | Managed Budgets and SNS, plus a custom Lambda (`infra/lambdas/circuit-breaker/index.ts`) | A Budgets action that applies an IAM deny policy (https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-controls.html) | Budgets is global; the kill-switch item is in eu-west-1 | **Consider.** See section 3, item 3. |
| Freshness table and operator pause (`FreshnessTable`) | Holds each source's watermark and lease, and the pause flag that blocks answers | Managed store, custom logic (`common/lease.py`, the freshness gate) | AWS AppConfig could hold the pause flag. Nothing managed holds the lease and watermark rules | eu-west-1 | **Keep.** One table is simpler than 2 services. |
| Audit log (`/rag/audit-retrieval`, CloudWatch Logs) | 1 record per question: query text, outcome, cited URIs, retrieval trace; 1 month retention | Managed store, custom record format | Bedrock model invocation logging and CloudTrail data events for KB `Retrieve` are additions, not replacements. Live: no invocation logging is set in eu-west-1 (`get-model-invocation-logging-configuration` returned nothing) | eu-west-1 | **Keep.** It holds app-level facts (refusals, cost errors) that no AWS log has. |
| Exact lookup (`ExactIndexTable`) | Maps a front-matter identifier such as `jira-key` to a document; adds a `related` link | Managed store, custom code at both ends | A KB metadata filter on an `identifiers` key. It would cost a second `Retrieve` call and use the 1 KB metadata budget per vector (D-44) | eu-west-1 | **Keep.** It is small, cheap and fails soft (D-98). |
| Application inference profile `rag-system-generation` | Gives the model calls the tag `project=rag-system`, so Budgets can see model spend (D-56) | Managed, but **created by hand**. Live: it is in no CloudFormation stack | `AWS::Bedrock::ApplicationInferenceProfile` exists in CloudFormation (https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-bedrock-applicationinferenceprofile.html) | Live: it routes Claude Haiku 4.5 to 6 EU Regions: eu-north-1, eu-west-3, eu-south-1, eu-south-2, eu-west-1, eu-central-1. Prompts stay in the EU, not only in eu-west-1 (allowed by D-45) | **Change.** See section 3, item 1. |
| Legacy `RagStack` and `ManagedKbConstruct` | The old Managed KB engine, built with Lambda custom resources | Custom code (`infra/constructs/managed-kb-construct.ts`, `infra/lambdas/managed-kb/`) | CloudFormation now has `Type: MANAGED` natively (ADR-0011 amendment) | Not deployed (opt-in since D-105; the stack does not exist in the account) | **Change.** See section 3, item 2. |
| API Gateway REST API + query Lambda | The `/query` and `/feedback` endpoints | Managed services, our handler code | Already managed | eu-west-1 | **Keep.** |
| Backstage plugins (`@internal/plugin-rag`, `@internal/plugin-rag-backend`) | The "Ask the docs" widget and the signed-in proxy to the API | Custom code, runs in the company's Backstage, not in AWS | None in AWS. The Managed KB has an Amazon Quick integration, but it is not Backstage and needs a Managed KB | The plugin stores nothing; it hashes the user name (D-93) | **Keep.** Backstage is the agreed front door. |
| Docs stack (`RagDocsStack`) | Hosts the MkDocs site in a private S3 bucket behind CloudFront | Managed (S3, CloudFront); opt-in | AWS Amplify Hosting is also managed | Bucket in eu-west-1; CloudFront serves from global edges | **Keep.** It is already managed and costs almost nothing. |
| Secrets (`GitlabToken`, `ConfluenceToken`, `ProxySecret`) | Hold the source tokens and the proxy secret | Managed (Secrets Manager) | Already managed | eu-west-1 | **Keep.** |

## 3. Changes that would increase managed-service use, ranked

The day counts are estimates for 1 engineer. They include tests and a dev deploy. They are not measured.

### 1. Declare the application inference profile in CDK — **do now**

- **Replaces:** the hand-made profile `rag-system-generation` (Live, id `<hand-made-profile-id>`), and the manual step in `docs/17_secrets_and_tokens.md` §2.
- **Gains:** a new account gets the profile and its `project` tag from `cdk deploy`. The tag that feeds the budget cannot be forgotten. The residency check (D-56) can read the profile from the template.
- **Loses:** `ModelSource`, `InferenceProfileName` and `Description` "require replacement" (CloudFormation reference above). A model change creates a new ARN. The query Lambda reads the ARN from the stack, so this is safe. The old hand-made profile must be deleted by hand once.
- **Cost:** 1 day.
- **Why now:** the service is already managed. Only the provisioning is manual. Alternatives: keep the manual step (it fails silently if missed, because untagged spend never reaches the budget, ADR-0018), or a custom resource (more code). Native CloudFormation wins.

### 2. Delete the legacy Managed KB custom resource — **do now (ticket 25)**

- **Replaces:** `ManagedKbConstruct`, its 4 Lambda handlers and 2 `Provider` functions, the `AgenticRetrieveStream` adapter, and the opt-in `RagStack`.
- **Gains:** less custom code to test and patch. The repo then holds no Lambda-backed custom resource for Bedrock.
- **Loses:** the fallback engine. It does not exist in the account (D-105, Live), and the owner chose S3 Vectors (ADR-0017). If the owner ever wants a Managed KB again, CloudFormation now supports `Type: MANAGED` natively (ADR-0011 amendment), so the custom resource is not needed for that either.
- **Cost:** 1 to 2 days, mostly test and doc updates.
- **Why now:** the code serves nothing live, and the native resource type replaces its only purpose.

### 3. Budgets action instead of the circuit-breaker Lambda — **later, after a dev test**

- **Replaces:** `CostControl/CircuitBreaker`, `BudgetAlarmTopic`, `BreakerUnrecognisedAlarm` and the kill-switch write. The daily question cap in `CostTable` stays.
- **Gains:** 1 Lambda, 1 topic and 2 alarms less. AWS applies the stop. A Budgets action can "apply an IAM policy" automatically when a threshold is passed (https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-controls.html). The policy would deny `bedrock:RetrieveAndGenerate` and `bedrock:InvokeModel` to the query role.
- **Loses:**
  - A clean refusal. Today the cost guard returns `cost/over-cap` before any Bedrock call. With an IAM deny, Bedrock returns AccessDenied, and the app reports `retrieval/permanent` (502). The error mapping would need a change.
  - Speed does not change. Budgets data is "updated up to three times a day" (https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-managing-costs.html), and today's breaker depends on the same message.
  - Unverified: whether AWS removes the policy at the start of the next month. The configure page does not say (https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-action-configure.html). If it does not, an operator must reverse it, as with the kill-switch item today.
- **Cost:** 2 to 3 days, including a forced-threshold test in dev.
- **Why later:** the gain is real but small. The current breaker works and is tested (D-97). Do it when the cost path next changes.

### 4. Turn on Bedrock model invocation logging and CloudTrail data events for the KB — **later, owner decision**

- **Replaces:** nothing. It adds AWS-side records next to our audit log.
- **Gains:** AWS keeps its own record of each model call and each `Retrieve` call.
- **Loses:** a second copy of the question text, which can hold personal data (data-flow inventory). It needs a log group and a retention rule, and it adds cost. It must stay in eu-west-1.
- **Cost:** 0.5 day.
- **Why later:** the owner has not set the deletion rule or the human access role yet (data-flow inventory placeholders 1 and 2).

### 5. Keep `RetrieveAndGenerate`; drop the Converse path if ticket 21 shows no gain — **later**

- **Replaces:** the custom citation-marker parser and the Rerank call in `converse-generation.ts`.
- **Gains:** less custom code. `RetrieveAndGenerate` already builds citations.
- **Loses:** retrieval scores in the trace, and the option to rerank (D-100).
- **Cost:** 0.5 day to delete.
- **Why later:** ticket 21 has not measured the 2 paths yet. Decide on the numbers.

### 6. Native Confluence connector on a Managed KB — **never, under the owner's rule**

- **Replaces:** the Confluence exporter, its Lambda, DLQ, alarms and one branch of the sync workflow.
- **Gains:** no Confluence code. The managed connector offers "Incremental content syncs for added, updated, and deleted content", inclusion filters for spaces, pages and blogs, and document-level ACLs (https://docs.aws.amazon.com/bedrock/latest/userguide/kb-managed-ds-confluence.html). It can also sync on a schedule, and it has a deletion guard: a sync that would delete more than 15 % of documents skips its delete phase (https://docs.aws.amazon.com/bedrock/latest/userguide/kb-managed-connect-ds.html).
- **Loses:**
  - **S3 Vectors.** A Managed KB uses a store that "Bedrock" manages "completely" (https://docs.aws.amazon.com/bedrock/latest/userguide/kb-build-managed.html). Confluence vectors would not sit in our S3 Vectors bucket. This breaks the owner's first rule.
  - **2 KBs.** GitLab still needs our exporter, so the answer path would query 2 KBs, and `RetrieveAndGenerate` takes 1 KB. That means custom merge code, the opposite of the goal.
  - **The `deprecated` label rule (D-77, D-101).** The documented filters are inclusion filters for spaces, pages and blogs, plus MIME type filters. The page names no label filter and does not say that labels become metadata. So we found no documented way to drop a page because it has the `deprecated` label. Unverified: whether labels are crawled as a metadata field.
  - **Our sync rules.** Our engine fails closed on a listing error, keeps a scope that cannot be listed (D-74), and quarantines a newer version that cannot be read (D-101). The connector's own rules are only partly documented. The 15 % deletion guard is close to our fail-closed rule, but it is not the same.
  - **The freshness watermark and lease (D-70).** We would rebuild them around the connector's sync jobs.
  - Note: the incremental sync does cover changed and deleted content. The SHA-gated "rewrite nothing that did not change" rule (I1) matters less here, because the connector, not we, decides what to re-embed.
- **Cost:** 8 to 12 days (a second KB, a merge step in the answer path, new eval runs).
- **Why never:** it fails the owner's first rule and adds custom code. Reopen only if the owner accepts a non-S3 Vectors store for Confluence.

### 7. API Gateway usage plans instead of the DynamoDB question cap — **never**

- **Replaces:** the daily counter in `CostTable`.
- **Gains:** no counter code.
- **Loses:** a hard cap. AWS says usage plan limits "are not hard limits" and "Don't rely on usage plan quotas or throttling to control costs" (https://docs.aws.amazon.com/apigateway/latest/developerguide/api-gateway-api-usage-plans.html). It also needs API keys, and AWS says not to use API keys for access control (same page).
- **Cost:** 2 days.
- **Why never:** the AWS docs advise against this exact use.

## 4. Open questions for the owner

1. Is EU-wide model routing fine? Live, the generation profile can run Claude Haiku 4.5 in 6 EU Regions, not only eu-west-1. D-45 allows this. Your statement names only S3 Vectors in eu-west-1.
2. May item 1 (inference profile in CDK) and item 2 (delete the legacy code) go ahead now?
3. For item 3: do you want the money stop as an AWS Budgets action, if a 502 replaces the clean `cost/over-cap` message in the rare over-budget case?
4. For item 4: do you want AWS-side logs of model calls? Answer the deletion rule and the human access role first (data-flow inventory).
5. Would you ever accept Confluence vectors in a store that Bedrock runs (a Managed KB), to drop the Confluence exporter? If not, item 6 stays closed.

## Sources not checked

- The AWS MCP tools (`aws___search_documentation`, `aws___retrieve_skill`) were not available. The local `amazon-bedrock` skill and the AWS docs pages above were used.
- No live test of a Managed KB, a Confluence connector or a Budgets action was run. This review made only read calls.
