# ADR-0011 - An AWS claim needs live evidence before code relies on it

- **Status:** accepted. Still holds. Rewritten 2026-11-27 to state the current rule.

## Rule today

Documentation and research notes are a design baseline, not proof. Before code relies on an AWS claim, we capture
live evidence in the target account or on the bill:

1. **Availability:** the service, model or feature exists in eu-west-1 (or the EU Region the rule allows), and we
   can create it.
2. **Provisioning:** CloudFormation or CDK accepts the shape we write, proven by a deploy.
3. **Runtime:** the API call returns the documented shape, proven by a live call.
4. **Pricing:** the measured cost matches the estimate, checked against the bill or Cost Explorer.

Until that evidence exists, the claim stays marked `[VERIFY]` (AGENTS.md rule 10).

Related rule: declare every Bedrock Knowledge Base as a native CloudFormation resource, never a custom resource
(AGENTS.md rule 12). A future Managed Knowledge Base would use `AWS::Bedrock::KnowledgeBase` with `Type: MANAGED`.
The repo pins `aws-cdk-lib` `^2.277.0`, whose L1 types have that property.

## Why

Launch-week AWS facts were often wrong in detail. The live tests found real errors: `CreateDataSource` needed a
connector type the docs did not show, and grounding needed the query (ADR-0008).

## History

- 2026-06-22 and 2026-06-23: live tests in dev confirmed the Managed Knowledge Base, corrected the
  `CreateDataSource` shape and proved `Retrieve`.
- 2026-11-18: CloudFormation gained `Type: MANAGED` for Knowledge Bases; a custom resource was no longer the only
  path. `aws-cdk-lib` 2.277.0 has the L1 properties (D-59).
- 2026-11-25: the Managed Knowledge Base path, its custom resource and `AgenticRetrieveStream` were deleted (D-109,
  D-127). The engine is a classic Knowledge Base on S3 Vectors (ADR-0017).
