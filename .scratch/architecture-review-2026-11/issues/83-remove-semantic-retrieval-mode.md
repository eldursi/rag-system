# 83 — Remove the `semantic` retrieval mode; hybrid is the only retriever

Status: ready-for-agent
Blocked by: none
Plan row: none (owner request, 2026-11-30)
Spec: ../spec.md

## Problem
Production runs hybrid retrieval only: `deployment/production.json` sets no `retrievalMode`, and the
default is `hybrid` (D-180, D-203). The `semantic` mode (`retrievalMode=semantic`, the KB `Retrieve` call)
is still in the code as an opt-in switch. No deployment uses it. It is a second retrieval path to test,
document and keep working. The owner asked on 2026-11-30 to remove it, but not yet.

## Where
- `src/implementations/bedrock/knowledge-base-retrieval.ts`: `semanticRetriever`, `RetrievalMode`, the `Retrieve`
  call and its settings (`suppressDeprecated` filter on the KB path). Keep `toPassage` and `toRetrievalError`:
  the hybrid retriever uses both. Consider moving them next to the hybrid retriever.
- `src/compose.ts` (lines ~146-175): the `RETRIEVAL_MODE` check and the `semantic` branch.
- `contracts/query-lambda-env.contract.json`: the `RETRIEVAL_MODE` variable.
- `infra/deployment-config.ts` (`retrievalMode`, `parseRetrievalMode`), `infra/retrieval-stack.ts`,
  `infra/constructs/query-api-construct.ts`: the context key and the env variable. Check whether the
  query Lambda role still needs `bedrock:Retrieve` once the semantic path is gone.
- `src/modules/interfaces/audit-log.ts`: `retrievalMode?: 'semantic' | 'hybrid'` on the audit record.
  Decide: drop the field, or keep it with 1 value for old records. `hybridFallback` stays.
- `src/implementations/bedrock/client.ts`: the Bedrock Agent Runtime client, if only `Retrieve` used it.
- `scripts/retrieval-ab.ts` and `tests/retrieval-ab.test.ts`: the Gate A semantic-vs-hybrid comparison
  (D-180). Gate A is done; decide whether the script goes too.
- Tests: `src/compose.test.ts`, `src/implementations/bedrock/converse-generation.test.ts`,
  `src/modules/serving/handler.test.ts`, `tests/deployment-config.test.ts`,
  `tests/hybrid-retrieval-wiring.test.ts`, `tests/freshness-control.test.ts`,
  `tests/architecture/env-contract.architecture.test.ts` (fitness: changes only with a recorded decision, rule 9).
- Docs: `src/AGENTS.md`, `infra/AGENTS.md`, `deployment/README.md`, `docs/RUNBOOK.md`,
  `docs/deploy-dev-from-a-laptop.md`, `docs/04_domain_model.md`, the "Answer path" row of the
  "Current decisions" table in `docs/decision-log.md`. Archived research stays as it is.

## Out of scope
- The Bedrock Knowledge Base and its data sources stay. Ingestion jobs fill the S3 Vectors index
  through the KB; only the query-side `Retrieve` call goes.
- Semantic **chunking** (ADR-0021, D-128) is a different thing and does not change.

## Done when
- [ ] `grep -rn "semanticRetriever\|RETRIEVAL_MODE\|retrievalMode" src infra contracts tests deployment` returns 0 hits.
- [ ] `cdk synth` output has no `RETRIEVAL_MODE` env variable on the query Lambda.
- [ ] Green checkpoint passes; the vitest test count drop is only the removed semantic tests.
- [ ] A `docs/decision-log.md` entry records the removal and updates the "Answer path" row.

## Comments
