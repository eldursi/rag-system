# Early eval is the risk control, not a self-managed fallback

The retrieval core is a managed service from AWS (the Bedrock Managed Knowledge Base). It is only 4 days old and has no track record in the field. We keep the `RetrievalPort` boundary (the code interface that hides the search backend) for decoupling. It lets us swap to a *different managed* backend cheaply. But we cannot rebuild our own search pipeline (chunking, embeddings, vector store, hybrid search) as a "port swap". That work is a second product and takes many months. We will **not** fund or maintain it as a contingency.

Our real risk control is the **Slice 1 early eval gate**. An eval (evaluation) is a test of answer quality. In week one we prove accuracy on our own corpus, before we build anything on top. If the gate fails, we stop or rethink at that point, and the cost is small. The "self-managed fallback adapter" is no longer a *mitigation*. It is only a *theoretical exit*, and it is not a Plan B that we can build.

## Amendment - 2026-11-18 - the port name and the engine changed

The decision stands. The text above stays as written. Two names in it no longer match the code.

- **`RetrievalPort` is now `AnswerGenerationPort`** (`src/modules/ports/answer-generation-port.ts`, D-68). A port is the code interface that hides the search and answer backend. It is still the one real seam (ADR-0012). It has 3 production adapters: `BedrockRetrieval` (the legacy Managed Knowledge Base), `S3VectorsRetrieval` (the target) and `ConverseGeneration` (an experiment, off by default, D-100).
- **The production engine is a classic Knowledge Base on S3 Vectors**, not the Managed Knowledge Base (ADR-0017). The rule above still holds: we do not build our own search pipeline as a fallback.
- **The eval gate.** Evaluation now runs only through the deployed `/query` API (D-83). The owner golden set and its bars are still open (ticket 13), so the measured gate of this ADR has not run yet.
- **Update (2026-11-25, D-127): `BedrockRetrieval` is deleted.** `AnswerGenerationPort` has 2 production adapters today: `S3VectorsRetrieval` (default) and `ConverseGeneration` (experiment behind `generationPath`, off by default, D-100). `compose.ts` builds only these two. The legacy Managed Knowledge Base engine is gone (D-109, D-127).
