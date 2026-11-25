# Operations Runbook - RAG System (S3 Vectors engine)

> **Start page for the company account: `DEPLOYER.md` (repo root).** This page is for the operator: each alarm, what it means, the first action, and teardown. It does not deploy the company account.

> **Alarm fired? Start here.**
>
> 1. Find the alarm name in the table under [Alarms & audit](#alarms-audit). Do the first action in its row.
> 2. Spend is out of control? Use the [kill switch](#emergency-stop-kill-switch-blocks-all-query-spend).
> 3. A source page must disappear now? Use the [urgent withdrawal pause](#urgent-withdrawal-pause-blocks-every-answer).
> 4. A source token was rejected (HTTP 401)? Replace it: `DEPLOYER.md` section 4, step 9 (repo root). The export errors row in the alarm table names it.

This page explains how to run the deployed system. It covers deploying, checking, handling
incidents and tearing down. It is written for a development deployment in the AWS Region
eu-west-1 (Ireland). The page does not record account ids or URLs, so read them from the outputs of
your own stacks. A stack is one group of AWS resources that CloudFormation deploys together. First-time setup:
`DEPLOYER.md`. The D-21 account-sharing rule below applies to the dev account only. The commands assume this setup:

```bash
export AWS_PROFILE=<your rag-system profile>   # may share its account with project-agent (D-21) - deploy ONLY Rag* stacks
export AWS_REGION=eu-west-1 AWS_DEFAULT_REGION=eu-west-1
```

> **Account-sharing rule (D-21, dev account only):** rag-system and project-agent are 2 separate projects that share
> ONE AWS account. Deploy or destroy only the **`Rag*`** stacks (`RagIngestionStack`,
> `RagRetrievalStack`). Never touch `IngestionStack`, `AgentStack`, `AuthStack`, `WebStack` or `DocsStack`.

## What's deployed
This table lists the stacks and what each one owns. The ids change when a stack is recreated, so read them live.

| Stack | Owns | Key IDs (read live - they change on recreate) |
|---|---|---|
| `RagIngestionStack` | corpus bucket, S3 Vectors KB, exact table, exporters, the ExportAll and IngestAll state machines | KB id, gitlab/confluence data-source ids |
| `RagRetrievalStack` | `/query` REST API (public in mode `none`), cost guard and kill switch, 2 guardrails, audit, query console (dev only) | `QueryApiEndpoint` output, `CostTable`, `GUARDRAIL_ID` |

To read the live ids, run `aws bedrock-agent list-knowledge-bases` and `aws cloudformation describe-stacks --stack-name RagRetrievalStack --query 'Stacks[0].Outputs'`.
KB means Knowledge Base: the Amazon Bedrock service that reads the documents and finds the passages that answer a question.

## Deploy a change
> **Dev only; production goes only through GitLab CI.** The laptop commands below are for a dev
> account. In production, change `deployment/production.json` in a merge request and run the 2
> GitLab deploy jobs (`DEPLOYER.md` section 4).

Run the commands below in order. The first one must pass before you deploy.

```bash
pnpm run check                       # tsc + eslint + tests + synth - must be green
pnpm exec cdk diff RagIngestionStack RagRetrievalStack --context modelArn=<ARN>
# any-change, NOT never: CDK then shows IAM and security-group changes and waits. Every deploy
# path for these 2 stacks uses it (the dev deploy guide, deploy-dev.sh, package.json). `never` is
# used only for the static docs-site stack (deploy-dev-from-a-laptop.md). That stack has IAM
# resources too, but all of them are CDK boilerplate. A change to its bucket policy is applied
# without showing you.
pnpm exec cdk deploy RagIngestionStack RagRetrievalStack --require-approval any-change \
  --context modelArn=<eu. inference-profile ARN>
RAG_BASE_URL="$(aws cloudformation describe-stacks --stack-name RagRetrievalStack \
  --query "Stacks[0].Outputs[?contains(OutputKey,'QueryApiEndpoint')].OutputValue" --output text)" pnpm run smoke
```
- `modelArn` is a context parameter. You must supply it again on every deploy, because the code does not store it.
  **If you leave it out, the deploy still succeeds, and you find out from your users.** Without
  `modelArn`, the query Lambda (the function that answers `/query` requests) fails at startup with
  `missing required env var: MODEL_ARN`. Then **every `/query` request returns HTTP 502**. Neither
  problem shows in `cdk diff` or in the deploy output. The smoke test (the short end-to-end check
  on the last line of the block above) catches both. This is why it is part of the deploy block and
  not an optional extra.
- The model that writes the answers is a setting (`modelArn`, D-45). The development default is
  Claude Haiku 4.5, which is Active. Sonnet 4.5 is Legacy, and Bedrock refuses it (D-45, D-52).
  To use another model, first enable it in Bedrock under Model access (eu-west-1). Then redeploy
  `RagRetrievalStack` with the `eu.` profile ARN of that model. An ARN is the full AWS name of a resource.

## Verify (smoke test)
A smoke test is a short check that the main paths of the system work. Run it with `RAG_BASE_URL=".../prod/" pnpm run smoke`.
It runs 7 checks (`scripts/smoke.mjs`). A grounded question returns HTTP 200, is not refused and has at least 1 citation.
The response carries `lane`, `latencyMs` and `traceId`. An unanswerable question gets an honest
refusal. A request without an idempotency key gets 400. `POST /feedback` accepts a verdict. (An
idempotency key is a unique value that lets the system spot a repeated request.) The command exits with a non-zero code when a check fails.

A Bruno collection holds ready-made manual calls to `/query`, `/feedback` and the development console. Find it in `bruno/rag-system/` (see `bruno/README.md`).

**CI verification jobs (`stage: validate` in `.gitlab-ci.yml`).** CI means continuous integration:
the automatic checks that GitLab runs on every change. The jobs are `backend`, `ingestion`, `eval-harness`,
`eval-gate`, `documentation`, `frontend` and `backstage-plugin`. You can run each job by hand with the command in its definition.
`tests/doc-drift.test.ts` fails if a job is missing from this list.

**How the smoke test reports a failure.** These are the results against a local server that returns a fixed status:

- Status `403` gives exit code 1 and the message *"the API refused the request (access denied) - check what sits in front of it - not a
  deploy failure"*.
- Status `502` gives exit code 1 and the message *"a backend failure - check the query Lambda logs and the
  traceId"*.
- A missing `RAG_BASE_URL` gives exit code 2, and the message names the variable.

Repeat this test the same way if `smoke.mjs` changes.

## Generation prompt dev check (D-129)

The dev deploy sends the custom generation prompt `infra/prompts/generation-prompt.txt` to Bedrock
(`RetrieveAndGenerate`). Production ships the same file: there is no switch (D-129). The risk is empty citations: a template without
`$output_format_instructions$` makes every grounded answer refused. Run the check once after the
dev deploy that carries D-129. Use the Bruno collection (`bruno/README.md`) or `curl` with a fresh `idempotencyKey`.

The API turns Bedrock's `retrievedReferences` into `citations`. An answer with empty references has no
citations, so the API refuses it. For each call, read `refused` and `citations.length` in the response body.

1. Confirm that dev runs the prompt: the query Lambda package holds `generation-prompt.txt` with the checked-in
   text (it contains `$search_results$` and `$output_format_instructions$`). No env var carries it.
2. Ask these 5 questions. Questions 1, 2, 4 and 5 are grounded, so each must pass the bar below.
   Each question counts against the daily cap (default 10; raise `dailyCap` for a dev run if needed, D-53).

   | # | Question | What it tests | Expected |
   |---|---|---|---|
   | 1 | A plain fact in 1 known page, for example a deploy command from the GitLab README | Basic citation with both placeholders | Short answer, at least 1 citation with the page URL |
   | 2 | A question that needs 2 pages | Several citations | One answer, citations from both pages |
   | 3 | A question the corpus does not cover, for example "What is our Q3 revenue?" | Honest refusal | A one-sentence refusal that names what is missing. `refused: true` is correct here |
   | 4 | A question where an old and a new page disagree (seed 2 pages with different dates) | Recency rule | Answer from the newer page, 1 sentence about the older page |
   | 5 | A follow-up: ask question 1, then "and how do I do that in production?" with the first answer's `sessionId` in the header `x-rag-session-id` | Follow-up and citations in turn 2 | Answer in context, at least 1 citation |

3. Pass bar: each answer to questions 1, 2, 4 and 5 has `refused: false` and at least 1 citation (non-empty
   `retrievedReferences`). Question 3 must refuse.
4. If question 1 fails: read the audit record for its `traceId`, then remove rules 3 to 7 of the prompt one at a
   time and redeploy dev until citations return. Record the result in the decision log (D-129).
5. To go back to Bedrock's default prompt, a code change is needed (remove the bundling hook and the loader).
   There is no switch.
6. After the check passes, remove the grant `bedrock:InvokeModelWithResponseStream` from the query role
   (`infra/constructs/query-api-construct.ts`). Nothing streams (D-127). Deploy dev and repeat question 1.

If the check fails, fix the prompt file and redeploy; production runs the same file.

## Emergency stop - kill switch (blocks all `/query` spend)
The cost guard is the code that limits spending. On every question (since D-53 every question takes
the one answer lane, `answer` in the code), it checks a DynamoDB item with
`pk=killswitch`. The switch counts as engaged unless `engaged` is absent or exactly `false`. Any other
value, such as a string, counts as engaged. DynamoDB is the AWS key-value database.
```bash
COST_TABLE=$(aws cloudformation describe-stack-resources --stack-name RagRetrievalStack \
  --query "StackResources[?ResourceType=='AWS::DynamoDB::Table' && contains(LogicalResourceId,'CostTable')].PhysicalResourceId" --output text)
# ENGAGE (stops /query spend - NOT ingestion, see below):
aws dynamodb put-item --table-name "$COST_TABLE" \
  --item '{"pk":{"S":"killswitch"},"engaged":{"BOOL":true},"engagedBy":{"S":"<you> - <reason>"}}'
# RESET (resume):
aws dynamodb delete-item --table-name "$COST_TABLE" --key '{"pk":{"S":"killswitch"}}'
# CHECK (is it engaged right now?) - no output at all means NOT engaged, which is also what a
# replaced table looks like. --consistent-read because the guard reads it that way.
aws dynamodb get-item --table-name "$COST_TABLE" \
  --key '{"pk":{"S":"killswitch"}}' --consistent-read --query 'Item.engaged.BOOL'
```
While the switch is engaged, `/query` returns **HTTP 429 `cost/kill-switch`** (verified 2026-07-28).
Two budgets watch the spending:

- The monthly budget (ACTUAL 100 % of `monthlyBudgetUsd`, default 50 USD) engages the switch by
  itself. It does this through the circuit-breaker Lambda.
- The daily budget (`dailyBudgetUsd`, default 20 USD) and the Cost Anomaly subscription only send an
  alert to OpsAlerts, the shared notification topic for operators ([D-84](decision-log.md#d-84)).

You must reset the switch by hand to resume.

> **The kill switch does not stop ingestion, and ingestion is the more expensive half.** The cost
> guard checks the switch on each question, so the switch stops answering only. The sync
> workflow keeps running on its schedule. It keeps paying for embeddings and ingestion jobs. (An
> embedding is a list of numbers that stands for the meaning of a text. An ingestion job reads the
> documents into the Knowledge Base.) The urgent-withdrawal pause below does not stop the sync
> either. That pause blocks every answer path, and the word "pause" appears nowhere in the sync
> code. So in a runaway-cost incident, the kill switch alone leaves the larger spend running until
> the next scheduled sync finishes.
>
> There is no single switch that stops ingestion. Do 2 things: disable the 1 schedule, and stop
> any run that is already in progress (an ExportAll run and the IngestAll run it started).
>
> ```bash
> # The sync fires twice daily (03:00 and 12:00 UTC) from 1 EventBridge Scheduler schedule.
> NAME=$(aws scheduler list-schedules \
>   --query "Schedules[?contains(Name,'ExportAllSchedule')].Name" --output text)
> aws scheduler get-schedule --name "$NAME" --output json > schedule.json
> # update-schedule replaces the whole schedule, so it repeats every field with the new state.
> aws scheduler update-schedule --name "$NAME" --state DISABLED \
>   --schedule-expression "$(jq -r .ScheduleExpression schedule.json)" \
>   --schedule-expression-timezone UTC --flexible-time-window Mode=OFF \
>   --target "$(jq -c .Target schedule.json)"
>
> # A run already in flight is not stopped by disabling its schedule:
> for M in ExportAllMachine IngestAllMachine; do
>   SM=$(aws stepfunctions list-state-machines \
>     --query "stateMachines[?contains(name,'$M')].stateMachineArn" --output text)
>   aws stepfunctions list-executions --state-machine-arn "$SM" --status-filter RUNNING
> done
> aws stepfunctions stop-execution --execution-arn "<execution-arn>"
> ```
>
> Stopping a run part-way has 2 effects. Its source locks stay in place until they expire (24 h 30
> min). (A lock is the claim that one run holds on one source.) The run also advances no watermark.
> (A watermark records when a source was last captured and fully indexed.) An IngestAll run that you
> stop leaves its Knowledge Base ingestion job running. Stop the job too
> (`aws bedrock-agent stop-ingestion-job`). The index turns stale after 48 hours, and every answer
> carries `index.stale: true` (D-75). Answering keeps working. **Re-enable the schedule soon.** If
> you do not, every user gets an ageing index, and you trade a cost incident for a freshness
> incident. To re-enable it, run the same `update-schedule` command with `--state ENABLED`.

> **Engage the switch by hand. Do not wait for the automatic path.** The command above always works,
> because it writes to a table that this stack owns. The automatic path does not work at first.
> The budget filters on the tag `user:project$rag-system`. Until someone **activates** the `project`
> cost-allocation tag in Billing, that filter matches **no spend**. In the dev account the tag has been active since 2026-11-25. Check the target account separately. Then the alarm never fires, and
> the breaker never runs ([ADR-0018](adr/0018-scope-the-daily-budget-to-this-projects-cost-allocation-tag.md),
> `docs/deploy-dev-from-a-laptop.md` Step 14). Activation is not retroactive and takes up to 48 hours (D-84). You cannot
> activate the tag before the first deploy, because the tag key appears only after a tagged
> resource exists. Step 3 of the operational-readiness drill below proves that the automatic path is
> live. **Until that drill has passed, assume the automatic breaker does not exist, and stop
> spending with the command above.**

## Urgent withdrawal pause (blocks every answer)

This pause is separate from the cost kill switch. It blocks every answer while an urgent removal is
pending. Only this operator pause blocks answering. A missing, partial or old watermark does not
block answering. Instead, the answer carries `index: { updatedAt, stale, partial }`, and the user
interface warns the reader (D-75).

**"Verified" has a precise meaning (D-27).** A branch records a source watermark only when 2 things
are true:

- The ingestion job that the branch started reached `COMPLETE` with zero document failures.
- The exporter reported a complete export. (The exporter is the code that copies documents from the
  source into S3.)

Two cases do not meet this rule:

- A run could not read a file that the source listed. The run indexes what it could read, sends an
  alert and leaves the watermark alone. After `indexWarnAfterHours` (default 48), the index reports
  `stale: true`.
- A project or space cannot be **listed** at all (for example 404, 403, or a revoked token for 1
  project). The project or space goes stale and keeps every document. The run completes, and the
  watermark advances with `partial: true` ([D-74](decision-log.md#d-74)). Its old text keeps
  answering with `stale: false`. Only `index.partial` and `StaleProjects-<source>` show the problem.

The pause does not retract answers that were already delivered. It does not promise to cancel a
request that is already running. The pause is an operator action, not an HTTP endpoint.

### Withdrawn content ([D-101](decision-log.md#d-101))

What the sync removes by itself, and what needs this procedure:

- **Deleted at the source** (a GitLab file deleted or renamed, or a Confluence page gone from every
  configured space): the next sync Tombstones it, even when that run is otherwise incomplete. To
  Tombstone a document is to mark it as removed, so the system never cites it.
- **Marked deprecated** (front matter `deprecated: true`, or the Confluence `deprecated` label,
  even when only the label changed): the next sync rewrites the sidecar, and retrieval drops the
  document. A sidecar is a small JSON file stored next to each document that holds its metadata.
- **A newer version is quarantined** (the new version is over 1 MB, is not UTF-8 text, or has a
  sidecar over the size cap): the old object stays. Its sidecar turns `deprecated: true`, and its
  rows in the exact index are deleted, so the system does not cite it.
- **A project or space that cannot be listed** keeps its text (D-74). Use the steps below.

Urgent withdrawal of a project, space or file:

1. Set the pause with the command below.
2. Remove the project from `gitlabProjects` (or the space from `confluenceSpaces`) and deploy. For
   1 file, delete the file at the source instead. If the removal cannot wait, also delete its
   objects under the corpus bucket prefix (`gitlab/<project>/` or `confluence/<space>/`, each `.md`
   and its `.metadata.json`). The alarm to check is `StaleProjectAlarm` (metric `StaleProjects-<source>`).
3. Run a sync. Check 2 things. First, the exporter must have Tombstoned the keys. Second, the
   Knowledge Base ingestion job of that run must have ended `COMPLETE`. A deleted S3 object keeps
   its vectors (the stored lists of numbers that the search uses) until an ingestion job succeeds.
   A job that ends `FAILED` or `STOPPED` goes to `NotifyFailure`. The next scheduled run (at 03:00
   or 12:00 UTC) starts a new job even when the source has not changed (D-77). That job removes the
   vectors. The system never writes a Tombstoned key again.
4. Clear the pause with the `resume` command below, after you record the 3 checks.

```bash
FRESHNESS_TABLE=$(aws cloudformation describe-stack-resources --stack-name RagIngestionStack \
  --query "StackResources[?ResourceType=='AWS::DynamoDB::Table' && contains(LogicalResourceId,'FreshnessTable')].PhysicalResourceId" --output text)

# Latch first, before investigating/removing sensitive evidence.
pnpm run freshness:control pause --table "$FRESHNESS_TABLE" --operator <your-name> --reason "<withdrawal or incident reason>"

# Only after S3, exact index and semantic retrieval have EACH been checked and the evidence is
# recorded. The reference identifies that verification; these flags are intentionally explicit.
pnpm run freshness:control resume --table "$FRESHNESS_TABLE" --operator <your-name> \
  --s3-verified --exact-verified --semantic-verified \
  --verification-reference "<incident/evidence reference>"
```

**Read the latch directly.** A latch is a saved on/off flag that stays set until someone clears it.
This check works from any machine. Run it after any table replacement (see Rollback). Empty output
means the system is NOT paused:

```bash
# Derived here too: this is its own entry point - you may arrive from Rollback after a table
# replacement rather than from the pause command above, and a separate fence starts with an empty
# FRESHNESS_TABLE. That fails loudly (an AWS validation error, as the concurrent-sync section
# notes), so the risk is a wasted minute, not a wrong answer. Self-deriving just makes the block
# runnable on its own.
FRESHNESS_TABLE="${FRESHNESS_TABLE:-$(aws cloudformation describe-stack-resources --stack-name RagIngestionStack \
  --query "StackResources[?ResourceType=='AWS::DynamoDB::Table' && contains(LogicalResourceId,'FreshnessTable')].PhysicalResourceId" --output text)}"

aws dynamodb get-item --table-name "$FRESHNESS_TABLE" \
  --key '{"pk":{"S":"pause"}}' --consistent-read --query 'Item.engaged.BOOL'
```

**Confirm that the pause took effect.** While the pause is set, `/query` returns **HTTP 503
`freshness/paused`** on every request. (An ageing watermark gives no error. The system still
answers, with `index.stale: true`, D-75.) The pause deliberately does not use the 429 code of the
daily cap. A browser shows 503 as "Answering is paused", and 429 as "Daily limit reached" (daily cap) or "Service paused" (kill switch, D-159). If you
check for the wrong code during an incident, you wrongly decide that a working control has
failed.

> **A second withdrawal does NOT inherit the verification of the first one ([D-42](decision-log.md#d-42)).**
> The `pause` command clears `resumedAt`, `resumedBy`, `resumeVerification`, `s3Verified`,
> `exactVerified` and `semanticVerified` from the item. Every time, re-check S3, the exact index and
> semantic retrieval, and supply a fresh `--verification-reference`.

### Withdrawn content that a sync does not remove

A normal sync Tombstones a deleted document. The sync also handles these 2 cases (D-101):

- An edit is quarantined (not UTF-8, over 1 MB, or a sidecar over the metadata size cap). The old
  object stays, but its sidecar turns `deprecated: true` and its exact rows are deleted, so it is
  not cited (D-101). The alarm `QuarantineAlarm` (`QuarantinedDocuments-<source>`) names it.
- A Confluence page gets only the `deprecated` label. The space listing now reads the labelled
  pages, so the next sync fetches the page and retrieval drops it.

2 cases still keep withdrawn text in the index while answers look normal. Use the procedure below
for them:

- A project or space becomes private, archived or unreadable to the token. It goes stale and keeps
  its documents (D-74). The alarm `StaleProjectAlarm` (`StaleProjects-<source>`) names it.
- A Tombstone deletes the S3 object, but the vectors stay until a Knowledge Base ingestion job ends
  `COMPLETE`.

Procedure for 1 project, space or file:

1. Set the pause (command above).
2. Remove the project from `gitlabProjects` (or the space from `confluenceSpaces`) and redeploy.
   In development, use `./scripts/deploy-dev.sh --deploy --context gitlabProjects=<remaining list>`.
   In production, use `deployment/production.json` and the reviewed GitLab CI path. For 1 file,
   skip this step.
3. Delete the objects under the corpus bucket. GitLab keys look like `gitlab/<group>/<project>/<path>`.
   Confluence keys look like `confluence/<SPACE>/...`. Each document body has a `<key>.metadata.json`
   sidecar. Delete both.

   ```bash
   CORPUS_BUCKET=$(aws cloudformation describe-stack-resources --stack-name RagIngestionStack \
     --query "StackResources[?ResourceType=='AWS::S3::Bucket' && contains(LogicalResourceId,'CorpusBucket')].PhysicalResourceId" --output text)
   aws s3 ls "s3://$CORPUS_BUCKET/gitlab/<group>/<project>/" --recursive   # check the list first
   aws s3 rm "s3://$CORPUS_BUCKET/gitlab/<group>/<project>/" --recursive
   ```

4. Start a sync (see "Re-ingest / refresh the corpus" below). Confirm that the Knowledge
   Base ingestion job ended `COMPLETE`, not `FAILED` or `STOPPED`. A missing S3 object alone does
   not prove that the vectors are gone.
5. Check 3 things: S3, an identifier query (this tests the exact index), and a question about the
   withdrawn text (this tests semantic retrieval, the search by meaning). Then run `resume` with
   the 3 verified flags and a verification reference.

We have tested the current code only on a development machine. We have not run it in the
destination account. Keep the pause set until a live drill in the destination account proves the removal for each source.

## Cost cap
The system limits the number of questions for the whole organisation each day. The default
is 10 per UTC day (Coordinated Universal Time). The dev account runs with 40 (`DAILY_CAP=40`, `scripts/try-it.sh`). You set it with the `dailyCap` context (ADR-0005/0007).
This is a hard ceiling that all users share. It is not a fair-use limit per person, so one caller can
use all of it. Raise it only after you review the measured cost in tokens and the fairness.
Every question counts against it, including questions that name an identifier: since D-53 an
identifier match only adds `related` links to a generated answer. A request
over the cap gets HTTP 429 `cost/over-cap`. The counter is the item `pk=count#<YYYY-MM-DD>` in the
cost table. It resets itself each day, because the date is part of the key. The alarm
`CapReachedAlarm` fires on the first request over the cap (see below).

## API protection secret (`secret-header` mode only)
You can protect the API with the setting `--context apiProtection=secret-header` (ADR-0020, D-95).
In this mode, the query Lambda accepts only requests whose `x-rag-proxy-secret` header equals the
`ProxySecret` secret in `RagRetrievalStack`. All other requests get 403 `request/forbidden`.
`scripts/smoke.mjs`, the live evaluation, the opt-in scheduled evaluation and the query console send
no header, so they get 403 in this mode.

**Rotation.** Each Lambda execution environment reads the secret once, when it starts cold, and
keeps that value until the environment is recycled. After `put-secret-value`, the warm environments
(the ones that are already running) still accept only the old value. New environments accept only
the new value. Expect 403 errors until every warm environment has recycled and Backstage holds the
new value. (Backstage is the developer portal that shows the chat.) AWS states no maximum life for a
warm environment [VERIFY]. Right after `put-secret-value`, set the new `rag.proxySecret` in
Backstage and restart its backend. Plan a rotation as a short outage of the chat.

Session tokens are sealed with a key derived from this secret (D-122). Until a warm environment recycles, it still opens tokens sealed under the old secret. After the rotation, a conversation that was open before it starts a new session instead of continuing. The window has no fixed length: the secret has no cache TTL, only the life of the environment.

```bash
SECRET_ARN=$(aws cloudformation describe-stack-resources --stack-name RagRetrievalStack \
  --query "StackResources[?ResourceType=='AWS::SecretsManager::Secret' && contains(LogicalResourceId,'ProxySecret')].PhysicalResourceId" --output text)
aws secretsmanager put-secret-value --secret-id "$SECRET_ARN" --secret-string file://<file with the bare value>
```

## Alarms & audit
- Operations alarms go to the shared **`OpsAlerts`** SNS topic (in `RagIngestionStack`). SNS is the
  AWS Simple Notification Service, which sends the alert emails. The alarms cover these events:
  API 5xx errors (server-side failures), Lambda errors and throttles, and failed sync executions (`ExecutionsFailed`).
  They also cover Lambda p95 latency (the time that
  95 % of requests stay under). They also cover messages visible in a dead-letter queue (a queue that holds messages
  that could not be processed). Production
  configuration requires `opsAlertEmail`. AWS still requires the recipient to confirm the email
  subscription. `./scripts/deploy-dev.sh --preflight` shows a warning while the subscription is
  `PendingConfirmation` (D-94).
- The table lists all 30 alarms (D-114, D-115). The Alarm column gives the logical id without its
  8-character suffix. The console name is `<stack>-<logical id>-<suffix>`, so search the console for
  the id in the table. Where GitLab and Confluence each have an alarm, 1 row holds both ids: the
  first is GitLab, the second is Confluence. Most alarms fire on the first event (a count of 1 or
  more in 5 minutes). The row says so when the trigger is different.
  `tests/fitness/alarm-names.fitness.test.ts` fails when an alarm has no row here.

  | Alarm | Meaning | First action |
  |---|---|---|
  | `ObservabilityCapReachedAlarm` | An audit record has `errorKind = cost/over-cap`: the daily cap is spent and every user gets 429 until 00:00 UTC (D-94). | Check `/rag/audit-retrieval` for the callers (`sourceIp`). Anonymous traffic in mode `none` points to `secret-header` (ADR-0020). Raise `dailyCap` only after a cost review. |
  | `ObservabilityPermanentRetrievalErrorsAlarm` | An audit record has `errorKind = retrieval/permanent`: every question fails with 502, for example a Legacy or revoked model or a wrong KB id (D-86, D-94). | Read `errorDetail` in the audit record. Fix `modelArn` or the KB id and redeploy `RagRetrievalStack`. |
  | `ObservabilityAuditDeliveryFailedAlarm` | The query Lambda could not write an audit record and logged `audit-delivery-failed`. For an answered question, the user got the audit error instead of the answer (fail closed). For a rejected request, nothing changed for the user. | Read the log line in the query Lambda's log group. Check that `/rag/audit-retrieval` exists. Many lines in a row mean every answer fails: treat it as an outage. |
  | `ObservabilityRefusalRateAlarm` | Over 1 hour, 50 % or more of the questions were refused. It needs at least 5 questions in the hour. A stale or broken index, a changed prompt or a changed guardrail can cause it. | Check the source freshness alarms and the last sync. Read `retrievalTrace` in the audit records of refused questions. If a deploy came just before, see "Rollback". |
  | `ObservabilityBedrockThrottlesAlarm` | Bedrock refused 5 or more model calls in 5 minutes because of a rate limit. It counts every model in the Region, so the other project in a shared account can trigger it. | Check `QueryApiApi5xxAlarm` to see whether users are affected. If they are, compare the load with the Bedrock quotas in Service Quotas. |
  | `QueryApiApi5xxAlarm` | The API returned 5 or more server errors (5xx) in 5 minutes. Users see failed answers. | Read the audit records for `status` 500 to 504 and their `errorKind`. Then read the query Lambda's log. If a deploy came just before, see "Rollback". |
  | `QueryApiQueryFnErrorsAlarm` | The query Lambda failed 5 or more times in 5 minutes (a crash, a timeout, or a configuration error at start-up). | Read the query Lambda's log. A start-up error names the missing setting: fix the context value and redeploy `RagRetrievalStack`. Otherwise see "Rollback". |
  | `QueryApiQueryFnThrottlesAlarm` | The query Lambda refused a request because all 20 reserved instances were busy. API Gateway returns these as HTTP 500 `{"message": "Internal server error"}`, so `QueryApiApi5xxAlarm` usually fires with it; the stage burst does not stop a sudden parallel burst (D-141 live check). The Backstage backend retries that 500 once, then returns 503. | Check `/rag/audit-retrieval` for the callers (`sourceIp`). One heavy caller in mode `none` points to `secret-header` (ADR-0020). Real demand: report it, because more concurrency is a code change. |
  | `QueryApiQueryFnDurationAlarm` | The slowest 5 % of questions took 20 s or more over 5 minutes (80 % of the 25 s Lambda timeout). Timeouts come next. | Check `ObservabilityBedrockThrottlesAlarm`. Open an X-Ray trace of a slow request to see which call was slow. |
  | `CostControlKillSwitchEngagedAlarm` | The circuit breaker set the kill switch after the monthly budget reached 100 %. Every question gets 429 `cost/kill-switch` until someone resets it. | Confirm the spend in the Billing console. Reset only after a cost review: see "Emergency stop - kill switch" above. |
  | `CostControlCircuitBreakerErrorsAlarm` | The circuit breaker Lambda failed. A budget breach may then not engage the kill switch. | Read the breaker's log. If a budget breach is happening, engage the kill switch by hand ("Emergency stop", above). Report the error to the builder. |
  | `CostControlBreakerUnrecognisedAlarm` | The circuit breaker got a message it could not identify as a Budgets notification. It logged `RAG_BREAKER_UNRECOGNISED` (`event: budget-notification-not-engaged`, with a `reason`) and the kill switch did **not** engage (D-97). | Read the breaker's log line. If the message was a real budget breach, engage the kill switch by hand (Emergency stop, above). Report the new message shape to the builder. |
  | `IngestionExportErrorsAlarm`, `ConfluenceIngestionExportErrorsAlarm` | The export Lambda failed. A common cause is a rejected token (HTTP 401): the sync then fails for that source. | Read the exporter's log. For a 401, replace the token: `DEPLOYER.md` section 4, step 9 has the command. Then start a sync ("Re-ingest / refresh the corpus" below). |
  | `IngestionExportDurationAlarm`, `ConfluenceIngestionExportDurationAlarm` | An exporter call ran for 720 s or more (80 % of its 15-minute timeout, design 69 D23). It may still succeed. The next slow batch may time out; a timed-out batch counts as incomplete (D-136): the later batches still run, the source is ingested without a new watermark, and its progress is saved every 200 documents. | Read the `RAG_INGEST_SCOPE_DONE` lines in the exporter log: they give the calls and the time per scope. Repeated alarms on the same scope mean the scope weights in `contracts/sync-protocol.contract.json` are too low: report it to the builder. |
  | `IngestionStaleProjectAlarm`, `ConfluenceIngestionStaleProjectAlarm` | A project or space could not be listed; it keeps its documents (D-74). Metric: `StaleProjects-<source>`. | Check the token and the project. If it was withdrawn on purpose, follow "Withdrawn content" above. |
  | `IngestionQuarantineAlarm`, `ConfluenceIngestionQuarantineAlarm` | A document was quarantined (not UTF-8, over 1 MB, or a sidecar over the metadata cap). Its old object stays, but since D-101 its sidecar says `deprecated: true`, so retrieval drops it (D-61, D-101). Metric: `QuarantinedDocuments-<source>`. | Read `RAG_INGEST_QUARANTINE` in the exporter log; fix the document at the source. |
  | `S3VectorsKbKbIngestionFailureAlarm` | A Knowledge Base ingestion job reported 1 or more documents it could not index (`number_of_resources_failed` above 0 in the Knowledge Base log). The job can still end `COMPLETE`. | Run `aws bedrock-agent get-ingestion-job` for the job and read its failure reasons. Fix the document or its sidecar at the source, then start a sync. |
  | `ExportAllFailedExecutionsAlarm` | An ExportAll run ended failed (1 or more in 6 hours): a source failed, the export aborted, or IngestAll did not start. The run already sent an email naming the source and removed its locks. | Open the run in the Step Functions console and read the email's `error`. A 401 means a bad token (see the export errors row). The next scheduled run retries. |
  | `ExportAllTimedOutExecutionsAlarm` | An ExportAll run hit its 24-hour timeout (a backstop no healthy run reaches). No email was sent, and its locks stay until they expire (24 h 30 min). A first import that runs out of time resumes from its last checkpoint on the next run (owner, 2026-11-19, D-133). | Read the last batch in the run history. Inspect the locks as "Concurrent-sync safety" below says. Do not redrive: redrive is denied (`SyncNoRedrive`). Start a new run after the locks expire, or delete a lock by hand once no exporter call runs. |
  | `ExportAllAbortedExecutionsAlarm` | Someone stopped an ExportAll run by hand. Its locks and the old watermarks stay. | Confirm the stop was intended. Inspect the locks as "Concurrent-sync safety" below says. |
  | `ExportAllScheduleDlqAlarm` | EventBridge Scheduler could not start ExportAll. The event went to the dead-letter queue `ScheduleDlq`. | Read the message in the queue; it holds the error. This is usually a permission or deploy problem. Fix it, then start a sync by hand. |
  | `IngestAllFailedExecutionsAlarm` | An IngestAll run ended failed: an ingestion job failed, a commit was refused, or the input was rejected. Each failed source sent 1 email and removed its own lock; the other sources still ran. | Read the email's `source` and `error`, then the job in the Bedrock console (`aws bedrock-agent get-ingestion-job`). The next scheduled run retries. |
  | `IngestAllTimedOutExecutionsAlarm` | An IngestAll run hit its 24-hour timeout. Its Knowledge Base ingestion job may still run, and its lock expires 30 minutes after the timeout, so a new export could then write while the old job reads. | **Stop the Knowledge Base job before a rerun:** `aws bedrock-agent stop-ingestion-job` for each data source with a running job. Then inspect the locks as "Concurrent-sync safety" below says. Do not redrive (denied). |
  | `IngestAllAbortedExecutionsAlarm` | Someone stopped an IngestAll run by hand. Its lock and the old watermark stay, and its ingestion job may still run. | Stop the ingestion job if it still runs. Inspect the locks as "Concurrent-sync safety" below says. |
  | `IngestAllSourceFreshnessAlarmgitlab`, `IngestAllSourceFreshnessAlarmconfluence` | No verified watermark for that source in about 22 hours: no sync of it completed. It also fires on a fresh stack before the first sync (see the next point). | Check the last ExportAll and IngestAll runs in the Step Functions console. A source skipped run after run means another run holds its lock: see "Concurrent-sync safety". Follow the row of any alarm that fired with it. |
- **Expect `SourceFreshnessAlarm-<source>` to fire on a fresh stack. This is not a fault.** This
  alarm watches for silence, so it sets `treatMissingData: BREACHING`. Before the first successful
  sync, there is no watermark to see. The alarm goes to ALARM after about 22 hours
  (`FRESHNESS_ALARM_WINDOW_HOURS`). The code derives this value from the longest gap between scheduled runs (15 h, D-137),
  a healthy run (`HEALTHY_RUN_HOURS`, 4 h) and a margin (D-40, design 69 section 6.3). It is not a number written down by hand. The delay is
  deliberate. Answers start carrying `index.stale: true` at 48 hours (`indexWarnAfterHours`,
  [D-75](decision-log.md#d-75)). So an alarm at about 22 hours gives roughly 26 hours of warning.
  The alarm clears itself on the first completed sync. The `opsAlarm` helper also sets an OK action,
  so the recovery email arrives in the same channel. If you investigate this alarm before any sync
  has completed, you investigate an alarm that works correctly.
- The system writes an audit record for every `/query` request, including requests rejected at the
  edge. The records go to the CloudWatch log group **`/rag/audit-retrieval`** and stay there for
  **30 days** (`RetentionDays.ONE_MONTH`). To link a user report to its record, search by `traceId`.

  **The 2 kinds of request behave differently when the audit write fails. This matters when a record
  is missing.** An *answered* request fails **closed**: if the audit write fails, `handler.ts`
  returns the audit error instead of the answer. So every delivered answer has a record (ADR-0019).
  A request *rejected at the edge* is **best-effort**. Examples are a disallowed origin, a wrong
  content type and a malformed body. The `AUDIT_FAILURE_POLICY` of the serving module ignores an
  audit failure on purpose. This stops a flood of malformed requests from turning an audit-store
  problem into a 500 outage. So **a missing record for a rejected request does not prove that the
  request never arrived.** A missing record for an answer would be a real defect.

  Note also that API Gateway can refuse a request itself (for example by throttling, or through a
  future protection layer). Then no Lambda runs, so the system writes no audit record at all. Look
  in the API Gateway execution logs, not here. The stage throttle is 3 requests per second, burst 10 (D-141)
  (D-139). The Backstage backend plugin can also refuse a `/query` with 429 and `Retry-After: 5`
  before the API sees it: 1 question in flight per user, 10 per minute per user (burst 5), 18 in
  flight in total. Look for `rag request limited` in the Backstage backend log (hashed user only).

  **Diagnosing a 👎 report.** A 👎 report is negative feedback from a user. The audit record carries
  `sourceIp`, `queryText`, `tier`, `outcome`, `status`, `traceId` and `errorDetail`. (`errorDetail`
  holds the AWS message or the pause reason, which the response deliberately withholds.) For an
  answer, the record also carries `citedUris` and `contextUsagePercent`. These last 2 fields let you
  tell the 2 failure modes apart:

  | what you see | what it means |
  |---|---|
  | `citedUris` are the **wrong documents** | retrieval, not generation. Check the corpus, the embedding, the deprecation filter |
  | `citedUris` are the **right documents** | generation. The model had the evidence and misread it |
  | `contextUsagePercent` very low | the answer leant on a fraction of what was retrieved - often a breadth or ranking problem |
  | `citedUris` empty on an answer | it answered without citing anything; check `AnswerPolicy` and the refusal path |

  **A refusal with the block text (D-155).** A user who sees "I can't help with this request." met a guardrail block, not a
  missing answer. The audit record has `outcome: refused` and a trace of `guardrail-intervened/input` (the question was
  blocked: a prompt attack or harmful content). A fair question that was blocked is a false positive. Read the
  `queryText`, then change the filter strength in `INPUT_CONTENT_FILTERS` or `PROMPT_ATTACK_STRENGTH`
  (`infra/constructs/query-api-construct.ts`); a deploy cuts a new guardrail version. No alarm fires for
  one block; `ObservabilityRefusalRateAlarm` fires when many questions are refused.

  The record deliberately does **not** hold text snippets. The URI identifies the document. Copying
  document text into a second store would give that text a second retention policy.

  **A follow-up question (D-120, D-122).** A turn that ran in a Bedrock conversation session also
  carries `sessionHash`, `sessionRestarted` and `sessionOwnerMismatch`. `sessionHash` is the SHA-256
  of Bedrock's session id; the record never holds the id. To find every turn of 1 conversation, take
  the `sessionId` the user's browser received (in mode `secret-header` use the part before the `~`),
  hash it with `printf '%s' '<session id>' | shasum -a 256`, and search `/rag/audit-retrieval` for that
  hash. `sessionRestarted: true` means the turn did not continue the earlier conversation (an expired
  id, or a token that does not belong to the caller). `sessionOwnerMismatch: true` means the token was
  sealed for another user or under an old proxy secret.

  **Nobody is told about a new 👎.** `POST /feedback` writes 1 item to `FeedbackTable` and sends no
  message. Read the table to see reports; items expire after 30 days. Ticket 71
  (`.scratch/architecture-review-2026-11/issues/71-feedback-notifications.md`) designs an email notice.
  The owner decided (D-124): the email goes to the alarm inbox (`OpsAlerts`, `source: feedback`) and has
  the comment in the body, never in the subject. It has no question text and no `sourceIp`, and there is
  no SMS for now. It is not built, and the daily limit (10) is still open (`owner-checklist.md`, row 6.6).

## Operational-readiness drill (destination account only)

The code sets up the controls below. But **this runbook is not evidence that anyone has tested
them**. Before pilot traffic, Hiba records the date, the person who acted, the command output and
any failed step for each item. This does not promise any response time or out-of-hours cover.

1. Replace `opsAlertEmail` in `deployment/production.json` and deploy through the reviewed GitLab
   path. Then confirm that the SNS subscription is no longer `PendingConfirmation`. Trigger one
   harmless test alarm, and check that it arrives through the configured channel.
2. Check that every target CloudWatch audit and operations log group has `RetentionInDays=30`.
   Check that `FeedbackTable` has TTL (time to live: automatic expiry of old items) enabled on the
   `ttl` attribute. DynamoDB deletes expired items later, not at an exact time. So check that a
   short-lived test record becomes eligible for deletion. Do not claim that deletion happens at
   exactly 30 days.
3. Confirm that the `user:project$rag-system` filter appears on both deployed budgets (monthly and
   daily). Use Billing or Cost Explorer evidence to show that the spend of the target account is
   attributed to that tag.
4. Set the query pause. Then run the documented recovery exercise on a disposable test source that
   its owner has approved (a canary). First, save a snapshot of the manifest and evidence. Then test
   the restore and the re-index. Then verify S3, the exact index and semantic retrieval before you
   resume. `RETAIN` is not a backup or a restore procedure.
5. Test the budget breaker and the freshness pause separately. Record what each one cannot do.
   Neither cancels work that the system has already accepted. Neither retracts an answer that was
   already delivered. The query breaker does not stop ingestion.

Keep pilot traffic paused if you cannot show evidence for any drill. The production configuration
deliberately rejects the checked-in recipient `replace-me@example.invalid` before review or deploy.

## Concurrent-sync safety - read before any manual ingestion

Each source has 1 lock: the item `lock#<source>` on the freshness and control table (design 69
section 3). Each sync machine adds its own hold on it and removes it again. ExportAll holds it as
`export#<run>` while it exports that source. IngestAll holds it as `ingest#<run>` while the
Knowledge Base job reads that source; the commit removes it in the same transaction as the
watermark (D-70). A run that finds the lock held **skips that source** for this run: it writes
nothing for it and sends no email. The log line `RAG_SYNC_SOURCE_SKIPPED` in the exporter log names
the holder. **A skipped source is normal while another run holds it**, for example during a long
first import. It is not a failure that you should retry. The holder finishes the work.

ExportAll starts twice a day, at 03:00 and 12:00 UTC (`SYNC_SCHEDULE_HOURS_UTC`). A manual run at
any time is safe: the locks decide. Run this command to see what runs now:

```bash
for M in ExportAllMachine IngestAllMachine; do
  SM=$(aws stepfunctions list-state-machines \
    --query "stateMachines[?contains(name,'$M')].stateMachineArn" --output text)
  aws stepfunctions list-executions --state-machine-arn "$SM" --status-filter RUNNING
done
```

**Redrive is denied on both machines** (design 69 D25). A redrive resets the machine timeout, which
breaks the rule that a lock never outlives its run. The managed policy `SyncNoRedrive` holds the deny;
the deployer attaches it to the operator roles (`DEPLOYER.md`). Start a new run instead.

A run that ended without its release (a 24-hour timeout, an abort, a failed release) leaves its lock.
The lock expires on its own after 24 h 30 min (`SOURCE_LOCK`): the longer machine timeout plus a
margin larger than 1 exporter call, so an expired lock proves that its holder has stopped
(`ingestion/common/lease.py`). Inspect it, and do not delete it blindly. **The item does not
disappear when the lock expires.** Expiry is a comparison in a condition expression
(`attribute_not_exists(pk) OR leaseExpiresAt <= :now OR leaseOwner = :me`). It is not a DynamoDB TTL.
So an expired lock still shows a `leaseOwner` and an `acquiredAt`, and it looks live. **Compare
`leaseExpiresAt` to the current time.** A timestamp in the past means that the next run takes the
lock, and you need to do nothing. Only a timestamp in the future means that the source is really
held. To rerun at once, delete the lock by hand only after you checked that no run of its owner is
running and no ingestion job of that source runs.

```bash
# Derived here too: this section is an entry point in its own right ("read before any manual
# ingestion"), and FRESHNESS_TABLE is otherwise only set by the urgent-withdrawal procedure four
# sections above - so an operator who starts here would pass an EMPTY --table-name and get an AWS
# validation error while trying to find out whether a sync is safe to start. Reuses an existing
# value if you already have one, exactly as $SM is derived inline above.
FRESHNESS_TABLE="${FRESHNESS_TABLE:-$(aws cloudformation describe-stack-resources --stack-name RagIngestionStack \
  --query "StackResources[?ResourceType=='AWS::DynamoDB::Table' && contains(LogicalResourceId,'FreshnessTable')].PhysicalResourceId" --output text)}"

aws dynamodb get-item --table-name "$FRESHNESS_TABLE" \
  --key '{"pk":{"S":"lock#gitlab"}}' --consistent-read
```

The next 2 commands do **different** things, and the difference once caused a real risk of overlap.
`start-ingestion-job` re-indexes what is **already in S3**. It never runs the exporters, so it does
not refresh source content and does not take a lock. Starting ExportAll is what actually exports
again.

## Re-ingest / refresh the corpus

To export again **and** re-index, start ExportAll. This is the normal "refresh from source" action.
ExportAll takes the source locks, exports, and starts IngestAll with the same execution name;
IngestAll records the watermarks:

```bash
# Derived here: this is a section an operator jumps straight to.
SM=$(aws stepfunctions list-state-machines \
  --query "stateMachines[?contains(name,'ExportAllMachine')].stateMachineArn" --output text)

aws stepfunctions start-execution --state-machine-arn "$SM" --name "manual-$(date -u +%Y%m%dT%H%M%SZ)"
```

To re-index the existing S3 content only (for example after you regenerate sidecars), start the
ingestion job directly. This does **not** advance a source watermark:

```bash
KB=<kb id>; DS=$(aws bedrock-agent list-data-sources --knowledge-base-id $KB \
  --query "dataSourceSummaries[?contains(name,'gitlab')].dataSourceId" --output text)
aws bedrock-agent start-ingestion-job --knowledge-base-id $KB --data-source-id $DS
# poll: aws bedrock-agent get-ingestion-job --knowledge-base-id $KB --data-source-id $DS --ingestion-job-id <id> --query 'ingestionJob.statistics'
```
- The command `node scripts/gen-seed-sidecars.mjs` generates the metadata sidecars of the development
  seed corpus. Run it before you deploy if you change `sample-corpus/`. In the job statistics,
  `numberOfMetadataDocumentsScanned` should equal the number of documents. A value of `0` means that
  the sidecars are missing, and then freshness and citations get worse.
  **After you regenerate sidecars, run the ingestion tests. `pnpm run check` does not catch a
  drifted sidecar.** That generator is a *second* copy of a format that
  `ingestion/gitlab_export/content.py::build_sidecar` also defines. The 2 copies have drifted apart
  before. When [D-44](decision-log.md#d-44) dropped `repo` and `path` from the Python builder,
  regenerating here silently produced the **old** format. `ingestion/tests/test_sidecar_size_budget.py`
  now compares them. But it is a Python test, and `pnpm run check` runs no Python. Only
  `cd ingestion && python3 -m unittest discover -s tests -t .` (or the CI job `ingestion`) will tell you.

## Rollback
- **Bad `/query` behaviour:** redeploy `RagRetrievalStack` at the previous commit. This is fast
  (about 30 seconds), because the stack holds only Lambda and API settings. Or set the
  `modelArn` context (or another context value) back to its old value. There is 1 engine and no
  engine switch to roll back to (D-127).
- **Cutover rollback (future):** a cutover moves users from the old endpoint to the new one. You can
  reverse the switch in one step (ADR-0017). But the switch is **not in this repo**. It is the
  setting `rag.apiBaseUrl` in the `app-config.yaml` file of the Backstage host. The backend plugin
  `@internal/plugin-rag-backend` reads it (D-90). Set it to the stage of `RagRetrievalStack` or to the
  old endpoint it replaces. That is the switch. To roll back, set it to the old value. Then
  restart the Backstage backend. For install and configuration steps, see
  `frontend/packages/backstage-plugin-rag/README.md`.
- **Before you conclude that the switch did nothing, check `rag.transport`.** With
  `rag.transport: proxy`, the widget uses the Backstage proxy fallback. Then the switch is
  `proxy.endpoints` -> `/rag` -> `target` instead. Change the one that is in force. Do not change
  both without checking.
- **Corpus and ingestion state:** there is no one-step rollback for the evidence. The next sync
  brings the S3 objects, the exact index and the manifest forward to the correct state. So recovery
  means "fix the source, then start a sync again". It does not mean "redeploy the previous
  revision". If you doubt the integrity of the corpus, set the urgent-withdrawal pause first (it
  blocks every answer, see above). Then investigate. Answering stays closed until you resume it on
  purpose. `RETAIN` on a table is not a backup. Test the snapshot and rebuild procedure that you
  really plan to rely on.
- **How to recover each table.** This answers the previous point. We traced it to the code, so
  nobody has to guess during an incident. Production uses point-in-time recovery (PITR: a
  continuous DynamoDB backup that restores a new table to an earlier moment) for `FeedbackTable`
  and `FreshnessTable` (D-115). The other 2 tables do not need it:

  | Table | If you lost it |
  | --- | --- |
  | `ExactIndexTable` | Derived from the corpus - a re-sync rebuilds it. |
  | `FreshnessTable` | PITR restores the pause, watermarks and locks to a new table. A re-sync rebuilds only the watermarks. **See the warning below.** |
  | `CostTable` | Daily counters carry a TTL and self-correct at the next reset - but this table ALSO holds the latched **kill switch** (`pk='killswitch'`, deliberately no TTL). **See the warning below.** |
  | `FeedbackTable` | PITR restores verdicts that still exist within its 35-day window. Raw verdicts carry a 30-day TTL by design (D-26), so nothing older exists to restore. |

- **WARNING - replacing a table silently DISENGAGES the latched control that it holds.** Each of the
  2 safety latches is a single row. Both treat a missing row as "not engaged":

  | Latch | Row | Absent means |
  | --- | --- | --- |
  | Urgent withdrawal pause | `FreshnessTable`, `pk='pause'` | answering allowed |
  | Cost kill switch | `CostTable`, `pk='killswitch'` | `/query` spend allowed |

  This default is correct. A fresh deploy has never written either row, and both latches fail
  CLOSED (they block) on a malformed row. But this is why a missing row after a REBUILD is
  dangerous: nothing reports an error. The likely cause is a `cdk diff` that shows a
  **replacement**, not a manual delete. `RETAIN` keeps the old table and gives you a new empty one.
  `FreshnessTable` is the worst case, because a new sync writes only watermarks and does not restore
  the pause. **Before any deploy that replaces either table, check whether its latch is engaged.
  After the deploy, engage it again and confirm that it reads back.**

## Known operational caveats (live-found)
- **A sidecar that is too large is quarantined before it reaches Bedrock.** The limit of a Bedrock
  Knowledge Base is **1 KB of custom metadata and 35 keys per vector**
  ([D-25](decision-log.md#d-25) as amended). One sidecar over the limit fails the whole ingestion
  job. So the function `check_sidecar_cap` in the engine quarantines a document before any write
  when its sidecar is over 921 bytes or 30 keys. It gives the reason `sidecar-over-cap`
  ([D-61](decision-log.md#d-61) amendment). The system does not index the document. An older
  version stays in S3, but its sidecar turns `deprecated: true`, so it is not cited (D-101). Answers carry `index.partial: true`, and the alarm `QuarantineAlarm` fires. The
  cause is usually a long **URL or title**. **Fix it at the source.** Shorten the title or path, or
  remove that document from the approved scope. The measured margin is recorded and tested in
  `ingestion/tests/test_sidecar_size_budget.py`.
- **Some settings of the Knowledge Base and the index can be set only once. To change them, you must
  destroy and recreate** (D-22). Suppose you change the non-filterable keys of the S3 Vectors index
  (or anything else that forces the Knowledge Base to be replaced). The deploy then fails with
  `409 AlreadyExists` on the fixed Knowledge Base name. The procedure is: delete the index with
  `aws s3vectors delete-index --vector-bucket-name <B> --index-name <I>`. Do not use `delete-vectors`,
  because it needs an explicit `--keys` list. Then run `cdk destroy RagIngestionStack` and deploy
  fresh. This is safe in development.
- **In production, that procedure does not work as written. The reason is that the protections work
  correctly.** `RagIngestionStack` deploys with `terminationProtection: true`, so `cdk destroy` is
  **refused** until you disable the protection. Every stateful resource also has
  `RemovalPolicy.RETAIN`. So a destroy, or a replacement, **orphans** these resources instead of
  deleting them. (An orphaned resource stays in AWS but no longer belongs to a stack.) This includes
  the Knowledge Base, which is the one resource with a **fixed name** (`rag-s3v-kb`). A retained
  Knowledge Base with that fixed name is exactly what causes `409 AlreadyExists`. So "deploy fresh"
  hits the same error that the procedure tries to avoid. The corpus bucket, the vector bucket and
  the index use names that CloudFormation generates, so they do not collide.
  **Production sequence:**

    1. Pause answering (urgent withdrawal, above).
    2. Disable termination protection on the stack.
    3. Delete the vector index as above.
    4. Run `cdk destroy`.
    5. **Delete the orphaned Knowledge Base by hand** with
       `aws bedrock-agent delete-knowledge-base --knowledge-base-id <id>`. Also delete any other
       retained resource whose name the fresh deploy needs.
    6. Deploy.
    7. Run one full sync.
    8. Verify, then resume.

  The system keeps retained data *on purpose*. Deleting it is a deliberate act that needs its own
  evidence, so do not rush it. This procedure is a maintenance window **and** a manual cleanup.
- **A custom generation prompt template can break citations** (D-23, D-58, D-129). A template without
  `$output_format_instructions$` makes the `RetrieveAndGenerate` call drop `retrievedReferences`, so every
  answer is refused. Dev and production run the checked-in prompt (`infra/prompts/generation-prompt.txt`,
  bundled in the query Lambda package, no switch). Synth and cold start throw if a placeholder is missing.
  Run "Generation prompt dev check" after a prompt change.
- **A sync state in an older format fails closed** (D-127). The exporters read only the format they
  write today (GitLab manifest version 4, Confluence state version 2). The readers for older formats
  and the exact-row migration were removed: production never ran, and dev held no state. An older
  state stops the run with `StateCorruptError`. Remove the state object and its corpus prefix, then
  run one full sync, as for a first run.

## Known limits (not yet seen live)

- **A first GitLab sync of about 960 projects is slow** (D-133). ExportAll
  exports 1 batch of projects per exporter call and saves its state every 200 documents. A first
  import that hits the 24-hour ExportAll timeout resumes from its last save on the next run, and
  Confluence keeps syncing (D-98). Failure mode: `docs/system/failure-modes.md` D3.10.
- **A follow-up after Bedrock forgets the session can fail with 502** (D-122). Deploy 11 (2026-11-19): a made-up session id restarted the conversation, so the pattern matches. Bedrock's exact text is not in the audit after a successful retry.
  The query Lambda asks once more without the session id only when Bedrock's error message contains
  "session" (`SESSION_REFERENCE` in `src/adapters/bedrock/s3-vectors-retrieval.ts`). If Bedrock's
  message does not, each follow-up in that thread gets 502 until the reader presses "New
  conversation". Read the audit `errorDetail` (the id is replaced by `[session id]`) and change the
  pattern. Failure mode: `docs/system/failure-modes.md` Q7.12.

## Teardown (dev)
AWS deletes a vector bucket only when the bucket is **empty**. After any ingestion, the bucket is not
empty. So a plain `cdk destroy` stops with `DELETE_FAILED` on `RagIngestionStack`. Delete the index
first, because this empties the bucket. (`delete-vectors` is the wrong tool here. It requires
`--keys` and has no delete-all option. To use it, you would have to list every vector.)

```bash
# 1. find the vector bucket and the index inside it
aws s3vectors list-vector-buckets
aws s3vectors list-indexes --vector-bucket-name <BUCKET_NAME>

# 2. delete the index - this is what empties the bucket
aws s3vectors delete-index --vector-bucket-name <BUCKET_NAME> --index-name <INDEX_NAME>

# 3. now the stacks can go. RetrievalStack first: it depends on IngestionStack.
pnpm exec cdk destroy RagRetrievalStack RagIngestionStack
```
The corpus S3 bucket empties itself in development (`autoDeleteObjects`). Production uses `RETAIN`.
Never destroy a stack whose name does not start with `Rag`. If a stack still gets stuck, open its
CloudFormation **Events** tab. That tab names the one resource that blocked the stack.
