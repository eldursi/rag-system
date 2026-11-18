# Human-operated AWS CDK deployment: the production path and the launch gate

**This page covers the production deployment and the decision to launch.** It is strict on purpose.
In an AWS account, it is easy to create resources and hard to clean them up afterwards.

For account preparation and a development deployment, one command at a time, use
[deploy-to-a-new-aws-account.md](deploy-to-a-new-aws-account.md) (repo path:
`docs/deploy-to-a-new-aws-account.md`). We used to write that procedure out here as well. But when 1
procedure lives in 2 places, the 2 copies drift apart. So this page now points to that guide. This
page keeps only what is not in the guide: the production procedure, the proof that you need before
trial traffic, the principal-engineer review and the stop conditions.

[DEPLOY.md](DEPLOY.md) lists the commands and flags. `deployment/README.md` is the checked-in
contract for the production configuration.

## Choose the correct path first

| Your goal | Allowed path | Do not do |
|---|---|---|
| Prove the system in a disposable development account | Follow [deploy-to-a-new-aws-account.md](deploy-to-a-new-aws-account.md), which names the two target stacks explicitly. | Use `--all`, or set `env=prod`. |
| Deploy the dedicated production account | Start the GitLab review pipeline and manually approve its production job. A human still performs every action; GitLab provides the review record and protection. | Run `cdk deploy` or `pnpm run deploy:production` from a laptop. |
| Replace an already-running legacy endpoint | Stop here until the written P8a cutover decision and rollback plan exist. | Build a copy of the old stack to retire it. The old `RagStack` code was deleted (D-109). |

The repository now rejects `--context env=prod` outside GitLab CI. The check sits at the entry point
of CDK (the AWS Cloud Development Kit, which describes the infrastructure as code). This is
intentional. Production needs 5 things, and the GitLab pipeline records them: the reviewed hash of
the configuration (a short fingerprint of the file), the check of the account, the list of allowed
target stacks, a protected environment and a manual approval. You do **not** need an AI agent to
use the pipeline. You submit or review the change, and then you click the protected manual job.

## What CDK creates, and what it cannot create

The production target is exactly these 2 stacks. A stack is one group of AWS resources that CloudFormation deploys together.

```text
RagIngestionStack  -> corpus S3, text exporters, exact index, S3 Vectors KB,
                      sync workflow, source-control watermarks, OpsAlerts
RagRetrievalStack  -> /query and /feedback API, cost guard, audit, freshness/
                      withdrawal pause, AnswerPolicy, tagged model profile
```

`RagRetrievalStack` depends on `RagIngestionStack`. CDK puts them in the right order when you name
both. The system does not export Confluence attachments (D-71).

CDK cannot create these facts, and it cannot safely guess them. Get them and write them down before
you deploy:

- the destination AWS account ID, and a person or CI identity that can deploy in `eu-west-1`;
- access to the model, and the real `eu.` Bedrock inference-profile ARN (the full AWS name of the
  model profile). CDK makes the tagged copy of it (D-107);
- the GitLab projects and Confluence spaces that all employees can read and that their owners approved;
- real GitLab and Confluence credentials, stored only in the Secrets Manager secrets that the deploy creates;
- the API protection mode (`none` or `secret-header`), which the owner decides (`DEPLOYER.md`, section 2);
- a real operations email address that a named person monitors;
- the activation of the `project` AWS cost-allocation tag, after the first tagged resources exist.

Never put credentials, tokens, or passwords in `deployment/production.json`, CDK context, shell
history, Git, or a CI artifact.

## Account preparation and a development deployment

We once wrote both procedures out here, and again step by step in
[deploy-to-a-new-aws-account.md](deploy-to-a-new-aws-account.md) (repo path:
`docs/deploy-to-a-new-aws-account.md`). Two copies of 1 procedure are 1 copy too many. The
step-by-step guide also says what a good result looks like after each command, and what to do when a
command fails. **Follow that guide first. Then come back here** for the production path and the
launch gate below.

Here is the short form. Use it only to get your bearings:

```bash
export AWS_PROFILE=<your-sso-profile> AWS_REGION=eu-west-1 AWS_DEFAULT_REGION=eu-west-1
aws sts get-caller-identity          # confirm the 12-digit account before anything else
pnpm install --frozen-lockfile && pnpm run check
# console: Bedrock -> Model access -> Claude Haiku 4.5 + Titan Text Embeddings V2, eu-west-1
pnpm exec cdk bootstrap aws://<ACCOUNT_ID>/eu-west-1
./scripts/deploy-dev.sh              # diff only; --deploy to apply
```

The script `./scripts/deploy-dev.sh` exists because `RagRetrievalStack` needs `modelArn` on
**every** deploy, and without it the query Lambda fails at cold start. The script reads the model
ARN live from Bedrock (or takes `MODEL_ARN`), so you do not type it. There is no IP allowlist, so
it does not read your IP address (D-48).

**A development deployment does not give you a `/query` that answers.** There are 2 cases. If you
configure no source, the query Lambda (the function that answers the requests) refuses to start. If
you configure a source, the seeded corpus switches off and nothing is indexed, so every question is
refused because there is no evidence to cite. Each response also carries `index.stale: true`
(D-75: a stale index is a warning on the answer, not a block). This is the fail-closed design: the
system refuses when it is unsure. It is not a mistake in your setup, and no combination of flags avoids it. See the guide
above and the open item in the decision log (D-72).

## Human-approved production deployment

GitLab CI runs production; a laptop does not. A deployer agent may prepare the change and watch
the pipeline, but the protected manual job is clicked only after a written human "yes"
(`DEPLOYER.md`, section 4). The procedure has 6 steps:

1. In a reviewed commit, replace all non-secret placeholders in `deployment/production.json`. The
   placeholders are the account ID, the model profile ARN, the approved GitLab and Confluence scope,
   the base URLs and the operations email. Set the daily cap from the owner's answer.
   `allowedOrigins` stays `[]`: only the Backstage backend calls the API.
2. Check the file. `validate` makes no AWS call. `review` calls STS and Bedrock and runs `cdk diff`,
   so it needs an AWS session for the account and `--review-output`:

   ```bash
   # shape only - schema, key set, ARN formats. Exits 0 on the checked-in template.
   pnpm run deploy:validate --config deployment/production.json
   # readiness - names every field still holding a placeholder, all in one pass.
   pnpm run deploy:review --config deployment/production.json --review-output deployment-review.json
   ```

   Run both. A pass from `validate` does **not** mean that the configuration is ready to deploy. It
   checks only the structure, so it stays green while every destination fact is still `replace-me`.
   The `review` command tells you what is missing. CI runs `review` before the protected deploy job.

3. Set up 5 things in the real GitLab project: the runner (the machine that runs the jobs), a
   protected branch, a protected `production` environment, a short-lived AWS identity, and the
   protected variable `DEPLOYMENT_ENABLED=true`. The GitLab URL in the `.gitlab-ci.yml` header is a
   comment that does not route anywhere. GitLab ignores it. Do not edit it.
4. Push the reviewed commit. Let the `deployment:review` job check the AWS identity with STS (the
   AWS Security Token Service) and produce the CDK diff artifact (the list of changes that CDK would
   make). Review that exact artifact.
5. Approve `deployment:production` by hand. It uses only the review artifact for the same Git
   revision, configuration hash, account and pair of target stacks.
6. Fill the source secrets that the deploy created. Run one controlled sync that handles text only.
   Keep the outputs, the trace IDs, the alert confirmation and the test results as evidence for
   phases P6 and P7 of the archived project plan (`docs/archive/PROJECT-PLAN.md`).

If any fact changes after you review the diff, make a new commit and start again. Do not edit a
running stack in the console to skip the review gate.

## Required post-deployment proof

A successful CloudFormation deploy is not a decision to release. Before trial traffic, prove each of
these points:

- A browser origin that is not trusted causes no query work and no feedback write.
- A Backstage session that is logged out is denied. A logged-in session reaches the proxy.
- Backstage reaches the API. Direct access is also possible, because the API is public (ADR-0019).
- A grounded answer has usable citations. A question that the documents cannot support gets an
  honest refusal. Feedback is recorded.
- An urgent withdrawal pause blocks every answer with a 503 (`freshness/paused`). A stale or
  missing source watermark does not block: answers still come back, marked `index.stale: true`
  (D-75). Verified removal plus an explicit resume lifts the pause.
- A source sync handles a partial failure or an overlap safely. You also have evidence for these
  points: alert delivery, audit and log retention, feedback expiry, cost tag attribution, and a
  manual restore and re-index drill.

For the Backstage host route, the sidebar, the proxy and the authentication settings, use
`frontend/packages/backstage-plugin-rag/README.md`.

## Principal-engineer review

### What is strong

- The split into an ingestion stack and a retrieval stack is a good dividing line for operations. One
  stack owns the corpus and the evidence that sources are complete. The other owns what users see:
  control, cost, audit and the answer policy.
- The production configuration is versioned, holds no secrets, is tied to one account, and covers
  only the 2 target stacks. The review artifact fixes the revision and the exact bytes of the
  configuration.
- The service fails closed during an urgent withdrawal pause and when it cannot write the audit
  record. A stale source state is reported on the answer (`index.stale: true`, D-75), not blocked.
  It does not return an answer that looks right but is unsafe.
- Ingestion handles text only. There is no attachment code and no BDA (Bedrock Data Automation) code
  that anyone could turn on (D-71).

### Risks to manage deliberately

| Severity | Finding | Required response |
|---|---|---|
| High | A successful CDK deployment proves infrastructure creation, not source correctness, proxy authentication, freshness, or answer quality. | Treat the post-deployment proof above as a launch gate; do not label a green stack as production-ready. |
| High | The public API (no IP allowlist) plus the Backstage proxy is not document-level authorization. | Index only employee-readable, source-owner-approved content; do not claim SSO/ACL enforcement that is not implemented. |
| High | The cost-allocation tag/budget is delayed and can initially be inert. | Activate and verify the tag in Cost Explorer; retain the query-count cap and kill switch as independent controls. |
| Medium | Real source onboarding can introduce stale, withdrawn, or mis-scoped content. | Start with a small approved text corpus and exercise pause, deletion, and re-index workflows before broadening scope. |
| Medium | The Backstage plugin is package-tested but not yet proven in the destination host. | Install the exact tarball, test logged-out denial and authenticated proxy behavior, and record the actual egress before trial access. |
| Deferred | Attachments, per-document ACLs, and general-use evaluation are intentionally absent. | Attachments were deleted (D-71); retain experimental labeling, and do not promote to general use until P8b evidence exists. |

## Stop conditions and rollback

Stop and investigate. Do not press on if any of these differ from the reviewed values: the account
and Region, the list of stacks, the model ARN, the origin, the source scope or the diff. To contain
answering, use the query kill switch or the withdrawal pause. Pause ingestion when you doubt the
integrity of the corpus. Before you consider any destructive action, roll back to the compatible
configuration or endpoint.

Do not destroy production resources to "start over". `RETAIN` is not a backup. Test a re-index or a
manual restore before you rely on it.
