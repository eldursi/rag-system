# Deployer guide: deploy rag-system to the company AWS account

> **Read this first**
>
> 1. Deployer for the company account: read this page only. Follow it from top to bottom.
> 2. Developer deploying to a dev account from a laptop: [docs/deploy-to-a-new-aws-account.md](docs/deploy-to-a-new-aws-account.md). Never use it for the company account.
> 3. Operator: [docs/RUNBOOK.md](docs/RUNBOOK.md) and [docs/system/failure-modes.md](docs/system/failure-modes.md). Production changes go only through GitLab CI.
> 4. Builder (changes code): [AGENTS.md](AGENTS.md), then [docs/system/architecture.md](docs/system/architecture.md).
> 5. Today there are 2 stacks: `RagIngestionStack` and `RagRetrievalStack`. The old `RagStack` is deleted (D-109).
> 6. `modelArn` is the `eu.` system profile. CDK makes the tagged copy, and `MODEL_ARN` is the ARN of that copy (D-107).
> 7. The sync runs at 03:00 and 15:00 UTC. `apiProtection` is `none` or `secret-header`.
> 8. The Converse generation path is off by default. Do not turn it on.
> 9. The repository remote is GitHub. The GitLab pipeline has never run in a real GitLab (D-103).
> 10. Dated pages (live proof, verification, research) are records. If one conflicts with this page, this page wins.
>
> **Handover facts:** the [Handbook](https://claude.ai/artifact/SaU8tapBJD6dJD9GUmT3w7) holds every document in one place. The [System Map](https://claude.ai/artifact/4DnxH4NHz5iebwBUKVoEhC) shows the parts and how they connect.

You do not need to read another page first.

You are the **deployer**. You configure and deploy. You do not change code. Section 8 says when to
stop and report.

You need 1 round of answers from the owner, at most. Section 2 starts with the list of questions.
Ask them all at once, before you do anything else.

---

## 1. What you are deploying

- rag-system answers employee questions from approved GitLab Markdown files and Confluence pages.
- Every answer cites its sources. When the sources do not answer a question, the system refuses.
- It runs on AWS in 1 Region only: **eu-west-1** (Ireland). Model calls stay in the EU.
- Users reach it through Backstage, the company developer portal.
- The production deploy runs only in GitLab CI (the GitLab pipeline), never from a laptop.

A **stack** is a group of AWS resources that CloudFormation creates and updates together. You deploy
exactly 2 stacks. CDK (the AWS Cloud Development Kit, the tool that builds the stacks from code)
deploys them in the correct order.

| Stack | What it contains |
|---|---|
| `RagIngestionStack` | The document bucket, the GitLab and Confluence exporters, the search index (a Bedrock Knowledge Base on S3 Vectors), the sync workflow that runs at 03:00 and 15:00 UTC, the 2 token secrets (`GitlabToken` and `ConfluenceToken`: CDK creates each one with a random placeholder value, and you replace it with the real token after the deploy), and the `OpsAlerts` email topic. |
| `RagRetrievalStack` | The `/query` and `/feedback` API, the query Lambda function, the 2 guardrails (Bedrock filters that check questions and answers), the tagged copy of the model profile, the daily question cap, the budgets and the kill switch, and the audit log. |

Deploy no other stack. The deploy job refuses any other list of stacks.

### Where the AWS commands run

Many steps below show an `aws` command. Each one needs a signed-in AWS session for the account.

1. If you have such a session, run the command yourself.
2. If you do not, give the command to the human. The human runs it in **AWS CloudShell**. CloudShell
   is the terminal inside the AWS console. It is already signed in and has the AWS CLI.
3. The human sets the console Region to **Europe (Ireland) eu-west-1** first.
4. The human pastes the full output back to you.

Every command on this page names its Region with `--region`. So it gives the same result on any machine.

---

## 2. Before you start

### Questions for the owner before you start

Send this list to the owner in 1 message. Each answer fills the setting named in brackets.

1. **API protection** (`apiProtection`). "Do you accept, in writing, that anyone who learns the API
   address can read every indexed page?"
   - Written yes: use `none` (ADR-0019).
   - Anything else: use `secret-header` (ADR-0020, D-95). Then the Backstage backend plugin is the
     only caller. It sends a shared secret in the header `x-rag-proxy-secret`. Section 4, step 9
     says how the secret reaches Backstage.
   - If the company protects its other APIs in another way (IAM, a private API, a login), stop
     and report (section 8). This repository has no third mode. Adding one needs a new ticket and ADR.
2. **GitLab projects** (`gitlabProjects`). "Which GitLab projects may the system index? Give the full
   path of each project, for example `acme/platform/handbook`." A group is not enough: the system reads
   only listed projects. Reading every project in a group is a planned feature (design 57). It is
   not built.
3. **Confluence spaces** (`confluenceSpaces`). "Which Confluence space keys may the system index?
   What is the site name (the part before `.atlassian.net`)?"
4. **The 2 tokens.** "Who creates the GitLab token and the Confluence token, and who puts them into
   AWS after the deploy?" Section 2, item 5 lists what each token needs. Also ask:
   - "Is the Confluence token a scoped API token (it needs the gateway address with the cloud id) or a
     classic API token (it uses the site address)?" The default on this page is scoped. The type decides
     `confluenceBaseUrl`. A wrong type gives HTTP 401 in every Confluence sync.
   - "What is the email address of the Confluence service account?" It goes into the secret JSON in
     section 4, step 9.
5. **Daily cap and budget** (`dailyCap`, `monthlyBudgetUsd`). "How many questions per day may the
   whole company ask? What monthly spend in USD may stop the service?" Section 3 gives the rule
   that links the 2 numbers.
6. **Alert email** (`opsAlertEmail`). "Which email address receives alarms, and who reads it?"
7. **AWS account** (`expectedAccountId`). "What is the 12-digit account id? Who has administrator
   access to it? Give the name." That person does the human-only steps.
8. **Approval.** "Who reads the deploy diff and gives the written yes (the approver)? Who clicks the
   manual `deployment:production` job (this can be another person)? Both must be allowed on the
   `production` environment."
9. **Cost tag.** "Who can sign in to the AWS Organizations management account?" Item 7 below shows
   how to find out if the target account is that account.

10. **The GitLab project and the runner.** "Which company GitLab project (full path) will hold this
    repository? Does it exist already?" Then the runner facts, from the person who runs the runners:
    - Which tags does the runner have? Does it accept untagged jobs? (No job here has `tags:`.)
    - Is the runner protected (it runs only jobs on protected branches)?
    - Are the AWS credentials protected CI/CD variables, or does the runner have its own AWS role?
    - If the runner is an EC2 machine: is the instance metadata hop limit 2 or more?
11. **The Backstage owner.** "Who owns the Backstage deployment?" In `secret-header` mode (answer 1)
    this person receives the `RAG_PROXY_SECRET` value (section 4, step 9). Skip it in mode `none`.

Do not ask anything else. Every other value on this page follows from a rule.

### Checks

Do each check below. Write down every value: section 3 uses them.

1. **The AWS account id and the Region.** The account id has 12 digits. The Region is always
   `eu-west-1`. The code refuses any other Region.
   - Check: `aws sts get-caller-identity --query Account --output text`
   - Worked when: it prints the account id from owner answer 7.

2. **Bedrock model access.** Bedrock is the AWS service that runs the AI models. A human must turn
   on 2 models in the Bedrock console, Region eu-west-1, page **Model catalog**: **Claude Haiku 4.5**
   and **Amazon Titan Text Embeddings V2**. The human also submits the Anthropic use case form once.
   - Check: each command prints `AUTHORIZED AVAILABLE AVAILABLE`.

     ```bash
     aws bedrock get-foundation-model-availability --region eu-west-1 --model-id anthropic.claude-haiku-4-5-20251001-v1:0 \
       --query '[authorizationStatus,entitlementAvailability,agreementAvailability.status]' --output text
     aws bedrock get-foundation-model-availability --region eu-west-1 --model-id amazon.titan-embed-text-v2:0 \
       --query '[authorizationStatus,entitlementAvailability,agreementAvailability.status]' --output text
     ```

3. **The model profile (the value of `modelArn`).** An inference profile is the Bedrock name that
   routes model calls. Use the `eu.` profile of Claude Haiku 4.5. It sends calls only to EU Regions.
   Do not create any profile by hand. The stack makes a tagged copy of it (D-107).
   - `modelArn` is this text, with your account id:
     `arn:aws:bedrock:eu-west-1:<ACCOUNT_ID>:inference-profile/eu.anthropic.claude-haiku-4-5-20251001-v1:0`
   - Check: `aws bedrock get-inference-profile --region eu-west-1 --inference-profile-identifier eu.anthropic.claude-haiku-4-5-20251001-v1:0 --query "[type,status]" --output text`
   - Worked when: it prints `SYSTEM_DEFINED ACTIVE`.

4. **The CDK bootstrap.** Bootstrap is a one-time setup per account and Region. It creates the
   roles and the bucket that CDK uses. It needs administrator rights, so a human runs it.
   - Check: `aws cloudformation describe-stacks --stack-name CDKToolkit --region eu-west-1 --query "Stacks[0].[StackStatus,Parameters[?ParameterKey=='Qualifier'].ParameterValue | [0]]" --output text`
   - Worked when: it prints `CREATE_COMPLETE hnb659fds` or `UPDATE_COMPLETE hnb659fds`.
     `hnb659fds` is the default qualifier. A qualifier is the short code in the names of the
     bootstrap roles. This repository uses the default.
   - If the stack does not exist (`Stack with id CDKToolkit does not exist`), the human runs
     `pnpm exec cdk bootstrap aws://<ACCOUNT_ID>/eu-west-1` in a clone of this repository.
   - If it prints another qualifier, stop and report (section 8). Using it needs a `cdk.json` change.

5. **The approved sources and their 2 tokens.** Production needs **both** a GitLab scope and a
   Confluence scope. The review job refuses a configuration with only 1 of them.
   - The source owners approved each project and space (owner answers 2 and 3). Every employee can
     read them.
   - **GitLab token.** Scope **`read_api`** only (`read_repository` is not enough). Role Reporter.
     1 token must read every listed project. For 1 project, use a project access token. For
     several projects, use a group access token on a group that holds all of them.
   - **Confluence token.** A scoped API token of an Atlassian service account, with the scopes
     `read:space:confluence` and `read:page:confluence`. A scoped token is called through the
     Atlassian gateway, so `confluenceBaseUrl` needs the site's cloud id (the id of the Atlassian
     site). You read it live; it is not a guess. This is not an AWS call, so you can run it yourself.
     **Live read 1, the Confluence cloud id.**
     1. Run `curl -s https://<site>.atlassian.net/_edge/tenant_info`. This is the documented way:
        the URL `https://<site>.atlassian.net/_edge/tenant_info` is the endpoint itself, and it
        needs no login.
     2. Expected output shape: `{"cloudId":"<uuid>"}`.
     3. Write down the `<uuid>`. Set `confluenceBaseUrl` to `https://api.atlassian.com/ex/confluence/<uuid>`.
     4. If the call prints no JSON, stop and report (section 8). Do not guess an id.
     With a classic token, skip this read: use `https://<site>.atlassian.net`.
   - Check: the human confirms that both tokens exist. Do not read, print or store a token
     yourself. The tokens go into Secrets Manager only after the deploy (section 4, step 8).

6. **The ops alert email.** An email address that a person reads (owner answer 6). Every alarm goes there.

7. **Management account and Cost Anomaly monitor.** An account can hold only 1 "AWS services" Cost
   Anomaly monitor. If one exists already, the stack must use it, or the deploy fails.
   - First check: `aws organizations describe-organization --query Organization.MasterAccountId --output text`
     - It prints your account id: this is the **management account**.
     - It prints another id: this is a **member account**.
     - It fails with `AWSOrganizationsNotInUseException`: this is a **standalone account**.
   - **Live read 2, the anomaly monitor ARN.** Second check, in 2 steps:
     1. List every monitor in the account:
        `aws ce get-anomaly-monitors --region us-east-1 --query 'AnomalyMonitors[].[MonitorName,MonitorArn]' --output text`
        Expected output shape: 0 or more lines, each `<MonitorName><TAB>arn:aws:ce::<ACCOUNT_ID>:anomalymonitor/<uuid>`.
     2. Confirm which one is the AWS-services monitor (type `DIMENSIONAL`, dimension `SERVICE`; a custom
        monitor does not count against the limit):
        `aws ce get-anomaly-monitors --region us-east-1 --query "AnomalyMonitors[?MonitorType=='DIMENSIONAL' && MonitorDimension=='SERVICE'].MonitorArn" --output text`
     - The list is empty: no monitor exists. Leave `anomalyMonitorArn` out. The stack creates the monitor.
     - The list holds an AWS-services monitor: pass its ARN as `anomalyMonitorArn`. If you leave it out,
       the deploy rolls back with `Limit exceeded`.
   - Then set the keys by this rule:

     | Account | Second check prints | Set |
     |---|---|---|
     | management account | anything | `"organizationManagementAccount": true`. Leave out `anomalyMonitorArn`. The stack then watches the `project` tag, which does not count against the limit of 1. |
     | member or standalone | an ARN (an AWS-services monitor) | `"anomalyMonitorArn": "<that ARN>"`. Leave out `organizationManagementAccount`. |
     | member or standalone | nothing (empty list) | Leave out both keys. |

   - If a call is denied, ask the human to run it (section 1, "Where the AWS commands run").

8. **The GitLab project and the CI identity.** A human with the Maintainer role sets these in the
   company GitLab project. The pipeline file `.gitlab-ci.yml` cannot set them.
   - **A runner** (the machine that runs the jobs). It is a Docker executor that can reach
     `docker.io`, `get.pnpm.io`, `awscli.amazonaws.com` and the npm package registry.
   - **Untagged jobs.** No job in `.gitlab-ci.yml` has `tags:`. So a job runs on any runner that
     accepts untagged jobs. In **Settings, CI/CD, Runners**, the runner must show "Run untagged jobs".
     If no such runner exists, stop and report: adding `tags:` is a change to `.gitlab-ci.yml`.
   - **A protected branch** (the default branch).
   - **A protected environment** named `production`, with the people from owner answer 8.
   - **The CI/CD variable** `DEPLOYMENT_ENABLED` with value `true` and **Protected** ticked. Without
     it, the 2 deploy jobs do not exist. If it is not protected, the deploy job appears on every branch.
   - **An AWS identity** for the 2 deploy jobs, in account `<ACCOUNT_ID>`. Give it in 1 of 2 ways:
     - As short-lived credentials in CI/CD variables with **Protected** ticked. Then only jobs on
       protected branches receive them.
     - As a role that the runner already has. Then every job on that runner receives the role, on
       every branch, including the 7 validation jobs. To limit this, the runner admin marks the
       runner as protected, so it runs only jobs on protected branches.
       On an EC2 runner, the Docker containers reach the instance role only when the instance metadata
       hop limit is 2 or more.
   - The pipeline file defines no OIDC (`id_tokens`) block. If the company requires one, stop and report.
   - **The rights of the AWS identity.** `<Q>` is the qualifier from item 4 (`hnb659fds`):

     | Right | Resource | Job that needs it | Why |
     |---|---|---|---|
     | `sts:GetCallerIdentity` | `*` | both | Checks that the job is in `expectedAccountId`. |
     | `sts:AssumeRole` | `arn:aws:iam::<ACCOUNT_ID>:role/cdk-<Q>-deploy-role-<ACCOUNT_ID>-eu-west-1` | both | `cdk diff` and `cdk deploy` act through this bootstrap role. |
     | `sts:AssumeRole` | `arn:aws:iam::<ACCOUNT_ID>:role/cdk-<Q>-file-publishing-role-<ACCOUNT_ID>-eu-west-1` | both | Uploads the Lambda code and the templates. |
     | `sts:AssumeRole` | `arn:aws:iam::<ACCOUNT_ID>:role/cdk-<Q>-lookup-role-<ACCOUNT_ID>-eu-west-1` | both | CDK reads the deployed template through it when it cannot use the deploy role. |
     | `bedrock:GetInferenceProfile` | the `modelArn` profile | `deployment:review` | The model residency check. |

     The image-publishing role is not needed: no stack builds a Docker image. The 7 validation jobs
     need no AWS rights. The CloudFormation changes run through the bootstrap roles, not this identity.
   - **The `.gitlab-ci.yml` header** names a placeholder project address. It is a comment only.
     GitLab ignores it. Do not edit it.
   - Check: in **Settings, CI/CD, Variables**, `DEPLOYMENT_ENABLED` shows `true` and **Protected**.

9. **Who activates the `project` cost-allocation tag.** The budgets count only spend that carries
   this tag. Only the management account (or a standalone account) can activate it. Item 7 told you
   which kind of account this is. For a member account, the person from owner answer 9 does it.
   They act after the deploy (section 4, step 10).

---

## 3. Settings you may change

All production settings live in 1 file: `deployment/production.json`. It is the only file in the
repository that you edit. A **context key** is a named setting that the deploy passes to CDK.

The file has 6 top-level keys. 4 are fixed: `"schemaVersion": 2`, `"environment": "prod"`,
`"region": "eu-west-1"`, and `"targetStacks": ["RagIngestionStack", "RagRetrievalStack"]`. Do not
change them. You set `expectedAccountId` and the keys inside `context`.

Do not add any other key. Validation refuses an unknown key. It also refuses any key name that
contains `secret`, `token`, `password`, `credential` or `private key`. Tokens never go in this file.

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
    "generationPromptTemplate": "off",
    "queryDecomposition": false,
    "opsAlertEmail": "<ALERT_EMAIL>",
    "apiProtection": "<none or secret-header>",
    "monthlyBudgetUsd": <MONTHLY_BUDGET>
  }
}
```

- `expectedAccountId` and `<ACCOUNT_ID>`: owner answer 7, confirmed in section 2, item 1.
- `modelArn`: the `eu.` profile ARN from section 2, item 3. Never an `application-inference-profile` ARN.
- `dailyCap`: owner answer 5.
- `allowedOrigins`: always `[]`. Only the Backstage backend plugin calls the API, and a server needs
  no browser origin. In `secret-header` mode a browser cannot hold the secret anyway.
- `gitlabProjects`: owner answer 2. Full project paths only.
- `gitlabBaseUrl`: the root address of the GitLab that holds those projects. Take it from a
  project's web address and cut everything after the host. Do not add `/api/v4`: the code adds it.
  It is `https://gitlab.com` for projects on gitlab.com (owner decision, 2026-11-18).
- `confluenceSpaces`: owner answer 3.
- `confluenceBaseUrl`: the gateway form with the cloud id from section 2, item 5. Use the site form
  `https://<site>.atlassian.net` only if the owner gives a classic (unscoped) API token of a user
  account instead of a service account token.
- `opsAlertEmail`: owner answer 6.
- `apiProtection`: owner answer 1.
- `monthlyBudgetUsd`: owner answer 5. It must be at least `dailyCap` × 30 × 0.07, rounded up. 0.07 USD
  is the planned cost ceiling per question (`docs/system/non-functional-requirements.md`,
  NFR-COST-01; no bill has confirmed it yet). A lower budget turns on the kill switch before the cap
  is reached. Leave the key out if the result is 50 or less: the default is 50.
- `dailyBudgetUsd`: leave it out when `dailyCap` × 0.07 is 20 or less. Otherwise set it to that
  number, rounded up. It only sends an email.
- `organizationManagementAccount`, `anomalyMonitorArn`: add them only as section 2, item 7 says.
- Keep the other values as shown. Leave every other optional key out.

### Every key

| Key | Required | Example | What it does | What happens if it is wrong |
|---|---|---|---|---|
| `expectedAccountId` | yes | `"123456789012"` | The only account the deploy may touch. | The placeholder `000000000000` is refused. A different signed-in account stops the job: `AWS account mismatch: expected …, got …`. |
| `modelArn` | yes | `"arn:aws:bedrock:eu-west-1:123456789012:inference-profile/eu.anthropic.claude-haiku-4-5-20251001-v1:0"` | The model that writes answers. The stack copies it into a profile with the tag `project=rag-system`, so the budget sees model spend. | A non-eu-west-1 or non-profile ARN fails validation. A non-EU destination fails the residency check. A Legacy model makes Bedrock refuse every call. |
| `dailyCap` | yes | `10` | The number of questions the whole company may ask per UTC day. | Must be a positive integer. Too low: users get HTTP 429 early. Too high: more spend. |
| `allowedOrigins` | yes | `[]` | Web addresses whose browser pages may call the API directly. Keep `[]`. | A wildcard or a path is refused. |
| `gitlabProjects` | yes, not empty | `["acme/platform/handbook"]` | The approved GitLab projects to index, as full project paths. Never a group. | Empty is refused. A wrong path cannot be listed: the alarm `StaleProjectAlarm` fires (it counts the metric `StaleProjects-gitlab`) and answers carry `index.partial: true`. |
| `gitlabBaseUrl` | yes | `"https://gitlab.com"` | The root address of the GitLab host, without `/api/v4`. | Must be `https` with no user, query or fragment. The placeholder is refused. A wrong host makes every sync fail. |
| `confluenceSpaces` | yes, not empty | `["ENG"]` | The approved Confluence space keys to index. | Empty is refused. A wrong key behaves like a wrong GitLab path. |
| `confluenceBaseUrl` | yes | `"https://api.atlassian.com/ex/confluence/<cloudId>"` | The Confluence address. A scoped token needs this gateway form. A classic API token uses `https://<site>.atlassian.net`. | `https://example.atlassian.net` is refused. The wrong form for the token type gives 401 errors in the sync. |
| `groundingThreshold` | yes | `0.7` | How well the sources must support an answer. Keep `0.7`. | Must be above 0 and at most 1. Higher: more refusals. Lower: weaker answers pass. |
| `numberOfResults` | yes | `12` | How many passages the search returns per question. | Must be a positive integer. |
| `suppressDeprecated` | yes | `true` | Leaves out pages marked deprecated. | Must be `true` or `false`. |
| `generationPromptTemplate` | yes | `"off"` | Keep `"off"`: the default prompt. | A custom prompt once made every answer refuse. Validation refuses one without `$search_results$` and `$output_format_instructions$`. |
| `queryDecomposition` | yes | `false` | Lets Bedrock split a complex question into smaller ones. Keep `false`. | Must be `true` or `false`. `true` makes more model calls. |
| `opsAlertEmail` | yes | `"rag-ops@example.com"` | Receives every alarm. | A placeholder is refused. A wrong address means nobody sees alarms. |
| `answerabilityModelArn` | no | same form as `modelArn` | A cheaper model for the yes/no "is this an answer" check. Unset: `modelArn`. | Same rules as `modelArn`. |
| `generationTemperature` | no | `0.2` | Answer randomness. Unset: `0.2`. | Must be from 0 to 1. |
| `generationMaxOutput` | no | `800` | The longest answer, in model tokens. Unset: `800`. | Must be an integer from 64 to 4096. |
| `apiProtection` | no | `"secret-header"` | `none`: no authentication. `secret-header`: the API accepts only requests with the header `x-rag-proxy-secret`. Unset: `none`. | Any other value is refused. With `secret-header`, Backstage needs the same secret (section 4, step 9). |
| `indexWarnAfterHours` | no | `48` | After this many hours without a sync, answers say the index is stale. Unset: `48`. | Must be a positive integer. |
| `dailyBudgetUsd` | no | `20` | A daily budget in USD that only sends an email. Unset: `20`. | Must be a positive integer. |
| `monthlyBudgetUsd` | no | `50` | A monthly budget in USD. At 100 % it turns on the kill switch for questions. Unset: `50`. | Must be a positive integer. Too low stops answers early. |
| `organizationManagementAccount` | no | `true` | `true` only in the AWS Organizations management account. | Must be `true` or `false`. |
| `anomalyMonitorArn` | no | `"arn:aws:ce::123456789012:anomalymonitor/<uuid>"` | Uses the account's existing Cost Anomaly monitor (section 2, item 7). | A bad form is refused. Missing when a monitor exists: the deploy rolls back with `Limit exceeded`. |
| `generationPath` | no | leave unset | An experiment (`converse`). Unset: `retrieve-and-generate`. | `converse` skips the input-output guardrail. Leave it unset. |
| `rerankerModelArn` | no | leave unset | Used only with `generationPath: converse`. | Sends passages to eu-central-1. Leave it unset. |
| `guardrailTier` | no | leave unset | `classic` or `standard`. Unset: `classic`. | Any other value is refused. |
| `embeddingModelArn` | no | leave unset | The model that turns text into vectors. Unset: Titan Text Embeddings V2. | **One-way:** a later change replaces the index and every document must be indexed again. Leave it unset. |

Check the file on your machine. This command makes no AWS call:

```bash
pnpm install --frozen-lockfile
pnpm run deploy:validate --config deployment/production.json
```

Worked when: it prints `Deployment configuration is structurally valid (sha256 …)`. This checks the
shape only.

The `deployment:review` job checks a little more. It refuses 5 known placeholders (account id,
model, GitLab address, Confluence address, email). It checks the signed-in account and the model
Regions, and it shows the diff. It does **not** check that a host, a project path, a space key or a
token is real. Only the first sync proves those (section 6, check 3).

---

## 4. Deploy through GitLab CI

0. **Put this repository into the company GitLab.** The remote of this repository is GitHub, and the
   pipeline has never run in a real GitLab (D-103, `docs/ci-pipeline.md`). GitLab can run the jobs
   only after the code is in a GitLab project.
   1. Use the project path from owner answer 10. If the project does not exist, the deployer creates it,
      or the owner creates it and gives you access.
   2. Push the branch that holds this repository to that project. Make its default branch protected.
   3. Set the CI/CD variable `DEPLOYMENT_ENABLED` to `true`, with **Protected** ticked. Set the AWS
      identity as protected CI/CD variables, or confirm that the runner has its role (section 2, item 8).
   4. Do not name this project in `deployment/production.json`. Check: no key there needs it.
      `gitlabProjects` and `gitlabBaseUrl` name the projects that the system **reads**, not the project
      that holds this code. So the file stays as section 3 shows.
   - Worked when: the pipeline of the pushed branch starts and shows the 7 validation jobs.

A **manual job** waits until a person clicks **Run** in the GitLab pipeline page. The 2 deploy jobs
are manual. The **review artifact** is the file `deployment-review.json`. The review job writes it,
and the deploy job deploys only the git commit, configuration file, account and stacks it names.

1. **Check the account (optional).** The preflight is a script that checks the account before a
   deploy. It needs a clone of this repository and an AWS session (section 1). If you have neither,
   skip this step: the review job in step 4 repeats the account and model checks.

   ```bash
   EXPECTED_ACCOUNT_ID=<account id> OPS_ALERT_EMAIL=<alert email> MODEL_ARN=<modelArn> \
     ./scripts/deploy-dev.sh --preflight
   ```

   If you set `anomalyMonitorArn`, add `--context anomalyMonitorArn=<the ARN>` at the end. Use
   only the `--preflight` flag here: the other modes of this script are for a dev account.
   - It makes read calls, plus 1 model call of about 1 output token. The session needs
     `sts:GetCallerIdentity`, `cloudformation:DescribeStacks`, `cloudformation:DescribeStackResources`,
     `bedrock:GetInferenceProfile`, `bedrock:GetFoundationModelAvailability`, `bedrock:GetFoundationModel`,
     `bedrock:GetUseCaseForModelAccess`, `bedrock:InvokeModel` (the model call), `sns:ListTopics`,
     `sns:ListSubscriptionsByTopic`, `ce:ListCostAllocationTags` and `ce:GetAnomalyMonitors`.
   - With no `bedrock:InvokeModel` right, put `PREFLIGHT_SKIP_MODEL_PROBE=1` in front of the command.
   - Worked when: the last line is `preflight: all checks passed`. A `WARN` about the cost tag
     `project` is normal before the first deploy.

2. **Commit the configuration.** Put the filled `deployment/production.json` on a new branch. Push
   it. Open a merge request. A human reviews it and merges it to the protected branch.
   - Worked when: the branch pipeline of your branch shows 7 green jobs: `backend`, `ingestion`,
     `eval-harness`, `eval-gate`, `documentation`, `frontend`, `backstage-plugin`. The jobs run in a
     branch pipeline, not a merge request pipeline: no job in `.gitlab-ci.yml` has merge request rules.
   - The 2 deploy jobs never appear on this branch. This is on purpose.

3. **Open the pipeline of the protected branch.** After the merge, GitLab runs the same 7 jobs on
   the protected branch.
   - Worked when: the 7 jobs are green, and the jobs `deployment:review` and `deployment:production`
     show as manual. If they are missing, `DEPLOYMENT_ENABLED` is not set or not protected.
   - A validation job fails: the pipeline has never run in a real GitLab before (D-103). Stop and report.

4. **Run `deployment:review`.** Click **Run** on it. It installs the AWS CLI and pnpm, then runs
   `pnpm run deploy:review --config deployment/production.json --review-output deployment-review.json`.
   It checks for placeholders, checks the signed-in account, checks that every model stays in the
   EU, and runs `cdk diff` (a list of the changes CDK would make).
   - Worked when: the job is green, the log shows the model residency report and the diff, and the
     job has the artifact `deployment-review.json`.

5. **Read the diff.** Read the whole diff in the job log.
   - Worked when: it names only `RagIngestionStack` and `RagRetrievalStack`, and every resource is
     an addition. In a new account nothing is replaced or destroyed. If anything is, stop.

6. **Get the approval.** Send the diff to the person from owner answer 8. Wait for a written "yes".
   - The review artifact expires 1 day after the review job ran. Get the "yes" and run step 7
     within that day. After that, run step 4 again and send the new diff.
   - Worked when: you have that "yes" for this pipeline.

7. **Run `deployment:production`.** A person that the `production` environment allows clicks
   **Run**. If that person is you, click only after step 6. The job runs
   `pnpm run deploy:production --config deployment/production.json --review-input deployment-review.json`.
   This click is the approval: CDK does not ask again. The first deploy takes 15 to 30 minutes.
   - Worked when: the job is green, and each command prints `CREATE_COMPLETE`:

     ```bash
     aws cloudformation describe-stacks --stack-name RagIngestionStack --region eu-west-1 --query "Stacks[0].StackStatus" --output text
     aws cloudformation describe-stacks --stack-name RagRetrievalStack --region eu-west-1 --query "Stacks[0].StackStatus" --output text
     ```

8. **If the first deploy fails.** CloudFormation rolls back the stack that failed. The stack then
   shows `ROLLBACK_COMPLETE`. A stack that already showed `CREATE_COMPLETE` stays as it is.
   1. Read the cause. It is the first `CREATE_FAILED` event:

      ```bash
      aws cloudformation describe-stack-events --stack-name <failed stack> --region eu-west-1 \
        --query "StackEvents[?ResourceStatus=='CREATE_FAILED'].[LogicalResourceId,ResourceStatusReason]" --output text
      ```

   2. If section 7 names the cause, fix `deployment/production.json` as it says.
   3. Production stacks keep some resources after a rollback (`RemovalPolicy.RETAIN` in `infra/`).
      List the ones that stayed: the events with `DELETE_SKIPPED`.

      ```bash
      aws cloudformation describe-stack-events --stack-name <failed stack> --region eu-west-1 \
        --query "StackEvents[?ResourceStatus=='DELETE_SKIPPED'].[LogicalResourceId,PhysicalResourceId]" --output text
      ```

      | Stack | Resources kept in production |
      |---|---|
      | `RagIngestionStack` | `CorpusBucket`, `ExactIndexTable`, `FreshnessTable`, the S3 Vectors `VectorBucket` and `VectorIndex`, the Knowledge Base role, the Knowledge Base **`rag-s3v-kb`** and its data sources, `GitlabToken`, `ConfluenceToken` |
      | `RagRetrievalStack` | `CostTable`, `FeedbackTable`, the log group **`/rag/audit-retrieval`** |

      The 2 names in bold are fixed. A second deploy fails while they exist. All other names are
      generated, so a second deploy makes new ones next to the old ones.
   4. Stop and report (section 8), with the output of both commands. The human decides:
      - Turn off termination protection on the failed stack and delete it:
        `aws cloudformation update-termination-protection --no-enable-termination-protection --stack-name <failed stack> --region eu-west-1`,
        then `aws cloudformation delete-stack --stack-name <failed stack> --region eu-west-1`.
      - Delete the kept resources with a fixed name. A first deploy holds no company data in them.
   5. Then start again at section 4, step 2.

9. **Human only: confirm the email, fill the 2 tokens and, in `secret-header` mode, the proxy secret.**
   - AWS sends a "Subscription Confirmation" email to `opsAlertEmail`. The human clicks the link.
     Worked when this prints an ARN, not `PendingConfirmation`:
     `aws sns list-subscriptions --region eu-west-1 --query "Subscriptions[?Endpoint=='<alert email>'].SubscriptionArn" --output text`
   - The human puts each token into its secret. The input is hidden, and the token goes through a
     file that only the owner can read. It never appears as a command argument:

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
     CloudShell) use `shred -u` instead of `rm -P`. GitLab and Atlassian tokens hold no `"` and no `\`,
     so the `printf` line makes valid JSON. Worked when: both `put-secret-value` calls print a `VersionId`.
   - Until the tokens are in, every sync fails with HTTP 401 and the alarm
     `SyncFailedExecutions` fires. That is expected.
   - **`secret-header` mode only.** `RagRetrievalStack` made a secret whose logical id contains
     `ProxySecret` (`infra/api-protection.ts`), with a value that CDK generated at random. The human may keep that value. The human gives Backstage the same value. Follow the 2 steps
     in `frontend/packages/backstage-plugin-rag/README.md`, "The API's secret-header mode": the
     Backstage deployment (owned by the person from owner answer 11) reads the value from Secrets Manager into `RAG_PROXY_SECRET`, and the
     backend plugin reads it as `rag.proxySecret`. Nobody prints the value, and you never see it.

10. **Human only: activate the cost tag.** This step makes the budgets see the spend. The person from
    section 2, item 9 does it, in the management account (or the standalone account).
    1. Wait until the stacks exist. AWS shows a tag key to Billing up to 24 hours after the first
       resource with that tag exists.
    2. Run:

       ```bash
       aws ce update-cost-allocation-tags-status --region us-east-1 \
         --cost-allocation-tags-status TagKey=project,Status=Active
       ```

    3. Read `Errors` in the output. `"Errors": []` means the request worked. An entry with
       `TagKeysNotFoundException` means Billing does not know the key `project` yet. That is not a
       failure: wait some hours and run step 2 again, within the 24 hours.
    4. Activation then takes up to 24 more hours. So the full wait is up to 48 hours.
    - Worked when this prints `Active`:
      `aws ce list-cost-allocation-tags --tag-keys project --region us-east-1 --query "CostAllocationTags[0].Status" --output text`
    - The console path does the same: **Billing and Cost Management, Cost allocation tags,
      User-defined**, select `project`, click **Activate**.

To change a setting later: edit `deployment/production.json` in a new merge request, then repeat
steps 2 to 7. Never edit a running stack in the AWS console.

---

## 5. Deploy from a laptop instead

A laptop deploys only to a **dev** account (a test account with no company data), never to production.
The laptop path is `./scripts/deploy-dev.sh`: it runs the preflight, shows the diff, then deploys.
Follow [docs/deploy-to-a-new-aws-account.md](docs/deploy-to-a-new-aws-account.md), Steps 1 to 15.
That guide passes settings as `--context key=value` and edits no file.
The code refuses `--context env=prod` outside GitLab CI.

---

## 6. Prove it works

Run these 6 checks after section 4. Each answered `/query` call spends 1 question of the daily cap.
These commands set 2 names that later checks reuse:

```bash
QUERY_FN=$(aws lambda list-functions --region eu-west-1 \
  --query "Functions[?contains(FunctionName,'QueryFn')].FunctionName | [0]" --output text)
RAG_BASE_URL="$(aws cloudformation describe-stacks --region eu-west-1 --stack-name RagRetrievalStack \
  --query "Stacks[0].Outputs[?starts_with(OutputKey,'QueryApiEndpoint')].OutputValue | [0]" --output text)"
```

1. **Health.** Production has no web page at `GET /` (that console is dev only). Health means: both
   stacks are complete, and the query Lambda has its settings.

   ```bash
   aws lambda get-function-configuration --region eu-west-1 --function-name "$QUERY_FN" \
     --query "Environment.Variables.[MODEL_ARN,DAILY_CAP,GENERATION_PATH]" --output text
   ```

   - Worked when: step 7 of section 4 printed `CREATE_COMPLETE` twice, and this prints 3 values:
     - `MODEL_ARN` is **not** your `modelArn`. It is the tagged copy that the stack made:
       `arn:aws:bedrock:eu-west-1:<ACCOUNT_ID>:application-inference-profile/<id>`.
     - your `dailyCap`;
     - `retrieve-and-generate`.
   - Then check the tag of the copy. Put the printed `MODEL_ARN` in this command:
     `aws bedrock list-tags-for-resource --region eu-west-1 --resource-arn <MODEL_ARN> --query "tags[?key=='project'].value" --output text`
   - Worked when: it prints `rag-system`.

2. **Both guardrails are READY.** Read the 2 guardrail ids and versions, then read each guardrail.

   ```bash
   aws lambda get-function-configuration --region eu-west-1 --function-name "$QUERY_FN" \
     --query "Environment.Variables.[GUARDRAIL_ID,GUARDRAIL_VERSION,IO_GUARDRAIL_ID,IO_GUARDRAIL_VERSION]" --output text
   aws bedrock get-guardrail --region eu-west-1 --guardrail-identifier <GUARDRAIL_ID> --guardrail-version <GUARDRAIL_VERSION> --query status --output text
   aws bedrock get-guardrail --region eu-west-1 --guardrail-identifier <IO_GUARDRAIL_ID> --guardrail-version <IO_GUARDRAIL_VERSION> --query status --output text
   ```

   - Worked when: both `get-guardrail` calls print `READY`.

3. **A sync completes.** The sync workflow copies the approved pages into the index. Start it once,
   after the tokens are in. A run can take up to 4 hours.

   ```bash
   SM=$(aws stepfunctions list-state-machines --region eu-west-1 \
     --query "stateMachines[?contains(name,'SyncMachine')].stateMachineArn" --output text)
   aws stepfunctions start-execution --region eu-west-1 --state-machine-arn "$SM" --name "manual-$(date -u +%Y%m%dT%H%M%SZ)"
   aws stepfunctions list-executions --region eu-west-1 --state-machine-arn "$SM" --max-results 1 \
     --query "executions[0].status" --output text
   ```

   - Worked when: the last command prints `SUCCEEDED`. `RUNNING` means wait and ask again. `FAILED`
     means go to section 7.

4. **1 question gets a cited answer.** Ask a question that an approved page answers.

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
     `"kind":"request/forbidden"`. That proves the protection. Then the human asks the same question
     in Backstage. Worked when: Backstage shows an answer with at least 1 citation.

5. **The Bruno collection.** Mode `none` only. In mode `secret-header`, skip this check: check 4
   already proved the protection and the answer, and you never hold the secret.
   Bruno is a command-line tool that sends saved requests and checks the replies. Install it once
   with `pnpm add -g @usebruno/cli`. Copy `bruno/rag-system/environments/template.bru` to
   `bruno/rag-system/environments/prod.bru`, and set `baseUrl` to `$RAG_BASE_URL` (keep the trailing
   slash). Leave `proxySecret` empty. Do not commit the copy.

   ```bash
   cd bruno/rag-system && bru run --env prod
   ```

   - Worked when: `Query - out of corpus`, `Query - missing idempotency key`, `Feedback - thumbs up`
     and `Query - prompt attack blocked` pass.
   - `Query - wrong proxy secret` shows as skipped: it runs only when `proxySecret` is set.
   - `Query console (dev only)` fails in production by design. `Query - grounded question` and
     `Query - identifier` ask about the dev sample pages, so they can fail on company pages.
   - This run spends 4 questions.

6. **The alarms exist and the email works.**

   ```bash
   aws cloudwatch describe-alarms --region eu-west-1 --alarm-name-prefix Rag \
     --query 'MetricAlarms[].[AlarmName,StateValue]' --output text
   ```

   - Worked when: the list contains `CapReachedAlarm`, `PermanentRetrievalErrorsAlarm`,
     `BreakerUnrecognisedAlarm`, `BudgetStopAlarm`, `StaleProjectAlarm` and `QuarantineAlarm` (the
     last 3 once per source), and the email from section 4, step 9 is confirmed.
   - `SourceFreshnessAlarm` stays in `ALARM` until the first sync succeeds. `SyncFailedExecutions`
     is in `ALARM` after a failed sync. All others should be `OK`.

Report every command and its output.

---

## 7. When something fails

| What you see | What it means | What to do |
|---|---|---|
| Preflight: `… is LEGACY, not ACTIVE`, or Bedrock refuses the probe | Bedrock refuses a Legacy model, even when it shows as available. | Use the `eu.` Claude Haiku 4.5 profile (section 2, item 3). If Haiku 4.5 is Legacy too, stop and report. |
| Deploy rolls back with `Limit exceeded` on the anomaly monitor, or preflight: `the account already holds an AWS-services Cost Anomaly monitor` | The account already has its 1 allowed monitor. | Set `anomalyMonitorArn` by the rule in section 2, item 7. Then follow section 4, step 8. |
| Any other first deploy rollback | A resource could not be created. | Section 4, step 8. |
| Laptop deploy stops at the IAM approval prompt | The CDK prompt needs a terminal, and an agent has none. | Laptop dev path only: the human who read the diff runs `./scripts/deploy-dev.sh --deploy --yes`. The CI job has no prompt. |
| `TagKeysNotFoundException` in `Errors` when activating the tag | Billing does not know the tag key yet. That takes up to 24 hours after the first tagged resource. | Section 4, step 10: wait, then run it again. |
| `Cannot find module '@backstage/backend-plugin-api'` | The 2 Backstage plugins have their own lock files and are not installed. | In `frontend/`, run `pnpm run backstage:install` once, then `pnpm run backstage:check`. |
| Sync `FAILED`, with `HTTP Error 401: Unauthorized` in `Export-gitlab` | The GitLab secret still holds the random placeholder value that CDK made, or the token is wrong or expired. | Section 4, step 9. The token needs the scope `read_api`. Then run check 3 again. |
| Sync `FAILED`, with 401 in the Confluence export | The token type does not match the `confluenceBaseUrl` form, or the token lacks a scope. | A scoped token needs the gateway form and the 2 scopes of section 2, item 5. A classic token needs the site form. |
| Answers carry `"partial":true` in `index` | A project or space could not be listed, or a document was set aside. The alarms `StaleProjectAlarm` (it counts the metric `StaleProjects-<source>`; `addStaleProjectAlarm` in `infra/constructs/python-export-lambda.ts`, id `StaleProject`) or `QuarantineAlarm` say which. | Check the token, the scope and the project path. See `docs/RUNBOOK.md`, "Known operational caveats". |
| `/query` answers 403 `request/forbidden` from Backstage | `secret-header` mode, and Backstage holds no secret or another value. | Section 4, step 9, last item. |

Other messages:

- `AWS account mismatch: expected …, got …`: the runner's AWS identity is for another account. Fix
  the CI identity (section 2, item 8).
- `deployment configuration is not ready for production`: the job lists every placeholder still in
  `deployment/production.json`. Replace them all in 1 commit.
- `review artifact was created for a different git revision`: start again at section 4, step 4.
- The deploy job cannot find `deployment-review.json`: the artifact expired after 1 day. Start again
  at section 4, step 4.

---

## 8. Stop and report when

You change only the settings this page lists: the values in `deployment/production.json`, the GitLab
project settings, and the AWS console actions in section 2. Stop and report when anything else would
need to change. Examples:

- A fix needs a change to code, tests, scripts, `.gitlab-ci.yml`, `cdk.json` or a document.
- The account requires a tag, a name prefix, a KMS key, a permissions boundary or a bootstrap
  qualifier that this page does not list.
- The company requires an OIDC (`id_tokens`) block in the pipeline, or runner tags.
- Only 1 of GitLab and Confluence is approved. Production needs both.
- The API needs a protection mode other than `none` or `secret-header`.
- A first deploy rolled back (section 4, step 8).
- A check gives a result that this page does not describe.
- This page leaves you to guess, to ask, or to read code.

Report: the section and step number, the exact command, and its full output. Do not guess. Do not
work around a refusal.

---

## 9. Where the details live

- [DEPLOY.md](DEPLOY.md): every CDK context flag and the deploy commands.
- [docs/deploy-to-a-new-aws-account.md](docs/deploy-to-a-new-aws-account.md): the laptop deploy to a dev account, step by step.
- [docs/manual-cdk-deployment.md](docs/manual-cdk-deployment.md): the launch checks and the stop conditions. The production steps are on this page.
- [docs/ci-pipeline.md](docs/ci-pipeline.md): each CI job, the 6 gates and the CI variables.
- [deployment/README.md](deployment/README.md): the production configuration contract.
- [docs/17_secrets_and_tokens.md](docs/17_secrets_and_tokens.md): the tokens and the secrets.
- [frontend/packages/backstage-plugin-rag/README.md](frontend/packages/backstage-plugin-rag/README.md): the Backstage install and the proxy secret.
- [docs/verification-2026-11-18.md](docs/verification-2026-11-18.md): a dated live check of dev deploy 8, with real output. It ran commit 7c39c7a, before D-107, D-108 and D-109, so `MODEL_ARN` and the audit trace names differ from a deploy today.
- [docs/live-proof-2026-11-18.md](docs/live-proof-2026-11-18.md): the first dev deploy and its 4 lessons.
- [docs/RUNBOOK.md](docs/RUNBOOK.md): each alarm, what it means and the first action.
- [bruno/README.md](bruno/README.md): the Bruno collection and what each request proves.
- [deployment/deployer-questions.md](deployment/deployer-questions.md): the pre-build questions about the company account. Section 2 of this page replaced them.
