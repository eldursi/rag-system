# Human-operated AWS CDK deployment: the production path and the launch gate

> **Start page for the company account: `DEPLOYER.md` (repo root).** This page holds the launch gate, the principal-engineer review and the stop conditions. The deploy steps are in `DEPLOYER.md` section 4.

**This page covers the production deployment and the decision to launch.** It is strict on purpose.
In an AWS account, it is easy to create resources and hard to clean them up afterwards.

For account preparation and a development deployment, one command at a time, use
[deploy-dev-from-a-laptop.md](deploy-dev-from-a-laptop.md) (repo path:
`docs/deploy-dev-from-a-laptop.md`). This page keeps only what is not in the guide: the production
procedure, the proof that you need before trial traffic, the principal-engineer review and the stop
conditions.

Its "Reference" part lists the commands and flags. `deployment/README.md` is the checked-in
contract for the production configuration.

## Choose the correct path first

| Your goal | Allowed path | Do not do |
|---|---|---|
| Prove the system in a disposable development account | Follow [deploy-dev-from-a-laptop.md](deploy-dev-from-a-laptop.md), which names the two target stacks explicitly. | Use `--all`, or set `env=prod`. |
| Deploy the dedicated production account | Start the GitLab review pipeline and manually approve its production job. A human still performs every action; GitLab provides the review record and protection. | Run `cdk deploy` or `pnpm run deploy:production` from a laptop. |
| Replace an already-running legacy endpoint | Stop here until the written cutover decision and rollback plan exist. | Build a copy of the old stack to retire it. The old `RagStack` code was deleted (D-109). |

The repository now rejects `--context env=prod` outside GitLab CI. The check sits at the entry point
of CDK (the AWS Cloud Development Kit, which describes the infrastructure as code). This is
intentional. Production needs 5 things, and the GitLab pipeline records them. They are the reviewed hash of
the configuration (a short fingerprint of the file), the check of the account, the list of allowed
target stacks, a protected environment and a manual approval. You do **not** need an AI agent to
use the pipeline. You submit or review the change, and then you click the protected manual job.

## What CDK creates, and what it cannot create

The production target is exactly these 2 stacks. A stack is one group of AWS resources that CloudFormation deploys together.

```text
RagIngestionStack  -> corpus S3, text exporters, exact index, S3 Vectors KB,
                      ExportAll and IngestAll sync machines, watermarks, OpsAlerts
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
- at least 1 source: GitLab projects or Confluence spaces that all employees can read and that their owners approved (D-158);
- real credentials for each approved source, stored only in the Secrets Manager secrets that the deploy creates;
- the API protection mode (`none` or `secret-header`), which the owner decides (`DEPLOYER.md`, section 2);
- a real operations email address that a named person monitors;
- the activation of the `project` AWS cost-allocation tag, after the first tagged resources exist.

Never put credentials, tokens, or passwords in `deployment/production.json`, CDK context, shell
history, Git, or a CI artifact.

## Account preparation and a development deployment

The step-by-step procedure is in
[deploy-dev-from-a-laptop.md](deploy-dev-from-a-laptop.md) (repo path:
`docs/deploy-dev-from-a-laptop.md`). The guide also says what a good result looks like after each command, and what to do when a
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
ARN live from Bedrock (or takes `MODEL_ARN`), so you do not type it.

**A fresh development deployment does not give you a `/query` that answers.** There are 2 cases.
If you configure no source, the query Lambda (the function that answers the requests) refuses to
start. It needs at least 1 source in `FRESHNESS_REQUIRED_SOURCES`, and the stack fills that list only from
`gitlabProjects` and `confluenceSpaces`. The sample corpus is still seeded in dev, but nothing can query it.
If you set `gitlabProjects` to a non-empty list, the seeded corpus switches off and nothing is indexed.
Then every question is refused because there is no evidence to cite. Each response also carries `index.stale: true`
(D-75: a stale index is a warning on the answer, not a block). This is the fail-closed design: the
system refuses when it is unsure. It is not a mistake in your setup. A fresh dev deploy answers only after 1 configured source has a
real token and 1 completed sync (D-72).

## Human-approved production deployment

GitLab CI runs production; a laptop does not. A deployer agent may prepare the change and watch
the pipeline, but the protected manual job is clicked only after a written human "yes"
(`DEPLOYER.md`, section 4). The procedure has 6 steps:

1. In a reviewed commit, replace all non-secret placeholders in `deployment/production.json`. The
   placeholders are the account ID, the model profile ARN, the approved text-source scope (at least 1 source),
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

   `review` checks readiness **before** it calls AWS. On the template it stops at once, names every
   field that still holds a placeholder, and writes no artifact. 2 rules surprise people:

   - **At least 1 text source is required (D-158).** Set `gitlabProjects` with a real GitLab URL,
     `confluenceSpaces` with a real Confluence URL, or both. `assertDeployableProductionConfig`
     (`infra/deployment-config.ts`) refuses a config with no source. It also refuses a source that
     is half set. Leave an unused source unset.
   - **The real deploy runs only in GitLab CI.** `deploy-production.ts deploy` refuses outside CI.
     So every placeholder you leave costs 1 pipeline run to find. Run `review` locally first.

3. Set up 5 things in the real GitLab project. They are the runner (the machine that runs the jobs), a
   protected branch, a protected `production` environment, a short-lived AWS identity and the
   protected variable `DEPLOYMENT_ENABLED=true`. The GitLab URL in the `.gitlab-ci.yml` header is a
   comment that does not route anywhere. GitLab ignores it. Do not edit it.
4. Push the reviewed commit. Let the `deployment:review` job check the AWS identity with STS (the
   AWS Security Token Service) and produce the CDK diff artifact (the list of changes that CDK would
   make). Review that exact artifact.
5. Approve `deployment:production` by hand. It uses only the review artifact for the same Git
   revision, configuration hash, account and pair of target stacks.
6. Fill the source secrets that the deploy created. Run one controlled sync that handles text only.
   Keep the outputs, the trace IDs, the alert confirmation and the test results as launch evidence.

If any fact changes after you review the diff, make a new commit and start again. Do not edit a
running stack in the console to skip the review gate.

### Prepare the production account (one time)

These steps are outside CloudFormation. Do them once, in the production account, not in dev:

1. Confirm the account: `aws sts get-caller-identity` must show the production account ID.
2. Bootstrap CDK in `eu-west-1`: `pnpm exec cdk bootstrap aws://<PROD_ACCOUNT_ID>/eu-west-1`.
3. In the Bedrock console (`eu-west-1`), turn on model access for **Titan Text Embeddings V2** and
   for your generation model. The Knowledge Base embeds with Titan, so the deploy fails without it.
4. Read the real `eu.` inference-profile ARN. Never type it from memory:

   ```bash
   aws bedrock list-inference-profiles --region eu-west-1 \
     --query "inferenceProfileSummaries[?contains(inferenceProfileId,'haiku') || contains(inferenceProfileId,'sonnet')].[inferenceProfileId,inferenceProfileArn]" --output table
   ```

The daily query cap defaults to 40 per UTC day (`DEFAULT_DAILY_CAP`, D-177); production sets its own value. Raise `dailyCap` only after
you have measured the real cost.

### What `env=prod` changes

The production job deploys with `--context env=prod`. It turns on 2 protections:

- **Termination protection** on the stacks, so an accidental `cdk destroy` fails.
- **`RETAIN`** on every data store: the corpus bucket, the exact table, the S3 Vectors bucket and
  index, and the Knowledge Base. A stack replacement then keeps your data.

### After the deploy: secrets, first sync, smoke test

1. **Fill the source secrets.** The deploy creates each one with a random placeholder value.
   Both secrets exist even when you use 1 source. Replace the value of each approved source with
   the real token. The secret of an unused source can stay a placeholder. Use a service account for each
   source, not a person's token, so the sync survives staff changes. The safe commands (the token
   is read without echo and never lands in shell history) are in
   [17_secrets_and_tokens.md](17_secrets_and_tokens.md). Scopes and adding repos or spaces:
   [13_connecting_data_sources.md](13_connecting_data_sources.md).
2. **Start the first sync.** With sources set, ExportAll runs at 03:00 and 12:00 UTC (it then
   starts IngestAll), and the sample-corpus seed is off. To run it now, start the ExportAll state
   machine (`ExportAllMachine`). See "Re-ingest" in [RUNBOOK.md](RUNBOOK.md). Do not use
   `start-ingestion-job` for this: it only re-indexes what is already in S3. It runs no exporter and
   takes no source lock. A first import of about 960 GitLab projects takes about 6 hours to export
   (see "Long project and space lists" in `DEPLOYER.md`).
3. **Smoke-test the API:**

   ```bash
   RAG_BASE_URL="$(aws cloudformation describe-stacks --stack-name RagRetrievalStack \
     --query "Stacks[0].Outputs[?contains(OutputKey,'QueryApiEndpoint')].OutputValue" --output text)" pnpm run smoke
   ```

### Wire operations before real traffic

- Subscribe a monitored email or pager to the `OpsAlerts` SNS topic (in `RagIngestionStack`). It
  receives the API, Lambda, dead-letter-queue and sync alarms. `RUNBOOK.md` explains each alarm.
- Drill the cost cap and the kill switch once, as `RUNBOOK.md` describes.
- Only then point the Backstage backend at the `QueryApiEndpoint` output.

### Production safeguards

| Safeguard | How |
|---|---|
| Data survives a stack replacement | `env=prod` → `RETAIN` |
| An accidental stack delete is blocked | `env=prod` → termination protection |
| Only approved content is indexed | the `gitlabProjects` and `confluenceSpaces` lists (ADR-0010) |
| Spend is bounded | `dailyCap`, then the budget alarm → circuit breaker → kill switch (ADR-0007) |
| Access | `apiProtection`: `none` (public, ADR-0019) or `secret-header` (ADR-0020) |
| No clash with other projects | every stack name starts with `Rag` (D-21) |

### Teardown

Never tear down production to "start over". To delete it on purpose, first turn off termination
protection. Then empty the S3 Vectors index (it deletes only when empty, D-22) and the `RETAIN`
buckets by hand. A dev account has neither protection: `pnpm exec cdk destroy RagRetrievalStack
RagIngestionStack` removes it.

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
| Deferred | Attachments, per-document ACLs, and general-use evaluation are intentionally absent. | Attachments were deleted (D-71); retain experimental labeling, and do not promote to general use until evaluation evidence exists. |

## Stop conditions and rollback

Stop and investigate. Do not press on if any of these differ from the reviewed values. The values are the account
and Region, the list of stacks, the model ARN, the origin, the source scope and the diff. To contain
answering, use the query kill switch or the withdrawal pause. Pause ingestion when you doubt the
integrity of the corpus. Before you consider any destructive action, roll back to the compatible
configuration or endpoint.

Do not destroy production resources to "start over". `RETAIN` is not a backup. Test a re-index or a
manual restore before you rely on it.

### After a failed first production deploy (for the human)

CloudFormation rolls back the failed stack to `ROLLBACK_COMPLETE`. Production stacks keep some
resources after a rollback (`RemovalPolicy.RETAIN` in `infra/`):

| Stack | Resources kept in production |
|---|---|
| `RagIngestionStack` | `CorpusBucket`, `ExactIndexTable`, `FreshnessTable`, the S3 Vectors `VectorBucket` and `VectorIndex`, the Knowledge Base role, the Knowledge Base **`rag-s3v-kb`** and its data sources, `GitlabToken`, `ConfluenceToken` |
| `RagRetrievalStack` | `CostTable`, `FeedbackTable`, the log group **`/rag/audit-retrieval`** |

The 2 names in bold are fixed. A second deploy fails while they exist. All other names are
generated, so a second deploy makes new ones next to the old ones. To start again:

1. Turn off termination protection on the failed stack, then delete it:
   `aws cloudformation update-termination-protection --no-enable-termination-protection --stack-name <failed stack> --region eu-west-1`,
   then `aws cloudformation delete-stack --stack-name <failed stack> --region eu-west-1`.
2. Delete the kept resources with a fixed name. A first deploy holds no company data in them.
3. The deployer starts again at `DEPLOYER.md` section 4, step 2.
