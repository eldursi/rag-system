# Questions for the deployer-side agent

> Dated record of 2026-11-18 (pre-build questions; moved here by D-110). Later decisions: `DEPLOYER.md` section 2 replaced these questions, and it is the start page for the company account. Do not send this list.

Paste this into the agent on the deployment computer. It knows the company Backstage and the other
repos deployed to the target AWS account. Bring its answers back to the builder **before the build
starts**: some answers need code, and the deployer may change only configuration.

---

I am preparing a service called rag-system for deployment into the AWS account you work with
(region eu-west-1). Users reach it from Backstage through the Backstage backend proxy. It is an
API Gateway REST API (`POST /query`, `POST /feedback`, plus a `GET /` console page) in front of a Lambda function. Please answer
from what is already deployed and configured. Do not change anything. For each answer, name the
repo, file or resource it comes from.

1. **API protection.** How are the other APIs that Backstage calls protected? For example: IAM
   authorization with requests signed by the Backstage backend, a private API Gateway endpoint
   through a VPC endpoint, a secret header added by the proxy and checked by an authorizer, an API
   key, or a JWT/OIDC authorizer. Give the exact inputs it needs, such as a role ARN, a VPC
   endpoint id, a header name and where its secret is stored, or an issuer and audience.
2. **Backstage proxy.** Show one existing `proxy.endpoints` entry for such an API (with secrets
   redacted): target URL form, headers, `credentials` setting and allowed methods.
3. **Backstage frontend.** Does the Backstage app use the new frontend system or the legacy
   `createPlugin` and `createRoutableExtension` APIs? Which Backstage version, and which MUI version
   do plugins use?
4. **Network.** Does Backstage run in a VPC in this account, or in another account? Is there an
   `execute-api` VPC endpoint already?
5. **Conventions.** Required tags, naming prefixes, KMS keys, log retention, or a permissions
   boundary that CDK roles must use. Is the CDK bootstrap stack already in place, and with which
   qualifier?
6. **Alerts.** Where should operational alerts go: an email list, or an existing SNS topic or
   chat channel?
7. **Cost.** Is the account in an AWS Organization? Who can activate cost-allocation tags?
8. **CI.** How do the other repos deploy to this account: GitLab CI, GitHub Actions or another
   tool? Through which role?

---

Answers map to tickets:

| Question | Ticket |
|---|---|
| 1, 2, 4 | 52 (API protection) |
| 2, 3 | 19 (Backstage plugin) |
| 5 | 00d (preflight) and 00e (deploy guide) |
| 6, 7 | 34 (go-live) |
| 8 | 34 (CI choice) |
