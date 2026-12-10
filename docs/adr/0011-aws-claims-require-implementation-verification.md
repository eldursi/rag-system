# ADR-0011 - An AWS claim needs live evidence before code relies on it

- **Status:** accepted
- **Date:** 2026-06-22
- **Decision:** Code relies on an AWS claim only after live evidence from the target account or the bill confirms it, and every Bedrock Knowledge Base is a native CloudFormation resource.
- **Decided by:** owner

## Context

AWS documentation and research notes describe what a service is meant to do. The system is built on new Bedrock features, and the facts about them are often wrong in detail. For example, the `CreateDataSource` call needed a connector type that the documentation did not show, and contextual grounding needed the query as well as the source and the answer (ADR-0008). Code written on a wrong claim fails at deploy time or at run time, and a wrong price estimate shows up on the bill.

## Decision

Documentation and research notes are a design baseline, not proof. Before code relies on an AWS claim, we capture live evidence in the target account or on the bill:

1. **Availability:** the service, model or feature exists in eu-west-1 (or the EU Region the rule allows), and we can create it.
2. **Provisioning:** CloudFormation or CDK accepts the shape we write, proven by a deploy.
3. **Runtime:** the API call returns the documented shape, proven by a live call.
4. **Pricing:** the measured cost matches the estimate, checked against the bill or Cost Explorer.

Until that evidence exists, the claim stays marked `[VERIFY]` (AGENTS.md rule 10).

Every Bedrock Knowledge Base is declared as a native CloudFormation resource, never as a custom resource (AGENTS.md rule 12). A Managed Knowledge Base uses `AWS::Bedrock::KnowledgeBase` with `Type: MANAGED`. The repo pins `aws-cdk-lib` `^2.277.0`, whose L1 types have that property. The engine is a classic Knowledge Base on S3 Vectors (ADR-0017).

## Consequences

- Each AWS claim costs a live test before code uses it. The test finds errors that the documentation hides.
- A claim without evidence carries the `[VERIFY]` mark, so a reader can see what is unproven.
- No custom resource exists for a Knowledge Base, so CloudFormation manages its whole lifecycle.
- We revisit this decision if AWS documentation proves reliable for new features, or if live tests stop finding errors.
