# 02 - Record the design: ADR-0026 and decisions

Status: ready-for-agent
Blocked by: 01
Spec: ../spec.md (sections 1, 8)

## What to build
Write the records before the code, so the architecture tests that change later have an ADR (AGENTS.md rule 9).
- New `docs/adr/0026-ingestion-state-one-file-per-scope.md` (LD-3: separate from ADR-0025). It states the current rule first: 1 state file per scope; conditional
  state and corpus writes; write order; recovery by `refetch`; the 3-failure rule and its once-per-import retry (RD-14); version identity and inventory or delta (DR-13, DR-14);
  cleanup takes the lease (DR-12); removal by prefix. It carries RD-4 to RD-8, RD-14, RD-15, DR-1 to DR-14 and LD-1 to LD-6 from the spec, and the result of ticket 01.
  It names what it supersedes: the checkpoint claim, the repair and RQ-42 (D-263 line in D-265), and the state version number (D-194).
  Add a "why not native AWS?" paragraph (DynamoDB per document and the bucket as the only state were options C and Y of the research; say why not).
- ADR-0025: add 1 line that points to ADR-0026. Amend ADR-0022 with 1 line (no `unrepaired` check; cleanup runs only after a clean Map).
- `docs/decision-log.md`: entries from D-275 (the lead assigns the ids): state design, 3-failure hold-back and retry, body cap dropped, removal by prefix and lease,
  generators dropped, parent id dropped from the Confluence token, spike result. Update the "Current decisions" table row "Ingestion language" and add rows for the new decisions.
- If ticket 01 says "switch to X", stop. Report to the lead instead of writing the ADR.

## Done when
- [ ] ADR-0026 exists, current rule first, with the spike result and the owner decisions.
- [ ] The decision-log entries and the table rows exist. Every D-id cited resolves.
- [ ] `zensical build --strict` exits 0.

## Test seam
`zensical build --strict`, doc tests (`doc-drift`).

## Comments
