# Release checks for the 2026-11-26 changes

> **A procedure, not a record.** `DEPLOYER.md` (section 5, check 6) runs the 4 must-pass checks below on a
> deploy. Which checks already passed in dev is on the [system map](system/system-map.md#where-it-runs).
> Record the results of a new run in a new dated proof file (see "Order").

7 changes were built on 2026-11-26. Run these scenarios in the dev account first, then in production. Each
row says what to run, what you expect and what to do if it fails.

| Change | Ticket | Decision | What it does |
|---|---|---|---|
| Query role IAM | 68 | [D-164](decision-log.md#d-164) | Foundation models in 6 EU Regions, no DynamoDB `Scan` or `Query` |
| GitLab compare walk | 56 M4 | [D-165](decision-log.md#d-165) | Tests only, no behaviour change |
| Identifiers in the metadata file | 39 | [D-166](decision-log.md#d-166) | New `STRING_LIST` attribute `identifiers` |
| Feedback emails | 71 | [D-167](decision-log.md#d-167) | A thumbs-down emails `OpsAlerts`, at most 25 a day |
| CI Corepack and template hash | 56 M8 | [D-168](decision-log.md#d-168) | pnpm through Corepack, hash check before deploy |
| REGIONAL API and TLS policy | 64 | [D-169](decision-log.md#d-169) | `REGIONAL`, TLS 1.2 or 1.3 only, access mode `BASIC` |
| `contextUsagePercent` kept | 56 L1 | [D-170](decision-log.md#d-170) | Docs only, nothing to test |

Set these names first. They match `DEPLOYER.md` section 5.

```bash
RAG_BASE_URL="$(aws cloudformation describe-stacks --region eu-west-1 --stack-name RagRetrievalStack \
  --query "Stacks[0].Outputs[?starts_with(OutputKey,'QueryApiEndpoint')].OutputValue | [0]" --output text)"
QUERY_FN=$(aws lambda list-functions --region eu-west-1 \
  --query "Functions[?contains(FunctionName,'QueryFn')].FunctionName | [0]" --output text)
API_HOST="${RAG_BASE_URL#https://}"; API_HOST="${API_HOST%%/*}"; API_ID="${API_HOST%%.*}"
```

## Scenarios

The 4 must-pass checks are S68-1, S64-2 to S64-4, S71-3 and S39-1.

| Id | Change (ticket, D-#) | What to run | Expected result | If it fails |
|---|---|---|---|---|
| S68-1 | 68, D-164 | `curl -sS -X POST -H 'Content-Type: application/json' -d '{"text":"<a question your approved pages answer>","idempotencyKey":"scenario-s68-1"}' "${RAG_BASE_URL}query"` | `"refused":false` and at least 1 entry in `citations`. In mode `secret-header`, this call returns 403 `request/forbidden`: the human asks the same question in Backstage. | `AccessDenied` in the query Lambda log means the role misses a model ARN. Stop and report with the log line. `"refused":true` with no citations: ask a question copied from an indexed page. |
| S68-2 | 68, D-164 | `ROLE=$(aws lambda get-function-configuration --region eu-west-1 --function-name "$QUERY_FN" --query Role --output text)`, then `aws iam list-role-policies --role-name "${ROLE##*/}"` and `aws iam get-role-policy --role-name "${ROLE##*/}" --policy-name <NAME>` for each name | `bedrock:InvokeModel` statements name `foundation-model` ARNs in exactly 6 Regions: eu-north-1, eu-west-3, eu-south-1, eu-south-2, eu-west-1, eu-central-1. No `*` Region. No `dynamodb:Scan` or `dynamodb:Query`. | A `*` Region or a `Scan` action means the old template is live. Stop and report: the deploy did not apply. |
| S68-3 | 68, D-164 | Search the query log for denials: `aws logs filter-log-events --region eu-west-1 --log-group-name "/aws/lambda/$QUERY_FN" --filter-pattern AccessDenied --start-time $(( ($(date +%s) - 3600) * 1000 ))` after S68-1 | No events. | An event for the embedding model on `Retrieve` is open `[VERIFY]` in D-164. Stop and report with the event. |
| S64-1 | 64, D-169 | Before deploy, from the repo: `pnpm exec cdk diff RagRetrievalStack` | `RestApi` shows `[~]` (updated) for `EndpointConfiguration`, `SecurityPolicy`, `EndpointAccessMode`. It does not show `[-/+]` or "replace". | A replace means a new API id and URL. Stop and report. Do not deploy. |
| S64-2 | 64, D-169 | After deploy, wait about 15 min, then `aws apigateway get-rest-api --region eu-west-1 --rest-api-id "$API_ID" --query '{types:endpointConfiguration.types,policy:securityPolicy,mode:endpointAccessMode,status:apiStatus}'` | `types` is `["REGIONAL"]`, `policy` is `SecurityPolicy_TLS13_1_2_2021_06`, `mode` is `BASIC`, `status` is `AVAILABLE`. Field names checked against a live `GetRestApi` on 2026-11-26 (`endpointConfiguration`, `securityPolicy`, `apiStatus`); `endpointAccessMode` appears only after this deploy sets it. | `status` `UPDATING` after 30 min, or an update refused: `DEPLOYER.md` section 6. |
| S64-3 | 64, D-169 | Read `RAG_BASE_URL` again and compare it with the value from before the deploy. The host `${API_ID}.execute-api.eu-west-1.amazonaws.com` must keep the same `API_ID`. | Same API id. The URL is unchanged `[VERIFY]` (D-169 says the id stays). | A different URL: set the new one in Backstage (`DEPLOYER.md` section 4, step 9) and report both values. |
| S64-4 | 64, D-169 | `curl -sS -o /dev/null --tlsv1.1 --tls-max 1.1 "${RAG_BASE_URL}query"`, then `curl -sS -o /dev/null -w '%{http_code}\n' --tlsv1.2 -X POST -H 'Content-Type: application/json' -d '{"text":" ","idempotencyKey":"scenario-s64-4"}' "${RAG_BASE_URL}query"` | The first command fails at the handshake (a `curl` TLS error, no HTTP status). The second prints `400` (empty text, no cap unit used). A local `curl` build without TLS 1.1 also fails the first one: use `openssl s_client -tls1_1 -connect "${API_HOST}:443"` `[VERIFY]` as a second check. | The first command answers: the old policy is still live, repeat S64-2. The second fails: stop and report with the `curl -v` output. |
| S64-5 | 64, D-169 | A human asks 1 question in Backstage. | Backstage shows an answer with at least 1 citation. No header-name error in the Backstage backend log (open `[VERIFY]` in D-169: Regional passes header names as sent). | A `403` in mode `secret-header` points to a header name that changed case. Stop and report with the backend log. |
| S71-1 | 71, D-167 | Before deploy: `pnpm exec cdk diff RagIngestionStack RagRetrievalStack`. Find `FeedbackTable`. | `FeedbackTable` is `[~]` with only `StreamSpecification` added. Not `[-/+]`. It is in `RagRetrievalStack` (`infra/retrieval-stack.ts`). | A replace would delete feedback items. Stop and report. Do not deploy. |
| S71-2 | 71, D-167 | `TOPIC=$(aws sns list-topics --region eu-west-1 --query "Topics[?contains(TopicArn,'OpsAlerts')].TopicArn \| [0]" --output text)`, then `aws sns list-subscriptions-by-topic --region eu-west-1 --topic-arn "$TOPIC" --query 'Subscriptions[].[Protocol,Endpoint,SubscriptionArn]' --output text` | 1 `email` subscription with an ARN (not `PendingConfirmation`). | `PendingConfirmation`: the human confirms the email (`DEPLOYER.md` section 4, step 9). No email arrives until then. |
| S71-3 | 71, D-167 | `TRACE=<traceId from an answered /query>`, then `curl -sS -X POST -H 'Content-Type: application/json' -d "{\"traceId\":\"$TRACE\",\"verdict\":\"down\",\"category\":\"outdated\",\"comment\":\"scenario s71-3\"}" "${RAG_BASE_URL}feedback"`. Or run the Bruno collection from `bruno/rag-system` (`bru run --env dev`): request 9, `Feedback - thumbs down`, sends it with the `traceId` of request 1 | HTTP 200 or 2xx. In about 6 minutes, 1 email arrives with the attribute `source = feedback`. The subject has only the count. The body shows the `traceId`, `category` and `comment`. It shows no `sourceIp` and no question. Valid `category` keys: `not-factually-correct`, `outdated`, `missing-source`, `other` (`FEEDBACK_CATEGORIES`, `src/modules/ports/feedback-port.ts`). A 400 names the bad field. | No email after 10 min: `DEPLOYER.md` section 6. |
| S71-4 | 71, D-167 | Send the same `curl` as S71-3 again, with the same `traceId` and `"verdict":"down"`. Wait 10 min. | No second email. The old image was already `down`. | A second email means the repeat skip fails. Stop and report with both `traceId` values. |
| S71-5 | 71, D-167 | `aws cloudwatch describe-alarms --region eu-west-1 --alarm-name-prefix RagRetrievalStack-FeedbackNotify --query 'MetricAlarms[].[AlarmName,StateValue]' --output text`, then `aws sqs get-queue-attributes --region eu-west-1 --queue-url <FeedbackNotifyFailureQueue URL> --attribute-names ApproximateNumberOfMessages` | The alarm is `OK` (or `INSUFFICIENT_DATA` before the first call). The queue has `0` messages. Live alarm names are `<stack>-<logical id>-<suffix>` (read 2026-11-26), so the command uses a prefix. | `ALARM`: `docs/RUNBOOK.md` row `FeedbackNotifyErrorsAlarm`, and `DEPLOYER.md` section 6. |
| S39-1 | 39, D-166 | After the next sync (`DEPLOYER.md` section 5, check 2): `aws cloudwatch describe-alarms --region eu-west-1 --alarm-name-prefix RagIngestionStack-S3VectorsKbKbIngestionFailureAlarm --query 'MetricAlarms[].StateValue' --output text`, then `aws bedrock-agent get-ingestion-job --region eu-west-1 --knowledge-base-id <KB_ID> --data-source-id <DS_ID> --ingestion-job-id <JOB_ID> --query 'ingestionJob.statistics'` | The alarm is `OK`. `numberOfDocumentsFailed` is `0` (exact key: `[VERIFY]`, read the whole `statistics` object). | `KbIngestionFailure` in `ALARM`, or failed documents above 0: `DEPLOYER.md` section 6. The cause may be that `STRING_LIST` is refused (open `[VERIFY]` 1 in D-166). |
| S39-2 | 39, D-166 | `aws s3vectors get-index --region eu-west-1 --vector-bucket-name <BUCKET> --index-name <INDEX> --debug 2>&1 \| grep -o '"indexMode":"[A-Z]*"'` | `"indexMode":"ENHANCED"`. AWS CLI 2.36.43 hides `indexMode` in its normal output, so read the raw reply with `--debug` (ticket 51 record in `docs/decision-log.md`). | Any other mode, or a changed dimension or metric: stop and report. This is a one-way door (`AGENTS.md`). |
| S39-3 | 39, D-166 | Pick 1 GitLab document that declares identifiers. Read its metadata file: `aws s3 cp s3://<CORPUS_BUCKET>/gitlab/<path>.metadata.json -` (the metadata file sits next to the document as `<file>.md.metadata.json`; list the prefix first to find a path). | The JSON has `identifiers` with a list of `kind#value` strings, at most 10. A document with no identifiers has no `identifiers` key. | No `identifiers` key on a document that declares them: the next sync did not rewrite it. Run a sync again, then stop and report. |
| S39-4 | 39, D-166 | Not part of this deploy proof. | The filter test over 10 identifier fixtures stays in ticket 39. It settles whether a KB `equals` filter matches a list element and whether the 35-key cap counts a list as 1 key. | None. |
| S56-1 | 56 M8, D-168 | Read the log of the first pipeline run, in the install step. | The log shows the pnpm version from Corepack: `12.11.2` (the `packageManager` pin in `package.json`). No `get.pnpm.io` download. | A Corepack hash error means the pinned hash does not match. Stop and report: `package.json` would need a change. |
| S56-2 | 56 M8, D-168 | Open the review job artifact `deployment-review.json`. | The file has `templatesSha256`: 64 hex characters. | No such key: the job ran an old revision. Run section 4, step 4 again. |
| S56-3 | 56 M8, D-168 | Run the deploy job after the review job, on the same revision. | The hash check passes. The job does not print "the synthesized templates differ from the reviewed templates". The hash is the same in CI as locally `[VERIFY]` (D-168, first real run). | A refusal means the templates changed: run the review job again and approve the new diff. A refusal on an unchanged revision means CI is not deterministic. Stop and report with both hashes. |
| R-1 | Regression | `DEPLOYER.md` section 5, checks 1 to 5. | Every check shows its "Worked when" result. | Follow `DEPLOYER.md` section 6. Report any result that page does not describe. |
| R-2 | Regression | Before and after the deploy: `aws cloudwatch describe-alarms --region eu-west-1 --alarm-name-prefix Rag --query 'length(MetricAlarms)'` | The count after is the count before plus 1 (`FeedbackNotifyErrorsAlarm`). All live alarm names start with `RagIngestionStack-` or `RagRetrievalStack-` (dev, 2026-11-26: 29 before). The full list of 31 assumes both sources and every optional alarm; a deploy with fewer sources has fewer. | A lower count than the template defines: stop and report the missing names. |

## Order

```mermaid
flowchart LR
  A[1. cdk diff in dev] --> B[2. Deploy to dev]
  B --> C[3. Run the scenarios]
  C --> D[4. Write the dated proof file]
  D --> E[5. Production through CI]
```

1. Run S64-1 and S71-1 in dev. Stop if either shows a replace.
2. Deploy to dev (`docs/deploy-dev-from-a-laptop.md`).
3. Wait about 15 min for the TLS policy. Run every scenario above.
4. Record the commands and the full output in a new file, `docs/archive/live-proof-<date>.md`, in the style of
   [live-proof-2026-11-26.md](archive/live-proof-2026-11-26.md). Add it to `nav` in `mkdocs.yml`.
5. Deploy to production through GitLab CI (`DEPLOYER.md` section 4). Run the scenarios again, except S56-1 to S56-3 run in the pipeline itself.

Sources: the decision-log entries D-164 to D-170 in [decision-log.md](decision-log.md), read 2026-11-26.
