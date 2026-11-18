"""Custom Confluence-to-S3 export (docs/09 Phase 3).

Why custom: the classic Confluence connector is preview, Cloud-only, skips multimodal files, and
its documented path requires OpenSearch Serverless (excluded on cost) - and multimodal ingestion
is only supported through S3/custom sources. So page text is exported into the S3 evidence spine
and indexed by both retrieval engines. Attachments are not exported (deleted, D-71).
"""
