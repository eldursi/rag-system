# 84 — Remove Tier, lane and QueryClassification; a Question takes 1 path

Status: ready-for-agent
Blocked by: none
Plan row: none (owner decision D-212, 2026-11-30)
Spec: ../spec.md

## Problem
`Tier` has 1 value, `answer`, since D-53 and D-189. It still shows up as the `Tier` type, the
`QueryClassification` wrapper, the API response field `lane`, the audit field `tier`, the metric
dimension `QueriesByTier` and "answer-lane" wording. The glossary (`GLOSSARY.md`) no longer has
these words. The owner chose to remove all of them, including the API field (D-212).

## Where
- `src/core/entities/entities.ts` (`TIERS`, `Tier`, `QueryClassification`), `src/modules/router/classifier.ts`
  (returns the Identifiers only), `src/modules/router/router.ts`, `src/modules/serving/handler.ts` (`lane`),
  `src/modules/ports/audit-log-port.ts` (`tier`).
- `contracts/query-response.contract.json` (`lane`, `lanes`, `reachableLanes`) and its fitness test
  `tests/fitness/query-response-contract.fitness.test.ts` (rule 9: D-212 is the record).
- `infra/constructs/observability-construct.ts` (`QueriesByTier` metric filter and dashboard widget;
  replace with a plain query count, or drop if another widget already counts), `cost-control-construct.ts`
  and `infra/lambdas/circuit-breaker/index.ts` ("answer-lane" text).
- Frontend: `RAG_LANES`, `laneLabel` in `rag-chat-core` (grep `frontend/` without `node_modules`), the
  Backstage fixtures `query-response.json` and `router.test.ts`.
- `scripts/smoke.mjs`, `scripts/deploy-dev.sh`, `scripts/deploy-production.ts`, `eval/golden_set.json`, `eval/AGENTS.md`.
- Tests listed by `grep -rlwE "Tier|tier|lane|lanes|QueryClassification|QueriesByTier" src infra tests`.
- Docs: `docs/04_domain_model.md` (drop the "code still wraps" note in the Identifiers row), `src/AGENTS.md`, live docs that say "lane".

## Done when
- [ ] `grep -rnwE "Tier|TIERS|QueryClassification|QueriesByTier|lane|lanes" src infra contracts frontend/packages scripts eval --exclude-dir=node_modules` finds nothing but history notes.
- [ ] The `/query` response has no `lane` field; the Backstage plugin and the standalone page still build and pass.
- [ ] Green checkpoint and the frontend line pass; test counts recorded.
- [ ] A `docs/decision-log.md` entry records the API change.

## Comments
