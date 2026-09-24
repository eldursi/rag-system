# Human-operated AWS CDK deployment

This is the short, operational guide for deploying this repository without an AI agent. It is
deliberately prescriptive: an AWS account is easy to create resources in and hard to clean up
afterwards.

Read [DEPLOY.md](DEPLOY.md) for the complete reference and repository file
`deployment/README.md` for the checked-in production configuration contract. This guide tells you
which path is safe to follow.

If this is your first hand-run deployment into a new AWS account, read
[deploy-to-a-new-aws-account.md](deploy-to-a-new-aws-account.md) (repo path:
`docs/deploy-to-a-new-aws-account.md`) first — it is the same procedure written step by step, with
no assumed knowledge of this repository. Come back here for the production path and the review.

## Choose the correct path first

| Your goal | Allowed path | Do not do |
|---|---|---|
| Prove the system in a disposable development account | Run the explicit two-stack CDK commands below from your machine. | Deploy `RagStack`, use `--all`, or set `env=prod`. |
| Deploy the dedicated production account | Start the GitLab review pipeline and manually approve its production job. A human still performs every action; GitLab provides the review record and protection. | Run `cdk deploy` or `npm run deploy:production` from a laptop. |
| Replace an already-running legacy endpoint | Stop here until the written P8a cutover decision and rollback plan exist. | Deploy a legacy `RagStack` into a fresh account merely to retire it. |

The repository now rejects `--context env=prod` outside GitLab CI at the CDK entry point. This is
intentional. Production needs the reviewed configuration hash, account assertion, target-stack
allowlist, protected environment, and manual approval recorded by the GitLab pipeline. You do
**not** need an agent to use it: you submit/review the change and click the protected manual job.

## What CDK creates, and what it cannot create

The production target is exactly these two stacks:

```text
RagIngestionStack  -> corpus S3, text exporters, exact index, S3 Vectors KB,
                      sync workflow, source-control watermarks, OpsAlerts
RagRetrievalStack  -> /query and /feedback API, cost guard, audit, freshness/
                      withdrawal pause, AnswerPolicy, query console
```

`RagRetrievalStack` depends on `RagIngestionStack`; CDK orders them when both are named.
Attachment capture remains disabled (`captureAttachments: false`) for the text-only trial.

CDK cannot create or safely infer these facts. Obtain and record them before deployment:

- destination AWS account ID and a human/CI identity that can deploy in `eu-west-1`;
- model access and the real `eu.` Bedrock inference-profile ARN;
- employee-readable, source-owner-approved GitLab projects and Confluence spaces;
- real GitLab/Confluence credentials, stored only in the created Secrets Manager secrets;
- the Backstage backend's public egress CIDR(s) and the exact browser origin;
- a real operations email address that Hiba monitors;
- activation of the `project` AWS cost-allocation tag after the first tagged resources exist.

Never put credentials, tokens, or passwords in `deployment/production.json`, CDK context, shell
history, Git, or a CI artifact.

## One-time account preparation

Run these commands from the repository root, using your own SSO profile. Replace every angle-
bracket value; do not copy them literally.

```bash
export AWS_PROFILE=<your-sso-profile>
export AWS_REGION=eu-west-1
export AWS_DEFAULT_REGION=eu-west-1

aws sts get-caller-identity
# Confirm the returned 12-digit Account is the intended account before continuing.

npm ci
npx cdk bootstrap aws://<ACCOUNT_ID>/eu-west-1
npm run check
cd ingestion && python3 -m unittest discover -s tests -t . && cd ..
```

In the AWS console, enable the required Bedrock model access in `eu-west-1`, then obtain the
profile ARN rather than typing one:

```bash
aws bedrock list-inference-profiles --region eu-west-1 \
  --query "inferenceProfileSummaries[?contains(inferenceProfileId,'haiku')].[inferenceProfileId,inferenceProfileArn]" \
  --output table
```

Before relying on the query-cost breaker, activate the **`project`** cost-allocation tag in Billing
after its first tagged resources exist. Until AWS starts reporting that tag, the tag-scoped budget
does not protect this system. This is a delayed AWS billing control, not a deployment check.

## Manual development deployment with CDK

Use this only in a disposable development account. It creates the S3 Vectors target stacks with
development removal policies; it is not a production substitute.

1. Establish the exact trusted network value. For the diagnostic console this is your office/VPN
   CIDR. For Backstage, it is the **backend's public egress CIDR**, not employee browser IPs.
2. Run a diff with the same context you intend to deploy:

   ```bash
   npx cdk diff RagIngestionStack RagRetrievalStack \
     --context allowedCidrs=<OFFICE_OR_BACKSTAGE_EGRESS_CIDR> \
     --context allowedOrigins=https://<backstage-host> \
     --context modelArn=<EU_INFERENCE_PROFILE_ARN>
   ```

3. Read the diff. Stop if it names `RagStack`, an optional static-hosting stack, an unexpected
   account/region, replacement of a data-bearing resource, or a wider CIDR/origin than intended.
4. Deploy the same two named stacks:

   ```bash
   npx cdk deploy RagIngestionStack RagRetrievalStack --require-approval any-change \
     --context allowedCidrs=<OFFICE_OR_BACKSTAGE_EGRESS_CIDR> \
     --context allowedOrigins=https://<backstage-host> \
     --context modelArn=<EU_INFERENCE_PROFILE_ARN>
   ```

5. Read the `RagRetrievalStack` `QueryApiEndpoint` output. From an allowlisted machine, run the
   smoke test:

   ```bash
   RAG_BASE_URL="<QueryApiEndpoint output>" npm run smoke
   ```

6. Do not enable scheduled source ingestion until source-owner approval and real source credentials
   are ready. If you deploy with source context, add tokens only to the Secrets Manager secrets
   created by `RagIngestionStack`, then start and observe a controlled text-only sync.

For a less error-prone development path, `./scripts/deploy-dev.sh` performs the same two-stack
selection and defaults to `cdk diff`; add `--deploy` only after reviewing its output.

## Human-approved production deployment

Production is run by GitLab CI, not by an AI agent and not by a laptop. The human procedure is:

1. In a reviewed commit, replace all non-secret placeholders in
   `deployment/production.json`: account ID, model profile ARN, approved GitLab/Confluence scope,
   CIDRs, Backstage origin, base URLs, daily cap, and operations email. Keep
   `captureAttachments` `false`.
2. Validate the file locally; this performs no AWS action:

   ```bash
   npm run deploy:validate -- --config deployment/production.json
   ```

3. Configure the real GitLab project/runner, protected branch, protected `production`
   environment, short-lived AWS identity, and protected `DEPLOYMENT_ENABLED=true` variable. The
   checked-in GitLab URL is intentionally a nonroutable placeholder and must be replaced in the
   actual project configuration.
4. Push the reviewed commit. Let the `deployment:review` job assert STS identity and produce the
   CDK diff artifact. Review that exact artifact.
5. Manually approve `deployment:production`. It consumes only the review artifact for the same Git
   revision, configuration hash, account, and target stack pair.
6. Populate the created source secrets, run one controlled text-only sync, and retain the outputs,
   trace IDs, alert confirmation, and test results as P6/P7 evidence.

If any fact changes after reviewing the diff, make a new commit and start again. Do not edit a
running stack in the console to avoid the review gate.

## Required post-deployment proof

The CloudFormation success state is not a release decision. Before trial traffic, prove:

- an untrusted browser origin produces no query work or feedback write;
- a logged-out Backstage session is denied and an authenticated session reaches the proxy;
- Backstage's observed egress is admitted, while direct non-allowlisted API access is denied;
- a grounded answer has usable citations, an unsupported question refuses honestly, and feedback
  records successfully;
- a stale/missing source watermark and an urgent withdrawal pause block both Exact Match and
  generated answers; verified removal plus explicit resume restores availability;
- source sync handles a partial failure/overlap safely; alert delivery, audit/log retention,
  feedback expiry, cost tag attribution, and a manual restore/re-index drill are evidenced.

Use `frontend/packages/backstage-plugin-rag/README.md` for the Backstage host route, sidebar,
proxy, and authentication configuration.

## Principal-engineer review

### What is strong

- The ingestion/retrieval stack split is a good operational seam: one stack owns corpus and source
  completion evidence; the other owns user-serving control, cost, audit, and answer policy.
- Production configuration is versioned, non-secret, account-bound, and limited to the two target
  stacks. The review artifact pins revision and configuration bytes.
- The service fails closed for unknown/stale source state and urgent withdrawal, rather than
  returning a plausible but unsafe answer.
- Text-only ingestion is explicit; BDA/attachments cannot turn on accidentally.

### Risks to manage deliberately

| Severity | Finding | Required response |
|---|---|---|
| High | A successful CDK deployment proves infrastructure creation, not source correctness, proxy authentication, freshness, or answer quality. | Treat the post-deployment proof above as a launch gate; do not label a green stack as production-ready. |
| High | The network allowlist plus Backstage proxy is not document-level authorization. | Index only employee-readable, source-owner-approved content; do not claim SSO/ACL enforcement that is not implemented. |
| High | The cost-allocation tag/budget is delayed and can initially be inert. | Activate and verify the tag in Cost Explorer; retain the query-count cap and kill switch as independent controls. |
| Medium | `RagStack` is legacy and still synthesized alongside target stacks. | Name only `RagIngestionStack` and `RagRetrievalStack`; never use `--all` in a fresh or production account. |
| Medium | Real source onboarding can introduce stale, withdrawn, or mis-scoped content. | Start with a small approved text corpus and exercise pause, deletion, and re-index workflows before broadening scope. |
| Medium | The Backstage plugin is package-tested but not yet proven in the destination host. | Install the exact tarball, test logged-out denial and authenticated proxy behavior, and record the actual egress before trial access. |
| Deferred | Attachments, per-document ACLs, and general-use evaluation are intentionally absent. | Keep attachments off, retain experimental labeling, and do not promote to general use until P8b evidence exists. |

## Stop conditions and rollback

Stop and investigate rather than pressing through if the account/region, stack list, model ARN,
CIDR/origin, source scope, or diff differs from the reviewed values. Use the query kill switch or
the latched withdrawal pause to contain answering; pause ingestion when corpus integrity is in
doubt. Roll back the compatible configuration/endpoint before considering destructive actions.

Do not destroy production resources to "start over". `RETAIN` is not a backup, and a re-index or
manual restore must be tested before relying on it.
