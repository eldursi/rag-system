# 22 — Observability: metrics, dashboard, retrieval trace, access logs

Status: ready-for-agent
Blocked by: 47, 48
Plan row: R16
Spec: ../spec.md

## What to build
Emit metrics from the audit record (latency, Refusal, Tier, context usage, index age), build one dashboard, alarm on Bedrock throttles and Refusal rate, enable X-Ray on the API and query Lambda, turn on API Gateway access logs with bounded retention, add an audit-delivery failure metric for rejected requests, and add a retrieval trace to every audit record: the retrieved object keys, their scores where the generation path provides them, and which were cited (RetrieveAndGenerate exposes only cited references without scores; the Converse path exposes every retrieved result with its score). The trace stays in the audit log only; the public response does not carry it. Without the trace, a retrieval failure cannot be told apart from a generation failure.

## Done when
- [ ] `observability.fitness` covers the dashboard, alarms, tracing, access logs and audit-failure metric.
- [ ] Handler test: on the RetrieveAndGenerate path the audit record carries the cited keys and cited flags, with `score` absent (scores are added on the Converse path by ticket 16).
- [ ] Green checkpoint: `pnpm run check` (`npm run check` until ticket 00c is done), both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Infrastructure (observability fitness) + query behaviour.

## Notes
Well-Architected GenAI Lens GENOPS02-BP01/BP02 (monitor all layers) and GENOPS03-BP02 (trace RAG workflows).

## Comments
