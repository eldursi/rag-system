# Dev deploy and test, copy and paste

Use this page when `RagIngestionStack` and `RagRetrievalStack` already exist in your dev AWS account.
Run every command from the repo root, in 1 zsh terminal. It is for a dev account only. Never use it for the company account.

For the guided option, run `scripts/try-it.sh` (see `scripts/README-try-it.md`).
For the full background, read [Deploy to a dev account from a laptop](deploy-dev-from-a-laptop.md).

**Each deploy replaces the whole configuration.** Pass the same `CTX` array every time.
A source that you leave out destroys the 2 sync machines (ExportSource and IngestSource).

## 1. Sign in and load the deploy inputs (once per terminal)

1. Sign in.

   ```bash
   aws login
   export AWS_PROFILE=default AWS_REGION=eu-west-1 AWS_DEFAULT_REGION=eu-west-1
   aws sts get-caller-identity --query Account --output text
   ```

   **Worked when:** the last command prints the 12-digit account id.

2. Load the account id and the alert email.

   ```bash
   export EXPECTED_ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
   TOPIC=$(aws sns list-topics --query "Topics[?contains(TopicArn,'RagIngestionStack-OpsAlerts')].TopicArn | [0]" --output text)
   export OPS_ALERT_EMAIL=$(aws sns list-subscriptions-by-topic --topic-arn "$TOPIC" \
     --query "Subscriptions[?Protocol=='email'].Endpoint | [0]" --output text)
   [ "$OPS_ALERT_EMAIL" != None ] && [ -n "$OPS_ALERT_EMAIL" ] && echo "alert email loaded"
   ```

   **Worked when:** the last command prints `alert email loaded`. If not, stop: the deploy would delete the alert subscription.

## 2. Deploy with the mock sources

The mock replaces GitLab and Confluence with 2 small fake sources. It needs no token and no `confluenceBaseUrl`.
The allowlist must name the mock project and space. With a source set, the deploy removes the sample corpus.
The mock cannot combine with `syncSchedulesEnabled=true`, so you start each sync by hand.

1. Set the settings.

   ```bash
   CTX=(
     --context anomalyMonitorArn=$(aws ce get-anomaly-monitors \
       --query "AnomalyMonitors[?MonitorType=='DIMENSIONAL'].MonitorArn | [0]" --output text)
     --context sourceMock=true
     --context gitlabProjects=meridian/handbook
     --context confluenceSpaces=ENG
   )
   print -l -- $CTX
   ```

   **Worked when:** the output shows `anomalyMonitorArn=arn:aws:ce::...`, not `None`.

   Optional mock switches: add `--context sourceMockSlowGitlab=true`, `--context sourceMockLatencyMs=<ms>` (maximum 20000),
   or `--context sourceMockRetryAfterSeconds=<s>` to the array.

2. Run the pre-deploy checks.

   ```bash
   ./scripts/deploy-dev.sh --checks $CTX
   ```

   **Worked when:** the last line is `pre-deploy checks: all checks passed`.

3. Preview the change. This changes nothing.

   ```bash
   ./scripts/deploy-dev.sh $CTX
   ```

   **Worked when:** the diff has no surprise. The sync machines must not show as destroyed.

4. Deploy. Answer `y` when CDK asks about IAM changes. It takes 5 to 30 minutes.

   ```bash
   ./scripts/deploy-dev.sh --deploy $CTX
   ```

   **Worked when:** both stacks show `UPDATE_COMPLETE` in the next command.

   ```bash
   aws cloudformation describe-stacks --query "Stacks[?starts_with(StackName,'Rag')].[StackName,StackStatus]" --output text
   aws stepfunctions list-state-machines --query "stateMachines[].name" --output text
   ```

   **Worked when:** the second command lists the ExportSource and IngestSource machines.
   If the deploy fails with `Cannot update export`, go to [section 5](#5-if-the-deploy-fails-with-cannot-update-export-in-use-by-ragretrievalstack).

The mock content:

- GitLab `README.md`: "The team ships every Tuesday". GitLab `docs/onboarding.md`: laptop on day 1, buddy for 2 weeks.
- Confluence "Engineering overview": 4 teams. Confluence "On-call rota": each team is on call 1 week at a time.

## 3. Deploy with real sources

Do this only with Content owner approval. Put the tokens into their secrets first:
see [Put a token into its secret](13_connecting_data_sources.md#put-a-token-into-its-secret). Do not paste a token in the terminal.

1. Replace the mock settings in `CTX` with your real sources.

   ```bash
   CTX=(
     --context anomalyMonitorArn=$(aws ce get-anomaly-monitors \
       --query "AnomalyMonitors[?MonitorType=='DIMENSIONAL'].MonitorArn | [0]" --output text)
     --context gitlabProjects=<group/project,group/project>
     --context confluenceSpaces=<KEY,KEY>
     --context confluenceBaseUrl=https://<site>.atlassian.net
   )
   print -l -- $CTX
   ```

   **Worked when:** the output has no `sourceMock` line and no `None`.

2. Run the checks, the preview and the deploy, as in section 2, steps 2 to 4.

   ```bash
   ./scripts/deploy-dev.sh --checks $CTX && ./scripts/deploy-dev.sh $CTX
   ./scripts/deploy-dev.sh --deploy $CTX
   ```

   **Worked when:** both stacks show `UPDATE_COMPLETE`, and the 2 sync machines exist.

## 4. Test

### Quick check

1. Read the API URL and run the check. It uses 2 questions of the daily cap (default 40).

   ```bash
   export RAG_BASE_URL=$(aws cloudformation describe-stacks --stack-name RagRetrievalStack \
     --query "Stacks[0].Outputs[?starts_with(OutputKey,'QueryApiEndpoint')].OutputValue | [0]" --output text)
   RAG_QUICK_CHECK_GROUNDED_Q="How long is each team on call?" \
   RAG_QUICK_CHECK_OUT_OF_CORPUS_Q="What is the capital of France?" \
   pnpm run quick-check
   ```

   **Worked when:** the last line is `QUICK CHECK OK`. Run the sync test (below) first, so the mock pages are in the index.
   The 2 questions above fit the mock. For real sources, set a question that your corpus answers.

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

1. Start ExportSource for GitLab with a named run.

   ```bash
   RUN="manual-$(date -u +%Y%m%dT%H%M%SZ)"
   EXPORT_SM=$(aws stepfunctions list-state-machines \
     --query "stateMachines[?contains(name,'ExportSourceMachine')].stateMachineArn" --output text)
   INGEST_SM=$(aws stepfunctions list-state-machines \
     --query "stateMachines[?contains(name,'IngestSourceMachine')].stateMachineArn" --output text)
   aws stepfunctions start-execution --state-machine-arn "$EXPORT_SM" \
     --name "$RUN" --input '{"source":"gitlab"}'
   ```

   **Worked when:** the command prints an `executionArn`.

2. Check both runs. Run this again until both print `SUCCEEDED`.

   ```bash
   aws stepfunctions describe-execution --query status --output text \
     --execution-arn "${EXPORT_SM/:stateMachine:/:execution:}:$RUN"
   aws stepfunctions describe-execution --query status --output text \
     --execution-arn "${INGEST_SM/:stateMachine:/:execution:}:gitlab-$RUN"
   ```

   **Worked when:** both lines print `SUCCEEDED`. `RUNNING` means wait. `ExecutionDoesNotExist` for IngestSource
   while ExportSource runs also means wait. `FAILED` means stop and read [RUNBOOK.md](RUNBOOK.md).

3. Repeat for Confluence with a new run name.

   ```bash
   RUN="manual-$(date -u +%Y%m%dT%H%M%SZ)"
   aws stepfunctions start-execution --state-machine-arn "$EXPORT_SM" \
     --name "$RUN" --input '{"source":"confluence"}'
   aws stepfunctions describe-execution --query status --output text \
     --execution-arn "${EXPORT_SM/:stateMachine:/:execution:}:$RUN"
   aws stepfunctions describe-execution --query status --output text \
     --execution-arn "${INGEST_SM/:stateMachine:/:execution:}:confluence-$RUN"
   ```

   **Worked when:** both describe commands print `SUCCEEDED`, after a short wait.

## 5. If the deploy fails with "Cannot update export ... in use by RagRetrievalStack"

`RagRetrievalStack` reads a `RagIngestionStack` resource that the deploy replaces. CloudFormation refuses and rolls back.
The fix, for a dev account only: check the Spend stop, delete `RagRetrievalStack`, and deploy again with the same `CTX`.
Follow the 3 steps in
[If step 6 fails with "Cannot update export ... in use by RagRetrievalStack"](deploy-dev-from-a-laptop.md#if-step-6-fails-with-cannot-update-export-in-use-by-ragretrievalstack).
The deploy then creates a new API URL: update `RAG_BASE_URL` and the Bruno `baseUrl`.

## 6. Go back to no source

1. Set `CTX` with the anomaly monitor only.

   ```bash
   CTX=(
     --context anomalyMonitorArn=$(aws ce get-anomaly-monitors \
       --query "AnomalyMonitors[?MonitorType=='DIMENSIONAL'].MonitorArn | [0]" --output text)
   )
   print -l -- $CTX
   ```

   **Worked when:** the output has 1 `anomalyMonitorArn` line and no source setting.

2. Preview, then deploy. This destroys the 2 sync machines.

   ```bash
   ./scripts/deploy-dev.sh $CTX
   ./scripts/deploy-dev.sh --deploy $CTX
   ```

   **Worked when:** `aws stepfunctions list-state-machines --query "stateMachines[].name" --output text` lists no ExportSource or IngestSource machine.
