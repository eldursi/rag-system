# Split the ≥2-adapter rule: external-boundary ports vs real seams

AGENTS.md invariant #3 required "every port ≥2 adapters (real + fake, or two real) or it's an internal module" and the fitness test counted a **fake** as the second adapter. That conflates two different things: keeping AWS out of the core (a boundary concern, served by an interface + a fake) and genuine production substitutability (a real seam). The architecture glossary already says a fake is a test double, not a production adapter - so "one real adapter + a fake" is a **hypothetical** seam dressed as a real one.

**Decision - replace invariant #3 with two checks:**
1. **External dependency boundary.** Every `core`/`modules` dependency on AWS or a SaaS sits behind a no-AWS interface with **exactly one real adapter + one fake**. This preserves no-AWS-in-core and testability.
2. **Real seam.** A port is a **real seam** only if it has **≥2 production adapters**. A fake never counts toward this.

**Explicit port classification:**
- `RetrievalPort` - **real seam** after ADR-0015: the Managed Knowledge Base path and the S3 Vectors challenger are the production adapters being measured. Within the Managed Knowledge Base path, `Retrieve` and `AgenticRetrieveStream` are lanes of that adapter, not separate architecture candidates.
- `ExactLookupPort`, `LiveDataPort`, `CostGuardPort`, `AuditLogPort` - **external-boundary ports** (deep modules hiding DynamoDB/Jira/Budgets/CloudWatch or another audit sink; hypothetical seams, not real ones). Keep the interface + fake; do not pretend they are substitution seams. *(The Cost Guard hides DynamoDB - the kill-switch is a DynamoDB item checked atomically with the counter, not SSM; ADR-0007 update 2026-06-22.)*
- `IngestionSourcePort` - boundary port for **real custom runtime ingestion only** (GitLab export; custom diagram-space Confluence→S3). Native text Confluence is **not** an adapter (ADR-0012) - it's data-source config on `ManagedKbConstruct`.
- `GenerationPort` - **deleted** until a slice sets `generateResponse=false` (zero real adapters today).

**Consequences:**
- The `ports.fitness.test` splits: boundary ports assert exactly one real adapter + one fake; real-seam ports assert ≥2 production adapters. It stops accepting a fake as evidence of substitutability.
- Invariant #3 in `AGENTS.md` and the "Rules" line in `01 §6` are rewritten accordingly.
- This is a deliberate reversal of the original blunt rule; the no-AWS-in-core and author-owned-test guarantees are unchanged.

**Amendment (2026-07-17, owner-confirmed): `IngestionSourcePort` deleted.** The TS-side stub (`src/modules/ports/ingestion-source-port.ts` + `FakeIngestion`) had zero production adapters and no `compose.ts` wiring - Python has always owned ingestion end-to-end. The ingestion seam this ADR described now lives Python-side as `KbSync`/`ObjectStore` Protocols in `ingestion/common/ports.py`, imported by each package's `ingestion/{gitlab_export,confluence_export,attachment_extract}/ports.py`. This does not change the boundary-vs-real-seam rule above - it only retires a TS port that never had a real adapter to classify.

## Amendment - 2026-11-18 - Confluence and the ingestion seam

The rule stands. The text above stays as written. Two statements about ingestion are out of date.

- **Confluence is a custom exporter.** The line "native text Confluence is **not** an adapter -
  it's data-source config on `ManagedKbConstruct`" no longer holds. Confluence page text is exported
  to S3 by the Confluence exporter, which converts pages to Markdown (D-62) and runs on the shared
  ingestion engine as one source adapter beside GitLab (D-50). Attachments are deleted (D-71).
  Jira is deleted (D-47), and so is `LiveDataPort`.
- **The Python ports file is gone.** `ingestion/common/ports.py` (`KbSync`, `ObjectStore`) was deleted;
  the engine's one S3 store lives in `ingestion/common/aws_adapters.py` (D-88). The boundary-versus-real-seam
  classification is unchanged.
