# 85 — Rename "lease" to "Source lock" in code

Status: ready-for-agent
Blocked by: none
Plan row: none (owner decision D-212, 2026-11-30)
Spec: ../spec.md

## Problem
The glossary term is **Source lock** (D-212). The code says "lease": `ingestion/common/lease.py`,
`DynamoSourceLease`, `LeaseLost`, the stored field `leaseOwner`, `SOURCE_LEASE_SECONDS`, `grantSourceLease`,
`test_source_lease.py`. A reader meets 2 words for 1 thing.

## Where
`grep -rliE "lease" ingestion infra tests contracts scripts` (about 40 files): the module, its classes and
errors, the 2 handlers, the engine, `protocol.py`, the contracts `sync-protocol` and `source-record`,
`infra/constructs/{sync-steps,sync-timing,export-all-construct,ingest-all-construct,source-export-construct,python-export-lambda}.ts`,
`infra/ingestion-stack.ts`, the fitness tests and `infra/AGENTS.md`, `ingestion/AGENTS.md`, `tests/AGENTS.md`, `ingestion/README.md`.
Then drop the "code still says lease" sentence in the Source lock row of `docs/04_domain_model.md`.

## Care
- Do not change CloudFormation logical IDs or alarm names: a changed id replaces the resource.
  Compare `cdk synth` before and after; only strings inside resources may differ.
- The DynamoDB field `leaseOwner` becomes `lockOwner`. A lock that a run holds during the deploy keeps the
  old field. Decide: read both names for 1 release, or deploy only when no sync runs. Record the choice.
- Fitness tests change only in names; their assertions stay (rule 9, D-212 is the record).

## Done when
- [ ] `grep -rniw "lease" ingestion infra contracts tests scripts` finds nothing but history notes.
- [ ] `cdk synth` shows no logical-ID change in `RagIngestionStack`.
- [ ] Green checkpoint passes with the same test counts.
- [ ] A `docs/decision-log.md` entry records the field rename and the deploy choice.

## Comments
