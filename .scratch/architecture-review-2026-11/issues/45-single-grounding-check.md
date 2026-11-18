# 45 — One grounding check per answer

Status: ready-for-agent
Blocked by: none
Plan row: R26 (simplify)
Spec: ../spec.md

## What to build
Each answer is checked twice: an in-call guardrail on `RetrieveAndGenerate` and `ApplyGuardrail` in the Answer policy. Keep contextual grounding only in the Answer policy check (the single answer gate, AGENTS.md rule 5): remove the in-call guardrail configuration from the S3 Vectors adapter (and the legacy one until ticket 25) for now, since its guardrail holds only the grounding policy. Ticket 15 adds a separate non-grounding guardrail attached in-call (prompt attack and content filters on the question, PII masking on the answer), so filtering returns without a second grounding charge.

## Done when
- [ ] Adapter test: the RetrieveAndGenerate request carries no guardrail configuration.
- [ ] Handler test: an ungrounded answer is still refused by the Answer policy.
- [ ] Decision-log entry: one guardrail charge and one fewer hop per answer.
- [ ] Green checkpoint: `pnpm run check` (`npm run check` until ticket 00c is done), both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Query behaviour (adapter + handler tests).

## Notes
Observed: `src/compose.ts` passes `guardrail` into the retrieval adapter while `AnswerPolicy` calls `ApplyGuardrail` (`src/adapters/bedrock/guardrails-grounding.ts`).

## Comments
