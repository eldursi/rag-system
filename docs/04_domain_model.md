# RAG System - Domain Model

> Rewritten 2026-11-18 (D-110) for the engine that ships today. Earlier versions described the
> legacy Managed Knowledge Base engine and its agentic loop (`AgenticRetrieveStream`). D-109
> deleted the stack that deployed it. The glossary, with the full definition of every term, is
> `CONTEXT.md`. This page adds who owns each concept and the rules (invariants) the tests check.

## What the system does today

A colleague asks a question. The system finds passages in approved GitLab and Confluence text,
writes an answer from them, and checks the answer before it returns it.

The system is 2 stacks. A stack is one group of AWS resources that is deployed together (ADR-0016).

- `RagIngestionStack` holds the source copies in S3, the exporters, the sync workflow and the
  Knowledge Base. The Knowledge Base is the Bedrock service that cuts documents into chunks,
  turns them into embeddings and searches them. Its vector store is S3 Vectors (ADR-0017).
- `RagRetrievalStack` holds the query Lambda, the guardrails, the cost guard and the audit log.

The query Lambda runs 1 fixed pipeline (`src/modules/router/router.ts`):

```
freshness gate → cost guard → exact lookup → generate (AnswerGenerationPort) → Answer policy
```

## The seam: `AnswerGenerationPort`

A port is an interface through which our code calls an outside service. `AnswerGenerationPort`
(`src/modules/ports/answer-generation-port.ts`) is the one real seam (ADR-0012, D-68). Every
answer engine sits behind it and returns the same thing: a **Draft**.

| Adapter | When it runs | What it does |
|---|---|---|
| `S3VectorsRetrieval` | Default (`GENERATION_PATH=retrieve-and-generate`) | 1 `RetrieveAndGenerate` call on the S3 Vectors Knowledge Base. It also sends the input-output guardrail in the call (D-99). |
| `ConverseGeneration` | Experiment, off by default (`GENERATION_PATH=converse`, D-100) | `Retrieve`, an optional Rerank, then `Converse`. It sends no guardrail. |

`src/compose.ts` picks the adapter. It is the only file that names adapters (AGENTS.md rule 3).
`answer-generation-seam.test.ts` checks that every adapter returns the same Draft shape.

Neither adapter repeats a search. So the system has no agentic loop in production.
`BedrockRetrieval` (the legacy engine) is still in the code, but no stack deploys it (D-109).

## The chain from question to answer

```
Query → QueryClassification → Draft (text + Evidence + retrieval trace) → Answer (+ ResponseCitations)
```

The Knowledge Base owns chunking and ranking. Our domain is about routing, evidence handling and
the answer policy.

## Concepts

The definitions are short here. `CONTEXT.md` holds the full ones and the words to avoid.

| Concept | Definition | Owner |
|---|---|---|
| **Query** | The raw request: question text and optional filters. There is no per-user identity in the MVP (ADR-0009/0019, accepted risk). | ours |
| **QueryClassification** | The Tier plus the Identifiers found in the question. Every question takes the one answer lane (D-53). | ours (classifier) |
| ~~**RetrievalMode**~~ | Removed (D-86): every question is generated (D-68), so the classification carries no mode. | - |
| **Passage** | One retrieved piece of text, with its source URI, title, date, S3 key and, where the API gives one, a score. | Knowledge Base result, wrapped by us |
| **Evidence** | The passages that support an answer, and the Citations that point into them. It holds no generated text (D-68). | Knowledge Base result, wrapped by us |
| **Draft** | What an adapter hands the Answer policy: the generated text, its Evidence and the retrieval trace. An empty text means "nothing to cite" and leads to a Refusal. | ours (built by each adapter) |
| **TraceEvent** | 1 diagnostic step in a Draft or Answer, for example `guardrail-intervened/input` or `no-evidence` (D-108). It goes to the audit log, never to the caller (D-36). | ours |
| **Sufficiency** | The judgement that the Evidence is enough. No production engine computes it now: an answer with no cited passage is refused, and the answerability judge checks the rest (ADR-0008 amendment). | ours (Answer policy) |
| **ExactMatch** | A fixed link from an Identifier to a document, found in the exact index. It is returned as a `related` link, never as the answer (D-53). | ours (DynamoDB) |
| **Answer** | The response the Answer policy releases: text, ResponseCitations, and a `refused` flag. | ours (Answer policy) |
| **Citation** | A small internal pointer from the answer to a Passage in the Evidence. | Knowledge Base shape, surfaced by us |
| **ResponseCitation** | The citation the caller sees: a snippet, a title, a URL and a date. The caller can check C1 with it. | ours (Answer policy) |
| **Reservation** | 1 unit of the org-wide daily query budget. Each guarded generation attempt takes 1 unit, retries included (ADR-0005/0007). | ours (cost guard) |
| **Tombstone** | A marker for a document the source no longer lists. It keeps the document out of the index. | ours (ingestion engine) |
| **Source Watermark** | The record that 1 source was captured and indexed fully. Every answer reports the oldest one as `index.updatedAt` (D-75). | ours (ingestion engine) |

## Invariants (the rules tests check)

- **C1 - Citation integrity:** every ResponseCitation points to a passage that is really in the
  Evidence. An answer whose citations resolve to nothing is refused (FR-ANS-05).
- **G1 - Grounding:** an Answer passes the guardrail contextual-grounding check or is refused.
  The check only blocks; it never edits the Answer. It runs once, after generation, in
  `AnswerPolicy.finalise` through `ApplyGuardrail`, with all 3 inputs: source, query and answer
  (AGENTS.md rule 5, D-49). The in-call guardrail on `S3VectorsRetrieval` checks input and PII
  only; it is not a grounding check (D-99). The threshold is provisional (ADR-0008).
- **R1 - Refusal:** when the Evidence is not enough, the system says "I couldn't find a grounded
  answer in the docs" instead of guessing. It writes the reason to the audit log as a TraceEvent.
- **F1 - Freshness:** the system never cites a tombstoned document. A stale index still answers,
  but the answer says `stale` or `partial` (D-75). Only the operator pause stops answering.
- **I1 - Incremental ingestion:** the exporters write an S3 object only when its content really
  changed (a SHA check). So we never start a re-embed of an unchanged document. How fast the
  Knowledge Base stops returning a deleted document is AWS behaviour, not ours to guarantee
  (NFR-FRESH-05).
- **B1 - Budget:** the org-wide daily query cap (default 10 per UTC day, `DEFAULT_DAILY_CAP` in
  `infra/config.ts`) cannot be exceeded. It is an atomic counter, not a cost estimate per call
  (ADR-0005/0007). The legacy agentic engine also had to set `maxAgentIteration` (rule 5); no
  stack deploys that engine now.

## What stays ours, and why

- **QueryClassification** - it finds Identifiers for the exact lookup. It no longer picks a lane.
- **ExactMatch** - meaning-based search is weak on exact strings such as error codes and keys.
- **The Answer policy** - the 1 place that decides whether an answer leaves the system.
- **Reservation, Tombstone, Source Watermark** - the cost and freshness guarantees.
- ~~**LiveContext**~~ - removed with the Jira tier (D-47).
