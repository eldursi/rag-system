> **Archived 2026-11-18.** Historical record; it describes the system as it was on its date. Current facts: AGENTS.md, docs/decision-log.md, docs/system/.

# Implementation plan: multi-turn conversational follow-ups (S1)

**Status:** proposal, not yet built.

!!! danger "Blocking constraint found 2026-09-23 - resolve before building this"
    AWS states that the Bedrock Guardrails **contextual grounding check does not support
    "Conversational QA / Chatbot use cases"**
    ([docs](https://docs.aws.amazon.com/bedrock/latest/userguide/guardrails-contextual-grounding-check.html)).
    That check is `AnswerPolicy`'s grounding gate - the cross-path control ADR-0008 relies on for
    graceful refusal, and invariant #6. So multi-turn as designed collides head-on with the single
    mechanism that stops this system shipping ungrounded answers. It is not a detail to discover
    mid-build: **decide first** whether follow-ups re-ground each turn against freshly retrieved
    evidence (keeping the gate intact), or whether the gate changes shape - which needs an ADR
    amendment, not a plan.

    Related and cheaper than it looks: `RetrieveAndGenerate` returns a server-managed `sessionId`
    that carries multi-turn context for free. You cannot mint it yourself. `[VERIFY]` its TTL
    before depending on it. Companion to `docs/decision-log.md` and
`docs/PROJECT-PLAN.md` (backlog item **S1**). Nothing here is coded, deployed, or committed
except this document.
**Scope:** IN - a colleague can ask a follow-up ("what about staging?") and get an answer that
uses the earlier turns as context, still grounded and cited per turn. OUT - agentic multi-hop
retrieval (that is [[S8]], a separate ADR), cross-session memory, and any per-user identity
(blocked on [[S2]]/ADR-0009).
**Depends on / touches:** D-01 (S3 Vectors engine), D-04 (`RetrievalPort` seam), D-08
(`AnswerPolicy` grounding gate unchanged per turn), D-14 (each turn is still one org-wide query
against the cap), D-15 (still IP-allowlist only - no per-user auth).
**New ADR needed?** Likely **yes, small** - "a conversation is not a per-user construct." A
conversation store keyed by a client-supplied conversation id must NOT become a back-door identity
or ACL surface (ADR-0009/0010 stay intact). Confirm before building.

> Rationale for picking S1 first among the stretch items: it is the biggest felt gap against
> `project-agent` (which shipped multi-turn as its Epic F) and it fits **inside** every current
> invariant - no new AWS surface, no auth change, retrieval already isolated behind the port.

## 1. Problem statement
Today `/query` is single-shot: each request is independent, so "and in production?" after a
question about staging retrieves nothing useful because the subject is gone. Users expect a
follow-up to carry context. We want that **without** introducing per-user auth, cross-session
memory, or an autonomous tool loop.

## 2. Design (inside the invariants)
- **Core (pure, `src/modules`):** a `Conversation` entity = an ordered list of `{ role, text,
  citations }` turns. A pure `assembleTurnQuery(history, newQuestion)` that produces the retrieval
  query for the new turn (history is **data, never instruction** - prompt-injection safe). No AWS.
- **Port:** a new `ConversationStorePort` (no-AWS interface in `src/modules/ports`) - `load(convId)`
  / `append(convId, turn)`. One production adapter (DynamoDB, TTL'd) + one fake (ADR-0012).
- **Retrieval unchanged:** each turn still calls `RetrievalPort` (`RETRIEVAL_BACKEND` picks the
  engine) and still passes `AnswerPolicy` - **grounding and refusal are per-turn**, never inherited.
- **Serving:** `/query` accepts an optional `conversationId`; the handler loads history, assembles
  the turn query, retrieves, answers, appends the turn, and returns response v2 + the id. Missing
  id = a fresh single-shot query (fully backward compatible).
- **Cost:** each turn debits **one** query against the org-wide cap ([[D-14]]) - no change to the
  cost guard.

## 3. Slices
1. Core `Conversation` + `assembleTurnQuery` + exhaustive unit tests (empty history, subject
   carry-over, injection attempt in a prior turn). No AWS.
2. `ConversationStorePort` + DynamoDB adapter (TTL) + fake; fitness test that the port has a real
   adapter + a fake and no AWS in core.
3. Serving: optional `conversationId` on `/query`, history load/append, response carries the id;
   handler tests for fresh vs continued; audit each turn.
4. Console UI: a minimal thread view reusing the existing static console (`infra/ui/`); shadcn is
   still [[S3]], not this.
5. Deploy to dev + smoke: two-turn exchange where turn 2 depends on turn 1; each turn cited;
   refusal still fires per turn.

## 4. Explicitly out of scope
Multi-hop / agentic retrieval ([[S8]]), per-user identity or history ownership ([[S2]]),
cross-session memory, summarization of long histories (revisit only if turn count hurts latency/cost).

## 5. Open questions
- Conversation id: client-generated opaque token vs server-issued? (Must not encode identity.)
- History window: last N turns vs token-budgeted truncation - start with a small fixed N.
- Does a follow-up ever need to re-retrieve against the *prior* turn's citations, or always fresh?
  Start fresh; measure.
