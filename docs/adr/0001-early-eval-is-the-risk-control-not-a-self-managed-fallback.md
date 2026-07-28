# Early eval is the risk control, not a self-managed fallback

The retrieval core is a 4-day-old managed service (Bedrock Managed Knowledge Base) with no field track record. The `RetrievalPort` boundary is kept for decoupling - it lets us swap to a *different managed* backend cheaply - but rebuilding our own search pipeline (chunking, embeddings, vector store, hybrid search) is a multi-month second product, not a port swap. We will **not** fund or maintain that as a contingency.

Our real risk control is the **Slice 1 early eval gate**: prove accuracy on our own corpus in week one, before building anything on top. If it fails, we abort or rethink then, cheaply. The "self-managed fallback adapter" is downgraded from *mitigation* to *theoretical exit* - it is not a buildable Plan B.
