"""``common.retry.RetryPolicy``: transient-error retries and the request rate limit."""
from __future__ import annotations

import http.client
import unittest
import urllib.error
from datetime import datetime, timezone

from common.retry import RetryPolicy, retry_after_seconds
from tests.support.http_fakes import SleepRecorder, http_error


def failing(*errors):
    queue = list(errors)

    def request():
        if queue:
            raise queue.pop(0)
        return "ok"

    return request


class TestRetryPolicy(unittest.TestCase):
    def test_retry_after_accepts_seconds_and_http_dates_without_shortening(self):
        now = datetime(2026, 12, 2, 12, 0, tzinfo=timezone.utc)
        self.assertEqual(retry_after_seconds("900", now), 900)
        self.assertEqual(retry_after_seconds("Wed, 02 Dec 2026 12:15:00 GMT", now), 900)
        self.assertEqual(retry_after_seconds("Wed, 02 Dec 2026 11:59:00 GMT", now), 0)
        self.assertIsNone(retry_after_seconds("invalid", now))

    def test_full_jitter_backoff_from_1s_capped_at_20s(self):
        sleep = SleepRecorder()
        policy = RetryPolicy(sleep=sleep, jitter=lambda: 1.0)
        self.assertEqual(policy.call(failing(*[http_error("u", 500) for _ in range(3)])), "ok")
        self.assertEqual(sleep.waits, [1.0, 2.0, 4.0])
        jittered = SleepRecorder()
        RetryPolicy(sleep=jittered, jitter=lambda: 0.5).call(failing(http_error("u", 502)))
        self.assertEqual(jittered.waits, [0.5])

    def test_wait_is_capped_at_20s_and_retry_after_at_60s(self):
        policy = RetryPolicy(sleep=SleepRecorder(), jitter=lambda: 1.0)
        self.assertEqual(policy.wait_for(6, http_error("u", 500)), 20.0)
        self.assertEqual(policy.wait_for(1, http_error("u", 429, 300)), 60.0)

    def test_timeouts_connection_resets_and_broken_responses_are_transient(self):
        sleep = SleepRecorder()
        errors = (TimeoutError(), urllib.error.URLError(ConnectionResetError()), ConnectionResetError(),
                  http.client.IncompleteRead(b"x"))
        self.assertEqual(RetryPolicy(sleep=sleep, jitter=lambda: 1.0).call(failing(*errors[:3])), "ok")
        self.assertEqual(RetryPolicy(sleep=sleep, jitter=lambda: 1.0).call(failing(errors[3], http.client.BadStatusLine(""))), "ok")
        self.assertEqual(len(sleep.waits), 5)

    def test_permanent_http_errors_are_not_retried(self):
        sleep = SleepRecorder()
        with self.assertRaises(urllib.error.HTTPError):
            RetryPolicy(sleep=sleep).call(failing(http_error("u", 404)))
        self.assertEqual(sleep.waits, [])

    def test_four_attempts_at_most(self):
        policy = RetryPolicy(sleep=SleepRecorder(), jitter=lambda: 0.0)
        with self.assertRaises(urllib.error.HTTPError):
            policy.call(failing(*[http_error("u", 503) for _ in range(4)]))


class TestRequestRateLimit(unittest.TestCase):
    """The rate limit spaces the starts of source requests at the given rate. It decides when a request
    is sent, never whether the run stops."""

    def test_requests_start_at_most_80_a_minute_and_429s_are_counted(self):
        now, slept = [0.0], []

        def sleep(s):
            slept.append(s)
            now[0] += s

        policy = RetryPolicy(sleep=sleep, jitter=lambda: 0.0, calls_per_minute=80, clock=lambda: now[0])
        policy.call(lambda: "a")
        policy.call(lambda: "b")
        with self.assertRaises(urllib.error.HTTPError):
            policy.call(failing(*[http_error("u", 429) for _ in range(4)]))
        self.assertEqual(policy.calls, 6)  # 2, then 1 request tried 4 times
        self.assertEqual(policy.http429, 4)
        self.assertAlmostEqual(slept[0], 0.75)
        self.assertAlmostEqual(now[0], 5 * 0.75)  # the backoff waits (0 with no jitter) do not add
