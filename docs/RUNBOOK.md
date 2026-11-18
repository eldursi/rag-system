# Operations Runbook - RAG System (S3 Vectors engine)

How to operate the deployed system: deploy, verify, respond to incidents, and tear down. Written
for a dev deployment in eu-west-1 (account ids and URLs are not recorded; read them from your own stack outputs). Companion to `DEPLOY.md`
(first-time setup) and `docs/archive/STEP0_CONSOLE_GATE.md` (2026-07 live evidence). Commands assume:

```bash
export AWS_PROFILE=<your rag-system profile>   # may share its account with project-agent (D-21) - deploy ONLY Rag* stacks
export AWS_REGION=eu-west-1 AWS_DEFAULT_REGION=eu-west-1
```

> **Account-sharing rule (D-21):** rag-system and project-agent are independent projects in ONE AWS
> account. Only ever deploy/destroy the **`Rag*`** stacks (`RagStack`, `RagIngestionStack`,
> `RagRetrievalStack`). Never touch `IngestionStack`/`AgentStack`/`AuthStack`/`WebStack`/`DocsStack`.

## What's deployed
| Stack | Owns | Key IDs (read live - they change on recreate) |
|---|---|---|
| `RagIngestionStack` | corpus bucket, S3 Vectors KB, exact table, exporters, Step Functions sync | KB id, gitlab/confluence data-source ids |
| `RagRetrievalStack` | `/query` REST API (public), cost guard + kill-switch, Guardrail, audit, UI | `QueryApiEndpoint` output, `CostTable`, `GUARDRAIL_ID` |
| `RagStack` (legacy) | the old Managed-KB engine, kept until cutover; synthesizes only with `--context legacyStack=true` (D-105) | - |

Read live IDs: `aws bedrock-agent list-knowledge-bases` · `aws cloudformation describe-stacks --stack-name RagRetrievalStack --query 'Stacks[0].Outputs'`.

## Deploy a change
```bash
pnpm run check                       # tsc + eslint + tests + synth - must be green
pnpm exec cdk diff RagIngestionStack RagRetrievalStack --context modelArn=<ARN>
# any-change, NOT never: CDK then shows IAM and security-group changes and waits. This page gets
# followed under pressure, which is exactly when a silent security change is worst - and it is the
# flag every other deploy path in the repo uses for these two stacks (DEPLOY.md, deploy-dev.sh,
# package.json, docs/12). `never` is used only for the static docs-site stack (DEPLOY.md) - not
# because it has no IAM (it synthesizes FOUR IAM/policy resources: an OAC bucket policy,
# the BucketDeployment role + policy, and the auto-delete-objects role) but because none of it is
# hand-written: it is CDK boilerplate that moves only when the construct or the CDK version does.
# Checked against the synthesized templates 2026-09-28. Worth knowing rather than assuming zero:
# a change to that bucket policy WOULD be applied without showing you.
pnpm exec cdk deploy RagIngestionStack RagRetrievalStack --require-approval any-change \
  --context modelArn=<eu. inference-profile ARN>
RAG_BASE_URL="$(aws cloudformation describe-stacks --stack-name RagRetrievalStack \
  --query "Stacks[0].Outputs[?contains(OutputKey,'QueryApiEndpoint')].OutputValue" --output text)" pnpm run smoke
```
- `modelArn` is a **context param re-supplied every deploy** (not persisted in code).
  **Omitting it still deploys cleanly — you find out from users.** Without `modelArn` the query Lambda fails fast at cold start with
  `missing required env var: MODEL_ARN`, so **every `/query` 502s**. Neither shows up in
  `cdk diff` or the deploy output; the smoke test on the line below is what catches both, which is
  why it is part of the deploy block and not an optional extra.
- The generation model is configuration (`modelArn`, D-45); the dev default is Claude Haiku 4.5 (Active); Sonnet 4.5 is Legacy and refused (D-45, D-52). To use another model: enable it in Bedrock →
  Model access (eu-west-1), then redeploy `RagRetrievalStack` with that model's `eu.` profile ARN.

## Verify (smoke test)
`RAG_BASE_URL=".../prod/" pnpm run smoke`. Asserts UI 200, grounded
cited answer, honest refusal, idempotency-key rejection. Exits non-zero on failure.

A Bruno collection for manual calls to `/query`, `/feedback` and the dev console is in `bruno/rag-system/` (see `bruno/README.md`).

**CI verification jobs (`stage: validate` in `.gitlab-ci.yml`):** `backend`, `ingestion`, `eval-harness`,
`eval-gate`, `documentation`, `frontend`, `backstage-plugin`. Each one can be run by hand with the command in its job.
`tests/doc-drift.test.ts` fails if a job is missing from this list.

**The gate itself was fault-injected on 2026-09-27**, before any deploy existed to test it against -
because a verification tool nobody has seen fail is not known to work. Pointed at a local server
returning a fixed status: `403` -> exit 1, *"the API refused the request (access denied) - check what sits in front of it - not a
deploy failure"*; `502` -> exit 1, *"a backend failure - check the query Lambda logs and the
traceId"*; no `RAG_BASE_URL` -> exit 2 with the variable named. So the two faults this page promises
it catches, it does catch, and it tells them apart. Repeat it the same way if `smoke.mjs` changes.

## Emergency stop - kill-switch (blocks ALL agentic `/query` spend)
The cost guard condition-checks a DynamoDB item `pk=killswitch, engaged=true` on every agentic call.
```bash
COST_TABLE=$(aws cloudformation describe-stack-resources --stack-name RagRetrievalStack \
  --query "StackResources[?ResourceType=='AWS::DynamoDB::Table' && contains(LogicalResourceId,'CostTable')].PhysicalResourceId" --output text)
# ENGAGE (stops agentic /query spend - NOT ingestion, see below):
aws dynamodb put-item --table-name "$COST_TABLE" \
  --item '{"pk":{"S":"killswitch"},"engaged":{"BOOL":true},"engagedBy":{"S":"<you> - <reason>"}}'
# RESET (resume):
aws dynamodb delete-item --table-name "$COST_TABLE" --key '{"pk":{"S":"killswitch"}}'
# CHECK (is it engaged right now?) - no output at all means NOT engaged, which is also what a
# replaced table looks like. --consistent-read because the guard reads it that way.
aws dynamodb get-item --table-name "$COST_TABLE" \
  --key '{"pk":{"S":"killswitch"}}' --consistent-read --query 'Item.engaged.BOOL'
```
While engaged, `/query` returns **HTTP 429 `cost/kill-switch`** (verified 2026-07-28). The monthly
budget (ACTUAL 100 % of `monthlyBudgetUsd`, default 50 USD) auto-engages it via the circuit-breaker
Lambda; the daily budget (`dailyBudgetUsd`, default 20 USD) and the Cost Anomaly subscription only
alert OpsAlerts ([D-84](decision-log.md#d-84)). A manual reset is required to resume.

> **It does not stop ingestion, and ingestion is the expensive half.** The breaker is checked by the
> cost guard on each agentic call, so it gates answering only. The sync workflow keeps running on its
> schedule and keeps paying for embeddings and ingestion jobs. The urgent-withdrawal pause below does
> not stop it either — that blocks every *answer* lane; the word "pause" appears nowhere in the sync
> construct. So in a runaway-cost incident, engaging the kill switch alone leaves the larger spend
> running until the next scheduled sync finishes.
>
> There is no single ingestion stop. Disable the two schedule rules, and stop an execution already in
> flight:
>
> ```bash
> # The sync fires twice daily (03:00 and 15:00 UTC), so BOTH rules must be disabled.
> aws events list-rules --name-prefix RagIngestionStack \
>   --query "Rules[?contains(Name,'SyncSchedule')].Name" --output text
> # then, for each name returned:
> aws events disable-rule --name "<rule-name>"
>
> # A run already in flight is not stopped by disabling its schedule:
> SM=$(aws stepfunctions list-state-machines \
>   --query "stateMachines[?contains(name,'SyncMachine')].stateMachineArn" --output text)
> aws stepfunctions list-executions --state-machine-arn "$SM" --status-filter RUNNING
> aws stepfunctions stop-execution --execution-arn "<execution-arn>"
> ```
>
> Stopping a run mid-flight leaves its source lease behind until the lease expires, and advances no
> watermark — so the index turns stale after 48 hours and every answer carries `index.stale: true`
> (D-75). Answering keeps working. **Re-enable the rules soon**, or you serve an ageing index to every user
> and trade a cost incident for a freshness one. Re-enable with `aws events enable-rule --name "<rule-name>"`.

> **Engage it by hand rather than waiting for the automatic path.** The command above always works —
> it is a conditional write this stack owns. The Budgets auto-engage does not, until the `project`
> cost-allocation tag has been **activated** in Billing: the budget filters on
> `user:project$rag-system`, and before activation that filter matches **no spend**, so the alarm
> never fires and the breaker never runs ([ADR-0018](adr/0018-scope-the-daily-budget-to-this-projects-cost-allocation-tag.md),
> `DEPLOY.md` prereq 3). Activation is not retroactive and takes up to 48 h (D-84), and it cannot be done
> before the first deploy — the tag key only appears once a tagged resource exists. Operational
> readiness step 3 below is what proves the automatic path is live; **until that drill has passed,
> treat the automatic breaker as absent and stop spend with the command above.**

## Urgent withdrawal pause (blocks every answer)

This is separate from the cost kill-switch. It blocks every answer while an urgent removal is pending.
Only this operator pause blocks answering. A missing, partial or old watermark does not block: the
answer carries `index: { updatedAt, stale, partial }` and the UI warns (D-75).

**"Verified" has a precise meaning (D-27):** a branch records a source watermark only when the
ingestion job it started reached `COMPLETE` with zero document failures **and** the exporter
reported a complete export. A run that could not read a listed file indexes what it could read,
alerts, and leaves the watermark alone - so after `indexWarnAfterHours` (default 48) the index
reports `stale: true`. A project or space that cannot be **listed** at all (404, 403, a revoked
token for 1 project) is different: it goes stale and keeps every document, the run completes, and
the watermark advances with `partial: true` ([D-74](decision-log.md#d-74)). Its old text keeps
answering with `stale: false`; only `index.partial` and `StaleProjects-<source>` show it. It does not retract delivered answers or promise cancellation of
an already-running request. The command is an operator action, not an HTTP endpoint.

### Withdrawn content ([D-101](decision-log.md#d-101))

What the sync removes by itself, and what needs this procedure:

- **Deleted at the source** (a GitLab file deleted or renamed, a Confluence page gone from every
  configured space): the next sync Tombstones it, even when that run is otherwise incomplete.
- **Marked deprecated** (front matter `deprecated: true`, or the Confluence `deprecated` label,
  even when only the label changed): the next sync rewrites the sidecar and retrieval drops it.
- **A newer version is quarantined** (over 1 MB, not UTF-8, sidecar over the cap): the old object
  stays, but its sidecar turns `deprecated: true` and its exact rows are deleted, so it is not cited.
- **A project or space that cannot be listed** keeps its text (D-74). Use the steps below.

Urgent withdrawal of a project, space or file:

1. Set the pause (the command below).
2. Remove the project from `gitlabProjects` (or the space from `confluenceSpaces`) and deploy, or,
   for 1 file, delete it at the source. When it cannot wait, also delete its objects under the
   corpus bucket prefix (`gitlab/<project>/` or `confluence/<space>/`, each `.md` and its
   `.metadata.json`). Alarm to check: `StaleProjects-<source>`.
3. Run a sync. Confirm the exporter Tombstoned the keys **and** that the KB ingestion job of that
   run ended `COMPLETE`. A deleted S3 object keeps its vectors until a job succeeds. A job that
   ends `FAILED` or `STOPPED` goes to `NotifyFailure`; the next scheduled run (03:00 or 15:00 UTC) starts a new job even
   with no source change (D-77), and that job removes the vectors. A Tombstoned key is never
   written again.
4. Clear the pause (the `resume` command below), with the 3 checks recorded.

```bash
FRESHNESS_TABLE=$(aws cloudformation describe-stack-resources --stack-name RagIngestionStack \
  --query "StackResources[?ResourceType=='AWS::DynamoDB::Table' && contains(LogicalResourceId,'FreshnessTable')].PhysicalResourceId" --output text)

# Latch first, before investigating/removing sensitive evidence.
pnpm run freshness:control pause --table "$FRESHNESS_TABLE" --operator Hiba --reason "<withdrawal or incident reason>"

# Only after S3, exact index and semantic retrieval have EACH been checked and the evidence is
# recorded. The reference identifies that verification; these flags are intentionally explicit.
pnpm run freshness:control resume --table "$FRESHNESS_TABLE" --operator Hiba \
  --s3-verified --exact-verified --semantic-verified \
  --verification-reference "<incident/evidence reference>"
```

**Read the latch directly** (works from any machine, and is the check to run after
any table replacement - see Rollback). Empty output means NOT paused:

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

**Confirm it took effect.** While paused, `/query` returns **HTTP 503 `freshness/paused`** on every
request (an ageing watermark gives no error: it answers with `index.stale: true`, D-75). Deliberately not the cap's 429: a browser client renders 503 as "Answering is paused" and
429 as "Daily limit reached", so an operator checking for the wrong code mid-incident would
conclude a working control had failed.

> **A second withdrawal does NOT inherit the first one's verification ([D-42](decision-log.md#d-42)).**
> `pause` clears `resumedAt`, `resumedBy`, `resumeVerification`, `s3Verified`, `exactVerified` and
> `semanticVerified` from the item. Re-check S3, the exact index and semantic retrieval, and supply
> a fresh `--verification-reference`, every time. Before this, an item could read "engaged" and
> "already verified as removed" at once — the exact inverse of what it means, on the one record
> whose job is to say whether the content is gone.

### Withdrawn content that a sync does not remove (ticket 54)

A normal sync Tombstones a deleted document. 4 paths keep withdrawn text in the index while
answers look normal. Ticket 54 records the policy for each; until it closes, use this procedure:

- A project or space that is now private, archived or unreadable to the token goes stale and keeps
  its documents (D-74). `StaleProjectAlarm` (`StaleProjects-<source>`) names it.
- A quarantined edit (not UTF-8, over 1 MB, or a sidecar over the metadata cap) keeps the old
  version indexed (D-61). `QuarantineAlarm` (`QuarantinedDocuments-<source>`) names it.
- A Confluence page that only gets the `deprecated` label keeps its version, so the sync does not
  fetch it again (D-77). Also edit the page, so its version changes.
- A Tombstone deletes the S3 object, but the vectors stay until a KB ingestion job ends `COMPLETE`.

Procedure for 1 project, space or file:

1. Set the pause (command above).
2. Remove the project from `gitlabProjects` (or the space from `confluenceSpaces`) and redeploy:
   dev with `./scripts/deploy-dev.sh --deploy --context gitlabProjects=<remaining list>`, production
   through `deployment/production.json` and the reviewed GitLab CI path. For 1 file, skip this step.
3. Delete the objects under the corpus bucket. GitLab keys are `gitlab/<group>/<project>/<path>`;
   Confluence keys are `confluence/<SPACE>/...`. Each body has a `<key>.metadata.json` sidecar;
   delete both.

   ```bash
   CORPUS_BUCKET=$(aws cloudformation describe-stack-resources --stack-name RagIngestionStack \
     --query "StackResources[?ResourceType=='AWS::S3::Bucket' && contains(LogicalResourceId,'CorpusBucket')].PhysicalResourceId" --output text)
   aws s3 ls "s3://$CORPUS_BUCKET/gitlab/<group>/<project>/" --recursive   # check the list first
   aws s3 rm "s3://$CORPUS_BUCKET/gitlab/<group>/<project>/" --recursive
   ```

4. Run the sync workflow ("Re-ingest / refresh the corpus" below). Confirm that the KB ingestion
   job ended `COMPLETE`, not `FAILED` or `STOPPED`. A gone S3 object alone does not prove the
   vectors are gone.
5. Check S3, an identifier query (exact index) and a question about the withdrawn text (semantic
   retrieval). Then `resume` with the 3 verified flags and a verification reference.

The current implementation is locally tested but has not been exercised in the destination
account. Keep the pause latched until the P6a live drills prove the source-specific removal.

## Cost cap
Org-wide daily **agentic** query-count cap (default 10 per UTC day, `dailyCap` context; ADR-0005/0007).
It is a hard shared ceiling, not a fair-use throttle: one caller can consume it. Raise it only after
reviewing measured token cost and fairness. Exact-match requests do not consume it. Over-cap → HTTP 429
`cost/over-cap`. Counter item `pk=count#<YYYY-MM-DD>` in the cost table; it self-resets daily by date key.
`CapReachedAlarm` fires on the first over-cap request (below).

## API protection secret (`secret-header` mode only)
With `--context apiProtection=secret-header` (ADR-0020, D-95) the query Lambda accepts only requests
whose `x-rag-proxy-secret` header equals the `ProxySecret` secret in `RagRetrievalStack`. Others get
403 `request/forbidden`. `scripts/smoke.mjs`, the live evaluation, the opt-in scheduled evaluation
and the query console send no header, so they get 403 in this mode.

**Rotation.** Each Lambda execution environment reads the secret once, at cold start, and keeps
that value until it is recycled. So after `put-secret-value`, warm Lambdas still accept only the
old value, and new ones accept only the new value. Expect 403s until every warm environment has
recycled and Backstage holds the new value. AWS states no maximum life for a warm environment
[VERIFY]. Set the new `rag.proxySecret` in Backstage and restart its backend right after the
`put-secret-value`. Plan a rotation as a short outage of the chat.

```bash
SECRET_ARN=$(aws cloudformation describe-stack-resources --stack-name RagRetrievalStack \
  --query "StackResources[?ResourceType=='AWS::SecretsManager::Secret' && contains(LogicalResourceId,'ProxySecret')].PhysicalResourceId" --output text)
aws secretsmanager put-secret-value --secret-id "$SECRET_ARN" --secret-string file://<file with the bare value>
```

## Alarms & audit
- Ops alarms (API 5xx, Lambda errors/throttles/p95, DLQ-visible, sync ExecutionsFailed) → the shared
  **`OpsAlerts`** SNS topic (`RagIngestionStack`). Production configuration requires
  `opsAlertEmail`; AWS still requires the recipient to confirm the SNS email subscription.
  `./scripts/deploy-dev.sh --preflight` WARNs while that subscription is `PendingConfirmation` (D-94).
- Alarms that fire on the first event (Sum ≥ 1), with their first action:

  | Alarm | Meaning | First action |
  |---|---|---|
  | `CapReachedAlarm` | An audit record has `errorKind = cost/over-cap`: the daily cap is spent and every user gets 429 until 00:00 UTC (D-94). | Check `/rag/audit-retrieval` for the callers (`sourceIp`). Anonymous traffic in mode `none` points to `secret-header` (ADR-0020). Raise `dailyCap` only after a cost review. |
  | `PermanentRetrievalErrorsAlarm` | An audit record has `errorKind = retrieval/permanent`: every question fails with 502, for example a Legacy or revoked model or a wrong KB id (D-86, D-94). | Read `errorDetail` in the audit record. Fix `modelArn` or the KB id and redeploy `RagRetrievalStack`. |
  | `BreakerUnrecognisedAlarm` | The circuit breaker got a message it could not identify as a Budgets notification. It logged `RAG_BREAKER_UNRECOGNISED` (`event: budget-notification-not-engaged`, with a `reason`) and the kill switch did **not** engage (D-97). | Read the breaker's log line. If the message was a real budget breach, engage the kill switch by hand (Emergency stop, above). Report the new message shape to the builder. |
  | `BudgetStopAlarm` (`BudgetStops-<source>`) | An exporter run neared its 15-minute timeout and started no new scope. The run is incomplete; the next run resumes from the saved scopes (D-96). | Nothing for 1 stop. Repeated stops mean the corpus is too large for 1 run: report it (per-scope fan-out, ticket 35). |
  | `StaleProjectAlarm` (`StaleProjects-<source>`) | A project or space could not be listed; it keeps its documents (D-74). | Check the token and the project. If it was withdrawn on purpose, follow "Withdrawn content" above. |
  | `QuarantineAlarm` (`QuarantinedDocuments-<source>`) | A document was quarantined (not UTF-8, over 1 MB, or a sidecar over the metadata cap); its old version stays indexed (D-61). | Read `RAG_INGEST_QUARANTINE` in the exporter log; fix the document at the source. |
- **Expect `SourceFreshnessAlarm-<source>` to fire on a fresh stack. It is not a fault.** It is the
  one alarm whose subject IS silence, so it sets `treatMissingData: BREACHING`: before the first
  successful sync there is no watermark to see, and it goes to ALARM after ~18h
  (`FRESHNESS_ALARM_WINDOW_HOURS` - derived from the schedule gap + run timeout + margin, D-40, not
  a written-down number). That is deliberate: answers start carrying `index.stale: true` at 48h
  (`indexWarnAfterHours`, [D-75](decision-log.md#d-75)), so ~18h leaves roughly 30h of lead time. It clears itself on the first completed sync, and since
  `opsAlarm` wires `addOkAction` too, the recovery mail arrives in the same channel. Investigating it
  before any sync has completed is investigating the alarm working correctly.
- Every `/query` (incl. edge-rejected) is audited to CloudWatch log group **`/rag/audit-retrieval`**,
  retained **30 days** (`RetentionDays.ONE_MONTH`). Correlate a user report by `traceId`.

  **The two paths differ on audit failure, and it matters when a record is missing.** An *answered*
  request fails **closed**: if the audit write fails, `handler.ts` returns the audit error instead of
  the answer, so a delivered answer always has a record (ADR-0019). An *edge-rejected* request —
  disallowed origin, wrong content-type, malformed body — is **best-effort**: the serving module's
  `AUDIT_FAILURE_POLICY` swallows an audit failure deliberately, so that a flood of malformed requests cannot amplify an
  audit-backend problem into a 500 outage. So **absence of a record for a rejected request does not
  prove the request never arrived.** Absence of a record for an answer would be a real defect.

  Note also that a request refused by API Gateway itself (throttling, a future protection layer)
  runs no Lambda, so it produces no audit record at all — look in API Gateway execution logs, not here.

  **Diagnosing a 👎 report.** The record carries `sourceIp`, `queryText`, `tier`, `outcome`,
  `status`, `traceId`, `errorDetail` (the AWS message or
  pause reason the response deliberately withholds), and — for an answer — `citedUris` and
  `contextUsagePercent`. Those last two are what let you tell the two failure modes apart:

  | what you see | what it means |
  |---|---|
  | `citedUris` are the **wrong documents** | retrieval, not generation. Check the corpus, the embedding, the deprecation filter |
  | `citedUris` are the **right documents** | generation. The model had the evidence and misread it |
  | `contextUsagePercent` very low | the answer leant on a fraction of what was retrieved — often a breadth or ranking problem |
  | `citedUris` empty on an answer | it answered without citing anything; check `AnswerPolicy` and the refusal path |

  Snippets are deliberately **not** recorded — the URI identifies the document, and copying
  document text into a second store would give it a second retention policy.

## P6b operational-readiness drill (destination account only)

The code establishes the controls below, but **this runbook is not evidence that they have been
performed**. Before pilot traffic, Hiba records the date, actor, command output and any failed
step for each item; no response-time or out-of-hours commitment is implied.

1. Replace `opsAlertEmail` in `deployment/production.json`, use the reviewed GitLab deployment
   path, then confirm the SNS subscription is no longer `PendingConfirmation`. Trigger and receive
   one harmless test alarm through the configured channel.
2. Verify every target CloudWatch audit/operational log group has `RetentionInDays=30`, and
   `FeedbackTable` has TTL enabled on `ttl`. DynamoDB TTL deletion is asynchronous; verify a
   short-lived test record becomes eligible, rather than claiming exact deletion at 30 days.
3. Confirm the `user:project$rag-system` filter appears on both deployed budgets (monthly and daily)
   and use Billing/Cost Explorer evidence to show target-account spend is attributed to that tag.
4. With the query pause latched, run the documented recovery exercise against a disposable,
   source-owner-approved canary: preserve the manifest/evidence snapshot, test restore/re-index,
   then verify S3, exact index and semantic retrieval before explicit resume. `RETAIN` is not a
   backup or a restore procedure.
5. Exercise the budget breaker and freshness pause separately. Record their linearization limits:
   neither cancels work already admitted or retracts an answer that was delivered; the query
   breaker does not stop ingestion.

Keep pilot traffic paused if any drill cannot be evidenced. The production config deliberately
rejects the checked-in `replace-me@example.invalid` recipient before review or deploy.

## Concurrent-sync safety - read before any manual ingestion

Each source is leased for the duration of a sync (`lock#<source>` on the freshness/control table,
D-28). The exporter takes the lease before its first write and keeps it until the workflow calls the
exporter again with `commit` or `release` (D-70), so a manual run that overlaps a scheduled sync **exports nothing for that source**, publishes
a `RAG ingestion skipped (<source>) - source already owned by a running sync` alert, and moves on.
That is the intended outcome, not a failure to retry around.

Before starting anything by hand, check whether the workflow is already running. **It fires twice a
day — 03:00 and 15:00 UTC — and may run for up to four hours**, so there are two windows to avoid,
not one (`SYNC_SCHEDULE_HOURS_UTC`):

```bash
SM=$(aws stepfunctions list-state-machines \
  --query "stateMachines[?contains(name,'SyncMachine')].stateMachineArn" --output text)
aws stepfunctions list-executions --state-machine-arn "$SM" --status-filter RUNNING
```

If an execution is running, wait for it. Invoking an export Lambda **directly** (console test, DLQ
redrive) also takes the lease, but releases it when it finishes, so it will not strand the source.
If a crashed run has left a lease behind, it expires on its own after the workflow timeout; inspect
it rather than deleting it blindly. **The item does not disappear at expiry** — expiry is a
condition-expression comparison (`attribute_not_exists(pk) OR leaseExpiresAt <= :now`), not a
DynamoDB TTL, so a stale lock still shows an `owner` and an `acquiredAt` and looks live. **Compare
`leaseExpiresAt` to now:** a timestamp in the past means the next run will simply take it and no
action is needed; only a future timestamp means the source is genuinely held. That is also why the
lease is safe rather than lucky — it is set to outlive the exporter's own timeout, so an expired
owner cannot still be writing when ownership transfers (`ingestion/common/lease.py`).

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

Note the two commands below do **different** things, and the difference caused a real overlap
hazard: `start-ingestion-job` re-indexes what is **already in S3** and never runs the exporters, so
it neither refreshes source content nor takes a lease. Running the state machine is what actually
re-exports.

## Re-ingest / refresh the corpus

To re-export **and** re-index (the normal "refresh from source" action), start the sync workflow so
it takes the source leases and records watermarks properly:

```bash
# Derived here too - this is the normal "refresh from source" action and a section an operator jumps
# straight to, but $SM is otherwise only set by the concurrent-sync check above. Without it this
# starts nothing and reports an invalid ARN.
SM="${SM:-$(aws stepfunctions list-state-machines \
  --query "stateMachines[?contains(name,'SyncMachine')].stateMachineArn" --output text)}"

aws stepfunctions start-execution --state-machine-arn "$SM" --name "manual-$(date -u +%Y%m%dT%H%M%SZ)"
```

To re-index existing S3 content only (for example after regenerating sidecars), start the ingestion
job directly. This does **not** advance a source watermark:

```bash
KB=<kb id>; DS=$(aws bedrock-agent list-data-sources --knowledge-base-id $KB \
  --query "dataSourceSummaries[?contains(name,'gitlab')].dataSourceId" --output text)
aws bedrock-agent start-ingestion-job --knowledge-base-id $KB --data-source-id $DS
# poll: aws bedrock-agent get-ingestion-job --knowledge-base-id $KB --data-source-id $DS --ingestion-job-id <id> --query 'ingestionJob.statistics'
```
- The dev seed's metadata sidecars are generated by `node scripts/gen-seed-sidecars.mjs` (run before
  deploy if you change `sample-corpus/`). `numberOfMetadataDocumentsScanned` should equal the doc count;
  `0` means sidecars are missing → freshness/citations degrade.
  **After regenerating, run the ingestion suite — `pnpm run check` will not catch a drifted sidecar.**
  That generator is a *second* implementation of a shape `ingestion/gitlab_export/content.py::build_sidecar`
  also owns, and the two have drifted before: when [D-44](decision-log.md#d-44) dropped `repo` and
  `path` from the Python builder, regenerating here silently reproduced the **old** shape.
  `ingestion/tests/test_sidecar_size_budget.py` now compares them — but it is a Python test, and
  `pnpm run check` runs no Python, so only `cd ingestion && python3 -m unittest discover -s tests -t .`
  (or CI's `ingestion` job) will tell you.

## Rollback
- **Bad `/query` behaviour:** redeploy `RagRetrievalStack` at the previous commit (fast, ~30s - it's
  Lambda + API config). Or flip `RETRIEVAL_BACKEND`/`modelArn` context back.
- **Cutover rollback (future):** the client endpoint switch is one-step reversible (ADR-0017), but
  the switch is **not in this repo**. It is `rag.apiBaseUrl` in the Backstage host's
  `app-config.yaml`, read by the backend plugin `@internal/plugin-rag-backend` (D-90). Set it to
  the legacy `RagStack` stage or the `RagRetrievalStack` one: that is the flip, and setting it back
  is the rollback. Restart the Backstage backend afterwards. Install and config:
  `frontend/packages/backstage-plugin-rag/README.md`.
- **Before concluding a flip did nothing, check `rag.transport`.** With `rag.transport: proxy` the
  widget uses the Backstage proxy fallback, so the flip point is `proxy.endpoints` -> `/rag` ->
  `target` instead. Flip whichever one is in force, not both blindly.
- **Corpus / ingestion state:** there is no one-step rollback for evidence. S3 objects, the exact
  index and the manifest are reconciled forward by the next sync, so recovery is "fix the source,
  then re-run the sync workflow", not "redeploy the previous revision". If corpus integrity is in
  doubt, engage the urgent-withdrawal pause first (it blocks every answer, above), then
  investigate - answering stays closed until you explicitly resume. `RETAIN` on a table is not a
  backup; demonstrate the snapshot/rebuild procedure you actually intend to rely on.
- **What each table's recovery actually is** (the answer to the line above, traced to the code, so
  nobody has to guess mid-incident). None of the four carries point-in-time recovery, and for three
  of them that is correct rather than an omission:

  | Table | If you lost it |
  | --- | --- |
  | `ExactIndexTable` | Derived from the corpus - a re-sync rebuilds it. |
  | `FreshnessTable` | Watermarks are rebuilt by a re-sync. **But see the warning below.** |
  | `CostTable` | Daily counters carry a TTL and self-correct at the next reset - but this table ALSO holds the latched **kill switch** (`pk='killswitch'`, deliberately no TTL). **See the warning below.** |
  | `FeedbackTable` | Raw verdicts carry a 30-day TTL by design (D-26 retains feedback one month), and `RETAIN` keeps them across a stack replacement. Nothing older than 30 days exists to restore. |

- **WARNING - replacing a table silently DISENGAGES the latched control it holds.** Both safety
  latches are a single row, and both read "absent" as "not engaged":

  | Latch | Row | Absent means |
  | --- | --- | --- |
  | Urgent withdrawal pause | `FreshnessTable`, `pk='pause'` | answering allowed |
  | Cost kill switch | `CostTable`, `pk='killswitch'` | agentic spend allowed |

  That default is correct (a fresh deploy has never written either row, and both fail CLOSED on a
  malformed one), which is exactly why absence after a REBUILD is dangerous: nothing errors. The
  likely trigger is a `cdk diff` showing a **replacement**, not a manual delete - `RETAIN` keeps the
  old table and hands you a fresh empty one. Re-syncing `FreshnessTable` is the sharpest case, since
  the workflow writes only watermarks. **Before any deploy that replaces either table, check whether
  its latch is engaged and re-engage it afterwards, confirming it reads back.**

## Known operational caveats (live-found)
- **An oversized sidecar is quarantined before it reaches Bedrock.** The Bedrock-KB cap is
  **1 KB of custom metadata / 35 keys per vector** ([D-25](decision-log.md#d-25) as amended), and
  one sidecar over it fails the whole ingestion job. The engine's `check_sidecar_cap` therefore
  quarantines a document whose sidecar is over 921 bytes or 30 keys, with reason `sidecar-over-cap`,
  before any write ([D-61](decision-log.md#d-61) amendment). The document is not indexed (an older
  version stays), answers carry `index.partial: true`, and `QuarantineAlarm` fires. The cause is
  usually a long **URL or title**. **Fix it upstream:** shorten the title or path, or drop that
  document from the approved scope. Measured headroom is pinned in
  `ingestion/tests/test_sidecar_size_budget.py`.
- **Create-once KB/index params need destroy+recreate** (D-22): changing the S3 Vectors index's
  non-filterable keys (or anything forcing KB replacement) fails with `409 AlreadyExists` on the fixed
  KB name. Procedure: delete the index (`aws s3vectors delete-index --vector-bucket-name <B>
  --index-name <I>` - not `delete-vectors`, which needs an explicit `--keys` list), then
  `cdk destroy RagIngestionStack` and deploy fresh. Safe in dev.
- **In production that procedure does not work as written, and the reason is the protections working
  correctly.** `RagIngestionStack` deploys with `terminationProtection: true`, so `cdk destroy` is
  **refused outright** until protection is disabled. Every stateful resource also carries
  `RemovalPolicy.RETAIN`, so a destroy — or a replacement — **orphans** them rather than deleting
  them, including the knowledge base, the one resource with a **fixed name** (`rag-s3v-kb`). A
  retained KB under that fixed name is precisely what `409 AlreadyExists` collides with, so "deploy
  fresh" hits the same error the procedure exists to escape. The corpus bucket, vector bucket and
  index use CloudFormation-generated names and do not collide.
  **Production sequence:** pause answering (urgent withdrawal, above) → disable termination
  protection on the stack → delete the vector index as above → `cdk destroy` → **manually delete the
  orphaned knowledge base** (`aws bedrock-agent delete-knowledge-base --knowledge-base-id <id>`),
  plus any other retained resource whose name the fresh deploy needs → deploy → run one full sync →
  verify before resume. Retained data is kept *on purpose*; deleting it is a deliberate act needing
  its own evidence, not a step to rush. This is a maintenance window **and** a manual cleanup.
- **A custom generation prompt template breaks citations** (D-23): leave `GENERATION_PROMPT_TEMPLATE`
  unset/`off`. A custom template makes RetrieveAndGenerate drop `retrievedReferences` → every answer refuses.
- **Upgrading an existing deployment migrates exact-index rows on the next sync** (D-29). The reader
  refuses rows without `exactEvidenceVersion: 1`, and nothing used to rewrite the legacy title-only
  ones: identifier writes are diffed against the manifest, so a document nobody edited kept its old
  row, and `start-ingestion-job` never touches DynamoDB. The manifest version is the signal - state
  at version 2 makes the next sync rewrite every eligible identifier once (bodies stay SHA-gated, so
  nothing is re-embedded) and persist the sync state at the current version (GitLab: 4, D-77).
  **Procedure for an upgrade:** deploy, run one full sync (see "Re-ingest / refresh the corpus" -
  the *workflow*, not `start-ingestion-job`), **check that run reported a complete export** (no
  `RAG ingestion export incomplete` alert), then confirm an identifier query returns an Exact Match
  rather than a backend error before opening access. If the run was incomplete the migration is
  deliberately left unfinished and the manifest stays at the old version - fix the unreadable
  source file and re-run; do not open access on a partially migrated index. Documents the run could not fetch keep
  their legacy rows and migrate on the first run that reads them. A genuinely empty destination
  account has no manifest and needs none of this.

## Teardown (dev)
A vector bucket only deletes when it is **empty**, and after any ingestion it is not — so a plain
`cdk destroy` stops at `DELETE_FAILED` on `RagIngestionStack`. Delete the index first; that is what
empties the bucket. (`delete-vectors` is the wrong tool here: it requires `--keys` and has no
delete-all form, so using it to empty an index means enumerating every vector.)

```bash
# 1. find the vector bucket and the index inside it
aws s3vectors list-vector-buckets
aws s3vectors list-indexes --vector-bucket-name <BUCKET_NAME>

# 2. delete the index - this is what empties the bucket
aws s3vectors delete-index --vector-bucket-name <BUCKET_NAME> --index-name <INDEX_NAME>

# 3. now the stacks can go. RetrievalStack first: it depends on IngestionStack.
pnpm exec cdk destroy RagRetrievalStack RagIngestionStack
```
The corpus S3 bucket auto-empties (dev `autoDeleteObjects`); prod uses `RETAIN`. Never `destroy` the
non-`Rag*` stacks. If a stack still sticks, its CloudFormation **Events** tab names the one resource
that blocked it.
