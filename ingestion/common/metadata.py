"""KB metadata helpers shared by every source (D-50), so no source package imports
another. The metadata file must fit the per-vector metadata budget (D-44).
"""
from __future__ import annotations

import datetime as _dt
import json
from typing import Optional


def typed_attributes(attributes: dict[str, object]) -> dict:
    """Build the **typed** ``metadataAttributes`` the S3 connector requires (CONFIRMED against AWS
    docs kb-managed-ds-s3: each attribute is ``{value:{type:…, <typed>Value: …}}``, not a flat
    key→string map). Maps ``str→STRING``, ``bool→BOOLEAN``, ``int/float→NUMBER``,
    ``list/tuple of str→STRING_LIST`` (ticket 39, Bedrock ``MetadataAttributeValue``); ``None`` values
    are DROPPED (an absent optional attribute - e.g. an unknown ``modified_at`` - is simply omitted).
    Shared by the GitLab and Confluence metadata file builders so ``deprecated`` is present on every
    indexed doc, which the retrieval de-emphasis filter relies on. The typed form is live-proven
    for the seed corpus (``ingestion/README.md``, remaining live checks).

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
        elif isinstance(value, (list, tuple)):
            typed[key] = {"value": {"type": "STRING_LIST", "stringListValue": [str(v) for v in value]}}
        else:
            typed[key] = {"value": {"type": "STRING", "stringValue": str(value)}}
    return typed


def parse_epoch(raw: str) -> Optional[int]:
    """Parse a date/datetime string to epoch **seconds** (UTC), or None if unparseable. Tolerant of
    a trailing ``Z`` and of a bare ``YYYY-MM-DD`` (assumed midnight UTC). Deterministic - same input
    always yields the same number, so it never destabilises the I1 metadata SHA."""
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


def serialize_metadata(attributes: dict[str, object]) -> str:
    """Serialize a **typed** ``metadataAttributes`` KB metadata file. Sorted keys + fixed separators so
    identical metadata always serializes to identical bytes (I1 - the metadata SHA must be stable).
    Shared by the typed metadata file builders (gitlab ``build_metadata``, confluence
    ``build_page_metadata``)."""
    return json.dumps({"metadataAttributes": typed_attributes(attributes)}, sort_keys=True, separators=(",", ":"))
