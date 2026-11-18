# 59 — The audit trace cannot tell an input-guardrail block from an off-topic refusal

Status: ready-for-agent
Blocked by: none
Plan row: live verification 2026-11-18 (observation)
Spec: ../spec.md (Guardrails, Observability)

## What to build
On deploy 8 the question "What is the capital of France?" (out of corpus) produced an audit record
with trace `guardrail-intervened`, the same as the prompt-attack question. D-99 maps
`INTERVENED` with no references to an input block. Find out, from the full audit records and the
RetrieveAndGenerate response, why an off-topic question reaches that branch (no retrieved
references, so the grounding filter or the content filter intervened? the KB's own "no results"
output?). Then make the trace distinguish: `guardrail-intervened/input` (the input-output
guardrail blocked the question), `guardrail-intervened/output` (masking or grounding on the
answer) and `no-evidence` (nothing retrieved), test-first on the adapter mapping. Budget: at most
3 live questions.

## Done when
- [ ] The cause is stated with the record fields that show it.
- [ ] Adapter tests pin the 3 trace values; the audit record carries the distinguishing field.
- [ ] `docs/system/failure-modes.md` row for Q7.x updated; decision log D-108.

## Comments
