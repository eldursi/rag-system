"""Custom Confluence-to-S3 export (docs/09 Phase 3, ADR-0017 multimodal capture).

Why custom: the classic Confluence connector is preview, Cloud-only, skips multimodal files, and
its documented path requires OpenSearch Serverless (excluded on cost) - and multimodal ingestion
is only supported through S3/custom sources. So pages AND attachments are exported into the S3
evidence spine: page text is indexed by both retrieval engines; attachments (images, PDFs) are
captured raw for the Bedrock Data Automation text-extraction slice that follows.
"""
