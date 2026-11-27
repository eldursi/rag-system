# The cost of 1 request: where to get the model tokens (2026-11-25)

> **Closed: D-153. The cost widget is built.** This page is an archived record.

Ticket 75, research part. The owner adopted the idea of a cost per request in the audit record
([D-150](../../decision-log.md#d-150)). `RetrieveAndGenerate` returns no token counts, so the first question is where
the model tokens of 1 request can come from, and what personal data each way stores. This page is a dated record.
No AWS resource was created or changed.

**Method.** 1 research agent read the AWS docs, the AWS Price List API and the what's-new posts, and made read-only
calls in dev (eu-west-1): CloudTrail `LookupEvents`, CloudWatch `ListMetrics`, `GetModelInvocationLoggingConfiguration`
and 1 Cost Explorer `GetCostAndUsage` call (about 0.01 USD). It had the system facts and none of our verdicts.
The chief of staff re-checked the claims that decide the choice (marked **checked**): the CloudTrail events were read
whole, and the metric dimensions were listed again. `[VERIFY]` marks a claim no one proved. All sources were read on
2026-11-25.

## Short answer

- `RetrieveAndGenerate` and `RetrieveAndGenerateStream` return no usage
  (https://docs.aws.amazon.com/bedrock/latest/APIReference/API_agent-runtime_RetrieveAndGenerate.html,
  https://docs.aws.amazon.com/bedrock/latest/APIReference/API_agent-runtime_RetrieveAndGenerateStream.html).
- Our own 2 calls already return exact usage: `ApplyGuardrail` (guardrail units) and the judge's `Converse` (tokens).
- **New finding (checked).** CloudTrail already records the token counts of the model calls that Bedrock makes inside
  `RetrieveAndGenerate`. The events hold no prompt text. They carry no id that links them to our request.
- CloudWatch has exact token totals per minute for our application inference profile (**checked**).
- Proposal: exact values for our own calls in the audit record, and the daily cost on the dashboard from CloudWatch
  metrics. The owner picks (see "Choices").

## What 1 question calls (dev, CloudTrail, checked)

A question in dev on 2026-11-19 (sample corpus, query Lambda `RagRetrievalStack-QueryApiQueryFn…`) produced these
CloudTrail events in eu-west-1. Each event was read whole.

| Call | Who calls | Seen in CloudTrail | Example (event time, UTC) |
|---|---|---|---|
| Titan V2 embedding of the question | Bedrock, as the KB role (session `BKB-Retrieve-<KB id>-<uuid>`) | `InvokeModel`, `additionalEventData.inputTokens` | 06:47:50, 16 tokens |
| Generation of the answer | Bedrock, for the query Lambda (`invokedBy: bedrock.amazonaws.com`, `inScopeOf.credentialsIssuedTo` = the Lambda ARN) | `Converse` on the application inference profile, `maxTokens: 800`, our guardrail with `trace: enabled`; `additionalEventData.inputTokens`, `outputTokens`, `inferenceRegion` | 06:48:05, event `cce7e8ce-…`: 3,706 in, 397 out, `eu-north-1` |
| A second model call, probably the rewrite of a follow-up question `[VERIFY]` | Bedrock, for the query Lambda | `Converse`, `maxTokens: 2048`, no guardrail | 06:47:54: 686 in, 24 out |
| The answerability judge (ours) | The query Lambda | `Converse`, `maxTokens: 8` | 06:48:06: 400 in, 5 out |
| The grounding check (ours) | The query Lambda | Not a management event; its response has `usage` | — |

- The events hold `modelId`, `inferenceConfig` and `guardrailConfig` in `requestParameters`. They hold no question,
  passage or answer (**checked**).
- The 2048-token call and the generation call at 06:47:56 share 1 access key id (`ASIA…6KP4`), which is not the
  Lambda's own key. This suggests that 1 key belongs to 1 `RetrieveAndGenerate` call. That is an observation, not a
  documented rule `[VERIFY]`.
- 2 generation events on 2026-11-18 carry no `additionalEventData` and no error (research agent). So CloudTrail
  does not always carry the counts. The cause is `[VERIFY]`.
- AWS documents token counts in CloudTrail only for streaming calls: the stream-completion event "carries the token
  counts for the invocation, which aren't known until the stream is fully consumed and so can't be included in the
  event for the API call itself"
  (https://docs.aws.amazon.com/bedrock/latest/userguide/logging-using-cloudtrail.html, **checked**). This implies
  that a non-streaming event includes them; the events above show it.

## Measured cost of 1 question (sample corpus, not real content)

Prices: AWS Price List API, eu-west-1. Claude Haiku 4.5 on the `eu.` profile: 1.10 USD per million input tokens,
5.50 per million output tokens. Titan V2: 0.000026004 USD per 1,000 tokens.

| Part | Tokens (4 generation events, 3 judge events) | USD |
|---|---|---|
| Generation | 3,710 in, 267 out (average) | 0.00555 |
| Follow-up rewrite, when the question continues a session | 686 in, 24 out | 0.00089 |
| Judge | 322 in, 5 out (average) | 0.00038 |
| Embedding | 16 in | 0.0000004 |
| Guardrails (in `RetrieveAndGenerate` and the grounding check) | Not per request in these events | about 0.001 (estimate) |

So 1 question cost about 0.007 USD on the sample corpus, and about 0.008 USD on a follow-up (estimate, from 4
questions). The sample documents are short. Real chunks are up to 512 tokens (ADR-0021), so real questions cost more.

## Guardrail units and prices

`ApplyGuardrail` returns `usage` (https://docs.aws.amazon.com/bedrock/latest/APIReference/API_runtime_GuardrailUsage.html).
A text unit is 1,000 characters. Prices from the AWS Price List API, eu-west-1 (the research agent matched fields to
usage types by name; 3 rows match the November dev bill by arithmetic):

| `usage` field | Usage type | USD per unit |
|---|---|---|
| `contentPolicyUnits` | `EU-Guardrail-ContentPolicyUnitsConsumed` | 0.00015 |
| `contextualGroundingPolicyUnits` | `EU-Guardrail-ContextualGroundingPolicyUnitsConsumed` | 0.0001 |
| `sensitiveInformationPolicyUnits` | `EU-Guardrail-SensitiveInformationPolicyPaidUnitsConsumed` | 0.0001 |
| `topicPolicyUnits` (ticket 72) | `EU-Guardrail-TopicPolicyUnitsConsumed` | 0.00015 |

The guardrail that runs inside `RetrieveAndGenerate` is billed too, but its units never reach our response. CloudWatch
has them as totals: namespace `AWS/Bedrock/Guardrails`, metric `TextUnitCount`, by guardrail, version and policy type.

## The ways to get the model tokens

| # | Way | Per request? | When | Link to our request | Text it stores | Extra cost | Source |
|---|---|---|---|---|---|---|---|
| 1 | `usage` of our own calls (`ApplyGuardrail`, judge `Converse`) | Yes, exact | In the same call | The same call | None | None | API references above; https://docs.aws.amazon.com/bedrock/latest/APIReference/API_runtime_Converse.html |
| 2 | Generate with `Retrieve` plus `Converse` (the D-100 path) | Yes, exact, guardrail units in the trace | In the same call | The same call | None | None | D-100; Converse API reference |
| 3 | CloudTrail management events | Yes, per model call | Delayed `[VERIFY]` how long | None: only the Lambda ARN, the time and the access key | None (**checked**) | Free in Event history (90 days); `LookupEvents` 2 calls a second | https://docs.aws.amazon.com/awscloudtrail/latest/userguide/view-cloudtrail-events.html |
| 4 | Model invocation logging | Yes, for the calls it covers | Delayed | `requestId` of the model call; `requestMetadata` only on our own `Converse` | Full prompts (template, passages, question) and answers, unless text delivery is off `[VERIFY]` that counts remain | CloudWatch Logs ingest and storage | https://docs.aws.amazon.com/bedrock/latest/userguide/model-invocation-logging.html |
| 5 | CloudWatch metrics for the application inference profile | No, totals per minute | About 1 minute | None | None | None | https://docs.aws.amazon.com/bedrock/latest/userguide/monitoring-runtime-metrics.html |
| 6 | An estimate in the Lambda (from answer length and a calibrated prompt size) | Yes, an estimate | In the request | The same request | None | None | — |
| 7 | `CountTokens` | An estimate only: the service builds the prompt, and the uncited passages never reach us | 1 extra call | The same request | None | Free | https://docs.aws.amazon.com/bedrock/latest/userguide/count-tokens.html |
| 8 | Cost Explorer or CUR 2.0 | No, hourly or daily | Up to 24 hours | Cost tags | None | Small | https://docs.aws.amazon.com/bedrock/latest/userguide/cost-mgmt-application-inference-profiles.html |

Notes on the rows:
- **Row 4.** Invocation logging covers "calls made through the `bedrock-runtime` endpoint". No page says whether it
  records the model calls inside `RetrieveAndGenerate` `[VERIFY]`. It is off in dev (`GetModelInvocationLoggingConfiguration`
  returned `{}`). It is 1 setting per account and Region.
- **Row 5 (checked).** `ListMetrics` in eu-west-1 shows `InputTokenCount` series with `ModelId=<profile-id>`, our
  application inference profile, apart from `ModelId=eu.anthropic.claude-haiku-4-5-20251001-v1:0`. The docs list the
  `ModelId` dimension but do not say that an application profile id is a value. Both the generation and the judge use
  this profile, so its totals are the model cost of the query path.
- **Row 7.** The `CountTokens` page says some Claude models launched with cross-Region inference only "don't support
  CountTokens on `bedrock-runtime`". The Haiku 4.5 model card lists it as supported. `[VERIFY]` with a test call.

## Choices (the owner picks 1)

1. **Exact where we can, totals from CloudWatch (proposal).** The audit record gets the exact units of our own calls:
   the grounding check's guardrail units and the judge's tokens, priced from configuration. The dashboard's daily cost
   comes from CloudWatch metric math: tokens of the application profile, `TextUnitCount` per guardrail policy, times
   the configured prices. The cost of the generation call in 1 request is not in the audit record; when someone needs
   it, CloudTrail Event history shows it for 90 days.
   - Gain: no new store of text, no estimate that looks like a measurement, little code, exact daily totals.
   - Cost: the ticket's "Done when" changes: the daily cost comes from CloudWatch, not from the audit records.
2. **Choice 1 plus an estimate per request.** The audit record also gets an estimated generation cost, marked
   `estimate`: a prompt size calibrated against CloudTrail each month, plus the answer length. Gain: a rough per-request
   number. Cost: an estimate that can drift; a monthly calibration task.
3. **The Converse path (D-100).** Exact and in the same call. But it changes how answers are made, and ticket 21 must
   first compare it with `RetrieveAndGenerate` on the golden set. It also loses Bedrock sessions (D-120): we would send
   the history ourselves. Choose it for answer quality, not for cost data.

Not proposed:
- **Model invocation logging.** By default it stores every prompt and answer, which can hold personal data. It is not
  proven to cover the calls inside `RetrieveAndGenerate`.
- **A job that matches CloudTrail events to requests.** The events carry no request id. With several requests in flight,
  a match by time is a guess. `LookupEvents` "is limited to two per second, per account, per Region"
  (https://docs.aws.amazon.com/awscloudtrail/latest/userguide/view-cloudtrail-events-cli.html, research agent).

## Where this page disagrees with earlier records (agent-written)

1. [why-not-native-aws-2026-11-25.md](../../research/why-not-native-aws-2026-11-25.md), "Cost at 25 users", assumed 12 chunks of
   about 450 tokens plus a 300-token prompt (5,700 input tokens) and 0.0114 USD a question. The sample corpus measured
   3,706 to 3,716 input tokens. That page's estimate stays a fair upper bound for real chunks; it is not measured.
2. The same page counted 1 model call per question. A follow-up question can add a second call (686 in, 24 out in the
   event above), about 0.0009 USD. That page did not include it.
3. The same page counted the grounding check as the only guardrail cost. The guardrail inside `RetrieveAndGenerate` is
   billed too (content filters and PII masking on the input and the answer).
4. None of this changes D-147: the 0.07 USD rule of thumb in `DEPLOYER.md` stays far above the measured cost.

## Sources

All read 2026-11-25. AWS docs are linked above. AWS APIs (eu-west-1, read-only): CloudTrail `LookupEvents`
(2026-11-19T06:47–06:49Z, 22 events read whole), CloudWatch `ListMetrics` (`AWS/Bedrock`, `InputTokenCount`),
Bedrock `GetModelInvocationLoggingConfiguration`, Cost Explorer `GetCostAndUsage` (by the research agent), and the
AWS Price List API (`AmazonBedrockFoundationModels`, `AmazonBedrock`). Repo: ticket 75, D-100, D-120, D-147, ADR-0021.
