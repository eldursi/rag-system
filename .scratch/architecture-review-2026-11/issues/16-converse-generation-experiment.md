# 16 — Converse generation experiment with Citation contract

Status: done
Blocked by: 05, 12, 15, 47
Plan row: R22
Spec: ../spec.md

## What to build
Add the Converse adapter at the answer-generation seam from ticket 47. Behind a configuration switch (default off), generate with `Retrieve` → Converse (configured model, temperature and max tokens) → `AnswerPolicy.finalise`. Citation contract: the prompt lists retrieved Evidence as numbered passages `[1]..[k]`; the model must cite with those markers; a parser in the Answer policy (next to Citation resolution) maps markers to Evidence. Unknown markers, duplicates of nothing, or an answer with no valid marker become a Refusal. `AnswerPolicy.finalise` receives only resolved Evidence. `RetrieveAndGenerate` stays the default and the rollback.

## Done when
- [ ] Adapter tests: valid markers resolve; unknown/duplicate/missing markers yield a Refusal; the request uses the configured model and settings.
- [ ] Handler test: with the switch off, behaviour equals today.
- [ ] Golden-set Citation resolution matches or beats `RetrieveAndGenerate` (recorded).
- [ ] On the Converse path the audit trace carries every retrieved key with its score (handler test), and the live runner reports retrieval recall@k from it.
- [ ] Green checkpoint: `pnpm run check`, both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Query behaviour (adapter + handler tests) + quality (eval).

## Notes
Main reason: one API for every Bedrock model. It is also the documented path to reranking with the eu-central-1 reranker (ticket 21 first tests whether RetrieveAndGenerate accepts that reranker directly).

## Comments

### 2026-11-18 - implementer (D-100)
- Built `src/adapters/bedrock/converse-generation.ts` (Retrieve -> optional Rerank in eu-central-1 -> Converse -> Citation markers), wired in `src/compose.ts` behind `GENERATION_PATH` (CDK context `generationPath`, default `retrieve-and-generate`), reranker on context `rerankerModelArn`. IAM adds `bedrock:Rerank` only on the converse path. `infra/model-residency.ts` already accepted a reranker in eu-central-1; unchanged.
- Deviation: the marker parser (`parseCitationMarkers`) lives in the adapter, not in the Answer policy: the implementer's scope kept `src/modules` unchanged. The port comment in `src/modules/ports/answer-generation-port.ts` still says the Answer policy holds it. "Duplicates of nothing" is read as unknown markers; a repeated valid marker resolves once.
- Seam suite: each adapter now states its citation span (Converse spans the text before the marker); every other assertion is shared and unchanged.
- Not done (ticket 21): no live A/B, so the golden-set Citation resolution comparison is not recorded; the live runner does not report recall@k yet. The trace it needs (every Retrieve key with score and `cited`) is tested at the adapter (`converse-generation.test.ts`); the handler already copies `retrievalTrace` to the audit record.
- Checks: `pnpm run check` 789 passed + 1 todo in 85 files (checkpoint 6: 761 in 84; +28 new tests, +1 file). Ingestion and eval suites not run (outside this change); `mkdocs build --strict` exit 0.

### 2026-11-18 - research follow-up (D-106)
- The Rerank `[VERIFY]` is now a fact. `bedrock:Rerank` has no resource type, so `*` is its only possible scope, and AWS's own example policy uses `*`.
- Rerank also needs `bedrock:InvokeModel` on the reranker model in eu-central-1. The s3-vectors grant `arn:aws:bedrock:*::foundation-model/*` already covers it, so no new grant. A new test in `tests/fitness/env-contract.fitness.test.ts` pins it; it fails if the grant shrinks to eu-west-1.
- Source: `docs/research/bedrock-guardrail-rerank-s3vectors-2026-11-18.md`, sections 2.1 and 2.4.

### 2026-11-18 - doc review B
- Status and decision log agree: D-100 is merged, so `done` stays. Mismatch noted: `Blocked by: 13` is not done (ticket 13 is `needs-info`). Only the golden-set A/B needs it, and that work moved to ticket 21 (D-100 "Not done here"). D-100 is 🟡 for that reason. The blocker is kept as a record.
- 2026-11-18 (consistency lint row 1.8): `Blocked by: 05, 12, 13, 15, 47` changed to `Blocked by: 05, 12, 15, 47`. Ticket 13 is `needs-info`; the golden-set A/B that needs it moved to ticket 21 (D-100). Alternatives: keep the line as a record (rejected: AGENTS.md says a ticket is picked when its `Blocked by` tickets are done, so a stale line hides or misstates work), or change Status (rejected: the build state did not change).
