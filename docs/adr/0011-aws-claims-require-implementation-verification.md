# AWS claims remain design baselines but require implementation verification

The docs hold AWS claims that we gathered in launch week. They cover the Bedrock Managed Knowledge Base, the pricing of Agentic Retrieval, and the coverage of CloudFormation and CDK. A Knowledge Base (KB) is the AWS store that holds our documents for search. We keep these claims as the current design baseline. We do not step back to treating the architecture as unknown.

**Decision:** we do not build slices that depend on AWS from the prose alone. Before the implementation relies on an AWS claim, we capture live evidence in the target AWS account or on the bill:

1. **Availability:** the Managed Knowledge Base, the managed vector store and the connectors that we need exist in eu-west-1, and we can create them.
2. **Provisioning API:** the custom resource path that uses a Lambda function must use the current AWS SDK shapes for the managed KB. These are `CreateKnowledgeBase` and `CreateDataSource`, plus polling for the async result, update and delete, all in eu-west-1. The user verified on 2026-06-22 that a live create, get and delete work. Do not block the plan on another disposable proof.
3. **Runtime API:** we use `AgenticRetrieveStream`. We verified it on 2026-06-22 against the public AWS API reference, `@aws-sdk/client-bedrock-agent-runtime@3.1073.0` and botocore `1.43.34`. The local AWS CLI `2.35.9` does not offer `agentic-retrieve-stream`. This is a gap in the CLI and its streaming support. It is not a blocker for the design.
4. **Pricing and billing:** the current evidence on Agentic Retrieval pricing is **not** a blocker for Step 0. Before we approve the budget or choose a `CUSTOM` model, we compare the measured results with the first bill or Cost Explorer data that we can get.

**Update (2026-06-23 - live verification through `cdk deploy`, eu-west-1 acct <aws-account-id>):** the verification that this ADR asked for has now happened against a live account. We no longer rely only on SDK types.
1. **Availability** - confirmed. The Managed KB was created and reached ACTIVE. The S3 data source reached AVAILABLE.
2. **Provisioning API** - confirmed and CORRECTED. `CreateKnowledgeBase`(MANAGED) worked as we built it. `CreateDataSource` first FAILED ("Connector type is required in connector parameters"). The shape that works live is `dataSourceConfiguration.managedKnowledgeBaseConnectorConfiguration.connectorParameters = { type:'S3', version:'1', connectionConfiguration:{ bucketName, bucketOwnerAccountId }, filterConfiguration:{ inclusionPrefixes } }`. It takes a bucket **name**, not an ARN. The operation that starts ingestion is **`StartIngestionJob`**. There is no separate `StartIngest`. One ingestion job indexed 10 of 10 documents. The metadata sidecars (small JSON files stored next to each document) use the **typed** `metadataAttributes` form.
3. **Runtime API** - `Retrieve` is verified live. It returned cited content. `AgenticRetrieveStream` still needs a proof with a live agentic call. For that, we must first turn on Bedrock model access.
4. **Pricing and billing** - we still must compare these with the bill from the measured comparison.

**Consequences:**
- Claims that the architecture marks as “resolved” stay design baselines. They are not proof of the implementation.
- Ticket #1 records evidence from the console and the API before we scaffold code that depends on AWS. It is complete as preparation for the measured comparison.
- Ticket #2 records the measured cost from the measured comparison.
- Ticket #5 should build `ManagedKbConstruct` as a custom resource that uses the SDK and runs in a Lambda function. The reason is that the latest CDK and CloudFormation still offer only `VECTOR | KENDRA | SQL` for `AWS::Bedrock::KnowledgeBase`. `AwsCustomResource` and the native `CfnKnowledgeBase` are not yet the right path for a managed KB.
- Do not write an ADR that switches to `RetrieveAndGenerate`. The current SDK and docs say that `RetrieveAndGenerate` and `RetrieveAndGenerateStream` cannot be used with managed knowledge bases. Use `Retrieve` for the simple baseline. Use `AgenticRetrieveStream` for agentic retrieval.

## Amendment - 2026-11-18 - CloudFormation now covers the Managed Knowledge Base

One consequence above is no longer true: "latest CDK/CloudFormation still exposes only `VECTOR | KENDRA | SQL`". The history above stays as written.

- CloudFormation `AWS::Bedrock::KnowledgeBase` now accepts `KnowledgeBaseConfiguration.Type: MANAGED`. It sits beside `VECTOR | KENDRA | SQL`, and it has a `ManagedKnowledgeBaseConfiguration` block. Source: [AWS CloudFormation template reference, KnowledgeBaseConfiguration](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-properties-bedrock-knowledgebase-knowledgebaseconfiguration.html), fetched 2026-11-18.
- `AWS::Bedrock::DataSource` now accepts `MANAGED_KNOWLEDGE_BASE_CONNECTOR`. Source: [DataSourceConfiguration](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-properties-bedrock-datasource-datasourceconfiguration.html), fetched 2026-11-18.
- So a custom resource that runs in a Lambda function is no longer the only way to get a Managed Knowledge Base. This ADR does not choose a path. [ADR-0017](0017-owner-selects-s3-vectors-two-stack-target.md) holds the decision on the engine.
- The installed `aws-cdk-lib` 2.260.0 does not yet have the L1 properties. (L1 constructs are the CDK classes that map one to one onto CloudFormation resources.) We need a CDK upgrade before we can use native CloudFormation. We have not verified which CDK version is the first to have them.
- **Update (2026-11-18, doc review).** The repo now pins `aws-cdk-lib` `^2.277.0` (`package.json`, D-59), and 2.277.0 is installed. Its generated types have the L1 properties: `CfnKnowledgeBase` has `managedKnowledgeBaseConfiguration`, and `CfnDataSource` has `managedKnowledgeBaseConnectorConfiguration` (`node_modules/aws-cdk-lib/aws-bedrock/lib/bedrock.generated.d.ts`). So no CDK upgrade is needed any more. The first version that has them is still not verified.

## Update - 2026-11-25 - the Managed KB path is deleted (D-109, D-127)

The `ManagedKbConstruct` custom resource of ticket #5, `AgenticRetrieveStream` and the managed-KB adapter no longer exist. The engine is a classic Knowledge Base on S3 Vectors (ADR-0017). A future Managed KB must be a native `AWS::Bedrock::KnowledgeBase` with `Type: MANAGED`, never a custom resource (AGENTS.md rule 12). The rule of this ADR stands: verify an AWS claim live before code relies on it.
