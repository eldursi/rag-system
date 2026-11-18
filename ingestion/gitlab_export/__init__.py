"""GitLab export ingestion (custom Python path, ticket #11 / slice 3).

The ONE custom-runtime ingestion source we keep (ADR-0012): there is no native GitLab
connector (docs/01 §8), so we export employee-readable Markdown to the S3 spine and let the
managed KB's S3 connector index it. No chunking/embedding/vector store here - that is managed.

The package is split so the I1-critical logic (SHA-gated idempotent writes + tombstoning, in
``common/engine.py`` since D-50) is pure and unit-testable with ZERO AWS calls (ADR-0013
discipline), while boto3 and the stdlib ``urllib`` GitLab client live behind injected Protocol
ports (``ports.py``) implemented in ``aws_adapters.py`` / ``gitlab_client.py`` and wired only in
``handler.py``.
"""
