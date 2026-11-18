# 45 — One grounding check per answer

Status: done
Blocked by: none
Plan row: R26 (simplify)
Spec: ../spec.md

## What to build
Each answer is checked twice: an in-call guardrail on `RetrieveAndGenerate` and `ApplyGuardrail` in the Answer policy. Keep contextual grounding only in the Answer policy check (the single answer gate, AGENTS.md rule 5): remove the in-call guardrail configuration from the S3 Vectors adapter (and the legacy one until ticket 25) for now, since its guardrail holds only the grounding policy. Ticket 15 adds a separate non-grounding guardrail attached in-call (prompt attack and content filters on the question, PII masking on the answer), so filtering returns without a second grounding charge.

## Done when
- [x] Adapter test: the RetrieveAndGenerate request carries no guardrail configuration.
- [x] Handler test: an ungrounded answer is still refused by the Answer policy.
- [x] Decision-log entry: one guardrail charge and one fewer hop per answer.
- [x] Green checkpoint: `pnpm run check` (`npm run check` until ticket 00c is done), both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Query behaviour (adapter + handler tests).

## Notes
Observed: `src/compose.ts` passes `guardrail` into the retrieval adapter while `AnswerPolicy` calls `ApplyGuardrail` (`src/adapters/bedrock/guardrails-grounding.ts`).

## Comments

- 2026-11-18 (implementer, D-49): both retrieval adapters (`S3VectorsRetrieval`, `BedrockRetrieval`)
  lost their `guardrail` config field and send no guardrail; `src/compose.ts` no longer passes one.
  Contextual grounding runs once per answer, in `AnswerPolicy.finalise` (`ApplyGuardrail`). Tests:
  adapter tests use `@ts-expect-error` plus a runtime assertion (red before the change); new handler
  test proves an ungrounded generated answer is refused after exactly 1 grounding check (green before
  and after: a regression guard). Infra unchanged: the guardrail, its version and the
  `bedrock:ApplyGuardrail` grant are still used by the Answer policy. The `guardrailAction`
  intervention branch in `S3VectorsRetrieval.toEvidence` is kept for ticket 15. Docs: D-49, D-08
  amendment, `docs/system/services.md`, `docs/01_architecture.md`. Not changed: ADR-0008,
  `docs/03_build_plan.md`, `docs/08_tickets.md`, `docs/11_s3_vectors_build_design.md` still describe
  the in-call guardrail (ADR text is ticket 30/31). Checkpoint: `npm run check` exit 0, vitest
  547 passed + 1 todo in 65 files; ingestion 189 OK; eval 25 OK; `mkdocs build --strict` exit 0.
