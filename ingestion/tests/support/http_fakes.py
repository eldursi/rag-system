"""Fake ``urlopen`` replies and errors, and a retry policy that never really waits."""
from __future__ import annotations

import email.message
import io
import json
import urllib.error

from common.retry import RetryPolicy


def resp(body, headers=None):
    """A ``urlopen`` reply with a JSON body. ``email.message.Message`` gives case-insensitive
    ``.get()``, like ``http.client.HTTPMessage``."""
    msg = email.message.Message()
    for k, v in (headers or {}).items():
        msg[k] = v

    class FakeResp:
        def read(self):
            return json.dumps(body).encode("utf-8")

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

    FakeResp.headers = msg
    return FakeResp()


def http_error(url, status, retry_after=None):
    headers = email.message.Message()
    if retry_after is not None:
        headers["Retry-After"] = str(retry_after)
    return urllib.error.HTTPError(url, status, "error", headers, io.BytesIO(b""))


class SleepRecorder:
    """A ``sleep`` that records each wait instead of waiting."""

    def __init__(self) -> None:
        self.waits: list[float] = []

    def __call__(self, seconds: float) -> None:
        self.waits.append(seconds)


def no_wait_retry(sleep=None, jitter: float = 0.0) -> RetryPolicy:
    return RetryPolicy(sleep=sleep or SleepRecorder(), jitter=lambda: jitter)
