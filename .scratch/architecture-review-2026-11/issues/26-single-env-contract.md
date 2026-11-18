# 26 — Single env contract and settable config

Status: ready-for-agent
Blocked by: 37, 42
Plan row: R18
Spec: ../spec.md

## What to build
One data file lists every query-Lambda environment variable (required/optional, default). Also make the embedding model id and dimension configuration (today hard-coded in `infra/constructs/s3-vectors-kb-construct.ts`, against AGENTS.md rule 2), validated together, and documented as a one-way door: changing either replaces the Knowledge Base data. Optional extension (architecture review candidate 5, speculative): each entry also names the adapter that reads it and that adapter's IAM grants, so a new adapter is one edit; adopt only if the Converse and Rerank grants (tickets 16, 21) show the three-place edit hurting. Infrastructure writes from it; the composition root splits into `readConfig(env)` and wiring. `ANSWERABILITY_CHECK` becomes settable by deploy or is deleted (ticket 42 decides).

## Done when
- [ ] env-contract fitness asserts the full key set from the file.
- [ ] No variable is read that infrastructure cannot set.
- [ ] Green checkpoint: `pnpm run check` (`npm run check` until ticket 00c is done), both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Infrastructure (env-contract fitness) + query behaviour (compose tests).

## Comments
