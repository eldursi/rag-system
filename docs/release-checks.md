# Release checks

Run these checks on each deploy, after the checks in `DEPLOYER.md` section 5. Run them in the dev
account first, then in production. Each row says what to run, what you expect, and what to do if it
fails. The [system map](system/system-map.md#where-it-runs) says which checks already passed in dev.

The checks cover these parts of the system:

| Area | What it checks |
|---|---|
| Query role IAM | Foundation models in 6 EU Regions; no DynamoDB `Scan` or `Query` |
| API endpoint and TLS | `REGIONAL` endpoint, TLS 1.2 or 1.3 only, access mode `BASIC` |
| Feedback emails | A thumbs-down emails `OpsAlerts`, at most 25 a day |
| Identifiers in the metadata file | The `STRING_LIST` attribute `identifiers` |
| CI install and template hash | pnpm through Corepack; a hash check before the deploy |
| Regression | The `DEPLOYER.md` checks and the alarm list |

Set these names first. They match `DEPLOYER.md` section 5.

```bash
RAG_BASE_URL="$(aws cloudformation describe-stacks --region eu-west-1 --stack-name RagRetrievalStack \
  --query "Stacks[0].Outputs[?starts_with(OutputKey,'QueryApiEndpoint')].OutputValue | [0]" --output text)"
QUERY_FN=$(aws lambda list-functions --region eu-west-1 \
  --query "Functions[?contains(FunctionName,'QueryFn')].FunctionName | [0]" --output text)
API_HOST="${RAG_BASE_URL#https://}"; API_HOST="${API_HOST%%/*}"; API_ID="${API_HOST%%.*}"
```

## Checks

The 4 must-pass checks are IAM-1, API-2 to API-4, FB-3 and META-1.

| Id | What to run | Expected result | If it fails |
|---|---|---|---|
| IAM-1 | `curl -sS -X POST -H 'Content-Type: application/json' -d '{"text":"<a question your approved pages answer>","idempotencyKey":"release-check-iam-1"}' "${RAG_BASE_URL}query"` | `"refused":false` and at least 1 entry in `citations`. In mode `secret-header`, this call returns 403 `request/forbidden`: the human asks the same question in Backstage. | `AccessDenied` in the query Lambda log means the role misses a model ARN. Stop and report with the log line. `"refused":true` with no citations: ask a question copied from an indexed page. |
| IAM-2 | `ROLE=$(aws lambda get-function-configuration --region eu-west-1 --function-name "$QUERY_FN" --query Role --output text)`, then `aws iam list-role-policies --role-name "${ROLE##*/}"` and `aws iam get-role-policy --role-name "${ROLE##*/}" --policy-name <NAME>` for each name | The `bedrock:InvokeModel` statements name `foundation-model` ARNs in exactly 6 Regions: eu-north-1, eu-west-3, eu-south-1, eu-south-2, eu-west-1, eu-central-1. No `*` Region. No `dynamodb:Scan` or `dynamodb:Query`. | A `*` Region or a `Scan` action means an old template is live. Stop and report: the deploy did not apply. |
| IAM-3 | After IAM-1, search the query log for denials: `aws logs filter-log-events --region eu-west-1 --log-group-name "/aws/lambda/$QUERY_FN" --filter-pattern AccessDenied --start-time $(( ($(date +%s) - 3600) * 1000 ))` | No events. | An event for the embedding model on `Retrieve` is a known open question `[VERIFY]`. Stop and report with the event. |
| API-1 | Before the deploy, from the repo: `pnpm exec cdk diff RagRetrievalStack` | `RestApi` is not shown as `[-/+]` or "replace". A change to `EndpointConfiguration`, `SecurityPolicy` or `EndpointAccessMode` shows as `[~]` (updated). | A replace means a new API id and URL. Stop and report. Do not deploy. |
| API-2 | After the deploy, wait about 15 min, then `aws apigateway get-rest-api --region eu-west-1 --rest-api-id "$API_ID" --query '{types:endpointConfiguration.types,policy:securityPolicy,mode:endpointAccessMode,status:apiStatus}'` | `types` is `["REGIONAL"]`, `policy` is `SecurityPolicy_TLS13_1_2_2021_06`, `mode` is `BASIC`, `status` is `AVAILABLE`. | `status` is `UPDATING` after 30 min, or the update is refused: `DEPLOYER.md` section 6. |
| API-3 | Read `RAG_BASE_URL` again and compare it with the value from before the deploy. The host `${API_ID}.execute-api.eu-west-1.amazonaws.com` must keep the same `API_ID`. | Same API id, so the URL is unchanged `[VERIFY]`. | A different URL: set the new one in Backstage (`DEPLOYER.md` section 4, step 9) and report both values. |
| API-4 | `curl -sS -o /dev/null --tlsv1.1 --tls-max 1.1 "${RAG_BASE_URL}query"`, then `curl -sS -o /dev/null -w '%{http_code}\n' --tlsv1.2 -X POST -H 'Content-Type: application/json' -d '{"text":" ","idempotencyKey":"release-check-api-4"}' "${RAG_BASE_URL}query"` | The first command fails at the handshake (a `curl` TLS error, no HTTP status). The second prints `400` (empty text, so no daily-cap unit is used). A local `curl` build without TLS 1.1 also fails the first command: use `openssl s_client -tls1_1 -connect "${API_HOST}:443"` `[VERIFY]` as a second check. | The first command gets an answer: the old policy is still live, so repeat API-2. The second fails: stop and report with the `curl -v` output. |
| API-5 | A human asks 1 question in Backstage. | Backstage shows an answer with at least 1 citation. The Backstage backend log shows no header-name error (`[VERIFY]`: a Regional API passes header names as sent). | A `403` in mode `secret-header` points to a header name that changed case. Stop and report with the backend log. |
| FB-1 | Before the deploy: `pnpm exec cdk diff RagIngestionStack RagRetrievalStack`. Find `FeedbackTable` (in `RagRetrievalStack`, `infra/retrieval-stack.ts`). | `FeedbackTable` is not `[-/+]`. It has a `StreamSpecification`. | A replace would delete feedback items. Stop and report. Do not deploy. |
| FB-2 | `TOPIC=$(aws sns list-topics --region eu-west-1 --query "Topics[?contains(TopicArn,'OpsAlerts')].TopicArn \| [0]" --output text)`, then `aws sns list-subscriptions-by-topic --region eu-west-1 --topic-arn "$TOPIC" --query 'Subscriptions[].[Protocol,Endpoint,SubscriptionArn]' --output text` | 1 `email` subscription with an ARN (not `PendingConfirmation`). | `PendingConfirmation`: the human confirms the email (`DEPLOYER.md` section 4, step 9). No email arrives until then. |
| FB-3 | `TRACE=<traceId from an answered /query>`, then `curl -sS -X POST -H 'Content-Type: application/json' -d "{\"traceId\":\"$TRACE\",\"verdict\":\"down\",\"category\":\"outdated\",\"comment\":\"release check fb-3\"}" "${RAG_BASE_URL}feedback"`. Or run the Bruno collection in `bruno/rag-system` (`bru run --env dev`): request 9, `Feedback - thumbs down`, sends it with the `traceId` of request 1 | HTTP 200 or another 2xx. In about 6 minutes, 1 email arrives with the attribute `source = feedback`. The subject has only the count. The body shows the `traceId`, `category` and `comment`. It shows no `sourceIp` and no question. Valid `category` keys: `not-factually-correct`, `outdated`, `missing-source`, `other` (`FEEDBACK_CATEGORIES`, `src/modules/ports/feedback-port.ts`). A 400 names the bad field. | No email after 10 min: `DEPLOYER.md` section 6. |
| FB-4 | Send the same `curl` as FB-3 again, with the same `traceId` and `"verdict":"down"`. Wait 10 min. | No second email, because the stored verdict was already `down`. | A second email means the repeat check fails. Stop and report with both `traceId` values. |
| FB-5 | `aws cloudwatch describe-alarms --region eu-west-1 --alarm-name-prefix RagRetrievalStack-FeedbackNotify --query 'MetricAlarms[].[AlarmName,StateValue]' --output text`, then `aws sqs get-queue-attributes --region eu-west-1 --queue-url <FeedbackNotifyFailureQueue URL> --attribute-names ApproximateNumberOfMessages` | The alarm is `OK` (or `INSUFFICIENT_DATA` before the first call). The queue has `0` messages. Live alarm names are `<stack>-<logical id>-<suffix>`, so the command uses a prefix. | `ALARM`: `docs/RUNBOOK.md` row `FeedbackNotifyErrorsAlarm`, and `DEPLOYER.md` section 6. |
| META-1 | After the next sync (`DEPLOYER.md` section 5, check 2): `aws cloudwatch describe-alarms --region eu-west-1 --alarm-name-prefix RagIngestionStack-S3VectorsKbKbIngestionFailureAlarm --query 'MetricAlarms[].StateValue' --output text`, then `aws bedrock-agent get-ingestion-job --region eu-west-1 --knowledge-base-id <KB_ID> --data-source-id <DS_ID> --ingestion-job-id <JOB_ID> --query 'ingestionJob.statistics'` | The alarm is `OK`. `numberOfDocumentsFailed` is `0` (exact key `[VERIFY]`: read the whole `statistics` object). | `KbIngestionFailure` in `ALARM`, or failed documents above 0: `DEPLOYER.md` section 6. A possible cause: the Knowledge Base refuses the `STRING_LIST` attribute. |
| META-2 | `aws s3vectors get-index --region eu-west-1 --vector-bucket-name <BUCKET> --index-name <INDEX> --debug 2>&1 \| grep -o '"indexMode":"[A-Z]*"'` | `"indexMode":"ENHANCED"`. AWS CLI 2.36.43 hides `indexMode` in its normal output, so read the raw reply with `--debug`. | Any other mode, or a changed dimension or metric: stop and report. The index settings are a one-way door (`AGENTS.md`). |
| META-3 | Pick 1 GitLab document that declares identifiers. Read its metadata file: `aws s3 cp s3://<CORPUS_BUCKET>/gitlab/<path>.metadata.json -`. The metadata file sits next to the document as `<file>.md.metadata.json`; list the prefix first to find a path. | The JSON has `identifiers` with a list of `kind#value` strings, at most 10. A document with no identifiers has no `identifiers` key. | No `identifiers` key on a document that declares them: the last sync did not rewrite it. Run a sync again, then stop and report. |
| META-4 | Nothing on a deploy. | The filter test over 10 identifier fixtures belongs to ticket 39. It settles whether a KB `equals` filter matches a list element, and whether the 35-key limit counts a list as 1 key. | None. |
| CI-1 | Read the log of the pipeline run, in the install step. | The log shows the pnpm version from Corepack: `12.11.2` (the `packageManager` pin in `package.json`). No `get.pnpm.io` download. | A Corepack hash error means the pinned hash does not match. Stop and report: `package.json` would need a change. |
| CI-2 | Open the review job artifact `deployment-review.json`. | The file has `templatesSha256`: 64 hex characters. | No such key: the job ran an old revision. Run `DEPLOYER.md` section 4, step 4 again. |
| CI-3 | Run the deploy job after the review job, on the same revision. | The hash check passes. The job does not print "the synthesized templates differ from the reviewed templates". The hash in CI matches the local hash `[VERIFY]`. | A refusal means the templates changed: run the review job again and approve the new diff. A refusal on an unchanged revision means CI output is not repeatable. Stop and report with both hashes. |
| REG-1 | `DEPLOYER.md` section 5, checks 1 to 7. | Each check shows its "Worked when" result. | Follow `DEPLOYER.md` section 6. Report any result that page does not describe. |
| REG-2 | Before and after the deploy: `aws cloudwatch describe-alarms --region eu-west-1 --alarm-name-prefix Rag --query 'length(MetricAlarms)'` | The count after is the count before, plus each alarm the reviewed diff adds. Every live alarm name starts with `RagIngestionStack-` or `RagRetrievalStack-`. The full list of 31 alarms assumes both sources and every optional alarm; a deploy with fewer sources has fewer. | A count lower than the template defines: stop and report the missing names. |

## Order

```mermaid
flowchart LR
  A[1. cdk diff in dev] --> B[2. Deploy to dev]
  B --> C[3. Run the checks]
  C --> D[4. Write the dated proof file]
  D --> E[5. Production through CI]
```

1. Run API-1 and FB-1 in dev. Stop if either shows a replace.
2. Deploy to dev (`docs/deploy-dev-from-a-laptop.md`).
3. Wait about 15 min for the TLS policy. Run every check above.
4. Record the commands and the full output in a new file, `docs/archive/live-proof-<date>.md`, in the style of
   [live-proof-2026-11-26.md](archive/live-proof-2026-11-26.md). Add it to `nav` in `mkdocs.yml`.
5. Deploy to production through GitLab CI (`DEPLOYER.md` section 4). Run the checks again. CI-1 to CI-3
   run in the pipeline itself.
