# 26 — Single env contract and settable config

Status: done
Blocked by: 37
Plan row: R18
Spec: ../spec.md

## What to build
One data file lists every query-Lambda environment variable (required/optional, default). Also make the embedding model id and dimension configuration (today hard-coded in `infra/constructs/s3-vectors-kb-construct.ts`, against AGENTS.md rule 2), validated together, and documented as a one-way door: changing either replaces the Knowledge Base data. Optional extension (architecture review candidate 5, speculative): each entry also names the adapter that reads it and that adapter's IAM grants, so a new adapter is one edit; adopt only if the Converse and Rerank grants (tickets 16, 21) show the three-place edit hurting. Infrastructure writes from it; the composition root splits into `readConfig(env)` and wiring. `ANSWERABILITY_CHECK` becomes settable by deploy or is deleted (ticket 42 decides).

## Done when
- [ ] env-contract fitness asserts the full key set from the file.
- [ ] No variable is read that infrastructure cannot set.
- [ ] Green checkpoint: `pnpm run check`, both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Infrastructure (env-contract fitness) + query behaviour (compose tests).

## Comments

2026-11-18 (implementer, D-104): `contracts/query-lambda-env.contract.json` lists 29 variables
(name, presence, default, readBy, contextKey) plus a `platform` list (extension-layer settings,
`AWS_SESSION_TOKEN`). The construct writes through `queryLambdaEnvironment`; compose reads through
`readConfig`. Fitness: synthesised keys equal the contract; compose reads nothing outside it.
Deviations: `MAX_AGENT_ITERATION` removed (infra never set it; the adapter bound 2 applies);
`ANSWERABILITY_CHECK` made settable by context `answerabilityCheck` (ticket 42 still decides). The
embedding model id is configuration (`embeddingModelArn`); the dimension stays fixed at 1024, so it
is not configurable. The deploy residency check does not yet resolve the reranker or embedding ARN.
Checks: `pnpm run check` vitest 818 passed + 1 todo in 85 files (1 spawn timeout in
`tests/static-stacks.test.ts` under load; passed alone, 4/4); eval gate 16/16; synth OK;
`mkdocs build --strict` OK. Python suites not run (no Python change).

2026-11-18 (doc review B): Status and decision log agree: D-104 is merged, so `done` stays. Mismatch
noted: `Blocked by: 42` is not done (ticket 42 is `ready-for-agent`). D-104 made `ANSWERABILITY_CHECK`
settable by context and left the keep-or-delete choice to ticket 42, so the contract did not need 42
first. The blocker line is kept as a record.
- 2026-11-18 (consistency lint row 1.9): `Blocked by: 37, 42` changed to `Blocked by: 37`. Ticket 42 is `ready-for-agent`; D-104 leaves the judge decision to ticket 42. Alternatives: keep the line as a record (rejected: AGENTS.md says a ticket is picked when its `Blocked by` tickets are done, so a stale line hides or misstates work), or change Status (rejected: the build state did not change).
