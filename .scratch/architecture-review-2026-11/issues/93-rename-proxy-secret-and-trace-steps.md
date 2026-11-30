# 93 — Rename the proxy secret header and the trace steps

Status: ready-for-agent
Blocked by: none
Plan row: none (owner decision D-216, 2026-11-30)
Spec: ../spec.md

## Problem
The glossary says **Backstage backend** (was proxy) and **steps** inside an Audit record (was retrieval trace,
`TraceEvent`) (D-216). The code says `x-rag-proxy-secret`, "proxy secret", `RetrievalTraceEntry`, `TraceEvent`.
`traceId` and "Trace id" stay.

## Where
- Header and secret: `grep -rniE "proxy[-_ ]?secret|x-rag-proxy" src infra frontend/packages scripts tests bruno docs DEPLOYER.md --exclude-dir=node_modules`.
- Steps: `grep -rnwE "TraceEvent|RetrievalTraceEntry|retrievalTrace|trace" src infra/constructs/observability-construct.ts tests`.

## Care
- The header is shared with a deployed Backstage backend. For 1 release the API accepts both header names;
  the Backstage backend then sends the new one; a later release drops the old one. Record the plan.
- The audit record field names feed the CloudWatch metric filters and the dashboard
  (`observability-construct.ts`, `tests/fitness/observability.fitness.test.ts`). Rename the filters with the fields.
- The Secrets Manager secret name (if it contains "proxy") is a stored resource: rename only with a copy step.

## Done when
- [ ] The greps find only the 1-release compatibility code and history notes.
- [ ] A test proves both header names work during the compatibility release.
- [ ] Green checkpoint and the frontend line pass; a decision-log entry.

## Comments
