"""Shared content-hashing primitive — the I1 SHA gate. Source-agnostic so every exporter uses
ONE implementation (previously copy-pasted three ways: gitlab_export/content.py,
confluence_export/content.py, attachment_extract/sync.py — Codex Low, slice-cleanup)."""
from __future__ import annotations

import hashlib


def content_sha(text: str) -> str:
    """sha256 hex of UTF-8 bytes. Inputs should already be normalized for stability."""
    return hashlib.sha256(text.encode("utf-8")).hexdigest()
