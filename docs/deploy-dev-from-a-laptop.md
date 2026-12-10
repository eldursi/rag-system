# Deploy to a dev account from a laptop

> **Company account: start at `DEPLOYER.md` (repo root).** This page is for a laptop deploy to a dev account only. Never use it for the company account.

This page is for a developer, or a coding agent, who deploys the RAG system to a dev AWS account from a laptop.
It gives the copy-and-paste path first, then the test steps, then the first-time setup of a new account, then the background.

Run every command from the repo root, in 1 zsh terminal. Every step ends with a **Worked when** line that a command can check.
If a check fails, stop at that step. For a guided option, run `scripts/try-it.sh` (see `scripts/README-try-it.md`).

Pick your case:

- **The stacks `RagIngestionStack` and `RagRetrievalStack` exist:** go to [Deploy](#deploy).
- **A new account:** do [First-time setup of a new account](#first-time-setup-of-a-new-account) (Steps 1 to 8), then Deploy.

---

## Deploy

Use this section when both stacks exist, for example after you pull new code.

**Each deploy replaces the whole configuration.** CDK does not remember the `--context` values of the last deploy.
A value that you leave out goes back to its default. For example, a deploy without the source settings deletes the
2 sync machines (ImportSource and IndexSource). Pass the same settings every time.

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
   Pick 1 of the 3 variants. Each sets `groundingThreshold=0.6`: dev and production run 0.6 ([D-292](decision-log.md#d-292), [D-293](decision-log.md#d-293)).

   **Mock sources.** The mock replaces GitLab and Confluence with 2 small fake sources. It needs no token and no
   `confluenceBaseUrl`. The allowlist must name the mock project and space. The mock cannot combine with
   `syncSchedulesEnabled=true`, so you start each sync by hand.

   ```bash
   CTX=(
     --context anomalyMonitorArn=$(aws ce get-anomaly-monitors \
       --query "AnomalyMonitors[?MonitorType=='DIMENSIONAL'].MonitorArn | [0]" --output text)
     --context groundingThreshold=0.6
     --context sourceMock=true
     --context gitlabProjects=meridian/handbook
     --context confluenceSpaces=ENG
   )
   ```

   Optional mock switches: add `--context sourceMockSlowGitlab=true`, `--context sourceMockLatencyMs=<ms>` (maximum 20000),
   or `--context sourceMockRetryAfterSeconds=<s>` to the array.

   **Real sources.** Use only projects and spaces that every employee can read (ADR-0010). Put each token into its secret first:
   see [Put a token into its secret](13_connecting_data_sources.md#put-a-token-into-its-secret). Do not paste a token in the terminal.

   ```bash
   CTX=(
     --context anomalyMonitorArn=$(aws ce get-anomaly-monitors \
       --query "AnomalyMonitors[?MonitorType=='DIMENSIONAL'].MonitorArn | [0]" --output text)
     --context groundingThreshold=0.6
     --context gitlabProjects=<group/project,group/project>      # leave out if no GitLab source
     --context confluenceSpaces=<KEY,KEY>                        # leave out if no Confluence source
     --context confluenceBaseUrl=https://<site>.atlassian.net    # only with confluenceSpaces
   )
   ```

   **No source.** Keep only the `anomalyMonitorArn` line. The deploy uploads the sample corpus (see
   [What a no-source deploy gives you](#what-a-no-source-deploy-gives-you)).

   - `anomalyMonitorArn`: an account holds 1 AWS-services Cost Anomaly monitor. The stack subscribes to the
     existing one. Without it, the pre-deploy checks fail with
     `the account already holds an AWS-services Cost Anomaly monitor`.
   - A source setting creates the 2 sync machines. With no source, the stack has no sync machines, by design
     (`infra/ingestion-stack.ts`). With a source set, the deploy removes the sample corpus. The token secrets exist either way.

   **Worked when:** `print -l -- $CTX` shows `anomalyMonitorArn=arn:aws:ce::...`, not `None`. A real-sources array has no `sourceMock` line.

4. Run the pre-deploy checks:

   ```bash
   ./scripts/deploy-dev.sh --checks $CTX
   ```

   **Worked when:** the last line is `pre-deploy checks: all checks passed`. A FAIL line has a `fix:` line under it.

5. Preview. On an account with the old sync machines, do [the lock step](#before-step-5-on-an-account-that-already-has-the-stacks-d-266) first. This runs `cdk diff` and changes nothing:

   ```bash
   ./scripts/deploy-dev.sh $CTX
   ```

   **Worked when:** you read the diff and it has no surprise. Stop if it destroys or replaces a resource you did not
   expect. A missing source setting shows as the sync machines being destroyed.

6. Deploy. CDK asks before IAM or security changes; read the change and answer `y`. It takes 5 to 30 minutes.

   ```bash
   ./scripts/deploy-dev.sh --deploy $CTX
   ```

   With no terminal attached (an agent session), CDK cannot ask. After you read the Step 5 diff, add `--yes`.

7. Check the result:

   ```bash
   aws cloudformation describe-stacks --query "Stacks[?starts_with(StackName,'Rag')].[StackName,StackStatus]" --output text
   aws stepfunctions list-state-machines --query "stateMachines[].name" --output text
   ```

   **Worked when:** both stacks show `UPDATE_COMPLETE` (`CREATE_COMPLETE` on a first deploy). With a source set, the second command lists
   the ImportSource and IndexSource machines (`ImportSourceMachine...` and `IndexSourceMachine...` in AWS). Then run the [Test](#test) steps.

### Before step 5 on an account that already has the stacks (D-266)

The D-266 rename replaces the 2 sync state machines. `DescribeExecution` is allowed only on the new machines, so a
`lock#<source>` item from an old execution blocks that source. Preferred in dev: recreate both stacks (greenfield).
Otherwise run these 4 steps before step 5.

1. Confirm that no sync runs. The command must print nothing. It matches the current machines (ImportSource,
   IndexSource) and the older ones (ExportSource, IngestSource):

   ```bash
   for SM in $(aws stepfunctions list-state-machines \
     --query "stateMachines[?contains(name,'Source')].stateMachineArn" --output text); do
     aws stepfunctions list-executions --state-machine-arn "$SM" --status-filter RUNNING --query "executions[].executionArn" --output text
   done
   ```

2. Find the system state table (SystemStateTable; its CDK id stays `FreshnessTable`, ADR-0024):

   ```bash
   SYSTEM_STATE_TABLE=$(aws cloudformation describe-stack-resources --stack-name RagIngestionStack \
     --query "StackResources[?ResourceType=='AWS::DynamoDB::Table' && contains(LogicalResourceId,'FreshnessTable')].PhysicalResourceId" --output text)
   ```

3. Dry run. List the items with the key expression that step 4 uses. The list must hold only `lock#<source>` items:

   ```bash
   LOCKS=$(mktemp)
   aws dynamodb scan --table-name "$SYSTEM_STATE_TABLE" --consistent-read \
     --filter-expression "begins_with(pk, :p)" --expression-attribute-values '{":p":{"S":"lock#"}}' \
     --query "Items[].pk.S" --output text | tr '\t' '\n' > "$LOCKS"
   cat "$LOCKS"
   ```

4. Delete exactly the listed items:

   ```bash
   while read -r PK; do
     aws dynamodb delete-item --table-name "$SYSTEM_STATE_TABLE" --key "{\"pk\":{\"S\":\"$PK\"}}"
   done < "$LOCKS"
   ```

### If step 6 fails with "Cannot update export ... in use by RagRetrievalStack"

The full message is `Cannot update export RagIngestionStack:ExportsOutputRef<name> as it is in use by RagRetrievalStack`.
The change replaces a `RagIngestionStack` resource that `RagRetrievalStack` reads, for example SystemStateTable
(CDK id `FreshnessTable`) after a key change. CloudFormation refuses the change and rolls `RagIngestionStack` back.
Nothing changed. Deploying the stacks in another order does not help: `RagRetrievalStack` depends on
`RagIngestionStack`, so the ingestion stack always deploys first.

Dev only. In the company account, stop and report (`DEPLOYER.md`, section 6).

1. Check the Spend stop and the Content pause. A replaced SystemStateTable starts without both latches:

   ```bash
   SYSTEM_STATE_TABLE=$(aws cloudformation describe-stack-resources --stack-name RagIngestionStack \
     --query "StackResources[?ResourceType=='AWS::DynamoDB::Table' && contains(LogicalResourceId,'FreshnessTable')].PhysicalResourceId" --output text)
   aws dynamodb get-item --table-name "$SYSTEM_STATE_TABLE" --key '{"pk":{"S":"spend-stop"}}'
   aws dynamodb get-item --table-name "$SYSTEM_STATE_TABLE" --key '{"pk":{"S":"content-pause"}}'
   ```

   **Worked when:** both commands print nothing (no latch is set). If one prints an engaged item, set that latch again after
   step 3 ([RUNBOOK.md](RUNBOOK.md), "Spend stop" and "Content pause").

2. Delete `RagRetrievalStack`. This removes the import. It also deletes the query API, the conversation and feedback
   tables, and the `/rag/audit-retrieval` log group. `RagIngestionStack` keeps the corpus and the Knowledge Base.

   ```bash
   aws cloudformation wait stack-rollback-complete --stack-name RagIngestionStack
   aws cloudformation delete-stack --stack-name RagRetrievalStack
   aws cloudformation wait stack-delete-complete --stack-name RagRetrievalStack
   ```

3. Run steps 4 to 7 again with the same `$CTX`.

   **Worked when:** both stacks show `UPDATE_COMPLETE` or `CREATE_COMPLETE`. The API URL is new: read it again
   ([Test, Quick check](#quick-check)), and update the Bruno `baseUrl` and any Backstage `rag.apiBaseUrl`.

### Go back to no source

A deploy with the anomaly monitor only destroys the 2 sync machines.

```bash
CTX=(
  --context anomalyMonitorArn=$(aws ce get-anomaly-monitors \
    --query "AnomalyMonitors[?MonitorType=='DIMENSIONAL'].MonitorArn | [0]" --output text)
  --context groundingThreshold=0.6
)
./scripts/deploy-dev.sh $CTX
./scripts/deploy-dev.sh --deploy $CTX
```

**Worked when:** `aws stepfunctions list-state-machines --query "stateMachines[].name" --output text` lists no ImportSource or IndexSource machine.

---

## Test

Run the quick check after each deploy. Run the Bruno collection and a sync when you changed query or sync code.

### Quick check

The check asks 2 questions that count against the daily question cap (default 40). Run it once.
With the mock, run [A sync](#a-sync) first, so the mock pages are in the index.

1. Read the API URL and run the check.

   ```bash
   export RAG_BASE_URL=$(aws cloudformation describe-stacks --region eu-west-1 --stack-name RagRetrievalStack \
     --query "Stacks[0].Outputs[?starts_with(OutputKey,'QueryApiEndpoint')].OutputValue | [0]" --output text)
   pnpm run quick-check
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

The default grounded question is about the sample corpus (the incident-response runbook). With a source set, the deploy
does not upload the sample corpus, so set both questions before you run the check:

```bash
export RAG_QUICK_CHECK_GROUNDED_Q="<a question your indexed corpus answers>"
export RAG_QUICK_CHECK_OUT_OF_CORPUS_Q="<a question it certainly does not>"
```

Left unset against a real corpus, 3 checks fail (200, not refused, citations) for a document that was never indexed.
The script then says "the deploy works: the corpus most likely cannot answer this question".
For the mock, use `How long is each team on call?` and `What is the capital of France?`. The mock content is:

- GitLab `README.md`: "The team ships every Tuesday". GitLab `docs/onboarding.md`: laptop on day 1, buddy for 2 weeks.
- Confluence "Engineering overview": 4 teams. Confluence "On-call rota": each team is on call 1 week at a time.

Any other result means a real fault. Common ones:

- A transport error or a `status=404`: the URL is wrong or the stack is not ready.
- A `status=429`: the Daily question cap is spent. Wait for the next UTC day.
- A `status=403`: something in front of the API refuses the request. Report it. API Gateway itself
  has no IP allowlist (ADR-0019), so a 403 with no body comes from a proxy in front of it.
- `grounded answer is NOT refused` fails with "the endpoint ANSWERED and chose to refuse": the index holds no page that answers
  the question. For the sample corpus, the Knowledge Base ingestion job (Step 13) did not complete. For a source, no sync completed.
- A `status=502`: the query Lambda did not start. Read its log and report the first error line:

  ```bash
  QUERY_FN=$(aws lambda list-functions --region eu-west-1 \
    --query "Functions[?contains(FunctionName,'QueryFn')].FunctionName | [0]" --output text)
  LOG_GROUP=$(aws lambda get-function-configuration --region eu-west-1 --function-name "$QUERY_FN" \
    --query LoggingConfig.LogGroup --output text)
  aws logs tail "$LOG_GROUP" --region eu-west-1 --since 30m | grep -i error
  ```

- Different `FAIL` lines: report the full output.

### Bruno

1. Put the API URL in the dev environment. Keep the trailing slash. Do not commit the file.

   ```bash
   echo "$RAG_BASE_URL"
   ${EDITOR:-nano} bruno/rag-system/environments/dev.bru
   ```

   **Worked when:** `baseUrl` in `dev.bru` equals the printed URL.

2. Run the collection. It uses 4 questions of the daily cap.

   ```bash
   cd bruno/rag-system && bru run --env dev; cd ../..
   ```

   **Worked when:** every request passes. With the mock, the grounded and identifier requests ask about the sample pages,
   so they can fail. That is expected.

### A sync

A sync needs a source. ImportSource reads 1 source and sends an index request to a queue.
The queue starts IndexSource, which runs as `<source>-<run name>`.
[13_connecting_data_sources.md](13_connecting_data_sources.md) describes the flow and the real-source details.

1. Start ImportSource for GitLab with a named run.

   ```bash
   RUN="manual-$(date -u +%Y%m%dT%H%M%SZ)"
   IMPORT_SM=$(aws stepfunctions list-state-machines \
     --query "stateMachines[?contains(name,'ImportSourceMachine')].stateMachineArn" --output text)
   INDEX_SM=$(aws stepfunctions list-state-machines \
     --query "stateMachines[?contains(name,'IndexSourceMachine')].stateMachineArn" --output text)
   aws stepfunctions start-execution --state-machine-arn "$IMPORT_SM" \
     --name "$RUN" --input '{"source":"gitlab"}'
   ```

   **Worked when:** the command prints an `executionArn`.

2. Check both runs. Run this again until both print `SUCCEEDED`.

   ```bash
   aws stepfunctions describe-execution --query status --output text \
     --execution-arn "${IMPORT_SM/:stateMachine:/:execution:}:$RUN"
   aws stepfunctions describe-execution --query status --output text \
     --execution-arn "${INDEX_SM/:stateMachine:/:execution:}:gitlab-$RUN"
   ```

   **Worked when:** both lines print `SUCCEEDED`. `RUNNING` means wait. `ExecutionDoesNotExist` for IndexSource
   while ImportSource runs also means wait. `FAILED` means stop and read [RUNBOOK.md](RUNBOOK.md).

3. Repeat step 1 with a new `RUN` and the input `{"source":"confluence"}`. The IndexSource run is then `confluence-$RUN`.

---

## First-time setup of a new account

Use this part for a fresh clone and a new dev AWS account. A coding agent or a person can follow it from top to bottom.
Steps 1 to 8 prepare the machine and the account. Steps 9 to 12 deploy with the [Deploy](#deploy) commands.
Steps 13 to 15 prove it.

A step marked HUMAN ONLY needs a person with AWS admin rights. Report any point where you had to guess, ask or read code.

### Roles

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
- `conversationWindowTurns=N` (1 to 20, default 6): how many of the latest turns a follow-up session keeps
  and sends to the model. A larger window costs more per follow-up question (D-273).
- `evalSchedule=<EventBridge schedule expression>`, for example `rate(1 day)`: a scheduled
  evaluation run through `/query`. Each run asks every evaluation case, so it can spend the
  whole Daily question cap. Unset means no schedule. In `secret-header` mode its requests get 403.
- `rerankerModelArn=<foundation-model ARN in eu-central-1>`: it adds
  a Rerank step, which sends the question and the retrieved passages to eu-central-1, the only EU
  Region with Rerank. The deploy-time model Region check does not resolve this ARN yet. A production config refuses any other Region.
- `guardrailTier=standard`: the input-output guardrail uses the Standard tier and the EU guardrail profile
  `eu.guardrail.v1:0`, so its check can run in another EU Region. Unset means `classic`. The grounding
  guardrail is always Standard through that profile, whatever this value is (D-291).
- `embeddingModelArn=<foundation-model ARN in eu-west-1>`: the model that turns text into vectors
  Unset means Titan Text Embeddings V2. **Cannot change in place:** a change later replaces the
  Knowledge Base and every document must be indexed again. The model must output 1024 dimensions.

The first deploy of a new account sets no `gitlabProjects`, `confluenceSpaces`, `env=prod` or other context value.
Sources must be employee-readable, `apiProtection` stays at its default `none` for this guide (the quick check sends no
secret header), and production deploys run only in GitLab CI.

**DEPLOYER-FILL: account conventions.** Required tags, name prefixes, KMS keys, log retention and
permissions boundary for this account. The CDK bootstrap qualifier. For the company account,
`DEPLOYER.md` section 2 answers these. For a dev account, assume none apply, and report any that you meet.

**DEPLOYER-FILL: alert destination.** Whether alarms go to one email address, a list, or an existing
SNS topic or chat channel. For the company account, `DEPLOYER.md` section 2 answers this. For a dev
account, use one email address from the person with AWS admin rights.

**DEPLOYER-FILL: CI.** How other repos deploy to this account. This guide does not use CI. For the
company account, `DEPLOYER.md` section 2 and section 4 cover CI.

### What a no-source deploy gives you

A deploy with no document source uploads a small sample corpus (`sample-corpus/`)
to the corpus bucket. With no source, nothing indexes it, so Step 13 starts 1 Knowledge Base ingestion job
by hand. After that job, `/query` answers questions about the sample pages.

With no source, every answer reports the index age as unknown (`updatedAt: null`, `stale: true`), because
no sync has run (D-206). Real answers need a configured source and 1 completed sync: see
[Deploy](#deploy), Step 3, "Real sources".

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
cd eval && python3 -m unittest discover -s tests -t . && cd ..
zensical build --strict
```

**Worked when:** all 4 commands exit 0. Record the test counts that `pnpm run check` and the Python
suite print.

## Part 2: Prepare the account

### Step 4: Sign in to the new account

Sign in as in [Deploy](#deploy), Step 1, with `AWS_PROFILE=<PROFILE>` for the new account.

The deploying principal needs broad create rights (CloudFormation, IAM, S3, Bedrock, DynamoDB,
Lambda, API Gateway, Step Functions, Secrets Manager, SNS, Budgets). For a dev account an
AWS admin role is simplest. A least-privilege deploy policy is an open item.

**Worked when:** `aws sts get-caller-identity --query Account --output text` prints the 12-digit account id that the person with AWS admin rights gave you.

### Step 5: Set the deploy inputs

A new account has no alert subscription to read, so type the values:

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

## Part 3: Deploy

### Step 9: Run the pre-deploy checks

Run `./scripts/deploy-dev.sh --checks` ([Deploy](#deploy), Step 4). For the first deploy, `CTX` is empty
or holds the `anomalyMonitorArn` line only. The script reads the inputs from Step 5. It prints one `PASS`, `FAIL` or `WARN` line per check,
with a `fix:` line under each FAIL. All checks are reads except 1 model probe per model:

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
  See "Redeploy of an existing dev API" under "After this guide".

**Worked when:** the last line is `pre-deploy checks: all checks passed` and the exit code is 0. Each model
shows a `lifecycle ACTIVE` line and a `probe of ... answered` line. One `WARN` for the cost-allocation
tag is expected before the first deploy. After the first deploy the same line is a `FAIL` until
Step 14 is done. The anomaly line is a `PASS` (or a `WARN` when Cost Explorer is denied),
and a `FAIL` only when the account already holds a monitor and none is configured.

### Step 10: Preview

Run the preview ([Deploy](#deploy), Step 5). With no flag, the script runs `cdk diff` and creates nothing.
If Step 9 told you to pass an existing monitor, add it to every `deploy-dev.sh` command through `CTX`.

**Worked when:** it prints the model Region check, then a list of resources to create. Stop if the
list shows a stack other than `RagIngestionStack` or `RagRetrievalStack`, or any resource it replaces
or destroys. In a new account there is nothing to replace.

### Step 11: Deploy. HUMAN ONLY: approve the security prompt

Run the deploy ([Deploy](#deploy), Step 6). The script runs the pre-deploy checks again and stops on a FAIL. Then it deploys with
`--require-approval any-change`. CDK pauses and asks before it creates IAM or security changes. The
Deployer reads the change and answers `y`. An agent must not answer for the Deployer. The `--yes` rule in Deploy, Step 6 applies.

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

## Part 4: Prove it

### Step 13: Index the sample corpus, then run the quick check

First, start 1 Knowledge Base ingestion job for the sample corpus and wait until it completes (1 to 3 minutes):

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

Run the last command again until the status is `COMPLETE`. Then run the [quick check](#quick-check) once.

**Worked when:** the ingestion job status is `COMPLETE`, `numberOfNewDocumentsIndexed` is 11 and
`numberOfDocumentsFailed` is 0, and the quick check prints `QUICK CHECK OK`.

### Step 14: HUMAN ONLY: activate the cost-allocation tag

The budget filters on the `project` tag. Until the tag is active, the budget matches no spend and
protects nothing (ADR-0018). Only the AWS Organizations management account, or a standalone account,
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

Report to the developer, for each of Steps 1 to 14: the date, the command and its output. List every
point where you had to guess, ask a question or read code. Write "none" if there was no such point.

**Worked when:** the report has an entry for every step and the guess list.

---

## Background, limits and trade-offs

### Rules that protect the account

- The dev deploy script is the only deploy path. Do not run `cdk deploy` or
  `pnpm run deploy:production` yourself.
- Production deploys run only in GitLab CI. Do not set `GITLAB_CI`.
- Deploy only `RagIngestionStack` and `RagRetrievalStack`. The script names them. Never use `--all`.
- Use a dev or sandbox account. Do not index company data in it.
- Everything lands in eu-west-1. The code refuses any other region.

### Why `deploy-dev.sh` is the only laptop path

`RagRetrievalStack` needs `modelArn` on every deploy, or the query Lambda fails at cold start
(`missing required env var: MODEL_ARN`). `./scripts/deploy-dev.sh` always passes it. It passes extra
`--context key=value` arguments on to CDK. Every query Lambda setting, with the context key that sets
it, is in `contracts/query-settings.ts`. The stacks and what each holds are in
[services.md](system/services.md).

### When something goes wrong

| What you see | Meaning | Action |
|---|---|---|
| Pre-deploy checks `FAIL` | An account input is missing. | Run the `fix:` line, or report if it needs the person with AWS admin rights. |
| `Unable to resolve AWS account` | No usable credentials. | Step 4. |
| `Environment ... has not been bootstrapped` | Step 8 ran against another account. | Run Step 8 again. |
| The diff shows a replace or destroy | You are not in an empty account. | Stop. Check Step 4. |
| Deploy fails on a Bedrock resource | Model access is missing. | Step 6, then run Step 11 again. |
| `Cannot update export ... in use by RagRetrievalStack` | A replaced resource is still imported. | [The recovery above](#if-step-6-fails-with-cannot-update-export-in-use-by-ragretrievalstack). |
| A fix needs a code change | Outside the deployer role. | Stop and report. |

If the account, the region, the stack list or the diff is not what you expect, stop before you run
`--deploy`.

### What it costs

The guards (budgets, Daily question cap, Spend stop) are described in [RUNBOOK.md](RUNBOOK.md), "Cost cap".
The monthly budget works only after Step 14. Until the tag is active, nothing sets the Spend stop.

### Tear down

See [RUNBOOK.md](RUNBOOK.md), "Teardown (dev)". The first destroy can end with `DELETE_FAILED`: delete the
S3 Vectors index first, then run it again. Never destroy a stack that holds real data.

### After this guide

- **Backstage.** Install the 2 Backstage plugins with
  the README at `frontend/packages/backstage-plugin-rag/README.md` (outside `docs/`, so not a link). Set `rag.apiBaseUrl` to the
  `QueryApiEndpoint` output. To check the plugins first, run `pnpm install --frozen-lockfile` in
  `frontend/`, then `pnpm run test && pnpm run pack:check`.
- **Redeploy of an existing dev API that is still `EDGE`.** This applies only to a dev
  API created before the API became `REGIONAL`. A first deploy has no `EDGE` API, so the company account
  (`DEPLOYER.md`) does not need this note. API Gateway refuses the endpoint type and the TLS policy in
  1 update, so the change takes 2 deploys. The pre-deploy checks read the live API and fail on an `EDGE` API
  with this fix:
  1. Deploy with `--context queryApiMigration=regional-first`. This turns the REST API from `EDGE` into
     `REGIONAL` and keeps the old policy `TLS_1_0`.
  2. Deploy again without that context. This sets TLS 1.2 or 1.3 (`SecurityPolicy_TLS13_1_2_2021_06`,
     access mode `BASIC`).

  The policy change takes about 15 minutes. The API answers while `apiStatus` is `UPDATING`. The API id
  stays, so the URL stays the same: the URL holds only the API id, the Region and the stage (AWS docs: Invoke REST APIs
  in API Gateway, https://docs.aws.amazon.com/apigateway/latest/developerguide/how-to-call-api.html, read 2026-12-03). After that deploy, read the API URL again
  ([Quick check](#quick-check)). If it differs from the URL that Backstage
  holds, the Backstage owner updates `rag.apiBaseUrl` of the Backstage backend plugin config and
  restarts the backend. Clients that offer only TLS 1.0 or 1.1 fail after the deploy.
- **Optional: the secret header (ADR-0020).** Do this only when the person with AWS admin rights asks for it. The
  steps, the 403 effect on the quick check and the rotation are in [RUNBOOK.md](RUNBOOK.md), "API protection secret".
- **Sources and tokens.** The Owner decides which employee-readable sources to connect.
  Tokens go into Secrets Manager only, through a file, never as a command argument:
  see [13_connecting_data_sources.md](13_connecting_data_sources.md), "Put a token into its secret".
  [Deploy](#deploy), Step 3, has the deploy settings. With real sources the 2 sync machines exist and the sample corpus turns off.
  Their schedules stay off until `--context syncSchedulesEnabled=true`; set it only after a manual sync with real tokens completes.
- **Production.** Follow `DEPLOYER.md`.
- **Access.** A green deploy is not a decision to open access. The checks before access opens are in
  [manual-cdk-deployment.md](manual-cdk-deployment.md), "Checks before access opens".

### Test MCP gateway (optional)

A test MCP gateway lets an AI agent (Claude Code, Cursor, Kiro) ask the docs through the tool `ask_the_docs` (D-207).

1. Add it: `./scripts/deploy-dev.sh --deploy $CTX --context mcpGateway=true`. Pass your `$CTX` too: each deploy replaces the whole configuration ([Deploy](#deploy)).
2. Read the MCP URL from the stack output `GatewayUrl` of `RagRetrievalStack`.
3. Add the URL to Cursor (`.cursor/mcp.json`) or Kiro (`.kiro/settings/mcp.json`) as a remote MCP server.
4. Remove it: deploy again with `$CTX` and without the flag.

To connect a tool, see [Ask the docs from an AI coding tool](connect-ai-coding-tool.md).
Anyone with the URL can ask (no sign-in), the same as the API URL today (ADR-0019). A production build refuses the flag.

### Publish the docs site (S3 and CloudFront)

The optional stack `RagDocsStack` is added only by an explicit flag (`docsStack=true`), never
because a build folder exists, so a plain `cdk synth` is unaffected. Build the site first:

```bash
zensical build
pnpm exec cdk deploy RagDocsStack --context docsStack=true --require-approval never
```

It serves a private S3 bucket through CloudFront Origin Access Control. There is no hosted chat UI:
the chat runs only inside Backstage.
