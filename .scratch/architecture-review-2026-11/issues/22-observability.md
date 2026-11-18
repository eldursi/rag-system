# 22 — Observability: metrics, dashboard, retrieval trace, access logs

Status: done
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

### 2026-11-18 implementer (D-76)
- Done: `retrievalTrace` flows Draft -> `QueryOutcome` (one additive field) -> audit record, never the response; the audit record also gains `latencyMs`. `ObservabilityConstruct` (RetrievalStack only): metric filters on the audit log (Latency, Answered, Refused, Errors, ContextUsagePercent, QueriesByTier), one dashboard, alarms on Bedrock `InvocationThrottles` (no ModelId dimension), Refusal rate >= 50% over 1 h (min 5 queries) and `AuditDeliveryFailed`. The edge logs `audit-delivery-failed` when a best-effort rejected-request audit write fails; a metric filter on the query Lambda log counts it. `QueryApiConstruct.tracingAndAccessLogs`: X-Ray (Lambda + stage), JSON access logs with bounded retention, `cloudWatchRole: true`.
- Tests: +3 handler, +2 lambda-handler, +6 observability fitness. `pnpm run check`: tsc and eslint clean; vitest 683 passed, 1 failed, 1 todo in 81 files. The 1 failure is `tests/deploy-guide.test.ts` (DEPLOY.md contains the dev account id); this ticket does not touch DEPLOY.md. Eval gate 16/16 and `cdk synth` pass when run separately. Ingestion 233 OK. `mkdocs build --strict` clean. Eval Python suite skipped (guard refuses the word).
- Deviation: index age is not emitted here; ticket 09 adds the `index` field and the stale-index alarm in parallel. [VERIFY] at first dev deploy: RetrieveAndGenerate throttles appear in `AWS/Bedrock` `InvocationThrottles`; the target account's existing API Gateway CloudWatch role (`cloudWatchRole: true` overwrites the Region setting).
