# RAG text-pilot scope fact check

Date: 2026-09-22

Scope: production pilot with GitLab + Confluence page text, one engineer, GitLab CI retained; keep raw attachment capture/BDA and Jira disabled. This is a read-only review. No repository files were edited, no packages were installed, and no AWS account/API calls were made.

## Result

The intended source flags are:

```text
--context env=prod
--context modelArn=<live eu. inference-profile ARN>
--context allowedCidrs=<office-or-VPN CIDR[,CIDR...]>
--context gitlabProjects=<approved/group/repo[,approved/other/repo]>
--context gitlabBaseUrl=<self-managed URL, or omit for gitlab.com>
--context confluenceBaseUrl=https://<tenant>.atlassian.net
--context confluenceSpaces=<approved SPACEKEY[,SPACEKEY...]>
```

Omit `bdaProfileArn` and `bdaProjectArn`; do not provide any `JIRA_*` environment variables. Populate the GitLab and Confluence Secrets Manager values after the stacks exist. With either exporter configured, the Standard Step Functions workflow is the one sync owner and runs configured branches sequentially.

That configuration makes BDA extraction inactive and Jira inactive, but it does **not** make the pilot text-only at the binary boundary. The current Confluence exporter always lists page attachments and downloads/stores allowlisted image/PDF types. There is no context or environment flag that disables this capture. A small implementation change is required before calling the pilot “text only.”

## Source facts

### Confluence text and source activation

- `confluenceSpaces` is parsed as CSV space keys; an empty list leaves the workflow inactive and the Confluence client rejects zero spaces. `confluenceBaseUrl` and the `ConfluenceToken` secret are required by the Lambda. [DEPLOY.md](../Users/hibaeldursi/Library/Mobile%20Documents/com~apple~CloudDocs/Desktop/Work/AI%20Projects/rag-system/DEPLOY.md) does not have a stable relative link from `/tmp`; repository refs below are the authoritative citations.
- The target `RagIngestionStack` creates separate GitLab and Confluence data-source IDs. `workflowActive` is true when either `gitlabProjects` or `confluenceSpaces` is non-empty; the configured branches are passed to the Standard state machine. `rag-system/infra/ingestion-stack.ts:102-156`.
- Confluence pages are fetched from storage-format XHTML and converted deterministically to Markdown-like text. Image/attachment references become inline `[image: filename]` markers. `rag-system/ingestion/confluence_export/confluence_client.py:46-89`; `rag-system/ingestion/confluence_export/content.py:32-71`.
- The Confluence page secret must be JSON `{"email":"...","token":"..."}` and the client uses Confluence Cloud Basic auth. `rag-system/ingestion/confluence_export/handler.py:25-47`; `rag-system/infra/constructs/confluence-ingestion-construct.ts:18-25`.
- GitLab remains Markdown-only by owner constraint; its exporter requires an allowlist and writes the S3 evidence spine. `rag-system/docs/13_connecting_data_sources.md:21-42`; `rag-system/ingestion/README.md:13-31`.

### Attachments and manifests

- The Confluence API client always implements `list_attachments(page)` and `download_attachment(att)`. `rag-system/ingestion/confluence_export/confluence_client.py:91-121`.
- On every page, sync calls `source.list_attachments(page)`. For media types in `CAPTURED_MEDIA_TYPES` (PNG, JPEG, GIF, SVG, WebP, PDF), it downloads changed versions and stores raw bytes under `confluence-attachments/<space>/<page_id>/<attachment_id>-<filename>`. Other media are skipped after listing. `rag-system/ingestion/confluence_export/models.py:8-17`; `rag-system/ingestion/confluence_export/sync.py:44-88`.
- The Confluence manifest is `ingestion-state/confluence-manifest.json` and has both `pages` and `attachments` maps. It records attachment version, sidecar SHA, and S3 key; removed entries are tombstoned. `rag-system/ingestion/confluence_export/content.py:23-27`; `rag-system/ingestion/confluence_export/sync.py:20-33,69-106`.
- Raw attachments are outside `INDEXED_PREFIXES` (`gitlab/`, `confluence/`), so the KB does not index them directly. `rag-system/infra/config.ts:25-28`; `rag-system/infra/constructs/s3-vectors-kb-construct.ts:104-108`.
- The BDA extractor reads raw binaries and writes extracted Markdown plus sidecars into `confluence/`; its separate manifest is `ingestion-state/attachment-extract-manifest.json`. `rag-system/ingestion/attachment_extract/content.py:11-19`; `rag-system/ingestion/attachment_extract/sync.py:49-86,222-240`.

### BDA off versus binary capture off

- `AttachmentExtractConstruct` sets `scheduleEnabled: Boolean(props.bdaProfileArn)`. Without `bdaProfileArn`, the nightly BDA schedule is off and `BDA_PROFILE_ARN` is omitted; if manually invoked, the handler fails fast because that variable is required. `rag-system/infra/constructs/attachment-extract-construct.ts:18-25,51-65`; `rag-system/ingestion/attachment_extract/config.py:20-45`.
- The construct is still synthesized even with no profile and retains a Lambda/IAM surface; only its schedule is disabled. It is not a complete “no BDA resources” switch. `rag-system/infra/ingestion-stack.ts:159-168`; `rag-system/infra/constructs/attachment-extract-construct.ts:69-85`.
- The Confluence exporter has no `captureAttachments`/`attachmentsEnabled` setting. Therefore omitting `bdaProfileArn` prevents BDA calls but does not prevent attachment listing, download, S3 writes, or the Confluence attachment manifest. This is confirmed by the unconditional loop in `rag-system/ingestion/confluence_export/sync.py:69-106`; the existing test explicitly expects a binary write at `rag-system/ingestion/tests/test_confluence_sync.py:83-95`.

### Jira off

- The production composition selects `NoopLiveData` unless all three `JIRA_BASE_URL`, `JIRA_EMAIL`, and `JIRA_API_TOKEN` are present. `rag-system/src/compose.ts:168-180`.
- `QueryApiConstruct` does not inject any Jira variables; there is no Jira context flag in the production stack wiring. `rag-system/infra/constructs/query-api-construct.ts:104-124`.
- Thus the pilot should not set Jira variables or add a Jira secret. A query containing a Jira-looking key will use the no-op adapter and remain document-only.

### Fresh workstation and new-account facts

- The repo pins Node/CDK dependencies in `package-lock.json`; the clean workstation checkpoint is `npm ci`, then `npm run check`. `rag-system/package.json:7-31`; `rag-system/AGENTS.md` “Green Checkpoint”.
- Ingestion Lambda code uses only the Python standard library plus the Lambda runtime's boto3; local ingestion tests use stdlib `unittest`. `rag-system/ingestion/requirements.txt:1-12`; `rag-system/ingestion/README.md:68-77`. Python 3 is needed only to run those local tests, not to bundle the Lambda.
- The target production deployment is only `RagIngestionStack` + `RagRetrievalStack`; the legacy `RagStack` is a dev side-by-side artifact. `rag-system/docs/12_production_deployment.md:1-9`.
- A new account/region requires AWS credentials for the correct account, `eu-west-1`, and CDK bootstrap: `npx cdk bootstrap aws://<ACCOUNT_ID>/eu-west-1`. `rag-system/DEPLOY.md:19-37`; `rag-system/docs/12_production_deployment.md:20-28`. AWS documents that each account/Region environment must be bootstrapped separately: <https://docs.aws.amazon.com/cdk/v2/guide/bootstrapping-env.html>.
- The account needs the deploy principal's create permissions across CloudFormation, IAM, S3, Bedrock, DynamoDB, Lambda, API Gateway, Step Functions, Secrets Manager, SNS, and Budgets. `rag-system/DEPLOY.md:29-33`.
- The S3 Vectors target requires Titan Text Embeddings V2 and a chosen `eu.` generation inference profile; the exact ARN must be read live and supplied as `modelArn`. `rag-system/DEPLOY.md:54-70`; `rag-system/docs/12_production_deployment.md:29-35`.
- AWS's inference-profile guidance says the model must be enabled in the calling Region and IAM/SCP controls must allow the destination Regions in the profile; this matters for a clean account using a geographic `eu.` profile: <https://docs.aws.amazon.com/bedrock/latest/userguide/inference-profiles-support.html> and <https://docs.aws.amazon.com/bedrock/latest/userguide/inference-profiles-prereq.html>.
- Activate the `project` cost-allocation tag in Billing after the first tagged deployment; until activation the filtered budget matches no spend. `rag-system/DEPLOY.md:38-50`; `rag-system/infra/config.ts:9-22`.
- Production safety requires `--context env=prod` (RETAIN stateful resources and termination protection). `rag-system/docs/12_production_deployment.md:37-55`.
- The current `.gitlab-ci.yml` only runs validation; its production deploy stage is commented out. `rag-system/.gitlab-ci.yml:1-5,37-58`. This conflicts with the repository rule that production deploys go through GitLab CI with a manual approval and visible `cdk diff` (`rag-system/CLAUDE.md`, Deployment section). GitLab CI deploy wiring is therefore a remaining production prerequisite if that rule is retained.

## Minimal plan corrections

1. Keep the source flags above; omit both BDA context values and all Jira variables. Populate service-account credentials after deploy, with source-owner approval for the selected employee-readable repos/spaces.
2. Add one explicit Confluence text-only switch before the pilot, defaulting to `false` for attachment capture (for example, a `captureAttachments` context/env value). When false, do not call `list_attachments`, do not call `download_attachment`, do not write `confluence-attachments/`, and keep the Confluence manifest's attachment map empty. Preserve page text and its `[image: filename]` marker unless the pilot definition also requires those markers removed.
3. Gate `AttachmentExtractConstruct` on the same feature choice and/or a real `bdaProfileArn`, so the text-only production pilot has no active BDA schedule. For a genuinely absent BDA surface, omit the construct entirely; merely omitting the profile leaves a disabled Lambda and IAM policy in the synthesized stack.
4. If an existing bucket has already captured binaries, perform an explicit one-time cleanup/tombstone migration before enabling text-only mode. A fresh production account avoids this state; the current code has no config-only cleanup switch.
5. Retain GitLab CI validation and add the production deploy/manual-approval stage required by `CLAUDE.md`; show `cdk diff` with the exact production flags before deployment. No SLA or cadence change is required for this scope; the existing nightly Standard workflow is sufficient.
6. Before first production traffic, verify the live model ARN, Bedrock access/profile routing, real CIDRs, cost-tag activation, Secrets Manager values, and a smoke query from an allowlisted host. These are account/source checks, not assumptions that can be closed by local synth.

## Open verification items

- The current Confluence client comments mark real-tenant pagination, attachment redirects, and required expansions as `[VERIFY]` at first live run: `rag-system/ingestion/confluence_export/confluence_client.py:5-7`.
- The BDA request/status/output/IAM shapes remain `[VERIFY]` in the adapter comments: `rag-system/ingestion/attachment_extract/aws_adapters.py:1-9,117-147`. They are irrelevant if BDA is omitted and the extractor is not deployed/enabled.
- Confluence credentials/space permissions and first real sync remain target-account checks; the repo's own source guide requires a service account with read access only to approved spaces: `rag-system/docs/13_connecting_data_sources.md:71-105`.

## External references consulted

- AWS CDK bootstrapping: <https://docs.aws.amazon.com/cdk/v2/guide/bootstrapping-env.html>
- Bedrock model access: <https://docs.aws.amazon.com/bedrock/latest/userguide/model-access.html>
- Bedrock inference profiles and cross-Region/SCP requirements: <https://docs.aws.amazon.com/bedrock/latest/userguide/inference-profiles-support.html>
- Bedrock inference-profile prerequisites: <https://docs.aws.amazon.com/bedrock/latest/userguide/inference-profiles-prereq.html>
- BDA `InvokeDataAutomationAsync` API shape (only relevant if BDA is later enabled): <https://docs.aws.amazon.com/bedrock/latest/APIReference/API_data-automation-runtime_InvokeDataAutomationAsync.html>
