# Requirements

The requirements have 1 home: [functional requirements](system/functional-requirements.md) (what the system does) and [non-functional requirements](system/non-functional-requirements.md) (how well it does it). Each row there has a status, the files that ground it and, where it exists, the evidence ("How we know": a test name or a live-proof row). This page was a short list with the IDs FR-1 to FR-23 and NFR-1 to NFR-26. The decision log, [aws-best-practices-2026-11-18.md](aws-best-practices-2026-11-18.md) and the slides still cite those IDs, so the table below maps each old ID to its new home. The "Not required (by decision)" list and the comparison with common RAG practice are now sections 11 and 12 of [functional requirements](system/functional-requirements.md).

| Old ID | Topic | New home |
|---|---|---|
| FR-1 | Ask a question, get a cited answer | [FR-RET-04](system/functional-requirements.md), [FR-ANS-01](system/functional-requirements.md), [FR-ANS-05](system/functional-requirements.md) |
| FR-2 | Refusal when the sources do not answer | [FR-ANS-02](system/functional-requirements.md) |
| FR-3 | Identifier questions and related links | [FR-RET-01](system/functional-requirements.md), [FR-RET-02](system/functional-requirements.md), [FR-RET-03](system/functional-requirements.md) |
| FR-4 | A `traceId` on every response | [FR-ANS-06](system/functional-requirements.md), [NFR-OBS-01](system/non-functional-requirements.md) |
| FR-5 | Thumbs up or down feedback | [FR-EVAL-08](system/functional-requirements.md), [FR-UX-06](system/functional-requirements.md) |
| FR-6 | Index age, stale and partial warnings | [FR-ANS-11](system/functional-requirements.md), [NFR-FRESH-05](system/non-functional-requirements.md) |
| FR-7 | Sync twice a day, changed content only | [FR-ING-10](system/functional-requirements.md) |
| FR-8 | Only the configured projects and spaces | [FR-ING-01](system/functional-requirements.md), [FR-ING-11](system/functional-requirements.md) |
| FR-9 | Deleted pages are tombstoned | [FR-ING-03](system/functional-requirements.md) |
| FR-10 | Withdrawn content stops being cited | [FR-ING-12](system/functional-requirements.md) |
| FR-11 | Confluence pages as rendered HTML | [FR-ING-06](system/functional-requirements.md) |
| FR-12 | Quarantine with an alarm | [FR-ING-13](system/functional-requirements.md) |
| FR-13 | An unreadable scope keeps its documents | [FR-ING-04](system/functional-requirements.md) |
| FR-14 | Batches and a checkpoint every 200 documents | [FR-ING-14](system/functional-requirements.md) |
| FR-15 | 1 sync per source; watermark after a complete run | [NFR-FRESH-02](system/non-functional-requirements.md), [NFR-FRESH-04](system/non-functional-requirements.md) |
| FR-16 | Daily question cap | [NFR-SCALE-03](system/non-functional-requirements.md), [FR-OPS-01](system/functional-requirements.md) |
| FR-17 | Operator pause and resume | [FR-OPS-10](system/functional-requirements.md) |
| FR-18 | Backstage widget and backend limits | [FR-UX-04](system/functional-requirements.md), [FR-UX-09](system/functional-requirements.md) |
| FR-19 | Bruno collection | [FR-OPS-11](system/functional-requirements.md) |
| FR-20 | Diagnostic console on `GET /` | [FR-UX-01](system/functional-requirements.md) |
| FR-21 | Prompt-attack refusal and PII masking | [FR-ANS-12](system/functional-requirements.md) |
| FR-22 | HTTP 400 before any paid work | [FR-ANS-08](system/functional-requirements.md), [NFR-SEC-12](system/non-functional-requirements.md) |
| FR-23 | Follow-up questions | [FR-ANS-09](system/functional-requirements.md) |
| NFR-1 | EU only | [NFR-SEC-16](system/non-functional-requirements.md), [NFR-REL-03](system/non-functional-requirements.md), [NFR-OPS-01](system/non-functional-requirements.md) |
| NFR-2 | Cost ceiling, real time | [NFR-SCALE-01](system/non-functional-requirements.md), [NFR-SCALE-03](system/non-functional-requirements.md) |
| NFR-3 | Cost ceiling, monthly stop | [NFR-COST-04](system/non-functional-requirements.md) |
| NFR-4 | Cost alerts and anomaly monitor | [NFR-COST-04](system/non-functional-requirements.md), [NFR-COST-11](system/non-functional-requirements.md) |
| NFR-5 | Fail closed on audit | [NFR-REL-09](system/non-functional-requirements.md) |
| NFR-6 | Fail soft on exact lookup | [NFR-REL-07](system/non-functional-requirements.md), [FR-RET-02](system/functional-requirements.md) |
| NFR-7 | Fail closed on checks | [NFR-REL-07](system/non-functional-requirements.md) |
| NFR-8 | Sync failure stays contained | [NFR-FRESH-01](system/non-functional-requirements.md), [NFR-FRESH-02](system/non-functional-requirements.md), [NFR-REL-11](system/non-functional-requirements.md) |
| NFR-9 | No SLA (owner decision) | [NFR-REL-01](system/non-functional-requirements.md), [NFR-REL-02](system/non-functional-requirements.md), [NFR-LAT-01](system/non-functional-requirements.md) |
| NFR-10 | API protection modes | [NFR-SEC-01](system/non-functional-requirements.md) |
| NFR-11 | No secrets in the repository | [NFR-SEC-07](system/non-functional-requirements.md) |
| NFR-12 | No document-level access control | [NFR-SEC-05](system/non-functional-requirements.md) |
| NFR-13 | Privacy and retention | [NFR-SEC-14](system/non-functional-requirements.md), [NFR-SEC-15](system/non-functional-requirements.md) |
| NFR-14 | Production deploys only from CI | [NFR-OPS-06](system/non-functional-requirements.md) |
| NFR-15 | Alarms | [NFR-OBS-02](system/non-functional-requirements.md), [NFR-OBS-03](system/non-functional-requirements.md), [NFR-OBS-04](system/non-functional-requirements.md) |
| NFR-16 | Audit record, dashboard, tracing | [NFR-OBS-01](system/non-functional-requirements.md), [NFR-OBS-07](system/non-functional-requirements.md), [NFR-OBS-09](system/non-functional-requirements.md), [FR-OPS-05](system/functional-requirements.md) |
| NFR-17 | Runbook | [NFR-REL-15](system/non-functional-requirements.md), [NFR-OPS-10](system/non-functional-requirements.md) |
| NFR-18 | Deploy guide | [NFR-OPS-12](system/non-functional-requirements.md) |
| NFR-19 | Doctor, preflight and smoke test | [FR-EVAL-09](system/functional-requirements.md), [NFR-OPS-11](system/non-functional-requirements.md) |
| NFR-20 | Layering | [NFR-MAINT-01](system/non-functional-requirements.md) |
| NFR-21 | One answer gate | [FR-ANS-01](system/functional-requirements.md) |
| NFR-22 | Configuration, not code | [NFR-OPS-04](system/non-functional-requirements.md), [NFR-REL-13](system/non-functional-requirements.md) |
| NFR-23 | Shared contracts | [NFR-MAINT-10](system/non-functional-requirements.md) |
| NFR-24 | Green checkpoint | [NFR-MAINT-04](system/non-functional-requirements.md) |
| NFR-25 | Answer quality is measured | [NFR-QUAL-01](system/non-functional-requirements.md), [NFR-QUAL-09](system/non-functional-requirements.md), [FR-EVAL-05](system/functional-requirements.md) |
| NFR-26 | Documentation quality | [NFR-MAINT-11](system/non-functional-requirements.md) |
