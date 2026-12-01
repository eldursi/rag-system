# 01 — Conversation module saves the turn after the gate (bug, D-49)

Status: ready-for-agent
Blocked by: none
Spec: ../spec.md (Rules, Verification)

## What to build
- New module `src/modules/conversation/conversation.ts`, named after the GLOSSARY term **Conversation**. It wraps the `ConversationStore` port with 2 methods:
  - `open(sessionId?) → {id, restarted, history, steps}`. A failed read gives a new session, the same as `openConversation` today.
  - `record(open, question, answer | refusal) → {saveFailed}`. It stores `''` for a refusal, a blocked turn or a gate error. It keeps the same `store.save` call, so the D-234 conflict handling is unchanged.
- `AnswerGeneration.generate(question, history)` no longer touches the store. Remove `conversations` from `ConverseGeneration`. Delete the "accepted gap" comment (l.15-17).
- `Router` gets a `conversation` dependency. It runs these steps in order:
  1. `open`
  2. `generate(question, history)`
  3. `finalise`
  4. `record`
  5. set `sessionSaveFailed` on the outcome, using the same path as today (`router.ts:125`, `handler.ts:257`)
- Wire it in `src/compose.ts`. `FakeConversationStore` already exists.
- **Tests (write first):**
  - `router.test.ts`: generation returns non-empty text, grounding fails, so the store holds `answer: ''`.
  - `router.test.ts`: a non-answer refusal is stored the same way.
  - `router.test.ts`: on the next follow-up, `generate` gets a history without the refused text.
  - `router.test.ts`: a save failure still sets `sessionSaveFailed`.
  - `router.test.ts`: a generation error saves no turn.
  - `conversation.test.ts`: read-failure and restart cases, moved out of `converse-generation.test.ts`.

## Done when
- The new tests above fail first for the intended reason, then pass.
- The 4 green-checkpoint commands exit 0; counts only rise, except tests replaced at the new interface.
- Infra tickets: the template-equality diff (spec Verification 3) shows no resource or logical-ID change beyond the ones named here.
- A `docs/decision-log.md` entry records the change.

## Comments
