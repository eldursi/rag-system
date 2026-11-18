> **Archived 2026-11-18.** Historical record; it describes the system as it was on its date. Current facts: AGENTS.md, docs/decision-log.md, docs/system/.

# Step 0 - Console Gate Checklist (Ticket #1)

## Ingestion-path prep (2026-07-29) - Confluence credential + target VERIFIED (read-only)

De-risking the built-but-never-run-live ingestion paths. **Confluence:** the token in the project
`.env` **authenticates** against the Cloud instance and can list content read-only. Real target found:
space key **`SD`** ("Software Development", 5 pages) - a valid ingestion target. So the Confluence
path's credential + target are proven; the exporter itself is still unexercised end-to-end.

**To run the real Confluence ingestion** (owner-gated - it turns the sample-corpus seed OFF, changing
the verified 9/9 sample state): put the `.env` creds into the `RagIngestionStack` `ConfluenceToken`
secret, then `cdk deploy RagIngestionStack --context confluenceSpaces=SD --context
confluenceBaseUrl=<instance-url>`; invoke the Confluence export Lambda; then `StartIngestionJob` on the
confluence data source. **GitLab:** the client requires a `PRIVATE-TOKEN`, so it can't be exercised
even against a public repo without a real read-only token (owner-supplied). **BDA / Jira:** OFF until a
`bdaProfileArn` / `JIRA_*` env are supplied. All four remain owner-credential-gated for a full live run.



## ✅ S3 Vectors engine - FIRST DEV DEPLOY LIVE-VERIFIED (2026-07-28, eu-west-1, acct 284455008985)

The ADR-0017 gate is **passed for slice 1**. `cdk deploy RagIngestionStack` stood up the S3 Vectors
engine and it works end to end. Evidence captured live (never typed from memory):

- **Stack namespacing (D-21):** deployed as `RagIngestionStack` (not `IngestionStack`) to coexist
  with project-agent's live stacks in the shared account. 50/50 resources `CREATE_COMPLETE`.
- **S3 Vectors KB lifecycle PROVEN:** `AWS::S3Vectors::VectorBucket` + `::Index` +
  `AWS::Bedrock::KnowledgeBase` (`storage=S3_VECTORS`, `status=ACTIVE`) + 2× `::DataSource`
  (gitlab/confluence, `AVAILABLE`) all create natively - **no custom-resource Lambda** (unlike the
  legacy MANAGED KB). Titan V2 model access was already enabled (KB create would 400 otherwise).
- **Clean teardown PROVEN:** `cdk destroy` deleted all 50 incl. the vector bucket - which only
  deletes once its index is EMPTY (resolves the empty-first `[VERIFY]`, docs/11 register 1/10).
- **Ingestion PROVEN:** `StartIngestionJob` on the gitlab data source indexed the seed corpus
  **10/10, 0 failed** (after the metadata fix below).
- **Retrieval PROVEN:** `bedrock-agent-runtime retrieve` for "incident response process" returned
  the correct doc top (`runbooks/incident-response.md`, score 0.732) with cited S3 URIs.

### Live findings that required code fixes (the whole point of deploying)

1. **Filterable-metadata cap is 2048 bytes/vector.** (This is the raw-service *filterable* limit and is a **separate** constraint from the Bedrock-KB **1 KB total / 35-key** custom-metadata cap - hitting this one neither validates nor disproves that one; see the D-25 amendment 2026-09-24.) The KB
   writes `AMAZON_BEDROCK_TEXT` (chunk body, ~1.3-3 KB) + `AMAZON_BEDROCK_METADATA` (~0.5 KB) into
   each vector's metadata. Left filterable, big chunks are rejected ("Filterable metadata must have
   at most 2048 bytes") - **8/10 seed docs failed** on the first ingestion. **Fix:** declare both
   KB-native keys `nonFilterableMetadataKeys` on the index (`s3-vectors-kb-construct.ts`). Re-index → 10/10.
2. **KB replacement fails on the fixed KB name.** Changing the index's non-filterable keys is
   immutable → replaces the index → new IndexArn → forces KB replacement; CloudFormation creates the
   replacement KB **before** deleting the old, so the fixed name `rag-s3v-kb` collides
   (`409 AlreadyExists`) and rolls back. **Operational rule:** an index/KB create-once param change
   needs `cdk destroy` + fresh deploy in dev (or a temporary KB-name bump), not an in-place update. (D-22)
3. **Sidecar metadata was NOT flowing** (`numberOfMetadataDocumentsScanned: 0`) - the dev seed
   shipped raw `.md` with no `.metadata.json` sidecars. **RESOLVED 2026-07-28:** `scripts/gen-seed-sidecars.mjs`
   generates faithful sidecars; re-ingest → `metadataDocumentsScanned: 11`, vectors carry
   title/modified_at(NUMBER)/deprecated(BOOLEAN)/url, `/query` citations carry title+modifiedAt, and a
   `status: deprecated` doc is suppressed from retrieval. Resolves the `metadata.py:18` + freshness `[VERIFY]`s.

**Live IDs (this deploy):** KB `OXOWVCFAYP` · gitlab DS `TTRPXPXAAJ` · corpus bucket
`ragingestionstack-corpusbucket36de2aaa-rheno4pspvze`. (IDs change on each recreate - read live.)

## ✅ RagRetrievalStack (/query) - LIVE-VERIFIED (2026-07-28, same account)

`cdk deploy RagRetrievalStack` stood up the `/query` REST API (39 resources) importing the
IngestionStack exports. Endpoint `https://zciuki7m21.execute-api.eu-west-1.amazonaws.com/prod/`.

- **Grounded `/query` WORKS:** "What is the incident response process and who owns it?" →
  `refused:false`, 1 citation, full grounded answer (SRE / epic SRE-204 / steps). Response v2
  shape present (`lane`/`latencyMs`/`traceId`).
- **Honest refusal WORKS:** "What is the capital of France?" → `refused:true`, 0 citations,
  the standard refusal text.
- **IP allowlist WORKS:** the request passed only because the caller IP (`/32`) was allowlisted.

### Live findings that required code fixes

4. **Inference-profile IAM:** RetrieveAndGenerate with an `eu.` inference-profile ARN needs
   `bedrock:GetInferenceProfile` on the profile (error "Not authorized to call GetInferenceProfile").
   Added to the query Lambda's s3-vectors policy (`query-api-construct.ts`). (D-22-adjacent)
5. **The slice-6 custom generation `promptTemplate` breaks citations.** With a custom
   `promptTemplate`, RetrieveAndGenerate returns citations with **empty `retrievedReferences`**
   (Bedrock's default prompt returns them populated). The app requires a citable reference (C1), so
   the custom template - **which was ON by default** - made EVERY grounded query refuse. **Fix:**
   default `resolveGenerationPromptTemplate` to Bedrock's own prompt (undefined); the custom template
   is retained but must not be used until a citation-preserving one is found. (D-23)

### Model access (owner action still needed)
- **Titan V2** enabled (KB works). **Claude Haiku 4.5 is NOT enabled** - direct invoke fails with
  the AWS-Marketplace-subscription error. So `/query` currently runs generation on **Claude Sonnet
  4.5** (which IS enabled) as `MODEL_ARN`. Enable Haiku 4.5 in Bedrock → Model access (eu-west-1),
  then redeploy `RagRetrievalStack` with the Haiku profile ARN to move generation to the cheaper model.
- **Live IDs:** guardrail `s0wh97f62ybp` · `/query` `https://zciuki7m21.execute-api.eu-west-1.amazonaws.com/prod/`.

---

> **✅ EFFECTIVELY PASSED via a live `cdk deploy` (2026-06-23, eu-west-1, acct <aws-account-id>).**
> The create/runtime evidence this gate demanded was captured by actually deploying: Managed KB
> created with a managed vector store (ACTIVE), S3 data source AVAILABLE, `Retrieve` +
> `AgenticRetrieveStream` return cited answers (no customer model access needed for MANAGED),
> `StartIngestionJob` indexes. The exact live shapes are in `01_architecture` (top "Live findings")
> + `DEPLOY.md`. **Still open (ADR-0017):** enable Bedrock model access for the S3 Vectors engine's `eu.` Haiku
> profile (and any `CUSTOM` variant), the first dev deploy of the S3 Vectors engine (live KB lifecycle,
> exact profile ID, sidecar-vs-metadata-cap), Confluence config, and the ~30-question cutover spot check.
> The checklist below is retained as the original evidence template / for the still-open items.
>
> Walk this in the **eu-west-1 (Dublin)** console + CLI. Purpose: turn the launch-week
> design baselines into **captured live evidence** before any AWS-touching build work
> (ADR-0011).
> Resolves `[VERIFY] A` and records implementation evidence for the C/D baselines.
>
> **HARD STOP:** if the Managed KB cannot actually be created in eu-west-1 with a
> *managed* vector store, **stop here** - the whole plan is built on it (ADR-0001).
>
> Set region first - everything below assumes Dublin:
> ```bash
> export AWS_REGION=eu-west-1
> export AWS_DEFAULT_REGION=eu-west-1
> aws sts get-caller-identity   # confirm you're in the right account
> ```

---

## 1. Managed KB GA + managed vector store selectable  ·  resolves [VERIFY] A (a)

Console → **Amazon Bedrock → Knowledge Bases → Create**.
- [x] A **Managed / Unstructured Vector Store** KB option exists (not only the older
      "with vector store you own" path).
- [x] During creation a **managed vector store** is selectable - i.e. you are **not**
      forced to bring OpenSearch Serverless / Aurora / Pinecone.
- [ ] Note the default **embedding model** and **reranker** the service auto-selects.

CLI cross-check (the API must accept the managed shape, not just the console):
```bash
# Does the SDK in this account expose the managed-KB config shape?
aws bedrock-agent create-knowledge-base help 2>&1 | grep -iE "managed|embeddingModelType" | head
aws bedrock-agent create-data-source help     2>&1 | grep -iE "managed|connector" | head
```
> Evidence to capture: screenshot of the create flow + the `help` output showing
> `managedKnowledgeBaseConfiguration` / `embeddingModelType: MANAGED`.

**Record:** managed vector store available? ☑ yes ☐ no →

> **User verification 2026-06-22:** Managed KB can be created in **eu-west-1** with a
> managed vector store and without bringing a self-managed OpenSearch/Aurora/Pinecone vector
> store. This closes `[VERIFY] A (a)` for console availability. It does **not** prove the
> SDK/API payload shape for `ManagedKbConstruct`; keep section 5 open until a live API proof
> is captured.

> **Evidence 2026-06-21:** console **region = eu-west-1 (Ireland) - CONFIRMED**. Managed KB
> present; "Create Managed KB" offered with native connectors/parsing/vector storage/
> embeddings.
>
> **Local CLI fact-check 2026-06-22:** AWS CLI `2.35.9` exposes
> `create-knowledge-base` with `knowledgeBaseConfiguration.type=MANAGED` and
> `managedKnowledgeBaseConfiguration.embeddingModelType=MANAGED`; the CLI help also states
> "No vector store configuration is required for managed knowledge bases." This proves the
> local SDK model has the create shape, but not that this account/region can create it.

---

## 2. Required connectors present  ·  resolves [VERIFY] A (b)

In the create flow's **data source** step:
- [x] **Amazon S3** connector present (the spine for GitLab export + diagram-heavy Confluence).
- [x] **Confluence** connector present - and record its **GA vs preview** status. Current AWS docs mark it preview; re-check console status before relying on it.
      (current deep docs still say "preview / OpenSearch-only"; confirm what the
      *console* actually offers in Dublin).
- [x] **Custom** data source present (fallback ingestion path).

```bash
aws bedrock-agent create-data-source help 2>&1 | grep -iA2 -E "confluence|s3|custom" | head -40
```

**Record:** Confluence status = ☑ console-present historically ☐ preview ☐ absent. Current AWS docs mark the connector preview, so this must be re-recorded in the target account before implementation.
Managed vector store usable with Confluence? ☐ yes ☐ no → still prove by completing a
managed-KB + Confluence data-source configuration flow.

> **User verification 2026-06-22:** required connectors present in the eu-west-1 console:
> **Amazon S3**, **Confluence**, and **Custom**. This closes `[VERIFY] A (b)` for connector
> presence. It does **not** by itself close the remaining Managed KB/vector-store and
> Confluence configuration checks.

> **Evidence captured 2026-06-21 (console screenshot):** data-source dropdown lists
> **Amazon S3, Confluence, Google Drive, One Drive, SharePoint, Web Crawler, Custom** - S3
> + Confluence + Custom all present; **no GitLab connector** (as expected → GitLab uses
> export→S3). Earlier console evidence recorded Confluence without a "preview" badge, but current AWS docs mark it preview; still prove by
> selecting it with a managed vector store at configure time - ticket #12). S3 URI step
> confirms per-file **`.metadata.json`** sidecar support (matches GitLab ingestion design,
> docs §9). Console **region = eu-west-1 confirmed**. Later user verification confirmed the
> managed vector store is selectable/creatable for Managed KB in eu-west-1 (section 1).
>
> **Local CLI fact-check 2026-06-22:** AWS CLI `2.35.9` exposes
> `dataSourceConfiguration.type=MANAGED_KNOWLEDGE_BASE_CONNECTOR` and
> `managedKnowledgeBaseConnectorConfiguration`, including connector-specific parameters,
> deletion protection, and media extraction settings. Self-managed Confluence remains
> documented as preview in the same CLI help, so use the managed connector shape for this
> design and still verify in the console.

---

## 3. Bedrock model access enabled (S3 Vectors engine needs `eu.` Haiku; `CUSTOM` needs both tiers)  ·  feeds #2 / [VERIFY] D

Console → **Bedrock → Model access → Manage model access**.
- [x] A **cheap (Haiku-class)** model enabled (the S3 Vectors engine's `RetrieveAndGenerate` uses the `eu.` Haiku profile).
- [x] A **capable (Sonnet-class)** model enabled (only if a `CUSTOM` FM variant is tested).
- [ ] Note the exact **model IDs** and whether they require the **`eu.` inference
      profile** (cross-region inference) in eu-west-1 - this is the exact profile ARN the
      S3 Vectors engine reads at the first dev deploy, and how any `CUSTOM` `modelArn` is passed.

```bash
# List models actually granted in this region, and the inference-profile IDs:
aws bedrock list-foundation-models --query \
  "modelSummaries[?contains(modelId,'haiku')||contains(modelId,'sonnet')].[modelId,modelLifecycle.status]" \
  --output table
aws bedrock list-inference-profiles --query "inferenceProfileSummaries[].inferenceProfileId" --output table 2>/dev/null
```

**Record:** Haiku id = ____  ·  Sonnet id = ____  ·  `eu.` profile required? ☐ yes ☐ no →

> **User verification 2026-06-22:** Bedrock model access is enabled for a cheap
> Haiku-class model and a capable Sonnet-class model. Exact model IDs / inference-profile IDs
> are still not recorded here; paste them into the measured-comparison config before the Step 1 run.

---

## 4. Pricing evidence - deferred, not a Step 0 blocker

> **Owner decision 2026-06-22:** remove "current Agentic Retrieval pricing evidence
> captured" from the Step 0 gate. The ADR-0006 pricing model remains a design baseline, but
> current pricing/calculator evidence is not needed right now and does not block the next
> verification work. Reconcile pricing against the first real bill / Cost Explorer
> data (ADR-0006) before budget approval or a `CUSTOM` model decision.

---

## 5. Managed-KB SDK/API shapes verified for `ManagedKbConstruct`  ·  resolves [VERIFY] C

The CDK construct (ticket #5) needs a Lambda-backed custom resource - there's no native
`Cfn` type. Prove the live API accepts the shapes **before** writing it.
- [x] `CreateKnowledgeBase` accepts `managedKnowledgeBaseConfiguration` + `embeddingModelType: MANAGED`
      with **no** vector-store config required.
- [x] `CreateDataSource` accepts `managedKnowledgeBaseConnectorConfiguration` (S3 + Confluence).
- [x] Create is **async** (HTTP 202, `CREATING → ACTIVE`) - confirm a `GetKnowledgeBase`
      status field to poll on.
- [x] `DeleteKnowledgeBase` / `DeleteDataSource` exist (for clean custom-resource `onDelete`).

```bash
for op in create-knowledge-base get-knowledge-base delete-knowledge-base \
          create-data-source delete-data-source; do
  echo "== $op =="; aws bedrock-agent $op help 2>&1 | head -5
done
```
> Evidence to capture: the request/response member names the implementation will rely on
> (paste into `01_architecture §3` / §8 so ticket #5 builds against proven shapes).

**Record:** all five shapes confirmed? ☑ yes ☐ no →

> **Local CLI fact-check 2026-06-22:** AWS CLI `2.35.9` confirms the managed
> `CreateKnowledgeBase` and managed connector `CreateDataSource` request shapes exist locally.
> It also exposes `GetKnowledgeBase`, `DeleteKnowledgeBase`, `GetDataSource`, and
> `DeleteDataSource`. Still required before implementation: prove the calls succeed in the
> target eu-west-1 account and capture the exact JSON payloads/responses used by the custom
> resource.
>
> **Codex research 2026-06-22:** official public AWS API docs still lag/conflict with the
> local CLI model: the public `CreateKnowledgeBase` API page and user-guide API example still
> describe the older `VECTOR` + `storageConfiguration` path, while the local AWS CLI
> `2.35.9` help says `knowledgeBaseConfiguration.type=MANAGED`,
> `managedKnowledgeBaseConfiguration.embeddingModelType=MANAGED`, and "No vector store
> configuration is required for managed knowledge bases." The local `create-data-source`
> help also exposes `dataSourceConfiguration.type=MANAGED_KNOWLEDGE_BASE_CONNECTOR` and
> `managedKnowledgeBaseConnectorConfiguration` for S3/Confluence/Custom-style managed
> connectors. CloudFormation still only allows `VECTOR | KENDRA | SQL`, so `ManagedKbConstruct`
> should still use a Lambda-backed SDK custom resource unless AWS ships native CFN support.
>
> **User decision 2026-06-22:** live managed-KB create/get/delete and managed data-source
> create/delete are known-good in eu-west-1; do not hold the plan on another disposable proof.
> Implementation source of truth for `ManagedKbConstruct`: the latest AWS SDK model
> (`@aws-sdk/client-bedrock-agent` 3.1073.0 inspected by Codex) plus the user-verified console
> behavior. CloudFormation/CDK still lag, so keep the Lambda-backed SDK custom resource.

---

## 5b. Agentic retrieval runtime API shape verified (feeds the cutover spot check)  ·  feeds #2 / [VERIFY] D

The `bedrock-agentic` adapter (legacy Managed KB path) must call an agentic retrieval runtime
operation. Do not rely on inferred method names.

- [x] The target SDK/API exposes the agentic retrieval operation and its exact name.
- [x] Request shape confirmed for messages/query, retrievers/KB IDs, `foundationModelType`
      (`MANAGED`/`CUSTOM`), `modelArn`, `maxAgentIteration`, `generateResponse`, and Guardrail
      config.
- [x] Response/event stream shape confirmed for answer text, citations, and trace events.
- [x] Token-usage caveat recorded: the verified stream shape does not guarantee token usage
      fields, so `CUSTOM` cost must be reconciled from Cost Explorer/billing.

```bash
pnpm view @aws-sdk/client-bedrock-agent-runtime version  # 3.1073.0 on 2026-06-22
python3 -m pip index versions boto3                    # 1.43.34 on 2026-06-22
```

**Record:** agentic runtime shape confirmed? ☑ yes ☐ no →

> **Local CLI fact-check 2026-06-22:** AWS CLI `2.35.9` does **not** list
> `agentic-retrieve-stream` under `bedrock-agent-runtime`; the command fails as an invalid
> choice. Treat the `AgenticRetrieveStream` request/response shape as **not verified** until a
> newer SDK/CLI, direct API reference, or target-account proof exposes it.
>
> **Codex research 2026-06-22 (updated):** the latest JavaScript SDK
> `@aws-sdk/client-bedrock-agent-runtime@3.1073.0` exports `AgenticRetrieveStreamCommand`;
> latest botocore `1.43.34` includes `AgenticRetrieveStream` with `POST /agenticRetrieveStream`;
> and the public AWS API reference page now documents `AgenticRetrieveStream`. Request fields
> include `messages`, `retrievers[].configuration.knowledgeBase.knowledgeBaseId`,
> `agenticRetrieveConfiguration.foundationModelType`, nested CUSTOM
> `foundationModelConfiguration...modelArn`, `maxAgentIteration`, `policyConfiguration`,
> `userContext`, and `generateResponse`. Response events include `responseEvent.text`,
> `result.generatedResponse.answer/citations/results`, and `traceEvent`.
>
> **Important:** do **not** switch the design to `RetrieveAndGenerate`. Current SDK/docs state
> `RetrieveAndGenerate` / `RetrieveAndGenerateStream` cannot be used with managed knowledge
> bases; use `AgenticRetrieveStream` or `Retrieve`. The AWS CLI gap is explained by streaming
> operation/tooling lag, not by absence of the API. The measured-comparison script now requires
> `boto3==1.43.34`.

---

## 6. Write findings back into the docs  ·  ticket #1 acceptance

- [ ] Update **`docs/01_architecture.md §8`** ([VERIFY] A/B/C/D) with the captured results.
      - [x] `[VERIFY] A (a)` Managed KB + managed vector-store creation finding written back 2026-06-22.
      - [x] `[VERIFY] A (b)` connector-presence finding written back 2026-06-22.
- [ ] If Confluence is preview/absent → flag for **ticket #12** (route those spaces via the S3 path).
- [x] Agentic runtime operation visible in current SDK/API → update the measured-comparison script with the proven method/shape.
- [x] Mark ticket #1 acceptance criteria complete in `docs/08_tickets.md`.

---

## Outcome

- ☑ **GREEN FOR THE NEXT PHASE (2026-06-22)** - Managed KB availability,
  managed vector store, required connectors, cheap/capable model access, managed-KB SDK shape,
  and `AgenticRetrieveStream` runtime shape are accepted/verified. *(Update 2026-07-16, ADR-0017:
  the S3 Vectors engine is now built in code; the open gate is its first dev deploy then the
  ~30-question cutover spot check - production cutover still waits on those.)*
  - *Screenshot/user-verified:* region = eu-west-1, Managed KB present, managed vector store
    selectable/creatable without BYO OpenSearch/Aurora/Pinecone, model access enabled for
    cheap/capable classes, required connector list, `.metadata.json` sidecar.
  - *SDK/API verified:* managed KB/create data-source shape is present in current AWS SDK
    models; `AgenticRetrieveStream` is present in current JS SDK, botocore, and public API docs.
  - *Still needed before running ticket #2:* exact model IDs/inference profiles, real KB ID,
    representative corpus sample, and the named 20-question owner.
- ☐ ~~STOP~~ - not triggered.
