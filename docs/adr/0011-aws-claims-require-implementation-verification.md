# AWS claims remain design baselines but require implementation verification

The docs contain AWS claims gathered during launch week for Bedrock Managed Knowledge Base, Agentic Retrieval pricing, and CloudFormation/CDK coverage. We are keeping those claims as the current design baseline rather than downgrading the architecture back to unknowns.

**Decision:** do not build AWS-dependent slices from the prose alone. Before implementation relies on an AWS claim, capture live evidence in the target AWS account or bill:

1. **Availability:** eu-west-1 Managed Knowledge Base, managed vector store, and required connectors exist and can be created.
2. **Provisioning API:** the Lambda-backed custom resource path uses the current AWS SDK managed-KB shapes for `CreateKnowledgeBase` / `CreateDataSource`, async polling, update, and delete in eu-west-1. User verification on 2026-06-22 accepts live create/get/delete as working; do not block the plan on another disposable proof.
3. **Runtime API:** use `AgenticRetrieveStream`, verified on 2026-06-22 against the public AWS API reference, `@aws-sdk/client-bedrock-agent-runtime@3.1073.0`, and botocore `1.43.34`. The local AWS CLI `2.35.9` not exposing `agentic-retrieve-stream` is a CLI/streaming tooling gap, not a design blocker.
4. **Pricing/billing:** current Agentic Retrieval pricing evidence is **not** a Step 0 blocker. Reconcile the measured comparison against the first available bill or Cost Explorer data before budget approval or choosing a `CUSTOM` model.

**Update (2026-06-23 - live verification via `cdk deploy`, eu-west-1 acct <aws-account-id>):** the
verification this ADR demanded has now happened against a live account, not just SDK types:
1. **Availability** - confirmed: the Managed KB created and reached ACTIVE; the S3 data source reached AVAILABLE.
2. **Provisioning API** - confirmed + CORRECTED: `CreateKnowledgeBase`(MANAGED) accepted as built. `CreateDataSource` first FAILED ("Connector type is required in connector parameters"); the live-correct shape is `dataSourceConfiguration.managedKnowledgeBaseConnectorConfiguration.connectorParameters = { type:'S3', version:'1', connectionConfiguration:{ bucketName, bucketOwnerAccountId }, filterConfiguration:{ inclusionPrefixes } }` (a bucket **name**, not ARN). Ingestion op is **`StartIngestionJob`** (not a separate `StartIngest`); an ingestion job indexed 10/10 docs. Metadata sidecars use the **typed** `metadataAttributes` form.
3. **Runtime API** - `Retrieve` verified live (returned cited content). `AgenticRetrieveStream` still needs a live agentic-call proof (needs Bedrock model access enabled first).
4. **Pricing/billing** - still to reconcile against the measured comparison bill.

**Consequences:**
- Claims marked “resolved” in the architecture remain design baselines, not implementation proof.
- Ticket #1 records console/API evidence before scaffolding AWS-dependent code and is complete for measured-comparison prep.
- Ticket #2 records measured cost from the measured comparison.
- Ticket #5 should implement `ManagedKbConstruct` as a Lambda-backed SDK custom resource because latest CDK/CloudFormation still exposes only `VECTOR | KENDRA | SQL` for `AWS::Bedrock::KnowledgeBase`; `AwsCustomResource`/native `CfnKnowledgeBase` is not the right managed-KB path yet.
- Do not write an ADR switching to `RetrieveAndGenerate`: current SDK/docs say `RetrieveAndGenerate` and `RetrieveAndGenerateStream` cannot be used with managed knowledge bases. Use `Retrieve` for the simple baseline and `AgenticRetrieveStream` for agentic retrieval.

## Amendment - 2026-11-18 - CloudFormation now covers the Managed Knowledge Base

The consequence above, "latest CDK/CloudFormation still exposes only `VECTOR | KENDRA | SQL`", is no
longer true. The history above stays as written.

- CloudFormation `AWS::Bedrock::KnowledgeBase` now accepts `KnowledgeBaseConfiguration.Type: MANAGED`
  (alongside `VECTOR | KENDRA | SQL`), with a `ManagedKnowledgeBaseConfiguration` block. Source:
  [AWS CloudFormation template reference, KnowledgeBaseConfiguration](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-properties-bedrock-knowledgebase-knowledgebaseconfiguration.html),
  fetched 2026-11-18.
- `AWS::Bedrock::DataSource` now accepts `MANAGED_KNOWLEDGE_BASE_CONNECTOR`. Source:
  [DataSourceConfiguration](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-properties-bedrock-datasource-datasourceconfiguration.html),
  fetched 2026-11-18.
- So a Lambda-backed custom resource is no longer the only path to a Managed Knowledge Base. This
  ADR does not choose a path; [ADR-0017](0017-owner-selects-s3-vectors-two-stack-target.md) holds
  the engine decision.
- The installed `aws-cdk-lib` 2.260.0 does not yet have the L1 properties. A CDK upgrade is
  required before native CloudFormation can be used. The first CDK version that has them is not
  verified.
