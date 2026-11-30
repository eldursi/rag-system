# RAG System - Domain Model

> The glossary, with the full definition of every term, is `GLOSSARY.md`. This page adds who owns
> each concept and the rules (invariants) the tests check.

## What the system does today

A colleague asks a question. The system finds passages in approved GitLab and Confluence pages,
writes an answer from them, and checks the answer before it returns it.

The system is 2 stacks. A stack is one group of AWS resources that is deployed together (ADR-0016).

- `RagIngestionStack` holds the source copies in S3, the exporters, the 2 sync machines (ExportAll and IngestAll) and the
  Knowledge Base. The Knowledge Base is the Bedrock service that cuts documents into chunks,
  turns them into embeddings and searches them. Its vector store is S3 Vectors (ADR-0017).
- `RagRetrievalStack` holds the query Lambda, the guardrails, the cost guard and the audit log.

The query Lambda runs 1 fixed pipeline (`src/modules/router/router.ts`):

```
freshness gate → cost guard → exact lookup → generate (AnswerGenerationPort) → Answer policy
```

## The answer port: `AnswerGenerationPort`

A port is an interface through which our code calls an outside service. `AnswerGenerationPort`
(`src/modules/ports/answer-generation-port.ts`) hides the answer engine (ADR-0012). The
engine and its test fake sit behind it and return the same thing: a **Draft**.

| Adapter | When it runs | What it does |
|---|---|---|
| `ConverseGeneration` | Always (the 1 production adapter, D-203) | Hybrid retrieval on the S3 Vectors index (`QueryVectors`, vector plus keyword) or, with `RETRIEVAL_MODE=semantic`, the KB `Retrieve`. Then an optional Rerank, then `Converse` with the input-output guardrail in the call. It keeps follow-up turns in `ConversationTable` through `ConversationStorePort`. |
| `FakeAnswerGeneration` | Tests only | Returns a canned Draft, so Router and module tests need no Bedrock. |

`src/compose.ts` wires the adapter. It is the composition root of the query Lambda; the only other
composition root is `src/adapters/notify/feedback-notify-entry.ts`, the feedback email (AGENTS.md rule 3).
`answer-generation-seam.test.ts` checks that every adapter returns the same Draft shape.

Neither adapter repeats a search. So the system has no agentic loop: an owner decision on cost and
control (AGENTS.md rule 5).

## The chain from question to answer

```
Question → Identifiers → Draft (text + Evidence + retrieval trace) → Answer (+ ResponseCitations)
```

The Knowledge Base owns chunking and ranking. Our domain is about routing, evidence handling and
the answer policy.

## Concepts

The definitions are short here. `GLOSSARY.md` holds the words to avoid.

| Concept | Definition | Owner |
|---|---|---|
| **Question** | What a colleague asks: text and optional filters. The code type is still `Query` until the rename ticket. There is no per-user identity in the MVP (ADR-0019, accepted risk). | ours |
| **Identifiers** | The Identifiers that the classifier finds in the Question. The code still wraps them in `QueryClassification` with a 1-value `Tier` until the removal ticket. | ours (classifier) |
| **Passage** | One retrieved piece of text, with its source URI, title, date, S3 key and, where the API gives one, a score. | Knowledge Base result, wrapped by us |
| **Evidence** | The passages that support an answer, and the Citations that point into them. It holds no generated text. | Knowledge Base result, wrapped by us |
| **Draft** | What an adapter hands the Answer policy: the generated text, its Evidence and the retrieval trace. An empty text means "nothing to cite" and leads to a Refusal. | ours (built by each adapter) |
| **TraceEvent** | 1 diagnostic step in a Draft or Answer, for example `guardrail-intervened/input` or `no-evidence`. It goes to the audit log, never to the caller. | ours |
| **Sufficiency** | The judgement that the Evidence is enough. No production engine computes it now: an answer with no cited passage is refused, and the answerability judge checks the rest (ADR-0008 amendment). | ours (Answer policy) |
| **ExactMatch** | A fixed link from an Identifier to a document, found in the exact index. It is returned as a `related` link, never as the answer. | ours (DynamoDB) |
| **Answer** | The response the Answer policy releases: text, ResponseCitations, and a `refused` flag. | ours (Answer policy) |
| **Citation** | A small internal pointer from the answer to a Passage in the Evidence. | Knowledge Base shape, surfaced by us |
| **ResponseCitation** | The citation the caller sees: a title and a URL (the wire also carries a snippet and a date; the chat shows only the link). The caller can check C1 with it. | ours (Answer policy) |
| **Daily question cap** | The org-wide count of Questions per UTC day. Each guarded generation attempt counts once, retries included (ADR-0005/0007). | ours (cost guard) |
| **Tombstone** | A marker for a document the source no longer lists. It keeps the document out of the index. | ours (ingestion engine) |
| **Source Watermark** | The record that 1 source was captured and indexed fully. Every answer reports the oldest one as `index.updatedAt`. | ours (ingestion engine) |

## Invariants (the rules tests check)

- **C1 - Citation integrity:** every ResponseCitation points to a passage that is really in the
  Evidence. An answer whose citations resolve to nothing is refused (FR-ANS-05).
- **G1 - Grounding:** an Answer passes the guardrail contextual-grounding check or is refused.
  The check only blocks; it never edits the Answer. It runs once, after generation, in
  `AnswerPolicy.finalise` through `ApplyGuardrail`, with all 3 inputs: source, query and answer
  (AGENTS.md rule 5). The in-call guardrail on `ConverseGeneration` checks
  input and PII only; it is not a grounding check. The threshold is provisional (ADR-0008).
- **R1 - Refusal:** when the Evidence is not enough, the system says "I couldn't find a grounded
  answer in the docs" instead of guessing. It writes the reason to the audit log as a TraceEvent.
- **F1 - Freshness:** the system never cites a tombstoned document. A stale index still answers,
  but the answer says `stale` or `partial`. Only the operator pause stops answering.
- **I1 - Incremental ingestion:** the exporters write an S3 object only when its content really
  changed (a SHA check). So we never start a re-embed of an unchanged document. How fast the
  Knowledge Base stops returning a deleted document is AWS behaviour, not ours to guarantee
  (NFR-FRESH-07).
- **B1 - Budget:** the org-wide daily question cap (default 40 per UTC day, `DEFAULT_DAILY_CAP` in
  `infra/config.ts`; production sets 125) cannot be exceeded. It is an atomic counter, not a cost estimate per call
  (ADR-0005/0007).

## How the glossary terms are built

The glossary (`GLOSSARY.md`) says only what each word means. This table holds the implementation facts.

| Term | Implementation |
|---|---|
| **Builder, Deployer** | AGENTS.md "Two roles". The Deployer starts at `DEPLOYER.md` and may change only the settings it lists. |
| **Operator** | Works from `docs/RUNBOOK.md`; alarms go to `opsAlertEmail`. |
| **Approver** | Allowed on the GitLab `production` environment; reads the `deployment:review` diff (`DEPLOYER.md` section 4). |
| **Run** | 1 Step Functions execution of ExportAll or IngestAll (`infra/constructs/export-all-construct.ts`, `ingest-all-construct.ts`). |
| **Index age, Stale, Partial** | The `/query` response field `index: { updatedAt, stale, partial }`. `updatedAt` is the oldest Last complete sync, or `null` if a Source never synced. `stale` is true when `updatedAt` is `null` or older than context `indexWarnAfterHours` (default 48) (D-75). |
| **Ingestion** | `RagIngestionStack` (ADR-0016): the exporters, the 2 Sync machines, the Corpus bucket and the Knowledge Base. |
| **Answering** | `RagRetrievalStack` (ADR-0016): the query Lambda, the guardrails, the cost guard and the audit log. |
| **Metadata file** | `<file>.metadata.json`, the AWS term. The Knowledge Base on S3 Vectors caps it at 1 KB and 35 keys (AGENTS.md, one-way doors). |
| **Allowlist** | CDK context `gitlabProjects` and `confluenceSpaces`. They ship as `allowed-projects.json` and `allowed-spaces.json` in the exporter's deployment package, not as environment variables, so a change needs a redeploy. A missing, empty or malformed file stops the exporter at start. |
| **Sync State** | 1 file per Source: `ingestion-state/<source>/state.json` (`STATE_KEY` in `ingestion/<source>_export/content.py`). Each exporter reads and writes only its own file. Per GitLab project: default branch and HEAD SHA. Per Confluence page: version, space, parent and title. Per document: change token, content fingerprints and indexed Identifiers. |
| **Removal marker** | The code says "tombstone" until the rename ticket. Written by the ingestion engine (`ingestion/common/engine.py`) for stored documents that the Source no longer lists. |
| **Export Completeness** | A file that was listed but could not be fetched is kept, not tombstoned, and makes the Export incomplete. |
| **Last complete sync** | The code says "watermark" until the rename ticket. Written only when the Ingestion job that the run started ended in success with no document failures, and the Export was complete. Answering reads it before every Question. Every Answer and Refusal reports the oldest one as `index.updatedAt`. It never pauses answering: the response says `stale` when it is missing or older than `indexWarnAfterHours` (default 48), and `partial` when a Source could not update some content (D-75). Only the operator pause stops answering. |
| **Source lock** | 1 DynamoDB item per Source, `lock#<source>`. The owner field names the machine and run: `export#<run>` or `ingest#<run>`. ExportAll holds it while it exports, IngestAll while the Ingestion job reads (D-133). It lasts 24 h 30 min, longer than each machine's 24 h timeout plus 1 exporter call, so a lapsed lock means the holder stopped (D-28). IngestAll releases it in the same transaction that writes the Source Watermark. The code still says "lease" (`ingestion/common/lease.py`, `DynamoSourceLease`, `leaseOwner`, `LeaseLost`) until the rename ticket. |
| **Held-back document** | The exporter holds back a document whose metadata file is over 921 bytes or 30 keys (AGENTS.md, one-way doors). The code says "quarantine" (alarm `IngestionQuarantineAlarm`) until the rename ticket. |
| **Rate limit** | The pacer rate per source under `plan.sources` in `contracts/sync-protocol.contract.json`. The code says "pacer" until the rename ticket. |
| **Skip** | The exporter logs `RAG_SYNC_SOURCE_SKIPPED`, writes nothing for that Source and sends no email. A busy Knowledge Base also causes a Skip. |
| **Batch plan** | A batch holds the scopes whose estimated calls fit half of 1 exporter call. New scopes come first. The plan has no cap, so the first import of a large list ends in 1 run. |
| **Knowledge Base** | Amazon Bedrock Knowledge Base on S3 Vectors (ADR-0017), declared as native CloudFormation (AGENTS.md rule 12). Semantic chunking (ADR-0021). It has no hybrid search or reranker of its own on S3 Vectors, so Answering calls the index directly. An option, off by default, reranks with Bedrock Rerank in eu-central-1, because eu-west-1 has no Rerank. |
| **Hybrid search** | 1 S3 Vectors `QueryVectors` call: BM25 keyword search on the field `AMAZON_BEDROCK_TEXT` plus vector search, merged with reciprocal rank fusion. While that field is still building, the search runs on vectors only and the audit record says `hybridFallback`. |
| **Exact index** | A DynamoDB table that the ingestion engine fills. The classifier (`src/modules/router/classifier.ts`) matches Identifiers loosely, so a false match costs 1 lookup that finds nothing. |
| **Conversation** | `ConversationTable` keeps the last 3 turns for 24 hours. A follow-up is rewritten into a standalone Question for retrieval. |
| **Session id** | The API returns it as `sessionId`; the chat UI sends it back in the header `x-rag-session-id`. In mode `secret-header` it is a sealed token that only the same signed-in user can use; in mode `none` it is the raw id (D-122). The audit record keeps only its SHA-256 (`sessionHash`). "New conversation" in the chat UI drops it. |
| **Guardrail** | The input-output Bedrock guardrail, sent in the `Converse` call by `ConverseGeneration`: 3 content filters at MEDIUM and an output PII mask (not NAME, EMAIL, PHONE, USERNAME) (D-118, D-125). A block becomes an empty Draft with `Evidence.guardrailBlocked`, refused with `GUARDRAIL_BLOCK_TEXT`. Grounding runs on a second Bedrock guardrail through `ApplyGuardrail`; it is not part of this term. |
| **Audit record** | 1 JSON line per request in the log group `/rag/audit-retrieval`, kept 1 month (`docs/system/data-flow-inventory.md`). Its steps are the retrieval trace and the `TraceEvent` list; the code keeps those names until the rename ticket. |
| **Trace id** | `traceId` in the `/query` response and in `POST /feedback`. |
| **Feedback** | `POST /feedback` (`src/modules/serving/feedback-handler.ts`). A thumbs-down sends an email through `FeedbackNotifyFn` (D-167). |
| **Backstage backend** | `frontend/packages/backstage-plugin-rag-backend`. In mode `secret-header` it sends the header `x-rag-proxy-secret` (ADR-0020); the header keeps that name until the rename ticket. |
| **Chat UI** | Each chat UI builds its screen from the answer view-model in `rag-chat-core`. |
| **Test MCP gateway** | An Amazon Bedrock AgentCore Gateway in front of `POST /query` in dev. It offers the MCP tool `ask_the_docs`, has no sign-in, and stays until the company gateway exists (D-207). How to connect: `docs/connect-ai-coding-tool.md`. |
| **Spend stop** | The item `pk=killswitch` in `CostTable`. While set, every Question gets HTTP 429 `cost/kill-switch` ("Service paused"). It stops answering, not the Sync. Set and clear by hand: `docs/RUNBOOK.md`. The code says "kill switch" until the rename ticket. |
| **Budget watcher** | The Lambda in `infra/lambdas/circuit-breaker/` reads the AWS Budgets notification and sets the Spend stop at 100 % of the monthly budget. The code says "circuit breaker" until the rename ticket. |
| **Content pause** | The item `pk=pause` in `FreshnessTable`, set and cleared with `pnpm run freshness:control pause` and `resume`. While set, every Question gets HTTP 503 `freshness/paused`. The code and runbook say "urgent withdrawal pause" or "operator pause" until the rename ticket. |
| **Daily question cap** | 1 atomic counter per UTC day in `src/adapters/dynamo/dynamo-cost-guard.ts` (ADR-0005, ADR-0007). See invariant B1. |
| **Non-answer check** | `BedrockAnswerability` asks a model for 1 word, ANSWERED or not, after Grounding passes (ADR-0008). Env `ANSWERABILITY_CHECK=off` turns it off; its model is context `answerabilityModelArn`, else `modelArn`. If the check itself fails, the answer goes through. The code says "answerability" until the rename ticket. |
| **Evaluation** | `eval/`. The code says "golden set", "bars" and "judge" until the rename ticket. 4 parts: a golden set, scoring by a judge, a minimum score per category, and a CI regression gate. It calls only `/query`. The golden set holds 28 starter cases over the sample corpus (`eval/golden_set.json`). The owner golden set and calibrated bars do not exist yet, so the harness gates nothing today. |

## What stays ours, and why

- **Identifier extraction** - it finds Identifiers for the exact lookup. It picks no path: there is only 1.
- **ExactMatch** - meaning-based search is weak on exact strings such as error codes and keys.
- **The Answer policy** - the 1 place that decides whether an answer leaves the system.
- **Daily question cap, Tombstone, Source Watermark** - the cost and freshness guarantees.
