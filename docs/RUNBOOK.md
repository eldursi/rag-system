# Operations Runbook - RAG System (S3 Vectors engine)

> **Start page for the company account: `DEPLOYER.md` (repo root).** This page is for the Owner: each alarm, what it means, the first action, and teardown. It does not deploy the company account.

> **Alarm fired? Start here.**
>
> 1. Find the alarm name in the table under [Alarms & audit](#alarms-audit). Do the first action in its row.
> 2. Spend is out of control? Use the [Spend stop](#spend-stop-blocks-all-query-spend).
> 3. A source page must disappear now? Use the [Content pause](#content-pause-blocks-every-answer).
> 4. A source token was rejected (HTTP 401)? Replace it: `DEPLOYER.md` section 4, step 9 (repo root). The export errors row in the alarm table names it.
> 5. A user reports an error title or status? Find it in the [error overview](system/failure-modes.md#error-overview).

This page explains how to run the deployed system. It covers deploying, checking, handling
incidents and tearing down. It is written for a development deployment in the AWS Region
eu-west-1 (Ireland). The page does not record account ids or URLs, so read them from the outputs of
your own stacks. A stack is one group of AWS resources that CloudFormation deploys together. First-time setup:
`DEPLOYER.md`. The account-sharing rule below applies to the dev account only. The commands assume this setup:

```bash
export AWS_PROFILE=<your rag-system profile>   # may share its account with another project - deploy ONLY Rag* stacks
export AWS_REGION=eu-west-1 AWS_DEFAULT_REGION=eu-west-1
```

> **Account-sharing rule (dev account only):** rag-system and project-agent are 2 separate projects that share
> ONE AWS account. Deploy or destroy only the **`Rag*`** stacks (`RagIngestionStack`,
> `RagRetrievalStack`). Never touch `IngestionStack`, `AgentStack`, `AuthStack`, `WebStack` or `DocsStack`.

## What's deployed
2 stacks run: `RagIngestionStack` (ingestion) and `RagRetrievalStack` (answering). What each stack owns: [services](system/services.md#stacks). The ids change on each recreate, so read them live from the stack outputs.

## Deploy a change
Production goes only through GitLab CI: [`DEPLOYER.md`](deployer-guide.md), section 4. A dev account uses `./scripts/deploy-dev.sh` only: [deploy from a laptop](deploy-dev-from-a-laptop.md). The script always passes `modelArn`; without it every `/query` gets HTTP 502 (reason: the same guide, "Why `deploy-dev.sh` is the only laptop path"). After a deploy, run the quick check below.

## Verify (quick check)
A quick check is a short check that the main paths of the system work. Run it with `RAG_BASE_URL=".../prod/" pnpm run quick-check`.
It runs 7 checks (`scripts/quick-check.mjs`). A grounded question returns HTTP 200, is not refused and has at least 1 citation.
The response carries `latencyMs` and `traceId`. An unanswerable question gets an honest
refusal. A request with empty text gets 400. `POST /feedback` accepts a verdict. The command exits with a non-zero code when a check fails.

A Bruno collection holds ready-made manual calls to `/query` and `/feedback`. Find it in `bruno/rag-system/` (see `bruno/README.md`).

**CI verification jobs (`stage: validate` in `.gitlab-ci.yml`).** CI means continuous integration:
the automatic checks that the pipeline defines for every change. The pipeline is defined but has never run. The jobs are `backend`, `ingestion`, `eval-harness`,
`eval-gate`, `documentation`, `frontend` and `backstage-plugin`. You can run each job by hand with the command in its definition.
`tests/doc-drift.test.ts` fails if a job is missing from this list.

**How the quick check reports a failure.** These are the results against a local server that returns a fixed status:

- Status `403` gives exit code 1 and the message *"the API refused the request (access denied) - check what sits in front of it - not a
  deploy failure"*.
- Status `502` gives exit code 1 and the message *"a backend failure - check the query Lambda logs and the
  traceId"*.
- A missing `RAG_BASE_URL` gives exit code 2, and the message names the variable.

Repeat this test the same way if `quick-check.mjs` changes.

## Spend stop (blocks all `/query` spend)
**Which control stops what.** 4 controls exist. None of them stops everything.

| Control | Stops | Does not stop | Set | Reset | User sees |
|---|---|---|---|---|---|
| Spend stop (`CostTable`, `pk=spend-stop`) | Every `/query` before paid work | Ingestion (the sync, its embeddings and ingestion jobs) | `put-item` below, or the Budget watcher at 100 % of the monthly budget | `delete-item` below, by hand only | 429 `cost/spend-stop`, title "Paused: spending limit" |
| Content pause (`FreshnessTable`, `pk=content-pause`) | Every answer path | Ingestion; answers already delivered | `content-pause pause` ([next section](#content-pause-blocks-every-answer)) | `content-pause resume` with 3 verified flags | 503 `content/paused`, title "Paused for a content fix" |
| Disable the sync schedules | New ExportSource runs (1 per source) at 03:00 and 12:00 UTC | A run already in progress; answering | `update-schedule --state DISABLED` below | The same command with `--state ENABLED` | Nothing at once; `index.stale: true` after 48 h |
| Stop a run | 1 running ExportSource or IngestSource run | Its Knowledge Base ingestion job | `stop-execution` below | Start a new run | As for the schedule |

The cost guard is the code that limits spending. On every question, it reads a DynamoDB item with `pk=spend-stop`.
DynamoDB is the AWS key-value database.

- **Off:** the item is absent, its `engaged` field is absent, or `engaged` is exactly `false`
  (`src/implementations/dynamo/dynamo-cost-guard.ts` `readSpendStop`).
- **Engaged:** any other value, such as `true` or a string.

```bash
COST_TABLE=$(aws cloudformation describe-stack-resources --stack-name RagRetrievalStack \
  --query "StackResources[?ResourceType=='AWS::DynamoDB::Table' && contains(LogicalResourceId,'CostTable')].PhysicalResourceId" --output text)
# ENGAGE (stops /query spend - NOT ingestion, see below):
aws dynamodb put-item --table-name "$COST_TABLE" \
  --item '{"pk":{"S":"spend-stop"},"engaged":{"BOOL":true},"engagedBy":{"S":"<you> - <reason>"}}'
# RESET (resume):
aws dynamodb delete-item --table-name "$COST_TABLE" --key '{"pk":{"S":"spend-stop"}}'
# CHECK (is it engaged right now?) - no output at all means NOT engaged, which is also what a
# replaced table looks like. --consistent-read because the guard reads it that way.
aws dynamodb get-item --table-name "$COST_TABLE" \
  --key '{"pk":{"S":"spend-stop"}}' --consistent-read --query 'Item.engaged.BOOL'
```

While the switch is engaged, `/query` returns **HTTP 429 `cost/spend-stop`**.
The chat shows the title "Paused: spending limit". Two budgets watch the spending:

- The monthly budget (ACTUAL 100 % of `monthlyBudgetUsd`: default 84 USD, production 263 USD)
  engages the switch by itself. It does this through the Budget watcher Lambda.
- The daily budget (`dailyBudgetUsd`, default 20 USD) and the Cost Anomaly subscription only send an
  alert to OpsAlerts, the shared notification topic for the Owner.
- You must reset the switch by hand to resume.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 200, "nodeSpacing": 30, "rankSpacing": 26}}}%%
flowchart TD
  S(["AWS spend"]) --> T["Is the project cost-allocation tag active?"]
  T -- no --> N["The budgets see 0 USD: nothing fires, the Budget watcher never runs"]
  T -- yes --> M["Monthly budget at 100 % ACTUAL?"]
  M -- yes --> BR["Budgets SNS topic, then the Budget watcher Lambda"]
  BR --> KS["Spend stop item engaged"]
  KS --> U["429 Paused: spending limit, until an Owner resets it"]
  T -- yes --> D["Daily budget or Cost Anomaly"]
  D --> E["Email to OpsAlerts only: nothing stops"]
  classDef broken stroke:#c53030,stroke-width:3px
  classDef paused stroke:#2b6cb0,stroke-width:3px
  class N broken
  class U paused
```

> **The Spend stop does not stop ingestion, and ingestion is the more expensive half.**

- The cost guard checks the switch on each question, so the switch stops answering only.
- The sync workflow keeps running on its schedule. It keeps paying for embeddings and ingestion jobs.
  (An embedding is a list of numbers that stands for the meaning of a text. An ingestion job reads the
  documents into the Knowledge Base.)
- The Content pause does not stop the sync either. It blocks every answer path, and the word
  "pause" appears nowhere in the sync code.
- So in a runaway-cost incident, the Spend stop alone leaves the larger spend running until the next
  scheduled sync finishes.

**To stop ingestion.** There is no single switch. Do these steps:

1. Disable the schedule of each source (the first part of the block below).
2. List the ExportSource and IngestSource runs that are in progress.
3. Stop each run with `stop-execution`. Disabling the schedule does not stop a run in flight.
4. Stop the Knowledge Base ingestion job of a stopped IngestSource run (`aws bedrock-agent stop-ingestion-job`).
5. **Re-enable the schedules when the cost cause is fixed.** The corpus does not update while a schedule
   is off. Run the same `update-schedule` command with `--state ENABLED`.

```bash
# The sync fires twice daily (03:00 and 12:00 UTC) from 1 EventBridge Scheduler schedule per source.
for NAME in $(aws scheduler list-schedules \
  --query "Schedules[?contains(Name,'ExportSourceSchedule')].Name" --output text); do
  SCHEDULE_FILE=$(mktemp "${TMPDIR:-/tmp}/rag-schedule.XXXXXXXX")
  # update-schedule replaces the whole schedule, so it repeats every field with the new state.
  aws scheduler get-schedule --name "$NAME" --output json > "$SCHEDULE_FILE" && \
  aws scheduler update-schedule --name "$NAME" --state DISABLED \
    --schedule-expression "$(jq -r .ScheduleExpression "$SCHEDULE_FILE")" \
    --schedule-expression-timezone UTC --flexible-time-window Mode=OFF \
    --target "$(jq -c .Target "$SCHEDULE_FILE")"
  echo "$NAME saved in $SCHEDULE_FILE"
done

# A run already in flight is not stopped by disabling its schedule:
for M in ExportSourceMachine IngestSourceMachine; do
  SM=$(aws stepfunctions list-state-machines \
    --query "stateMachines[?contains(name,'$M')].stateMachineArn" --output text)
  aws stepfunctions list-executions --state-machine-arn "$SM" --status-filter RUNNING
done
aws stepfunctions stop-execution --execution-arn "<execution-arn>"
```

Stop if reading a schedule fails. Keep each temporary file until you re-enable that schedule, then remove it.

**Effects of a stop part-way:**

- Its source locks stay in place until a safe release. A lock is the claim that one run holds on one source.
- The run advances no last complete sync. A last complete sync records when a source was last captured and fully indexed.
  The index turns stale after 48 hours, and every answer carries `index.stale: true`. Answering keeps working.
- A stopped IngestSource run leaves its Knowledge Base ingestion job running (step 4).
- If you do not re-enable the schedule, every user gets an ageing index. You trade a cost incident for a freshness incident.

> **Engage the switch by hand. Do not wait for the automatic path.**

- The command requires access to the correct table and a successful DynamoDB write. Read the item back
  with the check above. If the write or read fails, stop and report the AWS error.
- The automatic path does not work at first. The budget filters on the tag `user:project$rag-system`.
  Until someone **activates** the `project` cost-allocation tag in Billing, that filter matches **no spend**.
  Then the alarm never fires, and the Budget watcher never runs
  ([ADR-0018](adr/0018-scope-the-daily-budget-to-this-projects-cost-allocation-tag.md),
  `docs/deploy-dev-from-a-laptop.md` Step 14).
- Activation is not retroactive and takes up to 48 hours. You cannot activate the tag before the
  first deploy, because the tag key appears only after a tagged resource exists.
- Step 3 of the operational-readiness drill below proves that the automatic path is live. **Until that
  drill has passed, assume the automatic Budget watcher does not exist, and stop spending with the command above.**

## Content pause (blocks every answer)

- This pause is separate from the Spend stop. It blocks every answer while an urgent removal is pending.
- Only this Content pause blocks answering. A missing, partial or old last complete sync does not block answering.
  Instead, the answer carries `index: { updatedAt, stale, partial }`, and the user interface warns the reader.
- The pause does not retract answers that were already delivered. It does not promise to cancel a
  request that is already running.
- The pause is an Owner action, not an HTTP endpoint.

**"Verified" has a precise meaning.** How a source run ends decides its last complete sync:

```mermaid
stateDiagram-v2
  [*] --> RunEnds
  RunEnds --> Verified: job COMPLETE with 0 document failures, and a complete export
  RunEnds --> NoLastCompleteSync: a listed file could not be read
  RunEnds --> VerifiedPartial: a project or space could not be listed, or a document was held back - the last complete sync advances with partial true
  NoLastCompleteSync --> Stale: after indexWarnAfterHours, default 48
  Verified --> [*]
  VerifiedPartial --> [*]
  Stale --> [*]
```

- **Verified.** The branch records a last complete sync only when the ingestion job it started reached
  `COMPLETE` with zero document failures, and the exporter reported a complete export. (The exporter is
  the code that copies documents from the source into S3.)
- **A listed file could not be read.** The run indexes what it could read and leaves the last complete sync alone.
  It sends no email: an incomplete export succeeds (`infra/constructs/ingest-source-construct.ts`).
  The source freshness alarm fires after about 22 hours. After `indexWarnAfterHours` (default 48), the index
  reports `stale: true`.
- **A project or space cannot be listed at all** (for example 404, 403, or a revoked token for 1 project).
  It goes stale and keeps every document. The run completes, and the last complete sync advances with
  `partial: true`. Its old text keeps answering with `stale: false`. Only
  `index.partial` and `StaleProjects-<source>` show the problem.
- **A document is held back** (over 1 MB, not UTF-8 text, or a metadata file over the size cap). The run completes,
  and the last complete sync advances with `partial: true`. Retrieval drops that document (see the table above).
  `partial` stays true until the document is fixed at the source. `HeldBackDocuments-<source>` shows which source.

### Withdrawn content

What the sync removes by itself, and what needs the procedure below. A removal marker marks a document
as removed. Its vectors can remain until a successful Knowledge Base ingestion job. A metadata file is a small
JSON file next to each document that holds its metadata.

| Case | Removed by the next sync? | Signal | Action |
|---|---|---|---|
| **Deleted at the source:** a GitLab file deleted or renamed, or a Confluence page gone from every configured space | Yes: marked removed, even when that run is otherwise incomplete. Its vectors stay until a Knowledge Base ingestion job ends `COMPLETE`. | none | None. Use the procedure if it cannot wait. |
| **Marked deprecated:** front matter `deprecated: true`, or the Confluence `deprecated` label, even when only the label changed | Yes: the sync rewrites the metadata file, and retrieval drops the document. The space listing reads the labelled pages, so a label-only change is fetched. | none | None |
| **A newer version is held back:** over 1 MB, not UTF-8 text, or a metadata file over the size cap | Not cited: the old object stays, but its metadata file turns `deprecated: true` and its exact-index rows are deleted. | `IngestionHeldBackAlarm` (`HeldBackDocuments-<source>`) | Fix the document at the source. |
| **A project or space cannot be listed:** private, archived or unreadable to the token | **No:** it goes stale and keeps its text, and answers look normal. | `IngestionStaleProjectAlarm` (`StaleProjects-<source>`), `index.partial` | The procedure below |
| **A removal marker deleted the S3 object** | **Not yet:** the vectors stay until a Knowledge Base ingestion job ends `COMPLETE`. | The job status | Confirm `COMPLETE`. The next scheduled run starts a new job even when the source has not changed. |

**Urgent removal of a project, space or file:**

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

1. Set the pause with the command below. Latch it first, before you investigate or remove documents.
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
    - The exporter marked removed the keys. The system never writes a marked removed key again.
    - The Knowledge Base ingestion job of that run ended `COMPLETE`, not `FAILED` or `STOPPED`. A deleted S3
      object keeps its vectors (the stored lists of numbers that the search uses) until an ingestion job
      succeeds. A missing S3 object alone does not prove that the vectors are gone.
    - A job that ends `FAILED` or `STOPPED` goes to `NotifyFailure`. The next scheduled run (at 03:00 or
      12:00 UTC) starts a new job even when the source has not changed. That job removes the vectors.
5. Check 3 things: S3, an identifier query (this tests the exact index), and a question about the withdrawn
   text (this tests semantic retrieval, the search by meaning). Record the proof.
6. Clear the pause with the `resume` command below: the 3 verified flags and a verification reference.

```bash
FRESHNESS_TABLE=$(aws cloudformation describe-stack-resources --stack-name RagIngestionStack \
  --query "StackResources[?ResourceType=='AWS::DynamoDB::Table' && contains(LogicalResourceId,'FreshnessTable')].PhysicalResourceId" --output text)

# Latch first, before investigating/removing sensitive documents.
pnpm run content-pause pause --table "$FRESHNESS_TABLE" --by <your-name> --reason "<removal or incident reason>"

# Only after S3, exact index and semantic retrieval have EACH been checked and the proof is
# recorded. The reference identifies that verification; these flags are intentionally explicit.
pnpm run content-pause resume --table "$FRESHNESS_TABLE" --by <your-name> \
  --s3-verified --exact-verified --semantic-verified \
  --verification-reference "<incident/verification reference>"
```

We have tested the current code only on a development machine. We have not run it in the destination
account. Keep the pause set until a live drill in the destination account proves the removal for each source.

**Read the latch directly.** A latch is a saved on/off flag that stays set until someone clears it.
This check works from any machine. Run it after any table replacement (see Rollback). Empty output
means the system is NOT paused:

```bash
# Sets FRESHNESS_TABLE if it is empty, so this block runs on its own.
FRESHNESS_TABLE="${FRESHNESS_TABLE:-$(aws cloudformation describe-stack-resources --stack-name RagIngestionStack \
  --query "StackResources[?ResourceType=='AWS::DynamoDB::Table' && contains(LogicalResourceId,'FreshnessTable')].PhysicalResourceId" --output text)}"

aws dynamodb get-item --table-name "$FRESHNESS_TABLE" \
  --key '{"pk":{"S":"content-pause"}}' --consistent-read --query 'Item.engaged.BOOL'
```

**Confirm that the pause took effect.** While the pause is set, `/query` returns **HTTP 503
`content/paused`** on every request. Check for the right code: if you check for the wrong one during an
incident, you wrongly decide that a working control has failed.

| What is on | HTTP | `kind` | UI title | Text the user reads |
|---|---|---|---|---|
| Content pause | 503 | `content/paused` | Paused for a content fix | Ask the docs is paused while a page is removed. Please try again later. |
| Spend stop | 429 | `cost/spend-stop` | Paused: spending limit | Ask the docs has reached its spending limit and is not answering right now. |
| Daily question cap reached | 429 | `cost/over-cap` | Daily limit reached | Ask the docs has reached its daily question limit. It resets tomorrow. |
| Shared-secret refusal (mode `secret-header`) | 403 | `request/forbidden` | Access refused | Ask the docs refused this request. If you use Backstage, sign in again. |
| Busy: a Backstage limit or the stage throttle (not an Owner control) | 429 (Backstage: 503 after a second gateway 500) | `request/rate-limited` | Ask the docs is busy | Ask the docs is busy. Try again in a few seconds. |
| An ageing last complete sync (not a control) | 200 | none | The answer, with `index.stale: true` | The answer |

- The pause deliberately does not use the 429 code of the Daily question cap.
- Titles: `errorTitle` (`frontend/packages/backstage-plugin-rag/src/chat/types.ts`). Texts: `messageForError` (`src/modules/serving/handler.ts`) and `ragErrorMessage` (`frontend/packages/backstage-plugin-rag/src/chat/errors.ts`, for `request/forbidden`). A Refusal reads "I couldn't find an answer to this in the docs." (`REFUSAL_TEXT`).
- The full list of errors and titles: [failure modes, error overview](system/failure-modes.md#error-overview).

> **A second removal does NOT inherit the verification of the first one.**
> The `pause` command clears `resumedAt`, `resumedBy`, `resumeVerification`, `s3Verified`,
> `exactVerified` and `semanticVerified` from the item. Every time, re-check S3, the exact index and
> semantic retrieval, and supply a fresh `--verification-reference`.

### Withdrawn content that a sync does not remove

2 cases keep withdrawn text in the index while answers look normal. The table above marks them **No** and
**Not yet**:

- A project or space becomes private, archived or unreadable to the token. It goes stale and keeps its
  documents, readable by every employee (D-74, D-261). `IngestionStaleProjectAlarm` (`StaleProjects-<source>`) names
  it, and the `RAG_INGEST_PROJECT_STALE` log line gives the reason. A reason with HTTP 401, 403 or 404 may be an access
  revocation: ask the content owner the same day. If the scope is no longer readable by all employees (ADR-0010),
  remove it from `gitlabProjects` or `confluenceSpaces` and deploy. The next export's cleanup deletes its documents,
  metadata files, exact rows and checkpoint, and the next ingestion job removes its vectors. Use the urgent page
  removal procedure first when the text must go before that.
- A removal marker deletes the S3 object, but the vectors stay until a Knowledge Base ingestion job ends `COMPLETE`.

For both, use the urgent page removal procedure above. The sync handles the held-back edit and the
label-only `deprecated` change by itself.

## Cost cap
The system limits the number of questions for the whole organisation each day (UTC day: Coordinated Universal Time).

| Setting | Default | Dev | Production | Where you set it |
|---|---|---|---|---|
| `dailyCap` | 40 (`DEFAULT_DAILY_CAP`, `infra/config.ts`) | 40 (the default) | 125 (`deployment/production.json`) | Context `dailyCap` (ADR-0005, ADR-0007) |

- **Shared, not per user.** It is a hard ceiling that all users share, not a fair-use limit per person.
  One User can use all of it. Raise it only after you review the measured cost in tokens and the fairness.
- **Every question counts,** including questions that name an identifier: an identifier match only
  adds `related` links to a generated answer.
- **Over the cap:** HTTP 429 `cost/over-cap`, title "Daily limit reached". `ObservabilityCapReachedAlarm`
  fires on the first request over the cap (see below).
- **Counter key:** the item `pk=count#<YYYY-MM-DD>` in the cost table. It resets itself each day, because
  the date is part of the key.

## API protection secret (`secret-header` mode only)
The default API mode is `none` (ADR-0019, owner-accepted): no authentication, so anyone with the URL can
read the corpus. You can protect the API with the setting `--context apiProtection=secret-header` (ADR-0020).
In this mode, the query Lambda accepts only requests whose `x-rag-shared-secret` header equals the
`ProxySecret` secret in `RagRetrievalStack`. All other requests get 403 `request/forbidden`.
`scripts/quick-check.mjs`, the live evaluation and the opt-in scheduled evaluation send no header, so they get
403 in this mode.

**Rotation.** Each Lambda execution environment reads the secret once, when it starts cold, and
keeps that value until the environment is recycled. After `put-secret-value`, the warm environments
(the ones that are already running) still accept only the old value. New environments accept only
the new value. Expect 403 errors until every warm environment has recycled and Backstage holds the
new value. (Backstage is the developer portal that shows the chat.) AWS states no maximum life for a
warm environment [VERIFY]. Right after `put-secret-value`, set the new `rag.sharedSecret` in
Backstage and restart its backend. Plan a rotation as a short outage of the chat.

Session ids are signed with a key derived from this secret. Until a warm environment recycles,
it still accepts session ids signed under the old secret. After the rotation, a conversation that was open before
it starts a new session instead of continuing. The window has no fixed length: the secret has no cache
TTL, only the life of the environment.

```mermaid
%%{init: {"sequence": {"wrap": true, "width": 120, "actorMargin": 20, "noteMargin": 6, "messageMargin": 22}}}%%
sequenceDiagram
  participant Op as Owner
  participant SM as Secrets Manager
  participant BS as Backstage
  participant W as Warm Lambda
  participant C as Cold Lambda
  Op->>SM: put-secret-value (new value)
  Note over W: keeps the old value until it recycles
  Op->>BS: set rag.sharedSecret, restart the backend
  BS->>W: request with the new value
  W-->>BS: 403 request/forbidden
  BS->>C: request with the new value
  C->>SM: read the secret at cold start
  C-->>BS: 200
  Note over BS,C: an open conversation starts a new session (session id signed under the old secret)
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
  API 5xx errors (server-side failures), Lambda errors and throttles, and failed Sync machine runs (the metric `ExecutionsFailed`).
  They also cover Lambda p95 latency (the time that
  95 % of requests stay under). They also cover messages visible in a dead-letter queue (a queue that holds messages
  that could not be processed). Production
  configuration requires `opsAlertEmail`. AWS still requires the recipient to confirm the email
  subscription. `./scripts/deploy-dev.sh --checks` shows a warning while the subscription is
  `PendingConfirmation`.
- The table lists all 31 alarms, 1 row per alarm. The Alarm column gives the logical id without its
  8-character suffix. The console name is `<stack>-<logical id>-<suffix>`, so search the console for
  the id in the table. An `Ingestion...` alarm is the GitLab exporter; a `ConfluenceIngestion...` alarm is
  the Confluence exporter. Most alarms fire on the first event (a count of 1 or
  more in 5 minutes). The row says so when the trigger is different.
  `tests/architecture/alarm-names.architecture.test.ts` fails when an alarm has no row here.

  | Alarm | Meaning | First action |
  |---|---|---|
  | `ObservabilityCapReachedAlarm` | An audit record has `errorKind = cost/over-cap`: the Daily question cap is spent and every user gets 429 until 00:00 UTC. | Check `/rag/audit-retrieval` for the senders (`sourceIp`). Anonymous traffic in mode `none` points to `secret-header` (ADR-0020). Raise `dailyCap` only after a cost review. |
  | `ObservabilityPermanentRetrievalErrorsAlarm` | An audit record has `errorKind = retrieval/permanent`: every question fails with 502, for example a Legacy or revoked model or a missing vector index. | Read `errorDetail` in the audit record. Fix `modelArn`, or redeploy both stacks so `VECTOR_INDEX_ARN` names the index. |
  | `ObservabilityAuditDeliveryFailedAlarm` | The query Lambda could not write an audit record and logged `audit-delivery-failed`. For an answered question, the user got the audit error instead of the answer. For a rejected request, nothing changed for the user. | Read the log line in the query Lambda's log group. Check that `/rag/audit-retrieval` exists. Many lines in a row mean every answer fails: treat it as an outage. |
  | `ObservabilityRefusalRateAlarm` | Over 1 hour, 50 % or more of the questions were refused. It needs at least 5 questions in the hour. A stale or broken index, a changed prompt or a changed guardrail can cause it. | Check the source freshness alarms and the last sync. Read `steps` in the audit records of refused questions: it holds the refusal reason (`guardrail-intervened/input`, `no-evidence`, `non-answer-check`, `grounding:*`; `handler.ts` `toAuditRecord`). `retrievedSources` holds only the retrieved keys, scores and a `cited` flag. If a deploy came just before, see "Rollback". |
  | `ObservabilityBedrockThrottlesAlarm` | Bedrock refused 5 or more model calls in 5 minutes because of a rate limit. It counts every model in the Region, so the other project in a shared account can trigger it. | Check `QueryApiApi5xxAlarm` to see whether users are affected. If they are, compare the load with the Bedrock quotas in Service Quotas. |
  | `QueryApiApi5xxAlarm` | The API returned 5 or more server errors (5xx) in 5 minutes. Users see failed answers. | Read the audit records for `status` 500 to 504 and their `errorKind`. No record means the Lambda did not run or did not finish start-up: a Lambda throttle (500) or a cold-start failure (502) writes none. Then read the query Lambda's log and check `QueryApiQueryFnThrottlesAlarm`. If a deploy came just before, see "Rollback". |
  | `QueryApiQueryFnErrorsAlarm` | The query Lambda failed 5 or more times in 5 minutes (a crash, a timeout, or a configuration error at start-up). | Read the query Lambda's log. A start-up error names the missing setting: fix the context value and redeploy `RagRetrievalStack`. Otherwise see "Rollback". |
  | `QueryApiQueryFnThrottlesAlarm` | The query Lambda refused a request because all 20 reserved instances were busy. API Gateway returns HTTP 500 `{"message": "Internal server error"}`, so `QueryApiApi5xxAlarm` usually fires with it (note 1). | Check `/rag/audit-retrieval` for the senders (`sourceIp`). One heavy sender in mode `none` points to `secret-header` (ADR-0020). Real demand: report it, because more concurrency is a code change. |
  | `QueryApiQueryFnDurationAlarm` | The slowest 5 % of questions took 20 s or more over 5 minutes (80 % of the 25 s Lambda timeout). Timeouts come next. | Check `ObservabilityBedrockThrottlesAlarm`. Open an X-Ray trace of a slow request to see which call was slow. |
  | `CostControlSpendStopSetAlarm` | The Budget watcher set the Spend stop after the monthly budget reached 100 %. Every question gets 429 `cost/spend-stop` until someone resets it. | Confirm the spend in the Billing console. Reset only after a cost review: see "Spend stop" above. |
  | `CostControlBudgetWatcherErrorsAlarm` | The Budget watcher Lambda failed. A budget breach may then not engage the Spend stop. | Read the Budget watcher's log. If a budget breach is happening, engage the Spend stop by hand ("Spend stop", above). Report the error to the builder. |
  | `CostControlBudgetWatcherUnrecognisedAlarm` | The Budget watcher got a message it could not identify as a Budgets notification. It logged `RAG_BUDGET_WATCHER_UNRECOGNISED` (`event: budget-notification-not-engaged`, with a `reason`) and the Spend stop did **not** engage. | Read the Budget watcher's log line. If the message was a real budget breach, engage the Spend stop by hand ("Spend stop", above). Report the new message shape to the builder. |
  | `FeedbackNotifyErrorsAlarm` | The function that emails thumbs-down reports (`FeedbackNotifyFn`) failed at least once in 5 minutes. Users are not affected, but the owner may miss complaints. | Open the log group of `FeedbackNotifyFn`. An SNS `AuthorizationError` or `NotFound` points to the topic permission or the `OPS_TOPIC_ARN` env var. A DynamoDB error points to the cost table and its `notify-cap#<date>` item. Missed reports stay in `FeedbackTable` for 30 days: look for items with `verdict = down` by `timestamp`. See "Feedback emails" below. |
  | `IngestionExportErrorsAlarm` | The export Lambda failed. A common cause is a rejected token (HTTP 401): the sync then fails for that source. | Read the exporter's log. For a 401, replace the token: `DEPLOYER.md` section 4, step 9 has the command. Then start a sync ("Re-ingest / refresh the corpus" below). |
  | `ConfluenceIngestionExportErrorsAlarm` | The export Lambda failed. A common cause is a rejected token (HTTP 401): the sync then fails for that source. | Read the exporter's log. For a 401, replace the token: `DEPLOYER.md` section 4, step 9 has the command. Then start a sync ("Re-ingest / refresh the corpus" below). |
  | `IngestionExportDurationAlarm` | An exporter call ran for 720 s or more (80 % of its 15-minute timeout). It may still succeed. The next slow round may time out (note 2). | Read the `RAG_INGEST_SCOPE_DONE` lines in the exporter log: they give the calls and the time per scope. Repeated alarms on the same scope mean the scope weights in `contracts/sync-protocol.contract.json` are too low: report it to the builder. |
  | `ConfluenceIngestionExportDurationAlarm` | An exporter call ran for 720 s or more (80 % of its 15-minute timeout). It may still succeed. The next slow round may time out (note 2). | Read the `RAG_INGEST_SCOPE_DONE` lines in the exporter log: they give the calls and the time per scope. Repeated alarms on the same scope mean the scope weights in `contracts/sync-protocol.contract.json` are too low: report it to the builder. |
  | `IngestionStaleProjectAlarm` | A project or space could not be listed; it keeps its documents. Metric: `StaleProjects-gitlab`. | Check the token and the project. If it was withdrawn on purpose, follow "Withdrawn content" above. |
  | `ConfluenceIngestionStaleProjectAlarm` | A project or space could not be listed; it keeps its documents. Metric: `StaleProjects-confluence`. | Check the token and the project. If it was withdrawn on purpose, follow "Withdrawn content" above. |
  | `IngestionHeldBackAlarm` | A document was held back (not UTF-8, over 1 MB, or a metadata file over the metadata cap). Its old object stays, but its metadata file says `deprecated: true`, so retrieval drops it. Metric: `HeldBackDocuments-gitlab`. | Read `RAG_INGEST_HELD_BACK` in the exporter log; fix the document at the source. |
  | `ConfluenceIngestionHeldBackAlarm` | A document was held back (not UTF-8, over 1 MB, or a metadata file over the metadata cap). Its old object stays, but its metadata file says `deprecated: true`, so retrieval drops it. Metric: `HeldBackDocuments-confluence`. | Read `RAG_INGEST_HELD_BACK` in the exporter log; fix the document at the source. |
  | `S3VectorsKbKbIngestionFailureAlarm` | A Knowledge Base ingestion job reported 1 or more documents it could not index (`number_of_resources_failed` above 0 in the Knowledge Base log). The job can still end `COMPLETE`. | Run `aws bedrock-agent get-ingestion-job` for the job and read its failure reasons. Fix the document or its metadata file at the source, then start a sync. |
  | `ExportSourceTimedOutExecutionsAlarm` | An ExportSource run hit its 24-hour timeout. No email was sent, and its source lock stays held. | Read the last scope rounds in the run history. Inspect the lock as "Concurrent-sync safety" below says. Do not redrive: redrive is denied (`SyncNoRedrive`). |
  | `ExportSourceAbortedExecutionsAlarm` | Someone stopped an ExportSource run by hand. Its source lock and the old last complete syncs stay. | Confirm the stop was intended. Inspect the locks as "Concurrent-sync safety" below says. |
  | `ExportSourceScheduleDlqAlarm` | EventBridge Scheduler could not start ExportSource for a source. The event went to the dead-letter queue `ScheduleDlq`. | Read the message in the queue; it holds the error. This is usually a permission or deploy problem. Fix it, then start a sync by hand. |
  | `IngestSourceTimedOutExecutionsAlarm` | An IngestSource run hit its 24-hour timeout. Its Knowledge Base ingestion job may still run, and its source lock stays held. | Inspect the job and lock as "Concurrent-sync safety" below says. Do not redrive (denied). |
  | `IngestSourceAbortedExecutionsAlarm` | Someone stopped an IngestSource run by hand. Its lock and the old last complete sync stay, and its ingestion job may still run. | Stop the ingestion job if it still runs. Inspect the locks as "Concurrent-sync safety" below says. |
  | `IngestSourceDlqAlarm` | An ingestion request reached the sync DLQ (`IngestSourceDlq`): the consumer could not start IngestSource for it in 5 tries (for example a malformed request or a permission error). The source lock stays held. | Read the message and consumer logs. Fix the cause, then follow "Replay an ingestion request" below. |
  | `IngestSourceQueueAgeAlarm` | An ingestion request has waited over 1 hour in `IngestSourceRequests`: the consumer is not running (disabled trigger, permission, deploy problem). The source lock stays held. | Read the consumer log and its event source mapping; fix it. The waiting requests then run. |
  | `IngestSourceSourceFreshnessAlarmgitlab` | No verified last complete sync for that source in about 22 hours: no sync of it completed. It also fires on a fresh stack before the first sync (see the next point). | Check the last ExportSource and IngestSource runs in the Step Functions console. A source skipped run after run means another run holds its lock: see "Concurrent-sync safety". Follow the row of any alarm that fired with it. |
  | `IngestSourceSourceFreshnessAlarmconfluence` | No verified last complete sync for that source in about 22 hours: no sync of it completed. It also fires on a fresh stack before the first sync (see the next point). | Check the last ExportSource and IngestSource runs in the Step Functions console. A source skipped run after run means another run holds its lock: see "Concurrent-sync safety". Follow the row of any alarm that fired with it. |

  Notes on the alarm table:

    1. `QueryApiQueryFnThrottlesAlarm`: the stage burst does not stop a sudden parallel burst. The Backstage backend retries that 500 once, then returns 503.
    2. `IngestionExportDurationAlarm`: a timed-out round ends its scope `incomplete`. The other scopes still
       run, the source is ingested without a new last complete sync, and each scope saves its own checkpoint.

- **Expect `SourceFreshnessAlarm-<source>` to fire on a fresh stack. This is not a fault.**

  ```mermaid
  %%{init: {"flowchart": {"wrappingWidth": 200, "nodeSpacing": 30, "rankSpacing": 26}}}%%
  flowchart TD
    A(["Last good sync recorded the Last complete sync"]) --> B["About 22 h later: the source freshness alarm goes to ALARM"]
    F(["Fresh stack: no last complete sync yet"]) --> B
    B --> C["48 h: every answer carries index.stale true"]
    C --> D(["First completed sync: the alarm clears and sends an OK email"])
  ```

    - The alarm watches for silence, so it sets `treatMissingData: BREACHING`. Before the first successful
      sync, there is no last complete sync to see.
    - About 22 hours is `FRESHNESS_ALARM_WINDOW_HOURS`. The code derives it from the longest gap between
      scheduled runs (15 h), a healthy run (`HEALTHY_RUN_HOURS`, 4 h) and a margin. It is not a number written down by hand.
    - Answers start carrying `index.stale: true` at 48 hours (`indexWarnAfterHours`,
      `infra/config.ts`). So an alarm at about 22 hours gives roughly 26 hours of warning. The delay is deliberate.
    - The `opsAlarm` helper also sets an OK action, so the recovery email arrives in the same channel.
    - If you investigate this alarm before any sync has completed, you investigate an alarm that works correctly.
- The system writes an audit record for every `/query` request, including requests rejected at the
  API entry. The records go to the CloudWatch log group **`/rag/audit-retrieval`** and stay there for
  **30 days** (`RetentionDays.ONE_MONTH`). To link a user report to its record, search by `traceId`.

  **The kinds of request behave differently when the audit write fails. This matters when a record is missing.**

  | Request | If the audit write fails, the user gets | A missing record means |
  |---|---|---|
  | Answered | The audit error (502 `audit/backend-unavailable`) instead of the answer: the request is **refused** (`handler.ts`, ADR-0019) | A real defect: every delivered answer has a record |
  | Rejected at the API entry: a disallowed origin, a wrong content type, a malformed body | The rejection as usual: **best effort** (`AUDIT_FAILURE_POLICY` of the serving module) | Nothing: the request may still have arrived |
  | Refused by API Gateway: throttle, Lambda throttle, cold-start failure, or a future protection layer | No Lambda ran, so no record is written | Normal. Read the API Gateway execution logs. |
  | Refused by the Backstage backend plugin: 429 with `Retry-After: 5` | The API never saw it | Normal. Search the Backstage backend log for `rag request limited` (hashed user only). |

    - The API entry ignores an audit failure on purpose. This stops a flood of malformed requests from turning an
      audit-store problem into a 500 outage.
    - The stage throttle is 3 requests per second, burst 10.
    - The Backstage limits: 1 question in flight per user, 10 per minute per user (burst 5), 18 in flight in total.
    - What each failure returns and shows: [failure modes, error overview](system/failure-modes.md#error-overview).

  **Feedback emails.** A new thumbs-down sends an email to `OpsAlerts`, the alarm inbox.
  The message has the attribute `source = feedback`, so a mail rule can sort it.


  <div role="region" aria-label="A thumbs-down flows to the alarm inbox. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
    <a href="assets/slides/feedback-flow.png"><img src="assets/slides/feedback-flow.png" alt="A thumbs-down flows to the alarm inbox" style="width: 1200px; max-width: none;"></a>
  </div>

  Scroll horizontally or open the image to read the diagram.

  [View the steps](assets/slides/feedback-flow.gif)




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
  `sourceIp`, `queryText`, `outcome`, `status`, `traceId` and `errorDetail`. (`errorDetail`
  holds the AWS message or the pause reason, which the response deliberately withholds.) For an
  answer, the record also carries `citedUris` and `contextUsagePercent`. `citedUris` are page URLs
  (the S3 URI only when a page has no `url`); match a cited page to the retrieved sources by
  `retrievedSources[].key`, not by comparing strings with `citedUris`. These 2 fields let you
  tell the 2 failure modes apart:

  | what you see | what it means |
  |---|---|
  | `citedUris` are the **wrong documents** | retrieval, not generation. Check the corpus, the embedding, the deprecation filter |
  | `citedUris` are the **right documents** | generation. The model had the evidence and misread it |
  | `contextUsagePercent` very low | the answer leant on a fraction of what was retrieved - often a breadth or ranking problem |
  | `citedUris` empty on an answer | it answered without citing anything; check `AnswerPolicy` and the refusal path |

  **A refusal with the block text.** A user who sees the title "Outside what I can answer" above the text
  "I can't help with this request." met a guardrail block, not a missing answer. The audit record has `outcome: refused` and a step `guardrail-intervened/input` (the question was
  blocked: a prompt attack or harmful content). A fair question that was blocked is a false positive. Read the
  `queryText`, then change the filter strength in `INPUT_CONTENT_FILTERS` or `PROMPT_ATTACK_STRENGTH`
  (`infra/constructs/query-guardrails.ts`); a deploy cuts a new guardrail version. No alarm fires for
  one block; `ObservabilityRefusalRateAlarm` fires when many questions are refused.

  The record deliberately does **not** hold text snippets. The URI identifies the document. Copying
  document text into a second store would give that text a second retention policy.

  **A follow-up question.** A turn that ran in a conversation session also
  carries `sessionHash`, `sessionRestarted` and `sessionOwnerMismatch`. The session is an item in
  `ConversationTable`. `sessionHash` is
  the SHA-256 of the session id; the record never holds the id. To find every turn of 1 conversation:

    1. Take the `sessionId` that the user's browser received.
    2. In mode `secret-header`, keep only the part before the `~`.
    3. Hash it: `printf '%s' '<session id>' | shasum -a 256`.
    4. Search `/rag/audit-retrieval` for that hash.

    - `sessionRestarted: true` means the turn did not continue the earlier conversation (an expired id, or
      a session id that does not belong to the User).
    - `sessionOwnerMismatch: true` means the session id was signed for another user or under an old shared secret.
      The reader sees no message (failure mode Q7.14).
    - `sessionSaveFailed: true` means the answer was served, but the turn was not saved. The next follow-up
      lacks it (Converse path, failure mode Q7.17).

  **The retriever.** `hybridFallback: true` on a Converse-path record means the full-text field was not ready, so the search ran vector-only (failure
  mode Q7.15). Many records with it after a deploy mean the field is still building.

## Weekly report: questions the corpus cannot answer
The RAG service owner (a role, not a person) runs this report by hand every Monday in the CloudWatch console.

1. Open CloudWatch, Logs Insights, "Queries", and choose "RAG unanswered questions (run for 7 days)".
2. Set the time range to the last 7 days. A saved query keeps no time range, so you must set it.
3. Run it. It selects the log group `/rag/audit-retrieval` itself.

How to read it:
- Each row is 1 question (lower case, trimmed). `asks` is how many times people asked it. `lastAsked` is the latest time.
- The rows are refused questions whose first step is `no-evidence` (no cited passage) or `non-answer-check`
  (the model judged the passages insufficient). Blocks (`guardrail-intervened/*`) are not in the list.
- A high `asks` count means a real gap. Treat a question that holds 2 or more asks in 1 sentence as a multi-part question.
  Refused multi-part questions are the proof the Owner needs to reopen the "no agentic loop" decision (D-142). Note them for the Owner.

From a gap to a fix:
- The answer is missing from the docs: send the question to the Content owner of the project or space. The Content owner adds or fixes the page. The next sync indexes it.
- The page exists but the system still refuses: add an evaluation set case for the question (`eval/evaluation_set.json`) and look at retrieval.

Privacy: the result shows question text. Read it in the console only. Do not copy it into email, chat or a file.
The log group keeps records for 1 month. The report has no schedule, export or dashboard widget.

## Operational-readiness drill (destination account only)

The code sets up the controls below. But **this runbook is not proof that anyone has tested
them**. Before Users get access, the Owner records the date, the person who acted, the command output and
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
   daily). Use Billing or Cost Explorer data to show that the spend of the target account is
   attributed to that tag.
4. Set the Content pause. Then run the documented recovery exercise on a disposable test source that
   its Content owner has approved (a canary). First, save a snapshot of the sync state and the documents. Then test
   the restore and the re-index. Then verify S3, the exact index and semantic retrieval before you
   resume. `RETAIN` is not a backup or a restore procedure.
5. Test the Budget watcher and the Content pause separately. Record what each one cannot do.
   Neither cancels work that the system has already accepted. Neither retracts an answer that was
   already delivered. Neither stops ingestion.

Keep access closed if you cannot show proof for any drill. The production configuration
deliberately rejects the checked-in recipient `replace-me@example.invalid` before review or deploy.

## Concurrent-sync safety - read before any manual ingestion

Each source has 1 lock: the item `lock#<source>` on the freshness and control table (`ingestion/common/lock.py`).
1 hold lasts from the export to the end of its ingestion job (ADR-0022):

```mermaid
stateDiagram-v2
  [*] --> Free
  Free --> Held: ExportSource takes it
  Held --> Free: export failed, release
  Held --> Held: ingestion request, IngestSource takes it over
  Held --> Free: job ended, commit or release
  Held --> Held: no safe release
```

- ExportSource takes it as `export#<run>`, with a native conditional write. A usable export sends its ingestion
  request and keeps the lock. A failed export releases it; after a failed scope it first waits 16 minutes, so
  that no exporter call of the run can still write.
  IngestSource takes it over as `ingest#<run>` (this renews its expiry) and removes it after the
  Knowledge Base job ends; the commit removes it in the same transaction as the last complete sync.
  So no export writes to a source while its job reads it: the exporter writes a document before its metadata file.
- A run that finds the lock taken **skips**: it ends in the state `Skipped`, writes nothing and sends no
  email. Read the `lock#<source>` item to see which run has the lock.
- **A skipped source is normal while another run has its lock**, for example during a long first import. It is
  not a failure that you should retry. That run finishes the work.

ExportSource starts twice a day for each source, at 03:00 and 12:00 UTC (`SYNC_SCHEDULE_HOURS_UTC`), when the
schedules are on (`syncSchedulesEnabled`). A manual run at any time is safe: the locks decide. Run this command to see what runs now:

```bash
for M in ExportSourceMachine IngestSourceMachine; do
  SM=$(aws stepfunctions list-state-machines \
    --query "stateMachines[?contains(name,'$M')].stateMachineArn" --output text)
  aws stepfunctions list-executions --state-machine-arn "$SM" --status-filter RUNNING
done
```

**Redrive is denied on both machines.** A redrive resets the machine timeout, which
breaks the rule that a lock never outlives its run. The managed policy `SyncNoRedrive` holds the deny;
the deployer attaches it to the Owner's roles (`DEPLOYER.md`). Start a new run instead.

**When to delete a lock.** A run that ended without its release (a 24-hour timeout, an abort, a failed
release) leaves its lock. Inspect it, and do not delete it blindly:

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 200, "nodeSpacing": 30, "rankSpacing": 26}}}%%
flowchart TD
  S(["A source lock item exists"]) --> R["Inspect the owning execution and ingestion job"]
  R --> P{"Is the previous operation known to have stopped?"}
  P -- no or unknown --> W["Keep the lock and investigate"]
  P -- yes --> D["Release only that owner's lock"]
```

- `lockExpiresAt` does not delete the item or allow another execution to take it. An expired lock does not
  prove that an exporter or a Knowledge Base job stopped.
- Before a manual release, establish that the owning execution ended and its exporter calls cannot still run.
  For an ingestion owner, establish that its job ended, or that Bedrock definitively refused the start.
  An empty job list does not prove that an uncertain start failed. If the outcome remains unknown, keep the lock.
- Use a conditional delete that matches the observed `lockOwner`. A lock without `lockOwner` also blocks a new run;
  investigate its legacy fields and prior operation before any recovery.

```bash
# Sets FRESHNESS_TABLE if it is empty, so this block runs on its own.
FRESHNESS_TABLE="${FRESHNESS_TABLE:-$(aws cloudformation describe-stack-resources --stack-name RagIngestionStack \
  --query "StackResources[?ResourceType=='AWS::DynamoDB::Table' && contains(LogicalResourceId,'FreshnessTable')].PhysicalResourceId" --output text)}"

aws dynamodb get-item --table-name "$FRESHNESS_TABLE" \
  --key '{"pk":{"S":"lock#gitlab"}}' --consistent-read
```

The next 2 commands do **different** things:

| Command | Exports from the source? | Takes a lock? | Moves the last complete sync? | Use it to |
|---|---|---|---|---|
| Start ExportSource | Yes | Yes | Yes: IngestSource records it | Refresh from the source |
| `start-ingestion-job` | No: it re-indexes what is **already in S3** and never runs the exporters | No | No | Re-index the existing S3 content, for example after you regenerate metadata files |

## Sync failure emails

A failed sync run sends 1 email; no alarm repeats it (ADR-0022). The email holds the `source`, the `error` and the run.

| Subject and `error` | Meaning | What to do |
|---|---|---|
| export failed: `LockLost`, `ExportFailed`, `InvalidScopeResult`, an AWS error, `ValueError` | The export of that source failed. Its lock is released; when a scope or the cleanup failed, the lock is first marked `draining` and released after a 16-minute wait. The other source is not affected. Every scope stale also ends here (a source outage). | Read the exporter log. A 401 means a bad token (see the export errors row). The next scheduled run retries. |
| ingest failed: `RequestRejected` | The ingestion request is not a valid version 1 request, or names an unknown source. No lock was taken. | Fix the sender; replay with a valid request. |
| ingest failed: `LockLost` | Another run holds the source lock (a newer export, or a 2nd run for the same export). | Nothing: the holder's ingestion covers this content. |
| ingest failed: `StartRefused` | Bedrock refused the start (4xx). The lock is released. | Read the IngestSource execution history; fix the permission or data source, then start ExportSource for that source again. |
| ingest failed: `StartUnresolved` | A `StartIngestionJob` answer was lost (timeout, 5xx) and 10 searches found no job with the run's description. A job may still exist, so **the lock stays held** (spec 9.3). | Follow "Recover an unresolved ingestion start" below. |
| ingest failed: `IngestionJobFailed` | The job ended FAILED or STOPPED, or COMPLETE with failed documents. The lock is released; the last complete sync did not move. | `aws bedrock-agent get-ingestion-job` for the failure reasons; fix the document; the next sync or a replay retries. |
| ingest failed: `HeartbeatFailed` | The last complete sync is committed; only the heartbeat metric failed. | Nothing for the data; the freshness alarm can fire falsely once. |
| ingest failed: any other error, for example `BedrockAgent.AccessDeniedException` | The job outcome is unknown, so **the lock stays held**. | Check the job (`list-ingestion-jobs`, description = the run name). Follow "Concurrent-sync safety" before releasing the lock. |

## Recover an unresolved ingestion start

After a `StartUnresolved` email. IngestSource never starts a 2nd job on an unknown result, and it does not release the
lock itself: an empty job search does not prove that Bedrock refused the start, and a reused `clientToken` starts a new
job once the first one ended (ADR-0022 live evidence). An Owner releases the lock after these checks. The run name is
the IngestSource execution name in the email, `<source>-<export id>`.

1. List the jobs of the source's data source, newest first:
   ```bash
   aws bedrock-agent list-ingestion-jobs --knowledge-base-id "$KB_ID" --data-source-id "$DS_ID" \
     --sort-by attribute=STARTED_AT,order=DESCENDING --max-results 20
   ```
2. If a job has `description` = the run name, or any job is `STARTING`, `IN_PROGRESS` or `STOPPING`: wait until it
   ends (`aws bedrock-agent get-ingestion-job ...`). Do not release while a job of this data source runs.
3. Release the lock, only if this run still holds it (the same owner condition as the machine's release):
   ```bash
   aws dynamodb delete-item --table-name "$FRESHNESS_TABLE" --key '{"pk":{"S":"lock#<source>"}}' \
     --condition-expression "lockOwner = :me" \
     --expression-attribute-values '{":me":{"S":"ingest#<run name>"}}'
   ```
   `ConditionalCheckFailedException` means another run holds the lock: stop and read that run.
4. Start ExportSource for that source: `aws stepfunctions start-execution --state-machine-arn "$EXPORT_SM" --input '{"source":"<source>"}'`.
   It rewrites only changed content and sends a fresh request; the last complete sync moves only after that run commits.

## Replay an ingestion request

Use this after `IngestSourceDlqAlarm`, or to retry 1 failed IngestSource run (ADR-0022). Redrive is denied, and a run
name is never reused, so start a new run with the same request:

```bash
# REQUEST: the DLQ message body, or the "request" field of the failed run's input.
REQUEST='<ingestion request JSON>'
SM=$(aws stepfunctions list-state-machines \
  --query "stateMachines[?contains(name,'IngestSourceMachine')].stateMachineArn" --output text)
aws stepfunctions start-execution --state-machine-arn "$SM" \
  --name "replay-$(date -u +%Y%m%dT%H%M%SZ)" --input "{\"request\":$REQUEST}"
```

- A replay works only while the export that sent the request still holds the source lock (the usual DLQ case). Any
  other holder, a free lock or an expired lock ends the run `LockLost`, because the request may be older than the S3
  content. Then start ExportSource for that source again instead: it rewrites only changed content and sends a fresh request.
- After a DLQ replay, delete the message from `IngestSourceDlq`.

## Re-ingest / refresh the corpus

To export again **and** re-index, start ExportSource for each source. This is the normal "refresh from source" action.
ExportSource takes the source lock and exports; a usable export sends an ingestion request, which starts
IngestSource for that source; IngestSource records the last complete sync:

```bash
# Derived here: this is a section an Owner jumps straight to.
SM=$(aws stepfunctions list-state-machines \
  --query "stateMachines[?contains(name,'ExportSourceMachine')].stateMachineArn" --output text)
for SOURCE in gitlab confluence; do
  aws stepfunctions start-execution --state-machine-arn "$SM" \
    --name "manual-$SOURCE-$(date -u +%Y%m%dT%H%M%SZ)" --input "{\"source\":\"$SOURCE\"}"
done
```

To re-index the existing S3 content only (for example after you regenerate metadata files), start the
ingestion job directly. This does **not** advance a last complete sync:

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
| Bad `/query` behaviour | Redeploy `RagRetrievalStack` at the previous commit, or set `modelArn` (or another context value) back to its old value | The deployment time varies | Production uses reviewed GitLab CI; dev uses the laptop deploy guide. There is 1 engine and no engine switch to roll back to. |
| Corpus and ingestion state | Fix the source, then start a sync again. Do not redeploy the previous revision. | The next sync | There is no one-step rollback for the Corpus. `RETAIN` on a table is not a backup. |

- **API URL change.** No old endpoint exists to roll back to. When the API URL changes, update `rag.apiBaseUrl` in the Backstage host config.
  See `frontend/packages/backstage-plugin-rag/README.md`.
- **Corpus and ingestion state.** The next sync brings the S3 objects, the exact index and the sync state
  forward to the correct state. If you doubt the integrity of the corpus, set the Content pause
  first (it blocks every answer, see above). Then investigate. Answering stays closed until you resume it
  on purpose. Test the snapshot and rebuild procedure that you really plan to rely on.
- **How to recover each table.** Production uses point-in-time recovery (PITR: a
  continuous DynamoDB backup that restores a new table to an earlier moment) for `FeedbackTable`
  and `FreshnessTable`. The other 3 tables do not need it:

  | Table | If you lost it |
  | --- | --- |
  | `ExactIndexTable` | Derived from the corpus - a re-sync rebuilds it. |
  | `FreshnessTable` | PITR restores the pause, last complete syncs and locks to a new table. A re-sync rebuilds only the last complete syncs. **See the warning below.** |
  | `CostTable` | Daily counters carry a TTL and self-correct at the next reset - but this table ALSO holds the latched **Spend stop** (`pk='spend-stop'`, deliberately no TTL). **See the warning below.** |
  | `FeedbackTable` | PITR restores verdicts that still exist within its 35-day window. Raw verdicts carry a 30-day TTL by design, so nothing older exists to restore. |
  | `ConversationTable` | Open conversations restart. Each item expires 24 h after its last turn anyway. |

- **WARNING - replacing a table silently DISENGAGES the latched control that it holds.** Each of the
  2 safety latches is a single row. Both treat a missing row as "not engaged":

  | Latch | Row | Absent means |
  | --- | --- | --- |
  | Content pause | `FreshnessTable`, `pk='content-pause'` | answering allowed |
  | Spend stop | `CostTable`, `pk='spend-stop'` | `/query` spend allowed |

  This default is correct. A fresh deploy has never written either row, and both latches
  block on a malformed row. But this is why a missing row after a REBUILD is
  dangerous: nothing reports an error. The likely cause is a `cdk diff` that shows a
  **replacement**, not a manual delete. `RETAIN` keeps the old table and gives you a new empty one.
  `FreshnessTable` is the worst case, because a new sync writes only last complete syncs and does not restore
  the pause. **Before any deploy that replaces either table, check whether its latch is engaged.
  After the deploy, engage it again and confirm that it reads back.**

## Known operational caveats
- **A metadata file that is too large is held back before it reaches Bedrock.** The alarms
  `IngestionHeldBackAlarm` and `ConfluenceIngestionHeldBackAlarm` fire, and answers carry
  `index.partial: true`. The cause is usually a long **URL or title**. **Fix it at the source.** Shorten the
  title or path, or remove that document from the approved scope. The cap rule (1 KB and 35 keys,
  the exporter holds it back at 921 bytes and 30 keys) is in `AGENTS.md`, "Cannot change in place". The margin is tested in
  `ingestion/tests/test_metadata_size_budget.py`.
- **Dev reset.** Some settings of the Knowledge Base and the index can be set only once. To change them, you must
  destroy and recreate ("Cannot change in place" in `AGENTS.md`). Suppose you change the non-filterable keys of the S3 Vectors index
  (or anything else that forces the Knowledge Base to be replaced). The deploy then fails with
  `409 AlreadyExists` on the fixed Knowledge Base name. The procedure is: delete the index with
  `aws s3vectors delete-index --vector-bucket-name <B> --index-name <I>`. Do not use `delete-vectors`,
  because it needs an explicit `--keys` list. Then run `cdk destroy RagIngestionStack` and deploy
  fresh. This is safe in development.
- **Production recovery.** The dev procedure does not work as written. The reason is that the protections work
  correctly. `RagIngestionStack` deploys with `terminationProtection: true`, so `cdk destroy` is
  **refused** until you disable the protection. Every stateful resource also has
  `RemovalPolicy.RETAIN`. So a destroy, or a replacement, **orphans** these resources instead of
  deleting them. (An orphaned resource stays in AWS but no longer belongs to a stack.) This includes
  the Knowledge Base, which is the one resource with a **fixed name** (`rag-s3v-kb`). A retained
  Knowledge Base with that fixed name is exactly what causes `409 AlreadyExists`. So "deploy fresh"
  hits the same error that the procedure tries to avoid. The corpus bucket, the vector bucket and
  the index use names that CloudFormation generates, so they do not collide.
  Before this sequence, identify the resources and their contents. Confirm a tested backup and recovery plan.
  The Owner must authorize deletion. Stop if the contents or recovery plan are unknown.
  **Production sequence:**

    1. Pause answering (urgent page removal, above).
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
  proof, so do not rush it. This procedure is a maintenance window **and** a manual cleanup.
- **A sync state that does not parse stops the scope.** Each exporter keeps 1 checkpoint per scope at
  `ingestion-state/<source>/scopes/<scope>.json` in the corpus bucket (`gitlab` or `confluence`). It also keeps
  1 listing per scope at `ingestion-state/<source>/listings/<scope>.json`. A checkpoint in another format
  (`STATE_VERSION` in `ingestion/common/engine.py`), or with a key outside the
  source's prefix, stops that scope with `StateCorruptError`. To reset a source: delete its
  `ingestion-state/<source>/` prefix and its corpus prefix (`gitlab/` or `confluence/`), then run 1 full sync, as for a first run.

## Known limits (not yet seen live)

- **A first GitLab sync of about 960 projects is slow.** ExportSource
  runs 1 child execution per project, in rounds of 1 exporter call. Each scope saves its own checkpoint.
  The time depends on `sourceExport.gitlab` (`requestsPerMinute`, `concurrency`); it is not measured. A first
  import that hits the 24-hour ExportSource timeout resumes from the saved checkpoints on the next run.
  Confluence runs in its own execution, so it keeps syncing. Failure mode: `docs/system/failure-modes.md` D3.10.
- **A follow-up can be refused when the question is vague.** In dev on 2026-11-27, "Who should I contact
  first in that process?" was refused by the non-answer check step (`NO_ANSWER`), although the runbook names the
  escalation path. "What is its escalation path?" answered in context (D-205). Before production, ask a
  question, then a follow-up with the first answer's `sessionId` in the header `x-rag-session-id`. Pass: the
  second answer is in context and has at least 1 citation.
- **The query role still grants `bedrock:InvokeModelWithResponseStream`.** Nothing streams. Remove the grant
  (`infra/constructs/query-api-construct.ts`), deploy dev and ask 1 grounded question.
- **Concurrent follow-ups can lose a turn after a second write conflict.** The store retries the first
  conflict once. Failure mode: `docs/system/failure-modes.md` Q7.18.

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
