# Spec: deepen the query Lambda, infra and ingestion modules

## Context
An architecture review found shallow modules, settings passed down through many files, and 1 real bug. Codex reviewed the review: it confirmed #1, #4 and #6 and found #2, #3, #5, #7 and #8 partly right. It also found 3 more issues.
The owner's priority: strong structure, no prop drilling, no major flaws. Big changes are OK because tests catch regressions.
Deploy state (checked with CloudFormation `ListStacks`, eu-west-1): `RagIngestionStack` and `RagRetrievalStack` are `CREATE_COMPLETE` in dev (2026-11-30). There is no production deploy.
2 things must stay compatible with dev:
- the stored Sync State bytes (`encode_state`, `version: 1`)
- the conversation table items

The guardrail resources and the KB must not be replaced.

## Rules every ticket keeps
- Layering (`AGENTS.md` rule 3): AWS SDK code only in `src/implementations`, and `src/modules` never imports `src/implementations`.
- D-49: `AnswerPolicy.finalise` stays the only grounding gate.
- D-50: 1 ingestion engine; a new Source is an implementation.
- Ticket workflow (`AGENTS.md`): write a failing test first, make the smallest change, run the green checkpoint, add a decision-log entry (D-245 onward), and check that `zensical build --strict` exits 0.
- Do not weaken any existing test. A test that only tested a deleted internal is replaced by a test at the new interface ("replace, don't layer").

## Tickets
Tickets live in `issues/`. There are 2 independent tracks:
- the TypeScript track: T1 to T6
- the Python track: T7 to T10

### T1: Conversation module saves the turn after the gate (bug, D-49)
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

### T2: 1 query-settings module ends the prop drilling
- Replace `contracts/query-lambda-env.contract.json` with `contracts/query-settings.ts`, a pure TypeScript module with no AWS imports. It has 1 row per setting: env name, context key, presence, type (`int`, `unit`, `csv`, `on-off`, `bool`, `arn`, `string`), range and default. It exports 3 functions:
  - `parseQueryContext(node)`: CDK context to a typed `QuerySettings`
  - `toQueryLambdaEnv(settings, resources)`: typed settings to the env map
  - `readQuerySettings(env)`: the env map to typed settings, used at cold start
- `retrieval-stack.ts` parses once and passes `settings` plus resource ARNs to `QueryApiConstruct`. The roughly 15 separate setting props go away (`query-api-construct.ts:103-151`, `279-307`).
- `compose.ts` `readConfig` uses `readQuerySettings`. This fixes the max-tokens drift: the Lambda then enforces 64-4096, the same as synth.
- `TRUSTED_ORIGINS` moves into the settings, and `entry.ts` stops reading `process.env`.
- `deployment-config.ts` `CONTEXT_KEYS` reuses the parsers from the settings rows for the query keys, so each key has 1 parser.
- Remove the duplicated parsers from `infra/config.ts`: `parseGenerationTemperature`, `parseGenerationMaxTokens`, `parseIndexWarnAfterHours` and the default that is applied twice.
- Update every doc that names the JSON contract (D-104, `AGENTS.md`, `src/AGENTS.md`, `infra/AGENTS.md`).
- **Tests:**
  - New `contracts/query-settings.test.ts`: for every row, context to env to settings gives the same value; each out-of-range value throws at both synth and cold start with 1 message.
  - New: no `process.env` read in `src/` outside `readQuerySettings` and the AWS client config.
  - `env-contract.architecture.test.ts` passes unchanged.

### T3: Infra stops importing `src/implementations`
- Move these shared constants into pure `contracts/` modules:
  - `SESSION_HEADER` and `USER_HEADER` into `contracts/http-headers.ts`
  - `RERANK_REGION`, `SPEND_STOP_KEY`, `NOTIFY_CAP_KEY_PREFIX`, `EMBEDDING_DIMENSIONS` and `TEXT_KEY` into `contracts/runtime-constants.ts`
- The implementations import them from there. Point `one-home-constants.test.ts` at the new homes.
- **Test:** extend `no-aws-in-core.architecture.test.ts` with a rule: non-test `infra/**` files import nothing from `src/implementations`. The only exception is the `ENTRY` path string. Type-only imports from `src/modules` and `src/core` stay allowed.

### T4: Guardrails construct (after T2)
- New `infra/constructs/query-guardrails-construct.ts`. It owns:
  - `GuardrailTier` and its parser, which becomes a settings row from T2, so `deployment-config.ts` stops importing a construct
  - the 2 guardrails, their versions and the fingerprint (`query-api-construct.ts:46-80`, `173-247`)
  - a `grantApply(fn)` method
- `QueryApiConstruct` takes `guardrails` as a prop. It keeps the Lambda, the env from T2, the API and the alarms.
- Guardrail runtime behaviour stays configuration only; `finalise` is still the only gate.
- **Tests:**
  - `guardrail-version.architecture.test.ts` and `query-api-iam.architecture.test.ts` pass unchanged.
  - The template-equality check (see Verification) shows the same logical IDs, so no guardrail is replaced.

### T5: Serving modules validate their own fields
- `handleQuery` takes the decoded body (`unknown`) and owns the text, length and `MAX_QUERY_CHARS` checks, plus the rejected-query audit.
- `handleFeedback(body: unknown, sourceIp)` validates every field. This removes the `as FeedbackVerdict` casts and rejects a non-string comment that is dropped silently today.
- `lambda-handler.ts` keeps only transport: the secret, the origin, the content type, the JSON decode and CORS.
- **Tests:**
  - New module tests: "too long", "non-string comment", "verdict not up/down", all without HTTP.
  - `lambda-handler.test.ts` (29) and `tests/api-protection.test.ts` keep the same status codes and bodies.

### T6: Retrieval cleanup (after T3)
- Delete `src/implementations/bedrock/knowledge-base-retrieval.ts`.
- Move `Retriever`, `Retrieved`, `DEFAULT_NUMBER_OF_RESULTS` and a direct vector-to-Passage mapping into `src/implementations/s3vectors/hybrid-retrieval.ts`. No KB-shaped object is built any more.
- Move `retrieval-error-map.ts` next to it if only retrieval uses it.
- Check why `KNOWLEDGE_BASE_ID` is still required while nothing reads it ("readBy none", D-235). Drop it if no reason is recorded.
- **Tests:**
  - The `knowledge-base-retrieval.test.ts` cases move to `hybrid-retrieval.test.ts`, keeping the same Passage expectations: object key, score and source location.
  - `tests/document-metadata-contract.test.ts` passes.

### T7: The engine owns the unreadable-scope rule; the Source interface gets smaller
- In the `SourceAdapter` interface, `list_changes(state, scopes=None)` becomes `list_scope(state, scope) -> Changes`. An adapter lets `ScopeUnreadable` propagate.
- `export_batch` (`engine.py:617-623`) catches it per scope. It keeps `stored_keys_under(prior, [prefix])` and the prior cursor, records the stale scope, and still fails closed when every scope is stale.
- Delete `ChangesBuilder.keep_stale`, `build(every_scope)` and the `None` branches.
- Update both adapters (`gitlab_export/adapter.py:74-105`, `confluence_export/adapter.py:41-66`) and `tests/support/sources.py` (`FakeAdapter`, `read_listing`).
- **Tests:**
  - New engine test: a fake adapter raises `ScopeUnreadable` for 1 of 2 scopes. That scope's keys are not marked removed, its cursor is kept and it is recorded as stale. When both scopes raise, the result is `SourceUnavailable`.
  - `test_error_policy.py`, `test_project_isolation.py` and `test_change_only_sync.py` pass. Line 153 changes to `list_scope`.

### T8: Pure checkpoint planner
- Split `_Run.checkpoint` (`engine.py:709-763`) into 2 pure functions around the I/O:
  - `plan_checkpoint(prior, documents, changes, unread, pending, held_back, superseded) → (SyncPlan, seen, withdraw_keys)`. It owns the seen rules.
  - `finish_state(plan, prior, seen, withdrawn_shas, held_back, stale, changes.cursors, prior_cursors, held) → SyncState`. It returns the full next state: entries, withdrawn entries, held-back, stale and cursors (it absorbs `_cursors`).
- `_Run` then does only the writes, deletes and `_mark_deprecated` reads.
- **Tests:**
  - Rewrite `test_plan_sync.py` (19 tests) against `plan_checkpoint` and `finish_state`.
  - Add cases for the seen rules (held-back in a stale scope, unread keys, pending keys) and the cursor rule.
  - **Golden-state test:** before the change, record `encode_state` bytes from a run over the existing fixtures. These cover a mid-scope recovery, a withdrawn document and a stale scope. The bytes must be identical after the change.
  - `test_checkpoint.py` and `test_withdrawn_content.py` pass.

### T9: `common/metadata.py` owns the Metadata file; the engine checks every document
- Move these from `engine.py` into `metadata.py`:
  - `METADATA_MAX_BYTES` and `METADATA_MAX_KEYS`
  - `check_metadata_cap`, renamed `check_budget`
  - `mark_deprecated(text) -> text`, which replaces the JSON handling in `_mark_deprecated`
  - `fit(attributes, list_key)`, which drops list items until the file fits both limits
- GitLab `content.py:162-176` uses `fit`.
- The engine also enforces the 1 MB body limit (`MAX_DOCUMENT_BYTES`) for every Source, next to the metadata check.
- Malformed metadata JSON becomes a typed hold-back, not a batch abort (a Codex finding).
- **Tests:**
  - Byte-identical metadata output for the existing fixtures (`test_metadata_size_budget`, `test_metadata_identifiers`, `test_document_metadata_contract`).
  - New tests: a key-count overflow trims identifiers; a malformed metadata file is held back; a body over 1 MB from any adapter is held back.

### T10: Pin the CDK-Python timing facts
- `sync-steps.ts:157-159` builds the `BatchTimedOut` result from the `exportBatch.out` keys in the contract, not from hand-written fields.
- 1 bound test checks 2 things:
  - `batchBudgetSeconds` equals `exporterLambdaTimeout / 2`.
  - 200 documents at the GitLab `callsPerMinute`, and `COMPARE_MAX_PATHS`, fit in the batch budget.
- Delete the stale `__pycache__` files for removed modules. Git ignores them, so this only tidies the working copy.

## Order and execution
- T1, then T2, then T3, then T4, T5 and T6. T7 to T10 run in parallel, because they use different folders.
- 1 builder subagent per ticket works in the main checkout (not a worktree: its base would be `origin/main`, without the unpushed commits).
- I review each diff, run the checks, and commit 1 ticket per commit on `main`, with paths staged one by one.
- After T10: update `docs/system/architecture.md`, the area `AGENTS.md` files and `GLOSSARY.md` (**Conversation** module). Add the decision-log entries and amend ADR-0012 if the `ConversationStore` caller changes the split-adapter note.

## Verification
1. **Baseline before any change.** Run the 4 green-checkpoint commands and record the vitest test count and the Python counts (ingestion 282).
2. **Each ticket:** check that the new test fails first, then passes. Then run all 4 checkpoint commands one at a time and compare the counts: they may only rise, except for tests that were replaced. Record the counts in the commit message.
3. **Template equality for the infra refactors (T2, T3, T4, T6):**
   - Before T2, run `cdk synth` into a baseline folder in the scratchpad with the dev context, and again with the production fixture.
   - After each ticket, run synth again.
   - Diff the templates with `jq` after removing asset hashes.
   - Expected: no resource change and no logical-ID change. The only allowed differences are env values the ticket meant to change, such as `TRUSTED_ORIGINS` handling or a dropped `KNOWLEDGE_BASE_ID`. I list each difference in the commit message.
4. **Sync State compatibility (T7 to T9):**
   - The golden-state bytes match.
   - `decode_state` reads a state fixture with the current shape.
5. **Independent review:** after each track, run Codex read-only on the track diff, plus `/code-review high`. Fix every real finding, then re-run the checkpoint.
6. **End-to-end in dev (only after you say yes at that point):**
   - Run `./scripts/deploy-dev.sh --deploy`.
   - Run the Bruno collection: a question, a follow-up, a too-long question, and bad feedback.
   - Confirm a follow-up after a refusal does not repeat the refused text.
   - Run 1 Sync and confirm that the stored Sync State is not rewritten when nothing changed (I1).
