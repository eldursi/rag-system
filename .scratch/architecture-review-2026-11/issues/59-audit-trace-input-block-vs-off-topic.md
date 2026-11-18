# 59 — The audit trace cannot tell an input-guardrail block from an off-topic refusal

Status: done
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

### 2026-11-18 - implementer (D-108)
- **Cause.** Audit record `84a95ec3-9e7d-49c8-bc41-960d73725687`: `"trace":[{"step":0,"type":"guardrail-intervened","detail":"INTERVENED"}]`, `latencyMs` 2151. `detail` is the raw `guardrailAction`, so the guardrail did act. The idea "the mapping fires on `NONE`" is ruled out. The prompt attack took 982 ms. The France question took about 1 s longer, so retrieval and generation ran: it was not an input block. The only answer-side policy is PII masking. 2 control questions audited `rag-no-references` with no intervention: `b2914f18-…` ("What is 2 plus 2?") and `e3afc115-…` ("Who wrote Hamlet?"). The D-99 rule "INTERVENED with no references = input block" mislabelled the France question. Which PII type was masked is unverified: no record holds the reply text.
- **Fix.** `toDraft` now writes 1 of 3 reasons: `guardrail-intervened/input` (the text equals `IO_GUARDRAIL_BLOCKED_INPUT_MESSAGE`), `guardrail-intervened/output` + `no-evidence`, or `no-evidence`. Alternatives and evidence: D-108.
- **Deviation.** `no-evidence` replaces `rag-no-references` on all 3 engines, because the seam test (D-68) needs 1 name. The ticket named only the adapter mapping.
- **Exact index.** 0 rows is expected on this deploy. The reason is not "no identifiers": the corpus has `jira-key:SRE-204`. Every exporter run failed with 401. See D-108.
- **Docs.** `failure-modes.md` gets only 1 appended row, Q7.11, because a reviewer is editing that file. Q7.6 and Q7.8 still use the old names. Also changed: `architecture.md`, `diagrams.md`, ADR-0008 (1 sentence), the Bruno README and the prompt-attack request's doc text.
- **Live questions:** 2 of 3 (`t59-20261118-q1-arith`, `t59-20261118-q2-hamlet`, 15:44 UTC).
