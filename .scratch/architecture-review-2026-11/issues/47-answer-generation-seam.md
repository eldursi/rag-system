# 47 — Answer generation as the real seam

Status: ready-for-agent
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
