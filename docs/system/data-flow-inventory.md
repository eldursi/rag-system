# Data-flow inventory (draft)

**Status: draft, 2026-11-18 (ticket 33); updated 2026-11-25.** This page lists every kind of data the system stores, where it lives and how long it stays.
The owner has not yet filled the 3 items marked `OWNER:`.
Every other cell comes from the code and infrastructure files of this repo: `infra/ingestion-stack.ts`,
`infra/retrieval-stack.ts`, `infra/constructs/`, `src/adapters/` and `ingestion/`.
The retention values are the values set in the code. They are not measured values.
The names are CDK construct IDs (the names used in the code). CloudFormation
adds the stack prefix and a hash to the real name of each resource.

## EU residency

EU residency means the data stays in the EU.

- Both stacks (groups of AWS resources) deploy to eu-west-1 (`assertEuWest1`, rule 1 of `AGENTS.md`).
- Model calls use `eu.` inference profiles, or application profiles whose destination Regions the
  deploy check accepts (`assertEuModelArn`, `infra/model-residency.ts`, D-45, D-56). An inference
  profile is a setting that lets Bedrock pick a Region for a call. An `eu.` profile keeps prompts
  inside the EU geography. It does not keep them strictly in eu-west-1 (ADR-0017 accepted risk 5).
- A reranker ARN can sit in eu-central-1, because the EU has Rerank only there (D-56, `infra/model-residency.ts`). A reranker is
  a model that puts the found passages in a better order. The Converse path can call it (D-100),
  but only with context `generationPath=converse` and `rerankerModelArn` set. Both are off by
  default. The production config accepts them (D-104), but the production residency check does not
  yet resolve the reranker ARN. When Rerank is on, the query text and the retrieved passages go to
  eu-central-1 for that call.
- With context `guardrailTier=standard` (D-99), both guardrails use the EU guardrail profile
  `eu.guardrail.v1:0`. The guardrail check can then run in another EU Region. The default,
  `classic`, keeps it in eu-west-1.
- Bedrock model invocation logging is an opt-in (D-153). It is off unless context `invocationLogging=on`.
  Then `InvocationLoggingConstruct` (`infra/constructs/invocation-logging-construct.ts`, wired in
  `infra/retrieval-stack.ts`) writes the log group `/rag/bedrock-invocations`. See the row "Bedrock model
  invocation logs" below. `[VERIFY]` the account-level setting in the console, because an account
  setting can exist outside this repo.

## Inventory

| Data class | Where it lives (construct, Region) | Retention as configured | Writes | Reads |
|---|---|---|---|---|
| Query text | The audit record in log group `/rag/audit-retrieval` (`AuditLogGroup`, `RetrievalStack`, eu-west-1). Also in transit to Bedrock (see model prompts below). The query Lambda keeps no other copy. | 1 month (`RetentionDays.ONE_MONTH`) | Query Lambda role (`QueryFn`, `AuditLogGroup.grantWrite`) | Humans with CloudWatch Logs read access. `OWNER:` access role for humans. |
| Answers | Returned to the caller only. The audit record holds the outcome, `citedUris`, context usage, the retrieval trace, the `trace` events and any `lookupFault` (D-98, D-105), not the answer text. On the default path the input-output guardrail masks 6 types of personal data in the answer before it is returned (D-99, D-118, D-125). Names are not masked (D-118). Emails, phone numbers and usernames from the corpus appear in answers (D-125, deployed to dev 2026-11-25). | Not stored; the audit fields follow the 1-month rule | Query Lambda | The caller |
| Feedback comments | DynamoDB `FeedbackTable` (`RetrievalStack`, eu-west-1). Item: `traceId`, verdict, timestamp, optional `category` and `comment`, optional `sourceIp`. `category` is 1 of 4 fixed keys (`not-factually-correct`, `outdated`, `missing-source`, `other`), allowed only with verdict `down` (ticket 74, D-154); it holds no free text and has the same table and the same 30-day `ttl` as the comment. | `ttl` attribute set to 30 days at write (`DynamoFeedback`, `retentionDays` default 30). TTL deletion is asynchronous, so items can outlive 30 days. | Query Lambda (`feedbackTable.grantWriteData`) | Operator through the console or the eval harvest. `OWNER:` access role for humans. No notification is sent today; ticket 71 designs an email to the alarm inbox that copies counts, `traceId` values and the comment (in the body, not the subject), never `sourceIp` or the question text (owner decision D-124; no SMS for now; not built). |
| Citation snippets | Returned in the response only. The audit record stores source URIs, because "a snippet would copy document text into a second store" (`audit-log-port.ts`). The text itself lives in the corpus bucket and the vector index. | Not stored outside the corpus | Query Lambda | The caller |
| Source exports in S3 | `CorpusBucket` (`IngestionStack`, eu-west-1), prefixes `gitlab/` and `confluence/`. SSE-S3, public access blocked, SSL enforced. Confluence pages are stored as rendered HTML (D-126), so a user mention is the person's display name. | Versioned (D-105). The current object stays until the SHA-gated sync tombstones it. An overwritten or deleted object stays as an old (noncurrent) version for 30 days (`noncurrentVersionExpiration`), so a withdrawn document is fully gone from S3 only 30 days after its Tombstone. `RETAIN` in production, `DESTROY` with `autoDeleteObjects` in dev. | GitLab and Confluence export Lambdas (`Ingestion`, `ConfluenceIngestion` constructs) | Same Lambdas, and the Knowledge Base role (`S3VectorsKb/KbRole`, read on the indexed prefixes) |
| Vectors and chunk text | S3 Vectors bucket and index plus the Knowledge Base `rag-s3v-kb` (`S3VectorsKbConstruct`, eu-west-1). | None; follows the source objects through the ingestion job. Removal policy follows the stack. | Knowledge Base ingestion job (`KbRole`) | Query Lambda through `RetrieveAndGenerate`, or `Retrieve` on the Converse path (D-100) |
| Sidecars | Metadata objects written beside each document under `gitlab/` and `confluence/` in `CorpusBucket` (`ingestion/common/metadata.py`). | Same as source exports. They are deleted with their document. | Export Lambdas | Knowledge Base role |
| Exact-lookup rows | DynamoDB `ExactIndexTable` (`IngestionStack`). | No TTL; the engine rewrites and tombstones rows. | Export Lambdas | Query Lambda (`exactTable.grantReadData`) |
| Sync state | Objects under `ingestion-state/` in `CorpusBucket`, outside every indexed prefix (`gitlab/manifest.json`, `confluence-manifest.json`). Source leases and freshness records live in DynamoDB `FreshnessTable`. | No TTL on the state objects. The bucket's 30-day rule for old versions applies to them too (D-105). Leases carry an expiry attribute (`leaseExpiresAt`). | Export Lambdas, through the protocol actions the 2 sync machines send (`acquire`, `commit`, `release`) | Export Lambdas; the query Lambda reads `FreshnessTable` before each answer |
| Audit records | Log group `/rag/audit-retrieval`. Fields: timestamp, source IP, query text, outcome, status, trace id, cited URIs, retrieval trace, `trace` events, `lookupFault` (D-98), and for a conversation turn `sessionHash`, `sessionRestarted` and `sessionOwnerMismatch` (D-120, D-122). `sessionHash` is a SHA-256 of the session id. The raw id is never stored. | 1 month | Query Lambda | Humans with CloudWatch Logs read access; the metric filters and dashboard in `ObservabilityConstruct`. `OWNER:` access role for humans. |
| Cost counter and kill switch | DynamoDB `CostTable` (`RetrievalStack`). | `ttl` attribute; daily counters expire after 2 days (`counterTtlDays`, default 2, `src/adapters/dynamo/dynamo-cost-guard.ts`) | Query Lambda; circuit-breaker Lambda (`CostControl`) | Query Lambda |
| Model prompts and completions at Bedrock | Sent from the query Lambda to Bedrock `RetrieveAndGenerate` (with the input-output guardrail in the same call, D-99) and `ApplyGuardrail` (the grounding check). The answerability judge sends the question and the answer to `Converse` (`BedrockAnswerability`). On the Converse path (D-100): `Retrieve`, `Converse`, and optionally `Rerank` in eu-central-1. Bedrock runs the model call in an EU Region through the `eu.` profile. | Not stored by this repo unless `invocationLogging=on` (see "Bedrock model invocation logs" below, D-153). Bedrock keeps no invocation log unless the account enables one (see EU residency). | Query Lambda role | Bedrock service |
| Bedrock model invocation logs (D-153) | **Off in dev since 2026-11-25** (owner: it cannot be limited to this app). Only with context `invocationLogging=on`: log group `/rag/bedrock-invocations` (`InvocationLoggingConstruct`, `RetrievalStack`, eu-west-1). Each record holds the full prompt (question and retrieved passages) and the answer, **before** the guardrail masks them, plus token counts. The setting is 1 per account and Region, so it also logs other workloads' Bedrock calls in that account. Whether it records the model calls inside `RetrieveAndGenerate` is `[VERIFY]` at the first dev deploy. | 1 month (`RetentionDays.ONE_MONTH`). KMS key with rotation. A data protection policy masks names, emails, addresses, IP addresses, UK phone and national insurance numbers, card numbers and keys for readers without `logs:Unmask`; masking starts at ingestion and is not retroactive. | Bedrock, through the `DeliveryRole` (only Bedrock in this account can assume it) | Humans with CloudWatch Logs read access (masked unless they hold `logs:Unmask`). `OWNER:` who may hold `logs:Unmask`. |
| Answer-quality judge data (D-155) | Only when an operator runs `python3 eval/score.py --judge agentcore` (off by default; the CI `eval-gate` job does not). Per answered golden-set case, `eval/builtin_judges.py` sends the question, our answer and the cited passages (sample corpus today) to AgentCore `Evaluate` as 3 hand-built spans, 4 calls per case (Faithfulness, Correctness, ResponseRelevance, Refusal). The client calls eu-west-1; the built-in judges run in 6 EU Regions (https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/evaluations-cross-region-inference.html). `Evaluate` returns the scores, labels and explanations in its response; the scorer prints them and writes no file. The results page says online evaluation results go to CloudWatch Logs and metrics (`/aws/bedrock-agentcore/evaluations/results/<online-evaluation-config-id>`); it does not say what AWS keeps after an on-demand `Evaluate` (https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/results-and-output.html, read 2026-11-25) `[VERIFY]`. The 2-judge trial resources are removed. | Not stored by this repo. AWS retention of on-demand `Evaluate` input `[VERIFY]`. | `eval/score.py` with operator credentials (`bedrock-agentcore:Evaluate`) | Operator |
| Conversation sessions at Bedrock | A follow-up question continues a Bedrock `RetrieveAndGenerate` session (D-120). Bedrock keeps the earlier turns of that conversation. It encrypts them with its own key. The query Lambda sends no `sessionConfiguration`, so no customer KMS key is used. The browser keeps the session value and the turns it shows. It keeps them in memory only. Nothing goes into browser storage. | 24 hours per AWS re:Post `[VERIFY]`. The API reference states no limit (`docs/research/bedrock-rag-sessions-2026-11-18.md`). This repo stores no copy. "New conversation" in the widget only stops using the session. It does not delete the session at Bedrock. | Bedrock, on each `RetrieveAndGenerate` call that sends or starts a session | Bedrock, on the next call with the same `sessionId`. In mode `secret-header` the session belongs to 1 signed-in user (D-122). The caller gets a sealed token, not the raw id. A token that another user sends starts a new session. In mode `none` the identity header can be forged. There, per-user session privacy is impossible: whoever holds the id can continue the conversation (ADR-0019). The backend plugin never logs the session value. |
| CloudWatch logs (operational) | One log group per Lambda and state machine, built by `opsLogGroup` (`infra/constructs/log-retention.ts`): query, UI, exporters, circuit breaker, the 2 sync machines (level ERROR), API access logs, KB logs. | 1 month, `DESTROY` | The function or service itself | Humans with CloudWatch Logs read access |
| Dead-letter queue | The SQS queue `ExportAll/ScheduleDlq` (`export-all-construct.ts`). It holds failed schedule events, not corpus text. | 14 days (`retentionPeriod`) | EventBridge Scheduler, after its retries fail | Operator |
| Secrets | Secrets Manager: `GitlabToken`, `ConfluenceToken`, and `ProxySecret` in `secret-header` mode. | Until replaced; `removalPolicy` follows the stack | Operator by `put-secret-value`; CDK for the first `ProxySecret` value | Export Lambdas; the query Lambda for `ProxySecret` |

Notes on the rows above:

- The audit log keeps the raw source IP and the query text. The query text is the most sensitive
  field (`audit-log-port.ts`). A caller can type personal data into a question, and the API is public
  (ADR-0019). So treat the audit log group as personal data.
- Feedback keeps `sourceIp` and the free-text `comment` for 30 days.
- No record holds the identity of a single user. The `x-rag-user` header from the Backstage plugin is a SHA-256 hash
  of the user entity ref (D-93). A hash is a one-way scramble of the real value.
- In mode `secret-header` the query Lambda reads `x-rag-user` to seal a session token (D-122). It
  stores neither the header nor the token.

## Owner placeholders

These 3 values are not in the code. Ticket 33 stays `needs-info` until the owner fills them in.

1. **Deletion SLA.** `OWNER:` how long after a request the system must delete a person's query text,
   feedback comment or audit record, and a source document when its owner withdraws it. The code
   offers 1 month by log expiry, 30 days by TTL, and an operator pause for urgent withdrawal (D-75).
2. **Access role for humans.** `OWNER:` the IAM or SSO role that may read the audit log group, the
   feedback table and the corpus bucket. No such role exists in this repo.
3. **Source-owner recertification period.** `OWNER:` how often each source owner must re-attest that the
   source is approved for org-wide retrieval (ADR-0010). The attestation gate exists; the period does not.
