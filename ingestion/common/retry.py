"""Transient-error retries for every source HTTP call (ticket 06, D-61).

Transient = HTTP 5xx or 429, a timeout, or a connection reset. A call is tried at most 4 times.
Between attempts it waits ``Retry-After`` (seconds, capped at 60 s) when the server sends one,
otherwise full-jitter exponential backoff from 1 s, capped at 20 s per wait. One policy object
serves one run, and its waits never add up to more than 180 s: a call whose next wait would pass
that budget fails at once. A call that still fails raises its last error; the caller decides what
that means (a listing fails closed, a document is left unread). Permanent errors are not retried.
"""
from __future__ import annotations

import random
import time
import urllib.error
from typing import Callable, TypeVar

T = TypeVar("T")

ATTEMPTS = 4
BASE_WAIT_SECONDS = 1.0
MAX_WAIT_SECONDS = 20.0
MAX_RETRY_AFTER_SECONDS = 60.0
RUN_BUDGET_SECONDS = 180.0


def is_transient(exc: BaseException) -> bool:
    if isinstance(exc, urllib.error.HTTPError):
        return exc.code == 429 or exc.code >= 500
    if isinstance(exc, urllib.error.URLError):
        exc = exc.reason if isinstance(exc.reason, BaseException) else exc
    # socket.timeout is TimeoutError; http.client.RemoteDisconnected is a ConnectionResetError.
    return isinstance(exc, (TimeoutError, ConnectionResetError))


def _retry_after(exc: BaseException) -> float | None:
    """Only the delay-seconds form; an HTTP-date falls back to backoff."""
    headers = getattr(exc, "headers", None)
    value = headers.get("Retry-After") if headers is not None else None
    return float(value) if value and value.strip().isdigit() else None


class RetryPolicy:
    """One run's retry policy: it holds the run's 180 s wait budget, so a client keeps one."""

    def __init__(
        self, sleep: Callable[[float], None] = time.sleep, jitter: Callable[[], float] = random.random
    ) -> None:
        self._sleep = sleep
        self._jitter = jitter
        self._spent = 0.0

    def wait_for(self, attempt: int, exc: BaseException) -> float:
        """The wait after failed attempt ``attempt`` (1-based)."""
        retry_after = _retry_after(exc)
        if retry_after is not None:
            return min(retry_after, MAX_RETRY_AFTER_SECONDS)
        return self._jitter() * min(MAX_WAIT_SECONDS, BASE_WAIT_SECONDS * 2 ** (attempt - 1))

    def call(self, request: Callable[[], T]) -> T:
        """Run ``request``, retrying a transient error; raise the last error when retries end."""
        attempt = 1
        while True:
            try:
                return request()
            except Exception as exc:
                if attempt == ATTEMPTS or not is_transient(exc):
                    raise
                wait = self.wait_for(attempt, exc)
                if self._spent + wait > RUN_BUDGET_SECONDS:
                    raise
                if isinstance(exc, urllib.error.HTTPError):
                    exc.close()  # release the error response before the next attempt
                self._spent += wait
                self._sleep(wait)
            attempt += 1
