# Logging only our app's Bedrock prompts and answers: what is possible (2026-11-25)

> **Closed: D-153. Invocation logging is opt-in and off in dev.** This page is an archived record.

Owner question (2026-11-25): "I want the logging to only be for a specific bedrock or a specific knowledge base. Is
that possible or no?" and, after the first answer: "Are you sure? ... Search the internet." This page is the dated
record. 2 research subagents (AWS docs; then the web, with neutral briefs) and the chief of staff's own check.

## Short answer

**Not at the source.** Amazon Bedrock model invocation logging is 1 setting per account and Region. It logs "all
invocations in your AWS account used in Amazon Bedrock in a Region"
(https://docs.aws.amazon.com/bedrock/latest/userguide/model-invocation-logging.html, read 2026-11-25). Its
configuration has no field for a Knowledge Base, model, inference profile, IAM role or tag:

```
PutModelInvocationLoggingConfiguration(loggingConfig)
  loggingConfig = cloudWatchConfig | s3Config                      <- where to write
                + text / image / embedding / video / audio on-off  <- which data types
                  (nothing that says WHICH app, model or Knowledge Base)
```

Checked 3 ways on 2026-11-25: the API reference
(https://docs.aws.amazon.com/bedrock/latest/APIReference/API_LoggingConfig.html), the installed AWS SDK model
(botocore 1.44.11: `LoggingConfig` = `cloudWatchConfig`, `s3Config`, `textDataDeliveryEnabled`,
`imageDataDeliveryEnabled`, `embeddingDataDeliveryEnabled`, `videoDataDeliveryEnabled`, `audioDataDeliveryEnabled`;
`PutModelInvocationLoggingConfiguration` takes only `loggingConfig`), and a web search of AWS what's-new posts,
blogs, re:Post and GitHub (no scoping feature or request found).

## What can be scoped to our app

| Way | What it records | Scoped to | Native AWS | Catch | Source |
|---|---|---|---|---|---|
| **Our own Lambda log** (the query Lambda writes question, answer and cited passages to our own log group) | Exactly our text, nothing from the other project | Our app | Our code + CloudWatch Logs | A code change and a new store of personal data (owner decision) | `RetrieveAndGenerate` returns `output.text` and the cited passages: https://docs.aws.amazon.com/bedrock/latest/APIReference/API_agent-runtime_RetrieveAndGenerate.html |
| **CloudTrail data events** for our Knowledge Base (`AWS::Bedrock::KnowledgeBase`, selector on `resources.ARN`) | Who called, when, which Knowledge Base. Question or answer text: not confirmed `[VERIFY]` with 1 real event | Our Knowledge Base | Yes | A trail and data-event charges | https://docs.aws.amazon.com/bedrock/latest/userguide/logging-using-cloudtrail.html |
| Invocation logging + a CloudWatch Logs **subscription filter** on `identity.arn` (our Lambda role) into our own log group | A copy of our records | Our role, after delivery | Yes (standard CloudWatch Logs) | The account-wide log still receives every project's prompts first | Inference from CloudWatch Logs features; no Bedrock page shows it `[VERIFY]` |
| Invocation logging + Logs Insights or Athena filter on `identity.arn` or `modelId` | Our records, when you query | Our role or model, at query time | Yes | Same as above | https://docs.aws.amazon.com/bedrock/latest/userguide/model-invocation-logging.html |
| Knowledge Base logs (`APPLICATION_LOGS`) | Ingestion status per file only, no questions or answers | Our Knowledge Base | Yes | Not prompt logging | https://docs.aws.amazon.com/bedrock/latest/userguide/knowledge-bases-logging.html |
| An AWS account that holds only this app | Everything, which is then only ours | The account | Yes | An account move; production may already be separate (`[VERIFY]` with the owner) | "Only destinations from the same account and Region are supported" (user guide above) |

## Related facts

- Request metadata tags (2026-05) label calls in the logs; they do not limit what is logged, and `RetrieveAndGenerate`
  has no `requestMetadata` field (https://aws.amazon.com/about-aws/whats-new/2026/05/amazon-bedrock-request-level-usage-attribution/).
- Whether `RetrieveAndGenerate`'s inner model call writes invocation log records: AWS does not say; a third-party blog
  (Abstract Security, 2026-06-17) says it does. `[VERIFY]` with 1 test call.
- CloudWatch generative AI observability's "Model Invocations" view needs account-wide invocation logging
  (https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/model-invocations.html).

## What happened in dev

Invocation logging was deployed (`invocationLogging=on`, D-153) and turned off the same evening by the owner's choice,
because it also recorded the other project's prompts. The construct stays as an opt-in for an account that holds only
this app.
