# Deployer guide: deploy rag-system to the company AWS account

> New to the repo? The map of all parts is [docs/system/system-map.md][system-map].

> **Read this first**
>
> 1. Deployer for the company account: read this page only. Follow it from top to bottom.
> 2. Developer deploying to a dev account from a laptop: [docs/deploy-dev-from-a-laptop.md][dev-guide]. Never use it for the company account.
> 3. Operator: [docs/RUNBOOK.md][runbook] and [docs/system/failure-modes.md][failure-modes]. Production changes go only through GitLab CI.
> 4. Builder (changes code): [AGENTS.md][agents], then [docs/system/architecture.md][architecture].
> 5. Today there are 2 stacks: `RagIngestionStack` and `RagRetrievalStack`. The old `RagStack` is deleted (D-109).
> 6. `modelArn` is the `eu.` system profile. CDK makes the tagged copy, and `MODEL_ARN` is the ARN of that copy (D-107).
> 7. The sync runs at 03:00 and 12:00 UTC. `apiProtection` is `none` or `secret-header`.
> 8. The default answer path is Converse with hybrid search (D-180). Do not set `generationPath` or `retrievalMode`.
> 9. The repository remote is GitHub. The GitLab pipeline has never run in a real GitLab (D-103).
> 10. Dated pages (live proof, verification, research) are records. If one conflicts with this page, this page wins.
> 11. Every handover document is Markdown in this repository. The docs site is built from `docs/`.

You are the **deployer**. You configure and deploy. You do not change code. Ask the owner the
questions in section 2 in 1 message, before anything else. Section 8 says when to stop and report.

---

## 1. What you are deploying

- Region: **eu-west-1** only.
- The production deploy runs only in GitLab CI (the GitLab pipeline), never from a laptop.
- You deploy exactly 2 stacks: `RagIngestionStack` and `RagRetrievalStack`. A stack is a group of AWS
  resources that is created and updated together. The deploy job refuses any other list.
- The REST API is `REGIONAL` and accepts TLS 1.2 or 1.3 only (D-169). A first deploy creates it that way. Read the API URL from the stack output `QueryApiEndpoint...` (section 5).
- The answer path searches the vector index with keywords and vectors together (hybrid search, D-180). The index must
  be in mode `ENHANCED`; a new vector bucket starts in that mode `[VERIFY]`. 1 custom resource, `TextSearchConfig`, turns on
  the keyword search on the index. CloudFormation cannot set it yet, so the diff shows it and its Lambda function as additions.

### Where the AWS commands run

Each `aws` command on this page needs a signed-in session for the account. If you have none, give
the command to the human. The human runs it in AWS CloudShell, Region eu-west-1, and pastes back the full
output. CloudShell is the terminal inside the AWS console.

---

## 2. Before you start

### Questions for the owner before you start

Send this list to the owner in 1 message. Each answer fills the setting named in brackets.

1. **API protection** (`apiProtection`). "Do you accept, in writing, that anyone who learns the API
   address can read every indexed page?"
   - Written yes: use `none` (ADR-0019).
   - Anything else: use `secret-header` (ADR-0020). Then only the Backstage backend plugin can call
     the API. It sends a shared secret in the header `x-rag-proxy-secret` (section 4, step 9).
   - If the company protects its other APIs in another way (IAM, a private API, a login), stop
     and report (section 8). This repository has no third mode.
2. **GitLab projects** (`gitlabProjects`). "Which GitLab projects may the system index? Give each full
   path, for example `acme/platform/handbook`." A group is not enough. The system needs at least 1
   source: GitLab, Confluence or both (D-158). A source you do not use stays unset.
3. **Confluence spaces** (`confluenceSpaces`). "Which Confluence space keys may the system index?
   What is the site name (the part before `.atlassian.net`)?" Skip this item if the company uses GitLab only.
4. **The tokens.** "Who creates the GitLab token and the Confluence token, and who puts them into
   AWS after the deploy?" Item 5 below lists what each token needs. Also ask:
   - "Is the Confluence token a scoped API token or a classic API token?" The default is scoped. The
     type decides `confluenceBaseUrl`.
   - "What is the email address of the Confluence service account?" It goes into the secret in
     section 4, step 9.
5. **Daily cap and budget** (`dailyCap`, `monthlyBudgetUsd`). "How many questions per day may the
   whole company ask? What monthly spend in USD may stop the service?"
6. **Alert email** (`opsAlertEmail`). "Which email address receives alarms, and who reads it?"
7. **AWS account** (`expectedAccountId`). "What is the 12-digit account id? Who has administrator
   access to it? Who can sign in to the AWS Organizations management account?" The administrator
   does the human-only steps.
8. **Approval.** "Who reads the deploy diff and gives the written yes (the approver)? Who clicks the
   manual `deployment:production` job? Both must be allowed on the `production` environment."
9. **The GitLab project and the runner.** "Which company GitLab project (full path) will hold this
   repository? Does it exist already?" Then the runner facts, from the person who runs the runners
   (a runner is the machine that runs the CI jobs):
   - Which tags does the runner have? Does it accept untagged jobs?
   - Is the runner protected (it runs only jobs on protected branches)?
   - Are the AWS credentials protected CI/CD variables, or does the runner have its own AWS role?
   - If the runner is an EC2 machine: is the instance metadata hop limit 2 or more?
10. **The Backstage owner.** "Who owns the Backstage deployment?" Ask only in `secret-header` mode.
    This person gives the proxy secret to Backstage (section 4, step 9).

Do not ask anything else. Every other value on this page follows from a rule.

### Checks

Do each check below. Write down every value: section 3 uses them.

1. **The AWS account id.**
   - Check: `aws sts get-caller-identity --query Account --output text`
   - Worked when: it prints the account id from owner answer 7.

2. **Bedrock model access.** A human turns on 2 models in the Bedrock console, Region eu-west-1,
   page **Model catalog**: **Claude Haiku 4.5** and **Amazon Titan Text Embeddings V2**. The human
   also submits the Anthropic use case form once.
   - Check: each command prints `AUTHORIZED AVAILABLE AVAILABLE`.

     ```bash
     aws bedrock get-foundation-model-availability --region eu-west-1 --model-id anthropic.claude-haiku-4-5-20251001-v1:0 \
       --query '[authorizationStatus,entitlementAvailability,agreementAvailability.status]' --output text
     aws bedrock get-foundation-model-availability --region eu-west-1 --model-id amazon.titan-embed-text-v2:0 \
       --query '[authorizationStatus,entitlementAvailability,agreementAvailability.status]' --output text
     ```

3. **The model (the value of `modelArn`).** Use the `eu.` system profile of Claude Haiku 4.5. It
   sends model calls only to EU Regions. CDK makes a tagged copy of it, so the budgets see model spend.
   - `modelArn` is this text, with your account id:
     `arn:aws:bedrock:eu-west-1:<ACCOUNT_ID>:inference-profile/eu.anthropic.claude-haiku-4-5-20251001-v1:0`
   - Check: `aws bedrock get-inference-profile --region eu-west-1 --inference-profile-identifier eu.anthropic.claude-haiku-4-5-20251001-v1:0 --query "[type,status]" --output text`
   - Worked when: it prints `SYSTEM_DEFINED ACTIVE`.
   - Do not create a profile by hand. If the company already made a tagged application inference
     profile for this model, you may pass its ARN as `modelArn` instead. CDK then uses it unchanged.

4. **The CDK bootstrap.** Bootstrap is a one-time setup per account and Region that CDK needs. It
   needs administrator rights, so a human runs it.
   - Check: `aws cloudformation describe-stacks --stack-name CDKToolkit --region eu-west-1 --query "Stacks[0].[StackStatus,Parameters[?ParameterKey=='Qualifier'].ParameterValue | [0]]" --output text`
   - Worked when: it prints `CREATE_COMPLETE hnb659fds` or `UPDATE_COMPLETE hnb659fds`.
   - If the stack does not exist (`Stack with id CDKToolkit does not exist`), the human runs
     `pnpm exec cdk bootstrap aws://<ACCOUNT_ID>/eu-west-1` in a clone of this repository.
   - If it prints another qualifier, stop and report (section 8). Using it needs a `cdk.json` change.

5. **The approved sources and their tokens.** Production needs at least 1 text source: a GitLab
   scope, a Confluence scope or both (D-158). If none is approved, stop and report (section 8).
   Both token secrets exist after the deploy. The secret of an unused source can stay a placeholder.
   - **GitLab token.** Scope **`read_api`** only (`read_repository` is not enough). Role Reporter.
     1 token must read every listed project. For 1 project, use a project access token. For
     several projects, use a group access token on a group that holds all of them.
   - **Confluence token.** A scoped API token of an Atlassian service account, with the scopes
     `read:space:confluence` and `read:page:confluence`. A scoped token needs the site's cloud id
     (the id of the Atlassian site). Read it live. This is not an AWS call, so you can run it yourself:
     1. Run `curl -s https://<site>.atlassian.net/_edge/tenant_info`.
     2. It prints `{"cloudId":"<uuid>"}`.
     3. Set `confluenceBaseUrl` to `https://api.atlassian.com/ex/confluence/<uuid>`.
     4. If the call prints no JSON, stop and report (section 8). Do not guess an id.
     With a classic token, skip this read: use `https://<site>.atlassian.net`.
   - Check: the human confirms that the token of each approved source exists.
   - Do not read, print or store a token yourself. The tokens go into AWS only after the deploy (section 4, step 9).

6. **Management account and Cost Anomaly monitor.** An account can hold only 1 "AWS services" Cost
   Anomaly monitor. If one exists already, the stack must use it, or the deploy fails.
   - First check: `aws organizations describe-organization --query Organization.MasterAccountId --output text`
     - It prints your account id: this is the **management account**.
     - It prints another id: this is a **member account**.
     - It fails with `AWSOrganizationsNotInUseException`: this is a **standalone account**.
   - Second check:
     `aws ce get-anomaly-monitors --region us-east-1 --query "AnomalyMonitors[?MonitorType=='DIMENSIONAL' && MonitorDimension=='SERVICE'].MonitorArn" --output text`
     - The list is empty: no monitor exists. Leave `anomalyMonitorArn` out. The stack creates the monitor.
     - The list holds an AWS-services monitor: pass its ARN as `anomalyMonitorArn`. If you leave it out,
       the deploy rolls back with `Limit exceeded`.
   - Then set the keys by this rule:

     | Account | Second check prints | Set |
     |---|---|---|
     | management account | anything | `"organizationManagementAccount": true`. Leave out `anomalyMonitorArn`. |
     | member or standalone | an ARN | `"anomalyMonitorArn": "<that ARN>"`. Leave out `organizationManagementAccount`. |
     | member or standalone | nothing | Leave out both keys. |

7. **The GitLab project and the CI identity.** A human with the Maintainer role sets these in the
   company GitLab project. The pipeline file `.gitlab-ci.yml` cannot set them.
   - **A runner.** It is a Docker executor that can reach `docker.io`, `registry.npmjs.org`,
     `awscli.amazonaws.com` and the npm package registry.
   - **Untagged jobs.** No job in `.gitlab-ci.yml` has `tags:`. In **Settings, CI/CD, Runners**, the
     runner must show "Run untagged jobs". If no such runner exists, stop and report: adding `tags:`
     is a change to `.gitlab-ci.yml`.
   - **A protected branch** (the default branch).
   - **A protected environment** named `production`, with the people from owner answer 8.
   - **The CI/CD variable** `DEPLOYMENT_ENABLED` with value `true` and **Protected** ticked. Without
     it, the 2 deploy jobs do not exist. If it is not protected, the deploy job appears on every branch.
   - **An AWS identity** for the 2 deploy jobs, in account `<ACCOUNT_ID>`. Give it in 1 of 2 ways:
     - As short-lived credentials in CI/CD variables with **Protected** ticked. Then only jobs on
       protected branches receive them.
     - As a role that the runner already has. Then every job on that runner receives the role, on
       every branch. To limit this, the runner admin marks the runner as protected.
       On an EC2 runner, the instance metadata hop limit must be 2 or more. Only then do the Docker
       containers reach the instance role.
   - The pipeline file defines no OIDC (`id_tokens`) block. If the company requires one, stop and report.
   - **The rights of the AWS identity.** `<Q>` is the qualifier from item 4 (`hnb659fds`):

     | Right | Resource | Job that needs it | Why |
     |---|---|---|---|
     | `sts:GetCallerIdentity` | `*` | both | Checks that the job is in `expectedAccountId`. |
     | `sts:AssumeRole` | `arn:aws:iam::<ACCOUNT_ID>:role/cdk-<Q>-deploy-role-<ACCOUNT_ID>-eu-west-1` | both | `cdk diff` and `cdk deploy` act through this bootstrap role. |
     | `sts:AssumeRole` | `arn:aws:iam::<ACCOUNT_ID>:role/cdk-<Q>-file-publishing-role-<ACCOUNT_ID>-eu-west-1` | both | Uploads the Lambda code and the templates. |
     | `sts:AssumeRole` | `arn:aws:iam::<ACCOUNT_ID>:role/cdk-<Q>-lookup-role-<ACCOUNT_ID>-eu-west-1` | both | CDK reads the deployed template through it when it cannot use the deploy role. |
     | `bedrock:GetInferenceProfile` | the `modelArn` profile | `deployment:review` | The model residency check. |

     The image-publishing role is not needed. The 7 validation jobs need no AWS rights.
   - **The `.gitlab-ci.yml` header** names a placeholder project address. It is a comment only.
     GitLab ignores it. Do not edit it.

8. **Lambda concurrency in the account.**
   - The stacks reserve 22 concurrent Lambda instances: 20 for the query Lambda and 1 for each exporter.
   - 1 per exporter is on purpose (design 69 D20). A 2nd call to a running exporter is refused, and the sync relies on that.
   - AWS lets you reserve up to the unreserved account concurrency minus 100. So the account limit must be at least 122.
   - A new account can start with 10.
   - Check: `aws lambda get-account-settings --region eu-west-1 --query "AccountLimit.[ConcurrentExecutions,UnreservedConcurrentExecutions]" --output text`
   - Worked when: the second number is at least 122 (before the first deploy).
   - If it is lower, a human requests a quota increase (Service Quotas, AWS Lambda, "Concurrent
     executions"). Wait for it before the deploy, or the deploy fails.

---

## 3. Settings you may change

Edit only `deployment/production.json`. Fill it as below. Never put a token in it.

### The file, filled

Replace each `<…>` by the rule below the block.

```json
{
  "schemaVersion": 2,
  "environment": "prod",
  "expectedAccountId": "<ACCOUNT_ID>",
  "region": "eu-west-1",
  "targetStacks": ["RagIngestionStack", "RagRetrievalStack"],
  "context": {
    "modelArn": "arn:aws:bedrock:eu-west-1:<ACCOUNT_ID>:inference-profile/eu.anthropic.claude-haiku-4-5-20251001-v1:0",
    "dailyCap": <DAILY_CAP>,
    "allowedOrigins": [],
    "gitlabProjects": ["<group>/<subgroup>/<project>"],
    "gitlabBaseUrl": "https://gitlab.com",
    "confluenceSpaces": ["<SPACE_KEY>"],
    "confluenceBaseUrl": "https://api.atlassian.com/ex/confluence/<CLOUD_ID>",
    "groundingThreshold": 0.7,
    "numberOfResults": 12,
    "suppressDeprecated": true,
    "queryDecomposition": false,
    "opsAlertEmail": "<ALERT_EMAIL>",
    "apiProtection": "<none or secret-header>",
    "monthlyBudgetUsd": <MONTHLY_BUDGET>
  }
}
```

- `expectedAccountId` and `<ACCOUNT_ID>`: owner answer 7, confirmed in section 2, item 1.
- `modelArn`: the `eu.` profile ARN from section 2, item 3, or the company's tagged application
  inference profile ARN from the same item.
- `dailyCap`: owner answer 5. `deployment/production.json` holds 125, with `monthlyBudgetUsd` 263 (D-147).
  125 is about 25 expected daily users × 5 (owner, 2026-11-25). If the user count changes, use daily users × 5.
- `allowedOrigins`: always `[]`.
- `gitlabProjects`: owner answer 2. Full project paths only.
- `gitlabBaseUrl`: the root address of the GitLab that holds those projects. Take it from a
  project's web address and cut everything after the host. Do not add `/api/v4`: the code adds it.
  It is `https://gitlab.com` for projects on gitlab.com.
- `confluenceSpaces`: owner answer 3.
- `confluenceBaseUrl`: the gateway form with the cloud id from section 2, item 5. Use the site form
  `https://<site>.atlassian.net` only for a classic API token. The wrong form for the token type
  gives HTTP 401 in every Confluence sync.
- `opsAlertEmail`: owner answer 6.
- `apiProtection`: owner answer 1.
- `monthlyBudgetUsd`: owner answer 5. `dailyBudgetUsd`: from the rule below. A monthly budget under
  the rule turns on the kill switch before the cap is reached.
- The source pairs and the budgets follow this table (D-158, D-147):

  | Key | Rule | Leave it out when |
  |---|---|---|
  | `gitlabProjects` + `gitlabBaseUrl` | Fill both, or leave both unset (an empty list and the placeholder URL). A list with a placeholder URL, or a real URL with an empty list, fails the review. | GitLab is not a source |
  | `confluenceSpaces` + `confluenceBaseUrl` | The same rule as the GitLab pair | Confluence is not a source |
  | `monthlyBudgetUsd` | At least `dailyCap` × 30 × 0.07, rounded up | The result is 84 or less (the default is 84, D-178) |
  | `dailyBudgetUsd` | `dailyCap` × 0.07, rounded up | The result is 20 or less (the default is 20) |
- `organizationManagementAccount`, `anomalyMonitorArn`: add them only as section 2, item 6 says.
- Keep the other values as shown. Leave every other optional key out. Never set `generationPath`,
  `retrievalMode`, `rerankerModelArn`, `guardrailTier` or `embeddingModelArn` for the first production deploy.

Check the file on your machine. This command makes no AWS call:

```bash
pnpm install --frozen-lockfile
pnpm run deploy:validate --config deployment/production.json
```

Worked when: it prints `Deployment configuration is structurally valid (sha256 …)`. A refusal names
the key to fix.

No check proves that a host, path, space key or token is real. Only the first sync proves it
(section 5, check 2).

### Long project and space lists

The two lists can be long (960 GitLab projects, 127 Confluence spaces). Nothing about them changes
in your steps, and you do not copy the lists anywhere else.

- **Where the lists live.** Only in `deployment/production.json`, under `gitlabProjects` and
  `confluenceSpaces`. This public repository keeps empty placeholder lists. The owner decided that
  the real lists stay private (D-124). Fill the real lists in the copy of the file that your pipeline deploys.
- **How they reach the Lambda** (D-121). A list is not an environment variable. A Lambda allows 4 KB
  of environment variables in total, and 960 project paths are about 47 KB.

  ```mermaid
  flowchart TD
    F["deployment/production.json<br/>gitlabProjects, confluenceSpaces"] --> D["deploy:production<br/>contextArguments builds --context"]
    D --> C["CDK context value"]
    C --> P["allowed-projects.json and allowed-spaces.json<br/>inside the exporter package"]
    P --> L["The exporter Lambda reads the file<br/>when it starts"]
    L --> B["ExportAll exports the list in batches"]
  ```

- **Size.** The Lambda package limits (50 MB zipped, 250 MB unpacked) are far away.

  | List size | Fits? | Source |
  |---|---|---|
  | 960 GitLab paths | Yes. About 47 KB in the file and on the CDK command line. 48 batches, about 6 hours. | design 69 v5.3, section 7 |
  | 840 projects | The bound of the 24-hour run when every batch waits the most for a busy exporter | D-131 |
  | 1,820 projects | The bound of the 24-hour run when no batch waits. A test fails above it: the list then needs a longer timeout. | `exportBoundSeconds`, `tests/sync-timing.test.ts` |
  | About 2,500 project paths | The limit of 1 command-line argument, about 128 KB on Linux [VERIFY: Linux kernel limit, not an AWS number]. Past that, stop and report (section 8). | - |
- **A change needs a redeploy.** The list is part of the deployed code. Edit
  `deployment/production.json`, then run the pipeline again. The next sync uses the new list. The system
  tombstones a removed project or space, so it never cites its documents again.
- **A long list is exported in batches.** ExportAll splits each list into batches that fit half
  of 1 exporter call (15 minutes). It exports the batches 1 after the other, new projects first.
  A first import of 960 projects ends in 1 run (design 69 v5.3, section 7). A first import that runs
  out of time resumes from its last checkpoint on the next run (owner, 2026-11-19).
- **A bad list stops the sync, not the index.** A missing, empty or malformed file makes the export
  Lambda fail when it starts. The alarm `IngestionExportErrorsAlarm` (GitLab) or
  `ConfluenceIngestionExportErrorsAlarm` then fires. The Lambda never falls back
  to "index everything".
- **`jq` is not needed in the pipeline.** `pnpm run deploy:production` already reads the file and
  builds the `--context` arguments (`contextArguments` in `infra/deployment-config.ts`). It starts
  `cdk` without a shell, so the long value needs no quoting. Use `jq` only when a pipeline of your
  own must call `cdk` directly. Read each list into one `--context` value, as a comma-separated
  string, the same way `contextArguments` does:

```bash
CFG=deployment/production.json
--context "gitlabProjects=$(jq -r '.context.gitlabProjects | join(",")' "$CFG")"
--context "confluenceSpaces=$(jq -r '.context.confluenceSpaces | join(",")' "$CFG")"
```

  These 2 lines are arguments to your `cdk` command, not a command to run alone. Production
  deploys still go only through the protected `deployment:production` job. To count and size the
  lists before a deploy, run these (no AWS call):

```bash
jq '.context.gitlabProjects | length' deployment/production.json
jq -r '.context.gitlabProjects | join(",")' deployment/production.json | wc -c
```

---

## 4. Deploy through GitLab CI

The 2 deploy jobs are manual: a person clicks **Run** in the GitLab pipeline page. The review job
writes `deployment-review.json`. The deploy job deploys only what it names, including a hash of the
synthesized templates.

```mermaid
flowchart TD
  A["Steps 1 to 3: push, merge,<br/>7 validation jobs green"] --> B["Step 4: run deployment:review"]
  B --> C["Steps 5 and 6: read the diff,<br/>get a written yes within 1 day"]
  C --> D["Step 7: run deployment:production"]
  D --> E["Steps 9 and 10: human steps<br/>email, tokens, cost tag"]
  D -.->|"fails"| F["Step 8: read the first<br/>CREATE_FAILED event"]
```

1. **Put this repository into the company GitLab.** Push this repository to the GitLab project from
   owner answer 9. If the project does not exist, the owner creates it and gives you access. Make its
   default branch protected. Set the CI/CD settings of section 2, item 7.
   - Worked when: the pipeline of the pushed branch starts and shows the 7 validation jobs.

2. **Commit the configuration.** Put the filled `deployment/production.json` on a new branch. Open a
   merge request. A human reviews it and merges it to the protected branch.
   - Worked when: the pipeline of your branch shows 7 green jobs.
   - The 2 deploy jobs do not appear on this branch. That is on purpose.

3. **Open the pipeline of the protected branch.** After the merge, GitLab runs the same 7 jobs on
   the protected branch.
   - Worked when: the 7 jobs are green, and the jobs `deployment:review` and `deployment:production`
     show as manual. If they are missing, `DEPLOYMENT_ENABLED` is not set or not protected.
   - A validation job fails: the pipeline has never run in a real GitLab before (D-103). Stop and report.

4. **Run `deployment:review`.** Click **Run** on it.
   - Worked when: the job is green, the log shows the model residency report and the diff, and the
     job has the artifact `deployment-review.json`.
   - The log also shows 1 line about the vector index mode (D-180). Before the first deploy it is a `WARN`
     (`no index yet`). After it, it must be `PASS vector index mode is ENHANCED`. A `FAIL` stops the review: see section 6.

5. **Read the diff.** Read the whole diff in the job log.
   - Worked when: it names only `RagIngestionStack` and `RagRetrievalStack`, and every resource is
     an addition. In a new account nothing is replaced or destroyed. If anything is, stop.

6. **Get the approval.** Send the diff to the approver (owner answer 8). Wait for a written "yes".
   - The review artifact expires 1 day after the review job ran. Get the "yes" and run step 7
     within that day. After that, run step 4 again and send the new diff.
   - Worked when: you have that "yes" for this pipeline.

7. **Run `deployment:production`.** A person that the `production` environment allows clicks
   **Run**. If that person is you, click only after step 6. This click is the approval: CDK does not
   ask again. The first deploy takes 15 to 30 minutes.
   - Worked when: the job is green, and each command prints `CREATE_COMPLETE`:

     ```bash
     aws cloudformation describe-stacks --stack-name RagIngestionStack --region eu-west-1 --query "Stacks[0].StackStatus" --output text
     aws cloudformation describe-stacks --stack-name RagRetrievalStack --region eu-west-1 --query "Stacks[0].StackStatus" --output text
     ```

8. **If the first deploy fails.** CloudFormation rolls back the stack that failed.
   1. Read the cause. It is the first `CREATE_FAILED` event:

      ```bash
      aws cloudformation describe-stack-events --stack-name <failed stack> --region eu-west-1 \
        --query "StackEvents[?ResourceStatus=='CREATE_FAILED'].[LogicalResourceId,ResourceStatusReason]" --output text
      ```

   2. List the resources that stayed after the rollback:

      ```bash
      aws cloudformation describe-stack-events --stack-name <failed stack> --region eu-west-1 \
        --query "StackEvents[?ResourceStatus=='DELETE_SKIPPED'].[LogicalResourceId,PhysicalResourceId]" --output text
      ```

   3. A second deploy fails while the Knowledge Base `rag-s3v-kb` or the log group
      `/rag/audit-retrieval` exists. Stop and report (section 8) with both outputs. The human cleans
      up by [docs/manual-cdk-deployment.md][manual-cdk], "Stop conditions and
      rollback". If section 6 names the cause, fix `deployment/production.json` as it says. Then
      start again at step 2.

9. **Human only: confirm the email, fill the tokens and, in `secret-header` mode, the proxy secret.**
   - AWS sends a "Subscription Confirmation" email to `opsAlertEmail`. The human clicks the link.
     Worked when this prints an ARN, not `PendingConfirmation`:
     `aws sns list-subscriptions --region eu-west-1 --query "Subscriptions[?Endpoint=='<alert email>'].SubscriptionArn" --output text`
   - CDK created both token secrets with a random placeholder value. The human replaces the
     value of each approved source with the real token. The secret of an unused source stays a placeholder.
   - The input is hidden. The token goes through a file that only the owner can read. It never
     appears as a command argument:

     ```bash
     GITLAB_SECRET=$(aws cloudformation describe-stack-resources --stack-name RagIngestionStack --region eu-west-1 \
       --query "StackResources[?contains(LogicalResourceId,'GitlabToken')].PhysicalResourceId" --output text)
     umask 077
     read -rs -p 'GitLab token (input hidden): ' TOKEN && echo
     printf '{"token":"%s"}' "$TOKEN" > gl.json && unset TOKEN
     aws secretsmanager put-secret-value --region eu-west-1 --secret-id "$GITLAB_SECRET" --secret-string file://gl.json
     rm -P gl.json

     CONF_SECRET=$(aws cloudformation describe-stack-resources --stack-name RagIngestionStack --region eu-west-1 \
       --query "StackResources[?contains(LogicalResourceId,'ConfluenceToken')].PhysicalResourceId" --output text)
     read -rs -p 'Confluence API token (input hidden): ' TOKEN && echo
     printf '{"email":"svc@you.co","token":"%s"}' "$TOKEN" > cf.json && unset TOKEN
     aws secretsmanager put-secret-value --region eu-west-1 --secret-id "$CONF_SECRET" --secret-string file://cf.json
     rm -P cf.json
     ```

     Replace `svc@you.co` with the email of the Confluence service account. On Linux (and in
     CloudShell) use `shred -u` instead of `rm -P`.
   - Worked when: each `put-secret-value` call prints a `VersionId`.
   - Until the tokens are in, every sync fails with HTTP 401 and the alarm `ExportAllFailedExecutionsAlarm`
     fires. That is expected.
   - **`secret-header` mode only.** The Backstage owner (owner answer 10) follows
     `frontend/packages/backstage-plugin-rag/README.md`, "The API's secret-header mode". Nobody
     prints the value.

10. **Human only: activate the cost tag.** The budgets count only spend that carries the tag
    `project`. A person who can sign in to the management account (owner answer 7) does this step
    there. In a standalone account, the administrator does it. **This step blocks launch.** Without
    it the budget sees $0 and the monthly kill switch can never trip. The dev account had this gap
    until 2026-11-25.
    1. Wait until the stacks exist. AWS shows a tag key to Billing up to 24 hours after the first
       resource with that tag exists.
    2. Run:

       ```bash
       aws ce update-cost-allocation-tags-status --region us-east-1 \
         --cost-allocation-tags-status TagKey=project,Status=Active
       ```

    3. Read `Errors` in the output. `"Errors": []` means the request worked. An entry with
       `TagKeysNotFoundException` means Billing does not know the key `project` yet. Wait some hours
       and run step 2 again, within the 24 hours.
    4. Activation then takes up to 24 more hours.
    5. The preflight shows a `WARN` for the inactive tag before the first deploy. After the stacks
       exist, it shows a `FAIL` until the tag is Active (D-145). `pnpm run deploy:review` uses the same
       rule (D-146). It refuses to write the review while the tag is inactive and the stacks exist.
    - Worked when this prints `Active`:
      `aws ce list-cost-allocation-tags --tag-keys project --region us-east-1 --query "CostAllocationTags[0].Status" --output text`

---

## 5. Prove it works

Run these checks after section 4. Each answered `/query` call spends 1 question of the daily cap.
These commands set 2 names that later checks reuse:

```bash
QUERY_FN=$(aws lambda list-functions --region eu-west-1 \
  --query "Functions[?contains(FunctionName,'QueryFn')].FunctionName | [0]" --output text)
RAG_BASE_URL="$(aws cloudformation describe-stacks --region eu-west-1 --stack-name RagRetrievalStack \
  --query "Stacks[0].Outputs[?starts_with(OutputKey,'QueryApiEndpoint')].OutputValue | [0]" --output text)"
```

1. **The model profile has the cost tag.** The query function's `MODEL_ARN` is an
   `application-inference-profile` ARN with the tag `project=rag-system`.

   ```bash
   aws lambda get-function-configuration --region eu-west-1 --function-name "$QUERY_FN" \
     --query "Environment.Variables.MODEL_ARN" --output text
   aws bedrock list-tags-for-resource --region eu-west-1 --resource-arn <MODEL_ARN> --query "tags[?key=='project'].value" --output text
   ```

   - Worked when: the first command prints `arn:aws:bedrock:eu-west-1:<ACCOUNT_ID>:application-inference-profile/<id>`,
     and the second, with that ARN, prints `rag-system`.

2. **A sync completes.** The sync copies the approved pages into the search index. It runs as 2
   state machines. Start ExportAll once, after the tokens are in. A first import of about 960 GitLab
   projects takes about 6 hours to export, plus the indexing.

   ```mermaid
   sequenceDiagram
     participant DP as Deployer
     participant EA as ExportAll
     participant EX as Exporters
     participant IA as IngestAll
     participant KB as Knowledge Base
     DP->>EA: start-execution, name RUN
     EA->>EX: export each source at the same time
     EX-->>EA: batches done
     EA->>IA: start, the same execution name RUN
     IA->>KB: 1 ingestion job per source, 1 at a time
     KB-->>IA: COMPLETE
   ```

   ```bash
   RUN="manual-$(date -u +%Y%m%dT%H%M%SZ)"
   EXPORT_SM=$(aws stepfunctions list-state-machines --region eu-west-1 \
     --query "stateMachines[?contains(name,'ExportAllMachine')].stateMachineArn" --output text)
   INGEST_SM=$(aws stepfunctions list-state-machines --region eu-west-1 \
     --query "stateMachines[?contains(name,'IngestAllMachine')].stateMachineArn" --output text)
   aws stepfunctions start-execution --region eu-west-1 --state-machine-arn "$EXPORT_SM" --name "$RUN"
   # Later: ExportAll first, then the IngestAll run with the same name.
   aws stepfunctions describe-execution --region eu-west-1 --query status --output text \
     --execution-arn "${EXPORT_SM/:stateMachine:/:execution:}:$RUN"
   aws stepfunctions describe-execution --region eu-west-1 --query status --output text \
     --execution-arn "${INGEST_SM/:stateMachine:/:execution:}:$RUN"
   ```

   - Worked when: both commands print `SUCCEEDED`. `RUNNING` means wait and ask again.
     `ExecutionDoesNotExist` for IngestAll while ExportAll runs means wait. `FAILED` means go to
     section 6.

3. **1 question gets a cited answer.** Ask a question that an approved page answers.

   ```bash
   curl -sS -X POST -H 'Content-Type: application/json' \
     -d '{"text":"<a question your approved pages answer>","idempotencyKey":"deployer-check-1"}' \
     "${RAG_BASE_URL}query"
   ```

   - Mode `none`. Worked when: the reply has `"refused":false`, at least 1 entry in `citations`,
     and an `index` with `"partial":false`.
   - A reply with `"refused":true` and no citations means the index does not hold an answer. Try a
     question copied from an indexed page.
   - Mode `secret-header`. This call sends no secret. Worked when: HTTP 403 with
     `"kind":"request/forbidden"`. Then the human asks the same question in Backstage. Worked when:
     Backstage shows an answer with at least 1 citation.

4. **The alarms exist and the email works.**

   ```bash
   aws cloudwatch describe-alarms --region eu-west-1 --alarm-name-prefix Rag \
     --query 'MetricAlarms[].[AlarmName,StateValue]' --output text
   ```

   - Worked when: the email from section 4, step 9 is confirmed. Before the first sync, only the freshness
     alarms (`IngestAllSourceFreshnessAlarmgitlab`, `IngestAllSourceFreshnessAlarmconfluence`) may be in `ALARM`.

5. **Redrive is denied.** The stack creates the managed policy `SyncNoRedrive`. It denies
   `states:RedriveExecution` on both sync machines (design 69 D25). A redrive resets the machine
   timeout, and the source locks rely on that timeout. Step Functions has no resource policy. So a
   human attaches this policy to every role that operators use.
   - Find it: `aws cloudformation describe-stack-resources --region eu-west-1 --stack-name RagIngestionStack --query "StackResources[?contains(LogicalResourceId,'SyncNoRedrive')].PhysicalResourceId" --output text`
   - Worked when: the human confirms that the policy is attached to the operator roles.

6. **The 2026-11-26 release checks.** Run the scenarios in
   [docs/test-scenarios-2026-11-26.md][test-scenarios]. These 4 must pass:
   - **64, TLS and URL.** `apiStatus` is `AVAILABLE`, the policy is `SecurityPolicy_TLS13_1_2_2021_06`, TLS 1.1 fails, TLS 1.2 answers.
   - **71, email.** 1 thumbs-down gives 1 email in about 6 minutes.
   - **39, ingestion.** After the next sync, `S3VectorsKbKbIngestionFailureAlarm` is `OK` and 0 documents failed.
   - **68, answer.** 1 `/query` returns a cited answer.

   - Worked when: the 4 checks pass. The page holds the commands and the expected output.

Optional, mode `none` only: the Bruno collection, by `bruno/README.md`, "Against
production".

Report every command and its output.

---

## 6. When something fails

| Symptom | Cause | Fix |
|---|---|---|
| `Limit exceeded` on the anomaly monitor | An AWS-services Cost Anomaly monitor exists already | Set `anomalyMonitorArn` (section 2, item 6), then section 4, step 8 |
| Sync 401 in `AddLock-gitlab` or `ExportBatch-gitlab` | The GitLab token is missing, wrong, or lacks `read_api` | Section 4, step 9, then section 5, check 2 |
| Sync 401 in the Confluence export | The token type and the `confluenceBaseUrl` form do not match, or a scope is missing | Section 2, item 5 |
| `"partial":true` in `index` | A project or space path is wrong, or a token cannot read it | The alarm names it: `IngestionStaleProjectAlarm` or `IngestionQuarantineAlarm` (Confluence: `ConfluenceIngestionStaleProjectAlarm`, `ConfluenceIngestionQuarantineAlarm`) |
| 403 `request/forbidden` from Backstage | Backstage has no proxy secret, or the wrong one | Section 4, step 9 |
| `ExportBatch-gitlab` times out on every run (`Task timed out after 900.00 seconds`; `IngestionExportDurationAlarm` fired first) | 1 batch holds more work than its estimate | None: the run saves every 200 documents, and the next run goes on from there. If the same batch times out 3 runs in a row, stop and report with the `RAG_INGEST_SCOPE_DONE` log lines. |
| The deploy fails with `Specified ReservedConcurrentExecutions for function decreases account's UnreservedConcurrentExecution below its minimum value` | The account limit is under 122 (section 2, check 8) | Request the quota increase, then deploy again |
| `AWS account mismatch: expected …, got …` | The CI identity is in the wrong account | Fix the CI identity (section 2, item 7) |
| `review artifact was created for a different git revision`, or `deployment-review.json` not found | The review is for another revision, or it expired | Run section 4, step 4 again |
| `the synthesized templates differ from the reviewed templates` | The templates changed after the review | Run the review job again and approve the new diff |
| The TLS policy update is refused, or `apiStatus` stays `UPDATING` after 30 minutes (`aws apigateway get-rest-api`) | API Gateway is still applying the change, or it refused the policy | Wait 30 minutes and read again. If it stays, stop and report the full output and the CloudFormation event (section 8). Do not delete the API. |
| `deployment:review` fails with `vector index mode is ... not ENHANCED` | The vector index is not in mode `ENHANCED`, so every hybrid search would fail (D-180) | Stop and report (section 8). The owner changes the index mode; the code names the S3 Vectors `UpdateIndexMode` API for it `[VERIFY]`. No re-ingest is needed. Then run section 4, step 4 again. |
| `FeedbackNotifyErrorsAlarm` is in `ALARM` | `FeedbackNotifyFn` failed at least once. Users are not affected. | Read the log group of `FeedbackNotifyFn` and the row in [docs/RUNBOOK.md][runbook]. An SNS `AuthorizationError` or `NotFound` means a permission or env fault: stop and report, because code would need to change. |
| `S3VectorsKbKbIngestionFailureAlarm` or failed documents after the identifiers change | The Knowledge Base may refuse the `STRING_LIST` attribute `identifiers` | Read the failure reasons with `aws bedrock-agent get-ingestion-job`. If they name `identifiers`, stop and report them with the document keys: code would need to change (D-166). |
| No feedback email arrives within 10 minutes of a thumbs-down | The email subscription is `PendingConfirmation`, the daily cap of 25 is used, or the function failed | Check the subscription of `OpsAlerts` is confirmed (section 4, step 9). Check `FeedbackNotifyFailureQueue` and `FeedbackNotifyErrorsAlarm`. If both are clear and the subscription is confirmed, stop and report. |

---

## 7. Where the details live

- `frontend/packages/backstage-plugin-rag/README.md`: the Backstage install and the proxy secret (section 4, step 9).
- [docs/manual-cdk-deployment.md][manual-cdk]: the cleanup after a failed first deploy, for the human.
- [docs/RUNBOOK.md][runbook]: each alarm and its first action, after the handover.

---

## 8. Stop and report when

You change only the values in `deployment/production.json`, the GitLab project settings, and the AWS
console actions in section 2. Stop and report when anything else would need to change, and when:

- A fix needs a change to code, tests, scripts, `.gitlab-ci.yml`, `cdk.json` or a document.
- The account requires a tag, a name prefix, a KMS key, a permissions boundary or a bootstrap
  qualifier that this page does not list.
- A check gives a result that this page does not describe.
- This page leaves you to guess, to ask, or to read code.

Report: the section and step number, the exact command, and its full output. Do not guess. Do not
work around a refusal.

<!-- Link targets for the reference-style links above. The docs site (docs/deployer-guide.md) redefines them from docs/. -->
[system-map]: docs/system/system-map.md
[dev-guide]: docs/deploy-dev-from-a-laptop.md
[runbook]: docs/RUNBOOK.md
[failure-modes]: docs/system/failure-modes.md
[agents]: AGENTS.md
[architecture]: docs/system/architecture.md
[manual-cdk]: docs/manual-cdk-deployment.md
[test-scenarios]: docs/test-scenarios-2026-11-26.md
