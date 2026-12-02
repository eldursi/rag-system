"""The ingestion request (ADR-0022): the SQS message 1 source sends after its whole export.

The contract is ``ingestionRequest`` in ``contracts/sync-protocol.contract.json``. The consumer and
``accept_ingestion_request`` both check a request with :func:`parse`, so a new source only has to send this message.
"""
from __future__ import annotations

VERSION = 1
KEYS = ("version", "source", "exportId", "owner", "outcome", "export", "exportStartedAt", "requestedAt", "correlationId")
OUTCOMES = ("ok", "incomplete")


class RequestRejected(ValueError):
    """Not a valid version 1 ingestion request. Raised (not returned) so the run alerts and stops."""


def parse(request) -> dict:
    if not isinstance(request, dict) or request.get("version") != VERSION or sorted(request) != sorted(KEYS):
        raise RequestRejected("not a version 1 ingestion request")
    if not all(isinstance(request[k], str) and request[k] for k in ("source", "exportId", "owner")):
        raise RequestRejected("source, exportId and owner must be non-empty strings")
    if request["outcome"] not in OUTCOMES:
        raise RequestRejected(f"outcome {request['outcome']!r} is not ingested")
    export = request["export"]
    if not isinstance(export, dict) or type(export.get("exportComplete")) is not bool:
        raise RequestRejected("export.exportComplete must be a boolean")
    return request
