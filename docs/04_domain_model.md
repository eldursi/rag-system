# RAG System - Domain Model (v3.1)

> The ubiquitous language and invariants. Written for Managed KB + agentic retrieval (`AgenticRetrieveStream`, the legacy engine; **live-verified 2026-06-23**; the S3 Vectors engine is the target, ADR-0017): several concepts that were *ours* (chunking, merge, sufficiency) are now *managed* - so the domain model shrinks on the retrieval side and sharpens on the application side.

## Method
Trace the path that matters - colleague asks a question, gets an answer - and name concepts as they appear.

## The query-to-answer chain
```
Query → QueryClassification → (RetrievalMode) → Evidence → Answer (+ Citations)
```
Note the shift from the self-managed model: there is no longer a custom `Chunk`/`RetrievedChunk`/merge in *our* domain for managed sources - the KB owns chunking and ranking. Our domain concepts are now about **routing, evidence handling, and answer policy**.

## Concepts (glossary)
| Concept | Definition | Owner |
|---|---|---|
| **Query** | Raw request: text + source network metadata + filters; no per-user identity in MVP (ADR-0009/0019 accepted risk) | ours |
| **QueryClassification** | Identifier detection; every question takes the one agentic lane (D-53) | ours (classifier) |
| **RetrievalMode** | `answer` is the only mode any route sends (D-68): `AgenticRetrieveStream` on the legacy Managed KB, `RetrieveAndGenerate` on S3 Vectors. `simple` stays in the type only | ours (router) → managed call |
| **Evidence** | Retrieved passages backing an answer; for agentic (with `generateResponse=true`) also carries the managed synthesised answer (`generatedAnswer`) + trace | managed result, wrapped by us |
| **Sufficiency** | Judgement that evidence is enough to answer | **managed** (agentic loop evaluates + stops); we no longer compute it for agentic |
| **TraceEvent** | Per-step record of the agentic loop (sub-query, retrieve, status, warnings) | managed, surfaced by us for diagnosis |
| **ExactMatch** | Deterministic identifier → chunk hit, returned as a `related` link, never as the answer (D-53) (Jira key, route, flag, error code, service/repo) | ours (DynamoDB) |
| **Answer** | Generated response grounded in Evidence | managed (or ours if `generateResponse=false`) |
| **Citation** | Thin INTERNAL pointer: index span → passage ref (in Evidence) | managed shape, surfaced by us |
| **ResponseCitation** | Caller-facing resolved citation: supporting passage snippet + title/URL (C1 verifiable at the boundary) | ours (AnswerPolicy resolves it) |
| **Reservation** | **Org-wide query-count increment** against a daily cap before an agentic call (atomic counter; not a per-call cost reservation - ADR-0005/0007) | ours (Cost Guard) |
| **Tombstone** | Removed/changed GitLab chunk; excluded from index on next sync | ours (GitLab ingestion) |

## Invariants (test oracles)
- **C1 - Citation integrity:** every Citation references a result actually in the Evidence. (Managed citations are index spans into the returned results - verify the span resolves.)
- **G1 - Grounding:** an Answer passes the Guardrail contextual-grounding check or is refused. For contextual grounding, the decision is block/allow; other Guardrails policies may have different actions. Threshold is provisional and calibrated with the eval harness (ADR-0008). **Live-corrected placement:** enforced **post-retrieval** by `AnswerPolicy` via `ApplyGuardrail` (needs `grounding_source` + `query` + `guard_content`) on the `MANAGED` default - the in-call `policyConfiguration` guardrail is rejected on `MANAGED`, allowed only on `CUSTOM`; no adapter attaches one since D-49 (one grounding check). Verified live: grounded → cited answer; out-of-corpus → graceful refusal.
- **R1 - Refusal:** when Evidence is insufficient, the system **refuses gracefully** ("I couldn't find a grounded answer in the docs") rather than guesses, and logs the block with its `traceEvent`. (Agentic loop's stop condition + answer policy + ADR-0008.)
- **F1 - Freshness:** a tombstoned/removed GitLab doc is not cited. (Ingestion tombstone + connector incremental sync.)
- **I1 - Incremental ingestion (no wasteful re-embed):** *what we control* - the GitLab export writes an S3 object **only on real content change** (SHA-gated, idempotent - never rewrite an identical object with a fresh timestamp), so we never *trigger* reprocessing of unchanged objects. *What we do not control* - whether the managed KB re-parses/re-embeds, and how fast a delete stops being cited, is the connector's behaviour, not ours to guarantee. So I1 is a claim about our writes, not a proof about the managed sync. Verify with **delete/rename canary tests per source**, a **freshness SLO**, and an app-side **stale-source denylist** for deletion lag. Holds for the scheduled path and the future on-merge webhook (push only changed files).
- **B1 - Budget:** an agentic call cannot exceed `maxAgentIteration`; the **org-wide daily agentic query-count cap** (day-one default 10 per UTC day) cannot be exceeded (ADR-0005/0007 - atomic counter, not a per-call cost reserve). (Cost Guard + API parameter.) *Note (CLARIFIED - ADR-0006): agentic cost is **mode-dependent**; the cap is deliberately conservative while real token cost is measured and remains a shared hard ceiling rather than fairness control.*

## What the managed move removed from our domain
- Custom chunking strategy, chunk IDs, merge ranking (D2), and our own sufficiency computation for managed sources - all now managed. We keep exact-lookup (for identifiers, where semantic is weak) and all application-layer concepts.

## What stays ours (and why)
- **QueryClassification / routing** - primarily an accuracy/latency lever, and a **cost** lever *only on the `CUSTOM`-capable FM path* (ADR-0006: `MANAGED` uses flat API pricing, so routing usually saves little money there; on `CUSTOM`-capable, routing cheap queries away from the agentic loop genuinely saves money); the SOTA adaptive-RAG pattern.
- **ExactMatch** - deterministic identifier coverage the managed semantic/hybrid path is still weaker on.
- ~~**LiveContext**~~ - removed with the Jira tier (D-47).
- **Reservation / Tombstone** - cost and freshness guarantees.
