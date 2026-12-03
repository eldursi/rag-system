# 01 — ADR: ingestion runs on Node.js

Status: ready-for-agent
Blocked by: none
Spec: ../spec.md (sections 4, 9)

## What to build
Write ADR-0025 "Ingestion runs on Node.js". It records D1 to D4 of the spec, the greenfield switch
(recreate the corpus and the sync state), and the deliberate behaviour changes (`redirect: 'error'`,
named errors in ops emails). It amends ADR-0012 (ingestion is Python) and ADR-0014 (`boto3` as a
standard tool). It allows the architecture tests that pin Python (runtime, handler strings, `.py`
reads) to change in tickets 05 and 06 (AGENTS.md rule 9).

## Done when
- [ ] `docs/adr/0025-ingestion-runs-on-nodejs.md` states its current rule first.
- [ ] ADR-0012 and ADR-0014 each carry a dated amendment line that points to ADR-0025.
- [ ] A `docs/decision-log.md` entry and a row in its "Current decisions" table.
- [ ] `zensical build --strict` exits 0.

## Test seam
Docs only: light checks (zensical strict, Mermaid parse, doc tests).

## Comments
