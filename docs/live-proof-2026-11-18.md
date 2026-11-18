# Live proof: dev deployment of 2026-11-18

> Dated record of 2026-11-18 at commit 0ff7bc7 (the commit when this page was written). Later decisions: D-107 (CDK makes the tagged model profile), D-108 (new audit trace names), D-109 (old `RagStack` deleted), D-110 to D-112. For the company account, start at `DEPLOYER.md`.

This page records 3 things: what the first development deploy proved, what it did not prove, and how
the owner can repeat each check. Every fact comes from the session log of 2026-11-18 and from this
repository.

| Item | Value |
|---|---|
| Account and region | 284455008985, eu-west-1 |
| Stacks | `RagIngestionStack`, `RagRetrievalStack` |
| Knowledge Base | `V6FGDQ4WNO` |
| Data sources | `OZEC9DBED9` (gitlab), `WCWWPSFPUH` (confluence) |
| Endpoint | `https://0qzntenr1c.execute-api.eu-west-1.amazonaws.com/prod/` |
| Generation model | `eu.anthropic.claude-haiku-4-5-20251001-v1:0` |
| Source configured | placeholder `gitlabProjects=meridian/handbook`, so the query path has a source |

## What was proven

Each row names a claim and the evidence for it.

| Claim | Evidence line |
|---|---|
| Preview creates only new resources. | Preview: 120 added, 0 removed, no replacement. |
| The deploy works end to end. | Deploy attempt 6 succeeded (see the lessons below). |
| The seed corpus is indexed. | Ingestion job `B4TUDYOGDN` indexed 11/11 seed documents. |
| The index has the expected shape. | `GetIndex` printed dimension 1024 and metric cosine. |
| The source commit is transactional. | `CommitSource` invoked directly: commit as the lease owner wrote the watermark and deleted the lock. |
| A second owner cannot commit. | The same call as a different owner returned `LeaseLost`. |
| The deployed API passes the smoke test. | `SMOKE OK`, 7/7 PASS. |
| A grounded question gets a cited answer. | Cited answer returned. |
| An out-of-corpus question is refused. | Refusal returned. |
| An identifier question gets an answer. | Identifier answer returned. |
| The operator pause blocks answers. | HTTP 503 `freshness/paused`. |
| The daily cap blocks questions past 10. | HTTP 429 `cost/over-cap` at 10. |
| Every outcome is audited. | Audit records for answered, refused, error and rejected requests carry `outcome`, `status`, `errorKind`, `retrievalTrace` and `citedUris`. |
| Observability exists. | The dashboard is present and the 3 query alarms are `OK`. |
| A freshness alarm fires when no sync has run. | `SourceFreshnessAlarm-gitlab` is in `ALARM` (no successful sync yet; expected, see the [RUNBOOK](RUNBOOK.md)). |
| A failed sync cleans up. | Workflow run: `Export-gitlab`, `NotifyFailure`, `ReleaseLockOnFailure`, `SyncFailed` (HTTP 401, no token). The lease was released and the watermark kept. |
| The alert email subscription. | `PendingConfirmation` at the time of this deploy. The SNS email subscription was confirmed on 2026-11-18. Delivery of a test alarm is not yet recorded. |
| Model availability in this account. | Haiku 4.5 and Sonnet 4.6 accept calls. The 5.x models answer "not available for this account". Sonnet 4.5 is Legacy and refused. |

## Deploy lessons

The deploy needed 6 attempts. Each failure produced a fix.

| Attempt | What happened | Lesson and fix |
|---|---|---|
| 1 | Stopped at the CDK IAM approval prompt: no terminal was attached. | `deploy-dev.sh --deploy --yes` skips the prompt for a person who reviewed the diff. The deploy guide now says so (Step 11). |
| 2 | Re-run with the approval flag repeated. | Same cause as attempt 1. |
| 3 | First success, with Sonnet 4.5. | With no source, `/query` returns 502 ([D-35](decision-log.md#d-35), [D-72](decision-log.md#d-72)). |
| 4 | Redeployed with `--context gitlabProjects=meridian/handbook`. | One configured source gives the query Lambda something to enforce and creates the sync workflow. |
| 5 | Bedrock refused the Legacy Sonnet 4.5, so Haiku 4.5 was used. The retrieval stack rolled back on the Cost Anomaly monitor limit. | The default model is now Haiku 4.5 ([D-45](decision-log.md#d-45) amendment, [D-86](decision-log.md#d-86)). The preflight checks the model lifecycle and sends 1 probe token. |
| 6 | Added `anomalyMonitorArn` for the account's existing monitor. Success. | An account holds 1 AWS-services monitor, so the stack subscribes to it instead of creating one ([D-84](decision-log.md#d-84) amendment). The preflight flags this. |

The 4 lessons are:

- With no terminal, use `--yes`.
- A query path needs a source.
- Bedrock refuses a Legacy model, even when the account lists it as available.
- An existing anomaly monitor needs `anomalyMonitorArn`.

## Still unproven

| Item | What unlocks it |
|---|---|
| A real GitLab or Confluence sync | A source token in Secrets Manager (see [17_secrets_and_tokens.md](17_secrets_and_tokens.md)) and owner approval of the source. |
| The `ENHANCED` index mode | A check that reads it. The CLI 2.36.43 `GetIndex` has no `indexMode` field (ticket 51). Update 2026-11-18: proven later the same day. The raw `GetIndex` and `GetVectorBucket` bodies show `ENHANCED`, and ticket 51 is closed ([D-106](decision-log.md#d-106)). |
| Tagged spend in Cost Explorer | Activating the `project` cost-allocation tag, then up to 48 hours of waiting (ticket 02; [ADR-0018](adr/0018-scope-the-daily-budget-to-this-projects-cost-allocation-tag.md) amendment). |
| The stale-index warning after 48 hours | A completed sync, then an index whose watermark is over 48 hours old ([D-75](decision-log.md#d-75)). |
| The circuit breaker on a budget notification | A budget notification that reaches the breaker topic. It has not fired. |
| Alert email delivery | The SNS email subscription was confirmed on 2026-11-18. A test alarm delivered by email is not yet recorded. |

## How to test it yourself

Run all steps from the repository root. Set `AWS_PROFILE` for the development account, and set
`AWS_REGION=eu-west-1`.

1. Find the endpoint.

   ```bash
   export RAG_BASE_URL="$(aws cloudformation describe-stacks --region eu-west-1 --stack-name RagRetrievalStack \
     --query "Stacks[0].Outputs[?starts_with(OutputKey,'QueryApiEndpoint')].OutputValue | [0]" --output text)"
   echo "$RAG_BASE_URL"
   ```

   Expected: `https://0qzntenr1c.execute-api.eu-west-1.amazonaws.com/prod/`.

2. Run the smoke test. This is a short end-to-end check of the main paths. It spends 2 questions of the daily
   cap (40 in dev; the code default is 10). Run it once per day.

   ```bash
   pnpm run smoke
   ```

   Expected: 7 lines that start with `PASS`, then `SMOKE OK`.

3. Ask one question with curl.

   ```bash
   curl -s -X POST "${RAG_BASE_URL}query" -H 'content-type: application/json' \
     -d '{"text": "What is the first step of incident response?", "idempotencyKey": "manual-test-001"}'
   ```

   Look at these fields: `refused` (false for a grounded answer), `citations` (at least 1),
   `index.stale` (false while the newest watermark is under 48 hours old), `lane`, `latencyMs` and `traceId`. Use a new
   `idempotencyKey` for each question. (An idempotency key is a unique value that lets the system
   spot a repeated request.)

4. Read the audit record. Use the `traceId` from step 3.

   ```bash
   aws logs tail /rag/audit-retrieval --region eu-west-1 --since 15m | grep <traceId>
   ```

   Look for `outcome`, `status`, `errorKind`, `retrievalTrace` and `citedUris`.

5. Open the dashboard. In the AWS console, open CloudWatch, then Dashboards, and select the
   dashboard of `RagRetrievalStack`. To list the names:

   ```bash
   aws cloudwatch list-dashboards --region eu-west-1 --query "DashboardEntries[].DashboardName" --output text
   ```

6. Pause and resume answering. The [RUNBOOK](RUNBOOK.md#urgent-withdrawal-pause-blocks-every-answer)
   holds the details.

   ```bash
   FRESHNESS_TABLE=$(aws cloudformation describe-stack-resources --stack-name RagIngestionStack --region eu-west-1 \
     --query "StackResources[?ResourceType=='AWS::DynamoDB::Table' && contains(LogicalResourceId,'FreshnessTable')].PhysicalResourceId" --output text)
   pnpm run freshness:control pause --table "$FRESHNESS_TABLE" --operator <your-name> --reason "manual test"
   curl -s -o /dev/null -w '%{http_code}\n' -X POST "${RAG_BASE_URL}query" -H 'content-type: application/json' \
     -d '{"text": "test", "idempotencyKey": "manual-test-pause"}'
   ```

   Expected: `503`. The body names `freshness/paused`. To resume:

   ```bash
   pnpm run freshness:control resume --table "$FRESHNESS_TABLE" --operator <your-name> \
     --s3-verified --exact-verified --semantic-verified --verification-reference "manual test"
   ```

   Read the latch with `aws dynamodb get-item --region eu-west-1 --table-name "$FRESHNESS_TABLE" --key '{"pk":{"S":"pause"}}' --consistent-read --query 'Item.engaged.BOOL'`.
   Empty output means not paused.

7. See the daily cap counter.

   ```bash
   COST_TABLE=$(aws cloudformation describe-stack-resources --stack-name RagRetrievalStack --region eu-west-1 \
     --query "StackResources[?ResourceType=='AWS::DynamoDB::Table' && contains(LogicalResourceId,'CostTable')].PhysicalResourceId" --output text)
   aws dynamodb get-item --region eu-west-1 --table-name "$COST_TABLE" \
     --key "{\"pk\":{\"S\":\"count#$(date -u +%F)\"}}"
   ```

   The item holds today's count of agentic questions (UTC). Past the daily cap (40 in dev; the code default is 10), a question returns HTTP 429
   `cost/over-cap`. The counter resets on the next UTC day.

8. Confirm the alert email. Open the email from AWS Notifications at the `opsAlertEmail` address and
   click **Confirm subscription**. Then check:

   ```bash
   aws sns list-subscriptions --region eu-west-1 --query "Subscriptions[].[Endpoint,SubscriptionArn]" --output text
   ```

   Expected: a subscription ARN, not `PendingConfirmation`.

9. Run the Bruno collection. Open `bruno/rag-system/` in Bruno, select the `dev` environment and
   run the collection. On 2026-11-18 it passed 6/6 requests and 13/13 assertions against this
   deployment (grounded question, out-of-corpus refusal, identifier question, 400 on a missing
   idempotency key, feedback with the captured `traceId`, the dev console). Each query request
   spends 1 question of the daily cap (40 in dev; the code default is 10). See `bruno/README.md`. The collection now has 8 requests: a
   wrong-proxy-secret request (skipped in mode `none`) and a prompt-attack request were added after this run.