"""The one urllib JSON GET for every source client (standard library only, ADR-0014).

A client validates its base URL once with ``validated_https_base``, then calls ``get_json``.
``READ_ERRORS`` is what a client catches after retries: a listing turns it into a unreadable project_or_space, a
document read into ``None`` (unread).
"""
from __future__ import annotations

import http.client
import json
import urllib.error
import urllib.parse
import urllib.request

from .retry import RetryPolicy

# A request that has not answered in 30 s is treated as a timeout, which the retry policy retries.
TIMEOUT_SECONDS = 30
READ_ERRORS = (
    urllib.error.URLError, OSError, http.client.HTTPException, ValueError, KeyError, TypeError, AttributeError,
)


def validated_https_base(base_url: str, setting: str) -> urllib.parse.ParseResult:
    """Refuse anything but a plain https URL with a host and no credentials, query or fragment:
    the clients only ever append API paths to it."""
    parsed = urllib.parse.urlparse(base_url)
    if parsed.scheme != "https" or not parsed.netloc or parsed.username or parsed.query or parsed.fragment:
        raise ValueError(f"{setting} must be a plain https URL, got {base_url!r}")
    return parsed


def get_json(url: str, headers: dict[str, str], retry: RetryPolicy):
    """``(body, response headers)`` for one GET, retried on transient errors. The headers
    object is ``http.client.HTTPMessage``, whose ``.get()`` is case-insensitive, so pagination
    survives a proxy that lower-cases ``X-Next-Page``."""

    def once():
        req = urllib.request.Request(url, headers={**headers, "Accept": "application/json"})
        with urllib.request.urlopen(req, timeout=TIMEOUT_SECONDS) as resp:  # noqa: S310 - validated https base
            return json.loads(resp.read().decode("utf-8")), resp.headers

    body, response_headers = retry.call(once)
    # Spec 3.4: the remaining-request headers go to RAG_INGEST_SCOPE_DONE, for later rate tuning.
    retry.rate_remaining = response_headers.get("RateLimit-Remaining") or response_headers.get("X-RateLimit-Remaining")
    return body, response_headers
