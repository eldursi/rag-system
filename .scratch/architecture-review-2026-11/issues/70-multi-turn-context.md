# 70 — Multi-turn conversations (context management)

Status: needs-info: owner (later; owner question 2026-11-18 "are you considering context management?")
Blocked by: none
Plan row: owner question 2026-11-18
Spec: ../spec.md (Query pipeline)

## Where we are
Each question is one turn: no session, no memory, no follow-up resolution. `contextUsagePercent`
measures only how much of the model's window the retrieved passages used.

## What it would take
1. A session id from the Backstage plugin (per user, per widget), stored with a short TTL.
2. A rewrite step: a follow-up ("and the other one?") becomes a standalone question before retrieval,
   using the last 2-3 turns; the grounding gate stays on the final answer only.
3. A cost rule per session (the daily cap counts rewrites too) and an audit record per turn.
4. UI: the thread view in `@rag/chat-ui`; the view model already carries message lists.
Research first: how Bedrock Knowledge Bases `RetrieveAndGenerate` sessions (`sessionId`) behave
and cost, versus our own rewrite step.

## Done when
- [ ] Owner decides whether this is in the next phase.
- [ ] A research note on `RetrieveAndGenerate` sessions versus a rewrite step, with cost.

## Comments
- 2026-11-18: filed from the owner's question; see `frontend/docs/why-the-frontend-is-shaped-this-way.md`.
