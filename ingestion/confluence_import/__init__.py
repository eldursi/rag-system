"""Confluence adapter for the shared engine. Entry: ``handler.lambda_handler``.
Entry points: ``adapter.ConfluenceAdapter``; the network sits behind ``ports.ConfluenceSource``.
Each page's rendered HTML is imported to the Corpus bucket; the KB on S3 Vectors indexes it (ADR-0017
says why there is no managed connector).
"""
