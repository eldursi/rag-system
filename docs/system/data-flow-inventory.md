# Data-flow inventory (draft)

**Status: draft, 2026-11-18 (ticket 33); updated 2026-11-25 and 2026-11-26.** This page lists every kind of data the
system stores, where it lives and how long it stays. The owner has not yet filled the 4 items marked `OWNER:`
(rows "Query text", "Feedback comments", "Audit records" and "Bedrock model invocation logs"; see
[Owner placeholders](#owner-placeholders)).

- Every other cell comes from the code and infrastructure files of this repo: `infra/ingestion-stack.ts`,
  `infra/retrieval-stack.ts`, `infra/constructs/`, `src/adapters/` and `ingestion/`.
- The retention values are the values set in the code. They are not measured values.
- The names are CDK construct IDs (the names used in the code). CloudFormation adds the stack prefix and a
  hash to the real name of each resource.

## Where personal data goes

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 200, "nodeSpacing": 30, "rankSpacing": 30}}}%%
flowchart TD
  Q(["Question from the reader"]) --> L["Query Lambda, eu-west-1"]
  L --> A["Audit log: question and source IP, 1 month"]
  L --> B["Bedrock, EU Regions: prompt and answer, not stored by this repo"]
  L --> F["Feedback table: comment and source IP, 30 days"]
  F --> E["Thumbs-down email to the alarm inbox: comment, no source IP, kept by the inbox"]
  L --> C["Conversation table: last 3 turns, deleted some time after 24 h"]
  B --> S["Bedrock session, rollback path only: earlier turns, about 24 h [VERIFY]"]
  B --> I["Invocation log, only if invocationLogging=on: 1 month"]
  classDef personal stroke:#c53030,stroke-width:3px
  classDef transit stroke:#2b6cb0,stroke-width:3px
  class A,F,S,I,E,C personal
  class B transit
```

- Red border: a store that holds personal data. Blue border: data in transit to a service that this repo
  does not store. The rows below give the sources.

## EU residency

EU residency means the data stays in the EU. An inference profile is a setting that lets Bedrock pick a
Region for a call. A reranker is a model that puts the found passages in a better order.

| Call or resource | Region(s) | When | Decision |
|---|---|---|---|
| Both stacks (groups of AWS resources) | eu-west-1 | Always | `assertEuWest1`, rule 1 of `AGENTS.md` |
| Model calls | Any EU Region of the `eu.` profile; not strictly eu-west-1 | Always: `eu.` inference profiles, or application profiles whose destination Regions the deploy check accepts | `assertEuModelArn`, `infra/model-residency.ts`, D-45, D-56; ADR-0017 accepted risk 5 |
| Query embedding and `QueryVectors` (question text) | eu-west-1: the Knowledge Base's own embedding model and the S3 Vectors index | Default path: `generationPath=converse` with `retrievalMode=hybrid` | D-180 |
| Rerank (query text and retrieved passages) | eu-central-1: the only EU Region with Rerank | Only on the Converse path (the default since D-180) with context `rerankerModelArn` set (no default) | D-56, D-100, D-104 (note 1) |
| Both guardrails | Another EU Region is possible | Context `guardrailTier=standard`: the EU guardrail profile `eu.guardrail.v1:0` | D-99; the default `classic` keeps it in eu-west-1 |
| Bedrock model invocation logging | eu-west-1, log group `/rag/bedrock-invocations` | Only with context `invocationLogging=on` (opt-in; off by default) | D-153 (note 2) |

1. The production config accepts the reranker settings (D-104), but the production residency check does not
   yet resolve the reranker ARN (`infra/model-residency.ts`).
2. `InvocationLoggingConstruct` (`infra/constructs/invocation-logging-construct.ts`, wired in
   `infra/retrieval-stack.ts`) writes the log group. See the row "Bedrock model invocation logs" below.
   `[VERIFY]` the account-level setting in the console, because an account setting can exist outside this repo.

## Inventory

Each cell holds 1 line. The numbered notes under the table hold the detail.

| Data class | Where it lives (construct, Region) | Retention as configured | Writes | Reads |
|---|---|---|---|---|
| Query text | Audit record in log group `/rag/audit-retrieval` (`AuditLogGroup`, `RetrievalStack`, eu-west-1); in transit to Bedrock. No other copy in the query Lambda. | 1 month (`RetentionDays.ONE_MONTH`) | Query Lambda role (`QueryFn`, `AuditLogGroup.grantWrite`) | Humans with CloudWatch Logs read access. `OWNER:` access role for humans. |
| Answers | Returned to the caller. The audit record holds no answer text (note 1). On the Converse path the answer text is also kept in `ConversationTable` (next row). | Not stored apart from `ConversationTable`; the audit fields follow the 1-month rule | Query Lambda | The caller |
| Conversation turns (D-180) | DynamoDB `ConversationTable` (`RetrievalStack`, eu-west-1): 1 item per session, the last 3 turns, each with the question text and the answer text (citation markers removed). The answer is empty when generation produced none or the guardrail blocked the question; when the answer gate refused the draft, the draft text is kept (accepted, D-180) (note 15) | `ttl` 24 hours after the last turn (`DynamoConversationStore`). TTL deletion is asynchronous, usually within a few days; until then the item stays and a returning user continues that conversation (accepted, D-180). No point-in-time recovery. Removal policy follows the stack. | Query Lambda (`PutItem` only) | Query Lambda (`GetItem` only), for the next follow-up. No `Query` or `Scan` (D-164). |
| Feedback comments | DynamoDB `FeedbackTable` (`RetrievalStack`, eu-west-1) (note 2) | `ttl` 30 days at write (`DynamoFeedback`, `retentionDays` default 30); TTL deletion is asynchronous, so items can outlive 30 days | Query Lambda (`feedbackTable.grantWriteData`) | Operator through the console or the eval harvest. `OWNER:` access role for humans. `FeedbackNotifyFn` reads the table stream and emails thumbs-down reports (note 3). |
| Citation snippets | Returned in the response only; the text lives in the corpus bucket and the vector index (note 4) | Not stored outside the corpus | Query Lambda | The caller |
| Source exports in S3 | `CorpusBucket` (`IngestionStack`, eu-west-1), prefixes `gitlab/` and `confluence/`; SSE-S3, public access blocked, SSL enforced (note 5) | Versioned (D-105); old versions 30 days (note 6) | GitLab and Confluence export Lambdas (`Ingestion`, `ConfluenceIngestion` constructs) | Same Lambdas, and the Knowledge Base role (`S3VectorsKb/KbRole`, read on the indexed prefixes) |
| Vectors and chunk text | S3 Vectors bucket and index plus the Knowledge Base `rag-s3v-kb` (`S3VectorsKbConstruct`, eu-west-1) | None; follows the source objects through the ingestion job. Removal policy follows the stack. | Knowledge Base ingestion job (`KbRole`) | Query Lambda through `QueryVectors` (default, `retrievalMode=hybrid`, D-180), `Retrieve` (`retrievalMode=semantic`) or `RetrieveAndGenerate` (the rollback) |
| Metadata files | Metadata objects beside each document under `gitlab/` and `confluence/` in `CorpusBucket` (`ingestion/common/metadata.py`) | Same as source exports; deleted with their document | Export Lambdas | Knowledge Base role |
| Exact-lookup rows | DynamoDB `ExactIndexTable` (`IngestionStack`) | No TTL; the engine rewrites and tombstones rows | Export Lambdas | Query Lambda (`exactTable.grantReadData`) |
| Sync state | Objects under `ingestion-state/` in `CorpusBucket`, outside every indexed prefix (`gitlab/manifest.json`, `confluence-manifest.json`); leases and freshness records in DynamoDB `FreshnessTable` | No TTL on the state objects; the 30-day rule for old versions applies (D-105); leases carry `leaseExpiresAt` | Export Lambdas, through the protocol actions of the 2 sync machines (`acquire`, `commit`, `release`) | Export Lambdas; the query Lambda reads `FreshnessTable` before each answer |
| Audit records | Log group `/rag/audit-retrieval` (note 7) | 1 month | Query Lambda | Humans with CloudWatch Logs read access; the metric filters and dashboard in `ObservabilityConstruct`; the RAG service owner's weekly saved query "RAG unanswered questions", read in the console only (D-171). `OWNER:` access role for humans. |
| Cost counter and kill switch | DynamoDB `CostTable` (`RetrievalStack`) | `ttl`; daily counters expire after 2 days (`counterTtlDays`, default 2, `src/adapters/dynamo/dynamo-cost-guard.ts`; the `notify-cap#<date>` counter also 2 days, `dynamo-notify-cap.ts`) | Query Lambda; circuit-breaker Lambda (`CostControl`); `FeedbackNotifyFn`, only keys `notify-cap#*` (note 3) | Query Lambda; `FeedbackNotifyFn` (its own counter) |
| Model prompts and completions at Bedrock | Sent from the query Lambda to Bedrock; the model call runs in an EU Region through the `eu.` profile (note 8) | Not stored by this repo unless `invocationLogging=on` (D-153); Bedrock keeps no invocation log unless the account enables one | Query Lambda role | Bedrock service |
| Bedrock model invocation logs (D-153) | **Off in dev since 2026-11-25.** Only with `invocationLogging=on`: log group `/rag/bedrock-invocations` (`InvocationLoggingConstruct`, `RetrievalStack`, eu-west-1) (note 9) | 1 month (`RetentionDays.ONE_MONTH`); KMS key with rotation; a data protection policy masks (note 10) | Bedrock, through the `DeliveryRole` (only Bedrock in this account can assume it) | Humans with CloudWatch Logs read access (masked unless they hold `logs:Unmask`). `OWNER:` who may hold `logs:Unmask`. |
| Answer-quality judge data (D-155) | Only when an operator runs `python3 eval/score.py --judge agentcore` (note 11) | Not stored by this repo. AWS retention of on-demand `Evaluate` input `[VERIFY]`. | `eval/score.py` with operator credentials (`bedrock-agentcore:Evaluate`) | Operator |
| Conversation sessions at Bedrock | Rollback path only (`generationPath=retrieve-and-generate`): a follow-up continues a Bedrock `RetrieveAndGenerate` session (D-120) (note 12). The default path uses `ConversationTable` instead. | 24 hours per AWS re:Post `[VERIFY]`; the API reference states no limit (`docs/research/bedrock-rag-sessions-2026-11-18.md`); this repo stores no copy (note 13) | Bedrock, on each `RetrieveAndGenerate` call that sends or starts a session | Bedrock, on the next call with the same `sessionId` (note 14) |
| CloudWatch logs (operational) | 1 log group per Lambda and state machine, built by `opsLogGroup` (`infra/constructs/log-retention.ts`): query, UI, exporters, circuit breaker, `FeedbackNotifyFn` (counts only: no `traceId`, comment or IP), the 2 sync machines (level ERROR), API access logs, KB logs | 1 month, `DESTROY` | The function or service itself | Humans with CloudWatch Logs read access |
| Scheduled evaluation results (D-83) | Only with `--context evalSchedule` (dev): log group `RunnerLogs` (`EvaluationScheduleConstruct`, `RetrievalStack`, eu-west-1). Each run logs 1 `eval-run` line with every golden question's answer text, citation snippets and audit record (`infra/lambdas/eval-runner/index.ts`) | 1 month, `DESTROY` (`opsLogGroup`) | The eval runner Lambda | Humans with CloudWatch Logs read access |
| Dead-letter queues | 2 SQS queues: `ExportAll/ScheduleDlq` (`export-all-construct.ts`), failed schedule events; `FeedbackNotifyFailureQueue` (`feedback-notify-construct.ts`), shard and sequence numbers of a failed stream batch (note 3). No corpus text, no feedback text. | 14 days each (`retentionPeriod`) | EventBridge Scheduler, after its retries fail; the `FeedbackNotifyFn` event source mapping, after 2 retries | Operator |
| Secrets | Secrets Manager: `GitlabToken`, `ConfluenceToken`, and `ProxySecret` in `secret-header` mode | Until replaced; `removalPolicy` follows the stack | Operator by `put-secret-value`; CDK for the first `ProxySecret` value | Export Lambdas; the query Lambda for `ProxySecret` |

Notes on the table:

1. **Answers.** The audit record holds the outcome, `citedUris` (the page URLs, or the S3 URI when a page has no `url`; D-163), context usage, the retrieval trace, the
   `trace` events and any `lookupFault` (D-98, D-105), not the answer text. On the default path the
   input-output guardrail masks 6 types of personal data in the answer before it is returned (D-99, D-118,
   D-125). Names are not masked (D-118). Emails, phone numbers and usernames from the corpus appear in
   answers (D-125, deployed to dev 2026-11-25).
2. **Feedback item.** `traceId`, verdict, timestamp, optional `category` and `comment`, optional `sourceIp`.
   `category` is 1 of 4 fixed keys (`not-factually-correct`, `outdated`, `missing-source`, `other`), allowed
   only with verdict `down` (ticket 74, D-154). It holds no free text and has the same table and the same
   30-day `ttl` as the comment.
3. **Feedback notification (ticket 71).** `FeedbackNotifyFn` reads the `FeedbackTable` stream (kept 24 h by
   DynamoDB) and emails thumbs-down reports to `OpsAlerts`, the alarm inbox. The email copies counts, the time
   range, up to 5 `traceId` values with their `category` and `comment` (in the body, not the subject). It never
   copies `sourceIp` or the question text (owner decision D-124; no SMS). The email is a copy outside the 30-day
   rule, in an inbox this repo does not control, and it cannot be edited later; the owner accepts this. The
   daily cap counter is the item `notify-cap#<date>` in the cost table: a number and a `ttl` of 2 days, no
   personal data. A failed batch leaves only shard and sequence numbers in `FeedbackNotifyFailureQueue` (14 days).


    [![Animation of the feedback email, part 1: a thumbs-down goes from Backstage through API Gateway and the Query Lambda to FeedbackTable](../assets/animations/feedback-email.gif)](../assets/animations/feedback-email.gif)

    *Animation, part 1 (built, not deployed): step 1, the thumbs-down is stored in FeedbackTable.*

    [![Animation of the feedback email, part 2: the stream starts FeedbackNotifyFn, the daily cap in CostTable, 1 email to OpsAlerts](../assets/animations/feedback-email-2.gif)](../assets/animations/feedback-email-2.gif)

    *Animation, part 2, 3 steps: 2 the stream starts FeedbackNotifyFn; 3 the daily cap; 4 the email to OpsAlerts.*
4. **Citation snippets.** The audit record stores source URIs, because "a snippet would copy document text
   into a second store" (`audit-log-port.ts`).
5. **Confluence pages** are stored as rendered HTML (D-126), so a user mention is the person's display name.
6. **S3 retention.** The current object stays until the SHA-gated sync tombstones it. An overwritten or
   deleted object stays as an old (noncurrent) version for 30 days (`noncurrentVersionExpiration`). So a
   withdrawn document is fully gone from S3 only 30 days after its Tombstone. `RETAIN` in production,
   `DESTROY` with `autoDeleteObjects` in dev.
7. **Audit fields.** Timestamp, source IP, query text, outcome, status, trace id, cited URIs, retrieval trace,
   `trace` events, `lookupFault` (D-98). For a conversation turn also `sessionHash`, `sessionRestarted` and
   `sessionOwnerMismatch` (D-120, D-122). `sessionHash` is a SHA-256 of the session id. The raw id is never stored.
   On the Converse path also `retrievalMode`, `hybridFallback` and `sessionSaveFailed` (D-180). They hold no text.
8. **Bedrock calls.** The default Converse path (D-180): 1 `InvokeModel` to embed the question, then `Converse`
   with the input-output guardrail in the same call, and optionally `Rerank` in eu-central-1. A follow-up adds
   1 `Converse` call that rewrites the question, with the earlier turns. With `retrievalMode=semantic`,
   `Retrieve` replaces the embedding. The rollback sends `RetrieveAndGenerate`, with the guardrail in the same
   call (D-99). Every path sends `ApplyGuardrail` (the grounding check). The answerability judge sends the
   question and the answer to `Converse` (`BedrockAnswerability`).
9. **Invocation log content.** Off in dev because the owner found it cannot be limited to this app. Each
   record holds the full prompt (question and retrieved passages) and the answer, **before** the guardrail
   masks them, plus token counts. The setting is 1 per account and Region, so it also logs other workloads'
   Bedrock calls in that account. Whether it records the model calls inside `RetrieveAndGenerate` is
   `[VERIFY]` at the first dev deploy.
10. **Invocation log masking.** The policy masks names, emails, addresses, IP addresses, UK phone and national
    insurance numbers, card numbers and keys for readers without `logs:Unmask`. Masking starts at ingestion
    and is not retroactive.
11. **Judge data.** Off by default; the CI `eval-gate` job does not run it. Per answered golden-set case,
    `eval/builtin_judges.py` sends the question, our answer and the cited passages (sample corpus today) to
    AgentCore `Evaluate` as 3 hand-built spans, 4 calls per case (Faithfulness, Correctness,
    ResponseRelevance, Refusal). The client calls eu-west-1; the built-in judges run in 6 EU Regions
    (https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/evaluations-cross-region-inference.html).
    `Evaluate` returns the scores, labels and explanations in its response; the scorer prints them and writes
    no file. The results page says online evaluation results go to CloudWatch Logs and metrics
    (`/aws/bedrock-agentcore/evaluations/results/<online-evaluation-config-id>`). It does not say what AWS
    keeps after an on-demand `Evaluate`
    (https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/results-and-output.html, read 2026-11-25)
    `[VERIFY]`. The 2-judge trial resources are removed.
12. **Session storage (rollback path).** Bedrock keeps the earlier turns of that conversation and encrypts them with its own
    key. The query Lambda sends no `sessionConfiguration`, so no customer KMS key is used. The browser keeps
    the session value and the turns it shows in memory only. Nothing goes into browser storage.
13. **"New conversation"** in the widget only stops using the session. It does not delete the session at Bedrock
    or the item in `ConversationTable`. The item expires by TTL.
14. **Session readers.** In mode `secret-header` the session belongs to 1 signed-in user (D-122). The caller
    gets a sealed token, not the raw id. A token that another user sends starts a new session. In mode `none`
    the identity header can be forged. There, per-user session privacy is impossible: whoever holds the id can
    continue the conversation (ADR-0019). The backend plugin never logs the session value. The same rules
    apply to a `ConversationTable` session id on the Converse path.
15. **Conversation turns.** Turn text is personal data: a caller can type personal data into a question. The
    stored question is the original text, not the rewritten one. The table uses the default DynamoDB
    encryption. A failed save serves the answer and sets `sessionSaveFailed` on the audit record (D-180).

Other notes:

- `ConversationTable` keeps question and answer text for 24 hours after the last turn (D-180).
- The audit log keeps the raw source IP and the query text. The query text is the most sensitive
  field (`audit-log-port.ts`). A caller can type personal data into a question, and the API is public
  (ADR-0019). So treat the audit log group as personal data.
- Feedback keeps `sourceIp` and the free-text `comment` for 30 days.
- No record holds the identity of a single user. The `x-rag-user` header from the Backstage plugin is a SHA-256 hash
  of the user entity ref (D-93). A hash is a one-way scramble of the real value.
- In mode `secret-header` the query Lambda reads `x-rag-user` to seal a session token (D-122). It
  stores neither the header nor the token.

## Owner placeholders

These 4 values are not in the code. Ticket 33 stays `needs-info` until the owner fills them in.

1. **Deletion SLA.** `OWNER:` how long after a request the system must delete a person's query text,
   feedback comment or audit record, and a source document when its owner withdraws it. The code
   offers 1 month by log expiry, 30 days by TTL (24 hours for conversation turns), and an operator pause for urgent withdrawal (D-75).
2. **Access role for humans.** `OWNER:` the IAM or SSO role that may read the audit log group, the
   feedback table and the corpus bucket. No such role exists in this repo.
3. **Source-owner recertification period.** `OWNER:` how often each source owner must re-attest that the
   source is approved for org-wide retrieval (ADR-0010). The attestation gate exists; the period does not.
4. **Who may hold `logs:Unmask`.** `OWNER:` the role that may read the Bedrock invocation logs unmasked
   (row "Bedrock model invocation logs"; only when `invocationLogging=on`, D-153).
