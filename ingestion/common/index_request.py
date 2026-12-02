"""The indexing request (ADR-0022, D-265): the SQS message ImportSource sends after a usable import.

The contract is ``indexRequest`` in ``contracts/sync-protocol.contract.json``: exactly 5 keys. The import
owner is ``import#<importId>`` (``importId`` is the ImportSource execution name). The consumer, the
acceptance and the finalisation all check a request with :func:`parse`.
"""
from __future__ import annotations

import re

KEYS = ("source", "importId", "snapshotCapturedAt", "importComplete", "partial")
NAME_LIMIT = 80  # Step Functions execution name limit: importId is an execution name
_WHOLE_SECONDS_UTC = re.compile(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z")  # ``engine.utc_iso``: string order is time order


class RequestRejected(ValueError):
    """Not a valid indexing request. Raised (not returned) so the run alerts and stops."""


def parse(request) -> dict:
    if not isinstance(request, dict) or sorted(request) != sorted(KEYS):
        raise RequestRejected(f"an indexing request has exactly the keys {', '.join(KEYS)}")
    if not all(isinstance(request[k], str) and request[k] for k in ("source", "importId")):
        raise RequestRejected("source and importId must be non-empty strings")
    if len(request["importId"]) > NAME_LIMIT:
        raise RequestRejected(f"importId is longer than {NAME_LIMIT} characters")
    if not isinstance(request["snapshotCapturedAt"], str) or not _WHOLE_SECONDS_UTC.fullmatch(request["snapshotCapturedAt"]):
        raise RequestRejected("snapshotCapturedAt must be a UTC time in whole seconds (YYYY-MM-DDTHH:MM:SSZ)")
    if type(request["importComplete"]) is not bool or type(request["partial"]) is not bool:
        raise RequestRejected("importComplete and partial must be booleans")
    return request
