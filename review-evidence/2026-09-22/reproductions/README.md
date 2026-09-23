# Offline architecture-review reproductions

These scripts reproduce three observed behaviors using production code and in-memory fakes. They do not call AWS or mutate the repository. They demonstrate application behavior; they are not live integration tests.

Run from the `rag-system` repository root:

```sh
python3 review-evidence/2026-09-22/reproductions/ingestion_repros.py .
node --import tsx review-evidence/2026-09-22/reproductions/cost_cap_repro.mjs .
```

The ingestion script covers attachment text changing to terminal no-text, and a corrupt GitLab manifest followed by source deletion. Expected safe behavior would remove stale evidence or abort on corrupt state. Observed behavior retains stale evidence.

The cost script sends three identical query/key pairs at dailyCap=1, simulating Dynamo cancellation reasons for the repeated idempotency item and exhausted counter. Observed behavior runs retrieval/generation three times, allowing every request. The fake retrieval counts calls; it spends no money.
