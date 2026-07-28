"""Attachment text extraction (docs/10 slice 2c, docs/09 Phase 4).

Turns the raw images/PDFs captured under confluence-attachments/ into retrievable text under the
indexed confluence/ prefix, attributed to their source pages - the step that makes "what does the
architecture diagram show?" answerable.

Uses STANDALONE Bedrock Data Automation (GA in eu-west-1) writing text back to S3. The KB's
built-in BDA parser option is us-west-2 preview and is deliberately NOT used (fact-check
2026-07-13). BDA request/response shapes are [VERIFY] at the first live run; the adapter fails
fast and loudly rather than guessing.
"""
