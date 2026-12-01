"""The Metadata file, shared by every source so no source package imports another: its typed
attributes, its bytes (``serialize_metadata``), its budget (``check_budget``), the trimming of a list
attribute until it fits (``fit``) and the ``deprecated`` mark the engine sets (``mark_deprecated``).
"""
from __future__ import annotations

import datetime as _dt
import json

# A Bedrock KB on S3 Vectors caps custom metadata at 1 KB and 35 keys per vector (D-25); over it,
# the whole ingestion job fails, and a metadata file over 1 KB is skipped silently (D-163). The
# budget keeps a margin for what Bedrock adds per vector.
KB_METADATA_CAP_BYTES = 1024
KB_METADATA_CAP_KEYS = 35
METADATA_MAX_BYTES = KB_METADATA_CAP_BYTES * 9 // 10  # 921: 10% margin
METADATA_MAX_KEYS = KB_METADATA_CAP_KEYS - 5  # 30
# Hold-back reasons (stored in the sync state and logged in ``RAG_INGEST_HELD_BACK``).
METADATA_OVER_CAP = "metadata-over-cap"
METADATA_MALFORMED = "metadata-malformed"


def typed_attributes(attributes: dict[str, object]) -> dict:
    """Build the **typed** ``metadataAttributes`` the S3 connector requires: each attribute is
    ``{value:{type:…, <typed>Value: …}}``, not a flat key→string map (Bedrock
    ``MetadataAttributeValue``). Maps ``str→STRING``, ``bool→BOOLEAN``, ``int/float→NUMBER``,
    ``list/tuple of str→STRING_LIST``; ``None`` values are DROPPED (an absent optional attribute -
    e.g. an unknown ``modified_at`` - is simply omitted).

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


def parse_epoch(raw: str) -> int | None:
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


def check_budget(text: str) -> str | None:
    """The hold-back reason for a metadata file, or None when it fits. Bytes are the whole file as
    written (UTF-8), an upper bound on its ``metadataAttributes``; keys are counted in
    ``metadataAttributes``. A file that is not a JSON object, or whose ``metadataAttributes`` is not an
    object of typed values, is ``METADATA_MALFORMED``."""
    try:
        raw = json.loads(text)
    except ValueError:
        return METADATA_MALFORMED
    if not isinstance(raw, dict):
        return METADATA_MALFORMED
    attributes = raw.get("metadataAttributes", {})
    if not isinstance(attributes, dict) or not all(
        isinstance(v, dict) and isinstance(v.get("value"), dict) and "type" in v["value"] for v in attributes.values()
    ):
        return METADATA_MALFORMED  # not the typed shape ``serialize_metadata`` writes
    keys = len(attributes)
    if len(text.encode("utf-8")) > METADATA_MAX_BYTES or keys > METADATA_MAX_KEYS:
        return METADATA_OVER_CAP
    return None


def fit(attributes: dict[str, object], list_key: str) -> str:
    """Serialize ``attributes``, dropping items from the end of the list ``attributes[list_key]``
    until the file fits both limits; an empty list is absent. A file still over the budget without
    the list is returned as is: ``check_budget`` then holds the document back."""
    items = list(attributes.get(list_key) or ())
    while True:
        text = serialize_metadata({**attributes, list_key: items or None})
        if not items or check_budget(text) is None:
            return text
        items.pop()


def mark_deprecated(text: str) -> str:
    """The stored metadata file ``text`` with ``deprecated: true``, in the ``serialize_metadata`` format."""
    data = json.loads(text)
    data.setdefault("metadataAttributes", {})["deprecated"] = typed_attributes({"deprecated": True})["deprecated"]
    return json.dumps(data, sort_keys=True, separators=(",", ":"))
