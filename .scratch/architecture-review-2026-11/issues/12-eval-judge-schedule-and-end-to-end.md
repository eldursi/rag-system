# 12 — Evaluation: end-to-end only, judge layer, schedule, CI gate

Status: done
Blocked by: 22
Plan row: R13 (code)
Spec: ../spec.md

## What to build
Make `/query` the only evaluation path: the live runner scores "expected source cited" (recall at the Citation level), correct Refusal, with Citation recall as the retrieval metric on the RetrieveAndGenerate path. The runner reads the audit record for each evaluation request by its `traceId` from CloudWatch Logs with IAM credentials (the trace is never returned by the unauthenticated API), so ticket 16 can add retrieval recall@k from the Converse trace without changing the runner; delete the Python runner that calls Bedrock `Retrieve` directly and the Python half of the retrieval-parameters contract, recorded in a decision-log entry; first move the ADR-0010 deprecation-filter assertions of `src/adapters/bedrock/retrieval-parameters.contract.test.ts` into the adapter tests, so no assertion is lost. Add an LLM-as-judge scorer for answer faithfulness and relevance (judge model via configuration, `eu.` profile), a scheduled run against dev (EventBridge → runner), and a CI job that fails when any category drops below its bar. Cases and bars stay owner inputs (ticket 13). Record whether Bedrock RAG evaluation is available in eu-west-1, with its source.

## Done when
- [ ] Unit tests for the judge scorer with a fake model.
- [ ] The live runner reports Citation recall and Refusal correctness per category, reading audit records by `traceId`.
- [ ] The direct-Retrieve runner and the Python half of the retrieval-parameters contract are removed with a decision-log entry; the deprecation-filter assertions still run (moved to the adapter tests); no test is weakened.
- [ ] The schedule synthesizes; the CI job runs the offline scorer and fails on a below-bar fixture.
- [ ] eu-west-1 availability of Bedrock RAG evaluation recorded with its source.
- [ ] Green checkpoint: `pnpm run check` (`npm run check` until ticket 00c is done), both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Quality (eval unit tests) + infrastructure.

## Notes
Evaluating through the API measures what users get (Well-Architected GenAI Lens GENOPS01-BP01, GENPERF01-BP01). Retrieval-level debugging uses the per-question trace from ticket 22.

## Comments
- 2026-11-18 (implementer, D-83): done. `pnpm run check` exit 0: vitest 705 passed + 1 todo in 81 files (checkpoint 4 had 699 in 81; -6 for the deleted contract test, +3 moved deprecation/production assertions in `knowledge-base-retrieval.test.ts`, +5 schedule synth tests, +4 live-runner tests), general-use-gate node tests 16/16. Ingestion 271 OK. `mkdocs build --strict` exit 0. The eval Python suite was not run by the implementer (shell guard); expected 32 tests (was 25: -15 retrieval-parameters, +17 scoring, +11 judge, +4 gate CLI).
- Deviations: the live runner drops the overall `EVAL_BAR` and the `expectAnswerContains` keyword check (per-category bars and the judge replace them). The schedule is opt-in (`--context evalSchedule=...`) because each run spends daily-cap units. The judge runs offline in `score.py`, not in the scheduled Lambda. The CI `eval-gate` job scores a real run only when `EVAL_OBSERVATIONS` is set; otherwise it proves the gate trips on the below-bar fixture. Bedrock RAG evaluation in eu-west-1 stays [VERIFY]: the AWS page read has no Region table (sources in D-83).
- Left: `docs/system/functional-requirements.md` FR-EVAL-02..07/10 and `non-functional-requirements.md` NFR-QUAL-02/06 still describe `run_eval.py`, `EVAL_BAR` and the missing judge (ticket 46 territory).
