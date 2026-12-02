# Deploy to a dev account from a laptop

> **Start page for the company account: `DEPLOYER.md` (repo root).** This page is for a laptop deploy to a dev account only. Never use it for the company account.

This page takes a fresh clone to a working dev deploy in a new dev AWS account. A coding agent or a
person can follow it from top to bottom.

Every step has a command or a named action by a person. Every step ends with a **Worked when** line that a
command can check. If a check fails, stop at that step. Do not go on.

The page has 2 parts:

1. **The procedure** (Steps 1 to 15). Follow it in order.
2. **Reference** (after Step 15): deploys with real sources, the docs site, and the quick check
   against a real corpus.

**The stacks already exist in the account?** Skip the procedure. Use
[Redeploy an account that already has the stacks](#redeploy-an-account-that-already-has-the-stacks).
For a short copy-paste runbook with the mock sources, see [Dev deploy and test, copy and paste](dev-deploy-and-test.md).

---

## Redeploy an account that already has the stacks

Use this section when `RagIngestionStack` and `RagRetrievalStack` already exist, for example after you pull new code.
Run every command from the repo root, in 1 terminal.

**Each deploy replaces the whole configuration.** CDK does not remember the `--context` values of the last deploy.
A value that you leave out goes back to its default. For example, a deploy without the source settings deletes the
2 sync machines (ExportSource and IngestSource). Pass the same settings every time.

1. Sign in. The session lasts some hours; sign in again when a command says the credentials expired.

   ```bash
   aws login
   export AWS_PROFILE=default AWS_REGION=eu-west-1 AWS_DEFAULT_REGION=eu-west-1
   aws sts get-caller-identity --query Account --output text
   ```

   **Worked when:** the last command prints the 12-digit account id. If CDK later says
   `Unable to resolve AWS account`, run `eval "$(aws configure export-credentials --profile default --format env)"`.

2. Set the deploy inputs. This reads the alert email from the live subscription, so you do not type it. The
   commands print the email only as `alert email loaded`.

   ```bash
   export EXPECTED_ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
   TOPIC=$(aws sns list-topics --query "Topics[?contains(TopicArn,'RagIngestionStack-OpsAlerts')].TopicArn | [0]" --output text)
   export OPS_ALERT_EMAIL=$(aws sns list-subscriptions-by-topic --topic-arn "$TOPIC" \
     --query "Subscriptions[?Protocol=='email'].Endpoint | [0]" --output text)
   [ "$OPS_ALERT_EMAIL" != None ] && [ -n "$OPS_ALERT_EMAIL" ] && echo "alert email loaded"
   ```

   **Worked when:** the last command prints `alert email loaded`. If it prints nothing, stop: without the email the
   deploy deletes the alert subscription.

3. Write down your settings once, as a zsh array. Use the values that the account had at its last deploy.

   ```bash
   CTX=(
     --context anomalyMonitorArn=$(aws ce get-anomaly-monitors \
       --query "AnomalyMonitors[?MonitorType=='DIMENSIONAL'].MonitorArn | [0]" --output text)
     --context gitlabProjects=<group/project,group/project>      # leave out if no GitLab source
     --context confluenceSpaces=<KEY,KEY>                        # leave out if no Confluence source
     --context confluenceBaseUrl=https://<site>.atlassian.net    # only with confluenceSpaces
   )
   ```

   - `anomalyMonitorArn`: an account holds 1 AWS-services Cost Anomaly monitor. The stack subscribes to the
     existing one. Without it, the pre-deploy checks fail with
     `the account already holds an AWS-services Cost Anomaly monitor`.
   - The source settings create the 2 sync machines. Without a source, the stack has no sync machines, by design
     (`infra/ingestion-stack.ts`). The token secrets exist either way.

   **Worked when:** `print -l -- $CTX` shows `anomalyMonitorArn=arn:aws:ce::...`, not `None`.

4. Run the pre-deploy checks:

   ```bash
   ./scripts/deploy-dev.sh --checks $CTX
   ```

   **Worked when:** the last line is `pre-deploy checks: all checks passed`. A FAIL line has a `fix:` line under it.

5. Preview. This runs `cdk diff` and changes nothing:

   ```bash
   ./scripts/deploy-dev.sh $CTX
   ```

   **Worked when:** you read the diff and it has no surprise. Stop if it destroys or replaces a resource you did not
   expect. A missing source setting shows as the sync machines being destroyed.

6. Deploy. CDK asks before IAM or security changes; read the change and answer `y`. It takes 5 to 30 minutes.

   ```bash
   ./scripts/deploy-dev.sh --deploy $CTX
   ```

7. Check the result:

   ```bash
   aws cloudformation describe-stacks --query "Stacks[?starts_with(StackName,'Rag')].[StackName,StackStatus]" --output text
   aws stepfunctions list-state-machines --query "stateMachines[].name" --output text
   ```

   **Worked when:** both stacks show `UPDATE_COMPLETE`. With a source set, the second command lists the
   ExportSource and IngestSource machines. Then run the quick check (Step 13).

### If step 6 fails with "Cannot update export ... in use by RagRetrievalStack"

The full message is `Cannot update export RagIngestionStack:ExportsOutputRef<name> as it is in use by RagRetrievalStack`.
The change replaces a `RagIngestionStack` resource that `RagRetrievalStack` reads. The first case is `ExactIndexTable`:
its key change (D-262) replaces the table. CloudFormation refuses the change and rolls `RagIngestionStack` back.
Nothing changed. Deploying the stacks in another order does not help: `RagRetrievalStack` depends on
`RagIngestionStack`, so the ingestion stack always deploys first.

Dev only. In the company account, stop and report (`DEPLOYER.md`, section 6).

1. Check the Spend stop. Step 2 deletes `CostTable`, and a new table starts without the latch:

   ```bash
   COST_TABLE=$(aws cloudformation describe-stack-resources --stack-name RagRetrievalStack \
     --query "StackResources[?contains(LogicalResourceId,'CostTable')].PhysicalResourceId" --output text)
   aws dynamodb get-item --table-name "$COST_TABLE" --key '{"pk":{"S":"spend-stop"}}'
   ```

   **Worked when:** the command prints nothing (no Spend stop). If it prints an item, set the Spend stop again after
   step 3 ([RUNBOOK.md](RUNBOOK.md), "Cost cap").

2. Delete `RagRetrievalStack`. This removes the import. It also deletes the query API, the conversation, feedback and
   cost tables, and the `/rag/audit-retrieval` log group. `RagIngestionStack` keeps the corpus and the Knowledge Base.

   ```bash
   aws cloudformation wait stack-rollback-complete --stack-name RagIngestionStack
   aws cloudformation delete-stack --stack-name RagRetrievalStack
   aws cloudformation wait stack-delete-complete --stack-name RagRetrievalStack
   ```

3. Run steps 4 to 7 again with the same `$CTX`.

   **Worked when:** both stacks show `UPDATE_COMPLETE` or `CREATE_COMPLETE`. The API URL is new: read it again (Step 13),
   and update the Bruno `baseUrl` and any Backstage `rag.apiBaseUrl`.

4. Fill the new exact table. A sync writes exact rows only for changed documents, so the new table stays empty
   for unchanged ones (ADR-0023). Delete the sync state of each source, then start ExportSource once per source.
   The next run then reads every document again:

   ```bash
   CORPUS_BUCKET=$(aws cloudformation describe-stack-resources --stack-name RagIngestionStack \
     --query "StackResources[?ResourceType=='AWS::S3::Bucket' && contains(LogicalResourceId,'CorpusBucket')].PhysicalResourceId" --output text)
   aws s3 rm "s3://$CORPUS_BUCKET/ingestion-state/gitlab/" --recursive --dryrun   # read the list first
   aws s3 rm "s3://$CORPUS_BUCKET/ingestion-state/gitlab/" --recursive
   EXPORT_SM=$(aws stepfunctions list-state-machines \
     --query "stateMachines[?contains(name,'ExportSourceMachine')].stateMachineArn" --output text)
   aws stepfunctions start-execution --state-machine-arn "$EXPORT_SM" --input '{"source":"gitlab"}'
   ```

   Repeat with `confluence` for a Confluence source. **Worked when:** the ExportSource and IngestSource runs end
   `SUCCEEDED`, and an identifier question gets a `related` link `[VERIFY: not yet run in dev]`.

---

## Roles

| Role | Does | Does not |
|---|---|---|
| **Developer** (the developer machine, with dev AWS access) | Implements the tickets, runs measurements, pushes the code. | Deploy to the new account. |
| **Deployer** (this guide, dev account only) | Configures and deploys to a dev account from a fresh clone. The company account starts at `DEPLOYER.md`. | Edit code, tests, infrastructure, scripts or docs. |

The deployer **stops and reports** when a step fails and the fix needs a code change. Report the step
number, the command and its full output. The developer makes the fix.

The deployer also stops and reports when the guide leaves it to guess, to ask, or to read code. Each
such point becomes a fix in this guide.

### Deployer-editable settings

The deployer edits **no file in the repository**. It sets these values as environment variables or as
`--context key=value` arguments to `./scripts/deploy-dev.sh`. Nothing else is edited.

| Setting | Where it goes | Value | Where to get it |
|---|---|---|---|
| `expectedAccountId` | `EXPECTED_ACCOUNT_ID`, or `--context expectedAccountId=...` | The 12-digit id of the new account. | The person with AWS admin rights. |
| `opsAlertEmail` | `OPS_ALERT_EMAIL`, or `--context opsAlertEmail=...` | The address that receives alarms. | The person with AWS admin rights. |
| Model profile id | `MODEL_PROFILE_ID` | Leave unset. The script default is the `eu.` profile of Claude Haiku 4.5. | Do not change it unless the builder says so. |
| Model ARN | `MODEL_ARN` | Leave unset. The script reads the `eu.` profile ARN from Bedrock; CDK makes the tagged copy. | Nothing to do (Step 7). |
| `dailyCap` | `--context dailyCap=N` | Daily limit of questions; every question counts. Default 40. | Leave unset unless the person with AWS admin rights gives a number. |
| AWS profile | `AWS_PROFILE` | The profile for the new account. | The person with AWS admin rights. |
| `anomalyMonitorArn` (optional) | `--context anomalyMonitorArn=...` | The ARN of the account's existing AWS-services Cost Anomaly monitor. | Only when the Step 9 pre-deploy checks FAIL on the anomaly check; its `fix:` line prints the value. Effect: the stack subscribes OpsAlerts to that monitor and creates none. |

Optional settings for after this guide, each set only when the person with AWS admin rights asks:

- `apiProtection=secret-header`: the API refuses requests without the shared secret header.
  Steps under "After this guide".
- `evalSchedule=<EventBridge schedule expression>`, for example `rate(1 day)`: a scheduled
  evaluation run through `/query`. Each run asks every evaluation case, so it can spend the
  whole Daily question cap. Unset means no schedule. In `secret-header` mode its requests get 403.
- `rerankerModelArn=<foundation-model ARN in eu-central-1>`: it adds
  a Rerank step, which sends the question and the retrieved passages to eu-central-1, the only EU
  Region with Rerank. The deploy-time model Region check does not resolve this ARN yet. A production config refuses any other Region.
- `guardrailTier=standard`: both guardrails use the EU guardrail profile `eu.guardrail.v1:0`, so
  a guardrail check can run in another EU Region. The grounding filter stays Classic,
  because CloudFormation has no tier setting for it. Unset means `classic`.
- `embeddingModelArn=<foundation-model ARN in eu-west-1>`: the model that turns text into vectors
  Unset means Titan Text Embeddings V2. **Cannot change in place:** a change later replaces the
  Knowledge Base and every document must be ingested again. The model must output 1024 dimensions.

Do not set `gitlabProjects`, `confluenceSpaces`, `env=prod`, or any other context value. Sources need
Content owner approval, `apiProtection` stays at its default `none` for this guide (the quick check sends no
secret header), and production deploys run only in GitLab CI.

**DEPLOYER-FILL: account conventions.** Required tags, name prefixes, KMS keys, log retention and
permissions boundary for this account. The CDK bootstrap qualifier. For the company account,
`DEPLOYER.md` section 2 answers these. For a dev account, assume none apply, and report any that you meet.

**DEPLOYER-FILL: alert destination.** Whether alarms go to one email address, a list, or an existing
SNS topic or chat channel. For the company account, `DEPLOYER.md` section 2 answers this. For a dev
account, use one email address from the person with AWS admin rights.

**DEPLOYER-FILL: CI.** How other repos deploy to this account. This guide does not use CI. For the
company account, `DEPLOYER.md` section 2 and section 4 cover CI.

---

## Rules that protect the account

- The dev deploy script is the only deploy path. Do not run `cdk deploy` or
  `pnpm run deploy:production` yourself.
- Production deploys run only in GitLab CI. Do not set `GITLAB_CI`.
- Deploy only `RagIngestionStack` and `RagRetrievalStack`. The script names them. Never use `--all`.
- Use a dev or sandbox account. Do not index company data in it.
- Everything lands in eu-west-1. The code refuses any other region.

---

## What a no-source deploy gives you

This guide deploys with no document source. The deploy uploads a small sample corpus (`sample-corpus/`)
to the corpus bucket. With no source, nothing indexes it, so Step 13 starts 1 Knowledge Base ingestion job
by hand. After that job, `/query` answers questions about the sample pages.

With no source, every answer reports the index age as unknown (`updatedAt: null`, `stale: true`), because
no sync has run (D-206). Real answers need an approved source and 1 completed sync: see
"Deploy with real sources" below.

---

## Part 1: Prepare the machine

### Step 1: Clone the default branch

```bash
git clone <REPO-URL>
cd rag-system
```

`<REPO-URL>` comes from the person with AWS admin rights.

**Worked when:** `ls scripts/deploy-dev.sh scripts/toolchain-check.sh` lists both files.

### Step 2: Check the toolchain

```bash
./scripts/toolchain-check.sh
```

Each FAIL line prints its fix. If the only FAIL is `cdk`, run `pnpm install --frozen-lockfile` and run
the toolchain check again.

**Worked when:** the toolchain check exits 0 and prints no `FAIL` line.

### Step 3: Run the checks

Run these one at a time. They do not touch AWS.

```bash
pnpm install --frozen-lockfile
pnpm run check
cd ingestion && python3 -m unittest discover -s tests -t . && cd ..
cd eval && python3 -m unittest discover -s tests -t . && cd ..
zensical build --strict
```

**Worked when:** all 5 commands exit 0. Record the test counts that `pnpm run check` and the two Python
suites print.

---

## Part 2: Prepare the account

### Step 4: Sign in to the new account

```bash
export AWS_PROFILE=<PROFILE>
export AWS_REGION=eu-west-1
export AWS_DEFAULT_REGION=eu-west-1
aws sts get-caller-identity --query Account --output text
```

If the CDK later says `Unable to resolve AWS account`, run
`eval "$(aws configure export-credentials --profile <PROFILE> --format env)"`.

The deploying principal needs broad create rights (CloudFormation, IAM, S3, Bedrock, DynamoDB,
Lambda, API Gateway, Step Functions, Secrets Manager, SNS, Budgets). For a dev account an
AWS admin role is simplest. A least-privilege deploy policy is an open item.

**Worked when:** the command prints the 12-digit account id that the person with AWS admin rights gave you.

### Step 5: Set the deploy inputs

```bash
export EXPECTED_ACCOUNT_ID=<12-digit account id from the person with AWS admin rights>
export OPS_ALERT_EMAIL=<alert address from the person with AWS admin rights>
```

Use the same values in every later command. The script reads these variables when you pass no
`--context` argument. It passes `OPS_ALERT_EMAIL` on to CDK as `--context opsAlertEmail=...`, because CDK
ignores the variable. If you also pass `--context opsAlertEmail=...` with a different value, the script stops
before CDK and names both settings. It never prints the address.

**Worked when:** `echo "$EXPECTED_ACCOUNT_ID $OPS_ALERT_EMAIL"` prints both values.

### Step 6: HUMAN ONLY: Bedrock model access and the Anthropic use case

The person with AWS admin rights does this in the AWS console. An agent cannot.

1. Sign in to the new account. Select region **Europe (Ireland) eu-west-1**.
2. Open **Amazon Bedrock**, then **Model catalog**.
3. Request access to **Claude Haiku 4.5** and **Amazon Titan Text Embeddings V2**.
4. Submit the Anthropic use case form once for the account (Model catalog, Anthropic).
5. Wait until both models show access granted. This takes a few minutes.

Without both models, the Knowledge Base cannot be created and every answer fails.

**Worked when:** this command prints `AUTHORIZED AVAILABLE AVAILABLE` for each of the 2 model ids:

```bash
aws bedrock get-foundation-model-availability --region eu-west-1 --model-id anthropic.claude-haiku-4-5-20251001-v1:0 \
  --query '[authorizationStatus,entitlementAvailability,agreementAvailability.status]' --output text
aws bedrock get-foundation-model-availability --region eu-west-1 --model-id amazon.titan-embed-text-v2:0 \
  --query '[authorizationStatus,entitlementAvailability,agreementAvailability.status]' --output text
```

The pre-deploy checks in Step 9 check the use case too.

### Step 7: The tagged model profile (CDK makes it)

Model calls through the plain `eu.` profile carry no `project` tag, so the budget cannot see their
spend. `RagRetrievalStack` fixes this itself: it copies the `eu.` profile into an application
inference profile (a copy of a model profile that carries your own tags) with the tag
`project=rag-system`. Nothing to do here. Do not create a profile by hand.

After the first deploy (Step 11), check the copy. Its name is `RagRetrievalStack-generation-<hash>`:

```bash
aws bedrock list-inference-profiles --region eu-west-1 --type-equals APPLICATION
aws bedrock list-tags-for-resource --region eu-west-1 --resource-arn <the RagRetrievalStack-generation-... ARN> --query "tags[?key=='project'].value" --output text
```

**Worked when:** the second command prints `rag-system`.

### Step 8: Bootstrap the CDK

```bash
pnpm exec cdk bootstrap aws://$EXPECTED_ACCOUNT_ID/eu-west-1
```

Bootstrap creates IAM roles, so it needs AWS admin rights. Apply the bootstrap qualifier from the
account conventions above, if any. Bootstrap is once per account and Region.

**Worked when:** this command prints `CREATE_COMPLETE` or `UPDATE_COMPLETE`:

```bash
aws cloudformation describe-stacks --stack-name CDKToolkit --region eu-west-1 --query "Stacks[0].StackStatus" --output text
```

---

## Part 3: Deploy

### Step 9: Run the pre-deploy checks

```bash
./scripts/deploy-dev.sh --checks
```

It reads the inputs from Step 5. It prints one `PASS`, `FAIL` or `WARN` line per check, with
a `fix:` line under each FAIL. All checks are reads except 1 model probe per model:

- The lifecycle check reads `aws bedrock get-foundation-model` for each base model. A `LEGACY` model
  is a FAIL: Bedrock can refuse it even when its availability says `AVAILABLE`. The fix is to choose
  an ACTIVE model and deploy with `MODEL_PROFILE_ID=eu.<model>`.
- The probe sends 1 `aws bedrock-runtime converse` call with `maxTokens` 1 to the inference profile.
  It costs about 1 output token. A refused call is a FAIL that shows the Bedrock message.
- If the account forbids model calls, set `CHECKS_SKIP_MODEL_PROBE=1`. The probe line is then a `WARN`.
- The anomaly check reads `aws ce get-anomaly-monitors`. An account holds only 1 AWS-services Cost
  Anomaly monitor. If one exists and neither `anomalyMonitorArn` nor `organizationManagementAccount=true`
  is set, the check is a FAIL. The fix line prints the flag to use. If the role cannot call Cost
  Explorer, the line is a `WARN`.
- The alert check finds the `OpsAlerts` topic. Before the first deploy it is a `PASS` ("first
  deploy"). After it, the line is a `WARN` until the person with AWS admin rights confirms the email (Step 12).
- The query API check (check 4d) reads the live API with `aws apigateway get-rest-api`. Before the
  first deploy it is a `PASS` ("no query API yet"). It is a `FAIL` on an `EDGE` API without
  `--context queryApiMigration=regional-first`, and on that flag when the API already has the new TLS policy.
  See "Redeploy of an existing dev API" below.

**Worked when:** the last line is `pre-deploy checks: all checks passed` and the exit code is 0. Each model
shows a `lifecycle ACTIVE` line and a `probe of ... answered` line. One `WARN` for the cost-allocation
tag is expected before the first deploy. After the first deploy the same line is a `FAIL` until
Step 14 is done. The anomaly line is a `PASS` (or a `WARN` when Cost Explorer is denied),
and a `FAIL` only when the account already holds a monitor and none is configured.

### Step 10: Preview

```bash
./scripts/deploy-dev.sh
```

With no flag, the script runs `cdk diff` and creates nothing.

If Step 9 told you to pass an existing monitor, add it to every `deploy-dev.sh` command, for example
`./scripts/deploy-dev.sh --deploy --context anomalyMonitorArn=arn:aws:ce::<account id>:anomalymonitor/<uuid>`.

**Worked when:** it prints the model Region check, then a list of resources to create. Stop if the
list shows a stack other than `RagIngestionStack` or `RagRetrievalStack`, or any resource it replaces
or destroys. In a new account there is nothing to replace.

### Step 11: Deploy. HUMAN ONLY: approve the security prompt

```bash
./scripts/deploy-dev.sh --deploy
```

The script runs the pre-deploy checks again and stops on a FAIL. Then it runs `cdk deploy` with
`--require-approval any-change`. CDK pauses and asks before it creates IAM or security changes. The
Deployer reads the change and answers `y`. An agent must not answer for the Deployer.

With no terminal attached (an agent session), CDK cannot ask and the deploy stops at the prompt. The
Deployer who has read the Step 10 diff then adds `--yes`: `./scripts/deploy-dev.sh --deploy --yes`.

The deploy takes 15 to 30 minutes. If it fails, read the first error and check both stack states.
Resolve any rollback or retained-resource issue before you retry. Stop and report if the recovery is unclear.

**Worked when:** both commands print `CREATE_COMPLETE`:

```bash
aws cloudformation describe-stacks --stack-name RagIngestionStack --region eu-west-1 --query "Stacks[0].StackStatus" --output text
aws cloudformation describe-stacks --stack-name RagRetrievalStack --region eu-west-1 --query "Stacks[0].StackStatus" --output text
```

### Step 12: HUMAN ONLY: confirm the alert email

AWS sends a subscription confirmation to `OPS_ALERT_EMAIL`. The person with AWS admin rights opens the email and clicks the
link. Until then the alarms have nowhere to go.

**Worked when:** this command prints a subscription ARN and not `PendingConfirmation`:

```bash
aws sns list-subscriptions --region eu-west-1 --query "Subscriptions[?Endpoint=='$OPS_ALERT_EMAIL'].SubscriptionArn" --output text
```

---

## Part 4: Prove it

### Step 13: Index the sample corpus, then run the quick check

First, start 1 ingestion job for the sample corpus and wait until it completes (1 to 3 minutes):

```bash
aws cloudformation list-stack-resources --region eu-west-1 --stack-name RagIngestionStack \
  --query "StackResourceSummaries[?ResourceType=='AWS::Bedrock::KnowledgeBase'].[LogicalResourceId,PhysicalResourceId]" --output table
```

Set `KB` to the Knowledge Base ID from this stack. List its data sources, then set `DS` to the GitLab
data source ID. Stop if either list has no match or the correct target is unclear.

```bash
KB="<knowledge-base-id>"
aws bedrock-agent list-data-sources --region eu-west-1 --knowledge-base-id "$KB" \
  --query 'dataSourceSummaries[].[name,dataSourceId]' --output table
DS="<gitlab-data-source-id>"
JOB=$(aws bedrock-agent start-ingestion-job --region eu-west-1 --knowledge-base-id "$KB" \
  --data-source-id "$DS" --query ingestionJob.ingestionJobId --output text)
aws bedrock-agent get-ingestion-job --region eu-west-1 --knowledge-base-id "$KB" --data-source-id "$DS" \
  --ingestion-job-id "$JOB" --query 'ingestionJob.[status,statistics]'
```

Run the last command again until the status is `COMPLETE`.

**Worked when:** the status is `COMPLETE`, `numberOfNewDocumentsIndexed` is 11 and
`numberOfDocumentsFailed` is 0.

Then run the quick check.

Each run asks 2 questions that count against the Daily question cap, which defaults to 40. Run it once.

```bash
RAG_BASE_URL="$(aws cloudformation describe-stacks --region eu-west-1 --stack-name RagRetrievalStack \
  --query "Stacks[0].Outputs[?starts_with(OutputKey,'QueryApiEndpoint')].OutputValue | [0]" --output text)" pnpm run quick-check
```

**Worked when:** the output ends with the lines below. The numbers after `citations=` and `latencyMs=`
can differ. A test in this repository (`tests/deploy-guide.test.ts`) checks these lines against the quick check
script.

<!-- EXPECTED-QUICK-CHECK-RESULT -->
```text
PASS  grounded /query returns 200 - status=200
PASS  grounded answer is NOT refused - refused=false
PASS  grounded answer has >=1 citation - citations=1
PASS  response v2 envelope present (latencyMs/traceId) - latencyMs=4547 traceId=<id>
PASS  out-of-corpus /query is honestly refused - refused=true status=200
PASS  empty text -> 400 - status=400
PASS  POST /feedback accepts a verdict (200) - status=200
Guarded attempts consumed by this run: 2 (org-wide daily cap defaults to 40)
QUICK CHECK OK
```

With a source configured (for example `--context gitlabProjects=<group>/<project>`, after Content owner
approval), the deploy does not upload the sample corpus, and it deletes a sample corpus it uploaded
before. The grounded checks then pass only after the first completed sync of that source `[VERIFY]`.

Any other result means a real fault. Common ones:

- A transport error or a `status=404`: the URL is wrong or the stack is not ready.
- A `status=429`: the Daily question cap is spent. Wait for the next UTC day.
- A `status=403`: something in front of the API refuses the request. Report it. API Gateway itself
  has no IP allowlist (ADR-0019), so a 403 with no body comes from a proxy in front of it.
- `grounded answer is NOT refused` fails with "the endpoint ANSWERED and chose to refuse": the ingestion
  job above did not complete, or indexed 0 documents.
- A `status=502`: the query Lambda did not start. Read its log (below) and report the first error line.
- Different `FAIL` lines: report the full output.

To read the query Lambda log after a 502:

```bash
QUERY_FN=$(aws lambda list-functions --region eu-west-1 \
  --query "Functions[?contains(FunctionName,'QueryFn')].FunctionName | [0]" --output text)
LOG_GROUP=$(aws lambda get-function-configuration --region eu-west-1 --function-name "$QUERY_FN" \
  --query LoggingConfig.LogGroup --output text)
aws logs tail "$LOG_GROUP" --region eu-west-1 --since 30m | grep -i error
```

### Step 14: HUMAN ONLY: activate the cost-allocation tag

The budget filters on the `project` tag. Until the tag is active, the budget matches no spend and
protects nothing. Only the AWS Organizations management account, or a standalone account,
can activate it. "Why this matters" in the Reference part explains the risk.

1. Open **Billing and Cost Management**, then **Cost allocation tags**, then **User-defined**.
2. Select `project`, then **Activate**.

The CLI does the same:
`aws ce update-cost-allocation-tags-status --region us-east-1 --cost-allocation-tags-status TagKey=project,Status=Active`.

If it answers "Tag keys not found: project", the tag key has not reached Billing yet. That takes up
to 24 hours after the first tagged resource exists. Try again the next day. After activation, allow
up to 24 hours more before tagged spend appears.

**Worked when:** this command prints `Active` (run it after the delay):

```bash
aws ce list-cost-allocation-tags --tag-keys project --region us-east-1 --query "CostAllocationTags[0].Status" --output text
```

### Step 15: Record the result

Report to the developer, for each of Steps 1 to 14: the date, the command and its output. List every
point where you had to guess, ask a question or read code. Write "none" if there was no such point.

**Worked when:** the report has an entry for every step and the guess list.

---

## When something goes wrong

| What you see | Meaning | Action |
|---|---|---|
| Pre-deploy checks `FAIL` | An account input is missing. | Run the `fix:` line, or report if it needs the person with AWS admin rights. |
| `Unable to resolve AWS account` | No usable credentials. | Step 4. |
| `Environment ... has not been bootstrapped` | Step 8 ran against another account. | Run Step 8 again. |
| The diff shows a replace or destroy | You are not in an empty account. | Stop. Check Step 4. |
| Deploy fails on a Bedrock resource | Model access is missing. | Step 6, then run Step 11 again. |
| A fix needs a code change | Outside the deployer role. | Stop and report. |

If the account, the region, the stack list or the diff is not what you expect, stop before you run
`--deploy`.

---

## What it costs

The guards (budgets, Daily question cap, Spend stop) are described in [RUNBOOK.md](RUNBOOK.md), "Cost cap".
The monthly budget works only after Step 14. Until the tag is active, nothing sets the Spend stop.

## Tear down

See [RUNBOOK.md](RUNBOOK.md), "Teardown (dev)". The first destroy can end with `DELETE_FAILED`: delete the
S3 Vectors index first, then run it again. Never destroy a stack that holds real data.

---

## After this guide

- **Backstage.** Install the 2 Backstage plugins with
  the README at `frontend/packages/backstage-plugin-rag/README.md` (outside `docs/`, so not a link). Set `rag.apiBaseUrl` to the
  `QueryApiEndpoint` output. To check the plugins first, run `pnpm install --frozen-lockfile` in
  `frontend/`, then `pnpm run test && pnpm run pack:check`.
- **Redeploy of an existing dev API that is still `EDGE`.** This applies only to a dev
  API created before the API became `REGIONAL`. A first deploy has no `EDGE` API, so the company account
  (`DEPLOYER.md`) does not need this note. API Gateway refuses the endpoint type and the TLS policy in
  1 update, so the change takes 2 deploys. The pre-deploy checks read the live API and fails on an `EDGE` API
  with this fix:
  1. Deploy with `--context queryApiMigration=regional-first`. This turns the REST API from `EDGE` into
     `REGIONAL` and keeps the old policy `TLS_1_0`.
  2. Deploy again without that context. This sets TLS 1.2 or 1.3 (`SecurityPolicy_TLS13_1_2_2021_06`,
     access mode `BASIC`).
  The policy change takes about 15 minutes. The API answers while `apiStatus` is `UPDATING`. The API id
  stays, so the URL is expected to stay the same `[VERIFY]`. After that deploy, read the API URL again from the
  stack output `QueryApiEndpoint...` (the command in Step 13). If it differs from the URL that Backstage
  holds, the Backstage owner updates `rag.apiBaseUrl` of the Backstage backend plugin config and
  restarts the backend. Clients that offer only TLS 1.0 or 1.1 fail after the deploy.
- **Optional: the secret header (ADR-0020).** Do this only when the person with AWS admin rights asks for it. The
  steps, the 403 effect on the quick check and the rotation are in [RUNBOOK.md](RUNBOOK.md), "API protection secret".
- **Sources and tokens.** The Owner decides which sources to connect, after the Content owner approves.
  Tokens go into Secrets Manager only, through a file, never as a command argument:
  see [13_connecting_data_sources.md](13_connecting_data_sources.md), "Put a token into its secret".
  "Deploy with real sources" below has the deploy command.
- **Production.** Follow `DEPLOYER.md`.
- **Access.** A green deploy is not a decision to open access. The checks before access opens are in
  [manual-cdk-deployment.md](manual-cdk-deployment.md), "Checks before access opens".

---

# Reference

The sections below are for the developer and for a reader who wants the reasons. The deployer needs
none of them to finish Steps 1 to 15.

## Test MCP gateway (optional)
A test MCP gateway lets an AI agent (Claude Code, Cursor, Kiro) ask the docs through the tool `ask_the_docs` (D-207).
1. Add it: `./scripts/deploy-dev.sh --deploy --context mcpGateway=true`.
2. Read the MCP URL from the stack output `GatewayUrl` of `RagRetrievalStack`.
3. Add the URL to Cursor (`.cursor/mcp.json`) or Kiro (`.kiro/settings/mcp.json`) as a remote MCP server.
4. Remove it: deploy again without the flag.

To connect a tool, see [Ask the docs from an AI coding tool](connect-ai-coding-tool.md).
Anyone with the URL can ask (no sign-in), the same as the API URL today (ADR-0019). A production build refuses the flag.

## Why `deploy-dev.sh` is the only laptop path

`RagRetrievalStack` needs `modelArn` on every deploy, or the query Lambda fails at cold start
(`missing required env var: MODEL_ARN`). `./scripts/deploy-dev.sh` always passes it. It passes extra
`--context key=value` arguments on to CDK. Every query Lambda setting, with the context key that sets
it, is in `contracts/query-settings.ts`. The stacks and what each holds are in
[services.md](system/services.md).

The cost tag (Step 14) matters because until it is active the budget filter matches no spend and the
Budget watcher never runs ([ADR-0018](adr/0018-scope-the-daily-budget-to-this-projects-cost-allocation-tag.md)).

## Deploy with real sources (developer, after Content owner approval)

1. Deploy with the sources set, so the token secrets exist. The 2 Step Functions sync machines (ExportSource, IngestSource) exist once any
   source is configured, and the seed corpus turns off. Their schedules stay off until
   `--context syncSchedulesEnabled=true`; set it only after a manual sync with real tokens completes.

   ```bash
   ./scripts/deploy-dev.sh --deploy \
     --context gitlabProjects=group/repo-a,group/repo-b \
     --context confluenceSpaces=ENG,OPS
   ```

2. Put each token into its secret through a file, never as a command argument. The safe commands are
   in [13_connecting_data_sources.md](13_connecting_data_sources.md), "Put a token into its secret".
3. Start 1 sync and check it, as [13_connecting_data_sources.md](13_connecting_data_sources.md) describes.

The manual equivalent of the script, for the developer only, is a diff and a deploy with the same
context values:

```bash
pnpm exec cdk diff RagIngestionStack RagRetrievalStack --context env=dev --context modelArn=<eu. inference profile ARN>
pnpm exec cdk deploy RagIngestionStack RagRetrievalStack --require-approval any-change --context env=dev --context modelArn=<eu. inference profile ARN>
```

## Publish the docs site (S3 and CloudFront)

The optional stack `RagDocsStack` is added only by an explicit flag (`docsStack=true`), never
because a build folder exists, so a plain `cdk synth` is unaffected. Build the site first:

```bash
zensical build
pnpm exec cdk deploy RagDocsStack --context docsStack=true --require-approval never
```

It serves a private S3 bucket through CloudFront Origin Access Control. There is no hosted chat UI:
the chat runs only inside Backstage.

## The quick check against a real corpus

The quick check asks a grounded question about the sample corpus (the incident-response runbook). A
real deployment has no sample corpus, so override both questions:

```bash
RAG_BASE_URL="<QueryApiEndpoint>" \
  RAG_QUICK_CHECK_GROUNDED_Q="<a question your indexed corpus answers>" \
  RAG_QUICK_CHECK_OUT_OF_CORPUS_Q="<a question it certainly does not>" pnpm run quick-check
```

Left unset against a real corpus, 3 checks fail (200, not refused, citations) for a document that was
never indexed. The script then says "the deploy works: the corpus most likely cannot answer this
question".
