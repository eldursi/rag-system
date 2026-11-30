# 97 — Overlapping follow-ups in 1 session lose a turn

Status: ready-for-agent
Blocked by: none
Plan row: none (review finding, owner: build it, 2026-11-30)
Spec: ../spec.md

## Problem
`DynamoConversationStore` (`src/implementations/dynamo/dynamo-conversation-store.ts`) reads the session with
`GetItem` (`recent`) and later writes the whole window with an unconditional `PutItem` (`save`). When 2
follow-ups in 1 session overlap (for example 2 browser tabs), both read the same window, and the second
`PutItem` overwrites the first turn. Nothing reports it: the turn is lost silently.

## Approach (owner: retry, not a busy error)
- `save` writes with a condition on the version it read: `lastTurn` equals the last turn number the caller
  read, or `attribute_not_exists(sessionId)` for a new session. A `PutItem` condition needs no new IAM action.
- On `ConditionalCheckFailedException`, `save` reads the item again (strong read), appends the new turn after
  the stored turns with the next turn number, keeps the same window size as today, and writes once more with
  the condition on the new version.
- If the retry also fails, `save` returns the existing `conversation/backend-unavailable` error. The caller
  already turns that into `sessionSaveFailed` on the audit record; the answer still returns.
- No new error kind, no contract or frontend change. The `ConversationStore` interface changes only if the
  store cannot know the expected version from its arguments; prefer deriving it from the turns it is given.

## Done when
- [ ] A test with a fake DynamoDB client that fails the first conditional write proves both turns are kept,
      in order, with distinct turn numbers.
- [ ] A test proves a second conflict returns `conversation/backend-unavailable` (and the handler records
      `sessionSaveFailed`).
- [ ] The first `PutItem` of a new session carries `attribute_not_exists(sessionId)`.
- [ ] Green checkpoint passes; a `docs/decision-log.md` entry.

## Comments
