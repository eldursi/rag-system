# 02 — Exact rows per document; remove global identifier ownership

Status: ready-for-human
Blocked by: none
Spec: ../spec.md (section 3.3, decision D1)

## What to build
Exact-index key becomes `pk = <kind>#<value>`, `sk = <document key>`. Each document writes and deletes
only its own rows. `DynamoExactLookup` uses 1 `Query` per identifier (at most 4) and returns up to 3
links per identifier. Remove `claimed`, `reclaimable_keys` and the conflict planning in `_plan_identifiers`.

## Done when
- [ ] 2 documents with the same identifier give 2 rows and 2 `related` links (F15).
- [ ] A withdrawn document removes only its own rows.
- [ ] `dynamo-exact-lookup.test.ts` covers hit, 2 owners, miss and backend failure.
- [ ] No ingestion code reads another scope's entries for identifiers.
- [ ] Green checkpoint, test counts recorded.

## Notes
D1 approved by the owner on 2026-12-02 (more than 1 link per identifier is acceptable). The table key changes, so
the table is replaced.

## Comments
- 2026-12-02 (Claude): Code done (exact rows per document, ADR-0023, D-259 anchor fixed). Not committed.
- 2026-12-02 (Claude): audited against Done when: `.claude/reports/2026-12-02-resumable-export-ticket-audit.md`. Live items remain for the owner.
