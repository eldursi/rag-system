# Deploy to a dev account from a laptop

> **Start page for the company account: `DEPLOYER.md` (repo root).** This page is for a laptop deploy to a dev account only. Never use it for the company account.

This page takes a fresh clone to a working dev deploy in a new dev AWS account. A coding agent or a
person can follow it from top to bottom.

Every step has a command or a named human action. Every step ends with a **Worked when** line that a
command can check. If a check fails, stop at that step. Do not go on.

The page has 2 parts:

1. **The procedure** (Steps 1 to 15). Follow it in order.
2. **Reference** (after Step 15): the stacks, the account steps that CDK cannot do and why, the
   deploy lessons, every context flag, deploys with real sources, the docs site, and the smoke test
   against a real corpus.

`DEPLOYER.md` covers production.

---

## Roles

| Role | Does | Does not |
|---|---|---|
| **Builder** (the builder machine, with dev AWS access) | Implements the tickets, runs measurements, pushes the code. | Deploy to the new account. |
| **Deployer** (this guide, dev account only) | Configures and deploys to a dev account from a fresh clone. The company account starts at `DEPLOYER.md`. | Edit code, tests, infrastructure, scripts or docs. |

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
| Model ARN | `MODEL_ARN` | Leave unset. The script reads the `eu.` profile ARN from Bedrock; CDK makes the tagged copy ([D-107](decision-log.md#d-107)). | Nothing to do (Step 7). |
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
  not resolve this ARN yet (D-104). A production config refuses any other Region (D-111).
- `guardrailTier=standard`: both guardrails use the EU guardrail profile `eu.guardrail.v1:0`, so
  a guardrail check can run in another EU Region (D-99). The grounding filter stays Classic,
  because CloudFormation has no tier setting for it. Unset means `classic`.
- `embeddingModelArn=<foundation-model ARN in eu-west-1>`: the model that turns text into vectors
  (D-104). Unset means Titan Text Embeddings V2. **One-way door:** a change later replaces the
  Knowledge Base and every document must be ingested again. The model must output 1024 dimensions.

Do not set `gitlabProjects`, `confluenceSpaces`, `env=prod`, or any other context value. Sources need
owner approval, `apiProtection` stays at its default `none` for this guide (the smoke test sends no
secret header), and production deploys run only in GitLab CI.

**DEPLOYER-FILL: account conventions.** Required tags, name prefixes, KMS keys, log retention and
permissions boundary for this account. The CDK bootstrap qualifier. For the company account,
`DEPLOYER.md` section 2 answers these. For a dev account, assume none apply, and report any that you meet.

**DEPLOYER-FILL: alert destination.** Whether alarms go to one email address, a list, or an existing
SNS topic or chat channel. For the company account, `DEPLOYER.md` section 2 answers this. For a dev
account, use one email address from the human.

**DEPLOYER-FILL: CI.** How other repos deploy to this account. This guide does not use CI. For the
company account, `DEPLOYER.md` section 2 and section 4 cover CI.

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

The deploying principal needs broad create rights (CloudFormation, IAM, S3, Bedrock, DynamoDB,
Lambda, API Gateway, Step Functions, Secrets Manager, SNS, Budgets). For a dev account an
administrator role is simplest. A least-privilege deploy policy is a pre-launch item.

**Worked when:** the command prints the 12-digit account id that the human gave you.

### Step 5: Set the deploy inputs

```bash
export EXPECTED_ACCOUNT_ID=<12-digit account id from the human>
export OPS_ALERT_EMAIL=<alert address from the human>
```

Use the same values in every later command. The script reads these variables when you pass no
`--context` argument. It passes `OPS_ALERT_EMAIL` on to CDK as `--context opsAlertEmail=...`, because CDK
ignores the variable. If you also pass `--context opsAlertEmail=...` with a different value, the script stops
before CDK and names both settings. It never prints the address.

**Worked when:** `echo "$EXPECTED_ACCOUNT_ID $OPS_ALERT_EMAIL"` prints both values.

### Step 6: HUMAN ONLY: Bedrock model access and the Anthropic use case

A human does this in the AWS console. An agent cannot.

1. Sign in to the new account. Select region **Europe (Ireland) eu-west-1**.
2. Open **Amazon Bedrock**, then **Model catalog**.
3. Request access to **Claude Haiku 4.5** and **Amazon Titan Text Embeddings V2**.
4. Submit the Anthropic use case form once for the account (Model catalog, Anthropic).
5. Wait until both models show access granted. This takes a few minutes.

Without both models, the Knowledge Base cannot be created and `RetrieveAndGenerate` fails.

**Worked when:** this command prints `AUTHORIZED AVAILABLE AVAILABLE` for each of the 2 model ids:

```bash
aws bedrock get-foundation-model-availability --region eu-west-1 --model-id anthropic.claude-haiku-4-5-20251001-v1:0 \
  --query '[authorizationStatus,entitlementAvailability,agreementAvailability.status]' --output text
aws bedrock get-foundation-model-availability --region eu-west-1 --model-id amazon.titan-embed-text-v2:0 \
  --query '[authorizationStatus,entitlementAvailability,agreementAvailability.status]' --output text
```

The preflight in Step 9 checks the use case too.

### Step 7: The tagged model profile (CDK makes it)

Model calls through the plain `eu.` profile carry no `project` tag, so the budget cannot see their
spend. `RagRetrievalStack` fixes this itself: it copies the `eu.` profile into an application
inference profile (a copy of a model profile that carries your own tags) with the tag
`project=rag-system` ([D-107](decision-log.md#d-107), details in
[17_secrets_and_tokens.md](17_secrets_and_tokens.md)). Nothing to do here. Do not create a profile by hand.

After the first deploy (Step 10), check the copy. Its name is `RagRetrievalStack-generation-<hash>`:

```bash
aws bedrock list-inference-profiles --region eu-west-1 --type-equals APPLICATION
aws bedrock list-tags-for-resource --region eu-west-1 --resource-arn <the RagRetrievalStack-generation-... ARN> --query "tags[?key=='project'].value" --output text
```

**Worked when:** the second command prints `rag-system`.

### Step 8: Bootstrap the CDK

```bash
pnpm exec cdk bootstrap aws://$EXPECTED_ACCOUNT_ID/eu-west-1
```

Bootstrap creates IAM roles, so it needs administrator rights. Apply the bootstrap qualifier from the
account conventions above, if any. Bootstrap is once per account and Region.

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

It reads the inputs from Step 5. It prints one `PASS`, `FAIL` or `WARN` line per check, with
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
tag is expected before the first deploy. After the first deploy the same line is a `FAIL` until
Step 14 is done (D-145). The anomaly line is a `PASS` (or a `WARN` when Cost Explorer is denied),
and a `FAIL` only when the account already holds a monitor and none is configured.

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
- A `status=403`: something in front of the API refuses the request. Report it. API Gateway itself
  has no IP allowlist (ADR-0019, D-48), so a 403 with no body comes from a proxy in front of it.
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
against anything that holds real data. The same 3 steps are in [RUNBOOK.md](RUNBOOK.md), "Teardown (dev)".

---

## After this guide

- **Backstage.** Install the 2 Backstage plugins with
  the README at `frontend/packages/backstage-plugin-rag/README.md` (outside `docs/`, so not a link). Set `rag.apiBaseUrl` to the
  `QueryApiEndpoint` output. To check the plugins first, run `pnpm run backstage:install` once in
  `frontend/`, then `pnpm run backstage:check`. The 2 plugins have their own lock files, so the
  check fails with "Cannot find module '@backstage/backend-plugin-api'" until the install has run.
- **Redeploy of an existing dev API: the endpoint change (ticket 64, D-169).** This applies only to a dev
  API that a deploy from before D-169 created. A first deploy has no `EDGE` API, so the company account
  (`DEPLOYER.md`) does not need this note. The deploy that carries the change turns the REST API from
  `EDGE` into `REGIONAL`. It also requires TLS 1.2 or 1.3 (`SecurityPolicy_TLS13_1_2_2021_06`, access
  mode `BASIC`).
  The policy change takes about 15 minutes. The API answers while `apiStatus` is `UPDATING`. The API id
  stays, so the URL is expected to stay the same `[VERIFY]`. After that deploy, read the API URL again from the
  stack output `QueryApiEndpoint...` (the command in Step 13). If it differs from the URL that Backstage
  holds, the Backstage owner updates `rag.apiBaseUrl` of the Backstage backend plugin config and
  restarts the backend. Clients that offer only TLS 1.0 or 1.1 fail after the deploy.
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
  see [17_secrets_and_tokens.md](17_secrets_and_tokens.md) section 4. "Deploy with real sources"
  below has the deploy command.
- **Production.** Follow `DEPLOYER.md`.
- **Launch.** A green deploy is not a launch decision. The launch checks are in
  [manual-cdk-deployment.md](manual-cdk-deployment.md) under "Required post-deployment proof".

---

# Reference

The sections below are for the builder and for a reader who wants the reasons. The deployer needs
none of them to finish Steps 1 to 15.

## The stacks

`infra/` synthesizes **2** stacks by default (`cdk list`). One more stack is opt-in by a context flag:
the docs site `RagDocsStack` (`--context docsStack=true`, D-51).

| Stack | What it holds |
|---|---|
| **`RagIngestionStack`** | The corpus bucket, the GitLab and Confluence text exporters, the exact-lookup table, the S3 Vectors Knowledge Base, the 2 Standard Step Functions sync machines (ExportAll, IngestAll) and the shared `OpsAlerts` SNS topic. |
| **`RagRetrievalStack`** | The `/query` REST API (public in mode `none`, ADR-0019), the cost guard, the Answer policy (the one grounding check, D-49), the audit log and the query console (dev only, ticket 20). It depends one way on `RagIngestionStack`. |

Because there are 2 stacks, a bare `cdk deploy` does not work. Name both stacks. Do not use `--all`.
`RagRetrievalStack` needs `modelArn` on every deploy: without it the query Lambda fails at cold start
(`missing required env var: MODEL_ARN`), and a redeploy that drops the flag takes the live API down.
`./scripts/deploy-dev.sh` always passes it, which is why it is the only deploy path in this guide.

## Account steps that CDK cannot do, and why

| Step | Why it matters |
|---|---|
| Credentials for eu-west-1 (Step 4) | Every stack lands in eu-west-1 (AGENTS.md rule 1). |
| Bootstrap (Step 8) | CDK needs its own bucket and roles in each account and Region. |
| Model access (Step 6) | An account switch: no API and no CDK resource can set it. |
| Cost tag (Step 14) | See "Why this matters" below. |
| Source tokens | Put into the secrets CDK creates, after the deploy. A dev deploy works without them, but it answers questions only after 1 configured source has a real token and 1 completed sync (D-72). |

**Why this matters (the cost tag).** `buildApp()` puts the tag `project=rag-system` on every resource
(`infra/app.ts`). Both budgets filter on `user:project$rag-system` (`COST_TAG_FILTER`,
`infra/config.ts`). The monthly budget trips the kill switch; the daily budget only alerts (D-84).
The filter keeps another project in the same account from tripping our kill switch with its own spend
(ADR-0018). Until the tag is **active**, the filter matches no spend at all. The monthly budget never
reaches 100 %, the circuit breaker never runs, and nothing warns you. Activation covers only usage
after it is switched on. Check with a Cost Explorer query filtered on the tag `project = rag-system`
before you rely on the breaker.

## Deploy lessons from 2026-11-18

The first dev deploy needed 6 attempts. These 4 lessons came out of it. The full record is
[live-proof-2026-11-18.md](live-proof-2026-11-18.md), "Deploy lessons".

| What happened | Lesson and fix |
|---|---|
| Attempts 1 and 2 stopped at the CDK IAM approval prompt: no terminal was attached. | No terminal means `--deploy --yes`, for a person who read the preview (Step 11). |
| Attempt 3 deployed, but `/query` returned 502. | A query path needs a source: 1 configured source gives the Lambda something to enforce and creates the sync machines (D-35, D-72). |
| Attempt 5: Bedrock refused a model "marked by provider as Legacy", though the account listed it as available. | A Legacy model is refused. The default is now Claude Haiku 4.5 (D-45 amendment). The preflight checks the lifecycle and sends 1 probe token. The error maps to `retrieval/permanent` (D-86). |
| Attempt 5 rolled back on "Limit exceeded" for the Cost Anomaly monitor. | An account holds 1 AWS-services monitor. Pass `anomalyMonitorArn` to subscribe to it (D-84 amendment). The preflight flags it. |

Two more facts from the same day:

- **Secret-header mode breaks the smoke test.** With `apiProtection=secret-header`, the smoke script,
  the live evaluation and the query console send no header and get 403 `request/forbidden` (D-95).
- **Tear-down fails once.** Delete the S3 Vectors index first, then run `cdk destroy` again ("Tear down" above).

## Context flags

Each flag is a `--context key=value` argument. `./scripts/deploy-dev.sh` passes extra arguments on to
CDK. Unset means the default.

| Flag | Applies to | Default | Purpose |
|---|---|---|---|
| `allowedOrigins` | Retrieval | _(none)_ | CSV of exact cross-origin browser callers. Empty disables cross-origin access; the same-origin diagnostic console (dev only) and the Backstage server-side proxy still work. |
| `modelArn` | Retrieval | _(none)_ | **Required.** The `eu.` inference profile for generation (dev default Claude Haiku 4.5). The stack makes the tagged copy (D-107). `deploy-dev.sh` reads it from Bedrock. |
| `gitlabProjects` | Ingestion | _(none)_ | CSV of employee-readable repos to ingest (ADR-0010); empty = no GitLab sync. CDK writes it into the exporter package as `allowed-projects.json`, not an env var (D-121). |
| `confluenceSpaces` | Ingestion | _(none)_ | CSV of Confluence space keys; empty = no Confluence sync. Shipped as `allowed-spaces.json` (D-121). |
| `gitlabBaseUrl` | Ingestion | `https://gitlab.com` | A self-managed GitLab base URL. |
| `dailyCap` | Retrieval | `10` | Org-wide question cap per UTC day; every question counts (D-53). Raise only after measured token cost (ADR-0007). |
| `groundingThreshold` | Retrieval | 0.7 | Answer policy grounding threshold. Range (0, 1]: 0 is refused, because it would block nothing while the guardrail still reports itself as on. Provisional until calibrated (ADR-0008). |
| `numberOfResults` / `suppressDeprecated` | Retrieval | 12 / `true` | How many passages the Knowledge Base returns, and whether deprecated documents are filtered out. |
| `env=prod` | all | `dev` | RETAIN for data and the Knowledge Base, plus termination protection. Production only, through CI. |
| `docsStack` | app | `false` | Adds the docs site `RagDocsStack` (D-51). |
| `generationPath`, `rerankerModelArn`, `guardrailTier`, `embeddingModelArn`, `apiProtection`, `evalSchedule`, `anomalyMonitorArn` | Retrieval | see "Optional settings" | Described in "Deployer-editable settings" above. |

This table lists the common flags. Every query Lambda setting, with the context key that sets it, is
in `contracts/query-lambda-env.contract.json` (column `contextKey`, D-104).

## Deploy with real sources (builder, after owner approval)

1. Deploy with the sources set, so the token secrets exist. The 2 Step Functions sync machines (ExportAll, IngestAll) turn on once any
   source is configured, and the seed corpus turns off.

   ```bash
   ./scripts/deploy-dev.sh --deploy \
     --context gitlabProjects=group/repo-a,group/repo-b \
     --context confluenceSpaces=ENG,OPS
   ```

2. Put each token into its secret through a file, never as a command argument. The safe commands are
   in [17_secrets_and_tokens.md](17_secrets_and_tokens.md) section 4.
3. Start 1 sync and check it, as [13_connecting_data_sources.md](13_connecting_data_sources.md) describes.

The manual equivalent of the script, for the builder only, is a diff and a deploy with the same
context values:

```bash
pnpm exec cdk diff RagIngestionStack RagRetrievalStack --context env=dev --context modelArn=<eu. inference profile ARN>
pnpm exec cdk deploy RagIngestionStack RagRetrievalStack --require-approval any-change --context env=dev --context modelArn=<eu. inference profile ARN>
```

## Publish the docs site (S3 and CloudFront)

The optional stack `RagDocsStack` is added only by an explicit flag (`docsStack=true`, D-51), never
because a build folder exists, so a plain `cdk synth` is unaffected. Build the site first:

```bash
mkdocs build
pnpm exec cdk deploy RagDocsStack --context docsStack=true --require-approval never
```

It serves a private S3 bucket through CloudFront Origin Access Control. There is no hosted chat app.
The standalone Vite app in `frontend/apps/standalone` is a local dev harness only.

## The smoke test against a real corpus

The smoke test asks a grounded question about the sample corpus (the incident-response runbook). A
real deployment has no sample corpus, so override both questions:

```bash
RAG_BASE_URL="<QueryApiEndpoint>" \
  RAG_SMOKE_GROUNDED_Q="<a question your indexed corpus answers>" \
  RAG_SMOKE_OUT_OF_CORPUS_Q="<a question it certainly does not>" pnpm run smoke
```

Left unset against a real corpus, 3 checks fail (200, not refused, citations) for a document that was
never indexed. The script then says "the deploy works: the corpus most likely cannot answer this
question".
