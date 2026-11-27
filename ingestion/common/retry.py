"""Transient-error retries for every source HTTP call (ticket 06, D-61).

Transient = HTTP 5xx or 429, a timeout, a connection reset, or a broken HTTP response
(``http.client.HTTPException``, for example ``IncompleteRead`` or ``BadStatusLine``). A call is tried at most 4 times.
Between attempts it waits ``Retry-After`` (seconds, capped at 60 s) when the server sends one,
otherwise full-jitter exponential backoff from 1 s, capped at 20 s per wait. One policy object
serves one run, and its waits never add up to more than 180 s: a call whose next wait would pass
that budget fails at once. A call that still fails raises its last error; the caller decides what
that means (a listing fails closed, a document is left unread). Permanent errors are not retried.

Request pacer (design 69 v5.3, section 7.2). Given ``calls_per_minute``, the policy starts requests
(each attempt) at most that often: before a request it waits until 1 interval after the previous
start. The pacer decides when to send, never whether to stop, so it is no time budget (D5). The
exporter's ``exportBatch`` gets the rate from ``contracts/sync-protocol.contract.json``. The policy
also counts requests and HTTP 429 answers for the ``RAG_INGEST_SCOPE_DONE`` line.
"""
from __future__ import annotations

import http.client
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
    # IncompleteRead and BadStatusLine are HTTPException, not OSError.
    return isinstance(exc, (TimeoutError, ConnectionResetError, http.client.HTTPException))


def _retry_after(exc: BaseException) -> float | None:
    """Only the delay-seconds form; an HTTP-date falls back to backoff."""
    headers = getattr(exc, "headers", None)
    value = headers.get("Retry-After") if headers is not None else None
    return float(value) if value and value.strip().isdigit() else None


class RetryPolicy:
    """One run's retry policy: it holds the run's 180 s wait budget, so a client keeps one."""

    def __init__(
        self,
        sleep: Callable[[float], None] = time.sleep,
        jitter: Callable[[], float] = random.random,
        calls_per_minute: float | None = None,  # None: unpaced (``acquire`` sends no source request)
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._sleep = sleep
        self._jitter = jitter
        self._spent = 0.0
        self._clock = clock
        self.interval_seconds = 60 / calls_per_minute if calls_per_minute else 0.0
        self._next_start: float | None = None
        self.calls = 0
        self.http429 = 0

    def _pace(self) -> None:
        if not self.interval_seconds:
            return
        now = self._clock()
        if self._next_start is not None and now < self._next_start:
            self._sleep(self._next_start - now)
            now = self._next_start
        self._next_start = now + self.interval_seconds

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
            self._pace()
            self.calls += 1
            try:
                return request()
            except Exception as exc:
                if isinstance(exc, urllib.error.HTTPError) and exc.code == 429:
                    self.http429 += 1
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
