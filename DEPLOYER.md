# Deployer guide: deploy rag-system to the company AWS account

Read this page first. Follow it from top to bottom. You do not need to read another page first.

You are the **deployer**. You configure and deploy. You do not change code. Section 8 says when to
stop and report.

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
| `RagIngestionStack` | The document bucket, the GitLab and Confluence exporters, the search index (a Bedrock Knowledge Base on S3 Vectors), the sync workflow that runs at 03:00 and 15:00 UTC, the 2 empty token secrets, and the `OpsAlerts` email topic. |
| `RagRetrievalStack` | The `/query` and `/feedback` API, the query Lambda function, the 2 guardrails (Bedrock filters that check questions and answers), the daily question cap, the budgets and the kill switch, and the audit log. |

Deploy no other stack. The deploy job refuses any other list of stacks.

---

## 2. Before you start

Get or decide each item below. Do each check. Write down every value: section 3 uses them.

1. **The AWS account id and the Region.** The account id has 12 digits. The Region is always
   `eu-west-1`. The code refuses any other Region.
   - Check, with credentials for that account:
     `aws sts get-caller-identity --query Account --output text`
   - Worked when: it prints the account id the human gave you.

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

3. **The tagged model profile (the value of `modelArn`).** An inference profile is the Bedrock name
   that routes model calls. The system uses the `eu.` profile of Claude Haiku 4.5, which sends calls
   only to EU Regions. Copy it into an *application inference profile* that carries the tag
   `project=rag-system`. Without the tag, the budget cannot see model spend.

   ```bash
   SOURCE_ARN=$(aws bedrock list-inference-profiles --region eu-west-1 \
     --query "inferenceProfileSummaries[?inferenceProfileId=='eu.anthropic.claude-haiku-4-5-20251001-v1:0'].inferenceProfileArn | [0]" --output text)
   aws bedrock create-inference-profile --region eu-west-1 \
     --inference-profile-name rag-system-generation \
     --description "rag-system generation model tagged project rag-system" \
     --model-source copyFrom="$SOURCE_ARN" \
     --tags key=project,value=rag-system \
     --query inferenceProfileArn --output text
   ```

   - Worked when: it prints an ARN that contains `:application-inference-profile/`. That ARN is
     `modelArn`.
   - If the name already exists, read the ARN with
     `aws bedrock list-inference-profiles --region eu-west-1 --type-equals APPLICATION`.

4. **The CDK bootstrap.** Bootstrap is a one-time setup per account and Region. It creates the
   roles and the bucket that CDK uses. It needs administrator rights, so a human usually runs it.
   - Check: `aws cloudformation describe-stacks --stack-name CDKToolkit --region eu-west-1 --query "Stacks[0].StackStatus" --output text`
   - Worked when: it prints `CREATE_COMPLETE` or `UPDATE_COMPLETE`.
   - If the stack does not exist, the human runs
     `pnpm exec cdk bootstrap aws://<ACCOUNT_ID>/eu-west-1`.
   - If the account uses its own bootstrap qualifier, stop and report (section 8).

5. **The approved sources and their 2 tokens.** Production needs **both** a GitLab scope and a
   Confluence scope. The review job refuses a configuration with only 1 of them.
   - The list of GitLab projects and Confluence spaces. The source owners must approve each one, and
     every employee must be able to read it.
   - A GitLab token with the scope **`read_api`** only (`read_repository` is not enough). Use a
     project or group access token for a bot user, role Reporter.
   - A Confluence scoped token for a service account, with the email address of that account.
   - Check: the human confirms that both tokens exist. Do not read, print or store a token
     yourself. The tokens go into Secrets Manager only after the deploy (section 4, step 8).

6. **The ops alert email.** An email address that a person reads. Every alarm goes there.
   - Check: the human confirms who reads it.

7. **The Cost Anomaly monitor.** An AWS account can hold only 1 "AWS services" Cost Anomaly
   monitor. If one exists already, the stack must use it, or the deploy fails.
   - Check: `aws ce get-anomaly-monitors --region us-east-1`
   - Look for a monitor with `"MonitorType": "DIMENSIONAL"` and `"MonitorDimension": "SERVICE"`.
   - If it exists: put its `MonitorArn` in `anomalyMonitorArn` (section 3).
   - If the account is the AWS Organizations management account: set
     `organizationManagementAccount` to `true` instead.
   - If the call is denied: ask the human to look in **Billing and Cost Management, Cost Anomaly
     Detection, Cost monitors**.

8. **The GitLab project and its CI settings.** A human with the Maintainer role sets these in the
   company GitLab project. The pipeline file `.gitlab-ci.yml` cannot set them.
   - A runner (the machine that runs the jobs): a Docker executor that can reach `docker.io`,
     `get.pnpm.io`, `awscli.amazonaws.com` and the npm package registry.
   - A protected branch (the default branch).
   - A protected environment named `production`, with the people allowed to deploy.
   - The CI/CD variable `DEPLOYMENT_ENABLED` with value `true` and **Protected** ticked. Without it,
     the 2 deploy jobs do not exist. If it is not protected, the deploy job appears on every branch.
   - An AWS identity for the deploy jobs: short-lived credentials for the account in item 1. Give
     them as protected CI/CD variables, or as a role that the runner already has. The pipeline file
     defines no OIDC (`id_tokens`) block. If your company needs one, stop and report (section 8).
   - Check: in **Settings, CI/CD, Variables**, `DEPLOYMENT_ENABLED` shows `true` and **Protected**.

9. **Who activates the `project` cost-allocation tag.** The budgets count only spend that carries
   this tag. Only the Organizations management account (or a standalone account) can activate it,
   and only after the first tagged resource exists. Find out who that is now. They act after the
   deploy (section 4, step 9).

---

## 3. Settings you may change

All production settings live in 1 file: `deployment/production.json`. It is the only file in the
repository that you edit. A **context key** is a named setting that the deploy passes to CDK.

The file has 6 top-level keys. 4 are fixed: `"schemaVersion": 2`, `"environment": "prod"`,
`"region": "eu-west-1"`, and `"targetStacks": ["RagIngestionStack", "RagRetrievalStack"]`. Do not
change them. You set `expectedAccountId` and the keys inside `context`.

Do not add any other key. Validation refuses an unknown key. It also refuses any key name that
contains `secret`, `token`, `password`, `credential` or `private key`. Tokens never go in this file.

| Key | Required | Example | What it does | What happens if it is wrong |
|---|---|---|---|---|
| `expectedAccountId` | yes | `"123456789012"` | The only account the deploy may touch. | The placeholder `000000000000` is refused. A different signed-in account stops the job: `AWS account mismatch: expected …, got …`. |
| `modelArn` | yes | `"arn:aws:bedrock:eu-west-1:123456789012:application-inference-profile/abc123"` | The model that writes answers. Use the tagged profile from section 2, item 3. | A non-eu-west-1 or non-profile ARN fails validation. A non-EU destination fails the residency check. A Legacy model makes Bedrock refuse every call. |
| `dailyCap` | yes | `10` | The number of questions the whole company may ask per UTC day. | Must be a positive integer. Too low: users get HTTP 429 early. Too high: more spend. |
| `allowedOrigins` | yes | `[]` or `["https://backstage.example.com"]` | Exact web addresses whose browser pages may call the API directly. The Backstage server proxy does not need an entry. | A wildcard or a path is refused. A missing origin blocks direct browser calls from it. |
| `gitlabProjects` | yes, not empty | `["group/handbook"]` | The approved GitLab projects to index. | Empty is refused. A wrong path cannot be listed: the alarm `StaleProjects-gitlab` fires and answers carry `index.partial: true`. |
| `gitlabBaseUrl` | yes | `"https://gitlab.example.com"` | The address of the company GitLab. | Must be `https` with no user, query or fragment. The placeholder is refused. A wrong host makes every sync fail. |
| `confluenceSpaces` | yes, not empty | `["ENG"]` | The approved Confluence space keys to index. | Empty is refused. A wrong key behaves like a wrong GitLab path. |
| `confluenceBaseUrl` | yes | `"https://api.atlassian.com/ex/confluence/<cloudId>"` | The Confluence address. A scoped token needs this gateway form. An email plus a classic API token uses `https://<site>.atlassian.net`. | `https://example.atlassian.net` is refused. The wrong form for the token type gives 401 errors in the sync. |
| `groundingThreshold` | yes | `0.7` | How well the sources must support an answer. Keep `0.7`. | Must be above 0 and at most 1. Higher: more refusals. Lower: weaker answers pass. |
| `numberOfResults` | yes | `12` | How many passages the search returns per question. | Must be a positive integer. |
| `suppressDeprecated` | yes | `true` | Leaves out pages marked deprecated. | Must be `true` or `false`. |
| `generationPromptTemplate` | yes | `"off"` | Keep `"off"`: the default prompt. | A custom prompt once made every answer refuse. Validation refuses one without `$search_results$` and `$output_format_instructions$`. |
| `queryDecomposition` | yes | `false` | Lets Bedrock split a complex question into smaller ones. Keep `false`. | Must be `true` or `false`. `true` makes more model calls. |
| `opsAlertEmail` | yes | `"rag-ops@example.com"` | Receives every alarm. | A placeholder is refused. A wrong address means nobody sees alarms. |
| `answerabilityModelArn` | no | same form as `modelArn` | A cheaper model for the yes/no "is this an answer" check. Unset: `modelArn`. | Same rules as `modelArn`. |
| `generationTemperature` | no | `0.2` | Answer randomness. Unset: `0.2`. | Must be from 0 to 1. |
| `generationMaxOutput` | no | `800` | The longest answer, in model tokens. Unset: `800`. | Must be an integer from 64 to 4096. |
| `apiProtection` | no | `"none"` | `none`: no authentication. `secret-header`: the API accepts only requests with the header `x-rag-proxy-secret`. Unset: `none`. | Any other value is refused. With `secret-header`, Backstage needs the same secret (`frontend/packages/backstage-plugin-rag/README.md`). |
| `indexWarnAfterHours` | no | `48` | After this many hours without a sync, answers say the index is stale. Unset: `48`. | Must be a positive integer. |
| `dailyBudgetUsd` | no | `20` | A daily budget in USD that only sends an email. Unset: `20`. | Must be a positive integer. |
| `monthlyBudgetUsd` | no | `50` | A monthly budget in USD. At 100 % it turns on the kill switch for questions. Unset: `50`. | Must be a positive integer. Too low stops answers early. |
| `organizationManagementAccount` | no | `false` | `true` only in the AWS Organizations management account. | Must be `true` or `false`. |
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
shape only. The `deployment:review` job checks the real values.

---

## 4. Deploy through GitLab CI

A **manual job** waits until a person clicks **Run** in the GitLab pipeline page. The 2 deploy jobs
are manual. The **review artifact** is the file `deployment-review.json`. The review job writes it,
and the deploy job deploys only the git commit, configuration file, account and stacks it names.

1. **Check the account (optional, read-only).** If you have read access to the account, run the
   preflight. It makes only read calls, plus 1 model call of about 1 output token.

   ```bash
   EXPECTED_ACCOUNT_ID=<account id> OPS_ALERT_EMAIL=<alert email> MODEL_ARN=<modelArn> \
     ./scripts/deploy-dev.sh --preflight
   ```

   If you set `anomalyMonitorArn`, add `--context anomalyMonitorArn=<the ARN>` at the end. Use
   only the `--preflight` flag here: the other modes of this script are for a dev account.
   - Worked when: the last line is `preflight: all checks passed`. A `WARN` about the cost tag
     `project` is normal before the first deploy.

2. **Commit the configuration.** Put the filled `deployment/production.json` on a branch. Open a
   merge request. A human reviews it and merges it to the protected branch.
   - Worked when: the merge request pipeline shows 7 green jobs: `backend`, `ingestion`,
     `eval-harness`, `eval-gate`, `documentation`, `frontend`, `backstage-plugin`.
   - The 2 deploy jobs never appear in a merge request pipeline. This is on purpose.

3. **Open the pipeline of the protected branch.** After the merge, GitLab runs the same 7 jobs on
   the protected branch.
   - Worked when: the 7 jobs are green, and the jobs `deployment:review` and `deployment:production`
     show as manual. If they are missing, `DEPLOYMENT_ENABLED` is not set or not protected.

4. **Run `deployment:review`.** Click **Run** on it. It installs the AWS CLI and pnpm, then runs
   `pnpm run deploy:review --config deployment/production.json --review-output deployment-review.json`.
   It checks for placeholders, checks the signed-in account, checks that every model stays in the
   EU, and runs `cdk diff` (a list of the changes CDK would make).
   - Worked when: the job is green, the log shows the model residency report and the diff, and the
     job has the artifact `deployment-review.json`.

5. **Read the diff.** Read the whole diff in the job log.
   - Worked when: it names only `RagIngestionStack` and `RagRetrievalStack`, and every resource is
     an addition. In a new account nothing is replaced or destroyed. If anything is, stop.

6. **Get the approval.** Send the diff to the human owner. Wait for a written "yes".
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

8. **Human only: confirm the email and fill the 2 tokens.**
   - AWS sends a "Subscription Confirmation" email to `opsAlertEmail`. The human clicks the link.
     Worked when this prints an ARN, not `PendingConfirmation`:
     `aws sns list-subscriptions --region eu-west-1 --query "Subscriptions[?Endpoint=='<alert email>'].SubscriptionArn" --output text`
   - The human puts each token into its secret. The input is hidden, and the token goes through a
     file that only the owner can read. It never appears as a command argument:

     ```bash
     GITLAB_SECRET=$(aws cloudformation describe-stack-resources --stack-name RagIngestionStack \
       --query "StackResources[?contains(LogicalResourceId,'GitlabToken')].PhysicalResourceId" --output text)
     umask 077
     read -rs -p 'GitLab token (input hidden): ' TOKEN && echo
     printf '{"token":"%s"}' "$TOKEN" > gl.json && unset TOKEN
     aws secretsmanager put-secret-value --secret-id "$GITLAB_SECRET" --secret-string file://gl.json
     rm -P gl.json

     CONF_SECRET=$(aws cloudformation describe-stack-resources --stack-name RagIngestionStack \
       --query "StackResources[?contains(LogicalResourceId,'ConfluenceToken')].PhysicalResourceId" --output text)
     read -rs -p 'Confluence API token (input hidden): ' TOKEN && echo
     printf '{"email":"svc@you.co","token":"%s"}' "$TOKEN" > cf.json && unset TOKEN
     aws secretsmanager put-secret-value --secret-id "$CONF_SECRET" --secret-string file://cf.json
     rm -P cf.json
     ```

     Replace `svc@you.co` with the email of the Confluence service account. On Linux use
     `shred -u` instead of `rm -P`. Worked when: both `put-secret-value` calls print a `VersionId`.
   - Until the tokens are in, every sync fails with HTTP 401 and the alarm
     `SyncFailedExecutions` fires. That is expected.

9. **Human only: activate the cost tag.** The person from section 2, item 9 opens **Billing and Cost
   Management, Cost allocation tags, User-defined**, selects `project`, and clicks **Activate**.
   - Worked when, after up to 24 hours, this prints `Active`:
     `aws ce list-cost-allocation-tags --tag-keys project --region us-east-1 --query "CostAllocationTags[0].Status" --output text`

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

Run these 6 checks after section 4. Each `/query` call spends 1 question of the daily cap. These
commands set 2 names that later checks reuse:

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

   - Worked when: step 7 of section 4 printed `CREATE_COMPLETE` twice, and this prints your
     `modelArn`, your `dailyCap` and `retrieve-and-generate`.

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

   - Worked when: the reply has `"refused":false`, at least 1 entry in `citations`, and an `index`
     with `"partial":false`.
   - A reply with `"refused":true` and no citations means the index does not hold an answer. Try a
     question copied from an indexed page.

5. **The Bruno collection.** Bruno is a command-line tool that sends saved requests and checks the
   replies. Install it once with `pnpm add -g @usebruno/cli`. Copy
   `bruno/rag-system/environments/template.bru` to `bruno/rag-system/environments/prod.bru`, and set
   `baseUrl` to `$RAG_BASE_URL` (keep the trailing slash). Do not commit the copy.

   ```bash
   cd bruno/rag-system && bru run --env prod
   ```

   - Worked when: `Query - out of corpus`, `Query - missing idempotency key`, `Feedback - thumbs up`
     and `Query - prompt attack blocked` pass.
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
     last 3 once per source), and the email from section 4, step 8 is confirmed.
   - `SourceFreshnessAlarm` stays in `ALARM` until the first sync succeeds. `SyncFailedExecutions`
     is in `ALARM` after a failed sync. All others should be `OK`.

Report every command and its output.

---

## 7. When something fails

| What you see | What it means | What to do |
|---|---|---|
| Preflight: `… is LEGACY, not ACTIVE`, or Bedrock refuses the probe | Bedrock refuses a Legacy model, even when it shows as available. | Use the `eu.` Claude Haiku 4.5 profile (section 2, item 3). If Haiku 4.5 is Legacy too, stop and report. |
| Deploy rolls back with `Limit exceeded` on the anomaly monitor, or preflight: `the account already holds an AWS-services Cost Anomaly monitor` | The account already has its 1 allowed monitor. | Set `anomalyMonitorArn` to the ARN the preflight prints. Commit, then repeat section 4 from step 2. |
| Laptop deploy stops at the IAM approval prompt | The CDK prompt needs a terminal, and an agent has none. | Laptop dev path only: the human who read the diff runs `./scripts/deploy-dev.sh --deploy --yes`. The CI job has no prompt. |
| `Tag keys not found: project` when activating the tag | The tag has not reached Billing yet. That takes up to 24 hours after the first tagged resource. | Try again the next day. |
| `Cannot find module '@backstage/backend-plugin-api'` | The 2 Backstage plugins have their own lock files and are not installed. | In `frontend/`, run `pnpm run backstage:install` once, then `pnpm run backstage:check`. |
| Sync `FAILED`, with `HTTP Error 401: Unauthorized` in `Export-gitlab` | The GitLab secret still holds its generated value, or the token is wrong or expired. | Section 4, step 8. The token needs the scope `read_api`. Then run check 3 again. |
| Answers carry `"partial":true` in `index` | A project or space could not be listed, or a document was set aside. Alarms `StaleProjects-<source>` or `QuarantineAlarm` say which. | Check the token, the scope and the project path. See `docs/RUNBOOK.md`, "Known operational caveats". |
| `ValidationException` from `create-inference-profile` | The `--description` broke the pattern `([0-9a-zA-Z:.][ _-]?)+`. | Use only letters, digits, `:` and `.`, each followed by at most 1 space, `_` or `-`. No parentheses, commas or 2 spaces in a row. |

Other messages:

- `AWS account mismatch: expected …, got …`: the runner's AWS identity is for another account. Fix
  the CI identity (section 2, item 8).
- `deployment configuration is not ready for production`: the job lists every placeholder still in
  `deployment/production.json`. Replace them all in 1 commit.
- `review artifact was created for a different git revision`: start again at section 4, step 4.

---

## 8. Stop and report when

You change only the settings this page lists: the values in `deployment/production.json`, the GitLab
project settings, and the AWS console actions in section 2. Stop and report when anything else would
need to change. Examples:

- A fix needs a change to code, tests, scripts, `.gitlab-ci.yml`, `cdk.json` or a document.
- The account requires a tag, a name prefix, a KMS key, a permissions boundary or a bootstrap
  qualifier that this page does not list.
- The company requires an OIDC (`id_tokens`) block in the pipeline.
- Only 1 of GitLab and Confluence is approved. Production needs both.
- The API needs a protection mode other than `none` or `secret-header`.
- A check gives a result that this page does not describe.
- This page leaves you to guess, to ask, or to read code.

Report: the section and step number, the exact command, and its full output. Do not guess. Do not
work around a refusal.

---

## 9. Where the details live

- [DEPLOY.md](DEPLOY.md): every CDK context flag and the deploy commands.
- [docs/deploy-to-a-new-aws-account.md](docs/deploy-to-a-new-aws-account.md): the laptop deploy to a dev account, step by step.
- [docs/manual-cdk-deployment.md](docs/manual-cdk-deployment.md): the production path, the launch checks and the stop conditions.
- [docs/ci-pipeline.md](docs/ci-pipeline.md): each CI job, the 6 gates and the CI variables.
- [deployment/README.md](deployment/README.md): the production configuration contract.
- [docs/17_secrets_and_tokens.md](docs/17_secrets_and_tokens.md): the tokens, the tagged model profile and the secrets.
- [docs/verification-2026-11-18.md](docs/verification-2026-11-18.md): a full live check of a dev deploy, with real output.
- [docs/live-proof-2026-11-18.md](docs/live-proof-2026-11-18.md): the first dev deploy and its 4 lessons.
- [docs/RUNBOOK.md](docs/RUNBOOK.md): each alarm, what it means and the first action.
- [bruno/README.md](bruno/README.md): the Bruno collection and what each request proves.
- [.scratch/architecture-review-2026-11/deployer-questions.md](.scratch/architecture-review-2026-11/deployer-questions.md): the open questions about the company account.
