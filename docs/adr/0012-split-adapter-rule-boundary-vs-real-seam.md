# Split the ≥2-adapter rule: external-boundary ports vs real seams

A port is a code interface that hides one outside system. An adapter is the code that connects a port to that system. Invariant #3 in AGENTS.md said: "every port ≥2 adapters (real + fake, or two real) or it's an internal module". The fitness test (an automated test that guards a rule of the architecture) counted a **fake** as the second adapter. This mixes up two different things. One is keeping AWS out of the core. That is a concern of the boundary, and an interface plus a fake serves it. The other is real substitution in production. That is a real seam. The architecture glossary already says that a fake is a test double and not an adapter for production. So "one real adapter + a fake" is a **hypothetical** seam that looks like a real one.

**Decision - replace invariant #3 with two checks:**
1. **External dependency boundary.** Every dependency of `core` or `modules` on AWS or on a SaaS (software as a service) product sits behind an interface that has no AWS types. The interface has **exactly one real adapter and one fake**. This keeps AWS out of the core and keeps the code testable.
2. **Real seam.** A port is a **real seam** only if it has **≥2 production adapters**. A fake never counts toward this.

**Explicit port classification:**
- `RetrievalPort` - a **real seam** after ADR-0015. The Managed Knowledge Base path and the S3 Vectors challenger are the production adapters that we measure. Inside the Managed Knowledge Base path, `Retrieve` and `AgenticRetrieveStream` are lanes of one adapter. They are not separate candidates for the architecture.
- `ExactLookupPort`, `LiveDataPort`, `CostGuardPort`, `AuditLogPort` - **external-boundary ports**. They are deep modules that hide DynamoDB, Jira, Budgets, CloudWatch or another audit sink. Their seams are hypothetical, not real. Keep the interface and the fake. Do not pretend that they are seams for substitution. *(The Cost Guard hides DynamoDB. The kill-switch is a DynamoDB item that we check atomically with the counter. It is not in SSM. See the ADR-0007 update of 2026-06-22.)*
- `IngestionSourcePort` - a boundary port **only for real custom ingestion at runtime** (the GitLab export, and the custom Confluence-to-S3 export for diagram spaces). Native text Confluence is **not** an adapter (ADR-0012). It is configuration of the data source on `ManagedKbConstruct`.
- `GenerationPort` - **deleted** until a slice sets `generateResponse=false`. Today it has zero real adapters.

**Consequences:**
- The `ports.fitness.test` splits in two. Boundary ports must have exactly one real adapter and one fake. Real-seam ports must have ≥2 production adapters. The test no longer accepts a fake as evidence of substitutability.
- We rewrite invariant #3 in `AGENTS.md` and the "Rules" line in `01 §6` to match.
- This is a deliberate reversal of the original blunt rule. The guarantees of no-AWS-in-core and of tests owned by the author do not change.

**Amendment (2026-07-17, owner-confirmed): `IngestionSourcePort` deleted.** The stub on the TypeScript side (`src/modules/ports/ingestion-source-port.ts` and `FakeIngestion`) had zero production adapters and no wiring in `compose.ts`. Python has always owned ingestion from start to end. The ingestion seam that this ADR described now lives on the Python side as the `KbSync` and `ObjectStore` Protocols in `ingestion/common/ports.py`. (A Protocol is a Python interface.) Each package imports them in `ingestion/{gitlab_export,confluence_export,attachment_extract}/ports.py`. This does not change the rule about boundary versus real seam above. It only retires a TypeScript port that never had a real adapter to classify.

## Amendment - 2026-11-18 - Confluence and the ingestion seam

The rule stands. The text above stays as written. Two statements about ingestion are out of date.

- **Confluence is a custom exporter.** The line "native text Confluence is **not** an adapter - it's data-source config on `ManagedKbConstruct`" no longer holds. The Confluence exporter writes the page text to S3. It converts pages to Markdown (D-62). It runs on the shared ingestion engine as one source adapter beside GitLab (D-50). Attachments are deleted (D-71). Jira is deleted (D-47), and so is `LiveDataPort`.
- **The Python ports file is gone.** We deleted `ingestion/common/ports.py` (`KbSync`, `ObjectStore`). The one S3 store of the engine now lives in `ingestion/common/aws_adapters.py` (D-88). The classification of boundary versus real seam does not change.
- **Update (2026-11-18, doc review): the port names in the classification above changed.** `RetrievalPort` is now `AnswerGenerationPort` (`src/modules/ports/answer-generation-port.ts`, D-68). It is still the one real seam. It has 3 production adapters: `BedrockRetrieval` (legacy), `S3VectorsRetrieval` (target) and `ConverseGeneration` (experiment, D-100). `tests/fitness/adapters.fitness.test.ts` pins the first 2. The line "`GenerationPort` - deleted" is replaced: answer generation is now the seam itself. The boundary ports today are `ExactLookupPort`, `CostGuardPort`, `AuditLogPort`, `FreshnessGatePort`, `GroundingPort`, `AnswerabilityPort` and `FeedbackPort`. Each has one production adapter and one fake (`src/AGENTS.md`). `FeedbackPort` also has `NoopFeedback`, which the legacy stack uses because it has no feedback table (`src/compose.ts`).
