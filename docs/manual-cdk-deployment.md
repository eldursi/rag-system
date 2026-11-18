# Human-operated AWS CDK deployment: the production path and the launch gate

**This page covers production and the decision to launch.** It is deliberately prescriptive: an AWS
account is easy to create resources in and hard to clean up afterwards.

For the procedure itself — account preparation and a development deployment, one command at a time —
use [deploy-to-a-new-aws-account.md](deploy-to-a-new-aws-account.md) (repo path:
`docs/deploy-to-a-new-aws-account.md`). It used to be written out here as well; one procedure in two
places is how the two copies drift apart, so this page now defers to it and keeps what is only here:
the production procedure, the proof required before trial traffic, the principal-engineer review and
the stop conditions.

[DEPLOY.md](DEPLOY.md) is the command-and-flag reference; `deployment/README.md` is the checked-in
production configuration contract.

## Choose the correct path first

| Your goal | Allowed path | Do not do |
|---|---|---|
| Prove the system in a disposable development account | Follow [deploy-to-a-new-aws-account.md](deploy-to-a-new-aws-account.md), which names the two target stacks explicitly. | Deploy `RagStack`, use `--all`, or set `env=prod`. |
| Deploy the dedicated production account | Start the GitLab review pipeline and manually approve its production job. A human still performs every action; GitLab provides the review record and protection. | Run `cdk deploy` or `pnpm run deploy:production` from a laptop. |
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

## Account preparation and a development deployment

Both were written out here and again, step by step, in
[deploy-to-a-new-aws-account.md](deploy-to-a-new-aws-account.md) (repo path:
`docs/deploy-to-a-new-aws-account.md`). Two copies of one procedure is one copy too many, and the
step-by-step version is the one that states what a good result looks like after each command and
what to do when it fails. **Follow it, then come back here** for the production path and the
launch gate below.

The short form, for orientation only:

```bash
export AWS_PROFILE=<your-sso-profile> AWS_REGION=eu-west-1 AWS_DEFAULT_REGION=eu-west-1
aws sts get-caller-identity          # confirm the 12-digit account before anything else
pnpm install --frozen-lockfile && pnpm run check
# console: Bedrock -> Model access -> Claude Sonnet 4.5 + Titan Text Embeddings V2, eu-west-1
pnpm exec cdk bootstrap aws://<ACCOUNT_ID>/eu-west-1
./scripts/deploy-dev.sh              # diff only; --deploy to apply
```

`./scripts/deploy-dev.sh` exists because `RagRetrievalStack` needs `modelArn` and `allowedCidrs` on
**every** deploy and both defaults are self-breaking. It reads the model ARN live from Bedrock and
detects your public IP, so neither is typed.

**A development deployment does not produce a `/query` that answers.** With no source configured
the query Lambda refuses to start; with one configured the seeded corpus switches off and the
freshness gate has no watermark to clear. That is the fail-closed design, not a misconfiguration,
and there is no flag combination around it - see the guide above and the open item on the board.

## Human-approved production deployment

Production is run by GitLab CI, not by an AI agent and not by a laptop. The human procedure is:

1. In a reviewed commit, replace all non-secret placeholders in
   `deployment/production.json`: account ID, model profile ARN, approved GitLab/Confluence scope,
   CIDRs, Backstage origin, base URLs, daily cap, and operations email. Keep
   `captureAttachments` `false`.
2. Check the file locally; neither command performs an AWS action:

   ```bash
   # shape only - schema, key set, CIDR/ARN formats. Exits 0 on the checked-in template.
   pnpm run deploy:validate --config deployment/production.json
   # readiness - names every field still holding a placeholder, all in one pass.
   pnpm run deploy:review --config deployment/production.json
   ```

   Run both. `validate` passing does **not** mean the config is deployable: it is structural, and
   it stays green while every destination fact is still `replace-me`. `review` is the one that
   tells you what is missing, and it is what CI runs before the protected deploy job.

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
