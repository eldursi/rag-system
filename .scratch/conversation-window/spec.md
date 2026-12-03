# Conversation window: configurable, and larger

Owner, 2026-12-03: "Make a ticket to make sure it's configurable and raise it."

Today a follow-up question sends only the latest 3 turns of the session to the model as context.
The number is a code constant, `CONVERSATION_WINDOW_TURNS = 3` (`src/modules/interfaces/conversation-store.ts:21`),
used by `src/modules/conversation/conversation.ts:45-49` and `src/implementations/dynamo/dynamo-conversation-store.ts:8,59`.
A conversation has no turn limit of its own; each question costs 1 of the daily cap.

Goal: the window is a deployment setting, like `dailyCap`, with a larger default.

- Setting: context `conversationWindowTurns` → env `CONVERSATION_WINDOW_TURNS`, declared as a row in
  `contracts/query-settings.ts` (D-104), validated as an integer with a lower and upper bound.
- Default: 6 turns (owner said "raise it"; the owner can change this number before the ticket starts).
- Cost: each extra turn adds its question and answer text to the rewrite call and the answer call. State the token
  effect in the decision-log entry, measured or estimated from the evaluation set.
- Greenfield rule: no migration. The stored window is rewritten whole on the next turn.
