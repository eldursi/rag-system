"""Confluence adapter for the shared engine (D-50, D-77). Entry: ``handler.lambda_handler``.
Seam: ``adapter.ConfluenceAdapter``; the network sits behind ``ports.ConfluenceSource``.

Why custom: the classic Confluence connector is preview and Cloud-only, and its documented path
needs OpenSearch Serverless, excluded on cost. Each page's rendered HTML (D-126) is exported to the
S3 spine; the KB on S3 Vectors indexes it (ADR-0017).
"""
