# 16 — Converse generation experiment with Citation contract

Status: ready-for-agent
Blocked by: 05, 12, 13, 15, 47
Plan row: R22
Spec: ../spec.md

## What to build
Add the Converse adapter at the answer-generation seam from ticket 47. Behind a configuration switch (default off), generate with `Retrieve` → Converse (configured model, temperature and max tokens) → `AnswerPolicy.finalise`. Citation contract: the prompt lists retrieved Evidence as numbered passages `[1]..[k]`; the model must cite with those markers; a parser in the Answer policy (next to Citation resolution) maps markers to Evidence. Unknown markers, duplicates of nothing, or an answer with no valid marker become a Refusal. `AnswerPolicy.finalise` receives only resolved Evidence. `RetrieveAndGenerate` stays the default and the rollback.

## Done when
- [ ] Adapter tests: valid markers resolve; unknown/duplicate/missing markers yield a Refusal; the request uses the configured model and settings.
- [ ] Handler test: with the switch off, behaviour equals today.
- [ ] Golden-set Citation resolution matches or beats `RetrieveAndGenerate` (recorded).
- [ ] On the Converse path the audit trace carries every retrieved key with its score (handler test), and the live runner reports retrieval recall@k from it.
- [ ] Green checkpoint: `pnpm run check` (`npm run check` until ticket 00c is done), both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Query behaviour (adapter + handler tests) + quality (eval).

## Notes
Main reason: one API for every Bedrock model. It is also the documented path to reranking with the eu-central-1 reranker (ticket 21 first tests whether RetrieveAndGenerate accepts that reranker directly).

## Comments
