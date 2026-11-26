# 80 — Weekly "unanswered questions" report from refusals

Status: done
Blocked by: none
Plan row: research `docs/research/agentic-rag-uses-2026-11-26.md`, B2 (rank 2); owner 2026-11-26: "file a ticket"
Spec: ../spec.md

## What to build
A saved CloudWatch Logs Insights query (CDK `QueryDefinition`) on `/rag/audit-retrieval`: `outcome = 'refused'` and
`trace.0.type` in (`no-evidence`, `rag-no-references`, `answerability`), grouped by question text, last 7 days.
Content owners see what people ask that the corpus cannot answer. No model.

## Done when
- [ ] A test pins the query definition (log group, filter, fields) in the synthesized template.
- [ ] `docs/RUNBOOK.md` says who runs it weekly, how to read it, and how a gap becomes a page fix or a golden-set case.
- [ ] Privacy: the report shows the query result in CloudWatch only; no copy outside the 1-month retention
      (`docs/system/data-flow-inventory.md`, D-167 kept questions out of emails for the same reason).
- [ ] Green checkpoint: `pnpm run check`, both Python suites and `mkdocs build --strict` exit 0, with test counts.

## Notes
Outside D-142. It is also the cheapest early signal for the D-142 evidence: refused multi-part questions show up here.
Dev refusal reasons (last 30 days, test traffic): `guardrail-intervened/input` 15, `no-evidence` 11, `answerability` 9.
A model to cluster questions comes later, only if the list grows (research proposes more than 50 refused a week).
Why not native: Logs Insights is the native tool; the fields already exist.

## Comments
- 2026-11-26: filed from the agentic RAG research (owner chose it).
- 2026-11-26: built as D-171. `UnansweredQuestionsQuery` in `ObservabilityConstruct`; test `tests/unanswered-questions-query.test.ts`; RUNBOOK section added. `rag-no-references` no longer exists (D-108 renamed it `no-evidence`), so the filter uses `no-evidence` and `answerability`.
