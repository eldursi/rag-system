# 86 — Rename the `Query` domain type to `Question`

Status: ready-for-agent
Blocked by: 84
Plan row: none (owner decision D-212, 2026-11-30)
Spec: ../spec.md

## Problem
The glossary word is **Question** (D-212). "query" stays only in technical names: `POST /query`, the
query Lambda, `QueryVectors`. The domain type in `src/core/entities/entities.ts` is still `Query`.

## Where
`grep -rlE "\bQuery\b" src tests --include='*.ts'` (about 15 files). Keep `POST /query`, the
`query` request field of the API and the query Lambda name: they are the technical names.
Then drop the "code type is still `Query`" note in `docs/04_domain_model.md`.

## Done when
- [ ] No domain type, port or parameter named `Query` or `query` for the colleague's question remains in `src/`, except API wire names.
- [ ] Green checkpoint passes with the same test counts.

## Comments
