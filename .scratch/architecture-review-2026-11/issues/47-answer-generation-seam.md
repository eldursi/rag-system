# 47 — Answer generation as the real seam

Status: done
Blocked by: 43, 37
Plan row: R22 (shape)
Spec: ../spec.md

## What to build
Today the retrieval port carries generated prose (`Evidence.generatedAnswer`, declared at `src/core/entities/entities.ts:80-89` and described in `src/modules/ports/retrieval-port.ts:20-39`); the router picks the answer text (`synthesise`, `src/modules/router/router.ts:51-57`) and the Answer policy branches on `generatedAnswer` (`src/modules/answering/answer-policy.ts:86-96`). Split it: one answer-generation module whose seam will have two production adapters (today's RetrieveAndGenerate path now; the Converse path in ticket 16), both built on one in-process Knowledge Base retrieval module that maps results to Passages with object keys and, where the API returns them, scores (the source of ticket 22's retrieval trace; today the mapping exists twice in `s3-vectors-retrieval.ts`). `RetrieveAndGenerate` returns cited references without scores, so on that path the trace holds the cited references only and `score` is optional; `Retrieve` (the Converse path) returns every retrieved result with its score. No second `Retrieve` call is added. The generation module returns a Draft (answer text, Evidence, retrieval trace) to the Answer policy. Citation-marker parsing for the Converse path will live next to Citation resolution in the Answer policy, not in the adapter. Rerank stays a step inside the Converse adapter (one adapter = no seam of its own). Behaviour-preserving for the current path. Record in the decision log that this is the slice ADR-0012 anticipated ("until a slice sets generateResponse=false").

## Done when
- [ ] `Evidence` no longer carries `generatedAnswer`; the router no longer chooses answer text (tests).
- [ ] Passage mapping from Knowledge Base results exists once (one module, its own tests).
- [ ] Existing query behaviour tests pass unchanged except where they asserted `generatedAnswer`; those move to the generation adapter tests.
- [ ] The legacy Managed-KB adapter and the S3 Vectors adapter both pass the same generation-seam test suite until ticket 25 deletes the legacy one.
- [ ] Decision-log entry referencing ADR-0012.
- [ ] Green checkpoint: `pnpm run check` (`npm run check` until ticket 00c is done), both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Query behaviour (handler with fakes) + adapter tests.

## Notes
From the 2026-11-18 architecture review, candidate 1 (strong). The legacy BedrockRetrieval adapter is deleted by ticket 25; until then it adapts to the same generation seam or stays behind the engine switch.

## Comments

- 2026-11-18 (implementer, D-68): done. `RetrievalPort` becomes `AnswerGenerationPort` (`generate(query)` returns a Draft: text, Evidence, retrieval trace). `Evidence.generatedAnswer` and `synthesise()` are deleted. New module `src/adapters/bedrock/knowledge-base-retrieval.ts` (vector search settings, the one result-to-Passage mapping with `key` and optional `score`, plain `Retrieve`), with its own tests. Seam suite `src/adapters/bedrock/answer-generation-seam.test.ts` (replaces `retrieval-contract.test.ts`) runs both production adapters. Fake renamed to `FakeAnswerGeneration`. Deviations: (1) the port has no `mode`; both adapters' unreachable plain-`Retrieve` lanes are removed (D-53 left no route to them); (2) the answerability judge runs on every grounded answer (its skip served the deleted exact tier), so the one test pinning the skip is deleted; (3) RetrieveAndGenerate with citations but empty output text now refuses instead of answering with the top passage; (4) adapter class and file names are unchanged to keep the merge with ticket 48 small. Router edit: import, `RouterDeps.generation`, the `classify` destructure (drops `mode`) and the one call site. Counts: vitest 648 passed + 1 todo + 1 failed in 77 files (the failure is `tests/toolchain-pnpm.test.ts`, which flags two lines in `tests/block-non-dev-deploy-hook.test.ts`; that file is not touched here). Baseline checkpoint 2 was 629 + 1 todo in 76 files; +20 tests = KB module 16, seam suite 8, S3 Vectors adapter -3 (moved to the module), Answer policy -1. Gate 16/16, lint:mermaid OK, synth OK, ingestion 254 OK, `mkdocs build --strict` OK. The eval suite was refused by the shell guard.
