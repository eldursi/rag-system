# 01 — Make the conversation window configurable and raise the default

Status: ready-for-agent
Blocked by: none
Spec: ../spec.md

## What to do
1. Replace the constant `CONVERSATION_WINDOW_TURNS` with a setting row in `contracts/query-settings.ts`
   (context `conversationWindowTurns`, env `CONVERSATION_WINDOW_TURNS`, integer, bounds 1 to 20, default 6).
2. Pass the value to the Conversation module and `DynamoConversationStore` through `src/compose.ts` (layering rule 3).
3. Production: add `conversationWindowTurns` to `deployment/production.json` only if `parseDeploymentConfig` requires it
   (follow how `dailyCap` is handled).
4. Update the docs that state "3 turns": `docs/decision-log.md` (Follow-up questions row), `docs/system/*`, `GLOSSARY.md`
   if it names the number, the Backstage plugin comment `frontend/packages/backstage-plugin-rag/src/chat/conversation.ts:4-7`,
   and the deck's "Managing conversations" slide and notes (`presentation/slidev/sections/07-answering.md`).

## Done when
- A test shows the window follows the setting (for example 2 and 6) and the default is 6.
- A settings test rejects 0 and 21.
- `grep -rn "CONVERSATION_WINDOW_TURNS = 3\|last 3 turns\|latest 3 turns" src contracts docs frontend presentation` finds nothing stale.
- The green checkpoint passes (AGENTS.md), and a decision-log entry records the change and its token cost.

## Comments
