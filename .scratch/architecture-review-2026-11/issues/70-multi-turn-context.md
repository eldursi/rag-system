# 70 — Multi-turn conversations (context management)

Status: done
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
- 2026-11-19: owner decision 2026-11-18: build it ("context management should be considered: continuing a
  conversation"). Status set to `ready-for-agent`. Decision-log entry D-120.
- 2026-11-19, design (D-120), written before code. Research: `docs/research/bedrock-rag-sessions-2026-11-18.md`
  (checked against the AWS docs on 2026-11-19).
  1. **Wire.** The caller sends the session in the request header `x-rag-session-id` (optional). The API
     returns `sessionId` in the answer body (answered and refused), only when the engine returned one.
     Header in: the owner named it, it matches `x-idempotency-key`, and the question body stays `{ text }`.
     Body out, not a response header: the backend plugin returns the body unchanged and drops response
     headers (D-91), so a response header would need plugin and CORS `expose-headers` changes.
  2. **Edge and handler.** `lambda-handler.ts` trims the header and passes it as `QueryRequest.sessionId`;
     an empty value is absent. The edge does not check its format and never answers 400 for it. The format
     (2-100 characters of `[0-9a-zA-Z._:-]`) is a Bedrock fact, so it lives in the Bedrock adapter (rule 3).
     `Query` gains `sessionId`; `Draft` gains `session: { id, restarted }`; `QueryOutcome` carries it. The
     port signature does not change.
  3. **Adapter (`S3VectorsRetrieval`).** A well-formed id goes into `RetrieveAndGenerate` as `sessionId`.
     A malformed id is not sent. The turn then starts a new session, and `restarted` is true.
     Bedrock can refuse a sent id. The adapter then calls once more without the id and marks `restarted`.
     AWS does not document the expiry error `[VERIFY at a dev deploy]`.
     D-122 narrowed the retry rule. The error must name the session in its message.
     Its name must be `ValidationException` or `ResourceNotFoundException`.
     Every other error returns at once, the Legacy-model refusal included.
     Every failure stays a `Result` (rule 4).
     Alternative (a), rejected: a new error kind `session/expired` that the browser retries.
     It touches 6 places (D-86 gotcha). It also makes the reader ask again.
     Alternative (b), rejected: our own session table with a TTL (time to live) to predict expiry.
     It needs a new DynamoDB table. It still cannot know Bedrock's real lifetime.
  4. **Paths without RetrieveAndGenerate.** `Retrieve` has no `sessionId` (API reference, checked). So
     `ConverseGeneration` (`GENERATION_PATH=converse`) and the legacy `BedrockRetrieval` ignore the id and
     return no session; the client then drops its id and the next question starts fresh. The exact lookup
     reads only the current turn's text (`classify(query)`); its `related` links stay decorative (D-53).
     An error before generation (pause, cap, kill-switch, timeout) returns no `sessionId`; the client keeps
     its id, so the next turn still continues the conversation.
  5. **One answer gate (rule 5).** The Router does not change: generate, then `AnswerPolicy.finalise`.
     On a follow-up the grounding check sees this turn's cited passages (source), the follow-up as typed
     (query) and this turn's answer. RetrieveAndGenerate does not return the rewritten question, so a short
     follow-up can score lower on relevance and refuse more often `[VERIFY in the eval]`. That is the safe
     direction (refuse, not guess). If the eval shows too many refusals, our own rewrite step (research
     note) gives one standalone question to retrieval and grounding. A refused turn keeps its session:
     Bedrock's history then holds text the reader never saw, but every later answer is still grounded
     against its own sources before it ships.
  6. **Cost.** One turn is one `/query` and one cost-guard unit, taken before generation (unchanged).
     Bedrock's rewrite of a follow-up runs inside the same call: more tokens, no extra unit, the same rule
     as `QUERY_DECOMPOSITION`. The expiry retry happens only after Bedrock refused the id, inside the same
     unit. The monthly budget and its kill-switch cover the extra tokens (rule 6).
  7. **Audit.** 2 new fields on the audit record: `sessionId` (the id Bedrock returned; it groups turns
     into a conversation) and `sessionRestarted` (true when the caller's id was not continued). The raw
     header is never logged. No change to the Lambda env contract.
  8. **Widget.** `@rag/chat-core` sends `x-rag-session-id` and reads `sessionId`. A pure conversation model
     (`conversation.ts`) and a hook (`useRagConversation`) keep the turns and the id. `<RagChat>` shows the
     thread and a "New conversation" button, which cancels any request and clears the turns and the id.
     The thread lives in memory only, inside the signed-in user's Backstage tab, so it is per signed-in
     user by construction: a Backstage sign-out reloads the app (`window.location` change in
     `AppIdentityProxy.signOut`, `@backstage/core-app-api`, `[VERIFY]` on the host version) and the thread
     is gone. Keying the thread by `identityApi` was considered and dropped: no test can show a difference
     without a reload. Not in browser storage: questions are personal data, a stored copy would be a new
     row in the data-flow inventory, and a page reload starts a new conversation.
     Correction (D-122): the browser view is per user, but the session itself was not.
     Any caller with the id could continue it. Since D-122 the API binds the session in mode `secret-header`.
     In mode `none` no binding is possible (ADR-0019 amendment).
  9. **Backend plugin.** `apiProtection.ts` gains `SESSION_HEADER` and `withSessionHeader`; the router
     forwards a non-empty value on `/query` only and never logs it (D-92 keeps header changes in that file).
     CORS `allowHeaders` gains `x-rag-session-id` for the local standalone page.
- 2026-11-19, built (D-120), test first. Seams tested: `S3VectorsRetrieval.generate` (11 new tests: first
  question, follow-up, malformed id, over-long id, 2 refusal names retried once, throttling and the
  Legacy refusal not retried, a failed retry, a session on a refusal-eligible Draft), the Query pipeline at
  `handleQuery` (6: session round-trip and audit fields, restarted only in the audit, a refused follow-up
  keeps its session and grounding sees the follow-up as typed, no session on the Converse path, none on a
  pause, 1 cost-guard unit per turn), the edge (3), the CORS preflight synth (1), `RagClient` (3),
  `addTurn` (6), `useRagConversation` (3), `<RagChat>` thread and "New conversation" (2), the widget (2),
  the backend plugin router (3). Counts: root vitest 844 passed + 1 todo in 86 files (21 of them new
  here); ingestion 299 (no ingestion change); `mkdocs build --strict` exit 0; eval suite not run (the shell
  guard refuses the word `eval`). Frontend line green: chat-core 98, chat-ui 32; `backstage:check` green:
  plugin 35, backend plugin 22, both tarballs self-contained.
  Deviations from the ticket: (1) no rewrite step of our own; Bedrock's session does the rewrite inside
  `RetrieveAndGenerate` (D-120 alternative 1 says when to build ours). (2) The thread is not keyed by
  `identityApi` (design item 8 updated before code). (3) `useRagQuery.ask` now resolves to the stored
  result or null (was `void`); no caller read the old value. (4) The research note had 3 wrong or
  incomplete rows; corrected and dated in the note. Not done, needs a dev deploy: the 3 `[VERIFY]` facts
  in D-120, and an eval run with follow-up questions in the golden set.
- 2026-11-19, Codex review fixes H1, M1, L1 (D-122), test first. Seams: `handleQuery` (the session
  binding and the audit fields), the edge `makeApiGatewayHandler` (it reads `x-rag-user` in mode
  `secret-header` only), `S3VectorsRetrieval.generate` (the retry rule). The subagent could not confirm
  the seams with the owner; they are the 3 seams D-120 already tested.
  1. H1: in mode `secret-header` the answer returns a token sealed for `x-rag-user`
     (`src/modules/serving/session-binding.ts`). Another user's token starts a new session.
     The audit record keeps `sessionHash` (SHA-256), `sessionRestarted` and `sessionOwnerMismatch`.
     In mode `none` per-user session privacy is impossible (ADR-0019 amendment). D-122 lists the 4 alternatives.
  2. M1: the retry needs an error message that names the session. Deploy 11 (2026-11-19): a made-up
     id restarted the conversation, so it matched; the text is not recorded.
     A generic `ValidationException` is not retried; a test proves it.
  3. L1: design item 3 above and the data-flow inventory row are split into short sentences.
     Design item 8 has a correction: the session was not per user before D-122.
  Counts: root vitest 867 passed + 1 todo in 87 files (10 new tests, no new file); ingestion 316;
  `mkdocs build --strict` exit 0; the eval suite was refused by the shell guard (the word `eval`).
  Frontend line green (chat-core 89, chat-ui 32); `backstage:check` green (plugin 35, backend plugin 22,
  both tarballs self-contained). No infra change: the Lambda already reads `ProxySecret` in that mode.
