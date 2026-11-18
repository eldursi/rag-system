# Deploying to a new AWS account

This guide takes a fresh clone to a working dev deploy in a new AWS account. A coding agent (the
deployer) can follow it from top to bottom. A person can follow it too.

Every step has a command or a named human action. Every step ends with a **Worked when** line that a
command can check. If a check fails, stop at that step. Do not go on.

[manual-cdk-deployment.md](manual-cdk-deployment.md) covers production. [DEPLOY.md](DEPLOY.md) is the
flag reference for the deploy script.

---

## Roles

| Role | Does | Does not |
|---|---|---|
| **Builder** (the builder machine, with dev AWS access) | Implements the tickets, runs measurements, pushes the code. | Deploy to the new account. |
| **Deployer** (this guide) | Configures and deploys from a fresh clone. Starts here. | Edit code, tests, infrastructure, scripts or docs. |

The deployer **stops and reports** when a step fails and the fix needs a code change. Report the step
number, the command and its full output. The builder makes the fix.

The deployer also stops and reports when the guide leaves it to guess, to ask, or to read code. Each
such point becomes a fix in this guide.

### Deployer-editable settings

The deployer edits **no file in the repository**. It sets these values as environment variables or as
`--context key=value` arguments to `./scripts/deploy-dev.sh`. Nothing else is edited.

| Setting | Where it goes | Value | Where to get it |
|---|---|---|---|
| `expectedAccountId` | `EXPECTED_ACCOUNT_ID`, or `--context expectedAccountId=...` | The 12-digit id of the new account. | The human. |
| `opsAlertEmail` | `OPS_ALERT_EMAIL`, or `--context opsAlertEmail=...` | The address that receives alarms. | The human. |
| Model profile id | `MODEL_PROFILE_ID` | Leave unset. The script default is the `eu.` profile of Claude Haiku 4.5. | Do not change it unless the builder says so. |
| Model ARN | `MODEL_ARN` | The ARN of the tagged application inference profile (Step 7). | Step 7. |
| `dailyCap` | `--context dailyCap=N` | Daily limit of questions; every question counts (D-53). Default 10. | Leave unset unless the human gives a number. |
| AWS profile | `AWS_PROFILE` | The profile for the new account. | The human. |
| `anomalyMonitorArn` (optional) | `--context anomalyMonitorArn=...` | The ARN of the account's existing AWS-services Cost Anomaly monitor. | Only when the Step 9 preflight FAILs on the anomaly check; its `fix:` line prints the value. Effect: the stack subscribes OpsAlerts to that monitor and creates none. |

Optional settings for after this guide, each set only when the human asks:

- `apiProtection=secret-header`: the API refuses requests without the shared secret header.
  Steps under "After this guide".
- `evalSchedule=<EventBridge schedule expression>`, for example `rate(1 day)`: a scheduled
  evaluation run through `/query` (D-83). Each run asks every golden case, so it can spend the
  whole daily cap. Unset means no schedule. In `secret-header` mode its requests get 403.
- `generationPath=converse`: an experiment, off by default (D-100). The answer comes from
  `Retrieve` then `Converse` instead of `RetrieveAndGenerate`. This path does not use the
  input-output guardrail. Unset means `retrieve-and-generate`.
- `rerankerModelArn=<foundation-model ARN in eu-central-1>`: used only with
  `generationPath=converse`. It adds a Rerank step, which sends the question and the retrieved
  passages to eu-central-1, the only EU Region with Rerank (D-100). The deploy residency check does
  not resolve this ARN yet (D-104).
- `guardrailTier=standard`: both guardrails use the EU guardrail profile `eu.guardrail.v1:0`, so
  a guardrail check can run in another EU Region (D-99). The grounding filter stays Classic,
  because CloudFormation has no tier setting for it. Unset means `classic`.
- `embeddingModelArn=<foundation-model ARN in eu-west-1>`: the model that turns text into vectors
  (D-104). Unset means Titan Text Embeddings V2. **One-way door:** a change later replaces the
  Knowledge Base and every document must be ingested again. The model must output 1024 dimensions.
- `legacyStack=true`: also builds the legacy `RagStack` (D-105). Never set it in a new account.
  Without it, `cdk synth` and `cdk deploy --all` build only the 2 target stacks.

Do not set `gitlabProjects`, `confluenceSpaces`, `env=prod`, or any other context value. Sources need
owner approval, `apiProtection` stays at its default `none` for this guide (the smoke test sends no
secret header), and production deploys run only in GitLab CI.

**DEPLOYER-FILL: account conventions.** Required tags, name prefixes, KMS keys, log retention and
permissions boundary for this account. The CDK bootstrap qualifier. Answers pending from the
deployer-side questions. Until they are filled in, assume none apply, and report any that you meet.

**DEPLOYER-FILL: alert destination.** Whether alarms go to one email address, a list, or an existing
SNS topic or chat channel. Until filled in, use one email address from the human.

**DEPLOYER-FILL: CI.** How other repos deploy to this account. This guide does not use CI. Fill this
in only to record it for the production plan.

---

## Rules that protect the account

- The dev deploy script is the only deploy path. Do not run `cdk deploy`, `pnpm run deploy` or
  `pnpm run deploy:production` yourself.
- Production deploys run only in GitLab CI. Do not set `GITLAB_CI`.
- Deploy only `RagIngestionStack` and `RagRetrievalStack`. The script names them. Never use `--all`.
- Use a dev or sandbox account. Do not index company data in it.
- Everything lands in eu-west-1. The code refuses any other region.

---

## What a no-source deploy gives you

This guide deploys with no document source. The deploy works. `/query` does **not** answer questions.
The query Lambda needs at least one source for its freshness check (`compose.ts`, D-35), so with none
it fails at cold start and API Gateway returns **502** on every `POST`.

So the correct end of this guide is the exact smoke result in Step 13, which reports 6 failed checks.
The 502s prove that the stacks exist and that API Gateway reaches the query Lambda. It is not a defect. Answers need an
approved source and one completed sync: see `docs/13_connecting_data_sources.md`.

---

## Part 1: Prepare the machine

### Step 1: Clone the default branch

```bash
git clone <REPO-URL>
cd rag-system
```

`<REPO-URL>` comes from the human.

**Worked when:** `ls .scratch/architecture-review-2026-11/issues | wc -l` prints the ticket count the
human gives you, and `ls scripts/deploy-dev.sh scripts/doctor.sh` lists both files.

### Step 2: Check the toolchain

```bash
./scripts/doctor.sh
```

Each FAIL line prints its fix. If the only FAIL is `cdk`, run `pnpm install --frozen-lockfile` and run
the doctor again.

**Worked when:** the doctor exits 0 and prints no `FAIL` line.

### Step 3: Run the checks

Run these one at a time. They do not touch AWS.

```bash
pnpm install --frozen-lockfile
pnpm run check
cd ingestion && python3 -m unittest discover -s tests -t . && cd ..
cd eval && python3 -m unittest discover -s tests -t . && cd ..
mkdocs build --strict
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

**Worked when:** the command prints the 12-digit account id that the human gave you.

### Step 5: Set the deploy inputs

```bash
export EXPECTED_ACCOUNT_ID=<12-digit account id from the human>
export OPS_ALERT_EMAIL=<alert address from the human>
```

Use the same values in every later command. The script reads these variables when you pass no
`--context` argument.

**Worked when:** `echo "$EXPECTED_ACCOUNT_ID $OPS_ALERT_EMAIL"` prints both values.

### Step 6: HUMAN ONLY: Bedrock model access and the Anthropic use case

A human does this in the AWS console. An agent cannot.

1. Sign in to the new account. Select region **Europe (Ireland) eu-west-1**.
2. Open **Amazon Bedrock**, then **Model catalog**.
3. Request access to **Claude Haiku 4.5** and **Amazon Titan Text Embeddings V2**.
4. Submit the Anthropic use case form once for the account (Model catalog, Anthropic).
5. Wait until both models show access granted. This takes a few minutes.

**Worked when:** this command prints `AUTHORIZED AVAILABLE AVAILABLE` for each of the 2 model ids:

```bash
aws bedrock get-foundation-model-availability --region eu-west-1 --model-id anthropic.claude-haiku-4-5-20251001-v1:0 \
  --query '[authorizationStatus,entitlementAvailability,agreementAvailability.status]' --output text
aws bedrock get-foundation-model-availability --region eu-west-1 --model-id amazon.titan-embed-text-v2:0 \
  --query '[authorizationStatus,entitlementAvailability,agreementAvailability.status]' --output text
```

The preflight in Step 9 checks the use case too.

### Step 7: Create the tagged model profile

Model calls through the plain `eu.` profile carry no `project` tag. The budget then cannot see their
spend. Copy the profile into an application inference profile that carries the tag
([D-56](decision-log.md#d-56), details in [17_secrets_and_tokens.md](17_secrets_and_tokens.md)).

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

The `--description` is optional. If you change it, use only letters, digits, `:` and `.`, each
followed by at most 1 space, `_` or `-`. Bedrock checks it against the pattern
`([0-9a-zA-Z:.][ _-]?)+`. Parentheses, commas, semicolons and 2 spaces in a row fail the call with
a `ValidationException`.

Export the printed ARN:

```bash
export MODEL_ARN=<the ARN printed above>
```

If the name already exists, read the ARN with
`aws bedrock list-inference-profiles --region eu-west-1 --type-equals APPLICATION`.
If the call is denied (`bedrock:CreateInferenceProfile`), stop and report.

**Worked when:** this command prints a `project` tag with value `rag-system`:

```bash
aws bedrock list-tags-for-resource --region eu-west-1 --resource-arn "$MODEL_ARN" --query "tags[?key=='project'].value" --output text
```

### Step 8: Bootstrap the CDK

```bash
pnpm exec cdk bootstrap aws://$EXPECTED_ACCOUNT_ID/eu-west-1
```

Bootstrap creates IAM roles, so it needs administrator rights. Apply the bootstrap qualifier from the
account conventions above, if any.

**Worked when:** this command prints `CREATE_COMPLETE` or `UPDATE_COMPLETE`:

```bash
aws cloudformation describe-stacks --stack-name CDKToolkit --region eu-west-1 --query "Stacks[0].StackStatus" --output text
```

---

## Part 3: Deploy

### Step 9: Run the preflight

```bash
./scripts/deploy-dev.sh --preflight
```

It reads the inputs from Step 5 and Step 7. It prints one `PASS`, `FAIL` or `WARN` line per check, with
a `fix:` line under each FAIL. All checks are reads except 1 model probe per model:

- The lifecycle check reads `aws bedrock get-foundation-model` for each base model. A `LEGACY` model
  is a FAIL: Bedrock can refuse it even when its availability says `AVAILABLE`. The fix is to choose
  an ACTIVE model and deploy with `MODEL_PROFILE_ID=eu.<model>`.
- The probe sends 1 `aws bedrock-runtime converse` call with `maxTokens` 1 to the inference profile.
  It costs about 1 output token. A refused call is a FAIL that shows the Bedrock message.
- If the account forbids model calls, set `PREFLIGHT_SKIP_MODEL_PROBE=1`. The probe line is then a `WARN`.
- The anomaly check reads `aws ce get-anomaly-monitors`. An account holds only 1 AWS-services Cost
  Anomaly monitor. If one exists and neither `anomalyMonitorArn` nor `organizationManagementAccount=true`
  is set, the check is a FAIL. The fix line prints the flag to use. If the role cannot call Cost
  Explorer, the line is a `WARN`.
- The alert check finds the `OpsAlerts` topic. Before the first deploy it is a `PASS` ("first
  deploy"). After it, the line is a `WARN` until the human confirms the email (Step 12).

**Worked when:** the last line is `preflight: all checks passed` and the exit code is 0. Each model
shows a `lifecycle ACTIVE` line and a `probe of ... answered` line. One `WARN` for the cost-allocation
tag is expected before the first deploy. Step 14 clears it. The anomaly line is a `PASS` (or a `WARN`
when Cost Explorer is denied), never a `FAIL`.

### Step 10: Preview

```bash
./scripts/deploy-dev.sh
```

With no flag, the script runs `cdk diff` and creates nothing.

If Step 9 told you to pass an existing monitor, add it to every `deploy-dev.sh` command, for example
`./scripts/deploy-dev.sh --deploy --context anomalyMonitorArn=arn:aws:ce::<account id>:anomalymonitor/<uuid>`.

**Worked when:** it prints the model residency check, then a list of resources to create. Stop if the
list shows a stack other than `RagIngestionStack` or `RagRetrievalStack`, or any resource it replaces
or destroys. In a new account there is nothing to replace.

### Step 11: Deploy. HUMAN ONLY: approve the security prompt

```bash
./scripts/deploy-dev.sh --deploy
```

The script runs the preflight again and stops on a FAIL. Then it runs `cdk deploy` with
`--require-approval any-change`. CDK pauses and asks before it creates IAM or security changes. A
human reads the change and answers `y`. An agent must not answer for the human.

With no terminal attached (an agent session), CDK cannot ask and the deploy stops at the prompt. The
human who has read the Step 10 diff then adds `--yes`: `./scripts/deploy-dev.sh --deploy --yes`.

The deploy takes 15 to 30 minutes. If it fails part way, read the first error in the output, fix that
cause, and run the same command again. Running it again is safe.

**Worked when:** both commands print `CREATE_COMPLETE`:

```bash
aws cloudformation describe-stacks --stack-name RagIngestionStack --region eu-west-1 --query "Stacks[0].StackStatus" --output text
aws cloudformation describe-stacks --stack-name RagRetrievalStack --region eu-west-1 --query "Stacks[0].StackStatus" --output text
```

### Step 12: HUMAN ONLY: confirm the alert email

AWS sends a subscription confirmation to `OPS_ALERT_EMAIL`. A human opens the email and clicks the
link. Until then the alarms have nowhere to go.

**Worked when:** this command prints a subscription ARN and not `PendingConfirmation`:

```bash
aws sns list-subscriptions --region eu-west-1 --query "Subscriptions[?Endpoint=='$OPS_ALERT_EMAIL'].SubscriptionArn" --output text
```

---

## Part 4: Prove it

### Step 13: Run the smoke test

Each run asks 2 questions that count against the daily cap, which defaults to 10. Run it once.

```bash
RAG_BASE_URL="$(aws cloudformation describe-stacks --region eu-west-1 --stack-name RagRetrievalStack \
  --query "Stacks[0].Outputs[?starts_with(OutputKey,'QueryApiEndpoint')].OutputValue | [0]" --output text)" pnpm run smoke
```

**Worked when:** the output ends with the lines below. This is the only correct result for a deploy
with no sources, and a test in this repository (`tests/deploy-guide.test.ts`) checks it against the
smoke script.

<!-- EXPECTED-SMOKE-RESULT -->
```text
FAIL  grounded /query returns 200 - status=502 - a backend failure - check the query Lambda logs and the traceId
FAIL  grounded answer is NOT refused - refused=undefined
FAIL  grounded answer has >=1 citation - citations=undefined
FAIL  response v2 envelope present (lane/latencyMs/traceId) - lane=undefined latencyMs=undefined
FAIL  out-of-corpus /query is honestly refused - refused=undefined status=502 - a backend failure - check the query Lambda logs and the traceId
FAIL  missing idempotency key -> 400 - status=502 - a backend failure - check the query Lambda logs and the traceId
SKIP  POST /feedback accepts a verdict - no traceId, because the grounded query did not succeed
Guarded attempts consumed by this run: 2 (org-wide daily cap defaults to 10)
Checks skipped: 1
SMOKE FAILED (6 check(s))
```

With one source configured (for example `--context gitlabProjects=<group>/<project>`, after owner
approval), the dev account's run on 2026-11-18 ended with 7 `PASS` lines and `SMOKE OK`: see
[live-proof-2026-11-18.md](live-proof-2026-11-18.md). That account had already indexed the seed
corpus. In a new account a configured source switches the seed corpus off, so the grounded checks
pass only after the first completed sync of that source `[VERIFY]`. The 6-failure result above is
for no source only.

Any other result means a real fault. Common ones:

- A transport error or a `status=404`: the URL is wrong or the stack is not ready.
- A `status=429`: the daily cap is spent. Wait for the next UTC day.
- A `status=403`: something in front of the API refuses the request. Report it.
- Different `FAIL` lines: report the full output.

Confirm the cause of the 502 once, from the logs:

```bash
QUERY_FN=$(aws lambda list-functions --region eu-west-1 \
  --query "Functions[?contains(FunctionName,'QueryFn')].FunctionName | [0]" --output text)
LOG_GROUP=$(aws lambda get-function-configuration --region eu-west-1 --function-name "$QUERY_FN" \
  --query LoggingConfig.LogGroup --output text)
aws logs tail "$LOG_GROUP" --region eu-west-1 --since 30m | grep FRESHNESS_REQUIRED_SOURCES
```

**Worked when:** the grep prints a line that holds `FRESHNESS_REQUIRED_SOURCES must name at least one source`.

### Step 14: HUMAN ONLY: activate the cost-allocation tag

The budget filters on the `project` tag. Until the tag is active, the budget matches no spend and
protects nothing (D-84). Only the AWS Organizations management account, or a standalone account,
can activate it.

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

Report to the builder, for each of Steps 1 to 14: the date, the command and its output. List every
point where you had to guess, ask a question or read code. Write "none" if there was no such point.

**Worked when:** the report has an entry for every step and the guess list.

---

## When something goes wrong

| What you see | Meaning | Action |
|---|---|---|
| Preflight `FAIL` | An account input is missing. | Run the `fix:` line, or report if it needs the human. |
| `Unable to resolve AWS account` | No usable credentials. | Step 4. |
| `Environment ... has not been bootstrapped` | Step 8 ran against another account. | Run Step 8 again. |
| The diff shows a replace or destroy | You are not in an empty account. | Stop. Check Step 4. |
| Deploy fails on a Bedrock resource | Model access is missing. | Step 6, then run Step 11 again. |
| A fix needs a code change | Outside the deployer role. | Stop and report. |

If the account, the region, the stack list or the diff is not what you expect, stop before you run
`--deploy`.

---

## What it costs

The deploy creates billable resources. These guards limit the spend (D-84):

1. A monthly budget of 50 USD (`monthlyBudgetUsd`), filtered on the `project` tag. At 100 % of
   actual spend it trips the kill switch. It works only after Step 14.
2. A daily budget of 20 USD (`dailyBudgetUsd`) and a Cost Anomaly subscription. They only email
   OpsAlerts.
3. A daily cap on questions, default 10 per UTC day. Every question counts. Past it, `/query`
   returns 429 and `CapReachedAlarm` emails OpsAlerts.
4. A kill switch. It stops `/query` answering, not ingestion. Until the tag is active, nothing
   trips it. Engage it by hand as `docs/RUNBOOK.md` describes (Emergency stop).

## Tear down

```bash
pnpm exec cdk destroy RagIngestionStack RagRetrievalStack --context env=dev
```

The first run can end with `DELETE_FAILED`: AWS deletes a vector bucket only when it is empty. Delete
the index inside it, then run the destroy again:

```bash
aws s3vectors list-vector-buckets --region eu-west-1
aws s3vectors list-indexes --region eu-west-1 --vector-bucket-name <BUCKET_NAME>
aws s3vectors delete-index --region eu-west-1 --vector-bucket-name <BUCKET_NAME> --index-name <INDEX_NAME>
```

Then check S3 and CloudFormation for leftovers. Anything left still bills. Never run `cdk destroy`
against anything that holds real data.

---

## After this guide

- **Backstage.** Install the 2 Backstage plugins with
  the README at `frontend/packages/backstage-plugin-rag/README.md` (outside `docs/`, so not a link). Set `rag.apiBaseUrl` to the
  `QueryApiEndpoint` output. To check the plugins first, run `pnpm run backstage:install` once in
  `frontend/`, then `pnpm run backstage:check`. The 2 plugins have their own lock files, so the
  check fails with "Cannot find module '@backstage/backend-plugin-api'" until the install has run.
- **Optional: the secret header (ADR-0020, D-95).** Do this only when the human asks for it. It
  stops anonymous callers from using up the daily cap.
  1. Redeploy with `--context apiProtection=secret-header`. `RagRetrievalStack` creates a secret
     whose logical ID contains `ProxySecret`.
  2. In AWS, keep that secret's generated value or set a new one with `put-secret-value`, through a
     file, as for the source tokens.
  3. In the Backstage host, set the same value as `rag.proxySecret` (see the plugin README).
  4. Expect 403 `request/forbidden` from `scripts/smoke.mjs`, the query console, the live
     evaluation and the scheduled evaluation from now on: they send no secret header. Ask a
     question through Backstage instead. Rotation: see `docs/RUNBOOK.md` (API protection secret).
- **Sources and tokens.** A human decides which sources to connect, after the source owner approves.
  Tokens go into Secrets Manager only, through a file, never as a command argument:
  see [17_secrets_and_tokens.md](17_secrets_and_tokens.md) section 4.
- **Production.** Follow [manual-cdk-deployment.md](manual-cdk-deployment.md). It needs GitLab CI.
- **Launch.** A green deploy is not a launch decision. The launch checks are in
  [manual-cdk-deployment.md](manual-cdk-deployment.md) under "Required post-deployment proof".
