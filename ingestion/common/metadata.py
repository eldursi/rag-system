"""Shared KB-sidecar metadata helpers (slice 5). Source-agnostic so every exporter uses ONE
implementation — the Confluence and attachment-extract exporters used to import these from
gitlab_export.content, which coupled unrelated exporters (Codex Low). They live here instead.
"""
from __future__ import annotations

import datetime as _dt
import json
from typing import Optional


def typed_attributes(attributes: dict[str, object]) -> dict:
    """Build the **typed** ``metadataAttributes`` the S3 connector requires (CONFIRMED against AWS
    docs kb-managed-ds-s3: each attribute is ``{value:{type:…, <typed>Value: …}}``, not a flat
    key→string map). Maps ``str→STRING``, ``bool→BOOLEAN``, ``int/float→NUMBER``; ``None`` values
    are DROPPED (an absent optional attribute — e.g. an unknown ``modified_at`` — is simply omitted).
    Shared by all three sidecar builders so ``deprecated`` is present on every indexed doc, which the
    retrieval de-emphasis filter relies on. [VERIFY at first deploy]: the NUMBER/BOOLEAN type tokens
    and that S3 Vectors indexes them as filterable (docs/11 register).

    ``bool`` is checked before ``int`` because ``bool`` is an ``int`` subclass.
    """
    typed: dict = {}
    for key, value in attributes.items():
        if value is None:
            continue
        if isinstance(value, bool):
            typed[key] = {"value": {"type": "BOOLEAN", "booleanValue": value}}
        elif isinstance(value, (int, float)):
            typed[key] = {"value": {"type": "NUMBER", "numberValue": value}}
        else:
            typed[key] = {"value": {"type": "STRING", "stringValue": str(value)}}
    return typed


def parse_epoch(raw: str) -> Optional[int]:
    """Parse a date/datetime string to epoch **seconds** (UTC), or None if unparseable. Tolerant of
    a trailing ``Z`` and of a bare ``YYYY-MM-DD`` (assumed midnight UTC). Deterministic — same input
    always yields the same number, so it never destabilises the I1 sidecar SHA."""
    s = raw.strip().replace("Z", "+00:00")
    try:
        parsed = _dt.datetime.fromisoformat(s)
    except ValueError:
        try:
            parsed = _dt.datetime.combine(_dt.date.fromisoformat(s), _dt.time(), tzinfo=_dt.timezone.utc)
        except ValueError:
            return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=_dt.timezone.utc)
    return int(parsed.timestamp())


def serialize_sidecar(attributes: dict[str, object]) -> str:
    """Serialize a **typed** ``metadataAttributes`` KB sidecar. Sorted keys + fixed separators so
    identical metadata always serializes to identical bytes (I1 — the sidecar SHA must be stable).
    Shared by the three typed sidecar builders (gitlab ``build_sidecar``, confluence
    ``build_page_sidecar``, attachment-extract ``build_sidecar``) — NOT by
    ``confluence_export.content.build_attachment_sidecar``, which is a raw provenance dict with no
    ``metadataAttributes`` envelope and must not be routed through this wrapper."""
    return json.dumps({"metadataAttributes": typed_attributes(attributes)}, sort_keys=True, separators=(",", ":"))
