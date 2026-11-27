# Operations Runbook - RAG System (S3 Vectors engine)

> **Start page for the company account: `DEPLOYER.md` (repo root).** This page is for the operator: each alarm, what it means, the first action, and teardown. It does not deploy the company account.

> **Alarm fired? Start here.**
>
> 1. Find the alarm name in the table under [Alarms & audit](#alarms-audit). Do the first action in its row.
> 2. Spend is out of control? Use the [kill switch](#emergency-stop-kill-switch-blocks-all-query-spend).
> 3. A source page must disappear now? Use the [urgent withdrawal pause](#urgent-withdrawal-pause-blocks-every-answer).
> 4. A source token was rejected (HTTP 401)? Replace it: `DEPLOYER.md` section 4, step 9 (repo root). The export errors row in the alarm table names it.
> 5. A user reports an error title or status? Find it in the [error overview](system/failure-modes.md#error-overview).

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
| `RagIngestionStack` | corpus bucket, S3 Vectors KB (full-text search on the index, set by the `TextSearchConfig` custom resource, D-180), exact table, exporters, the ExportAll and IngestAll state machines | KB id, gitlab/confluence data-source ids |
| `RagRetrievalStack` | `/query` REST API (public in mode `none`), cost guard and kill switch, 2 guardrails, audit, `ConversationTable` for follow-ups (D-180), query console (dev only) | `QueryApiEndpoint` output, `CostTable`, `GUARDRAIL_ID` |

To read the live ids, run `aws bedrock-agent list-knowledge-bases` and `aws cloudformation describe-stacks --stack-name RagRetrievalStack --query 'Stacks[0].Outputs'`.
KB means Knowledge Base: the Amazon Bedrock service that reads the documents and finds the passages that answer a question.

## Deploy a change
> **Dev only; production goes only through GitLab CI.** The laptop commands below are for a dev
> account. In production, change `deployment/production.json` in a merge request and run the 2
> GitLab deploy jobs (`DEPLOYER.md` section 4). These jobs are defined but have never run (D-103).

Run the commands below in order. The first one must pass before you deploy.

```bash
pnpm run check                       # tsc + eslint + tests + synth - must be green
pnpm exec cdk diff RagIngestionStack RagRetrievalStack --context modelArn=<ARN>
# any-change, NOT never: CDK then shows IAM and security-group changes and waits. Every deploy
# path for these 2 stacks uses it (the dev deploy guide, deploy-dev.sh, package.json). `never` is
# used only for the static docs-site stack (deploy-dev-from-a-laptop.md). That stack has IAM
# resources too, but all of them are CDK boilerplate. A change to its bucket policy is applied
# without showing you.
# Exception: `deploy-dev.sh --yes` sets approval `never`. Use it only after a human has read the diff
# (scripts/deploy-dev.sh, the `--yes` flag).
pnpm exec cdk deploy RagIngestionStack RagRetrievalStack --require-approval any-change \
  --context modelArn=<eu. inference-profile ARN>
RAG_BASE_URL="$(aws cloudformation describe-stacks --stack-name RagRetrievalStack \
  --query "Stacks[0].Outputs[?contains(OutputKey,'QueryApiEndpoint')].OutputValue" --output text)" pnpm run smoke
```
- `modelArn` is a context parameter. You must supply it again on every deploy, because the code does not store it.

  > **If you leave `modelArn` out, the deploy still succeeds, and you find out from your users.**

  | `modelArn` | `cdk diff` and deploy output | Query Lambda (the function that answers `/query`) | Every `/query` | What catches it |
  |---|---|---|---|---|
  | Passed | Normal | Starts | Answers | - |
  | Left out | Show nothing wrong | Fails at startup with `missing required env var: MODEL_ARN` | HTTP 502 | Only the smoke test (the last line of the block above). This is why it is part of the deploy block, not an optional extra. |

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
the automatic checks that the pipeline defines for every change. The pipeline is defined but has never run yet (D-103). The jobs are `backend`, `ingestion`, `eval-harness`,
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

This check applies to the rollback path only (`generationPath=retrieve-and-generate`). The default Converse
path (D-180) does not read this file: its prompt is `SYSTEM_PROMPT` in `src/adapters/bedrock/converse-generation.ts`.

The dev deploy sends the custom generation prompt `infra/prompts/generation-prompt.txt` to Bedrock
(`RetrieveAndGenerate`). Production ships the same file: there is no switch (D-129). The risk is empty citations: a template without
`$output_format_instructions$` makes every grounded answer refused. Run the check once after the
dev deploy that carries D-129. Result: unrecorded. Use the Bruno collection (`bruno/README.md`) or `curl` with a fresh `idempotencyKey`.

The API turns Bedrock's `retrievedReferences` into `citations`. An answer with empty references has no
citations, so the API refuses it. For each call, read `refused` and `citations.length` in the response body.

1. Confirm that dev runs the prompt: the query Lambda package holds `generation-prompt.txt` with the checked-in
   text (it contains `$search_results$` and `$output_format_instructions$`). No env var carries it.
2. Ask these 5 questions. Questions 1, 2, 4 and 5 are grounded, so each must pass the bar below.
   Each question counts against the daily cap (default 40, D-177; raise `dailyCap` for a dev run if needed, D-53).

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
**Which control stops what.** 4 controls exist. None of them stops everything.

| Control | Stops | Does not stop | Set | Reset | User sees |
|---|---|---|---|---|---|
| Kill switch (`CostTable`, `pk=killswitch`) | Every `/query` before paid work | Ingestion (the sync, its embeddings and ingestion jobs) | `put-item` below, or the breaker at 100 % of the monthly budget | `delete-item` below, by hand only | 429 `cost/kill-switch`, title "Service paused" (D-159) |
| Urgent withdrawal pause (`FreshnessTable`, `pk=pause`) | Every answer path | Ingestion; answers already delivered | `freshness:control pause` ([next section](#urgent-withdrawal-pause-blocks-every-answer)) | `freshness:control resume` with 3 verified flags | 503 `freshness/paused`, title "Answering is paused" |
| Disable the sync schedule | New ExportAll runs at 03:00 and 12:00 UTC | A run already in progress; answering | `update-schedule --state DISABLED` below | The same command with `--state ENABLED` | Nothing at once; `index.stale: true` after 48 h |
| Stop an execution | 1 running ExportAll or IngestAll run | Its Knowledge Base ingestion job | `stop-execution` below | Start a new run | As for the schedule |

The cost guard is the code that limits spending. On every question (since D-53 every question takes
the one answer lane, `answer` in the code), it reads a DynamoDB item with `pk=killswitch`.
DynamoDB is the AWS key-value database.

- **Off:** the item is absent, its `engaged` field is absent, or `engaged` is exactly `false`
  (`src/adapters/dynamo/dynamo-cost-guard.ts` `readKillSwitch`).
- **Engaged:** any other value, such as `true` or a string.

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
The chat shows the title "Service paused" (D-159). Two budgets watch the spending:

- The monthly budget (ACTUAL 100 % of `monthlyBudgetUsd`: default 84 USD (D-178), production 263 USD, D-147)
  engages the switch by itself. It does this through the circuit-breaker Lambda.
- The daily budget (`dailyBudgetUsd`, default 20 USD) and the Cost Anomaly subscription only send an
  alert to OpsAlerts, the shared notification topic for operators ([D-84](decision-log.md#d-84)).
- You must reset the switch by hand to resume.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 200, "nodeSpacing": 30, "rankSpacing": 26}}}%%
flowchart TD
  S(["AWS spend"]) --> T["Is the project cost-allocation tag active?"]
  T -- no --> N["The budgets see 0 USD: nothing fires, the breaker never runs"]
  T -- yes --> M["Monthly budget at 100 % ACTUAL?"]
  M -- yes --> BR["Budgets SNS topic, then the circuit-breaker Lambda"]
  BR --> KS["Kill switch item engaged"]
  KS --> U["429 Service paused until an operator resets it"]
  T -- yes --> D["Daily budget or Cost Anomaly"]
  D --> E["Email to OpsAlerts only: nothing stops"]
  classDef broken stroke:#c53030,stroke-width:3px
  classDef paused stroke:#2b6cb0,stroke-width:3px
  class N broken
  class U paused
```

> **The kill switch does not stop ingestion, and ingestion is the more expensive half.**

- The cost guard checks the switch on each question, so the switch stops answering only.
- The sync workflow keeps running on its schedule. It keeps paying for embeddings and ingestion jobs.
  (An embedding is a list of numbers that stands for the meaning of a text. An ingestion job reads the
  documents into the Knowledge Base.)
- The urgent-withdrawal pause does not stop the sync either. It blocks every answer path, and the word
  "pause" appears nowhere in the sync code.
- So in a runaway-cost incident, the kill switch alone leaves the larger spend running until the next
  scheduled sync finishes.

**To stop ingestion.** There is no single switch. Do these steps:

1. Disable the 1 schedule (the first part of the block below).
2. List the ExportAll and IngestAll runs that are in progress.
3. Stop each run with `stop-execution`. Disabling the schedule does not stop a run in flight.
4. Stop the Knowledge Base ingestion job of a stopped IngestAll run (`aws bedrock-agent stop-ingestion-job`).
5. **Re-enable the schedule soon:** run the same `update-schedule` command with `--state ENABLED`.

```bash
# The sync fires twice daily (03:00 and 12:00 UTC) from 1 EventBridge Scheduler schedule.
NAME=$(aws scheduler list-schedules \
  --query "Schedules[?contains(Name,'ExportAllSchedule')].Name" --output text)
aws scheduler get-schedule --name "$NAME" --output json > schedule.json
# update-schedule replaces the whole schedule, so it repeats every field with the new state.
aws scheduler update-schedule --name "$NAME" --state DISABLED \
  --schedule-expression "$(jq -r .ScheduleExpression schedule.json)" \
  --schedule-expression-timezone UTC --flexible-time-window Mode=OFF \
  --target "$(jq -c .Target schedule.json)"

# A run already in flight is not stopped by disabling its schedule:
for M in ExportAllMachine IngestAllMachine; do
  SM=$(aws stepfunctions list-state-machines \
    --query "stateMachines[?contains(name,'$M')].stateMachineArn" --output text)
  aws stepfunctions list-executions --state-machine-arn "$SM" --status-filter RUNNING
done
aws stepfunctions stop-execution --execution-arn "<execution-arn>"
```

**Effects of a stop part-way:**

- Its source locks stay in place until they expire (24 h 30 min). A lock is the claim that one run holds on one source.
- The run advances no watermark. A watermark records when a source was last captured and fully indexed.
  The index turns stale after 48 hours, and every answer carries `index.stale: true` (D-75). Answering keeps working.
- A stopped IngestAll run leaves its Knowledge Base ingestion job running (step 4).
- If you do not re-enable the schedule, every user gets an ageing index. You trade a cost incident for a freshness incident.

> **Engage the switch by hand. Do not wait for the automatic path.**

- The command above always works, because it writes to a table that this stack owns.
- The automatic path does not work at first. The budget filters on the tag `user:project$rag-system`.
  Until someone **activates** the `project` cost-allocation tag in Billing, that filter matches **no spend**.
  Then the alarm never fires, and the breaker never runs
  ([ADR-0018](adr/0018-scope-the-daily-budget-to-this-projects-cost-allocation-tag.md),
  `docs/deploy-dev-from-a-laptop.md` Step 14).
- In the dev account the tag has been active since 2026-11-25. Check the target account separately.
- Activation is not retroactive and takes up to 48 hours (D-84). You cannot activate the tag before the
  first deploy, because the tag key appears only after a tagged resource exists.
- Step 3 of the operational-readiness drill below proves that the automatic path is live. **Until that
  drill has passed, assume the automatic breaker does not exist, and stop spending with the command above.**

## Urgent withdrawal pause (blocks every answer)

- This pause is separate from the cost kill switch. It blocks every answer while an urgent removal is pending.
- Only this operator pause blocks answering. A missing, partial or old watermark does not block answering.
  Instead, the answer carries `index: { updatedAt, stale, partial }`, and the user interface warns the reader (D-75).
- The pause does not retract answers that were already delivered. It does not promise to cancel a
  request that is already running.
- The pause is an operator action, not an HTTP endpoint.

**"Verified" has a precise meaning (D-27).** How a source run ends decides its watermark:

```mermaid
stateDiagram-v2
  [*] --> RunEnds
  RunEnds --> Verified: job COMPLETE with 0 document failures, and a complete export
  RunEnds --> NoWatermark: a listed file could not be read
  RunEnds --> Partial: a project or space could not be listed
  NoWatermark --> Stale: after indexWarnAfterHours, default 48
  Verified --> [*]
  Partial --> [*]
  Stale --> [*]
```

- **Verified.** The branch records a source watermark only when the ingestion job it started reached
  `COMPLETE` with zero document failures, and the exporter reported a complete export. (The exporter is
  the code that copies documents from the source into S3.)
- **A listed file could not be read.** The run indexes what it could read and leaves the watermark alone.
  It sends no email: an incomplete export succeeds (`infra/constructs/ingest-all-construct.ts`, D-40 comment).
  The source freshness alarm fires after about 22 hours. After `indexWarnAfterHours` (default 48), the index
  reports `stale: true`.
- **A project or space cannot be listed at all** (for example 404, 403, or a revoked token for 1 project).
  It goes stale and keeps every document. The run completes, and the watermark advances with
  `partial: true` ([D-74](decision-log.md#d-74)). Its old text keeps answering with `stale: false`. Only
  `index.partial` and `StaleProjects-<source>` show the problem.

### Withdrawn content ([D-101](decision-log.md#d-101))

What the sync removes by itself, and what needs the procedure below. To Tombstone a document is to mark it
as removed, so the system never cites it. A metadata file is a small JSON file next to each document that holds
its metadata.

| Case | Removed by the next sync? | Signal | Action |
|---|---|---|---|
| **Deleted at the source:** a GitLab file deleted or renamed, or a Confluence page gone from every configured space | Yes: Tombstoned, even when that run is otherwise incomplete. Its vectors stay until a Knowledge Base ingestion job ends `COMPLETE`. | none | None. Use the procedure if it cannot wait. |
| **Marked deprecated:** front matter `deprecated: true`, or the Confluence `deprecated` label, even when only the label changed | Yes: the sync rewrites the metadata file, and retrieval drops the document. The space listing reads the labelled pages, so a label-only change is fetched. | none | None |
| **A newer version is quarantined:** over 1 MB, not UTF-8 text, or a metadata file over the size cap | Not cited: the old object stays, but its metadata file turns `deprecated: true` and its exact-index rows are deleted. | `IngestionQuarantineAlarm` (`QuarantinedDocuments-<source>`) | Fix the document at the source. |
| **A project or space cannot be listed:** private, archived or unreadable to the token | **No:** it goes stale and keeps its text, and answers look normal (D-74). | `IngestionStaleProjectAlarm` (`StaleProjects-<source>`), `index.partial` | The procedure below |
| **A Tombstone deleted the S3 object** | **Not yet:** the vectors stay until a Knowledge Base ingestion job ends `COMPLETE`. | The job status | Confirm `COMPLETE`. The next scheduled run starts a new job even when the source has not changed (D-77). |

**Urgent withdrawal of a project, space or file:**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 200, "nodeSpacing": 30, "rankSpacing": 26}}}%%
flowchart TD
  P["1. Set the pause"] --> A["2. Remove the project or space from the allowlist and deploy. For 1 file, delete it at the source"]
  A --> D["3. Delete its S3 objects and metadata files"]
  D --> S["4. Start a sync"]
  S --> J["Knowledge Base ingestion job ended COMPLETE?"]
  J -- "no: FAILED or STOPPED" --> W["NotifyFailure. The next scheduled run starts a new job"]
  W --> J
  J -- yes --> V["5. Check S3, an identifier query and a question about the withdrawn text"]
  V --> R["6. Resume with the 3 verified flags and a reference"]
```

1. Set the pause with the command below. Latch it first, before you investigate or remove evidence.
2. Remove the project from `gitlabProjects` (or the space from `confluenceSpaces`) and deploy.
   In development, use `./scripts/deploy-dev.sh --deploy --context gitlabProjects=<remaining list>`.
   In production, use `deployment/production.json` and the reviewed GitLab CI path.
   For 1 file, delete the file at the source instead of this step.
3. If the removal cannot wait, delete the objects under the corpus bucket. GitLab keys look like
   `gitlab/<group>/<project>/<path>`. Confluence keys look like `confluence/<SPACE>/...`. Each document body
   has a `<key>.metadata.json` metadata file. Delete both.

   ```bash
   CORPUS_BUCKET=$(aws cloudformation describe-stack-resources --stack-name RagIngestionStack \
     --query "StackResources[?ResourceType=='AWS::S3::Bucket' && contains(LogicalResourceId,'CorpusBucket')].PhysicalResourceId" --output text)
   aws s3 ls "s3://$CORPUS_BUCKET/gitlab/<group>/<project>/" --recursive   # check the list first
   aws s3 rm "s3://$CORPUS_BUCKET/gitlab/<group>/<project>/" --recursive
   ```

4. Start a sync (see "Re-ingest / refresh the corpus" below). Check 2 things:
    - The exporter Tombstoned the keys. The system never writes a Tombstoned key again.
    - The Knowledge Base ingestion job of that run ended `COMPLETE`, not `FAILED` or `STOPPED`. A deleted S3
      object keeps its vectors (the stored lists of numbers that the search uses) until an ingestion job
      succeeds. A missing S3 object alone does not prove that the vectors are gone.
    - A job that ends `FAILED` or `STOPPED` goes to `NotifyFailure`. The next scheduled run (at 03:00 or
      12:00 UTC) starts a new job even when the source has not changed (D-77). That job removes the vectors.
5. Check 3 things: S3, an identifier query (this tests the exact index), and a question about the withdrawn
   text (this tests semantic retrieval, the search by meaning). Record the evidence.
6. Clear the pause with the `resume` command below: the 3 verified flags and a verification reference.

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

We have tested the current code only on a development machine. We have not run it in the destination
account. Keep the pause set until a live drill in the destination account proves the removal for each source.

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
`freshness/paused`** on every request. Check for the right code: if you check for the wrong one during an
incident, you wrongly decide that a working control has failed.

| What is on | HTTP | `kind` | UI title |
|---|---|---|---|
| Urgent withdrawal pause | 503 | `freshness/paused` | Answering is paused |
| Kill switch | 429 | `cost/kill-switch` | Service paused (D-159) |
| Daily cap reached | 429 | `cost/over-cap` | Daily limit reached |
| Busy: a Backstage limit or the stage throttle (not an operator control) | 429 (Backstage: 503 after a second gateway 500) | `request/rate-limited` | Ask the docs is busy (D-143) |
| An ageing watermark (not a control) | 200 | none | The answer, with `index.stale: true` (D-75) |

- The pause deliberately does not use the 429 code of the daily cap.
- Titles: `errorTitle` (`frontend/packages/rag-chat-core/src/types.ts`).
- The full list of errors and titles: [failure modes, error overview](system/failure-modes.md#error-overview).

> **A second withdrawal does NOT inherit the verification of the first one ([D-42](decision-log.md#d-42)).**
> The `pause` command clears `resumedAt`, `resumedBy`, `resumeVerification`, `s3Verified`,
> `exactVerified` and `semanticVerified` from the item. Every time, re-check S3, the exact index and
> semantic retrieval, and supply a fresh `--verification-reference`.

### Withdrawn content that a sync does not remove

2 cases keep withdrawn text in the index while answers look normal. The table above marks them **No** and
**Not yet**:

- A project or space becomes private, archived or unreadable to the token. It goes stale and keeps its
  documents (D-74). `IngestionStaleProjectAlarm` (`StaleProjects-<source>`) names it.
- A Tombstone deletes the S3 object, but the vectors stay until a Knowledge Base ingestion job ends `COMPLETE`.

For both, use the urgent withdrawal procedure above. The sync handles the quarantined edit and the
label-only `deprecated` change by itself (D-101).

## Cost cap
The system limits the number of questions for the whole organisation each day (UTC day: Coordinated Universal Time).

| Setting | Default | Dev | Production | Where you set it |
|---|---|---|---|---|
| `dailyCap` | 40 (`DEFAULT_DAILY_CAP`, `infra/config.ts`, D-177) | 40 (the default; the live dev account runs 40, read 2026-11-26) | 125 (`deployment/production.json`, D-147) | Context `dailyCap` (ADR-0005/0007) |

- **Shared, not per user.** It is a hard ceiling that all users share, not a fair-use limit per person.
  One caller can use all of it. Raise it only after you review the measured cost in tokens and the fairness.
- **Every question counts,** including questions that name an identifier: since D-53 an identifier match
  only adds `related` links to a generated answer.
- **Over the cap:** HTTP 429 `cost/over-cap`, title "Daily limit reached". `ObservabilityCapReachedAlarm`
  fires on the first request over the cap (see below).
- **Counter key:** the item `pk=count#<YYYY-MM-DD>` in the cost table. It resets itself each day, because
  the date is part of the key.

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

Session tokens are sealed with a key derived from this secret (D-122). Until a warm environment recycles,
it still opens tokens sealed under the old secret. After the rotation, a conversation that was open before
it starts a new session instead of continuing. The window has no fixed length: the secret has no cache
TTL, only the life of the environment.

```mermaid
%%{init: {"sequence": {"wrap": true, "width": 120, "actorMargin": 20, "noteMargin": 6, "messageMargin": 22}}}%%
sequenceDiagram
  participant Op as Operator
  participant SM as Secrets Manager
  participant BS as Backstage
  participant W as Warm Lambda
  participant C as Cold Lambda
  Op->>SM: put-secret-value (new value)
  Note over W: keeps the old value until it recycles
  Op->>BS: set rag.proxySecret, restart the backend
  BS->>W: request with the new value
  W-->>BS: 403 request/forbidden
  BS->>C: request with the new value
  C->>SM: read the secret at cold start
  C-->>BS: 200
  Note over BS,C: an open conversation starts a new session (token sealed under the old secret)
```

Failure-mode rows: Q3.0, O7 and Q7.14 in [failure modes](system/failure-modes.md).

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
- The table lists all 31 alarms (D-114, D-115). The Alarm column gives the logical id without its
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
  | `ObservabilityRefusalRateAlarm` | Over 1 hour, 50 % or more of the questions were refused. It needs at least 5 questions in the hour. A stale or broken index, a changed prompt or a changed guardrail can cause it. | Check the source freshness alarms and the last sync. Read `trace` in the audit records of refused questions: it holds the refusal reason (`guardrail-intervened/input`, `no-evidence`, `answerability`, `grounding:*`; `handler.ts` `toAuditRecord`). `retrievalTrace` holds only the retrieved keys, scores and a `cited` flag. If a deploy came just before, see "Rollback". |
  | `ObservabilityBedrockThrottlesAlarm` | Bedrock refused 5 or more model calls in 5 minutes because of a rate limit. It counts every model in the Region, so the other project in a shared account can trigger it. | Check `QueryApiApi5xxAlarm` to see whether users are affected. If they are, compare the load with the Bedrock quotas in Service Quotas. |
  | `QueryApiApi5xxAlarm` | The API returned 5 or more server errors (5xx) in 5 minutes. Users see failed answers. | Read the audit records for `status` 500 to 504 and their `errorKind`. No record means the Lambda did not run or did not finish start-up: a Lambda throttle (500) or a cold-start failure (502) writes none. Then read the query Lambda's log and check `QueryApiQueryFnThrottlesAlarm`. If a deploy came just before, see "Rollback". |
  | `QueryApiQueryFnErrorsAlarm` | The query Lambda failed 5 or more times in 5 minutes (a crash, a timeout, or a configuration error at start-up). | Read the query Lambda's log. A start-up error names the missing setting: fix the context value and redeploy `RagRetrievalStack`. Otherwise see "Rollback". |
  | `QueryApiQueryFnThrottlesAlarm` | The query Lambda refused a request because all 20 reserved instances were busy. API Gateway returns HTTP 500 `{"message": "Internal server error"}`, so `QueryApiApi5xxAlarm` usually fires with it (note 1). | Check `/rag/audit-retrieval` for the callers (`sourceIp`). One heavy caller in mode `none` points to `secret-header` (ADR-0020). Real demand: report it, because more concurrency is a code change. |
  | `QueryApiQueryFnDurationAlarm` | The slowest 5 % of questions took 20 s or more over 5 minutes (80 % of the 25 s Lambda timeout). Timeouts come next. | Check `ObservabilityBedrockThrottlesAlarm`. Open an X-Ray trace of a slow request to see which call was slow. |
  | `CostControlKillSwitchEngagedAlarm` | The circuit breaker set the kill switch after the monthly budget reached 100 %. Every question gets 429 `cost/kill-switch` until someone resets it. | Confirm the spend in the Billing console. Reset only after a cost review: see "Emergency stop - kill switch" above. |
  | `CostControlCircuitBreakerErrorsAlarm` | The circuit breaker Lambda failed. A budget breach may then not engage the kill switch. | Read the breaker's log. If a budget breach is happening, engage the kill switch by hand ("Emergency stop", above). Report the error to the builder. |
  | `CostControlBreakerUnrecognisedAlarm` | The circuit breaker got a message it could not identify as a Budgets notification. It logged `RAG_BREAKER_UNRECOGNISED` (`event: budget-notification-not-engaged`, with a `reason`) and the kill switch did **not** engage (D-97). | Read the breaker's log line. If the message was a real budget breach, engage the kill switch by hand (Emergency stop, above). Report the new message shape to the builder. |
  | `FeedbackNotifyErrorsAlarm` | The function that emails thumbs-down reports (`FeedbackNotifyFn`) failed at least once in 5 minutes. Users are not affected, but the owner may miss complaints. | Open the log group of `FeedbackNotifyFn`. An SNS `AuthorizationError` or `NotFound` points to the topic permission or the `OPS_TOPIC_ARN` env var. A DynamoDB error points to the cost table and its `notify-cap#<date>` item. Missed reports stay in `FeedbackTable` for 30 days: look for items with `verdict = down` by `timestamp`. See "Feedback emails" below. |
  | `IngestionExportErrorsAlarm`, `ConfluenceIngestionExportErrorsAlarm` | The export Lambda failed. A common cause is a rejected token (HTTP 401): the sync then fails for that source. | Read the exporter's log. For a 401, replace the token: `DEPLOYER.md` section 4, step 9 has the command. Then start a sync ("Re-ingest / refresh the corpus" below). |
  | `IngestionExportDurationAlarm`, `ConfluenceIngestionExportDurationAlarm` | An exporter call ran for 720 s or more (80 % of its 15-minute timeout, design 69 D23). It may still succeed. The next slow batch may time out (note 2). | Read the `RAG_INGEST_SCOPE_DONE` lines in the exporter log: they give the calls and the time per scope. Repeated alarms on the same scope mean the scope weights in `contracts/sync-protocol.contract.json` are too low: report it to the builder. |
  | `IngestionStaleProjectAlarm`, `ConfluenceIngestionStaleProjectAlarm` | A project or space could not be listed; it keeps its documents (D-74). Metric: `StaleProjects-<source>`. | Check the token and the project. If it was withdrawn on purpose, follow "Withdrawn content" above. |
  | `IngestionQuarantineAlarm`, `ConfluenceIngestionQuarantineAlarm` | A document was quarantined (not UTF-8, over 1 MB, or a metadata file over the metadata cap). Its old object stays, but since D-101 its metadata file says `deprecated: true`, so retrieval drops it (D-61, D-101). Metric: `QuarantinedDocuments-<source>`. | Read `RAG_INGEST_QUARANTINE` in the exporter log; fix the document at the source. |
  | `S3VectorsKbKbIngestionFailureAlarm` | A Knowledge Base ingestion job reported 1 or more documents it could not index (`number_of_resources_failed` above 0 in the Knowledge Base log). The job can still end `COMPLETE`. | Run `aws bedrock-agent get-ingestion-job` for the job and read its failure reasons. Fix the document or its metadata file at the source, then start a sync. |
  | `ExportAllFailedExecutionsAlarm` | An ExportAll run ended failed (1 or more in 6 hours): a source failed, the export aborted, or IngestAll did not start. The run already sent an email naming the source and removed its locks. | Open the run in the Step Functions console and read the email's `error`. A 401 means a bad token (see the export errors row). The next scheduled run retries. |
  | `ExportAllTimedOutExecutionsAlarm` | An ExportAll run hit its 24-hour timeout (a backstop no healthy run reaches). No email was sent, and its locks stay until they expire (24 h 30 min). A first import that runs out of time resumes from its last checkpoint on the next run (owner, 2026-11-19, D-133). | Read the last batch in the run history. Inspect the locks as "Concurrent-sync safety" below says. Do not redrive: redrive is denied (`SyncNoRedrive`). Start a new run after the locks expire, or delete a lock by hand once no exporter call runs. |
  | `ExportAllAbortedExecutionsAlarm` | Someone stopped an ExportAll run by hand. Its locks and the old watermarks stay. | Confirm the stop was intended. Inspect the locks as "Concurrent-sync safety" below says. |
  | `ExportAllScheduleDlqAlarm` | EventBridge Scheduler could not start ExportAll. The event went to the dead-letter queue `ScheduleDlq`. | Read the message in the queue; it holds the error. This is usually a permission or deploy problem. Fix it, then start a sync by hand. |
  | `IngestAllFailedExecutionsAlarm` | An IngestAll run ended failed: an ingestion job failed, a commit was refused, or the input was rejected. Each failed source sent 1 email and removed its own lock; the other sources still ran. | Read the email's `source` and `error`, then the job in the Bedrock console (`aws bedrock-agent get-ingestion-job`). The next scheduled run retries. |
  | `IngestAllTimedOutExecutionsAlarm` | An IngestAll run hit its 24-hour timeout. Its Knowledge Base ingestion job may still run, and its lock expires 30 minutes after the timeout, so a new export could then write while the old job reads. | **Stop the Knowledge Base job before a rerun:** `aws bedrock-agent stop-ingestion-job` for each data source with a running job. Then inspect the locks as "Concurrent-sync safety" below says. Do not redrive (denied). |
  | `IngestAllAbortedExecutionsAlarm` | Someone stopped an IngestAll run by hand. Its lock and the old watermark stay, and its ingestion job may still run. | Stop the ingestion job if it still runs. Inspect the locks as "Concurrent-sync safety" below says. |
  | `IngestAllSourceFreshnessAlarmgitlab`, `IngestAllSourceFreshnessAlarmconfluence` | No verified watermark for that source in about 22 hours: no sync of it completed. It also fires on a fresh stack before the first sync (see the next point). | Check the last ExportAll and IngestAll runs in the Step Functions console. A source skipped run after run means another run holds its lock: see "Concurrent-sync safety". Follow the row of any alarm that fired with it. |

  Notes on the alarm table:

    1. `QueryApiQueryFnThrottlesAlarm`: the stage burst does not stop a sudden parallel burst (D-141 live
       check). The Backstage backend retries that 500 once, then returns 503.
    2. `IngestionExportDurationAlarm`: a timed-out batch counts as incomplete (D-136). The later batches still
       run, the source is ingested without a new watermark, and its progress is saved every 200 documents.

- **Expect `SourceFreshnessAlarm-<source>` to fire on a fresh stack. This is not a fault.**

  ```mermaid
  %%{init: {"flowchart": {"wrappingWidth": 200, "nodeSpacing": 30, "rankSpacing": 26}}}%%
  flowchart TD
    A(["Last good sync wrote the watermark"]) --> B["About 22 h later: the source freshness alarm goes to ALARM"]
    F(["Fresh stack: no watermark yet"]) --> B
    B --> C["48 h: every answer carries index.stale true"]
    C --> D(["First completed sync: the alarm clears and sends an OK email"])
  ```

    - The alarm watches for silence, so it sets `treatMissingData: BREACHING`. Before the first successful
      sync, there is no watermark to see.
    - About 22 hours is `FRESHNESS_ALARM_WINDOW_HOURS`. The code derives it from the longest gap between
      scheduled runs (15 h, D-137), a healthy run (`HEALTHY_RUN_HOURS`, 4 h) and a margin (D-40, design 69
      section 6.3). It is not a number written down by hand.
    - Answers start carrying `index.stale: true` at 48 hours (`indexWarnAfterHours`,
      [D-75](decision-log.md#d-75)). So an alarm at about 22 hours gives roughly 26 hours of warning. The delay is deliberate.
    - The `opsAlarm` helper also sets an OK action, so the recovery email arrives in the same channel.
    - If you investigate this alarm before any sync has completed, you investigate an alarm that works correctly.
- The system writes an audit record for every `/query` request, including requests rejected at the
  edge. The records go to the CloudWatch log group **`/rag/audit-retrieval`** and stay there for
  **30 days** (`RetentionDays.ONE_MONTH`). To link a user report to its record, search by `traceId`.

  **The kinds of request behave differently when the audit write fails. This matters when a record is missing.**

  | Request | If the audit write fails, the user gets | A missing record means |
  |---|---|---|
  | Answered | The audit error (502 `audit/backend-unavailable`) instead of the answer: fail **closed** (`handler.ts`, ADR-0019) | A real defect: every delivered answer has a record |
  | Rejected at the edge: a disallowed origin, a wrong content type, a malformed body | The rejection as usual: **best effort** (`AUDIT_FAILURE_POLICY` of the serving module) | Nothing: the request may still have arrived |
  | Refused by API Gateway: throttle, Lambda throttle, cold-start failure, or a future protection layer | No Lambda ran, so no record is written | Normal. Read the API Gateway execution logs. |
  | Refused by the Backstage backend plugin: 429 with `Retry-After: 5` | The API never saw it | Normal. Search the Backstage backend log for `rag request limited` (hashed user only). |

    - The edge ignores an audit failure on purpose. This stops a flood of malformed requests from turning an
      audit-store problem into a 500 outage.
    - The stage throttle is 3 requests per second, burst 10 (D-139, D-141).
    - The Backstage limits: 1 question in flight per user, 10 per minute per user (burst 5), 18 in flight in total.
    - What each failure returns and shows: [failure modes, error overview](system/failure-modes.md#error-overview).

  **Feedback emails.** A new thumbs-down sends an email to `OpsAlerts`, the alarm inbox (ticket 71, D-167).
  The message has the attribute `source = feedback`, so a mail rule can sort it.


  [![Animation of the feedback email, part 1: a thumbs-down goes from Backstage through API Gateway and the Query Lambda to FeedbackTable](assets/animations/feedback-email.gif)](assets/animations/feedback-email.gif)

  *Animation, part 1 (built, not deployed): step 1, the thumbs-down is stored in FeedbackTable.*

  [![Animation of the feedback email, part 2: the stream starts FeedbackNotifyFn, the daily cap in CostTable, 1 email to OpsAlerts](assets/animations/feedback-email-2.gif)](assets/animations/feedback-email-2.gif)

  *Animation, part 2, 3 steps: 2 the stream starts FeedbackNotifyFn; 3 the daily cap; 4 the email to OpsAlerts.*

    - The stream of `FeedbackTable` starts `FeedbackNotifyFn`. Only items with `verdict = down` start it.
      It waits up to 5 minutes and sends 1 email per batch.
    - The subject gives only the count. The body gives the count, the time range, the table name and up to
      5 reports, each with its `traceId`, `category` and `comment`. It never shows `sourceIp` or the question.
    - A repeated thumbs-down on the same answer sends nothing.
    - The cap: at most 25 emails per UTC day (`FEEDBACK_NOTIFY_DAILY_MAX` on `FeedbackNotifyFn`). The counter is
      the item `pk = notify-cap#<YYYY-MM-DD>` in the cost table, kept 2 days. The first refused email of the day
      becomes 1 line, "Daily notification limit reached". Then no email until 00:00 UTC.
    - To read the full report, open `FeedbackTable` in the console and get the item `pk = <traceId>`.
      To read the question, search `/rag/audit-retrieval` for the `traceId` (see the next point).
    - A batch that fails 3 times goes to the queue `FeedbackNotifyFailureQueue` (shard and sequence numbers
      only, kept 14 days). The reports themselves stay in `FeedbackTable`.
    - To turn the emails off, disable the event source mapping of `FeedbackNotifyFn`. Setting
      `FEEDBACK_NOTIFY_DAILY_MAX` to `0` still sends the 1 closing line a day. A redeploy restores both.

  **Diagnosing a 👎 report.** A 👎 report is negative feedback from a user. The audit record carries
  `sourceIp`, `queryText`, `tier`, `outcome`, `status`, `traceId` and `errorDetail`. (`errorDetail`
  holds the AWS message or the pause reason, which the response deliberately withholds.) For an
  answer, the record also carries `citedUris` and `contextUsagePercent`. `citedUris` are page URLs
  (the S3 URI only when a page has no `url`, D-163); match a cited page to the retrieval trace by
  `retrievalTrace[].key`, not by comparing strings with `citedUris`. These 2 fields let you
  tell the 2 failure modes apart:

  | what you see | what it means |
  |---|---|
  | `citedUris` are the **wrong documents** | retrieval, not generation. Check the corpus, the embedding, the deprecation filter |
  | `citedUris` are the **right documents** | generation. The model had the evidence and misread it |
  | `contextUsagePercent` very low | the answer leant on a fraction of what was retrieved - often a breadth or ranking problem |
  | `citedUris` empty on an answer | it answered without citing anything; check `AnswerPolicy` and the refusal path |

  **A refusal with the block text (D-155).** A user who sees the title "Outside what I can answer" above the text
  "I can't help with this request." met a guardrail block, not a missing answer. The audit record has `outcome: refused` and a trace of `guardrail-intervened/input` (the question was
  blocked: a prompt attack or harmful content). A fair question that was blocked is a false positive. Read the
  `queryText`, then change the filter strength in `INPUT_CONTENT_FILTERS` or `PROMPT_ATTACK_STRENGTH`
  (`infra/constructs/query-api-construct.ts`); a deploy cuts a new guardrail version. No alarm fires for
  one block; `ObservabilityRefusalRateAlarm` fires when many questions are refused.

  The record deliberately does **not** hold text snippets. The URI identifies the document. Copying
  document text into a second store would give that text a second retention policy.

  **A follow-up question (D-120, D-122, D-180).** A turn that ran in a conversation session also
  carries `sessionHash`, `sessionRestarted` and `sessionOwnerMismatch`. The session is an item in
  `ConversationTable` on the default Converse path, or a Bedrock session on the rollback. `sessionHash` is
  the SHA-256 of the session id; the record never holds the id. To find every turn of 1 conversation:

    1. Take the `sessionId` that the user's browser received.
    2. In mode `secret-header`, keep only the part before the `~`.
    3. Hash it: `printf '%s' '<session id>' | shasum -a 256`.
    4. Search `/rag/audit-retrieval` for that hash.

    - `sessionRestarted: true` means the turn did not continue the earlier conversation (an expired id, or
      a token that does not belong to the caller).
    - `sessionOwnerMismatch: true` means the token was sealed for another user or under an old proxy secret.
      The reader sees no message (failure mode Q7.14).
    - `sessionSaveFailed: true` means the answer was served, but the turn was not saved. The next follow-up
      lacks it (Converse path, failure mode Q7.17).

  **The retriever (D-180).** A Converse-path record carries `retrievalMode` (`hybrid` or `semantic`).
  `hybridFallback: true` means the full-text field was not ready, so the search ran vector-only (failure
  mode Q7.15). Many records with it after a deploy mean the field is still building.

## Weekly report: questions the corpus cannot answer (D-171)
The RAG service owner (a role, not a person) runs this report by hand every Monday in the CloudWatch console.

1. Open CloudWatch, Logs Insights, "Queries", and choose "RAG unanswered questions (run for 7 days)".
2. Set the time range to the last 7 days. A saved query keeps no time range, so you must set it.
3. Run it. It selects the log group `/rag/audit-retrieval` itself.

How to read it:
- Each row is 1 question (lower case, trimmed). `asks` is how many times people asked it. `lastAsked` is the latest time.
- The rows are refused questions whose first trace event is `no-evidence` (no cited passage) or `answerability`
  (the model judged the passages insufficient). Blocks (`guardrail-intervened/*`) are not in the list.
- A high `asks` count means a real gap. Treat a question that holds 2 or more asks in 1 sentence as a multi-part question.
  Refused multi-part questions are the early signal for the D-142 evidence (no agentic loop). Note them for the owner.

From a gap to a fix:
- The answer is missing from the docs: send the question to the content owner of the source. The owner adds or fixes the page. The next sync indexes it.
- The page exists but the system still refuses: add a golden-set case for the question (ticket 13) and look at retrieval.

Privacy: the result shows question text. Read it in the console only. Do not copy it into email, chat or a file.
The log group keeps records for 1 month. The report has no schedule, export or dashboard widget.

## Operational-readiness drill (destination account only)

The code sets up the controls below. But **this runbook is not evidence that anyone has tested
them**. Before pilot traffic, the owner records the date, the person who acted, the command output and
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
section 3). Each sync machine adds its own hold on it and removes it again (`ingestion/common/lease.py`):

```mermaid
stateDiagram-v2
  [*] --> Free
  Free --> ExportHold: ExportAll acquire
  ExportHold --> Free: branch ends
  Free --> IngestHold: IngestAll, before the job
  IngestHold --> Free: commit or release
  ExportHold --> Expired: no release
  IngestHold --> Expired: no release
  Expired --> ExportHold: next run takes it
```

- ExportAll holds it as `export#<run>` while it exports that source. IngestAll holds it as `ingest#<run>`
  while the Knowledge Base job reads that source; the commit removes it in the same transaction as the
  watermark (D-70).
- A run that finds the lock held **skips that source** for this run. It writes nothing for it and sends no
  email. The log line `RAG_SYNC_SOURCE_SKIPPED` in the exporter log names the holder.
- **A skipped source is normal while another run holds it**, for example during a long first import. It is
  not a failure that you should retry. The holder finishes the work.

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

**When to delete a lock.** A run that ended without its release (a 24-hour timeout, an abort, a failed
release) leaves its lock. Inspect it, and do not delete it blindly:

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 200, "nodeSpacing": 30, "rankSpacing": 26}}}%%
flowchart TD
  S(["A source lock item exists"]) --> E["Is leaseExpiresAt in the past?"]
  E -- yes --> N["Do nothing: the next run takes the lock"]
  E -- no --> R["Does a run of its owner, or an ingestion job of that source, still run?"]
  R -- yes --> W["Wait: the source is really held"]
  R -- no --> D["To rerun at once, delete the lock by hand"]
```

- The lock expires on its own after 24 h 30 min (`SOURCE_LOCK`): the longer machine timeout plus a margin
  larger than 1 exporter call. So an expired lock proves that its holder has stopped (`ingestion/common/lease.py`).
- **The item does not disappear when the lock expires.** Expiry is a comparison in a condition expression
  (`attribute_not_exists(pk) OR leaseExpiresAt <= :now OR leaseOwner = :me`). It is not a DynamoDB TTL.
- So an expired lock still shows a `leaseOwner` and an `acquiredAt`, and it looks live. **Compare
  `leaseExpiresAt` to the current time.**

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

The next 2 commands do **different** things, and the difference once caused a real risk of overlap:

| Command | Exports from the source? | Takes a lock? | Moves the watermark? | Use it to |
|---|---|---|---|---|
| Start ExportAll | Yes | Yes | Yes: IngestAll records it | Refresh from the source |
| `start-ingestion-job` | No: it re-indexes what is **already in S3** and never runs the exporters | No | No | Re-index the existing S3 content, for example after you regenerate metadata files |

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

To re-index the existing S3 content only (for example after you regenerate metadata files), start the
ingestion job directly. This does **not** advance a source watermark:

```bash
KB=<kb id>; DS=$(aws bedrock-agent list-data-sources --knowledge-base-id $KB \
  --query "dataSourceSummaries[?contains(name,'gitlab')].dataSourceId" --output text)
aws bedrock-agent start-ingestion-job --knowledge-base-id $KB --data-source-id $DS
# poll: aws bedrock-agent get-ingestion-job --knowledge-base-id $KB --data-source-id $DS --ingestion-job-id <id> --query 'ingestionJob.statistics'
```
- The command `python3 scripts/gen_seed_metadata.py` generates the metadata files of the development
  seed corpus. It runs each page of `sample-corpus/` through the real GitLab exporter, so there is no
  second copy of the metadata format. Run it before you deploy if you change `sample-corpus/`. Each page
  must declare a `date:` in front matter, or its metadata file has no `modified_at`. In the job statistics,
  `numberOfMetadataDocumentsScanned` should equal the number of documents. A value of `0` means that
  the metadata files are missing, and then freshness and citations get worse.
  `python3 scripts/gen_seed_metadata.py --check` exits 1 when a committed metadata file is stale. The
  ingestion tests (`ingestion/tests/test_seed_metadata.py`) make the same check. `pnpm run check`
  runs no Python, so run `cd ingestion && python3 -m unittest discover -s tests -t .` (or the CI job `ingestion`).

## Rollback

| Situation | Action | Time | Caveat |
|---|---|---|---|
| Bad `/query` behaviour | Redeploy `RagRetrievalStack` at the previous commit, or set `modelArn` (or another context value) back to its old value | About 30 seconds: the stack holds only Lambda and API settings | There is 1 engine and no engine switch to roll back to (D-127) |
| Bad answers from hybrid search or the Converse path (D-180) | Deploy `RagRetrievalStack` with `--context retrievalMode=semantic` (Converse, vector-only), or with `--context generationPath=retrieve-and-generate` (the earlier default). In production, set the same key in `deployment/production.json`. | About 30 seconds | On `retrieve-and-generate`, open conversations restart: Bedrock keeps those sessions, not `ConversationTable` |
| Corpus and ingestion state | Fix the source, then start a sync again. Do not redeploy the previous revision. | The next sync | There is no one-step rollback for the evidence. `RETAIN` on a table is not a backup. |

- **API URL change.** No old endpoint exists to roll back to (`RagStack` is deleted, D-109). When the API URL
  changes (for example D-169), update `rag.apiBaseUrl` in the Backstage host config. With
  `rag.transport: proxy`, change `proxy.endpoints` -> `/rag` -> `target` instead. Change the one in force.
  See `frontend/packages/backstage-plugin-rag/README.md`.
- **Corpus and ingestion state.** The next sync brings the S3 objects, the exact index and the manifest
  forward to the correct state. If you doubt the integrity of the corpus, set the urgent-withdrawal pause
  first (it blocks every answer, see above). Then investigate. Answering stays closed until you resume it
  on purpose. Test the snapshot and rebuild procedure that you really plan to rely on.
- **How to recover each table.** This answers the previous point. We traced it to the code, so
  nobody has to guess during an incident. Production uses point-in-time recovery (PITR: a
  continuous DynamoDB backup that restores a new table to an earlier moment) for `FeedbackTable`
  and `FreshnessTable` (D-115). The other 3 tables do not need it:

  | Table | If you lost it |
  | --- | --- |
  | `ExactIndexTable` | Derived from the corpus - a re-sync rebuilds it. |
  | `FreshnessTable` | PITR restores the pause, watermarks and locks to a new table. A re-sync rebuilds only the watermarks. **See the warning below.** |
  | `CostTable` | Daily counters carry a TTL and self-correct at the next reset - but this table ALSO holds the latched **kill switch** (`pk='killswitch'`, deliberately no TTL). **See the warning below.** |
  | `FeedbackTable` | PITR restores verdicts that still exist within its 35-day window. Raw verdicts carry a 30-day TTL by design (D-26), so nothing older exists to restore. |
  | `ConversationTable` | Open conversations restart. Each item expires 24 h after its last turn anyway (D-180). |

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
- **A metadata file that is too large is quarantined before it reaches Bedrock.** The alarms
  `IngestionQuarantineAlarm` and `ConfluenceIngestionQuarantineAlarm` fire, and answers carry
  `index.partial: true`. The cause is usually a long **URL or title**. **Fix it at the source.** Shorten the
  title or path, or remove that document from the approved scope. The cap rule (1 KB and 35 keys,
  quarantine at 921 bytes and 30 keys) is in `AGENTS.md`, "One-way doors". The margin is tested in
  `ingestion/tests/test_metadata_size_budget.py`.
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
  run one full sync, as for a first run. A state written before D-183 holds the old key `sidecar_sha`
  and is such a state: dev needs this reset once after that change.

## Known limits (not yet seen live)

- **A first GitLab sync of about 960 projects is slow** (D-133). ExportAll
  exports 1 batch of projects per exporter call and saves its state every 200 documents. A first
  import that hits the 24-hour ExportAll timeout resumes from its last save on the next run, and
  Confluence keeps syncing (D-98). Failure mode: `docs/system/failure-modes.md` D3.10.
- **A follow-up after Bedrock forgets the session can fail with 502** (D-122). This applies to the rollback
  path only (`generationPath=retrieve-and-generate`, D-180). Deploy 11 (2026-11-19): a made-up session id restarted the conversation, so the pattern matches. Bedrock's exact text is not in the audit after a successful retry.
  The query Lambda asks once more without the session id only when Bedrock's error message contains
  "session" (`SESSION_REFERENCE` in `src/adapters/bedrock/s3-vectors-retrieval.ts`). If Bedrock's
  message does not, each follow-up in that thread gets 502 until the reader presses "New
  conversation". Read the audit `errorDetail` (the id is replaced by `[session id]`) and change the
  pattern. Failure mode: `docs/system/failure-modes.md` Q7.12.
- **2 follow-ups at the same moment in 1 session drop 1 turn** (D-180). Each request reads the same stored
  window, and the last write wins. Failure mode: `docs/system/failure-modes.md` Q7.18.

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
