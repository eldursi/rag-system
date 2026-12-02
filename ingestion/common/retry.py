"""Transient-error retries for every source HTTP call.

Transient = HTTP 5xx or 429, a timeout, a connection reset, or a broken HTTP response
(``http.client.HTTPException``, for example ``IncompleteRead`` or ``BadStatusLine``). A call is tried at most 4 times.
Between attempts it waits ``Retry-After`` (seconds, capped at 60 s) when the server sends one,
otherwise full-jitter exponential backoff from 1 s, capped at 20 s per wait. One policy object
serves one run, and its waits never add up to more than 180 s: a call whose next wait would pass
that budget fails at once. A call that still fails raises its last error; the caller decides what
that means (a listing refuses the request, a document is left unread). Permanent errors are not retried.

Request rate limit. Given ``calls_per_minute``, the policy starts requests (each attempt) at most
that often: before a request it waits until 1 interval after the previous start. It decides when
to send, never whether to stop. ``common.handler.run_import`` gives each importer call
``REQUESTS_PER_MINUTE / CONCURRENCY``. The policy also counts requests and HTTP 429 answers for
the ``RAG_INGEST_SCOPE_DONE`` line.
"""
from __future__ import annotations

import http.client
import math
import random
import time
import urllib.error
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from typing import Callable, TypeVar

T = TypeVar("T")

ATTEMPTS = 4
BASE_WAIT_SECONDS = 1.0
MAX_WAIT_SECONDS = 20.0
MAX_RETRY_AFTER_SECONDS = 60.0
RUN_BUDGET_SECONDS = 180.0


def retry_after_seconds(value: str, now: datetime) -> float | None:
    """Parse Retry-After seconds or an HTTP date relative to an aware UTC time."""
    value = value.strip()
    if value.isascii() and value.isdigit():
        return float(value)
    try:
        when = parsedate_to_datetime(value)
        if when.tzinfo is None or now.tzinfo is None:
            return None
        return max(0.0, (when.astimezone(timezone.utc) - now.astimezone(timezone.utc)).total_seconds())
    except (TypeError, ValueError, OverflowError):
        return None


def is_transient(exc: BaseException) -> bool:
    if isinstance(exc, urllib.error.HTTPError):
        return exc.code == 429 or exc.code >= 500
    if isinstance(exc, urllib.error.URLError):
        exc = exc.reason if isinstance(exc.reason, BaseException) else exc
    # socket.timeout is TimeoutError; http.client.RemoteDisconnected is a ConnectionResetError.
    # IncompleteRead and BadStatusLine are HTTPException, not OSError.
    return isinstance(exc, (TimeoutError, ConnectionResetError, http.client.HTTPException))


def _retry_after(exc: BaseException) -> float | None:
    """``Retry-After`` in either form (seconds or an HTTP date), or None."""
    headers = getattr(exc, "headers", None)
    value = headers.get("Retry-After") if headers is not None else None
    return retry_after_seconds(value, datetime.now(timezone.utc)) if value else None


class WaitRequired(Exception):
    """The source asked for a wait longer than this Lambda call can sleep. The project_or_space worker saves its
    progress and returns ``{status: "wait", waitSeconds}``; Step Functions waits (spec 3.4)."""

    def __init__(self, seconds: int) -> None:
        super().__init__(f"source asked to wait {seconds} s")
        self.seconds = seconds


class RetryPolicy:
    """One run's retry policy: it holds the run's 180 s wait budget, so a client keeps one."""

    def __init__(
        self,
        sleep: Callable[[float], None] = time.sleep,
        jitter: Callable[[], float] = random.random,
        calls_per_minute: float | None = None,  # None: unlimited (``plan`` sends no source request)
        clock: Callable[[], float] = time.monotonic,
        sleep_budget: Callable[[], float] | None = None,  # seconds this call may still sleep (project_or_space worker)
    ) -> None:
        self._sleep_budget = sleep_budget
        self._sleep = sleep
        self._jitter = jitter
        self._spent = 0.0
        self._clock = clock
        self.interval_seconds = 60 / calls_per_minute if calls_per_minute else 0.0
        self._next_start: float | None = None
        self.calls = 0
        self.http429 = 0
        self.rate_remaining: str | None = None  # the last RateLimit-Remaining header (common.http)

    def _rate_limit(self) -> None:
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
            self._rate_limit()
            self.calls += 1
            try:
                return request()
            except Exception as exc:
                if isinstance(exc, urllib.error.HTTPError) and exc.code == 429:
                    self.http429 += 1
                if attempt == ATTEMPTS or not is_transient(exc):
                    raise
                asked = _retry_after(exc) if self._sleep_budget is not None else None
                if asked is not None:
                    # Scope worker: sleep a Retry-After that fits this call, else hand the wait to Step Functions.
                    if asked > self._sleep_budget():
                        raise WaitRequired(math.ceil(asked)) from exc
                    if isinstance(exc, urllib.error.HTTPError):
                        exc.close()
                    self._sleep(asked)
                    attempt += 1
                    continue
                wait = self.wait_for(attempt, exc)
                if self._spent + wait > RUN_BUDGET_SECONDS:
                    raise
                if isinstance(exc, urllib.error.HTTPError):
                    exc.close()  # release the error response before the next attempt
                self._spent += wait
                self._sleep(wait)
            attempt += 1
